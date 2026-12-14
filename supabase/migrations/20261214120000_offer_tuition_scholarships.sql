-- OFFER-TUITION + SCHOLARSHIPS (owner 2026-12-14, answers 1-11): the tuition on the offer letter, carried into the payment plan.
--
-- 1. Offer tuition, per course of the application (offer_course_tuition): Standard (the course's tuition), Agency scholarship (the
--    agency's default scholarship, pre-filled for its students), Promo code (a code with one amount, set by the CEO or a permitted user),
--    or Manual tuition (an override). The agency default at its amount, a code at its amount, a lower amount or no scholarship need no
--    approval (logged); a bigger scholarship than the approved amount, or any manual tuition, waits for the CEO (finance_approvals
--    subject offer_tuition) and the offer cannot be sent meanwhile (trigger on enrollment_offer_letters). A rejection falls back to the
--    agency default, else the code applied, else standard, and the requester is emailed the CEO's reason (finance_approvals_after).
--    The letter: fees.tuition is the final tuition (so v4 prints it in its tuition field); new variables fees.standard_tuition,
--    fees.scholarship_label, fees.scholarship_amount, fees.tuition_source. The percentage discount is not offered for new offers any more
--    (the screen drops it); saved percentages and signed letters keep their values.
-- 2. Promo codes (tuition_promo_codes) and the agency default (agencies.scholarship_name / scholarship_cents): managed by the CEO or a user
--    with the Finance permission "Scholarships & promo codes" (finance.scholarships, granted only by a CEO). A code is checked on apply and
--    again when the offer is sent: active, in date, for the course, under its maximum uses; a use is recorded when the offer is sent.
-- 3. The plan follows the signed offer: a plan made from a library plan is fitted to the offer tuition (payment_loo_tuition): the difference
--    comes off the LAST instalments first (earlier ones keep their library amounts), a higher tuition is added to the last one; $0 rows are
--    removed by an Admin / RTO Manager / CEO (payment_plan_remove_zero; induction removes them itself). Other fees are never touched.
-- 4. Plan approval: activation needs approval only when the plan's total differs from the signed offer's tuition (the CEO) or it runs past
--    the Qualification end (the RTO Manager, as before). After activation, a change keeping the total tuition is applied at once (logged);
--    a change of the total or past the Qualification end waits for the CEO (CEO-PLAN-CHANGES). Paid amounts never change.
-- 5. COURSE-DELETE-LOG: every delete statement on cms_courses (any path, also with triggers switched off) writes portal_audit_log.
-- AVETMISS: no impact (fees and plans do not feed NAT files). No application, offer or plan row is changed by this migration.
-- rule-policy: technical offer-tuition 2026-12-14 owner (OFFER-TUITION): offer tuition choices, scholarship approvals and plan fitting; no configurable value.

create function pg_temp.ot_patch(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); k integer; n integer;
begin
  for k in 1 .. cardinality(p_pairs) / 2 loop
    n := (length(d) - length(replace(d, p_pairs[2 * k - 1], ''))) / greatest(length(p_pairs[2 * k - 1]), 1);
    if n <> 1 then raise exception 'OFFER-TUITION: anchor % of % matched % times', k, p_fn, n; end if;
    d := replace(d, p_pairs[2 * k - 1], p_pairs[2 * k]);
  end loop;
  execute d;
end $f$;

create function pg_temp.ot_check_add(p_table regclass, p_name text, p_value text) returns void language plpgsql as $f$
declare d text;
begin
  select pg_get_constraintdef(c.oid) into d from pg_constraint c where c.conrelid = p_table and c.conname = p_name;
  if d is null then raise exception 'OFFER-TUITION: constraint % not found', p_name; end if;
  if position(quote_literal(p_value) || '::text' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, '::text])', ''))) / 8 <> 1 then raise exception 'OFFER-TUITION: constraint % has an unexpected shape', p_name; end if;
  d := replace(d, '::text])', '::text, ' || quote_literal(p_value) || '::text])');
  execute format('alter table %s drop constraint %I', p_table, p_name);
  execute format('alter table %s add constraint %I %s', p_table, p_name, d);
end $f$;

select pg_temp.ot_check_add('public.finance_approvals', 'finance_approvals_subject_type_check', 'offer_tuition');
select pg_temp.ot_check_add('public.cms_permissions', 'cms_permissions_permission_check', 'finance.scholarships');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Tables
create table public.tuition_promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9_-]{1,39}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  amount_cents bigint not null check (amount_cents between 1 and 99999999),
  course_id text references public.cms_courses(id) on delete cascade,
  valid_from date,
  valid_to date,
  max_uses integer check (max_uses is null or max_uses between 1 and 100000),
  active boolean not null default true,
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_by_name text,
  updated_at timestamptz not null default now(),
  constraint tuition_promo_codes_dates check (valid_from is null or valid_to is null or valid_to >= valid_from)
);
create unique index tuition_promo_codes_code_key on public.tuition_promo_codes (upper(code));
comment on table public.tuition_promo_codes is 'OFFER-TUITION: scholarship / promo codes with one amount off the tuition, set by the CEO or a permitted user.';

create table public.offer_course_tuition (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  course_id text not null,
  choice text not null check (choice in ('standard', 'agency', 'promo', 'override')),
  scholarship_name text check (scholarship_name is null or char_length(btrim(scholarship_name)) between 1 and 160),
  scholarship_cents bigint check (scholarship_cents is null or scholarship_cents between 1 and 99999999),
  approved_cents bigint check (approved_cents is null or approved_cents between 1 and 99999999),
  promo_code_id uuid references public.tuition_promo_codes(id),
  override_cents bigint check (override_cents is null or override_cents between 0 and 99999999),
  status text not null default 'ready' check (status in ('ready', 'awaiting_ceo', 'approved')),
  reason text check (reason is null or char_length(reason) <= 2000),
  requested_by uuid,
  requested_by_name text,
  requested_at timestamptz,
  last_decision text check (last_decision is null or last_decision in ('approved', 'rejected', 'returned')),
  decided_by_name text,
  decided_at timestamptz,
  decision_comment text,
  updated_by_name text,
  updated_at timestamptz not null default now(),
  unique (application_id, course_id),
  constraint offer_course_tuition_shape check (
    (choice = 'standard' and scholarship_cents is null and override_cents is null)
    or (choice in ('agency', 'promo') and scholarship_cents is not null and scholarship_name is not null and override_cents is null)
    or (choice = 'override' and override_cents is not null and scholarship_cents is null)),
  constraint offer_course_tuition_promo check (choice <> 'promo' or promo_code_id is not null)
);
comment on table public.offer_course_tuition is 'OFFER-TUITION: the tuition chosen for one course of an application''s offer letter (standard, agency scholarship, promo code or CEO-approved override).';

create table public.offer_tuition_log (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  course_id text,
  action text not null,
  before jsonb,
  after jsonb,
  reason text,
  actor uuid,
  actor_name text,
  created_at timestamptz not null default clock_timestamp()
);
create index offer_tuition_log_app on public.offer_tuition_log (application_id, created_at desc);

create table public.tuition_promo_code_uses (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.tuition_promo_codes(id) on delete cascade,
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  course_id text not null,
  offer_letter_id uuid,
  used_at timestamptz not null default now(),
  unique (code_id, application_id, course_id)
);

alter table public.agencies add column if not exists scholarship_name text check (scholarship_name is null or char_length(btrim(scholarship_name)) between 1 and 160);
alter table public.agencies add column if not exists scholarship_cents bigint check (scholarship_cents is null or scholarship_cents between 1 and 99999999);
alter table public.agencies add column if not exists scholarship_set_by_name text;
alter table public.agencies add column if not exists scholarship_set_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'agencies_scholarship_pair') then
    alter table public.agencies add constraint agencies_scholarship_pair check ((scholarship_name is null) = (scholarship_cents is null));
  end if;
end $$;

alter table public.tuition_promo_codes enable row level security;
alter table public.offer_course_tuition enable row level security;
alter table public.offer_tuition_log enable row level security;
alter table public.tuition_promo_code_uses enable row level security;
revoke all on public.tuition_promo_codes, public.offer_course_tuition, public.offer_tuition_log, public.tuition_promo_code_uses from anon, authenticated;
select public.admin_view_attach('public.tuition_promo_codes');
select public.admin_view_attach('public.offer_course_tuition');
select public.admin_view_attach('public.offer_tuition_log');
select public.admin_view_attach('public.tuition_promo_code_uses');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Roles: "Scholarships & promo codes" (finance.scholarships); the CEO has it by default and only a CEO grants it.
select pg_temp.ot_patch('public.finance_role(text)', array[
$a$    when 'accountant' then coalesce(public.cms_has_permission('finance.accountant'), false)$a$,
$b$    when 'accountant' then coalesce(public.cms_has_permission('finance.accountant'), false)
    when 'scholarships' then coalesce(public.cms_has_permission('finance.ceo'), false) or coalesce(public.cms_has_permission('finance.scholarships'), false)$b$]);

select pg_temp.ot_patch('public.finance_role_admin(text,jsonb)', array[
$a$      'accountant', exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id and p.permission = 'finance.accountant'));$a$,
$b$      'accountant', exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id and p.permission = 'finance.accountant'),
      'scholarships', exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id and p.permission in ('finance.scholarships', 'finance.ceo')),
      'scholarshipsViaCeo', exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id and p.permission = 'finance.ceo'),
      'canGrantScholarships', public.finance_role('ceo'));$b$,
$a$    v_perm := case d->>'role' when 'ceo' then 'finance.ceo' when 'accountant' then 'finance.accountant' end;
    if v_perm is null then raise exception 'Choose CEO or Accountant.' using errcode = '22023'; end if;$a$,
$b$    v_perm := case d->>'role' when 'ceo' then 'finance.ceo' when 'accountant' then 'finance.accountant' when 'scholarships' then 'finance.scholarships' end;
    if v_perm is null then raise exception 'Choose CEO, Accountant or Scholarships & promo codes.' using errcode = '22023'; end if;
    if v_perm = 'finance.scholarships' and not public.finance_role('ceo') then
      raise exception 'Only the CEO gives or removes "Scholarships & promo codes".' using errcode = '42501';
    end if;$b$]);

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- The tuition state of one course of an application: what the letter and the plan use.
--   p_rows_only: only a saved choice counts (the plan; a signed letter's choices are saved when it is sent); else an agency default
--   is pre-filled for a course without a saved choice (the letter being prepared).
create or replace function public.offer_course_tuition_state(p_application uuid, p_course text, p_standard_cents bigint, p_rows_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.offer_course_tuition; g public.agencies; pc public.tuition_promo_codes; v_pct numeric; v_final bigint; v_label text; v_source text; v_sch bigint;
begin
  if p_application is null or p_course is null then return jsonb_build_object('applies', false); end if;
  select * into r from public.offer_course_tuition where application_id = p_application and course_id = p_course;
  if r.id is null then
    if p_rows_only then return jsonb_build_object('applies', false); end if;
    select max(ac.discount_percent) into v_pct from public.enrollment_application_courses ac where ac.application_id = p_application and ac.course_id = p_course;
    if coalesce(v_pct, 0) > 0 then return jsonb_build_object('applies', false, 'legacyPercent', v_pct); end if;
    select ag.* into g from public.enrollment_applications a join public.agencies ag on ag.id = a.agency_id where a.id = p_application;
    if g.id is null or g.scholarship_cents is null then return jsonb_build_object('applies', false, 'choice', 'standard'); end if;
    r.choice := 'agency'; r.scholarship_name := g.scholarship_name; r.scholarship_cents := g.scholarship_cents; r.approved_cents := g.scholarship_cents; r.status := 'ready';
  end if;
  if r.choice = 'standard' then
    v_final := p_standard_cents; v_label := 'No scholarship'; v_source := 'Standard tuition';
  elsif r.choice in ('agency', 'promo') then
    if r.choice = 'promo' then select * into pc from public.tuition_promo_codes where id = r.promo_code_id; end if;
    v_sch := least(r.scholarship_cents, coalesce(p_standard_cents, r.scholarship_cents));
    v_final := case when p_standard_cents is null then null else p_standard_cents - v_sch end;
    v_label := case when r.choice = 'promo' then coalesce(pc.code || ' · ', '') || r.scholarship_name else r.scholarship_name end;
    v_source := case when r.choice = 'promo' then 'Promo code ' || coalesce(pc.code, '?') || ': ' || r.scholarship_name else 'Agency scholarship: ' || r.scholarship_name end
      || ' (' || public.payment_money(r.scholarship_cents) || ' off)';
  else
    v_final := r.override_cents; v_label := 'Tuition set for this student';
    v_source := case r.status when 'approved' then 'CEO-approved override' when 'awaiting_ceo' then 'Override waiting for the CEO' else 'Override' end;
  end if;
  return jsonb_build_object('applies', true, 'choice', r.choice, 'virtual', r.id is null, 'id', r.id, 'status', r.status, 'finalCents', v_final,
    'standardCents', p_standard_cents, 'scholarshipCents', case when r.choice in ('agency', 'promo') then r.scholarship_cents end,
    'scholarshipName', r.scholarship_name, 'approvedCents', r.approved_cents, 'code', pc.code, 'overrideCents', r.override_cents,
    'label', v_label, 'source', v_source);
end $$;
revoke all on function public.offer_course_tuition_state(uuid, text, bigint, boolean) from public, anon, authenticated;

-- The letter: fees.tuition = the final tuition; the standard tuition, the scholarship line and its source as their own variables.
insert into public.letter_variables(key, grp, label, description, source_kind, source_ref, source_label, format, input_type, required, editable_source, aliases, sample, sort) values
 ('fees.standard_tuition', 'Fees', 'Standard tuition', 'The course''s tuition before any scholarship or override', 'computed', 'tuition_fee', 'Course setup › Fees › Tuition', 'money', 'money', false, false,
   array['standard tuition', 'tuition before scholarship'], 'AUD$12,000.00', 304),
 ('fees.scholarship_label', 'Fees', 'Scholarship', 'The scholarship on the offer: the agency scholarship''s name or the promo code and its name ("No scholarship" when none)', 'computed', 'scholarship',
   'Offer letter › Tuition (scholarship or code)', 'text', 'text', false, false, array['scholarship', 'scholarship name', 'promo code'], 'Oasis group scholarship', 305),
 ('fees.scholarship_amount', 'Fees', 'Scholarship amount', 'The amount off the standard tuition (AUD$0.00 when none; for a manual tuition, the difference)', 'computed', 'scholarship',
   'Offer letter › Tuition (scholarship or code)', 'money', 'money', false, false, array['scholarship amount'], 'AUD$1,500.00', 306),
 ('fees.tuition_source', 'Fees', 'Tuition source', 'Where the tuition on the offer comes from: standard, agency scholarship, promo code or CEO-approved override', 'computed', 'scholarship',
   'Offer letter › Tuition', 'text', 'text', false, false, array['tuition source'], 'Agency scholarship: Oasis group scholarship', 307)
on conflict (key) do nothing;
update public.letter_variables set description = 'The final tuition of the course: the standard tuition less the scholarship, or the CEO-approved tuition'
 where key = 'fees.tuition';

select pg_temp.ot_patch('public.application_letter_course(enrollment_application_courses,text,cms_settings,text)', array[
$a$v_join text; v_pref text; v_side text;$a$,
$b$v_join text; v_pref text; v_side text; v_std numeric; v_sch numeric := 0; v_tu jsonb;$b$,
$a$ v_disc := least(greatest(coalesce(p_ac.discount_percent, 0), 0), 100);$a$,
$b$ -- OFFER-TUITION (owner 2026-12-14): the tuition chosen on the offer (agency scholarship, promo code, override) replaces the course tuition;
 -- fees.tuition is then the final tuition and the percentage discount is not used for that course.
 v_std := tuition;
 v_tu := case when c.id is not null and tuition is not null then public.offer_course_tuition_state(p_ac.application_id, c.id, round(tuition * 100)::bigint) end;
 if coalesce((v_tu->>'applies')::boolean, false) and (v_tu->>'finalCents') is not null then
  tuition := (v_tu->>'finalCents')::numeric / 100; v_sch := v_std - tuition;
  if v_items and v_total is not null then v_total := v_total - v_sch; end if;
 end if;
 v_disc := case when coalesce((v_tu->>'applies')::boolean, false) then 0 else least(greatest(coalesce(p_ac.discount_percent, 0), 0), 100) end;$b$,
$a$   else raw := '';
  end case;$a$,
$b$   when 'fees.standard_tuition' then raw := coalesce(v_std::text, '');
   when 'fees.scholarship_label' then raw := coalesce(case when coalesce((v_tu->>'applies')::boolean, false) then v_tu->>'label' end, 'No scholarship');
   when 'fees.scholarship_amount' then raw := case when v_std is null then '' else v_sch::text end;
   when 'fees.tuition_source' then raw := coalesce(case when coalesce((v_tu->>'applies')::boolean, false) then v_tu->>'source' end,
     case when v_disc > 0 then 'Offer discount ' || trim_scale(v_disc) || '%' else 'Standard tuition' end);
   else raw := '';
  end case;$b$]);

-- The plan: the signed offer's tuition, with its source; a packaged offer uses each course's saved choice.
select pg_temp.ot_patch('public.payment_loo_tuition(uuid)', array[
$a$  v_letter bigint; v_cents bigint;$a$,
$b$  v_letter bigint; v_cents bigint; v_tu jsonb;$b$,
$a$  v_calc := v_tuition - round(v_tuition * least(greatest(coalesce(v_pct, 0), 0), 100) / 100.0)::bigint;$a$,
$b$  v_calc := v_tuition - round(v_tuition * least(greatest(coalesce(v_pct, 0), 0), 100) / 100.0)::bigint;
  -- OFFER-TUITION: the tuition saved for the course when the offer was sent (scholarship, code or CEO-approved override)
  v_tu := case when e.application_id is not null and v_tuition is not null then public.offer_course_tuition_state(e.application_id, e.course_id, v_tuition, true) end;
  if coalesce((v_tu->>'applies')::boolean, false) and (v_tu->>'finalCents') is not null then v_calc := (v_tu->>'finalCents')::bigint; end if;$b$,
$a$    v_cents := v_letter; v_source := 'Letter of Offer (tuition after discount)';$a$,
$b$    v_cents := v_letter; v_source := 'Letter of Offer (' || coalesce(v_tu->>'source', 'tuition after discount') || ')';$b$,
$a$                                        else 'Course tuition less the offer discount (the letter shows no tuition)' end;$a$,
$b$                                        else 'Course tuition less the offer discount (the letter shows no tuition)' end;
    if coalesce((v_tu->>'applies')::boolean, false) then v_source := v_tu->>'source'; end if;$b$]);

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Staff: read and set the offer tuition of an application's courses.
create or replace function public.offer_tuition_log_add(p_application uuid, p_course text, p_action text, p_before jsonb, p_after jsonb, p_reason text)
returns void language sql security definer set search_path = public as $$
  insert into public.offer_tuition_log(application_id, course_id, action, before, after, reason, actor, actor_name)
  values (p_application, p_course, p_action, p_before, p_after, left(p_reason, 2000), auth.uid(), coalesce(public.payment_staff_name(), 'System'));
$$;
revoke all on function public.offer_tuition_log_add(uuid, text, text, jsonb, jsonb, text) from public, anon, authenticated;

/** The problem with applying a promo code to a course of an application now (null = it can be applied). */
create or replace function public.tuition_promo_problem(p_code public.tuition_promo_codes, p_application uuid, p_course text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.course_intake_today(); v_used integer;
begin
  if p_code.id is null then return 'No promo code with that name.'; end if;
  if not p_code.active then return format('The promo code %s is switched off.', p_code.code); end if;
  if p_code.valid_from is not null and v_today < p_code.valid_from then return format('The promo code %s starts on %s.', p_code.code, public.payment_day(p_code.valid_from)); end if;
  if p_code.valid_to is not null and v_today > p_code.valid_to then return format('The promo code %s expired on %s.', p_code.code, public.payment_day(p_code.valid_to)); end if;
  if p_code.course_id is not null and p_code.course_id is distinct from p_course then
    return format('The promo code %s is for %s only.', p_code.code, coalesce((select code from public.cms_courses where id = p_code.course_id), 'another course'));
  end if;
  if p_code.max_uses is not null then
    select count(*) into v_used from public.tuition_promo_code_uses u where u.code_id = p_code.id and not (u.application_id = p_application and u.course_id = p_course);
    if v_used >= p_code.max_uses then return format('The promo code %s has been used %s times, its limit.', p_code.code, v_used); end if;
  end if;
  return null;
end $$;
revoke all on function public.tuition_promo_problem(public.tuition_promo_codes, uuid, text) from public, anon, authenticated;

create or replace function public.offer_tuition_get(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.enrollment_applications; g public.agencies; v_courses jsonb := '[]'::jsonb; x record; v_std bigint; v_state jsonb; r public.offer_course_tuition; v_appr public.finance_approvals;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null or not (public.portal_is_slit_admin() or public.finance_role('ceo')) or not public.portal_can_access_application(a.id) then
    raise exception 'Reviewer access required' using errcode = '42501';
  end if;
  select * into g from public.agencies where id = a.agency_id;
  for x in select ac.course_id, ac.intake_id, coalesce(c.code, ac.course_code) code, coalesce(c.name, ac.course_title) title, ac.discount_percent
             from public.enrollment_application_courses ac left join public.cms_courses c on c.id = ac.course_id
            where ac.application_id = a.id and ac.course_id is not null order by ac.created_at loop
    v_std := public.payment_course_tuition_cents(x.course_id, x.intake_id);
    v_state := public.offer_course_tuition_state(a.id, x.course_id, v_std);
    select * into r from public.offer_course_tuition where application_id = a.id and course_id = x.course_id;
    v_appr := null;
    if r.id is not null then
      select * into v_appr from public.finance_approvals where subject_type = 'offer_tuition' and subject_id = r.id and status = 'pending' order by round desc limit 1;
    end if;
    v_courses := v_courses || jsonb_build_object('courseId', x.course_id, 'code', x.code, 'title', x.title, 'standardCents', v_std, 'state', v_state,
      'legacyPercent', nullif(x.discount_percent, 0), 'reason', r.reason, 'requestedBy', r.requested_by_name, 'requestedAt', r.requested_at,
      'lastDecision', r.last_decision, 'decidedBy', r.decided_by_name, 'decidedAt', r.decided_at, 'decisionComment', r.decision_comment,
      'approvalId', v_appr.id);
  end loop;
  return jsonb_build_object('applicationId', a.id,
    'agencyDefault', case when g.scholarship_cents is not null then jsonb_build_object('name', g.scholarship_name, 'cents', g.scholarship_cents) end,
    'courses', v_courses, 'canSet', public.portal_is_slit_admin(), 'canDecide', public.finance_role('ceo'),
    'signed', exists (select 1 from public.enrollment_offer_letters l where l.application_id = a.id and (l.accepted_at is not null or l.signed_at is not null)),
    'log', coalesce((select jsonb_agg(jsonb_build_object('at', l.created_at, 'action', l.action, 'courseId', l.course_id, 'by', l.actor_name, 'reason', l.reason,
        'before', l.before, 'after', l.after) order by l.created_at desc) from (select * from public.offer_tuition_log where application_id = a.id order by created_at desc limit 30) l), '[]'::jsonb));
end $$;
revoke all on function public.offer_tuition_get(uuid) from public, anon;
grant execute on function public.offer_tuition_get(uuid) to authenticated;

/**
 * Set the tuition of one course of an application's offer. p_data: {choice: standard | agency | promo | override, amountCents (scholarship;
 * blank = the approved amount), code, overrideCents, reason}. A bigger scholarship than the approved amount, or a manual tuition, needs a
 * reason and waits for the CEO; anything else applies at once. Every change is logged.
 */
create or replace function public.offer_tuition_set(p_application uuid, p_course text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; g public.agencies; d jsonb := coalesce(p_data, '{}'::jsonb); v_choice text := lower(coalesce(d->>'choice', ''));
  v_reason text := nullif(btrim(coalesce(d->>'reason', '')), ''); v_amount bigint; v_override bigint; pc public.tuition_promo_codes; v_problem text;
  r public.offer_course_tuition; v_before jsonb; v_std bigint; v_intake uuid; v_name text; v_approved bigint; v_needs boolean := false; v_id uuid;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  if a.status in ('withdrawn', 'rejected', 'draft') then raise exception 'The offer tuition is set on a submitted application.' using errcode = '22023'; end if;
  if exists (select 1 from public.enrollment_offer_letters l where l.application_id = a.id and (l.accepted_at is not null or l.signed_at is not null)) then
    raise exception 'The offer is signed: change the tuition with a scholarship on the student''s payment plan (Fees & payments).' using errcode = '22023';
  end if;
  select ac.intake_id into v_intake from public.enrollment_application_courses ac where ac.application_id = a.id and ac.course_id = p_course limit 1;
  if not found then raise exception 'That course is not on this application.' using errcode = 'P0002'; end if;
  v_std := public.payment_course_tuition_cents(p_course, v_intake);
  select * into g from public.agencies where id = a.agency_id;
  select * into r from public.offer_course_tuition where application_id = a.id and course_id = p_course for update;
  v_before := public.offer_course_tuition_state(a.id, p_course, v_std);
  if d ? 'amountCents' and nullif(d->>'amountCents', '') is not null then
    begin v_amount := (d->>'amountCents')::bigint; exception when others then raise exception 'Enter the scholarship as an amount.' using errcode = '22023'; end;
    if v_amount <= 0 then raise exception 'Enter a scholarship above $0, or choose Standard tuition for none.' using errcode = '22023'; end if;
  end if;
  if v_choice = 'standard' then
    null;
  elsif v_choice = 'agency' then
    if g.scholarship_cents is null then raise exception 'The agency has no default scholarship.' using errcode = '22023'; end if;
    v_name := g.scholarship_name; v_approved := g.scholarship_cents; v_amount := coalesce(v_amount, v_approved); v_needs := v_amount > v_approved;
  elsif v_choice = 'promo' then
    select * into pc from public.tuition_promo_codes where upper(code) = upper(btrim(coalesce(d->>'code', '')));
    v_problem := public.tuition_promo_problem(pc, a.id, p_course);
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
    v_name := pc.name; v_approved := pc.amount_cents; v_amount := coalesce(v_amount, v_approved); v_needs := v_amount > v_approved;
  elsif v_choice = 'override' then
    begin v_override := (d->>'overrideCents')::bigint; exception when others then v_override := null; end;
    if v_override is null or v_override < 0 then raise exception 'Enter the tuition for this student.' using errcode = '22023'; end if;
    if v_std is not null and v_override = v_std then raise exception 'That is the standard tuition: choose Standard tuition.' using errcode = '22023'; end if;
    v_needs := true;
  else
    raise exception 'Choose Standard tuition, Agency scholarship, Promo code or Manual tuition.' using errcode = '22023';
  end if;
  if v_choice in ('agency', 'promo') and v_std is not null and v_amount > v_std then
    raise exception 'The scholarship (%) is more than the tuition (%).', public.payment_money(v_amount), public.payment_money(v_std) using errcode = '22023';
  end if;
  if v_needs and v_reason is null then
    raise exception '%', case when v_choice = 'override' then 'Give the reason for this tuition: the CEO approves it before the offer is sent.'
      else format('Give the reason for a scholarship above %s: the CEO approves it before the offer is sent.', public.payment_money(v_approved)) end using errcode = '22023';
  end if;
  insert into public.offer_course_tuition as t (application_id, course_id, choice, scholarship_name, scholarship_cents, approved_cents, promo_code_id, override_cents, status,
    reason, requested_by, requested_by_name, requested_at, updated_by_name, updated_at)
  values (a.id, p_course, v_choice, case when v_choice in ('agency', 'promo') then v_name end, case when v_choice in ('agency', 'promo') then v_amount end, v_approved,
    case when v_choice = 'promo' then pc.id when v_choice = 'override' then r.promo_code_id end, v_override, case when v_needs then 'awaiting_ceo' else 'ready' end,
    v_reason, auth.uid(), public.payment_staff_name(), now(), public.payment_staff_name(), now())
  on conflict (application_id, course_id) do update set choice = excluded.choice, scholarship_name = excluded.scholarship_name, scholarship_cents = excluded.scholarship_cents,
    approved_cents = excluded.approved_cents, promo_code_id = excluded.promo_code_id, override_cents = excluded.override_cents, status = excluded.status, reason = excluded.reason,
    requested_by = excluded.requested_by, requested_by_name = excluded.requested_by_name, requested_at = excluded.requested_at, updated_by_name = excluded.updated_by_name,
    updated_at = now()
  returning t.id into v_id;
  update public.finance_approvals set status = 'cancelled' where subject_type = 'offer_tuition' and subject_id = v_id and status in ('pending', 'waiting');
  perform public.offer_tuition_log_add(a.id, p_course, case when v_needs then 'sent_to_ceo' else 'set' end, v_before,
    public.offer_course_tuition_state(a.id, p_course, v_std), v_reason);
  if v_needs then
    perform public.finance_approval_request('offer_tuition', v_id, 'approve:' || public.offer_tuition_fingerprint(v_id), array['ceo'],
      format('Offer tuition for %s (%s, %s): standard %s, requested %s (difference %s), %s. Requested by %s: %s',
        coalesce(a.student_name, 'the student'), coalesce(a.reference, 'application'), coalesce((select code from public.cms_courses where id = p_course), p_course),
        coalesce(public.payment_money(v_std), 'not set'),
        public.payment_money(case when v_choice = 'override' then v_override else coalesce(v_std, 0) - v_amount end),
        public.payment_money(case when v_choice = 'override' then v_override else coalesce(v_std, 0) - v_amount end - coalesce(v_std, 0)),
        case v_choice when 'override' then 'manual tuition' else format('scholarship %s %s (approved amount %s)', v_name, public.payment_money(v_amount), public.payment_money(v_approved)) end,
        public.payment_staff_name(), v_reason),
      '/admin/applications/' || a.id);
  end if;
  return public.offer_tuition_get(a.id);
end $$;
revoke all on function public.offer_tuition_set(uuid, text, jsonb) from public, anon;
grant execute on function public.offer_tuition_set(uuid, text, jsonb) to authenticated;

create or replace function public.offer_tuition_fingerprint(p_id uuid) returns text language sql stable security definer set search_path = public as $$
  select md5(concat_ws('|', r.choice, r.scholarship_cents, r.promo_code_id, r.override_cents, r.requested_at)) from public.offer_course_tuition r where r.id = p_id;
$$;
revoke all on function public.offer_tuition_fingerprint(uuid) from public, anon, authenticated;

/** The CEO's decision: approved lets the offer be sent with that tuition; rejected / returned fall back (agency default, else the code, else standard). */
create or replace function public.finance_decided_offer_tuition(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.offer_course_tuition; g public.agencies; pc public.tuition_promo_codes; v_before jsonb; v_std bigint; v_intake uuid; v_comment text;
begin
  select * into r from public.offer_course_tuition where id = p_id for update;
  if r.id is null or r.status <> 'awaiting_ceo' then return; end if;
  select ac.intake_id into v_intake from public.enrollment_application_courses ac where ac.application_id = r.application_id and ac.course_id = r.course_id limit 1;
  v_std := public.payment_course_tuition_cents(r.course_id, v_intake);
  v_before := public.offer_course_tuition_state(r.application_id, r.course_id, v_std);
  select comments into v_comment from public.finance_approvals where subject_type = 'offer_tuition' and subject_id = r.id and status in ('approved', 'rejected', 'returned')
   order by decided_at desc nulls last limit 1;
  if p_outcome = 'approved' then
    if p_action is distinct from 'approve:' || public.offer_tuition_fingerprint(r.id) then
      raise exception 'The tuition changed after the CEO was asked: reject this and ask again from the offer.' using errcode = '40001';
    end if;
    update public.offer_course_tuition set status = 'approved', last_decision = 'approved', decided_by_name = public.payment_staff_name(), decided_at = now(),
      decision_comment = v_comment, updated_at = now() where id = r.id;
    perform public.offer_tuition_log_add(r.application_id, r.course_id, 'ceo_approved', v_before, public.offer_course_tuition_state(r.application_id, r.course_id, v_std), v_comment);
  elsif p_outcome in ('rejected', 'returned') then
    select ag.* into g from public.enrollment_applications a join public.agencies ag on ag.id = a.agency_id where a.id = r.application_id;
    if r.promo_code_id is not null then select * into pc from public.tuition_promo_codes where id = r.promo_code_id; end if;
    if g.scholarship_cents is not null then
      update public.offer_course_tuition set choice = 'agency', scholarship_name = g.scholarship_name, scholarship_cents = g.scholarship_cents, approved_cents = g.scholarship_cents,
        promo_code_id = null, override_cents = null, status = 'ready' where id = r.id;
    elsif pc.id is not null and public.tuition_promo_problem(pc, r.application_id, r.course_id) is null then
      update public.offer_course_tuition set choice = 'promo', scholarship_name = pc.name, scholarship_cents = pc.amount_cents, approved_cents = pc.amount_cents,
        override_cents = null, status = 'ready' where id = r.id;
    else
      update public.offer_course_tuition set choice = 'standard', scholarship_name = null, scholarship_cents = null, approved_cents = null, promo_code_id = null,
        override_cents = null, status = 'ready' where id = r.id;
    end if;
    update public.offer_course_tuition set last_decision = p_outcome, decided_by_name = public.payment_staff_name(), decided_at = now(), decision_comment = v_comment,
      updated_at = now() where id = r.id;
    perform public.offer_tuition_log_add(r.application_id, r.course_id, 'ceo_' || p_outcome, v_before, public.offer_course_tuition_state(r.application_id, r.course_id, v_std), v_comment);
  end if;
end $$;
revoke all on function public.finance_decided_offer_tuition(uuid, text, text, text) from public, anon, authenticated;

-- The offer cannot be sent while a course's tuition waits for the CEO or its code is no longer valid; once sent, the choices are saved
-- (a pre-filled agency default becomes a saved choice) and promo code uses are counted.
create or replace function public.offer_letters_tuition_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare x record; pc public.tuition_promo_codes; v_problem text;
begin
  for x in select t.*, coalesce(c.code, t.course_id) course_code from public.offer_course_tuition t left join public.cms_courses c on c.id = t.course_id
            where t.application_id = new.application_id loop
    if x.status = 'awaiting_ceo' then
      raise exception 'The tuition for % is waiting for the CEO''s approval: the offer can be sent once the CEO approves.', x.course_code using errcode = '23514';
    end if;
    if x.choice = 'promo' then
      select * into pc from public.tuition_promo_codes where id = x.promo_code_id;
      v_problem := public.tuition_promo_problem(pc, x.application_id, x.course_id);
      if v_problem is not null then raise exception '% Choose the tuition for % again.', v_problem, x.course_code using errcode = '23514'; end if;
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.offer_letters_tuition_guard() from public, anon, authenticated;
create trigger offer_letters_tuition_guard before insert on public.enrollment_offer_letters for each row execute function public.offer_letters_tuition_guard();

create or replace function public.offer_letters_tuition_saved() returns trigger language plpgsql security definer set search_path = public as $$
declare g public.agencies; x record;
begin
  select ag.* into g from public.enrollment_applications a join public.agencies ag on ag.id = a.agency_id where a.id = new.application_id;
  if g.scholarship_cents is not null then
    for x in select ac.course_id from public.enrollment_application_courses ac
              where ac.application_id = new.application_id and ac.course_id is not null and coalesce(ac.discount_percent, 0) = 0
                and not exists (select 1 from public.offer_course_tuition t where t.application_id = ac.application_id and t.course_id = ac.course_id) loop
      insert into public.offer_course_tuition(application_id, course_id, choice, scholarship_name, scholarship_cents, approved_cents, status, requested_by_name, requested_at, updated_by_name)
      values (new.application_id, x.course_id, 'agency', g.scholarship_name, g.scholarship_cents, g.scholarship_cents, 'ready', new.issued_by_name, now(), new.issued_by_name)
      on conflict (application_id, course_id) do nothing;
      perform public.offer_tuition_log_add(new.application_id, x.course_id, 'saved_with_offer', null,
        jsonb_build_object('choice', 'agency', 'scholarshipName', g.scholarship_name, 'scholarshipCents', g.scholarship_cents), 'Agency default scholarship pre-filled on the offer');
    end loop;
  end if;
  insert into public.tuition_promo_code_uses(code_id, application_id, course_id, offer_letter_id)
  select t.promo_code_id, t.application_id, t.course_id, new.id from public.offer_course_tuition t
   where t.application_id = new.application_id and t.choice = 'promo' and t.promo_code_id is not null
  on conflict (code_id, application_id, course_id) do update set offer_letter_id = excluded.offer_letter_id, used_at = now();
  return null;
end $$;
revoke all on function public.offer_letters_tuition_saved() from public, anon, authenticated;
create trigger offer_letters_tuition_saved after insert on public.enrollment_offer_letters for each row execute function public.offer_letters_tuition_saved();

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Promo codes and the agency default scholarship: the CEO or a user with "Scholarships & promo codes".
create or replace function public.tuition_promo_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); c public.tuition_promo_codes; v_code text; v_amount bigint; v_from date; v_to date; v_max integer; v_course text; v_before jsonb;
begin
  if p_action = 'list' then
    if not (public.finance_role('scholarships') or public.portal_is_slit_admin()) then raise exception 'Staff only.' using errcode = '42501'; end if;
    return jsonb_build_object('canEdit', public.finance_role('scholarships'), 'codes', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name,
        'amountCents', p.amount_cents, 'courseId', p.course_id, 'courseCode', (select code from public.cms_courses where id = p.course_id), 'validFrom', p.valid_from,
        'validTo', p.valid_to, 'maxUses', p.max_uses, 'uses', (select count(*) from public.tuition_promo_code_uses u where u.code_id = p.id), 'active', p.active,
        'updatedBy', coalesce(p.updated_by_name, p.created_by_name), 'updatedAt', p.updated_at) order by p.active desc, p.code) from public.tuition_promo_codes p), '[]'::jsonb));
  end if;
  if not public.finance_role('scholarships') then raise exception 'Only the CEO, or a user the CEO allowed ("Scholarships & promo codes"), manages promo codes.' using errcode = '42501'; end if;
  if p_action = 'save' then
    v_code := upper(btrim(coalesce(d->>'code', '')));
    if v_code !~ '^[A-Z0-9][A-Z0-9_-]{1,39}$' then raise exception 'The code is 2 to 40 letters, numbers, - or _.' using errcode = '22023'; end if;
    if nullif(btrim(coalesce(d->>'name', '')), '') is null then raise exception 'Give the scholarship a name.' using errcode = '22023'; end if;
    begin v_amount := (d->>'amountCents')::bigint; exception when others then v_amount := null; end;
    if coalesce(v_amount, 0) <= 0 then raise exception 'Enter the amount off the tuition.' using errcode = '22023'; end if;
    begin v_from := nullif(d->>'validFrom', '')::date; v_to := nullif(d->>'validTo', '')::date; v_max := nullif(d->>'maxUses', '')::integer;
    exception when others then raise exception 'Enter the dates as dates and the maximum uses as a number.' using errcode = '22023'; end;
    if v_from is not null and v_to is not null and v_to < v_from then raise exception 'The end date is before the start date.' using errcode = '22023'; end if;
    v_course := nullif(d->>'courseId', '');
    if v_course is not null and not exists (select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
    if nullif(d->>'id', '') is not null then
      select * into c from public.tuition_promo_codes where id = (d->>'id')::uuid for update;
      if c.id is null then raise exception 'Promo code not found.' using errcode = 'P0002'; end if;
      v_before := to_jsonb(c);
      update public.tuition_promo_codes set code = v_code, name = btrim(d->>'name'), amount_cents = v_amount, course_id = v_course, valid_from = v_from, valid_to = v_to,
        max_uses = v_max, active = coalesce((d->>'active')::boolean, active), updated_by_name = public.payment_staff_name(), updated_at = now() where id = c.id returning * into c;
    else
      insert into public.tuition_promo_codes(code, name, amount_cents, course_id, valid_from, valid_to, max_uses, active, created_by, created_by_name, updated_by_name)
      values (v_code, btrim(d->>'name'), v_amount, v_course, v_from, v_to, v_max, coalesce((d->>'active')::boolean, true), auth.uid(), public.payment_staff_name(), public.payment_staff_name())
      returning * into c;
    end if;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
    values (auth.uid(), public.payment_staff_name(), 'finance', 'promo_code_saved', 'promo_code', c.id::text, jsonb_build_object('before', v_before, 'after', to_jsonb(c)));
    return public.tuition_promo_admin('list');
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;
revoke all on function public.tuition_promo_admin(text, jsonb) from public, anon;
grant execute on function public.tuition_promo_admin(text, jsonb) to authenticated;

create or replace function public.agency_scholarship_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); g public.agencies; v_name text; v_cents bigint;
begin
  if not (public.finance_role('scholarships') or public.portal_is_slit_admin() or public.cms_is_admin()) then raise exception 'Staff only.' using errcode = '42501'; end if;
  select * into g from public.agencies where id = nullif(d->>'agencyId', '')::uuid for update;
  if g.id is null then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if p_action = 'set' then
    if not public.finance_role('scholarships') then raise exception 'Only the CEO, or a user the CEO allowed ("Scholarships & promo codes"), sets the default scholarship.' using errcode = '42501'; end if;
    v_name := nullif(btrim(coalesce(d->>'name', '')), '');
    begin v_cents := nullif(d->>'amountCents', '')::bigint; exception when others then raise exception 'Enter the amount as a number.' using errcode = '22023'; end;
    if (v_name is null) <> (v_cents is null) then raise exception 'Give both the scholarship name and its amount, or clear both.' using errcode = '22023'; end if;
    if v_cents is not null and v_cents <= 0 then raise exception 'Enter an amount above $0.' using errcode = '22023'; end if;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, agency_id, detail)
    values (auth.uid(), public.payment_staff_name(), 'finance', 'agency_scholarship_set', 'agency', g.id::text, g.id,
      jsonb_build_object('before', jsonb_build_object('name', g.scholarship_name, 'cents', g.scholarship_cents), 'after', jsonb_build_object('name', v_name, 'cents', v_cents)));
    update public.agencies set scholarship_name = v_name, scholarship_cents = v_cents, scholarship_set_by_name = public.payment_staff_name(), scholarship_set_at = now()
     where id = g.id returning * into g;
  elsif p_action <> 'get' then
    raise exception 'Unknown action %', p_action using errcode = '22023';
  end if;
  return jsonb_build_object('agencyId', g.id, 'name', g.scholarship_name, 'amountCents', g.scholarship_cents, 'setBy', g.scholarship_set_by_name, 'setAt', g.scholarship_set_at,
    'canEdit', public.finance_role('scholarships'));
end $$;
revoke all on function public.agency_scholarship_admin(text, jsonb) from public, anon;
grant execute on function public.agency_scholarship_admin(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- The plan follows the signed offer: fitted on creation, the LAST instalments first.
create or replace function public.payment_plan_fit_to_offer(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; v_target bigint; v_sum bigint; v_diff bigint; x record; v_cut bigint; v_last uuid; v_before jsonb;
begin
  select * into pl from public.student_payment_plans where id = p_plan for update;
  if pl.id is null or pl.status <> 'draft' then return null; end if;
  v_target := nullif(pl.loo_tuition_cents, 0);
  select coalesce(sum(amount_cents), 0) into v_sum from public.payment_plan_instalments
   where plan_id = pl.id and kind = 'tuition' and removed_at is null and excluded_at is null and stage <> 'cancelled';
  if v_target is null or v_sum = 0 or v_sum = v_target then return jsonb_build_object('fitted', false, 'libraryCents', v_sum, 'offerCents', v_target); end if;
  v_before := (select jsonb_agg(jsonb_build_object('id', i.id, 'dueDate', i.due_date, 'amountCents', i.amount_cents) order by i.due_date, i.seq)
                 from public.payment_plan_instalments i where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null);
  v_diff := v_sum - v_target;
  if v_diff > 0 then
    for x in select i.id, i.amount_cents from public.payment_plan_instalments i
              where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled'
              order by i.due_date desc, i.seq desc loop
      exit when v_diff <= 0;
      v_cut := least(x.amount_cents, v_diff);
      update public.payment_plan_instalments set amount_cents = amount_cents - v_cut, updated_by_name = 'Fitted to the offer tuition', updated_at = now() where id = x.id;
      v_diff := v_diff - v_cut;
    end loop;
  else
    select i.id into v_last from public.payment_plan_instalments i
     where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled' order by i.due_date desc, i.seq desc limit 1;
    update public.payment_plan_instalments set amount_cents = amount_cents - v_diff, updated_by_name = 'Fitted to the offer tuition', updated_at = now() where id = v_last;
  end if;
  update public.student_payment_plans set total_cents = v_target, updated_at = now() where id = pl.id;
  perform public.payment_plan_log(pl.id, null, 'fitted_to_offer', null, jsonb_build_object('libraryCents', v_sum, 'offerCents', v_target, 'source', pl.loo_source,
    'before', v_before, 'zeroRows', (select count(*) from public.payment_plan_instalments z where z.plan_id = pl.id and z.kind = 'tuition' and z.removed_at is null
       and z.excluded_at is null and z.amount_cents = 0)));
  return jsonb_build_object('fitted', true, 'libraryCents', v_sum, 'offerCents', v_target);
end $$;
revoke all on function public.payment_plan_fit_to_offer(uuid) from public, anon, authenticated;

select pg_temp.ot_patch('public.payment_plan_make_draft(uuid,uuid,boolean)', array[
$a$    perform public.payment_plan_rows_from_template(pl.id, t.id);$a$,
$b$    perform public.payment_plan_rows_from_template(pl.id, t.id);
    -- OFFER-TUITION (owner 2026-12-14): the total = the signed offer's tuition; the difference comes off the last instalments first.
    update public.student_payment_plans set template_total_cents = (select coalesce(sum(i.amount_cents), 0) from public.payment_plan_instalments i
      where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null) where id = pl.id and template_total_cents is null;
    perform public.payment_plan_fit_to_offer(pl.id);$b$]);

/** $0 instalments of a draft are removed (excluded, logged): an Admin / RTO Manager / CEO, or the induction itself. */
create or replace function public.payment_plan_exclude_zero(p_plan uuid, p_by text) returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.payment_plan_instalments set excluded_at = now(), excluded_by_name = p_by, exclude_reason = '$0 after fitting the plan to the offer tuition',
    updated_by_name = p_by, updated_at = now()
   where plan_id = p_plan and kind = 'tuition' and removed_at is null and excluded_at is null and amount_cents = 0
     and plan_id in (select id from public.student_payment_plans where status = 'draft');
  get diagnostics n = row_count;
  if n > 0 then perform public.payment_plan_log(p_plan, null, 'zero_removed', null, jsonb_build_object('rows', n, 'by', p_by)); end if;
  return n;
end $$;
revoke all on function public.payment_plan_exclude_zero(uuid, text) from public, anon, authenticated;

create or replace function public.payment_plan_remove_zero(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not (public.finance_role('admin') or public.finance_role('rto_manager') or public.finance_role('ceo')) then
    raise exception 'An Admin, the RTO Manager or the CEO removes $0 instalments.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.student_payment_plans where id = p_plan and status = 'draft') then raise exception 'Only a draft plan has $0 instalments to remove.' using errcode = '22023'; end if;
  perform public.payment_plan_exclude_zero(p_plan, public.payment_staff_name());
  return public.payment_plan_full_json(p_plan);
end $$;
revoke all on function public.payment_plan_remove_zero(uuid) from public, anon;
grant execute on function public.payment_plan_remove_zero(uuid) to authenticated;

select pg_temp.ot_patch('public.payment_plan_from_loo(uuid)', array[
$a$  chk := public.payment_plan_checks(v_plan);$a$,
$b$  perform public.payment_plan_exclude_zero(v_plan, 'Induction'); -- OFFER-TUITION: $0 rows left by fitting the plan to the offer
  chk := public.payment_plan_checks(v_plan);$b$]);

-- Activation: the plan matches the signed offer, or the CEO approves the difference (the RTO Manager still approves a plan past the Qualification end).
select pg_temp.ot_patch('public.payment_plan_checks(uuid)', array[
$a$    v_errors := v_errors || to_jsonb('Every instalment needs a positive amount (exclude the ones you do not want).'::text);$a$,
$b$    v_errors := v_errors || to_jsonb('Remove the $0 instalments (Remove $0 instalments), or give every instalment a positive amount.'::text);$b$,
$a$    v_errors := v_errors || to_jsonb(format('The instalments add up to %s; the agreed Letter of Offer tuition is %s (difference %s).', public.payment_money(v_revised),$a$,
$b$    v_warn := v_warn || to_jsonb(format('The instalments add up to %s; the signed offer''s tuition is %s (difference %s): the CEO approves this plan before it is activated.', public.payment_money(v_revised),$b$,
$a$'revisedTotalCents', v_revised,$a$,
$b$'revisedTotalCents', v_revised, 'zeroRows', (select count(*) from public.payment_plan_instalments z where z.plan_id = pl.id and z.kind = 'tuition' and z.removed_at is null
      and z.excluded_at is null and z.amount_cents = 0),$b$]);

create or replace function public.payment_plan_end_approval(p_plan uuid, p_loo jsonb default null::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl public.student_payment_plans; l jsonb; v_end date; v_last date; v_fp text; a public.finance_approvals; v_status text := 'none'; v_sum bigint; v_loo bigint;
  v_past boolean; v_diff boolean; v_roles text[] := '{}';
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then return null; end if;
  l := coalesce(p_loo, public.payment_loo_tuition(pl.intake_enrolment_id));
  v_end := nullif(l->>'courseEnd', '')::date;
  v_loo := nullif((l->>'cents')::bigint, 0);
  select max(i.due_date), coalesce(sum(i.amount_cents), 0) into v_last, v_sum from public.payment_plan_instalments i
   where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  v_fp := public.payment_plan_fingerprint(pl.id);
  select * into a from public.finance_approvals where subject_type = 'plan_activation' and subject_id = pl.id and status <> 'cancelled'
   order by round desc, step desc limit 1;
  if a.id is not null then
    v_status := case when a.status in ('pending', 'waiting', 'approved') and a.action is distinct from 'activate:' || v_fp then 'changed' else a.status end;
  end if;
  -- rule-policy: technical plan-qual-end PLAN-QUAL-END (owner 2026-12-10, chart 05A): a draft whose last due date is after the Qualification end needs the RTO Manager; no configurable value.
  v_past := pl.status = 'draft' and v_end is not null and v_last > v_end;
  -- rule-policy: technical offer-tuition OFFER-TUITION (owner 2026-12-14, answer 1): a draft whose total differs from the signed offer's tuition needs the CEO; no configurable value.
  v_diff := pl.status = 'draft' and v_loo is not null and v_sum > 0 and v_sum <> v_loo;
  if v_past then v_roles := v_roles || 'rto_manager'::text; end if;
  if v_diff then v_roles := v_roles || 'ceo'::text; end if;
  return jsonb_build_object('needed', v_past or v_diff, 'pastEnd', v_past, 'tuitionDiffers', v_diff, 'qualificationEnd', v_end, 'lastDue', v_last,
    'planCents', v_sum, 'offerCents', v_loo, 'roles', to_jsonb(v_roles), 'status', v_status,
    'askedBy', a.requested_by_name, 'askedAt', a.requested_at, 'decidedBy', a.decided_by_name, 'decidedAt', a.decided_at, 'comments', a.comments);
end $$;

select pg_temp.ot_patch('public.payment_plan_activate(uuid)', array[
$a$      raise exception 'The last instalment (%) is due after the Qualification end (%): the RTO Manager approves this plan first (Fees & payments: Ask the RTO Manager).',
        public.payment_day((chk->'endApproval'->>'lastDue')::date), public.payment_day((chk->'endApproval'->>'qualificationEnd')::date) using errcode = '22023';$a$,
$b$      raise exception 'This plan needs approval before it is activated: %. Send it from Fees & payments (Ask for approval).',
        concat_ws('; ', case when (chk->'endApproval'->>'pastEnd')::boolean then format('the last instalment (%s) is due after the Qualification end (%s): the RTO Manager',
            public.payment_day((chk->'endApproval'->>'lastDue')::date), public.payment_day((chk->'endApproval'->>'qualificationEnd')::date)) end,
          case when (chk->'endApproval'->>'tuitionDiffers')::boolean then format('the total (%s) differs from the signed offer''s tuition (%s): the CEO',
            public.payment_money((chk->'endApproval'->>'planCents')::bigint), public.payment_money((chk->'endApproval'->>'offerCents')::bigint)) end) using errcode = '22023';$b$]);

create or replace function public.payment_plan_request_activation(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; chk jsonb; ea jsonb; v_roles text[];
begin
  perform public.finance_require(array['admin'], 'ask for approval of a student plan');
  select * into pl from public.student_payment_plans where id = p_plan for update;
  if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  if pl.status <> 'draft' then raise exception 'Only a draft plan is sent for approval.' using errcode = '22023'; end if;
  chk := public.payment_plan_checks(pl.id);
  if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;
  ea := chk->'endApproval';
  if not coalesce((ea->>'needed')::boolean, false) then
    raise exception 'The plan matches the signed offer and ends by the Qualification end: activate it (no approval needed).' using errcode = '22023';
  end if;
  if ea->>'status' in ('pending', 'waiting') then raise exception 'This plan is already waiting for approval.' using errcode = '23505'; end if;
  select array_agg(r order by case r when 'rto_manager' then 1 else 2 end) into v_roles from jsonb_array_elements_text(ea->'roles') r;
  perform public.finance_approval_request('plan_activation', pl.id, 'activate:' || public.payment_plan_fingerprint(pl.id), v_roles,
    format('Payment plan for %s (%s): %s instalments, %s.%s%s',
      (select full_name from public.enrollment_students where id = pl.student_id), (select code from public.cms_courses where id = pl.course_id), chk->>'instalments',
      public.payment_money((chk->>'revisedTotalCents')::bigint),
      case when (ea->>'pastEnd')::boolean then format(' The last instalment (%s) is due after the Qualification end (%s).', public.payment_day((ea->>'lastDue')::date),
        public.payment_day((ea->>'qualificationEnd')::date)) else '' end,
      case when (ea->>'tuitionDiffers')::boolean then format(' The total differs from the signed offer''s tuition (%s, difference %s).', public.payment_money((ea->>'offerCents')::bigint),
        public.payment_money((ea->>'planCents')::bigint - (ea->>'offerCents')::bigint)) else '' end),
    '/admin/students/' || pl.student_id || '?tab=payments');
  perform public.payment_plan_log(pl.id, null, 'activation_requested', null, ea);
  return public.payment_plan_full_json(pl.id);
end $$;

select pg_temp.ot_patch('public.finance_decided_plan_activation(uuid,text,text,text)', array[
$a$The draft plan changed after the RTO Manager was asked: reject this and ask again from the plan.$a$,
$b$The draft plan changed after approval was asked: reject this and ask again from the plan.$b$]);

-- After activation: a change that keeps the total tuition and the Qualification end is applied at once (logged); a change of the total, or a
-- last due date moved past the Qualification end, waits for the CEO (CEO-PLAN-CHANGES). Commission switches,
-- charges and credit notes stay CEO-only.
create or replace function public.payment_variation_check(p_plan uuid, p_rows jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c jsonb := public.payment_variation_check_routes(p_plan, p_rows); v_roles text[] := '{}';
begin
  -- rule-policy: technical offer-tuition OFFER-TUITION (owner 2026-12-14, answer 3): the same total needs no approval; another total or past the Qualification end the CEO; no configurable value.
  if coalesce((c->>'pastEnd')::boolean, false) or (c->>'totalAfterCents')::bigint is distinct from (c->>'totalBeforeCents')::bigint then v_roles := array['ceo']; end if;
  return c || jsonb_build_object('free', cardinality(v_roles) = 0, 'roles', to_jsonb(v_roles),
    'reasons', coalesce((select jsonb_agg(to_jsonb(replace(regexp_replace(r, ' \((CEO approval|authorised review)\)', '', 'g'), ': RTO Manager approval.', '.')))
                         from jsonb_array_elements_text(c->'reasons') r), '[]'::jsonb));
end $$;
revoke all on function public.payment_variation_check(uuid, jsonb) from public, anon;
grant execute on function public.payment_variation_check(uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- COURSE-DELETE-LOG (owner 2026-12-14, after the unexplained 08:29 UTC course wipe): every delete statement on cms_courses writes
-- portal_audit_log (who, when, how many, which), whatever the path, also with triggers switched off (enable always). Cascades are unchanged.
create or replace function public.cms_courses_delete_log() returns trigger language plpgsql security definer set search_path = public as $$
declare n integer; v_codes jsonb;
begin
  select count(*), jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code) order by o.code) into n, v_codes from old_rows o;
  if coalesce(n, 0) = 0 then return null; end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), coalesce(nullif(auth.jwt() ->> 'email', ''), session_user::text), case when auth.uid() is null then 'database' else 'staff' end,
    case when n > 1 then 'courses_bulk_deleted' else 'course_row_deleted' end, 'course', case when n = 1 then v_codes->0->>'id' else 'bulk' end,
    jsonb_build_object('rows', n, 'courses', v_codes, 'dbUser', session_user, 'application', current_setting('application_name', true),
      'query', left(current_query(), 1000)));
  return null;
end $$;
revoke all on function public.cms_courses_delete_log() from public, anon, authenticated;
drop trigger if exists cms_courses_delete_log on public.cms_courses;
create trigger cms_courses_delete_log after delete on public.cms_courses referencing old table as old_rows for each statement execute function public.cms_courses_delete_log();
alter table public.cms_courses enable always trigger cms_courses_delete_log;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Student Offer Letter v5 (owner answer 9): a copy of the live template with the tuition breakdown under the course table, saved
-- inactive (status archived) for the owner to review and publish; v4 stays live. Skipped where the template is not there (lab).
do $v5$
declare t hr.sign_templates; v_anchor text := '<p>{{/each}}</p></td></tr></tbody></table>'; n integer; v_body text;
begin
  select * into t from hr.sign_templates where category = 'student_offer_letter' and name = 'Student Offer Letter' and status = 'active' and deleted_at is null;
  if t.id is null or exists (select 1 from hr.sign_templates where name = 'Student Offer Letter v5 (draft)' and deleted_at is null) then return; end if;
  n := (length(t.body_html) - length(replace(t.body_html, v_anchor, ''))) / length(v_anchor);
  if n < 1 then raise notice 'OFFER-TUITION: v5 not made (course table end not found)'; return; end if;
  v_body := overlay(t.body_html placing v_anchor
    || '<p><strong>Tuition and scholarship</strong></p>'
    || '<table style="border-collapse:collapse;width:100%"><tbody>'
    || '<tr><td style="border:1px solid #808080"><p><strong>Course</strong></p></td><td style="border:1px solid #808080"><p><strong>Standard tuition</strong></p></td>'
    || '<td style="border:1px solid #808080"><p><strong>Scholarship</strong></p></td><td style="border:1px solid #808080"><p><strong>Scholarship amount</strong></p></td>'
    || '<td style="border:1px solid #808080"><p><strong>Final tuition</strong></p></td></tr>'
    || '<tr><td colspan="5" style="border:1px solid #808080"><p>{{#each courses}}</p></td></tr>'
    || '<tr><td style="border:1px solid #808080"><p>{{course.code}}</p></td><td style="border:1px solid #808080"><p>{{fees.standard_tuition}}</p></td>'
    || '<td style="border:1px solid #808080"><p>{{fees.scholarship_label}}</p></td><td style="border:1px solid #808080"><p>{{fees.scholarship_amount}}</p></td>'
    || '<td style="border:1px solid #808080"><p>{{fees.tuition}}</p></td></tr>'
    || '<tr><td colspan="5" style="border:1px solid #808080"><p>{{/each}}</p></td></tr></tbody></table>'
    from position(v_anchor in t.body_html) for length(v_anchor));
  insert into hr.sign_templates(name, title, body, created_by, kind, audience, category, status, version, roles, fields, signing_mode, expiry_days, reminder_days,
    body_html, subject, is_default, header_html, footer_html, bracket_variables, payment_enabled, payment_amount_cents, payment_currency, payment_description, payment_timing,
    header_later_html, use_letterhead)
  values ('Student Offer Letter v5 (draft)', t.title, t.body, t.created_by, t.kind, t.audience, t.category, 'archived', 1, t.roles, t.fields, t.signing_mode, t.expiry_days,
    t.reminder_days, v_body, t.subject, false, t.header_html, t.footer_html, t.bracket_variables, t.payment_enabled, t.payment_amount_cents, t.payment_currency,
    t.payment_description, t.payment_timing, t.header_later_html, t.use_letterhead);
end $v5$;
