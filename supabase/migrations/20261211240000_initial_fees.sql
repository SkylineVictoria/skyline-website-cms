-- INITIAL-FEES part 1 (owner decision 2026-12-11 "Initial fees and student fee sections" A, B and the amendment / clarification):
--  * offer signing takes no payment; when the offer is accepted the application's initial fees (enrolment + material, per course) are
--    invoiced unpaid on the APPLICATION and emailed with the permanent pay link (Stripe Checkout only when it is clicked);
--  * Admin / RTO Manager may split them: the first part (at least finance.initial_fee_min_first_part dollars) takes effect only once it is
--    received (paid through the link or recorded by staff); the rest is pending with its due date and reminders;
--  * Issue CoE / VoE needs the initial fees paid in full or the split's first part received (override: Admin / RTO Manager, reason, only
--    when nothing has been received);
--  * at CoE / VoE the same invoices and payments get the Qualification (not copies); a withdrawn / rejected application's unpaid initial
--    fees are cancelled and paid amounts go to a refund request (05D, now possible for an application without a Qualification);
--  * reminders: 3 days and the day before the due date, then overdue reminders every finance.plan_warning_working_days working days
--    until paid (no warning letters, holds or late fees).
-- rule-policy: technical initial-fees 2026-12-11 owner (INITIAL-FEES): amounts from Business Rules finance.initial_fee_min_first_part / finance.initial_fee_due_days.
begin;

-- ------------------------------------------------------------------ rules
do $rules$ begin
  perform public.business_rule_add_setting('finance.initial_fee_min_first_part', 'Initial fees: smallest first part of a split (dollars)', 'Finance & Payments', 'finance',
    'initial_fees', 'number', to_jsonb(500), jsonb_build_object('min', 1, 'max', 100000),
    'When staff split an applicant''s initial fees, the first part is at least this amount. The split takes effect once that part is received.');
  perform public.business_rule_add_setting('finance.initial_fee_due_days', 'Initial fees: days to pay after the offer is accepted', 'Finance & Payments', 'finance',
    'initial_fees', 'days', to_jsonb(7), jsonb_build_object('min', 0, 'max', 60),
    'The initial fees invoice is due this many days after the offer is accepted; reminders go 3 days and 1 day before, then while overdue.');
end $rules$;

-- ------------------------------------------------------------------ columns
alter table public.student_invoices add column if not exists application_id uuid references public.enrollment_applications(id);
alter table public.student_invoices add column if not exists initial_fee boolean not null default false;
comment on column public.student_invoices.application_id is 'INITIAL-FEES: the application an initial-fees invoice belongs to (before and after the CoE / VoE).';
create index if not exists student_invoices_application_idx on public.student_invoices(application_id) where application_id is not null;
alter table public.payments add column if not exists application_id uuid references public.enrollment_applications(id);
comment on column public.payments.application_id is 'INITIAL-FEES: a payment of an application''s initial fees (pay link or recorded by staff).';
create index if not exists payments_application_idx on public.payments(application_id) where application_id is not null;
alter table public.finance_refunds add column if not exists application_id uuid references public.enrollment_applications(id);
alter table public.finance_refunds alter column enrolment_id drop not null;
do $c$ begin
  alter table public.finance_refunds add constraint finance_refunds_scope check (enrolment_id is not null or application_id is not null);
exception when duplicate_object then null; end $c$;

-- ------------------------------------------------------------------ tables
create table if not exists public.initial_fee_links (
  token text primary key check (token ~ '^[a-f0-9]{48}$'),
  application_id uuid not null unique references public.enrollment_applications(id),
  student_id uuid not null references public.enrollment_students(id),
  created_at timestamptz not null default now(),
  last_opened_at timestamptz
);
create table if not exists public.initial_fee_splits (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id),
  first_part_cents bigint not null check (first_part_cents > 0),
  remainder_due_date date not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  effective_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by_name text,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 1000)
);
create unique index if not exists initial_fee_splits_open on public.initial_fee_splits(application_id) where cancelled_at is null;
create table if not exists public.initial_fee_events (
  id bigserial primary key,
  application_id uuid not null references public.enrollment_applications(id),
  kind text not null check (kind in ('issued', 'emailed', 'split_set', 'split_effective', 'split_cancelled', 'paid', 'received', 'reminder',
    'override', 'cancelled', 'refund', 'linked', 'migrated', 'resent')),
  summary text not null check (char_length(summary) between 1 and 500),
  actor uuid,
  actor_name text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists initial_fee_events_app_idx on public.initial_fee_events(application_id, created_at);
create or replace function public.initial_fee_events_append_only() returns trigger language plpgsql set search_path = public as $$
begin raise exception 'The initial fees log cannot be changed.' using errcode = '42501'; end $$;
drop trigger if exists initial_fee_events_append_only on public.initial_fee_events;
create trigger initial_fee_events_append_only before update or delete on public.initial_fee_events for each row execute function public.initial_fee_events_append_only();
alter table public.initial_fee_links enable row level security;
alter table public.initial_fee_splits enable row level security;
alter table public.initial_fee_events enable row level security;
revoke all on public.initial_fee_links, public.initial_fee_splits, public.initial_fee_events from anon, authenticated;
select public.admin_view_attach('public.initial_fee_links');
select public.admin_view_attach('public.initial_fee_splits');
select public.admin_view_attach('public.initial_fee_events');

-- ------------------------------------------------------------------ helpers
/** One log line (actor = the signed-in staff member, else the given name). */
create or replace function public.initial_fee_log(p_application uuid, p_kind text, p_summary text, p_detail jsonb default '{}'::jsonb, p_actor_name text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.initial_fee_events(application_id, kind, summary, actor, actor_name, detail)
  values (p_application, p_kind, left(p_summary, 500), auth.uid(), coalesce(p_actor_name, case when auth.uid() is not null then public.payment_staff_name() end, 'Skyline'),
    coalesce(p_detail, '{}'::jsonb));
$$;

/** The application's initial-fees invoices (not void), oldest first. */
create or replace function public.initial_fee_invoices(p_application uuid) returns setof public.student_invoices
language sql stable security definer set search_path = public as $$
  select * from public.student_invoices v where v.application_id = p_application and v.initial_fee and not v.is_void order by v.invoice_date, v.invoice_number;
$$;

/** Billed / paid / balance of the application's initial fees, the split and what is due now. */
create or replace function public.initial_fee_totals(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_billed bigint; v_paid bigint; v_bal bigint; v_credit bigint; s public.initial_fee_splits; v_due date; v_now bigint; v_state text; v_min bigint;
  v_floor bigint := greatest(1, public.rule_int('finance.initial_fee_min_first_part', 500)) * 100;
begin
  select coalesce(sum(total_cents), 0), coalesce(sum(paid_cents), 0), coalesce(sum(balance_cents), 0), coalesce(sum(credited_cents), 0), min(due_date)
    into v_billed, v_paid, v_bal, v_credit, v_due from public.initial_fee_invoices(p_application);
  select * into s from public.initial_fee_splits where application_id = p_application and cancelled_at is null;
  v_state := case when v_billed = 0 then 'none' when v_bal <= 0 then 'paid' when s.id is null then 'due'
                  when v_paid >= s.first_part_cents then 'split' else 'split_waiting' end;
  v_now := case v_state when 'due' then v_bal when 'split_waiting' then least(v_bal, s.first_part_cents - v_paid) else 0 end;
  -- what the pay link accepts: in full, or (split) the first part or more; after the first part, the rest in full
  v_min := case v_state when 'due' then v_bal when 'split_waiting' then least(v_bal, s.first_part_cents - v_paid) when 'split' then v_bal else 0 end;
  return jsonb_build_object('billedCents', v_billed, 'paidCents', v_paid, 'balanceCents', v_bal, 'creditedCents', v_credit, 'state', v_state,
    'dueNowCents', v_now, 'dueDate', v_due, 'minPayCents', v_min, 'maxPayCents', greatest(v_bal, 0), 'minFirstPartCents', v_floor,
    'split', case when s.id is not null then jsonb_build_object('id', s.id, 'firstPartCents', s.first_part_cents, 'remainderCents', greatest(v_bal - greatest(s.first_part_cents - v_paid, 0), 0),
      'remainderDueDate', s.remainder_due_date, 'reason', s.reason, 'setBy', s.created_by_name, 'setAt', s.created_at, 'effectiveAt', s.effective_at,
      'waitingCents', greatest(s.first_part_cents - v_paid, 0)) end,
    'gateOk', v_state in ('none', 'paid', 'split') or exists (select 1 from public.initial_fee_events e where e.application_id = p_application and e.kind = 'override'));
end $$;

/** Issue CoE / VoE gate: paid in full, or the split's first part received, or an override; with the reason when it is not met. */
create or replace function public.initial_fee_gate(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t jsonb := public.initial_fee_totals(p_application); o public.initial_fee_events;
begin
  select * into o from public.initial_fee_events e where e.application_id = p_application and e.kind = 'override' order by e.created_at desc limit 1;
  return jsonb_build_object('ok', (t->>'gateOk')::boolean, 'state', t->>'state', 'override', case when o.id is not null then jsonb_build_object('by', o.actor_name, 'at', o.created_at, 'reason', o.detail->>'reason') end,
    'detail', case t->>'state'
      when 'none' then 'No initial fees on this application'
      when 'paid' then 'Initial fees paid in full'
      when 'split' then 'Split: first part received; ' || public.payment_money((t->'split'->>'remainderCents')::bigint) || ' due ' || to_char((t->'split'->>'remainderDueDate')::date, 'DD/MM/YYYY')
      when 'split_waiting' then case when o.id is not null then 'Override by ' || coalesce(o.actor_name, 'staff') || ': ' || coalesce(o.detail->>'reason', '')
        else 'Split: waiting for the first payment of ' || public.payment_money((t->>'dueNowCents')::bigint) end
      else case when o.id is not null then 'Override by ' || coalesce(o.actor_name, 'staff') || ': ' || coalesce(o.detail->>'reason', '')
        else public.payment_money((t->>'balanceCents')::bigint) || ' of initial fees not paid yet (Fees on the application)' end end);
end $$;

-- ------------------------------------------------------------------ pay link
create or replace function public.initial_fee_link_token(p_application uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v text;
begin
  select token into v from public.initial_fee_links where application_id = p_application;
  if v is null then
    insert into public.initial_fee_links(token, application_id, student_id)
    select encode(extensions.gen_random_bytes(24), 'hex'), a.id, a.student_id from public.enrollment_applications a where a.id = p_application and a.student_id is not null
    on conflict (application_id) do nothing;
    select token into v from public.initial_fee_links where application_id = p_application;
  end if;
  return v;
end $$;
create or replace function public.initial_fee_link_url(p_application uuid) returns text
language sql security definer set search_path = public as $$
  select public.support_site_origin() || '/pay/' || public.initial_fee_link_token(p_application);
$$;

-- ------------------------------------------------------------------ amounts per course (the letter's fee sources) and issuing
/** Enrolment and material amounts (incl. GST) per course of the application: course_fee_items for the intake or the course, else the fee setup. */
create or replace function public.initial_fee_amounts(p_application uuid)
returns table(course_id text, code text, enrol_cents bigint, enrol_gst bigint, material_cents bigint, material_gst bigint, enrol_label text)
language plpgsql stable security definer set search_path = public as $$
declare ac record; v_scope uuid;
begin
  for ac in select x.course_id, x.intake_id, c.code from public.enrollment_application_courses x join public.cms_courses c on c.id = x.course_id
             where x.application_id = p_application order by x.created_at, x.id loop
    v_scope := case when ac.intake_id is not null and exists (select 1 from public.course_fee_items f where f.intake_id = ac.intake_id) then ac.intake_id end;
    select coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           (array_agg(f.label order by f.sort) filter (where f.item_type in ('application', 'enrolment')))[1]
      into enrol_cents, enrol_gst, material_cents, material_gst, enrol_label
    from public.course_fee_items f where f.course_id = ac.course_id and f.intake_id is not distinct from v_scope;
    if coalesce(enrol_cents, 0) + coalesce(material_cents, 0) <= 0 then
      select round(coalesce(fs.enrolment_fee, 0) * 100)::bigint, round(coalesce(fs.material_fee, 0) * 100)::bigint into enrol_cents, material_cents
      from public.course_fee_setups fs where fs.course_id = ac.course_id and (fs.intake_id is null or fs.intake_id = ac.intake_id) order by fs.intake_id nulls last limit 1;
      enrol_gst := 0; material_gst := 0;
    end if;
    course_id := ac.course_id; code := ac.code; enrol_cents := coalesce(enrol_cents, 0); material_cents := coalesce(material_cents, 0);
    continue when enrol_cents + material_cents <= 0;
    return next;
  end loop;
end $$;

/**
 * Invoices the application's initial fees (one unpaid invoice per course, kind non_tuition, due finance.initial_fee_due_days after today)
 * once; returns how many invoices were made. p_via: 'accepted' (email follows) or 'migrated' (no email).
 */
create or replace function public.initial_fees_issue(p_application uuid, p_via text default 'accepted') returns integer
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; x record; v_id uuid; n integer := 0; v_q uuid; v_due date; v_total bigint := 0;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or a.student_id is null then return 0; end if;
  if exists (select 1 from public.student_invoices v where v.application_id = a.id and v.initial_fee) then return 0; end if;
  v_due := public.course_intake_today() + greatest(0, public.rule_int('finance.initial_fee_due_days', 7));
  for x in select * from public.initial_fee_amounts(a.id) loop
    select e.id into v_q from public.intake_enrolments e where e.application_id = a.id and e.course_id = x.course_id and e.archived_at is null limit 1;
    perform set_config('skyline.payment_plan', 'on', true);
    insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source, kind, application_id, initial_fee)
    values (a.tenant_id, a.student_id, v_q, x.course_id, public.student_invoice_next_number(), public.course_intake_today(), v_due,
            left('Initial fees · ' || coalesce(x.code, ''), 300), 'manual', 'non_tuition', a.id, true)
    returning id into v_id;
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    select v_id, y.descr, y.ft, 1, y.amt, y.amt, y.gst, y.srt, public.course_intake_today()
    from (values (coalesce(nullif(btrim(x.enrol_label), ''), 'Application / Enrolment fee'), 'enrolment', x.enrol_cents, x.enrol_gst, 1),
                 ('Material fee', 'materials', x.material_cents, x.material_gst, 2)) y(descr, ft, amt, gst, srt)
    where y.amt > 0;
    perform set_config('skyline.payment_plan', '', true);
    perform public.student_invoice_recalc(v_id);
    v_total := v_total + x.enrol_cents + x.material_cents;
    n := n + 1;
  end loop;
  if n > 0 then
    perform public.initial_fee_link_token(a.id);
    perform public.initial_fee_log(a.id, case when p_via = 'migrated' then 'migrated' else 'issued' end,
      case when p_via = 'migrated' then 'Initial fees moved from the offer letter''s deposit: ' else 'Initial fees invoiced: ' end || public.payment_money(v_total) || ', due ' || to_char(v_due, 'DD/MM/YYYY'),
      jsonb_build_object('invoices', n, 'totalCents', v_total, 'dueDate', v_due, 'via', p_via), case when p_via = 'migrated' then 'Skyline (release)' else 'Skyline' end);
  end if;
  return n;
end $$;

-- ------------------------------------------------------------------ allocation of application payments (before the Qualification exists)
/** Allocates the application's paid initial-fee payments that have no Qualification yet to its initial-fees invoices (oldest first). */
create or replace function public.initial_fee_allocate(p_application uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p public.payments; v_rem bigint; v record; v_take bigint; s public.initial_fee_splits; v_paid bigint;
begin
  if p_application is null then return; end if;
  perform pg_advisory_xact_lock(hashtext('initial_fee_allocate:' || p_application::text));
  for p in select y.* from public.payments y where y.application_id = p_application and y.ledger and y.status = 'paid' and y.intake_enrolment_id is null
            order by y.paid_at nulls last, y.created_at loop
    v_rem := public.finance_payment_unallocated(p);
    for v in select x.id, x.balance_cents from public.initial_fee_invoices(p_application) x where x.balance_cents > 0 loop
      exit when v_rem <= 0;
      v_take := least(v_rem, v.balance_cents);
      insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (p.id, v.id, v_take, 'Initial fees');
      perform public.student_invoice_recalc(v.id);
      v_rem := v_rem - v_take;
    end loop;
  end loop;
  -- the split takes effect once its first part is received
  select * into s from public.initial_fee_splits where application_id = p_application and cancelled_at is null and effective_at is null for update;
  if s.id is not null then
    select coalesce(sum(paid_cents), 0) into v_paid from public.initial_fee_invoices(p_application);
    if v_paid >= s.first_part_cents then
      update public.initial_fee_splits set effective_at = now() where id = s.id;
      perform public.initial_fee_log(p_application, 'split_effective', 'Split in effect: first part received (' || public.payment_money(v_paid) || '); the rest is due '
        || to_char(s.remainder_due_date, 'DD/MM/YYYY'), jsonb_build_object('split', s.id, 'paidCents', v_paid));
    end if;
  end if;
end $$;

/** After a payment of an application's initial fees is paid: allocate, log, email the receipt. */
create or replace function public.initial_fee_payment_paid() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.application_id is null or new.status <> 'paid' or (tg_op = 'UPDATE' and old.status = 'paid') then return null; end if;
  if new.intake_enrolment_id is null then perform public.initial_fee_allocate(new.application_id); end if;
  perform public.initial_fee_log(new.application_id, case when new.source = 'stripe' then 'paid' else 'received' end,
    case when new.source = 'stripe' then 'Paid by card: ' else 'Payment recorded (' || replace(coalesce(new.method, 'other'), '_', ' ') || '): ' end
      || public.payment_money(coalesce(new.amount_paid_cents, new.amount_cents)::bigint) || coalesce(', receipt ' || new.receipt_number, ''),
    jsonb_build_object('payment', new.id, 'amountCents', coalesce(new.amount_paid_cents, new.amount_cents), 'receipt', new.receipt_number, 'method', new.method),
    case when new.source = 'stripe' then 'Applicant (pay link)' end);
  perform public.initial_fees_mail(new.application_id, 'paid', new.id);
  return null;
end $$;
drop trigger if exists payments_initial_fee_paid on public.payments;
create trigger payments_initial_fee_paid after insert or update of status on public.payments for each row
  when (new.application_id is not null) execute function public.initial_fee_payment_paid();


-- ------------------------------------------------------------------ emails (student and the application's agent)
/**
 * p_kind: issued ("Your initial fees: $X", itemised, Pay now), before (reminder before the due date), overdue, paid (receipt), refund_done.
 * Returns the number of emails queued.
 */
create or replace function public.initial_fees_mail(p_application uuid, p_kind text, p_payment uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; t jsonb; v_contact jsonb; v_agent public.portal_profiles; v_student text; v_ref text; v_name text; v_lines text; v_subject text;
  v_body text; v_agent_body text; v_link text; v_n integer := 0; y public.payments; v_due date; v_amount bigint;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null then return 0; end if;
  t := public.initial_fee_totals(a.id);
  if (t->>'billedCents')::bigint <= 0 then return 0; end if;
  v_contact := public.application_student_contact(a.id);
  v_student := coalesce(nullif(v_contact->>'name', ''), 'Student');
  v_ref := coalesce(nullif(a.reference, ''), left(a.id::text, 8));
  select coalesce(nullif(btrim(s.name), ''), 'Skyline Institute of Technology') into v_name from public.cms_settings s where s.tenant_id is not distinct from a.tenant_id order by s.id limit 1;
  v_name := coalesce(v_name, 'Skyline Institute of Technology');
  v_link := public.initial_fee_link_url(a.id);
  if a.assigned_agent_id is not null then
    select * into v_agent from public.portal_profiles x where x.id = a.assigned_agent_id and x.status = 'Active' and coalesce(btrim(x.email), '') <> '';
  end if;
  select string_agg('- ' || i.description || ' (' || coalesce(c.code, 'course') || '): ' || public.payment_money(i.total_cents), E'\n' order by v.invoice_number, i.sort)
    into v_lines from public.initial_fee_invoices(a.id) v join public.student_invoice_items i on i.invoice_id = v.id and i.waived_at is null left join public.cms_courses c on c.id = v.course_id;
  v_due := case when t->>'state' = 'split' then (t->'split'->>'remainderDueDate')::date else (t->>'dueDate')::date end;
  v_amount := case when t->>'state' = 'split_waiting' then (t->>'dueNowCents')::bigint else (t->>'balanceCents')::bigint end;
  if p_kind = 'issued' then
    v_subject := 'Your initial fees: ' || public.payment_money((t->>'billedCents')::bigint) || ' (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\nThank you for accepting your offer (application ' || v_ref || E'). Your initial fees are:\n\n' || coalesce(v_lines, '')
      || E'\n\nTotal: ' || public.payment_money((t->>'billedCents')::bigint) || ', due ' || to_char(v_due, 'DD/MM/YYYY') || '.'
      || E'\n\nYou can pay by card on your personal page; no sign-in is needed. They also show in your student portal under the application.'
      || E'\n\nPay now: ' || v_link || E'\n\n' || v_name;
    v_agent_body := 'Hello ' || coalesce(nullif(v_agent.full_name, ''), 'there') || E',\n\n' || v_student || ' accepted the offer (application ' || v_ref
      || E'). The initial fees emailed to the student are:\n\n' || coalesce(v_lines, '') || E'\n\nTotal: ' || public.payment_money((t->>'billedCents')::bigint)
      || ', due ' || to_char(v_due, 'DD/MM/YYYY') || E'.\n\nPay now: ' || v_link || E'\n\n' || v_name;
  elsif p_kind in ('before', 'overdue') then
    if v_amount <= 0 then return 0; end if;
    v_subject := case when p_kind = 'overdue' then 'Overdue: your initial fees of ' else 'Reminder: your initial fees of ' end || public.payment_money(v_amount)
      || ' are due ' || to_char(v_due, 'DD/MM/YYYY') || ' (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\n' || case when p_kind = 'overdue' then 'Your initial fees of ' || public.payment_money(v_amount) || ' were due on ' || to_char(v_due, 'DD/MM/YYYY') || ' and are not paid yet.'
        else 'A reminder: your initial fees of ' || public.payment_money(v_amount) || ' are due on ' || to_char(v_due, 'DD/MM/YYYY') || '.' end
      || case when t->>'state' = 'split_waiting' then E'\n\nAs agreed with Skyline, this is the first part; the remaining ' || public.payment_money((t->'split'->>'remainderCents')::bigint)
                || ' is due ' || to_char((t->'split'->>'remainderDueDate')::date, 'DD/MM/YYYY') || '.' else '' end
      || E'\n\nPay now: ' || v_link || E'\n\n' || v_name;
    v_agent_body := 'Hello ' || coalesce(nullif(v_agent.full_name, ''), 'there') || E',\n\nA reminder about ' || public.payment_money(v_amount) || ' of initial fees (application ' || v_ref || ', '
      || v_student || '), due ' || to_char(v_due, 'DD/MM/YYYY') || E', was emailed to the student today.\n\nPay now: ' || v_link || E'\n\n' || v_name;
  elsif p_kind = 'paid' then
    select * into y from public.payments where id = p_payment;
    if y.id is null then return 0; end if;
    v_subject := 'Payment received: ' || public.payment_money(coalesce(y.amount_paid_cents, y.amount_cents)::bigint) || ' of initial fees (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\nThank you. We received ' || public.payment_money(coalesce(y.amount_paid_cents, y.amount_cents)::bigint) || ' of your initial fees'
      || coalesce(' (receipt ' || y.receipt_number || ')', '') || '.'
      || case when (t->>'balanceCents')::bigint > 0 then E'\n\nStill to pay: ' || public.payment_money((t->>'balanceCents')::bigint)
                || case when t->>'state' = 'split' then ', due ' || to_char((t->'split'->>'remainderDueDate')::date, 'DD/MM/YYYY') else '' end || E'.\n\nPay now: ' || v_link
              else E'\n\nYour initial fees are paid in full.' end
      || case when y.receipt_url is not null then E'\n\nCard receipt: ' || y.receipt_url else '' end || E'\n\n' || v_name;
    v_agent_body := 'Hello ' || coalesce(nullif(v_agent.full_name, ''), 'there') || E',\n\n' || public.payment_money(coalesce(y.amount_paid_cents, y.amount_cents)::bigint)
      || ' of initial fees was received for ' || v_student || ' (application ' || v_ref || '). Still to pay: ' || public.payment_money((t->>'balanceCents')::bigint) || E'.\n\n' || v_name;
  elsif p_kind = 'refund_done' then
    v_subject := 'Your refund has been paid (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\nYour refund of the initial fees for application ' || v_ref || E' has been paid. It can take a few business days to reach your account.\n\n' || v_name;
    v_agent_body := null;
  else
    raise exception 'Unknown initial fees email' using errcode = '22023';
  end if;
  if coalesce(v_contact->>'email', '') <> '' then
    insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
    values (a.tenant_id, a.id, v_contact->>'email', 'initial_fees_' || p_kind, 'default', left(v_subject, 250), v_body, public.email_html_wrap(a.tenant_id, left(v_subject, 250), v_body), false);
    v_n := v_n + 1;
  end if;
  if v_agent_body is not null and v_agent.email is not null and lower(btrim(v_agent.email)) <> lower(coalesce(v_contact->>'email', '')) then
    insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
    values (a.tenant_id, a.id, btrim(v_agent.email), 'initial_fees_' || p_kind || '_agent', 'default', left(v_subject, 250), v_agent_body,
      public.email_html_wrap(a.tenant_id, left(v_subject, 250), v_agent_body), false);
    v_n := v_n + 1;
  end if;
  return v_n;
end $$;

-- ------------------------------------------------------------------ the view (staff and the applicant / agent)
create or replace function public.initial_fees_json(p_application uuid, p_staff boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.initial_fee_totals(p_application) || jsonb_build_object(
    'applicationId', p_application,
    'payLink', case when exists (select 1 from public.student_invoices v where v.application_id = p_application and v.initial_fee) then public.support_site_origin() || '/pay/' || (select token from public.initial_fee_links where application_id = p_application) end,
    'gate', public.initial_fee_gate(p_application),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.invoice_number, 'date', v.invoice_date, 'dueDate', v.due_date, 'courseCode', c.code,
        'enrolmentId', v.intake_enrolment_id, 'totalCents', v.total_cents, 'paidCents', v.paid_cents, 'creditedCents', v.credited_cents, 'balanceCents', v.balance_cents, 'void', v.is_void,
        'items', coalesce((select jsonb_agg(jsonb_build_object('description', i.description, 'feeType', i.fee_type, 'totalCents', i.total_cents, 'gstCents', i.gst_cents) order by i.sort)
          from public.student_invoice_items i where i.invoice_id = v.id and i.waived_at is null), '[]'::jsonb)) order by v.invoice_date, v.invoice_number)
      from public.student_invoices v left join public.cms_courses c on c.id = v.course_id where v.application_id = p_application and v.initial_fee), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'receiptNumber', y.receipt_number, 'amountCents', coalesce(y.amount_paid_cents, y.amount_cents), 'method', y.method,
        'source', y.source, 'status', y.status, 'paidAt', y.paid_at, 'reference', case when p_staff then y.external_reference end, 'receiptUrl', y.receipt_url,
        'refundedCents', coalesce(y.amount_refunded_cents, 0), 'recordedBy', case when p_staff then y.recorded_by_name end) order by y.paid_at desc nulls last, y.created_at desc)
      from public.payments y where y.application_id = p_application and y.status in ('paid', 'refunded')), '[]'::jsonb),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'number', f.number, 'status', f.status, 'requestedCents', f.requested_cents, 'approvedCents', f.approved_cents) order by f.created_at)
      from public.finance_refunds f where f.application_id = p_application), '[]'::jsonb),
    'log', case when p_staff then coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'summary', e.summary, 'by', e.actor_name, 'at', e.created_at, 'detail', e.detail) order by e.created_at desc, e.id desc)
      from public.initial_fee_events e where e.application_id = p_application), '[]'::jsonb) end,
    'canManage', p_staff and (public.finance_role('admin') or public.finance_role('rto_manager')));
$$;

/** Read: SLIT staff with access to the application, or the applicant / their agent (portal access). */
create or replace function public.initial_fees_get(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_staff boolean;
begin
  v_staff := public.finance_staff();
  if not (v_staff or public.portal_can_access_application(p_application)) then raise exception 'Application not found' using errcode = '42501'; end if;
  return public.initial_fees_json(p_application, v_staff);
end $$;

/** Staff actions (Admin / RTO Manager): split_set, split_cancel, record_received, resend, override. Every action is logged. */
create or replace function public.initial_fees_admin(p_application uuid, p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); a public.enrollment_applications; t jsonb; s public.initial_fee_splits; v_first bigint; v_due date; v_reason text;
  v_amount bigint; v_on date; v_method text; v_ref text; v_inv public.student_invoices; v_pay uuid;
begin
  perform public.finance_require(array['admin', 'rto_manager'], 'manage initial fees');
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null then raise exception 'Application not found' using errcode = '42501'; end if;
  t := public.initial_fee_totals(a.id);
  v_reason := left(btrim(coalesce(d->>'reason', '')), 1000);
  if p_action = 'split_set' then
    if t->>'state' not in ('due', 'split_waiting') then raise exception 'There is nothing to split: the initial fees are %.', case t->>'state' when 'paid' then 'paid' when 'none' then 'not invoiced' else 'already split' end using errcode = '22023'; end if;
    if exists (select 1 from public.initial_fee_splits x where x.application_id = a.id and x.cancelled_at is null) then raise exception 'The initial fees are already split: cancel that split first.' using errcode = '22023'; end if;
    if coalesce(d->>'firstPartCents', '') !~ '^[0-9]+$' then raise exception 'Enter the first part.' using errcode = '22023'; end if;
    v_first := (d->>'firstPartCents')::bigint;
    if v_first < (t->>'minFirstPartCents')::bigint then raise exception 'The first part is at least % (Business Rules).', public.payment_money((t->>'minFirstPartCents')::bigint) using errcode = '22023'; end if;
    if v_first >= (t->>'balanceCents')::bigint then raise exception 'The first part must be less than the % still to pay.', public.payment_money((t->>'balanceCents')::bigint) using errcode = '22023'; end if;
    begin v_due := (d->>'remainderDueDate')::date; exception when others then v_due := null; end;
    if v_due is null or v_due <= public.course_intake_today() then raise exception 'Choose the due date for the rest (after today).' using errcode = '22023'; end if;
    if v_reason = '' then raise exception 'Give the reason (what was arranged).' using errcode = '22023'; end if;
    insert into public.initial_fee_splits(application_id, first_part_cents, remainder_due_date, reason, created_by, created_by_name)
    values (a.id, v_first, v_due, v_reason, auth.uid(), public.payment_staff_name()) returning * into s;
    perform public.initial_fee_log(a.id, 'split_set', 'Split: first part ' || public.payment_money(v_first) || ', the rest ' || public.payment_money((t->>'balanceCents')::bigint - v_first)
      || ' due ' || to_char(v_due, 'DD/MM/YYYY') || '. ' || v_reason, jsonb_build_object('split', s.id, 'firstPartCents', v_first, 'remainderDueDate', v_due, 'reason', v_reason));
    perform public.initial_fee_allocate(a.id); -- already received enough: in effect at once
  elsif p_action = 'split_cancel' then
    select * into s from public.initial_fee_splits where application_id = a.id and cancelled_at is null for update;
    if s.id is null then raise exception 'The initial fees are not split.' using errcode = '22023'; end if;
    if v_reason = '' then raise exception 'Give the reason.' using errcode = '22023'; end if;
    update public.initial_fee_splits set cancelled_at = now(), cancelled_by_name = public.payment_staff_name(), cancel_reason = v_reason where id = s.id;
    perform public.initial_fee_log(a.id, 'split_cancelled', 'Split cancelled: the full balance is due again. ' || v_reason, jsonb_build_object('split', s.id, 'reason', v_reason));
  elsif p_action = 'record_received' then
    if (t->>'balanceCents')::bigint <= 0 then raise exception 'The initial fees are paid.' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' then raise exception 'Enter the amount received.' using errcode = '22023'; end if;
    v_amount := (d->>'amountCents')::bigint;
    if v_amount < 50 or v_amount > (t->>'balanceCents')::bigint then raise exception 'Enter up to %.', public.payment_money((t->>'balanceCents')::bigint) using errcode = '22023'; end if;
    if v_amount < (t->>'minPayCents')::bigint then
      raise exception 'At least % is due now%.', public.payment_money((t->>'minPayCents')::bigint),
        case when t->>'state' = 'due' then ' (split the initial fees first to take a first part)' else '' end using errcode = '22023';
    end if;
    v_method := coalesce(d->>'method', '');
    if v_method not in ('bank_transfer', 'eftpos', 'cash', 'card_reception', 'other') then raise exception 'Choose how it was paid.' using errcode = '22023'; end if;
    v_ref := left(btrim(coalesce(d->>'reference', '')), 200);
    if v_ref = '' then raise exception 'Enter the payment reference.' using errcode = '22023'; end if;
    begin v_on := (d->>'receivedOn')::date; exception when others then v_on := null; end;
    if v_on is null or v_on > public.course_intake_today() then raise exception 'Enter the date it was received (today or earlier).' using errcode = '22023'; end if;
    select * into v_inv from public.initial_fee_invoices(a.id) x where x.balance_cents > 0 limit 1;
    insert into public.payments(tenant_id, subject_type, subject_id, description, amount_cents, currency, timing, status, paid_at, amount_paid_cents, fee_type, student_id, course_id,
      application_id, invoice_id, source, method, external_reference, evidence_path, evidence_note, recorded_by_name, ledger, created_by)
    values (a.tenant_id, 'other', gen_random_uuid(), left('Initial fees · ' || coalesce(nullif(a.reference, ''), left(a.id::text, 8)), 250), v_amount::integer, 'aud', 'independent', 'paid',
      v_on::timestamptz + interval '12 hours', v_amount::integer, 'enrolment', a.student_id, v_inv.course_id, a.id, v_inv.id, 'manual', v_method, v_ref,
      nullif(left(btrim(coalesce(d->>'evidencePath', '')), 500), ''), nullif(left(btrim(coalesce(d->>'note', '')), 1000), ''), public.payment_staff_name(), true, auth.uid())
    returning id into v_pay;
  elsif p_action = 'resend' then
    if (t->>'billedCents')::bigint <= 0 then raise exception 'There are no initial fees to send.' using errcode = '22023'; end if;
    perform public.initial_fees_mail(a.id, 'issued');
    perform public.initial_fee_log(a.id, 'resent', 'Initial fees email sent again', '{}'::jsonb);
  elsif p_action = 'override' then
    if (t->>'gateOk')::boolean then raise exception 'No override is needed: %.', public.initial_fee_gate(a.id)->>'detail' using errcode = '22023'; end if;
    if (t->>'paidCents')::bigint > 0 then raise exception 'A payment was received: split the initial fees so its first part lets the CoE / VoE be issued.' using errcode = '22023'; end if;
    if v_reason = '' then raise exception 'Give the reason for issuing without any payment.' using errcode = '22023'; end if;
    perform public.initial_fee_log(a.id, 'override', 'Override: the CoE / VoE may be issued without initial fees received. ' || v_reason, jsonb_build_object('reason', v_reason));
  else
    raise exception 'Unknown action %', p_action using errcode = '22023';
  end if;
  return public.initial_fees_json(a.id, true);
end $$;

-- ------------------------------------------------------------------ the applicant's pay link (payments function, service role)
create or replace function public.initial_fee_link_status(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.initial_fee_links; a public.enrollment_applications; s public.enrollment_students; y public.payments;
begin
  select * into l from public.initial_fee_links where token = p_token;
  if l.token is null then raise exception 'This payment link is not valid.' using errcode = 'P0002'; end if;
  update public.initial_fee_links set last_opened_at = now() where token = l.token;
  select * into a from public.enrollment_applications where id = l.application_id;
  select * into s from public.enrollment_students where id = l.student_id;
  select * into y from public.payments where application_id = a.id and source = 'stripe' and status = 'paid' order by paid_at desc limit 1;
  return jsonb_build_object('kind', 'initial_fees', 'firstName', coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'Student'),
    'reference', coalesce(nullif(a.reference, ''), left(a.id::text, 8)),
    'cancelled', a.status in ('withdrawn', 'rejected'),
    'fees', public.initial_fees_json(a.id, false) - 'gate' - 'canManage' - 'log' - 'refunds',
    'lastPayment', case when y.id is not null then jsonb_build_object('paidAt', y.paid_at, 'amountCents', y.amount_paid_cents, 'receiptNumber', y.receipt_number) end);
end $$;

/** Stripe Checkout sessions of this link's unpaid payments other than the one for p_amount (the payments function expires them first). */
create or replace function public.initial_fee_link_stale_sessions(p_token text, p_amount bigint) returns jsonb
language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('connectionId', y.connection_id, 'sessionId', y.stripe_checkout_session_id)), '[]'::jsonb)
  from public.initial_fee_links l join public.payments y on y.application_id = l.application_id
  where l.token = p_token and y.source = 'stripe' and y.status in ('open', 'pending', 'failed') and y.stripe_checkout_session_id is not null
    and y.connection_id is not null and y.amount_cents <> p_amount;
$$;

/** The payment to open Checkout for: the amount the applicant chose, within what the link accepts (first part or more, up to the balance). */
create or replace function public.initial_fee_link_payment(p_token text, p_amount bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare l public.initial_fee_links; a public.enrollment_applications; t jsonb; y public.payments; v_inv public.student_invoices; v_id uuid; s public.enrollment_students;
begin
  select * into l from public.initial_fee_links where token = p_token;
  if l.token is null then raise exception 'This payment link is not valid.' using errcode = 'P0002'; end if;
  select * into a from public.enrollment_applications where id = l.application_id for update;
  if a.status in ('withdrawn', 'rejected') then raise exception 'This application is closed: nothing is due.' using errcode = '22023'; end if;
  t := public.initial_fee_totals(a.id);
  if (t->>'balanceCents')::bigint <= 0 then raise exception 'Nothing is due: your initial fees are paid. Thank you.' using errcode = '22023'; end if;
  if p_amount is null or p_amount < (t->>'minPayCents')::bigint or p_amount > (t->>'maxPayCents')::bigint then
    raise exception 'Choose an amount from % to %.', public.payment_money((t->>'minPayCents')::bigint), public.payment_money((t->>'maxPayCents')::bigint) using errcode = '22023';
  end if;
  select * into y from public.payments where application_id = a.id and source = 'stripe' and status = 'processing' limit 1;
  if y.id is not null then raise exception 'A card payment is being processed. Check back shortly.' using errcode = '55000'; end if;
  update public.payments set status = 'canceled', checkout_url = null, checkout_expires_at = null, updated_at = now()
   where application_id = a.id and source = 'stripe' and status in ('pending', 'open', 'failed') and amount_cents <> p_amount;
  select * into y from public.payments where application_id = a.id and source = 'stripe' and status in ('pending', 'open', 'failed') and amount_cents = p_amount order by created_at desc limit 1;
  if y.id is not null then return y.id; end if;
  select * into v_inv from public.initial_fee_invoices(a.id) x where x.balance_cents > 0 limit 1;
  select * into s from public.enrollment_students where id = l.student_id;
  insert into public.payments(subject_type, subject_id, description, amount_cents, currency, timing, status, fee_type, student_id, course_id, application_id, invoice_id,
    source, tenant_id, payer_email, method)
  values ('other', gen_random_uuid(), left('Initial fees · ' || coalesce(nullif(a.reference, ''), left(a.id::text, 8)), 250), p_amount::integer, 'aud', 'independent', 'pending',
    'enrolment', s.id, v_inv.course_id, a.id, v_inv.id, 'stripe', a.tenant_id, s.email, 'stripe')
  returning id into v_id;
  return v_id;
end $$;

-- ------------------------------------------------------------------ reminders (from the daily payment job)
/** 3 days (finance.plan_reminder_days) and 1 day before the due date, then every finance.plan_warning_working_days working days while overdue. */
create or replace function public.initial_fees_reminders_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; t jsonb; v_due date; v_today date := public.course_intake_today(); v_stage text; v_last timestamptz; n integer := 0;
  v_before integer := greatest(2, public.rule_int('finance.plan_reminder_days', 3)); v_gap integer := greatest(1, public.rule_int('finance.plan_warning_working_days', 5));
begin
  for r in select distinct v.application_id from public.student_invoices v join public.enrollment_applications a on a.id = v.application_id
            where v.initial_fee and not v.is_void and v.balance_cents > 0 and a.status not in ('withdrawn', 'rejected') loop
    t := public.initial_fee_totals(r.application_id);
    continue when t->>'state' not in ('due', 'split_waiting', 'split');
    v_due := case when t->>'state' = 'split' then (t->'split'->>'remainderDueDate')::date else (t->>'dueDate')::date end;
    v_stage := case when v_today = v_due - v_before then 'before_' || v_before || 'd' when v_today = v_due - 1 then 'before_1d' when v_today > v_due then 'overdue' end;
    continue when v_stage is null;
    if v_stage = 'overdue' then
      select max(e.created_at) into v_last from public.initial_fee_events e
       where e.application_id = r.application_id and e.kind = 'reminder' and e.detail->>'stage' = 'overdue' and e.detail->>'dueDate' = v_due::text;
      continue when v_last is not null and public.finance_working_days_between((v_last at time zone 'Australia/Melbourne')::date, v_today) < v_gap;
    else
      continue when exists (select 1 from public.initial_fee_events e where e.application_id = r.application_id and e.kind = 'reminder'
                              and e.detail->>'stage' = v_stage and e.detail->>'dueDate' = v_due::text);
    end if;
    if public.initial_fees_mail(r.application_id, case when v_stage = 'overdue' then 'overdue' else 'before' end) > 0 then
      perform public.initial_fee_log(r.application_id, 'reminder', case when v_stage = 'overdue' then 'Overdue reminder sent' else 'Reminder sent (' || replace(v_stage, '_', ' ') || ')' end
        || ': ' || public.payment_money(case when t->>'state' = 'split_waiting' then (t->>'dueNowCents')::bigint else (t->>'balanceCents')::bigint end) || ' due ' || to_char(v_due, 'DD/MM/YYYY'),
        jsonb_build_object('stage', v_stage, 'dueDate', v_due), 'Skyline (scheduled)');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------------ the Qualification: the same invoices and payments
create or replace function public.initial_fee_link_qualification() returns trigger
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if new.application_id is null or new.archived_at is not null then return null; end if;
  update public.student_invoices set intake_enrolment_id = new.id, updated_at = now()
   where application_id = new.application_id and initial_fee and course_id = new.course_id and intake_enrolment_id is null;
  get diagnostics n = row_count;
  if n > 0 then
    update public.payments y set intake_enrolment_id = new.id, updated_at = now()
     where y.application_id = new.application_id and y.intake_enrolment_id is null
       and (y.invoice_id is null or y.invoice_id in (select v.id from public.student_invoices v where v.application_id = new.application_id and v.course_id = new.course_id));
    perform public.initial_fee_log(new.application_id, 'linked', 'Initial fees now also show on the student''s Qualification (' || coalesce((select code from public.cms_courses where id = new.course_id), 'course') || ')',
      jsonb_build_object('enrolment', new.id, 'invoices', n), 'Skyline');
  end if;
  return null;
end $$;
drop trigger if exists intake_enrolments_initial_fees on public.intake_enrolments;
create trigger intake_enrolments_initial_fees after insert or update of application_id, archived_at on public.intake_enrolments for each row execute function public.initial_fee_link_qualification();

-- ------------------------------------------------------------------ withdrawn / rejected before the CoE / VoE: cancel unpaid, refund paid
create or replace function public.initial_fees_close(p_application uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.student_invoices; cn uuid; v_cancel bigint := 0; v_paid bigint; v_id uuid; a public.enrollment_applications; v_word text := case p_status when 'rejected' then 'rejected' else 'withdrawn' end;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.archived_at is null) then return; end if; -- after the CoE: 05D as usual
  for v in select * from public.initial_fee_invoices(p_application) x where x.balance_cents > 0 for update loop
    if v.paid_cents = 0 and v.credited_cents = 0 then
      update public.student_invoices set is_void = true, updated_at = now() where id = v.id;
    else
      insert into public.finance_credit_notes(student_id, enrolment_id, invoice_id, kind, amount_cents, reason, status, source_type, created_by_name, submitted_at, applied_at)
      values (v.student_id, null, v.id, 'reduction', v.balance_cents, 'Application ' || v_word || ' before the CoE / VoE: unpaid initial fees cancelled', 'applied', 'staff', 'Skyline', now(), now())
      returning id into cn;
      insert into public.finance_credit_applications(credit_note_id, invoice_id, amount_cents, reason) values (cn, v.id, v.balance_cents, 'Initial fees cancelled');
      perform public.student_invoice_recalc(v.id);
    end if;
    v_cancel := v_cancel + v.balance_cents;
  end loop;
  update public.initial_fee_splits set cancelled_at = now(), cancelled_by_name = 'Skyline', cancel_reason = 'Application ' || v_word where application_id = p_application and cancelled_at is null;
  if v_cancel > 0 then
    perform public.initial_fee_log(p_application, 'cancelled', 'Application ' || v_word || ': unpaid initial fees of ' || public.payment_money(v_cancel) || ' cancelled',
      jsonb_build_object('cancelledCents', v_cancel, 'status', p_status), 'Skyline');
  end if;
  select coalesce(sum(public.payment_net_cents(y)), 0) into v_paid from public.payments y where y.application_id = p_application and (y.ledger or y.subject_type = 'sign_request') and y.status in ('paid', 'refunded');
  if v_paid > 0 and not exists (select 1 from public.finance_refunds f where f.application_id = p_application and f.status not in ('rejected', 'cancelled')) then
    v_id := public.finance_refund_create_application(p_application, v_paid, 'Application ' || v_word || ' before the CoE / VoE: initial fees paid (' || public.payment_money(v_paid) || ').');
    perform public.initial_fee_log(p_application, 'refund', 'Refund request ' || (select number from public.finance_refunds where id = v_id) || ' for ' || public.payment_money(v_paid)
      || ' (05D: RTO Manager assesses, CEO approves)', jsonb_build_object('refund', v_id, 'amountCents', v_paid), 'Skyline');
  end if;
end $$;
create or replace function public.initial_fees_on_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('withdrawn', 'rejected') and old.status not in ('withdrawn', 'rejected') then perform public.initial_fees_close(new.id, new.status); end if;
  return null;
end $$;
drop trigger if exists enrollment_applications_initial_fees on public.enrollment_applications;
create trigger enrollment_applications_initial_fees after update of status on public.enrollment_applications for each row execute function public.initial_fees_on_status();

-- ------------------------------------------------------------------ 05D for an application (no Qualification yet)
create or replace function public.finance_refundable_application_cents(p_application uuid, p_except uuid default null) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(public.payment_net_cents(y)) from public.payments y where y.application_id = p_application and (y.ledger or y.subject_type = 'sign_request') and y.status in ('paid', 'refunded')), 0)
    - coalesce((select sum(f.approved_cents - coalesce((select sum(t.amount_cents) from public.finance_refund_transactions t where t.refund_id = f.id and t.status = 'succeeded'), 0))
         from public.finance_refunds f where f.application_id = p_application and f.status = 'approved' and f.id is distinct from p_except), 0);
$$;
create or replace function public.finance_refund_create_application(p_application uuid, p_amount bigint, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; s public.enrollment_students; v_id uuid;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null or a.student_id is null then raise exception 'Application not found' using errcode = 'P0002'; end if;
  insert into public.finance_refunds(number, student_id, enrolment_id, application_id, source, requested_cents, reason, created_by_name)
  values ('SLIT-RF-' || lpad(nextval('public.finance_refund_seq')::text, 6, '0'), a.student_id, null, a.id, 'staff', p_amount, left(p_reason, 4000), 'Skyline')
  returning id into v_id;
  select * into s from public.enrollment_students where id = a.student_id;
  perform public.finance_notify_role('rto_manager', 'finance_refund_request', format('Refund request: %s', s.full_name),
    format(E'%s (application %s) %s. Assess it: %s', s.full_name, coalesce(nullif(a.reference, ''), left(a.id::text, 8)), p_reason,
      public.support_site_origin() || '/admin/finance/payments?view=refunds&open=' || v_id));
  return v_id;
end $$;


-- ------------------------------------------------------------------ the offer letter: signing takes no payment

CREATE OR REPLACE FUNCTION public.notification_delivery_offer_signing(p_id uuid, p_lease uuid, p_pages integer DEFAULT NULL::integer, p_original_stored boolean DEFAULT false, p_site text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare x public.notification_deliveries; o public.admission_event_outbox; l public.enrollment_offer_letters; a public.enrollment_applications; r hr.sign_requests; c hr.sign_recipients;
 v_text text;
 st public.cms_settings; v_days integer; v_contact jsonb; v_layout jsonb; f jsonb; v_id uuid; v_token text; v_resend boolean;
begin
 select * into x from public.notification_deliveries y where y.id = p_id and y.lease_token = p_lease and y.state = 'sending' and y.event = 'offer_letter_issued' and y.signing;
 if not found then return null; end if;
 select * into o from public.admission_event_outbox b where b.id = x.outbox_id;
 select * into l from public.enrollment_offer_letters z where z.id = coalesce((o.payload->>'letter')::uuid,
   (select q.id from public.enrollment_offer_letters q where q.application_id = x.application_id order by q.issued_at desc limit 1)) for update;
 if not found then return null; end if;
 select * into a from public.enrollment_applications where id = l.application_id;
 if l.accepted_at is not null or a.status <> 'offer_issued' or l.id <> (select q.id from public.enrollment_offer_letters q where q.application_id = a.id order by q.issued_at desc limit 1) then
  return jsonb_build_object('closed', true);
 end if;
 v_resend := coalesce((o.payload->>'resend')::boolean, false);
 select * into st from public.cms_settings s where s.tenant_id is not distinct from a.tenant_id order by s.id limit 1;
 if not found then select * into st from public.cms_settings s order by s.id limit 1; end if;
 v_days := greatest(public.rule_int('admissions.offer_validity_days', coalesce(st.offer_validity_days, 30)), 1);
 v_contact := public.application_student_contact(a.id);
 select * into r from hr.sign_requests q where q.offer_letter_id = l.id and q.state in ('draft', 'sent', 'viewed', 'partial') order by q.created_at desc limit 1 for update;
 if found and r.state <> 'draft' and r.expires_at <= now() then
  update hr.sign_requests set state = 'expired', expired_at = now() where id = r.id;
  perform hr.sign_stop(r.id, true);
  perform hr.sign_event(r.id, 'expired');
  r := null;
 end if;
 if r.id is null then
  if l.sign_layout is null and o.created_at > now() - interval '3 minutes' then return jsonb_build_object('wait', true); end if;
  v_layout := coalesce(l.sign_layout, public.offer_letter_default_layout(coalesce(p_pages, 1)));
  v_id := gen_random_uuid();
  insert into hr.sign_requests(id, title, recipient_name, recipient_email, original_path, original_hash, state, created_by, reference, signing_mode, subject_type, subject_id, tenant_id,
    category, expiry_days, reminder_days, offer_letter_id, require_code)
  values (v_id, left(coalesce(nullif(btrim(l.template_name), ''), 'Letter of Offer'), 200), left(v_contact->>'name', 150), v_contact->>'email', v_id::text || '/original.pdf', l.sha256, 'draft',
    coalesce(l.issued_by, '00000000-0000-0000-0000-000000000000'::uuid), 'SLIT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('hr.sign_reference_seq')::text, 6, '0'), 'sequential',
    case when a.student_id is not null then 'student' end, a.student_id, a.tenant_id, 'student_offer_letter', v_days, 0, l.id, true)
  returning * into r;
  insert into hr.sign_recipients(request_id, role_key, role_label, name, email, signing_order, required, state)
  values (r.id, 'student', 'Student', left(v_contact->>'name', 150), v_contact->>'email', 1, true, 'pending') returning * into c;
  for f in select * from jsonb_array_elements(v_layout) loop
   if p_pages is not null and (f->>'page')::integer > p_pages then continue; end if;
   insert into hr.sign_fields(request_id, recipient_id, type, page, x, y, w, h, required, label)
   values (r.id, c.id, f->>'type', (f->>'page')::integer, (f->>'x')::numeric, (f->>'y')::numeric, (f->>'w')::numeric, (f->>'h')::numeric, true, left(coalesce(f->>'label', ''), 120));
  end loop;
  update public.enrollment_offer_letters set signing_request_id = r.id where id = l.id;
  perform hr.sign_event(r.id, 'created', null, null, jsonb_build_object('offer_letter', l.id, 'application', a.reference, 'layout', case when l.sign_layout is null then 'default' else 'letter' end));
  -- INITIAL-FEES (owner 2026-12-11): the signing request takes no payment; the initial fees are invoiced and emailed once the offer is accepted.
 end if;
 if r.state = 'draft' then
  if not p_original_stored then return jsonb_build_object('needs_original', true, 'request_id', r.id, 'path', r.original_path, 'hash', r.original_hash); end if;
  update hr.sign_requests set state = 'sent', sent_at = now(),
   expires_at = greatest(l.issued_at + make_interval(days => v_days), now() + make_interval(days => greatest(1, public.rule_int('admissions.offer_link_minimum_days', 1)))) where id = r.id returning * into r;
  update hr.sign_recipients set state = 'sent', sent_at = now(), last_notified_at = now() where request_id = r.id and state = 'pending';
  perform hr.sign_event(r.id, 'sent');
 elsif v_resend and r.expires_at < now() + make_interval(days => greatest(1, public.rule_int('admissions.offer_link_minimum_days', 1))) then
  update hr.sign_requests set expires_at = now() + make_interval(days => v_days) where id = r.id returning * into r;
 end if;
 select * into c from hr.sign_recipients where request_id = r.id order by signing_order, id limit 1;
 delete from hr.sign_tokens where recipient_id = c.id; -- one live link per offer: the newest email's
 v_token := encode(extensions.gen_random_bytes(32), 'hex');
 insert into hr.sign_tokens(token_hash, recipient_id) values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), c.id);
 update hr.sign_recipients set last_notified_at = now() where id = c.id;
 perform hr.sign_event(r.id, case when v_resend then 'resent' else 'link_emailed' end, c.id, null, jsonb_build_object('delivery', x.id, 'to', c.email));
 if coalesce(p_site, '') ~ '^https?://[^\s/"<>]+(/[^\s"<>]*)?$' then
  v_text := x.body || E'\n\nReview and sign your offer (no sign-in needed): ' || rtrim(p_site, '/') || '/sign#t=' || v_token
   || E'\n\nThis link is personal to you; please do not forward it. It works until '
   || to_char(r.expires_at at time zone (select public.institution_tz()), 'FMDD FMMonth YYYY') || '. A copy of the letter is attached.'
   || case when l.payment_amount_cents is not null then E'\n\nAfter you sign, we email your initial fees of ' || upper(coalesce(l.payment_currency, 'aud')) || ' ' || to_char(l.payment_amount_cents / 100.0, 'FM999,999,990.00') || ' with a link to pay them.' else '' end;
 end if;
 return jsonb_build_object('token', v_token, 'expiresAt', r.expires_at, 'title', r.title, 'reference', coalesce(nullif(a.reference, ''), left(a.id::text, 8)), 'studentName', c.name,
  'institution', coalesce((select t.name from public.tenants t where t.id = a.tenant_id), 'Skyline Institute of Technology'),
  'text', v_text, 'html', case when v_text is not null then public.email_html_wrap(x.tenant_id, x.subject, v_text) end);
end $function$;

CREATE OR REPLACE FUNCTION public.offer_letter_payment_required(l enrollment_offer_letters)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  -- INITIAL-FEES (owner 2026-12-11): the signing page never asks for a payment; the initial fees are paid through the application's pay link.
  select false and l.id is not null;
$function$;

CREATE OR REPLACE FUNCTION public.offer_deposit_reminders_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare l public.enrollment_offer_letters; p public.payments; a public.enrollment_applications; v_n integer := 0;
begin
  return 0; -- INITIAL-FEES (owner 2026-12-11): replaced by initial_fees_reminders_tick (the application's initial fees)
  for l in select q.* from public.enrollment_offer_letters q where q.deposit_auto_remind and q.accepted_at is not null and q.deposit_paid_at is null and q.signing_request_id is not null
    and q.id = (select z.id from public.enrollment_offer_letters z where z.application_id = q.application_id order by z.issued_at desc limit 1) loop
    select * into a from public.enrollment_applications where id = l.application_id;
    if a.status <> 'offer_accepted' then continue; end if;
    select * into p from public.payments q where q.subject_type = 'sign_request' and q.subject_id = l.signing_request_id and q.status in ('pending', 'open', 'failed') for update skip locked;
    if p.id is null or p.reminder_count >= public.rule_int('finance.deposit_automatic_reminder_cap', 3)
      or coalesce(p.last_reminder_at, l.accepted_at) > now() - make_interval(days => public.rule_int('finance.deposit_automatic_reminder_interval', 3)) then continue; end if;
    perform public.offer_deposit_mail(l.id, 'reminder', null);
    update public.payments set reminder_count = reminder_count + 1, last_reminder_at = now(), updated_at = now() where id = p.id returning * into p;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
    values (null, 'Automatic reminder', 'system', 'offer_deposit_reminder', 'application', a.id::text, a.id, a.agency_id, a.tenant_id,
      jsonb_build_object('letter', l.id, 'payment', p.id, 'count', p.reminder_count, 'auto', true));
    perform hr.sign_event(l.signing_request_id, 'payment_reminder', null, null, jsonb_build_object('count', p.reminder_count, 'auto', true));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION public.payment_initial_fees_invoice(p_letter uuid, p_payment uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.enrollment_offer_letters; a public.enrollment_applications; p public.payments; ac record; v_scope uuid; v_enrol bigint; v_enrol_gst bigint; v_mat bigint;
  v_mat_gst bigint; v_enrol_label text; v_id uuid; v_left bigint; n integer := 0; v_q uuid;
begin
  select * into l from public.enrollment_offer_letters where id = p_letter;
  select * into a from public.enrollment_applications where id = l.application_id;
  select * into p from public.payments where id = p_payment;
  if l.id is null or a.student_id is null or p.id is null then return 0; end if;
  -- INITIAL-FEES (owner 2026-12-11): a deposit paid through an older signing request pays the application's initial-fees invoices when they exist
  if exists (select 1 from public.student_invoices v where v.application_id = a.id and v.initial_fee) then
    v_left := coalesce(p.amount_paid_cents, p.amount_cents) - coalesce((select sum(x.amount_cents) from public.payment_allocations x where x.payment_id = p.id), 0);
    update public.payments set application_id = a.id where id = p.id and application_id is null;
    for ac in select v.id, v.balance_cents from public.initial_fee_invoices(a.id) v where v.balance_cents > 0 loop
      exit when v_left <= 0;
      insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (p.id, ac.id, least(v_left, ac.balance_cents), 'Initial fees paid after signing');
      v_left := v_left - least(v_left, ac.balance_cents);
      perform public.student_invoice_recalc(ac.id);
      n := n + 1;
    end loop;
    perform public.initial_fee_log(a.id, 'paid', 'Deposit paid through the offer signing page: ' || public.payment_money(coalesce(p.amount_paid_cents, p.amount_cents)::bigint),
      jsonb_build_object('payment', p.id), 'Applicant (signing page)');
    return n;
  end if;
  v_left := coalesce(p.amount_paid_cents, p.amount_cents) - coalesce((select sum(x.amount_cents) from public.payment_allocations x where x.payment_id = p.id), 0);
  for ac in select x.course_id, x.intake_id, c.code from public.enrollment_application_courses x join public.cms_courses c on c.id = x.course_id
             where x.application_id = a.id order by x.created_at, x.id loop
    v_scope := case when ac.intake_id is not null and exists (select 1 from public.course_fee_items f where f.intake_id = ac.intake_id) then ac.intake_id end;
    select coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           (array_agg(f.label order by f.sort) filter (where f.item_type in ('application', 'enrolment')))[1]
      into v_enrol, v_enrol_gst, v_mat, v_mat_gst, v_enrol_label
    from public.course_fee_items f where f.course_id = ac.course_id and f.intake_id is not distinct from v_scope;
    -- no fee items: the course's fee setup (the letter's other source), GST-free
    if v_enrol + v_mat <= 0 then
      select round(coalesce(fs.enrolment_fee, 0) * 100)::bigint, 0, round(coalesce(fs.material_fee, 0) * 100)::bigint, 0 into v_enrol, v_enrol_gst, v_mat, v_mat_gst
      from public.course_fee_setups fs where fs.course_id = ac.course_id and (fs.intake_id is null or fs.intake_id = ac.intake_id) order by fs.intake_id nulls last limit 1;
      v_enrol := coalesce(v_enrol, 0); v_mat := coalesce(v_mat, 0); v_enrol_gst := 0; v_mat_gst := 0;
    end if;
    continue when v_enrol + v_mat <= 0;
    select e.id into v_q from public.intake_enrolments e where e.application_id = a.id and e.course_id = ac.course_id and e.archived_at is null limit 1;
    perform set_config('skyline.payment_plan', 'on', true);
    insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source, kind, application_id, initial_fee)
    values (a.tenant_id, a.student_id, v_q, ac.course_id, public.student_invoice_next_number(), public.course_intake_today(), public.course_intake_today(),
            left('Initial fees · ' || coalesce(ac.code, ''), 300), 'manual', 'non_tuition', a.id, true)
    returning id into v_id;
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    select v_id, x.descr, x.ft, 1, x.amt, x.amt, x.gst, x.srt, public.course_intake_today()
    from (values (coalesce(nullif(btrim(v_enrol_label), ''), 'Application / Enrolment fee'), 'enrolment', v_enrol, v_enrol_gst, 1),
                 ('Material fee', 'materials', v_mat, v_mat_gst, 2)) x(descr, ft, amt, gst, srt)
    where x.amt > 0;
    perform set_config('skyline.payment_plan', '', true);
    perform public.student_invoice_recalc(v_id);
    if v_left > 0 then
      insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (p.id, v_id, least(v_left, v_enrol + v_mat), 'Initial fees paid after signing');
      v_left := v_left - least(v_left, v_enrol + v_mat);
      perform public.student_invoice_recalc(v_id);
    end if;
    n := n + 1;
  end loop;
  return n;
end $function$;


-- ------------------------------------------------------------------ Issue CoE / VoE: the initial fees gate

CREATE OR REPLACE FUNCTION public.issue_coe_voe_check(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; reg public.enrollment_registrations; v_items jsonb := '[]'::jsonb; v_deposit boolean; v_res text; v_usi_ok boolean; v_cancelled text;
begin
 select * into a from public.enrollment_applications where id = p_application;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 v_items := v_items || jsonb_build_object('key', 'status', 'ok', a.status = 'offer_accepted', 'label', 'The offer is accepted',
   'detail', case when a.status = 'offer_accepted' then 'Offer accepted' else 'The application is ' || public.portal_status_label(a.status) end);
 v_items := v_items || jsonb_build_object('key', 'student', 'ok', public.application_student_active(a.id), 'label', 'The student is active',
   'detail', case when public.application_student_active(a.id) then 'Active' else 'This student is disabled, so their applications are locked' end);
 -- INITIAL-FEES (owner 2026-12-11): paid in full, or the split's first part received, or an Admin / RTO Manager override (Fees on the application).
 v_deposit := not (public.initial_fee_gate(a.id)->>'ok')::boolean;
 v_items := v_items || jsonb_build_object('key', 'initial_fees', 'ok', not v_deposit, 'label', 'Initial fees paid (or the split''s first part received)',
   'detail', public.initial_fee_gate(a.id)->>'detail', 'link', 'fees');
 v_items := v_items || jsonb_build_object('key', 'issued', 'ok', not exists (select 1 from public.enrollment_coe_documents c where c.application_id = a.id and c.superseded_at is null and c.issued_at is not null),
   'label', 'No CoE / VoE issued yet', 'detail', 'A CoE / VoE already issued for this application cannot be issued again');
 -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): the placement after the CoE needs a verified USI, so it is checked before Issue; no configurable value.
 v_usi_ok := not public.student_usi_needs_verified(a.student_id) or public.student_usi_verified(a.student_id);
 v_items := v_items || jsonb_build_object('key', 'usi', 'ok', v_usi_ok, 'label', 'The USI is verified', 'link', 'usi',
   'detail', case when v_usi_ok and coalesce((select s.is_test from public.enrollment_students s where s.id = a.student_id), false) and not public.student_usi_verified(a.student_id)
     then 'TEST student, USI test environment not configured: placed without a verified USI (logged)'
     when v_usi_ok then 'Verified with the USI Registry, or not needed' else 'Verify the student''s USI with the USI Registry first (USI panel): the student is placed in the intake only with a verified USI' end);
 v_cancelled := public.application_cancelled_qualification(a.id);
 v_items := v_items || jsonb_build_object('key', 'cancelled', 'ok', v_cancelled is null, 'label', 'No Cancelled Qualification in the way',
   'detail', coalesce(v_cancelled, 'None'));
 select * into reg from public.enrollment_registrations where application_id = a.id and state <> 'cancelled' order by (state = 'verified') desc, created_at desc limit 1;
 select s.residency_status into v_res from public.enrollment_students s where s.id = a.student_id;
 return jsonb_build_object('ready', not exists (select 1 from jsonb_array_elements(v_items) x where not (x->>'ok')::boolean), 'items', v_items,
   'registration', case when reg.id is null then jsonb_build_object('state', 'none') else jsonb_build_object('id', reg.id, 'state', reg.state, 'coeNumber', reg.coe_number) end,
   'numberPattern', case when reg.state = 'verified' then null else '^[A-Z0-9-]{6,20}$' end,
   -- COE-DOMESTIC-GUARD: a domestic student (citizen / NZ / PR) gets a VoE only; the drawer offers VoE and says why.
   'domestic', coalesce(v_res in ('australian_citizen', 'nz_citizen', 'permanent_resident'), false),
   'residencyNote', case v_res when 'australian_citizen' then 'an Australian citizen' when 'nz_citizen' then 'a New Zealand citizen' when 'permanent_resident' then 'an Australian permanent resident' end,
   'registrationNote', case when reg.state = 'verified' then 'Registration verified (CoE ' || coalesce(reg.coe_number, '') || ').'
     else 'The registration is recorded and verified when you issue: the CoE / VoE number and the uploaded PDF are its evidence (Registrations lists it).' end);
end $function$;

CREATE OR REPLACE FUNCTION public.issue_coe_voe(p_application uuid, p_kind text, p_number text, p_issue_date date, p_file_name text, p_content text, p_note text DEFAULT ''::text, p_notify boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; reg public.enrollment_registrations; v_out jsonb; v_hist uuid; v_coe text := upper(btrim(coalesce(p_number, '')));
  v_recorded boolean := false; v_reg uuid;
begin
 select * into a from public.enrollment_applications where id = p_application;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 -- rule-policy: technical initial-fees 2026-12-11 owner (INITIAL-FEES): Issue CoE / VoE needs the initial fees paid or the split's first part received (or an override).
 if not (public.initial_fee_gate(a.id)->>'ok')::boolean then
  raise exception 'Initial fees: %. Record the payment, split the fees or override (Fees on the application).', public.initial_fee_gate(a.id)->>'detail' using errcode = '23514';
 end if;
 perform public.course_enrolment_guard_application(a.id, 'coe_voe'); -- COURSE-ENROLMENT-PAUSE
 if not exists (select 1 from public.application_status_transitions t where t.from_status = a.status and t.kind = 'coe' and t.is_active and t.allowed_roles && public.application_caller_roles()) then
  raise exception 'Issue CoE / VoE is not available while the application is %', public.portal_status_label(a.status) using errcode = '22023';
 end if;
 -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): the CoE goes out only when the placement after it can succeed; no configurable value.
 if public.student_usi_needs_verified(a.student_id) and not public.student_usi_verified(a.student_id) then
  raise exception 'Verify the student''s USI with the USI Registry first (USI panel): the student is placed in the intake only with a verified USI' using errcode = '23514';
 end if;
 if public.application_cancelled_qualification(a.id) is not null then
  raise exception '%', public.application_cancelled_qualification(a.id) using errcode = '23514';
 end if;
 if v_coe = '' or char_length(v_coe) > 40 then raise exception 'Enter the CoE / VoE number' using errcode = '22023'; end if;
 if p_issue_date is null or p_issue_date > current_date + 1 then raise exception 'Enter the issue date (today or earlier)' using errcode = '22023'; end if;
 select * into reg from public.enrollment_registrations where application_id = a.id and state = 'verified' order by created_at desc limit 1;
 if not found then
  -- rule-policy: technical coe-records-registration 2026-12-07 owner (COE-RECORDS-REGISTRATION): Issue CoE / VoE records the verified registration from the number and the PDF; no configurable value.
  if v_coe !~ '^[A-Z0-9-]{6,20}$' then
   raise exception 'The CoE / VoE number must be 6-20 letters, digits or hyphens (it is recorded as the registration''s CoE number)' using errcode = '22023';
  end if;
  select r.id into v_reg from public.enrollment_registrations r where r.application_id = a.id and r.state in ('draft', 'lodged') order by r.created_at desc limit 1;
  if v_reg is null then v_reg := public.portal_registration_create(a.id, 'Recorded by Issue CoE / VoE'); end if;
  if (select r.state from public.enrollment_registrations r where r.id = v_reg) = 'draft' then
   perform public.portal_registration_transition(v_reg, 'lodged', null, 'Lodged with Issue CoE / VoE');
  end if;
  perform public.portal_registration_add_evidence(v_reg, 'coe_document', left(case when p_kind = 'voe' then 'VoE ' else 'CoE ' end || v_coe || ' issued '
    || to_char(p_issue_date, 'DD/MM/YYYY') || ': the PDF ' || btrim(coalesce(p_file_name, '')) || ' was uploaded with Issue CoE / VoE', 500), null);
  perform public.portal_registration_transition(v_reg, 'verified', v_coe, 'Verified with Issue CoE / VoE');
  select * into reg from public.enrollment_registrations where id = v_reg;
  v_recorded := true;
 end if;
 perform public.portal_coe_document_upload(reg.id, p_kind, p_file_name, p_content);
 update public.enrollment_coe_documents set document_number = btrim(p_number), issue_date = p_issue_date
  where application_id = a.id and registration_id = reg.id and superseded_at is null and issued_at is null;
 perform set_config('portal.status_notify', case when p_notify then 'on' else 'off' end, true);
 perform set_config('qualification.enrolment_date', p_issue_date::text, true);
 v_out := public.portal_coe_voe_issue(a.id, left(concat_ws(' — ', upper(p_kind) || ' ' || btrim(p_number) || ' issued ' || to_char(p_issue_date, 'DD/MM/YYYY'), nullif(btrim(coalesce(p_note, '')), '')), 300));
 perform set_config('portal.status_notify', '', true);
 perform set_config('qualification.enrolment_date', '', true);
 select h.id into v_hist from public.enrollment_application_status_history h where h.application_id = a.id and h.new_status = 'coe_issued' order by h.created_at desc limit 1;
 update public.enrollment_application_status_history set action_key = 'issue_coe', payload = jsonb_build_object('kind', p_kind, 'number', btrim(p_number), 'issue_date', p_issue_date, 'document', v_out->>'documentId')
  where id = v_hist;
 return v_out || jsonb_build_object('registration', reg.id, 'registrationRecorded', v_recorded);
end $function$
;

CREATE OR REPLACE FUNCTION public.portal_coe_voe_issue(p_application uuid, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; r public.enrollment_registrations; d public.enrollment_coe_documents; v_actor text;
  v_date date; v_notify text;
begin
  a := public.portal_registration_authority(p_application);
  perform public.course_enrolment_guard_application(a.id, 'coe_voe'); -- COURSE-ENROLMENT-PAUSE
  if a.status <> 'offer_accepted' then raise exception 'The offer must be accepted before the CoE / VoE is issued' using errcode = '22023'; end if;
  select * into r from public.enrollment_registrations where application_id = a.id and state = 'verified';
  if not found then raise exception 'A verified registration is required before the CoE / VoE is issued' using errcode = '22023'; end if;
  select * into d from public.enrollment_coe_documents where application_id = a.id and registration_id = r.id and superseded_at is null and issued_at is null for update;
  if not found then raise exception 'Upload the CoE / VoE PDF before issuing it' using errcode = '22023'; end if;
  if not (public.initial_fee_gate(a.id)->>'ok')::boolean then -- INITIAL-FEES (owner 2026-12-11)
    raise exception 'Initial fees: %. Record the payment, split the fees or override (Fees on the application).', public.initial_fee_gate(a.id)->>'detail' using errcode = '23514'; end if;
  -- The existing status command: reviewer check, workflow graph, audit and the coe_voe_issued outbox event with its recipients.
  perform public.portal_set_application_status(a.id, 'coe_issued', left(coalesce(p_note, ''), 300));
  update public.enrollment_coe_documents set issued_at = now(), issued_by = auth.uid() where id = d.id;
  v_actor := coalesce((select p.full_name from public.portal_profiles p where p.auth_user_id = auth.uid() limit 1), (select c.name from public.cms_users c where c.auth_user_id = auth.uid() limit 1), auth.jwt()->>'email', 'Reviewer');
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), v_actor, 'slit_admin', 'coe_voe_issue', 'coe_document', d.id::text, a.id, jsonb_build_object('kind', d.kind, 'sizeBytes', d.size_bytes, 'registration', r.id));
  -- rule-policy: technical awaiting-induction 2026-12-07 owner (AWAITING-INDUCTION): the CoE / VoE moves the application to Awaiting induction at once; enrolment date = the issue date; no configurable value.
  v_date := coalesce(nullif(current_setting('qualification.enrolment_date', true), '')::date, d.issue_date, public.course_intake_today());
  v_notify := current_setting('portal.status_notify', true);
  perform set_config('qualification.enrolment_date', v_date::text, true);
  perform set_config('portal.status_notify', 'off', true);
  perform public.portal_set_application_status(a.id, 'awaiting_induction', left('Awaiting induction: the ' || case when d.kind = 'voe' then 'VoE' else 'CoE' end
    || ' was recorded — Enrolment date ' || to_char(v_date, 'DD/MM/YYYY'), 1000));
  perform set_config('portal.status_notify', coalesce(v_notify, ''), true);
  perform set_config('qualification.enrolment_date', '', true);
  update public.enrollment_application_status_history set action_key = 'enrol', payload = jsonb_build_object('enrolment_date', v_date, 'automatic', true)
   where id = (select h.id from public.enrollment_application_status_history h where h.application_id = a.id and h.new_status = 'awaiting_induction' order by h.created_at desc limit 1);
  return jsonb_build_object('applicationId', a.id, 'documentId', d.id, 'kind', d.kind, 'status', 'awaiting_induction',
    'label', public.portal_status_label('awaiting_induction'), 'from', a.status, 'enrolmentDate', v_date);
end;
$function$
;


-- ------------------------------------------------------------------ the daily payment job also sends the initial fees reminders

CREATE OR REPLACE FUNCTION public.payment_plans_daily()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_today date := public.course_intake_today(); r record; n_issued integer := 0; n_reminders integer := 0; n_cases jsonb := '{}'::jsonb; v_out text; v public.student_invoices;
begin
  -- 1. invoices whose issue day has come (paused Qualifications wait)
  for r in select i.id from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
            where p.status = 'active' and i.stage = 'scheduled' and i.invoice_id is null and i.removed_at is null and i.excluded_at is null and i.issue_date <= v_today
              and not public.payment_enrolment_paused(p.intake_enrolment_id) order by i.issue_date, i.seq loop
    perform public.payment_plan_issue(r.id); n_issued := n_issued + 1;
  end loop;
  -- 2. reminders 3 calendar days and 24 hours before the due date (not while paused or held)
  for r in select i.*, p.intake_enrolment_id from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
            where p.status = 'active' and i.removed_at is null and i.excluded_at is null and i.amount_cents > 0 and i.kind = 'tuition' and i.invoice_id is not null
              and i.stage not in ('paid', 'closed', 'cancelled', 'waived') loop
    select * into v from public.student_invoices where id = r.invoice_id;
    continue when v.is_void or v.balance_cents = 0 or v.due_date <= v_today;
    continue when public.payment_enrolment_paused(r.intake_enrolment_id) or (public.payment_hold_active(r.intake_enrolment_id)).id is not null;
    if v.due_date - v_today <= 1 then
      perform public.payment_plan_notice(r.id, 'reminder_1d'); n_reminders := n_reminders + 1;
    elsif v.due_date - v_today <= public.rule_int('finance.plan_reminder_days', 3) then
      perform public.payment_plan_notice(r.id, 'reminder_3d'); n_reminders := n_reminders + 1;
    end if;
  end loop;
  -- 3. overdue cases (one per Qualification) and their payment requests
  for r in select distinct x.enrolment_id from (
              select v2.intake_enrolment_id as enrolment_id from public.student_invoices v2 where v2.kind = 'tuition' and not v2.is_void and v2.balance_cents > 0 and v2.due_date < v_today
              union select k.enrolment_id from public.payment_cases k where k.stage <> 'closed') x where x.enrolment_id is not null loop
    v_out := public.payment_case_run(r.enrolment_id);
    if v_out is not null then n_cases := jsonb_set(n_cases, array[v_out], to_jsonb(coalesce((n_cases->>v_out)::integer, 0) + 1)); end if;
    perform public.payment_request_refresh(r.enrolment_id);
  end loop;
  return jsonb_build_object('date', v_today, 'issued', n_issued, 'reminders', n_reminders, 'cases', n_cases, 'initialFeeReminders', public.initial_fees_reminders_tick()) || public.payment_finance_daily_extra();
end $function$;


-- ------------------------------------------------------------------ 05D refunds for an application (no Qualification)

CREATE OR REPLACE FUNCTION public.finance_refund_json(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('id', f.id, 'number', f.number, 'studentId', f.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'enrolmentId', f.enrolment_id,
    'courseCode', c.code, 'source', f.source, 'ticketId', f.ticket_id, 'requestedCents', f.requested_cents, 'reason', f.reason, 'status', f.status, 'assessedCents', f.assessed_cents,
    'assessmentNote', f.assessment_note, 'assessedBy', f.assessed_by_name, 'assessedAt', f.assessed_at, 'approvedCents', f.approved_cents, 'approvedAt', f.approved_at,
    'deadlineOn', f.deadline_on, 'late', f.status = 'approved' and f.deadline_on < public.course_intake_today(), 'completedAt', f.completed_at, 'createdAt', f.created_at,
    'executedCents', coalesce((select sum(t.amount_cents) from public.finance_refund_transactions t where t.refund_id = f.id and t.status = 'succeeded'), 0),
    'refundableCents', case when f.enrolment_id is null then public.finance_refundable_application_cents(f.application_id, f.id) else public.finance_refundable_cents(f.enrolment_id, f.id) end,
    'creditCents', case when f.enrolment_id is null then public.finance_refundable_application_cents(f.application_id) else public.finance_credit_cents(f.enrolment_id) end, 'applicationId', f.application_id,
    'transactions', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'paymentId', t.payment_id, 'receiptNumber', y.receipt_number, 'amountCents', t.amount_cents, 'method', t.method,
        'status', t.status, 'stripeRefundId', t.stripe_refund_id, 'reference', t.reference, 'refundedOn', t.refunded_on, 'failure', t.failure, 'by', t.executed_by_name, 'at', t.created_at)
        order by t.created_at) from public.finance_refund_transactions t join public.payments y on y.id = t.payment_id where t.refund_id = f.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'receiptNumber', y.receipt_number, 'method', y.method, 'paidAt', y.paid_at, 'netCents', public.payment_net_cents(y),
        'stripe', y.source = 'stripe' and y.stripe_payment_intent_id is not null) order by y.paid_at desc)
      from public.payments y where ((f.enrolment_id is not null and y.intake_enrolment_id = f.enrolment_id) or (f.enrolment_id is null and y.application_id = f.application_id)) and (y.ledger or f.enrolment_id is null) and y.status in ('paid', 'refunded') and public.payment_net_cents(y) > 0), '[]'::jsonb),
    'approvals', public.finance_approval_json('refund', f.id))
  from public.finance_refunds f join public.enrollment_students s on s.id = f.student_id left join public.intake_enrolments e on e.id = f.enrolment_id
  left join public.cms_courses c on c.id = coalesce(e.course_id, (select x.course_id from public.enrollment_application_courses x where x.application_id = f.application_id order by x.created_at limit 1)) where f.id = p_id;
$function$;

CREATE OR REPLACE FUNCTION public.finance_refund_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    select * into y from public.payments where id = nullif(d->>'paymentId', '')::uuid and ((f.enrolment_id is not null and intake_enrolment_id = f.enrolment_id) or (f.enrolment_id is null and application_id = f.application_id)) and (ledger or f.enrolment_id is null);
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
end $function$;

CREATE OR REPLACE FUNCTION public.finance_refund_prepare(p_refund uuid, p_payment uuid, p_amount bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.finance_refunds; y public.payments; v_left bigint; v_id uuid;
begin
  perform public.finance_require(array['accountant'], 'pay refunds');
  select * into f from public.finance_refunds where id = p_refund for update;
  if f.id is null or f.status <> 'approved' then raise exception 'Only an approved refund is paid.' using errcode = '22023'; end if;
  select * into y from public.payments where id = p_payment and ((f.enrolment_id is not null and intake_enrolment_id = f.enrolment_id) or (f.enrolment_id is null and application_id = f.application_id)) and (ledger or f.enrolment_id is null);
  if y.id is null then raise exception 'Choose a payment of this Qualification.' using errcode = '22023'; end if;
  if y.source <> 'stripe' or y.stripe_payment_intent_id is null then raise exception 'That payment was not made by card: record an electronic refund.' using errcode = '22023'; end if;
  if exists (select 1 from public.finance_refund_transactions x where x.refund_id = f.id and x.status = 'pending') then raise exception 'A refund transaction is still pending.' using errcode = '55000'; end if;
  v_left := f.approved_cents - coalesce((select sum(x.amount_cents) from public.finance_refund_transactions x where x.refund_id = f.id and x.status = 'succeeded'), 0);
  if p_amount is null or p_amount <= 0 or p_amount > v_left then raise exception 'Enter up to %.', public.payment_money(v_left) using errcode = '22023'; end if;
  if p_amount > public.payment_net_cents(y) then raise exception 'At most % of that payment can be refunded.', public.payment_money(public.payment_net_cents(y)) using errcode = '22023'; end if;
  insert into public.finance_refund_transactions(refund_id, payment_id, amount_cents, method, status, executed_by_name)
  values (f.id, y.id, p_amount, 'stripe', 'pending', public.payment_staff_name()) returning id into v_id;
  return jsonb_build_object('txId', v_id, 'connectionId', y.connection_id, 'paymentIntent', y.stripe_payment_intent_id, 'amountCents', p_amount, 'number', f.number);
end $function$;

CREATE OR REPLACE FUNCTION public.finance_decided_refund(p_id uuid, p_action text, p_outcome text, p_next_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.finance_refunds; v_room bigint;
begin
  select * into f from public.finance_refunds where id = p_id for update;
  if f.id is null or f.status <> 'pending_ceo' then return; end if;
  if p_outcome = 'approved' then
    v_room := case when f.enrolment_id is null then public.finance_refundable_application_cents(f.application_id, f.id) else public.finance_refundable_cents(f.enrolment_id, f.id) end;
    if f.assessed_cents > v_room then
      raise exception 'Only % of the Qualification''s credit can be refunded now: credit the invoices first (a refund credit note) or return it to the RTO Manager.', public.payment_money(v_room) using errcode = '22023';
    end if;
    -- The credit reserved by refund credit notes becomes this refund's reservation.
    update public.finance_credit_reservations set released_at = now(), released_reason = 'Taken over by refund ' || f.number
     where enrolment_id = f.enrolment_id and released_at is null and source_type = 'credit_note';
    if f.enrolment_id is not null then -- an application refund (before the Qualification) reserves nothing
      insert into public.finance_credit_reservations(enrolment_id, student_id, amount_cents, source_type, source_id) values (f.enrolment_id, f.student_id, f.assessed_cents, 'refund', f.id);
    end if;
    update public.finance_refunds set status = 'approved', approved_cents = f.assessed_cents, approved_at = now(),
      deadline_on = public.course_intake_today() + public.rule_int('finance.refund_deadline_days', 28) where id = f.id;
    perform public.finance_notify_role('accountant', 'finance_refund_approved', format('Refund to pay: %s %s', f.number, public.payment_money(f.assessed_cents)),
      format(E'Refund %s of %s was approved by the CEO. Pay it by %s.\n\nOpen: %s', f.number, public.payment_money(f.assessed_cents),
        public.payment_day(public.course_intake_today() + public.rule_int('finance.refund_deadline_days', 28)), public.support_site_origin() || '/admin/finance/payments?view=refunds&open=' || f.id));
  elsif p_outcome in ('rejected', 'returned') then
    update public.finance_refunds set status = case when p_outcome = 'returned' then 'requested' else 'rejected' end where id = f.id;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.finance_refund_tx_result(p_tx uuid, p_status text, p_stripe_id text, p_failure text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    if f.enrolment_id is null then perform public.initial_fees_mail(f.application_id, 'refund_done');
      perform public.initial_fee_log(f.application_id, 'refund', 'Refund ' || f.number || ' paid: ' || public.payment_money(f.approved_cents), jsonb_build_object('refund', f.id), 'Skyline');
    else
    perform public.finance_student_notice(f.student_id, f.enrolment_id, null, null, 'refund:' || f.id, 'refund_done', 'Your refund has been paid',
      format('Your refund %s of %s has been paid. It can take a few business days to reach your account.', f.number, public.payment_money(f.approved_cents)), true, f.approved_cents);
    end if;
  end if;
  perform public.finance_allocate(f.enrolment_id);
  return jsonb_build_object('status', t.status, 'refund', public.finance_refund_json(f.id));
end $function$;


-- ------------------------------------------------------------------ the offer is accepted: invoice the initial fees and email them
create or replace function public.initial_fees_on_offer_accepted() returns trigger
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if old.accepted_at is not null or new.accepted_at is null or new.deposit_paid_at is not null then return null; end if;
  if public.initial_fees_issue(new.application_id, 'accepted') > 0 then
    n := public.initial_fees_mail(new.application_id, 'issued');
    if n > 0 then perform public.initial_fee_log(new.application_id, 'emailed', 'Initial fees emailed with the pay link (' || n || case when n = 1 then ' email)' else ' emails: student and agent)' end,
      jsonb_build_object('emails', n), 'Skyline'); end if;
  end if;
  return null;
end $$;
drop trigger if exists enrollment_offer_letters_initial_fees on public.enrollment_offer_letters;
create trigger enrollment_offer_letters_initial_fees after update of accepted_at on public.enrollment_offer_letters for each row execute function public.initial_fees_on_offer_accepted();

-- ------------------------------------------------------------------ grants
revoke all on function public.initial_fee_log(uuid, text, text, jsonb, text), public.initial_fee_invoices(uuid), public.initial_fee_totals(uuid), public.initial_fee_gate(uuid),
  public.initial_fee_link_token(uuid), public.initial_fee_link_url(uuid), public.initial_fee_amounts(uuid), public.initial_fees_issue(uuid, text), public.initial_fee_allocate(uuid),
  public.initial_fees_mail(uuid, text, uuid), public.initial_fees_json(uuid, boolean), public.initial_fees_get(uuid), public.initial_fees_admin(uuid, text, jsonb),
  public.initial_fee_link_status(text), public.initial_fee_link_stale_sessions(text, bigint), public.initial_fee_link_payment(text, bigint), public.initial_fees_reminders_tick(),
  public.initial_fees_close(uuid, text), public.finance_refundable_application_cents(uuid, uuid), public.finance_refund_create_application(uuid, bigint, text),
  public.initial_fee_payment_paid(), public.initial_fee_link_qualification(), public.initial_fees_on_status(), public.initial_fees_on_offer_accepted(), public.initial_fee_events_append_only()
  from public, anon, authenticated;
grant execute on function public.initial_fees_get(uuid), public.initial_fees_admin(uuid, text, jsonb) to authenticated;
grant execute on function public.initial_fee_link_status(text), public.initial_fee_link_stale_sessions(text, bigint), public.initial_fee_link_payment(text, bigint) to service_role;

-- ------------------------------------------------------------------ data: earlier initial-fee invoices, then the deposits still unpaid
-- Invoices made by payment_initial_fees_invoice after a card deposit: mark them as the application's initial fees (and their Qualification).
update public.student_invoices v set application_id = l.application_id, initial_fee = true
  from public.payment_allocations x join public.payments p on p.id = x.payment_id join hr.sign_requests r on r.id = p.subject_id
  join public.enrollment_offer_letters l on l.id = r.offer_letter_id
 where x.invoice_id = v.id and p.subject_type = 'sign_request' and v.application_id is null and v.kind = 'non_tuition' and v.description like 'Initial fees%';
update public.payments p set application_id = l.application_id
  from hr.sign_requests r join public.enrollment_offer_letters l on l.id = r.offer_letter_id
 where p.subject_type = 'sign_request' and p.subject_id = r.id and p.status in ('paid', 'refunded') and p.application_id is null and l.deposit_paid_at is not null;
update public.student_invoices v set intake_enrolment_id = e.id
  from public.intake_enrolments e where v.initial_fee and v.intake_enrolment_id is null and e.application_id = v.application_id and e.course_id = v.course_id and e.archived_at is null;

-- Offers sent or signed with the deposit still unpaid: the signing page no longer asks for it; an accepted offer (before the CoE / VoE)
-- gets its unpaid initial fees on the application with the pay link, without any email now (the next scheduled reminder is the first notice).
do $inflight$
declare r record; n_removed integer := 0; n_moved integer := 0; n_later integer := 0;
begin
  for r in select p.subject_id from public.payments p join hr.sign_requests q on q.id = p.subject_id
            where p.subject_type = 'sign_request' and q.offer_letter_id is not null and p.status in ('pending', 'open', 'failed') loop
    perform hr.sign_payment_set(r.subject_id, null, null);
    n_removed := n_removed + 1;
  end loop;
  for r in select l.application_id, a.status from public.enrollment_offer_letters l join public.enrollment_applications a on a.id = l.application_id
            where l.accepted_at is not null and l.deposit_paid_at is null and coalesce(l.payment_amount_cents, 0) > 0
              and l.id = (select z.id from public.enrollment_offer_letters z where z.application_id = l.application_id order by z.issued_at desc limit 1)
              and not exists (select 1 from public.student_invoices v where v.application_id = l.application_id and v.initial_fee) loop
    if r.status = 'offer_accepted' then
      if public.initial_fees_issue(r.application_id, 'migrated') > 0 then n_moved := n_moved + 1; end if;
    else
      n_later := n_later + 1;
    end if;
  end loop;
  raise notice 'INITIAL_FEES_RELEASE removed_signing_payments=% moved_applications=% unpaid_after_coe_not_moved=%', n_removed, n_moved, n_later;
end $inflight$;

commit;
