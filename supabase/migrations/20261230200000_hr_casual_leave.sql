-- HR-CASUAL-LEAVE (owner 2026-12-30): casual staff build up no paid annual or personal leave, and everybody active has a job type.
-- 1. The job type of a person is kept with the day it counts from (hr.employment_type_history, written by a trigger on hr.employment), so a change
--    counts from that day and a period that is unlocked and locked again gives the same leave.
-- 2. hr.accrue_period: annual and personal leave build up only on the hours of the days somebody is not casual. Long service leave as before.
--    Business Rule hrms.casual_no_paid_leave, on by default. Leave that is built up already stays and can be taken; nothing locked is worked out again.
-- 3. Paid annual and personal leave is refused for casual staff without a balance from before; a balance cannot be added for somebody who was always casual.
-- 4. A job type is required when somebody is added as Active or made active. Existing records without one stay as they are (a warning on the screens only).
-- 5. Casual can be chosen again on the record of active staff (hrms.employment_types). There is no Casual offer letter, so it is not in Offer details.
-- Rollback (manual): put back the former bodies of the patched functions, drop the trigger, the table and the new functions.
set local lock_timeout='5s';
set local statement_timeout='60s';

create function pg_temp.casual_patch(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), chr(13), ''); i integer; n integer;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    n := (length(d) - length(replace(d, p_pairs[i][1], ''))) / length(p_pairs[i][1]);
    if n <> 1 then raise exception 'HR-CASUAL-LEAVE: anchor % of % found % times', i, p_fn, n; end if;
    d := replace(d, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute d;
end $$;

-- ---------------------------------------------------------------- the job type, with the day it counts from
create table hr.employment_type_history (
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  from_date date not null,
  employment_type text check (employment_type in ('full_time', 'part_time', 'contract', 'casual')),
  changed_at timestamptz not null default now(), changed_by uuid,
  primary key (profile_id, from_date)
);
comment on table hr.employment_type_history is 'The job type of a person and the day it counts from; -infinity = from the start. Written by the trigger on hr.employment, read when leave is worked out.';
alter table hr.employment_type_history enable row level security;
revoke all on hr.employment_type_history from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.employment_type_history');
insert into hr.employment_type_history(profile_id, from_date, employment_type) select e.profile_id, '-infinity', e.employment_type from hr.employment e where e.employment_type is not null;

create function hr.employment_type_note() returns trigger language plpgsql security definer set search_path = hr, pg_temp as $$
declare v_from date := hr.local_date(now());
begin
  if tg_op = 'UPDATE' and new.employment_type is not distinct from old.employment_type then return new; end if;
  if tg_op = 'INSERT' and new.employment_type is null then return new; end if;
  -- rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE): a change of job type counts from the day it is made; the first one of somebody who has not worked yet counts from the start
  if exists (select 1 from hr.staff_profiles p where p.id = new.profile_id and (p.created_at = now() or p.status not in ('active', 'inactive')))
     and not exists (select 1 from hr.leave_ledger l where l.profile_id = new.profile_id) and not exists (select 1 from hr.time_events t where t.profile_id = new.profile_id) then
    v_from := '-infinity'; delete from hr.employment_type_history h where h.profile_id = new.profile_id;
  end if;
  insert into hr.employment_type_history(profile_id, from_date, employment_type, changed_by) values (new.profile_id, v_from, new.employment_type, auth.uid())
    on conflict (profile_id, from_date) do update set employment_type = excluded.employment_type, changed_at = now(), changed_by = excluded.changed_by;
  return new;
end $$;
revoke all on function hr.employment_type_note() from public, anon, authenticated, service_role;
create trigger employment_type_note after insert or update of employment_type on hr.employment for each row execute function hr.employment_type_note();

select public.business_rule_add_setting('hrms.casual_no_paid_leave', 'Casual staff do not build up paid annual or personal leave', 'HRMS', 'staff_timesheets', 'leave', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'On: when a pay period is locked, somebody whose job type is Casual earns no paid annual or personal leave, and cannot be given any beyond what they still have from before they became casual. Long service leave, family and domestic violence leave and unpaid leave stay as they are. Off: they are treated like everybody else. Periods that are locked already are not worked out again.');

create function hr.casual_rule() returns boolean language sql stable security definer set search_path = hr, pg_temp as $$
  -- rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE, rule hrms.casual_no_paid_leave): no paid annual or personal leave for casual staff, on by default
  select public.rule_bool('hrms.casual_no_paid_leave', true) $$;
revoke all on function hr.casual_rule() from public, anon, authenticated, service_role;

/* Whether somebody is casual on a day. Without a job type nobody is casual: their leave builds up as before. */
create function hr.casual_on(p_profile uuid, p_day date) returns boolean language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce((select h.employment_type = 'casual' from hr.employment_type_history h where h.profile_id = p_profile and h.from_date <= p_day order by h.from_date desc limit 1), false) $$;
revoke all on function hr.casual_on(uuid, date) from public, anon, authenticated, service_role;

/* Casual from the start: they can have no annual or personal leave from before. */
create function hr.casual_always(p_profile uuid) returns boolean language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce((select min(h.from_date) = '-infinity' and bool_and(h.employment_type is not distinct from 'casual') from hr.employment_type_history h where h.profile_id = p_profile), false) $$;
revoke all on function hr.casual_always(uuid) from public, anon, authenticated, service_role;

/* The part of the counted hours of a period that annual and personal leave build up on: the hours of the days somebody was not casual, never more than was counted. */
create function hr.not_casual_hours(p_period uuid, p_profile uuid, p_summary jsonb, p_counted numeric) returns numeric language plpgsql stable security definer set search_path = hr, pg_temp as $$
declare p hr.pay_periods; v_all numeric; v_mine numeric;
begin
  -- rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE, rule hrms.casual_no_paid_leave): annual and personal leave only on the days somebody is not casual
  if not hr.casual_rule() then return p_counted; end if;
  select * into p from hr.pay_periods where id = p_period;
  if not exists (select 1 from generate_series(p.start_date, p.end_date, interval '1 day') d where hr.casual_on(p_profile, d::date)) then return p_counted; end if;
  if p_summary->>'payBasis' = 'salary' then
    -- a salary has no punches: the share of the normal work days, less unpaid time off on them
    select coalesce(sum(q.h), 0), coalesce(sum(q.h) filter (where not hr.casual_on(p_profile, q.day)), 0) into v_all, v_mine from (
      select d.day, greatest(0, d.hours - coalesce((select sum((u->>'hours')::numeric) from jsonb_array_elements(coalesce(p_summary->'leave', '[]') || coalesce(p_summary->'holidays', '[]')) u
        where (u->>'day')::date = d.day and not (u->>'isPaid')::boolean), 0)) h from hr.period_expected_days(p_period, p_profile) d) q;
    return case when v_all > 0 then round(p_counted * v_mine / v_all, 2) else 0 end;
  end if;
  select coalesce(sum(q.h), 0) into v_mine from (
    select (s->>'workDate')::date dd, (s->>'workedMinutes')::numeric / 60 h from jsonb_array_elements(coalesce(p_summary->'shifts', '[]')) s where not (s->>'isOpen')::boolean
    union all select (u->>'day')::date, (u->>'hours')::numeric from jsonb_array_elements(coalesce(p_summary->'leave', '[]') || coalesce(p_summary->'holidays', '[]')) u where (u->>'isPaid')::boolean) q
    where not hr.casual_on(p_profile, q.dd);
  return least(p_counted, round(v_mine, 2));
end $$;
revoke all on function hr.not_casual_hours(uuid, uuid, jsonb, numeric) from public, anon, authenticated, service_role;

/* Why somebody cannot have this paid leave, for casual staff; null when the usual answer fits. */
create function hr.casual_leave_problem(p_profile uuid, p_type uuid, p_day date, p_available numeric) returns text language sql stable security definer set search_path = hr, pg_temp as $$
  select case when t.accrual_method = 'progressive' and hr.casual_rule() and hr.casual_on(p_profile, greatest(p_day, hr.local_date(now()))) then
      case when coalesce(p_available, 0) > 0 then 'Casual staff do not build up paid ' || lower(t.name) || '. Only ' || trim_scale(p_available) || ' hours are left from before.'
        else 'Casual staff have no paid ' || lower(t.name) || '. Choose Unpaid leave.' end end
    from hr.leave_types t where t.id = p_type $$;
revoke all on function hr.casual_leave_problem(uuid, uuid, date, numeric) from public, anon, authenticated, service_role;

select pg_temp.casual_patch('hr.accrue_period(uuid,uuid)', array[
  ['v_hours numeric; v_n integer := 0;', 'v_hours numeric; v_n integer := 0; v_paid numeric; v_on numeric;'],
  [E' if v_counted <= 0 then return 0; end if;\n', E' if v_counted <= 0 then return 0; end if;\n -- HR-CASUAL-LEAVE (owner 2026-12-30): annual and personal leave build up on the days somebody is not casual\n v_paid := hr.not_casual_hours(p_period, p_profile, v_summary, v_counted);\n'],
  [E'  v_hours := case t.accrual_method\n', E'  v_on := case when t.accrual_method = ''progressive'' then v_paid else v_counted end;\n  v_hours := case t.accrual_method\n'],
  ['(v_ft * 52) * v_counted, 2)', '(v_ft * 52) * v_on, 2)'],
  [''' on '' || v_counted || '' ordinary hours''', ''' on '' || v_on || '' ordinary hours''']]);

select pg_temp.casual_patch('hr.leave_request_create(uuid,jsonb,boolean)', array[[
  E' if v_avail is not null and v_hours > v_avail + 0.01 then\n  raise exception ''Not enough % available (% hours left).'', lower(t.name), v_avail using',
  E' if v_avail is not null and v_hours > v_avail + 0.01 then\n  raise exception ''%'', coalesce(hr.casual_leave_problem(p_profile, t.id, v_start, v_avail), format(''Not enough %s available (%s hours left).'', lower(t.name), v_avail)) using']]);
select pg_temp.casual_patch('hr.leave_approve(uuid,text)', array[[
  'then raise exception ''Not enough % available (% hours left).'', lower(t.name), v_avail using',
  'then raise exception ''%'', coalesce(hr.casual_leave_problem(r.profile_id, t.id, r.start_date, v_avail), format(''Not enough %s available (%s hours left).'', lower(t.name), v_avail)) using']]);
select pg_temp.casual_patch('public.hr_admin_leave_adjust(uuid,uuid,numeric,text,text)', array[[
  E' insert into hr.leave_ledger(',
  E' -- rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE, rule hrms.casual_no_paid_leave): somebody who was always casual has no paid leave from before\n if p_hours > 0 and hr.casual_rule() and hr.casual_always(p_profile) and exists (select 1 from hr.leave_types t where t.id = p_type and t.accrual_method = ''progressive'') then\n  raise exception ''Casual staff have no paid %. They were always casual, so there is none from before.'', (select lower(t.name) from hr.leave_types t where t.id = p_type) using errcode = ''22023''; end if;\n insert into hr.leave_ledger(']]);
select pg_temp.casual_patch('public.hr_leave_balances(uuid)', array[[
  '''profileId'', p_profile, ''dailyHours''', '''profileId'', p_profile, ''casual'', hr.casual_rule() and hr.casual_on(p_profile, hr.local_date(now())), ''dailyHours''']]);
select pg_temp.casual_patch('public.hr_leave_my()', array[[
  E'''profileId'', v_me,\n', E'''profileId'', v_me,\n  ''casual'', hr.casual_rule() and hr.casual_on(v_me, hr.local_date(now())),\n']]);

-- ---------------------------------------------------------------- Casual can be chosen again
do $$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int;
begin
  -- rule-policy: business hrms.employment_types HR-CASUAL-LEAVE (owner 2026-12-30): Casual is offered again on the record of active staff
  select * into r from public.business_rules where scope_key = '' and identifier = 'hrms.employment_types';
  if not found then raise exception 'HR-CASUAL-LEAVE: rule hrms.employment_types is missing'; end if;
  if not coalesce(r.registration->'allowed', '[]'::jsonb) ? 'Casual' then
    update public.business_rules set registration = jsonb_set(registration, '{allowed}', coalesce(registration->'allowed', '[]'::jsonb) || '["Casual"]'::jsonb) where id = r.id returning * into r;
  end if;
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  if not found then raise exception 'HR-CASUAL-LEAVE: rule hrms.employment_types has no published version'; end if;
  if not cur.definition->'value' ? 'Casual' then
    d := cur.definition || jsonb_build_object('value', cur.definition->'value' || '["Casual"]'::jsonb, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '',
      'description', 'The employment types staff can choose on an employee''s record. Offer details and offer letters have no Casual, because there is no Casual offer letter. Job ads offer only Full time and Part time from this list. A record that already has a type keeps it.');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-30: Casual is offered again as a job type', cur.definition, d);
  end if;
end $$;

select pg_temp.casual_patch('hr.employment_types_allowed(boolean)', array[
  ['''["Full time","Part time","Contract"]''', '''["Full time","Part time","Contract","Casual"]'''],
  ['where k in (''full_time'', ''part_time'', ''contract'') and', 'where k in (''full_time'', ''part_time'', ''contract'', ''casual'') and'],
  ['else array[''full_time'', ''part_time'', ''contract''] end', 'else array[''full_time'', ''part_time'', ''contract'', ''casual''] end']]);

-- ---------------------------------------------------------------- a job type is required for active staff
/* The job type somebody is added or made active with; refuses a blank or unknown one. */
create function hr.need_job_type(p_type text) returns text language plpgsql stable security definer set search_path = hr, pg_temp as $$
declare v text := nullif(btrim(coalesce(p_type, '')), '');
begin
  -- rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE): a job type is required when somebody is added as Active or made active
  if v is null then raise exception 'Choose their job type.' using errcode = '22023'; end if;
  if not hr.employment_type_allowed(v) then raise exception '%', hr.employment_type_message(false) using errcode = '22023'; end if;
  return v;
end $$;
revoke all on function hr.need_job_type(text) from public, anon, authenticated, service_role;

select pg_temp.casual_patch('public.hr_admin_staff_employment_save(uuid,jsonb)', array[
  ['(v_type not in (''full_time'', ''part_time'', ''contract'') or (not hr.employment_type_allowed', '(v_type not in (''full_time'', ''part_time'', ''contract'', ''casual'') or (not hr.employment_type_allowed'],
  [E' l := hr.location_resolve(', E' -- rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE): no Casual offer letter, so Casual is for people who work here already; the job type of active staff is not taken away again\n if v_type = ''casual'' and p.status not in (''active'', ''inactive'') then raise exception ''There is no offer letter for casual staff. Choose another job type, or add the person as Active.'' using errcode = ''22023''; end if;\n if v_type is null and p.status = ''active'' and exists (select 1 from hr.employment e where e.profile_id = p.id and e.employment_type is not null) then raise exception ''Choose their job type.'' using errcode = ''22023''; end if;\n l := hr.location_resolve(']]);

select pg_temp.casual_patch('public.hr_admin_emp_save(uuid,jsonb)', array[
  [E' if v_problem is not null then raise exception ''%'', v_problem using errcode = ''22023''; end if;\n', E' if v_problem is not null then raise exception ''%'', v_problem using errcode = ''22023''; end if;\n if p_id is null then v_type := hr.need_job_type(p_person->>''employmentType''); end if; -- HR-CASUAL-LEAVE\n'],
  [E' t hr.staff_role_types;\n', E' t hr.staff_role_types; v_type text;\n'],
  -- before the status: somebody who was still being onboarded has this job type from the start
  [E' if p.id is null then\n', E' if p_id is null and p.id is not null then insert into hr.employment(profile_id, employment_type) values (p.id, v_type) on conflict (profile_id) do update set employment_type = excluded.employment_type; end if;\n\n if p.id is null then\n'],
  ['insert into hr.employment(profile_id) values (p.id) on conflict (profile_id) do nothing;', 'insert into hr.employment(profile_id, employment_type) values (p.id, v_type) on conflict (profile_id) do nothing;']]);

drop function public.people_staff_add(text, text, text, text);
create function public.people_staff_add(p_cms text, p_first text, p_last text, p_role_type text default null, p_job_type text default null) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare v_admin uuid := hr.require_admin(); r record; v_id uuid;
begin
 select * into r from hr.people_rows() x where x.cms_id = p_cms;
 if r.key is null or r.cms_status is distinct from 'Active' then raise exception 'Person not found.' using errcode = 'P0002'; end if;
 if r.staff_id is not null then raise exception 'This person already has a staff record.' using errcode = '23505'; end if;
 if r.staff_stage is not null then raise exception 'This person''s staff record is being set up. Finish it under HR, Employees.' using errcode = '23514'; end if;
 v_id := public.hr_admin_emp_save(null, jsonb_strip_nulls(jsonb_build_object('firstName', p_first, 'lastName', p_last, 'email', r.email, 'roleType', nullif(btrim(coalesce(p_role_type, '')), ''), 'employmentType', p_job_type)));
 if r.auth_user_id is not null then update hr.staff_profiles set auth_user_id = r.auth_user_id where id = v_id and auth_user_id is null; end if;
 perform hr.audit_log(v_id, 'staff_record_added_for_user', jsonb_build_object('by', v_admin));
 return public.people_list();
end $$;
revoke all on function public.people_staff_add(text, text, text, text, text) from public, anon, service_role;
grant execute on function public.people_staff_add(text, text, text, text, text) to authenticated;

drop function public.hr_admin_staff_activate(uuid, text);
create function public.hr_admin_staff_activate(p_id uuid, p_note text default null, p_job_type text default null) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare v_admin uuid := hr.require_admin(); p hr.staff_profiles; v_role text; v_has text;
begin
 select * into p from hr.staff_profiles where id = p_id for update;
 if not found then raise exception 'Staff application not found.' using errcode = 'P0002'; end if;
 if p.status <> 'inactive' then raise exception 'Only an inactive person can be reactivated.' using errcode = '23514'; end if;
 if p.auth_user_id = v_admin then raise exception 'You cannot reactivate yourself.' using errcode = '42501'; end if;
 select e.employment_type into v_has from hr.employment e where e.profile_id = p.id;
 if v_has is null or nullif(btrim(coalesce(p_job_type, '')), '') is distinct from v_has and nullif(btrim(coalesce(p_job_type, '')), '') is not null then
  insert into hr.employment(profile_id, employment_type) values (p.id, hr.need_job_type(p_job_type)) on conflict (profile_id) do update set employment_type = excluded.employment_type;
 end if;
 select role into v_role from hr.staff_roles where profile_id = p.id and revoked_at is null;
 perform hr.staff_move(p.id, 'active', coalesce(nullif(btrim(p_note), ''), 'Reactivated as ' || coalesce(v_role, 'staff')), v_admin, false);
 return public.hr_admin_staff_detail(p.id);
end $$;
revoke all on function public.hr_admin_staff_activate(uuid, text, text) from public, anon, service_role;
grant execute on function public.hr_admin_staff_activate(uuid, text, text) to authenticated;

select pg_temp.casual_patch('public.hr_admin_staff_activate_account(uuid,text,date,uuid,boolean)', array[[
  E' if v_problem is not null then raise exception ''%'', v_problem using errcode = ''23514''; end if;\n if p.auth_user_id is not null',
  E' if v_problem is not null then raise exception ''%'', v_problem using errcode = ''23514''; end if;\n -- rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE): a job type is required when somebody is made active\n if not exists (select 1 from hr.employment e where e.profile_id = p.id and e.employment_type is not null) then raise exception ''Choose their job type first, in their offer details.'' using errcode = ''23514''; end if;\n if p.auth_user_id is not null']]);

-- a trainer imported from aXcelerate is active at once
select pg_temp.casual_patch('public.axcelerate_trainers_import(jsonb)', array[
  [E'    if v_out->>''action'' = ''created'' then n := n + 1;', E'    if v_out->>''action'' = ''created'' then n := n + 1; update hr.employment set employment_type = hr.need_job_type(it->>''employmentType'') where profile_id = v_staff; -- HR-CASUAL-LEAVE\n   ']]);

-- the Employees list says who still needs a job type
select pg_temp.casual_patch('public.hr_admin_staff_list(text,text,integer,integer,text[])', array[[
  '''department'', coalesce(e.department, ''''),', '''department'', coalesce(e.department, ''''), ''employmentType'', e.employment_type,']]);
