-- PAYMENT-CHARTS 5/6: enrolment changes (05C), refunds (05D), bad debt (05E) and the Fees & payments topics of Contact Us.
-- 05C: withdrawal, visa refusal or cancellation, cancellation, transfer, deferment, suspension, early completion, a fee-impacting RPL /
-- credit transfer or a provider default opens a Financial Assessment (a task for the RTO Manager) and pauses the Qualification's new
-- invoices, reminders, late fees and escalation; what is owed stays owed. Nothing is cancelled or moved automatically any more (the
-- STUDENT-PAYMENTS withdrawal cancel and deferral date shift are gone): the RTO Manager assesses, decides and routes it through a
-- variation (05A), a credit note (05B), a refund (05D), bad debt (05E) or a conditional fee (05F), then records the clearance.
-- Targets: assessment finance.assessment_working_days (5), decision finance.assessment_decision_working_days (3) working days; a provider
-- default is due the same day. Late targets are emailed to the RTO Manager.
-- 05D: a refund request (the student's Contact Us "Refund" topic, or staff) is assessed by the RTO Manager and approved by the CEO; the
-- approved amount is reserved from the Qualification's credit; the Accountant executes it (a Stripe refund through the payments
-- function, or a recorded electronic refund), in one or more transactions; deadline finance.refund_deadline_days (28) after approval
-- with Accountant alerts finance.refund_alert_days (7, 3, 1) before it and a daily CEO escalation when it is late; the student gets a
-- confirmation email; register.
-- 05E: ageing flags at finance.debt_ageing_days (30 / 60 / 90 / 180 days past the oldest unpaid due date); the RTO Manager assesses;
-- any write-off needs the CEO (a write-off credit note per invoice); accounting and legal recovery statuses are separate; an external
-- referral needs the CEO; a recovery after a write-off is reversed (CEO) so the payment pays the reopened invoices; no automatic
-- write-off and no emails to the student.
-- Contact Us (portal): Fees & payments tickets carry a topic: extension, hardship, payment made, incorrect invoice, waiver, variation or
-- refund (a refund topic also opens the refund request).
-- AVETMISS impact: none (no NAT field changes; a withdrawal's NAT outcome is unchanged).
begin;

do $$ begin
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): registers the 05C / 05D / 05E targets; SLIT changes them on Business Rules.
  perform public.business_rule_add_setting('finance.assessment_working_days', 'Financial assessment: working days to assess', 'Finance & Payments', 'finance', 'assessments', 'number',
    to_jsonb(5), jsonb_build_object('min', 0, 'max', 60), 'An enrolment change (withdrawal, deferment, ...) is assessed by the RTO Manager within this many working days (a provider default the same day).');
  perform public.business_rule_add_setting('finance.assessment_decision_working_days', 'Financial assessment: working days to decide', 'Finance & Payments', 'finance', 'assessments', 'number',
    to_jsonb(3), jsonb_build_object('min', 0, 'max', 60), 'After the assessment, the RTO Manager decides and routes it within this many working days.');
  perform public.business_rule_add_setting('finance.refund_deadline_days', 'Refunds: days to pay after approval', 'Finance & Payments', 'finance', 'refunds', 'number',
    to_jsonb(28), jsonb_build_object('min', 1, 'max', 120), 'An approved refund is paid within this many calendar days of the CEO''s approval.');
  perform public.business_rule_add_setting('finance.refund_alert_days', 'Refunds: alert the Accountant this many days before the deadline', 'Finance & Payments', 'finance', 'refunds', 'json',
    '[7, 3, 1]'::jsonb, '{}'::jsonb, 'A list of days before the refund deadline when the Accountant is emailed. After the deadline the CEO is emailed every day until it is paid.');
  perform public.business_rule_add_setting('finance.debt_ageing_days', 'Bad debt: ageing flags (days past due)', 'Finance & Payments', 'finance', 'bad_debt', 'json',
    '[30, 60, 90, 180]'::jsonb, '{}'::jsonb, 'Days past the oldest unpaid due date at which a Qualification is flagged in the bad debt register (no automatic write-off or emails).');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 1. Tables
create table if not exists public.finance_assessments (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  event text not null check (event in ('withdrawal', 'visa_refusal', 'visa_cancellation', 'cancellation', 'transfer', 'deferment', 'suspension', 'early_completion',
    'rpl_ct', 'provider_default')),
  event_on date not null,
  source text not null check (source in ('status_change', 'staff')),
  note text check (note is null or char_length(note) <= 2000),
  status text not null default 'open' check (status in ('open', 'assessed', 'decided', 'closed')),
  target_on date not null,
  decision_target_on date,
  findings text check (findings is null or char_length(findings) <= 4000),
  decision text check (decision is null or char_length(decision) <= 4000),
  routes text[] not null default '{}' check (routes <@ array['variation', 'credit_note', 'refund', 'bad_debt', 'conditional_fee', 'none']),
  clearance text not null default 'pending' check (clearance in ('pending', 'cleared', 'cleared_with_balance', 'not_cleared')),
  opened_by_name text,
  opened_at timestamptz not null default now(),
  assessed_by_name text,
  assessed_at timestamptz,
  decided_by_name text,
  decided_role text,
  decided_at timestamptz,
  closed_by_name text,
  closed_at timestamptz,
  late_alerted_on date
);
create index if not exists finance_assessments_enrolment_idx on public.finance_assessments(enrolment_id);

create sequence if not exists public.finance_refund_seq;
create table if not exists public.finance_refunds (
  id uuid primary key default gen_random_uuid(),
  number text unique,
  student_id uuid not null references public.enrollment_students(id),
  enrolment_id uuid not null references public.intake_enrolments(id),
  source text not null check (source in ('portal', 'staff')),
  ticket_id uuid,
  requested_cents bigint check (requested_cents is null or requested_cents > 0),
  reason text not null check (char_length(btrim(reason)) between 1 and 4000),
  status text not null default 'requested' check (status in ('requested', 'pending_ceo', 'approved', 'completed', 'rejected', 'returned', 'cancelled')),
  assessed_cents bigint check (assessed_cents is null or assessed_cents > 0),
  assessment_note text check (assessment_note is null or char_length(assessment_note) <= 4000),
  assessed_by_name text,
  assessed_at timestamptz,
  approved_cents bigint,
  approved_at timestamptz,
  deadline_on date,
  completed_at timestamptz,
  confirmation_sent_at timestamptz,
  last_alert_days integer,
  escalated_on date,
  created_by_name text,
  created_at timestamptz not null default now()
);
create table if not exists public.finance_refund_transactions (
  id uuid primary key default gen_random_uuid(),
  refund_id uuid not null references public.finance_refunds(id),
  payment_id uuid not null references public.payments(id),
  amount_cents bigint not null check (amount_cents > 0),
  method text not null check (method in ('stripe', 'electronic')),
  status text not null check (status in ('pending', 'succeeded', 'failed')),
  stripe_refund_id text unique check (stripe_refund_id is null or char_length(stripe_refund_id) <= 100),
  reference text check (reference is null or char_length(reference) <= 200),
  refunded_on date,
  failure text check (failure is null or char_length(failure) <= 500),
  executed_by_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.finance_debt_cases (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  opened_on date not null,
  oldest_due_on date not null,
  flag_days integer not null,
  overdue_cents bigint not null default 0,
  accounting_status text not null default 'monitoring' check (accounting_status in ('monitoring', 'under_assessment', 'write_off_pending', 'written_off', 'recovered', 'closed')),
  legal_status text not null default 'none' check (legal_status in ('none', 'internal_recovery', 'payment_arrangement', 'referral_pending', 'external_agency', 'legal_action', 'closed')),
  recommendation text check (recommendation is null or recommendation in ('write_off', 'recover', 'arrangement', 'none')),
  assessment_note text check (assessment_note is null or char_length(assessment_note) <= 4000),
  assessed_by_name text,
  assessed_at timestamptz,
  write_off_request_cents bigint,
  written_off_cents bigint not null default 0,
  reversed_cents bigint not null default 0,
  pending_reversal_cents bigint,
  written_off_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists finance_debt_cases_one_open on public.finance_debt_cases(enrolment_id) where accounting_status not in ('closed', 'recovered');

alter table public.support_tickets add column if not exists topic text check (topic is null or topic in ('extension', 'hardship', 'payment_made', 'incorrect_invoice', 'waiver', 'variation', 'refund'));
alter table public.support_tickets add column if not exists enrolment_id uuid references public.intake_enrolments(id);

do $$ declare t text; begin
  foreach t in array array['finance_assessments', 'finance_refunds', 'finance_refund_transactions', 'finance_debt_cases'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.finance_staff())', t || '_staff_read', t);
  end loop;
end $$;
-- the Switch view write log on every new table (one call each, so the AVETMISS gate sees them)
select public.admin_view_attach('public.finance_assessments');
select public.admin_view_attach('public.finance_debt_cases');
select public.admin_view_attach('public.finance_refund_transactions');
select public.admin_view_attach('public.finance_refunds');

-- ---------------------------------------------------------------------------------------------------------------------------
-- 2. Financial assessments (05C)
create or replace function public.payment_enrolment_paused(p_enrolment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.finance_assessments a where a.enrolment_id = p_enrolment and a.status in ('open', 'assessed', 'decided'));
$$;

create or replace function public.finance_assessment_label(p_event text) returns text
language sql immutable as $$
  select case p_event when 'withdrawal' then 'Withdrawal' when 'visa_refusal' then 'Visa refusal' when 'visa_cancellation' then 'Visa cancellation'
    when 'cancellation' then 'Cancellation' when 'transfer' then 'Transfer' when 'deferment' then 'Deferment' when 'suspension' then 'Suspension'
    when 'early_completion' then 'Early completion' when 'rpl_ct' then 'Fee-impacting RPL / credit transfer' when 'provider_default' then 'Provider default' else p_event end;
$$;

/** Opens a Financial Assessment for an enrolment change (one open per Qualification and event): pauses the Qualification's finance. */
create or replace function public.finance_assessment_open(p_enrolment uuid, p_event text, p_event_on date, p_source text, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_id uuid; v_today date := public.course_intake_today(); v_target date; s public.enrollment_students;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  select id into v_id from public.finance_assessments where enrolment_id = e.id and event = p_event and status in ('open', 'assessed', 'decided');
  if v_id is not null then return v_id; end if;
  v_target := case when p_event = 'provider_default' then v_today else public.payment_add_working_days(v_today, public.rule_int('finance.assessment_working_days', 5)) end;
  insert into public.finance_assessments(enrolment_id, student_id, event, event_on, source, note, target_on, opened_by_name)
  values (e.id, e.student_id, p_event, coalesce(p_event_on, v_today), p_source, left(p_note, 2000), v_target, public.payment_staff_name())
  returning id into v_id;
  select * into s from public.enrollment_students where id = e.student_id;
  perform public.qualification_open_task('payment_plan', 'financial_assessment', e.id, e.application_id, e.student_id,
    'Financial assessment: ' || public.finance_assessment_label(p_event),
    left(format('%s for %s (%s). Invoices, reminders, late fees and escalation are paused until it is cleared; what is owed stays owed. Assess it in Finance › Payments › Enrolment changes.',
      public.finance_assessment_label(p_event), s.full_name, coalesce(s.student_number, '')), 2000), v_target);
  perform public.finance_notify_role('rto_manager', 'finance_assessment', format('Financial assessment: %s, %s', public.finance_assessment_label(p_event), s.full_name),
    format(E'%s for %s (%s), %s. Assess it by %s.\n\nOpen: %s', public.finance_assessment_label(p_event), s.full_name, coalesce(s.student_number, ''),
      public.payment_day(coalesce(p_event_on, v_today)), public.payment_day(v_target), public.support_site_origin() || '/admin/finance/payments?view=assessments&open=' || v_id));
  -- Paused from now: an open overdue case keeps its remaining days.
  perform public.payment_case_run(e.id);
  return v_id;
end $$;

/** A Qualification status change opens the assessment (05C); nothing is cancelled or moved automatically. */
create or replace function public.finance_assessment_on_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_event text;
begin
  if new.status is not distinct from old.status then return null; end if;
  v_event := case new.status when 'withdrawn' then 'withdrawal' when 'deferred' then 'deferment' when 'suspended' then 'suspension'
    when 'completed' then case when coalesce(new.actual_completion_date, public.course_intake_today()) < coalesce(new.expected_end_date, new.course_end_date) then 'early_completion' end end;
  if v_event is null then return null; end if;
  -- Only a Qualification with a plan or ledger records has anything to assess.
  if not exists (select 1 from public.student_payment_plans p where p.intake_enrolment_id = new.id and p.status in ('active', 'completed', 'on_hold'))
     and not exists (select 1 from public.student_invoices v where v.intake_enrolment_id = new.id and v.kind is not null) then
    return null;
  end if;
  perform public.finance_assessment_open(new.id, v_event, coalesce(nullif(current_setting('qualification.effective_on', true), '')::date, public.course_intake_today()), 'status_change',
    coalesce(new.status_reason, '') || coalesce(': ' || new.status_note, ''));
  return null;
end $$;
drop trigger if exists zz_finance_assessment_status on public.intake_enrolments;
create trigger zz_finance_assessment_status after update of status on public.intake_enrolments for each row execute function public.finance_assessment_on_status();

create or replace function public.finance_assessment_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', a.id, 'enrolmentId', a.enrolment_id, 'studentId', a.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'courseCode', c.code,
    'event', a.event, 'eventLabel', public.finance_assessment_label(a.event), 'eventOn', a.event_on, 'source', a.source, 'note', a.note, 'status', a.status,
    'targetOn', a.target_on, 'decisionTargetOn', a.decision_target_on, 'late', a.status = 'open' and a.target_on < public.course_intake_today()
      or a.status = 'assessed' and a.decision_target_on < public.course_intake_today(),
    'findings', a.findings, 'decision', a.decision, 'routes', to_jsonb(a.routes), 'clearance', a.clearance, 'openedBy', a.opened_by_name, 'openedAt', a.opened_at,
    'assessedBy', a.assessed_by_name, 'assessedAt', a.assessed_at, 'decidedBy', a.decided_by_name, 'decidedRole', public.finance_role_label(a.decided_role), 'decidedAt', a.decided_at,
    'closedBy', a.closed_by_name, 'closedAt', a.closed_at, 'creditCents', public.finance_credit_cents(a.enrolment_id), 'overdueCents', public.payment_overdue_cents(a.enrolment_id),
    'balanceCents', (select coalesce(sum(v.balance_cents), 0) from public.student_invoices v where v.intake_enrolment_id = a.enrolment_id and v.kind is not null and not v.is_void))
  from public.finance_assessments a join public.enrollment_students s on s.id = a.student_id left join public.intake_enrolments e on e.id = a.enrolment_id
  left join public.cms_courses c on c.id = e.course_id where a.id = p_id;
$$;

/** Finance › Payments › Enrolment changes: open (Admin / RTO Manager / CEO), assess, decide and clear (RTO Manager or CEO). */
create or replace function public.finance_assessment_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); a public.finance_assessments; v_role text; v_id uuid; v_on date;
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  if p_action = 'list' then
    return coalesce((select jsonb_agg(public.finance_assessment_json(x.id) order by x.status = 'closed', x.target_on) from public.finance_assessments x
      where (nullif(d->>'studentId', '') is null or x.student_id = (d->>'studentId')::uuid) and (coalesce((d->>'all')::boolean, false) or x.status <> 'closed' or x.closed_at > now() - interval '90 days')), '[]'::jsonb);
  elsif p_action = 'open' then
    perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'open financial assessments');
    if coalesce(d->>'event', '') not in ('withdrawal', 'visa_refusal', 'visa_cancellation', 'cancellation', 'transfer', 'deferment', 'suspension', 'early_completion', 'rpl_ct', 'provider_default') then
      raise exception 'Choose the event.' using errcode = '22023';
    end if;
    begin v_on := coalesce(nullif(d->>'eventOn', '')::date, public.course_intake_today()); exception when others then raise exception 'Enter the date as a date.' using errcode = '22023'; end;
    v_id := public.finance_assessment_open(nullif(d->>'enrolmentId', '')::uuid, d->>'event', v_on, 'staff', nullif(btrim(coalesce(d->>'note', '')), ''));
    return public.finance_assessment_json(v_id);
  end if;
  v_role := public.finance_require(array['rto_manager', 'ceo'], 'assess enrolment changes');
  select * into a from public.finance_assessments where id = nullif(d->>'id', '')::uuid for update;
  if a.id is null then raise exception 'Assessment not found.' using errcode = 'P0002'; end if;
  if p_action = 'assess' then
    if a.status not in ('open', 'assessed') then raise exception 'This assessment is %.', a.status using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'findings', ''))) = 0 then raise exception 'Write the findings.' using errcode = '22023'; end if;
    update public.finance_assessments set status = 'assessed', findings = left(btrim(d->>'findings'), 4000), assessed_by_name = public.payment_staff_name() || ' (' || public.finance_role_label(v_role) || ')',
      assessed_at = now(), decision_target_on = public.payment_add_working_days(public.course_intake_today(), public.rule_int('finance.assessment_decision_working_days', 3)) where id = a.id;
  elsif p_action = 'decide' then
    if a.status not in ('assessed', 'decided') then raise exception 'Assess it first.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'decision', ''))) = 0 then raise exception 'Write the decision.' using errcode = '22023'; end if;
    if jsonb_typeof(d->'routes') <> 'array' or jsonb_array_length(d->'routes') = 0 then raise exception 'Choose where it goes next (or "none").' using errcode = '22023'; end if;
    update public.finance_assessments set status = 'decided', decision = left(btrim(d->>'decision'), 4000), routes = array(select jsonb_array_elements_text(d->'routes')),
      decided_by_name = public.payment_staff_name(), decided_role = v_role, decided_at = now() where id = a.id;
  elsif p_action = 'close' then
    if a.status <> 'decided' then raise exception 'Decide it first.' using errcode = '22023'; end if;
    if coalesce(d->>'clearance', '') not in ('cleared', 'cleared_with_balance', 'not_cleared') then raise exception 'Choose the clearance status.' using errcode = '22023'; end if;
    update public.finance_assessments set status = 'closed', clearance = d->>'clearance', closed_by_name = public.payment_staff_name(), closed_at = now() where id = a.id;
    update public.qualification_tasks set status = 'done', closed_note = 'Financial assessment closed: ' || replace(d->>'clearance', '_', ' '), closed_by = auth.uid(), closed_at = now()
     where enrolment_id = a.enrolment_id and kind = 'payment_plan' and event = 'financial_assessment' and status = 'open';
    -- Finance resumes when nothing else is open.
    perform public.payment_case_run(a.enrolment_id);
  else
    raise exception 'Unknown action %', p_action using errcode = '22023';
  end if;
  return public.finance_assessment_json(a.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 3. Refunds (05D)
/** Money of a Qualification that can still be refunded: its credit less what other approved refunds reserved. */
create or replace function public.finance_refundable_cents(p_enrolment uuid, p_except uuid default null) returns bigint
language sql stable security definer set search_path = public as $$
  select public.finance_credit_cents(p_enrolment) - coalesce((select sum(r.amount_cents - r.consumed_cents) from public.finance_credit_reservations r
    where r.enrolment_id = p_enrolment and r.released_at is null and r.source_type = 'refund' and r.source_id is distinct from p_except), 0);
$$;

create or replace function public.finance_refund_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'number', f.number, 'studentId', f.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'enrolmentId', f.enrolment_id,
    'courseCode', c.code, 'source', f.source, 'ticketId', f.ticket_id, 'requestedCents', f.requested_cents, 'reason', f.reason, 'status', f.status, 'assessedCents', f.assessed_cents,
    'assessmentNote', f.assessment_note, 'assessedBy', f.assessed_by_name, 'assessedAt', f.assessed_at, 'approvedCents', f.approved_cents, 'approvedAt', f.approved_at,
    'deadlineOn', f.deadline_on, 'late', f.status = 'approved' and f.deadline_on < public.course_intake_today(), 'completedAt', f.completed_at, 'createdAt', f.created_at,
    'executedCents', coalesce((select sum(t.amount_cents) from public.finance_refund_transactions t where t.refund_id = f.id and t.status = 'succeeded'), 0),
    'refundableCents', public.finance_refundable_cents(f.enrolment_id, f.id), 'creditCents', public.finance_credit_cents(f.enrolment_id),
    'transactions', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'paymentId', t.payment_id, 'receiptNumber', y.receipt_number, 'amountCents', t.amount_cents, 'method', t.method,
        'status', t.status, 'stripeRefundId', t.stripe_refund_id, 'reference', t.reference, 'refundedOn', t.refunded_on, 'failure', t.failure, 'by', t.executed_by_name, 'at', t.created_at)
        order by t.created_at) from public.finance_refund_transactions t join public.payments y on y.id = t.payment_id where t.refund_id = f.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'receiptNumber', y.receipt_number, 'method', y.method, 'paidAt', y.paid_at, 'netCents', public.payment_net_cents(y),
        'stripe', y.source = 'stripe' and y.stripe_payment_intent_id is not null) order by y.paid_at desc)
      from public.payments y where y.intake_enrolment_id = f.enrolment_id and y.ledger and y.status in ('paid', 'refunded') and public.payment_net_cents(y) > 0), '[]'::jsonb),
    'approvals', public.finance_approval_json('refund', f.id))
  from public.finance_refunds f join public.enrollment_students s on s.id = f.student_id join public.intake_enrolments e on e.id = f.enrolment_id
  left join public.cms_courses c on c.id = e.course_id where f.id = p_id;
$$;

create or replace function public.finance_refund_create(p_enrolment uuid, p_source text, p_ticket uuid, p_amount bigint, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_id uuid; s public.enrollment_students;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Choose the Qualification.' using errcode = '22023'; end if;
  insert into public.finance_refunds(number, student_id, enrolment_id, source, ticket_id, requested_cents, reason, created_by_name)
  values ('SLIT-RF-' || lpad(nextval('public.finance_refund_seq')::text, 6, '0'), e.student_id, e.id, p_source, p_ticket, p_amount, left(p_reason, 4000), public.payment_staff_name())
  returning id into v_id;
  select * into s from public.enrollment_students where id = e.student_id;
  perform public.finance_notify_role('rto_manager', 'finance_refund_request', format('Refund request: %s', s.full_name),
    format(E'%s (%s) asked for a refund%s. Assess it: %s', s.full_name, coalesce(s.student_number, ''), coalesce(' of ' || public.payment_money(p_amount), ''),
      public.support_site_origin() || '/admin/finance/payments?view=refunds&open=' || v_id));
  return v_id;
end $$;

create or replace function public.finance_decided_refund(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare f public.finance_refunds; v_room bigint;
begin
  select * into f from public.finance_refunds where id = p_id for update;
  if f.id is null or f.status <> 'pending_ceo' then return; end if;
  if p_outcome = 'approved' then
    v_room := public.finance_refundable_cents(f.enrolment_id, f.id);
    if f.assessed_cents > v_room then
      raise exception 'Only % of the Qualification''s credit can be refunded now: credit the invoices first (a refund credit note) or return it to the RTO Manager.', public.payment_money(v_room) using errcode = '22023';
    end if;
    -- The credit reserved by refund credit notes becomes this refund's reservation.
    update public.finance_credit_reservations set released_at = now(), released_reason = 'Taken over by refund ' || f.number
     where enrolment_id = f.enrolment_id and released_at is null and source_type = 'credit_note';
    insert into public.finance_credit_reservations(enrolment_id, student_id, amount_cents, source_type, source_id) values (f.enrolment_id, f.student_id, f.assessed_cents, 'refund', f.id);
    update public.finance_refunds set status = 'approved', approved_cents = f.assessed_cents, approved_at = now(),
      deadline_on = public.course_intake_today() + public.rule_int('finance.refund_deadline_days', 28) where id = f.id;
    perform public.finance_notify_role('accountant', 'finance_refund_approved', format('Refund to pay: %s %s', f.number, public.payment_money(f.assessed_cents)),
      format(E'Refund %s of %s was approved by the CEO. Pay it by %s.\n\nOpen: %s', f.number, public.payment_money(f.assessed_cents),
        public.payment_day(public.course_intake_today() + public.rule_int('finance.refund_deadline_days', 28)), public.support_site_origin() || '/admin/finance/payments?view=refunds&open=' || f.id));
  elsif p_outcome in ('rejected', 'returned') then
    update public.finance_refunds set status = case when p_outcome = 'returned' then 'requested' else 'rejected' end where id = f.id;
  end if;
end $$;

/** Records a refund transaction's outcome: the payment's refunded amount (never counted twice with Stripe's webhook), the reservation,
 *  and the refund's completion with the student's confirmation email. */
create or replace function public.finance_refund_tx_result(p_tx uuid, p_status text, p_stripe_id text, p_failure text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.finance_refund_transactions; f public.finance_refunds; y public.payments; v_done bigint; v_sum bigint; s public.enrollment_students;
begin
  select * into t from public.finance_refund_transactions where id = p_tx for update;
  if t.id is null then raise exception 'Refund transaction not found.' using errcode = 'P0002'; end if;
  if t.status <> 'pending' then return jsonb_build_object('status', t.status); end if;
  update public.finance_refund_transactions set status = p_status, stripe_refund_id = coalesce(p_stripe_id, stripe_refund_id), failure = left(p_failure, 500),
    refunded_on = case when p_status = 'succeeded' then public.course_intake_today() end where id = t.id returning * into t;
  if p_status <> 'succeeded' then return jsonb_build_object('status', t.status); end if;
  select * into y from public.payments where id = t.payment_id for update;
  select coalesce(sum(x.amount_cents), 0) into v_sum from public.finance_refund_transactions x where x.payment_id = y.id and x.status = 'succeeded';
  update public.payments set amount_refunded_cents = greatest(coalesce(amount_refunded_cents, 0) + case when t.method = 'electronic' then t.amount_cents else 0 end,
      case when t.method = 'stripe' then v_sum + coalesce((select sum(x.amount_cents) from public.finance_refund_transactions x where x.payment_id = y.id and x.status = 'succeeded' and x.method = 'electronic'), 0) else 0 end),
    status = case when greatest(coalesce(amount_refunded_cents, 0) + t.amount_cents, v_sum) >= coalesce(amount_paid_cents, amount_cents) then 'refunded' else status end,
    refunded_at = now(), refund_reason = left(concat_ws(E'\n', refund_reason, format('%s refunded (%s)', public.payment_money(t.amount_cents), (select number from public.finance_refunds where id = t.refund_id))), 2000),
    updated_at = now() where id = y.id;
  update public.finance_credit_reservations set consumed_cents = least(amount_cents, consumed_cents + t.amount_cents) where source_type = 'refund' and source_id = t.refund_id and released_at is null;
  select * into f from public.finance_refunds where id = t.refund_id for update;
  select coalesce(sum(x.amount_cents), 0) into v_done from public.finance_refund_transactions x where x.refund_id = f.id and x.status = 'succeeded';
  if v_done >= f.approved_cents then
    update public.finance_refunds set status = 'completed', completed_at = now(), confirmation_sent_at = now() where id = f.id;
    update public.finance_credit_reservations set released_at = now(), released_reason = 'Refund paid' where source_type = 'refund' and source_id = f.id and released_at is null;
    select * into s from public.enrollment_students where id = f.student_id;
    perform public.finance_student_notice(f.student_id, f.enrolment_id, null, null, 'refund:' || f.id, 'refund_done', 'Your refund has been paid',
      format('Your refund %s of %s has been paid. It can take a few business days to reach your account.', f.number, public.payment_money(f.approved_cents)), true, f.approved_cents);
  end if;
  perform public.finance_allocate(f.enrolment_id);
  return jsonb_build_object('status', t.status, 'refund', public.finance_refund_json(f.id));
end $$;

/** A Stripe refund the payments function is about to make (the Accountant): the pending transaction and what Stripe needs. */
create or replace function public.finance_refund_prepare(p_refund uuid, p_payment uuid, p_amount bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.finance_refunds; y public.payments; v_left bigint; v_id uuid;
begin
  perform public.finance_require(array['accountant'], 'pay refunds');
  select * into f from public.finance_refunds where id = p_refund for update;
  if f.id is null or f.status <> 'approved' then raise exception 'Only an approved refund is paid.' using errcode = '22023'; end if;
  select * into y from public.payments where id = p_payment and intake_enrolment_id = f.enrolment_id and ledger;
  if y.id is null then raise exception 'Choose a payment of this Qualification.' using errcode = '22023'; end if;
  if y.source <> 'stripe' or y.stripe_payment_intent_id is null then raise exception 'That payment was not made by card: record an electronic refund.' using errcode = '22023'; end if;
  if exists (select 1 from public.finance_refund_transactions x where x.refund_id = f.id and x.status = 'pending') then raise exception 'A refund transaction is still pending.' using errcode = '55000'; end if;
  v_left := f.approved_cents - coalesce((select sum(x.amount_cents) from public.finance_refund_transactions x where x.refund_id = f.id and x.status = 'succeeded'), 0);
  if p_amount is null or p_amount <= 0 or p_amount > v_left then raise exception 'Enter up to %.', public.payment_money(v_left) using errcode = '22023'; end if;
  if p_amount > public.payment_net_cents(y) then raise exception 'At most % of that payment can be refunded.', public.payment_money(public.payment_net_cents(y)) using errcode = '22023'; end if;
  insert into public.finance_refund_transactions(refund_id, payment_id, amount_cents, method, status, executed_by_name)
  values (f.id, y.id, p_amount, 'stripe', 'pending', public.payment_staff_name()) returning id into v_id;
  return jsonb_build_object('txId', v_id, 'connectionId', y.connection_id, 'paymentIntent', y.stripe_payment_intent_id, 'amountCents', p_amount, 'number', f.number);
end $$;

/** Finance › Payments › Refunds (register and actions). */
create or replace function public.finance_refund_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); f public.finance_refunds; y public.payments; v_id uuid; v_left bigint; v_on date;
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  if p_action = 'list' then
    return coalesce((select jsonb_agg(public.finance_refund_json(x.id) order by x.created_at desc) from public.finance_refunds x
      where (nullif(d->>'studentId', '') is null or x.student_id = (d->>'studentId')::uuid)), '[]'::jsonb);
  elsif p_action = 'create' then
    perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'record refund requests');
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason.' using errcode = '22023'; end if;
    v_id := public.finance_refund_create(nullif(d->>'enrolmentId', '')::uuid, 'staff', null, nullif(d->>'amountCents', '')::bigint, btrim(d->>'reason'));
    return public.finance_refund_json(v_id);
  end if;
  select * into f from public.finance_refunds where id = nullif(d->>'id', '')::uuid for update;
  if f.id is null then raise exception 'Refund not found.' using errcode = 'P0002'; end if;
  if p_action = 'assess' then
    perform public.finance_require(array['rto_manager'], 'assess refunds');
    if f.status not in ('requested', 'returned') then raise exception 'This refund is %.', replace(f.status, '_', ' ') using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint <= 0 then raise exception 'Enter the amount to refund.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'note', ''))) = 0 then raise exception 'Write the assessment.' using errcode = '22023'; end if;
    update public.finance_refunds set status = 'pending_ceo', assessed_cents = (d->>'amountCents')::bigint, assessment_note = left(btrim(d->>'note'), 4000),
      assessed_by_name = public.payment_staff_name(), assessed_at = now() where id = f.id returning * into f;
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): chart 05D: every refund needs the CEO.
    perform public.finance_approval_request('refund', f.id, 'approve', array['ceo'],
      format('Refund %s: %s to %s. %s', f.number, public.payment_money(f.assessed_cents), (select full_name from public.enrollment_students where id = f.student_id), f.assessment_note),
      '/admin/finance/payments?view=refunds&open=' || f.id);
  elsif p_action = 'reject' then
    perform public.finance_require(array['rto_manager', 'ceo'], 'reject refund requests');
    if f.status not in ('requested', 'returned') then raise exception 'This refund is %.', replace(f.status, '_', ' ') using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'note', ''))) = 0 then raise exception 'Give the reason.' using errcode = '22023'; end if;
    update public.finance_refunds set status = 'rejected', assessment_note = left(btrim(d->>'note'), 4000), assessed_by_name = public.payment_staff_name(), assessed_at = now() where id = f.id;
  elsif p_action = 'record_electronic' then
    perform public.finance_require(array['accountant'], 'pay refunds');
    if f.status <> 'approved' then raise exception 'Only an approved refund is paid.' using errcode = '22023'; end if;
    select * into y from public.payments where id = nullif(d->>'paymentId', '')::uuid and intake_enrolment_id = f.enrolment_id and ledger;
    if y.id is null then raise exception 'Choose the payment it refunds.' using errcode = '22023'; end if;
    v_left := f.approved_cents - coalesce((select sum(x.amount_cents) from public.finance_refund_transactions x where x.refund_id = f.id and x.status = 'succeeded'), 0);
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint <= 0 or (d->>'amountCents')::bigint > least(v_left, public.payment_net_cents(y)) then
      raise exception 'Enter up to %.', public.payment_money(least(v_left, public.payment_net_cents(y))) using errcode = '22023';
    end if;
    if char_length(btrim(coalesce(d->>'reference', ''))) = 0 then raise exception 'Enter the bank reference of the refund.' using errcode = '22023'; end if;
    begin v_on := (d->>'refundedOn')::date; exception when others then v_on := null; end;
    if v_on is null or v_on > public.course_intake_today() then raise exception 'Enter the date it was paid (today or earlier).' using errcode = '22023'; end if;
    insert into public.finance_refund_transactions(refund_id, payment_id, amount_cents, method, status, reference, executed_by_name)
    values (f.id, y.id, (d->>'amountCents')::bigint, 'electronic', 'pending', left(btrim(d->>'reference'), 200), public.payment_staff_name()) returning id into v_id;
    perform public.finance_refund_tx_result(v_id, 'succeeded', null, null);
    update public.finance_refund_transactions set refunded_on = v_on where id = v_id;
  elsif p_action = 'cancel' then
    perform public.finance_require(array['rto_manager', 'ceo'], 'cancel refunds');
    if f.status not in ('requested', 'returned', 'pending_ceo') then raise exception 'Only an unapproved refund can be cancelled.' using errcode = '22023'; end if;
    update public.finance_refunds set status = 'cancelled' where id = f.id;
    update public.finance_approvals set status = 'cancelled' where subject_type = 'refund' and subject_id = f.id and status in ('pending', 'waiting');
  else
    raise exception 'Unknown action %', p_action using errcode = '22023';
  end if;
  return public.finance_refund_json(f.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 4. Bad debt (05E)
create or replace function public.finance_debt_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', k.id, 'enrolmentId', k.enrolment_id, 'studentId', k.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'courseCode', c.code,
    'openedOn', k.opened_on, 'oldestDueOn', k.oldest_due_on, 'flagDays', k.flag_days, 'daysPastDue', public.course_intake_today() - k.oldest_due_on,
    'overdueCents', (select coalesce(sum(v.balance_cents), 0) from public.student_invoices v where v.intake_enrolment_id = k.enrolment_id and v.kind is not null and not v.is_void
                       and v.balance_cents > 0 and v.due_date < public.course_intake_today()),
    'accountingStatus', k.accounting_status, 'legalStatus', k.legal_status, 'recommendation', k.recommendation, 'assessmentNote', k.assessment_note,
    'assessedBy', k.assessed_by_name, 'assessedAt', k.assessed_at, 'writeOffRequestCents', k.write_off_request_cents, 'writtenOffCents', k.written_off_cents,
    'reversedCents', k.reversed_cents, 'pendingReversalCents', k.pending_reversal_cents, 'writtenOffAt', k.written_off_at, 'creditCents', public.finance_credit_cents(k.enrolment_id),
    'approvals', public.finance_approval_json('write_off', k.id) || public.finance_approval_json('write_off_reversal', k.id) || public.finance_approval_json('external_referral', k.id))
  from public.finance_debt_cases k join public.enrollment_students s on s.id = k.student_id join public.intake_enrolments e on e.id = k.enrolment_id
  left join public.cms_courses c on c.id = e.course_id where k.id = p_id;
$$;

/** Daily ageing: flags at finance.debt_ageing_days; a case closes itself when nothing is overdue and nothing was written off. */
create or replace function public.finance_debt_ageing() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_today date := public.course_intake_today(); v_flags integer[]; v_flag integer; n integer := 0; k public.finance_debt_cases;
begin
  v_flags := coalesce(array(select (jsonb_array_elements_text(public.rule_json('finance.debt_ageing_days', '[30,60,90,180]'::jsonb)))::integer order by 1), array[30, 60, 90, 180]);
  for r in select v.intake_enrolment_id enrolment_id, v.student_id, min(v.due_date) oldest from public.student_invoices v
            where v.kind is not null and not v.is_void and v.balance_cents > 0 and v.due_date < v_today and v.intake_enrolment_id is not null
            group by v.intake_enrolment_id, v.student_id loop
    select max(x) into v_flag from unnest(v_flags) x where x <= v_today - r.oldest;
    continue when v_flag is null;
    select * into k from public.finance_debt_cases where enrolment_id = r.enrolment_id and accounting_status not in ('closed', 'recovered') for update;
    if k.id is null then
      insert into public.finance_debt_cases(enrolment_id, student_id, opened_on, oldest_due_on, flag_days) values (r.enrolment_id, r.student_id, v_today, r.oldest, v_flag);
      n := n + 1;
    elsif v_flag > k.flag_days or k.oldest_due_on <> r.oldest then
      update public.finance_debt_cases set flag_days = greatest(v_flag, flag_days), oldest_due_on = r.oldest where id = k.id;
    end if;
  end loop;
  update public.finance_debt_cases dc set accounting_status = 'closed', closed_at = now()
   where dc.accounting_status = 'monitoring' and dc.written_off_cents = 0 and not exists (select 1 from public.student_invoices v where v.intake_enrolment_id = dc.enrolment_id
     and v.kind is not null and not v.is_void and v.balance_cents > 0 and v.due_date < v_today);
  return n;
end $$;

create or replace function public.finance_decided_write_off(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.finance_debt_cases; v record; v_left bigint; v_done bigint := 0;
begin
  select * into k from public.finance_debt_cases where id = p_id for update;
  if k.id is null or k.accounting_status <> 'write_off_pending' then return; end if;
  if p_outcome = 'approved' then
    v_left := k.write_off_request_cents;
    for v in select x.id, x.balance_cents from public.student_invoices x where x.intake_enrolment_id = k.enrolment_id and x.kind is not null and not x.is_void and x.balance_cents > 0
              order by x.due_date, x.invoice_number loop
      exit when v_left <= 0;
      perform public.finance_credit_auto(v.id, 'write_off', least(v_left, v.balance_cents), 'Bad debt written off (CEO approved)', 'write_off', k.id);
      v_done := v_done + least(v_left, v.balance_cents); v_left := v_left - least(v_left, v.balance_cents);
    end loop;
    update public.finance_debt_cases set accounting_status = 'written_off', written_off_cents = written_off_cents + v_done, written_off_at = now() where id = k.id;
  elsif p_outcome in ('rejected', 'returned') then
    update public.finance_debt_cases set accounting_status = 'under_assessment', write_off_request_cents = null where id = k.id;
  end if;
end $$;

/** Reverses written-off amounts (a recovery): negative credit applications reopen the invoices, then the Qualification's credit pays them. */
create or replace function public.finance_decided_write_off_reversal(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.finance_debt_cases; a record; v_left bigint; v_done bigint := 0;
begin
  select * into k from public.finance_debt_cases where id = p_id for update;
  if k.id is null or k.pending_reversal_cents is null then return; end if;
  if p_outcome = 'approved' then
    v_left := k.pending_reversal_cents;
    for a in select c.id cn, c.invoice_id, sum(x.amount_cents) amt from public.finance_credit_notes c join public.finance_credit_applications x on x.credit_note_id = c.id
              where c.source_type = 'write_off' and c.source_id = k.id group by c.id, c.invoice_id having sum(x.amount_cents) > 0 order by max(x.created_at) desc loop
      exit when v_left <= 0;
      insert into public.finance_credit_applications(credit_note_id, invoice_id, amount_cents, reason) values (a.cn, a.invoice_id, -least(v_left, a.amt), 'Write-off reversed (recovery)');
      perform public.student_invoice_recalc(a.invoice_id);
      v_done := v_done + least(v_left, a.amt); v_left := v_left - least(v_left, a.amt);
    end loop;
    update public.finance_debt_cases set reversed_cents = reversed_cents + v_done, pending_reversal_cents = null,
      accounting_status = case when written_off_cents - reversed_cents - v_done <= 0 then 'recovered' else accounting_status end where id = k.id;
    perform public.finance_allocate(k.enrolment_id);
  else
    update public.finance_debt_cases set pending_reversal_cents = null where id = k.id;
  end if;
end $$;

create or replace function public.finance_decided_external_referral(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.finance_debt_cases set legal_status = case when p_outcome = 'approved' then 'external_agency' else 'internal_recovery' end
   where id = p_id and legal_status = 'referral_pending' and p_outcome in ('approved', 'rejected', 'returned');
end $$;

/** Finance › Payments › Bad debt (register and actions). Never writes off or emails anyone by itself. */
create or replace function public.finance_debt_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); k public.finance_debt_cases; v_amt bigint; v_overdue bigint;
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  if p_action = 'list' then
    return coalesce((select jsonb_agg(public.finance_debt_json(x.id) order by x.accounting_status in ('closed', 'recovered'), x.oldest_due_on) from public.finance_debt_cases x), '[]'::jsonb);
  end if;
  select * into k from public.finance_debt_cases where id = nullif(d->>'id', '')::uuid for update;
  if k.id is null then raise exception 'Bad debt case not found.' using errcode = 'P0002'; end if;
  if p_action = 'assess' then
    perform public.finance_require(array['rto_manager'], 'assess bad debt');
    if coalesce(d->>'recommendation', '') not in ('write_off', 'recover', 'arrangement', 'none') then raise exception 'Choose the recommendation.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'note', ''))) = 0 then raise exception 'Write the assessment.' using errcode = '22023'; end if;
    if k.accounting_status not in ('monitoring', 'under_assessment') then raise exception 'This case is %.', replace(k.accounting_status, '_', ' ') using errcode = '22023'; end if;
    update public.finance_debt_cases set accounting_status = 'under_assessment', recommendation = d->>'recommendation', assessment_note = left(btrim(d->>'note'), 4000),
      assessed_by_name = public.payment_staff_name(), assessed_at = now() where id = k.id returning * into k;
    if d->>'recommendation' = 'write_off' then
      select coalesce(sum(v.balance_cents), 0) into v_overdue from public.student_invoices v where v.intake_enrolment_id = k.enrolment_id and v.kind is not null and not v.is_void and v.balance_cents > 0;
      v_amt := coalesce(nullif(d->>'amountCents', '')::bigint, v_overdue);
      if v_amt <= 0 or v_amt > v_overdue then raise exception 'Write off up to % (the open balance).', public.payment_money(v_overdue) using errcode = '22023'; end if;
      update public.finance_debt_cases set accounting_status = 'write_off_pending', write_off_request_cents = v_amt where id = k.id;
      -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): chart 05E: any write-off needs the CEO.
      perform public.finance_approval_request('write_off', k.id, 'approve', array['ceo'],
        format('Write off %s for %s: %s', public.payment_money(v_amt), (select full_name from public.enrollment_students where id = k.student_id), btrim(d->>'note')), '/admin/finance/payments?view=debt&open=' || k.id);
    end if;
  elsif p_action = 'legal' then
    perform public.finance_require(array['rto_manager', 'ceo'], 'change recovery status');
    if coalesce(d->>'legalStatus', '') not in ('none', 'internal_recovery', 'payment_arrangement', 'external_agency', 'legal_action', 'closed') then raise exception 'Choose the recovery status.' using errcode = '22023'; end if;
    if d->>'legalStatus' = 'external_agency' then
      update public.finance_debt_cases set legal_status = 'referral_pending' where id = k.id;
      perform public.finance_approval_request('external_referral', k.id, 'approve', array['ceo'],
        format('Refer %s''s debt to an external agency: %s', (select full_name from public.enrollment_students where id = k.student_id), coalesce(d->>'note', '')), '/admin/finance/payments?view=debt&open=' || k.id);
    else
      update public.finance_debt_cases set legal_status = d->>'legalStatus' where id = k.id;
    end if;
  elsif p_action = 'reverse' then
    perform public.finance_require(array['rto_manager', 'ceo'], 'reverse write-offs');
    if k.written_off_cents - k.reversed_cents <= 0 then raise exception 'Nothing was written off.' using errcode = '22023'; end if;
    v_amt := nullif(d->>'amountCents', '')::bigint;
    if v_amt is null or v_amt <= 0 or v_amt > k.written_off_cents - k.reversed_cents then raise exception 'Reverse up to %.', public.payment_money(k.written_off_cents - k.reversed_cents) using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason (for example the recovery received).' using errcode = '22023'; end if;
    update public.finance_debt_cases set pending_reversal_cents = v_amt where id = k.id;
    perform public.finance_approval_request('write_off_reversal', k.id, 'approve', array['ceo'],
      format('Reverse %s of the write-off for %s: %s', public.payment_money(v_amt), (select full_name from public.enrollment_students where id = k.student_id), btrim(d->>'reason')), '/admin/finance/payments?view=debt&open=' || k.id);
  elsif p_action = 'close' then
    perform public.finance_require(array['rto_manager', 'ceo'], 'close bad debt cases');
    update public.finance_debt_cases set accounting_status = 'closed', closed_at = now(), legal_status = case when legal_status = 'none' then 'none' else 'closed' end where id = k.id;
  else
    raise exception 'Unknown action %', p_action using errcode = '22023';
  end if;
  return public.finance_debt_json(k.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 5. Contact Us: Fees & payments topics (portal, the student)
create or replace function public.portal_fee_request(p_topic text, p_subject text, p_body text, p_attachments jsonb default '[]'::jsonb, p_enrolment uuid default null,
  p_amount_cents bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); r jsonb; v_enrol uuid;
begin
  if v_student is null then raise exception 'Fees & payments requests are made by the student.' using errcode = '42501'; end if;
  if coalesce(p_topic, '') not in ('extension', 'hardship', 'payment_made', 'incorrect_invoice', 'waiver', 'variation', 'refund') then raise exception 'Choose what it is about.' using errcode = '22023'; end if;
  select e.id into v_enrol from public.intake_enrolments e where e.student_id = v_student and e.archived_at is null and (p_enrolment is null or e.id = p_enrolment)
   order by (e.status in ('active', 'tentative')) desc, e.enrolled_on desc nulls last limit 1;
  if p_enrolment is not null and v_enrol is null then raise exception 'Choose one of your courses.' using errcode = '22023'; end if;
  if p_amount_cents is not null and p_amount_cents <= 0 then raise exception 'Enter a positive amount.' using errcode = '22023'; end if;
  r := public.support_ticket_create('fees_payments', p_subject, p_body, 'normal', coalesce(p_attachments, '[]'::jsonb), null);
  update public.support_tickets set topic = p_topic, enrolment_id = v_enrol where id = (r->>'id')::uuid;
  if p_topic = 'refund' then
    if v_enrol is null then raise exception 'You have no course to refund.' using errcode = '22023'; end if;
    r := r || jsonb_build_object('refundId', public.finance_refund_create(v_enrol, 'portal', (r->>'id')::uuid, p_amount_cents, btrim(p_subject) || E'\n\n' || btrim(p_body)));
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 6. Daily: assessment targets, refund deadlines, bad debt ageing
create or replace function public.payment_finance_daily_extra() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_today date := public.course_intake_today(); a record; f record; n_late integer := 0; n_alerts integer := 0; v_days integer; v_list integer[];
begin
  for a in select x.* from public.finance_assessments x where (x.status = 'open' and x.target_on < v_today or x.status = 'assessed' and x.decision_target_on < v_today)
            and x.late_alerted_on is distinct from v_today loop
    update public.finance_assessments set late_alerted_on = v_today where id = a.id;
    perform public.finance_notify_role('rto_manager', 'finance_assessment_late', format('Late financial assessment: %s', public.finance_assessment_label(a.event)),
      format(E'The financial assessment (%s, opened %s) is past its %s target (%s).\n\nOpen: %s', public.finance_assessment_label(a.event), public.payment_day(a.opened_at::date),
        case when a.status = 'open' then 'assessment' else 'decision' end, public.payment_day(coalesce(a.decision_target_on, a.target_on)),
        public.support_site_origin() || '/admin/finance/payments?view=assessments&open=' || a.id));
    n_late := n_late + 1;
  end loop;
  v_list := coalesce(array(select (jsonb_array_elements_text(public.rule_json('finance.refund_alert_days', '[7,3,1]'::jsonb)))::integer), array[7, 3, 1]);
  for f in select x.* from public.finance_refunds x where x.status = 'approved' and x.deadline_on is not null loop
    v_days := f.deadline_on - v_today;
    if v_days >= 0 and v_days = any (v_list) and f.last_alert_days is distinct from v_days then
      update public.finance_refunds set last_alert_days = v_days where id = f.id;
      perform public.finance_notify_role('accountant', 'finance_refund_due', format('Refund %s due in %s day(s)', f.number, v_days),
        format(E'Refund %s of %s must be paid by %s.\n\nOpen: %s', f.number, public.payment_money(f.approved_cents), public.payment_day(f.deadline_on),
          public.support_site_origin() || '/admin/finance/payments?view=refunds&open=' || f.id));
      n_alerts := n_alerts + 1;
    elsif v_days < 0 and f.escalated_on is distinct from v_today then
      update public.finance_refunds set escalated_on = v_today where id = f.id;
      perform public.finance_notify_role('ceo', 'finance_refund_late', format('LATE refund %s (%s day(s) overdue)', f.number, -v_days),
        format(E'Refund %s of %s was due on %s and is not paid yet.\n\nOpen: %s', f.number, public.payment_money(f.approved_cents), public.payment_day(f.deadline_on),
          public.support_site_origin() || '/admin/finance/payments?view=refunds&open=' || f.id));
      n_alerts := n_alerts + 1;
    end if;
  end loop;
  return jsonb_build_object('assessmentsLate', n_late, 'refundAlerts', n_alerts, 'debtFlags', public.finance_debt_ageing());
end $$;

revoke all on function public.finance_assessment_label(text), public.finance_assessment_open(uuid, text, date, text, text), public.finance_assessment_on_status(),
  public.finance_assessment_json(uuid), public.finance_assessment_admin(text, jsonb), public.finance_refundable_cents(uuid, uuid), public.finance_refund_json(uuid),
  public.finance_refund_create(uuid, text, uuid, bigint, text), public.finance_decided_refund(uuid, text, text, text), public.finance_refund_tx_result(uuid, text, text, text),
  public.finance_refund_prepare(uuid, uuid, bigint), public.finance_refund_admin(text, jsonb), public.finance_debt_json(uuid), public.finance_debt_ageing(),
  public.finance_decided_write_off(uuid, text, text, text), public.finance_decided_write_off_reversal(uuid, text, text, text), public.finance_decided_external_referral(uuid, text, text, text),
  public.finance_debt_admin(text, jsonb), public.portal_fee_request(text, text, text, jsonb, uuid, bigint), public.payment_finance_daily_extra() from public, anon, authenticated;
grant execute on function public.finance_assessment_admin(text, jsonb), public.finance_refund_admin(text, jsonb), public.finance_refund_prepare(uuid, uuid, bigint),
  public.finance_debt_admin(text, jsonb), public.portal_fee_request(text, text, text, jsonb, uuid, bigint) to authenticated;
grant execute on function public.finance_refund_tx_result(uuid, text, text, text) to service_role;

/** Finance staff (Admin, RTO Manager, CEO, Accountant) find a student to start a refund request, enrolment-change assessment, credit
 *  note or fee: name, student number or email (at least 2 characters), with each Qualification and its ledger invoices. */
create or replace function public.finance_student_search(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_q text := btrim(coalesce(p_q, ''));
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('studentId', s.id, 'name', s.full_name, 'studentNumber', s.student_number, 'email', s.email,
      'qualifications', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'courseId', e.course_id, 'courseCode', c.code, 'courseName', c.name, 'status', e.status,
          'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.invoice_number, 'kind', v.kind, 'description', v.description, 'dueDate', v.due_date,
              'totalCents', v.total_cents, 'paidCents', v.paid_cents, 'creditedCents', v.credited_cents, 'balanceCents', v.balance_cents) order by v.invoice_date, v.invoice_number)
            from public.student_invoices v where v.intake_enrolment_id = e.id and not v.is_void), '[]'::jsonb)) order by e.created_at)
        from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id where e.student_id = s.id and e.archived_at is null), '[]'::jsonb)) x
    from public.enrollment_students s
    where s.archived_at is null and (s.full_name ilike '%' || v_q || '%' or s.student_number ilike v_q || '%' or s.email ilike v_q || '%')
    order by s.full_name limit 20) y), '[]'::jsonb);
end $$;
revoke all on function public.finance_student_search(text) from public, anon;
grant execute on function public.finance_student_search(text) to authenticated;

commit;
