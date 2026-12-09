-- PAYMENT-CHARTS 6/6: the daily finance reports (owner decision 10, 2026-12-09) and the Stripe settlement sync.
-- Two Excel reports for the previous Melbourne day, emailed at 07:00 Melbourne to the recipients in Business Rules (the Accountant has
-- no email yet): finance.report_support_emails (Student Support: invoices issued) and finance.report_accountant_emails (Accountant:
-- payments, allocations, credits, refunds, write-offs, fees, exceptions, and the 05B / 05C / 05D / 05E / 05F registers). An empty list
-- sends nothing and Finance › Payments shows a warning. Both reports can be downloaded there for any day. The workbook is built by
-- notification-delivery (attachment) and by the browser (download) from finance_daily_report.
-- Settlement: once a day the payments function reads Stripe's balance transactions and payouts of card payments (fee, net, payout,
-- settlement date; Skyline absorbs the fees, students never see them).
-- AVETMISS impact: none.
begin;

do $$ begin
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): decision 10: report recipients are settings; empty = not sent.
  perform public.business_rule_add_setting('finance.report_accountant_emails', 'Daily finance report: Accountant recipients', 'Finance & Payments', 'finance', 'reports', 'json',
    '[]'::jsonb, '{}'::jsonb, 'Email addresses (a list) that get the Accountant daily Excel report at 07:00 Melbourne. Empty: the report is not sent (Finance shows a warning).');
  perform public.business_rule_add_setting('finance.report_support_emails', 'Daily finance report: Student Support recipients', 'Finance & Payments', 'finance', 'reports', 'json',
    '[]'::jsonb, '{}'::jsonb, 'Email addresses (a list) that get the Student Support daily Excel report (invoices issued) at 07:00 Melbourne. Empty: the report is not sent.');
end $$;

create table if not exists public.finance_report_runs (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  kind text not null check (kind in ('accountant', 'support')),
  recipient text not null,
  delivery_id uuid,
  queued_at timestamptz not null default now(),
  unique (day, kind, recipient)
);
alter table public.finance_report_runs enable row level security;
revoke all on public.finance_report_runs from anon, authenticated;
grant select on public.finance_report_runs to authenticated;
drop policy if exists finance_report_runs_staff_read on public.finance_report_runs;
create policy finance_report_runs_staff_read on public.finance_report_runs for select to authenticated using (public.finance_staff());
select public.admin_view_attach('public.finance_report_runs');

create or replace function public.finance_report_recipients(p_kind text) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array(select distinct lower(btrim(x)) from jsonb_array_elements_text(coalesce(public.rule_json(
      case p_kind when 'accountant' then 'finance.report_accountant_emails' else 'finance.report_support_emails' end, '[]'::jsonb), '[]'::jsonb)) x
    where btrim(x) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'), '{}');
$$;

create or replace function public.finance_mel_day(p timestamptz) returns date
language sql immutable as $$ select (p at time zone 'Australia/Melbourne')::date; $$;

drop function if exists public.finance_dollars(bigint);
create or replace function public.finance_dollars(p numeric) returns numeric
language sql immutable as $$ select round(coalesce(p, 0) / 100.0, 2); $$;

/** One day's report: {day, kind, title, sheets [{name, columns [...], rows [[...]]}]}. Amounts in dollars, dates DD/MM/YYYY, Melbourne time. */
create or replace function public.finance_daily_report(p_day date, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_sheets jsonb := '[]'::jsonb; d text := 'DD/MM/YYYY';
begin
  if p_kind = 'support' then
    v_sheets := jsonb_build_array(jsonb_build_object('name', 'Invoices issued',
      'columns', jsonb_build_array('Invoice', 'Student', 'Student no', 'Course', 'Kind', 'Description', 'Issued', 'Due', 'Amount', 'GST', 'Balance'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(v.invoice_number, s.full_name, s.student_number, c.code, v.kind, v.description, to_char(v.invoice_date, d), to_char(v.due_date, d),
          public.finance_dollars(v.total_cents), public.finance_dollars((select sum(i.gst_cents) from public.student_invoice_items i where i.invoice_id = v.id)), public.finance_dollars(v.balance_cents))
          order by v.invoice_number)
        from public.student_invoices v join public.enrollment_students s on s.id = v.student_id left join public.cms_courses c on c.id = v.course_id
        where v.kind is not null and v.invoice_date = p_day), '[]'::jsonb)));
    return jsonb_build_object('day', p_day, 'kind', p_kind, 'title', 'Student Support daily report ' || to_char(p_day, d), 'sheets', v_sheets);
  end if;
  v_sheets := jsonb_build_array(
    jsonb_build_object('name', 'Payments', 'columns', jsonb_build_array('Receipt', 'Paid (Melbourne)', 'Student', 'Student no', 'Course', 'Method', 'Reference', 'Amount', 'Refunded',
        'Stripe fee', 'Net', 'Payout', 'Settled', 'Request version', 'Exception'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(y.receipt_number, to_char(y.paid_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI'), s.full_name, s.student_number, c.code,
          y.method, coalesce(y.external_reference, y.stripe_payment_intent_id), public.finance_dollars(coalesce(y.amount_paid_cents, y.amount_cents)), public.finance_dollars(y.amount_refunded_cents),
          public.finance_dollars(y.stripe_fee_cents), public.finance_dollars(y.stripe_net_cents), y.stripe_payout_id, to_char(y.settled_on, d), y.request_version, y.exception_note) order by y.paid_at)
        from public.payments y join public.enrollment_students s on s.id = y.student_id left join public.cms_courses c on c.id = y.course_id
        where y.ledger and y.status in ('paid', 'refunded') and public.finance_mel_day(y.paid_at) = p_day), '[]'::jsonb)),
    jsonb_build_object('name', 'Allocations', 'columns', jsonb_build_array('When', 'Receipt', 'Student', 'Invoice', 'Invoice kind', 'Amount', 'Reason'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(to_char(a.created_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI'), y.receipt_number, s.full_name, v.invoice_number, v.kind,
          public.finance_dollars(a.amount_cents), a.reason) order by a.created_at)
        from public.payment_allocations a join public.payments y on y.id = a.payment_id join public.student_invoices v on v.id = a.invoice_id join public.enrollment_students s on s.id = v.student_id
        where public.finance_mel_day(a.created_at) = p_day), '[]'::jsonb)),
    jsonb_build_object('name', 'Credits', 'columns', jsonb_build_array('Credit note', 'Applied', 'Student', 'Invoice', 'Type', 'Amount', 'Released to credit', 'Refund', 'Reason'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(cn.number, to_char(cn.applied_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI'), s.full_name, v.invoice_number, cn.kind,
          public.finance_dollars(cn.amount_cents), public.finance_dollars(cn.freed_cents), cn.refund_designated, cn.reason) order by cn.applied_at)
        from public.finance_credit_notes cn join public.student_invoices v on v.id = cn.invoice_id join public.enrollment_students s on s.id = cn.student_id
        where cn.status = 'applied' and cn.kind <> 'write_off' and public.finance_mel_day(cn.applied_at) = p_day), '[]'::jsonb)),
    jsonb_build_object('name', 'Refunds', 'columns', jsonb_build_array('Refund', 'Student', 'Receipt refunded', 'Method', 'Amount', 'Status', 'Stripe refund', 'Reference', 'By'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(f.number, s.full_name, y.receipt_number, t.method, public.finance_dollars(t.amount_cents), t.status, t.stripe_refund_id, t.reference,
          t.executed_by_name) order by t.created_at)
        from public.finance_refund_transactions t join public.finance_refunds f on f.id = t.refund_id join public.payments y on y.id = t.payment_id join public.enrollment_students s on s.id = f.student_id
        where public.finance_mel_day(t.created_at) = p_day), '[]'::jsonb)),
    jsonb_build_object('name', 'Write-offs', 'columns', jsonb_build_array('Credit note', 'Applied', 'Student', 'Invoice', 'Amount', 'Reason'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(cn.number, to_char(cn.applied_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI'), s.full_name, v.invoice_number,
          public.finance_dollars(cn.amount_cents), cn.reason) order by cn.applied_at)
        from public.finance_credit_notes cn join public.student_invoices v on v.id = cn.invoice_id join public.enrollment_students s on s.id = cn.student_id
        where cn.status = 'applied' and cn.kind = 'write_off' and public.finance_mel_day(cn.applied_at) = p_day), '[]'::jsonb)),
    jsonb_build_object('name', 'Fees', 'columns', jsonb_build_array('Fee', 'Student', 'Course', 'Stage', 'Amount', 'GST', 'Status', 'Waiver pending', 'Invoice', 'Raised by', 'Reason'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(f.name, s.full_name, c.code, f.stage, public.finance_dollars(f.amount_cents), public.finance_dollars(f.gst_cents), f.status, f.waiver_pending,
          v.invoice_number, f.raised_by_name, f.reason) order by f.raised_at)
        from public.finance_fee_charges f join public.enrollment_students s on s.id = f.student_id join public.intake_enrolments e on e.id = f.enrolment_id
        left join public.cms_courses c on c.id = e.course_id left join public.student_invoices v on v.id = f.invoice_id
        where public.finance_mel_day(f.raised_at) = p_day or public.finance_mel_day(f.decided_at) = p_day), '[]'::jsonb)),
    jsonb_build_object('name', 'Exceptions', 'columns', jsonb_build_array('Kind', 'Student', 'Receipt', 'Amount', 'Detail'),
      'rows', coalesce((select jsonb_agg(x order by x->>0) from (
          select jsonb_build_array('Payment exception', s.full_name, y.receipt_number, public.finance_dollars(coalesce(y.amount_paid_cents, y.amount_cents)), y.exception_note) x
            from public.payments y join public.enrollment_students s on s.id = y.student_id where y.exception_note is not null and public.finance_mel_day(y.updated_at) = p_day
          union all
          select jsonb_build_array('Qualification credit after the last instalment', s.full_name, y.receipt_number, public.finance_dollars(public.finance_payment_unallocated(y)), 'Held as credit')
            from public.payments y join public.enrollment_students s on s.id = y.student_id where y.surplus_notified_at is not null and public.finance_mel_day(y.surplus_notified_at) = p_day
          union all
          select jsonb_build_array('Staff-recorded payment', s.full_name, y.receipt_number, public.finance_dollars(coalesce(y.amount_paid_cents, y.amount_cents)),
                   y.method || ' ' || coalesce(y.external_reference, '') || ' by ' || coalesce(y.recorded_by_name, ''))
            from public.payments y join public.enrollment_students s on s.id = y.student_id where y.ledger and y.source = 'manual' and public.finance_mel_day(y.created_at) = p_day) z), '[]'::jsonb)),
    jsonb_build_object('name', '05B Credit notes', 'columns', jsonb_build_array('Number', 'Created', 'Student', 'Invoice', 'Type', 'Amount', 'Status', 'Refund', 'By', 'Reason'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(cn.number, to_char(cn.created_at at time zone 'Australia/Melbourne', d), s.full_name, v.invoice_number, cn.kind, public.finance_dollars(cn.amount_cents),
          cn.status, cn.refund_designated, cn.created_by_name, cn.reason) order by cn.created_at)
        from public.finance_credit_notes cn join public.student_invoices v on v.id = cn.invoice_id join public.enrollment_students s on s.id = cn.student_id), '[]'::jsonb)),
    jsonb_build_object('name', '05C Enrolment changes', 'columns', jsonb_build_array('Event', 'Event date', 'Student', 'Course', 'Status', 'Target', 'Decision target', 'Routes', 'Clearance', 'Decided by'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(public.finance_assessment_label(a.event), to_char(a.event_on, d), s.full_name, c.code, a.status, to_char(a.target_on, d),
          to_char(a.decision_target_on, d), array_to_string(a.routes, ', '), a.clearance, a.decided_by_name) order by a.opened_at)
        from public.finance_assessments a join public.enrollment_students s on s.id = a.student_id join public.intake_enrolments e on e.id = a.enrolment_id left join public.cms_courses c on c.id = e.course_id), '[]'::jsonb)),
    jsonb_build_object('name', '05D Refunds', 'columns', jsonb_build_array('Number', 'Requested', 'Student', 'Source', 'Requested amount', 'Assessed', 'Approved', 'Deadline', 'Paid', 'Status'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(f.number, to_char(f.created_at at time zone 'Australia/Melbourne', d), s.full_name, f.source, public.finance_dollars(f.requested_cents),
          public.finance_dollars(f.assessed_cents), public.finance_dollars(f.approved_cents), to_char(f.deadline_on, d),
          public.finance_dollars((select sum(t.amount_cents) from public.finance_refund_transactions t where t.refund_id = f.id and t.status = 'succeeded')), f.status) order by f.created_at)
        from public.finance_refunds f join public.enrollment_students s on s.id = f.student_id), '[]'::jsonb)),
    jsonb_build_object('name', '05E Bad debt', 'columns', jsonb_build_array('Student', 'Course', 'Oldest due', 'Days past due', 'Flag', 'Accounting', 'Recovery', 'Written off', 'Reversed'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(s.full_name, c.code, to_char(k.oldest_due_on, d), p_day - k.oldest_due_on, k.flag_days, k.accounting_status, k.legal_status,
          public.finance_dollars(k.written_off_cents), public.finance_dollars(k.reversed_cents)) order by k.oldest_due_on)
        from public.finance_debt_cases k join public.enrollment_students s on s.id = k.student_id join public.intake_enrolments e on e.id = k.enrolment_id left join public.cms_courses c on c.id = e.course_id), '[]'::jsonb)),
    jsonb_build_object('name', '05F Conditional fees', 'columns', jsonb_build_array('Raised', 'Fee', 'Student', 'Amount', 'Status', 'Waiver pending', 'Invoice', 'Decided by'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(to_char(f.raised_at at time zone 'Australia/Melbourne', d), f.name, s.full_name, public.finance_dollars(f.amount_cents), f.status, f.waiver_pending,
          v.invoice_number, f.decided_by_name) order by f.raised_at)
        from public.finance_fee_charges f join public.enrollment_students s on s.id = f.student_id left join public.student_invoices v on v.id = f.invoice_id), '[]'::jsonb)));
  return jsonb_build_object('day', p_day, 'kind', 'accountant', 'title', 'Accountant daily report ' || to_char(p_day, d), 'sheets', v_sheets);
end $$;

/** Finance › Payments › Reports: the recipients, the warnings and a report for download. */
create or replace function public.finance_report_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_day date; v_kind text := coalesce(nullif(d->>'kind', ''), 'accountant');
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  if p_action = 'settings' then
    return jsonb_build_object('accountant', to_jsonb(public.finance_report_recipients('accountant')), 'support', to_jsonb(public.finance_report_recipients('support')),
      'warnings', to_jsonb(array_remove(array[
        case when cardinality(public.finance_report_recipients('accountant')) = 0 then 'The Accountant daily report is not sent: add its recipients (Business Rules › Finance & Payments › Daily finance report: Accountant recipients).' end,
        case when cardinality(public.finance_report_recipients('support')) = 0 then 'The Student Support daily report is not sent: add its recipients (Business Rules › Finance & Payments › Daily finance report: Student Support recipients).' end], null)),
      'recent', coalesce((select jsonb_agg(jsonb_build_object('day', r.day, 'kind', r.kind, 'recipient', r.recipient, 'queuedAt', r.queued_at,
          'state', (select n.state from public.notification_deliveries n where n.id = r.delivery_id)) order by r.queued_at desc)
        from (select * from public.finance_report_runs order by queued_at desc limit 20) r), '[]'::jsonb));
  elsif p_action = 'report' then
    begin v_day := coalesce(nullif(d->>'day', '')::date, public.course_intake_today() - 1); exception when others then raise exception 'Choose the day.' using errcode = '22023'; end;
    if v_kind not in ('accountant', 'support') then raise exception 'Choose the report.' using errcode = '22023'; end if;
    return public.finance_daily_report(v_day, v_kind);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

/** Hourly: at 07:00 Melbourne and later, yesterday's reports are queued once per recipient (the workbook is attached by notification-delivery). */
create or replace function public.finance_reports_queue() returns integer
language plpgsql security definer set search_path = public as $$
declare v_now timestamp := now() at time zone 'Australia/Melbourne'; v_day date := (now() at time zone 'Australia/Melbourne')::date - 1; k text; v_to text; v_id uuid; n integer := 0; v_title text;
begin
  if extract(hour from v_now) < 7 then return 0; end if;
  foreach k in array array['support', 'accountant'] loop
    v_title := case k when 'support' then 'Student Support daily report ' else 'Accountant daily report ' end || to_char(v_day, 'DD/MM/YYYY');
    foreach v_to in array public.finance_report_recipients(k) loop
      continue when exists (select 1 from public.finance_report_runs r where r.day = v_day and r.kind = k and r.recipient = v_to);
      insert into public.notification_deliveries(recipient_email, event, template_source, subject, body, html_body, signing)
      values (v_to, 'finance_report_' || k, 'default', v_title, v_title || E' (Melbourne time) is attached as an Excel workbook.\n\nIt can also be downloaded in Finance › Payments › Reports.',
              public.email_html_wrap(null, v_title, v_title || E' (Melbourne time) is attached as an Excel workbook.\n\nIt can also be downloaded in Finance › Payments › Reports.'), false)
      returning id into v_id;
      insert into public.finance_report_runs(day, kind, recipient, delivery_id) values (v_day, k, v_to, v_id);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

/** The report of a queued delivery (notification-delivery, service role). */
create or replace function public.finance_report_for_delivery(p_delivery uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('fileName', format('%s-report-%s.xlsx', r.kind, to_char(r.day, 'YYYY-MM-DD')), 'report', public.finance_daily_report(r.day, r.kind))
  from public.finance_report_runs r where r.delivery_id = p_delivery;
$$;

/** Daily: asks the payments function to read Stripe settlement details (service role key from Vault, as the other function crons). */
create or replace function public.payment_settlement_dispatch() returns bigint
language plpgsql security definer set search_path = public, vault, net, pg_temp as $$
declare v_key text; v_url text;
begin
  if not exists (select 1 from public.payments where source = 'stripe' and status in ('paid', 'refunded') and stripe_payment_intent_id is not null
                   and (stripe_balance_txn_id is null or stripe_payout_id is null) and paid_at > now() - interval '60 days') then
    return null;
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key' limit 1;
  select regexp_replace(decrypted_secret, '^(https?://[^/]+)/.*$', '\1') || '/functions/v1/payments' into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url' limit 1;
  if nullif(v_key, '') is null or v_url !~ '^https://[^/]+/functions/v1/payments$' then return null; end if;
  return public.cron_http_post('payments-settlement', url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('action', 'settlement_sync'), timeout_milliseconds := 55000);
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('finance-reports-daily', 'payments-settlement');
    perform cron.schedule('finance-reports-daily', '20 * * * *', 'select public.finance_reports_queue()');
    perform cron.schedule('payments-settlement', '40 15 * * *', 'select public.payment_settlement_dispatch()');
  end if;
end $$;

revoke all on function public.finance_report_recipients(text), public.finance_daily_report(date, text), public.finance_report_admin(text, jsonb), public.finance_reports_queue(),
  public.finance_report_for_delivery(uuid), public.payment_settlement_dispatch() from public, anon, authenticated;
grant execute on function public.finance_report_admin(text, jsonb) to authenticated;
grant execute on function public.finance_report_for_delivery(uuid) to service_role;

commit;
