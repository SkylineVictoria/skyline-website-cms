-- PAYMENT-CHARTS 2/5: chart 02, the payment plan library (owner 2026-12-09).
-- A library plan is a reusable template for one course: the fee comes from the course's tuition lines (an override is allowed with a
-- reason and is shown to the approvers; the course itself is never changed), a fixed instalment amount and a frequency (weekly,
-- fortnightly, monthly, quarterly, half-yearly or every N days); the remainder is a balance instalment placed first or last (9,500 at
-- 1,000 = 9 x 1,000 + 500), never a zero row. The first instalment is due on the course start date, the next ones follow the frequency;
-- each is issued finance.plan_issue_days_before (15) calendar days before its due date (immediately when that day has passed).
-- Validation: sum = tuition, positive amounts, issue not after due. Warnings: a similar plan exists (same course, amount and frequency);
-- the last due date falls after the course end.
-- Statuses: draft -> pending_rto (submitted by an Admin) -> pending_ceo (RTO Manager approved) -> active (CEO approved); returned
-- (back to the Admin with comments, editable, resubmitted as a new round), rejected (final), inactive (deactivated by the CEO, or
-- replaced by a newer approved version). Versions: a change to an active plan is a new draft version of the same lineage; the active one
-- stays in use until the new version is approved. Duplicate makes a new lineage. Unused drafts can be deleted. A student plan is a copy
-- (chart 03): library changes never touch student plans, and a library plan is never locked by a student's use.
-- AVETMISS impact: none.
begin;

alter table public.payment_plan_templates
  add column if not exists status text not null default 'active',
  add column if not exists lineage_id uuid,
  add column if not exists version integer not null default 1,
  add column if not exists previous_id uuid references public.payment_plan_templates(id) on delete set null,
  add column if not exists course_id text,
  add column if not exists fee_cents bigint check (fee_cents is null or fee_cents between 0 and 10000000000),
  add column if not exists fee_override_cents bigint check (fee_override_cents is null or fee_override_cents between 1 and 10000000000),
  add column if not exists fee_override_reason text check (fee_override_reason is null or char_length(fee_override_reason) <= 1000),
  add column if not exists amount_cents bigint check (amount_cents is null or amount_cents between 1 and 10000000000),
  add column if not exists frequency text check (frequency is null or frequency in ('weekly', 'fortnightly', 'monthly', 'quarterly', 'half_yearly', 'custom')),
  add column if not exists custom_days integer check (custom_days is null or custom_days between 1 and 366),
  add column if not exists balance_position text not null default 'last' check (balance_position in ('first', 'last')),
  add column if not exists issue_days_before integer check (issue_days_before is null or issue_days_before between 0 and 120),
  add column if not exists description text check (description is null or char_length(description) <= 2000),
  add column if not exists created_by_name text,
  add column if not exists updated_by_name text,
  add column if not exists submitted_at timestamptz,
  add column if not exists submitted_by_name text,
  add column if not exists approved_at timestamptz,
  add column if not exists deactivated_at timestamptz,
  add column if not exists deactivated_by_name text,
  add column if not exists deactivation_reason text check (deactivation_reason is null or char_length(deactivation_reason) <= 1000);
update public.payment_plan_templates set status = case when active then 'active' else 'inactive' end where status = 'active' and not active;
update public.payment_plan_templates set lineage_id = id where lineage_id is null;
update public.payment_plan_templates set course_id = course_ids[1] where course_id is null and cardinality(course_ids) >= 1;
alter table public.payment_plan_templates alter column lineage_id set default gen_random_uuid();
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_status_check;
alter table public.payment_plan_templates add constraint payment_plan_templates_status_check
  check (status in ('draft', 'pending_rto', 'pending_ceo', 'returned', 'rejected', 'active', 'inactive'));
-- Versions of one plan share its name; the old COURSE-INSTALMENTS shape (schedule / steps) stays valid for the plans made before.
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_name_key;
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_check;
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_instalments_check;
-- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): a weekly plan over a long course can have up to 260 rows; a sanity bound, not a business limit.
alter table public.payment_plan_templates add constraint payment_plan_templates_instalments_check check (instalments between 1 and 260);
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_shape_check;
alter table public.payment_plan_templates add constraint payment_plan_templates_shape_check
  check (frequency is not null or schedule in ('upfront', 'weeks', 'months', 'custom'));
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_custom_check;
alter table public.payment_plan_templates add constraint payment_plan_templates_custom_check check (frequency is distinct from 'custom' or custom_days is not null);
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_override_check;
alter table public.payment_plan_templates add constraint payment_plan_templates_override_check
  check (fee_override_cents is null or char_length(btrim(coalesce(fee_override_reason, ''))) > 0);
create unique index if not exists payment_plan_templates_lineage_version on public.payment_plan_templates(lineage_id, version);
create unique index if not exists payment_plan_templates_one_active on public.payment_plan_templates(lineage_id) where status = 'active';

-- The old boolean follows the status (older readers).
create or replace function public.payment_plan_templates_sync() returns trigger
language plpgsql as $$
begin
  new.active := new.status = 'active';
  if new.course_id is not null then new.course_ids := array[new.course_id]; end if;
  return new;
end $$;
drop trigger if exists payment_plan_templates_sync on public.payment_plan_templates;
create trigger payment_plan_templates_sync before insert or update on public.payment_plan_templates for each row execute function public.payment_plan_templates_sync();

-- ---------------------------------------------------------------------------------------------------------------------------
/** The course's tuition (tuition fee lines with their GST, intake lines when the intake has its own). */
create or replace function public.payment_course_tuition_cents(p_course text, p_intake uuid default null) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)), 0)::bigint
  from public.course_fee_items f
  where f.course_id = p_course and f.item_type = 'tuition' and f.included_in_total
    and f.intake_id is not distinct from (case when p_intake is not null and exists (select 1 from public.course_fee_items g where g.course_id = p_course and g.intake_id = p_intake) then p_intake end);
$$;

/** The k-th due date (k = 0 is the start) of a frequency. Monthly-based ones keep the start's day (29-31 fall back to the month's end). */
create or replace function public.payment_freq_date(p_start date, p_freq text, p_custom integer, p_k integer) returns date
language sql immutable set search_path = public as $$
  select case p_freq
    when 'weekly' then p_start + 7 * p_k
    when 'fortnightly' then p_start + 14 * p_k
    when 'monthly' then public.payment_month_add(p_start, p_k, extract(day from p_start)::integer)
    when 'quarterly' then public.payment_month_add(p_start, 3 * p_k, extract(day from p_start)::integer)
    when 'half_yearly' then public.payment_month_add(p_start, 6 * p_k, extract(day from p_start)::integer)
    when 'custom' then p_start + coalesce(p_custom, 30) * p_k
  end;
$$;

/** Instalment amounts: n x amount and the remainder as a balance row first or last (never a zero row). */
create or replace function public.payment_split_amounts(p_total bigint, p_amount bigint, p_balance text) returns bigint[]
language plpgsql immutable as $$
declare n integer; r bigint; a bigint[];
begin
  if coalesce(p_total, 0) <= 0 or coalesce(p_amount, 0) <= 0 then return '{}'; end if;
  if p_amount >= p_total then return array[p_total]; end if;
  n := (p_total / p_amount)::integer; r := p_total - n * p_amount;
  a := array(select p_amount from generate_series(1, n));
  if r > 0 then a := case when p_balance = 'first' then array[r] || a else a || r end; end if;
  return a;
end $$;

/** The course end for warnings: the given date, else start + the CRICOS duration in weeks. */
create or replace function public.payment_course_end(p_course text, p_start date) returns date
language sql stable security definer set search_path = public as $$
  select case when c.cricos_duration_weeks is not null and p_start is not null then p_start + 7 * c.cricos_duration_weeks::integer end
  from public.cms_courses c where c.id = p_course;
$$;

/**
 * A library plan's preview from a definition (the editor's live preview, and the stored plan): rows with amount, issue and due date
 * from a start date, the errors that block saving or submitting, and the warnings shown to the approvers.
 * def: courseId, amountCents, frequency, customDays, balancePosition, issueDaysBefore, feeOverrideCents, feeOverrideReason, name,
 * templateId (itself, left out of the similar-plan warning), lineageId.
 */
create or replace function public.payment_template_preview(p_def jsonb, p_start date default null, p_end date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d jsonb := coalesce(p_def, '{}'::jsonb); v_course text := nullif(d->>'courseId', ''); c public.cms_courses; v_fee bigint; v_total bigint; v_amount bigint;
  v_freq text := nullif(d->>'frequency', ''); v_custom integer; v_issue integer; v_amounts bigint[]; v_start date; v_end date; v_rows jsonb := '[]'::jsonb;
  v_errors jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb; k integer; v_due date; v_override bigint; v_sum bigint := 0; v_similar text;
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
  begin v_amount := nullif(d->>'amountCents', '')::bigint; exception when others then v_amount := null; end;
  if coalesce(v_amount, 0) <= 0 then v_errors := v_errors || to_jsonb('Enter the instalment amount (a positive amount).'::text); end if;
  if v_freq is null or v_freq not in ('weekly', 'fortnightly', 'monthly', 'quarterly', 'half_yearly', 'custom') then
    v_errors := v_errors || to_jsonb('Choose the frequency.'::text); v_freq := null;
  end if;
  begin v_custom := nullif(d->>'customDays', '')::integer; exception when others then v_custom := null; end;
  if v_freq = 'custom' and (v_custom is null or v_custom not between 1 and 366) then v_errors := v_errors || to_jsonb('Enter the days between instalments (1 to 366).'::text); end if;
  begin v_issue := coalesce(nullif(d->>'issueDaysBefore', '')::integer, public.rule_int('finance.plan_issue_days_before', 15)); exception when others then v_issue := -1; end;
  if v_issue < 0 or v_issue > 120 then v_errors := v_errors || to_jsonb('Issue days before the due date: 0 to 120 (an invoice is never issued after its due date).'::text); v_issue := 0; end if;
  if coalesce(d->>'balancePosition', 'last') not in ('first', 'last') then v_errors := v_errors || to_jsonb('Put the balance instalment first or last.'::text); end if;
  v_start := coalesce(p_start, (select min(i.start_date) from public.course_intakes i where i.course_id = v_course and i.start_date >= public.course_intake_today()
                                  and i.archived_at is null), public.course_intake_today());
  v_end := coalesce(p_end, public.payment_course_end(v_course, v_start));
  if v_total > 0 and v_amount > 0 and v_freq is not null then
    v_amounts := public.payment_split_amounts(v_total, v_amount, coalesce(d->>'balancePosition', 'last'));
    if cardinality(v_amounts) > 260 then v_errors := v_errors || to_jsonb(format('This makes %s instalments: raise the amount (at most 260).', cardinality(v_amounts))); v_amounts := v_amounts[1:260]; end if;
    for k in 1..cardinality(v_amounts) loop
      v_due := public.payment_freq_date(v_start, v_freq, v_custom, k - 1);
      v_sum := v_sum + v_amounts[k];
      v_rows := v_rows || jsonb_build_object('seq', k, 'amountCents', v_amounts[k], 'dueDate', v_due, 'issueDate', v_due - v_issue,
        'balance', cardinality(v_amounts) > 1 and v_amounts[k] <> v_amount);
    end loop;
    if v_sum <> v_total then v_errors := v_errors || to_jsonb('The instalments do not add up to the tuition.'::text); end if;
    if v_end is not null and v_due > v_end then
      v_warn := v_warn || to_jsonb(format('The last instalment (%s) is due after the course end (%s).', public.payment_day(v_due), public.payment_day(v_end)));
    end if;
  end if;
  select t.name into v_similar from public.payment_plan_templates t
   where t.course_id = v_course and t.amount_cents = v_amount and t.frequency = v_freq and t.status in ('active', 'pending_rto', 'pending_ceo')
     and t.lineage_id is distinct from nullif(d->>'lineageId', '')::uuid and t.id is distinct from nullif(d->>'templateId', '')::uuid
   order by t.status = 'active' desc limit 1;
  if v_similar is not null then v_warn := v_warn || to_jsonb(format('A similar plan exists for this course: "%s" (same amount and frequency).', v_similar)); end if;
  if v_override is not null then
    v_warn := v_warn || to_jsonb(format('Fee override: %s instead of the course tuition %s. Reason: %s', public.payment_money(v_override), public.payment_money(coalesce(v_fee, 0)),
      btrim(coalesce(d->>'feeOverrideReason', ''))));
  end if;
  return jsonb_build_object('courseFeeCents', v_fee, 'totalCents', v_total, 'startDate', v_start, 'courseEndDate', v_end, 'rows', v_rows,
    'instalments', jsonb_array_length(v_rows), 'errors', v_errors, 'warnings', v_warn);
end $$;

create or replace function public.payment_template_def(t public.payment_plan_templates) returns jsonb
language sql stable as $$
  select jsonb_build_object('templateId', t.id, 'lineageId', t.lineage_id, 'name', t.name, 'courseId', t.course_id, 'amountCents', t.amount_cents, 'frequency', t.frequency,
    'customDays', t.custom_days, 'balancePosition', t.balance_position, 'issueDaysBefore', t.issue_days_before, 'feeOverrideCents', t.fee_override_cents,
    'feeOverrideReason', t.fee_override_reason, 'description', t.description);
$$;

create or replace function public.payment_template_json(p_id uuid, p_full boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'lineageId', t.lineage_id, 'version', t.version, 'previousId', t.previous_id, 'name', t.name, 'status', t.status,
    'courseId', t.course_id, 'courseCode', c.code, 'courseTitle', c.name, 'feeCents', t.fee_cents, 'feeOverrideCents', t.fee_override_cents,
    'feeOverrideReason', t.fee_override_reason, 'totalCents', coalesce(t.fee_override_cents, t.fee_cents), 'amountCents', t.amount_cents, 'frequency', t.frequency,
    'customDays', t.custom_days, 'balancePosition', t.balance_position, 'issueDaysBefore', t.issue_days_before, 'description', t.description, 'instalments', t.instalments,
    'legacy', t.frequency is null, 'createdAt', t.created_at, 'createdBy', t.created_by_name, 'updatedAt', t.updated_at, 'updatedBy', t.updated_by_name,
    'submittedAt', t.submitted_at, 'submittedBy', t.submitted_by_name, 'approvedAt', t.approved_at, 'deactivatedAt', t.deactivated_at,
    'deactivatedBy', t.deactivated_by_name, 'deactivationReason', t.deactivation_reason,
    'studentPlans', (select count(*) from public.student_payment_plans p where p.template_id in (select x.id from public.payment_plan_templates x where x.lineage_id = t.lineage_id)),
    'versionStudentPlans', (select count(*) from public.student_payment_plans p where p.template_id = t.id),
    'newerDraft', (select x.id from public.payment_plan_templates x where x.lineage_id = t.lineage_id and x.version > t.version and x.status in ('draft', 'returned', 'pending_rto', 'pending_ceo') limit 1))
  || case when p_full then jsonb_build_object('preview', public.payment_template_preview(public.payment_template_def(t)), 'approvals', public.finance_approval_json('plan_template', t.id),
       'versions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'version', x.version, 'status', x.status, 'approvedAt', x.approved_at) order by x.version desc)
          from public.payment_plan_templates x where x.lineage_id = t.lineage_id), '[]'::jsonb)) else '{}'::jsonb end
  from public.payment_plan_templates t left join public.cms_courses c on c.id = t.course_id where t.id = p_id;
$$;

/** Approval outcomes for a library plan (finance_approval_decide). */
create or replace function public.finance_decided_plan_template(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.payment_plan_templates;
begin
  select * into t from public.payment_plan_templates where id = p_id for update;
  if t.id is null then return; end if;
  if p_outcome = 'step_approved' then
    update public.payment_plan_templates set status = 'pending_ceo', updated_at = now() where id = t.id;
  elsif p_outcome = 'approved' then
    -- The version it replaces stops being offered; student plans made from it keep their own copy.
    update public.payment_plan_templates set status = 'inactive', deactivated_at = now(), deactivated_by_name = 'Replaced by version ' || t.version,
      deactivation_reason = 'A newer version was approved.', updated_at = now()
     where lineage_id = t.lineage_id and id <> t.id and status = 'active';
    update public.payment_plan_templates set status = 'active', approved_at = now(), updated_at = now() where id = t.id;
  elsif p_outcome in ('rejected', 'returned') then
    update public.payment_plan_templates set status = p_outcome, updated_at = now() where id = t.id;
  end if;
end $$;

/**
 * Finance › Plan library. Reads: every finance role. Writes: Admins draft, save, submit, duplicate, version and delete unused drafts; the
 * CEO deactivates. Approvals go through finance_approval_decide (RTO Manager, then CEO).
 */
create or replace function public.payment_library_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); t public.payment_plan_templates; v_prev jsonb; v_id uuid; v_name text; v_start date; v_end date;
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;

  if p_action = 'list' then
    return jsonb_build_object('roles', public.finance_my_roles(),
      'counts', (select jsonb_build_object('draft', count(*) filter (where status = 'draft'), 'pending', count(*) filter (where status in ('pending_rto', 'pending_ceo')),
          'returned', count(*) filter (where status = 'returned'), 'rejected', count(*) filter (where status = 'rejected'), 'active', count(*) filter (where status = 'active'),
          'inactive', count(*) filter (where status = 'inactive'), 'all', count(*)) from public.payment_plan_templates),
      'plans', coalesce((select jsonb_agg(public.payment_template_json(x.id) order by x.name, x.version desc) from public.payment_plan_templates x
          where (nullif(d->>'status', '') is null or x.status = d->>'status' or (d->>'status' = 'pending' and x.status in ('pending_rto', 'pending_ceo')))
            and (nullif(d->>'courseId', '') is null or x.course_id = d->>'courseId')), '[]'::jsonb),
      'courses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'tuitionCents', public.payment_course_tuition_cents(c.id),
          'durationWeeks', c.cricos_duration_weeks) order by c.code) from public.cms_courses c where coalesce(c.status, '') not in ('archived', 'deleted')), '[]'::jsonb));

  elsif p_action = 'get' then
    if not exists (select 1 from public.payment_plan_templates where id = nullif(d->>'id', '')::uuid) then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    return public.payment_template_json((d->>'id')::uuid, true);

  elsif p_action = 'preview' then
    begin v_start := nullif(d->>'startDate', '')::date; v_end := nullif(d->>'endDate', '')::date;
    exception when others then raise exception 'Enter the dates as dates.' using errcode = '22023'; end;
    return public.payment_template_preview(d->'plan', v_start, v_end);

  elsif p_action = 'save' then
    perform public.finance_require(array['admin'], 'edit library plans');
    v_prev := public.payment_template_preview(d->'plan');
    if char_length(btrim(coalesce(d#>>'{plan,name}', ''))) not between 1 and 120 then raise exception 'Enter the plan name (up to 120 characters).' using errcode = '22023'; end if;
    if nullif(d#>>'{plan,courseId}', '') is null or not exists (select 1 from public.cms_courses where id = d#>>'{plan,courseId}') then
      raise exception 'Choose the course.' using errcode = '22023';
    end if;
    if nullif(d->>'id', '') is null then
      insert into public.payment_plan_templates(name, course_ids, course_id, instalments, schedule, interval_count, status, version, fee_cents, fee_override_cents, fee_override_reason,
        amount_cents, frequency, custom_days, balance_position, issue_days_before, description, created_by, created_by_name, updated_by_name)
      values (btrim(d#>>'{plan,name}'), array[d#>>'{plan,courseId}'], d#>>'{plan,courseId}', greatest(1, least(260, coalesce((v_prev->>'instalments')::integer, 1))), 'months', 1,
        'draft', 1, (v_prev->>'courseFeeCents')::bigint, nullif(d#>>'{plan,feeOverrideCents}', '')::bigint, nullif(btrim(coalesce(d#>>'{plan,feeOverrideReason}', '')), ''),
        nullif(d#>>'{plan,amountCents}', '')::bigint, nullif(d#>>'{plan,frequency}', ''), nullif(d#>>'{plan,customDays}', '')::integer,
        coalesce(nullif(d#>>'{plan,balancePosition}', ''), 'last'), nullif(d#>>'{plan,issueDaysBefore}', '')::integer, nullif(btrim(coalesce(d#>>'{plan,description}', '')), ''),
        auth.uid(), public.payment_staff_name(), public.payment_staff_name())
      returning * into t;
    else
      select * into t from public.payment_plan_templates where id = (d->>'id')::uuid for update;
      if t.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
      if t.status not in ('draft', 'returned') then raise exception 'Only a draft or returned plan can be edited: make a new version of an active plan.' using errcode = '22023'; end if;
      update public.payment_plan_templates set name = btrim(d#>>'{plan,name}'), course_id = d#>>'{plan,courseId}', instalments = greatest(1, least(260, coalesce((v_prev->>'instalments')::integer, 1))),
        fee_cents = (v_prev->>'courseFeeCents')::bigint, fee_override_cents = nullif(d#>>'{plan,feeOverrideCents}', '')::bigint,
        fee_override_reason = nullif(btrim(coalesce(d#>>'{plan,feeOverrideReason}', '')), ''), amount_cents = nullif(d#>>'{plan,amountCents}', '')::bigint,
        frequency = nullif(d#>>'{plan,frequency}', ''), custom_days = nullif(d#>>'{plan,customDays}', '')::integer,
        balance_position = coalesce(nullif(d#>>'{plan,balancePosition}', ''), 'last'), issue_days_before = nullif(d#>>'{plan,issueDaysBefore}', '')::integer,
        description = nullif(btrim(coalesce(d#>>'{plan,description}', '')), ''), updated_by_name = public.payment_staff_name(), updated_at = now()
      where id = t.id returning * into t;
    end if;
    return public.payment_template_json(t.id, true);

  elsif p_action = 'submit' then
    perform public.finance_require(array['admin'], 'submit library plans');
    select * into t from public.payment_plan_templates where id = nullif(d->>'id', '')::uuid for update;
    if t.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if t.status not in ('draft', 'returned') then raise exception 'This plan is already %.', replace(t.status, '_', ' ') using errcode = '22023'; end if;
    -- The course fee is read again at submission (the approvers see the current one).
    update public.payment_plan_templates set fee_cents = public.payment_course_tuition_cents(t.course_id) where id = t.id returning * into t;
    v_prev := public.payment_template_preview(public.payment_template_def(t));
    if jsonb_array_length(v_prev->'errors') > 0 then raise exception '%', v_prev->'errors'->>0 using errcode = '22023'; end if;
    update public.payment_plan_templates set status = 'pending_rto', submitted_at = now(), submitted_by_name = public.payment_staff_name(), updated_at = now() where id = t.id;
    perform public.finance_approval_request('plan_template', t.id, 'approve', array['rto_manager', 'ceo'],
      format('Library plan "%s" v%s: %s, %s x %s%s%s', t.name, t.version, (select code from public.cms_courses where id = t.course_id), (v_prev->>'instalments'),
        public.payment_money(t.amount_cents), replace(t.frequency, '_', '-'), case when jsonb_array_length(v_prev->'warnings') > 0
          then '. Warnings: ' || (select string_agg(x, ' ') from jsonb_array_elements_text(v_prev->'warnings') x) else '' end),
      '/admin/finance/payments?view=library&plan=' || t.id);
    return public.payment_template_json(t.id, true);

  elsif p_action in ('duplicate', 'new_version') then
    perform public.finance_require(array['admin'], 'copy library plans');
    select * into t from public.payment_plan_templates where id = nullif(d->>'id', '')::uuid;
    if t.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if p_action = 'new_version' then
      if t.status <> 'active' then raise exception 'A new version is made from the active plan.' using errcode = '22023'; end if;
      if exists (select 1 from public.payment_plan_templates x where x.lineage_id = t.lineage_id and x.status in ('draft', 'returned', 'pending_rto', 'pending_ceo')) then
        raise exception 'This plan already has a version in progress.' using errcode = '23505';
      end if;
    end if;
    v_name := case when p_action = 'duplicate' then left(coalesce(nullif(btrim(d->>'name'), ''), t.name || ' (copy)'), 120) else t.name end;
    insert into public.payment_plan_templates(name, course_ids, course_id, instalments, schedule, interval_count, status, lineage_id, version, previous_id, fee_cents,
      fee_override_cents, fee_override_reason, amount_cents, frequency, custom_days, balance_position, issue_days_before, description, created_by, created_by_name, updated_by_name)
    values (v_name, t.course_ids, t.course_id, t.instalments, 'months', 1, 'draft',
      case when p_action = 'duplicate' then gen_random_uuid() else t.lineage_id end,
      case when p_action = 'duplicate' then 1 else (select max(x.version) + 1 from public.payment_plan_templates x where x.lineage_id = t.lineage_id) end,
      case when p_action = 'new_version' then t.id end, public.payment_course_tuition_cents(t.course_id), t.fee_override_cents, t.fee_override_reason,
      coalesce(t.amount_cents, 100000), coalesce(t.frequency, 'monthly'), t.custom_days, t.balance_position, t.issue_days_before, t.description,
      auth.uid(), public.payment_staff_name(), public.payment_staff_name())
    returning id into v_id;
    return public.payment_template_json(v_id, true);

  elsif p_action = 'delete' then
    perform public.finance_require(array['admin'], 'delete library plans');
    select * into t from public.payment_plan_templates where id = nullif(d->>'id', '')::uuid for update;
    if t.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if t.status not in ('draft', 'returned') or t.approved_at is not null then raise exception 'Only an unused draft can be deleted.' using errcode = '22023'; end if;
    if exists (select 1 from public.student_payment_plans p where p.template_id = t.id) then raise exception 'A student plan was made from it: it cannot be deleted.' using errcode = '22023'; end if;
    update public.finance_approvals set status = 'cancelled' where subject_type = 'plan_template' and subject_id = t.id and status in ('pending', 'waiting');
    delete from public.payment_plan_templates where id = t.id;
    return jsonb_build_object('deleted', t.id);

  elsif p_action in ('deactivate', 'reactivate') then
    perform public.finance_require(array['ceo'], 'deactivate library plans');
    select * into t from public.payment_plan_templates where id = nullif(d->>'id', '')::uuid for update;
    if t.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if p_action = 'deactivate' then
      if t.status <> 'active' then raise exception 'Only an active plan can be deactivated.' using errcode = '22023'; end if;
      if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason.' using errcode = '22023'; end if;
      update public.payment_plan_templates set status = 'inactive', deactivated_at = now(), deactivated_by_name = public.payment_staff_name() || ' (CEO)',
        deactivation_reason = left(btrim(d->>'reason'), 1000), updated_at = now() where id = t.id;
    else
      if t.status <> 'inactive' or t.approved_at is null then raise exception 'Only an approved plan that was deactivated can be reactivated.' using errcode = '22023'; end if;
      if exists (select 1 from public.payment_plan_templates x where x.lineage_id = t.lineage_id and x.status = 'active') then
        raise exception 'Another version of this plan is active.' using errcode = '23505';
      end if;
      update public.payment_plan_templates set status = 'active', deactivated_at = null, deactivated_by_name = null, deactivation_reason = null, updated_at = now() where id = t.id;
    end if;
    return public.payment_template_json(t.id, true);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

-- The COURSE-INSTALMENTS and PAYMENT-PLANS editors bypass the approvals: the library replaces them (Finance › Payments › Plan library).
revoke execute on function public.course_instalments_admin(text, jsonb) from authenticated;

revoke all on function public.payment_course_tuition_cents(text, uuid), public.payment_template_preview(jsonb, date, date), public.payment_template_json(uuid, boolean),
  public.finance_decided_plan_template(uuid, text, text, text), public.payment_library_admin(text, jsonb), public.payment_course_end(text, date) from public, anon;
revoke all on function public.finance_decided_plan_template(uuid, text, text, text) from authenticated;
grant execute on function public.payment_library_admin(text, jsonb) to authenticated;

commit;
