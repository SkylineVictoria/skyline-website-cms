-- COMPLIANCE-MODULE section 6 (owner 2026-12-23): Compliance › Validation plan.
-- One row per course on scope (not archived): its risk (Low / Medium / High, with the reasons), last validation, planned date,
-- validators and state. The validation register itself stays public.assessment_validations (VALIDATION-AND-CURRENCY, Standard 1.5);
-- this file adds the plan around it:
--   * risk worked out from what Skyline holds, over the last compliance.validation_lookback_months months: complaints about the
--     course (not those found not upheld or withdrawn), the not-yet-competent share of final unit results (at or above
--     compliance.validation_nyc_percent), a new course or a first cohort that has not finished, a trainer who joined or changed, and
--     open improvements from an audit finding about the course. No reason = Low, one reason = Medium, two or more or any audit
--     finding = High. An Admin or RTO Manager can set another level with a reason (kept in the history);
--   * next validation due = last validation + compliance.validation_years_high / _medium / _low years (1 / 3 / 5); never validated =
--     due from the day the course came into Skyline (its training.gov.au import), else 1 July 2025;
--   * the plan: planned date, units and sample, validators. A staff validator must not deliver the course (a confirmed course
--     trainer, a batch's trainer or a unit's trainer: Standard 1.5(2)(f)); an outside validator is added by name;
--   * recording a validation (the existing form, which keeps its own rules) closes the plan item: planned date, sample and validators
--     are cleared and the history says "Validation recorded";
--   * the calendar and the pack use the risk-based due date (skyline_private.compliance_validation_rows, defined in 20261223420000 as
--     every 5 years), and the compliance check counts the overdue courses;
--   * improvements from an audit finding can name the course they are about (governance_items.course_id).
-- Access: an Admin or RTO Manager changes the plan, the CEO reads, Switch view never changes anything. RTO Managers can now record a
-- validation too (Admins could already). Nothing is deleted. AVETMISS impact: none (no NAT table or column).
-- rules-register: COMPLIANCE-MODULE

-- ------------------------------------------------------------------------------------------------ settings (registered rules)
do $$ begin
  -- rule-policy: business compliance-validation-years 2026-12-23 owner (COMPLIANCE-MODULE): how often a course is validated for each risk level (owner: High 1 year, Medium 3, Low 5).
  perform public.business_rule_add_setting('compliance.validation_years_high', 'Validate a high-risk course every (years)', 'Other', 'global', 'compliance', 'number',
    '1'::jsonb, '{"min": 1, "max": 5}'::jsonb,
    'A course whose validation risk is High is validated again this many years after its last validation (default 1).');
  perform public.business_rule_add_setting('compliance.validation_years_medium', 'Validate a medium-risk course every (years)', 'Other', 'global', 'compliance', 'number',
    '3'::jsonb, '{"min": 1, "max": 5}'::jsonb,
    'A course whose validation risk is Medium is validated again this many years after its last validation (default 3).');
  perform public.business_rule_add_setting('compliance.validation_years_low', 'Validate a low-risk course every (years)', 'Other', 'global', 'compliance', 'number',
    '5'::jsonb, '{"min": 1, "max": 5}'::jsonb,
    'A course whose validation risk is Low is validated again this many years after its last validation (default 5, the most the Standards allow).');
  -- rule-policy: business compliance-validation-nyc 2026-12-23 owner (COMPLIANCE-MODULE): the not-yet-competent share that makes a course a validation risk (default to be confirmed by SLIT).
  perform public.business_rule_add_setting('compliance.validation_nyc_percent', 'Not yet competent share that raises validation risk (%)', 'Other', 'global', 'compliance', 'number',
    '20'::jsonb, '{"min": 1, "max": 100}'::jsonb,
    'When at least this share of a course''s final unit results in the look-back period are Not Yet Competent, its validation risk goes up (default 20, for SLIT to confirm).');
  -- rule-policy: business compliance-validation-lookback 2026-12-23 owner (COMPLIANCE-MODULE): how far back complaints, results and trainer changes count towards validation risk.
  perform public.business_rule_add_setting('compliance.validation_lookback_months', 'Months that count towards validation risk', 'Other', 'global', 'compliance', 'number',
    '12'::jsonb, '{"min": 3, "max": 60}'::jsonb,
    'Complaints, unit results and trainer changes in this many months before today count towards a course''s validation risk (default 12).');
end $$;

create or replace function skyline_private.compliance_num(p_id text, p_default int) returns int
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  begin v := public.rule_value(p_id, null); exception when others then v := null; end;
  return coalesce((v #>> '{}')::int, p_default);
exception when others then return p_default;
end $$;
revoke all on function skyline_private.compliance_num(text, int) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ audit findings name their course
alter table public.governance_items add column if not exists course_id text references public.cms_courses(id) on delete restrict;
alter table public.governance_items drop constraint if exists governance_items_course_audit;
-- rule-policy: technical compliance-validation-plan 2026-12-23 owner (COMPLIANCE-MODULE): only an improvement from an audit finding names a course; no configurable value.
alter table public.governance_items add constraint governance_items_course_audit check (course_id is null or (kind = 'improvement' and from_kind = 'audit'));
create index if not exists governance_items_course on public.governance_items(course_id) where course_id is not null;

create or replace function public.compliance_gov_save(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_kind text := p->>'kind';
begin
  perform skyline_private.compliance_register_guard();
  if v_kind not in ('risk', 'improvement', 'conflict_of_interest') then raise exception 'Choose a register.' using errcode = '22023'; end if;
  if (p->>'followUpOf') is not null then raise exception 'A follow-up comes from the "did it work?" check.' using errcode = '22023'; end if;
  if nullif(p->>'courseId', '') is not null and not exists (select 1 from public.cms_courses c where c.id = p->>'courseId' and public.tenant_scope(c.tenant_id)) then
    raise exception 'Choose a course on scope.' using errcode = '22023';
  end if;
  insert into public.governance_items(kind, title, details, raised_on, owner_name, likelihood, consequence, affects, controls, review_due_on,
    person_name, nothing_to_declare, source, due_on, action, from_kind, from_ref, course_id)
  values (v_kind, btrim(p->>'title'), nullif(btrim(coalesce(p->>'details', '')), ''), coalesce((p->>'raisedOn')::date, (now() at time zone 'Australia/Melbourne')::date),
    nullif(btrim(coalesce(p->>'ownerName', '')), ''),
    case when v_kind = 'risk' then (p->>'likelihood')::smallint end, case when v_kind = 'risk' then (p->>'consequence')::smallint end,
    case when v_kind = 'risk' then p->>'affects' end, case when v_kind = 'risk' then nullif(btrim(coalesce(p->>'controls', '')), '') end,
    case when v_kind = 'risk' then (p->>'reviewDueOn')::date end,
    case when v_kind = 'conflict_of_interest' then nullif(btrim(coalesce(p->>'personName', '')), '') end,
    v_kind = 'conflict_of_interest' and coalesce((p->>'nothingToDeclare')::boolean, false),
    case when v_kind = 'improvement' then p->>'source' end, case when v_kind = 'improvement' then (p->>'dueOn')::date end,
    nullif(btrim(coalesce(p->>'action', '')), ''),
    case when v_kind = 'improvement' then nullif(p->>'fromKind', '') end, case when v_kind = 'improvement' then left(nullif(p->>'fromRef', ''), 120) end,
    case when v_kind = 'improvement' and p->>'fromKind' = 'audit' then nullif(p->>'courseId', '') end)
  returning id into v_id;
  return v_id;
end $$;

-- ------------------------------------------------------------------------------------------------ the plan
create table if not exists public.compliance_validation_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  course_id text not null unique references public.cms_courses(id) on delete restrict,
  risk_override text check (risk_override in ('low', 'medium', 'high')),
  override_reason text check (override_reason is null or char_length(btrim(override_reason)) between 10 and 1000),
  override_by uuid, override_at timestamptz,
  planned_on date,
  units_sample text check (units_sample is null or char_length(units_sample) <= 2000),
  -- [{ "staffId": uuid, "name": text } | { "external": true, "name": text }]
  validators jsonb not null default '[]'::jsonb check (jsonb_typeof(validators) = 'array' and jsonb_array_length(validators) <= 10),
  last_validation_id uuid references public.assessment_validations(id),
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid,
  constraint compliance_validation_plans_override check ((risk_override is null) = (override_reason is null))
);
comment on table public.compliance_validation_plans is 'COMPLIANCE-MODULE section 6: the validation plan of each course (risk override with its reason, planned date, sample, validators). Never deleted.';
alter table public.compliance_validation_plans enable row level security;
revoke all on table public.compliance_validation_plans from public, anon, authenticated;
grant select on table public.compliance_validation_plans to authenticated;
drop policy if exists compliance_validation_plans_read on public.compliance_validation_plans;
create policy compliance_validation_plans_read on public.compliance_validation_plans for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));
drop trigger if exists compliance_validation_plans_keep on public.compliance_validation_plans;
create trigger compliance_validation_plans_keep before delete on public.compliance_validation_plans for each row execute function skyline_private.compliance_register_keep();
select public.admin_view_attach('public.compliance_validation_plans');

-- History: the register history table gains the validation plan.
alter table public.compliance_register_events drop constraint if exists compliance_register_events_register_check;
alter table public.compliance_register_events add constraint compliance_register_events_register_check
  check (register in ('governance', 'case', 'wellbeing', 'third_party', 'validation'));

create or replace function skyline_private.compliance_validation_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_action text; v_fields text[]; o jsonb; n jsonb := to_jsonb(new);
begin
  if tg_op = 'INSERT' then
    v_action := case when new.last_validation_id is not null then 'Validation recorded' when new.risk_override is not null then 'Risk set' else 'Planned' end;
  else
    o := to_jsonb(old);
    select array_agg(k order by k) into v_fields from jsonb_object_keys(n) k
     where k not in ('updated_at', 'updated_by', 'override_by', 'override_at') and o->k is distinct from n->k;
    if v_fields is null then return new; end if;
    v_action := case
      when new.last_validation_id is distinct from old.last_validation_id then 'Validation recorded'
      when new.risk_override is distinct from old.risk_override then case when new.risk_override is null then 'Risk worked out again' else 'Risk set' end
      when new.validators is distinct from old.validators then case when jsonb_array_length(new.validators) > jsonb_array_length(old.validators) then 'Validator assigned' else 'Validator removed' end
      when new.planned_on is distinct from old.planned_on or new.units_sample is distinct from old.units_sample then 'Planned'
      else 'Changed' end;
  end if;
  insert into public.compliance_register_events(tenant_id, register, record_id, action, fields, by_user, by_name)
  values (new.tenant_id, 'validation', new.id, v_action, v_fields, auth.uid(),
    coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline'));
  return new;
end $$;
revoke all on function skyline_private.compliance_validation_log() from public, anon, authenticated;
drop trigger if exists compliance_validation_plans_history on public.compliance_validation_plans;
create trigger compliance_validation_plans_history after insert or update on public.compliance_validation_plans for each row execute function skyline_private.compliance_validation_log();

-- People who deliver a course (Standard 1.5(2)(f)): a confirmed course trainer, a batch's trainer or a unit's trainer of the course.
create or replace function skyline_private.compliance_course_deliverers(p_course text) returns table(staff_id uuid)
language sql stable security definer set search_path = public as $$
  select t.staff_id from public.course_trainers t where t.course_id = p_course and t.status = 'confirmed'
  union select b.default_trainer_id from public.intake_batches b where b.course_id = p_course and b.default_trainer_id is not null
  union select u.trainer_id from public.intake_batch_units u where u.course_id = p_course and u.trainer_id is not null;
$$;
revoke all on function skyline_private.compliance_course_deliverers(text) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ risk and due date
-- rule-policy: technical compliance-validation-plan 2026-12-23 owner (COMPLIANCE-MODULE): validation risk = Low with no reason, Medium with one, High with two or more or any open audit finding; no configurable value.
create or replace function skyline_private.compliance_validation_risk(p_course text, p_today date)
returns table(risk text, reasons jsonb)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_from date := p_today - make_interval(months => skyline_private.compliance_num('compliance.validation_lookback_months', 12))::interval;
  v_pct int := skyline_private.compliance_num('compliance.validation_nyc_percent', 20);
  v_r jsonb := '[]'::jsonb; n int; t int; v_audit boolean := false;
begin
  select count(*) into n from public.compliance_cases cc join public.intake_enrolments e on e.id = cc.enrolment_id
   where cc.kind = 'complaint' and e.course_id = p_course and cc.opened_on >= v_from and coalesce(cc.outcome, '') not in ('not_upheld', 'withdrawn');
  if n > 0 then v_r := v_r || jsonb_build_object('kind', 'complaints', 'text', n || case when n = 1 then ' complaint' else ' complaints' end || ' about this course since ' || to_char(v_from, 'FMDD Mon YYYY')); end if;

  select count(*) filter (where su.outcome_code = '30'), count(*) into n, t from public.student_units su join public.intake_enrolments e on e.id = su.enrolment_id
   where e.course_id = p_course and su.outcome_code in ('20', '30') and (su.outcome_recorded_at at time zone 'Australia/Melbourne')::date >= v_from;
  if t > 0 and n * 100 >= v_pct * t then
    v_r := v_r || jsonb_build_object('kind', 'nyc', 'text', round(n * 100.0 / t) || '% of final unit results were Not Yet Competent (' || n || ' of ' || t || ') since ' || to_char(v_from, 'FMDD Mon YYYY'));
  end if;

  if not exists (select 1 from public.intake_enrolments e where e.course_id = p_course and e.status = 'completed') then
    v_r := v_r || jsonb_build_object('kind', 'new', 'text', case when exists (select 1 from public.intake_enrolments e where e.course_id = p_course)
      then 'First cohort: no student has finished this course yet' else 'New course: no students yet' end);
  end if;

  select count(*) into n from public.course_trainers ct where ct.course_id = p_course and ct.status = 'confirmed' and (ct.updated_at at time zone 'Australia/Melbourne')::date >= v_from;
  if n > 0 then v_r := v_r || jsonb_build_object('kind', 'trainer', 'text', case when n = 1 then 'A trainer joined or changed' else n || ' trainers joined or changed' end || ' since ' || to_char(v_from, 'FMDD Mon YYYY')); end if;

  select count(*) into n from public.governance_items g where g.course_id = p_course and g.kind = 'improvement' and g.from_kind = 'audit' and g.status = 'open';
  if n > 0 then v_audit := true; v_r := v_r || jsonb_build_object('kind', 'audit', 'text', n || case when n = 1 then ' open audit finding' else ' open audit findings' end || ' about this course'); end if;

  risk := case when v_audit or jsonb_array_length(v_r) >= 2 then 'high' when jsonb_array_length(v_r) = 1 then 'medium' else 'low' end;
  reasons := v_r;
  return next;
end $$;
revoke all on function skyline_private.compliance_validation_risk(text, date) from public, anon, authenticated;

-- Replaces the 5-yearly version of 20261223420000 (the calendar and the pack read it): the risk-based due date and the planned day.
create or replace function skyline_private.compliance_validation_rows()
returns table(course_id text, code text, name text, last date, risk text, due date, planned_on date)
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Australia/Melbourne')::date as today)
  select c.id, c.code, c.name, lv.last, coalesce(p.risk_override, r.risk),
    coalesce((lv.last + make_interval(years => skyline_private.compliance_num('compliance.validation_years_' || coalesce(p.risk_override, r.risk),
      case coalesce(p.risk_override, r.risk) when 'high' then 1 when 'medium' then 3 else 5 end)))::date, c.tga_imported_at::date, date '2025-07-01'),
    p.planned_on
  from t, public.cms_courses c
  left join public.compliance_validation_plans p on p.course_id = c.id
  left join lateral (select max(v.validated_on) as last from public.assessment_validations v where v.course_id = c.id) lv on true
  left join lateral skyline_private.compliance_validation_risk(c.id, (select today from t)) r on true
  where c.archived_at is null and public.tenant_scope(c.tenant_id);
$$;
revoke all on function skyline_private.compliance_validation_rows() from public, anon, authenticated;

-- The Validation plan list: one row per course on scope.
create or replace function public.compliance_validation_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_soon int := skyline_private.compliance_num('compliance.due_soon_days', 30);
begin
  if not public.compliance_can_read() then raise exception 'Only Admins, RTO Managers and the CEO see the validation plan.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x->>'code') from (
    select jsonb_build_object('courseId', c.id, 'code', c.code, 'name', c.name, 'planId', p.id,
      'riskAuto', r.risk, 'risk', coalesce(p.risk_override, r.risk), 'reasons', r.reasons, 'override', p.risk_override, 'overrideReason', p.override_reason,
      'last', vr.last, 'due', vr.due, 'plannedOn', p.planned_on, 'unitsSample', p.units_sample, 'validators', coalesce(p.validators, '[]'::jsonb),
      'years', skyline_private.compliance_num('compliance.validation_years_' || vr.risk, case vr.risk when 'high' then 1 when 'medium' then 3 else 5 end),
      -- rule-policy: technical compliance-validation-plan 2026-12-23 owner (COMPLIANCE-MODULE): overdue past the due date, then planned, then due soon within compliance.due_soon_days; no other value.
      'state', case when vr.due < v_today then 'overdue' when p.planned_on is not null then 'planned' when vr.due <= v_today + v_soon then 'due_soon' else 'ok' end,
      'validations', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'on', a.validated_on, 'reason', a.reason, 'components', a.components, 'sample', a.sample_size,
          'validators', a.validators, 'outcome', a.outcome, 'changes', a.changes, 'independentValidator', a.independent_validator) order by a.validated_on desc, a.created_at desc)
        from public.assessment_validations a where a.course_id = c.id), '[]'::jsonb)) as x
    from public.cms_courses c
    join skyline_private.compliance_validation_rows() vr on vr.course_id = c.id
    left join public.compliance_validation_plans p on p.course_id = c.id
    left join lateral skyline_private.compliance_validation_risk(c.id, v_today) r on true) q), '[]'::jsonb);
end $$;

create or replace function skyline_private.compliance_validation_plan_row(p_course text) returns public.compliance_validation_plans
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_validation_plans;
begin
  if not exists (select 1 from public.cms_courses c where c.id = p_course and c.archived_at is null and public.tenant_scope(c.tenant_id)) then
    raise exception 'Choose a course on scope.' using errcode = 'P0002';
  end if;
  select * into v from public.compliance_validation_plans where course_id = p_course for update;
  if not found then
    insert into public.compliance_validation_plans(course_id, created_by) values (p_course, auth.uid()) on conflict (course_id) do nothing;
    select * into v from public.compliance_validation_plans where course_id = p_course for update;
  end if;
  return v;
end $$;
revoke all on function skyline_private.compliance_validation_plan_row(text) from public, anon, authenticated;

-- Set another risk level, with a reason (null risk = go back to the worked-out level).
create or replace function public.compliance_validation_override(p_course text, p_risk text, p_reason text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_validation_plans;
begin
  perform skyline_private.compliance_register_guard();
  if p_risk is not null and p_risk not in ('low', 'medium', 'high') then raise exception 'Choose Low, Medium or High.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-validation-plan 2026-12-23 owner (COMPLIANCE-MODULE): a changed risk level needs a reason, kept in the history; no configurable value.
  if p_risk is not null and char_length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Write why the risk is different (at least 10 characters).' using errcode = '22023'; end if;
  v := skyline_private.compliance_validation_plan_row(p_course);
  update public.compliance_validation_plans set risk_override = p_risk, override_reason = case when p_risk is null then null else btrim(p_reason) end,
    override_by = auth.uid(), override_at = now(), updated_by = auth.uid(), updated_at = now() where id = v.id;
end $$;

-- Plan the next validation: date (not in the past) and the units and sample.
create or replace function public.compliance_validation_plan(p_course text, p_planned_on date, p_units_sample text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_validation_plans;
begin
  perform skyline_private.compliance_register_guard();
  if p_planned_on is null then raise exception 'Choose the planned date.' using errcode = '22023'; end if;
  if p_planned_on < (now() at time zone 'Australia/Melbourne')::date then raise exception 'The planned date cannot be in the past.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_units_sample, ''))) < 3 then raise exception 'Write which units and how many assessments will be checked.' using errcode = '22023'; end if;
  v := skyline_private.compliance_validation_plan_row(p_course);
  update public.compliance_validation_plans set planned_on = p_planned_on, units_sample = left(btrim(p_units_sample), 2000), updated_by = auth.uid(), updated_at = now() where id = v.id;
end $$;

-- Staff who can be assigned: active HR profiles; those who deliver the course are shown with the reason they cannot validate it.
create or replace function public.compliance_validation_staff(p_course text) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
begin
  if not public.compliance_can_read() then raise exception 'Only Admins, RTO Managers and the CEO see the validation plan.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', sp.id, 'name', btrim(concat_ws(' ', sp.first_name, sp.last_name)),
      'delivers', sp.id in (select staff_id from skyline_private.compliance_course_deliverers(p_course))) order by sp.first_name, sp.last_name)
    from hr.staff_profiles sp where sp.status = 'active'), '[]'::jsonb);
end $$;

-- Assign or remove a validator.
create or replace function public.compliance_validation_validator(p_course text, p_action text, p_staff uuid default null, p_external text default null) returns void
language plpgsql volatile security definer set search_path = public, hr, pg_temp as $$
declare v public.compliance_validation_plans; v_name text; v_list jsonb;
begin
  perform skyline_private.compliance_register_guard();
  v := skyline_private.compliance_validation_plan_row(p_course);
  if p_action = 'remove' then
    select coalesce(jsonb_agg(e), '[]'::jsonb) into v_list from jsonb_array_elements(v.validators) e
     where not ((p_staff is not null and e->>'staffId' = p_staff::text) or (p_staff is null and e->>'staffId' is null and lower(e->>'name') = lower(btrim(coalesce(p_external, '')))));
    if v_list = v.validators then raise exception 'That validator is not on the plan.' using errcode = 'P0002'; end if;
  elsif p_action = 'add' then
    if jsonb_array_length(v.validators) >= 10 then raise exception 'A plan has at most 10 validators.' using errcode = '22023'; end if;
    if p_staff is not null then
      select btrim(concat_ws(' ', sp.first_name, sp.last_name)) into v_name from hr.staff_profiles sp where sp.id = p_staff and sp.status = 'active';
      if v_name is null then raise exception 'Choose an active staff member.' using errcode = '22023'; end if;
      -- rule-policy: regulatory compliance-validation-plan 2026-12-23 owner (COMPLIANCE-MODULE): a validator assigned from staff does not deliver the course (Standard 1.5(2)(f), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
      if p_staff in (select staff_id from skyline_private.compliance_course_deliverers(p_course)) then
        raise exception '% delivers this course, so cannot be its independent validator.', v_name using errcode = '23514';
      end if;
      if exists (select 1 from jsonb_array_elements(v.validators) e where e->>'staffId' = p_staff::text) then raise exception '% is already on the plan.', v_name using errcode = '23505'; end if;
      v_list := v.validators || jsonb_build_array(jsonb_build_object('staffId', p_staff, 'name', v_name));
    else
      v_name := btrim(coalesce(p_external, ''));
      if char_length(v_name) not between 3 and 120 then raise exception 'Write the outside validator''s name.' using errcode = '22023'; end if;
      if exists (select 1 from jsonb_array_elements(v.validators) e where e->>'staffId' is null and lower(e->>'name') = lower(v_name)) then raise exception '% is already on the plan.', v_name using errcode = '23505'; end if;
      v_list := v.validators || jsonb_build_array(jsonb_build_object('external', true, 'name', v_name));
    end if;
  else
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  update public.compliance_validation_plans set validators = v_list, updated_by = auth.uid(), updated_at = now() where id = v.id;
end $$;

-- A recorded validation closes the plan item (the plan's date, sample and validators are cleared; the history keeps it).
create or replace function skyline_private.compliance_validation_recorded() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.compliance_validation_plans(tenant_id, course_id, last_validation_id, created_by)
  values (new.tenant_id, new.course_id, new.id, auth.uid())
  on conflict (course_id) do update set last_validation_id = excluded.last_validation_id, planned_on = null, units_sample = null, validators = '[]'::jsonb,
    updated_by = auth.uid(), updated_at = now();
  return new;
end $$;
revoke all on function skyline_private.compliance_validation_recorded() from public, anon, authenticated;
drop trigger if exists assessment_validations_plan on public.assessment_validations;
create trigger assessment_validations_plan after insert on public.assessment_validations for each row execute function skyline_private.compliance_validation_recorded();

-- An RTO Manager records a validation too (Admins could already); never in Switch view.
drop policy if exists assessment_validations_compliance_insert on public.assessment_validations;
-- rule-policy: security compliance-validation-plan 2026-12-23 owner (COMPLIANCE-MODULE): an Admin or RTO Manager records a validation, never the CEO or in Switch view; no configurable value.
create policy assessment_validations_compliance_insert on public.assessment_validations for insert to authenticated
  with check (public.compliance_can_edit() and public.admin_view_current() is null and public.tenant_scope(tenant_id));

-- Summary for the compliance check.
create or replace function public.compliance_validation_summary() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if not public.compliance_can_read() then return null; end if;
  return (select jsonb_build_object('overdue', count(*) filter (where due < v_today), 'courses', count(*), 'high', count(*) filter (where risk = 'high'))
          from skyline_private.compliance_validation_rows());
end $$;

do $$ declare f text; begin
  foreach f in array array['public.compliance_validation_list()', 'public.compliance_validation_override(text, text, text)', 'public.compliance_validation_plan(text, date, text)',
    'public.compliance_validation_staff(text)', 'public.compliance_validation_validator(text, text, uuid, text)', 'public.compliance_validation_summary()', 'public.compliance_gov_save(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
