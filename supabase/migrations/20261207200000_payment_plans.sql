-- PAYMENT-PLANS (owner, 2026-12-07: "SLIT Payment Intervention CRM Flowchart"; partial payments are not allowed; a late fee is a
-- separate line on the same invoice; notices go to the student portal dashboard, not by email; payment by card through Stripe and
-- the plan agreement through Signing).
--
-- Plan library (payment_plan_templates) -> a plan assigned to a student's Qualification (student_payment_plans), its agreement signed
-- through Signing -> one instalment per payment (payment_plan_instalments). payment_plans_daily() (cron, every morning) moves each
-- instalment along the flowchart:
--   scheduled -> issued (invoice issued N calendar days before commencement, at once when closer; due on the first day of study;
--   later instalments on the plan's schedule) -> reminders 3 days and 1 day before the due date -> on the due date payments and holds
--   are reconciled: paid in full = closed; a hold or approved arrangement = paused; still owing = the next stage:
--   warning_1 (+$50 line, 5 working days) -> warning_2 (+$50, 5 working days) -> final (+$50, notice of intention to cancel,
--   20 working days to pay or appeal) -> urgent_review (the RTO Manager decides; nothing is cancelled and nothing goes to PRISMS
--   automatically).
-- Every notice is stored once per instalment and kind (payment_plan_notices, unique): no duplicate warnings. Every staff action and
-- every stage is in payment_plan_audit. Amounts, days and fees are Business Rules (finance.plan_*).
-- Nothing reportable changes (fees are not in the NAT files).
begin;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 1. Tables
create table if not exists public.payment_plan_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(btrim(name)) between 1 and 120),
  course_ids text[] not null default '{}',
  instalments integer not null check (instalments between 1 and 60),
  schedule text not null check (schedule in ('upfront', 'weeks', 'months')),
  interval_count integer check (interval_count is null or interval_count between 1 and 52),
  agreement_template_id uuid references hr.sign_templates(id) on delete set null,
  notes text check (notes is null or char_length(notes) <= 1000),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((schedule = 'upfront' and instalments = 1) or (schedule <> 'upfront' and interval_count is not null))
);

create table if not exists public.student_payment_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  intake_enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
  course_id text references public.cms_courses(id) on delete set null,
  template_id uuid references public.payment_plan_templates(id) on delete set null,
  plan_name text not null check (char_length(plan_name) between 1 and 120),
  total_cents bigint not null check (total_cents between 50 and 10000000000),
  commencement_date date not null,
  status text not null default 'awaiting_signature' check (status in ('awaiting_signature', 'active', 'completed', 'cancelled')),
  signing_request_id uuid,
  signed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 1000),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists student_payment_plans_one_open on public.student_payment_plans(intake_enrolment_id)
  where status in ('awaiting_signature', 'active');
create index if not exists student_payment_plans_student_idx on public.student_payment_plans(student_id);

create table if not exists public.payment_plan_instalments (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.student_payment_plans(id) on delete cascade,
  seq integer not null check (seq between 1 and 60),
  amount_cents bigint not null check (amount_cents >= 50),
  issue_date date not null,
  due_date date not null,
  invoice_id uuid unique references public.student_invoices(id) on delete set null,
  stage text not null default 'scheduled'
    check (stage in ('scheduled', 'issued', 'warning_1', 'warning_2', 'final', 'urgent_review', 'paid', 'closed')),
  stage_due_date date,
  hold_kind text check (hold_kind is null or hold_kind in ('hold', 'arrangement')),
  hold_until date,
  hold_reason text check (hold_reason is null or char_length(hold_reason) <= 1000),
  arrangement_request_id uuid,
  decision text check (decision is null or decision in ('more_time', 'start_cancellation', 'paid_elsewhere')),
  decision_reason text check (decision_reason is null or char_length(decision_reason) <= 1000),
  decision_by uuid,
  decision_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (plan_id, seq),
  check (due_date >= issue_date)
);
create index if not exists payment_plan_instalments_open_idx on public.payment_plan_instalments(stage) where stage not in ('paid', 'closed');

create table if not exists public.payment_plan_notices (
  id uuid primary key default gen_random_uuid(),
  instalment_id uuid not null references public.payment_plan_instalments(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  kind text not null check (kind in ('invoice', 'reminder_3d', 'reminder_1d', 'warning_1', 'warning_2', 'final', 'paid')),
  title text not null,
  body text not null,
  balance_cents bigint,
  pay_by date,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (instalment_id, kind)
);
create index if not exists payment_plan_notices_student_idx on public.payment_plan_notices(student_id, created_at desc);

create table if not exists public.payment_plan_audit (
  id bigint generated always as identity primary key,
  plan_id uuid not null references public.student_payment_plans(id) on delete cascade,
  instalment_id uuid references public.payment_plan_instalments(id) on delete cascade,
  action text not null,
  reason text,
  detail jsonb not null default '{}'::jsonb,
  actor uuid,
  at timestamptz not null default now()
);
create index if not exists payment_plan_audit_plan_idx on public.payment_plan_audit(plan_id, at desc);

-- A late fee is its own line on the invoice; a waived line stays on the invoice (shown as waived) and is not counted.
alter table public.student_invoice_items drop constraint if exists student_invoice_items_fee_type_check;
alter table public.student_invoice_items add constraint student_invoice_items_fee_type_check
  check (fee_type in ('tuition', 'enrolment', 'materials', 'oshc', 'other', 'late_fee'));
alter table public.student_invoice_items add column if not exists waived_at timestamptz;
alter table public.student_invoice_items add column if not exists waived_by uuid;
alter table public.student_invoice_items add column if not exists waive_reason text check (waive_reason is null or char_length(waive_reason) <= 1000);
alter table public.student_invoice_items add column if not exists added_on date;

alter table public.payment_plan_templates enable row level security;
alter table public.student_payment_plans enable row level security;
alter table public.payment_plan_instalments enable row level security;
alter table public.payment_plan_notices enable row level security;
alter table public.payment_plan_audit enable row level security;
revoke all on public.payment_plan_templates, public.student_payment_plans, public.payment_plan_instalments, public.payment_plan_notices,
  public.payment_plan_audit from anon, authenticated;
grant select on public.payment_plan_templates, public.student_payment_plans, public.payment_plan_instalments, public.payment_plan_notices,
  public.payment_plan_audit to authenticated;
drop policy if exists payment_plan_templates_admin_read on public.payment_plan_templates;
create policy payment_plan_templates_admin_read on public.payment_plan_templates for select to authenticated using (public.cms_is_admin());
drop policy if exists student_payment_plans_admin_read on public.student_payment_plans;
create policy student_payment_plans_admin_read on public.student_payment_plans for select to authenticated using (public.cms_is_admin());
drop policy if exists payment_plan_instalments_admin_read on public.payment_plan_instalments;
create policy payment_plan_instalments_admin_read on public.payment_plan_instalments for select to authenticated using (public.cms_is_admin());
drop policy if exists payment_plan_notices_admin_read on public.payment_plan_notices;
create policy payment_plan_notices_admin_read on public.payment_plan_notices for select to authenticated using (public.cms_is_admin());
drop policy if exists payment_plan_audit_admin_read on public.payment_plan_audit;
create policy payment_plan_audit_admin_read on public.payment_plan_audit for select to authenticated using (public.cms_is_admin());

-- ---------------------------------------------------------------------------------------------------------------------------
-- 2. Business Rules (live settings, Finance)
do $$ begin
  -- rule-policy: technical payment-plans 2026-12-07 owner (PAYMENT-PLANS): registers the plan settings at the flowchart's values; SLIT changes them on Business Rules.
  perform public.business_rule_add_setting('finance.plan_issue_days_before', 'Payment plan: first invoice, days before commencement', 'Finance & Payments', 'finance', 'payment_plan', 'days', to_jsonb(15),
    jsonb_build_object('min', 0, 'max', 90), 'The first instalment invoice is issued this many calendar days before the commencement date (at once when commencement is closer).');
  perform public.business_rule_add_setting('finance.plan_reminder_days', 'Payment plan: first reminder, days before the due date', 'Finance & Payments', 'finance', 'payment_plan', 'days', to_jsonb(3),
    jsonb_build_object('min', 2, 'max', 30), 'A portal reminder this many calendar days before an instalment is due; a second one the day before.');
  perform public.business_rule_add_setting('finance.plan_late_fee_cents', 'Payment plan: late payment fee (cents)', 'Finance & Payments', 'finance', 'payment_plan', 'number', to_jsonb(5000),
    jsonb_build_object('min', 0, 'max', 100000), 'Added as a separate line on the same invoice at each of the three warnings. Must match the Fees and Refund Policy and the written agreement.');
  perform public.business_rule_add_setting('finance.plan_warning_working_days', 'Payment plan: working days to pay after warning 1 and 2', 'Finance & Payments', 'finance', 'payment_plan', 'days', to_jsonb(5),
    jsonb_build_object('min', 1, 'max', 60), 'Working days (Monday to Friday, public holidays excluded) the student has after the first and the second warning.');
  perform public.business_rule_add_setting('finance.plan_final_working_days', 'Payment plan: working days after the notice of intention to cancel', 'Finance & Payments', 'finance', 'payment_plan', 'days', to_jsonb(20),
    jsonb_build_object('min', 20, 'max', 60), 'National Code 2018 Standard 9: at least 20 working days to access the complaints and appeals process.');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 3. Helpers
/** p_day plus p_n working days: Monday to Friday, public holidays (hr.public_holidays) excluded. */
create or replace function public.payment_add_working_days(p_day date, p_n integer) returns date
language plpgsql stable security definer set search_path = public, hr as $$
declare d date := p_day; n integer := 0;
begin
  while n < greatest(p_n, 0) loop
    d := d + 1;
    -- rule-policy: technical payment-plans 2026-12-07 owner (PAYMENT-PLANS): ISO day 6 and 7 are Saturday and Sunday, never working days.
    if extract(isodow from d) < 6 and not public.rto_holiday_on(d) then n := n + 1; end if;
  end loop;
  return d;
end $$;

create or replace function public.payment_money(p_cents bigint) returns text
language sql immutable as $$ select '$' || to_char(coalesce(p_cents, 0) / 100.0, 'FM999,999,990.00') $$;

create or replace function public.payment_day(p_day date) returns text
language sql immutable as $$ select to_char(p_day, 'FMDy FMDD FMMon YYYY') $$;

/** The notice wording (owner 2026-12-07: drafted to the National Code 2018 Standard 9 and the Fees and Refund Policy). */
create or replace function public.payment_notice_text(p_kind text, p_vars jsonb) returns jsonb
language plpgsql immutable as $$
declare inv text := coalesce(p_vars->>'invoice', '[invoice no]'); course text := coalesce(p_vars->>'course', '[course]');
  amount text := coalesce(p_vars->>'balance', '[amount]'); due text := coalesce(p_vars->>'due', '[due date]'); pay_by text := coalesce(p_vars->>'payBy', '[pay by]');
  fee text := coalesce(p_vars->>'fee', '$50.00'); paid_on text := coalesce(p_vars->>'paidOn', '[date]');
begin
  return case p_kind
    when 'invoice' then jsonb_build_object('title', format('New invoice %s', inv), 'body',
      format('Your invoice %s for %s is ready. Amount: %s. Due date: %s. Please pay the full amount by the due date; part payments are not accepted. You can pay by card from your dashboard.', inv, course, amount, due))
    when 'reminder_3d' then jsonb_build_object('title', format('Payment due on %s', due), 'body',
      format('Reminder: invoice %s (%s) is due on %s. If it is not paid in full by then, a late payment fee of %s applies under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
    when 'reminder_1d' then jsonb_build_object('title', 'Payment due tomorrow', 'body',
      format('Reminder: invoice %s (%s) is due tomorrow, %s. If it is not paid in full by then, a late payment fee of %s applies under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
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

create or replace function public.payment_plan_log(p_plan uuid, p_instalment uuid, p_action text, p_reason text default null, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.payment_plan_audit(plan_id, instalment_id, action, reason, detail, actor) values (p_plan, p_instalment, p_action, p_reason, coalesce(p_detail, '{}'::jsonb), auth.uid());
$$;

/** Stores one notice of an instalment (at most one per kind). */
create or replace function public.payment_plan_notice(p_instalment uuid, p_kind text, p_pay_by date default null) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; pl public.student_payment_plans; v public.student_invoices; c public.cms_courses; t jsonb; v_paid timestamptz;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  select * into v from public.student_invoices where id = i.invoice_id;
  select * into c from public.cms_courses where id = pl.course_id;
  select max(paid_at) into v_paid from public.payments where invoice_id = v.id and status = 'paid';
  t := public.payment_notice_text(p_kind, jsonb_build_object('invoice', v.invoice_number, 'course', trim(coalesce(c.code, '') || ' ' || coalesce(c.name, '')),
    'balance', public.payment_money(case when p_kind = 'paid' then v.paid_cents else v.balance_cents end), 'due', public.payment_day(i.due_date),
    'payBy', public.payment_day(p_pay_by), 'fee', public.payment_money(public.rule_int('finance.plan_late_fee_cents', 5000)),
    'paidOn', public.payment_day(coalesce((v_paid at time zone 'Australia/Melbourne')::date, public.course_intake_today()))));
  insert into public.payment_plan_notices(instalment_id, student_id, kind, title, body, balance_cents, pay_by)
  values (i.id, pl.student_id, p_kind, t->>'title', t->>'body', v.balance_cents, p_pay_by)
  on conflict (instalment_id, kind) do nothing;
  if found then perform public.payment_plan_log(pl.id, i.id, 'notice_' || p_kind, null, jsonb_build_object('balanceCents', v.balance_cents, 'payBy', p_pay_by)); end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 4. Invoices: waived lines are not counted; no part payment of a plan invoice; a plan invoice's lines change only here
create or replace function public.student_invoice_recalc(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_total bigint; v_paid bigint;
begin
  if not exists (select 1 from public.student_invoices where id = p_invoice and source = 'manual') then return; end if;
  select coalesce(sum(total_cents), 0) into v_total from public.student_invoice_items where invoice_id = p_invoice and waived_at is null;
  select coalesce(sum(greatest(coalesce(amount_paid_cents, amount_cents) - coalesce(amount_refunded_cents, 0), 0)), 0) into v_paid
    from public.payments where invoice_id = p_invoice and status in ('paid', 'refunded');
  update public.student_invoices set total_cents = v_total, paid_cents = v_paid,
         balance_cents = greatest(v_total - v_paid - credited_cents, 0), updated_at = now()
   where id = p_invoice;
end $$;

create or replace function public.payment_plan_invoice_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_invoice uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  if coalesce(current_setting('skyline.payment_plan', true), '') = 'on' then return coalesce(new, old); end if;
  if exists (select 1 from public.payment_plan_instalments where invoice_id = v_invoice) then
    raise exception 'This invoice belongs to a payment plan: change it on Finance › Payment plans.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists student_invoice_items_plan_guard on public.student_invoice_items;
create trigger student_invoice_items_plan_guard before insert or update or delete on public.student_invoice_items
  for each row execute function public.payment_plan_invoice_guard();

/** No part payments on a payment plan invoice (owner 2026-12-07): a recorded payment must be the full balance. Card payments are made for the full balance. */
create or replace function public.payment_plan_full_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.student_invoices;
begin
  if new.invoice_id is null or new.status <> 'paid' or new.source <> 'manual' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'paid' then return new; end if;
  if not exists (select 1 from public.payment_plan_instalments where invoice_id = new.invoice_id) then return new; end if;
  select * into v from public.student_invoices where id = new.invoice_id;
  if coalesce(new.amount_paid_cents, new.amount_cents) < v.balance_cents then
    raise exception 'Part payments are not accepted for a payment plan invoice: record the full balance (%).', public.payment_money(v.balance_cents) using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists payments_plan_full_payment on public.payments;
create trigger payments_plan_full_payment before insert or update on public.payments for each row execute function public.payment_plan_full_payment();

/** A plan invoice paid in full closes its instalment at once (the portal shows it paid; no further notice). */
create or replace function public.payment_plan_invoice_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments;
begin
  if new.balance_cents = 0 and new.total_cents > 0 and not new.is_void and (old.balance_cents is distinct from new.balance_cents or old.is_void) then
    select * into i from public.payment_plan_instalments where invoice_id = new.id and stage not in ('paid', 'closed') for update;
    if i.id is not null then
      update public.payment_plan_instalments set stage = 'paid', hold_kind = null, hold_until = null, updated_at = now() where id = i.id;
      perform public.payment_plan_log(i.plan_id, i.id, 'paid', null, jsonb_build_object('paidCents', new.paid_cents, 'previousStage', i.stage));
      perform public.payment_plan_notice(i.id, 'paid');
      update public.student_payment_plans p set status = 'completed', updated_at = now() where p.id = i.plan_id and p.status = 'active'
        and not exists (select 1 from public.payment_plan_instalments x where x.plan_id = p.id and x.stage not in ('paid', 'closed'));
    end if;
  end if;
  return null;
end $$;
drop trigger if exists student_invoices_plan_paid on public.student_invoices;
create trigger student_invoices_plan_paid after update of balance_cents, is_void on public.student_invoices for each row execute function public.payment_plan_invoice_paid();

-- The invoice as the pages show it: lines carry their id, waived state and date added.
create or replace function public.student_invoice_json(p_invoice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', v.id, 'studentId', v.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
    'courseId', v.course_id, 'courseCode', c.code, 'courseTitle', c.name, 'number', v.invoice_number, 'date', v.invoice_date, 'dueDate', v.due_date,
    'totalCents', v.total_cents, 'paidCents', v.paid_cents, 'creditedCents', v.credited_cents, 'balanceCents', v.balance_cents, 'source', v.source,
    'description', v.description,
    'planInstalmentId', (select i.id from public.payment_plan_instalments i where i.invoice_id = v.id),
    'status', case when v.is_void then 'void' when v.balance_cents = 0 and v.total_cents > 0 then 'paid'
                   when v.due_date is not null and v.due_date < public.course_intake_today() then 'overdue'
                   when v.paid_cents > 0 then 'part_paid' else 'unpaid' end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'description', i.description, 'feeType', i.fee_type, 'quantity', i.quantity,
               'unitCents', i.unit_cents, 'totalCents', i.total_cents, 'gstCents', i.gst_cents, 'addedOn', i.added_on,
               'waived', i.waived_at is not null, 'waiveReason', i.waive_reason) order by i.sort) from public.student_invoice_items i where i.invoice_id = v.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'paidAt', p.paid_at, 'amountCents', coalesce(p.amount_paid_cents, p.amount_cents),
               'refundedCents', p.amount_refunded_cents, 'description', p.description, 'reference', p.external_reference, 'source', p.source,
               'receiptUrl', p.receipt_url) order by p.paid_at)
               from public.payments p where p.invoice_id = v.id and p.status in ('paid', 'refunded')), '[]'::jsonb))
  from public.student_invoices v join public.enrollment_students s on s.id = v.student_id left join public.cms_courses c on c.id = v.course_id
  where v.id = p_invoice;
$$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 5. The daily run
/** Issues the invoice of an instalment (a tuition line on a new invoice; due on the instalment's due date, not before today). */
create or replace function public.payment_plan_issue(p_instalment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; pl public.student_payment_plans; s public.enrollment_students; v_today date := public.course_intake_today();
  v_id uuid; v_due date; v_count integer;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment for update;
  if i.stage <> 'scheduled' or i.invoice_id is not null then return; end if;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  select * into s from public.enrollment_students where id = pl.student_id;
  select count(*) into v_count from public.payment_plan_instalments where plan_id = pl.id;
  v_due := greatest(i.due_date, v_today);
  perform set_config('skyline.payment_plan', 'on', true);
  insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source)
  values (pl.tenant_id, pl.student_id, pl.intake_enrolment_id, pl.course_id,
          'INV-' || to_char(v_today, 'YYYY') || '-' || lpad(nextval('public.student_invoice_number_seq')::text, 5, '0'),
          v_today, v_due, left(format('%s · instalment %s of %s', pl.plan_name, i.seq, v_count), 300), 'manual')
  returning id into v_id;
  insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, sort, added_on)
  values (v_id, format('Tuition · instalment %s of %s', i.seq, v_count), 'tuition', 1, i.amount_cents, i.amount_cents, 1, v_today);
  perform set_config('skyline.payment_plan', '', true);
  perform public.student_invoice_recalc(v_id);
  update public.payment_plan_instalments set invoice_id = v_id, stage = 'issued', stage_due_date = v_due, updated_at = now() where id = i.id;
  perform public.payment_plan_log(pl.id, i.id, 'invoice_issued', null, jsonb_build_object('invoiceId', v_id, 'dueDate', v_due, 'amountCents', i.amount_cents));
  perform public.payment_plan_notice(i.id, 'invoice');
end $$;

/** Moves an overdue instalment to its next stage: a late-fee line on the same invoice and a new pay-by date; after the final notice the RTO Manager's review. */
create or replace function public.payment_plan_escalate(p_instalment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; v_today date := public.course_intake_today(); v_next text; v_pay_by date; v_fee bigint; v_sort integer;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment for update;
  v_next := case i.stage when 'issued' then 'warning_1' when 'warning_1' then 'warning_2' when 'warning_2' then 'final' when 'final' then 'urgent_review' end;
  if v_next is null then return; end if;
  if v_next = 'urgent_review' then
    update public.payment_plan_instalments set stage = 'urgent_review', updated_at = now() where id = i.id;
    perform public.payment_plan_log(i.plan_id, i.id, 'urgent_review', 'The final notice period ended unpaid: the RTO Manager decides (no automatic cancellation, nothing sent to PRISMS).');
    return;
  end if;
  v_pay_by := public.payment_add_working_days(v_today, case when v_next = 'final' then public.rule_int('finance.plan_final_working_days', 20)
                                                            else public.rule_int('finance.plan_warning_working_days', 5) end);
  v_fee := public.rule_int('finance.plan_late_fee_cents', 5000);
  if v_fee > 0 then
    select coalesce(max(sort), 0) + 1 into v_sort from public.student_invoice_items where invoice_id = i.invoice_id;
    perform set_config('skyline.payment_plan', 'on', true);
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, sort, added_on)
    values (i.invoice_id, case v_next when 'warning_1' then 'Late payment fee · first warning' when 'warning_2' then 'Late payment fee · second warning'
                               else 'Late payment fee · final warning' end, 'late_fee', 1, v_fee, v_fee, v_sort, v_today);
    perform set_config('skyline.payment_plan', '', true);
  end if;
  update public.student_invoices set due_date = v_pay_by, updated_at = now() where id = i.invoice_id;
  perform public.student_invoice_recalc(i.invoice_id);
  -- A card payment started for the old amount is not offered again.
  update public.payments set status = 'canceled', checkout_url = null, updated_at = now() where invoice_id = i.invoice_id and status in ('pending', 'failed');
  update public.payment_plan_instalments set stage = v_next, stage_due_date = v_pay_by, updated_at = now() where id = i.id;
  perform public.payment_plan_log(i.plan_id, i.id, v_next, null, jsonb_build_object('lateFeeCents', v_fee, 'payBy', v_pay_by));
  perform public.payment_plan_notice(i.id, v_next, v_pay_by);
end $$;

/** The daily run (cron payment-plans-daily; Admins may run it from the page). Returns what it did. */
create or replace function public.payment_plans_daily() returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare v_today date := public.course_intake_today(); r record; n_active integer := 0; n_issued integer := 0; n_reminders integer := 0; n_moved integer := 0;
  v_rem integer := public.rule_int('finance.plan_reminder_days', 3); v public.student_invoices;
begin
  -- Plans whose agreement is signed become active.
  for r in select p.id from public.student_payment_plans p join hr.sign_requests q on q.id = p.signing_request_id
            where p.status = 'awaiting_signature' and q.state = 'completed' loop
    update public.student_payment_plans set status = 'active', signed_at = coalesce(signed_at, now()), updated_at = now() where id = r.id;
    perform public.payment_plan_log(r.id, null, 'agreement_signed');
    n_active := n_active + 1;
  end loop;
  -- Invoices due to be issued.
  for r in select i.id from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
            where p.status = 'active' and i.stage = 'scheduled' and i.issue_date <= v_today order by i.issue_date, i.seq loop
    perform public.payment_plan_issue(r.id); n_issued := n_issued + 1;
  end loop;
  for r in select i.* from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
            where p.status = 'active' and i.stage in ('issued', 'warning_1', 'warning_2', 'final') loop
    select * into v from public.student_invoices where id = r.invoice_id;
    if v.id is null or v.is_void then
      update public.payment_plan_instalments set stage = 'closed', updated_at = now() where id = r.id;
      perform public.payment_plan_log(r.plan_id, r.id, 'closed', 'The invoice was voided.');
      continue;
    end if;
    if v.balance_cents = 0 and v.total_cents > 0 then continue; end if; -- closed by the paid trigger
    if r.stage = 'issued' and v_today < r.stage_due_date then
      if v_today = r.stage_due_date - 1 then
        perform public.payment_plan_notice(r.id, 'reminder_1d'); n_reminders := n_reminders + 1;
      elsif v_today >= r.stage_due_date - v_rem then
        perform public.payment_plan_notice(r.id, 'reminder_3d'); n_reminders := n_reminders + 1;
      end if;
      continue;
    end if;
    if r.hold_until is not null and r.hold_until >= v_today then continue; end if; -- hold or approved arrangement: paused
    if v_today > r.stage_due_date then perform public.payment_plan_escalate(r.id); n_moved := n_moved + 1; end if;
  end loop;
  return jsonb_build_object('date', v_today, 'activated', n_active, 'issued', n_issued, 'reminders', n_reminders, 'moved', n_moved);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 6. Staff (Admins): Finance › Payment plans
create or replace function public.payment_plan_json(p_plan uuid) returns jsonb
language sql stable security definer set search_path = public, hr as $$
  select jsonb_build_object('id', p.id, 'studentId', p.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'studentEmail', s.email,
    'enrolmentId', p.intake_enrolment_id, 'courseId', p.course_id, 'courseCode', c.code, 'courseTitle', c.name, 'templateId', p.template_id,
    'planName', p.plan_name, 'totalCents', p.total_cents, 'commencementDate', p.commencement_date, 'status', p.status,
    'signingRequestId', p.signing_request_id, 'signingStatus', (select hr.sign_status(q) from hr.sign_requests q where q.id = p.signing_request_id),
    'signedAt', p.signed_at, 'createdAt', p.created_at, 'cancelReason', p.cancel_reason,
    'instalments', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'seq', i.seq, 'amountCents', i.amount_cents, 'issueDate', i.issue_date, 'dueDate', i.due_date,
        'stage', i.stage, 'stageDueDate', i.stage_due_date, 'holdKind', i.hold_kind, 'holdUntil', i.hold_until, 'holdReason', i.hold_reason,
        'arrangementRequestId', i.arrangement_request_id, 'decision', i.decision, 'decisionReason', i.decision_reason, 'decisionAt', i.decision_at,
        'invoice', case when i.invoice_id is not null then public.student_invoice_json(i.invoice_id) end,
        'notices', coalesce((select jsonb_agg(jsonb_build_object('kind', n.kind, 'title', n.title, 'createdAt', n.created_at, 'readAt', n.read_at, 'payBy', n.pay_by) order by n.created_at)
                    from public.payment_plan_notices n where n.instalment_id = i.id), '[]'::jsonb)) order by i.seq)
      from public.payment_plan_instalments i where i.plan_id = p.id), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'reason', a.reason, 'detail', a.detail, 'at', a.at,
        'by', coalesce((select u.name from public.cms_users u where u.auth_user_id = a.actor limit 1), case when a.actor is null then 'System' else 'Staff' end)) order by a.at desc, a.id desc)
      from public.payment_plan_audit a where a.plan_id = p.id), '[]'::jsonb))
  from public.student_payment_plans p join public.enrollment_students s on s.id = p.student_id left join public.cms_courses c on c.id = p.course_id
  where p.id = p_plan;
$$;

/** The instalments of a plan: equal amounts (the last takes the rounding), the first issued N days before commencement and due on it. */
create or replace function public.payment_plan_schedule(p_template uuid, p_total bigint, p_commencement date)
returns table(seq integer, amount_cents bigint, issue_date date, due_date date)
language plpgsql stable security definer set search_path = public as $$
declare t public.payment_plan_templates; k integer; v_due date; v_part bigint; v_days integer := public.rule_int('finance.plan_issue_days_before', 15);
begin
  select * into t from public.payment_plan_templates where id = p_template;
  v_part := p_total / t.instalments;
  for k in 1..t.instalments loop
    v_due := case t.schedule when 'weeks' then p_commencement + (k - 1) * 7 * t.interval_count
                             when 'months' then (p_commencement + make_interval(months => (k - 1) * t.interval_count))::date
                             else p_commencement end;
    seq := k; due_date := v_due; issue_date := v_due - v_days;
    amount_cents := case when k = t.instalments then p_total - v_part * (t.instalments - 1) else v_part end;
    return next;
  end loop;
end $$;

/**
 * Finance › Payment plans (Admins). Actions:
 *   templates | template_save {id?, name, courseIds, instalments, schedule, intervalCount, agreementTemplateId, notes, active}
 *   enrolments {q}: Qualifications to assign a plan to | preview {templateId, totalCents, commencementDate}
 *   assign {enrolmentId, templateId, totalCents, commencementDate?} | link_request {planId | instalmentId, requestId}
 *   plans {status?, stage?, q?} | plan {id} | hold {instalmentId, kind, until, reason} | release_hold {instalmentId, reason}
 *   waive {itemId, reason} | decision {instalmentId, decision, reason, until?} | cancel {planId, reason}
 *   report {date} | wording | run_now
 */
create or replace function public.payment_plan_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
#variable_conflict use_column
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_id uuid; t public.payment_plan_templates; e public.intake_enrolments; pl public.student_payment_plans;
  i public.payment_plan_instalments; v_total bigint; v_start date; v_course text; v_until date; v_reason text := nullif(btrim(coalesce(d->>'reason', '')), '');
  it public.student_invoice_items; v_date date; v_q text := lower(nullif(btrim(coalesce(d->>'q', '')), ''));
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Admins only' using errcode = '42501'; end if;

  if p_action = 'templates' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'courseIds', x.course_ids, 'instalments', x.instalments, 'schedule', x.schedule,
      'intervalCount', x.interval_count, 'agreementTemplateId', x.agreement_template_id,
      'agreementTemplateName', (select s.name from hr.sign_templates s where s.id = x.agreement_template_id), 'notes', x.notes, 'active', x.active,
      'students', (select count(*) from public.student_payment_plans p where p.template_id = x.id and p.status in ('awaiting_signature', 'active'))) order by x.active desc, x.name)
      from public.payment_plan_templates x), '[]'::jsonb);

  elsif p_action = 'template_save' then
    v_id := nullif(d->>'id', '')::uuid;
    if btrim(coalesce(d->>'name', '')) = '' then raise exception 'Enter the plan name.' using errcode = '22023'; end if;
    if coalesce(d->>'schedule', '') not in ('upfront', 'weeks', 'months') then raise exception 'Choose the schedule.' using errcode = '22023'; end if;
    if v_id is null then
      insert into public.payment_plan_templates(name, course_ids, instalments, schedule, interval_count, agreement_template_id, notes, active, created_by)
      values (btrim(d->>'name'), coalesce(array(select jsonb_array_elements_text(coalesce(d->'courseIds', '[]'::jsonb))), '{}'),
              case when d->>'schedule' = 'upfront' then 1 else coalesce(nullif(d->>'instalments', '')::integer, 0) end, d->>'schedule',
              case when d->>'schedule' = 'upfront' then null else nullif(d->>'intervalCount', '')::integer end,
              nullif(d->>'agreementTemplateId', '')::uuid, nullif(btrim(coalesce(d->>'notes', '')), ''), coalesce((d->>'active')::boolean, true), auth.uid())
      returning id into v_id;
    else
      update public.payment_plan_templates set name = btrim(d->>'name'), course_ids = coalesce(array(select jsonb_array_elements_text(coalesce(d->'courseIds', '[]'::jsonb))), '{}'),
        instalments = case when d->>'schedule' = 'upfront' then 1 else coalesce(nullif(d->>'instalments', '')::integer, 0) end, schedule = d->>'schedule',
        interval_count = case when d->>'schedule' = 'upfront' then null else nullif(d->>'intervalCount', '')::integer end,
        agreement_template_id = nullif(d->>'agreementTemplateId', '')::uuid, notes = nullif(btrim(coalesce(d->>'notes', '')), ''),
        active = coalesce((d->>'active')::boolean, true), updated_at = now()
      where id = v_id;
      if not found then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    end if;
    return jsonb_build_object('id', v_id);

  elsif p_action = 'enrolments' then
    return coalesce((select jsonb_agg(x order by x->>'studentName') from (
      select jsonb_build_object('enrolmentId', e2.id, 'studentId', s.id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'email', s.email,
        'courseId', ci.course_id, 'courseCode', c.code, 'courseTitle', c.name, 'status', e2.status,
        'commencementDate', coalesce(e2.actual_start_date, e2.course_start_date, e2.planned_start_date),
        'hasPlan', exists (select 1 from public.student_payment_plans p where p.intake_enrolment_id = e2.id and p.status in ('awaiting_signature', 'active'))) x
      from public.intake_enrolments e2 join public.enrollment_students s on s.id = e2.student_id
      join public.course_intakes ci on ci.id = e2.intake_id left join public.cms_courses c on c.id = ci.course_id
      where e2.archived_at is null and v_q is not null
        and (lower(s.full_name) like '%' || v_q || '%' or lower(coalesce(s.student_number, '')) like '%' || v_q || '%' or lower(coalesce(s.email, '')) like '%' || v_q || '%')
      limit 25) y), '[]'::jsonb);

  elsif p_action = 'preview' then
    v_total := round(coalesce(nullif(d->>'totalCents', '')::numeric, 0));
    begin v_start := nullif(d->>'commencementDate', '')::date; exception when others then v_start := null; end;
    if v_total < 50 or v_start is null or nullif(d->>'templateId', '') is null then return '[]'::jsonb; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('seq', x.seq, 'amountCents', x.amount_cents,
        'issueDate', greatest(x.issue_date, public.course_intake_today()), 'dueDate', x.due_date) order by x.seq)
      from public.payment_plan_schedule((d->>'templateId')::uuid, v_total, v_start) x), '[]'::jsonb);

  elsif p_action = 'assign' then
    select * into t from public.payment_plan_templates where id = nullif(d->>'templateId', '')::uuid and active;
    if t.id is null then raise exception 'Choose a plan from the library.' using errcode = '22023'; end if;
    select * into e from public.intake_enrolments where id = nullif(d->>'enrolmentId', '')::uuid;
    if e.id is null then raise exception 'Choose the student''s Qualification.' using errcode = '22023'; end if;
    select course_id into v_course from public.course_intakes where id = e.intake_id;
    if cardinality(t.course_ids) > 0 and not (v_course = any(t.course_ids)) then raise exception '"%" is not offered for this course.', t.name using errcode = '22023'; end if;
    v_total := round(coalesce(nullif(d->>'totalCents', '')::numeric, 0));
    if v_total < 50 then raise exception 'Enter the plan total.' using errcode = '22023'; end if;
    begin v_start := coalesce(nullif(d->>'commencementDate', '')::date, e.actual_start_date, e.course_start_date, e.planned_start_date);
    exception when others then raise exception 'Enter the commencement date as a date.' using errcode = '22023'; end;
    if v_start is null then raise exception 'This Qualification has no commencement date: enter it.' using errcode = '22023'; end if;
    if exists (select 1 from public.student_payment_plans where intake_enrolment_id = e.id and status in ('awaiting_signature', 'active')) then
      raise exception 'This Qualification already has a payment plan: cancel it first.' using errcode = '23505';
    end if;
    insert into public.student_payment_plans(tenant_id, student_id, intake_enrolment_id, course_id, template_id, plan_name, total_cents, commencement_date, status, created_by)
    select s.tenant_id, s.id, e.id, v_course, t.id, t.name, v_total, v_start,
           case when t.agreement_template_id is null then 'active' else 'awaiting_signature' end, auth.uid()
    from public.enrollment_students s where s.id = e.student_id
    returning * into pl;
    insert into public.payment_plan_instalments(plan_id, seq, amount_cents, issue_date, due_date)
    select pl.id, x.seq, x.amount_cents, x.issue_date, x.due_date from public.payment_plan_schedule(t.id, v_total, v_start) x;
    perform public.payment_plan_log(pl.id, null, 'assigned', null, jsonb_build_object('plan', t.name, 'totalCents', v_total, 'commencementDate', v_start));
    -- A plan without an agreement starts at once; its first invoice is issued now when its issue date has come.
    if pl.status = 'active' then perform public.payment_plans_daily(); end if;
    return jsonb_build_object('id', pl.id, 'agreementTemplateId', t.agreement_template_id, 'plan', public.payment_plan_json(pl.id));

  elsif p_action = 'link_request' then
    if not exists (select 1 from hr.sign_requests where id = nullif(d->>'requestId', '')::uuid) then raise exception 'Signing request not found.' using errcode = 'P0002'; end if;
    if nullif(d->>'planId', '') is not null then
      update public.student_payment_plans set signing_request_id = (d->>'requestId')::uuid, updated_at = now() where id = (d->>'planId')::uuid returning * into pl;
      if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
      perform public.payment_plan_log(pl.id, null, 'agreement_sent', null, jsonb_build_object('requestId', d->>'requestId'));
    else
      update public.payment_plan_instalments set arrangement_request_id = (d->>'requestId')::uuid, updated_at = now() where id = (d->>'instalmentId')::uuid returning * into i;
      if i.id is null then raise exception 'Instalment not found.' using errcode = 'P0002'; end if;
      perform public.payment_plan_log(i.plan_id, i.id, 'arrangement_sent', null, jsonb_build_object('requestId', d->>'requestId'));
    end if;
    return jsonb_build_object('ok', true);

  elsif p_action = 'plans' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'courseCode', c.code,
        'planName', p.plan_name, 'status', p.status, 'totalCents', p.total_cents, 'commencementDate', p.commencement_date,
        'stage', (select i.stage from public.payment_plan_instalments i where i.plan_id = p.id and i.stage not in ('paid', 'closed', 'scheduled')
                  order by array_position(array['urgent_review', 'final', 'warning_2', 'warning_1', 'issued'], i.stage), i.seq limit 1),
        'onHold', exists (select 1 from public.payment_plan_instalments i where i.plan_id = p.id and i.hold_until >= public.course_intake_today()),
        'overdueCents', coalesce((select sum(v.balance_cents) from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id
                                   where i.plan_id = p.id and not v.is_void and v.due_date < public.course_intake_today()), 0),
        'nextDue', (select min(i.coalesced) from (select coalesce(i2.stage_due_date, i2.due_date) coalesced from public.payment_plan_instalments i2
                    where i2.plan_id = p.id and i2.stage not in ('paid', 'closed')) i)) order by p.created_at desc)
      from public.student_payment_plans p join public.enrollment_students s on s.id = p.student_id left join public.cms_courses c on c.id = p.course_id
      where (nullif(d->>'status', '') is null or p.status = d->>'status')
        and (v_q is null or lower(s.full_name) like '%' || v_q || '%' or lower(coalesce(s.student_number, '')) like '%' || v_q || '%')
        and (nullif(d->>'stage', '') is null or exists (select 1 from public.payment_plan_instalments i where i.plan_id = p.id and i.stage = d->>'stage'))), '[]'::jsonb);

  elsif p_action = 'plan' then
    if not exists (select 1 from public.student_payment_plans where id = nullif(d->>'id', '')::uuid) then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    return public.payment_plan_json((d->>'id')::uuid);

  elsif p_action in ('hold', 'release_hold', 'decision') then
    select * into i from public.payment_plan_instalments where id = nullif(d->>'instalmentId', '')::uuid for update;
    if i.id is null then raise exception 'Instalment not found.' using errcode = 'P0002'; end if;
    if v_reason is null then raise exception 'Enter the reason; it is kept in the audit trail.' using errcode = '22023'; end if;
    if p_action = 'hold' then
      if i.stage not in ('issued', 'warning_1', 'warning_2', 'final', 'urgent_review') then raise exception 'Only an issued, unpaid instalment can be put on hold.' using errcode = '22023'; end if;
      if coalesce(d->>'kind', '') not in ('hold', 'arrangement') then raise exception 'Choose a hold or an approved payment arrangement.' using errcode = '22023'; end if;
      begin v_until := nullif(d->>'until', '')::date; exception when others then v_until := null; end;
      if v_until is null or v_until < public.course_intake_today() then raise exception 'Enter the date the hold lasts until (today or later).' using errcode = '22023'; end if;
      -- rule-policy: technical payment-plans 2026-12-07 owner (PAYMENT-PLANS): a hold is a staff decision of at most one year; no configurable value.
      if v_until > public.course_intake_today() + 366 then raise exception 'A hold can last at most a year.' using errcode = '22023'; end if;
      update public.payment_plan_instalments set hold_kind = d->>'kind', hold_until = v_until, hold_reason = v_reason,
        stage_due_date = case when stage = 'urgent_review' then v_until else greatest(coalesce(stage_due_date, v_until), v_until) end,
        stage = case when stage = 'urgent_review' then 'final' else stage end, updated_at = now() where id = i.id;
      perform public.payment_plan_log(i.plan_id, i.id, d->>'kind', v_reason, jsonb_build_object('until', v_until));
    elsif p_action = 'release_hold' then
      update public.payment_plan_instalments set hold_kind = null, hold_until = null, hold_reason = null, updated_at = now() where id = i.id;
      perform public.payment_plan_log(i.plan_id, i.id, 'hold_released', v_reason);
    else
      if i.stage <> 'urgent_review' then raise exception 'A decision is recorded once the final notice period has ended.' using errcode = '22023'; end if;
      if coalesce(d->>'decision', '') not in ('more_time', 'start_cancellation', 'paid_elsewhere') then raise exception 'Choose the decision.' using errcode = '22023'; end if;
      if d->>'decision' = 'more_time' then
        begin v_until := nullif(d->>'until', '')::date; exception when others then v_until := null; end;
        if v_until is null or v_until < public.course_intake_today() then raise exception 'Enter the new pay-by date.' using errcode = '22023'; end if;
        update public.payment_plan_instalments set stage = 'final', stage_due_date = v_until, hold_kind = 'arrangement', hold_until = v_until, hold_reason = v_reason where id = i.id;
      elsif d->>'decision' = 'paid_elsewhere' then
        update public.payment_plan_instalments set stage = 'closed' where id = i.id;
      end if;
      update public.payment_plan_instalments set decision = d->>'decision', decision_reason = v_reason, decision_by = auth.uid(), decision_at = now(), updated_at = now() where id = i.id;
      perform public.payment_plan_log(i.plan_id, i.id, 'decision_' || (d->>'decision'), v_reason, jsonb_build_object('until', v_until));
    end if;
    return public.payment_plan_json(i.plan_id);

  elsif p_action = 'waive' then
    select * into it from public.student_invoice_items where id = nullif(d->>'itemId', '')::uuid for update;
    if it.id is null or it.fee_type <> 'late_fee' then raise exception 'Only a late payment fee can be waived.' using errcode = '22023'; end if;
    if it.waived_at is not null then raise exception 'This fee is already waived.' using errcode = '22023'; end if;
    if v_reason is null then raise exception 'Enter the reason; it is kept in the audit trail.' using errcode = '22023'; end if;
    select * into i from public.payment_plan_instalments where invoice_id = it.invoice_id;
    if i.id is null then raise exception 'This invoice is not part of a payment plan.' using errcode = '22023'; end if;
    if i.stage in ('paid', 'closed') then raise exception 'This invoice is closed.' using errcode = '22023'; end if;
    perform set_config('skyline.payment_plan', 'on', true);
    update public.student_invoice_items set waived_at = now(), waived_by = auth.uid(), waive_reason = v_reason where id = it.id;
    perform set_config('skyline.payment_plan', '', true);
    update public.payments set status = 'canceled', checkout_url = null, updated_at = now() where invoice_id = it.invoice_id and status in ('pending', 'failed');
    perform public.student_invoice_recalc(it.invoice_id);
    perform public.payment_plan_log(i.plan_id, i.id, 'fee_waived', v_reason, jsonb_build_object('item', it.description, 'cents', it.total_cents));
    return public.payment_plan_json(i.plan_id);

  elsif p_action = 'cancel' then
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if v_reason is null then raise exception 'Enter the reason; it is kept in the audit trail.' using errcode = '22023'; end if;
    if pl.status in ('cancelled', 'completed') then raise exception 'This plan is already %.', pl.status using errcode = '22023'; end if;
    -- Invoices already issued stay (they are owed); instalments not yet issued are closed.
    update public.payment_plan_instalments set stage = 'closed', updated_at = now() where plan_id = pl.id and stage = 'scheduled';
    update public.student_payment_plans set status = 'cancelled', cancelled_at = now(), cancel_reason = v_reason, updated_at = now() where id = pl.id;
    perform public.payment_plan_log(pl.id, null, 'plan_cancelled', v_reason);
    return public.payment_plan_json(pl.id);

  elsif p_action = 'report' then
    begin v_date := coalesce(nullif(d->>'date', '')::date, public.course_intake_today()); exception when others then v_date := public.course_intake_today(); end;
    return coalesce((select jsonb_agg(x order by x->>'studentName', x->>'invoiceNumber') from (
      select jsonb_build_object('studentNumber', s.student_number, 'studentName', s.full_name, 'courseCode', c.code, 'invoiceNumber', v.invoice_number,
        'type', case when it2.fee_type = 'late_fee' then it2.description else format('Instalment %s', i2.seq) end,
        'issueDate', v.invoice_date, 'dueDate', v.due_date, 'amountCents', v.balance_cents, 'stage', i2.stage) x
      from public.student_invoice_items it2 join public.student_invoices v on v.id = it2.invoice_id
      join public.payment_plan_instalments i2 on i2.invoice_id = v.id
      join public.enrollment_students s on s.id = v.student_id left join public.cms_courses c on c.id = v.course_id
      where it2.added_on = v_date and not v.is_void) y), '[]'::jsonb);

  elsif p_action = 'wording' then
    return (select jsonb_agg(jsonb_build_object('kind', k) || public.payment_notice_text(k, '{}'::jsonb) order by o)
      from unnest(array['invoice', 'reminder_3d', 'reminder_1d', 'warning_1', 'warning_2', 'final', 'paid']) with ordinality as w(k, o));

  elsif p_action = 'run_now' then
    return public.payment_plans_daily();
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 7. Student portal: notices on the dashboard and paying the full balance by card
create or replace function public.portal_payment_notices() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  if v_student is null then return jsonb_build_object('notices', '[]'::jsonb, 'open', '[]'::jsonb); end if;
  return jsonb_build_object(
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'createdAt', n.created_at, 'readAt', n.read_at,
        'invoiceId', i.invoice_id, 'closed', i.stage in ('paid', 'closed')) order by n.created_at desc)
      from public.payment_plan_notices n join public.payment_plan_instalments i on i.id = n.instalment_id where n.student_id = v_student), '[]'::jsonb),
    'open', coalesce((select jsonb_agg(jsonb_build_object('invoiceId', v.id, 'number', v.invoice_number, 'balanceCents', v.balance_cents, 'dueDate', v.due_date,
        'stage', i.stage) order by v.due_date)
      from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id
      where v.student_id = v_student and not v.is_void and v.balance_cents > 0 and i.stage not in ('paid', 'closed', 'scheduled')), '[]'::jsonb),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('planName', p.plan_name, 'status', p.status, 'signedAt', p.signed_at, 'courseCode', c.code,
        'instalments', (select jsonb_agg(jsonb_build_object('seq', i.seq, 'amountCents', i.amount_cents, 'dueDate', i.due_date, 'stage', i.stage) order by i.seq)
                        from public.payment_plan_instalments i where i.plan_id = p.id)) order by p.created_at desc)
      from public.student_payment_plans p left join public.cms_courses c on c.id = p.course_id where p.student_id = v_student and p.status <> 'cancelled'), '[]'::jsonb));
end $$;

create or replace function public.portal_payment_notice_read(p_notice uuid) returns void
language sql security definer set search_path = public as $$
  update public.payment_plan_notices set read_at = coalesce(read_at, now()) where id = p_notice and student_id = public.portal_student_id();
$$;

/**
 * The card payment of a plan invoice for the signed-in student (called by the payments function with the student's session):
 * the full balance only. Reuses a payment started for the same amount; otherwise starts a new one. Returns the payment id.
 */
create or replace function public.portal_invoice_payment(p_invoice uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.student_invoices; v_student uuid := public.portal_student_id(); p public.payments; s public.enrollment_students; v_id uuid;
begin
  select * into v from public.student_invoices where id = p_invoice for update;
  if v.id is null or v_student is null or v.student_id <> v_student then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.payment_plan_instalments where invoice_id = v.id) then raise exception 'This invoice cannot be paid online.' using errcode = '22023'; end if;
  if v.is_void or v.balance_cents = 0 then raise exception 'There is nothing to pay on this invoice.' using errcode = '22023'; end if;
  select * into p from public.payments where invoice_id = v.id and source = 'stripe' and status in ('pending', 'open', 'processing', 'failed')
   order by created_at desc limit 1;
  if p.id is not null and p.amount_cents = v.balance_cents then return p.id; end if;
  if p.id is not null and p.status = 'processing' then raise exception 'A card payment is being processed. Check back shortly.' using errcode = '55000'; end if;
  update public.payments set status = 'canceled', checkout_url = null, updated_at = now() where invoice_id = v.id and source = 'stripe' and status in ('pending', 'open', 'failed');
  select * into s from public.enrollment_students where id = v.student_id;
  insert into public.payments(subject_type, subject_id, description, amount_cents, currency, timing, status, fee_type, student_id, course_id,
    intake_enrolment_id, source, created_by, tenant_id, payer_email, invoice_id)
  values ('other', gen_random_uuid(), left(format('Invoice %s', coalesce(v.invoice_number, '')), 250), v.balance_cents::integer, 'aud', 'independent', 'pending',
    'tuition', v.student_id, v.course_id, v.intake_enrolment_id, 'stripe', auth.uid(), v.tenant_id, s.email, v.id)
  returning id into v_id;
  return v_id;
end $$;

/** May the signed-in student see this payment (the payments function checks before reading it back from Stripe)? */
create or replace function public.portal_owns_payment(p_payment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payments p where p.id = p_payment and p.invoice_id is not null and p.student_id = public.portal_student_id());
$$;

revoke all on function public.payment_add_working_days(date, integer), public.payment_plan_log(uuid, uuid, text, text, jsonb),
  public.payment_plan_notice(uuid, text, date), public.payment_plan_issue(uuid), public.payment_plan_escalate(uuid), public.payment_plans_daily(),
  public.payment_plan_json(uuid), public.payment_plan_schedule(uuid, bigint, date), public.payment_plan_invoice_guard(), public.payment_plan_full_payment(),
  public.payment_plan_invoice_paid() from public, anon, authenticated;
grant execute on function public.payment_plans_daily() to service_role;
revoke all on function public.payment_plan_admin(text, jsonb), public.portal_payment_notices(), public.portal_payment_notice_read(uuid),
  public.portal_invoice_payment(uuid), public.portal_owns_payment(uuid) from public, anon;
grant execute on function public.payment_plan_admin(text, jsonb), public.portal_payment_notices(), public.portal_payment_notice_read(uuid),
  public.portal_invoice_payment(uuid), public.portal_owns_payment(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 8. Daily run (07:05 Melbourne: 20:05 UTC in summer, 21:05 in winter; 20:05 UTC is after midnight Melbourne all year) and the menu
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'payment-plans-daily';
    perform cron.schedule('payment-plans-daily', '5 20 * * *', 'select public.payment_plans_daily()');
  end if;
end $$;

insert into public.admin_menu_items(id, parent_id, label, route, icon_key, sort_order, is_enabled, open_in_new_tab, permission_key)
values ('finance_payment_plans', 'finance', 'Payment plans', '/admin/finance/payment-plans', 'payments', 30, true, false, 'cms.admin')
on conflict (id) do nothing;

commit;
