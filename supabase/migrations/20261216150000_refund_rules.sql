-- REFUND-RULES (owner 2026-12-16): the refund amount is calculated from what the student actually paid (the payments ledger, never typed)
-- and the stage of their enrolment, and stored with each refund request (chart 05D: "RTO Manager records policy/version, fees received,
-- lawful retention, proposed refund"):
--   * before the induction is completed: everything paid is refunded except the non-refundable enrolment fee (finance.refund_enrolment_fee, $250);
--   * induction completed, course not started: SLIT keeps finance.refund_induction_kept ($1,000), the rest is refunded;
--   * course started: the charts give no amount: nothing is calculated, the RTO Manager assesses it under the Fee Refund Policy.
-- The RTO Manager sees the breakdown pre-filled and may change the amount only with a reason (kept on the refund, logged by the admin
-- write log); CEO approval and the Accountant's payment are unchanged.
-- Withdrawal (an application or a Qualification) of a student who paid anything opens a refund form in their portal (Fees & payments):
-- refund to the card (only when they paid by Stripe) or a bank transfer (bank details stored encrypted), the reason and their signature;
-- submitting it opens the refund request with the calculated amount. An application withdrawn before the CoE / VoE no longer opens a
-- refund request by itself (the form does); a rejected one still does, now with the calculated amount.
-- AVETMISS impact: none (no NAT field; a withdrawal's outcome is unchanged).
-- rule-policy: operational refund-rules 2026-12-16 owner (REFUND-RULES): the kept amounts are the Business Rules settings finance.refund_enrolment_fee and finance.refund_induction_kept.

-- ------------------------------------------------------------------ settings
do $$ begin
  perform public.business_rule_add_setting('finance.refund_enrolment_fee', 'Refunds: non-refundable enrolment fee ($)', 'Finance & Payments', 'finance', 'refunds', 'number',
    to_jsonb(250), jsonb_build_object('min', 0, 'max', 10000),
    'A student who withdraws before their induction is completed gets back everything they paid except this amount (the enrolment fee). The material fee is refunded.');
  perform public.business_rule_add_setting('finance.refund_induction_kept', 'Refunds: kept when the induction is done but the course does not start ($)', 'Finance & Payments', 'finance', 'refunds', 'number',
    to_jsonb(1000), jsonb_build_object('min', 0, 'max', 100000),
    'A student whose induction is completed but who does not join or start the course gets back everything they paid except this amount.');
end $$;

-- ------------------------------------------------------------------ columns and the refund form
alter table public.finance_refunds add column if not exists stage text check (stage is null or stage in ('before_induction', 'induction_not_started', 'after_start'));
alter table public.finance_refunds add column if not exists paid_cents bigint check (paid_cents is null or paid_cents >= 0);
alter table public.finance_refunds add column if not exists kept_cents bigint check (kept_cents is null or kept_cents >= 0);
alter table public.finance_refunds add column if not exists suggested_cents bigint check (suggested_cents is null or suggested_cents >= 0);
alter table public.finance_refunds add column if not exists rule_text text check (rule_text is null or char_length(rule_text) <= 500);
alter table public.finance_refunds add column if not exists breakdown jsonb;
alter table public.finance_refunds add column if not exists adjust_reason text check (adjust_reason is null or char_length(btrim(adjust_reason)) between 1 and 2000);
alter table public.finance_refunds add column if not exists refund_method text check (refund_method is null or refund_method in ('card', 'bank'));
alter table public.finance_refunds add column if not exists form_id uuid;

create table if not exists public.finance_refund_forms (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id),
  application_id uuid references public.enrollment_applications(id),
  enrolment_id uuid references public.intake_enrolments(id),
  opened_reason text not null check (char_length(opened_reason) between 1 and 200),
  status text not null default 'open' check (status in ('open', 'submitted', 'cancelled')),
  method text check (method is null or method in ('card', 'bank')),
  bank_enc bytea,
  bank_hint text check (bank_hint is null or char_length(bank_hint) <= 100),
  reason text check (reason is null or char_length(btrim(reason)) between 1 and 4000),
  signature text check (signature is null or (signature like 'data:image/%' and char_length(signature) <= 300000)),
  signed_name text check (signed_name is null or char_length(btrim(signed_name)) between 1 and 200),
  submitted_at timestamptz,
  refund_id uuid references public.finance_refunds(id),
  created_at timestamptz not null default now(),
  check (application_id is not null or enrolment_id is not null),
  check (status <> 'submitted' or (method is not null and reason is not null and signature is not null and signed_name is not null and submitted_at is not null and refund_id is not null)),
  check (method is distinct from 'bank' or bank_enc is not null)
);
create index if not exists finance_refund_forms_student on public.finance_refund_forms(student_id, status);
alter table public.finance_refund_forms enable row level security;
revoke all on public.finance_refund_forms from public, anon, authenticated;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'finance_refunds_form_fk') then
    alter table public.finance_refunds add constraint finance_refunds_form_fk foreign key (form_id) references public.finance_refund_forms(id);
  end if;
end $$;
select public.admin_view_attach('public.finance_refund_forms');

-- the refund's own log: calculated, changed by the RTO Manager (with the reason), the student's form
create table if not exists public.finance_refund_log (
  id bigint generated always as identity primary key,
  refund_id uuid not null references public.finance_refunds(id),
  action text not null check (action in ('calculated', 'adjusted', 'form_submitted')),
  reason text check (reason is null or char_length(reason) <= 2000),
  detail jsonb not null default '{}'::jsonb,
  actor uuid,
  actor_name text,
  at timestamptz not null default now()
);
create index if not exists finance_refund_log_refund on public.finance_refund_log(refund_id, at);
alter table public.finance_refund_log enable row level security;
revoke all on public.finance_refund_log from public, anon, authenticated;
select public.admin_view_attach('public.finance_refund_log');

-- the portal notice for an opened form
do $$ declare c record; begin
  for c in select conname, pg_get_constraintdef(oid) def from pg_constraint where conrelid = 'public.payment_plan_notices'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%refund_done%' loop
    if c.def not like '%refund_form%' then
      execute format('alter table public.payment_plan_notices drop constraint %I', c.conname);
      execute format('alter table public.payment_plan_notices add constraint %I %s', c.conname, replace(c.def, '''refund_done''::text', '''refund_done''::text, ''refund_form''::text'));
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ the calculation
/** What the student paid for this application / Qualification (payments ledger, net of refunds already paid), what SLIT keeps by the
 *  rule of the stage, and the refund suggested (less other open refunds of the same enrolment). */
create or replace function public.finance_refund_breakdown(p_student uuid, p_enrolment uuid, p_application uuid, p_except uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_app uuid := p_application; v_paid bigint; v_open bigint; v_kept bigint; v_stage text; v_rule text;
  v_fee bigint := public.rule_int('finance.refund_enrolment_fee', 250)::bigint * 100; v_ind bigint := public.rule_int('finance.refund_induction_kept', 1000)::bigint * 100;
  v_inducted date; v_start date; v_payments jsonb; v_today date := public.course_intake_today();
begin
  if p_enrolment is not null then select * into e from public.intake_enrolments where id = p_enrolment; end if;
  if v_app is null then v_app := e.application_id; end if;
  if e.id is null and v_app is not null then
    select * into e from public.intake_enrolments x where x.application_id = v_app and x.archived_at is null order by x.enrolled_on desc nulls last limit 1;
  end if;
  select coalesce(sum(public.payment_net_cents(y)), 0),
         coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'receiptNumber', y.receipt_number, 'paidAt', y.paid_at, 'netCents', public.payment_net_cents(y),
           'feeType', y.fee_type, 'card', y.source = 'stripe' and y.stripe_payment_intent_id is not null) order by y.paid_at), '[]'::jsonb)
    into v_paid, v_payments
    from public.payments y
   where y.status in ('paid', 'refunded') and (y.ledger or y.subject_type = 'sign_request')
     and ((v_app is not null and y.application_id = v_app) or (e.id is not null and y.intake_enrolment_id = e.id))
     and (p_student is null or y.student_id is null or y.student_id = p_student);
  select coalesce(sum(greatest(coalesce(f.approved_cents, f.assessed_cents, f.suggested_cents, f.requested_cents, 0)
           - coalesce((select sum(t.amount_cents) from public.finance_refund_transactions t where t.refund_id = f.id and t.status = 'succeeded'), 0), 0)), 0)
    into v_open from public.finance_refunds f
   where f.id is distinct from p_except and f.status in ('requested', 'returned', 'pending_ceo', 'approved')
     and ((v_app is not null and f.application_id = v_app) or (e.id is not null and f.enrolment_id = e.id));
  select i.inducted_on into v_inducted from public.application_inductions i where i.application_id = v_app order by i.recorded_at desc limit 1;
  v_start := coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date);
  if v_inducted is null then
    v_stage := 'before_induction'; v_kept := least(v_paid, v_fee);
    v_rule := format('Withdrawal before the induction is completed: everything paid is refunded except the non-refundable enrolment fee (%s).', public.payment_money(v_fee));
  elsif v_start is null or v_start > coalesce(e.withdrawn_on, v_today) then
    v_stage := 'induction_not_started'; v_kept := least(v_paid, v_ind);
    v_rule := format('Induction completed, course not started: SLIT keeps %s, the rest is refunded.', public.payment_money(v_ind));
  else
    v_stage := 'after_start'; v_kept := v_paid;
    v_rule := 'Course started: no amount is calculated. The RTO Manager assesses the refund under the Fee Refund Policy.';
  end if;
  return jsonb_build_object('stage', v_stage, 'rule', v_rule, 'paidCents', v_paid, 'keptCents', v_kept, 'otherOpenCents', v_open,
    'suggestedCents', greatest(v_paid - v_kept - v_open, 0), 'enrolmentFeeCents', v_fee, 'inductionKeptCents', v_ind,
    'inductedOn', v_inducted, 'startDate', v_start, 'withdrawnOn', e.withdrawn_on, 'applicationId', v_app, 'enrolmentId', e.id,
    'canCard', exists (select 1 from jsonb_array_elements(v_payments) p where (p->>'card')::boolean and (p->>'netCents')::bigint > 0),
    'payments', v_payments, 'calculatedAt', now());
end $$;

/** Every new refund request stores its calculated breakdown (portal, staff or an application without a Qualification). */
create or replace function public.finance_refunds_suggest() returns trigger
language plpgsql security definer set search_path = public as $$
declare b jsonb;
begin
  b := public.finance_refund_breakdown(new.student_id, new.enrolment_id, new.application_id, new.id);
  new.breakdown := b; new.stage := b->>'stage'; new.paid_cents := (b->>'paidCents')::bigint; new.kept_cents := (b->>'keptCents')::bigint;
  new.suggested_cents := (b->>'suggestedCents')::bigint; new.rule_text := left(b->>'rule', 500);
  if new.application_id is null and new.enrolment_id is not null then new.application_id := nullif(b->>'applicationId', '')::uuid; end if;
  return new;
end $$;
drop trigger if exists finance_refunds_suggest on public.finance_refunds;
create trigger finance_refunds_suggest before insert on public.finance_refunds for each row execute function public.finance_refunds_suggest();
create or replace function public.finance_refunds_logged() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.finance_refund_log(refund_id, action, detail, actor, actor_name)
  values (new.id, 'calculated', coalesce(new.breakdown, '{}'::jsonb) - 'payments', auth.uid(), coalesce(new.created_by_name, 'Skyline'));
  return null;
end $$;
drop trigger if exists finance_refunds_logged on public.finance_refunds;
create trigger finance_refunds_logged after insert on public.finance_refunds for each row execute function public.finance_refunds_logged();

-- ------------------------------------------------------------------ the refund form (withdrawal)
/** Opens the student's refund form after a withdrawal when they paid anything (one open form per application / Qualification). */
create or replace function public.finance_refund_form_open(p_student uuid, p_application uuid, p_enrolment uuid, p_why text) returns uuid
language plpgsql security definer set search_path = public as $$
declare b jsonb; v_id uuid; v_app uuid; v_enrol uuid; v_body text; s public.enrollment_students;
begin
  if p_student is null then return null; end if;
  b := public.finance_refund_breakdown(p_student, p_enrolment, p_application, null);
  v_app := nullif(b->>'applicationId', '')::uuid; v_enrol := nullif(b->>'enrolmentId', '')::uuid;
  if coalesce((b->>'paidCents')::bigint, 0) <= 0 then return null; end if;
  select id into v_id from public.finance_refund_forms x where x.student_id = p_student and x.status in ('open', 'submitted')
     and ((v_app is not null and x.application_id = v_app) or (v_enrol is not null and x.enrolment_id = v_enrol)) limit 1;
  if v_id is not null then
    update public.finance_refund_forms set application_id = coalesce(application_id, v_app), enrolment_id = coalesce(enrolment_id, v_enrol) where id = v_id;
    return v_id;
  end if;
  -- a refund already asked for (staff, Contact Us) is not asked for again
  if exists (select 1 from public.finance_refunds f where f.status not in ('rejected', 'cancelled')
       and ((v_app is not null and f.application_id = v_app) or (v_enrol is not null and f.enrolment_id = v_enrol))) then return null; end if;
  insert into public.finance_refund_forms(student_id, application_id, enrolment_id, opened_reason) values (p_student, v_app, v_enrol, left(p_why, 200)) returning id into v_id;
  v_body := format('You have withdrawn and paid %s. To get your refund, fill in the refund form in Fees & payments: choose how you want it paid, give the reason and sign.',
    public.payment_money((b->>'paidCents')::bigint));
  -- the portal notice; the email carries the application (a form may come before any Qualification)
  if public.finance_student_notice(p_student, v_enrol, null, null, 'refund_form:' || v_id, 'refund_form', 'Request your refund', v_body, false, (b->>'paidCents')::bigint)
     and current_setting('skyline.scholarship_quiet', true) is distinct from 'on' and public.rule_bool('finance.plan_reminder_email', true) then
    select * into s from public.enrollment_students where id = p_student;
    if coalesce(btrim(s.email), '') <> '' and v_app is not null then
      v_body := 'Hello ' || coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'there') || E',\n\n' || v_body || E'\n\nFees & payments: ' || public.support_site_origin() || '/agency/fees';
      insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
      values (s.tenant_id, v_app, btrim(s.email), 'payment_refund_form', 'default', 'Request your refund', v_body, public.email_html_wrap(s.tenant_id, 'Request your refund', v_body), false);
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.finance_refund_form_on_application() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'withdrawn' and old.status is distinct from 'withdrawn' then
    perform public.finance_refund_form_open(new.student_id, new.id, null, 'Application withdrawn');
  end if;
  return null;
end $$;
drop trigger if exists enrollment_applications_refund_form on public.enrollment_applications;
create trigger enrollment_applications_refund_form after update of status on public.enrollment_applications for each row execute function public.finance_refund_form_on_application();

create or replace function public.finance_refund_form_on_enrolment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'withdrawn' and old.status is distinct from 'withdrawn' then
    perform public.finance_refund_form_open(new.student_id, new.application_id, new.id, 'Qualification withdrawn');
  end if;
  return null;
end $$;
drop trigger if exists zz_refund_form on public.intake_enrolments;
create trigger zz_refund_form after update of status on public.intake_enrolments for each row execute function public.finance_refund_form_on_enrolment();

/** The student's refund forms (Fees & payments). */
create or replace function public.portal_refund_forms() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  if v_student is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'openedReason', x.opened_reason, 'createdAt', x.created_at,
      'reference', a.reference, 'course', coalesce(c.code || ' ' || c.name, (select ac.course_code || ' ' || ac.course_title from public.enrollment_application_courses ac where ac.application_id = x.application_id order by ac.created_at limit 1)),
      'method', x.method, 'bankHint', x.bank_hint, 'submittedAt', x.submitted_at,
      'refund', (select jsonb_build_object('number', f.number, 'status', f.status, 'approvedCents', f.approved_cents) from public.finance_refunds f where f.id = x.refund_id),
      'calc', (select b - 'payments' - 'otherOpenCents' from public.finance_refund_breakdown(x.student_id, x.enrolment_id, x.application_id, null) b)) order by x.created_at desc)
    from public.finance_refund_forms x left join public.enrollment_applications a on a.id = x.application_id
    left join public.intake_enrolments e on e.id = x.enrolment_id left join public.cms_courses c on c.id = e.course_id
   where x.student_id = v_student and x.status in ('open', 'submitted')), '[]'::jsonb);
end $$;

/** The student submits the refund form: how it is paid (card only when they paid by Stripe; else bank details, stored encrypted), the
 *  reason and their signature. Opens the refund request with the calculated amount (the RTO Manager assesses, the CEO approves). */
create or replace function public.portal_refund_form_submit(p_form uuid, p_method text, p_bank jsonb, p_reason text, p_signature text, p_signed_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); x public.finance_refund_forms; b jsonb; v_refund uuid; v_bank jsonb; v_hint text; v_amount bigint;
  v_bsb text; v_acc text; v_iban text; v_swift text;
begin
  if v_student is null then raise exception 'Refund forms are filled in by the student.' using errcode = '42501'; end if;
  select * into x from public.finance_refund_forms where id = p_form and student_id = v_student for update;
  if x.id is null then raise exception 'Refund form not found.' using errcode = 'P0002'; end if;
  if x.status <> 'open' then raise exception 'This refund form has already been sent.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason for your refund.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_signed_name, ''))) = 0 then raise exception 'Type your full name.' using errcode = '22023'; end if;
  if coalesce(p_signature, '') not like 'data:image/%' or char_length(p_signature) > 300000 then raise exception 'Sign the form.' using errcode = '22023'; end if;
  b := public.finance_refund_breakdown(v_student, x.enrolment_id, x.application_id, null);
  if p_method = 'card' then
    if not coalesce((b->>'canCard')::boolean, false) then raise exception 'You did not pay by card: give your bank details for a transfer.' using errcode = '22023'; end if;
  elsif p_method = 'bank' then
    v_bsb := regexp_replace(coalesce(p_bank->>'bsb', ''), '[\s-]', '', 'g'); v_acc := regexp_replace(coalesce(p_bank->>'accountNumber', ''), '\s', '', 'g');
    v_iban := upper(regexp_replace(coalesce(p_bank->>'iban', ''), '\s', '', 'g')); v_swift := upper(btrim(coalesce(p_bank->>'swift', '')));
    if char_length(btrim(coalesce(p_bank->>'accountName', ''))) = 0 then raise exception 'Enter the account name.' using errcode = '22023'; end if;
    if v_bsb <> '' or v_acc <> '' then
      if v_bsb !~ '^[0-9]{6}$' then raise exception 'Enter the BSB: 6 digits.' using errcode = '22023'; end if;
      if v_acc !~ '^[0-9]{4,10}$' then raise exception 'Enter the account number: 4 to 10 digits.' using errcode = '22023'; end if;
      v_hint := 'BSB ' || left(v_bsb, 3) || '-' || right(v_bsb, 3) || ' · account ending ' || right(v_acc, 3);
    elsif v_iban <> '' or v_swift <> '' then
      if v_iban !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' then raise exception 'Enter the IBAN.' using errcode = '22023'; end if;
      if v_swift !~ '^[A-Z0-9]{8}([A-Z0-9]{3})?$' then raise exception 'Enter the SWIFT code: 8 or 11 letters and digits.' using errcode = '22023'; end if;
      v_hint := 'IBAN ending ' || right(v_iban, 4) || ' · SWIFT ' || v_swift;
    else
      raise exception 'Enter the BSB and account number (an Australian account), or the IBAN and SWIFT code.' using errcode = '22023';
    end if;
    v_bank := jsonb_build_object('accountName', left(btrim(p_bank->>'accountName'), 200), 'bankName', left(btrim(coalesce(p_bank->>'bankName', '')), 200),
      'bsb', nullif(v_bsb, ''), 'accountNumber', nullif(v_acc, ''), 'iban', nullif(v_iban, ''), 'swift', nullif(v_swift, ''), 'bankAddress', left(btrim(coalesce(p_bank->>'bankAddress', '')), 300));
  else
    raise exception 'Choose how you want the refund paid.' using errcode = '22023';
  end if;
  v_amount := nullif((b->>'suggestedCents')::bigint, 0);
  if x.enrolment_id is not null then
    v_refund := public.finance_refund_create(x.enrolment_id, 'portal', null, v_amount, left(btrim(p_reason), 4000));
  else
    v_refund := public.finance_refund_create_application(x.application_id, v_amount, left(btrim(p_reason), 4000));
  end if;
  update public.finance_refunds set source = 'portal', refund_method = p_method, form_id = x.id,
    created_by_name = (select full_name from public.enrollment_students where id = v_student) where id = v_refund;
  update public.finance_refund_forms set status = 'submitted', method = p_method, bank_enc = case when p_method = 'bank' then hr.bank_encrypt(v_bank::text) end,
    bank_hint = v_hint, reason = left(btrim(p_reason), 4000), signature = p_signature, signed_name = left(btrim(p_signed_name), 200), submitted_at = now(), refund_id = v_refund
   where id = x.id;
  insert into public.finance_refund_log(refund_id, action, reason, detail, actor, actor_name)
  values (v_refund, 'form_submitted', left(btrim(p_reason), 2000), jsonb_build_object('method', p_method, 'bankHint', v_hint, 'signedName', left(btrim(p_signed_name), 200)), auth.uid(), left(btrim(p_signed_name), 200));
  return jsonb_build_object('refundId', v_refund, 'number', (select number from public.finance_refunds where id = v_refund), 'calculatedCents', (b->>'suggestedCents')::bigint);
end $$;

/** How the student asked to be paid (finance staff): the card, or the bank details (decrypted for the RTO Manager, CEO and Accountant). */
create or replace function public.finance_refund_payout(p_refund uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.finance_refunds; x public.finance_refund_forms;
begin
  perform public.finance_require(array['accountant', 'ceo', 'rto_manager'], 'read refund bank details');
  select * into f from public.finance_refunds where id = p_refund;
  if f.id is null then raise exception 'Refund not found.' using errcode = 'P0002'; end if;
  select * into x from public.finance_refund_forms where id = f.form_id;
  if x.id is null then return jsonb_build_object('method', f.refund_method); end if;
  return jsonb_build_object('method', x.method, 'bank', case when x.bank_enc is not null then hr.bank_decrypt(x.bank_enc)::jsonb end, 'bankHint', x.bank_hint,
    'reason', x.reason, 'signedName', x.signed_name, 'signedAt', x.submitted_at, 'signature', x.signature, 'openedReason', x.opened_reason);
end $$;

-- ------------------------------------------------------------------ anchored changes to the hosted bodies
do $patch$
declare d text; n int;
  a1 text := $a$'approvals', public.finance_approval_json('refund', f.id))$a$;
  b1 text := $b$'approvals', public.finance_approval_json('refund', f.id), 'stage', f.stage, 'breakdown', f.breakdown - 'payments', 'suggestedCents', f.suggested_cents,
    'paidCents', f.paid_cents, 'keptCents', f.kept_cents, 'ruleText', f.rule_text, 'adjustReason', f.adjust_reason, 'refundMethod', f.refund_method,
    'bankHint', (select x.bank_hint from public.finance_refund_forms x where x.id = f.form_id),
    'refundLog', coalesce((select jsonb_agg(jsonb_build_object('action', l.action, 'reason', l.reason, 'detail', l.detail, 'by', l.actor_name, 'at', l.at) order by l.at, l.id)
      from public.finance_refund_log l where l.refund_id = f.id), '[]'::jsonb))$b$;
  a2 text := $a$    update public.finance_refunds set status = 'pending_ceo', assessed_cents = (d->>'amountCents')::bigint,$a$;
  b2 text := $b$    -- REFUND-RULES: the calculated amount is pre-filled; a different amount needs a reason (kept on the refund, logged)
    if f.suggested_cents is not null and (d->>'amountCents')::bigint <> f.suggested_cents and char_length(btrim(coalesce(d->>'adjustReason', ''))) = 0 then
      raise exception 'The calculated refund is %: give the reason for a different amount.', public.payment_money(f.suggested_cents) using errcode = '22023';
    end if;
    update public.finance_refunds set adjust_reason = case when f.suggested_cents is not null and (d->>'amountCents')::bigint <> f.suggested_cents then left(btrim(d->>'adjustReason'), 2000) end,
      status = 'pending_ceo', assessed_cents = (d->>'amountCents')::bigint,$b$;
  a2b text := $a$      assessed_by_name = public.payment_staff_name(), assessed_at = now() where id = f.id returning * into f;
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): chart 05D: every refund needs the CEO.$a$;
  b2b text := $b$      assessed_by_name = public.payment_staff_name(), assessed_at = now() where id = f.id returning * into f;
    if f.adjust_reason is not null then
      insert into public.finance_refund_log(refund_id, action, reason, detail, actor, actor_name)
      values (f.id, 'adjusted', f.adjust_reason, jsonb_build_object('calculatedCents', f.suggested_cents, 'assessedCents', f.assessed_cents), auth.uid(), public.payment_staff_name());
    end if;
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): chart 05D: every refund needs the CEO.$b$;
  a3 text := $a$  if v_paid > 0 and not exists (select 1 from public.finance_refunds f where f.application_id = p_application and f.status not in ('rejected', 'cancelled')) then$a$;
  b3 text := $b$  -- REFUND-RULES: a withdrawn application opens the student's refund form instead (finance_refund_form_open)
  if v_paid > 0 and p_status <> 'withdrawn' and not exists (select 1 from public.finance_refunds f where f.application_id = p_application and f.status not in ('rejected', 'cancelled')) then$b$;
begin
  d := replace(pg_get_functiondef('public.finance_refund_json(uuid)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a1, ''))) / length(a1);
  if n <> 1 then raise exception 'REFUND-RULES: finance_refund_json anchor found % times', n; end if;
  execute replace(d, a1, b1);
  d := replace(pg_get_functiondef('public.finance_refund_admin(text,jsonb)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a2, ''))) / length(a2);
  if n <> 1 then raise exception 'REFUND-RULES: finance_refund_admin anchor found % times', n; end if;
  n := (length(d) - length(replace(d, a2b, ''))) / length(a2b);
  if n <> 1 then raise exception 'REFUND-RULES: finance_refund_admin anchor 2 found % times', n; end if;
  execute replace(replace(d, a2, b2), a2b, b2b);
  d := replace(pg_get_functiondef('public.initial_fees_close(uuid,text)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a3, ''))) / length(a3);
  if n <> 1 then raise exception 'REFUND-RULES: initial_fees_close anchor found % times', n; end if;
  execute replace(d, a3, b3);
end $patch$;

-- ------------------------------------------------------------------ grants
revoke all on function public.finance_refund_breakdown(uuid, uuid, uuid, uuid), public.finance_refunds_suggest(), public.finance_refunds_logged(), public.finance_refund_form_open(uuid, uuid, uuid, text),
  public.finance_refund_form_on_application(), public.finance_refund_form_on_enrolment() from public, anon, authenticated;
revoke all on function public.portal_refund_forms(), public.portal_refund_form_submit(uuid, text, jsonb, text, text, text), public.finance_refund_payout(uuid) from public, anon;
grant execute on function public.portal_refund_forms(), public.portal_refund_form_submit(uuid, text, jsonb, text, text, text), public.finance_refund_payout(uuid) to authenticated;
