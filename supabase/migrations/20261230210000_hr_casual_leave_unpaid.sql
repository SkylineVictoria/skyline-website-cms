-- HR-CASUAL-LEAVE-2 (owner 2026-12-30): compassionate and community service (jury) leave is unpaid for casual staff. They can still take it.
-- 1. The job type on the day of the leave decides (hr.casual_on). The switch is the one of the casual leave rule, hrms.casual_no_paid_leave; whether it was
--    on is kept on the leave when it is approved (hr.leave_requests.casual_rule), so switching it later changes no approved leave. Leave approved before this
--    migration has no value there and stays paid, exactly as it was approved.
-- 2. The leave keeps its own name everywhere, with 0 paid hours. To Xero it goes as the leave type "Unpaid leave" is matched to, never as a paid type; without
--    that match it is not sent, like other unpaid leave, and nobody is stopped.
-- 3. One request is paid or unpaid as a whole, because Xero takes one leave type per application: a request across a change of job type is refused.
-- Paid family and domestic violence leave, and everybody who is not casual: nothing changes.
-- Rollback (manual): put back the former bodies of the patched functions, drop the new functions and the column.
set local lock_timeout='5s';
set local statement_timeout='60s';

create function pg_temp.casual_patch(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), chr(13), ''); i integer; n integer;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    n := (length(d) - length(replace(d, p_pairs[i][1], ''))) / length(p_pairs[i][1]);
    if n <> 1 then raise exception 'HR-CASUAL-LEAVE-2: anchor % of % found % times', i, p_fn, n; end if;
    d := replace(d, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute d;
end $$;

-- ---------------------------------------------------------------- what is unpaid
alter table hr.leave_requests add column casual_rule boolean;
comment on column hr.leave_requests.casual_rule is 'Whether the casual leave rule was on when this leave was approved. Empty = approved before HR-CASUAL-LEAVE-2, or not approved: such leave is paid as its leave type says.';

/* The two paid leave types that are unpaid for casual staff. */
create function hr.casual_unpaid_type(p_code text) returns boolean language sql immutable set search_path = hr, pg_temp as $$
  -- rule-policy: technical hr-casual-leave-2 2026-12-30 owner (HR-CASUAL-LEAVE-2, rule hrms.casual_no_paid_leave): compassionate and community service leave is unpaid for casual staff
  select coalesce(p_code in ('compassionate', 'community_service'), false) $$;

/* The days somebody is casual, for the screens: [{from, to}], empty while the rule is off. */
create function hr.casual_spans(p_profile uuid) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select case when hr.casual_rule() then coalesce((select jsonb_agg(jsonb_build_object('from', nullif(q.from_date, '-infinity'), 'to', q.next - 1) order by q.from_date)
    from (select h.from_date, h.employment_type, lead(h.from_date) over (order by h.from_date) next from hr.employment_type_history h where h.profile_id = p_profile) q where q.employment_type = 'casual'), '[]'::jsonb) else '[]'::jsonb end $$;

/* Is this day of this leave unpaid because the person is casual? */
create function hr.leave_casual_unpaid(r hr.leave_requests, p_day date) returns boolean language sql stable security definer set search_path = hr, pg_temp as $$
  -- rule-policy: technical hr-casual-leave-2 2026-12-30 owner (HR-CASUAL-LEAVE-2, rule hrms.casual_no_paid_leave): approved leave keeps the rule it was approved with
  select exists (select 1 from hr.leave_types t where t.id = r.leave_type_id and t.is_paid and hr.casual_unpaid_type(t.code))
    and case when r.status = 'pending' then hr.casual_rule() else coalesce(r.casual_rule, false) end and hr.casual_on(r.profile_id, p_day) $$;

/* A whole leave: unpaid because the person is casual, only a part of it (their job type changed during it), and the Xero leave type it goes under. */
create function hr.leave_pay(r hr.leave_requests) returns table(unpaid boolean, part boolean, xero_leave_type_id text) language sql stable security definer set search_path = hr, pg_temp as $$
  select q.every, q.some and not q.every, case when q.every then (select u.xero_leave_type_id from hr.leave_types u where u.code = 'unpaid') else (select t.xero_leave_type_id from hr.leave_types t where t.id = r.leave_type_id) end
    from (select coalesce(bool_and(hr.leave_casual_unpaid(r, d)), false) every, coalesce(bool_or(hr.leave_casual_unpaid(r, d)), false) some from hr.leave_dates(r.profile_id, r.start_date, r.end_date) d) q $$;
revoke all on function hr.casual_unpaid_type(text), hr.casual_spans(uuid), hr.leave_casual_unpaid(hr.leave_requests, date), hr.leave_pay(hr.leave_requests) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- asking and approving
select pg_temp.casual_patch('hr.leave_request_create(uuid,jsonb,boolean)', array[
  [' v_avail numeric; v_id uuid; v_days integer;', ' v_avail numeric; v_id uuid; v_days integer; v_turn date;'],
  [E' pol := hr.policy_for(t.id, v_start);\n', E' -- rule-policy: technical hr-casual-leave-2 2026-12-30 owner (HR-CASUAL-LEAVE-2, rule hrms.casual_no_paid_leave): one request is paid or unpaid as a whole\n if t.is_paid and hr.casual_unpaid_type(t.code) and hr.casual_rule() then\n  select min(d) into v_turn from hr.leave_dates(p_profile, v_start, v_end) d where hr.casual_on(p_profile, d) <> (select hr.casual_on(p_profile, min(f)) from hr.leave_dates(p_profile, v_start, v_end) f);\n  if v_turn is not null then raise exception ''The job type changes during this leave, and % is unpaid for casual staff. Enter the days before % and the days from then on separately.'', lower(t.name), to_char(v_turn, ''FMDD Mon YYYY'') using errcode = ''22023''; end if;\n end if;\n pol := hr.policy_for(t.id, v_start);\n']]);
select pg_temp.casual_patch('hr.leave_approve(uuid,text)', array[[
  'set status = ''approved'', decided_by', 'set status = ''approved'', casual_rule = hr.casual_rule(), decided_by']]);

-- ---------------------------------------------------------------- hours: paid or unpaid is decided per day, here only
select pg_temp.casual_patch('hr.period_leave_days(uuid,uuid)', array[[
  't.name, t.is_paid, r.id', 't.name, t.is_paid and not hr.leave_casual_unpaid(r, d.day), r.id']]);
-- the export names it as unpaid, so nobody pays it by the name
select pg_temp.casual_patch('hr.period_day_lines(uuid,uuid)', array[
  ['sum(l.hours) as h, l.name, l.code from', 'sum(l.hours) as h, l.name, l.code, not l.is_paid and exists (select 1 from hr.leave_types t where t.id = l.leave_type_id and t.is_paid) as casual from'],
  ['group by l.day, l.name, l.code order', 'group by l.day, l.name, l.code, l.is_paid, l.leave_type_id order'],
  ['pay_item := r.name; hours := round(r.h, 2); leave_type_code := r.code;', 'pay_item := r.name || case when r.casual then '' (unpaid)'' else '''' end; hours := round(r.h, 2); leave_type_code := case when r.casual then ''unpaid'' else r.code end;']]);
select pg_temp.casual_patch('hr.timesheet_fix_one(hr.pay_periods,uuid,jsonb)', array[[
  'v_out := v_out || (v_label || '': '' || lower(v_type.name) || '', ''', 'v_out := v_out || (v_label || '': '' || lower(v_type.name) || case when hr.casual_rule() and hr.casual_unpaid_type(v_type.code) and hr.casual_on(p_profile, v_date) then '' (unpaid for casual staff)'' else '''' end || '', ''']]);

-- ---------------------------------------------------------------- what the screens are told
select pg_temp.casual_patch('hr.leave_request_json(hr.leave_requests)', array[
  ['''isPaid'', t.is_paid,', '''isPaid'', t.is_paid and not w.unpaid, ''casualUnpaid'', w.unpaid,'],
  ['from hr.leave_types t where t.id = r.leave_type_id;', 'from hr.leave_types t cross join lateral hr.leave_pay(r) w where t.id = r.leave_type_id;']]);
select pg_temp.casual_patch('hr.leave_type_json(hr.leave_types)', array[[
  '''isPaid'', t.is_paid,', '''isPaid'', t.is_paid, ''casualUnpaid'', t.is_paid and hr.casual_unpaid_type(t.code) and hr.casual_rule(),']]);
select pg_temp.casual_patch('hr.leave_balances_json(uuid)', array[[
  '''isPaid'', t.is_paid,', '''isPaid'', t.is_paid, ''casualUnpaid'', t.is_paid and hr.casual_unpaid_type(t.code) and hr.casual_rule(),']]);
select pg_temp.casual_patch('public.hr_leave_balances(uuid)', array[[
  ', ''dailyHours''', ', ''casualSpans'', hr.casual_spans(p_profile), ''dailyHours''']]);
select pg_temp.casual_patch('public.hr_leave_my()', array[[
  '''dailyHours'', hr.employee_daily_hours(v_me),', '''casualSpans'', hr.casual_spans(v_me), ''dailyHours'', hr.employee_daily_hours(v_me),']]);
select pg_temp.casual_patch('public.hr_leave_report(date,date)', array[[
  '''employmentType'', e.employment_type,', '''employmentType'', e.employment_type, ''casualSpans'', hr.casual_spans(p.id),']]);
select pg_temp.casual_patch('public.hr_leave_calendar(date,date)', array[
  ['''isPaid'', t.is_paid,', '''isPaid'', t.is_paid and not w.unpaid, ''casualUnpaid'', w.unpaid,'],
  ['from hr.leave_requests r join hr.leave_types t on t.id = r.leave_type_id', 'from hr.leave_requests r join hr.leave_types t on t.id = r.leave_type_id cross join lateral hr.leave_pay(r) w']]);
select pg_temp.casual_patch('public.approvals_waiting(boolean)', array[
  ['case when t.is_paid then '''' else '' (unpaid)'' end', 'case when w.unpaid then '' (unpaid for casual staff)'' when t.is_paid then '''' else '' (unpaid)'' end'],
  ['from hr.leave_requests q join hr.staff_profiles p on p.id = q.profile_id join hr.leave_types t on t.id = q.leave_type_id', 'from hr.leave_requests q join hr.staff_profiles p on p.id = q.profile_id join hr.leave_types t on t.id = q.leave_type_id cross join lateral hr.leave_pay(q) w']]);
select pg_temp.casual_patch('public.hr_xero_state()', array[[
  '''isPaid'', t.is_paid, ''xeroLeaveTypeId''', '''isPaid'', t.is_paid, ''casualUnpaid'', t.is_paid and hr.casual_unpaid_type(t.code) and hr.casual_rule(), ''xeroLeaveTypeId''']]);

-- ---------------------------------------------------------------- Xero: under the unpaid leave type
select pg_temp.casual_patch('hr.xero_leave_rows(uuid,uuid)', array[
  ['case q.state' || E'\n' || '        when ''blocked'' then case', 'case when q.part and q.state in (''blocked'', ''check'') then ''Their job type changed during this leave, so only a part of it is unpaid. Cancel it, and add the days before and after the change separately'' else case q.state' || E'\n' || '        when ''blocked'' then case'],
  ['else q.name || '' is counted in days', 'else q.their_name || '' is counted in days'],
  [''' hours in a finished period are not sent'' end end,', ''' hours in a finished period are not sent'' end end end,'],
  ['t.name, t.is_paid, t.xero_leave_type_id, x.xname,', 't.name, case when w.unpaid then ''Unpaid leave'' else t.name end their_name, t.is_paid and not w.unpaid is_paid, w.part, w.xero_leave_type_id, x.xname,'],
  ['then ''check'' when s.status in (''sending''', 'then ''check'' when s.status = ''sent'' and w.part then ''check'' when s.status in (''sending'''],
  ['when x.xname is null and not t.is_paid then ''not_sent''', 'when w.part then ''blocked'' when x.xname is null and (w.unpaid or not t.is_paid) then ''not_sent'''],
  ['cross join hr.xero_link l' || E'\n', 'cross join hr.xero_link l cross join lateral hr.leave_pay(r) w' || E'\n'],
  ['e->>''id'' = t.xero_leave_type_id limit 1', 'e->>''id'' = w.xero_leave_type_id limit 1']]);
-- a job type that changed is not put right in Payroll setup or on the payroll form
select pg_temp.casual_patch('hr.xero_hours_json(uuid,uuid)', array[[
  'or v_reason like ''On % in Xero, not on %'' then null', 'or v_reason like ''On % in Xero, not on %'' or v_reason like ''Their job type changed during %'' then null']]);
select pg_temp.casual_patch('public.hr_xero_leave_seen(uuid,text,jsonb)', array[
  ['hr.xero_id(r.profile_id), t.xero_leave_type_id, left(', 'hr.xero_id(r.profile_id), w.xero_leave_type_id, left('],
  ['from hr.leave_requests r join hr.leave_types t on t.id = r.leave_type_id join jsonb_array_elements(p_found) y', 'from hr.leave_requests r cross join lateral hr.leave_pay(r) w join jsonb_array_elements(p_found) y'],
  ['y->>''leaveTypeId'' = t.xero_leave_type_id and', 'y->>''leaveTypeId'' = w.xero_leave_type_id and']]);

-- ---------------------------------------------------------------- the words of the rule
do $$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int;
begin
  -- rule-policy: technical hr-casual-leave-2 2026-12-30 owner (HR-CASUAL-LEAVE-2, rule hrms.casual_no_paid_leave): the same switch, its text now names the two unpaid leave types
  select * into r from public.business_rules where scope_key = '' and identifier = 'hrms.casual_no_paid_leave';
  if not found then raise exception 'HR-CASUAL-LEAVE-2: rule hrms.casual_no_paid_leave is missing'; end if;
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  if not found then raise exception 'HR-CASUAL-LEAVE-2: rule hrms.casual_no_paid_leave has no published version'; end if;
  d := cur.definition || jsonb_build_object('starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '', 'name', 'Casual staff get no paid annual, personal, compassionate or community service leave',
    'description', 'On: somebody whose job type is Casual builds up no paid annual or personal leave when a pay period is locked, and can take only what they still have from before they became casual. They can take compassionate leave and community service (jury) leave, but it is unpaid and goes to Xero as unpaid leave. The job type on the day of the leave decides. Family and domestic violence leave stays paid. Long service leave and unpaid leave stay as they are. Off: casual staff are treated like everybody else. Switching it changes no leave that is approved already and no pay period that is locked already.');
  perform public.business_rule_validate(d, r.registration);
  select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
  update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
  update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
  insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
    values (r.id, nextv, 'published', cur.origin, d, current_date, null, clock_timestamp()) returning id into vid;
  perform public.business_rule_index_version(vid, d);
  insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
    values ('', r.id, 'publish', null, 'Owner 2026-12-30: compassionate and community service leave is unpaid for casual staff', cur.definition, d);
end $$;
