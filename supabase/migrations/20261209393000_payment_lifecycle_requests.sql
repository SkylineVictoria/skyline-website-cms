-- PAYMENT-CHARTS 4/6: the payment lifecycle (chart 01) and payment requests (chart 04).
-- Daily (payment-plans-daily, Melbourne): instalment invoices are issued finance.plan_issue_days_before (15) days before their due date
-- (immediately when that day has passed); reminders 3 calendar days and 24 hours before the due date (portal and email; the due-day
-- reminder is gone). Overdue tuition opens one case per Qualification: first warning (+$50 late fee, 5 working days), second warning
-- (+$50, 5 working days), final notice (+$50, 20 working days), then an urgent RTO Manager review task: no automatic cancellation and
-- no PRISMS action. Working days skip weekends, Victorian public holidays (the holiday sync) and internal closures. Late fees are their
-- own ledger records (05F) and never exceed finance.plan_late_fee_cap_cents ($150) per case. A partial payment does not restart the
-- clock; the case closes when the overdue tuition is cleared. Temporary holds (Admin, RTO Manager or CEO; reason and expiry) pause
-- warnings and new late fees and resume the remaining working days when they end; an open financial assessment (05C) pauses the same way.
-- Payment request (04): one fixed AUD amount per Qualification combining overdue tuition and charged late fees (a fee waiting for a
-- decision is left out); a new version whenever the amount changes (open card payments of the old version are cancelled and their
-- Stripe sessions expired when the link is next used). The emails carry the Qualification's permanent Skyline pay link (/pay/<token>):
-- each click creates a fresh Checkout for the current amount. A card payment records the request version; a paid amount that differs
-- from it, or a superseded version, is an exception for the Accountant (the money is still allocated). Stripe fees are Skyline's and
-- never shown to students; the payout, fee, net and settlement date are recorded from Stripe (payments function, settlement_sync).
-- Students may pay any upcoming instalment early (its full amount) from Fees & payments.
-- Late fees (client clarification 5, 2026-12-09): fully configurable on Business Rules (audited there): on / off
-- (finance.late_fee_enabled, OFF by default: approved for development only, pending contractual and regulatory checks), the amount per
-- stage (finance.late_fee_stage_cents) and the most per case (finance.plan_late_fee_cap_cents); suspended during a hold; waived one by one
-- (05F). While off, warnings still go out without any fee and the notices do not mention one.
-- AVETMISS impact: none.
begin;

do $$ begin
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): clarification 5: late fees are configurable and OFF until SLIT's contractual and regulatory checks.
  perform public.business_rule_add_setting('finance.late_fee_enabled', 'Late payment fees: on', 'Finance & Payments', 'finance', 'payment_plan', 'boolean',
    'false'::jsonb, '{}'::jsonb, 'Off: overdue warnings go out without late payment fees. On: each warning stage adds its fee (below), up to the most per case.');
  perform public.business_rule_add_setting('finance.late_fee_stage_cents', 'Late payment fees: amount per stage (cents)', 'Finance & Payments', 'finance', 'payment_plan', 'json',
    '{"warning_1": 5000, "warning_2": 5000, "final": 5000}'::jsonb, '{}'::jsonb, 'The late payment fee added at the first warning, the second warning and the final notice, in cents (5000 = $50.00). 0 = no fee at that stage.');
end $$;

/** The late fee of a stage in cents, or null when late fees are off or the stage has none. */
create or replace function public.payment_late_fee_cents(p_stage text) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare v bigint;
begin
  if not public.rule_bool('finance.late_fee_enabled', false) then return null; end if;
  begin v := (public.rule_json('finance.late_fee_stage_cents', '{"warning_1": 5000, "warning_2": 5000, "final": 5000}'::jsonb)->>p_stage)::bigint;
  exception when others then v := null; end;
  return case when v > 0 then v end;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 1. Tables
create table if not exists public.payment_cases (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  plan_id uuid references public.student_payment_plans(id),
  opened_on date not null,
  stage text not null check (stage in ('warning_1', 'warning_2', 'final', 'urgent_review', 'closed')),
  stage_started_on date not null,
  stage_due_on date,
  late_fees_cents bigint not null default 0,
  paused_kind text check (paused_kind is null or paused_kind in ('hold', 'assessment')),
  paused_remaining_days integer,
  closed_on date,
  close_reason text check (close_reason is null or char_length(close_reason) <= 300),
  created_at timestamptz not null default now()
);
create unique index if not exists payment_cases_one_open on public.payment_cases(enrolment_id) where stage <> 'closed';

create table if not exists public.finance_holds (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  hold_until date not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  placed_by_name text,
  placed_role text,
  placed_at timestamptz not null default now(),
  released_at timestamptz,
  released_by_name text
);
create index if not exists finance_holds_active_idx on public.finance_holds(enrolment_id) where released_at is null;

do $$ declare t text; begin
  foreach t in array array['payment_cases', 'finance_holds'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.finance_staff())', t || '_staff_read', t);
  end loop;
end $$;
-- the Switch view write log on every new table (one call each, so the AVETMISS gate sees them)
select public.admin_view_attach('public.finance_holds');
select public.admin_view_attach('public.payment_cases');

-- ---------------------------------------------------------------------------------------------------------------------------
-- 2. Wording
create or replace function public.payment_notice_text(p_kind text, p_vars jsonb) returns jsonb
language plpgsql immutable as $$
declare inv text := coalesce(p_vars->>'invoice', '[invoice no]'); course text := coalesce(p_vars->>'course', '[course]');
  amount text := coalesce(p_vars->>'balance', '[amount]'); due text := coalesce(p_vars->>'due', '[due date]'); pay_by text := coalesce(p_vars->>'payBy', '[pay by]');
  fee text := nullif(p_vars->>'fee', ''); fee_due text; fee_added text; fee_more text; paid_on text := coalesce(p_vars->>'paidOn', '[date]'); total text := coalesce(p_vars->>'total', '[amount]');
begin
  fee_due := case when fee is not null then format(' If it is not paid in full by then, a late payment fee of %s applies under your written agreement.', fee) else '' end;
  fee_added := case when fee is not null then format(' A late payment fee of %s has been added.', fee) else '' end;
  fee_more := case when fee is not null then format(' A further late payment fee of %s has been added.', fee) else '' end;
  return case p_kind
    when 'invoice' then jsonb_build_object('title', format('New invoice %s', inv), 'body',
      format('Your invoice %s for %s is ready. Amount: %s. Due date: %s. You can pay it by card in Fees & payments (Pay now).', inv, course, amount, due))
    when 'reminder_3d' then jsonb_build_object('title', format('Payment due on %s', due), 'body',
      format('Reminder: invoice %s (%s) is due on %s.%s If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee_due))
    when 'reminder_1d' then jsonb_build_object('title', 'Payment due tomorrow', 'body',
      format('Reminder: invoice %s (%s) is due tomorrow, %s.%s If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee_due))
    when 'due' then jsonb_build_object('title', 'Payment due today', 'body',
      format('Invoice %s (%s) is due today, %s.', inv, amount, due))
    when 'reminder_manual' then jsonb_build_object('title', format('Payment reminder: invoice %s', inv), 'body',
      format('This is a reminder that invoice %s for %s has %s to pay (due %s). You can pay it by card in Fees & payments (Pay now). If you have already paid, thank you; please ignore this notice.', inv, course, amount, due))
    when 'warning_1' then jsonb_build_object('title', 'First warning: overdue tuition', 'body',
      format('Your tuition for %s is overdue.%s Please pay %s by %s using the pay link below. If you cannot pay, contact Student Services through Contact Us (payment extension or hardship).', course, fee_added, total, pay_by))
    when 'warning_2' then jsonb_build_object('title', 'Second warning: overdue tuition', 'body',
      format('Your tuition for %s is still overdue.%s Please pay %s by %s using the pay link below.', course, fee_more, total, pay_by))
    when 'final' then jsonb_build_object('title', 'Final notice: overdue tuition', 'body',
      format('This is the final notice for your overdue tuition for %s.%s Please pay %s by %s using the pay link below. If it is not paid, your enrolment will be reviewed by the RTO Manager.', course, fee_more, total, pay_by))
    when 'paid' then jsonb_build_object('title', format('Payment received: invoice %s', inv), 'body',
      format('Thank you: invoice %s for %s is paid (%s on %s).', inv, course, amount, paid_on))
    when 'case_closed' then jsonb_build_object('title', 'Overdue tuition cleared', 'body',
      format('Thank you: your overdue tuition for %s is cleared.', course))
    else jsonb_build_object('title', 'Payment notice', 'body', '') end;
end $$;

/** An instalment notice (invoice, reminders, paid): portal, and email for the invoice, both reminders and staff reminders. */
create or replace function public.payment_plan_notice(p_instalment uuid, p_kind text, p_pay_by date default null) returns void
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; pl public.student_payment_plans; v public.student_invoices; c public.cms_courses; t jsonb; v_paid timestamptz;
  s public.enrollment_students; v_app uuid; v_body text; v_subject text;
begin
  select * into i from public.payment_plan_instalments where id = p_instalment;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  select * into v from public.student_invoices where id = i.invoice_id;
  select * into c from public.cms_courses where id = pl.course_id;
  select max(paid_at) into v_paid from public.payments y join public.payment_allocations a on a.payment_id = y.id where a.invoice_id = v.id and y.status = 'paid';
  t := public.payment_notice_text(p_kind, jsonb_build_object('invoice', v.invoice_number, 'course', trim(coalesce(c.code, '') || ' ' || coalesce(c.name, '')),
    'balance', public.payment_money(case when p_kind = 'paid' then v.paid_cents else v.balance_cents end), 'due', public.payment_day(coalesce(i.stage_due_date, i.due_date)),
    'payBy', public.payment_day(p_pay_by), 'fee', case when public.payment_late_fee_cents('warning_1') is not null then public.payment_money(public.payment_late_fee_cents('warning_1')) end,
    'paidOn', public.payment_day(coalesce((v_paid at time zone 'Australia/Melbourne')::date, public.course_intake_today()))));
  insert into public.payment_plan_notices(instalment_id, plan_id, student_id, kind, title, body, balance_cents, pay_by)
  values (i.id, pl.id, pl.student_id, p_kind, t->>'title', t->>'body', v.balance_cents, p_pay_by)
  on conflict (instalment_id, kind) do nothing;
  if not found then return; end if;
  perform public.payment_plan_log(pl.id, i.id, 'notice_' || p_kind, null, jsonb_build_object('balanceCents', v.balance_cents, 'payBy', p_pay_by));
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): chart 01 emails the invoice, the 3-day and 24-hour reminders and staff reminders; the paid notice stays in the portal.
  if p_kind not in ('invoice', 'reminder_3d', 'reminder_1d', 'reminder_manual') or not public.rule_bool('finance.plan_reminder_email', true) then return; end if;
  select * into s from public.enrollment_students where id = pl.student_id;
  if coalesce(btrim(s.email), '') = '' then return; end if;
  select application_id into v_app from public.intake_enrolments where id = pl.intake_enrolment_id;
  v_subject := t->>'title';
  v_body := 'Hello ' || coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'there') || E',\n\n' || (t->>'body')
    || E'\n\nInvoice: ' || coalesce(v.invoice_number, '') || E'\nAmount to pay: ' || public.payment_money(v.balance_cents)
    || E'\nDue date: ' || public.payment_day(coalesce(i.stage_due_date, i.due_date))
    || E'\n\nPay now: ' || public.support_site_origin() || '/agency/fees?pay=' || v.id
    || E'\nView or download the invoice: ' || public.support_site_origin() || '/agency/fees';
  insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
  values (pl.tenant_id, v_app, btrim(s.email), 'payment_plan_' || p_kind, 'default', v_subject, v_body, public.email_html_wrap(pl.tenant_id, v_subject, v_body), false);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 3. Payment requests and the permanent pay link (04)
create or replace function public.payment_link_token(p_enrolment uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v text;
begin
  select token into v from public.payment_links where enrolment_id = p_enrolment;
  if v is null then
    insert into public.payment_links(token, enrolment_id, student_id)
    select encode(extensions.gen_random_bytes(24), 'hex'), e.id, e.student_id from public.intake_enrolments e where e.id = p_enrolment
    on conflict (enrolment_id) do nothing;
    select token into v from public.payment_links where enrolment_id = p_enrolment;
  end if;
  return v;
end $$;

create or replace function public.payment_link_url(p_enrolment uuid) returns text
language sql security definer set search_path = public as $$
  select public.support_site_origin() || '/pay/' || public.payment_link_token(p_enrolment);
$$;

/** What a Qualification owes now in one request: overdue tuition invoices and charged late fees (a fee waiting for a decision is left out). */
create or replace function public.payment_request_items(p_enrolment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('invoiceId', v.id, 'invoiceNumber', v.invoice_number, 'kind', v.kind, 'description', v.description,
      'dueDate', v.due_date, 'amountCents', v.balance_cents) order by v.kind = 'late_fee', v.due_date, v.invoice_number), '[]'::jsonb)
  from public.student_invoices v
  where v.intake_enrolment_id = p_enrolment and not v.is_void and v.balance_cents > 0
    and ((v.kind = 'tuition' and v.due_date < public.course_intake_today())
      or (v.kind = 'late_fee' and exists (select 1 from public.finance_fee_charges f where f.invoice_id = v.id and f.status = 'charged' and not f.waiver_pending)));
$$;

/** The open request of a Qualification for the current amount: the same one while nothing changed, else a new version (the old one is
 *  superseded and its unpaid card payments cancelled). Null when nothing is overdue. */
create or replace function public.payment_request_refresh(p_enrolment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.payment_requests; v_items jsonb := public.payment_request_items(p_enrolment); v_total bigint; e public.intake_enrolments; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('payment_request:' || p_enrolment::text));
  select coalesce(sum((x->>'amountCents')::bigint), 0) into v_total from jsonb_array_elements(v_items) x;
  select * into r from public.payment_requests where enrolment_id = p_enrolment and status = 'open';
  if r.id is not null and r.amount_cents = v_total and r.items = v_items then return r.id; end if;
  if r.id is not null then
    update public.payment_requests set status = case when v_total = 0 and exists (select 1 from public.payments y where y.request_id = r.id and y.status = 'paid') then 'paid' else 'superseded' end,
      closed_at = now() where id = r.id;
    update public.payments set status = 'canceled', checkout_url = null, updated_at = now() where request_id = r.id and status in ('pending', 'open', 'failed');
  end if;
  if v_total < 50 then return null; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  insert into public.payment_requests(enrolment_id, student_id, version, amount_cents, items, status)
  values (p_enrolment, e.student_id, coalesce((select max(version) from public.payment_requests where enrolment_id = p_enrolment), 0) + 1, v_total, v_items, 'open')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.payment_request_json(p_request uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'version', r.version, 'amountCents', r.amount_cents, 'items', r.items, 'status', r.status, 'createdAt', r.created_at)
  from public.payment_requests r where r.id = p_request;
$$;

/** The pay page (no sign-in; the payments function after checking the token): what the link holder may know. */
create or replace function public.payment_link_status(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.payment_links; s public.enrollment_students; e public.intake_enrolments; c public.cms_courses; v_req uuid; y public.payments;
begin
  select * into l from public.payment_links where token = p_token;
  if l.token is null then raise exception 'This payment link is not valid.' using errcode = 'P0002'; end if;
  update public.payment_links set last_opened_at = now() where token = l.token;
  select * into s from public.enrollment_students where id = l.student_id;
  select * into e from public.intake_enrolments where id = l.enrolment_id;
  select * into c from public.cms_courses where id = e.course_id;
  v_req := public.payment_request_refresh(l.enrolment_id);
  select * into y from public.payments where intake_enrolment_id = l.enrolment_id and request_id is not null and status = 'paid' order by paid_at desc limit 1;
  return jsonb_build_object('firstName', coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'Student'), 'courseCode', c.code, 'courseTitle', c.name,
    'request', case when v_req is not null then public.payment_request_json(v_req) end,
    'lastPayment', case when y.id is not null then jsonb_build_object('paidAt', y.paid_at, 'amountCents', y.amount_paid_cents, 'receiptNumber', y.receipt_number) end);
end $$;

/** The card payment of the current request (reused while the request is the same), for the payments function. */
create or replace function public.payment_link_payment(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare l public.payment_links; r public.payment_requests; y public.payments; s public.enrollment_students; e public.intake_enrolments; v_id uuid;
begin
  select * into l from public.payment_links where token = p_token;
  if l.token is null then raise exception 'This payment link is not valid.' using errcode = 'P0002'; end if;
  select * into r from public.payment_requests where id = public.payment_request_refresh(l.enrolment_id) for update;
  if r.id is null then raise exception 'Nothing is overdue right now: thank you.' using errcode = '22023'; end if;
  select * into y from public.payments where request_id = r.id and status in ('pending', 'open', 'failed', 'processing') order by created_at desc limit 1;
  if y.status = 'processing' then raise exception 'A card payment is being processed. Check back shortly.' using errcode = '55000'; end if;
  if y.id is not null then return y.id; end if;
  select * into s from public.enrollment_students where id = l.student_id;
  select * into e from public.intake_enrolments where id = l.enrolment_id;
  insert into public.payments(subject_type, subject_id, description, amount_cents, currency, timing, status, fee_type, student_id, course_id, intake_enrolment_id,
    source, tenant_id, payer_email, method, ledger, request_id, request_version)
  values ('other', gen_random_uuid(), left(format('Overdue fees · %s', coalesce((select code from public.cms_courses where id = e.course_id), 'course')), 250), r.amount_cents::integer,
    'aud', 'independent', 'pending', 'tuition', s.id, e.course_id, e.id, 'stripe', e.tenant_id, s.email, 'stripe', true, r.id, r.version)
  returning id into v_id;
  return v_id;
end $$;

/** Open Stripe sessions of a Qualification's card payments that are no longer current (a superseded request): the payments function expires them. */
create or replace function public.payment_link_stale_sessions(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('paymentId', y.id, 'connectionId', y.connection_id, 'sessionId', y.stripe_checkout_session_id)), '[]'::jsonb)
  from public.payment_links l join public.payments y on y.intake_enrolment_id = l.enrolment_id and y.request_id is not null
  join public.payment_requests r on r.id = y.request_id
  where l.token = p_token and r.status <> 'open' and y.status = 'canceled' and y.stripe_checkout_session_id is not null and y.checkout_expires_at > now();
$$;

/** A paid card payment of a request: the request is paid when the amount and version match; otherwise the Accountant sees an exception. */
create or replace function public.payments_request_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.payment_requests; v_note text;
begin
  if new.request_id is null or new.status <> 'paid' or old.status = 'paid' then return null; end if;
  select * into r from public.payment_requests where id = new.request_id for update;
  -- the allocation of this same payment may already have closed the request as paid (nothing left owing): that is no exception
  if r.status = 'paid' and (r.payment_id is null or r.payment_id = new.id) then null;
  elsif r.status <> 'open' then v_note := format('Paid request version %s after it was replaced (%s).', r.version, r.status);
  elsif coalesce(new.amount_paid_cents, new.amount_cents) <> r.amount_cents then v_note := format('Paid %s; the request was %s.', public.payment_money(coalesce(new.amount_paid_cents, new.amount_cents)), public.payment_money(r.amount_cents));
  elsif new.request_version is distinct from r.version then v_note := 'The payment names another request version.';
  end if;
  if v_note is null then
    update public.payment_requests set status = 'paid', closed_at = coalesce(closed_at, now()), payment_id = new.id where id = r.id;
  else
    update public.payments set exception_note = left(v_note || ' The money was allocated by priority.', 1000) where id = new.id;
    perform public.finance_notify_role('accountant', 'finance_payment_exception', 'Payment exception: ' || coalesce(new.receipt_number, new.id::text),
      format(E'%s\n\nPayment %s of %s (%s).', v_note, coalesce(new.receipt_number, new.id::text), public.payment_money(coalesce(new.amount_paid_cents, new.amount_cents)), new.description));
  end if;
  perform public.payment_request_refresh(new.intake_enrolment_id);
  return null;
end $$;
drop trigger if exists payments_request_paid on public.payments;
create trigger payments_request_paid after update of status on public.payments for each row execute function public.payments_request_paid();

/** Stripe settlement details of a card payment (payments function, settlement_sync): fee, net, balance transaction, payout and date. */
create or replace function public.payment_settlement_record(p_payment uuid, p_fee bigint, p_net bigint, p_txn text, p_payout text, p_settled date) returns void
language sql security definer set search_path = public as $$
  update public.payments set stripe_fee_cents = coalesce(p_fee, stripe_fee_cents), stripe_net_cents = coalesce(p_net, stripe_net_cents),
    stripe_balance_txn_id = coalesce(p_txn, stripe_balance_txn_id), stripe_payout_id = coalesce(p_payout, stripe_payout_id), settled_on = coalesce(p_settled, settled_on), updated_at = now()
  where id = p_payment;
$$;

create or replace function public.payment_settlement_pending() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'connectionId', y.connection_id, 'intentId', y.stripe_payment_intent_id, 'txn', y.stripe_balance_txn_id,
      'needPayout', y.stripe_payout_id is null) order by y.paid_at), '[]'::jsonb)
  from (select * from public.payments where source = 'stripe' and status in ('paid', 'refunded') and stripe_payment_intent_id is not null and connection_id is not null
          and (stripe_balance_txn_id is null or stripe_payout_id is null) and paid_at > now() - interval '60 days' order by paid_at limit 50) y;
$$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 4. The overdue case (01)
create or replace function public.payment_overdue_cents(p_enrolment uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(v.balance_cents), 0)::bigint from public.student_invoices v
  where v.intake_enrolment_id = p_enrolment and v.kind = 'tuition' and not v.is_void and v.balance_cents > 0 and v.due_date < public.course_intake_today();
$$;

create or replace function public.payment_hold_active(p_enrolment uuid) returns public.finance_holds
language sql stable security definer set search_path = public as $$
  select h.* from public.finance_holds h where h.enrolment_id = p_enrolment and h.released_at is null and h.hold_until >= public.course_intake_today()
  order by h.hold_until desc limit 1;
$$;

/** The case's notice (portal + email with the pay link and the amount to pay now). */
create or replace function public.payment_case_notice(p_case uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.payment_cases; c public.cms_courses; t jsonb; v_req uuid; r public.payment_requests; v_body text;
begin
  select * into k from public.payment_cases where id = p_case;
  select co.* into c from public.intake_enrolments e join public.cms_courses co on co.id = e.course_id where e.id = k.enrolment_id;
  v_req := public.payment_request_refresh(k.enrolment_id);
  select * into r from public.payment_requests where id = v_req;
  t := public.payment_notice_text(p_kind, jsonb_build_object('course', trim(coalesce(c.code, '') || ' ' || coalesce(c.name, '')), 'total', public.payment_money(coalesce(r.amount_cents, 0)),
    'payBy', public.payment_day(k.stage_due_on),
    'fee', (select public.payment_money(f.amount_cents) from public.finance_fee_charges f where f.case_id = k.id and f.stage = p_kind and f.status = 'charged')));
  v_body := (t->>'body') || case when r.id is not null then E'\n\nAmount to pay now: ' || public.payment_money(r.amount_cents) || E'\nPay now: ' || public.payment_link_url(k.enrolment_id) else '' end;
  perform public.finance_student_notice(k.student_id, k.enrolment_id, k.plan_id, k.id, null, p_kind, t->>'title', v_body, true, r.amount_cents);
end $$;

/** The late fee of a stage, within the case's cap. */
create or replace function public.payment_case_late_fee(p_case uuid, p_stage text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.payment_cases; v_fee bigint := public.payment_late_fee_cents(p_stage);
  v_cap bigint := public.rule_int('finance.plan_late_fee_cap_cents', 15000);
begin
  select * into k from public.payment_cases where id = p_case for update;
  -- Off, no fee at this stage, or the case's cap reached: the warning goes out without a fee. Holds pause the case, so no fee is raised then.
  if v_fee is null or k.late_fees_cents + v_fee > v_cap or (public.payment_hold_active(k.enrolment_id)).id is not null then return; end if;
  if exists (select 1 from public.finance_fee_charges f where f.case_id = k.id and f.stage = p_stage) then return; end if;
  perform public.finance_fee_raise('LATE_PAYMENT', k.enrolment_id, k.id, p_stage, format('Overdue tuition: %s', replace(p_stage, '_', ' ')), public.course_intake_today(), true, v_fee);
  update public.payment_cases set late_fees_cents = late_fees_cents + v_fee where id = k.id;
end $$;

/** One Qualification's case for today: open, pause / resume (hold or assessment), advance, close. Returns what happened. */
create or replace function public.payment_case_run(p_enrolment uuid) returns text
language plpgsql security definer set search_path = public as $$
declare k public.payment_cases; v_today date := public.course_intake_today(); v_overdue bigint := public.payment_overdue_cents(p_enrolment); h public.finance_holds;
  v_paused boolean := public.payment_enrolment_paused(p_enrolment); pl public.student_payment_plans; v_next text; v_days integer; s public.enrollment_students;
begin
  select * into k from public.payment_cases where enrolment_id = p_enrolment and stage <> 'closed' for update;
  h := public.payment_hold_active(p_enrolment);
  if k.id is null then
    if v_overdue = 0 or v_paused or h.id is not null then return null; end if;
    select * into pl from public.student_payment_plans where intake_enrolment_id = p_enrolment and status in ('active', 'completed') order by created_at desc limit 1;
    if pl.id is null then return null; end if;
    insert into public.payment_cases(enrolment_id, student_id, plan_id, opened_on, stage, stage_started_on, stage_due_on)
    values (p_enrolment, pl.student_id, pl.id, v_today, 'warning_1', v_today, public.payment_add_working_days(v_today, public.rule_int('finance.plan_warning_working_days', 5)))
    returning * into k;
    perform public.payment_case_late_fee(k.id, 'warning_1');
    perform public.payment_case_notice(k.id, 'warning_1');
    return 'opened';
  end if;
  if v_overdue = 0 then
    update public.payment_cases set stage = 'closed', closed_on = v_today, close_reason = 'Overdue tuition cleared', paused_kind = null, paused_remaining_days = null where id = k.id;
    perform public.payment_case_notice(k.id, 'case_closed');
    return 'closed';
  end if;
  -- Paused (a hold or an open financial assessment): the remaining working days are kept and resumed later.
  if v_paused or h.id is not null then
    if k.paused_kind is null then
      update public.payment_cases set paused_kind = case when h.id is not null then 'hold' else 'assessment' end,
        paused_remaining_days = case when k.stage_due_on is not null then greatest(public.finance_working_days_between(v_today, k.stage_due_on), 1) end where id = k.id;
      return 'paused';
    end if;
    return null;
  end if;
  if k.paused_kind is not null then
    update public.payment_cases set stage_due_on = case when paused_remaining_days is not null then public.payment_add_working_days(v_today, paused_remaining_days) end,
      paused_kind = null, paused_remaining_days = null where id = k.id returning * into k;
    return 'resumed';
  end if;
  if k.stage_due_on is null or v_today <= k.stage_due_on then return null; end if;
  v_next := case k.stage when 'warning_1' then 'warning_2' when 'warning_2' then 'final' when 'final' then 'urgent_review' end;
  if v_next is null then return null; end if;
  v_days := case v_next when 'warning_2' then public.rule_int('finance.plan_warning_working_days', 5) when 'final' then public.rule_int('finance.plan_final_working_days', 20) end;
  update public.payment_cases set stage = v_next, stage_started_on = v_today, stage_due_on = case when v_days is not null then public.payment_add_working_days(v_today, v_days) end
   where id = k.id returning * into k;
  if v_next in ('warning_2', 'final') then
    perform public.payment_case_late_fee(k.id, v_next);
    perform public.payment_case_notice(k.id, v_next);
  else
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): chart 01: after the final notice an urgent RTO Manager review; no automatic cancellation or PRISMS action.
    select * into s from public.enrollment_students where id = k.student_id;
    perform public.qualification_open_task('payment_plan', 'urgent_review', k.enrolment_id, (select application_id from public.intake_enrolments where id = k.enrolment_id), k.student_id,
      'URGENT: overdue tuition after the final notice', left(format('%s (%s) still owes %s overdue tuition after the final notice period. Review the enrolment (no automatic cancellation; any PRISMS report is your decision).',
        s.full_name, coalesce(s.student_number, ''), public.payment_money(v_overdue)), 2000), v_today);
    perform public.finance_notify_role('rto_manager', 'finance_urgent_review', format('Urgent review: overdue tuition, %s', s.full_name),
      format(E'%s (%s) still owes %s overdue tuition after the final notice period ended.\n\nReview: %s', s.full_name, coalesce(s.student_number, ''), public.payment_money(v_overdue),
        public.support_site_origin() || '/admin/students/' || s.id || '?tab=payments'));
  end if;
  return v_next;
end $$;

/** Holds (Admin, RTO Manager or CEO): pause warnings and new late fees until the expiry; the remaining time resumes after it. */
create or replace function public.finance_hold_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); e public.intake_enrolments; h public.finance_holds; v_role text; v_until date;
begin
  v_role := public.finance_require(array['admin', 'rto_manager', 'ceo'], 'place holds');
  if p_action = 'place' then
    select * into e from public.intake_enrolments where id = nullif(d->>'enrolmentId', '')::uuid;
    if e.id is null then raise exception 'Choose the Qualification.' using errcode = '22023'; end if;
    begin v_until := (d->>'until')::date; exception when others then v_until := null; end;
    if v_until is null or v_until < public.course_intake_today() then raise exception 'Enter when the hold ends (today or later).' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason for the hold.' using errcode = '22023'; end if;
    update public.finance_holds set released_at = now(), released_by_name = public.payment_staff_name() where enrolment_id = e.id and released_at is null;
    insert into public.finance_holds(enrolment_id, student_id, hold_until, reason, placed_by_name, placed_role)
    values (e.id, e.student_id, v_until, left(btrim(d->>'reason'), 1000), public.payment_staff_name(), v_role) returning * into h;
    perform public.payment_case_run(e.id);
    return to_jsonb(h);
  elsif p_action = 'release' then
    update public.finance_holds set released_at = now(), released_by_name = public.payment_staff_name() where id = nullif(d->>'holdId', '')::uuid and released_at is null returning * into h;
    if h.id is null then raise exception 'Hold not found or already ended.' using errcode = '22023'; end if;
    perform public.payment_case_run(h.enrolment_id);
    return to_jsonb(h);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

/** A Qualification's case, holds and payment request for the staff screens. */
create or replace function public.payment_case_json(p_enrolment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'case', (select jsonb_build_object('id', k.id, 'stage', k.stage, 'openedOn', k.opened_on, 'stageStartedOn', k.stage_started_on, 'stageDueOn', k.stage_due_on,
        'lateFeesCents', k.late_fees_cents, 'pausedKind', k.paused_kind, 'pausedRemainingDays', k.paused_remaining_days)
      from public.payment_cases k where k.enrolment_id = p_enrolment and k.stage <> 'closed'),
    'pastCases', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'openedOn', k.opened_on, 'closedOn', k.closed_on, 'lateFeesCents', k.late_fees_cents, 'reason', k.close_reason)
      order by k.opened_on desc) from public.payment_cases k where k.enrolment_id = p_enrolment and k.stage = 'closed'), '[]'::jsonb),
    'holds', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'until', h.hold_until, 'reason', h.reason, 'placedBy', h.placed_by_name, 'role', public.finance_role_label(h.placed_role),
        'placedAt', h.placed_at, 'releasedAt', h.released_at, 'active', h.released_at is null and h.hold_until >= public.course_intake_today()) order by h.placed_at desc)
      from public.finance_holds h where h.enrolment_id = p_enrolment), '[]'::jsonb),
    'request', (select public.payment_request_json(r.id) from public.payment_requests r where r.enrolment_id = p_enrolment and r.status = 'open'),
    'payLink', (select public.support_site_origin() || '/pay/' || l.token from public.payment_links l where l.enrolment_id = p_enrolment),
    'overdueCents', public.payment_overdue_cents(p_enrolment));
$$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 5. The daily run
/** Extended by PAYMENT-CHARTS 5/6 (financial assessments, refunds, bad debt) and 6/6 (reports). */
create or replace function public.payment_finance_daily_extra() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return '{}'::jsonb;
end $$;

create or replace function public.payment_plans_daily() returns jsonb
language plpgsql security definer set search_path = public, hr as $$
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
  return jsonb_build_object('date', v_today, 'issued', n_issued, 'reminders', n_reminders, 'cases', n_cases) || public.payment_finance_daily_extra();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 6. Portal (the student) and agents
create or replace function public.portal_my_payments() returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare v_student uuid := public.portal_student_id(); v_bank boolean;
begin
  if v_student is null then return jsonb_build_object('plans', '[]'::jsonb, 'requests', '[]'::jsonb); end if;
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): bank details only when the student is offered bank transfer by exception.
  v_bank := exists (select 1 from public.student_payment_plans p where p.student_id = v_student and p.bank_transfer_allowed and p.status in ('active', 'completed', 'on_hold'));
  perform public.payment_request_refresh(e.id) from public.intake_enrolments e where e.student_id = v_student and e.archived_at is null;
  return jsonb_build_object('plans', coalesce((select jsonb_agg(public.payment_plan_full_json(p.id, 'student') order by p.created_at desc)
      from public.student_payment_plans p where p.student_id = v_student and p.status in ('active', 'completed', 'on_hold')), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(public.payment_request_json(r.id) || jsonb_build_object('enrolmentId', r.enrolment_id,
        'courseCode', (select c.code from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id where e.id = r.enrolment_id),
        'payUrl', '/pay/' || public.payment_link_token(r.enrolment_id),
        -- the overdue case the student is in (stage, its deadline, late fees so far); null when none is open
        'case', (select jsonb_build_object('stage', k.stage, 'stageDueOn', k.stage_due_on, 'lateFeesCents', k.late_fees_cents, 'paused', k.paused_kind is not null)
          from public.payment_cases k where k.enrolment_id = r.enrolment_id and k.stage <> 'closed' order by k.opened_on desc limit 1)))
      from public.payment_requests r where r.student_id = v_student and r.status = 'open'), '[]'::jsonb),
    'bank', case when v_bank then jsonb_build_object('accountName', public.rule_text('finance.bank_account_name', ''), 'bsb', public.rule_text('finance.bank_bsb', ''),
      'accountNumber', public.rule_text('finance.bank_account_number', '')) end);
end $$;

/** Pay an upcoming instalment early (clarification 3): the student picks one instalment and pays exactly what it owes (no partial, no amount
 *  typed). Its invoice is issued now when it has none (once: the instalment row is locked); the same open card payment is reused, so two tabs
 *  get one Checkout; a paid instalment or one in the overdue request (paid with the pay link) is refused. */
create or replace function public.portal_instalment_pay(p_instalment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare i public.payment_plan_instalments; pl public.student_payment_plans; v_student uuid := public.portal_student_id();
begin
  select * into i from public.payment_plan_instalments where id = p_instalment for update;
  select * into pl from public.student_payment_plans where id = i.plan_id;
  if i.id is null or v_student is null or pl.student_id <> v_student then raise exception 'Instalment not found.' using errcode = 'P0002'; end if;
  if pl.status <> 'active' or i.kind <> 'tuition' or i.excluded_at is not null or i.removed_at is not null then raise exception 'This instalment cannot be paid online.' using errcode = '22023'; end if;
  if public.payment_enrolment_paused(pl.intake_enrolment_id) then raise exception 'Payments are paused while your enrolment change is assessed. Contact Student Services.' using errcode = '22023'; end if;
  if i.stage in ('paid', 'closed', 'cancelled', 'waived') or (i.invoice_id is not null and coalesce((select balance_cents from public.student_invoices where id = i.invoice_id), 0) = 0) then
    raise exception 'This instalment is already paid.' using errcode = '22023';
  end if;
  if i.due_date < public.course_intake_today() then raise exception 'This instalment is overdue: pay it with the overdue payment link in Fees & payments.' using errcode = '22023'; end if;
  if exists (select 1 from public.payments y where y.intake_enrolment_id = pl.intake_enrolment_id and y.request_id is not null and y.status = 'processing') then
    raise exception 'A card payment is being processed. Check back shortly.' using errcode = '55000';
  end if;
  if i.invoice_id is null then
    perform public.payment_plan_issue(i.id, 'quiet');
    select * into i from public.payment_plan_instalments where id = p_instalment;
  end if;
  if i.invoice_id is null then raise exception 'This instalment cannot be paid online.' using errcode = '22023'; end if;
  return public.portal_invoice_payment(i.invoice_id);
end $$;

/** The student confirms they have seen the current version of their plan (05A). */
create or replace function public.portal_plan_acknowledge(p_plan uuid, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; v_student uuid := public.portal_student_id();
begin
  select * into pl from public.student_payment_plans where id = p_plan for update;
  if pl.id is null or v_student is null or pl.student_id <> v_student then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  if p_version is distinct from pl.version then raise exception 'Your plan changed again: reload the page.' using errcode = '40001'; end if;
  update public.student_payment_plans set acknowledged_version = pl.version, acknowledged_at = now() where id = pl.id;
  perform public.payment_plan_log(pl.id, null, 'acknowledged', null, jsonb_build_object('version', pl.version));
  return jsonb_build_object('acknowledgedVersion', pl.version);
end $$;

create or replace function public.portal_payment_notices() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  if v_student is null then return jsonb_build_object('notices', '[]'::jsonb, 'open', '[]'::jsonb, 'plans', '[]'::jsonb); end if;
  return jsonb_build_object(
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'createdAt', n.created_at, 'readAt', n.read_at,
        'invoiceId', i.invoice_id, 'closed', coalesce(i.stage in ('paid', 'closed'), false)) order by n.created_at desc)
      from public.payment_plan_notices n left join public.payment_plan_instalments i on i.id = n.instalment_id where n.student_id = v_student), '[]'::jsonb),
    'open', coalesce((select jsonb_agg(jsonb_build_object('invoiceId', v.id, 'number', v.invoice_number, 'balanceCents', v.balance_cents, 'dueDate', v.due_date, 'kind', v.kind) order by v.due_date)
      from public.student_invoices v where v.student_id = v_student and v.kind is not null and not v.is_void and v.balance_cents > 0), '[]'::jsonb),
    'plans', '[]'::jsonb);
end $$;

revoke all on function public.payment_link_token(uuid), public.payment_link_url(uuid), public.payment_request_items(uuid), public.payment_request_refresh(uuid),
  public.payment_request_json(uuid), public.payment_link_status(text), public.payment_link_payment(text), public.payment_link_stale_sessions(text), public.payments_request_paid(),
  public.payment_settlement_record(uuid, bigint, bigint, text, text, date), public.payment_settlement_pending(), public.payment_overdue_cents(uuid), public.payment_hold_active(uuid),
  public.payment_case_notice(uuid, text), public.payment_case_late_fee(uuid, text), public.payment_case_run(uuid), public.finance_hold_admin(text, jsonb), public.payment_case_json(uuid),
  public.payment_finance_daily_extra(), public.payment_plans_daily(), public.portal_instalment_pay(uuid), public.portal_plan_acknowledge(uuid, integer) from public, anon, authenticated;
grant execute on function public.finance_hold_admin(text, jsonb), public.portal_instalment_pay(uuid), public.portal_plan_acknowledge(uuid, integer), public.portal_my_payments(),
  public.portal_payment_notices() to authenticated;
-- The pay link and settlement are for the payments function (service role) only.
grant execute on function public.payment_link_status(text), public.payment_link_payment(text), public.payment_link_stale_sessions(text), public.payment_settlement_record(uuid, bigint, bigint, text, text, date),
  public.payment_settlement_pending() to service_role;

commit;
