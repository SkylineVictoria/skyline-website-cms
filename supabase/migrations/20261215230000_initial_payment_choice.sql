-- INITIAL-PAYMENT-CHOICE (owner 2026-12-15, "Initial payment: one step, the student picks the amount"):
--  * The offer is signed -> one initial-payment email with the pay link (initial_fees_on_offer_accepted, unchanged). On the link the student
--    picks any amount from the minimum (Business Rule finance.initial_fee_min_first_part, $500) up to the full initial fees (enrolment +
--    material fees from the course / payment plan); the full amount is preselected in the page.
--  * A partial payment works like the former staff split: the rest stays on the initial-fees invoice (on the student's Qualification once
--    the CoE / VoE is issued) and is due by the student's course start (student_course_start; a split already set keeps its own date), with
--    the existing reminders (initial_fees_reminders_tick, system-tick). No new jobs.
--  * States: none / due (Initial payment pending) / partial (received, part) / paid (received, full). The staff split and the gate override
--    are gone (initial_fees_admin refuses them); staff still record a payment received (any amount up to the balance) and email again.
--  * Issue CoE / VoE (issue_coe_voe_check / issue_coe_voe / portal_coe_voe_issue): only once at least the minimum is received (or the fees
--    are paid in full when they are less than the minimum).
--  * application_initial_payments(ids): one line per application for the lists and drawers ("Initial payment pending" / "received").
begin;

create or replace function public.initial_fee_totals(p_application uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_billed bigint; v_paid bigint; v_bal bigint; v_credit bigint; v_due date; v_state text; v_need bigint; v_rest date; s public.initial_fee_splits;
  -- rule-policy: business finance.initial_fee_min_first_part 2026-12-15 owner (INITIAL-PAYMENT-CHOICE): the least the student pays now.
  v_floor bigint := greatest(1, public.rule_int('finance.initial_fee_min_first_part', 500)) * 100;
begin
  select coalesce(sum(total_cents), 0), coalesce(sum(paid_cents), 0), coalesce(sum(balance_cents), 0), coalesce(sum(credited_cents), 0), min(due_date)
    into v_billed, v_paid, v_bal, v_credit, v_due from public.initial_fee_invoices(p_application);
  -- what opens the CoE / VoE: the minimum, or the whole initial fees when they are less
  v_need := least(v_floor, v_billed);
  -- a split set by staff before 2026-12-15 keeps its date for the rest; otherwise the rest is due by the course start (never before the invoice's due date)
  select * into s from public.initial_fee_splits where application_id = p_application and cancelled_at is null;
  v_rest := coalesce(s.remainder_due_date,
    greatest(v_due, (select min(public.student_course_start(p_application, v.course_id)) from public.initial_fee_invoices(p_application) v where v.course_id is not null)), v_due);
  v_state := case when v_billed = 0 then 'none' when v_bal <= 0 then 'paid' when v_paid > 0 and v_paid >= v_need then 'partial' else 'due' end;
  return jsonb_build_object('billedCents', v_billed, 'paidCents', v_paid, 'balanceCents', v_bal, 'creditedCents', v_credit, 'state', v_state,
    -- due now: what is still needed to reach the minimum (by the due date); the rest (by the course start) may be paid with it or later
    'dueNowCents', case when v_state = 'due' then least(v_bal, greatest(v_need - v_paid, 0)) else 0 end,
    'laterCents', case when v_state = 'due' then greatest(v_bal - least(v_bal, greatest(v_need - v_paid, 0)), 0) when v_state = 'partial' then v_bal else 0 end,
    'dueDate', v_due, 'restDueDate', v_rest,
    -- the pay link: from the minimum (or the balance when less) up to the balance
    'minPayCents', case when v_bal > 0 then least(v_bal, v_floor) else 0 end, 'maxPayCents', greatest(v_bal, 0),
    'minFirstPartCents', v_floor, 'neededCents', v_need,
    'gateOk', v_state in ('none', 'paid', 'partial'));
end $function$;

create or replace function public.initial_fee_gate(p_application uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare t jsonb := public.initial_fee_totals(p_application);
begin
  return jsonb_build_object('ok', (t->>'gateOk')::boolean, 'state', t->>'state', 'override', null,
    'detail', case t->>'state'
      when 'none' then 'No initial fees on this application'
      when 'paid' then 'Initial payment received in full (' || public.payment_money((t->>'paidCents')::bigint) || ')'
      when 'partial' then 'Initial payment received: partial, ' || public.payment_money((t->>'paidCents')::bigint) || ' of ' || public.payment_money((t->>'billedCents')::bigint)
        || '; the rest (' || public.payment_money((t->>'balanceCents')::bigint) || ') is due ' || to_char((t->>'restDueDate')::date, 'DD/MM/YYYY')
      else 'Initial payment pending: at least ' || public.payment_money((t->>'neededCents')::bigint) || ' must be paid first'
        || case when (t->>'paidCents')::bigint > 0 then ' (' || public.payment_money((t->>'paidCents')::bigint) || ' of ' || public.payment_money((t->>'billedCents')::bigint) || ' received)' else '' end end);
end $function$;

-- One line per application for the lists and drawers: state, amounts and the words shown under the status.
create or replace function public.application_initial_payments(p_applications uuid[])
 returns table(application_id uuid, state text, paid_cents bigint, billed_cents bigint, needed_cents bigint, gate_ok boolean, label text)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_staff boolean := public.finance_staff() or public.portal_is_slit_admin(); r record; t jsonb;
begin
  for r in select distinct v.application_id as id from public.student_invoices v
            where v.application_id = any(coalesce(p_applications, '{}'::uuid[])) and v.initial_fee and not v.is_void loop
    continue when not (v_staff or public.portal_can_access_application(r.id));
    t := public.initial_fee_totals(r.id);
    continue when t->>'state' = 'none';
    application_id := r.id; state := t->>'state'; paid_cents := (t->>'paidCents')::bigint; billed_cents := (t->>'billedCents')::bigint;
    needed_cents := (t->>'neededCents')::bigint; gate_ok := (t->>'gateOk')::boolean;
    label := case state when 'paid' then 'Initial payment received · Full' when 'partial' then 'Initial payment received · Partial' else 'Initial payment pending' end;
    return next;
  end loop;
end $function$;
revoke all on function public.application_initial_payments(uuid[]) from public, anon;
grant execute on function public.application_initial_payments(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION public.initial_fees_admin(p_application uuid, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); a public.enrollment_applications; t jsonb; s public.initial_fee_splits; v_first bigint; v_due date; v_reason text;
  v_amount bigint; v_on date; v_method text; v_ref text; v_inv public.student_invoices; v_pay uuid;
begin
  perform public.finance_require(array['admin', 'rto_manager'], 'manage initial fees');
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null then raise exception 'Application not found' using errcode = '42501'; end if;
  t := public.initial_fee_totals(a.id);
  v_reason := left(btrim(coalesce(d->>'reason', '')), 1000);
  if p_action in ('split_set', 'split_cancel', 'override') then
    -- INITIAL-PAYMENT-CHOICE (owner 2026-12-15): the student picks the amount on the pay link (from the minimum up to the full initial fees);
    -- there is no staff split and no override of the Issue CoE / VoE gate any more.
    raise exception 'The student chooses the amount on the pay link (at least %, up to the full initial fees); there is no split or override any more.',
      public.payment_money((t->>'minFirstPartCents')::bigint) using errcode = '22023';
  elsif p_action = 'record_received' then
    if (t->>'balanceCents')::bigint <= 0 then raise exception 'The initial fees are paid.' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' then raise exception 'Enter the amount received.' using errcode = '22023'; end if;
    v_amount := (d->>'amountCents')::bigint;
    if v_amount < 50 or v_amount > (t->>'balanceCents')::bigint then raise exception 'Enter up to %.', public.payment_money((t->>'balanceCents')::bigint) using errcode = '22023'; end if;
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
  else
    raise exception 'Unknown action %', p_action using errcode = '22023';
  end if;
  return public.initial_fees_json(a.id, true);
end $function$;


CREATE OR REPLACE FUNCTION public.initial_fees_mail(p_application uuid, p_kind text, p_payment uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_due := case when t->>'state' = 'partial' then (t->>'restDueDate')::date else (t->>'dueDate')::date end;
  v_amount := (t->>'balanceCents')::bigint;
  if p_kind = 'issued' then
    v_subject := 'Your initial fees: ' || public.payment_money((t->>'billedCents')::bigint) || ' (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\nThank you for accepting your offer (application ' || v_ref || E'). Your initial fees are:\n\n' || coalesce(v_lines, '')
      || E'\n\nTotal: ' || public.payment_money((t->>'billedCents')::bigint) || ', due ' || to_char(v_due, 'DD/MM/YYYY') || '.'
      || case when (t->>'minPayCents')::bigint < (t->>'balanceCents')::bigint then E'\n\nYou choose how much to pay: the full amount, or at least ' || public.payment_money((t->>'minPayCents')::bigint)
         || ' now and the rest by ' || to_char((t->>'restDueDate')::date, 'DD/MM/YYYY') || '.' else '' end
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
      || case when t->>'state' = 'due' and (t->>'minPayCents')::bigint < (t->>'balanceCents')::bigint then E'\n\nYou can pay it in full, or at least ' || public.payment_money((t->>'minPayCents')::bigint)
                || ' now and the rest by ' || to_char((t->>'restDueDate')::date, 'DD/MM/YYYY') || '.' else '' end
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
                || case when t->>'state' = 'partial' then ', due ' || to_char((t->>'restDueDate')::date, 'DD/MM/YYYY') else '' end || E'.\n\nPay now: ' || v_link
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
end $function$;


CREATE OR REPLACE FUNCTION public.initial_fees_reminders_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; t jsonb; v_due date; v_today date := public.course_intake_today(); v_stage text; v_last timestamptz; n integer := 0;
  v_before integer := greatest(2, public.rule_int('finance.plan_reminder_days', 3)); v_gap integer := greatest(1, public.rule_int('finance.plan_warning_working_days', 5));
begin
  for r in select distinct v.application_id from public.student_invoices v join public.enrollment_applications a on a.id = v.application_id
            where v.initial_fee and not v.is_void and v.balance_cents > 0 and a.status not in ('withdrawn', 'rejected') loop
    t := public.initial_fee_totals(r.application_id);
    continue when t->>'state' not in ('due', 'partial');
    v_due := case when t->>'state' = 'partial' then (t->>'restDueDate')::date else (t->>'dueDate')::date end;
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
        || ': ' || public.payment_money((t->>'balanceCents')::bigint) || ' due ' || to_char(v_due, 'DD/MM/YYYY'),
        jsonb_build_object('stage', v_stage, 'dueDate', v_due), 'Skyline (scheduled)');
      n := n + 1;
    end if;
  end loop;
  return n;
end $function$;


-- Issue CoE / VoE: the check's label and the refusal name the minimum initial payment (no split / override wording).
do $patch$
declare d text; n int;
begin
  d := pg_get_functiondef('public.issue_coe_voe_check(uuid)'::regprocedure);
  n := (length(d) - length(replace(d, 'Initial fees paid (or the split''''s first part received)', ''))) / length('Initial fees paid (or the split''''s first part received)');
  if n <> 1 then raise exception 'INITIAL-PAYMENT-CHOICE: issue_coe_voe_check label anchor found % times', n; end if;
  d := replace(d, '''Initial fees paid (or the split''''s first part received)''',
    '''At least '' || public.payment_money((public.initial_fee_totals(a.id)->>''neededCents'')::bigint) || '' of the initial payment received''');
  execute d;

  d := pg_get_functiondef('public.issue_coe_voe(uuid,text,text,date,text,text,text,boolean)'::regprocedure);
  n := (length(d) - length(replace(d, 'Record the payment, split the fees or override (Fees on the application).', ''))) / length('Record the payment, split the fees or override (Fees on the application).');
  if n <> 1 then raise exception 'INITIAL-PAYMENT-CHOICE: issue_coe_voe message anchor found % times', n; end if;
  execute replace(d, 'Record the payment, split the fees or override (Fees on the application).', 'The CoE / VoE is issued once the student has paid at least the minimum initial payment (Initial payment on the application).');

  d := pg_get_functiondef('public.portal_coe_voe_issue(uuid,text)'::regprocedure);
  n := (length(d) - length(replace(d, 'Record the payment, split the fees or override (Fees on the application).', ''))) / length('Record the payment, split the fees or override (Fees on the application).');
  if n <> 1 then raise exception 'INITIAL-PAYMENT-CHOICE: portal_coe_voe_issue message anchor found % times', n; end if;
  execute replace(d, 'Record the payment, split the fees or override (Fees on the application).', 'The CoE / VoE is issued once the student has paid at least the minimum initial payment (Initial payment on the application).');
end $patch$;

commit;
