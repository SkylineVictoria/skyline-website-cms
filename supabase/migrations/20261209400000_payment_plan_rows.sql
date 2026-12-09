-- PAYMENT-PLAN-ROWS (owner 2026-12-09): the plan preview's rows are edited directly, on the library plan form and the student plan editor.
--   1. Calculate by "Amount per instalment" (n x amount + the balance row) or "Number of instalments" (equal amounts rounded by the
--      Business Rule finance.plan_round_to, whole dollars by default, the remainder in the balance row); the balance row goes last.
--   2. Rows are dragged (the amount moves, the due dates stay in date order), edited (amount, due date), added and removed: the plan is
--      then "Custom" and keeps its own rows (payment_plan_templates.custom_rows); "Recalculate" goes back to a calculated mode.
--   3. The server checks what the browser checks: the instalments add up to the tuition (library plans and student drafts), every amount
--      is more than 0, the due dates go in order and are not before the course start, an invoice is not issued after its due date.
--      An active student plan changes through a variation as before (paid instalments locked; same total and no later date = at once;
--      a later date = RTO Manager or CEO; a lower total = CEO).
--   4. Who changed a library plan's rows is logged (payment_template_log); a student plan's changes stay in its versions / log.
-- The "Balance instalment: first / last" choice goes (balance_position stays for older plans; new plans put the balance last).

begin;

do $$ begin
  -- rule-policy: technical payment-plan-rows 2026-12-09 owner (PAYMENT-PLAN-ROWS): "Round to" for plans calculated by the number of instalments.
  perform public.business_rule_add_setting('finance.plan_round_to', 'Payment plans: round instalments to', 'Finance & Payments', 'finance', 'payment_plan', 'text',
    '"dollars"'::jsonb, '{"allowed": ["dollars", "cents"]}'::jsonb,
    'When a plan is calculated by the number of instalments, each instalment is rounded down to whole dollars ("dollars") or kept to the cent ("cents"); the remainder goes in the balance row.');
end $$;

alter table public.payment_plan_templates
  add column if not exists calc_mode text not null default 'amount' check (calc_mode in ('amount', 'count', 'custom')),
  add column if not exists instalment_count integer check (instalment_count is null or instalment_count between 1 and 260),
  add column if not exists custom_rows jsonb check (custom_rows is null or (jsonb_typeof(custom_rows) = 'array' and jsonb_array_length(custom_rows) between 1 and 260));
comment on column public.payment_plan_templates.custom_rows is
  'PAYMENT-PLAN-ROWS: a Custom plan''s rows [{amountCents, k | dueDays}]: k = the k-th date of the frequency from the course start, dueDays = days after the start.';

create table if not exists public.payment_template_log (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.payment_plan_templates(id) on delete cascade,
  at timestamptz not null default now(),
  by_user uuid,
  by_name text,
  action text not null check (action in ('created', 'saved', 'copied')),
  detail jsonb not null default '{}'::jsonb
);
create index if not exists payment_template_log_template on public.payment_template_log(template_id, at desc);
alter table public.payment_template_log enable row level security;
grant select on public.payment_template_log to authenticated;
drop policy if exists payment_template_log_staff_read on public.payment_template_log;
create policy payment_template_log_staff_read on public.payment_template_log for select to authenticated using (public.finance_staff());
select public.admin_view_attach('public.payment_template_log');

-- ---------------------------------------------------------------------------------------------------------------------------
/** n instalments of one rounded amount and the remainder last ($8,000 over 6, whole dollars: 5 x $1,333 and $1,335). Never a row of 0. */
create or replace function public.payment_split_count(p_total bigint, p_count integer, p_round text default 'dollars') returns bigint[]
language plpgsql immutable as $$
declare v_base bigint;
begin
  if coalesce(p_total, 0) <= 0 or coalesce(p_count, 0) <= 0 then return '{}'; end if;
  if p_count = 1 then return array[p_total]; end if;
  v_base := p_total / p_count;
  if p_round = 'dollars' and v_base >= 100 then v_base := (v_base / 100) * 100; end if;
  if v_base <= 0 then return array[p_total]; end if;
  return array_fill(v_base, array[p_count - 1]) || (p_total - v_base * (p_count - 1));
end $$;

/** "Instalments total $7,900, $100 less than the tuition of $8,000." (null when they match). */
create or replace function public.payment_sum_message(p_sum bigint, p_total bigint) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_sum, 0) = coalesce(p_total, 0) then null
    else format('Instalments total %s, %s %s than the tuition of %s.', public.payment_money(p_sum), public.payment_money(abs(p_sum - p_total)),
      case when p_sum < p_total then 'less' else 'more' end, public.payment_money(p_total)) end;
$$;

/**
 * A library plan's preview from a definition: rows with amount, issue and due date from a start date, each row's own problems, the
 * errors that block saving or submitting, and the warnings shown to the approvers.
 * def: courseId, name, calcMode (amount | count | custom), amountCents (amount), instalmentCount (count), rows [{amountCents, k | dueDays}]
 * (custom), frequency, customDays, issueDaysBefore, feeOverrideCents, feeOverrideReason, templateId, lineageId; balancePosition only on
 * plans made before (new ones put the balance last).
 * Row: seq, amountCents, dueDate, issueDate, k (the frequency date it sits on, else null), dueDays (days after the start), balance, errors[].
 */
create or replace function public.payment_template_preview(p_def jsonb, p_start date default null, p_end date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
  if v_override is not null and v_override <= 0 then v_errors := v_errors || to_jsonb('The fee override must be a positive amount.'::text); v_override := null; end if;
  if v_override is not null and char_length(btrim(coalesce(d->>'feeOverrideReason', ''))) = 0 then v_errors := v_errors || to_jsonb('Give the reason for the fee override (the approvers see it).'::text); end if;
  v_total := coalesce(v_override, v_fee);
  if c.id is not null and coalesce(v_total, 0) <= 0 then v_errors := v_errors || to_jsonb('The course has no tuition fee (LMS › Courses › Fees): set it there or enter an override.'::text); end if;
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
    v_warn := v_warn || to_jsonb(format('Fee override: %s instead of the course tuition %s. Reason: %s', public.payment_money(v_override), public.payment_money(coalesce(v_fee, 0)),
      btrim(coalesce(d->>'feeOverrideReason', ''))));
  end if;
  return jsonb_build_object('courseFeeCents', v_fee, 'totalCents', v_total, 'startDate', v_start, 'courseEndDate', v_end, 'rows', v_rows,
    'instalments', jsonb_array_length(v_rows), 'errors', v_errors, 'warnings', v_warn, 'calcMode', v_mode, 'regularCents', v_regular,
    'sumCents', v_sum, 'differenceCents', v_sum - coalesce(v_total, 0), 'sumMessage', public.payment_sum_message(v_sum, coalesce(v_total, 0)), 'rowErrors', v_bad,
    'roundTo', v_round);
end $$;

create or replace function public.payment_template_def(t public.payment_plan_templates) returns jsonb
language sql stable as $$
  select jsonb_build_object('templateId', t.id, 'lineageId', t.lineage_id, 'name', t.name, 'courseId', t.course_id, 'amountCents', t.amount_cents, 'frequency', t.frequency,
    'customDays', t.custom_days, 'balancePosition', t.balance_position, 'issueDaysBefore', t.issue_days_before, 'feeOverrideCents', t.fee_override_cents,
    'feeOverrideReason', t.fee_override_reason, 'description', t.description, 'calcMode', t.calc_mode, 'instalmentCount', t.instalment_count, 'rows', t.custom_rows);
$$;

/** The rows a definition saves as a Custom plan: amount and either the frequency date (k) or days after the start. */
create or replace function public.payment_template_rows_norm(p_rows jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(case when x ? 'dueDays' and nullif(x->>'dueDays', '') is not null
      then jsonb_build_object('amountCents', (case when x->>'amountCents' ~ '^-?[0-9]{1,12}$' then (x->>'amountCents')::bigint else 0 end), 'dueDays', (x->>'dueDays')::integer)
      else jsonb_build_object('amountCents', (case when x->>'amountCents' ~ '^-?[0-9]{1,12}$' then (x->>'amountCents')::bigint else 0 end), 'k', coalesce(nullif(x->>'k', '')::integer, (n - 1)::integer)) end order by n), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) with ordinality as e(x, n);
$$;

/** "12 instalments, monthly: 11 x $1,000.00 and $500.00 (last); the first due on 01/03/2027" (the letter's payment plan line). */
create or replace function public.payment_template_summary(p_template uuid, p_start date) returns text
language plpgsql stable security definer set search_path = public as $$
declare t public.payment_plan_templates; pv jsonb; n integer; v_reg integer; v_regular bigint; v_others text;
begin
  select * into t from public.payment_plan_templates where id = p_template;
  if t.id is null then return null; end if;
  pv := public.payment_template_preview(public.payment_template_def(t), p_start, null);
  n := jsonb_array_length(pv->'rows');
  if n = 0 then return null; end if;
  v_regular := (pv->>'regularCents')::bigint;
  select count(*) filter (where (x->>'amountCents')::bigint = v_regular),
    string_agg(format('%s (%s)', public.payment_money((x->>'amountCents')::bigint),
      case when (x->>'seq')::integer = 1 then 'first' when (x->>'seq')::integer = n then 'last' else 'instalment ' || (x->>'seq') end), ' and ' order by (x->>'seq')::integer)
      filter (where (x->>'amountCents')::bigint <> v_regular)
    into v_reg, v_others from jsonb_array_elements(pv->'rows') x;
  return format('%s instalment%s, %s: %s x %s%s; the first due %s', n, case when n = 1 then '' else 's' end,
    case t.frequency when 'half_yearly' then 'half-yearly' when 'custom' then 'every ' || t.custom_days || ' days' else t.frequency end,
    v_reg, public.payment_money(v_regular), case when v_others is not null then ' and ' || v_others else '' end,
    case when p_start is not null then 'on ' || to_char(p_start, 'DD/MM/YYYY') else 'on the course start date' end);
end $$;

create or replace function public.payment_template_json(p_id uuid, p_full boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'lineageId', t.lineage_id, 'version', t.version, 'previousId', t.previous_id, 'name', t.name, 'status', t.status,
    'courseId', t.course_id, 'courseCode', c.code, 'courseTitle', c.name, 'feeCents', t.fee_cents, 'feeOverrideCents', t.fee_override_cents,
    'feeOverrideReason', t.fee_override_reason, 'totalCents', coalesce(t.fee_override_cents, t.fee_cents), 'amountCents', t.amount_cents, 'frequency', t.frequency,
    'customDays', t.custom_days, 'balancePosition', t.balance_position, 'issueDaysBefore', t.issue_days_before, 'description', t.description, 'instalments', t.instalments,
    'calcMode', t.calc_mode, 'instalmentCount', t.instalment_count, 'customRows', t.custom_rows,
    'legacy', t.frequency is null, 'createdAt', t.created_at, 'createdBy', t.created_by_name, 'updatedAt', t.updated_at, 'updatedBy', t.updated_by_name,
    'submittedAt', t.submitted_at, 'submittedBy', t.submitted_by_name, 'approvedAt', t.approved_at, 'deactivatedAt', t.deactivated_at,
    'deactivatedBy', t.deactivated_by_name, 'deactivationReason', t.deactivation_reason,
    'studentPlans', (select count(*) from public.student_payment_plans p where p.template_id in (select x.id from public.payment_plan_templates x where x.lineage_id = t.lineage_id)),
    'versionStudentPlans', (select count(*) from public.student_payment_plans p where p.template_id = t.id),
    'newerDraft', (select x.id from public.payment_plan_templates x where x.lineage_id = t.lineage_id and x.version > t.version and x.status in ('draft', 'returned', 'pending_rto', 'pending_ceo') limit 1))
  || case when p_full then jsonb_build_object('preview', public.payment_template_preview(public.payment_template_def(t)), 'approvals', public.finance_approval_json('plan_template', t.id),
       'versions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'version', x.version, 'status', x.status, 'approvedAt', x.approved_at) order by x.version desc)
          from public.payment_plan_templates x where x.lineage_id = t.lineage_id), '[]'::jsonb),
       'log', coalesce((select jsonb_agg(jsonb_build_object('at', g.at, 'by', g.by_name, 'action', g.action, 'detail', g.detail) order by g.at desc)
          from public.payment_template_log g where g.template_id = t.id), '[]'::jsonb)) else '{}'::jsonb end
  from public.payment_plan_templates t left join public.cms_courses c on c.id = t.course_id where t.id = p_id;
$$;

/** The rows a library plan makes, for its change log: [{seq, amountCents, dueDays}]. */
create or replace function public.payment_template_log_rows(p_preview jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('seq', x->'seq', 'amountCents', x->'amountCents', 'dueDays', x->'dueDays') order by (x->>'seq')::integer), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_preview->'rows', '[]'::jsonb)) x;
$$;

-- The library admin gains the calculation modes and the custom rows: the earlier function stays as the inner step.
do $$ begin
  if to_regprocedure('public.payment_library_admin_base(text, jsonb)') is null then
    alter function public.payment_library_admin(text, jsonb) rename to payment_library_admin_base;
  end if;
end $$;
revoke all on function public.payment_library_admin_base(text, jsonb) from public, anon, authenticated;

/**
 * Finance › Plan library (see payment_library_admin_base). save {id?, plan: {..., calcMode, amountCents | instalmentCount | rows}} is
 * refused when a row breaks a rule or the rows do not add up to the tuition (the browser shows the same); who saved which rows is logged.
 */
create or replace function public.payment_library_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_plan jsonb; v_prev jsonb; v_before jsonb; v_res jsonb; v_id uuid; v_mode text; t public.payment_plan_templates;
  v_src uuid;
begin
  if p_action = 'save' then
    if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
    v_plan := coalesce(d->'plan', '{}'::jsonb);
    v_mode := coalesce(nullif(v_plan->>'calcMode', ''), 'amount');
    if v_mode = 'custom' then v_plan := v_plan || jsonb_build_object('rows', public.payment_template_rows_norm(v_plan->'rows')); end if;
    v_plan := v_plan - 'balancePosition';
    v_prev := public.payment_template_preview(v_plan || jsonb_build_object('templateId', nullif(d->>'id', '')));
    -- rule-policy: technical payment-plan-rows 2026-12-09 owner (PAYMENT-PLAN-ROWS): the server refuses rows that break a rule or do not add up to the tuition.
    if (v_prev->>'rowErrors')::boolean then
      raise exception '%', (select format('Instalment %s: %s', x->>'seq', x->'errors'->>0) from jsonb_array_elements(v_prev->'rows') x
                             where jsonb_array_length(x->'errors') > 0 order by (x->>'seq')::integer limit 1) using errcode = '22023';
    end if;
    if v_prev->>'sumMessage' is not null and jsonb_array_length(v_prev->'rows') > 0 then raise exception '%', v_prev->>'sumMessage' using errcode = '22023'; end if;
    if nullif(d->>'id', '') is not null then
      select * into t from public.payment_plan_templates where id = (d->>'id')::uuid;
      if t.id is not null then v_before := public.payment_template_log_rows(public.payment_template_preview(public.payment_template_def(t))); end if;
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
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
/**
 * The row rules of a student plan's draft save or variation (the browser shows the same on the row): each kept row's amount above 0
 * (a waived instalment is excluded), due dates in the order sent and not before the course start (an unchanged row keeps its date),
 * no invoice date after its due date; a draft adds up to the agreed Letter of Offer tuition. Returns the first problem, or null.
 */
create or replace function public.payment_plan_rows_problem(p_plan uuid, p_rows jsonb, p_draft boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare pl public.student_payment_plans; x jsonb; n integer := 0; v_amt bigint; v_due date; v_issue date; v_prev date; v_sum bigint := 0; cur public.payment_plan_instalments;
  l jsonb; v_loo bigint; v_days integer;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null or jsonb_typeof(p_rows) is distinct from 'array' then return null; end if;
  v_days := coalesce(pl.issue_days_before, public.rule_int('finance.plan_issue_days_before', 15));
  for x in select * from jsonb_array_elements(p_rows) loop
    continue when coalesce((x->>'excluded')::boolean, false);
    n := n + 1;
    begin v_amt := (x->>'amountCents')::bigint; v_due := (x->>'dueDate')::date; v_issue := coalesce(nullif(x->>'issueDate', '')::date, v_due - v_days);
    exception when others then return format('Instalment %s: enter the amount and the dates.', n); end;
    cur := null;
    if nullif(x->>'id', '') is not null then select * into cur from public.payment_plan_instalments where id = (x->>'id')::uuid and plan_id = pl.id; end if;
    -- rule-policy: technical payment-plan-rows 2026-12-09 owner (PAYMENT-PLAN-ROWS): the row rules the server checks on every save.
    if coalesce(v_amt, 0) <= 0 then return format('Instalment %s: enter an amount of more than $0 (to waive it, exclude it).', n); end if;
    if pl.course_start is not null and v_due < pl.course_start and (cur.id is null or cur.due_date <> v_due) then
      return format('Instalment %s is due before the course start (%s).', n, public.payment_day(pl.course_start));
    end if;
    if v_prev is not null and v_due <= v_prev then return format('Instalment %s is due on or before the one above: keep the due dates in order.', n); end if;
    if v_issue > v_due then return format('Instalment %s: the invoice date is after its due date.', n); end if;
    v_prev := v_due; v_sum := v_sum + v_amt;
  end loop;
  if p_draft and n > 0 then
    l := public.payment_loo_tuition(pl.intake_enrolment_id);
    v_loo := nullif(l->>'cents', '')::bigint;
    if coalesce(v_loo, 0) > 0 and v_sum <> v_loo then return public.payment_sum_message(v_sum, v_loo); end if;
  end if;
  return null;
end $$;

/**
 * Recalculate a student plan's rows (not saved: the editor shows them, then saves the draft or proposes the variation).
 * {planId, mode amount | count, amountCents | count}: paid or credited instalments stay as they are; what is left of the total (draft: the
 * agreed Letter of Offer tuition; active: the plan's current total) is spread over the other rows on the library plan's frequency from the
 * course start (monthly when none), the balance last; existing unpaid rows keep their ids in date order (extra ones are left out = excluded).
 */
create or replace function public.payment_plan_recalculate(p_data jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); pl public.student_payment_plans; t public.payment_plan_templates; v_freq text; v_custom integer; v_start date; v_days integer;
  v_target bigint; v_locked_sum bigint := 0; v_locked_dates date[] := '{}'; v_locked jsonb := '[]'::jsonb; v_free uuid[] := '{}'; v_amounts bigint[]; v_mode text := d->>'mode';
  v_count integer; v_amount bigint; v_rows jsonb := '[]'::jsonb; k integer := 0; j integer; v_due date; r record; v_round text := coalesce(nullif(public.rule_text('finance.plan_round_to', 'dollars'), ''), 'dollars');
begin
  if not public.finance_staff() then raise exception 'Payments are managed by finance staff.' using errcode = '42501'; end if;
  select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid;
  if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  if pl.status not in ('draft', 'active', 'on_hold') then raise exception 'Only a draft or an active plan is recalculated.' using errcode = '22023'; end if;
  select * into t from public.payment_plan_templates where id = pl.template_id;
  v_freq := coalesce(t.frequency, 'monthly'); v_custom := t.custom_days;
  v_start := coalesce(pl.course_start, pl.commencement_date, public.course_intake_today());
  v_days := coalesce(pl.issue_days_before, public.rule_int('finance.plan_issue_days_before', 15));
  for r in select i.id, i.amount_cents, i.due_date, i.issue_date, (coalesce(v.paid_cents, 0) > 0 or coalesce(v.credited_cents, 0) > 0 or i.stage = 'paid') as locked
             from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id
            where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled' order by i.due_date, i.seq loop
    if r.locked then
      v_locked_sum := v_locked_sum + r.amount_cents; v_locked_dates := v_locked_dates || r.due_date;
      v_locked := v_locked || jsonb_build_object('id', r.id, 'amountCents', r.amount_cents, 'dueDate', r.due_date, 'issueDate', r.issue_date, 'locked', true);
    else v_free := v_free || r.id; end if;
  end loop;
  v_target := case when pl.status = 'draft' then coalesce(nullif((public.payment_loo_tuition(pl.intake_enrolment_id)->>'cents')::bigint, 0), pl.template_total_cents, pl.total_cents)
                   else (select coalesce(sum(i.amount_cents), 0) from public.payment_plan_instalments i where i.plan_id = pl.id and i.kind = 'tuition'
                           and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled') end;
  if coalesce(v_target, 0) - v_locked_sum <= 0 then raise exception 'Nothing is left to spread: the paid instalments cover the total.' using errcode = '22023'; end if;
  if v_mode = 'amount' then
    begin v_amount := (d->>'amountCents')::bigint; exception when others then v_amount := null; end;
    if coalesce(v_amount, 0) <= 0 then raise exception 'Enter the instalment amount (a positive amount).' using errcode = '22023'; end if;
    v_amounts := public.payment_split_amounts(v_target - v_locked_sum, v_amount, 'last');
  elsif v_mode = 'count' then
    begin v_count := (d->>'count')::integer; exception when others then v_count := null; end;
    if coalesce(v_count, 0) - jsonb_array_length(v_locked) < 1 then
      raise exception 'Choose more instalments than the % already paid.', jsonb_array_length(v_locked) using errcode = '22023';
    end if;
    if v_count > 260 then raise exception 'At most 260 instalments.' using errcode = '22023'; end if;
    v_amounts := public.payment_split_count(v_target - v_locked_sum, v_count - jsonb_array_length(v_locked), v_round);
  else raise exception 'Calculate by amount or by number of instalments.' using errcode = '22023';
  end if;
  if cardinality(v_amounts) > 260 then raise exception 'This makes % instalments: raise the amount (at most 260).', cardinality(v_amounts) using errcode = '22023'; end if;
  for j in 1..cardinality(v_amounts) loop
    loop v_due := public.payment_freq_date(v_start, v_freq, v_custom, k); k := k + 1; exit when not (v_due = any (v_locked_dates)); end loop;
    v_rows := v_rows || jsonb_build_object('id', v_free[j], 'amountCents', v_amounts[j], 'dueDate', v_due, 'issueDate', v_due - v_days, 'locked', false);
  end loop;
  return jsonb_build_object('mode', v_mode, 'totalCents', v_target, 'lockedCents', v_locked_sum, 'frequency', v_freq, 'startDate', v_start,
    'roundTo', v_round, 'regularCents', (select a from unnest(v_amounts) a group by a order by count(*) desc, a desc limit 1),
    'count', jsonb_array_length(v_locked) + cardinality(v_amounts),
    'rows', (select jsonb_agg(x order by (x->>'dueDate')::date) from jsonb_array_elements(v_locked || v_rows) x));
end $$;

do $$ begin
  if to_regprocedure('public.student_payment_plan_admin_base(text, jsonb)') is null then
    alter function public.student_payment_plan_admin(text, jsonb) rename to student_payment_plan_admin_base;
  end if;
end $$;
revoke all on function public.student_payment_plan_admin_base(text, jsonb) from public, anon, authenticated;

/**
 * Student › Fees & payments (staff): see student_payment_plan_admin_base for the actions. Added: recalculate {planId, mode, amountCents | count}
 * (rows to show, not saved). save_draft and propose are refused when a row breaks a rule (payment_plan_rows_problem); a draft save that
 * changes the rows is logged with who saved it.
 */
create or replace function public.student_payment_plan_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_problem text; v_before jsonb; v_res jsonb; v_plan uuid := nullif(d->>'planId', '')::uuid;
begin
  if p_action = 'recalculate' then return public.payment_plan_recalculate(d); end if;
  if p_action in ('save_draft', 'propose') then
    if not public.finance_staff() then raise exception 'Payments are managed by finance staff.' using errcode = '42501'; end if;
    v_problem := public.payment_plan_rows_problem(v_plan, d->'rows', p_action = 'save_draft');
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  end if;
  if p_action = 'save_draft' then
    select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
      into v_before from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null;
  end if;
  v_res := public.student_payment_plan_admin_base(p_action, d);
  if p_action = 'save_draft' then
    perform public.payment_plan_log(v_plan, null, 'draft_rows_saved', null, jsonb_build_object('before', v_before,
      'after', (select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
                from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null)));
  end if;
  return v_res;
end $$;

revoke all on function public.payment_split_count(bigint, integer, text), public.payment_sum_message(bigint, bigint), public.payment_template_rows_norm(jsonb),
  public.payment_template_log_rows(jsonb), public.payment_plan_rows_problem(uuid, jsonb, boolean), public.payment_plan_recalculate(jsonb) from public, anon;
revoke all on function public.payment_plan_rows_problem(uuid, jsonb, boolean), public.payment_plan_recalculate(jsonb) from authenticated;
revoke all on function public.payment_library_admin(text, jsonb), public.student_payment_plan_admin(text, jsonb) from public, anon;
grant execute on function public.payment_library_admin(text, jsonb), public.student_payment_plan_admin(text, jsonb) to authenticated;

commit;
