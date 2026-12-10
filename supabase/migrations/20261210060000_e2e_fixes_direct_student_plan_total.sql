-- E2E-FIXES (owner 2026-12-10), two database changes:
-- 1. DIRECT-STUDENT-ADD: portal_student_save with no agent adds a direct student to SLIT's own direct-students business (Admin / RTO Manager
--    only; agents still choose their own agent). The application is then started as before (portal_create_student_application, no agent).
-- 2. PLAN-TOTAL-EDITABLE: a library plan's total starts from the course tuition and may be changed with a reason. A total equal to the course
--    fee is no change; the approvers see "Course fee $X · Plan total $Y · Difference $Z. Reason: ..." (preview warning, approval summary);
--    every change of the total is logged (payment_template_log action 'total': who, when, old -> new, reason) and shown in the plan's
--    Changes (Finance › Approvals and the library). The instalments must still add up to the plan total. Course fees (LMS) are never changed.
-- Bodies are the hosted ones (pg_get_functiondef, 2026-12-10) with only the marked changes.

alter table public.payment_template_log drop constraint payment_template_log_action_check;
alter table public.payment_template_log add constraint payment_template_log_action_check check (action in ('created', 'saved', 'copied', 'total'));

CREATE OR REPLACE FUNCTION public.portal_student_save(p_student uuid, p_agent uuid, p_full_name text, p_email text, p_phone text, p_date_of_birth date DEFAULT NULL::date, p_passport text DEFAULT ''::text, p_nationality text DEFAULT ''::text, p_first_name text DEFAULT ''::text, p_last_name text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.agents; s public.enrollment_students; v_hint text; v_business uuid; v_agent uuid;
 v_first text := btrim(coalesce(p_first_name, '')); v_last text := btrim(coalesce(p_last_name, ''));
 v_name text := coalesce(nullif(btrim(coalesce(p_full_name, '')), ''), btrim(concat_ws(' ', nullif(btrim(coalesce(p_first_name, '')), ''), nullif(btrim(coalesce(p_last_name, '')), ''))));
 v_email text := lower(btrim(coalesce(p_email, ''))); v_phone text := btrim(coalesce(p_phone, ''));
 v_passport text := upper(regexp_replace(coalesce(p_passport, ''), '\s', '', 'g')); v_tenant uuid := public.tenant_current();
 v_details jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
 -- rule-policy: technical direct-student-add DIRECT-STUDENT-ADD (owner 2026-12-10): no agent = a direct student of SLIT's own direct-students business,
 -- added by an Admin / RTO Manager only; no configurable value.
 if p_agent is null then
  if not public.portal_is_slit_admin() then raise exception 'Choose the agent who looks after the student' using errcode = '42501'; end if;
  select a.id into v_business from public.agencies a where a.is_direct and a.status = 'Active';
  if v_business is null then raise exception 'SLIT''s direct-students business is missing or inactive' using errcode = 'P0002'; end if;
 else
 select * into g from public.agents where id = p_agent;
 if not found then raise exception 'Agent not found' using errcode = 'P0002'; end if;
 v_business := g.business_id; v_agent := g.id;
 end if;
 if p_agent is not null and not public.portal_is_slit_admin() then
  if g.business_id is distinct from public.portal_agency_id() then raise exception 'This agent belongs to another business' using errcode = '42501'; end if;
  if not public.portal_is_agency_admin() and g.profile_id is distinct from public.portal_profile_id() then
   raise exception 'Agents can add only their own students' using errcode = '42501'; end if;
 end if;
 if v_email <> '' and (length(v_email) > 254 or v_email !~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$') then raise exception 'Enter a valid email address' using errcode = '22023'; end if;
 if length(v_name) > 200 or v_name ~ '[[:cntrl:]]' or length(v_first) > 100 or length(v_last) > 100 or concat(v_first, v_last) ~ '[[:cntrl:]]' then
  raise exception 'Enter a valid name' using errcode = '22023'; end if;
 if length(v_phone) > 40 or length(v_passport) > 40 then raise exception 'Enter a valid phone number and passport number' using errcode = '22023'; end if;
 if p_student is not null then
  select * into s from public.enrollment_students where id = p_student for update;
  if not found then raise exception 'Student not found' using errcode = 'P0002'; end if;
  if s.agency_id <> v_business then raise exception 'This student belongs to another business' using errcode = '23514'; end if;
  return jsonb_build_object('id', s.id, 'name', s.full_name, 'email', coalesce(s.email, ''), 'phone', coalesce(s.phone, ''), 'businessId', s.agency_id, 'agentId', s.agent_id, 'reused', true);
 end if;
 if v_email = '' then raise exception 'Enter the student''s email' using errcode = '22023'; end if;
 if exists (select 1 from public.enrollment_students x where lower(btrim(coalesce(x.email, ''))) = v_email) then
  raise exception 'A student with this email already exists' using errcode = '23505', hint = 'email_taken'; end if;
 if v_phone <> '' and exists (select 1 from public.enrollment_students x where public.student_phone_key(x.phone) = public.student_phone_key(v_phone)) then
  raise exception 'A student with this mobile already exists' using errcode = '23505'; end if;
 v_details := jsonb_build_object('email', v_email, 'confirm_email', v_email) || case when v_phone <> '' then jsonb_build_object('mobile', v_phone) else '{}'::jsonb end;
 if v_first <> '' then v_details := v_details || jsonb_build_object('first_name', v_first); end if;
 if v_last <> '' then v_details := v_details || jsonb_build_object('last_name', v_last); end if;
 insert into public.enrollment_students(agency_id, tenant_id, agent_id, full_name, email, phone, date_of_birth, passport_number, nationality, created_by, details)
 values (v_business, v_tenant, v_agent, v_name, v_email, nullif(v_phone, ''), p_date_of_birth, v_passport, btrim(coalesce(p_nationality, '')), public.portal_profile_id(), v_details)
 returning * into s;
 return jsonb_build_object('id', s.id, 'name', s.full_name, 'email', coalesce(s.email, ''), 'phone', coalesce(s.phone, ''), 'businessId', s.agency_id, 'agentId', s.agent_id, 'reused', false);
exception when unique_violation then
 -- The identity trigger (or a racing insert of the same email) keeps its email_taken hint; other duplicates stay as before.
 get stacked diagnostics v_hint = pg_exception_hint;
 if v_hint = 'email_taken' then
  raise exception 'A student with this email already exists' using errcode = '23505', hint = 'email_taken';
 end if;
 raise exception 'A student with this email or mobile already exists' using errcode = '23505';
end $function$;

CREATE OR REPLACE FUNCTION public.payment_template_preview(p_def jsonb, p_start date DEFAULT NULL::date, p_end date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_def, '{}'::jsonb); v_course text := nullif(d->>'courseId', ''); c public.cms_courses; v_fee bigint; v_total bigint; v_amount bigint;
  v_freq text := nullif(d->>'frequency', ''); v_custom integer; v_issue integer; v_amounts bigint[] := '{}'; v_ks integer[] := '{}'; v_days integer[] := '{}';
  v_start date; v_end date; v_rows jsonb := '[]'::jsonb; v_errors jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb; k integer; v_due date; v_prev date;
  v_override bigint; v_sum bigint := 0; v_similar text; v_mode text := coalesce(nullif(d->>'calcMode', ''), 'amount'); v_count integer; x jsonb;
  v_row_err jsonb; v_bad boolean := false; v_regular bigint; v_round text := coalesce(nullif(public.rule_text('finance.plan_round_to', 'dollars'), ''), 'dollars');
begin
  select * into c from public.cms_courses where id = v_course;
  if c.id is null then v_errors := v_errors || to_jsonb('Choose the course.'::text); end if;
  if char_length(btrim(coalesce(d->>'name', ''))) not between 1 and 120 then v_errors := v_errors || to_jsonb('Enter the plan name (up to 120 characters).'::text); end if;
  v_fee := case when c.id is not null then public.payment_course_tuition_cents(c.id) end;
  begin v_override := nullif(d->>'feeOverrideCents', '')::bigint; exception when others then v_override := -1; end;
  -- rule-policy: technical plan-total-editable PLAN-TOTAL-EDITABLE (owner 2026-12-10): the plan total starts from the course tuition and may be changed with a reason
  -- (the approvers see "Course fee · Plan total · Difference"); a total equal to the course fee is no change; the course fees are never changed here; no configurable value.
  if v_override is not null and v_override <= 0 then v_errors := v_errors || to_jsonb('The plan total must be more than $0.'::text); v_override := null; end if;
  if v_override is not null and v_override = v_fee then v_override := null; end if;
  if v_override is not null and char_length(btrim(coalesce(d->>'feeOverrideReason', ''))) = 0 then v_errors := v_errors || to_jsonb('Give the reason for the different plan total (the approvers see it).'::text); end if;
  v_total := coalesce(v_override, v_fee);
  if c.id is not null and coalesce(v_total, 0) <= 0 then v_errors := v_errors || to_jsonb('The course has no tuition fee (LMS › Courses › Fees): set it there, or enter the plan total with a reason.'::text); end if;
  if v_mode not in ('amount', 'count', 'custom') then v_errors := v_errors || to_jsonb('Choose how the plan is calculated.'::text); v_mode := 'amount'; end if;
  begin v_amount := nullif(d->>'amountCents', '')::bigint; exception when others then v_amount := null; end;
  begin v_count := nullif(d->>'instalmentCount', '')::integer; exception when others then v_count := null; end;
  -- rule-policy: technical payment-plan-rows 2026-12-09 owner (PAYMENT-PLAN-ROWS): the input each calculation mode needs; 260 rows is the table's sanity bound.
  if v_mode = 'amount' and coalesce(v_amount, 0) <= 0 then v_errors := v_errors || to_jsonb('Enter the instalment amount (a positive amount).'::text); end if;
  if v_mode = 'count' and coalesce(v_count, 0) not between 1 and 260 then v_errors := v_errors || to_jsonb('Enter the number of instalments (1 to 260).'::text); end if;
  if v_mode = 'custom' and (jsonb_typeof(d->'rows') is distinct from 'array' or jsonb_array_length(d->'rows') not between 1 and 260) then
    v_errors := v_errors || to_jsonb('Add the instalments (1 to 260).'::text);
  end if;
  if v_freq is null or v_freq not in ('weekly', 'fortnightly', 'monthly', 'quarterly', 'half_yearly', 'custom') then
    v_errors := v_errors || to_jsonb('Choose the frequency.'::text); v_freq := null;
  end if;
  begin v_custom := nullif(d->>'customDays', '')::integer; exception when others then v_custom := null; end;
  if v_freq = 'custom' and (v_custom is null or v_custom not between 1 and 366) then v_errors := v_errors || to_jsonb('Enter the days between instalments (1 to 366).'::text); end if;
  begin v_issue := coalesce(nullif(d->>'issueDaysBefore', '')::integer, public.rule_int('finance.plan_issue_days_before', 15)); exception when others then v_issue := -1; end;
  if v_issue < 0 or v_issue > 120 then v_errors := v_errors || to_jsonb('Issue days before the due date: 0 to 120 (an invoice is never issued after its due date).'::text); v_issue := 0; end if;
  v_start := coalesce(p_start, (select min(i.start_date) from public.course_intakes i where i.course_id = v_course and i.start_date >= public.course_intake_today()
                                  and i.archived_at is null), public.course_intake_today());
  v_end := coalesce(p_end, public.payment_course_end(v_course, v_start));

  if coalesce(v_total, 0) > 0 and v_freq is not null then
    if v_mode = 'amount' and v_amount > 0 then
      v_amounts := public.payment_split_amounts(v_total, v_amount, case when d->>'balancePosition' = 'first' then 'first' else 'last' end);
    elsif v_mode = 'count' and v_count between 1 and 260 then
      v_amounts := public.payment_split_count(v_total, v_count, v_round);
    elsif v_mode = 'custom' and jsonb_typeof(d->'rows') = 'array' then
      for x in select * from jsonb_array_elements(d->'rows') limit 260 loop
        v_amounts := v_amounts || coalesce((case when x->>'amountCents' ~ '^-?[0-9]{1,12}$' then (x->>'amountCents')::bigint else 0 end), 0);
        v_ks := v_ks || case when x ? 'dueDays' and nullif(x->>'dueDays', '') is not null then null
                             else coalesce(nullif(x->>'k', '')::integer, cardinality(v_ks)) end;
        v_days := v_days || case when x ? 'dueDays' and nullif(x->>'dueDays', '') is not null then (x->>'dueDays')::integer end;
      end loop;
    end if;
    if cardinality(v_amounts) > 260 then v_errors := v_errors || to_jsonb(format('This makes %s instalments: raise the amount (at most 260).', cardinality(v_amounts))); v_amounts := v_amounts[1:260]; end if;
    -- The regular amount: the one most rows have (the balance rows are the others).
    select a into v_regular from unnest(v_amounts) a group by a order by count(*) desc, a desc limit 1;
    for k in 1..coalesce(cardinality(v_amounts), 0) loop
      v_due := case when v_mode = 'custom' and v_ks[k] is null then v_start + v_days[k] else public.payment_freq_date(v_start, v_freq, v_custom, coalesce(v_ks[k], k - 1)) end;
      v_row_err := '[]'::jsonb;
      -- rule-policy: technical payment-plan-rows 2026-12-09 owner (PAYMENT-PLAN-ROWS): row checks shown on the row: amount above 0, dates in order and not before the course start.
      if v_amounts[k] <= 0 then v_row_err := v_row_err || to_jsonb('Enter an amount of more than $0.'::text); end if;
      if v_due < v_start then v_row_err := v_row_err || to_jsonb(format('Due before the course start (%s).', public.payment_day(v_start))); end if;
      if v_prev is not null and v_due <= v_prev then v_row_err := v_row_err || to_jsonb('Due on or before the instalment above: keep the due dates in order.'::text); end if;
      if jsonb_array_length(v_row_err) > 0 then v_bad := true; end if;
      v_sum := v_sum + greatest(v_amounts[k], 0);
      v_rows := v_rows || jsonb_build_object('seq', k, 'amountCents', v_amounts[k], 'dueDate', v_due, 'issueDate', v_due - v_issue,
        'k', case when v_mode = 'custom' then v_ks[k] else k - 1 end, 'dueDays', v_due - v_start,
        'balance', cardinality(v_amounts) > 1 and v_amounts[k] <> v_regular, 'errors', v_row_err);
      v_prev := v_due;
    end loop;
    if v_bad then v_errors := v_errors || to_jsonb('Fix the instalments marked in red.'::text); end if;
    if jsonb_array_length(v_rows) > 0 and v_sum <> v_total then v_errors := v_errors || to_jsonb(public.payment_sum_message(v_sum, v_total)); end if;
    if v_end is not null and v_prev > v_end then
      v_warn := v_warn || to_jsonb(format('The last instalment (%s) is due after the course end (%s).', public.payment_day(v_prev), public.payment_day(v_end)));
    end if;
  end if;
  if v_mode = 'amount' and v_amount is not null then
    select t.name into v_similar from public.payment_plan_templates t
     where t.course_id = v_course and t.calc_mode = 'amount' and t.amount_cents = v_amount and t.frequency = v_freq and t.status in ('active', 'pending_rto', 'pending_ceo')
       and t.lineage_id is distinct from nullif(d->>'lineageId', '')::uuid and t.id is distinct from nullif(d->>'templateId', '')::uuid
     order by t.status = 'active' desc limit 1;
    if v_similar is not null then v_warn := v_warn || to_jsonb(format('A similar plan exists for this course: "%s" (same amount and frequency).', v_similar)); end if;
  end if;
  if v_override is not null then
    v_warn := v_warn || to_jsonb(format('Course fee %s · Plan total %s · Difference %s%s. Reason: %s', public.payment_money(coalesce(v_fee, 0)), public.payment_money(v_override),
      case when v_override - coalesce(v_fee, 0) > 0 then '+' when v_override - coalesce(v_fee, 0) < 0 then '-' else '' end, public.payment_money(abs(v_override - coalesce(v_fee, 0))),
      btrim(coalesce(d->>'feeOverrideReason', ''))));
  end if;
  return jsonb_build_object('courseFeeCents', v_fee, 'totalCents', v_total, 'startDate', v_start, 'courseEndDate', v_end, 'rows', v_rows,
    'instalments', jsonb_array_length(v_rows), 'errors', v_errors, 'warnings', v_warn, 'calcMode', v_mode, 'regularCents', v_regular,
    'sumCents', v_sum, 'differenceCents', v_sum - coalesce(v_total, 0), 'sumMessage', public.payment_sum_message(v_sum, coalesce(v_total, 0)), 'rowErrors', v_bad,
    'roundTo', v_round, 'feeOverrideCents', v_override);
end $function$;

CREATE OR REPLACE FUNCTION public.payment_library_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_plan jsonb; v_prev jsonb; v_before jsonb; v_res jsonb; v_id uuid; v_mode text; t public.payment_plan_templates;
  v_src uuid; v_old_total bigint; v_old_reason text; v_new_total bigint; v_new_reason text;
begin
  if p_action = 'save' then
    if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
    v_plan := coalesce(d->'plan', '{}'::jsonb);
    v_mode := coalesce(nullif(v_plan->>'calcMode', ''), 'amount');
    if v_mode = 'custom' then v_plan := v_plan || jsonb_build_object('rows', public.payment_template_rows_norm(v_plan->'rows')); end if;
    v_plan := v_plan - 'balancePosition';
    v_prev := public.payment_template_preview(v_plan || jsonb_build_object('templateId', nullif(d->>'id', '')));
    -- PLAN-TOTAL-EDITABLE: a total equal to the course fee is stored as no change (no reason kept).
    if v_prev->'feeOverrideCents' is null or jsonb_typeof(v_prev->'feeOverrideCents') = 'null' then
      v_plan := v_plan || jsonb_build_object('feeOverrideCents', null, 'feeOverrideReason', '');
    end if;
    -- rule-policy: technical payment-plan-rows 2026-12-09 owner (PAYMENT-PLAN-ROWS): the server refuses rows that break a rule or do not add up to the tuition.
    if (v_prev->>'rowErrors')::boolean then
      raise exception '%', (select format('Instalment %s: %s', x->>'seq', x->'errors'->>0) from jsonb_array_elements(v_prev->'rows') x
                             where jsonb_array_length(x->'errors') > 0 order by (x->>'seq')::integer limit 1) using errcode = '22023';
    end if;
    if v_prev->>'sumMessage' is not null and jsonb_array_length(v_prev->'rows') > 0 then raise exception '%', v_prev->>'sumMessage' using errcode = '22023'; end if;
    if nullif(d->>'id', '') is not null then
      select * into t from public.payment_plan_templates where id = (d->>'id')::uuid;
      if t.id is not null then v_before := public.payment_template_log_rows(public.payment_template_preview(public.payment_template_def(t)));
        v_old_total := coalesce(t.fee_override_cents, t.fee_cents); v_old_reason := t.fee_override_reason; end if;
    end if;
    v_res := public.payment_library_admin_base('save', d || jsonb_build_object('plan', v_plan || jsonb_build_object('balancePosition', 'last')));
    v_id := (v_res->>'id')::uuid;
    update public.payment_plan_templates set calc_mode = v_mode,
      instalment_count = case when v_mode = 'count' then nullif(v_plan->>'instalmentCount', '')::integer end,
      amount_cents = case when v_mode = 'amount' then nullif(v_plan->>'amountCents', '')::bigint else coalesce((v_prev->>'regularCents')::bigint, amount_cents) end,
      custom_rows = case when v_mode = 'custom' then v_plan->'rows' end, balance_position = 'last',
      instalments = greatest(1, least(260, coalesce((v_prev->>'instalments')::integer, 1)))
    where id = v_id;
    insert into public.payment_template_log(template_id, by_user, by_name, action, detail)
    values (v_id, auth.uid(), public.payment_staff_name(), case when v_before is null then 'created' else 'saved' end,
      jsonb_build_object('calcMode', v_mode, 'instalmentCount', v_prev->'instalments', 'regularCents', v_prev->'regularCents', 'before', v_before,
        'after', public.payment_template_log_rows(v_prev)));
    -- PLAN-TOTAL-EDITABLE: every change of the plan total is logged (who, when, old -> new, reason); the approvers see the log.
    select coalesce(x.fee_override_cents, x.fee_cents), x.fee_override_reason into v_new_total, v_new_reason from public.payment_plan_templates x where x.id = v_id;
    if (v_before is null and v_new_reason is not null) or (v_before is not null and (v_old_total is distinct from v_new_total or v_old_reason is distinct from v_new_reason)) then
      -- clock_timestamp: listed after the save's own entry (both are written in one transaction)
      insert into public.payment_template_log(template_id, at, by_user, by_name, action, detail)
      values (v_id, clock_timestamp(), auth.uid(), public.payment_staff_name(), 'total', jsonb_build_object('courseFeeCents', v_prev->'courseFeeCents', 'beforeCents', v_old_total,
        'afterCents', v_new_total, 'reason', v_new_reason, 'beforeReason', v_old_reason));
    end if;
    return public.payment_template_json(v_id, true);
  elsif p_action in ('duplicate', 'new_version') then
    v_src := nullif(d->>'id', '')::uuid;
    v_res := public.payment_library_admin_base(p_action, d);
    v_id := (v_res->>'id')::uuid;
    update public.payment_plan_templates n set calc_mode = s.calc_mode, instalment_count = s.instalment_count, custom_rows = s.custom_rows
      from public.payment_plan_templates s where s.id = v_src and n.id = v_id;
    insert into public.payment_template_log(template_id, by_user, by_name, action, detail)
    values (v_id, auth.uid(), public.payment_staff_name(), 'copied', jsonb_build_object('from', v_src, 'kind', p_action));
    return public.payment_template_json(v_id, true);
  end if;
  return public.payment_library_admin_base(p_action, d);
end $function$;

comment on function public.portal_student_save(uuid,uuid,text,text,text,date,text,text,text,text) is 'Adds or reuses a student. p_agent null: a direct student of SLIT''s direct-students business (Admin / RTO Manager only, DIRECT-STUDENT-ADD 2026-12-10).';
