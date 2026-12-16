-- OFFER-SIGN-PAY (client decision 2026-12-16, "Offer letter: sign, then pay in the same link"). Replaces the 11 Dec "signing shows no payment,
-- a separate email for payment" flow and the 15 Dec "the student picks any amount from $500" picker (INITIAL-PAYMENT-CHOICE).
--  * Signing is never held back by payment. Signing accepts the offer and invoices the initial fees (enrolment + material, unchanged) WITHOUT an
--    email; the same signing link then shows step 2 "Pay your initial fees" (offer_signing_state.initialFees: the amount due now, what stays
--    pending after it, the pay token for payments link_checkout / link_confirm).
--  * The student never chooses an amount: the server works out what is due now (initial_fee_totals.dueNowCents: the whole balance, or, while an
--    Admin's split is open and its first part is not paid yet, what is left of the first part) and refuses any other amount
--    (initial_fee_link_payment). Stale Stripe sessions (another amount) are cancelled here and expired at Stripe by the payments function.
--  * Split: Admin only, only before any payment, first part at least finance.initial_fee_min_first_part ($500) and less than the fees, reason
--    required and logged; no email. Cancelling a split works the same way. Open card checkouts are cancelled at once.
--  * Emails: exactly one "Offer letter signed – payment pending" (student only, with a fresh personal link to the same signing page, minted by
--    email-sender through notification_delivery_deposit_reminder) when nothing is paid finance.initial_fee_pending_email_minutes (60) after
--    signing (initial_fees_pending_tick, system tick). No email on signing, on a split or for a card payment (Stripe sends its receipt); the
--    due-date reminders run only for what is left after a part payment.
--  * Status line (application_initial_payments): "Offer signed · payment pending" -> "Initial payment part-paid · $X pending" -> "Initial payment done".
--  * Issue CoE / VoE keeps its gate (at least the minimum received).
-- rules-register: OFFER-SIGN-PAY (fixedRules.ts) + business rule finance.initial_fee_pending_email_minutes.
begin;

-- ------------------------------------------------------------------ guards: the functions replaced below are the ones hosted runs
do $guard$
declare r record; v text;
begin
  for r in select * from (values
    ('public.initial_fee_totals(uuid)', 'fa070843e146d5dfb61e7771e67e098d'),
    ('public.initial_fee_gate(uuid)', '8f01765f3d4bc1602ad4fbf06feb2cc2'),
    ('public.application_initial_payments(uuid[])', 'f0a81a5c2e0ac6df7bbb35728c87313e'),
    ('public.initial_fees_admin(uuid,text,jsonb)', '6d314b32d4700cddf32670238350b4b7'),
    ('public.initial_fees_mail(uuid,text,uuid)', 'e218e97c4570df7463356d698dd2a682'),
    ('public.initial_fees_reminders_tick()', 'd22e0accd3bebff788dc3c47d997c6a5'),
    ('public.initial_fee_link_payment(text,bigint)', '731ec0ea387635e5f4033b3e944636c9'),
    ('public.initial_fee_link_stale_sessions(text,bigint)', 'de309cebc05a0566471c76646af008b1'),
    ('public.initial_fees_on_offer_accepted()', 'a52d2a408e91817b79df0ded5109d053'),
    ('public.initial_fee_payment_paid()', '8eb623417ab7efe1051e3372704bfb65'),
    ('public.initial_fees_get(uuid)', '59d66dd32209544872da773cd0c61b85'),
    ('public.offer_signing_state(uuid)', 'b50cb3c12ba7353e213096bfb60080ac'),
    ('public.notification_delivery_deposit_reminder(uuid,uuid,text)', 'b807ba24e2a91178c20ce534d88b63f0')) x(f, m) loop
    v := md5(replace(pg_get_functiondef(r.f::regprocedure), chr(13), ''));
    if v <> r.m then raise exception 'OFFER-SIGN-PAY: % changed since this migration was written (md5 %)', r.f, v; end if;
  end loop;
end $guard$;

-- ------------------------------------------------------------------ rule
do $rules$ begin
  perform public.business_rule_add_setting('finance.initial_fee_pending_email_minutes', 'Initial fees: minutes after signing before the "payment pending" email', 'Finance & Payments', 'finance',
    'initial_fees', 'number', to_jsonb(60), jsonb_build_object('min', 5, 'max', 1440),
    'When a student signs the offer letter but has not paid the initial fees this many minutes later, one email "Offer letter signed – payment pending" is sent with a link back to the payment step. It is sent once only.');
end $rules$;

-- ------------------------------------------------------------------ amounts: what is due now (never chosen by the student)
create or replace function public.initial_fee_totals(p_application uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_billed bigint; v_paid bigint; v_bal bigint; v_credit bigint; v_due date; v_state text; v_need bigint; v_rest date; v_now bigint; s public.initial_fee_splits;
  -- rule-policy: operational offer-sign-pay 2026-12-16 owner (OFFER-SIGN-PAY): the least first part of an Admin's split, also what opens the CoE / VoE, is the Business Rules setting finance.initial_fee_min_first_part.
  v_floor bigint := greatest(1, public.rule_int('finance.initial_fee_min_first_part', 500)) * 100;
begin
  select coalesce(sum(total_cents), 0), coalesce(sum(paid_cents), 0), coalesce(sum(balance_cents), 0), coalesce(sum(credited_cents), 0), min(due_date)
    into v_billed, v_paid, v_bal, v_credit, v_due from public.initial_fee_invoices(p_application);
  -- what opens the CoE / VoE: the minimum, or the whole initial fees when they are less (unchanged)
  v_need := least(v_floor, v_billed);
  select * into s from public.initial_fee_splits where application_id = p_application and cancelled_at is null;
  v_rest := coalesce(s.remainder_due_date,
    greatest(v_due, (select min(public.student_course_start(p_application, v.course_id)) from public.initial_fee_invoices(p_application) v where v.course_id is not null)), v_due);
  v_state := case when v_billed = 0 then 'none' when v_bal <= 0 then 'paid' when v_paid > 0 then 'partial' else 'due' end;
  -- due now: the whole balance; while an Admin's split is open and its first part is not paid yet, what is left of the first part
  v_now := case when v_bal <= 0 then 0 when s.id is not null and v_paid < s.first_part_cents then least(v_bal, s.first_part_cents - v_paid) else v_bal end;
  return jsonb_build_object('billedCents', v_billed, 'paidCents', v_paid, 'balanceCents', v_bal, 'creditedCents', v_credit, 'state', v_state,
    'dueNowCents', v_now, 'pendingAfterCents', greatest(v_bal - v_now, 0), 'laterCents', greatest(v_bal - v_now, 0),
    'dueDate', v_due, 'restDueDate', v_rest,
    -- the pay link takes exactly the amount due now
    'minPayCents', v_now, 'maxPayCents', v_now,
    'minFirstPartCents', v_floor, 'neededCents', v_need,
    'split', case when s.id is not null then jsonb_build_object('firstPartCents', s.first_part_cents, 'reason', s.reason, 'by', s.created_by_name, 'at', s.created_at,
      'remainderDueDate', s.remainder_due_date) end,
    'gateOk', v_billed = 0 or v_bal <= 0 or v_paid >= v_need);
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
    'detail', case
      when t->>'state' = 'none' then 'No initial fees on this application'
      when t->>'state' = 'paid' then 'Initial payment done (' || public.payment_money((t->>'paidCents')::bigint) || ')'
      when t->>'state' = 'partial' and (t->>'gateOk')::boolean then 'Initial payment part-paid: ' || public.payment_money((t->>'paidCents')::bigint) || ' of ' || public.payment_money((t->>'billedCents')::bigint)
        || '; ' || public.payment_money((t->>'balanceCents')::bigint) || ' pending, due ' || to_char((t->>'restDueDate')::date, 'DD/MM/YYYY')
      else 'Initial payment pending: at least ' || public.payment_money((t->>'neededCents')::bigint) || ' must be paid first'
        || case when (t->>'paidCents')::bigint > 0 then ' (' || public.payment_money((t->>'paidCents')::bigint) || ' of ' || public.payment_money((t->>'billedCents')::bigint) || ' received)' else '' end end);
end $function$;

-- One line per application for the lists and drawers.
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
    label := case state when 'paid' then 'Initial payment done'
      when 'partial' then 'Initial payment part-paid · ' || public.payment_money((t->>'balanceCents')::bigint) || ' pending'
      else 'Offer signed · payment pending' end;
    return next;
  end loop;
end $function$;

-- ------------------------------------------------------------------ staff: split (Admin only, before any payment), record a payment, email again
CREATE OR REPLACE FUNCTION public.initial_fees_admin(p_application uuid, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); a public.enrollment_applications; t jsonb; s public.initial_fee_splits; v_first bigint; v_reason text;
  v_amount bigint; v_on date; v_method text; v_ref text; v_inv public.student_invoices; v_pay uuid; v_n integer;
begin
  perform public.finance_require(array['admin', 'rto_manager'], 'manage initial fees');
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null then raise exception 'Application not found' using errcode = '42501'; end if;
  t := public.initial_fee_totals(a.id);
  v_reason := left(btrim(coalesce(d->>'reason', '')), 1000);
  if p_action in ('split_set', 'split_cancel') then
    -- rule-policy: system initial-fee-split 2026-12-16 owner (OFFER-SIGN-PAY): only an Admin splits, only before any payment, with a reason; the student never chooses.
    perform public.finance_require(array['admin'], 'split the initial payment');
    if (t->>'billedCents')::bigint <= 0 then raise exception 'There are no initial fees on this application.' using errcode = '22023'; end if;
    if (t->>'paidCents')::bigint > 0 then raise exception 'A payment has already been received: the split can only be set or removed before the first payment.' using errcode = '22023'; end if;
    if a.status in ('withdrawn', 'rejected') then raise exception 'This application is closed.' using errcode = '22023'; end if;
    if exists (select 1 from public.payments y where y.application_id = a.id and y.source = 'stripe' and y.status = 'processing') then
      raise exception 'A card payment is being processed. Try again in a few minutes.' using errcode = '55000';
    end if;
    if v_reason = '' then raise exception 'Give the reason for the split.' using errcode = '22023'; end if;
    select * into s from public.initial_fee_splits where application_id = a.id and cancelled_at is null for update;
    if p_action = 'split_set' then
      if coalesce(d->>'firstPartCents', '') !~ '^[0-9]+$' then raise exception 'Enter the first part.' using errcode = '22023'; end if;
      v_first := (d->>'firstPartCents')::bigint;
      if v_first < (t->>'minFirstPartCents')::bigint or v_first >= (t->>'billedCents')::bigint then
        raise exception 'The first part must be at least % and less than %.', public.payment_money((t->>'minFirstPartCents')::bigint), public.payment_money((t->>'billedCents')::bigint) using errcode = '22023';
      end if;
      if s.id is not null then
        update public.initial_fee_splits set cancelled_at = now(), cancelled_by_name = public.payment_staff_name(), cancel_reason = 'Replaced: ' || v_reason where id = s.id;
      end if;
      insert into public.initial_fee_splits(application_id, first_part_cents, remainder_due_date, reason, created_by, created_by_name)
      values (a.id, v_first, (t->>'restDueDate')::date, v_reason, auth.uid(), public.payment_staff_name());
      perform public.initial_fee_log(a.id, 'split_set', 'Split: ' || public.payment_money(v_first) || ' now, ' || public.payment_money((t->>'billedCents')::bigint - v_first)
        || ' pending after it (' || v_reason || ')', jsonb_build_object('firstPartCents', v_first, 'pendingCents', (t->>'billedCents')::bigint - v_first, 'reason', v_reason,
        'previousFirstPartCents', s.first_part_cents), public.payment_staff_name());
    else
      if s.id is null then raise exception 'There is no split to remove.' using errcode = '22023'; end if;
      update public.initial_fee_splits set cancelled_at = now(), cancelled_by_name = public.payment_staff_name(), cancel_reason = v_reason where id = s.id;
      perform public.initial_fee_log(a.id, 'split_cancelled', 'Split removed: the full ' || public.payment_money((t->>'billedCents')::bigint) || ' is due now (' || v_reason || ')',
        jsonb_build_object('firstPartCents', s.first_part_cents, 'reason', v_reason), public.payment_staff_name());
    end if;
    -- a card checkout opened for the old amount can no longer be paid: cancelled here, expired at Stripe by the payments function
    update public.payments set status = 'canceled', checkout_url = null, checkout_expires_at = null, updated_at = now()
     where application_id = a.id and source = 'stripe' and status in ('pending', 'open', 'failed');
    get diagnostics v_n = row_count;
  elsif p_action = 'override' then
    raise exception 'There is no override: the CoE / VoE is issued once at least % of the initial payment is received.', public.payment_money((t->>'neededCents')::bigint) using errcode = '22023';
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
    if (t->>'balanceCents')::bigint <= 0 then raise exception 'Nothing is left to pay.' using errcode = '22023'; end if;
    v_n := public.initial_fees_mail(a.id, 'pending');
    if v_n = 0 then v_n := public.initial_fees_mail(a.id, 'issued'); end if;
    perform public.initial_fee_log(a.id, 'resent', 'Payment link emailed again', '{}'::jsonb);
  else
    raise exception 'Unknown action %', p_action using errcode = '22023';
  end if;
  return public.initial_fees_get(a.id);
end $function$;

-- ------------------------------------------------------------------ emails
CREATE OR REPLACE FUNCTION public.initial_fees_mail(p_application uuid, p_kind text, p_payment uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; t jsonb; v_contact jsonb; v_agent public.portal_profiles; v_student text; v_ref text; v_name text; v_lines text; v_subject text;
  v_body text; v_agent_body text; v_link text; v_n integer := 0; y public.payments; v_due date; v_amount bigint; v_now text; l public.enrollment_offer_letters; v_delivery uuid;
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
  v_now := 'To pay now: ' || public.payment_money((t->>'dueNowCents')::bigint)
    || case when (t->>'pendingAfterCents')::bigint > 0 then E'\nPending after this: ' || public.payment_money((t->>'pendingAfterCents')::bigint) || ', due by ' || to_char((t->>'restDueDate')::date, 'DD/MM/YYYY') else '' end;
  if p_kind = 'pending' then
    -- OFFER-SIGN-PAY: the one "payment pending" email, to the student only, with a fresh personal link to the signing page's payment step
    -- (added by email-sender through notification_delivery_deposit_reminder: event offer_deposit_reminder, signing = true).
    if v_amount <= 0 or a.status in ('withdrawn', 'rejected') or coalesce(v_contact->>'email', '') = '' then return 0; end if;
    select * into l from public.enrollment_offer_letters q where q.application_id = a.id and q.accepted_at is not null and q.signing_request_id is not null order by q.issued_at desc limit 1;
    if l.id is null then return 0; end if;
    v_subject := 'Offer letter signed – payment pending (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\nThank you for signing your offer letter (application ' || v_ref || E'). Your initial fees are still to be paid:\n\n' || coalesce(v_lines, '')
      || E'\n\n' || v_now || E'\n\nOpen your offer page to pay by card; no sign-in is needed.\n\n' || v_name;
    insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
    values (a.tenant_id, a.id, v_contact->>'email', 'offer_deposit_reminder', 'default', left(v_subject, 250), v_body, public.email_html_wrap(a.tenant_id, left(v_subject, 250), v_body), true)
    returning id into v_delivery;
    perform public.initial_fee_log(a.id, 'emailed', 'Email "Offer letter signed – payment pending" sent with the link to pay',
      jsonb_build_object('kind', 'pending', 'delivery', v_delivery, 'dueNowCents', (t->>'dueNowCents')::bigint), 'Skyline');
    return 1;
  elsif p_kind = 'issued' then
    -- only when staff email the link again and the offer was not signed online (no signing link): the permanent pay link
    v_subject := 'Your initial fees: ' || public.payment_money(v_amount) || ' (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\nYour initial fees for application ' || v_ref || E' are:\n\n' || coalesce(v_lines, '')
      || E'\n\n' || v_now || E'\n\nYou can pay by card on your personal page; no sign-in is needed.\n\nPay now: ' || v_link || E'\n\n' || v_name;
    v_agent_body := null;
  elsif p_kind in ('before', 'overdue') then
    if v_amount <= 0 then return 0; end if;
    v_subject := case when p_kind = 'overdue' then 'Overdue: your initial fees of ' else 'Reminder: your initial fees of ' end || public.payment_money(v_amount)
      || ' are due ' || to_char(v_due, 'DD/MM/YYYY') || ' (application ' || v_ref || ')';
    v_body := 'Hello ' || v_student || E',\n\n' || case when p_kind = 'overdue' then 'Your initial fees of ' || public.payment_money(v_amount) || ' were due on ' || to_char(v_due, 'DD/MM/YYYY') || ' and are not paid yet.'
        else 'A reminder: your initial fees of ' || public.payment_money(v_amount) || ' are due on ' || to_char(v_due, 'DD/MM/YYYY') || '.' end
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
                || ', due ' || to_char((t->>'restDueDate')::date, 'DD/MM/YYYY') || E'.\n\nPay now: ' || v_link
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

-- The personal link of the "payment pending" email (email-sender, service role, while it holds the delivery lease); the deposit reminders of
-- older letters keep their own path.
CREATE OR REPLACE FUNCTION public.notification_delivery_deposit_reminder(p_id uuid, p_lease uuid, p_site text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare x public.notification_deliveries; l public.enrollment_offer_letters; v_token text; v_text text; a public.enrollment_applications;
begin
  select * into x from public.notification_deliveries y where y.id = p_id and y.lease_token = p_lease and y.state = 'sending' and y.event = 'offer_deposit_reminder' and y.signing;
  if not found then return null; end if;
  if exists (select 1 from public.initial_fee_events e where e.application_id = x.application_id and e.kind = 'emailed' and e.detail->>'delivery' = x.id::text) then
    select * into a from public.enrollment_applications where id = x.application_id;
    select * into l from public.enrollment_offer_letters q where q.application_id = x.application_id and q.accepted_at is not null and q.signing_request_id is not null order by q.issued_at desc limit 1;
    if l.id is null or a.status in ('withdrawn', 'rejected') or (public.initial_fee_totals(x.application_id)->>'balanceCents')::bigint <= 0 then return jsonb_build_object('closed', true); end if;
    if coalesce(p_site, '') !~ '^https?://[^\s/"<>]+(/[^\s"<>]*)?$' then return null; end if;
    v_token := hr.sign_payment_token(l.signing_request_id);
    if v_token is null then return jsonb_build_object('closed', true); end if;
    perform hr.sign_event(l.signing_request_id, 'payment_link_emailed', null, null, jsonb_build_object('delivery', x.id, 'to', x.recipient_email));
    v_text := x.body || E'\n\nPay your initial fees: ' || rtrim(p_site, '/') || '/sign#t=' || v_token
      || E'\n\nThis link is personal to you; please do not forward it.';
    return jsonb_build_object('text', v_text, 'html', public.email_html_wrap(x.tenant_id, x.subject, v_text));
  end if;
  select * into l from public.enrollment_offer_letters q where q.application_id = x.application_id order by q.issued_at desc limit 1;
  if not found or not public.offer_letter_payment_required(l) then return jsonb_build_object('closed', true); end if;
  if coalesce(p_site, '') !~ '^https?://[^\s/"<>]+(/[^\s"<>]*)?$' then return null; end if;
  v_token := hr.sign_payment_token(l.signing_request_id);
  if v_token is null then return jsonb_build_object('closed', true); end if;
  perform hr.sign_event(l.signing_request_id, 'payment_link_emailed', null, null, jsonb_build_object('delivery', x.id, 'to', x.recipient_email));
  v_text := x.body || E'\n\nPay your initial deposit: ' || rtrim(p_site, '/') || '/sign#t=' || v_token
    || E'\n\nThis link is personal to you; please do not forward it.';
  return jsonb_build_object('text', v_text, 'html', public.email_html_wrap(x.tenant_id, x.subject, v_text));
end $function$;

-- The one "payment pending" email: nothing paid finance.initial_fee_pending_email_minutes after signing; never twice (an application that was
-- already emailed its initial fees before this release counts as emailed).
create or replace function public.initial_fees_pending_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; t jsonb; n integer := 0;
  -- rule-policy: operational offer-sign-pay 2026-12-16 owner (OFFER-SIGN-PAY): one email when nothing is paid this long after signing; the delay is the Business Rules setting finance.initial_fee_pending_email_minutes.
  v_min integer := greatest(5, public.rule_int('finance.initial_fee_pending_email_minutes', 60));
begin
  for r in select l.application_id from public.enrollment_offer_letters l join public.enrollment_applications a on a.id = l.application_id
            where l.accepted_at is not null and l.signing_request_id is not null and l.accepted_at < now() - make_interval(mins => v_min)
              and a.status not in ('withdrawn', 'rejected')
              and exists (select 1 from public.student_invoices v where v.application_id = l.application_id and v.initial_fee and not v.is_void and v.balance_cents > 0)
              and not exists (select 1 from public.initial_fee_events e where e.application_id = l.application_id and e.kind = 'emailed')
            group by l.application_id loop
    t := public.initial_fee_totals(r.application_id);
    continue when (t->>'paidCents')::bigint > 0 or (t->>'balanceCents')::bigint <= 0;
    n := n + public.initial_fees_mail(r.application_id, 'pending');
  end loop;
  return n;
end $$;
revoke all on function public.initial_fees_pending_tick() from public, anon, authenticated;

do $patch$
declare d text; n int; v_anchor text := 'when ''queue-retry'' then public.queue_retry_tick()::text';
begin
  d := pg_get_functiondef('public.system_tick()'::regprocedure);
  n := (length(d) - length(replace(d, v_anchor, ''))) / length(v_anchor);
  if n <> 1 then raise exception 'OFFER-SIGN-PAY: system_tick anchor found % times', n; end if;
  execute replace(d, v_anchor, 'when ''initial-fees-pending'' then public.initial_fees_pending_tick()::text
        ' || v_anchor);
end $patch$;
insert into public.system_tick_tasks(task, kind, enabled) values ('initial-fees-pending', 'tick', true) on conflict (task) do nothing;

-- Reminders only for what is left after a part payment (nothing paid: the one "payment pending" email covers it).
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
    continue when t->>'state' <> 'partial';
    v_due := (t->>'restDueDate')::date;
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

-- Signing invoices the initial fees; no email (the signing page shows the payment step).
CREATE OR REPLACE FUNCTION public.initial_fees_on_offer_accepted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if old.accepted_at is not null or new.accepted_at is null or new.deposit_paid_at is not null then return null; end if;
  perform public.initial_fees_issue(new.application_id, 'accepted');
  return null;
end $function$;

-- A card payment sends no email of ours (Stripe sends its receipt; the page shows the result); a payment staff record still does.
CREATE OR REPLACE FUNCTION public.initial_fee_payment_paid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.application_id is null or new.status <> 'paid' or (tg_op = 'UPDATE' and old.status = 'paid') then return null; end if;
  if new.intake_enrolment_id is null then perform public.initial_fee_allocate(new.application_id); end if;
  perform public.initial_fee_log(new.application_id, case when new.source = 'stripe' then 'paid' else 'received' end,
    case when new.source = 'stripe' then 'Paid by card: ' else 'Payment recorded (' || replace(coalesce(new.method, 'other'), '_', ' ') || '): ' end
      || public.payment_money(coalesce(new.amount_paid_cents, new.amount_cents)::bigint) || coalesce(', receipt ' || new.receipt_number, ''),
    jsonb_build_object('payment', new.id, 'amountCents', coalesce(new.amount_paid_cents, new.amount_cents), 'receipt', new.receipt_number, 'method', new.method),
    case when new.source = 'stripe' then 'Student (card)' end);
  if new.source <> 'stripe' then perform public.initial_fees_mail(new.application_id, 'paid', new.id); end if;
  return null;
end $function$;

-- ------------------------------------------------------------------ the pay step (payments function, service role): exactly the amount due now
CREATE OR REPLACE FUNCTION public.initial_fee_link_stale_sessions(p_token text, p_amount bigint)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- every unpaid checkout of this link that is not for the amount due now (p_amount is ignored: the server decides)
  select coalesce(jsonb_agg(jsonb_build_object('connectionId', y.connection_id, 'sessionId', y.stripe_checkout_session_id)), '[]'::jsonb)
  from public.initial_fee_links l join public.payments y on y.application_id = l.application_id
  where l.token = p_token and y.source = 'stripe' and y.status in ('open', 'pending', 'failed', 'canceled') and y.stripe_checkout_session_id is not null
    and y.connection_id is not null and y.paid_at is null
    -- a cancelled checkout is expired at Stripe for an hour after it was cancelled (a Stripe session lives 31 minutes)
    and (y.status = 'canceled' and y.updated_at > now() - interval '1 hour' or y.status <> 'canceled' and y.amount_cents <> (public.initial_fee_totals(l.application_id)->>'dueNowCents')::bigint);
$function$;

CREATE OR REPLACE FUNCTION public.initial_fee_link_payment(p_token text, p_amount bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.initial_fee_links; a public.enrollment_applications; t jsonb; y public.payments; v_inv public.student_invoices; v_id uuid; s public.enrollment_students; v_due bigint;
begin
  select * into l from public.initial_fee_links where token = p_token;
  if l.token is null then raise exception 'This payment link is not valid.' using errcode = 'P0002'; end if;
  select * into a from public.enrollment_applications where id = l.application_id for update;
  if a.status in ('withdrawn', 'rejected') then raise exception 'This application is closed: nothing is due.' using errcode = '22023'; end if;
  t := public.initial_fee_totals(a.id);
  v_due := (t->>'dueNowCents')::bigint;
  if v_due <= 0 then raise exception 'Nothing is due: your initial fees are paid. Thank you.' using errcode = '22023'; end if;
  -- rule-policy: system initial-fee-amount 2026-12-16 owner (OFFER-SIGN-PAY): the amount is the one due now, worked out here; any other is refused.
  if p_amount is not null and p_amount <> v_due then
    raise exception 'The amount due now is %. Reload the page to pay it.', public.payment_money(v_due) using errcode = '22023';
  end if;
  select * into y from public.payments where application_id = a.id and source = 'stripe' and status = 'processing' limit 1;
  if y.id is not null then raise exception 'A card payment is being processed. Check back shortly.' using errcode = '55000'; end if;
  update public.payments set status = 'canceled', checkout_url = null, checkout_expires_at = null, updated_at = now()
   where application_id = a.id and source = 'stripe' and status in ('pending', 'open', 'failed') and amount_cents <> v_due;
  select * into y from public.payments where application_id = a.id and source = 'stripe' and status in ('pending', 'open', 'failed') and amount_cents = v_due order by created_at desc limit 1;
  if y.id is not null then return y.id; end if;
  select * into v_inv from public.initial_fee_invoices(a.id) x where x.balance_cents > 0 limit 1;
  select * into s from public.enrollment_students where id = l.student_id;
  insert into public.payments(subject_type, subject_id, description, amount_cents, currency, timing, status, fee_type, student_id, course_id, application_id, invoice_id,
    source, tenant_id, payer_email, method)
  values ('other', gen_random_uuid(), left('Initial fees · ' || coalesce(nullif(a.reference, ''), left(a.id::text, 8)), 250), v_due::integer, 'aud', 'independent', 'pending',
    'enrolment', s.id, v_inv.course_id, a.id, v_inv.id, 'stripe', a.tenant_id, s.email, 'stripe')
  returning id into v_id;
  return v_id;
end $function$;

-- Staff view: may this caller split (Admin only)?
CREATE OR REPLACE FUNCTION public.initial_fees_get(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_staff boolean;
begin
  v_staff := public.finance_staff();
  if not (v_staff or public.portal_can_access_application(p_application)) then raise exception 'Application not found' using errcode = '42501'; end if;
  return public.initial_fees_json(p_application, v_staff) || jsonb_build_object('canSplit', v_staff and public.finance_role('admin'));
end $function$;

-- ------------------------------------------------------------------ the signing page: step 2 after signing
CREATE OR REPLACE FUNCTION public.offer_signing_state(p_request uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
  select jsonb_build_object('institution', (select jsonb_build_object('name', s.name, 'logo', s.logo) from public.cms_settings s order by s.id limit 1))
    || coalesce((select jsonb_build_object('offer', true, 'letterId', l.id, 'signedAt', l.signed_at, 'acceptedAt', l.accepted_at, 'acceptedVia', l.accepted_via,
         'depositPaidAt', l.deposit_paid_at, 'paymentAmountCents', l.payment_amount_cents, 'paymentCurrency', coalesce(l.payment_currency, 'aud'),
         'paymentRequired', public.offer_letter_payment_required(l),
         'hasPayment', exists (select 1 from public.payments p where p.subject_type = 'sign_request' and p.subject_id = r.id and p.status <> 'canceled'),
         'mismatch', exists (select 1 from public.portal_audit_log g where g.application_id = l.application_id and g.action = 'offer_deposit_mismatch' and g.detail->>'letter' = l.id::text),
         'applicationStatus', a.status, 'coeLabel', public.application_coe_label(a.id),
         -- OFFER-SIGN-PAY: once signed, step 2 "Pay your initial fees" (amounts from the server; the token opens payments link_checkout / link_confirm)
         'initialFees', (select jsonb_build_object('payToken', k.token, 'state', t->>'state', 'billedCents', (t->>'billedCents')::bigint, 'paidCents', (t->>'paidCents')::bigint,
              'balanceCents', (t->>'balanceCents')::bigint, 'dueNowCents', (t->>'dueNowCents')::bigint, 'pendingAfterCents', (t->>'pendingAfterCents')::bigint,
              'restDueDate', t->>'restDueDate', 'closed', a.status in ('withdrawn', 'rejected'))
            from public.initial_fee_links k cross join lateral public.initial_fee_totals(a.id) t
            where k.application_id = a.id and l.accepted_at is not null and (t->>'billedCents')::bigint > 0))
       from hr.sign_requests r join public.enrollment_offer_letters l on l.id = r.offer_letter_id join public.enrollment_applications a on a.id = l.application_id
       where r.id = p_request), jsonb_build_object('offer', false));
$function$;

-- The pay link never shows the Admin's split reason or who set it (only the amounts).
do $patch$
declare d text; n int; v_anchor text := '- ''gate'' - ''canManage'' - ''log'' - ''refunds''';
begin
  d := pg_get_functiondef('public.initial_fee_link_status(text)'::regprocedure);
  n := (length(d) - length(replace(d, v_anchor, ''))) / length(v_anchor);
  if n <> 1 then raise exception 'OFFER-SIGN-PAY: initial_fee_link_status anchor found % times', n; end if;
  execute replace(d, v_anchor, v_anchor || ' - ''split''');
end $patch$;

revoke all on function public.initial_fee_totals(uuid), public.initial_fee_gate(uuid), public.initial_fees_mail(uuid, text, uuid), public.initial_fees_reminders_tick(),
  public.initial_fee_link_payment(text, bigint), public.initial_fee_link_stale_sessions(text, bigint), public.initial_fees_on_offer_accepted(), public.initial_fee_payment_paid(),
  public.notification_delivery_deposit_reminder(uuid, uuid, text), public.offer_signing_state(uuid) from public, anon, authenticated;
grant execute on function public.initial_fee_link_payment(text, bigint), public.initial_fee_link_stale_sessions(text, bigint), public.offer_signing_state(uuid) to service_role;

commit;
