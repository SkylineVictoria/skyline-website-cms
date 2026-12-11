-- INITIAL-FEES part 2 (owner decision 2026-12-11 "Initial fees and student fee sections", part 2; scope confirmed 11 Dec):
--  * Other fees on a Qualification (Admin / RTO Manager), 05F fee charges so waivers and reversals follow 05F unchanged:
--    - a library fee (any active fee in the fee library, at the library amount) is invoiced at once, with no per-charge approval;
--    - a custom fee (name, amount, GST, reason, due date) waits for the RTO Manager or CEO, then is invoiced (05F fee_charge approval).
--    The student is told with Pay now (portal card payment of the invoice's stored balance). Reminders only: 3 days and 24 hours
--    before the due date, then up to 3 overdue reminders (finance.plan_warning_working_days apart), then a staff task (Needs action);
--    no warning letters, holds or late fees. The task closes itself once the fee is paid, waived or reversed.
--  * The student's fees in three sections (Tuition / Non-tuition: enrolment and material, initial fees included / Other fees) with
--    invoiced, paid, credited, outstanding and overdue, plus the dues outstanding (student_fee_summary; staff: student_fee_summary_get;
--    the student: portal_my_fee_summary).
--  * "Commission on" from the agency agreement: Tuition only (default) or Tuition + non-tuition (enrolment and material fees), next to the
--    percentage and GST in the send terms (F04 + P06 and the agreement / renewal send); printed on P06 Item 4 (document-signing); the
--    signed agreement seeds the rate version; a signed renewal with other terms starts a new confirmed rate version; a change otherwise is
--    a CEO rate version. Agencies without a choice: tuition only. Replaces the CEO 10 Dec tuition-only trigger (20261211010000,
--    acm_tuition_only) with "enrolment / material only when the rate version says Tuition + non-tuition". Other fees (library, custom,
--    late, reassessment, OSHC) are never commissionable (acm_invoice_components keeps tuition / enrolment / materials only).
--  * Initial fees paid before the CoE / VoE are evaluated for commission when they are linked to the Qualification.
--  * The offer's issue note: the initial fees are emailed separately with the pay link after signing (nothing is paid at signing).
-- rule-policy: technical initial-fees-part2 2026-12-11 owner (INITIAL-FEES part 2): reminder timing from finance.plan_reminder_days / finance.plan_warning_working_days; 3 overdue reminders then a staff task (owner scope 11 Dec); the 14-day default due date is the 05F raise default.
begin;

create or replace function pg_temp.check_add(p_table regclass, p_name text, p_value text) returns void language plpgsql as $f$
declare d text;
begin
  select pg_get_constraintdef(c.oid) into d from pg_constraint c where c.conrelid = p_table and c.conname = p_name;
  if d is null then raise exception 'INITIAL-FEES part 2: constraint % not found', p_name; end if;
  if position(quote_literal(p_value) || '::text' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, '::text])', ''))) / 8 <> 1 then raise exception 'INITIAL-FEES part 2: constraint % has an unexpected shape', p_name; end if;
  d := replace(d, '::text])', '::text, ' || quote_literal(p_value) || '::text])');
  execute format('alter table %s drop constraint %I', p_table, p_name);
  execute format('alter table %s add constraint %I %s', p_table, p_name, d);
end $f$;

select pg_temp.check_add('public.payment_plan_notices', 'payment_plan_notices_kind_check', 'fee_reminder');
select pg_temp.check_add('public.payment_plan_notices', 'payment_plan_notices_kind_check', 'fee_overdue');
select pg_temp.check_add('public.qualification_tasks', 'qualification_tasks_kind_check', 'fee_follow_up');

-- ------------------------------------------------------------------ 1. other fees: library fees at once, custom fees after approval
-- A custom fee has no library type: its name and amount are typed by Admin / RTO Manager.
alter table public.finance_fee_charges alter column fee_type_id drop not null;
do $c$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.finance_fee_charges'::regclass and conname = 'finance_fee_charges_custom') then
    alter table public.finance_fee_charges add constraint finance_fee_charges_custom check (fee_type_id is not null or (code = 'CUSTOM' and category = 'other'));
  end if;
end $c$;

/** The student is told about a charged fee once, with Pay now (05F approval of a custom fee, or a library fee raised at once). */
create or replace function public.finance_fee_charged_notice(p_charge uuid) returns void
language plpgsql security definer set search_path = public as $$
declare f public.finance_fee_charges;
begin
  select * into f from public.finance_fee_charges where id = p_charge;
  if f.id is null or f.status <> 'charged' then return; end if;
  perform public.finance_student_notice(f.student_id, f.enrolment_id, null, null, 'fee:' || f.id, 'fee_charged', f.name || ': ' || public.payment_money(f.amount_cents),
    format('A %s of %s has been added to your account (%s), due %s. Pay it with Pay now in Fees & payments.', lower(f.name), public.payment_money(f.amount_cents),
      coalesce(f.reason, f.name), to_char(f.due_date, 'DD/MM/YYYY')), true, f.amount_cents);
end $$;

CREATE OR REPLACE FUNCTION public.finance_decided_fee_charge(p_id uuid, p_action text, p_outcome text, p_next_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.finance_fee_charges;
begin
  select * into f from public.finance_fee_charges where id = p_id for update;
  if p_outcome = 'approved' then
    update public.finance_fee_charges set status = 'charged', decided_by_name = public.payment_staff_name(), decided_at = now() where id = f.id;
    perform public.finance_fee_invoice(f.id);
    perform public.finance_fee_charged_notice(f.id);
  elsif p_outcome in ('rejected', 'returned') then
    update public.finance_fee_charges set status = 'cancelled', decided_by_name = public.payment_staff_name(), decided_at = now() where id = f.id;
  end if;
end $function$;

-- 05F fee admin as hosted, with (INITIAL-FEES part 2) 'raise': a library fee is invoiced at once by Admin / RTO Manager (no approval; the
-- due date not in the past), and 'raise_custom': a custom fee by Admin / RTO Manager waits for the RTO Manager or CEO.
CREATE OR REPLACE FUNCTION public.finance_fee_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); t public.finance_fee_types; f public.finance_fee_charges; e public.intake_enrolments; v_id uuid; v_due date;
  v_today date := public.course_intake_today(); v_name text; v_amount bigint; v_gst text;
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
    if d->>'code' = 'CUSTOM' then raise exception 'The code CUSTOM is kept for custom fees: choose another code.' using errcode = '22023'; end if;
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
  elsif p_action in ('raise', 'raise_custom') then
    perform public.finance_require(array['admin', 'rto_manager'], 'add fees');
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason for the fee.' using errcode = '22023'; end if;
    begin v_due := coalesce(nullif(d->>'dueDate', '')::date, v_today + 14); exception when others then raise exception 'Enter the due date as a date.' using errcode = '22023'; end;
    if v_due < v_today then raise exception 'The due date cannot be in the past.' using errcode = '22023'; end if;
    select * into e from public.intake_enrolments where id = case when coalesce(d->>'enrolmentId', '') ~ '^[0-9a-f-]{36}$' then (d->>'enrolmentId')::uuid end;
    if e.id is null or e.archived_at is not null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
    if p_action = 'raise' then
      -- a library fee: the library amount, invoiced at once (owner 11 Dec: no RTO Manager / CEO approval per charge)
      v_id := public.finance_fee_raise((select code from public.finance_fee_types where id = case when coalesce(d->>'feeTypeId', '') ~ '^[0-9a-f-]{36}$' then (d->>'feeTypeId')::uuid end),
        e.id, null, null, left(btrim(regexp_replace(d->>'reason', '[[:cntrl:]]', ' ', 'g')), 1000), v_due, true);
      update public.finance_fee_charges set decided_by_name = raised_by_name, decided_at = now() where id = v_id;
      perform public.finance_fee_charged_notice(v_id);
      return public.finance_fee_charge_json(v_id);
    end if;
    -- a custom fee: name, amount and GST typed; the RTO Manager or CEO approves it before it is invoiced
    v_name := nullif(left(btrim(regexp_replace(coalesce(d->>'name', ''), '[[:cntrl:]]', ' ', 'g')), 120), '');
    if v_name is null then raise exception 'Name the fee.' using errcode = '22023'; end if;
    if coalesce(d->>'amountCents', '') !~ '^[0-9]{1,9}$' or (d->>'amountCents')::bigint not between 1 and 10000000 then
      raise exception 'Enter the amount (up to $100,000.00).' using errcode = '22023';
    end if;
    v_amount := (d->>'amountCents')::bigint; v_gst := coalesce(nullif(d->>'gst', ''), 'gst_free');
    if v_gst not in ('gst_free', 'inclusive') then raise exception 'Choose GST free or GST inclusive.' using errcode = '22023'; end if;
    insert into public.finance_fee_charges(fee_type_id, code, name, category, student_id, enrolment_id, amount_cents, gst_cents, due_date, reason, status, raised_by_name)
    values (null, 'CUSTOM', v_name, 'other', e.student_id, e.id, v_amount, public.course_fee_item_gst_cents(v_amount, v_gst), v_due,
            left(btrim(regexp_replace(d->>'reason', '[[:cntrl:]]', ' ', 'g')), 1000), 'pending', public.payment_staff_name())
    returning * into f;
    perform public.finance_approval_request('fee_charge', f.id, 'approve', array['rto_or_ceo'],
      format('Custom fee to charge: %s %s for %s: %s', f.name, public.payment_money(f.amount_cents), (select full_name from public.enrollment_students where id = f.student_id), f.reason),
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
      update public.finance_fee_charges set waiver_pending = true, waiver_reason = left(btrim(d->>'reason'), 1000) where id = f.id;
      perform public.finance_approval_request(case when p_action = 'waive' then 'fee_waiver' else 'fee_reversal' end, f.id, 'approve', array['rto_or_ceo'],
        format('%s of %s %s for %s: %s', case when p_action = 'waive' then 'Waiver' else 'Reversal' end, f.name, public.payment_money(f.amount_cents),
          (select full_name from public.enrollment_students where id = f.student_id), btrim(d->>'reason')), '/admin/finance/payments?view=fees&open=' || f.id);
    end if;
    return public.finance_fee_charge_json(f.id);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $function$;

CREATE OR REPLACE FUNCTION public.finance_fee_charge_json(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('id', f.id, 'code', f.code, 'name', f.name, 'category', f.category, 'custom', f.fee_type_id is null, 'studentId', f.student_id, 'studentName', s.full_name,
    'studentNumber', s.student_number, 'enrolmentId', f.enrolment_id, 'caseId', f.case_id, 'stage', f.stage, 'amountCents', f.amount_cents, 'gstCents', f.gst_cents,
    'dueDate', f.due_date, 'reason', f.reason, 'status', f.status, 'waiverPending', f.waiver_pending, 'waiverReason', f.waiver_reason, 'invoiceId', f.invoice_id,
    'invoiceNumber', v.invoice_number, 'balanceCents', v.balance_cents, 'raisedBy', f.raised_by_name, 'raisedAt', f.raised_at, 'decidedBy', f.decided_by_name,
    'decidedAt', f.decided_at, 'approvals', public.finance_approval_json('fee_charge', f.id) || public.finance_approval_json('fee_waiver', f.id) || public.finance_approval_json('fee_reversal', f.id))
  from public.finance_fee_charges f join public.enrollment_students s on s.id = f.student_id left join public.student_invoices v on v.id = f.invoice_id where f.id = p_id;
$function$;

-- The student pays a plan invoice, or (INITIAL-FEES part 2) a library or custom fee's invoice, by card: its stored balance only.
CREATE OR REPLACE FUNCTION public.portal_invoice_payment(p_invoice uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v public.student_invoices; v_student uuid := public.portal_student_id(); p public.payments; s public.enrollment_students; v_id uuid;
  i public.payment_plan_instalments; pl public.student_payment_plans; fc public.finance_fee_charges;
begin
  select * into v from public.student_invoices where id = p_invoice for update;
  if v.id is null or v_student is null or v.student_id <> v_student then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  select * into i from public.payment_plan_instalments where invoice_id = v.id;
  if i.id is null then
    select * into fc from public.finance_fee_charges where invoice_id = v.id and category <> 'late_fee' and status = 'charged';
    if fc.id is null then raise exception 'This invoice cannot be paid online.' using errcode = '22023'; end if;
    if v.is_void or v.balance_cents = 0 then raise exception 'There is nothing to pay on this invoice.' using errcode = '22023'; end if;
    if fc.waiver_pending then raise exception 'A waiver of this fee is waiting for a decision: pay it once it is decided.' using errcode = '22023'; end if;
  else
    select * into pl from public.student_payment_plans where id = i.plan_id;
    if v.is_void or v.balance_cents = 0 or i.stage in ('paid', 'closed', 'cancelled', 'waived') or i.removed_at is not null then
      raise exception 'There is nothing to pay on this invoice.' using errcode = '22023';
    end if;
    if pl.status = 'on_hold' then raise exception 'Your payment plan is on hold while your enrolment is paused.' using errcode = '22023'; end if;
  end if;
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
    case when i.id is null then 'other' when i.kind = 'charge' then coalesce(i.charge_fee_type, 'other') else 'tuition' end, v.student_id, v.course_id, v.intake_enrolment_id,
    'stripe', auth.uid(), v.tenant_id, s.email, v.id, pl.id, 'stripe')
  returning id into v_id;
  return v_id;
end $function$;

/** Reminders for unpaid other fees (library and custom): 3 days and 24 hours before the due date, then up to 3 overdue reminders
 *  (finance.plan_warning_working_days working days apart), then one staff task (Needs action). No letters, holds or late fees.
 *  The task closes itself once the fee is paid, waived or reversed. */
create or replace function public.other_fees_reminders_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_today date := public.course_intake_today(); v_stage text; v_last timestamptz; v_ref text; v_overdue integer; n integer := 0;
  v_before integer := greatest(2, public.rule_int('finance.plan_reminder_days', 3)); v_gap integer := greatest(1, public.rule_int('finance.plan_warning_working_days', 5));
begin
  -- follow-up tasks whose fee is settled close themselves
  update public.qualification_tasks t set status = 'done', closed_at = now(),
         closed_note = case when f.status = 'charged' then 'Paid' else initcap(f.status) end || ' (closed by the system)'
    from public.finance_fee_charges f left join public.student_invoices v on v.id = f.invoice_id
   where t.kind = 'fee_follow_up' and t.status = 'open' and t.event = 'other-fee:' || f.id
     and (f.status <> 'charged' or v.id is null or v.is_void or v.balance_cents = 0);
  for r in select f.id, f.student_id, f.enrolment_id, f.name, v.due_date, v.balance_cents, v.invoice_number, e.application_id
             from public.finance_fee_charges f join public.student_invoices v on v.id = f.invoice_id join public.intake_enrolments e on e.id = f.enrolment_id
            where f.category <> 'late_fee' and f.status = 'charged' and not f.waiver_pending and not v.is_void and v.balance_cents > 0 loop
    continue when public.payment_enrolment_paused(r.enrolment_id);
    v_stage := case when v_today = r.due_date - v_before then 'before_' || v_before || 'd' when v_today = r.due_date - 1 then 'before_1d'
                    when v_today > r.due_date then 'overdue' end;
    continue when v_stage is null;
    v_ref := 'other-fee:' || r.id || ':' || r.due_date || ':' || v_stage;
    if v_stage = 'overdue' then
      select max(x.created_at), count(*) into v_last, v_overdue from public.payment_plan_notices x where x.ref like 'other-fee:' || r.id || ':' || r.due_date || ':overdue%';
      continue when v_last is not null and public.finance_working_days_between((v_last at time zone 'Australia/Melbourne')::date, v_today) < v_gap;
      if v_overdue >= 3 then
        -- three overdue reminders went unanswered: staff follow up (once per fee)
        insert into public.qualification_tasks(kind, event, enrolment_id, application_id, student_id, title, detail, due_on)
        select 'fee_follow_up', 'other-fee:' || r.id, r.enrolment_id, r.application_id, r.student_id, 'Fee overdue: follow up',
               format('%s %s (invoice %s) was due on %s; 3 overdue reminders were sent. Contact the student; waive or reverse it in Fees if it should not be paid.',
                      r.name, public.payment_money(r.balance_cents), coalesce(r.invoice_number, ''), to_char(r.due_date, 'DD/MM/YYYY')), v_today
         where not exists (select 1 from public.qualification_tasks t where t.kind = 'fee_follow_up' and t.event = 'other-fee:' || r.id);
        continue;
      end if;
      v_ref := v_ref || (v_overdue + 1); -- overdue1, overdue2, overdue3
    end if;
    if public.finance_student_notice(r.student_id, r.enrolment_id, null, null, v_ref, case when v_stage = 'overdue' then 'fee_overdue' else 'fee_reminder' end,
         case when v_stage = 'overdue' then r.name || ' overdue' else r.name || ' due ' || to_char(r.due_date, 'DD/MM/YYYY') end,
         case when v_stage = 'overdue'
              then format('Your %s of %s (invoice %s) was due on %s and is not paid yet. Please pay it with Pay now in Fees & payments.', lower(r.name),
                          public.payment_money(r.balance_cents), coalesce(r.invoice_number, ''), to_char(r.due_date, 'DD/MM/YYYY'))
              else format('A reminder: your %s of %s (invoice %s) is due on %s. You can pay it with Pay now in Fees & payments.', lower(r.name),
                          public.payment_money(r.balance_cents), coalesce(r.invoice_number, ''), to_char(r.due_date, 'DD/MM/YYYY')) end,
         true, r.balance_cents) then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- The daily job (as 20261211240000) also sends the other-fee reminders.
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
  return jsonb_build_object('date', v_today, 'issued', n_issued, 'reminders', n_reminders, 'cases', n_cases, 'initialFeeReminders', public.initial_fees_reminders_tick(),
    'otherFeeReminders', public.other_fees_reminders_tick()) || public.payment_finance_daily_extra();
end $function$;

-- ------------------------------------------------------------------ 2. the student's fees in three sections, and the dues
/** Tuition / non-tuition (enrolment and material, initial fees included) / other fees (library, custom, late, reassessment), with paid,
 *  credited, outstanding and overdue, plus every invoice with something left to pay (dues). Void invoices are left out. */
create or replace function public.student_fee_summary(p_student uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with today as (select public.course_intake_today() as d),
  inv as (
    select v.*, c.code as course_code,
           case when exists (select 1 from public.finance_fee_charges f where f.invoice_id = v.id) or v.kind in ('other', 'late_fee', 'reassessment') then 'other'
                when v.initial_fee or v.kind = 'non_tuition' then 'non_tuition' else 'tuition' end as section
      from public.student_invoices v left join public.cms_courses c on c.id = v.course_id
     where v.student_id = p_student and not v.is_void),
  sched as (
    select coalesce(sum(i.amount_cents), 0)::bigint as cents from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
     where p.student_id = p_student and p.status in ('active', 'on_hold') and i.kind = 'tuition' and i.invoice_id is null and i.removed_at is null
       and i.excluded_at is null and i.amount_cents > 0 and i.stage not in ('cancelled', 'waived', 'closed', 'paid')),
  sec as (
    select s.key, s.label, s.ord, count(inv.id) as n, coalesce(sum(inv.total_cents), 0)::bigint as invoiced, coalesce(sum(inv.paid_cents), 0)::bigint as paid,
           coalesce(sum(inv.credited_cents), 0)::bigint as credited, coalesce(sum(inv.balance_cents), 0)::bigint as balance,
           coalesce(sum(inv.balance_cents) filter (where inv.due_date < (select d from today)), 0)::bigint as overdue
      from (values ('tuition', 'Tuition fees', 1), ('non_tuition', 'Non-tuition fees (enrolment and material)', 2), ('other', 'Other fees', 3)) s(key, label, ord)
      left join inv on inv.section = s.key group by s.key, s.label, s.ord)
  select jsonb_build_object(
    'today', (select d from today),
    'sections', (select jsonb_agg(jsonb_build_object('key', key, 'label', label, 'invoices', n, 'invoicedCents', invoiced, 'paidCents', paid, 'creditedCents', credited,
        'balanceCents', balance, 'overdueCents', overdue, 'scheduledCents', case when key = 'tuition' then (select cents from sched) else 0 end) order by ord) from sec),
    'outstandingCents', (select coalesce(sum(balance), 0) from sec),
    'overdueCents', (select coalesce(sum(overdue), 0) from sec),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('invoiceId', inv.id, 'number', inv.invoice_number, 'section', inv.section, 'description', inv.description,
        'courseCode', inv.course_code, 'dueDate', inv.due_date, 'balanceCents', inv.balance_cents, 'overdue', inv.due_date < (select d from today),
        'initialFee', inv.initial_fee, 'applicationId', inv.application_id, 'enrolmentId', inv.intake_enrolment_id,
        'otherFee', exists (select 1 from public.finance_fee_charges f where f.invoice_id = inv.id and f.category <> 'late_fee' and f.status = 'charged'))
        order by inv.due_date, inv.invoice_number) from inv where inv.balance_cents > 0), '[]'::jsonb));
$$;

create or replace function public.student_fee_summary_get(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.finance_staff() or public.cms_is_admin()) then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  return public.student_fee_summary(p_student);
end $$;

create or replace function public.portal_my_fee_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  if v_student is null then return null; end if;
  return public.student_fee_summary(v_student);
end $$;

-- ------------------------------------------------------------------ 3. "Commission on" from the agency agreement
alter table public.acm_rate_versions add column if not exists commission_on text not null default 'tuition';
alter table public.agency_onboarding add column if not exists commission_on text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.acm_rate_versions'::regclass and conname = 'acm_rate_versions_commission_on') then
    alter table public.acm_rate_versions add constraint acm_rate_versions_commission_on check (commission_on in ('tuition', 'tuition_non_tuition'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.agency_onboarding'::regclass and conname = 'agency_onboarding_commission_on') then
    alter table public.agency_onboarding add constraint agency_onboarding_commission_on check (commission_on is null or commission_on in ('tuition', 'tuition_non_tuition'));
  end if;
end $c$;
comment on column public.acm_rate_versions.commission_on is 'INITIAL-FEES part 2: tuition = commission on tuition fees only (default); tuition_non_tuition = also on enrolment and material fees (the agreement''s "Commission on").';
comment on column public.agency_onboarding.commission_on is 'INITIAL-FEES part 2: the agreement''s "Commission on" (null = tuition only), printed on P06 Item 4 and seeded into the rate version.';

-- Replaces the CEO 10 Dec 2026 tuition-only rule: enrolment / material commission only on a rate version whose agreement says Tuition + non-tuition.
CREATE OR REPLACE FUNCTION public.acm_tuition_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.category in ('enrolment', 'material') and (new.enabled or coalesce(new.percent, 0) <> 0)
     and (select r.commission_on from public.acm_rate_versions r where r.id = new.rate_version_id) is distinct from 'tuition_non_tuition' then
    raise exception 'This rate is on tuition fees only: enrolment and material fees are commissionable only when the agreement says "Commission on: Tuition + non-tuition".'
      using errcode = '23514';
  end if;
  return new;
end $function$;

/** A confirmed rate version keeps its "Commission on": a change is a new version (CEO) or a signed renewal. */
create or replace function public.acm_rate_commission_on_fixed() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.status = 'confirmed' and new.commission_on is distinct from old.commission_on then
    raise exception 'A confirmed rate keeps its "Commission on": set a new rate version instead.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists acm_rate_versions_commission_on_fixed on public.acm_rate_versions;
create trigger acm_rate_versions_commission_on_fixed before update of commission_on on public.acm_rate_versions for each row execute function public.acm_rate_commission_on_fixed();

/** The categories of a rate version from its tuition percentage and "Commission on" (enrolment and material at the tuition percentage). */
create or replace function public.acm_rate_categories_set(p_rate uuid, p_percent numeric, p_on text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.acm_rate_categories(rate_version_id, category, enabled, percent)
  values (p_rate, 'tuition', true, p_percent),
         (p_rate, 'enrolment', p_on = 'tuition_non_tuition', case when p_on = 'tuition_non_tuition' then p_percent else 0 end),
         (p_rate, 'material', p_on = 'tuition_non_tuition', case when p_on = 'tuition_non_tuition' then p_percent else 0 end)
  on conflict (rate_version_id, category) do update set enabled = excluded.enabled, percent = excluded.percent;
end $$;

CREATE OR REPLACE FUNCTION public.acm_rate_save(p_agency uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ver integer; r public.acm_rate_versions; v_sel uuid[]; v_gst text := nullif(p_data->>'gst', ''); v_abn text; v_on text := nullif(p_data->>'commissionOn', '');
  v_pct numeric;
begin
  perform public.acm_require(array['ceo'], 'set commission rates');
  if not exists (select 1 from public.agencies where id = p_agency) then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if nullif(p_data->>'effectiveFrom', '') is null then raise exception 'Enter the date the rate takes effect.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_data->>'reason', '')), '') is null then raise exception 'Give the reason for the rate.' using errcode = '22023'; end if;
  if v_gst is not null and v_gst not in ('inclusive', 'exclusive', 'na') then
    raise exception 'Choose whether the commission is GST inclusive, GST exclusive or not GST registered.' using errcode = '22023';
  end if;
  -- INITIAL-FEES part 2: Commission on (default: as the version in force, else tuition only)
  v_on := coalesce(v_on, (select x.commission_on from public.acm_rate_versions x where x.agency_id = p_agency and x.status = 'confirmed' order by x.effective_from desc, x.version desc limit 1), 'tuition');
  if v_on not in ('tuition', 'tuition_non_tuition') then raise exception 'Choose the commission basis: tuition only, or tuition and non-tuition (enrolment and material).' using errcode = '22023'; end if;
  begin v_pct := coalesce((p_data->'categories'->'tuition'->>'percent')::numeric, 0); exception when others then raise exception 'Enter the commission as a percentage.' using errcode = '22023'; end;
  if v_pct < 0 or v_pct > 100 then raise exception 'Enter the commission as a percentage.' using errcode = '22023'; end if;
  if v_gst in ('inclusive', 'exclusive') then
    v_abn := coalesce((select t.abn from public.acm_tax_profiles t where t.agency_id = p_agency and t.abn is not null order by t.version desc limit 1),
                      (select nullif(regexp_replace(coalesce(g.registration_number, ''), '\D', '', 'g'), '') from public.agencies g where g.id = p_agency));
    if v_abn is null or v_abn !~ '^[0-9]{11}$' then
      raise exception 'A GST-registered agency needs its ABN (11 digits): add it on the business first.' using errcode = '22023';
    end if;
  end if;
  v_gst := coalesce(v_gst, (select t.treatment from public.acm_tax_profiles t where t.agency_id = p_agency and t.status = 'verified' order by t.effective_from desc, t.version desc limit 1));
  v_sel := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_data->'selected', '[]'::jsonb)) x), '{}');
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_rate_versions where agency_id = p_agency;
  insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, selected_enrolments, status, source, reason, evidence, created_by_name, gst_treatment, commission_on)
  values (p_agency, (public.acm_current_agreement(p_agency)).id, v_ver, (p_data->>'effectiveFrom')::date, coalesce(nullif(p_data->>'scope', ''), 'new'), v_sel, 'draft', 'ceo',
          left(p_data->>'reason', 2000), nullif(p_data->>'evidence', ''), public.acm_actor_name(), v_gst, v_on)
  returning * into r;
  perform public.acm_rate_categories_set(r.id, v_pct, v_on);
  perform public.acm_log('rate_saved', 'acm_rate_version', r.id::text, p_agency, null, to_jsonb(r) || jsonb_build_object('categories', (select jsonb_object_agg(c.category,
    jsonb_build_object('enabled', c.enabled, 'percent', c.percent)) from public.acm_rate_categories c where c.rate_version_id = r.id)), p_data->>'reason');
  if coalesce((p_data->>'confirm')::boolean, false) then return public.acm_rate_confirm(r.id, null, null); end if;
  return to_jsonb(r);
end $function$;

-- The signed P06 seeds the rate version with its percentage and "Commission on"; a signed renewal with other terms starts a new one.
CREATE OR REPLACE FUNCTION public.acm_seed_from_onboarding(p_onboarding uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.agency_onboarding; v_ag uuid; v_ver integer; v_rate uuid; v_gst text; v_reg text; v_pct numeric; v_from date; v_known boolean; d public.acm_agreements; b public.acm_agreements;
        v_auth text; v_clause text; v_prev uuid; v_on text; cur public.acm_rate_versions; v_cur_pct numeric; rv public.acm_rate_versions; e record;
begin
  select * into o from public.agency_onboarding where id = p_onboarding;
  -- ACM-AGREEMENTS-ESIGN: only a fully signed P06 (the agency and SLIT: status 'signed') is an agreement in force.
  if o.id is null or o.kind <> 'business' or o.agency_id is null or o.status is distinct from 'signed' or o.signed_at is null then return null; end if;
  v_from := coalesce(o.commencement_date, (o.signed_at at time zone 'Australia/Melbourne')::date);
  v_on := coalesce(o.commission_on, 'tuition');
  v_auth := coalesce(nullif(public.rule_value('acm.p06_recovery_authority', null) #>> '{}', ''), 'unclear');
  if v_auth not in ('deduction', 'direct_repayment', 'both', 'unclear') then v_auth := 'unclear'; end if;
  v_clause := case when v_auth = 'unclear' then null else left(nullif(public.rule_value('acm.p06_recovery_clause', null) #>> '{}', ''), 2000) end;
  select * into d from public.acm_agreements where onboarding_id = o.id;
  if d.id is not null then
    if d.base_status = 'draft' then
      b := d;
      update public.acm_agreements set base_status = 'active', signed_at = o.signed_at, start_date = v_from, end_date = o.expiry_date,
        status_reason = 'Signed P06: signed by the agency and SLIT.', updated_at = clock_timestamp(), row_version = row_version + 1 where id = d.id returning * into d;
      perform public.acm_log('agreement_activated', 'acm_agreement', d.id::text, d.agency_id, to_jsonb(b), to_jsonb(d), 'Signed P06 (the agency and SLIT)');
      perform public.acm_reevaluate(d.agency_id, null, 'Agreement version ' || d.version || ' signed');
    end if;
    return d.id;
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_agreements where agency_id = o.agency_id;
  -- AGREEMENT-PERIOD-RENEWAL: the version number printed on the P06, unless another version took it meanwhile
  if o.agreement_version is not null and not exists (select 1 from public.acm_agreements where agency_id = o.agency_id and version = o.agreement_version) then v_ver := o.agreement_version; end if;
  v_prev := coalesce(o.renewal_of_agreement, (public.acm_current_agreement(o.agency_id)).id);
  insert into public.acm_agreements(agency_id, version, onboarding_id, signed_document, signed_at, start_date, end_date, base_status, renewal_of, approved_by_name, recovery_authority, recovery_clause, status_reason)
  values (o.agency_id, v_ver, o.id, 'agency_onboarding:' || o.id, o.signed_at, v_from, o.expiry_date, 'active', v_prev, coalesce(nullif(o.admin_name, ''), 'SLIT'), v_auth, v_clause,
          case when o.renewal_of_agreement is not null then 'Renewal P06: signed by the agency and SLIT.' else 'Signed P06: signed by the agency and SLIT.' end)
  returning id into v_ag;
  if not exists (select 1 from public.acm_rate_versions where agency_id = o.agency_id) then
    v_pct := least(greatest(coalesce(o.commission_percent, (public.rule_value('acm.default_commission_percent', null) #>> '{}')::numeric, 35), 0), 100);
    insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, status, source, reason, created_by_name, confirmed_by_name, confirmed_at, commission_on)
    values (o.agency_id, v_ag, 1, v_from, 'new', 'confirmed', 'f04',
            format('From the signed F04 / P06: %s%% commission on %s%s. Confirmed from the signed agreement.', v_pct,
                   case when v_on = 'tuition_non_tuition' then 'tuition, enrolment and material fees' else 'tuition' end,
                   case when o.commission_percent is null then ' (the F04 states none: default)' else '' end), 'System', 'Signed F04 / P06', o.signed_at, v_on)
    returning id into v_rate;
    perform public.acm_rate_categories_set(v_rate, v_pct, v_on);
  elsif o.renewal_of_agreement is not null and o.commission_percent is not null then
    -- INITIAL-FEES part 2: a signed renewal whose percentage or "Commission on" differs from the rate in force starts a new confirmed
    -- version from the renewal's start for every enrolment of the agency (as a CEO rate with scope "existing").
    select r.* into cur from public.acm_rate_versions r where r.agency_id = o.agency_id and r.status = 'confirmed' and r.scope in ('new', 'existing')
      and r.effective_from <= v_from order by r.effective_from desc, r.version desc limit 1;
    select c.percent into v_cur_pct from public.acm_rate_categories c where c.rate_version_id = cur.id and c.category = 'tuition';
    v_pct := least(greatest(o.commission_percent, 0), 100);
    if cur.id is null or v_cur_pct is distinct from v_pct or cur.commission_on is distinct from v_on then
      insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, status, source, reason, created_by_name, confirmed_by_name, confirmed_at,
        gst_treatment, commission_on)
      values (o.agency_id, v_ag, (select coalesce(max(version), 0) + 1 from public.acm_rate_versions where agency_id = o.agency_id), v_from, 'existing', 'confirmed', 'f04',
              format('From the signed renewal P06 (agreement version %s): %s%% commission on %s from %s.', v_ver, v_pct,
                     case when v_on = 'tuition_non_tuition' then 'tuition, enrolment and material fees' else 'tuition' end, to_char(v_from, 'DD/MM/YYYY')),
              'System', 'Signed renewal P06', o.signed_at, cur.gst_treatment, v_on)
      returning * into rv;
      perform public.acm_rate_categories_set(rv.id, v_pct, v_on);
      for e in select distinct ie.id from public.intake_enrolments ie join public.acm_attributions t on t.application_id = ie.application_id and t.ended_at is null
               where t.agency_id = rv.agency_id loop
        insert into public.acm_rate_assignments(enrolment_id, rate_version_id, effective_from, scope_decision) values (e.id, rv.id, rv.effective_from, rv.scope)
        on conflict (enrolment_id, effective_from) do update set rate_version_id = excluded.rate_version_id, scope_decision = excluded.scope_decision;
      end loop;
      perform public.acm_log('rate_confirmed', 'acm_rate_version', rv.id::text, rv.agency_id, case when cur.id is null then null else to_jsonb(cur) end, to_jsonb(rv), 'Signed renewal P06');
    end if;
  end if;
  if not exists (select 1 from public.acm_tax_profiles where agency_id = o.agency_id) then
    v_reg := upper(coalesce(o.answers->>'agent_gst_registered', (select a.profile->>'agent_gst_registered' from public.agencies a where a.id = o.agency_id), ''));
    v_known := v_reg = 'NO' or o.commission_gst in ('inclusive', 'exclusive');
    v_gst := case when v_reg = 'NO' then 'na' when o.commission_gst in ('inclusive', 'exclusive') then o.commission_gst else 'na' end;
    insert into public.acm_tax_profiles(agency_id, version, gst_registered, treatment, gst_rate, abn, effective_from, status, source, note, created_by_name, verified_by_name, verified_at, evidence)
    values (o.agency_id, 1, case v_reg when 'YES' then true when 'NO' then false end, v_gst, 10,
            (select case when x ~ '^[0-9]{11}$' then x end from (select regexp_replace(coalesce((select registration_number from public.agencies where id = o.agency_id), ''), '\D', '', 'g') x) q),
            v_from, case when v_known then 'verified' else 'draft' end, 'f04',
            case when v_known then 'From the signed F04 / P06 (GST ' || coalesce(o.commission_gst, 'not registered') || '): confirmed from the signed agreement (CEO, 10 Dec 2026).'
                 else 'The signed F04 states no GST choice: pending accountant confirmation.' end, 'System',
            case when v_known then 'Signed F04 / P06' end, case when v_known then o.signed_at end, case when v_known then 'Signed F04 / P06 agreement ' || o.id end);
  end if;
  perform public.acm_log('agreement_seeded', 'acm_agreement', v_ag::text, o.agency_id, null, jsonb_build_object('onboardingId', o.id, 'version', v_ver, 'renewalOf', v_prev, 'recoveryAuthority', v_auth,
    'commissionOn', v_on), case when o.renewal_of_agreement is not null then 'Renewal P06 signed' else 'Signed P06' end);
  perform public.acm_reevaluate(o.agency_id, null, 'Agreement version ' || v_ver || ' signed');
  return v_ag;
end $function$;

-- Prepare application (F04 + P06): "Commission on" kept with the draft (tuition only when not chosen).
CREATE OR REPLACE FUNCTION public.agency_onboarding_presend_save(p_agency uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare a public.agencies; g public.agents; o public.agency_onboarding; e record; v_answers jsonb := '{}'::jsonb; v_start date; v_end date; v_pct numeric; v_wname text; v_wpng text;
 v_acn text; v_marn text; v_png bytea; v_new boolean := false; v_gst text; v_on text;
begin
 perform hr.require_admin();
 p_data := coalesce(p_data, '{}'::jsonb);
 select * into a from public.agencies where id = p_agency for update;
 if not found then raise exception 'Business not found' using errcode = 'P0002'; end if;
 if exists (select 1 from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business'
   and x.stage in ('application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted')) then
  raise exception 'This business already has an onboarding in progress: the application form has been sent.' using errcode = '22023'; end if;
 select * into g from public.agents x where x.business_id = a.id and x.id = case when coalesce(p_data->>'agentId', '') ~ '^[0-9a-f-]{36}$' then (p_data->>'agentId')::uuid end;
 if g.id is null then select * into g from public.agents x where x.business_id = a.id and x.role = 'agency_admin' order by x.created_at limit 1; end if;
 if g.id is null then raise exception 'This business has no point of contact (agency admin) to send the application to.' using errcode = '22023'; end if;
 if jsonb_typeof(p_data->'answers') = 'object' then
  for e in select key, value from jsonb_each_text(p_data->'answers') loop
   if e.key !~ '^[a-z][a-z0-9_]{0,60}$' or e.key ~ '^ref[12]_' or e.key in ('declarant_name', 'declarant_role', 'agent_registration_number') then continue; end if;
   if nullif(public.agency_onboarding_clean(e.value, 500), '') is not null then v_answers := v_answers || jsonb_build_object(e.key, public.agency_onboarding_clean(e.value, 500)); end if;
  end loop;
 end if;
 v_acn := regexp_replace(coalesce(p_data->>'acn', ''), '\D', '', 'g');
 v_marn := regexp_replace(coalesce(p_data->>'marn', ''), '\s', '', 'g');
 if v_acn <> '' and v_acn !~ '^\d{9}$' then raise exception 'The ACN has 9 digits.' using errcode = '22023'; end if;
 if v_marn <> '' and v_marn !~ '^\d{1,10}$' then raise exception 'The MARN is a number: digits only.' using errcode = '22023'; end if;
 if nullif(btrim(coalesce(p_data->>'commencementDate', '')), '') is not null then
  begin v_start := (p_data->>'commencementDate')::date; exception when others then raise exception 'Enter the commencement date' using errcode = '22023'; end;
  -- AGREEMENT-PERIOD-RENEWAL: the end date staff set (default start + the term), checked
  v_end := public.acm_agreement_period_check(v_start, nullif(btrim(coalesce(p_data->>'expiryDate', '')), '')::date);
 end if;
 if nullif(btrim(coalesce(p_data->>'commissionPercent', '')), '') is not null then
  begin v_pct := (regexp_replace(p_data->>'commissionPercent', '[^0-9.]', '', 'g'))::numeric; exception when others then raise exception 'Enter the commission as a percentage' using errcode = '22023'; end;
  if v_pct < 0 or v_pct > 100 then raise exception 'Enter the commission as a percentage' using errcode = '22023'; end if;
  perform public.agents_commission_check(v_pct);
 end if;
 -- SIGNATORY-GST: GST inclusive / exclusive, or not chosen yet (a draft may wait; Send refuses).
 v_gst := nullif(lower(btrim(coalesce(p_data->>'commissionGst', ''))), '');
 if v_gst is not null and v_gst not in ('inclusive', 'exclusive') then raise exception 'Choose GST inclusive or GST exclusive for the commission.' using errcode = '22023'; end if;
 -- INITIAL-FEES part 2: Commission on (tuition only unless chosen)
 v_on := coalesce(nullif(lower(btrim(coalesce(p_data->>'commissionOn', ''))), ''), 'tuition');
 if v_on not in ('tuition', 'tuition_non_tuition') then raise exception 'Choose the commission basis: tuition only, or tuition and non-tuition (enrolment and material).' using errcode = '22023'; end if;
 -- The SLIT witness: a typed name and a DRAWN signature together, or neither (the approver may add it when approving).
 v_wname := nullif(public.agency_onboarding_clean(p_data->>'witnessName', 150), '');
 v_wpng := nullif(regexp_replace(coalesce(p_data->>'witnessPng', ''), '^data:image/png;base64,', ''), '');
 if v_wpng is not null then
  begin v_png := decode(v_wpng, 'base64'); exception when others then raise exception 'The SLIT witness signature could not be read. Draw it again.' using errcode = '22023'; end;
  if length(v_png) < 8 or substring(v_png from 1 for 8) <> '\x89504e470d0a1a0a'::bytea or length(v_wpng) > 400000 then raise exception 'The SLIT witness signature could not be read. Draw it again.' using errcode = '22023'; end if;
 end if;
 if (v_wname is null) <> (v_wpng is null) then
  raise exception 'Give the SLIT witness''s name and have the witness draw the signature, or leave both empty.' using errcode = '22023'; end if;
 if v_wname is not null and char_length(v_wname) < 2 then raise exception 'Enter the SLIT witness''s full name.' using errcode = '22023'; end if;
 select * into o from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business' and x.stage = 'draft' order by x.created_at desc limit 1 for update;
 if o.id is null then
  insert into public.agency_onboarding(agency_id, agent_id, stage, status, form_pages, sent_by, combined)
  values (a.id, g.id, 'draft', 'sent', 1, auth.uid(), true) returning * into o;
  v_new := true;
 end if;
 update public.agency_onboarding set agent_id = g.id, combined = true,
  presend = jsonb_strip_nulls(jsonb_build_object('answers', v_answers, 'acn', nullif(v_acn, ''), 'marn', nullif(v_marn, ''), 'message', nullif(public.agency_onboarding_clean(p_data->>'message', 2000), ''))),
  commencement_date = v_start, expiry_date = v_end, agreement_version = case when v_start is null then null else coalesce(nullif(p_data->>'agreementVersion', '')::integer, public.acm_agreement_next_version(a.id)) end, territory = public.agency_onboarding_clean(p_data->>'territory', 200), commission_percent = v_pct,
  commission_gst = v_gst, -- SIGNATORY-GST
  commission_on = v_on, -- INITIAL-FEES part 2
  admin_name = nullif(public.agency_onboarding_clean(p_data->>'adminName', 150), ''), admin_position = nullif(public.agency_onboarding_clean(p_data->>'adminPosition', 150), ''), -- SIGNATORY-GST
  slit_witness_name = v_wname, slit_witness_png = v_wpng, presend_saved_at = now(), presend_saved_by = auth.uid() where id = o.id returning * into o;
 perform public.agency_onboarding_log(o.id, case when v_new then 'draft_created' else 'draft_saved' end, jsonb_build_object('answers', (select count(*) from jsonb_object_keys(v_answers)), 'slitWitness', v_wpng is not null, 'terms', v_start is not null));
 return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'savedAt', o.presend_saved_at, 'contact', jsonb_build_object('id', g.id, 'name', g.full_name, 'email', g.email));
end $function$;

CREATE OR REPLACE FUNCTION public.agency_onboarding_presend_get(p_agency uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare a public.agencies; o public.agency_onboarding; g public.agents; v_open text;
begin
 perform hr.require_admin();
 select * into a from public.agencies where id = p_agency;
 if not found then raise exception 'Business not found' using errcode = 'P0002'; end if;
 select * into o from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business' and x.stage = 'draft' order by x.created_at desc limit 1;
 select x.stage into v_open from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business'
  and x.stage in ('application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted') limit 1;
 select * into g from public.agents x where x.id = coalesce(o.agent_id, (select y.id from public.agents y where y.business_id = a.id and y.role = 'agency_admin' order by y.created_at limit 1));
 return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'openStage', v_open,
  'agency', jsonb_build_object('id', a.id, 'name', a.name, 'abn', a.registration_number, 'status', a.status),
  'contact', case when g.id is null then null else jsonb_build_object('id', g.id, 'name', g.full_name, 'email', g.email) end,
  'presend', coalesce(o.presend, '{}'::jsonb),
  'terms', jsonb_build_object('commencementDate', o.commencement_date, 'expiryDate', o.expiry_date, 'version', o.agreement_version, 'territory', coalesce(o.territory, ''), 'commissionPercent', o.commission_percent,
   'commissionGst', o.commission_gst, -- SIGNATORY-GST
   'commissionOn', coalesce(o.commission_on, 'tuition')), -- INITIAL-FEES part 2
  'witness', jsonb_build_object('name', o.slit_witness_name, 'png', o.slit_witness_png),
  -- SIGNATORY-GST: the SLIT signatory kept with the draft (name, position) and the organisation printed on the agreement.
  'signatory', jsonb_build_object('name', o.admin_name, 'position', o.admin_position),
  'organisation', coalesce((select nullif(btrim(s.legal_name), '') from public.cms_settings s limit 1), 'INDOPACIFIC GLOBAL PTY LTD'),
  'savedAt', o.presend_saved_at, 'savedBy', (select u.name from public.cms_users u where u.auth_user_id = o.presend_saved_by limit 1));
end $function$;

CREATE OR REPLACE FUNCTION public.agency_onboarding_review_get(p_onboarding uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare o public.agency_onboarding; a public.agencies; g public.agents; k public.agency_onboarding_corrections;
begin
 perform hr.require_admin();
 select * into o from public.agency_onboarding where id = p_onboarding;
 if not found or o.kind <> 'business' then raise exception 'Onboarding record not found' using errcode = 'P0002'; end if;
 if o.application_signed_at is null then raise exception 'The application form is not signed yet' using errcode = '22023'; end if;
 select * into a from public.agencies where id = o.agency_id;
 select * into g from public.agents where id = o.agent_id;
 select * into k from public.agency_onboarding_corrections c where c.onboarding_id = o.id and c.status = 'open';
 return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'label', public.agency_onboarding_label(a.id),
  'agency', jsonb_build_object('id', a.id, 'name', a.name, 'abn', a.registration_number, 'status', a.status),
  'contact', jsonb_build_object('id', g.id, 'name', g.full_name, 'email', g.email, 'role', g.role),
  'requestId', o.application_request_id, 'signerName', o.signer_name, 'signedAt', o.application_signed_at,
  -- The form's structure comes from the first signed request (a correction request has the same fields).
  'fields', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'key', f.key, 'type', f.type, 'label', f.label, 'required', f.required, 'page', f.page) order by f.page, f.y, f.x)
   from hr.sign_fields f where f.request_id = coalesce((select c.previous_request_id from public.agency_onboarding_corrections c where c.onboarding_id = o.id order by c.round limit 1), o.application_request_id)
    and f.key is not null and f.type in ('text', 'checkbox')), '[]'::jsonb),
  'combined', o.combined, 'terms', jsonb_build_object('commencementDate', o.commencement_date, 'expiryDate', o.expiry_date, 'version', o.agreement_version, 'territory', o.territory, 'commissionPercent', o.commission_percent,
   'commissionGst', o.commission_gst, -- SIGNATORY-GST
   'commissionOn', coalesce(o.commission_on, 'tuition')), -- INITIAL-FEES part 2
  'slitSignatory', public.agency_onboarding_slit_signatory(o.id), -- SIGNATORY-GST
  'witness', case when o.witness_name is null then null else jsonb_build_object('name', o.witness_name, 'by', o.witness_by, 'png', o.witness_png) end,
  'slitWitness', case when o.slit_witness_name is null then null else jsonb_build_object('name', o.slit_witness_name, 'png', o.slit_witness_png) end, 'signatureEvent', o.signature_event, 'acn', a.acn, 'acnSource', a.acn_source,
  'agencySignature', (select jsonb_build_object('name', r.signer_name, 'kind', r.signature_kind, 'image', r.signature_image, 'signedAt', r.signed_at)
   from hr.sign_recipients r where r.request_id = o.application_request_id and r.signed_at is not null order by (r.role_key = 'agent') desc, r.signed_at desc limit 1),
  'answers', coalesce(o.answers, '{}'::jsonb), 'facts', a.profile->'abr_facts',
  'attachments', coalesce((select jsonb_object_agg(x.kind, jsonb_build_object('name', x.file_name, 'size', x.size_bytes, 'at', x.uploaded_at))
   from public.agency_onboarding_attachments x where x.request_id = o.application_request_id), '{}'::jsonb),
  'referees', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'position', f.position, 'name', f.contact_name, 'organisation', f.organisation, 'positionTitle', f.position_title,
    'email', f.email, 'phone', f.phone, 'status', f.status, 'request', public.agency_onboarding_request_json(f.request_id), 'receivedAt', f.received_at, 'receivedVia', f.received_via, 'answers', f.answers) order by f.position)
   from public.agency_onboarding_referees f where f.onboarding_id = o.id), '[]'::jsonb),
  'correction', case when k.id is null then null else jsonb_build_object('round', k.round, 'message', k.message, 'flags', k.flags, 'requestedAt', k.requested_at, 'by', k.requested_by_name) end);
end $function$;

-- Send the agreement (stage 3, also a renewal): "Commission on" with the percentage (as the onboarding had it when not sent).
CREATE OR REPLACE FUNCTION public.agency_onboarding_agreement_create(p_onboarding uuid, p_request uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare o public.agency_onboarding; r hr.sign_requests; v_start date; v_end date; v_pct numeric; v_reason text; v_received integer; v_total integer; v_on text;
begin
 perform hr.require_admin();
 p_data := coalesce(p_data, '{}'::jsonb);
 select * into o from public.agency_onboarding where id = p_onboarding for update;
 if not found then raise exception 'Onboarding record not found' using errcode = 'P0002'; end if; if o.kind <> 'business' then raise exception 'An agent''s onboarding has no agreement: activate the agent once both references are back.' using errcode = '22023'; end if;
 if o.stage not in ('application_signed', 'references_pending', 'references_received', 'references_approved') then raise exception 'The agreement can be sent once the application form is signed and the references are approved'; end if;
 select count(*) filter (where status = 'received'), count(*) into v_received, v_total from public.agency_onboarding_referees where onboarding_id = o.id;
 if o.stage <> 'references_approved' then
  v_reason := nullif(left(btrim(regexp_replace(coalesce(p_data->>'override_reason', ''), '[[:cntrl:]]', ' ', 'g')), 500), '');
  if v_reason is null or length(v_reason) < greatest(1, public.rule_int('agents.onboarding_reason_min_chars', 5)) then raise exception 'Give a reason for sending the agreement before the references are approved'; end if;
 end if;
 select * into r from hr.sign_requests where id = p_request for update;
 if not found or r.state <> 'draft' or r.subject_type is distinct from 'agent' or r.subject_id is distinct from o.agent_id or r.agency_onboarding_id is not null then
  raise exception 'The signing request does not match this agent'; end if;
 begin v_start := (p_data->>'commencement_date')::date; exception when others then raise exception 'Enter the commencement date'; end;
 -- AGREEMENT-PERIOD-RENEWAL: the end date staff set (default start + the term), checked
 v_end := public.acm_agreement_period_check(v_start, nullif(btrim(coalesce(p_data->>'expiry_date', '')), '')::date);
 if v_start is null or v_end is null or v_end <= v_start then raise exception 'Enter the commencement date'; end if;
 if nullif(btrim(coalesce(p_data->>'commission_percent', '')), '') is not null then
  begin v_pct := (regexp_replace(p_data->>'commission_percent', '[^0-9.]', '', 'g'))::numeric; exception when others then raise exception 'Enter the commission as a percentage'; end;
  if v_pct < 0 or v_pct > 100 then raise exception 'Enter the commission as a percentage'; end if;
  perform public.agents_commission_check(v_pct);
 end if;
 -- INITIAL-FEES part 2: Commission on (as the onboarding had it, else tuition only)
 v_on := coalesce(nullif(lower(btrim(coalesce(p_data->>'commission_on', ''))), ''), o.commission_on, 'tuition');
 if v_on not in ('tuition', 'tuition_non_tuition') then raise exception 'Choose the commission basis: tuition only, or tuition and non-tuition (enrolment and material).'; end if;
 if v_reason is not null then
  update public.agency_onboarding set override_reason = v_reason, override_by = auth.uid(), override_at = now() where id = o.id;
  perform public.agency_onboarding_log(o.id, 'override', jsonb_build_object('reason', v_reason, 'stage_before', o.stage, 'received', v_received, 'total', v_total));
 end if;
 update public.agency_onboarding set agreement_request_id = r.id, stage = 'agreement_sent', commencement_date = v_start, expiry_date = v_end,
  agreement_version = coalesce(nullif(p_data->>'agreement_version', '')::integer, public.acm_agreement_next_version(o.agency_id)), territory = left(btrim(coalesce(p_data->>'territory', '')), 200),
  commission_percent = v_pct, commission_on = v_on, admin_name = left(btrim(coalesce(p_data->>'admin_name', '')), 150), admin_position = left(btrim(coalesce(p_data->>'admin_position', '')), 150),
  sent_values = coalesce(sent_values, '{}'::jsonb) || coalesce(p_data->'values', '{}'::jsonb) where id = o.id returning * into o;
 update hr.sign_requests set agency_onboarding_id = o.id where id = r.id;
 update public.agencies set agreement_status = 'sent', agreement_onboarding_id = o.id, updated_at = now() where id = o.agency_id and agreement_status <> 'signed';
 perform public.agency_onboarding_log(o.id, 'agreement_sent', jsonb_build_object('request', r.reference, 'commencement', v_start, 'expiry', v_end, 'version', o.agreement_version, 'territory', o.territory, 'commission', v_pct,
   'commissionOn', v_on, 'override', v_reason is not null));
 perform public.admin_business_audit('agent_onboarding_sent', o.agency_id, o.agency_id, jsonb_build_object('onboarding', o.id, 'request', r.reference, 'document', 'agreement', 'override', v_reason));
 return jsonb_build_object('id', o.id, 'requestId', r.id, 'reference', r.reference, 'stage', o.stage, 'override', v_reason is not null, 'commissionOn', v_on);
end $function$;

-- A renewal starts with the last signed agreement's terms, "Commission on" included.
CREATE OR REPLACE FUNCTION public.acm_agreement_renewal_start(p_agency uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare a public.acm_agreements; s text; o public.agency_onboarding; last public.agency_onboarding; g public.agents; v_from date;
begin
  perform public.admin_business_require();
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'send agreement renewals');
  a := public.acm_current_agreement(p_agency);
  if a.id is null then raise exception 'This agency has no agreement to renew: send the agreement for signature instead.' using errcode = '22023'; end if;
  s := public.acm_agreement_status(a);
  if s not in ('active', 'expiring', 'expired', 'renewal') then raise exception 'A % agreement is not renewed: reinstate it or send a new agreement for signature.', s using errcode = '22023'; end if;
  select * into o from public.agency_onboarding where agency_id = p_agency and kind = 'business'
    and stage in ('draft', 'application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted')
    order by created_at desc limit 1;
  if o.id is not null then
    if o.renewal_of_agreement = a.id and o.stage in ('references_approved', 'agreement_sent') then
      return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'already', true);
    end if;
    raise exception 'An onboarding is already open for this agency (%): finish or cancel it first.', replace(o.stage, '_', ' ') using errcode = '22023';
  end if;
  select * into last from public.agency_onboarding where agency_id = p_agency and kind = 'business' and status = 'signed' order by signed_at desc nulls last limit 1;
  select * into g from public.agents x where x.business_id = p_agency and x.status = 'Active' and (x.id = last.agent_id or x.role = 'agency_admin')
    order by (x.id = last.agent_id) desc, (x.role = 'agency_admin') desc, x.created_at limit 1;
  if g.id is null then raise exception 'Add an active agency admin to this business first: the renewal is signed by them.' using errcode = '22023'; end if;
  v_from := greatest(coalesce(a.extension_until, a.end_date) + 1, public.course_intake_today());
  insert into public.agency_onboarding(agency_id, agent_id, kind, status, stage, combined, form_pages, answers, sent_values, territory, commission_percent, commission_gst, commission_on, sent_by, renewal_of_agreement, message, commencement_date, expiry_date, agreement_version)
  values (p_agency, g.id, 'business', 'sent', 'references_approved', false, coalesce(last.form_pages, 1), coalesce(last.answers, '{}'::jsonb), coalesce(last.sent_values, '{}'::jsonb),
          coalesce(last.territory, ''), last.commission_percent, last.commission_gst, coalesce(last.commission_on, 'tuition'), auth.uid(), a.id, 'Renewal of agreement version ' || a.version, v_from, public.agent_agreement_expiry(v_from), public.acm_agreement_next_version(p_agency))
  returning * into o;
  perform public.agency_onboarding_log(o.id, 'renewal_started', jsonb_build_object('agreement', a.id, 'version', a.version, 'agent', g.id, 'from', v_from));
  perform public.acm_log('agreement_renewal_started', 'acm_agreement', a.id::text, p_agency, null, jsonb_build_object('onboardingId', o.id, 'agent', g.email, 'from', v_from), 'Send renewal for signature');
  return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'agentId', g.id, 'agentName', g.full_name, 'agentEmail', g.email, 'commencementDate', v_from, 'expiryDate', o.expiry_date, 'version', o.agreement_version,
    'territory', o.territory, 'commissionPercent', o.commission_percent, 'commissionOn', o.commission_on, 'already', false);
end $function$;

-- Initial fees paid before the CoE / VoE: evaluated for commission once they are linked to the Qualification (the rate's "Commission on"
-- decides; tuition-only rates record them as not commissionable, NC05).
CREATE OR REPLACE FUNCTION public.initial_fee_link_qualification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer; al record;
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
    for al in select x.id from public.payment_allocations x join public.student_invoices v on v.id = x.invoice_id
               where v.application_id = new.application_id and v.initial_fee and v.intake_enrolment_id = new.id and x.amount_cents > 0 loop
      begin
        perform public.acm_evaluate_allocation(al.id, 'Initial fees linked to the Qualification');
      exception when others then
        insert into public.acm_audit(actor_name, action, entity, entity_id, reason, source) values ('System', 'evaluation_failed', 'payment_allocation', al.id::text, left(sqlerrm, 2000), 'system');
      end;
    end loop;
  end if;
  return null;
end $function$;

-- ------------------------------------------------------------------ 3b. "Commission on" shown with the terms (the business's onboarding list, the agency's signing view)
do $p$
declare f regprocedure; d text; a text := '''commissionGst'', o.commission_gst,';
begin
  foreach f in array array['public.agency_onboarding_list(uuid)'::regprocedure, 'public.agency_onboarding_combined_plan(uuid)'::regprocedure] loop
    d := pg_get_functiondef(f);
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'INITIAL-FEES part 2: the commissionGst anchor was not found once in %', f; end if;
    execute replace(d, a, a || ' ''commissionOn'', coalesce(o.commission_on, ''tuition''),');
  end loop;
end $p$;

-- ------------------------------------------------------------------ 4. the offer's issue note: nothing is paid at signing; the initial fees come in a separate email
do $p$
declare d text; f regprocedure := 'public.portal_offer_letter_issue_template(uuid,uuid,integer,text,text,jsonb,text,text,text,jsonb)'::regprocedure;
  a text := ''' payable through Stripe after signing''';
begin
  d := pg_get_functiondef(f);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'INITIAL-FEES part 2: the issue note anchor was not found once in %', f; end if;
  execute replace(d, a, ''', sent in a separate email with the pay link after signing (nothing is paid at signing)''');
end $p$;

-- ------------------------------------------------------------------ grants
revoke all on function public.finance_fee_charged_notice(uuid), public.other_fees_reminders_tick(), public.student_fee_summary(uuid), public.student_fee_summary_get(uuid),
  public.portal_my_fee_summary(), public.acm_rate_categories_set(uuid, numeric, text), public.acm_rate_commission_on_fixed() from public, anon, authenticated;
grant execute on function public.student_fee_summary_get(uuid), public.portal_my_fee_summary() to authenticated;

commit;
