-- STUDENT-PAYMENTS (owner 2026-12-09: "Finalise student payments: per-student payment plan, invoices, payments and reminders").
-- Builds on PAYMENT-PLANS (20261207200000) and COURSE-INSTALMENTS (20261207300000); the course plan stays the default and is never
-- changed for one student.
-- 1. Student plan at induction: when an induction is recorded (session, device, staff record), every live Qualification of the
--    application without a plan gets one (payment_plan_generate): monthly instalments, the first due on the induction date, then the
--    same day each month (29th-31st fall back to the month's last day, Melbourne). Amounts from the course's own plan (its steps), else
--    the course's monthly fee line, else finance.plan_default_months equal instalments. Total = course tuition and fees (course fee
--    lines) - the offer letter discount (tuition x discount %) - the initial deposit already paid (its Stripe payment linked). One plan
--    per Qualification, never a second. An invoice per instalment is created at once (status Due, numbered finance.invoice_prefix +
--    000123); 0 amounts have no invoice and show Waived.
-- 2. Plan editing (student_payment_plan_admin, Admins and RTO Managers): amounts, due dates, added / removed instalments and the total;
--    a reduction below the course amount is a concession line (type + reason); every save is a new version (who, when, reason,
--    old -> new); paid instalments are locked; the sum must equal the total; a CoE student with more than 50% of tuition due before the
--    course start needs "Student chose to pay more than 50% up front" (ESOS Act 2000 / National Code 2018 Standard 7.3). Only the
--    affected unpaid invoices are voided and reissued.
-- 3. Payments: partial payments allowed (the PAYMENT-PLANS "full balance only" check is lifted); a payment is allocated to the
--    plan's open invoices in due order (payment_allocations), so an overpayment is credit applied to the next instalment; refunds are
--    recorded against a payment (no Stripe call); receipts are numbered (finance.receipt_prefix). Statuses: Upcoming, Due, Overdue,
--    Partially paid, Paid, Waived, On hold, Cancelled (payment_instalment_status).
-- 4. Deferred / suspended Qualification: the plan is On hold (no reminders, no escalation); when it resumes, the unpaid instalments
--    move by the paused months. Cancelled (withdrawn): future unpaid instalments are cancelled and their invoices voided; the
--    "Check for a refund" task gets the paid total.
-- 5. Reminders (the existing daily run and portal notices, plus the email queue): before the due date, on the due date, overdue
--    (the existing warnings); never for paid, waived, on hold or cancelled instalments or 0 amounts; staff "Send reminder now".
-- 6. Reads: the student (portal_my_payments, own plans only), agents (portal_student_payments, view only), Finance (instalments with
--    Overdue / Due this week views, balances per student), invoice and receipt documents (letterhead PDF built in the browser).
-- Xero: invoices are not synced; student_invoices.external_id / source are the hook (see docs/SUPABASE.md).
-- AVETMISS impact: none on NAT data. NAT00120 "Client tuition fee" / "Fee exemption/concession type identifier" are state-specific
-- fields the builder leaves blank; student_tuition_after_concessions(enrolment) is the source if a state contract ever requires them.
begin;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 1. Settings (Business Rules › Finance & Payments)
do $$ begin
  -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): registers the invoice, receipt, default plan, reminder email and bank settings; SLIT changes them on Business Rules.
  perform public.business_rule_add_setting('finance.invoice_prefix', 'Invoice number prefix', 'Finance & Payments', 'finance', 'payment_plan', 'text', '"SLIT-INV-"'::jsonb,
    '{}'::jsonb, 'Payment plan invoices are numbered with this prefix and a 6-digit organisation sequence (SLIT-INV-000123).');
  perform public.business_rule_add_setting('finance.receipt_prefix', 'Receipt number prefix', 'Finance & Payments', 'finance', 'payment_plan', 'text', '"SLIT-REC-"'::jsonb,
    '{}'::jsonb, 'Payments against a payment plan get a receipt numbered with this prefix and a 6-digit sequence.');
  perform public.business_rule_add_setting('finance.plan_default_months', 'Payment plan: monthly instalments when the course has no plan', 'Finance & Payments', 'finance', 'payment_plan', 'number', to_jsonb(12),
    jsonb_build_object('min', 1, 'max', 60), 'A student plan generated at induction for a course without its own plan or monthly fee is split into this many equal monthly instalments.');
  perform public.business_rule_add_setting('finance.plan_reminder_email', 'Payment plan: email the reminders', 'Finance & Payments', 'finance', 'payment_plan', 'boolean', 'true'::jsonb,
    '{}'::jsonb, 'Yes: the before-due, due-today and overdue notices are also emailed to the student with the invoice and a Pay now link. No: portal notices only.');
  perform public.business_rule_add_setting('finance.bank_account_name', 'Bank transfer: account name', 'Finance & Payments', 'finance', 'payment_plan', 'text', '""'::jsonb,
    '{}'::jsonb, 'Printed on invoices under Payment options. Empty: the invoice asks the student to contact Student Services for bank details.');
  perform public.business_rule_add_setting('finance.bank_bsb', 'Bank transfer: BSB', 'Finance & Payments', 'finance', 'payment_plan', 'text', '""'::jsonb,
    '{}'::jsonb, 'Printed on invoices under Payment options.');
  perform public.business_rule_add_setting('finance.bank_account_number', 'Bank transfer: account number', 'Finance & Payments', 'finance', 'payment_plan', 'text', '""'::jsonb,
    '{}'::jsonb, 'Printed on invoices under Payment options.');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 2. Columns and tables
alter table public.student_payment_plans
  add column if not exists course_fee_cents bigint check (course_fee_cents is null or course_fee_cents >= 0),
  add column if not exists discount_cents bigint not null default 0 check (discount_cents >= 0),
  add column if not exists deposit_cents bigint not null default 0 check (deposit_cents >= 0),
  add column if not exists deposit_payment_id uuid references public.payments(id) on delete set null,
  add column if not exists concession_cents bigint not null default 0 check (concession_cents >= 0),
  add column if not exists concession_type text check (concession_type is null or concession_type in ('concession', 'scholarship', 'fee_waiver', 'hardship', 'other')),
  add column if not exists concession_reason text check (concession_reason is null or char_length(concession_reason) <= 1000),
  add column if not exists taxable_cents bigint not null default 0 check (taxable_cents >= 0),
  add column if not exists gst_cents bigint not null default 0 check (gst_cents >= 0),
  add column if not exists anchor_day smallint check (anchor_day is null or anchor_day between 1 and 31),
  add column if not exists paused_on date,
  add column if not exists upfront_choice boolean not null default false,
  add column if not exists version integer not null default 1,
  add column if not exists source text check (source is null or source in ('induction', 'staff', 'library'));
-- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): a reduction is a concession line with its type and reason.
alter table public.student_payment_plans drop constraint if exists student_payment_plans_concession_check;
alter table public.student_payment_plans add constraint student_payment_plans_concession_check
  check (concession_cents = 0 or (concession_type is not null and char_length(btrim(coalesce(concession_reason, ''))) > 0));
alter table public.student_payment_plans drop constraint if exists student_payment_plans_status_check;
alter table public.student_payment_plans add constraint student_payment_plans_status_check
  check (status in ('awaiting_signature', 'active', 'on_hold', 'completed', 'cancelled'));
alter table public.student_payment_plans drop constraint if exists student_payment_plans_total_cents_check;
alter table public.student_payment_plans add constraint student_payment_plans_total_cents_check check (total_cents between 0 and 10000000000);
drop index if exists public.student_payment_plans_one_open;
create unique index if not exists student_payment_plans_one_open on public.student_payment_plans(intake_enrolment_id)
  where status in ('awaiting_signature', 'active', 'on_hold');

alter table public.payment_plan_instalments
  add column if not exists kind text not null default 'tuition' check (kind in ('tuition', 'charge')),
  add column if not exists label text check (label is null or char_length(label) <= 200),
  add column if not exists charge_fee_type text check (charge_fee_type is null or charge_fee_type in ('enrolment', 'materials', 'oshc', 'other')),
  add column if not exists charge_gst text check (charge_gst is null or charge_gst in ('gst_free', 'inclusive')),
  add column if not exists removed_at timestamptz;
alter table public.payment_plan_instalments drop constraint if exists payment_plan_instalments_amount_cents_check;
alter table public.payment_plan_instalments add constraint payment_plan_instalments_amount_cents_check check (amount_cents >= 0);
alter table public.payment_plan_instalments drop constraint if exists payment_plan_instalments_seq_check;
-- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): instalment numbers only grow (removed ones keep theirs); a sanity bound.
alter table public.payment_plan_instalments add constraint payment_plan_instalments_seq_check check (seq between 1 and 999);
alter table public.payment_plan_instalments drop constraint if exists payment_plan_instalments_stage_check;
alter table public.payment_plan_instalments add constraint payment_plan_instalments_stage_check
  check (stage in ('scheduled', 'issued', 'warning_1', 'warning_2', 'final', 'urgent_review', 'paid', 'closed', 'waived', 'cancelled'));

alter table public.payment_plan_notices drop constraint if exists payment_plan_notices_kind_check;
alter table public.payment_plan_notices add constraint payment_plan_notices_kind_check
  check (kind in ('invoice', 'reminder_3d', 'reminder_1d', 'due', 'reminder_manual', 'warning_1', 'warning_2', 'final', 'paid'));

alter table public.payments
  add column if not exists plan_id uuid references public.student_payment_plans(id) on delete set null,
  add column if not exists method text check (method is null or method in ('bank_transfer', 'cash', 'card_reception', 'stripe', 'other')),
  add column if not exists receipt_number text check (receipt_number is null or char_length(receipt_number) <= 60),
  add column if not exists refund_reason text check (refund_reason is null or char_length(refund_reason) <= 2000);
create index if not exists payments_plan_idx on public.payments(plan_id) where plan_id is not null;
create unique index if not exists payments_receipt_number_key on public.payments(receipt_number) where receipt_number is not null;

create sequence if not exists public.payment_receipt_number_seq;

-- A plan that could not be generated at induction (no course fees) is a Qualification task.
alter table public.qualification_tasks drop constraint if exists qualification_tasks_kind_check;
alter table public.qualification_tasks add constraint qualification_tasks_kind_check
  check (kind = any (array['place_manually', 'prisms_report', 'refund_check', 'resume_check', 'induction_change', 'induction_placement', 'payment_plan']));

create table if not exists public.payment_plan_versions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.student_payment_plans(id) on delete cascade,
  version integer not null,
  reason text not null check (char_length(reason) between 1 and 1000),
  snapshot jsonb not null,
  changes jsonb not null default '[]'::jsonb,
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (plan_id, version)
);

create table if not exists public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete cascade,
  invoice_id uuid not null references public.student_invoices(id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0),
  created_at timestamptz not null default clock_timestamp(),
  unique (payment_id, invoice_id)
);
create index if not exists payment_allocations_invoice_idx on public.payment_allocations(invoice_id);

alter table public.payment_plan_versions enable row level security;
alter table public.payment_allocations enable row level security;
revoke all on public.payment_plan_versions, public.payment_allocations from anon, authenticated;
grant select on public.payment_plan_versions, public.payment_allocations to authenticated;
drop policy if exists payment_plan_versions_staff_read on public.payment_plan_versions;
create policy payment_plan_versions_staff_read on public.payment_plan_versions for select to authenticated
  using (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false));
drop policy if exists payment_allocations_staff_read on public.payment_allocations;
create policy payment_allocations_staff_read on public.payment_allocations for select to authenticated
  using (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false));
select public.admin_view_attach('public.payment_plan_versions');
select public.admin_view_attach('public.payment_allocations');

-- ---------------------------------------------------------------------------------------------------------------------------
-- 3. Helpers
/** p_from's month + p_months, on day p_day (or the month's last day when it is shorter: 31 Jan + 1 month = 28/29 Feb). */
create or replace function public.payment_month_add(p_from date, p_months integer, p_day integer) returns date
language sql immutable set search_path = pg_catalog as $$
  select (m + (least(greatest(coalesce(p_day, 1), 1), extract(day from (m + interval '1 month' - interval '1 day'))::integer) - 1))::date
  from (select (date_trunc('month', p_from) + make_interval(months => coalesce(p_months, 0)))::date as m) x;
$$;

create or replace function public.student_invoice_next_number() returns text
language sql volatile security definer set search_path = public as $$
  select coalesce(nullif(btrim(public.rule_text('finance.invoice_prefix', 'SLIT-INV-')), ''), 'SLIT-INV-') || lpad(nextval('public.student_invoice_number_seq')::text, 6, '0');
$$;

create or replace function public.payment_receipt_next_number() returns text
language sql volatile security definer set search_path = public as $$
  select coalesce(nullif(btrim(public.rule_text('finance.receipt_prefix', 'SLIT-REC-')), ''), 'SLIT-REC-') || lpad(nextval('public.payment_receipt_number_seq')::text, 6, '0');
$$;

create or replace function public.payment_staff_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select u.name from public.cms_users u where u.auth_user_id = auth.uid() limit 1), case when auth.uid() is null then 'System' else 'Staff' end);
$$;

/** What the payment pays: amount paid less refunds (0 unless paid / refunded). */
create or replace function public.payment_net_cents(p public.payments) returns bigint
language sql immutable as $$
  select case when p.status in ('paid', 'refunded') then greatest(coalesce(p.amount_paid_cents, p.amount_cents)::bigint - coalesce(p.amount_refunded_cents, 0), 0) else 0 end;
$$;

/** An instalment's status as staff, the student and agents see it. */
create or replace function public.payment_instalment_status(i public.payment_plan_instalments, p_plan_status text, v public.student_invoices) returns text
language sql stable set search_path = public as $$
  select case
    when i.removed_at is not null or i.stage = 'cancelled' then 'cancelled'
    when i.stage = 'closed' and i.decision = 'paid_elsewhere' then 'paid'
    when i.stage = 'closed' then 'cancelled'
    when i.stage = 'waived' or i.amount_cents = 0 then 'waived'
    when i.stage = 'paid' or (v.id is not null and not v.is_void and v.total_cents > 0 and v.balance_cents = 0) then 'paid'
    when p_plan_status = 'on_hold' or (i.hold_until is not null and i.hold_until >= public.course_intake_today()) then 'on_hold'
    when p_plan_status = 'awaiting_signature' then 'upcoming'
    when coalesce(i.stage_due_date, i.due_date) < public.course_intake_today() then 'overdue'
    when coalesce(v.paid_cents, 0) > 0 then 'partially_paid'
    -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): an instalment is Due once its before-due reminder window starts (finance.plan_reminder_days).
    when coalesce(i.stage_due_date, i.due_date) <= public.course_intake_today() + public.rule_int('finance.plan_reminder_days', 3) then 'due'
    else 'upcoming' end;
$$;

/** The course amount a plan starts from: course fee lines (tuition and fees, course discount taken off), their GST and taxable part,
 *  the offer letter discount and the initial deposit paid (with its payment). */
create or replace function public.payment_plan_basis(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_scope uuid; v_fee bigint; v_gst bigint; v_tuition bigint; v_taxable bigint; v_pct numeric := 0;
  v_disc bigint := 0; l public.enrollment_offer_letters; p public.payments; v_dep bigint := 0; v_start date;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then return null; end if;
  v_scope := case when exists (select 1 from public.course_fee_items f where f.course_id = e.course_id and f.intake_id = e.intake_id) then e.intake_id end;
  v_fee := coalesce(public.course_fee_total_cents(e.course_id, e.intake_id), 0);
  v_gst := coalesce(public.course_fee_gst_cents(e.course_id, e.intake_id), 0);
  select coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'tuition'), 0),
         coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where coalesce(f.gst_treatment, 'gst_free') <> 'gst_free'), 0)
    into v_tuition, v_taxable
    from public.course_fee_items f
   where f.course_id = e.course_id and f.intake_id is not distinct from v_scope and f.included_in_total and f.item_type not in ('monthly', 'discount');
  if v_tuition = 0 then v_tuition := v_fee - v_taxable; end if;
  if e.application_id is not null then
    select coalesce(max(ac.discount_percent), 0) into v_pct from public.enrollment_application_courses ac
     where ac.application_id = e.application_id and ac.course_id = e.course_id;
    v_disc := round(greatest(v_tuition, 0) * least(greatest(v_pct, 0), 100) / 100.0)::bigint;
    select * into l from public.enrollment_offer_letters x where x.application_id = e.application_id and x.signing_request_id is not null
     order by x.issued_at desc nulls last limit 1;
    if l.id is not null then
      select * into p from public.payments y where y.subject_type = 'sign_request' and y.subject_id = l.signing_request_id and y.status in ('paid', 'refunded')
       order by y.paid_at desc nulls last limit 1;
      -- The deposit counts once: not when another plan of the student already took it off.
      if p.id is not null and not exists (select 1 from public.student_payment_plans q where q.deposit_payment_id = p.id and q.intake_enrolment_id <> e.id) then
        v_dep := public.payment_net_cents(p);
      end if;
    end if;
  end if;
  v_start := coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date);
  return jsonb_build_object('courseFeeCents', v_fee, 'gstCents', v_gst, 'taxableCents', least(v_taxable, v_fee), 'tuitionCents', v_tuition,
    'discountPercent', v_pct, 'discountCents', least(v_disc, v_fee), 'depositCents', least(v_dep, greatest(v_fee - least(v_disc, v_fee), 0)),
    'depositPaymentId', case when v_dep > 0 then p.id end, 'courseStartDate', v_start, 'enrolmentType', e.enrolment_type);
end $$;

/** The actual tuition after the offer discount and any concession (the NAT00120 "Client tuition fee" source if a state contract needs it). */
create or replace function public.student_tuition_after_concessions(p_enrolment uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(coalesce(p.course_fee_cents, 0) - p.discount_cents - p.concession_cents, 0)
  from public.student_payment_plans p where p.intake_enrolment_id = p_enrolment and p.status <> 'cancelled'
  order by p.created_at desc limit 1;
$$;

/** The plan as a version keeps it. */
create or replace function public.payment_plan_snapshot(p_plan uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('totalCents', p.total_cents, 'concessionCents', p.concession_cents, 'concessionType', p.concession_type,
    'concessionReason', p.concession_reason, 'upfrontChoice', p.upfront_choice, 'status', p.status,
    'instalments', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'label', i.label, 'amountCents', i.amount_cents, 'dueDate', i.due_date)
        order by i.due_date, i.seq) from public.payment_plan_instalments i where i.plan_id = p.id and i.removed_at is null and i.stage <> 'cancelled'), '[]'::jsonb))
  from public.student_payment_plans p where p.id = p_plan;
$$;

create or replace function public.payment_plan_version_add(p_plan uuid, p_reason text, p_changes jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  update public.student_payment_plans set version = version + 1, updated_at = now() where id = p_plan returning version into v;
  insert into public.payment_plan_versions(plan_id, version, reason, snapshot, changes, created_by, created_by_name)
  values (p_plan, v, left(p_reason, 1000), public.payment_plan_snapshot(p_plan), coalesce(p_changes, '[]'::jsonb), auth.uid(), public.payment_staff_name());
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 4. Invoices and allocations
/** Issues the invoice of an instalment (number from the organisation sequence; due on the instalment's due date, not before today).
 *  Tuition is split into its GST-free part and the course's taxable part (GST from the course fee lines); a charge is one line.
 *  skyline.plan_quiet = on: no "new invoice" notice (a generated plan's invoices; the reminders tell the student when each is due). */
create or replace function public.payment_plan_issue(p_instalment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; pl public.student_payment_plans; v_today date := public.course_intake_today();
  v_id uuid; v_due date; v_n integer; v_count integer; v_tax bigint := 0; v_gst bigint := 0; v_quiet boolean := coalesce(current_setting('skyline.plan_quiet', true), '') = 'on';
begin
  select * into i from public.payment_plan_instalments where id = p_instalment for update;
  if i.stage <> 'scheduled' or i.invoice_id is not null or i.removed_at is not null then return; end if;
  if i.amount_cents = 0 then
    update public.payment_plan_instalments set stage = 'waived', updated_at = now() where id = i.id;
    return;
  end if;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  select count(*) filter (where x.kind = 'tuition'), count(*) filter (where x.kind = 'tuition' and (x.due_date, x.seq) <= (i.due_date, i.seq))
    into v_count, v_n from public.payment_plan_instalments x where x.plan_id = pl.id and x.removed_at is null and x.stage <> 'cancelled';
  v_due := greatest(i.due_date, v_today);
  perform set_config('skyline.payment_plan', 'on', true);
  insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source)
  values (pl.tenant_id, pl.student_id, pl.intake_enrolment_id, pl.course_id, public.student_invoice_next_number(), v_today, v_due,
          left(case when i.kind = 'charge' then coalesce(i.label, 'Charge') else format('%s · instalment %s of %s', pl.plan_name, v_n, v_count) end, 300), 'manual')
  returning id into v_id;
  if i.kind = 'charge' then
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    values (v_id, left(coalesce(i.label, 'Charge'), 300), coalesce(i.charge_fee_type, 'other'), 1, i.amount_cents, i.amount_cents,
            public.course_fee_item_gst_cents(i.amount_cents, coalesce(i.charge_gst, 'gst_free')), 1, v_today);
  else
    if coalesce(pl.course_fee_cents, 0) > 0 and pl.taxable_cents > 0 then
      v_tax := round(i.amount_cents * pl.taxable_cents / pl.course_fee_cents::numeric)::bigint;
      v_gst := round(i.amount_cents * pl.gst_cents / pl.course_fee_cents::numeric)::bigint;
    end if;
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    values (v_id, format('Tuition and fees (GST-free) · instalment %s of %s', v_n, v_count), 'tuition', 1, i.amount_cents - v_tax, i.amount_cents - v_tax, 0, 1, v_today);
    if v_tax > 0 then
      insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
      values (v_id, format('Materials and taxable fees (GST included) · instalment %s of %s', v_n, v_count), 'materials', 1, v_tax, v_tax, v_gst, 2, v_today);
    end if;
  end if;
  perform set_config('skyline.payment_plan', '', true);
  perform public.student_invoice_recalc(v_id);
  update public.payment_plan_instalments set invoice_id = v_id, stage = 'issued', stage_due_date = v_due, updated_at = now() where id = i.id;
  perform public.payment_plan_log(pl.id, i.id, 'invoice_issued', null, jsonb_build_object('invoiceId', v_id, 'dueDate', v_due, 'amountCents', i.amount_cents));
  if not v_quiet then perform public.payment_plan_notice(i.id, 'invoice'); end if;
end $$;

/** Voids an unpaid instalment invoice (nothing allocated to it) and detaches it from the instalment. */
create or replace function public.payment_plan_void_invoice(p_instalment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment for update;
  if i.invoice_id is null then return; end if;
  if exists (select 1 from public.payment_allocations a join public.payments p on p.id = a.payment_id where a.invoice_id = i.invoice_id and p.status in ('paid', 'refunded')) then
    raise exception 'Instalment invoice % has payments: it cannot be voided.', (select invoice_number from public.student_invoices where id = i.invoice_id) using errcode = '22023';
  end if;
  update public.payments set status = 'canceled', checkout_url = null, updated_at = now() where invoice_id = i.invoice_id and status in ('pending', 'open', 'failed');
  update public.student_invoices set is_void = true, updated_at = now() where id = i.invoice_id;
  update public.payment_plan_instalments set invoice_id = null, stage = 'scheduled', stage_due_date = null, updated_at = now() where id = i.id;
  perform public.payment_plan_log(i.plan_id, i.id, 'invoice_voided', null, jsonb_build_object('invoiceId', i.invoice_id));
end $$;

/** Invoice totals: waived lines are not counted; a payment plan invoice is paid by what is allocated to it, any other by its payments. */
create or replace function public.student_invoice_recalc(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_total bigint; v_paid bigint;
begin
  if not exists (select 1 from public.student_invoices where id = p_invoice and source = 'manual') then return; end if;
  select coalesce(sum(total_cents), 0) into v_total from public.student_invoice_items where invoice_id = p_invoice and waived_at is null;
  if exists (select 1 from public.payment_plan_instalments where invoice_id = p_invoice) then
    select coalesce(sum(a.amount_cents), 0) into v_paid from public.payment_allocations a join public.payments p on p.id = a.payment_id
     where a.invoice_id = p_invoice and p.status in ('paid', 'refunded');
  else
    select coalesce(sum(greatest(coalesce(amount_paid_cents, amount_cents) - coalesce(amount_refunded_cents, 0), 0)), 0) into v_paid
      from public.payments where invoice_id = p_invoice and status in ('paid', 'refunded');
  end if;
  update public.student_invoices set total_cents = v_total, paid_cents = v_paid,
         balance_cents = greatest(v_total - v_paid - credited_cents, 0), updated_at = now()
   where id = p_invoice and (total_cents, paid_cents, balance_cents) is distinct from (v_total, v_paid, greatest(v_total - v_paid - credited_cents, 0));
end $$;

/** Spreads the plan's payments over its open invoices: a payment first pays its own invoice, then the next ones in due order; what
 *  is left is credit, applied as soon as an invoice is open. A refund takes its amount back from the latest allocations. */
create or replace function public.payment_plan_allocate(p_plan uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p public.payments; a record; v_net bigint; v_alloc bigint; v_cut bigint; v_rem bigint; v_inv uuid; v_open bigint; v_touch uuid[] := '{}';
begin
  if p_plan is null then return; end if;
  perform 1 from public.student_payment_plans where id = p_plan for update;
  -- 1. shrink: refunds, cancelled payments
  for p in select y.* from public.payments y where y.plan_id = p_plan order by y.paid_at nulls last, y.created_at loop
    v_net := public.payment_net_cents(p);
    select coalesce(sum(amount_cents), 0) into v_alloc from public.payment_allocations where payment_id = p.id;
    if v_alloc > v_net then
      v_cut := v_alloc - v_net;
      for a in select * from public.payment_allocations where payment_id = p.id order by created_at desc, id desc loop
        exit when v_cut <= 0;
        if a.amount_cents <= v_cut then
          delete from public.payment_allocations where id = a.id; v_cut := v_cut - a.amount_cents;
        else
          update public.payment_allocations set amount_cents = amount_cents - v_cut where id = a.id; v_cut := 0;
        end if;
        v_touch := v_touch || a.invoice_id;
      end loop;
    end if;
  end loop;
  perform public.student_invoice_recalc(x) from unnest(v_touch) x;
  -- 2. allocate what is not yet allocated
  for p in select y.* from public.payments y where y.plan_id = p_plan and y.status in ('paid', 'refunded') order by y.paid_at nulls last, y.created_at loop
    select public.payment_net_cents(p) - coalesce(sum(amount_cents), 0) into v_rem from public.payment_allocations where payment_id = p.id;
    while v_rem > 0 loop
      select v.id, v.balance_cents into v_inv, v_open
        from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id join public.student_payment_plans pl on pl.id = i.plan_id
       where i.plan_id = p_plan and i.removed_at is null and i.stage not in ('cancelled', 'waived', 'closed') and not v.is_void and v.balance_cents > 0
       order by (v.id = p.invoice_id) desc, coalesce(i.stage_due_date, i.due_date), i.seq limit 1;
      exit when v_inv is null;
      insert into public.payment_allocations(payment_id, invoice_id, amount_cents) values (p.id, v_inv, least(v_rem, v_open))
      on conflict (payment_id, invoice_id) do update set amount_cents = public.payment_allocations.amount_cents + excluded.amount_cents;
      v_rem := v_rem - least(v_rem, v_open);
      perform public.student_invoice_recalc(v_inv);
      v_inv := null;
    end loop;
  end loop;
end $$;

/** The plan of a payment (its own, else its invoice's) and its receipt number once paid. */
create or replace function public.payments_plan_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.plan_id is null and new.invoice_id is not null then
    select i.plan_id into new.plan_id from public.payment_plan_instalments i where i.invoice_id = new.invoice_id;
  end if;
  if new.plan_id is not null and new.status in ('paid', 'refunded') and new.receipt_number is null then
    new.receipt_number := public.payment_receipt_next_number();
  end if;
  if new.plan_id is not null and new.method is null and new.source = 'stripe' then new.method := 'stripe'; end if;
  return new;
end $$;
drop trigger if exists payments_plan_before on public.payments;
create trigger payments_plan_before before insert or update on public.payments for each row execute function public.payments_plan_before();

create or replace function public.payments_plan_allocate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.plan_id is not null and old.plan_id is distinct from new.plan_id then perform public.payment_plan_allocate(old.plan_id); end if;
  if new.plan_id is not null then perform public.payment_plan_allocate(new.plan_id); end if;
  return null;
end $$;
drop trigger if exists payments_plan_allocate on public.payments;
create trigger payments_plan_allocate after insert or update of status, amount_cents, amount_paid_cents, amount_refunded_cents, invoice_id, plan_id
  on public.payments for each row execute function public.payments_plan_allocate();

/** Part payments are accepted (owner 2026-12-09, replaces "full balance only" of 2026-12-07); the trigger stays as a no-op. */
create or replace function public.payment_plan_full_payment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  return new;
end $$;

/** A plan invoice paid in full closes its instalment (notice "paid"); one that has a balance again after a refund is open again. */
create or replace function public.payment_plan_invoice_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments;
begin
  select * into i from public.payment_plan_instalments where invoice_id = new.id for update;
  if i.id is null then return null; end if;
  if new.balance_cents = 0 and new.total_cents > 0 and not new.is_void and i.stage not in ('paid', 'closed', 'cancelled', 'waived') then
    update public.payment_plan_instalments set stage = 'paid', hold_kind = null, hold_until = null, updated_at = now() where id = i.id;
    perform public.payment_plan_log(i.plan_id, i.id, 'paid', null, jsonb_build_object('paidCents', new.paid_cents, 'previousStage', i.stage));
    perform public.payment_plan_notice(i.id, 'paid');
    update public.student_payment_plans p set status = 'completed', updated_at = now() where p.id = i.plan_id and p.status = 'active'
      and not exists (select 1 from public.payment_plan_instalments x where x.plan_id = p.id and x.removed_at is null and x.stage not in ('paid', 'closed', 'waived', 'cancelled'));
  elsif new.balance_cents > 0 and not new.is_void and i.stage = 'paid' then
    update public.payment_plan_instalments set stage = 'issued', stage_due_date = coalesce(stage_due_date, new.due_date), updated_at = now() where id = i.id;
    delete from public.payment_plan_notices where instalment_id = i.id and kind = 'paid';
    update public.student_payment_plans set status = 'active', updated_at = now() where id = i.plan_id and status = 'completed';
    perform public.payment_plan_log(i.plan_id, i.id, 'reopened', 'A refund left a balance on the invoice.', jsonb_build_object('balanceCents', new.balance_cents));
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 5. Notices and reminders (portal notice + email)
create or replace function public.payment_notice_text(p_kind text, p_vars jsonb) returns jsonb
language plpgsql immutable as $$
declare inv text := coalesce(p_vars->>'invoice', '[invoice no]'); course text := coalesce(p_vars->>'course', '[course]');
  amount text := coalesce(p_vars->>'balance', '[amount]'); due text := coalesce(p_vars->>'due', '[due date]'); pay_by text := coalesce(p_vars->>'payBy', '[pay by]');
  fee text := coalesce(p_vars->>'fee', '$50.00'); paid_on text := coalesce(p_vars->>'paidOn', '[date]');
begin
  return case p_kind
    when 'invoice' then jsonb_build_object('title', format('New invoice %s', inv), 'body',
      format('Your invoice %s for %s is ready. Amount: %s. Due date: %s. You can pay by card from My fees (Pay now) or by bank transfer using the details on the invoice.', inv, course, amount, due))
    when 'reminder_3d' then jsonb_build_object('title', format('Payment due on %s', due), 'body',
      format('Reminder: invoice %s (%s) is due on %s. If it is not paid in full by then, a late payment fee of %s applies under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
    when 'reminder_1d' then jsonb_build_object('title', 'Payment due tomorrow', 'body',
      format('Reminder: invoice %s (%s) is due tomorrow, %s. If it is not paid in full by then, a late payment fee of %s applies under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
    when 'due' then jsonb_build_object('title', 'Payment due today', 'body',
      format('Invoice %s (%s) is due today, %s. Please pay it today to avoid a late payment fee of %s under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
    when 'reminder_manual' then jsonb_build_object('title', format('Payment reminder: invoice %s', inv), 'body',
      format('Reminder: invoice %s for %s has %s to pay (due date %s). If you have already paid, thank you; please ignore this notice. If you are having difficulty paying, contact Student Support.', inv, course, amount, due))
    when 'warning_1' then jsonb_build_object('title', 'First warning: overdue invoice', 'body',
      format('Invoice %s was due on %s and has not been paid in full. A late payment fee of %s has been added to the invoice, as set out in our Fees and Refund Policy. The amount owing is now %s. Please pay by %s. If you are having difficulty paying, contact Student Support to ask about a payment arrangement.', inv, due, fee, amount, pay_by))
    when 'warning_2' then jsonb_build_object('title', 'Second warning: overdue invoice', 'body',
      format('Second notice: invoice %s is still unpaid. A further late payment fee of %s has been added. The amount owing is now %s, due by %s. If it remains unpaid, Skyline will issue a notice of intention to cancel your enrolment. Contact Student Support now if you need help.', inv, fee, amount, pay_by))
    when 'final' then jsonb_build_object('title', 'Notice of intention to cancel your enrolment', 'body',
      format('Invoice %s for %s was due on %s and remains unpaid. The amount owing is %s, which includes late payment fees charged under your written agreement and our Fees and Refund Policy. Skyline intends to cancel your enrolment for non-payment of fees. You have 20 working days, until %s, to pay the full balance or to lodge an appeal through our Complaints and Appeals Policy. Your enrolment will not be cancelled while an appeal is in progress. If you hold a student visa, a cancellation is reported to the Department of Home Affairs and may affect your visa. To discuss a payment arrangement, contact Student Support.', inv, course, due, amount, pay_by))
    when 'paid' then jsonb_build_object('title', format('Invoice %s paid', inv), 'body',
      format('Thank you. We received %s for invoice %s on %s. The invoice is paid in full and any earlier notices about it are closed. Your receipt is on your dashboard.', amount, inv, paid_on))
  end;
end $$;

/** Stores one notice of an instalment (at most one per kind) and, for the invoice, reminder and warning kinds, emails it with the
 *  invoice and the Pay now link (finance.plan_reminder_email). */
create or replace function public.payment_plan_notice(p_instalment uuid, p_kind text, p_pay_by date default null) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; pl public.student_payment_plans; v public.student_invoices; c public.cms_courses; t jsonb; v_paid timestamptz;
  s public.enrollment_students; v_app uuid; v_body text; v_subject text; v_link text;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  select * into v from public.student_invoices where id = i.invoice_id;
  select * into c from public.cms_courses where id = pl.course_id;
  select max(paid_at) into v_paid from public.payments where invoice_id = v.id and status = 'paid';
  t := public.payment_notice_text(p_kind, jsonb_build_object('invoice', v.invoice_number, 'course', trim(coalesce(c.code, '') || ' ' || coalesce(c.name, '')),
    'balance', public.payment_money(case when p_kind = 'paid' then v.paid_cents else v.balance_cents end), 'due', public.payment_day(coalesce(i.stage_due_date, i.due_date)),
    'payBy', public.payment_day(p_pay_by), 'fee', public.payment_money(public.rule_int('finance.plan_late_fee_cents', 5000)),
    'paidOn', public.payment_day(coalesce((v_paid at time zone 'Australia/Melbourne')::date, public.course_intake_today()))));
  insert into public.payment_plan_notices(instalment_id, student_id, kind, title, body, balance_cents, pay_by)
  values (i.id, pl.student_id, p_kind, t->>'title', t->>'body', v.balance_cents, p_pay_by)
  on conflict (instalment_id, kind) do nothing;
  if not found then return; end if;
  perform public.payment_plan_log(pl.id, i.id, 'notice_' || p_kind, null, jsonb_build_object('balanceCents', v.balance_cents, 'payBy', p_pay_by));
  -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): the invoice, before-due, due-today, overdue and manual notices are emailed; the day-before and paid notices stay in the portal.
  if p_kind not in ('invoice', 'reminder_3d', 'due', 'reminder_manual', 'warning_1', 'warning_2', 'final') or not public.rule_bool('finance.plan_reminder_email', true) then return; end if;
  select * into s from public.enrollment_students where id = pl.student_id;
  if coalesce(btrim(s.email), '') = '' then return; end if;
  select application_id into v_app from public.intake_enrolments where id = pl.intake_enrolment_id;
  v_link := public.support_site_origin() || '/agency/fees?pay=' || v.id;
  v_subject := t->>'title';
  v_body := 'Hello ' || coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'there') || E',\n\n' || (t->>'body')
    || E'\n\nInvoice: ' || coalesce(v.invoice_number, '') || E'\nAmount to pay: ' || public.payment_money(v.balance_cents)
    || E'\nDue date: ' || public.payment_day(coalesce(i.stage_due_date, i.due_date))
    || E'\n\nPay now: ' || v_link
    || E'\nView or download the invoice: ' || public.support_site_origin() || '/agency/fees';
  insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
  values (pl.tenant_id, v_app, btrim(s.email), 'payment_plan_' || p_kind, 'default', v_subject, v_body, public.email_html_wrap(pl.tenant_id, v_subject, v_body), false);
end $$;

/** The daily run (cron payment-plans-daily): activates signed plans, issues due invoices, reminds before the due date and on it,
 *  escalates overdue ones. On hold plans, held instalments, paid and cancelled ones are skipped. */
create or replace function public.payment_plans_daily() returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare v_today date := public.course_intake_today(); r record; n_active integer := 0; n_issued integer := 0; n_reminders integer := 0; n_moved integer := 0;
  v_rem integer := public.rule_int('finance.plan_reminder_days', 3); v public.student_invoices;
begin
  for r in select p.id from public.student_payment_plans p join hr.sign_requests q on q.id = p.signing_request_id
            where p.status = 'awaiting_signature' and q.state = 'completed' loop
    update public.student_payment_plans set status = 'active', signed_at = coalesce(signed_at, now()), updated_at = now() where id = r.id;
    perform public.payment_plan_log(r.id, null, 'agreement_signed');
    n_active := n_active + 1;
  end loop;
  for r in select i.id from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
            where p.status = 'active' and i.stage = 'scheduled' and i.removed_at is null and i.issue_date <= v_today order by i.issue_date, i.seq loop
    perform public.payment_plan_issue(r.id); n_issued := n_issued + 1;
  end loop;
  for r in select i.* from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
            where p.status = 'active' and i.removed_at is null and i.amount_cents > 0 and i.stage in ('issued', 'warning_1', 'warning_2', 'final') loop
    select * into v from public.student_invoices where id = r.invoice_id;
    if v.id is null or v.is_void then
      update public.payment_plan_instalments set stage = 'closed', updated_at = now() where id = r.id;
      perform public.payment_plan_log(r.plan_id, r.id, 'closed', 'The invoice was voided.');
      continue;
    end if;
    if v.balance_cents = 0 then continue; end if; -- paid (closed by the paid trigger)
    if r.hold_until is not null and r.hold_until >= v_today then continue; end if; -- hold or approved arrangement: paused, no reminders
    if r.stage = 'issued' and v_today < r.stage_due_date then
      if v_today = r.stage_due_date - 1 then
        perform public.payment_plan_notice(r.id, 'reminder_1d'); n_reminders := n_reminders + 1;
      elsif v_today >= r.stage_due_date - v_rem then
        perform public.payment_plan_notice(r.id, 'reminder_3d'); n_reminders := n_reminders + 1;
      end if;
      continue;
    end if;
    if r.stage = 'issued' and v_today = r.stage_due_date then
      perform public.payment_plan_notice(r.id, 'due'); n_reminders := n_reminders + 1;
      continue;
    end if;
    if v_today > r.stage_due_date then perform public.payment_plan_escalate(r.id); n_moved := n_moved + 1; end if;
  end loop;
  return jsonb_build_object('date', v_today, 'activated', n_active, 'issued', n_issued, 'reminders', n_reminders, 'moved', n_moved);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 6. The student plan from the course plan (at induction)
create or replace function public.payment_plan_generate(p_enrolment uuid, p_start date, p_source text default 'induction') returns uuid
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; s public.enrollment_students; b jsonb; t public.payment_plan_templates; v_total bigint; v_amounts bigint[];
  v_n integer; v_m bigint; k integer; pl public.student_payment_plans; v_day integer; v_name text;
begin
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null or e.archived_at is not null or e.status not in ('tentative', 'active') or p_start is null then return null; end if;
  -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): one plan per Qualification; a re-recorded induction never makes a second one.
  if exists (select 1 from public.student_payment_plans where intake_enrolment_id = e.id) then return null; end if;
  select * into s from public.enrollment_students where id = e.student_id;
  b := public.payment_plan_basis(e.id);
  if coalesce((b->>'courseFeeCents')::bigint, 0) <= 0 then
    raise exception 'The course has no fees set up (LMS › Courses › Fees): the payment plan cannot be generated.' using errcode = '22023';
  end if;
  v_total := greatest((b->>'courseFeeCents')::bigint - (b->>'discountCents')::bigint - (b->>'depositCents')::bigint, 0);
  select * into t from public.payment_plan_templates x where x.active and e.course_id = any (x.course_ids) order by x.updated_at desc nulls last, x.name limit 1;
  if v_total = 0 then
    v_amounts := array[0::bigint];
  elsif t.id is not null then
    select array_agg(x.amount_cents order by x.seq) into v_amounts from public.payment_plan_schedule(t.id, v_total, p_start) x;
  else
    select round(f.amount_cents)::bigint into v_m from public.course_fee_items f
     where f.course_id = e.course_id and f.item_type = 'monthly' and f.amount_cents > 0
     order by (f.intake_id = e.intake_id) desc nulls last, f.sort limit 1;
    if v_m is not null and v_m > 0 then
      v_n := ceil(v_total / v_m::numeric)::integer;
      -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): at most 60 monthly instalments, as the plan library allows.
      if v_n > 60 then v_n := 60; v_m := ceil(v_total / 60.0)::bigint; end if;
      v_amounts := array(select case when g < v_n then v_m else v_total - v_m * (v_n - 1) end from generate_series(1, v_n) g);
    else
      v_n := greatest(1, least(public.rule_int('finance.plan_default_months', 12), 60));
      v_m := v_total / v_n;
      v_amounts := array(select case when g < v_n then v_m else v_total - v_m * (v_n - 1) end from generate_series(1, v_n) g);
    end if;
  end if;
  v_day := extract(day from p_start)::integer;
  v_name := coalesce(t.name, format('Monthly plan (%s instalments)', cardinality(v_amounts)));
  insert into public.student_payment_plans(tenant_id, student_id, intake_enrolment_id, course_id, template_id, plan_name, total_cents, commencement_date, status,
    created_by, course_fee_cents, discount_cents, deposit_cents, deposit_payment_id, taxable_cents, gst_cents, anchor_day, source, version)
  values (s.tenant_id, s.id, e.id, e.course_id, t.id, left(v_name, 120), v_total, p_start, 'active', auth.uid(), (b->>'courseFeeCents')::bigint,
    (b->>'discountCents')::bigint, (b->>'depositCents')::bigint, nullif(b->>'depositPaymentId', '')::uuid, (b->>'taxableCents')::bigint, (b->>'gstCents')::bigint,
    v_day, coalesce(p_source, 'induction'), 1)
  returning * into pl;
  for k in 1..cardinality(v_amounts) loop
    insert into public.payment_plan_instalments(plan_id, seq, amount_cents, issue_date, due_date, stage)
    values (pl.id, k, v_amounts[k], least(public.payment_month_add(p_start, k - 1, v_day), public.course_intake_today()), public.payment_month_add(p_start, k - 1, v_day),
            case when v_amounts[k] = 0 then 'waived' else 'scheduled' end);
  end loop;
  perform set_config('skyline.plan_quiet', 'on', true);
  perform public.payment_plan_issue(i.id) from public.payment_plan_instalments i where i.plan_id = pl.id and i.stage = 'scheduled' order by i.seq;
  perform set_config('skyline.plan_quiet', '', true);
  insert into public.payment_plan_versions(plan_id, version, reason, snapshot, changes, created_by, created_by_name)
  values (pl.id, 1, case when p_source = 'induction' then 'Generated at induction from the course plan' else 'Generated from the course plan' end,
          public.payment_plan_snapshot(pl.id), '[]'::jsonb, auth.uid(), public.payment_staff_name());
  perform public.payment_plan_log(pl.id, null, 'generated', null, b || jsonb_build_object('startDate', p_start, 'totalCents', v_total, 'instalments', cardinality(v_amounts),
    'coursePlan', t.name, 'source', p_source));
  -- The deposit payment links to the plan (shown as "Paid: initial deposit"); it pays no instalment.
  return pl.id;
end $$;

/** Induction recorded (session confirm, device or staff record): the plan of every live Qualification of the application. A course
 *  without fees opens a task instead of failing the induction. */
create or replace function public.payment_plan_on_induction() returns trigger
language plpgsql security definer set search_path = public as $$
declare e record;
begin
  if new.inducted_on is null or (tg_op = 'UPDATE' and old.inducted_on is not distinct from new.inducted_on) then return null; end if;
  for e in select x.id, x.student_id from public.intake_enrolments x where x.application_id = new.application_id and x.archived_at is null and x.status in ('tentative', 'active') loop
    begin
      perform public.payment_plan_generate(e.id, new.inducted_on, 'induction');
    exception when others then
      perform public.qualification_open_task('payment_plan', 'generate', e.id, new.application_id, e.student_id, 'Set up the payment plan',
        'The payment plan was not generated at induction: ' || sqlerrm, public.course_intake_today() + 7);
    end;
  end loop;
  return null;
end $$;
drop trigger if exists application_inductions_payment_plan on public.application_inductions;
create trigger application_inductions_payment_plan after insert or update of inducted_on on public.application_inductions
  for each row execute function public.payment_plan_on_induction();

/** The months between a pause and its resume, rounded up (10 Jan -> 5 Mar = 2, -> 15 Mar = 3). */
create or replace function public.payment_months_between(p_from date, p_to date) returns integer
language sql immutable as $$
  select greatest(0, (extract(year from p_to)::integer * 12 + extract(month from p_to)::integer) - (extract(year from p_from)::integer * 12 + extract(month from p_from)::integer)
    + case when extract(day from p_to) > extract(day from p_from) then 1 else 0 end);
$$;

/** Qualification status -> plan: deferred / suspended = On hold; back to tentative / active = resumed with the unpaid instalments moved
 *  by the paused months; withdrawn = future unpaid instalments cancelled and the refund task told what was paid. */
create or replace function public.payment_plan_on_qualification() returns trigger
language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; i public.payment_plan_instalments; v_today date := public.course_intake_today();
  v_eff date := coalesce(nullif(current_setting('qualification.effective_on', true), '')::date, public.course_intake_today());
  v_m integer; v_due date; v_day integer; v_n integer := 0; v_cents bigint := 0; v_paid bigint; v_changes jsonb := '[]'::jsonb;
begin
  if new.status is not distinct from old.status then return null; end if;
  for pl in select * from public.student_payment_plans where intake_enrolment_id = new.id and status in ('active', 'on_hold', 'completed') for update loop
    if new.status in ('deferred', 'suspended') and pl.status = 'active' then
      update public.student_payment_plans set status = 'on_hold', paused_on = v_eff, updated_at = now() where id = pl.id;
      perform public.payment_plan_log(pl.id, null, 'on_hold', 'Qualification ' || new.status, jsonb_build_object('pausedOn', v_eff));
    elsif new.status in ('tentative', 'active') and pl.status = 'on_hold' then
      v_m := public.payment_months_between(coalesce(pl.paused_on, v_today), v_today);
      if v_m > 0 then
        for i in select * from public.payment_plan_instalments x where x.plan_id = pl.id and x.removed_at is null
                  and x.stage not in ('paid', 'closed', 'cancelled', 'waived') and x.due_date >= coalesce(pl.paused_on, v_today) order by x.due_date, x.seq loop
          v_day := extract(day from i.due_date)::integer;
          if i.due_date = (date_trunc('month', i.due_date) + interval '1 month' - interval '1 day')::date then v_day := greatest(v_day, coalesce(pl.anchor_day, v_day)); end if;
          v_due := public.payment_month_add(i.due_date, v_m, v_day);
          update public.payment_plan_instalments set due_date = v_due, stage_due_date = case when invoice_id is not null then greatest(v_due, coalesce(stage_due_date, v_due)) end,
            updated_at = now() where id = i.id;
          if i.invoice_id is not null then update public.student_invoices set due_date = v_due, updated_at = now() where id = i.invoice_id; end if;
          v_changes := v_changes || jsonb_build_object('instalmentId', i.id, 'field', 'dueDate', 'old', i.due_date, 'new', v_due);
        end loop;
      end if;
      update public.student_payment_plans set status = 'active', paused_on = null, updated_at = now() where id = pl.id;
      perform public.payment_plan_version_add(pl.id, format('Qualification resumed: unpaid instalments moved %s month(s)', v_m), v_changes);
      perform public.payment_plan_log(pl.id, null, 'resumed', null, jsonb_build_object('months', v_m));
      v_changes := '[]'::jsonb;
    elsif new.status = 'withdrawn' and pl.status in ('active', 'on_hold') then
      for i in select * from public.payment_plan_instalments x where x.plan_id = pl.id and x.removed_at is null and x.due_date > v_today
                and x.stage not in ('paid', 'closed', 'cancelled', 'waived')
                and not exists (select 1 from public.payment_allocations a where a.invoice_id = x.invoice_id) loop
        perform public.payment_plan_void_invoice(i.id);
        update public.payment_plan_instalments set stage = 'cancelled', updated_at = now() where id = i.id;
        v_n := v_n + 1; v_cents := v_cents + i.amount_cents;
      end loop;
      update public.student_payment_plans set status = 'cancelled', cancelled_at = now(), cancel_reason = left('Qualification cancelled' || coalesce(': ' || new.status_reason, ''), 1000), updated_at = now()
       where id = pl.id;
      perform public.payment_plan_version_add(pl.id, 'Qualification cancelled: future unpaid instalments cancelled', jsonb_build_array(jsonb_build_object('field', 'cancelled', 'instalments', v_n, 'cents', v_cents)));
      perform public.payment_plan_log(pl.id, null, 'plan_cancelled', 'Qualification cancelled', jsonb_build_object('instalments', v_n, 'cents', v_cents));
      select coalesce(sum(public.payment_net_cents(p)), 0) into v_paid from public.payments p where p.plan_id = pl.id;
      update public.qualification_tasks set detail = left(coalesce(detail, '') || format(' Paid so far: %s (initial deposit %s, payment plan %s). Cancelled future instalments: %s (%s).',
          public.payment_money(v_paid + pl.deposit_cents), public.payment_money(pl.deposit_cents), public.payment_money(v_paid), v_n, public.payment_money(v_cents)), 2000)
       where kind = 'refund_check' and enrolment_id = new.id and status = 'open';
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists zz_payment_plan_status on public.intake_enrolments;
create trigger zz_payment_plan_status after update of status on public.intake_enrolments for each row execute function public.payment_plan_on_qualification();

-- ---------------------------------------------------------------------------------------------------------------------------
-- 7. The plan as the pages show it
create or replace function public.payment_plan_full_json(p_plan uuid, p_audience text default 'staff') returns jsonb
language sql stable security definer set search_path = public, hr as $$
  select jsonb_build_object('id', p.id, 'version', p.version, 'status', p.status, 'planName', p.plan_name, 'source', p.source,
    'studentId', p.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
    'enrolmentId', p.intake_enrolment_id, 'courseId', p.course_id, 'courseCode', c.code, 'courseTitle', c.name,
    'enrolmentType', e.enrolment_type, 'qualificationStatus', e.status, 'coeNumber', e.coe_number,
    'courseStartDate', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'courseEndDate', e.course_end_date,
    'commencementDate', p.commencement_date, 'anchorDay', p.anchor_day, 'pausedOn', p.paused_on, 'upfrontChoice', p.upfront_choice,
    'createdAt', p.created_at, 'cancelReason', p.cancel_reason,
    'lines', jsonb_build_object('courseFeeCents', coalesce(p.course_fee_cents, p.total_cents + p.concession_cents + p.discount_cents + p.deposit_cents),
      'discountCents', p.discount_cents, 'depositCents', p.deposit_cents, 'depositPaymentId', p.deposit_payment_id,
      'depositPaidAt', dp.paid_at, 'depositReceiptUrl', dp.receipt_url, 'depositReference', coalesce(dp.stripe_payment_intent_id, dp.external_reference),
      'concessionCents', p.concession_cents, 'concessionType', p.concession_type,
      'concessionReason', case when p_audience = 'staff' then p.concession_reason end,
      'totalPayableCents', p.total_cents, 'gstCents', p.gst_cents, 'taxableCents', p.taxable_cents,
      'chargesCents', coalesce((select sum(i.amount_cents) from public.payment_plan_instalments i where i.plan_id = p.id and i.kind = 'charge' and i.removed_at is null and i.stage <> 'cancelled'), 0),
      'paidCents', coalesce((select sum(v.paid_cents) from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id where i.plan_id = p.id and not v.is_void), 0),
      'balanceCents', coalesce((select sum(v.balance_cents) from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id
                                 where i.plan_id = p.id and not v.is_void and i.removed_at is null and i.stage not in ('cancelled', 'waived', 'closed')), 0)
                      + coalesce((select sum(i.amount_cents) from public.payment_plan_instalments i where i.plan_id = p.id and i.invoice_id is null
                                 and i.removed_at is null and i.stage = 'scheduled'), 0),
      'overdueCents', coalesce((select sum(v.balance_cents) from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id
                                 where i.plan_id = p.id and not v.is_void and public.payment_instalment_status(i, p.status, v) = 'overdue'), 0),
      'creditCents', coalesce((select sum(public.payment_net_cents(y) - coalesce((select sum(a.amount_cents) from public.payment_allocations a where a.payment_id = y.id), 0))
                                from public.payments y where y.plan_id = p.id), 0)),
    'instalments', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'n', i.n, 'seq', i.seq, 'kind', i.kind, 'label', i.label, 'amountCents', i.amount_cents,
        'dueDate', i.due_date, 'payBy', coalesce(i.stage_due_date, i.due_date), 'stage', i.stage, 'status', public.payment_instalment_status(i.r, p.status, v),
        'paidCents', coalesce(v.paid_cents, 0), 'balanceCents', case when v.id is not null and not v.is_void then v.balance_cents else 0 end,
        'invoiceId', v.id, 'invoiceNumber', v.invoice_number, 'invoiceTotalCents', v.total_cents, 'holdUntil', i.hold_until, 'holdReason', case when p_audience = 'staff' then i.hold_reason end,
        'locked', i.stage = 'paid' or (v.id is not null and v.total_cents > 0 and v.balance_cents = 0), 'partPaid', coalesce(v.paid_cents, 0) > 0)
        order by i.due_date, i.seq)
      from (select x.*, x as r, row_number() over (partition by x.kind order by x.due_date, x.seq) as n from public.payment_plan_instalments x
             where x.plan_id = p.id and x.removed_at is null) i left join public.student_invoices v on v.id = i.invoice_id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'paidAt', y.paid_at, 'amountCents', coalesce(y.amount_paid_cents, y.amount_cents),
        'refundedCents', coalesce(y.amount_refunded_cents, 0), 'refundedAt', y.refunded_at, 'netCents', public.payment_net_cents(y), 'status', y.status,
        'method', coalesce(y.method, case when y.source = 'stripe' then 'stripe' end), 'source', y.source, 'reference', y.external_reference,
        'receiptNumber', y.receipt_number, 'receiptUrl', y.receipt_url, 'refundReason', case when p_audience = 'staff' then y.refund_reason end,
        'allocations', coalesce((select jsonb_agg(jsonb_build_object('invoiceId', a.invoice_id, 'invoiceNumber', iv.invoice_number, 'amountCents', a.amount_cents) order by a.created_at)
                    from public.payment_allocations a join public.student_invoices iv on iv.id = a.invoice_id where a.payment_id = y.id), '[]'::jsonb),
        'unallocatedCents', public.payment_net_cents(y) - coalesce((select sum(a.amount_cents) from public.payment_allocations a where a.payment_id = y.id), 0))
        order by y.paid_at desc nulls last, y.created_at desc)
      from public.payments y where y.plan_id = p.id and y.status in ('paid', 'refunded')), '[]'::jsonb),
    'versions', case when p_audience = 'staff' then coalesce((select jsonb_agg(jsonb_build_object('version', x.version, 'reason', x.reason, 'changes', x.changes,
        'by', x.created_by_name, 'at', x.created_at, 'snapshot', x.snapshot) order by x.version desc) from public.payment_plan_versions x where x.plan_id = p.id), '[]'::jsonb)
      else '[]'::jsonb end,
    'voidedInvoices', case when p_audience = 'staff' then coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.invoice_number, 'totalCents', v.total_cents,
        'dueDate', v.due_date, 'voidedAt', v.updated_at) order by v.updated_at desc)
      from public.student_invoices v where v.is_void and v.id in (select (au.detail->>'invoiceId')::uuid from public.payment_plan_audit au
        where au.plan_id = p.id and au.action = 'invoice_voided' and au.detail ? 'invoiceId')), '[]'::jsonb) else '[]'::jsonb end)
  from public.student_payment_plans p join public.enrollment_students s on s.id = p.student_id
  left join public.intake_enrolments e on e.id = p.intake_enrolment_id left join public.cms_courses c on c.id = p.course_id
  left join public.payments dp on dp.id = p.deposit_payment_id
  where p.id = p_plan;
$$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 8. Staff: Student drawer › Payments (Admins and RTO Managers)
/**
 * Actions: student {studentId} | generate {enrolmentId, startDate?} | save {planId, version, totalCents, instalments [{id?, amountCents,
 * dueDate}], concessionType, concessionReason, reason, upfrontChoice} | record_payment {planId, amountCents, paidOn, method, reference,
 * note, instalmentId?} | record_refund {paymentId, amountCents, refundedOn, reason} | create_invoice {planId, description, amountCents,
 * dueDate, gst, feeType} | send_reminder {instalmentId} | email_invoice {invoiceId}
 */
create or replace function public.student_payment_plan_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
#variable_conflict use_column
declare d jsonb := coalesce(p_data, '{}'::jsonb); pl public.student_payment_plans; e public.intake_enrolments; i public.payment_plan_instalments;
  v public.student_invoices; p public.payments; r jsonb; v_reason text := nullif(btrim(coalesce(d->>'reason', '')), ''); v_today date := public.course_intake_today();
  v_total bigint; v_max bigint; v_conc bigint; v_sum bigint := 0; v_prev date; v_amt bigint; v_due date; v_changes jsonb := '[]'::jsonb; v_keep uuid[] := '{}';
  v_id uuid; v_seq integer; v_start date; v_pre bigint; v_paid_inv bigint; v_method text; v_ref text; v_new boolean; v_last timestamptz;
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then
    raise exception 'Payments are managed by Admins and RTO Managers.' using errcode = '42501';
  end if;

  if p_action = 'student' then
    return jsonb_build_object(
      'plans', coalesce((select jsonb_agg(public.payment_plan_full_json(x.id) order by x.created_at desc) from public.student_payment_plans x
                 where x.student_id = nullif(d->>'studentId', '')::uuid), '[]'::jsonb),
      'qualifications', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', q.id, 'courseCode', c.code, 'courseTitle', c.name, 'status', q.status,
          'type', q.enrolment_type, 'inductedOn', (select ai.inducted_on from public.application_inductions ai where ai.application_id = q.application_id),
          'hasPlan', exists (select 1 from public.student_payment_plans y where y.intake_enrolment_id = q.id),
          'basis', public.payment_plan_basis(q.id)) order by q.enrolled_on nulls last, q.id)
        from public.intake_enrolments q left join public.cms_courses c on c.id = q.course_id
        where q.student_id = nullif(d->>'studentId', '')::uuid and q.archived_at is null), '[]'::jsonb));

  elsif p_action = 'generate' then
    select * into e from public.intake_enrolments where id = nullif(d->>'enrolmentId', '')::uuid;
    if e.id is null then raise exception 'Choose the Qualification.' using errcode = '22023'; end if;
    begin v_start := coalesce(nullif(d->>'startDate', '')::date, (select ai.inducted_on from public.application_inductions ai where ai.application_id = e.application_id));
    exception when others then raise exception 'Enter the first due date as a date.' using errcode = '22023'; end;
    if v_start is null then raise exception 'The student has no induction recorded: enter the first due date.' using errcode = '22023'; end if;
    if exists (select 1 from public.student_payment_plans where intake_enrolment_id = e.id) then raise exception 'This Qualification already has a payment plan.' using errcode = '23505'; end if;
    if e.status not in ('tentative', 'active') then raise exception 'A plan is generated for a Tentative or In Progress Qualification.' using errcode = '22023'; end if;
    v_id := public.payment_plan_generate(e.id, v_start, 'staff');
    return public.payment_plan_full_json(v_id);

  elsif p_action = 'save' then
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status in ('cancelled', 'awaiting_signature') then raise exception 'A % plan cannot be edited.', replace(pl.status, '_', ' ') using errcode = '22023'; end if;
    if coalesce(nullif(d->>'version', '')::integer, -1) <> pl.version then raise exception 'The plan was changed by someone else: reload it and try again.' using errcode = '40001'; end if;
    if v_reason is null then raise exception 'Enter the reason for the change; it is kept in the plan history.' using errcode = '22023'; end if;
    select * into e from public.intake_enrolments where id = pl.intake_enrolment_id;
    if coalesce(d->>'totalCents', '') !~ '^[0-9]+$' then raise exception 'Enter the total payable.' using errcode = '22023'; end if;
    v_total := (d->>'totalCents')::bigint;
    v_max := greatest(coalesce(pl.course_fee_cents, pl.total_cents + pl.concession_cents) - pl.discount_cents - pl.deposit_cents, 0);
    if v_total > v_max then
      raise exception 'The total payable (%) cannot be more than the course amount after the discount and deposit (%). Add other charges with Create invoice.',
        public.payment_money(v_total), public.payment_money(v_max) using errcode = '22023';
    end if;
    v_conc := v_max - v_total;
    -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): a reduction below the course amount needs a type and a reason (a concession line).
    if v_conc > 0 and (coalesce(d->>'concessionType', '') not in ('concession', 'scholarship', 'fee_waiver', 'hardship', 'other')
                       or char_length(btrim(coalesce(d->>'concessionReason', ''))) = 0) then
      raise exception 'The total is % below the course amount: choose the concession type (Concession, Scholarship, Fee waiver, Hardship, Other) and enter its reason.',
        public.payment_money(v_conc) using errcode = '22023';
    end if;
    if jsonb_typeof(d->'instalments') <> 'array' or jsonb_array_length(d->'instalments') = 0 then raise exception 'Add the instalments.' using errcode = '22023'; end if;
    -- Validate every row first: amounts, dates in order, the sum.
    for r in select value from jsonb_array_elements(d->'instalments') loop
      if coalesce(r->>'amountCents', '') !~ '^[0-9]+$' then raise exception 'Enter every instalment amount (0 or more).' using errcode = '22023'; end if;
      begin v_due := (r->>'dueDate')::date; exception when others then v_due := null; end;
      if v_due is null then raise exception 'Enter every instalment due date.' using errcode = '22023'; end if;
      if v_prev is not null and v_due < v_prev then raise exception 'Put the due dates in order: % comes after %.', public.payment_day(v_prev), public.payment_day(v_due) using errcode = '22023'; end if;
      v_prev := v_due; v_sum := v_sum + (r->>'amountCents')::bigint;
      if nullif(r->>'id', '') is not null then v_keep := v_keep || (r->>'id')::uuid; end if;
    end loop;
    if v_sum <> v_total then
      raise exception 'The instalments add up to %, the total payable is % (difference %).', public.payment_money(v_sum), public.payment_money(v_total), case when v_total < v_sum then '-' else '' end || public.payment_money(abs(v_total - v_sum)) using errcode = '22023';
    end if;
    -- ESOS / National Code 2018 Standard 7.3: no more than 50% of tuition before the course starts unless the student chooses to pay more.
    if e.enrolment_type = 'CoE' then
      v_start := coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date);
      select pl.deposit_cents + coalesce(sum((x->>'amountCents')::bigint) filter (where (x->>'dueDate')::date < v_start), 0) into v_pre from jsonb_array_elements(d->'instalments') x;
      -- rule-policy: regulatory esos-prepaid-50 A CoE student pays no more than 50% of tuition before the course starts unless they choose to (ESOS Act 2000 s27, National Code 2018 Standard 7.3, https://www.legislation.gov.au/F2017L01182/latest/text).
      if v_start is not null and v_pre * 2 > (pl.deposit_cents + v_total) and not coalesce((d->>'upfrontChoice')::boolean, false) then
        raise exception 'More than 50%% of tuition (%) is due before the course starts on %. Tick "Student chose to pay more than 50%% up front" to keep it.',
          public.payment_money(v_pre), public.payment_day(v_start) using errcode = '22023';
      end if;
    end if;
    -- Removed instalments: never one with a payment.
    for i in select * from public.payment_plan_instalments x where x.plan_id = pl.id and x.kind = 'tuition' and x.removed_at is null
              and x.stage not in ('cancelled') and not (x.id = any (v_keep)) loop
      if exists (select 1 from public.payment_allocations a where a.invoice_id = i.invoice_id) or i.stage = 'paid' then
        raise exception 'The instalment due % has a payment: it cannot be removed.', public.payment_day(i.due_date) using errcode = '22023';
      end if;
      perform public.payment_plan_void_invoice(i.id);
      update public.payment_plan_instalments set removed_at = now(), stage = 'cancelled', updated_at = now() where id = i.id;
      v_changes := v_changes || jsonb_build_object('field', 'removed', 'instalmentId', i.id, 'old', jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date));
    end loop;
    -- Changed and new ones.
    for r in select value from jsonb_array_elements(d->'instalments') loop
      v_amt := (r->>'amountCents')::bigint; v_due := (r->>'dueDate')::date;
      if nullif(r->>'id', '') is not null then
        select * into i from public.payment_plan_instalments where id = (r->>'id')::uuid and plan_id = pl.id and kind = 'tuition' and removed_at is null for update;
        if i.id is null then raise exception 'An instalment is not part of this plan: reload it.' using errcode = '22023'; end if;
        if i.amount_cents = v_amt and i.due_date = v_due then continue; end if;
        select * into v from public.student_invoices where id = i.invoice_id;
        v_paid_inv := coalesce((select sum(a.amount_cents) from public.payment_allocations a where a.invoice_id = i.invoice_id), 0);
        if i.stage = 'paid' or (v.id is not null and v.total_cents > 0 and v.balance_cents = 0 and v_paid_inv > 0) then
          raise exception 'The instalment due % is paid: it cannot be edited.', public.payment_day(i.due_date) using errcode = '22023';
        end if;
        if v_paid_inv > 0 and i.amount_cents <> v_amt then
          raise exception 'The instalment due % is partly paid (%): its amount cannot change; change the other instalments.', public.payment_day(i.due_date), public.payment_money(v_paid_inv) using errcode = '22023';
        end if;
        if v_paid_inv > 0 then -- date only, on its own invoice
          update public.payment_plan_instalments set due_date = v_due, stage_due_date = greatest(v_due, v_today), updated_at = now() where id = i.id;
          update public.student_invoices set due_date = greatest(v_due, v_today), updated_at = now() where id = i.invoice_id;
        else
          perform public.payment_plan_void_invoice(i.id);
          update public.payment_plan_instalments set amount_cents = v_amt, due_date = v_due, issue_date = least(v_due, v_today),
            stage = case when v_amt = 0 then 'waived' else 'scheduled' end, hold_kind = null, hold_until = null, updated_at = now() where id = i.id;
        end if;
        v_changes := v_changes || jsonb_build_object('field', 'changed', 'instalmentId', i.id,
          'old', jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date), 'new', jsonb_build_object('amountCents', v_amt, 'dueDate', v_due));
      else
        select coalesce(max(seq), 0) + 1 into v_seq from public.payment_plan_instalments where plan_id = pl.id;
        insert into public.payment_plan_instalments(plan_id, seq, amount_cents, issue_date, due_date, stage)
        values (pl.id, v_seq, v_amt, least(v_due, v_today), v_due, case when v_amt = 0 then 'waived' else 'scheduled' end) returning * into i;
        v_changes := v_changes || jsonb_build_object('field', 'added', 'instalmentId', i.id, 'new', jsonb_build_object('amountCents', v_amt, 'dueDate', v_due));
      end if;
    end loop;
    if pl.total_cents <> v_total then v_changes := jsonb_build_array(jsonb_build_object('field', 'totalPayable', 'old', pl.total_cents, 'new', v_total)) || v_changes; end if;
    if pl.concession_cents <> v_conc or (v_conc > 0 and (pl.concession_type is distinct from d->>'concessionType' or pl.concession_reason is distinct from btrim(d->>'concessionReason'))) then
      v_changes := jsonb_build_array(jsonb_build_object('field', 'concession', 'old', jsonb_build_object('cents', pl.concession_cents, 'type', pl.concession_type, 'reason', pl.concession_reason),
        'new', jsonb_build_object('cents', v_conc, 'type', case when v_conc > 0 then d->>'concessionType' end, 'reason', case when v_conc > 0 then btrim(d->>'concessionReason') end))) || v_changes;
    end if;
    if pl.upfront_choice is distinct from coalesce((d->>'upfrontChoice')::boolean, false) then
      v_changes := v_changes || jsonb_build_object('field', 'upfrontChoice', 'old', pl.upfront_choice, 'new', coalesce((d->>'upfrontChoice')::boolean, false));
    end if;
    if jsonb_array_length(v_changes) = 0 then raise exception 'Nothing changed.' using errcode = '22023'; end if;
    update public.student_payment_plans set total_cents = v_total, concession_cents = v_conc,
      concession_type = case when v_conc > 0 then d->>'concessionType' end, concession_reason = case when v_conc > 0 then left(btrim(d->>'concessionReason'), 1000) end,
      upfront_choice = coalesce((d->>'upfrontChoice')::boolean, false), updated_at = now() where id = pl.id;
    -- Reissue what changed (no "new invoice" notices; the reminders follow the due dates).
    perform set_config('skyline.plan_quiet', 'on', true);
    perform public.payment_plan_issue(x.id) from public.payment_plan_instalments x where x.plan_id = pl.id and x.stage = 'scheduled' and x.removed_at is null and x.invoice_id is null
      and (pl.status <> 'awaiting_signature');
    perform set_config('skyline.plan_quiet', '', true);
    update public.student_payment_plans p set status = case when exists (select 1 from public.payment_plan_instalments x where x.plan_id = p.id and x.removed_at is null
        and x.stage not in ('paid', 'closed', 'waived', 'cancelled')) then case when p.status = 'completed' then 'active' else p.status end else
        case when p.status = 'active' then 'completed' else p.status end end where p.id = pl.id;
    perform public.payment_plan_version_add(pl.id, v_reason, v_changes);
    perform public.payment_plan_log(pl.id, null, 'plan_edited', v_reason, jsonb_build_object('changes', v_changes));
    perform public.payment_plan_allocate(pl.id);
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'record_payment' then
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint < 50 then raise exception 'Enter the amount received (at least $0.50).' using errcode = '22023'; end if;
    begin v_due := (d->>'paidOn')::date; exception when others then v_due := null; end;
    if v_due is null or v_due > v_today then raise exception 'Enter the date it was received (today or earlier).' using errcode = '22023'; end if;
    v_method := coalesce(d->>'method', '');
    if v_method not in ('bank_transfer', 'cash', 'card_reception', 'other') then raise exception 'Choose how it was paid.' using errcode = '22023'; end if;
    v_ref := nullif(btrim(coalesce(d->>'reference', '')), '');
    if v_method in ('bank_transfer', 'card_reception') and v_ref is null then raise exception 'Enter the reference (bank transfer or card receipt).' using errcode = '22023'; end if;
    select v2.id into v_id from public.payment_plan_instalments i2 join public.student_invoices v2 on v2.id = i2.invoice_id
     where i2.plan_id = pl.id and not v2.is_void and v2.balance_cents > 0 and i2.removed_at is null
       and (nullif(d->>'instalmentId', '') is null or i2.id = (d->>'instalmentId')::uuid)
     order by coalesce(i2.stage_due_date, i2.due_date), i2.seq limit 1;
    insert into public.payments(subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, timing, status, paid_at, fee_type, student_id,
      course_id, intake_enrolment_id, source, created_by, tenant_id, invoice_id, plan_id, method, external_reference)
    values ('other', gen_random_uuid(), left(format('Payment · %s', pl.plan_name) || coalesce(' · ' || nullif(btrim(d->>'note'), ''), ''), 250),
      (d->>'amountCents')::integer, (d->>'amountCents')::integer, 'aud', 'independent', 'paid',
      (v_due + time '12:00') at time zone 'Australia/Melbourne', 'tuition', pl.student_id, pl.course_id, pl.intake_enrolment_id, 'manual', auth.uid(), pl.tenant_id, v_id, pl.id,
      v_method, left(v_ref, 200))
    returning * into p;
    perform public.payment_plan_log(pl.id, null, 'payment_recorded', nullif(btrim(d->>'note'), ''), jsonb_build_object('paymentId', p.id, 'amountCents', p.amount_cents,
      'method', v_method, 'reference', v_ref, 'paidOn', v_due, 'receipt', p.receipt_number));
    return public.payment_plan_full_json(pl.id) || jsonb_build_object('paymentId', p.id, 'receiptNumber', (select receipt_number from public.payments where id = p.id));

  elsif p_action = 'record_refund' then
    select * into p from public.payments where id = nullif(d->>'paymentId', '')::uuid for update;
    if p.id is null or p.plan_id is null then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
    if p.status not in ('paid', 'refunded') then raise exception 'Only a received payment can be refunded.' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint <= 0 then raise exception 'Enter the amount refunded.' using errcode = '22023'; end if;
    if (d->>'amountCents')::bigint > public.payment_net_cents(p) then
      raise exception 'At most % of this payment can still be refunded.', public.payment_money(public.payment_net_cents(p)) using errcode = '22023';
    end if;
    begin v_due := (d->>'refundedOn')::date; exception when others then v_due := null; end;
    if v_due is null or v_due > v_today then raise exception 'Enter the date of the refund (today or earlier).' using errcode = '22023'; end if;
    if v_reason is null then raise exception 'Enter the reason for the refund.' using errcode = '22023'; end if;
    -- Recorded only: a card refund is made in Stripe by staff (no Stripe call here).
    update public.payments set amount_refunded_cents = coalesce(amount_refunded_cents, 0) + (d->>'amountCents')::bigint,
      refunded_at = (v_due + time '12:00') at time zone 'Australia/Melbourne',
      status = case when coalesce(amount_refunded_cents, 0) + (d->>'amountCents')::bigint >= coalesce(amount_paid_cents, amount_cents) then 'refunded' else status end,
      refund_reason = left(concat_ws(E'\n', refund_reason, format('%s refunded %s: %s', public.payment_money((d->>'amountCents')::bigint), to_char(v_due, 'DD/MM/YYYY'), v_reason)), 2000),
      updated_at = now() where id = p.id;
    perform public.payment_plan_log(p.plan_id, null, 'refund_recorded', v_reason, jsonb_build_object('paymentId', p.id, 'amountCents', (d->>'amountCents')::bigint, 'refundedOn', v_due,
      'stripe', p.source = 'stripe'));
    return public.payment_plan_full_json(p.plan_id);

  elsif p_action = 'create_invoice' then
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status = 'cancelled' then raise exception 'The plan is cancelled.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'description', ''))) not between 1 and 200 then raise exception 'Describe the charge (up to 200 characters).' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint < 50 then raise exception 'Enter the amount (at least $0.50).' using errcode = '22023'; end if;
    begin v_due := (d->>'dueDate')::date; exception when others then v_due := null; end;
    if v_due is null then raise exception 'Enter the due date.' using errcode = '22023'; end if;
    if coalesce(d->>'gst', 'gst_free') not in ('gst_free', 'inclusive') then raise exception 'Choose GST-free or GST included.' using errcode = '22023'; end if;
    if coalesce(d->>'feeType', 'other') not in ('enrolment', 'materials', 'oshc', 'other') then raise exception 'Choose the fee type.' using errcode = '22023'; end if;
    select coalesce(max(seq), 0) + 1 into v_seq from public.payment_plan_instalments where plan_id = pl.id;
    insert into public.payment_plan_instalments(plan_id, seq, kind, label, charge_fee_type, charge_gst, amount_cents, issue_date, due_date, stage)
    values (pl.id, v_seq, 'charge', btrim(d->>'description'), coalesce(d->>'feeType', 'other'), coalesce(d->>'gst', 'gst_free'), (d->>'amountCents')::bigint,
            least(v_due, v_today), v_due, 'scheduled') returning * into i;
    perform public.payment_plan_issue(i.id);
    update public.student_payment_plans set status = 'active', updated_at = now() where id = pl.id and status = 'completed';
    perform public.payment_plan_version_add(pl.id, 'Invoice added: ' || btrim(d->>'description'),
      jsonb_build_array(jsonb_build_object('field', 'charge', 'instalmentId', i.id, 'new', jsonb_build_object('label', btrim(d->>'description'), 'amountCents', i.amount_cents, 'dueDate', v_due))));
    perform public.payment_plan_allocate(pl.id);
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'send_reminder' then
    select * into i from public.payment_plan_instalments where id = nullif(d->>'instalmentId', '')::uuid;
    if i.id is null then raise exception 'Instalment not found.' using errcode = 'P0002'; end if;
    select * into pl from public.student_payment_plans where id = i.plan_id;
    select * into v from public.student_invoices where id = i.invoice_id;
    if v.id is null or v.is_void or v.balance_cents = 0 or i.stage in ('paid', 'closed', 'cancelled', 'waived') or i.removed_at is not null then
      raise exception 'There is nothing to pay on this instalment.' using errcode = '22023';
    end if;
    if pl.status = 'on_hold' then raise exception 'The plan is on hold: no reminders while the Qualification is paused.' using errcode = '22023'; end if;
    select max(au.at) into v_last from public.payment_plan_audit au where au.instalment_id = i.id and au.action = 'notice_reminder_manual';
    if v_last > now() - make_interval(hours => public.rule_int('finance.deposit_manual_reminder_cooldown', 24)) then
      raise exception 'A reminder was sent at %; wait before sending another.', to_char(v_last at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI') using errcode = '55000';
    end if;
    delete from public.payment_plan_notices where instalment_id = i.id and kind = 'reminder_manual';
    perform public.payment_plan_notice(i.id, 'reminder_manual');
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'email_invoice' then
    select * into v from public.student_invoices where id = nullif(d->>'invoiceId', '')::uuid;
    select * into i from public.payment_plan_instalments where invoice_id = v.id;
    if v.id is null or i.id is null then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
    select * into pl from public.student_payment_plans where id = i.plan_id;
    select * into e from public.intake_enrolments where id = pl.intake_enrolment_id;
    if v.is_void then raise exception 'This invoice is void.' using errcode = '22023'; end if;
    if coalesce((select btrim(email) from public.enrollment_students where id = pl.student_id), '') = '' then raise exception 'The student has no email address.' using errcode = '22023'; end if;
    v_ref := format('Hello %s,%sPlease find the details of invoice %s below.%sAmount: %s%sPaid: %s%sBalance due: %s%sDue date: %s%s%sPay now: %s%sView or download the invoice (PDF): %s',
      coalesce(nullif(split_part(btrim((select full_name from public.enrollment_students where id = pl.student_id)), ' ', 1), ''), 'there'), E'\n\n', v.invoice_number, E'\n\n',
      public.payment_money(v.total_cents), E'\n', public.payment_money(v.paid_cents), E'\n', public.payment_money(v.balance_cents), E'\n', public.payment_day(v.due_date), E'\n', E'\n',
      public.support_site_origin() || '/agency/fees?pay=' || v.id, E'\n', public.support_site_origin() || '/agency/fees');
    insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
    select pl.tenant_id, e.application_id, btrim(s2.email), 'payment_plan_invoice_email', 'default', 'Invoice ' || v.invoice_number, v_ref,
           public.email_html_wrap(pl.tenant_id, 'Invoice ' || v.invoice_number, v_ref), false
      from public.enrollment_students s2 where s2.id = pl.student_id;
    perform public.payment_plan_log(pl.id, i.id, 'invoice_emailed', null, jsonb_build_object('invoiceId', v.id));
    return public.payment_plan_full_json(pl.id);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 9. Student portal: own plans only; Pay now from the stored invoice balance
create or replace function public.portal_my_payments() returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare v_student uuid := public.portal_student_id();
begin
  -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): a student sees only their own plans.
  if v_student is null then return jsonb_build_object('plans', '[]'::jsonb); end if;
  return jsonb_build_object('plans', coalesce((select jsonb_agg(public.payment_plan_full_json(p.id, 'student') order by p.created_at desc)
    from public.student_payment_plans p where p.student_id = v_student and p.status <> 'awaiting_signature'), '[]'::jsonb),
    'bank', jsonb_build_object('accountName', public.rule_text('finance.bank_account_name', ''), 'bsb', public.rule_text('finance.bank_bsb', ''),
      'accountNumber', public.rule_text('finance.bank_account_number', '')));
end $$;

create or replace function public.portal_invoice_payment(p_invoice uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.student_invoices; v_student uuid := public.portal_student_id(); p public.payments; s public.enrollment_students; v_id uuid;
  i public.payment_plan_instalments; pl public.student_payment_plans;
begin
  select * into v from public.student_invoices where id = p_invoice for update;
  if v.id is null or v_student is null or v.student_id <> v_student then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  select * into i from public.payment_plan_instalments where invoice_id = v.id;
  if i.id is null then raise exception 'This invoice cannot be paid online.' using errcode = '22023'; end if;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  if v.is_void or v.balance_cents = 0 or i.stage in ('paid', 'closed', 'cancelled', 'waived') or i.removed_at is not null then
    raise exception 'There is nothing to pay on this invoice.' using errcode = '22023';
  end if;
  if pl.status = 'on_hold' then raise exception 'Your payment plan is on hold while your enrolment is paused.' using errcode = '22023'; end if;
  -- The amount is the invoice's stored balance, never a figure from the browser.
  select * into p from public.payments where invoice_id = v.id and source = 'stripe' and status in ('pending', 'open', 'processing', 'failed')
   order by created_at desc limit 1;
  if p.id is not null and p.amount_cents = v.balance_cents then return p.id; end if;
  if p.id is not null and p.status = 'processing' then raise exception 'A card payment is being processed. Check back shortly.' using errcode = '55000'; end if;
  if v.balance_cents < 50 then raise exception 'The amount left is below the card minimum ($0.50): please pay it by bank transfer or at reception.' using errcode = '22023'; end if;
  update public.payments set status = 'canceled', checkout_url = null, updated_at = now() where invoice_id = v.id and source = 'stripe' and status in ('pending', 'open', 'failed');
  select * into s from public.enrollment_students where id = v.student_id;
  insert into public.payments(subject_type, subject_id, description, amount_cents, currency, timing, status, fee_type, student_id, course_id,
    intake_enrolment_id, source, created_by, tenant_id, payer_email, invoice_id, plan_id, method)
  values ('other', gen_random_uuid(), left(format('Invoice %s', coalesce(v.invoice_number, '')), 250), v.balance_cents::integer, 'aud', 'independent', 'pending',
    case when i.kind = 'charge' then coalesce(i.charge_fee_type, 'other') else 'tuition' end, v.student_id, v.course_id, v.intake_enrolment_id, 'stripe', auth.uid(), v.tenant_id, s.email, v.id, pl.id, 'stripe')
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 10. Agents: view only, for the students they may see (the "My students" rule)
create or replace function public.portal_can_see_student_payments(p_student uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.portal_student_id() is null and exists (
    select 1 from public.enrollment_students s left join public.agents g on g.id = s.agent_id
     where s.id = p_student and s.archived_at is null and (s.tenant_id is null or public.tenant_scope(s.tenant_id))
       and (public.portal_is_slit_admin()
            or (public.portal_agency_id() is not null and s.agency_id = public.portal_agency_id() and (public.portal_is_agency_admin()
                 or (public.portal_profile_id() is not null and g.profile_id = public.portal_profile_id())
                 or exists (select 1 from public.enrollment_applications a where a.student_id = s.id and public.portal_can_access_application(a.id))))));
$$;

create or replace function public.portal_student_payments(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
begin
  -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): agents see their students' payment status, never edit it.
  if not public.portal_can_see_student_payments(p_student) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  return jsonb_build_object('plans', coalesce((select jsonb_agg(public.payment_plan_full_json(p.id, 'agent') - 'payments' order by p.created_at desc)
    from public.student_payment_plans p where p.student_id = p_student and p.status <> 'awaiting_signature'), '[]'::jsonb));
end $$;

create or replace function public.portal_students_payment_summary(p_students uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('studentId', x.sid, 'status', x.status, 'overdueCents', x.overdue, 'balanceCents', x.balance, 'nextDue', x.next_due, 'nextCents', x.next_cents)), '[]'::jsonb)
  from (
    select s.id sid,
      case when not exists (select 1 from public.student_payment_plans p where p.student_id = s.id and p.status <> 'awaiting_signature') then 'none'
           when bool_or(st.status = 'overdue') then 'overdue'
           when bool_or(pp.status = 'on_hold') then 'on_hold'
           when bool_and(st.status in ('paid', 'waived', 'cancelled')) then 'paid'
           else 'up_to_date' end status,
      coalesce(sum(case when st.status = 'overdue' then st.balance end), 0) overdue,
      coalesce(sum(case when st.status not in ('paid', 'waived', 'cancelled') then st.balance end), 0) balance,
      min(st.due) filter (where st.status in ('upcoming', 'due', 'partially_paid')) next_due,
      (array_agg(st.balance order by st.due) filter (where st.status in ('upcoming', 'due', 'partially_paid')))[1] next_cents
    from unnest(p_students) u(id) join public.enrollment_students s on s.id = u.id
    left join public.student_payment_plans pp on pp.student_id = s.id and pp.status <> 'awaiting_signature'
    left join lateral (select public.payment_instalment_status(i, pp.status, v) status, coalesce(i.stage_due_date, i.due_date) due,
                              case when v.id is not null and not v.is_void then v.balance_cents else i.amount_cents end balance
                         from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id
                        where i.plan_id = pp.id and i.removed_at is null) st on true
    where public.portal_can_see_student_payments(s.id)
    group by s.id) x;
$$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 11. Finance › Payments: instalments (Overdue, Due this week, all) and balances per student
create or replace function public.finance_plan_instalments(p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_today date := public.course_intake_today(); v_from date; v_to date; v_q text := lower(nullif(btrim(coalesce(d->>'q', '')), ''));
  v_view text := coalesce(nullif(d->>'view', ''), 'all'); v_sort text := coalesce(nullif(d->>'sort', ''), 'due'); v_desc boolean := coalesce(d->>'dir', 'asc') = 'desc';
  v_week_start date := date_trunc('week', public.course_intake_today())::date;
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  begin v_from := nullif(d->>'from', '')::date; v_to := nullif(d->>'to', '')::date; exception when others then raise exception 'Enter the dates as dates.' using errcode = '22023'; end;
  return (with base as (
    select i.id, i.plan_id, p.student_id, s.full_name, s.student_number, c.code course_code, i.kind, i.label, i.amount_cents,
      coalesce(i.stage_due_date, i.due_date) due, i.due_date, coalesce(v.paid_cents, 0) paid, case when v.id is not null and not v.is_void then v.balance_cents else 0 end balance,
      public.payment_instalment_status(i, p.status, v) status, v.id invoice_id, v.invoice_number,
      row_number() over (partition by i.plan_id, i.kind order by i.due_date, i.seq) n
    from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
    join public.enrollment_students s on s.id = p.student_id left join public.cms_courses c on c.id = p.course_id
    left join public.student_invoices v on v.id = i.invoice_id
    where i.removed_at is null and p.status <> 'awaiting_signature'
  ), picked as (
    select * from base r
    where (v_q is null or lower(r.full_name) like '%' || v_q || '%' or lower(coalesce(r.student_number, '')) like '%' || v_q || '%' or lower(coalesce(r.invoice_number, '')) like '%' || v_q || '%')
      and (v_from is null or r.due >= v_from) and (v_to is null or r.due <= v_to)
      and case v_view when 'overdue' then r.status = 'overdue'
                      -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): "Due this week" = unpaid and due Monday to Sunday of the current Melbourne week.
                      when 'due_week' then r.status in ('due', 'upcoming', 'partially_paid', 'overdue') and r.due between v_week_start and v_week_start + 6
                      when 'unpaid' then r.status in ('due', 'upcoming', 'partially_paid', 'overdue')
                      when 'paid' then r.status = 'paid' when 'on_hold' then r.status = 'on_hold'
                      else true end
  )
  select jsonb_build_object('total', (select count(*) from picked),
    'summary', jsonb_build_object('overdueCents', (select coalesce(sum(balance), 0) from base where status = 'overdue'),
      'overdueCount', (select count(*) from base where status = 'overdue'),
      'dueWeekCents', (select coalesce(sum(balance), 0) from base where status in ('due', 'upcoming', 'partially_paid', 'overdue') and due between v_week_start and v_week_start + 6),
      'dueWeekCount', (select count(*) from base where status in ('due', 'upcoming', 'partially_paid', 'overdue') and due between v_week_start and v_week_start + 6)),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('instalmentId', x.id, 'planId', x.plan_id, 'studentId', x.student_id, 'studentName', x.full_name,
        'studentNumber', x.student_number, 'courseCode', x.course_code, 'n', x.n, 'kind', x.kind, 'label', x.label, 'dueDate', x.due, 'amountCents', x.amount_cents,
        'paidCents', x.paid, 'balanceCents', x.balance, 'status', x.status, 'invoiceId', x.invoice_id, 'invoiceNumber', x.invoice_number))
      from (select * from picked order by
              case when not v_desc then case v_sort when 'due' then to_char(due, 'YYYYMMDD') when 'student' then lower(full_name) when 'status' then status when 'invoice' then invoice_number end end asc nulls last,
              case when v_desc then case v_sort when 'due' then to_char(due, 'YYYYMMDD') when 'student' then lower(full_name) when 'status' then status when 'invoice' then invoice_number end end desc nulls last,
              case when not v_desc then case v_sort when 'amount' then amount_cents when 'balance' then balance end end asc nulls last,
              case when v_desc then case v_sort when 'amount' then amount_cents when 'balance' then balance end end desc nulls last,
              due, full_name
            limit greatest(1, least(coalesce(nullif(d->>'limit', '')::integer, 50), 500)) offset greatest(0, coalesce(nullif(d->>'offset', '')::integer, 0))) x), '[]'::jsonb)));
end $$;

create or replace function public.finance_student_balances(p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_q text := lower(nullif(btrim(coalesce(d->>'q', '')), '')); v_sort text := coalesce(nullif(d->>'sort', ''), 'overdue');
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by
      case when v_sort = 'next_due' then x."nextDue" end asc nulls last,
      case v_sort when 'student' then null when 'next_due' then null else -(case v_sort when 'balance' then x."balanceCents" when 'paid' then x."paidCents" else x."overdueCents" end) end nulls last,
      x."studentName")
    from (select s.id "studentId", s.full_name "studentName", s.student_number "studentNumber", count(distinct p.id) "plans",
            (select coalesce(sum(p2.total_cents), 0) from public.student_payment_plans p2 where p2.student_id = s.id and p2.status <> 'awaiting_signature') "totalPayableCents",
            coalesce(sum(case when v.id is not null and not v.is_void then v.paid_cents end), 0) "paidCents",
            coalesce(sum(case when st.status not in ('paid', 'waived', 'cancelled') then case when v.id is not null and not v.is_void then v.balance_cents else i.amount_cents end end), 0) "balanceCents",
            coalesce(sum(case when st.status = 'overdue' then v.balance_cents end), 0) "overdueCents",
            min(coalesce(i.stage_due_date, i.due_date)) filter (where st.status in ('upcoming', 'due', 'partially_paid')) "nextDue"
          from public.student_payment_plans p join public.enrollment_students s on s.id = p.student_id
          join public.payment_plan_instalments i on i.plan_id = p.id and i.removed_at is null
          left join public.student_invoices v on v.id = i.invoice_id
          cross join lateral (select public.payment_instalment_status(i, p.status, v) status) st
          where p.status <> 'awaiting_signature'
            and (v_q is null or lower(s.full_name) like '%' || v_q || '%' or lower(coalesce(s.student_number, '')) like '%' || v_q || '%')
          group by s.id, s.full_name, s.student_number) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 12. Invoice and receipt documents (the browser builds the letterhead PDF)
create or replace function public.payment_letter_values(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_app uuid; st public.cms_settings; v jsonb;
begin
  select a.id into v_app from public.enrollment_applications a where a.student_id = p_student order by a.created_at desc limit 1;
  if v_app is not null then
    v := (select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(public.application_letter_values(v_app)->'values', '{}'::jsonb)) e where e.key like 'institute.%');
  end if;
  if v is null then
    select * into st from public.cms_settings order by id limit 1;
    v := (select jsonb_object_agg(r.key, jsonb_build_object('value', x.val, 'raw', x.val, 'source', 'institute', 'missing', x.val = ''))
          from public.letter_variables r cross join lateral (select coalesce(btrim(to_jsonb(st) ->> r.source_ref), '') as val) x where r.source_kind = 'institute');
  end if;
  return coalesce(v, '{}'::jsonb);
end $$;

create or replace function public.student_invoice_document(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare v public.student_invoices; i public.payment_plan_instalments; pl public.student_payment_plans; e public.intake_enrolments; s public.enrollment_students;
begin
  select * into v from public.student_invoices where id = p_invoice;
  if v.id is null or not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
                          or (public.portal_student_id() is not null and public.portal_student_id() = v.student_id)) then
    raise exception 'Invoice not found.' using errcode = 'P0002';
  end if;
  select * into i from public.payment_plan_instalments where invoice_id = v.id;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  select * into e from public.intake_enrolments where id = coalesce(v.intake_enrolment_id, pl.intake_enrolment_id);
  select * into s from public.enrollment_students where id = v.student_id;
  return jsonb_build_object('invoice', public.student_invoice_json(v.id) || jsonb_build_object('isVoid', v.is_void,
      'gstCents', (select coalesce(sum(gst_cents), 0) from public.student_invoice_items where invoice_id = v.id and waived_at is null),
      'allocations', coalesce((select jsonb_agg(jsonb_build_object('paidAt', y.paid_at, 'amountCents', a.amount_cents, 'receiptNumber', y.receipt_number, 'method', y.method) order by y.paid_at)
          from public.payment_allocations a join public.payments y on y.id = a.payment_id where a.invoice_id = v.id and y.status in ('paid', 'refunded')), '[]'::jsonb)),
    'student', jsonb_build_object('name', s.full_name, 'number', s.student_number, 'email', s.email,
      'address', nullif(btrim(concat_ws(', ', nullif(btrim(s.details->>'au_street'), ''), nullif(btrim(s.details->>'au_line2'), ''),
                 nullif(btrim(concat_ws(' ', nullif(btrim(s.details->>'au_suburb'), ''), nullif(btrim(s.details->>'au_state'), ''), nullif(btrim(s.details->>'au_zip'), ''))), ''))), '')),
    'qualification', case when e.id is not null then jsonb_build_object('type', e.enrolment_type, 'coeNumber', e.coe_number, 'voeNumber', e.voe_number,
      'startDate', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'endDate', e.course_end_date) end,
    'instalment', case when i.id is not null then jsonb_build_object('kind', i.kind, 'planName', pl.plan_name, 'status', public.payment_instalment_status(i, pl.status, v)) end,
    'bank', jsonb_build_object('accountName', public.rule_text('finance.bank_account_name', ''), 'bsb', public.rule_text('finance.bank_bsb', ''),
      'accountNumber', public.rule_text('finance.bank_account_number', '')),
    'payLink', case when i.id is not null then public.support_site_origin() || '/agency/fees?pay=' || v.id end,
    'headerHtml', public.letter_standard_header(), 'letterValues', public.payment_letter_values(v.student_id));
end $$;

create or replace function public.payment_receipt_document(p_payment uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare y public.payments; s public.enrollment_students; c public.cms_courses;
begin
  select * into y from public.payments where id = p_payment;
  if y.id is null or y.plan_id is null or y.status not in ('paid', 'refunded') or not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
       or (public.portal_student_id() is not null and public.portal_student_id() = y.student_id)) then
    raise exception 'Receipt not found.' using errcode = 'P0002';
  end if;
  select * into s from public.enrollment_students where id = y.student_id;
  select * into c from public.cms_courses where id = y.course_id;
  return jsonb_build_object('payment', jsonb_build_object('id', y.id, 'receiptNumber', y.receipt_number, 'paidAt', y.paid_at, 'amountCents', coalesce(y.amount_paid_cents, y.amount_cents),
      'refundedCents', coalesce(y.amount_refunded_cents, 0), 'method', y.method, 'reference', y.external_reference, 'description', y.description, 'stripeReceiptUrl', y.receipt_url),
    'allocations', coalesce((select jsonb_agg(jsonb_build_object('invoiceNumber', v.invoice_number, 'amountCents', a.amount_cents, 'dueDate', v.due_date) order by v.due_date)
      from public.payment_allocations a join public.student_invoices v on v.id = a.invoice_id where a.payment_id = y.id), '[]'::jsonb),
    'unallocatedCents', public.payment_net_cents(y) - coalesce((select sum(a.amount_cents) from public.payment_allocations a where a.payment_id = y.id), 0),
    'student', jsonb_build_object('name', s.full_name, 'number', s.student_number), 'course', jsonb_build_object('code', c.code, 'title', c.name),
    'headerHtml', public.letter_standard_header(), 'letterValues', public.payment_letter_values(y.student_id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 13. Grants
revoke all on function public.student_invoice_next_number(), public.payment_receipt_next_number(),
  public.payment_staff_name(), public.payment_net_cents(public.payments), public.payment_instalment_status(public.payment_plan_instalments, text, public.student_invoices),
  public.payment_plan_basis(uuid), public.student_tuition_after_concessions(uuid), public.payment_plan_snapshot(uuid), public.payment_plan_version_add(uuid, text, jsonb),
  public.payment_plan_void_invoice(uuid), public.payment_plan_allocate(uuid), public.payments_plan_before(), public.payments_plan_allocate(),
  public.payment_plan_generate(uuid, date, text), public.payment_plan_on_induction(), public.payment_plan_on_qualification(),
  public.payment_plan_full_json(uuid, text), public.portal_can_see_student_payments(uuid), public.payment_letter_values(uuid),
  public.payment_plan_issue(uuid), public.payment_plan_notice(uuid, text, date), public.student_invoice_recalc(uuid), public.payment_plan_full_payment(),
  public.payment_plan_invoice_paid(), public.payment_plans_daily()
  from public, anon, authenticated;
grant execute on function public.payment_plans_daily() to service_role;
revoke all on function public.student_payment_plan_admin(text, jsonb), public.portal_my_payments(), public.portal_invoice_payment(uuid),
  public.portal_student_payments(uuid), public.portal_students_payment_summary(uuid[]), public.finance_plan_instalments(jsonb), public.finance_student_balances(jsonb),
  public.student_invoice_document(uuid), public.payment_receipt_document(uuid) from public, anon;
grant execute on function public.student_payment_plan_admin(text, jsonb), public.portal_my_payments(), public.portal_invoice_payment(uuid),
  public.portal_student_payments(uuid), public.portal_students_payment_summary(uuid[]), public.finance_plan_instalments(jsonb), public.finance_student_balances(jsonb),
  public.student_invoice_document(uuid), public.payment_receipt_document(uuid) to authenticated;

commit;
