-- ACM-BATCHES (owner 2026-12-10, SLIT-ACM-001..009). Part 2 of 4: cycles, CB / NCB batches per agency with reservations, revisions,
-- agency approve / dispute and the atomic lock on the first valid approval; invoices (agency invoice default, RCTI off), bank details
-- with independent verification, payment attempts / evidence / reconciliation (manual transfer only), holds, variations and the
-- negative-balance recovery ledger. Locked batches are immutable; corrections are linked variations (BR-018, BR-025).
-- rule-policy: technical acm 2026-12-10 owner (ACM): batch, invoice, payment and variation rules follow SLIT-ACM-001/002 as written; cycle, terms and switches are per-agreement data.
begin;

-- ================================================================================================================================ 0. outbox
-- AUT-033: persistent outbox with an idempotency key (event + entity + version + milestone + recipient + channel). Recipients are
-- resolved and their access rechecked when it is sent (part 3); financial messages only reach agency financial users and SLIT finance.
create table if not exists public.acm_outbox (
  id bigserial primary key,
  dedupe_key text not null unique check (char_length(dedupe_key) <= 400),
  event text not null check (char_length(event) <= 80),
  agency_id uuid references public.agencies(id) on delete restrict,
  audience text not null check (audience in ('agency_finance', 'agency_admin', 'consultant', 'accountant', 'rto_manager', 'ceo', 'slit_admin', 'profile')),
  profile_id uuid references public.portal_profiles(id) on delete set null,
  object_type text,
  object_id text,
  subject text not null check (char_length(subject) <= 300),
  body text not null check (char_length(body) <= 8000),
  link text,
  due_at timestamptz not null default clock_timestamp(),
  status text not null default 'queued' check (status in ('queued', 'sent', 'suppressed', 'cancelled', 'failed')),
  attempts integer not null default 0,
  sent_at timestamptz,
  result text,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists acm_outbox_due_idx on public.acm_outbox(due_at) where status = 'queued';

create or replace function public.acm_notify(p_event text, p_agency uuid, p_audience text, p_object_type text, p_object_id text, p_subject text, p_body text,
  p_dedupe text, p_link text default null, p_due timestamptz default null, p_profile uuid default null) returns void
language sql security definer set search_path = public as $$
  insert into public.acm_outbox(dedupe_key, event, agency_id, audience, profile_id, object_type, object_id, subject, body, link, due_at)
  values (left(p_dedupe, 400), p_event, p_agency, p_audience, p_profile, p_object_type, p_object_id, left(p_subject, 300), left(p_body, 8000), p_link, coalesce(p_due, clock_timestamp()))
  on conflict (dedupe_key) do nothing;
$$;

/** Stop the reminders of an object once its action is done (AUT-003). */
create or replace function public.acm_notify_cancel(p_object_type text, p_object_id text, p_event_like text) returns void
language sql security definer set search_path = public as $$
  update public.acm_outbox set status = 'cancelled', result = 'Action completed' where status = 'queued' and object_type = p_object_type and object_id = p_object_id and event like p_event_like;
$$;

-- ================================================================================================================================ 1. cycles
/** The cycle containing a day for an agency (BR-012): weekly (Mon-Sun), fortnightly, monthly (default, calendar month), quarterly,
 *  half-yearly, annual (calendar), or custom N days from 1 Jan 2026. Returns {start, end}. */
create or replace function public.acm_cycle(p_agency uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.acm_agency_configs := public.acm_agency_config(p_agency); s date; e date; k integer;
begin
  case c.frequency
    when 'weekly' then s := p_day - ((extract(isodow from p_day)::integer) - 1); e := s + 6;
    when 'fortnightly' then k := floor((p_day - date '2026-01-05') / 14.0); s := date '2026-01-05' + k * 14; e := s + 13;
    when 'quarterly' then s := date_trunc('quarter', p_day)::date; e := (s + interval '3 months')::date - 1;
    when 'half_yearly' then s := make_date(extract(year from p_day)::integer, case when extract(month from p_day) <= 6 then 1 else 7 end, 1); e := (s + interval '6 months')::date - 1;
    when 'annual' then s := date_trunc('year', p_day)::date; e := (s + interval '1 year')::date - 1;
    when 'custom' then k := floor((p_day - date '2026-01-01') / c.custom_days::numeric); s := date '2026-01-01' + k * c.custom_days; e := s + c.custom_days - 1;
    when 'rolling_30' then e := p_day; s := p_day - 29;
    when 'manual' then e := p_day; s := coalesce((select max(b.period_end) + 1 from public.acm_batches b where b.agency_id = p_agency and b.status <> 'cancelled' and b.period_end < p_day), date '2026-01-01');
    else s := date_trunc('month', p_day)::date; e := (s + interval '1 month')::date - 1;
  end case;
  return jsonb_build_object('start', s, 'end', e, 'frequency', c.frequency);
end $$;

-- ================================================================================================================================ 2. batches
create table if not exists public.acm_batches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  type text not null check (type in ('CB', 'NCB')),
  period_start date not null,
  period_end date not null,
  name_base text not null,
  sequence integer not null check (sequence >= 1),
  display_name text not null,
  currency text not null default 'aud' check (currency = 'aud'),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'disputed', 'cancelled', 'locked')),
  stale boolean not null default false,
  stale_reason text,
  payment_status text check (payment_status is null or payment_status in ('awaiting_invoice', 'invoice_received', 'invoice_mismatch', 'ready', 'initiated', 'paid', 'reconciled',
    'failed', 'reversed', 'closed')),
  current_revision_no integer not null default 0,
  agreement_id uuid references public.acm_agreements(id),
  submitted_at timestamptz,
  submitted_by_name text,
  locked_at timestamptz,
  locked_by_name text,
  locked_by_role text,
  due_date date,
  cancelled_at timestamptz,
  cancel_reason text,
  created_by_name text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  row_version integer not null default 1,
  unique (agency_id, type, name_base, sequence)
);
create index if not exists acm_batches_agency_idx on public.acm_batches(agency_id, status, period_end desc);
comment on table public.acm_batches is 'ACM: commission (CB) and non-commission (NCB) batches, one agency each. Names CB_Oct_2026, _02 for repeats, never reused. Locked = immutable.';

create table if not exists public.acm_batch_revisions (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  revision_no integer not null,
  subtotal numeric(18,2) not null default 0,
  variation_total numeric(18,2) not null default 0,
  net_total numeric(18,2) not null default 0,
  gst_total numeric(18,2) not null default 0,
  payable_total numeric(18,2) not null default 0,
  gross_received numeric(18,2) not null default 0,
  line_count integer not null default 0,
  content_hash text not null,
  reason text,
  created_by_name text,
  created_at timestamptz not null default clock_timestamp(),
  unique (batch_id, revision_no)
);

create table if not exists public.acm_batch_lines (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.acm_batch_revisions(id) on delete restrict,
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  line_no integer not null,
  source_type text not null check (source_type in ('transaction', 'variation', 'recovery')),
  transaction_id uuid references public.acm_transactions(id) on delete restrict,
  transaction_revision_no integer,
  variation_id uuid,
  recovery_ledger_id uuid,
  snapshot jsonb not null,
  reason_code text,
  gross_received numeric(18,2) not null default 0,
  rate numeric(7,2),
  ex_gst numeric(18,2) not null default 0,
  gst numeric(18,2) not null default 0,
  total numeric(18,2) not null default 0,
  unique (revision_id, line_no),
  check ((source_type = 'transaction') = (transaction_id is not null) and (source_type = 'variation') = (variation_id is not null) and (source_type = 'recovery') = (recovery_ledger_id is not null))
);
create index if not exists acm_batch_lines_txn_idx on public.acm_batch_lines(transaction_id);

create table if not exists public.acm_reservations (
  transaction_id uuid primary key references public.acm_transactions(id) on delete restrict,
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  reserved_at timestamptz not null default clock_timestamp()
);

create table if not exists public.acm_final_links (
  transaction_id uuid primary key references public.acm_transactions(id) on delete restrict,
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  line_id uuid not null unique references public.acm_batch_lines(id) on delete restrict,
  locked_at timestamptz not null default clock_timestamp()
);
comment on table public.acm_final_links is 'ACM: an original commission transaction appears in exactly one final CB or NCB (primary key).';

create table if not exists public.acm_batch_approvals (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  revision_no integer not null,
  actor_profile_id uuid references public.portal_profiles(id),
  actor_name text,
  actor_role text,
  decision text not null check (decision in ('approved', 'disputed', 'stale', 'failed_validation', 'already_locked')),
  comment text,
  validation_result jsonb,
  at timestamptz not null default clock_timestamp()
);

create table if not exists public.acm_discrepancies (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  revision_no integer not null,
  line_id uuid references public.acm_batch_lines(id) on delete restrict,
  raised_by_profile uuid references public.portal_profiles(id) on delete set null,
  raised_by_name text,
  reason text not null check (char_length(reason) between 3 and 4000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  status text not null default 'open' check (status in ('open', 'resolved', 'rejected', 'escalated')),
  resolution text,
  resolved_by_name text,
  resolved_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

-- immutability: revisions, lines, final links, approvals are append-only; a locked batch keeps its financial content
do $ao$ declare t text; begin
  foreach t in array array['acm_batch_revisions', 'acm_batch_lines', 'acm_final_links', 'acm_batch_approvals'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_append_only', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.acm_append_only()', t || '_append_only', t);
  end loop;
end $ao$;

create or replace function public.acm_batch_immutable() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Commission batches are never deleted (cancel a draft instead).' using errcode = '42501'; end if;
  if old.status = 'locked' and (new.status <> 'locked' or new.current_revision_no <> old.current_revision_no or new.agency_id <> old.agency_id or new.type <> old.type
     or new.display_name <> old.display_name or new.period_start <> old.period_start or new.period_end <> old.period_end or new.locked_at is distinct from old.locked_at) then
    raise exception 'A locked batch cannot be edited by any role. Corrections are made with a linked variation.' using errcode = '42501';
  end if;
  if old.status = 'cancelled' and new.status <> 'cancelled' then raise exception 'A cancelled batch stays cancelled.' using errcode = '42501'; end if;
  new.updated_at := clock_timestamp(); new.row_version := old.row_version + 1;
  return new;
end $$;
drop trigger if exists acm_batch_immutable on public.acm_batches;
create trigger acm_batch_immutable before update or delete on public.acm_batches for each row execute function public.acm_batch_immutable();
-- lines, final links and approval records are never changed or deleted (a new revision is a new set of lines)
drop trigger if exists acm_batch_lines_append_only on public.acm_batch_lines;
create trigger acm_batch_lines_append_only before update or delete on public.acm_batch_lines for each row execute function public.acm_append_only();
drop trigger if exists acm_final_links_append_only on public.acm_final_links;
create trigger acm_final_links_append_only before update or delete on public.acm_final_links for each row execute function public.acm_append_only();
drop trigger if exists acm_batch_approvals_append_only on public.acm_batch_approvals;
create trigger acm_batch_approvals_append_only before update or delete on public.acm_batch_approvals for each row execute function public.acm_append_only();

-- ================================================================================================================================ 3. holds
create table if not exists public.acm_holds (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  reason text not null check (char_length(reason) between 3 and 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  review_date date,
  system_kind text check (system_kind is null or system_kind in ('invoice_mismatch', 'regulatory')),
  applied_by_name text,
  applied_role text,
  applied_at timestamptz not null default clock_timestamp(),
  released_by_name text,
  released_role text,
  released_at timestamptz,
  resolution text check (resolution is null or char_length(resolution) <= 2000)
);
create index if not exists acm_holds_batch_idx on public.acm_holds(batch_id) where released_at is null;

create or replace function public.acm_batch_on_hold(p_batch uuid) returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from public.acm_holds h where h.batch_id = p_batch and h.released_at is null) $$;

-- ================================================================================================================================ 4. variations and recovery
create table if not exists public.acm_variations (
  id uuid primary key default gen_random_uuid(),
  -- VAR_<batch name>_NN; batch names repeat across agencies, so the code is unique per agency
  code text not null,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  original_batch_id uuid not null references public.acm_batches(id) on delete restrict,
  original_line_id uuid not null references public.acm_batch_lines(id) on delete restrict,
  transaction_id uuid references public.acm_transactions(id) on delete restrict,
  type text not null check (type in ('eligibility', 'rate_contract', 'refund', 'error', 'other')),
  is_clawback boolean not null default false,
  reason_code text,
  reason text not null check (char_length(reason) between 3 and 4000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  original_net numeric(18,2) not null,
  revised_net numeric(18,2) not null,
  delta_net numeric(18,2) not null,
  delta_gst numeric(18,2) not null,
  delta_total numeric(18,2) not null,
  tax_profile_id uuid references public.acm_tax_profiles(id),
  source_event text unique check (source_event is null or char_length(source_event) <= 200),
  status text not null default 'proposed' check (status in ('proposed', 'internal_review', 'submitted', 'agency_approved', 'agency_disputed', 'rejected', 'returned', 'cancelled', 'applied')),
  authorised_role text,
  authorised_by_name text,
  authorised_at timestamptz,
  agency_decision_by_name text,
  agency_decision_at timestamptz,
  agency_comment text,
  locked_at timestamptz,
  applied_batch_id uuid references public.acm_batches(id) on delete restrict,
  created_by_name text,
  created_at timestamptz not null default clock_timestamp(),
  unique (agency_id, code),
  check (delta_total <> 0)
);
create index if not exists acm_variations_agency_idx on public.acm_variations(agency_id, status);
alter table public.acm_batch_lines drop constraint if exists acm_batch_lines_variation_fk;
alter table public.acm_batch_lines add constraint acm_batch_lines_variation_fk foreign key (variation_id) references public.acm_variations(id) on delete restrict;

create table if not exists public.acm_variation_revisions (
  id uuid primary key default gen_random_uuid(),
  variation_id uuid not null references public.acm_variations(id) on delete restrict,
  version integer not null,
  snapshot jsonb not null,
  reason text,
  actor_name text,
  created_at timestamptz not null default clock_timestamp(),
  unique (variation_id, version)
);

create table if not exists public.acm_recovery_ledgers (
  id uuid primary key default gen_random_uuid(),
  variation_id uuid not null unique references public.acm_variations(id) on delete restrict,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  currency text not null default 'aud' check (currency = 'aud'),
  original_net numeric(18,2) not null check (original_net >= 0),
  original_gst numeric(18,2) not null,
  original_total numeric(18,2) not null check (original_total > 0),
  -- client Q2 (10 Dec): recovery needs the agreement's authority; unclear = pending review (no offset, no repayment posting)
  status text not null default 'open' check (status in ('pending_review', 'open', 'closed')),
  recovery_method text check (recovery_method is null or recovery_method in ('deduction', 'direct_repayment', 'both')),
  clawback_basis text not null default 'proportional' check (clawback_basis in ('full', 'proportional')),
  review_reason text,
  reviewed_by_name text,
  reviewed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz
);
alter table public.acm_batch_lines drop constraint if exists acm_batch_lines_ledger_fk;
alter table public.acm_batch_lines add constraint acm_batch_lines_ledger_fk foreign key (recovery_ledger_id) references public.acm_recovery_ledgers(id) on delete restrict;

create table if not exists public.acm_direct_repayments (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete restrict,
  amount numeric(18,2) not null check (amount > 0),
  currency text not null default 'aud' check (currency = 'aud'),
  bank_reference text not null check (char_length(bank_reference) between 2 and 120),
  received_on date not null,
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'reconciled', 'rejected')),
  recorded_by_name text,
  recorded_at timestamptz not null default clock_timestamp(),
  verified_by_name text,
  verified_at timestamptz,
  unique (agency_id, bank_reference)
);

create table if not exists public.acm_recovery_allocations (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.acm_recovery_ledgers(id) on delete restrict,
  target_batch_id uuid references public.acm_batches(id) on delete restrict,
  repayment_id uuid references public.acm_direct_repayments(id) on delete restrict,
  amount_net numeric(18,2) not null,
  amount_gst numeric(18,2) not null,
  amount_total numeric(18,2) not null check (amount_total > 0),
  status text not null default 'reserved' check (status in ('reserved', 'posted', 'released')),
  posting_key text not null unique,
  created_at timestamptz not null default clock_timestamp(),
  posted_at timestamptz,
  check ((target_batch_id is null) <> (repayment_id is null))
);
create index if not exists acm_recovery_alloc_ledger_idx on public.acm_recovery_allocations(ledger_id) where status <> 'released';

create or replace function public.acm_ledger_outstanding(p_ledger uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select l.original_total - coalesce((select sum(a.amount_total) from public.acm_recovery_allocations a where a.ledger_id = l.id and a.status in ('reserved', 'posted')), 0)
  from public.acm_recovery_ledgers l where l.id = p_ledger;
$$;

create table if not exists public.acm_adjustment_documents (
  id uuid primary key default gen_random_uuid(),
  variation_id uuid not null references public.acm_variations(id) on delete restrict,
  original_invoice_id uuid,
  document_path text not null,
  tax_amount numeric(18,2),
  accountant_verified_by_name text,
  accountant_verified_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

-- ================================================================================================================================ 5. invoices, bank, payments
create table if not exists public.acm_invoices (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  method text not null check (method in ('supplier', 'rcti')),
  supplier_number text not null check (char_length(supplier_number) between 1 and 60),
  issue_date date not null,
  legal_name text not null check (char_length(legal_name) between 1 and 300),
  abn text check (abn is null or abn ~ '^[0-9]{11}$'),
  currency text not null default 'aud' check (currency = 'aud'),
  ex_gst numeric(18,2) not null,
  gst numeric(18,2) not null,
  total numeric(18,2) not null,
  document_path text check (document_path is null or char_length(document_path) <= 500),
  validation_status text not null default 'pending' check (validation_status in ('pending', 'valid', 'mismatch', 'duplicate', 'verified', 'superseded', 'rejected')),
  errors jsonb not null default '[]'::jsonb,
  supersedes_id uuid references public.acm_invoices(id) on delete restrict,
  uploaded_by_profile uuid references public.portal_profiles(id) on delete set null,
  uploaded_by_name text,
  uploaded_at timestamptz not null default clock_timestamp(),
  verified_by_name text,
  verified_at timestamptz
);
create index if not exists acm_invoices_batch_idx on public.acm_invoices(batch_id, uploaded_at desc);
create unique index if not exists acm_invoices_number_uq on public.acm_invoices(agency_id, lower(supplier_number)) where validation_status in ('valid', 'verified', 'pending');

create table if not exists public.acm_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete restrict,
  version integer not null,
  holder_enc bytea not null,
  bsb_enc bytea,
  account_enc bytea,
  swift_enc bytea,
  iban_enc bytea,
  bank_name text check (bank_name is null or char_length(bank_name) <= 200),
  country text not null default 'AU' check (country ~ '^[A-Z]{2}$'),
  currency text not null default 'aud' check (currency ~ '^[a-z]{3}$'),
  last4 text,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected', 'superseded')),
  requested_by_profile uuid references public.portal_profiles(id) on delete set null,
  requested_by_name text,
  requested_at timestamptz not null default clock_timestamp(),
  verified_by uuid,
  verified_by_name text,
  verified_at timestamptz,
  verification_evidence text check (verification_evidence is null or char_length(verification_evidence) <= 2000),
  rejected_reason text,
  unique (agency_id, version)
);
comment on table public.acm_bank_accounts is 'ACM: agency bank details versions, encrypted (hr.bank_encrypt, Vault key). A change stays pending (and blocks payment) until the Accountant verifies it independently.';

create table if not exists public.acm_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.acm_batches(id) on delete restrict,
  bank_account_id uuid not null references public.acm_bank_accounts(id) on delete restrict,
  invoice_id uuid not null references public.acm_invoices(id) on delete restrict,
  method text not null check (method in ('manual_transfer', 'bank_api', 'stripe_payout')),
  amount numeric(18,2) not null,
  currency text not null default 'aud' check (currency = 'aud'),
  idempotency_key text not null unique,
  bank_reference text,
  provider_reference text,
  status text not null default 'initiated' check (status in ('initiated', 'paid', 'reconciled', 'failed', 'reversed', 'uncertain')),
  initiated_by_name text,
  initiated_at timestamptz not null default clock_timestamp(),
  paid_on date,
  settled_at timestamptz,
  failure_reason text,
  updated_at timestamptz not null default clock_timestamp()
);
create unique index if not exists acm_payment_attempts_active_uq on public.acm_payment_attempts(batch_id) where status in ('initiated', 'paid', 'reconciled', 'uncertain');
create unique index if not exists acm_payment_attempts_ref_uq on public.acm_payment_attempts(lower(bank_reference)) where bank_reference is not null and status <> 'failed';

create table if not exists public.acm_payment_evidence (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.acm_payment_attempts(id) on delete restrict,
  evidence_type text not null check (evidence_type in ('receipt', 'screenshot', 'remittance', 'bank_confirmation')),
  document_path text not null check (document_path ~* '\.(pdf|jpg|jpeg|png)$'),
  supersedes_id uuid references public.acm_payment_evidence(id),
  uploaded_by_name text,
  uploaded_at timestamptz not null default clock_timestamp()
);
drop trigger if exists acm_payment_evidence_append_only on public.acm_payment_evidence;
create trigger acm_payment_evidence_append_only before update or delete on public.acm_payment_evidence for each row execute function public.acm_append_only();

create table if not exists public.acm_payment_reconciliations (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null unique references public.acm_payment_attempts(id) on delete restrict,
  settlement_reference text not null,
  settled_amount numeric(18,2) not null,
  settled_on date not null,
  evidence_id uuid not null references public.acm_payment_evidence(id),
  verified_by_name text,
  verified_at timestamptz not null default clock_timestamp(),
  status text not null default 'matched' check (status in ('matched'))
);

-- ================================================================================================================================ 6. building a batch
create or replace function public.acm_line_snapshot(t public.acm_transactions) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('transactionId', t.id, 'transactionCode', t.code, 'studentId', t.student_id,
    'studentName', (select s.full_name from public.enrollment_students s where s.id = t.student_id),
    'studentNumber', (select s.student_number from public.enrollment_students s where s.id = t.student_id),
    'applicationId', t.application_id, 'consultantId', t.consultant_profile_id,
    'consultantName', (select p.full_name from public.portal_profiles p where p.id = t.consultant_profile_id),
    'courseId', t.course_id, 'courseCode', (select c.code from public.cms_courses c where c.id = t.course_id),
    'invoiceId', t.invoice_id, 'invoiceNumber', (select v.invoice_number from public.student_invoices v where v.id = t.invoice_id),
    'instalmentSeq', (select i.seq from public.payment_plan_instalments i where i.id = t.instalment_id),
    'feeCategory', t.component, 'paymentId', t.payment_id, 'paidAt', t.received_at, 'reconciledAt', t.reconciled_at, 'gross', t.gross_basis,
    'rate', t.rate, 'rateVersionId', t.rate_version_id, 'taxProfileId', t.tax_profile_id, 'eligibility', t.eligibility_status, 'reasonCode', t.reason_code,
    'reasonLabel', (select r.label from public.acm_reasons r where r.code = t.reason_code), 'revision', t.current_revision,
    'exGst', t.commission_ex_gst, 'gst', t.gst, 'total', t.total, 'currency', t.currency);
$$;

/** (Re)build a batch's revision from its reservations (and, for a CB, the agency-approved variations and recovery offsets it holds).
 *  The previous revision stays; approvals refer to a revision number, so a new revision invalidates them. */
create or replace function public.acm_batch_build(p_batch uuid, p_reason text) returns public.acm_batch_revisions
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; rv public.acm_batch_revisions; t public.acm_transactions; va public.acm_variations; l public.acm_recovery_ledgers; n integer := 0;
        v_pos numeric(18,2) := 0; v_off numeric(18,2); v_off_net numeric(18,2); v_out numeric(18,2); v_hash text;
begin
  select * into b from public.acm_batches where id = p_batch for update;
  if b.status in ('locked', 'cancelled') then raise exception 'This batch is % and cannot be rebuilt.', b.status using errcode = '42501'; end if;
  insert into public.acm_batch_revisions(batch_id, revision_no, content_hash, reason, created_by_name)
  values (b.id, b.current_revision_no + 1, 'pending', left(p_reason, 2000), public.acm_actor_name()) returning * into rv;
  for t in select x.* from public.acm_transactions x join public.acm_reservations r on r.transaction_id = x.id where r.batch_id = b.id order by x.reconciled_at, x.code loop
    n := n + 1;
    insert into public.acm_batch_lines(revision_id, batch_id, line_no, source_type, transaction_id, transaction_revision_no, snapshot, reason_code, gross_received, rate, ex_gst, gst, total)
    values (rv.id, b.id, n, 'transaction', t.id, t.current_revision, public.acm_line_snapshot(t), t.reason_code, t.gross_basis, t.rate,
            case when b.type = 'CB' then t.commission_ex_gst else 0 end, case when b.type = 'CB' then t.gst else 0 end, case when b.type = 'CB' then t.total else 0 end);
    if b.type = 'CB' then v_pos := v_pos + t.total; end if;
  end loop;
  if b.type = 'CB' then
    -- approved positive variations, applied once (BR-026)
    for va in select * from public.acm_variations where agency_id = b.agency_id and delta_total > 0 and status = 'agency_approved'
              and (applied_batch_id is null or applied_batch_id = b.id) order by locked_at, code loop
      update public.acm_variations set applied_batch_id = b.id where id = va.id;
      n := n + 1;
      insert into public.acm_batch_lines(revision_id, batch_id, line_no, source_type, variation_id, snapshot, reason_code, ex_gst, gst, total)
      values (rv.id, b.id, n, 'variation', va.id, jsonb_build_object('variationCode', va.code, 'type', va.type, 'reason', va.reason, 'originalBatchId', va.original_batch_id,
              'originalNet', va.original_net, 'revisedNet', va.revised_net), va.reason_code, va.delta_net, va.delta_gst, va.delta_total);
      v_pos := v_pos + va.delta_total;
    end loop;
    -- recovery: open negative balances offset what this CB pays, oldest first, never below zero (BR-015 / BR-027)
    update public.acm_recovery_allocations set status = 'released' where target_batch_id = b.id and status = 'reserved';
    for l in select * from public.acm_recovery_ledgers where agency_id = b.agency_id and status = 'open' and recovery_method in ('deduction', 'both') order by created_at loop
      exit when v_pos <= 0;
      v_out := public.acm_ledger_outstanding(l.id);
      continue when v_out <= 0;
      v_off := least(v_out, v_pos);
      v_off_net := case when v_off = v_out then l.original_net - coalesce((select sum(a.amount_net) from public.acm_recovery_allocations a where a.ledger_id = l.id and a.status in ('reserved', 'posted')), 0)
                        else round(v_off * l.original_net / l.original_total, 2) end;
      insert into public.acm_recovery_allocations(ledger_id, target_batch_id, amount_net, amount_gst, amount_total, status, posting_key)
      values (l.id, b.id, v_off_net, v_off - v_off_net, v_off, 'reserved', 'batch:' || b.id || ':rev:' || rv.revision_no || ':ledger:' || l.id);
      n := n + 1;
      insert into public.acm_batch_lines(revision_id, batch_id, line_no, source_type, recovery_ledger_id, snapshot, ex_gst, gst, total)
      values (rv.id, b.id, n, 'recovery', l.id, jsonb_build_object('variationCode', (select code from public.acm_variations where id = l.variation_id), 'outstandingBefore', v_out,
              'outstandingAfter', v_out - v_off), -v_off_net, -(v_off - v_off_net), -v_off);
      v_pos := v_pos - v_off;
    end loop;
  end if;
  select md5(coalesce(string_agg(x.line_no || ':' || x.source_type || ':' || coalesce(x.transaction_id::text, x.variation_id::text, x.recovery_ledger_id::text) || ':'
                || x.ex_gst || ':' || x.gst || ':' || x.total, '|' order by x.line_no), '')) into v_hash from public.acm_batch_lines x where x.revision_id = rv.id;
  -- revision rows are append-only: the totals are written by a fresh insert of the finished revision
  perform set_config('skyline.acm_rev_fill', rv.id::text, true);
  update public.acm_batch_revisions set
    subtotal = coalesce((select sum(ex_gst) from public.acm_batch_lines where revision_id = rv.id and source_type = 'transaction'), 0),
    variation_total = coalesce((select sum(ex_gst) from public.acm_batch_lines where revision_id = rv.id and source_type <> 'transaction'), 0),
    net_total = coalesce((select sum(ex_gst) from public.acm_batch_lines where revision_id = rv.id), 0),
    gst_total = coalesce((select sum(gst) from public.acm_batch_lines where revision_id = rv.id), 0),
    payable_total = coalesce((select sum(total) from public.acm_batch_lines where revision_id = rv.id), 0),
    gross_received = coalesce((select sum(gross_received) from public.acm_batch_lines where revision_id = rv.id), 0),
    line_count = n, content_hash = v_hash
  where id = rv.id returning * into rv;
  perform set_config('skyline.acm_rev_fill', '', true);
  update public.acm_batches set current_revision_no = rv.revision_no, stale = false, stale_reason = null,
    status = case when status in ('submitted', 'disputed') then 'draft' else status end where id = b.id;
  perform public.acm_log('batch_revision', 'acm_batch', b.id::text, b.agency_id, null, to_jsonb(rv), p_reason);
  return rv;
end $$;

-- the revision row is written twice inside acm_batch_build (insert, then its totals); every other change is refused
create or replace function public.acm_revision_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('skyline.acm_rev_fill', true) = old.id::text and old.content_hash = 'pending' then return new; end if;
  raise exception 'Batch revisions are append-only.' using errcode = '42501';
end $$;
drop trigger if exists acm_batch_revisions_append_only on public.acm_batch_revisions;
create trigger acm_batch_revisions_append_only before update or delete on public.acm_batch_revisions for each row execute function public.acm_revision_guard();

/** Generate the agency's draft CB and NCB for the cycle ending on or before p_day (default: the last finished cycle). Reconciled,
 *  unbatched receipts up to the cutoff (carry-forward included) are reserved; a receipt reserved by another draft is skipped (BR-013). */
create or replace function public.acm_batch_generate(p_agency uuid, p_day date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cyc jsonb; s date; e date; v_type text; b public.acm_batches; v_base text; v_seq integer; v_n integer; v_out jsonb := '[]'::jsonb; t record; v_has_var boolean; v_has_rec boolean;
begin
  perform public.acm_require(array['accountant'], 'prepare commission batches');
  if not exists (select 1 from public.agencies where id = p_agency) then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  -- default: the last finished cycle (monthly: cutoff = last calendar day of last month, Melbourne); manual / rolling 30-day: up to yesterday
  cyc := public.acm_cycle(p_agency, coalesce(p_day, case when (public.acm_agency_config(p_agency)).frequency in ('manual', 'rolling_30') then public.course_intake_today() - 1
                                                      else (public.acm_cycle(p_agency, public.course_intake_today())->>'start')::date - 1 end));
  s := (cyc->>'start')::date; e := (cyc->>'end')::date;
  -- re-evaluate held / unbatched items first, so the batch sees current eligibility (AUT-019)
  perform public.acm_reevaluate(p_agency, null, 'Batch preparation');
  foreach v_type in array array['CB', 'NCB'] loop
    select count(*) into v_n from public.acm_transactions x
      where x.agency_id = p_agency and x.processing_status = 'unbatched' and x.eligibility_status = case v_type when 'CB' then 'eligible' else 'ineligible' end
        and (x.reconciled_at at time zone 'Australia/Melbourne')::date <= e and (v_type = 'NCB' or x.total > 0);
    v_has_var := v_type = 'CB' and exists (select 1 from public.acm_variations where agency_id = p_agency and delta_total > 0 and status = 'agency_approved' and applied_batch_id is null);
    v_has_rec := false;
    continue when v_n = 0 and not v_has_var;
    v_base := v_type || '_' || to_char(e, 'Mon') || '_' || to_char(e, 'YYYY');
    perform pg_advisory_xact_lock(hashtext('acm_batch_name:' || p_agency || ':' || v_base));
    select coalesce(max(sequence), 0) + 1 into v_seq from public.acm_batches where agency_id = p_agency and type = v_type and name_base = v_base;
    insert into public.acm_batches(code, agency_id, type, period_start, period_end, name_base, sequence, display_name, currency, agreement_id, created_by_name)
    values ('ACMB-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 12)), p_agency, v_type, s, e, v_base, v_seq,
            v_base || case when v_seq > 1 then '_' || lpad(v_seq::text, 2, '0') else '' end, 'aud', (public.acm_current_agreement(p_agency)).id, public.acm_actor_name())
    returning * into b;
    -- reserve (rows locked: a concurrent draft waits, then finds them reserved and skips them)
    for t in select x.id from public.acm_transactions x
             where x.agency_id = p_agency and x.processing_status = 'unbatched' and x.eligibility_status = case v_type when 'CB' then 'eligible' else 'ineligible' end
               and (x.reconciled_at at time zone 'Australia/Melbourne')::date <= e and (v_type = 'NCB' or x.total > 0)
             order by x.reconciled_at for update skip locked loop
      insert into public.acm_reservations(transaction_id, batch_id) values (t.id, b.id) on conflict (transaction_id) do nothing;
      if found then update public.acm_transactions set processing_status = 'reserved', updated_at = clock_timestamp() where id = t.id and processing_status = 'unbatched'; end if;
    end loop;
    if not exists (select 1 from public.acm_reservations where batch_id = b.id) and not v_has_var then
      update public.acm_batches set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'Nothing left to reserve (another draft holds these receipts)' where id = b.id;
      v_out := v_out || jsonb_build_object('id', b.id, 'displayName', b.display_name, 'type', v_type, 'status', 'cancelled', 'reason', 'nothing to reserve');
      continue;
    end if;
    perform public.acm_batch_build(b.id, 'Generated for ' || to_char(s, 'DD/MM/YYYY') || ' - ' || to_char(e, 'DD/MM/YYYY'));
    perform public.acm_log('batch_generated', 'acm_batch', b.id::text, p_agency, null, jsonb_build_object('displayName', b.display_name, 'type', v_type, 'periodStart', s, 'periodEnd', e), null);
    v_out := v_out || jsonb_build_object('id', b.id, 'displayName', b.display_name, 'type', v_type, 'status', 'draft');
  end loop;
  return jsonb_build_object('periodStart', s, 'periodEnd', e, 'batches', v_out);
end $$;

/** A reserved transaction changed (refund, eligibility, regulatory): its draft loses any approval and waits for the Accountant (BR-024). */
create or replace function public.acm_batch_mark_stale(p_transaction uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches;
begin
  select x.* into b from public.acm_batches x join public.acm_reservations r on r.batch_id = x.id where r.transaction_id = p_transaction;
  if b.id is null or b.status in ('locked', 'cancelled') then return; end if;
  update public.acm_batches set stale = true, stale_reason = left(p_reason, 500), status = 'draft' where id = b.id;
  perform public.acm_notify_cancel('acm_batch', b.id::text, 'acm_batch_reminder%');
  perform public.acm_notify('acm_batch_stale', b.agency_id, 'accountant', 'acm_batch', b.id::text, 'Commission batch needs recalculation: ' || b.display_name,
    format(E'%s changed after it was prepared (%s). Any agency approval was reset. Recalculate the draft, then send it again.', b.display_name, p_reason),
    'acm_batch_stale:' || b.id || ':' || b.current_revision_no, '/admin/finance/commissions?open=' || b.id);
  perform public.acm_log('batch_stale', 'acm_batch', b.id::text, b.agency_id, null, jsonb_build_object('reason', p_reason), p_reason);
end $$;

/** The Accountant recalculates a draft: optionally takes some receipts out (released for a later cycle) and adds newly eligible ones
 *  up to the cutoff; a new revision follows and any earlier approval no longer counts. */
create or replace function public.acm_batch_revise(p_batch uuid, p_remove uuid[], p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; t record; rv public.acm_batch_revisions;
begin
  perform public.acm_require(array['accountant'], 'revise commission batches');
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  if b.status not in ('draft', 'submitted', 'disputed') then raise exception 'Only a draft, submitted or disputed batch can be revised.' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason for the revision.' using errcode = '22023'; end if;
  perform public.acm_reevaluate(b.agency_id, null, 'Batch revision');
  if p_remove is not null then
    delete from public.acm_reservations where batch_id = b.id and transaction_id = any(p_remove);
    update public.acm_transactions set processing_status = 'unbatched', updated_at = clock_timestamp() where id = any(p_remove) and processing_status = 'reserved';
  end if;
  -- reserved receipts that no longer fit the batch type go back to the pool
  for t in select r.transaction_id from public.acm_reservations r join public.acm_transactions x on x.id = r.transaction_id
           where r.batch_id = b.id and (x.eligibility_status <> case b.type when 'CB' then 'eligible' else 'ineligible' end or (b.type = 'CB' and x.total <= 0)) loop
    delete from public.acm_reservations where transaction_id = t.transaction_id;
    update public.acm_transactions set processing_status = 'unbatched' where id = t.transaction_id;
  end loop;
  for t in select x.id from public.acm_transactions x
           where x.agency_id = b.agency_id and x.processing_status = 'unbatched' and x.eligibility_status = case b.type when 'CB' then 'eligible' else 'ineligible' end
             and (x.reconciled_at at time zone 'Australia/Melbourne')::date <= b.period_end and (b.type = 'NCB' or x.total > 0) and not (x.id = any(coalesce(p_remove, '{}')))
           for update skip locked loop
    insert into public.acm_reservations(transaction_id, batch_id) values (t.id, b.id) on conflict (transaction_id) do nothing;
    if found then update public.acm_transactions set processing_status = 'reserved' where id = t.id; end if;
  end loop;
  rv := public.acm_batch_build(b.id, p_reason);
  update public.acm_discrepancies set status = 'resolved', resolution = coalesce(resolution, 'Revised: ' || left(p_reason, 500)), resolved_by_name = public.acm_actor_name(), resolved_at = clock_timestamp()
  where batch_id = b.id and status = 'open';
  return jsonb_build_object('id', b.id, 'revisionNo', rv.revision_no, 'payable', rv.payable_total);
end $$;

create or replace function public.acm_batch_submit(p_batch uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; rv public.acm_batch_revisions;
begin
  perform public.acm_require(array['accountant'], 'submit commission batches');
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  if b.status <> 'draft' then raise exception 'Only a draft batch can be sent to the agency (this one is %).', b.status using errcode = '42501'; end if;
  if b.stale then raise exception 'This draft changed after it was prepared (%). Recalculate it first.', coalesce(b.stale_reason, 'a receipt changed') using errcode = '23514'; end if;
  select * into rv from public.acm_batch_revisions where batch_id = b.id and revision_no = b.current_revision_no;
  if rv.payable_total < 0 then raise exception 'A batch never pays a negative amount: the balance stays in the recovery ledger.' using errcode = '23514'; end if;
  update public.acm_batches set status = 'submitted', submitted_at = clock_timestamp(), submitted_by_name = public.acm_actor_name() where id = b.id returning * into b;
  perform public.acm_notify_cancel('acm_batch', b.id::text, 'acm_batch_%');
  perform public.acm_notify('acm_batch_submitted', b.agency_id, 'agency_finance', 'acm_batch', b.id::text, 'Commission statement ready for review: ' || b.display_name,
    format(E'SLIT has sent %s (%s, %s to %s) for your review. Total %s %s.\n\nReview, approve or raise a discrepancy in the Agency Portal (Commissions).',
      b.display_name, case b.type when 'CB' then 'commission batch' else 'non-commission statement' end, to_char(b.period_start, 'DD/MM/YYYY'), to_char(b.period_end, 'DD/MM/YYYY'),
      upper(b.currency), to_char(rv.payable_total, 'FM999,999,990.00')),
    'acm_batch_submitted:' || b.id || ':' || b.current_revision_no, '/agency/commissions?open=' || b.id);
  perform public.acm_log('batch_submitted', 'acm_batch', b.id::text, b.agency_id, null, jsonb_build_object('revisionNo', b.current_revision_no, 'payable', rv.payable_total), null);
  return jsonb_build_object('id', b.id, 'status', b.status, 'revisionNo', b.current_revision_no);
end $$;

create or replace function public.acm_batch_cancel(p_batch uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches;
begin
  perform public.acm_require(array['accountant'], 'cancel commission drafts');
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  if b.status not in ('draft', 'submitted', 'disputed') then raise exception 'Only a draft can be cancelled; a locked batch is final.' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  update public.acm_transactions set processing_status = 'unbatched', updated_at = clock_timestamp() where id in (select transaction_id from public.acm_reservations where batch_id = b.id);
  delete from public.acm_reservations where batch_id = b.id;
  update public.acm_recovery_allocations set status = 'released' where target_batch_id = b.id and status = 'reserved';
  update public.acm_variations set applied_batch_id = null where applied_batch_id = b.id and status = 'agency_approved';
  update public.acm_batches set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = left(p_reason, 1000) where id = b.id;
  perform public.acm_notify_cancel('acm_batch', b.id::text, 'acm_batch_%');
  perform public.acm_log('batch_cancelled', 'acm_batch', b.id::text, b.agency_id, null, null, p_reason);
  return jsonb_build_object('id', b.id, 'status', 'cancelled');
end $$;

/** BR-016 / BR-017: the first valid agency approval of the CURRENT revision revalidates and locks in one transaction; a stale or
 *  failing draft is not locked (it returns to the Accountant); a second approval of a locked batch changes nothing. */
create or replace function public.acm_batch_approve(p_batch uuid, p_revision integer, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; rv public.acm_batch_revisions; v_role text; l public.acm_batch_lines; t public.acm_transactions; d jsonb; errs jsonb := '[]'::jsonb; v_sum numeric(18,2);
begin
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  v_role := public.acm_require_agency_finance(b.agency_id, 'approve commission batches');
  if b.status = 'locked' then
    insert into public.acm_batch_approvals(batch_id, revision_no, actor_profile_id, actor_name, actor_role, decision, comment)
    values (b.id, p_revision, public.acm_my_profile(), public.acm_actor_name(), v_role, 'already_locked', p_comment);
    return jsonb_build_object('id', b.id, 'locked', true, 'already', true, 'revisionNo', b.current_revision_no);
  end if;
  if b.status <> 'submitted' then raise exception 'This batch is not waiting for your approval (it is %).', b.status using errcode = '42501'; end if;
  if p_revision is distinct from b.current_revision_no or b.stale then
    insert into public.acm_batch_approvals(batch_id, revision_no, actor_profile_id, actor_name, actor_role, decision, comment)
    values (b.id, p_revision, public.acm_my_profile(), public.acm_actor_name(), v_role, 'stale', p_comment);
    raise exception 'This version of the statement was replaced. Review the current version (%), then approve it.', b.current_revision_no using errcode = '40001', hint = 'stale_revision';
  end if;
  select * into rv from public.acm_batch_revisions where batch_id = b.id and revision_no = b.current_revision_no;
  -- revalidate every line against the current state (regulatory, agreement, rate / tax versions, reconciliation, reservation, totals)
  for l in select * from public.acm_batch_lines where revision_id = rv.id order by line_no loop
    if l.source_type = 'transaction' then
      select * into t from public.acm_transactions where id = l.transaction_id for update;
      if t.current_revision <> l.transaction_revision_no then errs := errs || jsonb_build_object('line', l.line_no, 'error', 'The receipt was recalculated after this version'); continue; end if;
      if not exists (select 1 from public.acm_reservations r where r.transaction_id = t.id and r.batch_id = b.id) then
        errs := errs || jsonb_build_object('line', l.line_no, 'error', 'The receipt is no longer reserved for this batch'); continue; end if;
      if exists (select 1 from public.acm_final_links f where f.transaction_id = t.id) then errs := errs || jsonb_build_object('line', l.line_no, 'error', 'Already in a final batch'); continue; end if;
      if not exists (select 1 from public.payments p where p.id = t.payment_id and p.reconciled_at is not null) then
        errs := errs || jsonb_build_object('line', l.line_no, 'error', 'The receipt is no longer reconciled'); continue; end if;
      d := public.acm_decide(t.agency_id, t.course_id, t.enrolment_id, t.instalment_id, t.component, t.gross_basis, (coalesce(t.received_at, t.reconciled_at) at time zone 'Australia/Melbourne')::date);
      if d->>'status' <> t.eligibility_status or (d->>'status' = 'eligible' and (d->'calc'->>'total')::numeric <> l.total) or (b.type = 'NCB' and d->>'status' <> 'ineligible')
         or (d->>'status' = 'ineligible' and coalesce(d->>'reason', '') <> coalesce(l.reason_code, '')) then
        errs := errs || jsonb_build_object('line', l.line_no, 'error', 'Eligibility, rate, tax or regulatory status changed: ' || coalesce(d->>'hold', d->>'reason', d->>'status'));
      end if;
    elsif l.source_type = 'variation' then
      if not exists (select 1 from public.acm_variations v where v.id = l.variation_id and v.status = 'agency_approved' and v.applied_batch_id = b.id) then
        errs := errs || jsonb_build_object('line', l.line_no, 'error', 'The variation is no longer available for this batch'); end if;
    end if;
  end loop;
  select coalesce(sum(total), 0) into v_sum from public.acm_batch_lines where revision_id = rv.id;
  if v_sum <> rv.payable_total or rv.payable_total < 0 then errs := errs || jsonb_build_object('line', null, 'error', 'Totals do not add up'); end if;
  if jsonb_array_length(errs) > 0 then
    insert into public.acm_batch_approvals(batch_id, revision_no, actor_profile_id, actor_name, actor_role, decision, comment, validation_result)
    values (b.id, rv.revision_no, public.acm_my_profile(), public.acm_actor_name(), v_role, 'failed_validation', p_comment, errs);
    update public.acm_batches set status = 'draft', stale = true, stale_reason = 'Approval validation failed' where id = b.id;
    perform public.acm_notify('acm_batch_validation_failed', b.agency_id, 'accountant', 'acm_batch', b.id::text, 'Commission batch failed validation: ' || b.display_name,
      'The agency approved ' || b.display_name || ' but it failed validation and was not locked. Recalculate it and send it again.', 'acm_batch_failed:' || b.id || ':' || rv.revision_no,
      '/admin/finance/commissions?open=' || b.id);
    perform public.acm_log('batch_validation_failed', 'acm_batch', b.id::text, b.agency_id, null, errs, null);
    return jsonb_build_object('id', b.id, 'locked', false, 'errors', errs);
  end if;
  -- lock: final links (one per original transaction), transactions final, variations applied, recovery posted
  insert into public.acm_final_links(transaction_id, batch_id, line_id)
  select l2.transaction_id, b.id, l2.id from public.acm_batch_lines l2 where l2.revision_id = rv.id and l2.source_type = 'transaction';
  update public.acm_transactions set processing_status = 'final', updated_at = clock_timestamp() where id in (select transaction_id from public.acm_reservations where batch_id = b.id);
  delete from public.acm_reservations where batch_id = b.id;
  update public.acm_variations set status = 'applied' where id in (select variation_id from public.acm_batch_lines where revision_id = rv.id and source_type = 'variation');
  update public.acm_recovery_allocations set status = 'posted', posted_at = clock_timestamp() where target_batch_id = b.id and status = 'reserved' and posting_key like 'batch:' || b.id || ':rev:' || rv.revision_no || ':%';
  update public.acm_recovery_allocations set status = 'released' where target_batch_id = b.id and status = 'reserved';
  update public.acm_recovery_ledgers set status = 'closed', closed_at = clock_timestamp() where agency_id = b.agency_id and status = 'open' and public.acm_ledger_outstanding(id) <= 0;
  insert into public.acm_batch_approvals(batch_id, revision_no, actor_profile_id, actor_name, actor_role, decision, comment, validation_result)
  values (b.id, rv.revision_no, public.acm_my_profile(), public.acm_actor_name(), v_role, 'approved', p_comment, '[]'::jsonb);
  update public.acm_batches set status = 'locked', locked_at = clock_timestamp(), locked_by_name = public.acm_actor_name(), locked_by_role = v_role,
    payment_status = case when b.type = 'NCB' or rv.payable_total = 0 then 'closed' else 'awaiting_invoice' end,
    due_date = null::date
  where id = b.id returning * into b;
  perform public.acm_notify_cancel('acm_batch', b.id::text, 'acm_batch_%');
  perform public.acm_notify('acm_batch_locked', b.agency_id, 'accountant', 'acm_batch', b.id::text, 'Commission batch approved and locked: ' || b.display_name,
    format('%s was approved by the agency (%s) and is locked. Payable %s %s.', b.display_name, public.acm_actor_name(), upper(b.currency), to_char(rv.payable_total, 'FM999,999,990.00')),
    'acm_batch_locked:' || b.id, '/admin/finance/commissions?open=' || b.id);
  if b.type = 'CB' and rv.payable_total > 0 then
    perform public.acm_notify('acm_invoice_requested', b.agency_id, 'agency_finance', 'acm_batch', b.id::text, 'Please send your invoice: ' || b.display_name,
      format(E'%s is locked. Upload your tax invoice for exactly %s %s (net %s, GST %s) in the Agency Portal (Commissions).', b.display_name, upper(b.currency),
        to_char(rv.payable_total, 'FM999,999,990.00'), to_char(rv.net_total, 'FM999,999,990.00'), to_char(rv.gst_total, 'FM999,999,990.00')),
      'acm_invoice_requested:' || b.id, '/agency/commissions?open=' || b.id);
  end if;
  perform public.acm_log('batch_locked', 'acm_batch', b.id::text, b.agency_id, null, jsonb_build_object('revisionNo', rv.revision_no, 'payable', rv.payable_total, 'hash', rv.content_hash), p_comment);
  return jsonb_build_object('id', b.id, 'locked', true, 'revisionNo', rv.revision_no, 'payable', rv.payable_total, 'paymentStatus', b.payment_status);
end $$;

create or replace function public.acm_batch_dispute(p_batch uuid, p_revision integer, p_line uuid, p_reason text, p_evidence text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; v_role text; v_code text; v_id uuid;
begin
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  v_role := public.acm_require_agency_finance(b.agency_id, 'raise a discrepancy');
  if b.status not in ('submitted', 'disputed') then raise exception 'Only a statement waiting for your review can be disputed.' using errcode = '42501'; end if;
  if p_revision is distinct from b.current_revision_no then raise exception 'This version was replaced. Review the current version.' using errcode = '40001', hint = 'stale_revision'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Describe the discrepancy.' using errcode = '22023'; end if;
  if p_line is not null and not exists (select 1 from public.acm_batch_lines l join public.acm_batch_revisions r on r.id = l.revision_id
                                          where l.id = p_line and r.batch_id = b.id and r.revision_no = b.current_revision_no) then
    raise exception 'That line is not in the current version.' using errcode = '22023';
  end if;
  v_code := 'DISC-' || to_char(now() at time zone 'Australia/Melbourne', 'YYYYMMDD') || '-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 6));
  insert into public.acm_discrepancies(code, batch_id, revision_no, line_id, raised_by_profile, raised_by_name, reason, evidence)
  values (v_code, b.id, b.current_revision_no, p_line, public.acm_my_profile(), public.acm_actor_name(), left(btrim(p_reason), 4000), p_evidence) returning id into v_id;
  insert into public.acm_batch_approvals(batch_id, revision_no, actor_profile_id, actor_name, actor_role, decision, comment)
  values (b.id, b.current_revision_no, public.acm_my_profile(), public.acm_actor_name(), v_role, 'disputed', left(p_reason, 2000));
  update public.acm_batches set status = 'disputed' where id = b.id;
  perform public.acm_notify_cancel('acm_batch', b.id::text, 'acm_batch_reminder%');
  perform public.acm_notify('acm_batch_disputed', b.agency_id, 'accountant', 'acm_discrepancy', v_id::text, 'Discrepancy raised on ' || b.display_name || ' (' || v_code || ')',
    format(E'%s raised a discrepancy on %s:\n\n%s', public.acm_actor_name(), b.display_name, left(p_reason, 2000)), 'acm_discrepancy:' || v_id, '/admin/finance/commissions?open=' || b.id);
  perform public.acm_log('batch_disputed', 'acm_batch', b.id::text, b.agency_id, null, jsonb_build_object('code', v_code, 'line', p_line), p_reason);
  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;

create or replace function public.acm_discrepancy_decide(p_id uuid, p_outcome text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.acm_discrepancies; b public.acm_batches;
begin
  perform public.acm_require(array['accountant'], 'resolve discrepancies');
  select * into d from public.acm_discrepancies where id = p_id for update;
  if d.id is null then raise exception 'Discrepancy not found.' using errcode = 'P0002'; end if;
  if p_outcome not in ('resolved', 'rejected', 'escalated') then raise exception 'Resolve, reject or escalate.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  update public.acm_discrepancies set status = p_outcome, resolution = left(p_note, 2000), resolved_by_name = public.acm_actor_name(), resolved_at = clock_timestamp() where id = d.id;
  select * into b from public.acm_batches where id = d.batch_id;
  if p_outcome = 'rejected' and b.status = 'disputed' and not exists (select 1 from public.acm_discrepancies x where x.batch_id = b.id and x.status = 'open' and x.id <> d.id) then
    update public.acm_batches set status = 'submitted' where id = b.id;
  end if;
  if p_outcome = 'escalated' then
    perform public.acm_notify('acm_discrepancy_escalated', b.agency_id, 'rto_manager', 'acm_discrepancy', d.id::text, 'Commission discrepancy escalated: ' || d.code,
      format(E'%s on %s was escalated by the Accountant:\n\n%s', d.code, b.display_name, p_note), 'acm_discrepancy_escalated:' || d.id, '/admin/finance/commissions?open=' || b.id);
  end if;
  perform public.acm_notify('acm_discrepancy_answer', b.agency_id, 'agency_finance', 'acm_discrepancy', d.id::text, 'Your discrepancy ' || d.code || ' was ' || p_outcome,
    format(E'SLIT %s discrepancy %s on %s:\n\n%s', p_outcome, d.code, b.display_name, p_note), 'acm_discrepancy_answer:' || d.id || ':' || p_outcome, '/agency/commissions?open=' || b.id);
  perform public.acm_log('discrepancy_' || p_outcome, 'acm_discrepancy', d.id::text, b.agency_id, null, null, p_note);
  return jsonb_build_object('id', d.id, 'status', p_outcome);
end $$;

-- ================================================================================================================================ 7. invoices and RCTI
/** BR-019: the agency's tax invoice must match the locked batch exactly (net, GST, total, currency), name the agency, carry its ABN
 *  where it has one, and use a number not used before. A mismatch holds the batch and asks for a corrected invoice. */
create or replace function public.acm_invoice_upload(p_batch uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; rv public.acm_batch_revisions; c public.acm_agency_configs; s public.acm_settings; tx public.acm_tax_profiles; inv public.acm_invoices;
        errs jsonb := '[]'::jsonb; v_status text; v_num text := btrim(coalesce(p_data->>'number', '')); v_abn text := nullif(regexp_replace(coalesce(p_data->>'abn', ''), '\D', '', 'g'), '');
        v_agency_abn text; v_hold uuid;
begin
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  perform public.acm_require_agency_finance(b.agency_id, 'upload commission invoices');
  if b.type <> 'CB' or b.status <> 'locked' then raise exception 'An invoice is uploaded against a locked commission batch only.' using errcode = '42501'; end if;
  if b.payment_status in ('initiated', 'paid', 'reconciled', 'closed') then raise exception 'This batch is already being paid.' using errcode = '42501'; end if;
  if exists (select 1 from public.acm_invoices x where x.batch_id = b.id and x.validation_status = 'verified' and lower(x.supplier_number) <> lower(btrim(coalesce(p_data->>'number', '')))) then
    raise exception 'SLIT already verified an invoice for this batch. Contact SLIT (Commissions thread) if it must be replaced.' using errcode = '42501';
  end if;
  c := public.acm_agency_config(b.agency_id); s := public.acm_current_settings();
  if s.rcti_enabled and c.rcti_enabled and c.invoice_method = 'rcti' then
    raise exception 'SLIT issues a recipient-created tax invoice (RCTI) for this agency: do not send a supplier invoice for the same supply.' using errcode = '42501';
  end if;
  if v_num = '' or nullif(btrim(coalesce(p_data->>'legalName', '')), '') is null or nullif(p_data->>'issueDate', '') is null or nullif(p_data->>'documentPath', '') is null then
    raise exception 'Enter the invoice number, issue date and legal name, and attach the invoice.' using errcode = '22023';
  end if;
  select * into rv from public.acm_batch_revisions where batch_id = b.id and revision_no = b.current_revision_no;
  tx := public.acm_tax_for(b.agency_id, b.period_end);
  v_agency_abn := coalesce(tx.abn, nullif(regexp_replace(coalesce((select registration_number from public.agencies where id = b.agency_id), ''), '\D', '', 'g'), ''));
  if round((p_data->>'total')::numeric, 2) <> rv.payable_total then errs := errs || jsonb_build_object('field', 'total', 'error', format('Total %s does not match the locked batch total %s.', p_data->>'total', rv.payable_total)); end if;
  if round(coalesce((p_data->>'gst')::numeric, 0), 2) <> rv.gst_total then errs := errs || jsonb_build_object('field', 'gst', 'error', format('GST %s does not match the locked batch GST %s.', coalesce(p_data->>'gst', '0'), rv.gst_total)); end if;
  if round(coalesce((p_data->>'exGst')::numeric, (p_data->>'total')::numeric - coalesce((p_data->>'gst')::numeric, 0)), 2) <> rv.net_total then
    errs := errs || jsonb_build_object('field', 'exGst', 'error', format('Amount before GST does not match the locked batch (%s).', rv.net_total)); end if;
  if lower(coalesce(p_data->>'currency', b.currency)) <> b.currency then errs := errs || jsonb_build_object('field', 'currency', 'error', 'Currency must be ' || upper(b.currency) || '.'); end if;
  if v_agency_abn is not null and coalesce(v_abn, '') <> v_agency_abn then errs := errs || jsonb_build_object('field', 'abn', 'error', 'The ABN must be the agency''s ABN on record.'); end if;
  if exists (select 1 from public.acm_invoices x where x.agency_id = b.agency_id and lower(x.supplier_number) = lower(v_num) and x.validation_status in ('valid', 'verified', 'pending', 'mismatch')) then
    errs := errs || jsonb_build_object('field', 'number', 'error', 'This invoice number was already used. Each invoice needs a new number.');
    v_status := 'duplicate';
  end if;
  v_status := coalesce(v_status, case when jsonb_array_length(errs) > 0 then 'mismatch' else 'valid' end);
  if v_status <> 'duplicate' then update public.acm_invoices set validation_status = 'superseded' where batch_id = b.id and validation_status in ('valid', 'mismatch', 'pending'); end if;
  insert into public.acm_invoices(batch_id, agency_id, method, supplier_number, issue_date, legal_name, abn, currency, ex_gst, gst, total, document_path, validation_status, errors,
    supersedes_id, uploaded_by_profile, uploaded_by_name)
  values (b.id, b.agency_id, 'supplier', v_num, (p_data->>'issueDate')::date, btrim(p_data->>'legalName'), v_abn, b.currency,
    round(coalesce((p_data->>'exGst')::numeric, (p_data->>'total')::numeric - coalesce((p_data->>'gst')::numeric, 0)), 2), round(coalesce((p_data->>'gst')::numeric, 0), 2),
    round((p_data->>'total')::numeric, 2), p_data->>'documentPath', case when v_status = 'duplicate' then 'duplicate' else v_status end, errs,
    (select id from public.acm_invoices where batch_id = b.id and validation_status = 'superseded' order by uploaded_at desc limit 1), public.acm_my_profile(), public.acm_actor_name())
  returning * into inv;
  if v_status = 'duplicate' and exists (select 1 from public.acm_invoices x where x.batch_id = b.id and x.validation_status in ('valid', 'verified')) then
    -- flagged only: the batch keeps its valid invoice
    perform public.acm_notify('acm_invoice_duplicate', b.agency_id, 'accountant', 'acm_invoice', inv.id::text, 'Duplicate invoice flagged: ' || b.display_name,
      format('Invoice number %s was uploaded again for %s and was flagged as a duplicate. The batch keeps its current invoice.', v_num, b.display_name), 'acm_invoice_duplicate:' || inv.id,
      '/admin/finance/commissions?open=' || b.id);
  elsif v_status in ('mismatch', 'duplicate') then
    if not exists (select 1 from public.acm_holds h where h.batch_id = b.id and h.released_at is null and h.system_kind = 'invoice_mismatch') then
      insert into public.acm_holds(batch_id, reason, system_kind, applied_by_name, applied_role) values (b.id, 'Invoice does not match the locked batch: corrected invoice requested', 'invoice_mismatch', 'System', 'system')
      returning id into v_hold;
    end if;
    update public.acm_batches set payment_status = 'invoice_mismatch' where id = b.id;
    perform public.acm_notify('acm_invoice_mismatch', b.agency_id, 'agency_finance', 'acm_invoice', inv.id::text, 'Invoice not accepted: ' || b.display_name,
      format(E'Your invoice %s for %s does not match the locked batch and cannot be paid:\n\n%s\n\nPlease upload a corrected invoice for exactly %s %s.', v_num, b.display_name,
        (select string_agg('- ' || (e->>'error'), E'\n') from jsonb_array_elements(errs) e), upper(b.currency), to_char(rv.payable_total, 'FM999,999,990.00')),
      'acm_invoice_mismatch:' || inv.id, '/agency/commissions?open=' || b.id);
  else
    update public.acm_holds set released_at = clock_timestamp(), released_by_name = 'System', released_role = 'system', resolution = 'Corrected invoice ' || v_num || ' received'
    where batch_id = b.id and released_at is null and system_kind = 'invoice_mismatch';
    -- client Q3: due = received date of the valid invoice + the agreement's term (default 30 calendar days, Business Rule)
    update public.acm_batches set payment_status = 'invoice_received',
      due_date = (inv.uploaded_at at time zone 'Australia/Melbourne')::date + public.acm_payment_terms(b.agency_id) where id = b.id;
    perform public.acm_notify('acm_invoice_received', b.agency_id, 'accountant', 'acm_invoice', inv.id::text, 'Agency invoice received: ' || b.display_name,
      format('Invoice %s (%s %s) was uploaded for %s and matches the locked batch. Verify it to make the batch ready for payment.', v_num, upper(b.currency), to_char(rv.payable_total, 'FM999,999,990.00'), b.display_name),
      'acm_invoice_received:' || inv.id, '/admin/finance/commissions?open=' || b.id);
  end if;
  perform public.acm_log('invoice_uploaded', 'acm_invoice', inv.id::text, b.agency_id, null, to_jsonb(inv) - 'document_path', null);
  return jsonb_build_object('id', inv.id, 'status', inv.validation_status, 'errors', errs);
end $$;

create or replace function public.acm_invoice_verify(p_invoice uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv public.acm_invoices; b public.acm_batches;
begin
  perform public.acm_require(array['accountant'], 'verify agency invoices');
  select * into inv from public.acm_invoices where id = p_invoice for update;
  if inv.id is null then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  if inv.validation_status <> 'valid' then raise exception 'Only a matching invoice can be verified (this one is %).', inv.validation_status using errcode = '23514'; end if;
  update public.acm_invoices set validation_status = 'verified', verified_by_name = public.acm_actor_name(), verified_at = clock_timestamp() where id = inv.id;
  select * into b from public.acm_batches where id = inv.batch_id;
  update public.acm_batches set payment_status = 'ready', due_date = coalesce(due_date, (inv.uploaded_at at time zone 'Australia/Melbourne')::date + public.acm_payment_terms(b.agency_id))
  where id = b.id and payment_status in ('invoice_received', 'awaiting_invoice');
  perform public.acm_log('invoice_verified', 'acm_invoice', inv.id::text, inv.agency_id, null, null, p_note);
  return jsonb_build_object('id', inv.id, 'status', 'verified');
end $$;

/** RCTI (BR-020): only when the CEO has switched RCTI on globally AND for this agency after the Accountant verified eligibility. */
create or replace function public.acm_rcti_issue(p_batch uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; rv public.acm_batch_revisions; c public.acm_agency_configs; s public.acm_settings; tx public.acm_tax_profiles; v_id uuid;
begin
  perform public.acm_require(array['accountant'], 'issue recipient-created tax invoices');
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  s := public.acm_current_settings(); c := public.acm_agency_config(b.agency_id);
  if not s.rcti_enabled then raise exception 'RCTI is switched off for SLIT. The agency sends its own invoice.' using errcode = '42501', hint = 'rcti_off'; end if;
  if not (c.rcti_enabled and c.invoice_method = 'rcti') then raise exception 'RCTI is not switched on for this agency. The agency sends its own invoice.' using errcode = '42501', hint = 'rcti_agency_off'; end if;
  if b.type <> 'CB' or b.status <> 'locked' then raise exception 'An RCTI is issued for a locked commission batch only.' using errcode = '42501'; end if;
  if exists (select 1 from public.acm_invoices x where x.batch_id = b.id and x.validation_status in ('valid', 'verified', 'pending')) then
    raise exception 'This batch already has an invoice. There is never a second invoice for the same supply.' using errcode = '23505';
  end if;
  select * into rv from public.acm_batch_revisions where batch_id = b.id and revision_no = b.current_revision_no;
  tx := public.acm_tax_for(b.agency_id, b.period_end);
  insert into public.acm_invoices(batch_id, agency_id, method, supplier_number, issue_date, legal_name, abn, currency, ex_gst, gst, total, validation_status, verified_by_name, verified_at, uploaded_by_name)
  values (b.id, b.agency_id, 'rcti', 'RCTI-' || b.code, public.course_intake_today(), (select name from public.agencies where id = b.agency_id), tx.abn, b.currency, rv.net_total, rv.gst_total,
          rv.payable_total, 'verified', public.acm_actor_name(), clock_timestamp(), public.acm_actor_name())
  returning id into v_id;
  update public.acm_batches set payment_status = 'ready', due_date = coalesce(due_date, public.course_intake_today() + public.acm_payment_terms(b.agency_id)) where id = b.id;
  perform public.acm_log('rcti_issued', 'acm_invoice', v_id::text, b.agency_id, null, null, null);
  return jsonb_build_object('id', v_id, 'number', 'RCTI-' || b.code);
end $$;

-- ================================================================================================================================ 8. bank details
create or replace function public.acm_bank_request(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ver integer; v_id uuid; v_acc text := regexp_replace(coalesce(p_data->>'accountNumber', ''), '\s', '', 'g'); v_iban text := upper(regexp_replace(coalesce(p_data->>'iban', ''), '\s', '', 'g'));
        v_bsb text := regexp_replace(coalesce(p_data->>'bsb', ''), '\D', '', 'g'); v_country text := upper(coalesce(nullif(p_data->>'country', ''), 'AU'));
begin
  perform public.acm_require_agency_finance(p_agency, 'change bank details');
  if nullif(btrim(coalesce(p_data->>'holder', '')), '') is null then raise exception 'Enter the account holder name.' using errcode = '22023'; end if;
  if v_country = 'AU' and (v_bsb !~ '^[0-9]{6}$' or v_acc !~ '^[0-9]{5,10}$') then raise exception 'Enter a 6-digit BSB and a 5 to 10 digit account number.' using errcode = '22023'; end if;
  if v_country <> 'AU' and v_iban = '' and nullif(p_data->>'swift', '') is null then raise exception 'Enter the SWIFT / BIC and IBAN or account number.' using errcode = '22023'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_bank_accounts where agency_id = p_agency;
  insert into public.acm_bank_accounts(agency_id, version, holder_enc, bsb_enc, account_enc, swift_enc, iban_enc, bank_name, country, currency, last4, requested_by_profile, requested_by_name)
  values (p_agency, v_ver, hr.bank_encrypt(btrim(p_data->>'holder')), case when v_bsb <> '' then hr.bank_encrypt(v_bsb) end, case when v_acc <> '' then hr.bank_encrypt(v_acc) end,
          case when nullif(p_data->>'swift', '') is not null then hr.bank_encrypt(upper(btrim(p_data->>'swift'))) end, case when v_iban <> '' then hr.bank_encrypt(v_iban) end,
          nullif(btrim(coalesce(p_data->>'bankName', '')), ''), v_country, lower(coalesce(nullif(p_data->>'currency', ''), 'aud')), right(coalesce(nullif(v_acc, ''), v_iban), 4),
          public.acm_my_profile(), public.acm_actor_name())
  returning id into v_id;
  perform public.acm_notify('acm_bank_change', p_agency, 'accountant', 'acm_bank_account', v_id::text, 'Agency bank details change requested',
    format(E'%s asked to change the bank account of %s (account ending %s). Verify it independently (call the agency on a number already on record) before it can be used. No payment can be made until then.',
      public.acm_actor_name(), (select name from public.agencies where id = p_agency), right(coalesce(nullif(v_acc, ''), v_iban), 4)),
    'acm_bank_change:' || v_id, '/admin/finance/commissions?view=agencies&agency=' || p_agency);
  perform public.acm_log('bank_change_requested', 'acm_bank_account', v_id::text, p_agency, null, jsonb_build_object('version', v_ver, 'last4', right(coalesce(nullif(v_acc, ''), v_iban), 4)), null);
  return jsonb_build_object('id', v_id, 'status', 'pending');
end $$;

create or replace function public.acm_bank_verify(p_id uuid, p_decision text, p_evidence text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_bank_accounts;
begin
  perform public.acm_require(array['accountant'], 'verify agency bank details');
  select * into a from public.acm_bank_accounts where id = p_id for update;
  if a.id is null then raise exception 'Bank details not found.' using errcode = 'P0002'; end if;
  if a.status <> 'pending' then raise exception 'These bank details were already %.', a.status using errcode = '42501'; end if;
  if p_decision not in ('verified', 'rejected') then raise exception 'Verify or reject.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_evidence, '')), '') is null then raise exception 'Record how they were verified (for example: phoned the agency on the number on file).' using errcode = '22023'; end if;
  if a.requested_by_profile is not null and a.requested_by_profile = public.acm_my_profile() then raise exception 'The person who asked for the change cannot verify it.' using errcode = '42501'; end if;
  if p_decision = 'verified' then
    update public.acm_bank_accounts set status = 'superseded' where agency_id = a.agency_id and status = 'verified';
    update public.acm_bank_accounts set status = 'verified', verified_by = auth.uid(), verified_by_name = public.acm_actor_name(), verified_at = clock_timestamp(),
      verification_evidence = left(p_evidence, 2000) where id = a.id;
  else
    update public.acm_bank_accounts set status = 'rejected', rejected_reason = left(p_evidence, 2000), verified_by_name = public.acm_actor_name(), verified_at = clock_timestamp() where id = a.id;
  end if;
  perform public.acm_notify('acm_bank_decided', a.agency_id, 'agency_finance', 'acm_bank_account', a.id::text, 'Bank details ' || p_decision,
    format('Your new bank account (ending %s) was %s by SLIT.', a.last4, p_decision), 'acm_bank_decided:' || a.id, '/agency/commissions?view=bank');
  perform public.acm_log('bank_' || p_decision, 'acm_bank_account', a.id::text, a.agency_id, null, null, p_evidence);
  return jsonb_build_object('id', a.id, 'status', p_decision);
end $$;

-- ================================================================================================================================ 9. payment
/** BR-021: payable only when the CB is locked, has a valid (verified) invoice or RCTI, a verified tax profile and bank account, no
 *  pending bank change, no hold and no other payment attempt. */
create or replace function public.acm_payment_readiness(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.acm_batches; rv public.acm_batch_revisions; blockers jsonb := '[]'::jsonb; inv public.acm_invoices; bank public.acm_bank_accounts;
begin
  select * into b from public.acm_batches where id = p_batch;
  if b.id is null then return jsonb_build_object('ready', false, 'blockers', jsonb_build_array('Batch not found')); end if;
  select * into rv from public.acm_batch_revisions where batch_id = b.id and revision_no = b.current_revision_no;
  if b.type <> 'CB' then blockers := blockers || to_jsonb('A non-commission statement is never paid'::text); end if;
  if b.status <> 'locked' then blockers := blockers || to_jsonb('Not locked by an agency approval yet'::text); end if;
  if coalesce(rv.payable_total, 0) <= 0 then blockers := blockers || to_jsonb('Nothing to pay'::text); end if;
  select * into inv from public.acm_invoices where batch_id = b.id and validation_status = 'verified' order by uploaded_at desc limit 1;
  if inv.id is null then blockers := blockers || to_jsonb('No verified invoice (or RCTI)'::text);
  elsif inv.total <> rv.payable_total then blockers := blockers || to_jsonb('The invoice total does not match the batch'::text); end if;
  if (public.acm_tax_for(b.agency_id, b.period_end)).id is null then blockers := blockers || to_jsonb('Tax profile not verified by the Accountant'::text); end if;
  select * into bank from public.acm_bank_accounts where agency_id = b.agency_id and status = 'verified' order by version desc limit 1;
  if bank.id is null then blockers := blockers || to_jsonb('No verified bank account'::text); end if;
  if exists (select 1 from public.acm_bank_accounts where agency_id = b.agency_id and status = 'pending') then blockers := blockers || to_jsonb('A bank details change is waiting for verification'::text); end if;
  if public.acm_batch_on_hold(b.id) then blockers := blockers || to_jsonb('On hold'::text); end if;
  if exists (select 1 from public.acm_payment_attempts a where a.batch_id = b.id and a.status in ('initiated', 'paid', 'reconciled', 'uncertain')) then
    blockers := blockers || to_jsonb('A payment is already recorded for this batch'::text); end if;
  return jsonb_build_object('ready', jsonb_array_length(blockers) = 0, 'blockers', blockers, 'amount', rv.payable_total, 'invoiceId', inv.id, 'bankAccountId', bank.id, 'currency', b.currency);
end $$;

/** The Accountant authorises and records the payment (manual bank transfer; the banking API and Stripe payouts stay off). Exact
 *  amount only; the same idempotency key returns the same attempt; never a second payment. */
create or replace function public.acm_payment_initiate(p_batch uuid, p_amount numeric, p_method text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; r jsonb; s public.acm_settings; a public.acm_payment_attempts;
begin
  perform public.acm_require(array['accountant'], 'pay commission');
  select * into a from public.acm_payment_attempts where idempotency_key = p_key;
  if a.id is not null then return jsonb_build_object('id', a.id, 'status', a.status, 'repeat', true); end if;
  select * into b from public.acm_batches where id = p_batch for update;
  s := public.acm_current_settings();
  if coalesce(p_method, 'manual_transfer') = 'bank_api' and not s.bank_api_enabled then raise exception 'Banking API payouts are switched off. Pay by manual bank transfer.' using errcode = '42501', hint = 'payout_off'; end if;
  if coalesce(p_method, 'manual_transfer') = 'stripe_payout' and not s.stripe_payout_enabled then raise exception 'Stripe payouts are switched off. Pay by manual bank transfer.' using errcode = '42501', hint = 'payout_off'; end if;
  if coalesce(p_method, 'manual_transfer') = 'manual_transfer' and not s.manual_enabled then raise exception 'Manual bank transfer is switched off.' using errcode = '42501'; end if;
  if coalesce(p_method, 'manual_transfer') <> 'manual_transfer' then
    raise exception 'Automated payouts are not connected yet: a switch alone is not an integration. Pay by manual bank transfer.' using errcode = '42501', hint = 'payout_not_connected';
  end if;
  if exists (select 1 from public.acm_payment_attempts x where x.batch_id = p_batch and x.status = 'uncertain') then
    raise exception 'The last payment attempt has an unknown result. Confirm with the bank first; never pay twice.' using errcode = '42501', hint = 'uncertain';
  end if;
  r := public.acm_payment_readiness(p_batch);
  if not (r->>'ready')::boolean then raise exception 'Not ready to pay: %.', (select string_agg(x #>> '{}', '; ') from jsonb_array_elements(r->'blockers') x) using errcode = '23514'; end if;
  if round(p_amount, 2) <> (r->>'amount')::numeric then raise exception 'Pay exactly %: partial or different amounts are not allowed.', r->>'amount' using errcode = '23514'; end if;
  insert into public.acm_payment_attempts(batch_id, bank_account_id, invoice_id, method, amount, currency, idempotency_key, initiated_by_name)
  values (b.id, (r->>'bankAccountId')::uuid, (r->>'invoiceId')::uuid, 'manual_transfer', round(p_amount, 2), b.currency, p_key, public.acm_actor_name()) returning * into a;
  update public.acm_batches set payment_status = 'initiated' where id = b.id;
  perform public.acm_log('payment_initiated', 'acm_payment_attempt', a.id::text, b.agency_id, null, to_jsonb(a), null);
  return jsonb_build_object('id', a.id, 'status', a.status);
end $$;

create or replace function public.acm_payment_mark_paid(p_attempt uuid, p_paid_on date, p_reference text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_payment_attempts;
begin
  perform public.acm_require(array['accountant'], 'record commission payments');
  select * into a from public.acm_payment_attempts where id = p_attempt for update;
  if a.id is null then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  if a.status not in ('initiated', 'uncertain') then raise exception 'This payment is already %.', a.status using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_reference, '')), '') is null or p_paid_on is null then raise exception 'Enter the transfer date and the bank reference.' using errcode = '22023'; end if;
  if exists (select 1 from public.acm_payment_attempts x where lower(x.bank_reference) = lower(btrim(p_reference)) and x.id <> a.id and x.status <> 'failed') then
    raise exception 'This bank reference is already recorded for another payment (possible duplicate).' using errcode = '23505', hint = 'duplicate_reference';
  end if;
  update public.acm_payment_attempts set status = 'paid', paid_on = p_paid_on, bank_reference = btrim(p_reference), updated_at = clock_timestamp() where id = a.id returning * into a;
  update public.acm_batches set payment_status = 'paid' where id = a.batch_id;
  perform public.acm_log('payment_paid', 'acm_payment_attempt', a.id::text, (select agency_id from public.acm_batches where id = a.batch_id), null, to_jsonb(a), null);
  return jsonb_build_object('id', a.id, 'status', 'paid');
end $$;

create or replace function public.acm_payment_evidence_add(p_attempt uuid, p_type text, p_path text, p_supersedes uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.acm_require(array['accountant'], 'record payment evidence');
  if not exists (select 1 from public.acm_payment_attempts where id = p_attempt) then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  if p_path !~* '\.(pdf|jpg|jpeg|png)$' then raise exception 'Evidence must be a PDF, JPG, JPEG or PNG file.' using errcode = '22023'; end if;
  insert into public.acm_payment_evidence(attempt_id, evidence_type, document_path, supersedes_id, uploaded_by_name) values (p_attempt, p_type, p_path, p_supersedes, public.acm_actor_name()) returning id into v_id;
  perform public.acm_log('payment_evidence', 'acm_payment_attempt', p_attempt::text, null, null, jsonb_build_object('evidenceId', v_id, 'type', p_type), null);
  return jsonb_build_object('id', v_id);
end $$;

/** BR-022: a receipt or screenshot alone is not settlement; reconciliation needs the bank's confirmation and the exact amount. */
create or replace function public.acm_payment_reconcile_attempt(p_attempt uuid, p_reference text, p_amount numeric, p_settled_on date, p_evidence uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_payment_attempts; b public.acm_batches; ev public.acm_payment_evidence;
begin
  perform public.acm_require(array['accountant'], 'reconcile commission payments');
  select * into a from public.acm_payment_attempts where id = p_attempt for update;
  if a.id is null then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  if a.status <> 'paid' then raise exception 'Record the transfer first (this payment is %).', a.status using errcode = '42501'; end if;
  select * into ev from public.acm_payment_evidence where id = p_evidence and attempt_id = a.id;
  if ev.id is null or ev.evidence_type <> 'bank_confirmation' then
    raise exception 'A receipt or screenshot alone does not prove settlement. Attach the bank''s confirmation (statement line) to reconcile.' using errcode = '23514', hint = 'needs_bank_confirmation';
  end if;
  if round(p_amount, 2) <> a.amount then raise exception 'The settled amount must equal the payment (%).', a.amount using errcode = '23514'; end if;
  insert into public.acm_payment_reconciliations(attempt_id, settlement_reference, settled_amount, settled_on, evidence_id, verified_by_name)
  values (a.id, btrim(p_reference), round(p_amount, 2), p_settled_on, ev.id, public.acm_actor_name());
  update public.acm_payment_attempts set status = 'reconciled', settled_at = clock_timestamp(), updated_at = clock_timestamp() where id = a.id;
  update public.acm_batches set payment_status = 'closed' where id = a.batch_id returning * into b;
  perform public.acm_notify('acm_payment_settled', b.agency_id, 'agency_finance', 'acm_batch', b.id::text, 'Commission paid: ' || b.display_name,
    format('SLIT paid %s %s for %s on %s (reference %s).', upper(a.currency), to_char(a.amount, 'FM999,999,990.00'), b.display_name, to_char(a.paid_on, 'DD/MM/YYYY'), a.bank_reference),
    'acm_payment_settled:' || a.id, '/agency/commissions?open=' || b.id);
  perform public.acm_payment_to_register(b.id);
  perform public.acm_log('payment_reconciled', 'acm_payment_attempt', a.id::text, b.agency_id, null, jsonb_build_object('reference', p_reference, 'amount', p_amount), null);
  return jsonb_build_object('id', a.id, 'status', 'reconciled', 'batchStatus', 'closed');
end $$;

-- placeholder replaced in part 4 (benefits register)
create or replace function public.acm_payment_to_register(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$ begin null; end $$;

create or replace function public.acm_payment_fail(p_attempt uuid, p_status text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_payment_attempts;
begin
  perform public.acm_require(array['accountant'], 'record payment failures');
  select * into a from public.acm_payment_attempts where id = p_attempt for update;
  if a.id is null then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  if p_status not in ('failed', 'reversed', 'uncertain') then raise exception 'Failed, reversed or unknown result.' using errcode = '22023'; end if;
  if a.status = 'reconciled' and p_status <> 'reversed' then raise exception 'A reconciled payment can only be reversed.' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  update public.acm_payment_attempts set status = p_status, failure_reason = left(p_reason, 1000), updated_at = clock_timestamp() where id = a.id;
  update public.acm_batches set payment_status = case p_status when 'uncertain' then 'initiated' when 'reversed' then 'reversed' else 'failed' end where id = a.batch_id;
  perform public.acm_log('payment_' || p_status, 'acm_payment_attempt', a.id::text, (select agency_id from public.acm_batches where id = a.batch_id), null, null, p_reason);
  return jsonb_build_object('id', a.id, 'status', p_status);
end $$;

-- ================================================================================================================================ 10. holds
create or replace function public.acm_hold_apply(p_batch uuid, p_reason text, p_review date, p_evidence text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; v_role text; v_id uuid;
begin
  v_role := public.acm_require(array['accountant', 'rto_manager', 'ceo'], 'hold commission batches');
  select * into b from public.acm_batches where id = p_batch;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null or p_review is null then raise exception 'Give the reason and a review date.' using errcode = '22023'; end if;
  insert into public.acm_holds(batch_id, reason, evidence, review_date, applied_by_name, applied_role) values (b.id, left(p_reason, 2000), p_evidence, p_review, public.acm_actor_name(), v_role) returning id into v_id;
  perform public.acm_notify('acm_hold_applied', b.agency_id, 'agency_finance', 'acm_hold', v_id::text, 'Commission payment on hold: ' || b.display_name,
    format(E'SLIT has put %s on hold:\n\n%s\n\nIt will be reviewed by %s. The batch amount does not change.', b.display_name, p_reason, to_char(p_review, 'DD/MM/YYYY')),
    'acm_hold:' || v_id, '/agency/commissions?open=' || b.id);
  perform public.acm_log('hold_applied', 'acm_batch', b.id::text, b.agency_id, null, jsonb_build_object('holdId', v_id, 'review', p_review), p_reason);
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.acm_hold_release(p_hold uuid, p_resolution text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h public.acm_holds; v_role text; b public.acm_batches;
begin
  v_role := public.acm_require(array['accountant', 'rto_manager', 'ceo'], 'release commission holds');
  select * into h from public.acm_holds where id = p_hold for update;
  if h.id is null or h.released_at is not null then raise exception 'Hold not found or already released.' using errcode = 'P0002'; end if;
  if nullif(btrim(coalesce(p_resolution, '')), '') is null then raise exception 'Say how it was resolved.' using errcode = '22023'; end if;
  update public.acm_holds set released_at = clock_timestamp(), released_by_name = public.acm_actor_name(), released_role = v_role, resolution = left(p_resolution, 2000) where id = h.id;
  select * into b from public.acm_batches where id = h.batch_id;
  perform public.acm_notify('acm_hold_released', b.agency_id, 'agency_finance', 'acm_hold', h.id::text, 'Hold released: ' || b.display_name,
    'The hold on ' || b.display_name || ' was released.', 'acm_hold_released:' || h.id, '/agency/commissions?open=' || b.id);
  perform public.acm_log('hold_released', 'acm_batch', h.batch_id::text, b.agency_id, null, jsonb_build_object('holdId', h.id), p_resolution);
  return jsonb_build_object('id', h.id, 'released', true);
end $$;

-- ================================================================================================================================ 11. variations
-- extend the live approval subject check in place (same helper as SCHOLARSHIPS 20261210220000)
create or replace function pg_temp.acm_check_add(p_table regclass, p_name text, p_value text) returns void language plpgsql as $f$
declare d text;
begin
  select pg_get_constraintdef(c.oid) into d from pg_constraint c where c.conrelid = p_table and c.conname = p_name;
  if d is null then raise exception 'ACM: constraint % not found', p_name; end if;
  if position(quote_literal(p_value) || '::text' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, '::text])', ''))) / 8 <> 1 then raise exception 'ACM: constraint % has an unexpected shape', p_name; end if;
  d := replace(d, '::text])', '::text, ' || quote_literal(p_value) || '::text])');
  execute format('alter table %s drop constraint %I', p_table, p_name);
  execute format('alter table %s add constraint %I %s', p_table, p_name, d);
end $f$;
select pg_temp.acm_check_add('public.finance_approvals', 'finance_approvals_subject_type_check', 'acm_variation');
select pg_temp.acm_check_add('public.finance_approvals', 'finance_approvals_subject_type_check', 'acm_reassignment');

create or replace function public.acm_variation_code(p_batch uuid) returns text
language sql security definer set search_path = public as $$
  select 'VAR_' || b.display_name || '_' || lpad((coalesce((select count(*) from public.acm_variations v where v.original_batch_id = b.id), 0) + 1)::text, 2, '0')
  from public.acm_batches b where b.id = p_batch;
$$;

/** The Accountant proposes a variation from a locked line: the revised commission (net, before GST) is taxed with the line's own
 *  tax profile (BR-014: never today's rate blindly); delta = revised - original. */
create or replace function public.acm_variation_propose(p_line uuid, p_type text, p_revised_net numeric, p_reason text, p_evidence text default null, p_reason_code text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.acm_batch_lines; b public.acm_batches; t public.acm_transactions; tx public.acm_tax_profiles; v_id uuid; v_code text; v_gst_new numeric(18,2);
        v_cur_net numeric(18,2); v_cur_gst numeric(18,2); v_cur_tot numeric(18,2);
begin
  perform public.acm_require(array['accountant'], 'propose commission variations');
  select * into l from public.acm_batch_lines where id = p_line;
  if l.id is null then raise exception 'Line not found.' using errcode = 'P0002'; end if;
  if l.source_type <> 'transaction' then raise exception 'Variations start from a commission line (not a variation or recovery line).' using errcode = '22023'; end if;
  select * into b from public.acm_batches where id = l.batch_id;
  if b.status <> 'locked' or not exists (select 1 from public.acm_batch_revisions r where r.id = l.revision_id and r.revision_no = b.current_revision_no) then
    raise exception 'Variations start from a line of a locked batch.' using errcode = '42501';
  end if;
  if p_type not in ('eligibility', 'rate_contract', 'refund', 'error', 'other') then raise exception 'Choose the variation type.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  select * into t from public.acm_transactions where id = l.transaction_id;
  select * into tx from public.acm_tax_profiles where id = coalesce(t.tax_profile_id, (public.acm_tax_for(b.agency_id, b.period_end)).id);
  v_gst_new := case coalesce(tx.treatment, 'na') when 'exclusive' then round(p_revised_net * tx.gst_rate / 100, 2) when 'inclusive' then round(p_revised_net * tx.gst_rate / 100, 2) else 0 end;
  if p_revised_net is null or p_revised_net < 0 then raise exception 'Enter the corrected commission (before GST, not negative).' using errcode = '22023'; end if;
  -- measured against the line as already varied (earlier variations that were not rejected or cancelled), never the original twice
  select l.ex_gst + coalesce(sum(v.delta_net), 0), l.gst + coalesce(sum(v.delta_gst), 0), l.total + coalesce(sum(v.delta_total), 0) into v_cur_net, v_cur_gst, v_cur_tot
  from public.acm_variations v where v.original_line_id = l.id and v.status not in ('rejected', 'cancelled');
  v_code := public.acm_variation_code(b.id);
  if round(p_revised_net, 2) = v_cur_net then raise exception 'The revised amount equals the current amount: nothing to vary.' using errcode = '22023'; end if;
  insert into public.acm_variations(code, agency_id, original_batch_id, original_line_id, transaction_id, type, reason_code, reason, evidence, original_net, revised_net,
    delta_net, delta_gst, delta_total, tax_profile_id, created_by_name, is_clawback)
  values (v_code, b.agency_id, b.id, l.id, l.transaction_id, p_type, p_reason_code, left(p_reason, 4000), p_evidence, v_cur_net, round(p_revised_net, 2),
    round(p_revised_net, 2) - v_cur_net, v_gst_new - v_cur_gst, (round(p_revised_net, 2) + v_gst_new) - v_cur_tot, tx.id, public.acm_actor_name(),
    round(p_revised_net, 2) < v_cur_net and b.payment_status in ('paid', 'reconciled', 'closed'))
  returning id into v_id;
  insert into public.acm_variation_revisions(variation_id, version, snapshot, reason, actor_name)
  select v.id, 1, to_jsonb(v), p_reason, public.acm_actor_name() from public.acm_variations v where v.id = v_id;
  perform public.acm_log('variation_proposed', 'acm_variation', v_id::text, b.agency_id, null, (select to_jsonb(v) from public.acm_variations v where v.id = v_id), p_reason);
  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;

/** BR-024 after lock: a refund (or other change) of a locked receipt proposes a variation once per change event (a clawback proposal
 *  when the batch was already paid). Measured against the line as already varied, so a second refund never double counts. Subject to
 *  the agreement: the Accountant reviews it before it is sent for authorisation. */
create or replace function public.acm_variation_propose_refund(p_transaction uuid, p_new_base numeric, p_key text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t public.acm_transactions; f public.acm_final_links; l public.acm_batch_lines; b public.acm_batches; tx public.acm_tax_profiles; v_new jsonb; v_id uuid; v_code text;
        v_cur_net numeric(18,2); v_cur_gst numeric(18,2); v_cur_tot numeric(18,2);
begin
  select id into v_id from public.acm_variations where source_event = p_key;
  if v_id is not null then return v_id; end if;
  select * into t from public.acm_transactions where id = p_transaction;
  select * into f from public.acm_final_links where transaction_id = t.id;
  if f.transaction_id is null then return null; end if;
  select * into l from public.acm_batch_lines where id = f.line_id;
  select * into b from public.acm_batches where id = f.batch_id;
  if b.type <> 'CB' then return null; end if;
  select l.ex_gst + coalesce(sum(v.delta_net), 0), l.gst + coalesce(sum(v.delta_gst), 0), l.total + coalesce(sum(v.delta_total), 0) into v_cur_net, v_cur_gst, v_cur_tot
  from public.acm_variations v where v.transaction_id = t.id and v.status not in ('rejected', 'cancelled');
  select * into tx from public.acm_tax_profiles where id = t.tax_profile_id;
  v_new := public.acm_calc(greatest(p_new_base, 0), coalesce(t.rate, 0), coalesce(tx.treatment, 'na'), coalesce(tx.gst_rate, 0));
  if (v_new->>'total')::numeric = v_cur_tot then return null; end if;
  v_code := public.acm_variation_code(b.id);
  insert into public.acm_variations(code, agency_id, original_batch_id, original_line_id, transaction_id, type, is_clawback, reason, original_net, revised_net, delta_net, delta_gst, delta_total,
    tax_profile_id, source_event, created_by_name)
  values (v_code, b.agency_id, b.id, l.id, t.id, 'refund', (v_new->>'total')::numeric < v_cur_tot and b.payment_status in ('paid', 'reconciled', 'closed'),
    format('Student receipt for %s changed after the batch was locked (refund): the receipt is now %s, commission %s at %s%% (was %s). Subject to the signed agreement (recovery terms) and applicable law.',
      t.code, to_char(greatest(p_new_base, 0), 'FM999,999,990.00'), to_char((v_new->>'net')::numeric, 'FM999,999,990.00'), t.rate, to_char(v_cur_net, 'FM999,999,990.00')),
    v_cur_net, (v_new->>'net')::numeric, (v_new->>'net')::numeric - v_cur_net, (v_new->>'gst')::numeric - v_cur_gst, (v_new->>'total')::numeric - v_cur_tot, tx.id, p_key, 'System')
  returning id into v_id;
  insert into public.acm_variation_revisions(variation_id, version, snapshot, reason, actor_name) select v.id, 1, to_jsonb(v), 'Receipt changed after lock', 'System' from public.acm_variations v where v.id = v_id;
  perform public.acm_notify('acm_variation_proposed', b.agency_id, 'accountant', 'acm_variation', v_id::text, 'Refund after commission: variation proposed (' || v_code || ')',
    format('A student refund affects %s, already locked in %s. A %s variation was proposed for your review; it is subject to the agreement and goes for authorisation only when you send it.',
      t.code, b.display_name, case when b.payment_status in ('paid', 'reconciled', 'closed') then 'clawback' else 'negative' end),
    'acm_variation_proposed:' || v_id, '/admin/finance/commissions?view=variations&open=' || v_id);
  perform public.acm_log('variation_proposed', 'acm_variation', v_id::text, b.agency_id, null, null, 'Receipt changed after lock (system)');
  return v_id;
end $$;

/** Send a proposed variation for internal authorisation (Approvals): eligibility / refund / error / other = RTO Manager or CEO;
 *  rate / contract = CEO only (BR-025). */
create or replace function public.acm_variation_send(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.acm_variations; b public.acm_batches;
begin
  perform public.acm_require(array['accountant'], 'send variations for authorisation');
  select * into v from public.acm_variations where id = p_id for update;
  if v.id is null then raise exception 'Variation not found.' using errcode = 'P0002'; end if;
  if v.status not in ('proposed', 'returned') then raise exception 'This variation is %.', v.status using errcode = '42501'; end if;
  select * into b from public.acm_batches where id = v.original_batch_id;
  update public.acm_variations set status = 'internal_review' where id = v.id;
  perform public.finance_approval_request('acm_variation', v.id, 'authorise', case when v.type = 'rate_contract' then array['ceo'] else array['rto_or_ceo'] end,
    format('Commission variation %s on %s (%s): %s -> %s, change %s %s incl. GST. %s', v.code, b.display_name, replace(v.type, '_', ' / '), v.original_net, v.revised_net,
      upper(b.currency), v.delta_total, left(v.reason, 600)),
    '/admin/finance/commissions?view=variations&open=' || v.id);
  perform public.acm_log('variation_sent', 'acm_variation', v.id::text, v.agency_id, null, null, null);
  return jsonb_build_object('id', v.id, 'status', 'internal_review');
end $$;

create or replace function public.finance_decided_acm_variation(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.acm_variations;
begin
  select * into v from public.acm_variations where id = p_id for update;
  if v.id is null then return; end if;
  if p_outcome = 'approved' then
    update public.acm_variations set status = 'submitted', authorised_role = array_to_string(public.acm_staff_roles(), ','), authorised_by_name = public.acm_actor_name(), authorised_at = clock_timestamp() where id = v.id;
    perform public.acm_notify('acm_variation_submitted', v.agency_id, 'agency_finance', 'acm_variation', v.id::text, 'Commission variation for your approval: ' || v.code,
      format(E'SLIT proposes variation %s: %s.\nChange: %s (incl. GST). Review and approve or dispute it in the Agency Portal (Commissions).', v.code, left(v.reason, 1500), v.delta_total),
      'acm_variation_submitted:' || v.id, '/agency/commissions?view=variations&open=' || v.id);
  elsif p_outcome in ('rejected', 'returned') then
    update public.acm_variations set status = p_outcome where id = v.id;
  end if;
  perform public.acm_log('variation_' || p_outcome, 'acm_variation', v.id::text, v.agency_id, null, null, null);
end $$;

/** The agency approves (locks) or disputes a submitted variation. A locked negative variation opens a recovery ledger entry. */
create or replace function public.acm_variation_agency_decide(p_id uuid, p_decision text, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.acm_variations;
begin
  select * into v from public.acm_variations where id = p_id for update;
  if v.id is null then raise exception 'Variation not found.' using errcode = 'P0002'; end if;
  perform public.acm_require_agency_finance(v.agency_id, 'approve commission variations');
  if v.status = 'agency_approved' and p_decision = 'approve' then return jsonb_build_object('id', v.id, 'status', v.status, 'already', true); end if;
  if v.status <> 'submitted' then raise exception 'This variation is not waiting for your approval.' using errcode = '42501'; end if;
  if p_decision = 'approve' then
    update public.acm_variations set status = 'agency_approved', agency_decision_by_name = public.acm_actor_name(), agency_decision_at = clock_timestamp(), agency_comment = p_comment,
      locked_at = clock_timestamp() where id = v.id returning * into v;
    if v.delta_total < 0 then
      -- client Q2: the agreement version of the original batch says how SLIT may recover; unclear = pending review
      insert into public.acm_recovery_ledgers(variation_id, agency_id, original_net, original_gst, original_total, status, recovery_method, clawback_basis)
      select v.id, v.agency_id, -v.delta_net, -v.delta_gst, -v.delta_total, case when coalesce(ag.recovery_authority, 'unclear') = 'unclear' then 'pending_review' else 'open' end,
             nullif(coalesce(ag.recovery_authority, 'unclear'), 'unclear'), case when v.revised_net = 0 then 'full' else 'proportional' end
      from public.acm_batches ob left join public.acm_agreements ag on ag.id = ob.agreement_id where ob.id = v.original_batch_id;
      if exists (select 1 from public.acm_recovery_ledgers where variation_id = v.id and status = 'pending_review') then
        perform public.acm_notify('acm_recovery_review', v.agency_id, 'ceo', 'acm_variation', v.id::text, 'Recovery pending review: ' || v.code,
          format('The agency approved negative variation %s (%s incl. GST), but its agreement does not clearly authorise recovery (deduction or direct repayment). Review the agreement and record the recovery method.', v.code, -v.delta_total),
          'acm_recovery_review:' || v.id, '/admin/finance/commissions?view=variations&open=' || v.id);
      end if;
    end if;
  elsif p_decision = 'dispute' then
    if nullif(btrim(coalesce(p_comment, '')), '') is null then raise exception 'Say what is wrong.' using errcode = '22023'; end if;
    update public.acm_variations set status = 'agency_disputed', agency_decision_by_name = public.acm_actor_name(), agency_decision_at = clock_timestamp(), agency_comment = p_comment where id = v.id;
    perform public.acm_notify('acm_variation_disputed', v.agency_id, 'accountant', 'acm_variation', v.id::text, 'Variation disputed: ' || v.code, coalesce(p_comment, ''), 'acm_variation_disputed:' || v.id || ':' || clock_timestamp());
  else raise exception 'Approve or dispute.' using errcode = '22023'; end if;
  perform public.acm_log('variation_agency_' || p_decision, 'acm_variation', v.id::text, v.agency_id, null, null, p_comment);
  return jsonb_build_object('id', v.id, 'status', case p_decision when 'approve' then 'agency_approved' else 'agency_disputed' end);
end $$;

-- ================================================================================================================================ 12. direct repayment
create or replace function public.acm_repayment_record(p_agency uuid, p_amount numeric, p_reference text, p_received date, p_evidence text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_out numeric;
begin
  perform public.acm_require(array['accountant'], 'record agency repayments');
  select coalesce(sum(public.acm_ledger_outstanding(id)), 0) into v_out from public.acm_recovery_ledgers where agency_id = p_agency and status = 'open' and recovery_method in ('direct_repayment', 'both');
  if round(p_amount, 2) > v_out then raise exception 'The agency owes % in total: a repayment cannot be more (no double recovery).', v_out using errcode = '23514'; end if;
  insert into public.acm_direct_repayments(agency_id, amount, bank_reference, received_on, evidence, recorded_by_name)
  values (p_agency, round(p_amount, 2), btrim(p_reference), p_received, p_evidence, public.acm_actor_name()) returning id into v_id;
  perform public.acm_log('repayment_recorded', 'acm_direct_repayment', v_id::text, p_agency, null, jsonb_build_object('amount', p_amount, 'reference', p_reference), null);
  return jsonb_build_object('id', v_id, 'status', 'pending');
end $$;

/** Reconcile a direct repayment against the bank and post it to the open recovery balances, oldest first (no double recovery). */
create or replace function public.acm_repayment_reconcile(p_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.acm_direct_repayments; l public.acm_recovery_ledgers; v_left numeric(18,2); v_take numeric(18,2); v_out numeric(18,2); v_net numeric(18,2);
begin
  perform public.acm_require(array['accountant'], 'reconcile agency repayments');
  select * into r from public.acm_direct_repayments where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'Repayment not found or already handled.' using errcode = 'P0002'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Say what it was matched with in the bank.' using errcode = '22023'; end if;
  v_left := r.amount;
  for l in select * from public.acm_recovery_ledgers where agency_id = r.agency_id and status = 'open' and recovery_method in ('direct_repayment', 'both') order by created_at for update loop
    exit when v_left <= 0;
    v_out := public.acm_ledger_outstanding(l.id);
    continue when v_out <= 0;
    v_take := least(v_out, v_left);
    v_net := case when v_take = v_out then l.original_net - coalesce((select sum(a.amount_net) from public.acm_recovery_allocations a where a.ledger_id = l.id and a.status in ('reserved', 'posted')), 0)
                  else round(v_take * l.original_net / l.original_total, 2) end;
    insert into public.acm_recovery_allocations(ledger_id, repayment_id, amount_net, amount_gst, amount_total, status, posting_key, posted_at)
    values (l.id, r.id, v_net, v_take - v_net, v_take, 'posted', 'repayment:' || r.id || ':ledger:' || l.id, clock_timestamp());
    v_left := v_left - v_take;
    if public.acm_ledger_outstanding(l.id) <= 0 then update public.acm_recovery_ledgers set status = 'closed', closed_at = clock_timestamp() where id = l.id; end if;
  end loop;
  if v_left > 0 then raise exception 'The repayment is more than the agency owes now (% left over). Nothing was posted.', v_left using errcode = '23514'; end if;
  update public.acm_direct_repayments set status = 'reconciled', verified_by_name = public.acm_actor_name(), verified_at = clock_timestamp() where id = r.id;
  perform public.acm_notify('acm_repayment_received', r.agency_id, 'agency_finance', 'acm_direct_repayment', r.id::text, 'Repayment received',
    format('SLIT received your repayment of %s %s (reference %s).', upper(r.currency), to_char(r.amount, 'FM999,999,990.00'), r.bank_reference), 'acm_repayment:' || r.id, '/agency/commissions?view=balance');
  perform public.acm_log('repayment_reconciled', 'acm_direct_repayment', r.id::text, r.agency_id, null, null, p_note);
  return jsonb_build_object('id', r.id, 'status', 'reconciled');
end $$;

-- ================================================================================================================================ 13. security
do $sec$ declare t text; begin
  foreach t in array array['acm_outbox', 'acm_batches', 'acm_batch_revisions', 'acm_batch_lines', 'acm_reservations', 'acm_final_links', 'acm_batch_approvals', 'acm_discrepancies',
    'acm_holds', 'acm_variations', 'acm_variation_revisions', 'acm_recovery_ledgers', 'acm_direct_repayments', 'acm_recovery_allocations', 'acm_adjustment_documents', 'acm_invoices',
    'acm_bank_accounts', 'acm_payment_attempts', 'acm_payment_evidence', 'acm_payment_reconciliations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    begin perform public.admin_view_attach(('public.' || t)::regclass); exception when others then null; end;
  end loop;
end $sec$;

do $rev$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'acm\_%' or p.proname = 'finance_decided_acm_variation') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $rev$;
grant execute on function public.acm_payment_reconcile(uuid, text), public.acm_agency_blocked_reason(uuid), public.acm_calc(numeric, numeric, text, numeric) to authenticated;

commit;
