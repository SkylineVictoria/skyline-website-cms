-- PAYMENT-CHARTS 3/5: the ledger and the student plan (charts 03, 04 allocation, 05A, 05B, 05F; owner decisions 1-7 of 2026-12-09).
-- Student plan (03): a copy of an active library plan made for one Qualification (CoE), from the course start date (the first instalment
-- is due on it); fully editable while it is a draft (amounts, dates, exclude / restore, Accountant notes per instalment and per plan,
-- never shown to the student); live totals: library plan, agreed Letter of Offer tuition, revised and the difference. An Admin
-- activates it only when the difference is 0, the Letter of Offer is accepted and matches the course, and a CoE Qualification has its
-- CoE. One plan per Qualification (a packaged offer has one plan per CoE). Induction needs an active matching plan
-- (finance.induction_requires_plan; full payment is not required); the plan is no longer generated from the induction date.
-- Initial deposit (decision 4): a separate non-tuition fee paid with the offer letter; it is no longer taken off the plan. Payments made
-- before the plan exists (early tuition) are Qualification credit, applied to the earliest instalments when the plan is activated.
-- Variations (05A) of an active plan: balance top or bottom, moving amounts between instalments, adding, splitting or combining
-- instalments within the same total without any due date later than before apply at once (a new version); a later due date or a
-- longer schedule needs the RTO Manager or CEO, a lower total the CEO, a higher total an authorised review (RTO Manager or CEO); until
-- approved the current schedule stays in force. The student is notified and acknowledges the new version; an approved variation flags
-- the LOO / CoE for review (a task; nothing is changed in PRISMS).
-- Ledger: invoices have a kind (tuition, non_tuition, late_fee, reassessment, other); payments of a Qualification are allocated by
-- priority (designated invoice, overdue tuition oldest first, current tuition, contractual non-tuition, late fees, reassessment, other),
-- the excess pays the next instalments of the same Qualification (issued early) and what is left after the last one is Qualification
-- credit (the Accountant is told). Allocations and credit applications are append-only (a reversal is a negative row); credit set aside
-- for a refund is reserved and never allocated. Staff record a payment only by exception (bank transfer or EFTPOS, with evidence; no cash).
-- Credit notes (05B): drafted by an Admin against an invoice, at most its remaining creditable amount; corrections and invoiced
-- conditional waivers need the RTO Manager or CEO, reductions and refunds the CEO; applied when approved (a refund-designated credit
-- is reserved for the refund); numbered finance.credit_note_prefix; the student gets it in Fees & payments (PDF).
-- Conditional fees (05F): a fee library (Admin drafts, RTO Manager reviews, CEO approves; amounts are never typed per student);
-- charges are their own ledger records and invoices; a charge raised by staff waits for the RTO Manager or CEO; a waiver needs one
-- approval (RTO Manager or CEO); a pending fee or a fee with a pending waiver is not in the payment request. The late payment fee
-- ($50, decision 8) is in the library from the start.
-- GST per fee line; tuition is GST-free unless its course fee line says otherwise.
-- AVETMISS impact: none (fees do not feed NAT files; the NAT00120 fee fields stay blank as before).
begin;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 1. Settings
do $$ begin
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): registers the ledger settings; SLIT changes them on Business Rules.
  perform public.business_rule_add_setting('finance.induction_requires_plan', 'Induction needs an active payment plan', 'Finance & Payments', 'finance', 'payment_plan', 'boolean',
    'true'::jsonb, '{}'::jsonb, 'Yes: an induction cannot be completed until every Qualification with a tuition fee has an active payment plan matching its Letter of Offer (full payment is not required).');
  perform public.business_rule_add_setting('finance.credit_note_prefix', 'Credit note number prefix', 'Finance & Payments', 'finance', 'credit_notes', 'text', '"SLIT-CN-"'::jsonb,
    '{}'::jsonb, 'Credit notes are numbered with this prefix and a 6-digit sequence.');
  perform public.business_rule_add_setting('finance.plan_late_fee_cap_cents', 'Late payment fees: most per overdue case', 'Finance & Payments', 'finance', 'payment_plan', 'currency',
    to_jsonb(15000), jsonb_build_object('min', 0), 'The late payment fees of one overdue case (one Qualification) never add up to more than this (in cents; $150).');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 2. Columns and tables
alter table public.student_payment_plans
  add column if not exists template_version integer,
  add column if not exists template_total_cents bigint,
  add column if not exists loo_tuition_cents bigint,
  add column if not exists loo_source text check (loo_source is null or char_length(loo_source) <= 300),
  add column if not exists loo_letter_id uuid,
  add column if not exists coe_number text check (coe_number is null or char_length(coe_number) <= 60),
  add column if not exists course_start date,
  add column if not exists course_end date,
  add column if not exists issue_days_before integer check (issue_days_before is null or issue_days_before between 0 and 120),
  add column if not exists plan_note text check (plan_note is null or char_length(plan_note) <= 4000),
  add column if not exists plan_note_by text,
  add column if not exists plan_note_at timestamptz,
  add column if not exists activated_at timestamptz,
  add column if not exists activated_by_name text,
  add column if not exists created_by_name text,
  add column if not exists updated_by_name text,
  add column if not exists bank_transfer_allowed boolean not null default false,
  add column if not exists bank_transfer_reason text check (bank_transfer_reason is null or char_length(bank_transfer_reason) <= 1000),
  add column if not exists acknowledged_version integer,
  add column if not exists acknowledged_at timestamptz,
  add column if not exists loo_review_needed boolean not null default false;
-- The library plan each course of a Letter of Offer used (clarification 2: the LOO pulls the plan; induction makes the student's plan from it).
alter table public.enrollment_offer_letters add column if not exists plan_templates jsonb;
comment on column public.enrollment_offer_letters.plan_templates is 'Library plan (payment_plan_templates.id) per course id that the letter printed; the student plan is made from it at induction.';
alter table public.student_payment_plans drop constraint if exists student_payment_plans_status_check;
alter table public.student_payment_plans add constraint student_payment_plans_status_check
  check (status in ('draft', 'awaiting_signature', 'active', 'on_hold', 'completed', 'cancelled'));
alter table public.student_payment_plans drop constraint if exists student_payment_plans_source_check;
alter table public.student_payment_plans add constraint student_payment_plans_source_check check (source is null or source in ('induction', 'staff', 'library'));
drop index if exists public.student_payment_plans_one_open;
create unique index if not exists student_payment_plans_one_open on public.student_payment_plans(intake_enrolment_id)
  where status in ('draft', 'awaiting_signature', 'active', 'on_hold', 'completed');

alter table public.payment_plan_instalments
  add column if not exists excluded_at timestamptz,
  add column if not exists excluded_by_name text,
  add column if not exists exclude_reason text check (exclude_reason is null or char_length(exclude_reason) <= 1000),
  add column if not exists accountant_note text check (accountant_note is null or char_length(accountant_note) <= 2000),
  add column if not exists accountant_note_by text,
  add column if not exists accountant_note_at timestamptz,
  add column if not exists created_by_name text,
  add column if not exists updated_by_name text,
  add column if not exists issued_early boolean not null default false;

alter table public.student_invoices add column if not exists kind text check (kind is null or kind in ('tuition', 'non_tuition', 'late_fee', 'reassessment', 'other'));
comment on column public.student_invoices.kind is 'PAYMENT-CHARTS: ledger invoices (plan instalments and fee charges) have a kind, paid by allocations; null = an older invoice paid by its own payments.';
update public.student_invoices v set kind = case when i.kind = 'charge' then 'non_tuition' else 'tuition' end
  from public.payment_plan_instalments i where i.invoice_id = v.id and v.kind is null;
alter table public.student_invoice_items drop constraint if exists student_invoice_items_fee_type_check;
alter table public.student_invoice_items add constraint student_invoice_items_fee_type_check
  check (fee_type in ('tuition', 'enrolment', 'materials', 'oshc', 'other', 'late_fee', 'reassessment', 'conditional'));

alter table public.payments
  add column if not exists ledger boolean not null default false,
  add column if not exists request_id uuid,
  add column if not exists request_version integer,
  add column if not exists evidence_path text check (evidence_path is null or char_length(evidence_path) <= 500),
  add column if not exists evidence_note text check (evidence_note is null or char_length(evidence_note) <= 1000),
  add column if not exists recorded_by_name text,
  add column if not exists stripe_fee_cents bigint,
  add column if not exists stripe_net_cents bigint,
  add column if not exists stripe_balance_txn_id text check (stripe_balance_txn_id is null or char_length(stripe_balance_txn_id) <= 100),
  add column if not exists stripe_payout_id text check (stripe_payout_id is null or char_length(stripe_payout_id) <= 100),
  add column if not exists settled_on date,
  add column if not exists exception_note text check (exception_note is null or char_length(exception_note) <= 1000),
  add column if not exists surplus_notified_at timestamptz;
update public.payments set ledger = true where plan_id is not null and not ledger;
alter table public.payments drop constraint if exists payments_method_check;
-- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): cash stays valid for payments recorded before; new staff entries are bank transfer or EFTPOS only.
alter table public.payments add constraint payments_method_check
  check (method is null or method in ('bank_transfer', 'eftpos', 'cash', 'card_reception', 'stripe', 'other'));
create index if not exists payments_ledger_enrolment_idx on public.payments(intake_enrolment_id) where ledger;

-- Allocations are append-only: a reversal is a negative row.
alter table public.payment_allocations drop constraint if exists payment_allocations_payment_id_invoice_id_key;
alter table public.payment_allocations drop constraint if exists payment_allocations_amount_cents_check;
alter table public.payment_allocations add constraint payment_allocations_amount_cents_check check (amount_cents <> 0);
alter table public.payment_allocations
  add column if not exists reason text check (reason is null or char_length(reason) <= 300);
create index if not exists payment_allocations_payment_idx on public.payment_allocations(payment_id);

-- Notices: per instalment (as before), per overdue case or per plan (variations, credit notes, refunds).
alter table public.payment_plan_notices alter column instalment_id drop not null;
alter table public.payment_plan_notices
  add column if not exists plan_id uuid references public.student_payment_plans(id) on delete cascade,
  add column if not exists case_id uuid,
  add column if not exists ref text check (ref is null or char_length(ref) <= 100);
alter table public.payment_plan_notices drop constraint if exists payment_plan_notices_kind_check;
alter table public.payment_plan_notices add constraint payment_plan_notices_kind_check
  check (kind in ('invoice', 'reminder_3d', 'reminder_1d', 'due', 'reminder_manual', 'warning_1', 'warning_2', 'final', 'paid', 'plan_active', 'variation',
    'case_closed', 'credit_note', 'fee_charged', 'refund_done', 'hold'));
create unique index if not exists payment_plan_notices_case_kind on public.payment_plan_notices(case_id, kind) where case_id is not null;
create unique index if not exists payment_plan_notices_ref_kind on public.payment_plan_notices(ref, kind) where ref is not null;

-- 05F fee library and charges
create table if not exists public.finance_fee_types (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_]{2,40}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  category text not null check (category in ('late_fee', 'reassessment', 'contractual', 'other')),
  amount_cents bigint not null check (amount_cents between 1 and 10000000),
  gst text not null default 'gst_free' check (gst in ('gst_free', 'inclusive')),
  description text check (description is null or char_length(description) <= 2000),
  status text not null default 'draft' check (status in ('draft', 'pending_rto', 'pending_ceo', 'returned', 'rejected', 'active', 'inactive')),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_at timestamptz,
  deactivated_at timestamptz,
  deactivated_by_name text
);
create table if not exists public.finance_fee_charges (
  id uuid primary key default gen_random_uuid(),
  fee_type_id uuid not null references public.finance_fee_types(id),
  code text not null,
  name text not null,
  category text not null,
  student_id uuid not null references public.enrollment_students(id),
  enrolment_id uuid not null references public.intake_enrolments(id),
  case_id uuid,
  stage text check (stage is null or stage in ('warning_1', 'warning_2', 'final')),
  amount_cents bigint not null check (amount_cents > 0),
  gst_cents bigint not null default 0 check (gst_cents >= 0),
  due_date date not null,
  reason text check (reason is null or char_length(reason) <= 1000),
  status text not null check (status in ('pending', 'charged', 'waived', 'reversed', 'cancelled')),
  waiver_pending boolean not null default false,
  waiver_reason text check (waiver_reason is null or char_length(waiver_reason) <= 1000),
  invoice_id uuid references public.student_invoices(id),
  credit_note_id uuid,
  raised_by_name text,
  raised_at timestamptz not null default now(),
  decided_by_name text,
  decided_at timestamptz
);
create index if not exists finance_fee_charges_enrolment_idx on public.finance_fee_charges(enrolment_id);
create unique index if not exists finance_fee_charges_case_stage on public.finance_fee_charges(case_id, stage) where case_id is not null and stage is not null;

-- 05B credit notes
create sequence if not exists public.finance_credit_note_seq;
create table if not exists public.finance_credit_notes (
  id uuid primary key default gen_random_uuid(),
  number text unique,
  student_id uuid not null references public.enrollment_students(id),
  enrolment_id uuid references public.intake_enrolments(id),
  invoice_id uuid not null references public.student_invoices(id),
  kind text not null check (kind in ('correction', 'conditional_waiver', 'reduction', 'refund', 'write_off')),
  amount_cents bigint not null check (amount_cents > 0),
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  refund_designated boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'pending', 'returned', 'rejected', 'applied', 'cancelled')),
  source_type text not null default 'staff' check (source_type in ('staff', 'fee_waiver', 'fee_reversal', 'write_off')),
  source_id uuid,
  freed_cents bigint not null default 0,
  created_by_name text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  applied_at timestamptz
);
create index if not exists finance_credit_notes_invoice_idx on public.finance_credit_notes(invoice_id);
create table if not exists public.finance_credit_applications (
  id uuid primary key default gen_random_uuid(),
  credit_note_id uuid not null references public.finance_credit_notes(id),
  invoice_id uuid not null references public.student_invoices(id),
  amount_cents bigint not null check (amount_cents <> 0),
  reason text check (reason is null or char_length(reason) <= 300),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists finance_credit_applications_invoice_idx on public.finance_credit_applications(invoice_id);

-- Credit set aside for a refund (a refund-designated credit note, an approved refund): never allocated.
create table if not exists public.finance_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  amount_cents bigint not null check (amount_cents > 0),
  consumed_cents bigint not null default 0 check (consumed_cents >= 0),
  source_type text not null check (source_type in ('credit_note', 'refund')),
  source_id uuid not null,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  released_reason text check (released_reason is null or char_length(released_reason) <= 300),
  check (consumed_cents <= amount_cents)
);
create index if not exists finance_credit_reservations_enrolment_idx on public.finance_credit_reservations(enrolment_id) where released_at is null;

-- 05A variations
create table if not exists public.payment_plan_variations (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.student_payment_plans(id) on delete cascade,
  base_version integer not null,
  rows jsonb not null,
  check_result jsonb not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  total_before_cents bigint not null,
  total_after_cents bigint not null,
  status text not null check (status in ('pending', 'returned', 'rejected', 'applied', 'cancelled')),
  needs_approval boolean not null,
  requested_by_name text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  applied_version integer
);
create unique index if not exists payment_plan_variations_one_pending on public.payment_plan_variations(plan_id) where status = 'pending';

-- 04 payment requests: one fixed amount per Qualification (overdue tuition + charged late fees), versioned when the amount changes;
-- the permanent pay link of a Qualification opens a fresh Stripe Checkout for the current request (PAYMENT-CHARTS 4/5).
create table if not exists public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  version integer not null,
  amount_cents bigint not null check (amount_cents > 0),
  items jsonb not null,
  status text not null check (status in ('open', 'paid', 'superseded', 'cancelled')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  payment_id uuid,
  unique (enrolment_id, version)
);
create unique index if not exists payment_requests_one_open on public.payment_requests(enrolment_id) where status = 'open';
create table if not exists public.payment_links (
  token text primary key check (token ~ '^[a-f0-9]{48}$'),
  enrolment_id uuid not null unique references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  created_at timestamptz not null default now(),
  last_opened_at timestamptz
);
alter table public.payments drop constraint if exists payments_request_id_fkey;
alter table public.payments add constraint payments_request_id_fkey foreign key (request_id) references public.payment_requests(id);

do $$ declare t text; begin
  foreach t in array array['finance_fee_types', 'finance_fee_charges', 'finance_credit_notes', 'finance_credit_applications', 'finance_credit_reservations', 'payment_plan_variations',
                           'payment_requests', 'payment_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.finance_staff())', t || '_staff_read', t);
  end loop;
end $$;
-- the Switch view write log on every new table (one call each, so the AVETMISS gate sees them)
select public.admin_view_attach('public.finance_credit_applications');
select public.admin_view_attach('public.finance_credit_notes');
select public.admin_view_attach('public.finance_credit_reservations');
select public.admin_view_attach('public.finance_fee_charges');
select public.admin_view_attach('public.finance_fee_types');
select public.admin_view_attach('public.payment_links');
select public.admin_view_attach('public.payment_plan_variations');
select public.admin_view_attach('public.payment_requests');

-- Ledger rows are never changed or removed: reversals and credit notes only.
create or replace function public.finance_ledger_immutable() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('skyline.finance_purge', true), '') = 'on' then return coalesce(old, new); end if;
  raise exception 'Financial records are never changed or deleted: record a reversal or a credit note.' using errcode = '42501';
end $$;
drop trigger if exists payment_allocations_immutable on public.payment_allocations;
create trigger payment_allocations_immutable before update or delete on public.payment_allocations for each row execute function public.finance_ledger_immutable();
drop trigger if exists finance_credit_applications_immutable on public.finance_credit_applications;
create trigger finance_credit_applications_immutable before update or delete on public.finance_credit_applications for each row execute function public.finance_ledger_immutable();

-- The late payment fee of decision 8 (2026-12-09) starts approved.
insert into public.finance_fee_types(code, name, category, amount_cents, gst, description, status, created_by_name, approved_at)
values ('LATE_PAYMENT', 'Late payment fee', 'late_fee', 5000, 'gst_free',
  'Charged at each overdue stage (first warning, second warning, final notice): $50 each, at most $150 per overdue case (owner decision 2026-12-09).',
  'active', 'Owner decision 2026-12-09', now())
on conflict (code) do nothing;

-- Evidence of a payment recorded by staff (bank transfer or EFTPOS): finance staff only.
insert into storage.buckets(id, name, public) values ('finance-evidence', 'finance-evidence', false) on conflict (id) do nothing;
drop policy if exists finance_evidence_staff_read on storage.objects;
create policy finance_evidence_staff_read on storage.objects for select to authenticated using (bucket_id = 'finance-evidence' and public.finance_staff());
drop policy if exists finance_evidence_staff_insert on storage.objects;
create policy finance_evidence_staff_insert on storage.objects for insert to authenticated with check (bucket_id = 'finance-evidence' and public.finance_staff());

-- ---------------------------------------------------------------------------------------------------------------------------
-- 3. Helpers
/** "AUD$10,000.00" -> 1000000 (null when no number). */
create or replace function public.payment_cents_from_text(p text) returns bigint
language sql immutable as $$
  select case when regexp_replace(coalesce(p, ''), '[^0-9.]', '', 'g') ~ '^[0-9]+(\.[0-9]{1,2})?$'
    then round(regexp_replace(p, '[^0-9.]', '', 'g')::numeric * 100)::bigint end;
$$;

/** Is the Qualification's finance paused (an open financial assessment, 05C)? Redefined by PAYMENT-CHARTS 4/5. */
create or replace function public.payment_enrolment_paused(p_enrolment uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return false;
end $$;

/**
 * The agreed Letter of Offer tuition of a Qualification: the accepted letter's "tuition after discount" (else its tuition when there is
 * no discount) for a single-course offer; otherwise (a packaged offer, or a letter without fee values) the course tuition less the
 * offer's discount for this course. Problems block activation: no accepted letter, a letter for another course, no CoE on a CoE
 * Qualification, no tuition.
 */
create or replace function public.payment_loo_tuition(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; l public.enrollment_offer_letters; v_courses integer := 0; v_has boolean; v_pct numeric := 0; v_tuition bigint; v_calc bigint;
  v_letter bigint; v_cents bigint; v_source text; v_problems jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then return null; end if;
  if e.application_id is not null then
    select * into l from public.enrollment_offer_letters x where x.application_id = e.application_id and (x.accepted_at is not null or x.signed_at is not null)
     order by x.issued_at desc nulls last limit 1;
    select count(*), bool_or(ac.course_id = e.course_id), max(ac.discount_percent) filter (where ac.course_id = e.course_id)
      into v_courses, v_has, v_pct from public.enrollment_application_courses ac where ac.application_id = e.application_id;
  end if;
  v_tuition := public.payment_course_tuition_cents(e.course_id, e.intake_id);
  v_calc := v_tuition - round(v_tuition * least(greatest(coalesce(v_pct, 0), 0), 100) / 100.0)::bigint;
  if l.id is not null and coalesce(v_courses, 0) <= 1 then
    v_letter := coalesce(public.payment_cents_from_text(l.variable_values->>'fees.tuition_after_discount'),
                         case when coalesce(v_pct, 0) = 0 then public.payment_cents_from_text(l.variable_values->>'fees.tuition') end);
  end if;
  if v_letter is not null then
    v_cents := v_letter; v_source := 'Letter of Offer (tuition after discount)';
    if v_calc > 0 and v_calc <> v_letter then
      v_warn := v_warn || to_jsonb(format('The course tuition less the discount is %s; the Letter of Offer says %s (the letter is used).', public.payment_money(v_calc), public.payment_money(v_letter)));
    end if;
  else
    v_cents := v_calc; v_source := case when l.id is null then 'Course tuition' when coalesce(v_courses, 0) > 1 then 'Course tuition less the offer discount (packaged offer)'
                                        else 'Course tuition less the offer discount (the letter shows no tuition)' end;
  end if;
  if e.application_id is null then v_problems := v_problems || to_jsonb('No application: the Letter of Offer cannot be checked.'::text);
  elsif l.id is null then v_problems := v_problems || to_jsonb('No accepted Letter of Offer.'::text);
  elsif not coalesce(v_has, false) then v_problems := v_problems || to_jsonb('The Letter of Offer is for another course.'::text);
  end if;
  if e.enrolment_type = 'CoE' and coalesce(btrim(e.coe_number), '') = '' then v_problems := v_problems || to_jsonb('No CoE number on the Qualification.'::text); end if;
  if coalesce(v_cents, 0) <= 0 then v_problems := v_problems || to_jsonb('No tuition fee: set the course fees (LMS › Courses › Fees).'::text); end if;
  return jsonb_build_object('cents', v_cents, 'source', v_source, 'letterId', l.id, 'acceptedAt', coalesce(l.accepted_at, l.signed_at), 'discountPercent', coalesce(v_pct, 0),
    'planTemplateId', nullif(l.plan_templates->>e.course_id, ''),
    'courseTuitionCents', v_tuition, 'coeNumber', e.coe_number, 'enrolmentType', e.enrolment_type,
    'courseStart', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'courseEnd', coalesce(e.expected_end_date, e.course_end_date),
    'problems', v_problems, 'warnings', v_warn);
end $$;

/** Unallocated money of a payment. */
create or replace function public.finance_payment_unallocated(p public.payments) returns bigint
language sql stable security definer set search_path = public as $$
  select public.payment_net_cents(p) - coalesce((select sum(a.amount_cents) from public.payment_allocations a where a.payment_id = p.id), 0);
$$;

create or replace function public.finance_reserved_cents(p_enrolment uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(r.amount_cents - r.consumed_cents), 0)::bigint from public.finance_credit_reservations r where r.enrolment_id = p_enrolment and r.released_at is null;
$$;

/** Qualification credit: paid money not allocated to any invoice (reserved credit included). */
create or replace function public.finance_credit_cents(p_enrolment uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(public.finance_payment_unallocated(y)), 0)::bigint from public.payments y
  where y.intake_enrolment_id = p_enrolment and y.ledger and y.status in ('paid', 'refunded');
$$;

/** A student notice (portal) and, when asked, its email with a link to Fees & payments. */
create or replace function public.finance_student_notice(p_student uuid, p_enrolment uuid, p_plan uuid, p_case uuid, p_ref text, p_kind text, p_title text, p_body text,
  p_email boolean default true, p_amount bigint default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare s public.enrollment_students; v_app uuid; v_body text;
begin
  insert into public.payment_plan_notices(student_id, plan_id, case_id, ref, kind, title, body, balance_cents)
  values (p_student, p_plan, p_case, p_ref, p_kind, left(p_title, 200), p_body, p_amount)
  on conflict do nothing;
  if not found then return false; end if;
  if not p_email or not public.rule_bool('finance.plan_reminder_email', true) then return true; end if;
  select * into s from public.enrollment_students where id = p_student;
  if coalesce(btrim(s.email), '') = '' then return true; end if;
  select application_id into v_app from public.intake_enrolments where id = p_enrolment;
  v_body := 'Hello ' || coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'there') || E',\n\n' || p_body
    || E'\n\nFees & payments: ' || public.support_site_origin() || '/agency/fees';
  insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
  values (s.tenant_id, v_app, btrim(s.email), 'payment_' || p_kind, 'default', left(p_title, 250), v_body, public.email_html_wrap(s.tenant_id, left(p_title, 250), v_body), false);
  return true;
end $$;

/** The plan as a version keeps it (excluded instalments are not part of it). */
create or replace function public.payment_plan_snapshot(p_plan uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('totalCents', p.total_cents, 'upfrontChoice', p.upfront_choice, 'status', p.status,
    'instalments', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'label', i.label, 'amountCents', i.amount_cents, 'dueDate', i.due_date, 'issueDate', i.issue_date)
        order by i.due_date, i.seq) from public.payment_plan_instalments i
        where i.plan_id = p.id and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled'), '[]'::jsonb))
  from public.student_payment_plans p where p.id = p_plan;
$$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 4. Invoices
/** Ledger invoices are paid by their allocations and credited by their credit applications; older invoices by their own payments. */
create or replace function public.student_invoice_recalc(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.student_invoices; v_total bigint; v_paid bigint; v_cred bigint;
begin
  select * into v from public.student_invoices where id = p_invoice;
  if v.id is null or v.source <> 'manual' then return; end if;
  select coalesce(sum(total_cents), 0) into v_total from public.student_invoice_items where invoice_id = p_invoice and waived_at is null;
  if v.kind is not null or exists (select 1 from public.payment_plan_instalments where invoice_id = p_invoice) then
    select coalesce(sum(a.amount_cents), 0) into v_paid from public.payment_allocations a where a.invoice_id = p_invoice;
    select coalesce(sum(c.amount_cents), 0) into v_cred from public.finance_credit_applications c where c.invoice_id = p_invoice;
  else
    select coalesce(sum(greatest(coalesce(amount_paid_cents, amount_cents) - coalesce(amount_refunded_cents, 0), 0)), 0) into v_paid
      from public.payments where invoice_id = p_invoice and status in ('paid', 'refunded');
    v_cred := v.credited_cents;
  end if;
  update public.student_invoices set total_cents = v_total, paid_cents = greatest(v_paid, 0), credited_cents = greatest(v_cred, 0),
         balance_cents = greatest(v_total - greatest(v_paid, 0) - greatest(v_cred, 0), 0), updated_at = now()
   where id = p_invoice and (total_cents, paid_cents, credited_cents, balance_cents)
         is distinct from (v_total, greatest(v_paid, 0), greatest(v_cred, 0), greatest(v_total - greatest(v_paid, 0) - greatest(v_cred, 0), 0));
end $$;

/** Issues an instalment's invoice (kind tuition, or non_tuition for a charge). p_mode: 'notice' (tell the student), 'quiet', or 'early'
 *  (issued ahead of its date because credit pays it). */
drop function if exists public.payment_plan_issue(uuid);
create or replace function public.payment_plan_issue(p_instalment uuid, p_mode text default 'notice') returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; pl public.student_payment_plans; v_today date := public.course_intake_today();
  v_id uuid; v_due date; v_n integer; v_count integer; v_tax bigint := 0; v_gst bigint := 0;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment for update;
  if i.stage <> 'scheduled' or i.invoice_id is not null or i.removed_at is not null or i.excluded_at is not null then return; end if;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  if pl.status not in ('active', 'completed') then return; end if;
  if i.amount_cents = 0 then
    update public.payment_plan_instalments set stage = 'waived', updated_at = now() where id = i.id;
    return;
  end if;
  select count(*) filter (where x.kind = 'tuition'), count(*) filter (where x.kind = 'tuition' and (x.due_date, x.seq) <= (i.due_date, i.seq))
    into v_count, v_n from public.payment_plan_instalments x where x.plan_id = pl.id and x.removed_at is null and x.excluded_at is null and x.stage <> 'cancelled';
  v_due := greatest(i.due_date, v_today);
  perform set_config('skyline.payment_plan', 'on', true);
  insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source, kind)
  values (pl.tenant_id, pl.student_id, pl.intake_enrolment_id, pl.course_id, public.student_invoice_next_number(), v_today, v_due,
          left(case when i.kind = 'charge' then coalesce(i.label, 'Charge') else format('%s · instalment %s of %s', pl.plan_name, v_n, v_count) end, 300), 'manual',
          case when i.kind = 'charge' then 'non_tuition' else 'tuition' end)
  returning id into v_id;
  if i.kind = 'charge' then
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    values (v_id, left(coalesce(i.label, 'Charge'), 300), coalesce(i.charge_fee_type, 'other'), 1, i.amount_cents, i.amount_cents,
            public.course_fee_item_gst_cents(i.amount_cents, coalesce(i.charge_gst, 'gst_free')), 1, v_today);
  else
    -- GST per line: tuition is GST-free unless its course fee line is taxable.
    if coalesce(pl.course_fee_cents, 0) > 0 and pl.taxable_cents > 0 then
      v_tax := least(round(i.amount_cents * pl.taxable_cents / pl.course_fee_cents::numeric)::bigint, i.amount_cents);
      v_gst := round(v_tax * pl.gst_cents / greatest(pl.taxable_cents, 1)::numeric)::bigint;
    end if;
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    values (v_id, format('Tuition (GST-free) · instalment %s of %s', v_n, v_count), 'tuition', 1, i.amount_cents - v_tax, i.amount_cents - v_tax, 0, 1, v_today);
    if v_tax > 0 then
      insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
      values (v_id, format('Tuition (GST included) · instalment %s of %s', v_n, v_count), 'tuition', 1, v_tax, v_tax, v_gst, 2, v_today);
    end if;
  end if;
  perform set_config('skyline.payment_plan', '', true);
  perform public.student_invoice_recalc(v_id);
  update public.payment_plan_instalments set invoice_id = v_id, stage = 'issued', stage_due_date = v_due, issued_early = (p_mode = 'early' or v_today < i.issue_date), updated_at = now()
   where id = i.id;
  perform public.payment_plan_log(pl.id, i.id, 'invoice_issued', null, jsonb_build_object('invoiceId', v_id, 'dueDate', v_due, 'amountCents', i.amount_cents, 'mode', p_mode));
  perform public.finance_allocate(pl.intake_enrolment_id);
  if p_mode = 'notice' then perform public.payment_plan_notice(i.id, 'invoice'); end if;
end $$;

/** Voids an instalment invoice nothing was paid or credited on (a void is the invoice's reversal; the row stays). */
create or replace function public.payment_plan_void_invoice(p_instalment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; v public.student_invoices;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment for update;
  if i.invoice_id is null then return; end if;
  select * into v from public.student_invoices where id = i.invoice_id for update;
  if v.paid_cents > 0 or v.credited_cents > 0 then
    raise exception 'Invoice % has payments or credits: change it with a credit note.', v.invoice_number using errcode = '22023';
  end if;
  update public.payments set status = 'canceled', checkout_url = null, updated_at = now() where invoice_id = v.id and status in ('pending', 'open', 'failed');
  update public.student_invoices set is_void = true, balance_cents = 0, updated_at = now() where id = v.id;
  update public.payment_plan_instalments set invoice_id = null, stage = 'scheduled', stage_due_date = null, issued_early = false, updated_at = now() where id = i.id;
  perform public.payment_plan_log(i.plan_id, i.id, 'invoice_voided', null, jsonb_build_object('invoiceId', v.id, 'number', v.invoice_number));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 5. Allocation (chart 04)
/**
 * Allocates a Qualification's ledger payments: reversals first (a payment that now pays less than it was allocated), then the money not
 * yet allocated, less reserved credit, by priority: the payment's designated invoice(s) (its own invoice, its payment request's items),
 * overdue tuition oldest first, current tuition, contractual non-tuition, late fees, reassessment, other. A fee waiting for its waiver
 * or its confirmation is skipped. The excess issues the Qualification's next instalment early and pays it; what is left after the last
 * instalment stays as Qualification credit and the Accountant is told once per payment.
 */
create or replace function public.finance_allocate(p_enrolment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p public.payments; a record; v_net bigint; v_alloc bigint; v_cut bigint; v_take bigint; v_touch uuid[] := '{}'; v_budget bigint; v_rem bigint;
  v_inv uuid; v_bal bigint; v_next uuid; v_des uuid[]; v_today date := public.course_intake_today(); v_prev text; v_left bigint; s public.enrollment_students;
begin
  if p_enrolment is null then return; end if;
  v_prev := coalesce(current_setting('skyline.allocating', true), '');
  if v_prev = p_enrolment::text then return; end if;
  perform pg_advisory_xact_lock(hashtext('finance_allocate:' || p_enrolment::text));
  perform set_config('skyline.allocating', p_enrolment::text, true);
  -- 1. reversals
  for p in select y.* from public.payments y where y.intake_enrolment_id = p_enrolment and y.ledger loop
    v_net := public.payment_net_cents(p);
    select coalesce(sum(amount_cents), 0) into v_alloc from public.payment_allocations where payment_id = p.id;
    if v_alloc > v_net then
      v_cut := v_alloc - v_net;
      for a in select x.invoice_id, sum(x.amount_cents) amt from public.payment_allocations x where x.payment_id = p.id
                group by x.invoice_id having sum(x.amount_cents) > 0 order by max(x.created_at) desc loop
        exit when v_cut <= 0;
        v_take := least(v_cut, a.amt);
        insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (p.id, a.invoice_id, -v_take, 'Reversed: the payment was refunded or failed');
        v_cut := v_cut - v_take; v_touch := v_touch || a.invoice_id;
      end loop;
    end if;
  end loop;
  perform public.student_invoice_recalc(x) from unnest(v_touch) x;
  -- 2. new allocations
  v_budget := public.finance_credit_cents(p_enrolment) - public.finance_reserved_cents(p_enrolment);
  for p in select y.* from public.payments y where y.intake_enrolment_id = p_enrolment and y.ledger and y.status in ('paid', 'refunded')
            order by y.paid_at nulls last, y.created_at loop
    exit when v_budget <= 0;
    v_rem := least(public.finance_payment_unallocated(p), v_budget);
    continue when v_rem <= 0;
    v_des := array_remove(array[p.invoice_id] || coalesce((select array_agg((x->>'invoiceId')::uuid) from public.payment_requests r, jsonb_array_elements(r.items) x
                                                           where r.id = p.request_id), '{}'::uuid[]), null);
    loop
      exit when v_rem <= 0;
      v_inv := null;
      select v.id, v.balance_cents into v_inv, v_bal from public.student_invoices v
       where v.intake_enrolment_id = p_enrolment and v.kind is not null and not v.is_void and v.balance_cents > 0
         and not exists (select 1 from public.finance_fee_charges f where f.invoice_id = v.id and (f.waiver_pending or f.status <> 'charged'))
       order by (v.id = any (v_des)) desc,
         case when v.kind = 'tuition' and v.due_date < v_today then 1 when v.kind = 'tuition' then 2 when v.kind = 'non_tuition' then 3
              when v.kind = 'late_fee' then 4 when v.kind = 'reassessment' then 5 else 6 end,
         v.due_date, v.invoice_number
       limit 1;
      if v_inv is null then
        select i.id into v_next from public.payment_plan_instalments i join public.student_payment_plans pl on pl.id = i.plan_id
         where pl.intake_enrolment_id = p_enrolment and pl.status = 'active' and i.kind = 'tuition' and i.stage = 'scheduled' and i.invoice_id is null
           and i.removed_at is null and i.excluded_at is null and i.amount_cents > 0
         order by i.due_date, i.seq limit 1;
        exit when v_next is null;
        perform public.payment_plan_issue(v_next, 'early');
        v_next := null;
        continue;
      end if;
      insert into public.payment_allocations(payment_id, invoice_id, amount_cents) values (p.id, v_inv, least(v_rem, v_bal));
      perform public.student_invoice_recalc(v_inv);
      v_budget := v_budget - least(v_rem, v_bal);
      v_rem := v_rem - least(v_rem, v_bal);
    end loop;
  end loop;
  -- 3. surplus after the last instalment: Qualification credit, the Accountant is told once per payment
  for p in select y.* from public.payments y where y.intake_enrolment_id = p_enrolment and y.ledger and y.status = 'paid' and y.surplus_notified_at is null loop
    v_left := public.finance_payment_unallocated(p);
    continue when v_left <= 0 or exists (select 1 from public.student_payment_plans pl where pl.intake_enrolment_id = p_enrolment and pl.status in ('draft'))
      or not exists (select 1 from public.student_payment_plans pl where pl.intake_enrolment_id = p_enrolment and pl.status in ('active', 'completed'));
    update public.payments set surplus_notified_at = now() where id = p.id;
    select * into s from public.enrollment_students where id = p.student_id;
    perform public.finance_notify_role('accountant', 'finance_surplus', format('Qualification credit: %s (%s)', s.full_name, coalesce(s.student_number, '')),
      format(E'%s of payment %s (%s) is left after the last instalment of the Qualification. It is held as Qualification credit for %s (%s).\n\nOpen: %s',
        public.payment_money(v_left), coalesce(p.receipt_number, p.id::text), public.payment_money(public.payment_net_cents(p)), s.full_name, coalesce(s.student_number, ''),
        public.support_site_origin() || '/admin/students/' || s.id || '?tab=payments'));
  end loop;
  perform set_config('skyline.allocating', v_prev, true);
  -- Chart 01: a case whose overdue tuition is now paid closes at once (not at the next daily run).
  if exists (select 1 from public.payment_cases k where k.enrolment_id = p_enrolment and k.stage <> 'closed')
     and to_regprocedure('public.payment_case_run(uuid)') is not null and public.payment_overdue_cents(p_enrolment) = 0 then
    perform public.payment_case_run(p_enrolment);
  end if;
end $$;

/** The Qualification, plan and receipt of a ledger payment (its plan, invoice or payment request makes it one). */
create or replace function public.payments_plan_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.student_invoices;
begin
  if new.plan_id is null and new.invoice_id is not null then
    select i.plan_id into new.plan_id from public.payment_plan_instalments i where i.invoice_id = new.invoice_id;
  end if;
  if new.invoice_id is not null then
    select * into v from public.student_invoices where id = new.invoice_id;
    if v.kind is not null then new.ledger := true; new.intake_enrolment_id := coalesce(new.intake_enrolment_id, v.intake_enrolment_id); end if;
  end if;
  if new.plan_id is not null or new.request_id is not null then new.ledger := true; end if;
  if new.ledger and new.intake_enrolment_id is null and new.plan_id is not null then
    select pl.intake_enrolment_id into new.intake_enrolment_id from public.student_payment_plans pl where pl.id = new.plan_id;
  end if;
  if new.ledger and new.status in ('paid', 'refunded') and new.receipt_number is null then new.receipt_number := public.payment_receipt_next_number(); end if;
  if new.ledger and new.method is null and new.source = 'stripe' then new.method := 'stripe'; end if;
  return new;
end $$;

create or replace function public.payments_plan_allocate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.ledger and old.intake_enrolment_id is distinct from new.intake_enrolment_id then perform public.finance_allocate(old.intake_enrolment_id); end if;
  if new.ledger then perform public.finance_allocate(new.intake_enrolment_id); end if;
  return null;
end $$;
drop trigger if exists payments_plan_allocate on public.payments;
create trigger payments_plan_allocate after insert or update of status, amount_cents, amount_paid_cents, amount_refunded_cents, invoice_id, plan_id, ledger, intake_enrolment_id
  on public.payments for each row execute function public.payments_plan_allocate();

-- The old per-plan allocator stays as a pointer for older callers.
create or replace function public.payment_plan_allocate(p_plan uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.finance_allocate((select intake_enrolment_id from public.student_payment_plans where id = p_plan));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 6. Credit notes (05B)
create or replace function public.finance_credit_note_creditable(p_invoice uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(v.total_cents - v.credited_cents
    - coalesce((select sum(c.amount_cents) from public.finance_credit_notes c where c.invoice_id = v.id and c.status in ('draft', 'pending', 'returned')), 0), 0)::bigint
  from public.student_invoices v where v.id = p_invoice;
$$;

/**
 * Applies an approved credit note: the invoice is credited by the amount; what the invoice had already been paid beyond its new
 * balance is released from it (negative allocations) and becomes Qualification credit, reserved when the note is for a refund, else
 * allocated to the Qualification's other invoices. The student is told.
 */
create or replace function public.finance_credit_apply(p_note uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cn public.finance_credit_notes; v public.student_invoices; v_excess bigint; v_take bigint; a record;
begin
  select * into cn from public.finance_credit_notes where id = p_note for update;
  if cn.id is null or cn.status = 'applied' then return; end if;
  select * into v from public.student_invoices where id = cn.invoice_id for update;
  if cn.amount_cents > v.total_cents - v.credited_cents then raise exception 'At most % of invoice % can be credited.', public.payment_money(v.total_cents - v.credited_cents), v.invoice_number using errcode = '22023'; end if;
  v_excess := greatest(cn.amount_cents - v.balance_cents, 0);
  insert into public.finance_credit_applications(credit_note_id, invoice_id, amount_cents, reason) values (cn.id, v.id, cn.amount_cents, 'Credit note');
  if v_excess > 0 then
    v_take := v_excess;
    for a in select x.payment_id, sum(x.amount_cents) amt from public.payment_allocations x where x.invoice_id = v.id
              group by x.payment_id having sum(x.amount_cents) > 0 order by max(x.created_at) desc loop
      exit when v_take <= 0;
      insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (a.payment_id, v.id, -least(v_take, a.amt), 'Released by credit note');
      v_take := v_take - least(v_take, a.amt);
    end loop;
  end if;
  perform public.student_invoice_recalc(v.id);
  update public.finance_credit_notes set status = 'applied', applied_at = now(), freed_cents = v_excess - greatest(v_take, 0),
    number = coalesce(number, coalesce(nullif(btrim(public.rule_text('finance.credit_note_prefix', 'SLIT-CN-')), ''), 'SLIT-CN-') || lpad(nextval('public.finance_credit_note_seq')::text, 6, '0'))
   where id = cn.id returning * into cn;
  if cn.refund_designated and cn.freed_cents > 0 and cn.enrolment_id is not null then
    insert into public.finance_credit_reservations(enrolment_id, student_id, amount_cents, source_type, source_id) values (cn.enrolment_id, cn.student_id, cn.freed_cents, 'credit_note', cn.id);
  end if;
  perform public.finance_allocate(cn.enrolment_id);
  -- A bad debt write-off is internal (05E: no emails to the student).
  if cn.kind = 'write_off' then return; end if;
  perform public.finance_student_notice(cn.student_id, cn.enrolment_id, null, null, 'cn:' || cn.id, 'credit_note', 'Credit note ' || cn.number,
    format('Credit note %s of %s has been applied to invoice %s. You can download it in Fees & payments.', cn.number, public.payment_money(cn.amount_cents), v.invoice_number), true, cn.amount_cents);
end $$;

/** Who approves a credit note: corrections and invoiced conditional waivers the RTO Manager or CEO; reductions, refunds and write-offs the CEO. */
create or replace function public.finance_credit_note_roles(p_kind text) returns text[]
language sql immutable as $$
  select case when p_kind in ('correction', 'conditional_waiver') then array['rto_or_ceo'] else array['ceo'] end;
$$;

create or replace function public.finance_decided_credit_note(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_outcome = 'approved' then perform public.finance_credit_apply(p_id);
  elsif p_outcome in ('rejected', 'returned') then update public.finance_credit_notes set status = p_outcome where id = p_id;
  end if;
end $$;

/** A credit note made by an approved source (a fee waiver or reversal, a write-off): applied at once. */
create or replace function public.finance_credit_auto(p_invoice uuid, p_kind text, p_amount bigint, p_reason text, p_source text, p_source_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.student_invoices; v_id uuid;
begin
  select * into v from public.student_invoices where id = p_invoice;
  if v.id is null or p_amount <= 0 then return null; end if;
  insert into public.finance_credit_notes(student_id, enrolment_id, invoice_id, kind, amount_cents, reason, status, source_type, source_id, created_by_name, submitted_at)
  values (v.student_id, v.intake_enrolment_id, v.id, p_kind, least(p_amount, v.total_cents - v.credited_cents), left(p_reason, 2000), 'pending', p_source, p_source_id,
          public.payment_staff_name(), now())
  returning id into v_id;
  perform public.finance_credit_apply(v_id);
  return v_id;
end $$;

/** The credit note register and editor (Finance › Payments › Credit notes; Student › Fees & payments). */
create or replace function public.finance_credit_note_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); cn public.finance_credit_notes; v public.student_invoices; v_max bigint; v_amount bigint;
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  if p_action = 'list' then
    return coalesce((select jsonb_agg(public.finance_credit_note_json(c.id) order by c.created_at desc) from public.finance_credit_notes c
      where (nullif(d->>'studentId', '') is null or c.student_id = (d->>'studentId')::uuid) and (nullif(d->>'status', '') is null or c.status = d->>'status')), '[]'::jsonb);
  elsif p_action = 'save' then
    perform public.finance_require(array['admin'], 'draft credit notes');
    select * into v from public.student_invoices where id = nullif(d->>'invoiceId', '')::uuid;
    if v.id is null or v.kind is null then raise exception 'Choose a ledger invoice.' using errcode = '22023'; end if;
    if v.is_void then raise exception 'Invoice % is void.', v.invoice_number using errcode = '22023'; end if;
    if coalesce(d->>'kind', '') not in ('correction', 'conditional_waiver', 'reduction', 'refund') then raise exception 'Choose the type of credit note.' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint <= 0 then raise exception 'Enter the amount.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason.' using errcode = '22023'; end if;
    v_amount := (d->>'amountCents')::bigint;
    if nullif(d->>'id', '') is not null then
      select * into cn from public.finance_credit_notes where id = (d->>'id')::uuid for update;
      if cn.status not in ('draft', 'returned') then raise exception 'Only a draft or returned credit note can be edited.' using errcode = '22023'; end if;
      v_max := public.finance_credit_note_creditable(v.id) + case when cn.invoice_id = v.id then cn.amount_cents else 0 end;
    else
      v_max := public.finance_credit_note_creditable(v.id);
    end if;
    if v_amount > v_max then raise exception 'At most % of invoice % can still be credited.', public.payment_money(v_max), v.invoice_number using errcode = '22023'; end if;
    if cn.id is null then
      insert into public.finance_credit_notes(student_id, enrolment_id, invoice_id, kind, amount_cents, reason, refund_designated, created_by_name)
      values (v.student_id, v.intake_enrolment_id, v.id, d->>'kind', v_amount, btrim(d->>'reason'), coalesce((d->>'refundDesignated')::boolean, d->>'kind' = 'refund'), public.payment_staff_name())
      returning * into cn;
    else
      update public.finance_credit_notes set invoice_id = v.id, kind = d->>'kind', amount_cents = v_amount, reason = btrim(d->>'reason'),
        refund_designated = coalesce((d->>'refundDesignated')::boolean, d->>'kind' = 'refund') where id = cn.id returning * into cn;
    end if;
    return public.finance_credit_note_json(cn.id);
  elsif p_action = 'submit' then
    perform public.finance_require(array['admin'], 'submit credit notes');
    select * into cn from public.finance_credit_notes where id = nullif(d->>'id', '')::uuid for update;
    if cn.id is null or cn.status not in ('draft', 'returned') then raise exception 'Only a draft or returned credit note can be submitted.' using errcode = '22023'; end if;
    if cn.amount_cents > public.finance_credit_note_creditable(cn.invoice_id) + cn.amount_cents then raise exception 'The invoice cannot be credited that much any more.' using errcode = '22023'; end if;
    update public.finance_credit_notes set status = 'pending', submitted_at = now() where id = cn.id;
    select * into v from public.student_invoices where id = cn.invoice_id;
    perform public.finance_approval_request('credit_note', cn.id, 'approve', public.finance_credit_note_roles(cn.kind),
      format('Credit note (%s) %s on invoice %s for %s: %s', replace(cn.kind, '_', ' '), public.payment_money(cn.amount_cents), v.invoice_number,
        (select full_name from public.enrollment_students where id = cn.student_id), cn.reason), '/admin/finance/payments?view=credit_notes&open=' || cn.id);
    return public.finance_credit_note_json(cn.id);
  elsif p_action = 'cancel' then
    perform public.finance_require(array['admin'], 'cancel credit notes');
    update public.finance_credit_notes set status = 'cancelled' where id = nullif(d->>'id', '')::uuid and status in ('draft', 'returned', 'pending') returning * into cn;
    if cn.id is null then raise exception 'Only an unapplied credit note can be cancelled.' using errcode = '22023'; end if;
    update public.finance_approvals set status = 'cancelled' where subject_type = 'credit_note' and subject_id = cn.id and status in ('pending', 'waiting');
    return public.finance_credit_note_json(cn.id);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

create or replace function public.finance_credit_note_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'number', c.number, 'studentId', c.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
    'enrolmentId', c.enrolment_id, 'courseCode', co.code, 'invoiceId', c.invoice_id, 'invoiceNumber', v.invoice_number, 'invoiceTotalCents', v.total_cents,
    'kind', c.kind, 'amountCents', c.amount_cents, 'reason', c.reason, 'refundDesignated', c.refund_designated, 'status', c.status, 'sourceType', c.source_type,
    'freedCents', c.freed_cents, 'createdBy', c.created_by_name, 'createdAt', c.created_at, 'submittedAt', c.submitted_at, 'appliedAt', c.applied_at,
    'creditableCents', public.finance_credit_note_creditable(c.invoice_id), 'approvals', public.finance_approval_json('credit_note', c.id))
  from public.finance_credit_notes c join public.enrollment_students s on s.id = c.student_id join public.student_invoices v on v.id = c.invoice_id
  left join public.intake_enrolments e on e.id = c.enrolment_id left join public.cms_courses co on co.id = e.course_id
  where c.id = p_id;
$$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 7. Conditional fees (05F)
/** Issues a charged fee's own invoice (kind from its category, one line with its GST). */
create or replace function public.finance_fee_invoice(p_charge uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare f public.finance_fee_charges; t public.finance_fee_types; e public.intake_enrolments; v_id uuid; v_today date := public.course_intake_today();
begin
  select * into f from public.finance_fee_charges where id = p_charge for update;
  if f.invoice_id is not null or f.status <> 'charged' then return f.invoice_id; end if;
  select * into t from public.finance_fee_types where id = f.fee_type_id;
  select * into e from public.intake_enrolments where id = f.enrolment_id;
  perform set_config('skyline.payment_plan', 'on', true);
  insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source, kind)
  values (e.tenant_id, f.student_id, f.enrolment_id, e.course_id, public.student_invoice_next_number(), v_today, greatest(f.due_date, v_today), left(f.name, 300), 'manual',
          case f.category when 'late_fee' then 'late_fee' when 'reassessment' then 'reassessment' when 'contractual' then 'non_tuition' else 'other' end)
  returning id into v_id;
  insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
  values (v_id, left(f.name || coalesce(' · ' || f.reason, ''), 300), case f.category when 'late_fee' then 'late_fee' when 'reassessment' then 'reassessment' else 'conditional' end,
          1, f.amount_cents, f.amount_cents, f.gst_cents, 1, v_today);
  perform set_config('skyline.payment_plan', '', true);
  perform public.student_invoice_recalc(v_id);
  update public.finance_fee_charges set invoice_id = v_id where id = f.id;
  perform public.finance_allocate(f.enrolment_id);
  return v_id;
end $$;

/** Raises a fee from the library (the amount is the library's, never typed; a late fee's stage amount comes from Business Rules): charged at once
 *  when p_charged (late fees), else pending. */
create or replace function public.finance_fee_raise(p_code text, p_enrolment uuid, p_case uuid, p_stage text, p_reason text, p_due date, p_charged boolean,
  p_amount bigint default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare t public.finance_fee_types; e public.intake_enrolments; v_id uuid;
begin
  select * into t from public.finance_fee_types where code = p_code and status = 'active';
  if t.id is null then raise exception 'Fee % is not in the active fee library.', p_code using errcode = '22023'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  insert into public.finance_fee_charges(fee_type_id, code, name, category, student_id, enrolment_id, case_id, stage, amount_cents, gst_cents, due_date, reason, status, raised_by_name)
  values (t.id, t.code, t.name, t.category, e.student_id, e.id, p_case, p_stage, case when t.category = 'late_fee' and p_amount > 0 then p_amount else t.amount_cents end,
          public.course_fee_item_gst_cents(case when t.category = 'late_fee' and p_amount > 0 then p_amount else t.amount_cents end, t.gst),
          coalesce(p_due, public.course_intake_today()), left(p_reason, 1000), case when p_charged then 'charged' else 'pending' end, public.payment_staff_name())
  returning id into v_id;
  if p_charged then perform public.finance_fee_invoice(v_id); end if;
  return v_id;
end $$;

create or replace function public.finance_fee_charge_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'code', f.code, 'name', f.name, 'category', f.category, 'studentId', f.student_id, 'studentName', s.full_name,
    'studentNumber', s.student_number, 'enrolmentId', f.enrolment_id, 'caseId', f.case_id, 'stage', f.stage, 'amountCents', f.amount_cents, 'gstCents', f.gst_cents,
    'dueDate', f.due_date, 'reason', f.reason, 'status', f.status, 'waiverPending', f.waiver_pending, 'waiverReason', f.waiver_reason, 'invoiceId', f.invoice_id,
    'invoiceNumber', v.invoice_number, 'balanceCents', v.balance_cents, 'raisedBy', f.raised_by_name, 'raisedAt', f.raised_at, 'decidedBy', f.decided_by_name,
    'decidedAt', f.decided_at, 'approvals', public.finance_approval_json('fee_charge', f.id) || public.finance_approval_json('fee_waiver', f.id) || public.finance_approval_json('fee_reversal', f.id))
  from public.finance_fee_charges f join public.enrollment_students s on s.id = f.student_id left join public.student_invoices v on v.id = f.invoice_id where f.id = p_id;
$$;

create or replace function public.finance_decided_fee_type(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.finance_fee_types set status = case p_outcome when 'step_approved' then 'pending_ceo' when 'approved' then 'active' else p_outcome end,
    approved_at = case when p_outcome = 'approved' then now() else approved_at end, updated_at = now()
  where id = p_id and p_outcome in ('step_approved', 'approved', 'rejected', 'returned');
end $$;

create or replace function public.finance_decided_fee_charge(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare f public.finance_fee_charges;
begin
  select * into f from public.finance_fee_charges where id = p_id for update;
  if p_outcome = 'approved' then
    update public.finance_fee_charges set status = 'charged', decided_by_name = public.payment_staff_name(), decided_at = now() where id = f.id;
    perform public.finance_fee_invoice(f.id);
    perform public.finance_student_notice(f.student_id, f.enrolment_id, null, null, 'fee:' || f.id, 'fee_charged', f.name,
      format('A %s of %s has been added to your account (%s). You can see and pay it in Fees & payments.', lower(f.name), public.payment_money(f.amount_cents), coalesce(f.reason, f.name)), true, f.amount_cents);
  elsif p_outcome in ('rejected', 'returned') then
    update public.finance_fee_charges set status = 'cancelled', decided_by_name = public.payment_staff_name(), decided_at = now() where id = f.id;
  end if;
end $$;

create or replace function public.finance_decided_fee_waiver(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare f public.finance_fee_charges; v public.student_invoices; v_cn uuid;
begin
  select * into f from public.finance_fee_charges where id = p_id for update;
  if p_outcome = 'approved' then
    if f.invoice_id is not null then
      select * into v from public.student_invoices where id = f.invoice_id;
      v_cn := public.finance_credit_auto(f.invoice_id, 'conditional_waiver', v.total_cents - v.credited_cents, 'Fee waived: ' || coalesce(f.waiver_reason, ''), 'fee_waiver', f.id);
    end if;
    update public.finance_fee_charges set status = 'waived', waiver_pending = false, credit_note_id = v_cn, decided_by_name = public.payment_staff_name(), decided_at = now() where id = f.id;
  else
    update public.finance_fee_charges set waiver_pending = false where id = f.id;
  end if;
  perform public.finance_allocate(f.enrolment_id);
end $$;

create or replace function public.finance_decided_fee_reversal(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare f public.finance_fee_charges; v public.student_invoices; v_cn uuid;
begin
  select * into f from public.finance_fee_charges where id = p_id for update;
  if p_outcome = 'approved' then
    select * into v from public.student_invoices where id = f.invoice_id;
    if v.id is not null then v_cn := public.finance_credit_auto(v.id, 'correction', v.total_cents - v.credited_cents, 'Fee reversed (charged in error): ' || coalesce(f.waiver_reason, ''), 'fee_reversal', f.id); end if;
    update public.finance_fee_charges set status = 'reversed', waiver_pending = false, credit_note_id = v_cn, decided_by_name = public.payment_staff_name(), decided_at = now() where id = f.id;
  else
    update public.finance_fee_charges set waiver_pending = false where id = f.id;
  end if;
  perform public.finance_allocate(f.enrolment_id);
end $$;

/** Fee library and charges (Finance › Payments › Fees). */
create or replace function public.finance_fee_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); t public.finance_fee_types; f public.finance_fee_charges; v_id uuid; v_due date;
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  if p_action = 'list' then
    return jsonb_build_object('roles', public.finance_my_roles(),
      'types', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'code', x.code, 'name', x.name, 'category', x.category, 'amountCents', x.amount_cents, 'gst', x.gst,
          'description', x.description, 'status', x.status, 'createdBy', x.created_by_name, 'approvedAt', x.approved_at, 'approvals', public.finance_approval_json('fee_type', x.id))
          order by x.status <> 'active', x.name) from public.finance_fee_types x), '[]'::jsonb),
      'charges', coalesce((select jsonb_agg(public.finance_fee_charge_json(c.id) order by c.raised_at desc) from public.finance_fee_charges c
          where (nullif(d->>'studentId', '') is null or c.student_id = (d->>'studentId')::uuid)), '[]'::jsonb));
  elsif p_action = 'type_save' then
    perform public.finance_require(array['admin'], 'draft fee types');
    if coalesce(d->>'code', '') !~ '^[A-Z0-9_]{2,40}$' then raise exception 'Code: 2-40 capital letters, digits or _.' using errcode = '22023'; end if;
    if coalesce(d->>'category', '') not in ('late_fee', 'reassessment', 'contractual', 'other') then raise exception 'Choose the category.' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint <= 0 then raise exception 'Enter the amount.' using errcode = '22023'; end if;
    if nullif(d->>'id', '') is null then
      insert into public.finance_fee_types(code, name, category, amount_cents, gst, description, created_by_name)
      values (d->>'code', btrim(d->>'name'), d->>'category', (d->>'amountCents')::bigint, coalesce(nullif(d->>'gst', ''), 'gst_free'), nullif(btrim(coalesce(d->>'description', '')), ''),
              public.payment_staff_name()) returning * into t;
    else
      update public.finance_fee_types set code = d->>'code', name = btrim(d->>'name'), category = d->>'category', amount_cents = (d->>'amountCents')::bigint,
        gst = coalesce(nullif(d->>'gst', ''), 'gst_free'), description = nullif(btrim(coalesce(d->>'description', '')), ''), updated_at = now()
      where id = (d->>'id')::uuid and status in ('draft', 'returned') returning * into t;
      if t.id is null then raise exception 'Only a draft or returned fee can be edited: draft a new fee instead.' using errcode = '22023'; end if;
    end if;
    return to_jsonb(t);
  elsif p_action = 'type_submit' then
    perform public.finance_require(array['admin'], 'submit fee types');
    update public.finance_fee_types set status = 'pending_rto', updated_at = now() where id = nullif(d->>'id', '')::uuid and status in ('draft', 'returned') returning * into t;
    if t.id is null then raise exception 'Only a draft or returned fee can be submitted.' using errcode = '22023'; end if;
    perform public.finance_approval_request('fee_type', t.id, 'approve', array['rto_manager', 'ceo'],
      format('Fee library: %s (%s) %s, %s', t.name, t.code, public.payment_money(t.amount_cents), replace(t.category, '_', ' ')), '/admin/finance/payments?view=fees&open=' || t.id);
    return to_jsonb(t);
  elsif p_action = 'type_deactivate' then
    perform public.finance_require(array['ceo'], 'deactivate fee types');
    update public.finance_fee_types set status = 'inactive', deactivated_at = now(), deactivated_by_name = public.payment_staff_name(), updated_at = now()
     where id = nullif(d->>'id', '')::uuid and status = 'active' returning * into t;
    if t.id is null then raise exception 'Only an active fee can be deactivated.' using errcode = '22023'; end if;
    return to_jsonb(t);
  elsif p_action = 'raise' then
    perform public.finance_require(array['admin'], 'raise fees');
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason for the fee.' using errcode = '22023'; end if;
    begin v_due := coalesce(nullif(d->>'dueDate', '')::date, public.course_intake_today() + 14); exception when others then raise exception 'Enter the due date as a date.' using errcode = '22023'; end;
    v_id := public.finance_fee_raise((select code from public.finance_fee_types where id = nullif(d->>'feeTypeId', '')::uuid), nullif(d->>'enrolmentId', '')::uuid, null, null,
      btrim(d->>'reason'), v_due, false);
    select * into f from public.finance_fee_charges where id = v_id;
    perform public.finance_approval_request('fee_charge', f.id, 'approve', array['rto_or_ceo'],
      format('Fee to charge: %s %s for %s: %s', f.name, public.payment_money(f.amount_cents), (select full_name from public.enrollment_students where id = f.student_id), f.reason),
      '/admin/finance/payments?view=fees&open=' || f.id);
    return public.finance_fee_charge_json(f.id);
  elsif p_action in ('waive', 'reverse') then
    perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'ask for a fee waiver');
    select * into f from public.finance_fee_charges where id = nullif(d->>'id', '')::uuid for update;
    if f.id is null then raise exception 'Fee not found.' using errcode = 'P0002'; end if;
    if f.status not in ('charged', 'pending') or f.waiver_pending then raise exception 'This fee is % already.', case when f.waiver_pending then 'waiting for a decision' else f.status end using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason.' using errcode = '22023'; end if;
    if f.status = 'pending' then
      update public.finance_fee_charges set status = 'cancelled', waiver_reason = btrim(d->>'reason') where id = f.id;
      update public.finance_approvals set status = 'cancelled' where subject_type = 'fee_charge' and subject_id = f.id and status in ('pending', 'waiting');
    else
      if exists (select 1 from public.student_invoices v where v.id = f.invoice_id and v.paid_cents > 0) and p_action = 'waive' and not coalesce((d->>'refundOk')::boolean, false) then
        null; -- a paid fee can still be waived: the paid amount becomes credit
      end if;
      update public.finance_fee_charges set waiver_pending = true, waiver_reason = left(btrim(d->>'reason'), 1000) where id = f.id;
      perform public.finance_approval_request(case when p_action = 'waive' then 'fee_waiver' else 'fee_reversal' end, f.id, 'approve', array['rto_or_ceo'],
        format('%s of %s %s for %s: %s', case when p_action = 'waive' then 'Waiver' else 'Reversal' end, f.name, public.payment_money(f.amount_cents),
          (select full_name from public.enrollment_students where id = f.student_id), btrim(d->>'reason')), '/admin/finance/payments?view=fees&open=' || f.id);
    end if;
    return public.finance_fee_charge_json(f.id);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 8. Student plan (chart 03) and variations (05A)
create or replace function public.payment_instalment_status(i public.payment_plan_instalments, p_plan_status text, v public.student_invoices) returns text
language sql stable set search_path = public as $$
  select case
    when i.removed_at is not null or i.stage = 'cancelled' then 'cancelled'
    when i.excluded_at is not null then 'excluded'
    when p_plan_status = 'draft' then 'draft'
    when i.stage = 'closed' and i.decision = 'paid_elsewhere' then 'paid'
    when i.stage = 'closed' then 'cancelled'
    when i.stage = 'waived' or i.amount_cents = 0 then 'waived'
    when v.id is not null and not v.is_void and v.total_cents > 0 and v.credited_cents >= v.total_cents then 'credited'
    when i.stage = 'paid' or (v.id is not null and not v.is_void and v.total_cents > 0 and v.balance_cents = 0) then 'paid'
    when p_plan_status = 'on_hold' or (i.hold_until is not null and i.hold_until >= public.course_intake_today()) then 'on_hold'
    when p_plan_status = 'awaiting_signature' then 'upcoming'
    when v.id is not null and coalesce(i.stage_due_date, i.due_date) < public.course_intake_today() then 'overdue'
    when coalesce(v.paid_cents, 0) > 0 then 'partially_paid'
    when v.id is not null then 'due'
    else 'upcoming' end;
$$;

/** Totals and the checks that block activation (and the ESOS 50% rule for a CoE student). */
create or replace function public.payment_plan_checks(p_plan uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl public.student_payment_plans; l jsonb; v_revised bigint; v_rows integer; v_errors jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb; v_pre bigint; v_start date;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  l := public.payment_loo_tuition(pl.intake_enrolment_id);
  select coalesce(sum(amount_cents), 0), count(*) into v_revised, v_rows from public.payment_plan_instalments
   where plan_id = pl.id and kind = 'tuition' and removed_at is null and excluded_at is null and stage <> 'cancelled';
  v_errors := v_errors || coalesce(l->'problems', '[]'::jsonb);
  if v_rows = 0 then v_errors := v_errors || to_jsonb('The plan has no instalments.'::text); end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and kind = 'tuition' and amount_cents <= 0) then
    v_errors := v_errors || to_jsonb('Every instalment needs a positive amount (exclude the ones you do not want).'::text);
  end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and issue_date > due_date) then
    v_errors := v_errors || to_jsonb('An invoice date is after its due date.'::text);
  end if;
  if coalesce((l->>'cents')::bigint, 0) > 0 and v_revised <> (l->>'cents')::bigint then
    v_errors := v_errors || to_jsonb(format('The instalments add up to %s; the agreed Letter of Offer tuition is %s (difference %s).', public.payment_money(v_revised),
      public.payment_money((l->>'cents')::bigint), public.payment_money(v_revised - (l->>'cents')::bigint)));
  end if;
  v_start := nullif(l->>'courseStart', '')::date;
  if l->>'enrolmentType' = 'CoE' and v_start is not null and v_revised > 0 then
    select coalesce(sum(amount_cents), 0) into v_pre from public.payment_plan_instalments
     where plan_id = pl.id and kind = 'tuition' and removed_at is null and excluded_at is null and due_date < v_start;
    if v_pre * 2 > v_revised then
      if pl.upfront_choice then v_warn := v_warn || to_jsonb('More than 50% of tuition is due before the course starts: the student chose to pay more up front (ESOS).'::text);
      else v_errors := v_errors || to_jsonb('More than 50% of tuition would be due before the course starts: a CoE student may only pay that if they choose to (tick "Student chose to pay more than 50% up front"; ESOS Act 2000 / National Code Standard 7.3).'::text);
      end if;
    end if;
  end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and nullif(l->>'courseEnd', '') is not null
              and due_date > (l->>'courseEnd')::date) then
    v_warn := v_warn || to_jsonb(format('An instalment is due after the course end (%s).', public.payment_day((l->>'courseEnd')::date)));
  end if;
  return jsonb_build_object('templateTotalCents', pl.template_total_cents, 'looTuitionCents', (l->>'cents')::bigint, 'looSource', l->>'source',
    'revisedTotalCents', v_revised, 'differenceCents', v_revised - coalesce((l->>'cents')::bigint, 0), 'instalments', v_rows,
    'errors', v_errors, 'warnings', v_warn || coalesce(l->'warnings', '[]'::jsonb), 'loo', l);
end $$;

/** The plan as staff, the student or an agent see it. Accountant notes and staff stamps are staff-only. */
create or replace function public.payment_plan_full_json(p_plan uuid, p_audience text default 'staff') returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare p public.student_payment_plans; r jsonb; v_staff boolean := p_audience = 'staff';
begin
  select * into p from public.student_payment_plans where id = p_plan;
  if p.id is null then return null; end if;
  select jsonb_build_object('id', p.id, 'version', p.version, 'status', p.status, 'planName', p.plan_name, 'source', p.source,
    'studentId', p.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
    'enrolmentId', p.intake_enrolment_id, 'courseId', p.course_id, 'courseCode', c.code, 'courseTitle', c.name,
    'enrolmentType', e.enrolment_type, 'qualificationStatus', e.status, 'coeNumber', e.coe_number,
    'courseStartDate', coalesce(p.course_start, e.actual_start_date, e.course_start_date, e.planned_start_date), 'courseEndDate', coalesce(p.course_end, e.expected_end_date, e.course_end_date),
    'commencementDate', p.commencement_date, 'upfrontChoice', p.upfront_choice, 'createdAt', p.created_at, 'activatedAt', p.activated_at,
    'paused', public.payment_enrolment_paused(p.intake_enrolment_id), 'bankTransferAllowed', p.bank_transfer_allowed,
    'acknowledgedVersion', p.acknowledged_version, 'acknowledgedAt', p.acknowledged_at,
    'lines', jsonb_build_object('totalPayableCents', p.total_cents, 'gstCents', p.gst_cents,
      'chargesCents', coalesce((select sum(i.amount_cents) from public.payment_plan_instalments i where i.plan_id = p.id and i.kind = 'charge' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled'), 0),
      'paidCents', coalesce((select sum(v.paid_cents) from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and v.kind is not null and not v.is_void), 0),
      'balanceCents', coalesce((select sum(v.balance_cents) from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and v.kind is not null and not v.is_void), 0)
                      + coalesce((select sum(i.amount_cents) from public.payment_plan_instalments i where i.plan_id = p.id and i.invoice_id is null and i.removed_at is null
                                    and i.excluded_at is null and i.stage = 'scheduled'), 0),
      'overdueCents', coalesce((select sum(v.balance_cents) from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and v.kind is not null
                                   and not v.is_void and v.balance_cents > 0 and v.due_date < public.course_intake_today()), 0),
      'creditCents', public.finance_credit_cents(p.intake_enrolment_id), 'reservedCents', public.finance_reserved_cents(p.intake_enrolment_id)),
    'checks', case when v_staff then public.payment_plan_checks(p.id) end,
    'overdue', case when v_staff then public.payment_case_json(p.intake_enrolment_id) end,
    'instalments', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'n', i.n, 'seq', i.seq, 'kind', i.kind, 'label', i.label, 'amountCents', i.amount_cents,
        'dueDate', i.due_date, 'issueDate', i.issue_date, 'payBy', coalesce(i.stage_due_date, i.due_date), 'stage', i.stage, 'status', public.payment_instalment_status(i.r, p.status, v),
        'paidCents', coalesce(v.paid_cents, 0), 'creditedCents', coalesce(v.credited_cents, 0), 'balanceCents', case when v.id is not null and not v.is_void then v.balance_cents else 0 end,
        'invoiceId', v.id, 'invoiceNumber', v.invoice_number, 'invoiceTotalCents', v.total_cents, 'issuedEarly', i.issued_early,
        'excluded', i.excluded_at is not null, 'excludeReason', case when v_staff then i.exclude_reason end, 'excludedBy', case when v_staff then i.excluded_by_name end,
        'accountantNote', case when v_staff then i.accountant_note end, 'accountantNoteBy', case when v_staff then i.accountant_note_by end,
        'createdBy', case when v_staff then i.created_by_name end, 'updatedBy', case when v_staff then i.updated_by_name end,
        'locked', coalesce(v.paid_cents, 0) > 0 or coalesce(v.credited_cents, 0) > 0 or i.stage = 'paid',
        'partPaid', coalesce(v.paid_cents, 0) > 0,
        'canPayEarly', p.status = 'active' and i.kind = 'tuition' and i.excluded_at is null and i.removed_at is null and i.amount_cents >= 50
          and not public.payment_enrolment_paused(p.intake_enrolment_id)
          and (i.invoice_id is null and i.stage = 'scheduled' or (v.id is not null and not v.is_void and v.balance_cents > 0 and v.due_date >= public.course_intake_today())))
        order by i.due_date, i.seq)
      from (select x.*, x as r, row_number() over (partition by x.kind, x.excluded_at is null order by x.due_date, x.seq) as n from public.payment_plan_instalments x
             where x.plan_id = p.id and x.removed_at is null and (v_staff or x.excluded_at is null)) i left join public.student_invoices v on v.id = i.invoice_id), '[]'::jsonb),
    -- every invoice of the Qualification with its kind (tuition, non_tuition initial fees, late_fee, reassessment, ...): staff see void ones too
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.invoice_number, 'kind', v.kind, 'description', v.description, 'invoiceDate', v.invoice_date,
        'dueDate', v.due_date, 'totalCents', v.total_cents, 'paidCents', v.paid_cents, 'creditedCents', v.credited_cents, 'balanceCents', v.balance_cents, 'void', v.is_void)
        order by v.invoice_date, v.invoice_number)
      from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and (v_staff or not v.is_void)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'paidAt', y.paid_at, 'amountCents', coalesce(y.amount_paid_cents, y.amount_cents),
        'refundedCents', coalesce(y.amount_refunded_cents, 0), 'refundedAt', y.refunded_at, 'netCents', public.payment_net_cents(y), 'status', y.status,
        'method', coalesce(y.method, case when y.source = 'stripe' then 'stripe' end), 'source', y.source, 'reference', y.external_reference,
        'receiptNumber', y.receipt_number, 'receiptUrl', y.receipt_url,
        'evidencePath', case when v_staff then y.evidence_path end, 'evidenceNote', case when v_staff then y.evidence_note end, 'recordedBy', case when v_staff then y.recorded_by_name end,
        'stripeFeeCents', case when v_staff then y.stripe_fee_cents end, 'stripeNetCents', case when v_staff then y.stripe_net_cents end,
        'payoutId', case when v_staff then y.stripe_payout_id end, 'settledOn', case when v_staff then y.settled_on end, 'exception', case when v_staff then y.exception_note end,
        'allocations', coalesce((select jsonb_agg(jsonb_build_object('invoiceId', a.invoice_id, 'invoiceNumber', iv.invoice_number, 'amountCents', a.amount_cents, 'at', a.created_at, 'reason', a.reason)
                    order by a.created_at) from public.payment_allocations a join public.student_invoices iv on iv.id = a.invoice_id where a.payment_id = y.id), '[]'::jsonb),
        'unallocatedCents', public.finance_payment_unallocated(y))
        order by y.paid_at desc nulls last, y.created_at desc)
      from public.payments y where y.intake_enrolment_id = p.intake_enrolment_id and y.ledger and y.status in ('paid', 'refunded')), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(public.finance_fee_charge_json(f.id) - case when v_staff then '' else 'approvals' end order by f.raised_at)
      from public.finance_fee_charges f where f.enrolment_id = p.intake_enrolment_id and (v_staff or f.status in ('charged', 'waived', 'reversed'))), '[]'::jsonb),
    'creditNotes', coalesce((select jsonb_agg(jsonb_build_object('id', cn.id, 'number', cn.number, 'kind', cn.kind, 'amountCents', cn.amount_cents, 'invoiceNumber', iv.invoice_number,
        'reason', cn.reason, 'status', cn.status, 'appliedAt', cn.applied_at) order by cn.created_at)
      from public.finance_credit_notes cn join public.student_invoices iv on iv.id = cn.invoice_id where cn.enrolment_id = p.intake_enrolment_id and (v_staff or cn.status = 'applied')), '[]'::jsonb),
    'variations', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'reason', x.reason, 'baseVersion', x.base_version, 'appliedVersion', x.applied_version,
        'totalBeforeCents', x.total_before_cents, 'totalAfterCents', x.total_after_cents, 'needsApproval', x.needs_approval, 'check', x.check_result,
        'requestedBy', x.requested_by_name, 'createdAt', x.created_at, 'decidedAt', x.decided_at, 'approvals', case when v_staff then public.finance_approval_json('plan_variation', x.id) end)
        order by x.created_at desc) from public.payment_plan_variations x where x.plan_id = p.id and (v_staff or x.status = 'applied')), '[]'::jsonb),
    'versions', case when v_staff then coalesce((select jsonb_agg(jsonb_build_object('version', x.version, 'reason', x.reason, 'changes', x.changes,
        'by', x.created_by_name, 'at', x.created_at, 'snapshot', x.snapshot) order by x.version desc) from public.payment_plan_versions x where x.plan_id = p.id), '[]'::jsonb)
      else coalesce((select jsonb_agg(jsonb_build_object('version', x.version, 'reason', x.reason, 'at', x.created_at) order by x.version desc)
        from public.payment_plan_versions x where x.plan_id = p.id), '[]'::jsonb) end)
    || case when v_staff then jsonb_build_object('planNote', p.plan_note, 'planNoteBy', p.plan_note_by, 'planNoteAt', p.plan_note_at, 'createdBy', p.created_by_name,
         'updatedBy', p.updated_by_name, 'activatedBy', p.activated_by_name, 'templateId', p.template_id, 'templateVersion', p.template_version,
         'bankTransferReason', p.bank_transfer_reason, 'looReviewNeeded', p.loo_review_needed, 'issueDaysBefore', p.issue_days_before) else '{}'::jsonb end
  into r
  from public.enrollment_students s left join public.intake_enrolments e on e.id = p.intake_enrolment_id left join public.cms_courses c on c.id = p.course_id
  where s.id = p.student_id;
  return r;
end $$;

/** Checks a proposed schedule of an active plan against the current one (05A). rows: [{id?, amountCents, dueDate, excluded?}]. */
create or replace function public.payment_variation_check(p_plan uuid, p_rows jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cur record; x jsonb; v_errors jsonb := '[]'::jsonb; v_reasons jsonb := '[]'::jsonb; v_changes jsonb := '[]'::jsonb; v_before bigint := 0; v_after bigint := 0;
  v_max_before date; v_max_after date; v_later boolean := false; v_amt bigint; v_due date; v_seen uuid[] := '{}'; v_id uuid; v_roles text[];
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Send the instalments.' using errcode = '22023'; end if;
  select coalesce(sum(i.amount_cents), 0), max(i.due_date) into v_before, v_max_before from public.payment_plan_instalments i
   where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  for x in select * from jsonb_array_elements(p_rows) loop
    begin v_amt := (x->>'amountCents')::bigint; v_due := (x->>'dueDate')::date; v_id := nullif(x->>'id', '')::uuid;
    exception when others then v_errors := v_errors || to_jsonb('Each instalment needs an amount and a due date.'::text); continue; end;
    if v_id is not null then
      select i.*, v.paid_cents, v.credited_cents into cur from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id
       where i.id = v_id and i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
      if cur.id is null then v_errors := v_errors || to_jsonb('An instalment is not part of this plan any more: reload it.'::text); continue; end if;
      v_seen := v_seen || v_id;
      if coalesce(cur.paid_cents, 0) > 0 or coalesce(cur.credited_cents, 0) > 0 or cur.stage = 'paid' then
        if coalesce((x->>'excluded')::boolean, false) or v_amt <> cur.amount_cents or v_due <> cur.due_date then
          v_errors := v_errors || to_jsonb(format('Instalment due %s has payments or credits: it cannot change (use a credit note).', public.payment_day(cur.due_date)));
        end if;
      end if;
      if coalesce((x->>'excluded')::boolean, false) then
        v_changes := v_changes || jsonb_build_object('instalmentId', v_id, 'field', 'excluded', 'old', cur.amount_cents, 'new', 0, 'dueDate', cur.due_date);
        continue;
      end if;
      if v_due > cur.due_date then
        v_later := true; v_reasons := v_reasons || to_jsonb(format('The instalment due %s moves later, to %s.', public.payment_day(cur.due_date), public.payment_day(v_due)));
      end if;
      if v_amt <> cur.amount_cents then v_changes := v_changes || jsonb_build_object('instalmentId', v_id, 'field', 'amountCents', 'old', cur.amount_cents, 'new', v_amt); end if;
      if v_due <> cur.due_date then v_changes := v_changes || jsonb_build_object('instalmentId', v_id, 'field', 'dueDate', 'old', cur.due_date, 'new', v_due); end if;
    else
      if coalesce((x->>'excluded')::boolean, false) then continue; end if;
      v_changes := v_changes || jsonb_build_object('field', 'added', 'new', jsonb_build_object('amountCents', v_amt, 'dueDate', v_due));
    end if;
    if v_amt <= 0 then v_errors := v_errors || to_jsonb('Every instalment needs a positive amount (exclude the ones you do not want).'::text); end if;
    v_after := v_after + v_amt;
    v_max_after := greatest(v_max_after, v_due);
  end loop;
  -- A current instalment left out of the proposal is excluded.
  for cur in select i.* from public.payment_plan_instalments i where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null
              and i.stage <> 'cancelled' and not (i.id = any (v_seen)) loop
    v_changes := v_changes || jsonb_build_object('instalmentId', cur.id, 'field', 'excluded', 'old', cur.amount_cents, 'new', 0, 'dueDate', cur.due_date);
  end loop;
  if v_max_after > v_max_before then
    v_later := true; v_reasons := v_reasons || to_jsonb(format('The schedule is extended: the last instalment moves from %s to %s.', public.payment_day(v_max_before), public.payment_day(v_max_after)));
  end if;
  if v_after < v_before then v_reasons := v_reasons || to_jsonb(format('The total goes down from %s to %s (CEO approval).', public.payment_money(v_before), public.payment_money(v_after))); end if;
  if v_after > v_before then v_reasons := v_reasons || to_jsonb(format('The total goes up from %s to %s (authorised review).', public.payment_money(v_before), public.payment_money(v_after))); end if;
  if jsonb_array_length(v_changes) = 0 then v_errors := v_errors || to_jsonb('Nothing changed.'::text); end if;
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): decisions 6-7: a lower total needs the CEO; a later date, a longer schedule or a higher total the RTO Manager or CEO.
  v_roles := case when v_after < v_before then array['ceo'] when v_after > v_before or v_later then array['rto_or_ceo'] else '{}'::text[] end;
  return jsonb_build_object('errors', v_errors, 'free', cardinality(v_roles) = 0, 'roles', to_jsonb(v_roles), 'reasons', v_reasons, 'changes', v_changes,
    'totalBeforeCents', v_before, 'totalAfterCents', v_after, 'reduction', v_after < v_before, 'increase', v_after > v_before, 'later', v_later);
end $$;

/** Applies a variation: changed or excluded instalments with an unpaid invoice are voided and issued again; a new version; the student is told. */
create or replace function public.payment_variation_apply(p_plan uuid, p_rows jsonb, p_reason text, p_approved boolean) returns integer
language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; chk jsonb; x jsonb; i public.payment_plan_instalments; v_seen uuid[] := '{}'; v_seq integer; v_ver integer; v_days integer;
  v_today date := public.course_intake_today(); r record;
begin
  select * into pl from public.student_payment_plans where id = p_plan for update;
  chk := public.payment_variation_check(p_plan, p_rows);
  if jsonb_array_length(chk->'errors') > 0 then raise exception '%', chk->'errors'->>0 using errcode = '22023'; end if;
  v_days := coalesce(pl.issue_days_before, public.rule_int('finance.plan_issue_days_before', 15));
  for x in select * from jsonb_array_elements(p_rows) loop
    if nullif(x->>'id', '') is null then
      continue when coalesce((x->>'excluded')::boolean, false);
      select coalesce(max(seq), 0) + 1 into v_seq from public.payment_plan_instalments where plan_id = pl.id;
      insert into public.payment_plan_instalments(plan_id, seq, kind, amount_cents, issue_date, due_date, stage, created_by_name, updated_by_name)
      values (pl.id, v_seq, 'tuition', (x->>'amountCents')::bigint, (x->>'dueDate')::date - v_days, (x->>'dueDate')::date, 'scheduled', public.payment_staff_name(), public.payment_staff_name())
      returning * into i;
      v_seen := v_seen || i.id; -- a row added by a split / add stays (rows not sent are excluded below)
      continue;
    end if;
    select * into i from public.payment_plan_instalments where id = (x->>'id')::uuid for update;
    v_seen := v_seen || i.id;
    if coalesce((x->>'excluded')::boolean, false) then
      perform public.payment_plan_void_invoice(i.id);
      update public.payment_plan_instalments set excluded_at = now(), excluded_by_name = public.payment_staff_name(), exclude_reason = left('Variation: ' || p_reason, 1000),
        updated_by_name = public.payment_staff_name(), updated_at = now() where id = i.id;
    elsif (x->>'amountCents')::bigint <> i.amount_cents or (x->>'dueDate')::date <> i.due_date then
      perform public.payment_plan_void_invoice(i.id);
      update public.payment_plan_instalments set amount_cents = (x->>'amountCents')::bigint, due_date = (x->>'dueDate')::date, issue_date = (x->>'dueDate')::date - v_days,
        updated_by_name = public.payment_staff_name(), updated_at = now() where id = i.id;
    end if;
  end loop;
  for r in select x2.id from public.payment_plan_instalments x2 where x2.plan_id = pl.id and x2.kind = 'tuition' and x2.removed_at is null and x2.excluded_at is null
            and x2.stage <> 'cancelled' and not (x2.id = any (v_seen)) loop
    perform public.payment_plan_void_invoice(r.id);
    update public.payment_plan_instalments set excluded_at = now(), excluded_by_name = public.payment_staff_name(), exclude_reason = left('Variation: ' || p_reason, 1000), updated_at = now() where id = r.id;
  end loop;
  update public.student_payment_plans set total_cents = (chk->>'totalAfterCents')::bigint, updated_by_name = public.payment_staff_name(),
    loo_review_needed = loo_review_needed or p_approved, updated_at = now() where id = pl.id;
  v_ver := public.payment_plan_version_add(pl.id, left(case when p_approved then 'Approved variation: ' else 'Variation: ' end || p_reason, 1000), chk->'changes');
  if not public.payment_enrolment_paused(pl.intake_enrolment_id) then
    perform public.payment_plan_issue(y.id) from public.payment_plan_instalments y where y.plan_id = pl.id and y.stage = 'scheduled' and y.invoice_id is null
      and y.removed_at is null and y.excluded_at is null and y.issue_date <= v_today order by y.due_date, y.seq;
  end if;
  perform public.finance_allocate(pl.intake_enrolment_id);
  perform public.finance_student_notice(pl.student_id, pl.intake_enrolment_id, pl.id, null, 'plan:' || pl.id || ':v' || v_ver, 'variation', 'Your payment plan has changed',
    format('Your payment plan for %s has a new version (%s). Please check the new schedule in Fees & payments and confirm you have seen it.',
      (select code from public.cms_courses where id = pl.course_id), v_ver), true);
  if p_approved then
    perform public.qualification_open_task('payment_plan', 'loo_coe_review', pl.intake_enrolment_id, (select application_id from public.intake_enrolments where id = pl.intake_enrolment_id),
      pl.student_id, 'Review the LOO / CoE after a payment plan variation',
      left(format('Payment plan version %s was approved (%s). Check whether the Letter of Offer or the CoE needs updating; nothing was changed in PRISMS.', v_ver, p_reason), 2000),
      v_today + 5);
  end if;
  return v_ver;
end $$;

create or replace function public.finance_decided_plan_variation(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare x public.payment_plan_variations; pl public.student_payment_plans; v_ver integer;
begin
  select * into x from public.payment_plan_variations where id = p_id for update;
  if x.id is null or x.status <> 'pending' then return; end if;
  if p_outcome = 'approved' then
    select * into pl from public.student_payment_plans where id = x.plan_id;
    if pl.version <> x.base_version then
      raise exception 'The plan changed after this variation was asked for (version % now): reject it and ask again.', pl.version using errcode = '40001';
    end if;
    v_ver := public.payment_variation_apply(x.plan_id, x.rows, x.reason, true);
    update public.payment_plan_variations set status = 'applied', decided_at = now(), applied_version = v_ver where id = x.id;
  elsif p_outcome in ('rejected', 'returned') then
    update public.payment_plan_variations set status = p_outcome, decided_at = now() where id = x.id;
  end if;
end $$;

/** A draft's rows from a library plan: its amounts, the first due on the course start, the frequency's dates, issue days before. */
create or replace function public.payment_plan_rows_from_template(p_plan uuid, p_template uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; t public.payment_plan_templates; prev jsonb; x jsonb;
begin
  select * into pl from public.student_payment_plans where id = p_plan for update;
  select * into t from public.payment_plan_templates where id = p_template;
  prev := public.payment_template_preview(public.payment_template_def(t), pl.course_start, pl.course_end);
  delete from public.payment_plan_instalments where plan_id = pl.id;
  for x in select * from jsonb_array_elements(prev->'rows') loop
    insert into public.payment_plan_instalments(plan_id, seq, kind, amount_cents, issue_date, due_date, stage, created_by_name, updated_by_name)
    values (pl.id, (x->>'seq')::integer, 'tuition', (x->>'amountCents')::bigint, (x->>'issueDate')::date, (x->>'dueDate')::date, 'scheduled', public.payment_staff_name(), public.payment_staff_name());
  end loop;
  update public.student_payment_plans set template_id = t.id, template_version = t.version, template_total_cents = (prev->>'totalCents')::bigint, plan_name = left(t.name, 120),
    issue_days_before = coalesce(t.issue_days_before, public.rule_int('finance.plan_issue_days_before', 15)), total_cents = (prev->>'totalCents')::bigint,
    commencement_date = coalesce(pl.course_start, (prev->>'startDate')::date), updated_by_name = public.payment_staff_name(), updated_at = now()
  where id = pl.id;
end $$;

/** A draft student plan copied from a library plan (an existing draft gets the new plan's rows). Callers check the role. */
create or replace function public.payment_plan_make_draft(p_enrolment uuid, p_template uuid, p_allow_inactive boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare pl public.student_payment_plans; e public.intake_enrolments; t public.payment_plan_templates; l jsonb; v_today date := public.course_intake_today();
begin
    select * into e from public.intake_enrolments where id = p_enrolment for update;
    if e.id is null then raise exception 'Choose the Qualification.' using errcode = '22023'; end if;
    if e.archived_at is not null or e.status not in ('tentative', 'active') then raise exception 'A plan is made for a Tentative or In Progress Qualification.' using errcode = '22023'; end if;
    select * into t from public.payment_plan_templates where id = p_template;
    -- The plan the Letter of Offer used stays usable after a newer library version replaced it (decision 3: templates never touch student plans).
    if t.id is null or t.frequency is null or (t.status <> 'active' and not p_allow_inactive) then raise exception 'Choose an active plan from the library.' using errcode = '22023'; end if;
    if t.course_id is distinct from e.course_id then raise exception 'That library plan is for another course.' using errcode = '22023'; end if;
    select * into pl from public.student_payment_plans where intake_enrolment_id = e.id and status <> 'cancelled' for update;
    if pl.id is not null and pl.status <> 'draft' then raise exception 'This Qualification already has a payment plan: change it with a variation.' using errcode = '23505'; end if;
    l := public.payment_loo_tuition(e.id);
    if pl.id is null then
      insert into public.student_payment_plans(tenant_id, student_id, intake_enrolment_id, course_id, template_id, plan_name, total_cents, commencement_date, status, created_by,
        created_by_name, updated_by_name, source, version, course_start, course_end, coe_number, loo_tuition_cents, loo_source, loo_letter_id)
      values (e.tenant_id, e.student_id, e.id, e.course_id, t.id, left(t.name, 120), 0, coalesce(nullif(l->>'courseStart', '')::date, v_today), 'draft', auth.uid(),
        public.payment_staff_name(), public.payment_staff_name(), 'library', 1, nullif(l->>'courseStart', '')::date, nullif(l->>'courseEnd', '')::date, e.coe_number,
        (l->>'cents')::bigint, l->>'source', nullif(l->>'letterId', '')::uuid)
      returning * into pl;
    else
      update public.student_payment_plans set course_start = nullif(l->>'courseStart', '')::date, course_end = nullif(l->>'courseEnd', '')::date, coe_number = e.coe_number,
        loo_tuition_cents = (l->>'cents')::bigint, loo_source = l->>'source', loo_letter_id = nullif(l->>'letterId', '')::uuid where id = pl.id;
    end if;
    if nullif(l->>'courseStart', '') is null then raise exception 'The Qualification has no course start date.' using errcode = '22023'; end if;
    -- The course's tuition and GST lines, for the GST split of each invoice.
    update public.student_payment_plans set course_fee_cents = public.payment_course_tuition_cents(e.course_id, e.intake_id),
      taxable_cents = coalesce((select sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) from public.course_fee_items f where f.course_id = e.course_id
                                   and f.item_type = 'tuition' and f.included_in_total and f.gst_treatment <> 'gst_free'), 0),
      gst_cents = coalesce((select sum(public.course_fee_item_gst_cents(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment), 'inclusive')) from public.course_fee_items f
                              where f.course_id = e.course_id and f.item_type = 'tuition' and f.included_in_total and f.gst_treatment <> 'gst_free'), 0)
    where id = pl.id;
    perform public.payment_plan_rows_from_template(pl.id, t.id);
    perform public.payment_plan_log(pl.id, null, 'draft', null, jsonb_build_object('templateId', t.id, 'templateVersion', t.version));
    return pl.id;

end $$;

/** Activates a draft once nothing blocks it (chart 03): version 1, the invoices whose issue day has come, allocation, the student told. Callers check the role. */
create or replace function public.payment_plan_activate(p_plan uuid) returns void
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare pl public.student_payment_plans; chk jsonb; v_today date := public.course_intake_today();
begin
    select * into pl from public.student_payment_plans where id = p_plan for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status <> 'draft' then raise exception 'Only a draft plan is activated.' using errcode = '22023'; end if;
    chk := public.payment_plan_checks(pl.id);
    if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;
    update public.student_payment_plans set status = 'active', activated_at = now(), activated_by_name = public.payment_staff_name(), total_cents = (chk->>'revisedTotalCents')::bigint,
      loo_tuition_cents = (chk->>'looTuitionCents')::bigint, loo_source = chk->>'looSource', acknowledged_version = null, updated_at = now() where id = pl.id;
    insert into public.payment_plan_versions(plan_id, version, reason, snapshot, changes, created_by, created_by_name)
    values (pl.id, 1, 'Activated', public.payment_plan_snapshot(pl.id), '[]'::jsonb, auth.uid(), public.payment_staff_name())
    on conflict (plan_id, version) do nothing;
    perform public.payment_plan_log(pl.id, null, 'activated', null, chk - 'loo');
    if not public.payment_enrolment_paused(pl.intake_enrolment_id) then
      perform public.payment_plan_issue(y.id) from public.payment_plan_instalments y where y.plan_id = pl.id and y.stage = 'scheduled' and y.invoice_id is null
        and y.removed_at is null and y.excluded_at is null and y.issue_date <= v_today order by y.due_date, y.seq;
    end if;
    perform public.finance_allocate(pl.intake_enrolment_id);
    perform public.finance_student_notice(pl.student_id, pl.intake_enrolment_id, pl.id, null, 'plan:' || pl.id || ':v1', 'plan_active', 'Your payment plan',
      format('Your payment plan for %s is ready: %s instalments, %s in total. You can see the schedule and pay in Fees & payments.',
        (select code from public.cms_courses where id = pl.course_id), chk->>'instalments', public.payment_money((chk->>'revisedTotalCents')::bigint)), true);

end $$;

/**
 * Student › Fees & payments (staff). Reads for every finance role; writes as noted.
 *   student {studentId}                                            Qualifications with Letter of Offer / CoE / dates / payments / credit, plans, library plans
 *   draft {enrolmentId, templateId}                                Admin: a draft from an active library plan (or the draft's rows again from another one)
 *   save_draft {planId, rows [{id?, amountCents, dueDate, issueDate?, label?, excluded?, excludeReason?}], upfrontChoice?}   Admin
 *   exclude / restore {planId, ids [], reason}                     Admin, draft only (an active plan changes through a variation)
 *   note {planId | instalmentId, note}                             Accountant or Admin (never shown to the student)
 *   activate {planId}                                              Admin: only with no blocking check
 *   discard_draft {planId}                                         Admin
 *   propose {planId, rows, reason}                                 Admin / RTO Manager / CEO: a variation (applied at once when no approval is needed)
 *   variation_cancel {variationId}
 *   record_payment {enrolmentId, amountCents, paidOn, method bank_transfer | eftpos, reference, evidencePath, evidenceNote?, invoiceId?}
 *   bank_transfer {planId, allowed, reason}                        Admin: offer bank transfer by exception (bank details on invoices)
 *   create_invoice {planId, description, amountCents, dueDate, gst, feeType}   Admin: a contractual non-tuition charge
 *   send_reminder {instalmentId} | email_invoice {invoiceId}
 */
create or replace function public.student_payment_plan_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
#variable_conflict use_column
declare d jsonb := coalesce(p_data, '{}'::jsonb); pl public.student_payment_plans; e public.intake_enrolments; i public.payment_plan_instalments; v public.student_invoices;
  p public.payments; t public.payment_plan_templates; x jsonb; chk jsonb; l jsonb; v_id uuid; v_seq integer; v_due date; v_issue date; v_today date := public.course_intake_today();
  v_reason text := nullif(btrim(coalesce(d->>'reason', '')), ''); v_keep uuid[] := '{}'; v_method text; v_ref text; v_last timestamptz; v_var uuid; v_ver integer;
begin
  if not public.finance_staff() then raise exception 'Payments are managed by finance staff.' using errcode = '42501'; end if;

  if p_action = 'student' then
    return jsonb_build_object('roles', public.finance_my_roles(),
      'qualifications', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', q.id, 'courseId', q.course_id, 'courseCode', c.code, 'courseTitle', c.name, 'status', q.status,
          'type', q.enrolment_type, 'coeNumber', q.coe_number, 'inductedOn', (select ai.inducted_on from public.application_inductions ai where ai.application_id = q.application_id),
          'loo', public.payment_loo_tuition(q.id), 'paused', public.payment_enrolment_paused(q.id),
          'creditCents', public.finance_credit_cents(q.id), 'reservedCents', public.finance_reserved_cents(q.id),
          'earlyPayments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'paidAt', y.paid_at, 'amountCents', public.payment_net_cents(y), 'method', y.method,
              'receiptNumber', y.receipt_number, 'unallocatedCents', public.finance_payment_unallocated(y)) order by y.paid_at)
            from public.payments y where y.intake_enrolment_id = q.id and y.ledger and y.status in ('paid', 'refunded')), '[]'::jsonb),
          'plan', (select public.payment_plan_full_json(y.id) from public.student_payment_plans y where y.intake_enrolment_id = q.id and y.status <> 'cancelled' order by y.created_at desc limit 1),
          'pastPlans', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'status', y.status, 'planName', y.plan_name, 'createdAt', y.created_at))
            from public.student_payment_plans y where y.intake_enrolment_id = q.id and y.status = 'cancelled'), '[]'::jsonb),
          'templates', coalesce((select jsonb_agg(jsonb_build_object('id', tt.id, 'name', tt.name, 'version', tt.version, 'amountCents', tt.amount_cents, 'frequency', tt.frequency,
              'totalCents', coalesce(tt.fee_override_cents, tt.fee_cents), 'instalments', tt.instalments) order by tt.name)
            from public.payment_plan_templates tt where tt.status = 'active' and tt.course_id = q.course_id and tt.frequency is not null), '[]'::jsonb))
          order by q.enrolled_on nulls last, q.id)
        from public.intake_enrolments q left join public.cms_courses c on c.id = q.course_id
        where q.student_id = nullif(d->>'studentId', '')::uuid and q.archived_at is null), '[]'::jsonb),
      'feeTypes', coalesce((select jsonb_agg(jsonb_build_object('id', ft.id, 'code', ft.code, 'name', ft.name, 'amountCents', ft.amount_cents, 'category', ft.category) order by ft.name)
        from public.finance_fee_types ft where ft.status = 'active' and ft.category <> 'late_fee'), '[]'::jsonb));

  elsif p_action = 'draft' then
    perform public.finance_require(array['admin'], 'create student plans');
    -- two statements: the stable JSON reader must see the row the first one wrote
    pl.id := public.payment_plan_make_draft(nullif(d->>'enrolmentId', '')::uuid, nullif(d->>'templateId', '')::uuid);
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'save_draft' then
    perform public.finance_require(array['admin'], 'edit student plans');
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status <> 'draft' then raise exception 'Only a draft is edited directly: change an active plan with a variation.' using errcode = '22023'; end if;
    if jsonb_typeof(d->'rows') <> 'array' then raise exception 'Send the instalments.' using errcode = '22023'; end if;
    for x in select * from jsonb_array_elements(d->'rows') loop
      begin v_due := (x->>'dueDate')::date; v_issue := coalesce(nullif(x->>'issueDate', '')::date, v_due - coalesce(pl.issue_days_before, 15));
      exception when others then raise exception 'Enter each date as a date.' using errcode = '22023'; end;
      if v_due is null then raise exception 'Every instalment needs a due date.' using errcode = '22023'; end if;
      if coalesce(x->>'amountCents', '') !~ '^-?[0-9]+$' then raise exception 'Every instalment needs an amount.' using errcode = '22023'; end if;
      if v_issue > v_due then raise exception 'An invoice cannot be issued after its due date (%).', public.payment_day(v_due) using errcode = '22023'; end if;
      if nullif(x->>'id', '') is not null and exists (select 1 from public.payment_plan_instalments where id = (x->>'id')::uuid and plan_id = pl.id) then
        update public.payment_plan_instalments set amount_cents = (x->>'amountCents')::bigint, due_date = v_due, issue_date = v_issue, label = nullif(btrim(coalesce(x->>'label', '')), ''),
          excluded_at = case when coalesce((x->>'excluded')::boolean, false) then coalesce(excluded_at, now()) end,
          excluded_by_name = case when coalesce((x->>'excluded')::boolean, false) then coalesce(excluded_by_name, public.payment_staff_name()) end,
          exclude_reason = case when coalesce((x->>'excluded')::boolean, false) then coalesce(nullif(btrim(coalesce(x->>'excludeReason', '')), ''), exclude_reason) end,
          updated_by_name = public.payment_staff_name(), updated_at = now()
        where id = (x->>'id')::uuid returning id into v_id;
      else
        select coalesce(max(seq), 0) + 1 into v_seq from public.payment_plan_instalments where plan_id = pl.id;
        insert into public.payment_plan_instalments(plan_id, seq, kind, label, amount_cents, issue_date, due_date, stage, excluded_at, excluded_by_name, exclude_reason, created_by_name, updated_by_name)
        values (pl.id, v_seq, 'tuition', nullif(btrim(coalesce(x->>'label', '')), ''), (x->>'amountCents')::bigint, v_issue, v_due, 'scheduled',
          case when coalesce((x->>'excluded')::boolean, false) then now() end, case when coalesce((x->>'excluded')::boolean, false) then public.payment_staff_name() end,
          nullif(btrim(coalesce(x->>'excludeReason', '')), ''), public.payment_staff_name(), public.payment_staff_name())
        returning id into v_id;
      end if;
      v_keep := v_keep || v_id;
    end loop;
    delete from public.payment_plan_instalments where plan_id = pl.id and kind = 'tuition' and not (id = any (v_keep));
    update public.student_payment_plans set upfront_choice = coalesce((d->>'upfrontChoice')::boolean, upfront_choice), updated_by_name = public.payment_staff_name(), updated_at = now(),
      total_cents = (select coalesce(sum(amount_cents), 0) from public.payment_plan_instalments where plan_id = pl.id and kind = 'tuition' and excluded_at is null)
    where id = pl.id;
    return public.payment_plan_full_json(pl.id);

  elsif p_action in ('exclude', 'restore') then
    perform public.finance_require(array['admin'], 'edit student plans');
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status <> 'draft' then raise exception 'Only a draft is edited directly: change an active plan with a variation.' using errcode = '22023'; end if;
    if p_action = 'exclude' and v_reason is null then raise exception 'Give the reason for excluding.' using errcode = '22023'; end if;
    update public.payment_plan_instalments set excluded_at = case when p_action = 'exclude' then now() end,
      excluded_by_name = case when p_action = 'exclude' then public.payment_staff_name() end, exclude_reason = case when p_action = 'exclude' then left(v_reason, 1000) end,
      updated_by_name = public.payment_staff_name(), updated_at = now()
    where plan_id = pl.id and id in (select (jsonb_array_elements_text(coalesce(d->'ids', '[]'::jsonb)))::uuid);
    update public.student_payment_plans set total_cents = (select coalesce(sum(amount_cents), 0) from public.payment_plan_instalments where plan_id = pl.id and kind = 'tuition' and excluded_at is null),
      updated_by_name = public.payment_staff_name(), updated_at = now() where id = pl.id;
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'note' then
    perform public.finance_require(array['accountant', 'admin'], 'write Accountant notes');
    if nullif(d->>'instalmentId', '') is not null then
      update public.payment_plan_instalments set accountant_note = nullif(left(btrim(coalesce(d->>'note', '')), 2000), ''), accountant_note_by = public.payment_staff_name(), accountant_note_at = now()
       where id = (d->>'instalmentId')::uuid returning plan_id into v_id;
    else
      update public.student_payment_plans set plan_note = nullif(left(btrim(coalesce(d->>'note', '')), 4000), ''), plan_note_by = public.payment_staff_name(), plan_note_at = now()
       where id = nullif(d->>'planId', '')::uuid returning id into v_id;
    end if;
    if v_id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    return public.payment_plan_full_json(v_id);

  elsif p_action = 'activate' then
    perform public.finance_require(array['admin'], 'activate student plans');
    perform public.payment_plan_activate(nullif(d->>'planId', '')::uuid);
    return public.payment_plan_full_json(nullif(d->>'planId', '')::uuid);

  elsif p_action = 'discard_draft' then
    perform public.finance_require(array['admin'], 'discard student plans');
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null or pl.status <> 'draft' then raise exception 'Only a draft plan can be discarded.' using errcode = '22023'; end if;
    delete from public.payment_plan_instalments where plan_id = pl.id;
    update public.student_payment_plans set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Draft discarded', updated_at = now() where id = pl.id;
    return jsonb_build_object('discarded', pl.id);

  elsif p_action = 'propose' then
    perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'change payment plans');
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status not in ('active', 'completed', 'on_hold') then raise exception 'Only an active plan is varied (a draft is edited directly).' using errcode = '22023'; end if;
    if v_reason is null then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
    if exists (select 1 from public.payment_plan_variations where plan_id = pl.id and status = 'pending') then
      raise exception 'A variation is already waiting for approval: it stays in force until decided.' using errcode = '23505';
    end if;
    chk := public.payment_variation_check(pl.id, d->'rows');
    if jsonb_array_length(chk->'errors') > 0 then raise exception '%', chk->'errors'->>0 using errcode = '22023'; end if;
    if (chk->>'free')::boolean then
      v_ver := public.payment_variation_apply(pl.id, d->'rows', v_reason, false);
      insert into public.payment_plan_variations(plan_id, base_version, rows, check_result, reason, total_before_cents, total_after_cents, status, needs_approval, requested_by_name, decided_at, applied_version)
      values (pl.id, pl.version, d->'rows', chk, v_reason, (chk->>'totalBeforeCents')::bigint, (chk->>'totalAfterCents')::bigint, 'applied', false, public.payment_staff_name(), now(), v_ver);
    else
      insert into public.payment_plan_variations(plan_id, base_version, rows, check_result, reason, total_before_cents, total_after_cents, status, needs_approval, requested_by_name)
      values (pl.id, pl.version, d->'rows', chk, v_reason, (chk->>'totalBeforeCents')::bigint, (chk->>'totalAfterCents')::bigint, 'pending', true, public.payment_staff_name())
      returning id into v_var;
      perform public.finance_approval_request('plan_variation', v_var, 'approve', array(select jsonb_array_elements_text(chk->'roles')),
        format('Payment plan variation for %s (%s): %s %s', (select full_name from public.enrollment_students where id = pl.student_id), (select code from public.cms_courses where id = pl.course_id),
          v_reason, (select string_agg(r2, ' ') from jsonb_array_elements_text(chk->'reasons') r2)),
        '/admin/students/' || pl.student_id || '?tab=payments');
    end if;
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'variation_cancel' then
    perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'cancel variations');
    update public.payment_plan_variations set status = 'cancelled', decided_at = now() where id = nullif(d->>'variationId', '')::uuid and status in ('pending', 'returned') returning plan_id into v_id;
    if v_id is null then raise exception 'Only a waiting or returned variation can be cancelled.' using errcode = '22023'; end if;
    update public.finance_approvals set status = 'cancelled' where subject_type = 'plan_variation' and subject_id = (d->>'variationId')::uuid and status in ('pending', 'waiting');
    return public.payment_plan_full_json(v_id);

  elsif p_action = 'record_payment' then
    perform public.finance_require(array['admin', 'accountant'], 'record payments');
    select * into e from public.intake_enrolments where id = coalesce(nullif(d->>'enrolmentId', '')::uuid, (select intake_enrolment_id from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid));
    if e.id is null then raise exception 'Choose the Qualification.' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint < 50 then raise exception 'Enter the amount received (at least $0.50).' using errcode = '22023'; end if;
    begin v_due := (d->>'paidOn')::date; exception when others then v_due := null; end;
    if v_due is null or v_due > v_today then raise exception 'Enter the date it was received (today or earlier).' using errcode = '22023'; end if;
    v_method := coalesce(d->>'method', '');
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): chart 04: staff record only exceptional bank transfers or EFTPOS, with evidence; no cash.
    if v_method not in ('bank_transfer', 'eftpos') then raise exception 'Staff record only an exceptional bank transfer or EFTPOS payment (no cash).' using errcode = '22023'; end if;
    v_ref := nullif(btrim(coalesce(d->>'reference', '')), '');
    if v_ref is null then raise exception 'Enter the bank or EFTPOS reference.' using errcode = '22023'; end if;
    if coalesce(btrim(d->>'evidencePath'), '') = '' then raise exception 'Attach the evidence (bank statement line or EFTPOS receipt).' using errcode = '22023'; end if;
    select * into pl from public.student_payment_plans where intake_enrolment_id = e.id and status in ('active', 'completed', 'on_hold') order by created_at desc limit 1;
    insert into public.payments(subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, timing, status, paid_at, fee_type, student_id,
      course_id, intake_enrolment_id, source, created_by, tenant_id, invoice_id, plan_id, method, external_reference, ledger, evidence_path, evidence_note, recorded_by_name)
    values ('other', gen_random_uuid(), left(format('Payment · %s', coalesce(pl.plan_name, (select code from public.cms_courses where id = e.course_id))), 250),
      (d->>'amountCents')::integer, (d->>'amountCents')::integer, 'aud', 'independent', 'paid', (v_due + time '12:00') at time zone 'Australia/Melbourne', 'tuition',
      e.student_id, e.course_id, e.id, 'manual', auth.uid(), e.tenant_id, nullif(d->>'invoiceId', '')::uuid, pl.id, v_method, left(v_ref, 200), true,
      left(btrim(d->>'evidencePath'), 500), nullif(left(btrim(coalesce(d->>'evidenceNote', '')), 1000), ''), public.payment_staff_name())
    returning * into p;
    if pl.id is not null then
      perform public.payment_plan_log(pl.id, null, 'payment_recorded', d->>'evidenceNote', jsonb_build_object('paymentId', p.id, 'amountCents', p.amount_cents, 'method', v_method, 'reference', v_ref, 'paidOn', v_due));
    end if;
    return jsonb_build_object('paymentId', p.id, 'receiptNumber', (select receipt_number from public.payments where id = p.id),
      'plan', case when pl.id is not null then public.payment_plan_full_json(pl.id) end);

  elsif p_action = 'bank_transfer' then
    perform public.finance_require(array['admin'], 'offer bank transfer');
    if coalesce((d->>'allowed')::boolean, false) and v_reason is null then raise exception 'Give the reason bank transfer is offered.' using errcode = '22023'; end if;
    update public.student_payment_plans set bank_transfer_allowed = coalesce((d->>'allowed')::boolean, false),
      bank_transfer_reason = case when coalesce((d->>'allowed')::boolean, false) then left(v_reason, 1000) end, updated_by_name = public.payment_staff_name(), updated_at = now()
    where id = nullif(d->>'planId', '')::uuid returning id into v_id;
    if v_id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    perform public.payment_plan_log(v_id, null, 'bank_transfer', v_reason, jsonb_build_object('allowed', coalesce((d->>'allowed')::boolean, false)));
    return public.payment_plan_full_json(v_id);

  elsif p_action = 'create_invoice' then
    perform public.finance_require(array['admin'], 'add charges');
    select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status not in ('active', 'completed') then raise exception 'Add charges to an active plan.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'description', ''))) not between 1 and 200 then raise exception 'Describe the charge (up to 200 characters).' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' or (d->>'amountCents')::bigint < 50 then raise exception 'Enter the amount (at least $0.50).' using errcode = '22023'; end if;
    begin v_due := (d->>'dueDate')::date; exception when others then v_due := null; end;
    if v_due is null then raise exception 'Enter the due date.' using errcode = '22023'; end if;
    if coalesce(d->>'gst', 'gst_free') not in ('gst_free', 'inclusive') then raise exception 'Choose GST-free or GST included.' using errcode = '22023'; end if;
    if coalesce(d->>'feeType', 'other') not in ('enrolment', 'materials', 'oshc', 'other') then raise exception 'Choose the fee type.' using errcode = '22023'; end if;
    select coalesce(max(seq), 0) + 1 into v_seq from public.payment_plan_instalments where plan_id = pl.id;
    insert into public.payment_plan_instalments(plan_id, seq, kind, label, charge_fee_type, charge_gst, amount_cents, issue_date, due_date, stage, created_by_name, updated_by_name)
    values (pl.id, v_seq, 'charge', btrim(d->>'description'), coalesce(d->>'feeType', 'other'), coalesce(d->>'gst', 'gst_free'), (d->>'amountCents')::bigint,
            least(v_due, v_today), v_due, 'scheduled', public.payment_staff_name(), public.payment_staff_name()) returning * into i;
    update public.student_payment_plans set status = 'active', updated_at = now() where id = pl.id and status = 'completed';
    perform public.payment_plan_issue(i.id);
    perform public.payment_plan_version_add(pl.id, 'Charge added: ' || btrim(d->>'description'),
      jsonb_build_array(jsonb_build_object('field', 'charge', 'instalmentId', i.id, 'new', jsonb_build_object('label', btrim(d->>'description'), 'amountCents', i.amount_cents, 'dueDate', v_due))));
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'send_reminder' then
    select * into i from public.payment_plan_instalments where id = nullif(d->>'instalmentId', '')::uuid;
    if i.id is null then raise exception 'Instalment not found.' using errcode = 'P0002'; end if;
    select * into pl from public.student_payment_plans where id = i.plan_id;
    select * into v from public.student_invoices where id = i.invoice_id;
    if v.id is null or v.is_void or v.balance_cents = 0 or i.removed_at is not null or i.excluded_at is not null then raise exception 'There is nothing to pay on this instalment.' using errcode = '22023'; end if;
    if public.payment_enrolment_paused(pl.intake_enrolment_id) then raise exception 'Reminders are paused while the financial assessment is open.' using errcode = '22023'; end if;
    select max(au.at) into v_last from public.payment_plan_audit au where au.instalment_id = i.id and au.action = 'notice_reminder_manual';
    if v_last > now() - make_interval(hours => public.rule_int('finance.deposit_manual_reminder_cooldown', 24)) then
      raise exception 'A reminder was sent at %; wait before sending another.', to_char(v_last at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI') using errcode = '55000';
    end if;
    delete from public.payment_plan_notices where instalment_id = i.id and kind = 'reminder_manual';
    perform public.payment_plan_notice(i.id, 'reminder_manual');
    return public.payment_plan_full_json(pl.id);

  elsif p_action = 'email_invoice' then
    select * into v from public.student_invoices where id = nullif(d->>'invoiceId', '')::uuid;
    if v.id is null then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
    insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
    select v.tenant_id, e2.application_id, btrim(s2.email), 'payment_plan_invoice_email', 'default', 'Invoice ' || v.invoice_number,
      format(E'Hello %s,\n\nInvoice %s (%s, due %s) is in Fees & payments: %s', coalesce(nullif(split_part(btrim(s2.full_name), ' ', 1), ''), 'there'), v.invoice_number,
        public.payment_money(v.balance_cents), public.payment_day(v.due_date), public.support_site_origin() || '/agency/fees'),
      public.email_html_wrap(v.tenant_id, 'Invoice ' || v.invoice_number, format(E'Invoice %s (%s, due %s) is in Fees & payments: %s', v.invoice_number,
        public.payment_money(v.balance_cents), public.payment_day(v.due_date), public.support_site_origin() || '/agency/fees')), false
    from public.enrollment_students s2 left join public.intake_enrolments e2 on e2.id = v.intake_enrolment_id where s2.id = v.student_id and coalesce(btrim(s2.email), '') <> '';
    return jsonb_build_object('emailed', found);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 9. Induction needs an active matching plan (03); the plan is no longer generated at induction (decision 1-2: from the course start).
drop trigger if exists application_inductions_payment_plan on public.application_inductions;
create or replace function public.payment_plan_induction_gate() returns trigger
language plpgsql security definer set search_path = public as $$
declare e record; l jsonb; pl public.student_payment_plans;
begin
  if new.inducted_on is null or not public.rule_bool('finance.induction_requires_plan', true) then return new; end if;
  if tg_op = 'UPDATE' and old.inducted_on is not null then return new; end if;
  for e in select x.id, x.course_id, x.intake_id from public.intake_enrolments x
            where x.application_id = new.application_id and x.archived_at is null and x.status in ('tentative', 'active') loop
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): a course without a tuition fee needs no plan.
    continue when public.payment_course_tuition_cents(e.course_id, e.intake_id) <= 0;
    select * into pl from public.student_payment_plans p where p.intake_enrolment_id = e.id and p.status in ('active', 'completed', 'on_hold') order by p.created_at desc limit 1;
    if pl.id is null then
      raise exception 'Induction needs the student''s payment plan first: activate it in the student''s Fees & payments (%).', (select code from public.cms_courses where id = e.course_id)
        using errcode = '23514';
    end if;
    l := public.payment_loo_tuition(e.id);
    if pl.total_cents <> coalesce((l->>'cents')::bigint, -1) then
      raise exception 'The payment plan (%) does not match the agreed Letter of Offer tuition (%): fix the plan before the induction.', public.payment_money(pl.total_cents),
        public.payment_money(coalesce((l->>'cents')::bigint, 0)) using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists application_inductions_payment_gate on public.application_inductions;
create trigger application_inductions_payment_gate before insert or update of inducted_on on public.application_inductions
  for each row execute function public.payment_plan_induction_gate();

-- The automatic cancel / date shift on a Qualification status change is removed (05C): PAYMENT-CHARTS 4/5 opens a financial assessment instead.
drop trigger if exists zz_payment_plan_status on public.intake_enrolments;

-- The old editors bypass the approvals.
revoke execute on function public.payment_plan_admin(text, jsonb) from authenticated;

revoke all on function public.payment_cents_from_text(text), public.payment_enrolment_paused(uuid), public.payment_loo_tuition(uuid), public.finance_payment_unallocated(public.payments),
  public.finance_reserved_cents(uuid), public.finance_credit_cents(uuid), public.finance_student_notice(uuid, uuid, uuid, uuid, text, text, text, text, boolean, bigint),
  public.payment_plan_issue(uuid, text), public.finance_allocate(uuid), public.finance_credit_note_creditable(uuid), public.finance_credit_apply(uuid),
  public.finance_credit_note_roles(text), public.finance_decided_credit_note(uuid, text, text, text), public.finance_credit_auto(uuid, text, bigint, text, text, uuid),
  public.finance_credit_note_admin(text, jsonb), public.finance_credit_note_json(uuid), public.finance_fee_invoice(uuid), public.finance_fee_raise(text, uuid, uuid, text, text, date, boolean, bigint),
  public.finance_fee_charge_json(uuid), public.finance_decided_fee_type(uuid, text, text, text), public.finance_decided_fee_charge(uuid, text, text, text),
  public.finance_decided_fee_waiver(uuid, text, text, text), public.finance_decided_fee_reversal(uuid, text, text, text), public.finance_fee_admin(text, jsonb),
  public.payment_plan_checks(uuid), public.payment_plan_full_json(uuid, text), public.payment_variation_check(uuid, jsonb), public.payment_variation_apply(uuid, jsonb, text, boolean),
  public.finance_decided_plan_variation(uuid, text, text, text), public.payment_plan_rows_from_template(uuid, uuid), public.student_payment_plan_admin(text, jsonb),
  public.payment_plan_induction_gate(), public.finance_ledger_immutable() from public, anon;
revoke all on function public.payment_plan_make_draft(uuid, uuid, boolean), public.payment_plan_activate(uuid) from public, anon, authenticated;
revoke all on function public.finance_student_notice(uuid, uuid, uuid, uuid, text, text, text, text, boolean, bigint), public.payment_plan_issue(uuid, text), public.finance_allocate(uuid),
  public.finance_credit_apply(uuid), public.finance_decided_credit_note(uuid, text, text, text), public.finance_credit_auto(uuid, text, bigint, text, text, uuid),
  public.finance_fee_invoice(uuid), public.finance_fee_raise(text, uuid, uuid, text, text, date, boolean, bigint), public.finance_decided_fee_type(uuid, text, text, text),
  public.finance_decided_fee_charge(uuid, text, text, text), public.finance_decided_fee_waiver(uuid, text, text, text), public.finance_decided_fee_reversal(uuid, text, text, text),
  public.payment_variation_apply(uuid, jsonb, text, boolean), public.finance_decided_plan_variation(uuid, text, text, text), public.payment_plan_rows_from_template(uuid, uuid)
  from authenticated;
grant execute on function public.finance_credit_note_admin(text, jsonb), public.finance_fee_admin(text, jsonb), public.student_payment_plan_admin(text, jsonb) to authenticated;

commit;
