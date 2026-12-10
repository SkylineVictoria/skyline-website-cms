-- PLAN-SIDE (owner 2026-12-10): a library plan is for CoE students, VoE students or Both. The offer letter and the induction take the active
-- plan of the course that matches the student's side (the study side of their intake); when more than one active plan matches, staff choose:
-- in the offer letter (stored per application course, application_course_plan_choices) and, at induction, in the student's Fees & payments
-- (Create plan). The Letter of Offer's plan stays the plan used at induction (as before). The library preview checks a CoE / VoE plan only
-- against the intakes of its own side; the approval summary names the side.
-- Functions are patched in place from their hosted bodies (md5 checked 2026-12-10; application_letter_course differs between lab and hosted
-- outside the patched line, which is the same in both); each anchor must match once.
-- AVETMISS: no impact (plans and offer-letter plan choices do not feed NAT files; intakes are only read).

create function pg_temp.side_patch(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); k integer; n integer;
begin
  for k in 1 .. cardinality(p_pairs) / 2 loop
    n := (length(d) - length(replace(d, p_pairs[2 * k - 1], ''))) / greatest(length(p_pairs[2 * k - 1]), 1);
    if n <> 1 then raise exception 'PLAN-SIDE: anchor % of % matched % times', k, p_fn, n; end if;
    d := replace(d, p_pairs[2 * k - 1], p_pairs[2 * k]);
  end loop;
  execute d;
end $f$;

-- rule-policy: technical plan-side PLAN-SIDE (owner 2026-12-10): a library plan is for CoE, VoE or Both students (existing plans: Both); no configurable value.
alter table public.payment_plan_templates add column study_load text not null default 'both';
alter table public.payment_plan_templates add constraint payment_plan_templates_study_load_check check (study_load in ('coe', 'voe', 'both'));
comment on column public.payment_plan_templates.study_load is 'PLAN-SIDE: the students the plan is for: coe, voe or both.';

/** Staff's choice of library plan for one course of an application, when more than one active plan matches the student's side. */
create table public.application_course_plan_choices (
  application_course_id uuid primary key references public.enrollment_application_courses(id) on delete cascade,
  template_id uuid not null references public.payment_plan_templates(id),
  chosen_by uuid,
  chosen_by_name text,
  chosen_at timestamptz not null default now()
);
alter table public.application_course_plan_choices enable row level security;
revoke all on public.application_course_plan_choices from anon, authenticated;
select public.admin_view_attach('public.application_course_plan_choices');

/** The student's side of an intake: coe, voe, or null when the intake has no side. */
create or replace function public.payment_side_of_intake(p_intake uuid) returns text language sql stable security definer set search_path = public as $$
  select case when lower(i.study_load) in ('coe', 'voe') then lower(i.study_load) end from public.course_intakes i where i.id = p_intake;
$$;

/** The active library plans of a course for a side (null side: every active plan), newest approval first. */
create or replace function public.payment_course_plans(p_course text, p_load text) returns setof public.payment_plan_templates language sql stable security definer set search_path = public as $$
  -- rule-policy: technical plan-side PLAN-SIDE (owner 2026-12-10): a CoE student matches CoE and Both plans, a VoE student VoE and Both; no configurable value.
  select t.* from public.payment_plan_templates t
  where t.course_id = p_course and t.status = 'active' and t.frequency is not null and (p_load is null or t.study_load in (p_load, 'both'))
  order by t.approved_at desc nulls last, t.version desc;
$$;

/** The one active plan matching the side; null when none or more than one matches (then staff choose). */
create or replace function public.payment_course_library_plan(p_course text, p_load text) returns uuid language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then (array_agg(x.id))[1] end from public.payment_course_plans(p_course, p_load) x;
$$;
create or replace function public.payment_course_library_plan(p_course text) returns uuid language sql stable security definer set search_path = public as $$
  select public.payment_course_library_plan(p_course, null::text);
$$;

/** The plan of an application course: staff's choice while it is still active and matches, else the one matching plan. */
create or replace function public.application_course_plan(p_ac uuid, p_course text, p_intake uuid) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select ch.template_id from public.application_course_plan_choices ch
      where ch.application_course_id = p_ac and ch.template_id in (select x.id from public.payment_course_plans(p_course, public.payment_side_of_intake(p_intake)) x)),
    public.payment_course_library_plan(p_course, public.payment_side_of_intake(p_intake)));
$$;

/** Offer letter drawer: per course of the application, the student's side, the matching active plans and the plan the letter will use. */
create or replace function public.application_course_plan_options(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.cms_is_admin() or public.portal_is_slit_admin()) then raise exception 'Administrator access required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('applicationCourseId', ac.id, 'courseId', ac.course_id, 'title', ac.course_title,
      'side', public.payment_side_of_intake(ac.intake_id),
      'chosenId', (select ch.template_id from public.application_course_plan_choices ch where ch.application_course_id = ac.id),
      'planId', public.application_course_plan(ac.id, ac.course_id, ac.intake_id),
      'options', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'version', x.version, 'studyLoad', x.study_load,
          'instalments', x.instalments, 'totalCents', coalesce(x.fee_override_cents, x.fee_cents)) order by x.name)
        from public.payment_course_plans(ac.course_id, public.payment_side_of_intake(ac.intake_id)) x), '[]'::jsonb)) order by ac.created_at)
    from public.enrollment_application_courses ac where ac.application_id = p_application and ac.course_id is not null), '[]'::jsonb);
end $$;

/** Staff choose the library plan for one course of an application (null clears the choice). */
create or replace function public.application_course_plan_set(p_course uuid, p_template uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare ac public.enrollment_application_courses;
begin
  if not (public.cms_is_admin() or public.portal_is_slit_admin()) then raise exception 'Administrator access required' using errcode = '42501'; end if;
  select * into ac from public.enrollment_application_courses where id = p_course;
  if ac.id is null then raise exception 'Course on this application not found' using errcode = 'P0002'; end if;
  if p_template is null then
    delete from public.application_course_plan_choices where application_course_id = ac.id;
  else
    if not exists (select 1 from public.payment_course_plans(ac.course_id, public.payment_side_of_intake(ac.intake_id)) x where x.id = p_template) then
      raise exception 'Choose an active plan of this course for the student''s side (%).', coalesce(replace(replace(public.payment_side_of_intake(ac.intake_id), 'coe', 'CoE'), 'voe', 'VoE'), 'CoE or VoE')
        using errcode = '22023';
    end if;
    insert into public.application_course_plan_choices(application_course_id, template_id, chosen_by, chosen_by_name)
    values (ac.id, p_template, auth.uid(), public.payment_staff_name())
    on conflict (application_course_id) do update set template_id = excluded.template_id, chosen_by = excluded.chosen_by, chosen_by_name = excluded.chosen_by_name, chosen_at = now();
  end if;
  return public.application_course_plan_options(ac.application_id);
end $$;

revoke all on function public.payment_side_of_intake(uuid), public.payment_course_plans(text, text), public.payment_course_library_plan(text, text),
  public.application_course_plan(uuid, text, uuid), public.application_course_plan_options(uuid), public.application_course_plan_set(uuid, uuid) from public, anon;
revoke all on function public.payment_side_of_intake(uuid), public.payment_course_plans(text, text), public.payment_course_library_plan(text, text),
  public.application_course_plan(uuid, text, uuid) from authenticated;
grant execute on function public.application_course_plan_options(uuid), public.application_course_plan_set(uuid, uuid) to authenticated;

-- the offer letter: records the plan of each course (staff's choice, else the one matching the side)
create or replace function public.offer_letter_plan_templates() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.plan_templates is null then
    select jsonb_object_agg(ac.course_id, public.application_course_plan(ac.id, ac.course_id, ac.intake_id)) into new.plan_templates
    from public.enrollment_application_courses ac where ac.application_id = new.application_id and ac.course_id is not null
      and public.application_course_plan(ac.id, ac.course_id, ac.intake_id) is not null;
  end if;
  return new;
end $function$;

select pg_temp.side_patch('public.application_letter_course(enrollment_application_courses,text,cms_settings,text)', array[
$a$if c.id is not null and public.payment_course_library_plan(c.id) is not null then raw := coalesce(public.payment_template_summary(public.payment_course_library_plan(c.id), v_start), ''); src := 'Finance › Plan library: ' || (select t.name || ' v' || t.version from public.payment_plan_templates t where t.id = public.payment_course_library_plan(c.id)); else$a$,
$b$if c.id is not null and public.application_course_plan(p_ac.id, c.id, p_ac.intake_id) is not null then raw := coalesce(public.payment_template_summary(public.application_course_plan(p_ac.id, c.id, p_ac.intake_id), v_start), ''); src := 'Finance › Plan library: ' || (select t.name || ' v' || t.version from public.payment_plan_templates t where t.id = public.application_course_plan(p_ac.id, c.id, p_ac.intake_id)); elsif c.id is not null and (select count(*) from public.payment_course_plans(c.id, public.payment_side_of_intake(p_ac.intake_id))) > 1 then raw := ''; src := 'Finance › Plan library: more than one active plan matches the student''s side: choose the payment plan in the offer letter'; else$b$]);

-- the induction: the Letter of Offer's plan, else the one plan matching the student's side; a draft made by staff is used as it is
create or replace function public.payment_plan_from_loo(p_enrolment uuid) returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare e public.intake_enrolments; l jsonb; v_t uuid; v_plan uuid; chk jsonb; v_code text; v_side text; v_n integer;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  v_code := (select code from public.cms_courses where id = e.course_id);
  v_side := public.payment_side_of_intake(e.intake_id);
  l := public.payment_loo_tuition(e.id);
  select id into v_plan from public.student_payment_plans where intake_enrolment_id = e.id and status = 'draft';
  if v_plan is null then
    v_t := coalesce(nullif(l->>'planTemplateId', '')::uuid, public.payment_course_library_plan(e.course_id, v_side));
    if v_t is null then
      select count(*) into v_n from public.payment_course_plans(e.course_id, v_side);
      if v_n > 1 then
        raise exception 'Induction needs the student''s payment plan, and % has % active plans for % students in Finance › Plan library: choose one in the student''s Fees & payments (Create plan), then record the induction.',
          v_code, v_n, coalesce(replace(replace(v_side, 'coe', 'CoE'), 'voe', 'VoE'), 'its') using errcode = '23514';
      end if;
      raise exception 'Induction needs the student''s payment plan, and % has no plan% in Finance › Plan library: add one, or make the plan in the student''s Fees & payments.', v_code,
        case when v_side is not null then ' for ' || replace(replace(v_side, 'coe', 'CoE'), 'voe', 'VoE') || ' students' else '' end using errcode = '23514';
    end if;
    v_plan := public.payment_plan_make_draft(e.id, v_t, true);
  else
    v_t := (select template_id from public.student_payment_plans where id = v_plan);
  end if;
  chk := public.payment_plan_checks(v_plan);
  if jsonb_array_length(chk->'errors') > 0 then
    raise exception 'Induction needs the student''s payment plan (%): %. Fix it in the student''s Fees & payments, then record the induction.', v_code, rtrim(chk->'errors'->>0, '.')
      using errcode = '23514';
  end if;
  perform public.payment_plan_activate(v_plan);
  perform public.payment_plan_log(v_plan, null, 'from_loo', null, jsonb_build_object('templateId', v_t, 'letterId', l->>'letterId'));
  return v_plan;
end $function$;

-- the library: the side is saved, copied, shown, previewed against its own intakes and named in the approval summary
create or replace function public.payment_template_def(t payment_plan_templates) returns jsonb language sql stable as $function$
  select jsonb_build_object('templateId', t.id, 'lineageId', t.lineage_id, 'name', t.name, 'courseId', t.course_id, 'amountCents', t.amount_cents, 'frequency', t.frequency,
    'customDays', t.custom_days, 'balancePosition', t.balance_position, 'issueDaysBefore', t.issue_days_before, 'feeOverrideCents', t.fee_override_cents,
    'feeOverrideReason', t.fee_override_reason, 'description', t.description, 'calcMode', t.calc_mode, 'instalmentCount', t.instalment_count, 'rows', t.custom_rows,
    'studyLoad', t.study_load);
$function$;

select pg_temp.side_patch('public.payment_template_json(uuid,boolean)', array[
$a$'calcMode', t.calc_mode, 'instalmentCount', t.instalment_count, 'customRows', t.custom_rows,$a$,
$b$'calcMode', t.calc_mode, 'instalmentCount', t.instalment_count, 'customRows', t.custom_rows, 'studyLoad', t.study_load,$b$]);

select pg_temp.side_patch('public.payment_template_preview(jsonb,date,date)', array[
$a$     where i.course_id = v_course and i.start_date = v_start and not coalesce(i.ongoing, false) and i.end_date is not null and i.archived_at is null and i.is_active;$a$,
$b$     where i.course_id = v_course and i.start_date = v_start and not coalesce(i.ongoing, false) and i.end_date is not null and i.archived_at is null and i.is_active
       and (coalesce(nullif(p_def->>'studyLoad', ''), 'both') = 'both' or lower(i.study_load) = p_def->>'studyLoad');$b$]);

select pg_temp.side_patch('public.payment_library_admin(text,jsonb)', array[
$a$    v_res := public.payment_library_admin_base('save', d || jsonb_build_object('plan', v_plan || jsonb_build_object('balancePosition', 'last')));$a$,
$b$    if coalesce(nullif(v_plan->>'studyLoad', ''), 'both') not in ('coe', 'voe', 'both') then raise exception 'Choose who the plan is for: CoE, VoE or Both.' using errcode = '22023'; end if;
    v_res := public.payment_library_admin_base('save', d || jsonb_build_object('plan', v_plan || jsonb_build_object('balancePosition', 'last')));$b$,
$a$      custom_rows = case when v_mode = 'custom' then v_plan->'rows' end, balance_position = 'last',$a$,
$b$      custom_rows = case when v_mode = 'custom' then v_plan->'rows' end, balance_position = 'last', study_load = coalesce(nullif(v_plan->>'studyLoad', ''), 'both'),$b$,
$a$    update public.payment_plan_templates n set calc_mode = s.calc_mode, instalment_count = s.instalment_count, custom_rows = s.custom_rows$a$,
$b$    update public.payment_plan_templates n set calc_mode = s.calc_mode, instalment_count = s.instalment_count, custom_rows = s.custom_rows, study_load = s.study_load$b$]);

select pg_temp.side_patch('public.payment_library_admin_base(text,jsonb)', array[
$a$format('Library plan "%s" v%s: %s, %s x %s %s%s', t.name, t.version, (select code from public.cms_courses where id = t.course_id), (v_prev->>'instalments'),$a$,
$b$format('Library plan "%s" v%s: %s (%s), %s x %s %s%s', t.name, t.version, (select code from public.cms_courses where id = t.course_id),
        case t.study_load when 'coe' then 'CoE students' when 'voe' then 'VoE students' else 'CoE and VoE' end, (v_prev->>'instalments'),$b$]);

-- the student's Fees & payments: Create plan lists the active plans matching the student's side
select pg_temp.side_patch('public.student_payment_plan_admin_base(text,jsonb)', array[
$a$'totalCents', coalesce(tt.fee_override_cents, tt.fee_cents), 'instalments', tt.instalments) order by tt.name)$a$,
$b$'totalCents', coalesce(tt.fee_override_cents, tt.fee_cents), 'instalments', tt.instalments, 'studyLoad', tt.study_load) order by tt.name)$b$,
$a$            from public.payment_plan_templates tt where tt.status = 'active' and tt.course_id = q.course_id and tt.frequency is not null), '[]'::jsonb))$a$,
$b$            from public.payment_plan_templates tt where tt.status = 'active' and tt.course_id = q.course_id and tt.frequency is not null
              and (public.payment_side_of_intake(q.intake_id) is null or tt.study_load in (public.payment_side_of_intake(q.intake_id), 'both'))), '[]'::jsonb),
          'side', public.payment_side_of_intake(q.intake_id))$b$]);
