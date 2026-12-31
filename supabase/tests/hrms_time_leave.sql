begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- HRMS (Victoria): settings and timezone, public holidays, time & attendance (DST, state machine, append-only log, corrections,
-- period lock), pay schedules and periods (fortnightly / monthly), overtime maths, leave (balances, requests, approvals, accrual
-- on lock), timesheet approvals, the Xero export, and who may see what. Fixtures only; rolled back. Run: npx supabase test db
-- RPCs run as role authenticated with a JWT subject (pg_temp.as); table checks run as postgres again (pg_temp.su).
select plan(423);

-- ---------------------------------------------------------------- fixtures
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('b0000000-0000-0000-0000-000000000001', 'hrms.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('b0000000-0000-0000-0000-000000000002', 'hrms.manager@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('b0000000-0000-0000-0000-000000000003', 'hrms.emp1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('b0000000-0000-0000-0000-000000000004', 'hrms.emp2@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('b0000000-0000-0000-0000-000000000005', 'hrms.outsider@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('b0000000-0000-0000-0000-000000000006', 'hrms.dst@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('b0000000-0000-0000-0000-000000000007', 'hrms.inactive@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values
 ('hrms-test-admin', 'HRMS Admin', 'hrms.admin@example.test', 'Admin', 'Active', 'b0000000-0000-0000-0000-000000000001', false);

alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, phone_e164, status) values
 ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'Mary', 'Manager', 'hrms.manager@example.test', '+61400000102', 'active'),
 ('c0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 'Eve', 'Fulltime', 'hrms.emp1@example.test', '+61400000103', 'active'),
 ('c0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000004', 'Pat', 'Parttime', 'hrms.emp2@example.test', '+61400000104', 'active'),
 ('c0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000005', 'Olly', 'Outsider', 'hrms.outsider@example.test', '+61400000105', 'active'),
 ('c0000000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000006', 'Dee', 'Daylight', 'hrms.dst@example.test', '+61400000106', 'active'),
 ('c0000000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000007', 'Ina', 'Inactive', 'hrms.inactive@example.test', '+61400000107', 'inactive');
alter table hr.staff_profiles enable trigger staff_status_guard;
insert into hr.employment(profile_id, department, job_title, employment_type, joining_date, manager_id) values
 ('c0000000-0000-0000-0000-000000000002', 'Training', 'Head trainer', 'full_time', date '2015-02-02', null),
 ('c0000000-0000-0000-0000-000000000003', 'Training', 'Trainer', 'full_time', date '2024-01-15', 'c0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000004', 'Admin', 'Officer', 'part_time', date '2025-06-01', 'c0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000005', 'Admin', 'Officer', 'full_time', date '2025-06-01', null),
 ('c0000000-0000-0000-0000-000000000006', 'Admin', 'Officer', 'full_time', date '2025-06-01', 'c0000000-0000-0000-0000-000000000002')
on conflict (profile_id) do update set manager_id = excluded.manager_id, joining_date = excluded.joining_date, employment_type = excluded.employment_type;

create temp table t(k text primary key, v text);
grant select, insert on t to public;
create function pg_temp.v(text) returns uuid language sql stable as $$ select v::uuid from t where k = $1 $$;
create function pg_temp.d(text) returns date language sql stable as $$ select v::date from t where k = $1 $$;
create function pg_temp.mel(text) returns timestamptz language sql immutable as $$ select $1::timestamp at time zone 'Australia/Melbourne' $$;
-- Run the next statements as a signed-in person / as postgres again.
create function pg_temp.as(p_uid text) returns void language plpgsql as $$ begin execute 'set local role authenticated'; perform set_config('request.jwt.claim.sub', p_uid, true); end $$;
create function pg_temp.su() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
-- A punch written straight into the log (fixtures for past periods; the RPC only punches "now"). Postgres only.
create function pg_temp.punch(p_profile uuid, p_kind text, p_at timestamptz) returns uuid language sql as $$
 insert into hr.time_events(profile_id, kind, at, source, recorded_by) values (p_profile, p_kind, p_at, 'web', 'b0000000-0000-0000-0000-000000000001') returning id $$;
create function pg_temp.shift(p_profile uuid, p_day date, p_from text, p_to text) returns void language sql as $$
 select pg_temp.punch(p_profile, 'punch_in', pg_temp.mel(p_day || ' ' || p_from)),
  pg_temp.punch(p_profile, 'punch_out', pg_temp.mel(case when position(' ' in p_to) > 0 then p_to else p_day || ' ' || p_to end)) $$;
create function pg_temp.summary(p_period text, p_profile uuid) returns jsonb language sql as $$ select hr.period_summary(pg_temp.v(p_period), p_profile) $$;

-- Test schedules whose periods cover today (the seeded ones start on 2026-11-16 / 2026-12-01).
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'fn', (public.hr_admin_schedule_save(null, '{"name":"Test Fortnightly","frequency":"fortnightly","anchorDate":"2026-01-05","payDateOffsetDays":3}'))->>'id';
insert into t select 'mo', (public.hr_admin_schedule_save(null, '{"name":"Test Monthly","frequency":"monthly","anchorDate":"2026-01-01","payDateOffsetDays":0}'))->>'id';
select lives_ok($$select public.hr_admin_employee_pay_save('c0000000-0000-0000-0000-000000000003', jsonb_build_object('payScheduleId', pg_temp.v('fn'), 'payBasis', 'salary', 'rate', 100000, 'xeroEmployeeId', 'X-EVE'))$$, 'pay setup: full-time salary on the fortnightly schedule');
select lives_ok($$select public.hr_admin_employee_pay_save('c0000000-0000-0000-0000-000000000002', jsonb_build_object('payScheduleId', pg_temp.v('fn'), 'payBasis', 'salary', 'rate', 130000, 'xeroEmployeeId', 'X-MARY'))$$, 'pay setup: the manager is on the fortnightly schedule too');
select lives_ok($$select public.hr_admin_employee_pay_save('c0000000-0000-0000-0000-000000000004', jsonb_build_object('payScheduleId', pg_temp.v('mo'), 'payBasis', 'hourly', 'rate', 40, 'ordinaryHoursWeek', 19, 'usualWorkDays', '[1,2,3]'::jsonb, 'xeroEmployeeId', 'X-PAT'))$$, 'pay setup: part-time hourly, 19 h over Mon-Wed, on the monthly schedule');
select is((public.hr_admin_employee_pay('c0000000-0000-0000-0000-000000000004'))->>'dailyHours', '6.33', 'part-time daily hours = 19 / 3');
select is((public.hr_admin_employee_pay('c0000000-0000-0000-0000-000000000003'))->>'dailyHours', '7.60', 'full-time daily hours = 38 / 5');
select throws_ok($$select public.hr_admin_schedule_save(null, '{"name":"Bad","frequency":"fortnightly","anchorDate":"2026-01-06"}')$$, 'A fortnightly schedule starts on a Monday.', 'fortnightly anchor must be a Monday');
select throws_ok($$select public.hr_admin_schedule_save(null, '{"name":"Bad","frequency":"monthly","anchorDate":"2026-01-02"}')$$, 'A monthly schedule starts on the first of a month.', 'monthly anchor must be the first');
select pg_temp.su();

-- ---------------------------------------------------------------- settings and timezone
select is(hr.tz(), 'Australia/Melbourne', 'timezone comes from hr.settings');
select is(hr.local_date(pg_temp.mel('2026-10-03 23:30')), date '2026-10-03', 'local date of a late-evening instant is the local day');
select is(hr.local_midnight(date '2026-10-04'), pg_temp.mel('2026-10-04 00:00'), 'local midnight is DST-aware');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((public.hr_settings())->>'timezone', 'Australia/Melbourne', 'any signed-in person reads the HR settings');
select throws_ok($$select public.hr_admin_settings_save('{"timezone":"Australia/Perth"}')$$, 'Only an administrator can do this.', 'only an admin changes the settings');
select pg_temp.su();
select ok(not exists (select 1 from public.system_tick_tasks where task = 'hr-pay-periods-topup') and position('''hr-pay-periods-topup''' in pg_get_functiondef('public.system_tick()'::regprocedure)) = 0, 'TASKS-REMOVED: the pay-period top-up task is not on the timer (removed by the owner 2026-12-30, to be defined again)');

-- ---------------------------------------------------------------- DST (Melbourne): hours worked = elapsed time, work date = start day
select pg_temp.shift('c0000000-0000-0000-0000-000000000006', date '2026-10-03', '22:00', '2026-10-04 06:00');
select pg_temp.shift('c0000000-0000-0000-0000-000000000006', date '2027-04-03', '22:00', '2027-04-04 06:00');
select is((select worked_minutes from hr.shifts('c0000000-0000-0000-0000-000000000006', '2026-10-03', '2026-10-03')), 420, 'DST start night 22:00 -> 06:00 Melbourne is 7.0 hours');
select is((select work_date from hr.shifts('c0000000-0000-0000-0000-000000000006', '2026-10-03', '2026-10-03')), date '2026-10-03', 'the DST-start night shift belongs to its start day');
select is((select worked_minutes from hr.shifts('c0000000-0000-0000-0000-000000000006', '2027-04-03', '2027-04-03')), 540, 'DST end night 22:00 -> 06:00 Melbourne is 9.0 hours');
select is((select work_date from hr.shifts('c0000000-0000-0000-0000-000000000006', '2027-04-03', '2027-04-03')), date '2027-04-03', 'the DST-end night shift belongs to its start day');
select is((select count(*) from hr.shifts('c0000000-0000-0000-0000-000000000006', '2026-10-04', '2026-10-04')), 0::bigint, 'the night shift is not also counted on the next day');
select is((select flags from hr.shifts('c0000000-0000-0000-0000-000000000006', '2026-10-03', '2026-10-03')), '{weekend}'::text[], 'a Saturday shift is flagged weekend');

-- ---------------------------------------------------------------- state machine (live punches by the employee)
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((public.hr_time_status())->>'state', 'none', 'no punches yet: state none');
select is((public.hr_time_status())->'nextKinds', '["punch_in"]'::jsonb, 'only punch in is offered');
select throws_ok($$select public.hr_time_punch('break_start')$$, 'That punch is not possible right now (current state: none).', 'a break before punching in is refused');
select throws_ok($$select public.hr_time_punch('punch_out')$$, 'That punch is not possible right now (current state: none).', 'punching out before punching in is refused');
select is((public.hr_time_punch('punch_in'))->>'state', 'punch_in', 'punch in');
select throws_ok($$select public.hr_time_punch('punch_in')$$, 'That punch is not possible right now (current state: punch in).', 'a second punch in is refused');
select is((public.hr_time_punch('break_start'))->>'state', 'break_start', 'break start');
select throws_ok($$select public.hr_time_punch('punch_out')$$, 'That punch is not possible right now (current state: break start).', 'punching out during a break is refused');
select is((public.hr_time_status())->'nextKinds', '["break_end"]'::jsonb, 'on a break only end break is offered');
select is((public.hr_time_punch('break_end'))->>'state', 'break_end', 'break end');
select is((public.hr_time_status())->'nextKinds', '["break_start","punch_out"]'::jsonb, 'after a break: another break or punch out');
select is((public.hr_time_status())->'openShift'->>'startedAt' is not null, true, 'the open shift is reported');
select is((public.hr_time_punch('punch_out'))->>'state', 'punch_out', 'punch out');
select is(jsonb_array_length((public.hr_time_status())->'todayShifts'), 1, 'today shows the closed shift');
select throws_ok($$select public.hr_time_punch('punch_in', 'desktop-agent')$$, 'Punches come from the web or the mobile web.', 'only web and mobile sources');
select throws_ok($$select public.hr_time_punch('teleport')$$, 'Unknown punch.', 'unknown kinds are refused');
select pg_temp.as('b0000000-0000-0000-0000-000000000007');
select throws_ok($$select public.hr_time_punch('punch_in')$$, 'Only an active employee can do this.', 'an inactive person cannot punch');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_time_punch('punch_in')$$, 'Only an active employee can do this.', 'an admin without a staff record cannot punch');
select pg_temp.su();

-- ---------------------------------------------------------------- append-only log
select throws_ok($$update hr.time_events set at = now() where profile_id = 'c0000000-0000-0000-0000-000000000006'$$, '0A000', null, 'time events cannot be updated');
select throws_ok($$delete from hr.time_events where profile_id = 'c0000000-0000-0000-0000-000000000006'$$, '0A000', null, 'time events cannot be deleted');
select throws_ok($$truncate hr.time_events$$, '0A000', null, 'time events cannot be truncated');
select throws_ok($$insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('c0000000-0000-0000-0000-000000000006', 'punch_in', now(), 'correction', 'b0000000-0000-0000-0000-000000000001')$$,
 '23514', null, 'a correction needs a reason');

-- ---------------------------------------------------------------- corrections (HR or the manager, never one's own; locked periods refuse)
insert into t select 'eve_out', id::text from hr.time_events where profile_id = 'c0000000-0000-0000-0000-000000000003' and kind = 'punch_out' order by at desc limit 1;
insert into t select 'eve_in_at', at::text from hr.time_events where profile_id = 'c0000000-0000-0000-0000-000000000003' and kind = 'punch_in' order by at desc limit 1;
select pg_temp.punch('c0000000-0000-0000-0000-000000000002', 'punch_in', now() - interval '3 hours');
select pg_temp.punch('c0000000-0000-0000-0000-000000000002', 'punch_out', now() - interval '1 hour');
insert into t select 'mary_out', id::text from hr.time_events where profile_id = 'c0000000-0000-0000-0000-000000000002' and kind = 'punch_out' order by at desc limit 1;
insert into t select 'dee_last', id::text from hr.time_events where profile_id = 'c0000000-0000-0000-0000-000000000006' order by at desc limit 1;
insert into t select 'fn_now', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('fn') and hr.local_date(now()) between p.start_date and p.end_date;
select pg_temp.as('b0000000-0000-0000-0000-000000000005');
select throws_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', pg_temp.v('eve_out'), 'punch_out', now(), 'nope')$$, 'Only HR or the person''s manager can do this.', 'an unrelated employee cannot correct');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', pg_temp.v('eve_out'), 'punch_out', now(), '')$$, 'Write a reason of at least 5 characters.', 'a correction needs a reason (RPC)');
select throws_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', pg_temp.v('eve_out'), 'punch_out', (select v::timestamptz from t where k = 'eve_in_at') - interval '1 minute', 'a typo')$$,
 'That correction would put the punches out of order (in, break, end break, out).', 'a punch-out before the punch-in is refused');
select lives_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', pg_temp.v('eve_out'), 'punch_out', now() + interval '1 minute', 'Forgot to punch out at the right time')$$, 'the manager corrects the punch-out');
select throws_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', pg_temp.v('eve_out'), 'punch_out', now(), 'again')$$, 'That punch was already corrected; correct the latest version.', 'the superseded row cannot be corrected twice');
select throws_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000002', pg_temp.v('mary_out'), 'void', null, 'mine')$$, 'You cannot approve your own record.', 'a manager cannot correct their own punches');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000002', pg_temp.v('mary_out'), 'punch_out', now() - interval '30 minutes', 'Left later')$$, 'HR corrects the manager''s punch');
-- HOURS-BULK-APPROVAL (owner 2026-12-25): a period is locked only after its last day; here it is set locked by hand
select throws_ok($$select public.hr_admin_period_set_status(pg_temp.v('fn_now'), 'locked')$$, '22023', null, 'the current fortnightly period cannot be locked yet');
select pg_temp.su();
update hr.pay_periods set status = 'locked', locked_at = now() where id = pg_temp.v('fn_now');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', null, 'punch_in', now() - interval '10 hours', 'late entry')$$, 'That day is in a locked or exported pay period.', 'no correction inside a locked period');
select is((public.hr_admin_period_set_status(pg_temp.v('fn_now'), 'open'))->>'status', 'open', 'the period unlocks again');
select lives_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000006', pg_temp.v('dee_last'), 'void', null, 'Entered by mistake')$$, 'HR voids a punch');
select pg_temp.su();
select is((select count(*) from hr.time_events where supersedes = pg_temp.v('eve_out')), 1::bigint, 'the correction supersedes the original');
select is((select state from hr.time_state('c0000000-0000-0000-0000-000000000003')), 'punch_out', 'state follows the corrected punch');
select is((select count(*) from hr.shifts('c0000000-0000-0000-0000-000000000006', '2027-04-03', '2027-04-03') where not is_open), 0::bigint, 'the voided punch-out leaves that shift open');

-- ---------------------------------------------------------------- periods: fortnightly 14 days and contiguous, monthly month-exact
select is((select count(*) from hr.pay_periods where schedule_id = pg_temp.v('fn') and end_date - start_date <> 13), 0::bigint, 'every fortnightly period is 14 days');
select is((select count(*) from (select start_date, lag(end_date) over (order by start_date) prev from hr.pay_periods where schedule_id = pg_temp.v('fn')) x where prev is not null and start_date <> prev + 1), 0::bigint, 'fortnightly periods are contiguous');
select is((select count(*) from hr.pay_periods where schedule_id = pg_temp.v('fn') and start_date between '2026-01-01' and '2026-12-31'), 26::bigint, '26 fortnightly periods start in 2026');
select is((select count(*) from hr.pay_periods where schedule_id = pg_temp.v('fn') and extract(isodow from start_date) <> 1), 0::bigint, 'fortnightly periods start on a Monday');
select is((select count(*) from hr.pay_periods where schedule_id = pg_temp.v('fn') and pay_date <> end_date + 3), 0::bigint, 'pay date = end + offset');
select is((select count(*) from hr.pay_periods where schedule_id = pg_temp.v('mo') and (extract(day from start_date) <> 1 or end_date <> (start_date + interval '1 month - 1 day')::date)), 0::bigint, 'monthly periods cover each month exactly');
select is((select count(*) from (select start_date, lag(end_date) over (order by start_date) prev from hr.pay_periods where schedule_id = pg_temp.v('mo')) x where prev is not null and start_date <> prev + 1), 0::bigint, 'monthly periods are contiguous');
select is((select count(*) from hr.pay_periods where schedule_id = pg_temp.v('mo') and start_date between '2026-01-01' and '2026-12-31'), 12::bigint, '12 monthly periods in 2026');
select cmp_ok((select max(start_date) from hr.pay_periods where schedule_id = pg_temp.v('fn')), '>=', (hr.local_date(now()) + interval '11 months')::date, 'periods exist about a year ahead');
select is((select count(*) from hr.pay_periods where schedule_id in (select id from hr.pay_schedules where name = 'Fortnightly') and start_date = '2026-11-16'), 1::bigint, 'the seeded Fortnightly schedule starts 2026-11-16');
select is((select count(*) from hr.pay_periods where schedule_id in (select id from hr.pay_schedules where name = 'Monthly') and start_date = '2026-12-01'), 1::bigint, 'the seeded Monthly schedule starts 2026-12-01');

-- ---------------------------------------------------------------- public holidays
-- the holidays this RTO sees: its own, and the official ones it has not replaced or removed (the official list is shared by every RTO)
create temp view shown_holidays as select h.* from hr.public_holidays h where h.tenant_id = current_setting('zz.slit')::uuid or (h.tenant_id is null and not exists (select 1 from hr.holiday_hidden x where x.holiday_id = h.id and x.tenant_id = current_setting('zz.slit')::uuid));
grant select on shown_holidays to public;
-- the holiday-sync function hands its lists over with the server key, never the browser
create function pg_temp.sync_finish(p_run bigint, p_result jsonb) returns jsonb language sql security definer as $f$ select public.hr_holiday_sync_finish(p_run, p_result) $f$;
select is(has_function_privilege('authenticated', 'public.hr_holiday_sync_finish(bigint, jsonb)', 'execute'), false, 'a signed-in browser cannot hand in a holiday list itself');
select is((select count(distinct holiday_date) from shown_holidays where state = 'VIC' and holiday_date in ('2026-01-01','2026-01-26','2026-03-09','2026-04-03','2026-04-04','2026-04-05','2026-04-06','2026-04-25','2026-06-08','2026-11-03','2026-12-25','2026-12-26','2026-12-28')), 13::bigint, 'the 13 Victorian dates of 2026 are seeded');
select is((select count(distinct holiday_date) from shown_holidays where state = 'VIC' and holiday_date in ('2027-01-01','2027-01-26','2027-03-08','2027-03-26','2027-03-27','2027-03-28','2027-03-29','2027-04-25','2027-06-14','2027-11-02','2027-12-25','2027-12-26','2027-12-27','2027-12-28')), 14::bigint, 'the 14 Victorian dates of 2027 are seeded (Christmas and Boxing Day on the weekend)');
select is((select count(*) from shown_holidays where status <> 'review' and holiday_date in ('2026-01-01','2026-01-26','2026-03-09','2026-04-03','2026-04-04','2026-04-05','2026-04-06','2026-04-25','2026-06-08','2026-11-03','2026-12-25','2026-12-26','2026-12-28')), 0::bigint, 'every seeded 2026 holiday waits for HR to confirm it');
select is((select count(*) from shown_holidays where holiday_date in ('2026-04-27', '2027-04-26')), 0::bigint, 'ANZAC Day gets no substitute day in Victoria');
select is(hr.is_public_holiday('2026-12-25'), false, 'a holiday under review does not count yet');
insert into t select 'xmas', id::text from shown_holidays where holiday_date = '2026-12-25' and state = 'VIC';
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_admin_holiday_save(pg_temp.v('xmas'), '{"status":"confirmed"}'))->>'status', 'confirmed', 'HR confirms Christmas Day');
select throws_ok($$select public.hr_admin_holiday_save(null, '{"date":"2026-12-25","name":"Christmas Day"}')$$, 'That holiday is already listed for this date.', 'duplicate holiday refused');
insert into t select 'gf', (public.hr_admin_holiday_save(null, '{"date":"2026-09-25","name":"Friday before the AFL Grand Final","status":"confirmed"}'))->>'id';
select is(jsonb_array_length(public.hr_public_holidays('2026-09-01', '2026-09-30')), 1, 'HR adds the Grand Final Friday by hand');
select is((public.hr_admin_holiday_delete(pg_temp.v('gf')))->>'id', pg_temp.v('gf')::text, 'HR deletes a holiday');
select pg_temp.su();
select is(hr.is_public_holiday('2026-12-25'), true, 'a confirmed holiday counts');

-- ---------------------------------------------------------------- overtime maths (fortnightly, full-time, salary)
-- Eve's period holding 2026-10-14 (test fortnightly schedule): 10 x 8 h Mon-Fri = 80 h against 76 ordinary hours.
insert into t select 'p_oct', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('fn') and date '2026-10-14' between p.start_date and p.end_date;
insert into t select 'p_oct_start', start_date::text from hr.pay_periods where id = pg_temp.v('p_oct');
insert into t select 'p_oct_end', end_date::text from hr.pay_periods where id = pg_temp.v('p_oct');
select pg_temp.shift('c0000000-0000-0000-0000-000000000003', d::date, '09:00', '17:00') from generate_series(pg_temp.d('p_oct_start'), pg_temp.d('p_oct_end'), interval '1 day') d where extract(isodow from d) between 1 and 5;
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'workedHours', '80.00', 'ten 8-hour days = 80 worked hours');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'ordinaryHours', '76.00', 'fortnightly ordinary hours = 38 x 2');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'overtimeHours', '4.00', 'overtime = 80 - 76');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'estimatedGross', '3846.15', 'salary estimate = 100000 / 26');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'approvable', 'true', 'no open shift or bad flag: approvable');
-- A confirmed holiday on a usual work day adds ordinary hours (paid), so overtime grows by 7.6.
insert into hr.public_holidays(holiday_date, name, state, status) values (pg_temp.d('p_oct_start') + 1, 'Test holiday', 'VIC', 'confirmed');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'holidayHours', '7.60', 'a confirmed holiday on a work day pays 7.6 hours');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'overtimeHours', '11.60', 'worked + holiday - ordinary = overtime');
select is((select flags from hr.shifts('c0000000-0000-0000-0000-000000000003', pg_temp.d('p_oct_start') + 1, pg_temp.d('p_oct_start') + 1)), '{public_holiday}'::text[], 'a shift on the holiday is flagged');

-- ---------------------------------------------------------------- overtime maths (monthly, part-time, hourly)
insert into t select 'p_sep', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('mo') and date '2026-09-15' between p.start_date and p.end_date;
select pg_temp.shift('c0000000-0000-0000-0000-000000000004', d::date, '09:00', '15:00') from generate_series(date '2026-09-01', date '2026-09-30', interval '1 day') d where extract(isodow from d) between 1 and 3;
select is(pg_temp.summary('p_sep', 'c0000000-0000-0000-0000-000000000004')->>'ordinaryHours', '82.33', 'monthly ordinary hours = 19 x 52 / 12');
select is(pg_temp.summary('p_sep', 'c0000000-0000-0000-0000-000000000004')->>'workedHours', '84.00', '14 x 6 h = 84 worked hours in September 2026');
select is(pg_temp.summary('p_sep', 'c0000000-0000-0000-0000-000000000004')->>'overtimeHours', '1.67', 'part-time overtime = 84 - 82.33');
select is(pg_temp.summary('p_sep', 'c0000000-0000-0000-0000-000000000004')->>'estimatedGross', '3360.00', 'hourly estimate = 84 x 40');

-- ---------------------------------------------------------------- leave: balances, requests, decisions
insert into t select 'annual', id::text from hr.leave_types where code = 'annual';
insert into t select 'personal', id::text from hr.leave_types where code = 'personal';
insert into t select 'lsl', id::text from hr.leave_types where code = 'long_service';
insert into t select 'compassionate', id::text from hr.leave_types where code = 'compassionate';
insert into t select 'unpaid', id::text from hr.leave_types where code = 'unpaid';
-- The requests are for coming days, so the dates never expire: Monday to Wednesday of the first week at least two weeks away in which
-- those days and the next Monday are no public holidays (Melbourne's date, as the system uses).
insert into t select 'leave_mon', min(d)::date::text from generate_series(hr.local_date(now()) + 14, hr.local_date(now()) + 120, interval '1 day') d
 where extract(isodow from d) = 1 and not exists (select 1 from shown_holidays h where h.holiday_date in (d::date, d::date + 1, d::date + 2, d::date + 7));
select is((select count(*) from hr.leave_types where is_active), 8::bigint, 'eight leave types seeded');
select is((hr.policy_for(pg_temp.v('annual'), hr.local_date(now()))).hours_per_year, 152::numeric, 'annual leave policy: 152 hours a year');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((select (b->>'balanceHours')::numeric from jsonb_array_elements((public.hr_leave_my())->'balances') b where b->>'code' = 'annual'), 0::numeric, 'annual balance starts at zero');
select is((select (b->>'availableHours')::numeric from jsonb_array_elements((public.hr_leave_my())->'balances') b where b->>'code' = 'fdv'), 76::numeric, 'family and domestic violence leave: 10 days available in full');
select is((select (b->>'availableHours')::numeric from jsonb_array_elements((public.hr_leave_my())->'balances') b where b->>'code' = 'long_service'), 0::numeric, 'long service leave: nothing available before 7 years');
select throws_ok($$select public.hr_leave_request(jsonb_build_object('leaveTypeId', pg_temp.v('annual'), 'startDate', pg_temp.d('leave_mon'), 'endDate', pg_temp.d('leave_mon') + 1, 'unit', 'days', 'quantity', 2))$$,
 'Not enough annual leave available (0 hours left).', 'paid leave needs a balance');
select throws_ok($$select public.hr_leave_request(jsonb_build_object('leaveTypeId', pg_temp.v('compassionate'), 'startDate', pg_temp.d('leave_mon'), 'endDate', pg_temp.d('leave_mon') + 2, 'unit', 'days', 'quantity', 3))$$,
 'Compassionate leave allows up to 2.00 days per occasion.', 'compassionate leave: 2 days per occasion');
select throws_ok($$select public.hr_leave_request(jsonb_build_object('leaveTypeId', pg_temp.v('lsl'), 'startDate', pg_temp.d('leave_mon'), 'unit', 'days', 'quantity', 1))$$,
 'Long service leave can be taken after 7.0 years of service.', 'long service leave waits for 7 years');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.hr_admin_leave_adjust('c0000000-0000-0000-0000-000000000003', pg_temp.v('annual'), 40, 'Opening balance from the old HRMS', 'opening')$$, 'HR enters an opening balance');
select throws_ok($$select public.hr_admin_leave_adjust('c0000000-0000-0000-0000-000000000003', pg_temp.v('annual'), 5, '')$$, 'Write a reason of at least 5 characters.', 'an adjustment needs a reason');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
insert into t select 'lr1', (public.hr_leave_request(jsonb_build_object('leaveTypeId', pg_temp.v('annual'), 'startDate', pg_temp.d('leave_mon'), 'endDate', pg_temp.d('leave_mon') + 1, 'unit', 'days', 'quantity', 2, 'note', 'Short break')))->>'id';
select is((select r->>'status' from jsonb_array_elements((public.hr_leave_my())->'requests') r where r->>'id' = pg_temp.v('lr1')::text), 'pending', 'an employee request is pending');
select is((select (r->>'hours')::numeric from jsonb_array_elements((public.hr_leave_my())->'requests') r where r->>'id' = pg_temp.v('lr1')::text), 15.20::numeric, '2 days = 15.2 hours at 7.6 a day');
select throws_ok($$select public.hr_leave_request(jsonb_build_object('leaveTypeId', pg_temp.v('unpaid'), 'startDate', pg_temp.d('leave_mon') + 1, 'unit', 'days', 'quantity', 1))$$,
 'There is already a leave request covering one of those days.', 'overlapping requests are refused');
-- LEAVE-AU (owner 2026-12-06): leave is decided by CMS staff or the person's manager, never their own (hr.require_leave_decider)
select throws_ok($$select public.hr_leave_decide(pg_temp.v('lr1'), 'approved')$$, '42501', 'You cannot approve your own leave.', 'the employee cannot approve their own request');
select pg_temp.as('b0000000-0000-0000-0000-000000000005');
select throws_ok($$select public.hr_leave_decide(pg_temp.v('lr1'), 'approved')$$, '42501', 'Only staff with CMS access or the person''s manager can do this.', 'an unrelated employee cannot approve');
select throws_ok($$select public.hr_leave_list()$$, 'Only HR or a manager can see this.', 'an unrelated employee sees no team list');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select is(jsonb_array_length((public.hr_leave_list('pending'))->'requests'), 1, 'the manager sees the pending request of a report');
select is((public.hr_leave_decide(pg_temp.v('lr1'), 'approved', 'Enjoy'))->>'status', 'approved', 'the manager approves');
select pg_temp.su();
select is(hr.leave_balance('c0000000-0000-0000-0000-000000000003', pg_temp.v('annual')), 24.80::numeric, 'approved leave is taken from the balance: 40 - 15.2');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((public.hr_leave_cancel(pg_temp.v('lr1')))->>'status', 'cancelled', 'the employee cancels approved leave that has not started');
select pg_temp.su();
select is(hr.leave_balance('c0000000-0000-0000-0000-000000000003', pg_temp.v('annual')), 40.00::numeric, 'cancelling gives the hours back');
-- The manager's own leave: the manager cannot approve it; HR can.
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
insert into t select 'lr2', (public.hr_leave_request(jsonb_build_object('leaveTypeId', pg_temp.v('unpaid'), 'startDate', pg_temp.d('leave_mon') + 7, 'unit', 'days', 'quantity', 1)))->>'id';
select throws_ok($$select public.hr_leave_decide(pg_temp.v('lr2'), 'approved')$$, '42501', 'You cannot approve your own leave.', 'a manager cannot approve their own leave');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_leave_decide(pg_temp.v('lr2'), 'rejected', 'Busy week'))->>'status', 'rejected', 'HR rejects the manager''s request');
select is((public.hr_admin_leave_add('c0000000-0000-0000-0000-000000000004', jsonb_build_object('leaveTypeId', pg_temp.v('unpaid'), 'startDate', '2026-09-07', 'unit', 'days', 'quantity', 1)))->>'status', 'approved', 'an HR entry is approved at once');
select lives_ok($$select public.hr_admin_leave_add('c0000000-0000-0000-0000-000000000003', jsonb_build_object('leaveTypeId', pg_temp.v('annual'), 'startDate', pg_temp.d('p_oct_start') + 2, 'unit', 'days', 'quantity', 1))$$, 'HR records a day of annual leave inside the October period');
select pg_temp.su();
select is(pg_temp.summary('p_sep', 'c0000000-0000-0000-0000-000000000004')->>'unpaidLeaveHours', '6.33', 'the unpaid day shows on the monthly timesheet at the daily hours');
select is(pg_temp.summary('p_sep', 'c0000000-0000-0000-0000-000000000004')->>'overtimeHours', '1.67', 'unpaid leave does not count towards overtime');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'paidLeaveHours', '7.60', 'the paid leave day shows on the timesheet');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'countedHours', '95.20', 'counted = 80 worked + 7.6 leave + 7.6 holiday');
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->>'overtimeHours', '19.20', 'overtime = 95.2 - 76');
select is(hr.leave_balance('c0000000-0000-0000-0000-000000000003', pg_temp.v('annual')), 32.40::numeric, 'the HR entry is taken from the balance');

-- ---------------------------------------------------------------- approvals, lock, accrual, export
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select throws_ok($$select public.hr_timesheet_decide(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000003', 'approved')$$, 'You cannot approve your own record.', 'no self-approval of a timesheet');
select throws_ok($$select public.hr_period_timesheets(pg_temp.v('p_oct'))$$, 'Only HR or a manager can see this.', 'an employee cannot list timesheets');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select is(jsonb_array_length((public.hr_period_timesheets(pg_temp.v('p_oct')))->'employees'), 1, 'the manager sees only their reports on the fortnightly period (Eve, not themselves)');
select is((select e->>'canDecide' from jsonb_array_elements((public.hr_period_timesheets(pg_temp.v('p_oct')))->'employees') e), 'true', 'the manager may decide for a report');
select throws_ok($$select public.hr_timesheet_decide(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000002', 'approved')$$, 'You cannot approve your own record.', 'a manager cannot approve their own timesheet');
select pg_temp.su();
-- An open shift blocks approval.
insert into t select 'eve_stray', pg_temp.punch('c0000000-0000-0000-0000-000000000003', 'punch_in', hr.local_midnight(pg_temp.d('p_oct_end')) + interval '9 hours')::text;
select is(pg_temp.summary('p_oct', 'c0000000-0000-0000-0000-000000000003')->'flags' ? 'missing_punch_out', true, 'the old open shift is flagged missing_punch_out');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_timesheet_decide(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000003', 'approved')$$, 'The timesheet has an open shift; punch out or correct it first.', 'an open shift blocks approval');
select lives_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', pg_temp.v('eve_stray'), 'void', null, 'Did not work that day')$$, 'the manager voids the stray punch-in');
select is((public.hr_timesheet_decide(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000003', 'approved', 'Looks right'))->'approval'->>'status', 'approved', 'the manager approves Eve''s October timesheet');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_admin_xero_export(pg_temp.v('p_oct'))$$, 'Lock the period before exporting it.', 'export needs a locked period');
select throws_ok($$select public.hr_admin_period_set_status(pg_temp.v('p_oct'), 'locked')$$, 'Approve everyone before locking. Not approved: Mary Manager.', 'not while somebody is not approved');
select is((public.hr_timesheet_decide(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000002', 'approved', 'Did not work this fortnight'))->'approval'->>'status', 'approved', 'HR approves the manager''s (empty) timesheet, with the reason');
select is((public.hr_admin_period_set_status(pg_temp.v('p_oct'), 'locked'))->>'status', 'locked', 'HR locks the October period');
select pg_temp.su();
-- Accrual on lock for the approved timesheet: counted hours capped at ordinary (76), never overtime.
select is((select hours from hr.leave_ledger where period_id = pg_temp.v('p_oct') and profile_id = 'c0000000-0000-0000-0000-000000000003' and leave_type_id = pg_temp.v('annual')), 5.85::numeric, 'annual accrual = 152 / 1976 x 76 (capped at ordinary hours, never on overtime)');
select is((select hours from hr.leave_ledger where period_id = pg_temp.v('p_oct') and profile_id = 'c0000000-0000-0000-0000-000000000003' and leave_type_id = pg_temp.v('personal')), 2.92::numeric, 'personal accrual = 76 / 1976 x 76');
select is((select hours from hr.leave_ledger where period_id = pg_temp.v('p_oct') and profile_id = 'c0000000-0000-0000-0000-000000000003' and leave_type_id = pg_temp.v('lsl')), 1.27::numeric, 'long service accrual = 1/60 x 76');
-- a period locked before this rule can still have somebody not approved
select pg_temp.su();
delete from hr.leave_ledger where period_id = pg_temp.v('p_oct') and profile_id = 'c0000000-0000-0000-0000-000000000002';
delete from hr.timesheet_approvals where period_id = pg_temp.v('p_oct') and profile_id = 'c0000000-0000-0000-0000-000000000002';
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
-- ATTENDANCE-APPROVALS (2026-12-24): a reason has at least 5 characters, checked first
select throws_ok($$select public.hr_admin_time_correct('c0000000-0000-0000-0000-000000000003', null, 'punch_in', pg_temp.mel(pg_temp.d('p_oct_start') || ' 08:00'), 'Came in late')$$, '22023', 'That day is in a locked or exported pay period.', 'corrections refused once locked');
select throws_ok($$select public.hr_admin_xero_export(pg_temp.v('p_oct'))$$, 'Not yet approved: Mary Manager.', 'export refused until everyone on the schedule is approved');
select is((public.hr_admin_period_set_status(pg_temp.v('p_oct'), 'open'))->>'status', 'open', 'HR unlocks the period');
select pg_temp.su();
select is((select count(*) from hr.leave_ledger where period_id = pg_temp.v('p_oct')), 0::bigint, 'unlocking removes the accruals');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select pg_temp.su();
update hr.pay_periods set status = 'locked', locked_at = now() where id = pg_temp.v('p_oct');
select hr.accrue_period(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000003');
select is((select count(*) from hr.leave_ledger where period_id = pg_temp.v('p_oct') and entry_kind = 'accrual'), 3::bigint, 're-locking accrues once (three types)');
-- Approving after the lock accrues too; export then needs every Xero id.
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_timesheet_decide(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000002', 'approved', 'Did not work this fortnight'))->'approval'->>'status', 'approved', 'HR approves the manager''s (empty) timesheet');
select lives_ok($$select public.hr_admin_employee_pay_save('c0000000-0000-0000-0000-000000000002', jsonb_build_object('payScheduleId', pg_temp.v('fn'), 'payBasis', 'salary', 'rate', 130000, 'xeroEmployeeId', ''))$$, 'the manager loses the Xero id for a moment');
select throws_ok($$select public.hr_admin_xero_export(pg_temp.v('p_oct'))$$, 'Missing Xero employee id: Mary Manager.', 'export refused without every Xero employee id');
select lives_ok($$select public.hr_admin_employee_pay_save('c0000000-0000-0000-0000-000000000002', jsonb_build_object('payScheduleId', pg_temp.v('fn'), 'payBasis', 'salary', 'rate', 130000, 'xeroEmployeeId', 'X-MARY'))$$, 'the Xero id is back');
insert into t select 'xero', (public.hr_admin_xero_export(pg_temp.v('p_oct')))->>'id';
select throws_ok($$select public.hr_admin_period_set_status(pg_temp.v('p_oct'), 'open')$$, 'This period was exported to Xero and is final.', 'an exported period is final');
select throws_ok($$select public.hr_admin_xero_export(pg_temp.v('p_oct'))$$, 'This period was already exported.', 'no second export');
select throws_ok($$select public.hr_timesheet_decide(pg_temp.v('p_oct'), 'c0000000-0000-0000-0000-000000000003', 'rejected')$$, 'This period was exported to Xero and is final.', 'no decision after export');
select is((select count(*) from jsonb_array_elements(public.hr_admin_xero_exports()) x where x->>'id' = pg_temp.v('xero')::text), 1::bigint, 'the export is listed');
select pg_temp.su();
select is((select status from hr.pay_periods where id = pg_temp.v('p_oct')), 'exported', 'the period is exported');
select is((select (x.lines->0)->>'employeeName' from hr.xero_exports x where x.id = pg_temp.v('xero')), 'Eve Fulltime', 'lines are ordered by employee');
select is((select sum((l->>'hours')::numeric) from hr.xero_exports x, jsonb_array_elements(x.lines) l where x.id = pg_temp.v('xero') and l->>'payItem' = 'Overtime'), 19.20::numeric, 'overtime lines total the period overtime');
select is((select sum((l->>'hours')::numeric) from hr.xero_exports x, jsonb_array_elements(x.lines) l where x.id = pg_temp.v('xero') and l->>'payItem' = 'Ordinary'), 60.80::numeric, 'ordinary lines = worked - overtime');
select is((select count(*) from hr.xero_exports x, jsonb_array_elements(x.lines) l where x.id = pg_temp.v('xero') and l->>'payItem' = 'Public Holiday'), 2::bigint, 'one public holiday line per employee on the schedule (Eve and Mary)');
select is((select count(*) from hr.xero_exports x, jsonb_array_elements(x.lines) l where x.id = pg_temp.v('xero') and l->>'payItem' = 'Annual leave'), 1::bigint, 'one annual leave line');
select is((select split_part(x.csv, chr(10), 1) from hr.xero_exports x where x.id = pg_temp.v('xero')), 'EmployeeId,EmployeeName,Date,PayItem,Hours,LeaveType', 'CSV header');
select is((select count(*) from hr.xero_exports x, jsonb_array_elements(x.lines) l where x.id = pg_temp.v('xero') and (l->>'date')::date not between pg_temp.d('p_oct_start') and pg_temp.d('p_oct_end')), 0::bigint, 'every line is dated inside the period');
-- Monthly export for Pat (approved by HR).
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_timesheet_decide(pg_temp.v('p_sep'), 'c0000000-0000-0000-0000-000000000004', 'approved', 'Started late in the month'))->'approval'->>'status', 'approved', 'HR approves the monthly timesheet');
select is((public.hr_admin_period_set_status(pg_temp.v('p_sep'), 'locked'))->>'status', 'locked', 'HR locks September');
select is((public.hr_admin_xero_export(pg_temp.v('p_sep')))->>'employeeCount', '1', 'the monthly export covers the one employee on the schedule');
select pg_temp.su();
select is((select hours from hr.leave_ledger where period_id = pg_temp.v('p_sep') and profile_id = 'c0000000-0000-0000-0000-000000000004' and leave_type_id = pg_temp.v('annual')), 6.33::numeric, 'part-time accrual pro-rated by ordinary hours: 152 / 1976 x 82.33');
select is((select sum((l->>'hours')::numeric) from hr.xero_exports x, jsonb_array_elements(x.lines) l where x.period_id = pg_temp.v('p_sep') and l->>'payItem' = 'Overtime'), 1.67::numeric, 'monthly overtime exported');

-- ---------------------------------------------------------------- the employee's own views and privileges
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((public.hr_my_timesheet(pg_temp.v('p_oct')))->'summary'->>'overtimeHours', '19.20', 'the employee sees their own period summary');
select is((public.hr_my_timesheet())->>'today', (now() at time zone 'Australia/Melbourne')::date::text, 'the default period is picked by today in the HR timezone, not UTC (20261113090000)');
select throws_ok($$select public.hr_my_timesheet(pg_temp.v('p_sep'))$$, 'Pay period not found.', 'another schedule''s period is not theirs');
select is(jsonb_array_length((public.hr_time_my_shifts(pg_temp.d('p_oct_start'), pg_temp.d('p_oct_end')))->'shifts'), 10, 'my shifts lists the ten October shifts');
select throws_ok($$select public.hr_admin_employee_punches('c0000000-0000-0000-0000-000000000004', '2026-09-01', '2026-09-30')$$, 'Only HR or the person''s manager can do this.', 'an employee cannot read a colleague''s punches');
select throws_ok($$select * from hr.time_events$$, '42501', null, 'no direct table access for authenticated');
select throws_ok($$select * from hr.leave_ledger$$, '42501', null, 'no direct ledger access for authenticated');
select throws_ok($$select * from hr.employee_pay$$, '42501', null, 'no direct pay access for authenticated');
select throws_ok($$select hr.leave_balance('c0000000-0000-0000-0000-000000000003', pg_temp.v('annual'))$$, '42501', null, 'no direct hr function access for authenticated');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select is(jsonb_array_length((public.hr_admin_employee_punches('c0000000-0000-0000-0000-000000000004', '2026-09-01', '2026-09-30'))->'shifts'), 14, 'the manager reads a report''s punches');
select throws_ok($$select public.hr_admin_employee_punches('c0000000-0000-0000-0000-000000000005', '2026-09-01', '2026-09-30')$$, 'Only HR or the person''s manager can do this.', 'the manager cannot read a non-report');
select is(jsonb_array_length((public.hr_my_team())->'reports'), 3, 'the manager''s team has three reports');
select is((public.hr_my_team())->>'isManager', 'true', 'the manager is a manager');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((public.hr_my_team())->>'isManager', 'false', 'an employee is not a manager');
select is(jsonb_array_length((public.hr_my_team())->'reports'), 0, 'an employee has no reports');
select throws_ok($$select public.hr_admin_schedules()$$, 'Only an administrator can do this.', 'schedules are admin only');
select pg_temp.su();

-- ---------------------------------------------------------------- admin sidebar rows
select is((select string_agg(id || ':' || route, ',' order by sort_order) from public.admin_menu_items where parent_id = 'staff' and is_enabled and sort_order >= 40),
 'staff_timesheets:/admin/staff/timesheets,staff_leave:/admin/staff/leave,staff_pay_schedules:/admin/staff/pay-schedules,staff_locations:/admin/staff/locations,staff_holidays:/admin/staff/holidays,staff_xero:/admin/staff/payroll,staff_templates:/admin/staff/templates',
 'the HRMS menu rows in order (Templates added by 20261111100000, Locations by 20261113090000)');

-- ---------------------------------------------------------------- public holiday sync (20261113150000): seeds adopted, upsert, no duplicates, manual kept, demote, failure
create function pg_temp.n(text) returns bigint language sql stable as $$ select v::bigint from t where k = $1 $$;
create function pg_temp.svc() returns void language plpgsql as $$ begin execute 'set local role service_role'; perform set_config('request.jwt.claim.role', 'service_role', true); perform set_config('request.jwt.claims', '{"role":"service_role"}', true); end $$;
create function pg_temp.vic2026(p_gf boolean) returns jsonb language sql immutable as $$
 select jsonb_build_array(
  jsonb_build_object('date','2026-01-01','name','New Year''s Day'), jsonb_build_object('date','2026-01-26','name','Australia Day'), jsonb_build_object('date','2026-03-09','name','Labour Day'),
  jsonb_build_object('date','2026-04-03','name','Good Friday'), jsonb_build_object('date','2026-04-04','name','Saturday before Easter Sunday'), jsonb_build_object('date','2026-04-05','name','Easter Sunday'),
  jsonb_build_object('date','2026-04-06','name','Easter Monday'), jsonb_build_object('date','2026-04-25','name','ANZAC Day'), jsonb_build_object('date','2026-06-08','name','King''s Birthday'),
  jsonb_build_object('date','2026-11-03','name','Melbourne Cup Day','note','First Tuesday in November'), jsonb_build_object('date','2026-12-25','name','Christmas Day'),
  jsonb_build_object('date','2026-12-26','name','Boxing Day'), jsonb_build_object('date','2026-12-28','name','Boxing Day (additional day)'))
  || case when p_gf then jsonb_build_array(jsonb_build_object('date','2026-09-25','name','Friday before the AFL Grand Final')) else '[]'::jsonb end $$;
create function pg_temp.vic2027(p_gf_tentative boolean) returns jsonb language sql immutable as $$
 select jsonb_build_array(
  jsonb_build_object('date','2027-01-01','name','New Year''s Day'), jsonb_build_object('date','2027-01-26','name','Australia Day'), jsonb_build_object('date','2027-03-08','name','Labour Day'),
  jsonb_build_object('date','2027-03-26','name','Good Friday'), jsonb_build_object('date','2027-03-27','name','Saturday before Easter Sunday'), jsonb_build_object('date','2027-03-28','name','Easter Sunday'),
  jsonb_build_object('date','2027-03-29','name','Easter Monday'), jsonb_build_object('date','2027-04-25','name','ANZAC Day'), jsonb_build_object('date','2027-06-14','name','King''s Birthday'),
  jsonb_build_object('date','2027-11-02','name','Melbourne Cup Day'), jsonb_build_object('date','2027-12-25','name','Christmas Day'), jsonb_build_object('date','2027-12-26','name','Boxing Day'),
  jsonb_build_object('date','2027-12-27','name','Christmas Day (additional day)'), jsonb_build_object('date','2027-12-28','name','Boxing Day (additional day)'),
  jsonb_build_object('date','2027-09-24','name','Friday before the AFL Grand Final','tentative', p_gf_tentative)) $$;
select is((select count(*) from shown_holidays where source = 'seed'), 26::bigint, 'the seeded holidays are marked seed (Christmas 2026, confirmed by hand above, became manual)');
select is((select source from shown_holidays where holiday_date = '2026-12-25' and state = 'VIC'), 'manual', 'a holiday edited by hand is manual');
select is((select count(*) from public.system_tick_tasks where task = 'hr-holiday-sync' and enabled and kind = 'weekly' and weekday = 1), 1::bigint, 'the weekly holiday sync task (system-tick) exists and is on, Mondays');
select is(public.hr_holiday_sync_dispatch() is null, not exists (select 1 from vault.secrets where name = 'hr_retention_function_url'), 'the dispatcher calls nothing without the Vault secrets (and queues one pg_net call with them)');
update hr.public_holidays set name = 'Kings Birthday (old wording)' where holiday_date = '2026-06-08' and state = 'VIC';
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select throws_ok($$select public.hr_holiday_sync_begin()$$, 'Only an administrator can do this.', 'an employee cannot start a sync');
select throws_ok($$select public.hr_admin_holiday_sync_status()$$, 'Only an administrator can do this.', 'the sync status is admin only');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'run1', (public.hr_holiday_sync_begin())->>'id';
select is((public.hr_admin_holiday_sync_status())->'lastRun'->>'status', 'running', 'a started sync is running');
select throws_ok($$select public.hr_holiday_sync_begin()$$, 'A holiday sync is already running. Try again in a few minutes.', 'a second sync cannot start meanwhile');
insert into t select 'r1', (pg_temp.sync_finish(pg_temp.n('run1'), jsonb_build_object('ok', true, 'years', jsonb_build_object('2026', jsonb_build_object('source', 'nager', 'holidays', pg_temp.vic2026(true))))))::text;
select is((select v::jsonb->>'status' from t where k = 'r1'), 'ok', 'the first sync succeeds');
select is((select (v::jsonb->>'inserted') || '/' || (v::jsonb->>'updated') || '/' || (v::jsonb->>'keptManual') || '/' || (v::jsonb->>'demoted') from t where k = 'r1'), '1/13/0/0', 'Grand Final Friday added; 13 official seeds adopted and confirmed (the RTO''s own confirmed Christmas is its own copy, checked below); nothing demoted');
select pg_temp.su();
select is((select count(*) from shown_holidays where state = 'VIC' and not is_optional and extract(year from holiday_date) = 2026 and holiday_date <> pg_temp.d('p_oct_start') + 1), 14::bigint, 'no duplicate rows: 14 dates for 2026');
select is((select name || '/' || source || '/' || status || '/' || sync_source from shown_holidays where holiday_date = '2026-06-08'), 'King''s Birthday/api/confirmed/nager', 'a seed adopts the official name, becomes api and confirmed');
select is((select name || '/' || source || '/' || status from shown_holidays where holiday_date = '2026-12-25'), 'Christmas Day/manual/confirmed', 'the hand-confirmed row is untouched');
select is((select note from shown_holidays where holiday_date = '2026-11-03'), 'First Tuesday in November', 'a note from the source replaces the seed note');
select is((select status || '/' || source from shown_holidays where holiday_date = '2026-09-25'), 'confirmed/api', 'Grand Final Friday is confirmed automatically');
select is(hr.is_public_holiday('2026-09-25'), true, 'and it counts');
-- The service role (the cron job) may run a sync too; the same list again changes nothing; 2027 arrives with a tentative Grand Final Friday.
select pg_temp.svc();
insert into t select 'run2', (public.hr_holiday_sync_begin())->>'id';
select pg_temp.su();
select is((select triggered_by from hr.holiday_sync_runs where id = pg_temp.n('run2')), 'cron', 'the service role starts a cron run');
select pg_temp.svc();
insert into t select 'r2', (pg_temp.sync_finish(pg_temp.n('run2'), jsonb_build_object('ok', true, 'years', jsonb_build_object(
 '2026', jsonb_build_object('source', 'nager', 'holidays', pg_temp.vic2026(true)), '2027', jsonb_build_object('source', 'nager', 'holidays', pg_temp.vic2027(true))))))::text;
select pg_temp.su();
select is((select (v::jsonb->>'inserted') || '/' || (v::jsonb->>'updated') || '/' || (v::jsonb->>'unchanged') || '/' || (v::jsonb->>'keptManual') from t where k = 'r2'), '1/14/14/0', 'second run: 2026 unchanged (14 official rows; the RTO''s own confirmed Christmas is its own copy, kept), 2027 seeds adopted, tentative Grand Final Friday added');
select is((select status || '/' || left(note, 14) from shown_holidays where holiday_date = '2027-09-24'), 'review/Tentative date', 'a tentative date waits at review');
select is(hr.is_public_holiday('2027-03-29'), true, 'Easter Monday 2027 is confirmed by the sync');
-- The source drops 2026 Grand Final Friday and declares 2027: demote (never delete) and promote.
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'run3', (public.hr_holiday_sync_begin())->>'id';
insert into t select 'r3', (pg_temp.sync_finish(pg_temp.n('run3'), jsonb_build_object('ok', true, 'years', jsonb_build_object(
 '2026', jsonb_build_object('source', 'nager', 'holidays', pg_temp.vic2026(false)), '2027', jsonb_build_object('source', 'nager', 'holidays', pg_temp.vic2027(false))))))::text;
select pg_temp.su();
select is((select (v::jsonb->>'demoted') || '/' || (v::jsonb->>'updated') from t where k = 'r3'), '1/1', 'one row demoted, one promoted');
select is((select status || '/' || left(note, 24) from shown_holidays where holiday_date = '2026-09-25'), 'review/Not in the nager list on', 'a holiday the source no longer lists goes back to review with a note, not deleted');
select is((select status || '/' || note from shown_holidays where holiday_date = '2027-09-24'), 'confirmed/', 'a declared date is confirmed and the tentative note is cleared');
-- A failed fetch changes nothing; a year that fails is recorded while the other is applied.
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'run4', (public.hr_holiday_sync_begin())->>'id';
insert into t select 'r4', (pg_temp.sync_finish(pg_temp.n('run4'), jsonb_build_object('ok', false, 'error', 'data.gov.au: timeout; Nager.Date: 503')))::text;
select is((select v::jsonb->>'status' || '/' || (v::jsonb->>'error') from t where k = 'r4'), 'failed/data.gov.au: timeout; Nager.Date: 503', 'a failed sync is recorded with its reason');
select is((public.hr_admin_holiday_sync_status())->'lastOk'->>'id', pg_temp.n('run3')::text, 'the last successful run is still run 3');
insert into t select 'run5', (public.hr_holiday_sync_begin())->>'id';
insert into t select 'r5', (pg_temp.sync_finish(pg_temp.n('run5'), jsonb_build_object('ok', true, 'years', jsonb_build_object('2026', jsonb_build_object('error', 'both sources down'), '2027', jsonb_build_object('source', 'nager', 'holidays', pg_temp.vic2027(false))))))::text;
select is((select v::jsonb->>'status' || '/' || (v::jsonb->'errors'->>'2026') from t where k = 'r5'), 'ok/both sources down', 'a year that could not be read is recorded while the other is applied');
select pg_temp.su();
select is((select count(*) from shown_holidays where state = 'VIC' and not is_optional and extract(year from holiday_date) = 2026 and holiday_date <> pg_temp.d('p_oct_start') + 1), 14::bigint, 'five runs later there are still 14 rows for 2026');
select is((select count(*) from shown_holidays where source = 'seed'), 0::bigint, 'every seed was adopted');

-- ---------------------------------------------------------------- holidays by hand: several at once, ranges, import, protection
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_admin_holidays_add('[]'::jsonb)$$, 'Add at least one holiday.', 'an empty list is refused');
select throws_ok($$select public.hr_admin_holidays_add('[{"name":"Backwards","startDate":"2027-04-06","endDate":"2027-04-05"}]'::jsonb)$$, 'Nothing was added. Fix these and try again: holiday 1: the last day is before the first day', 'a backwards range is refused');
select throws_ok($$select public.hr_admin_holidays_add('[{"name":"Too long","startDate":"2027-04-01","endDate":"2027-05-05"}]'::jsonb)$$, 'Nothing was added. Fix these and try again: holiday 1: a range can cover up to 31 days', 'a range over 31 days is refused');
insert into t select 'added', (public.hr_admin_holidays_add('[{"name":"Festival of Lights","startDate":"2027-04-05","endDate":"2027-04-06","isOptional":true,"note":"Two days"},
 {"name":"Lab Day","startDate":"2027-04-08","isOptional":true}, {"name":"Founders Day","startDate":"2027-04-09","isOptional":false,"status":"review"}]'::jsonb))::text;
select is((select (v::jsonb->>'inserted') || '/' || jsonb_array_length(v::jsonb->'holidays') from t where k = 'added'), '4/4', 'a two-day range and two single days make four rows');
select lives_ok($$select public.hr_admin_holidays_import('[{"date":"2027-12-24","name":"Christmas Eve","isOptional":true}]'::jsonb, 'confirmed')$$, 'the Excel import still works and keeps its Optional column');
select pg_temp.su();
select is((select count(*) from shown_holidays where is_optional and extract(year from holiday_date) = 2027), 4::bigint, 'four optional days in 2027 (two-day festival, Lab Day, imported Christmas Eve)');
select is((select string_agg(source || '/' || status, ',') from shown_holidays where name = 'Festival of Lights'), 'manual/confirmed,manual/confirmed', 'hand entries are manual and confirmed');
select is((select status from shown_holidays where name = 'Founders Day'), 'review', 'a public day may be added at review');
select is((select source || '/' || is_optional::text from shown_holidays where name = 'Christmas Eve'), 'import/true', 'imported rows are import, optional when the column says so');
insert into t select 'fol1', id::text from shown_holidays where name = 'Festival of Lights' and holiday_date = '2027-04-05';
insert into t select 'fol2', id::text from shown_holidays where name = 'Festival of Lights' and holiday_date = '2027-04-06';
insert into t select 'labday', id::text from shown_holidays where name = 'Lab Day';
insert into t select 'founders', id::text from shown_holidays where name = 'Founders Day';
insert into t select 'p_dst27', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('fn') and date '2027-04-04' between p.start_date and p.end_date;

-- ---------------------------------------------------------------- optional holidays: allowance, picks, approvals, limit
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((public.hr_optional_holidays_my(2027))->>'allowance', '0', 'no allowance until HR sets one');
select is(jsonb_array_length((public.hr_optional_holidays_my(2027))->'holidays'), 4, 'the employee sees the four optional days of 2027');
select throws_ok($$select public.hr_optional_holiday_pick(pg_temp.v('fol1'))$$, 'HR has not set an optional holiday allowance for 2027.', 'no pick without an allowance');
select throws_ok($$select public.hr_optional_holiday_pick(pg_temp.v('founders'))$$, 'That is a public holiday for everyone, not an optional one.', 'a public holiday cannot be picked');
select throws_ok($$select public.hr_admin_optional_rule_save(2027, '{"allowance":2,"isPaid":true}')$$, 'Only an administrator can do this.', 'only an admin sets the allowance');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_admin_optional_rule_save(2027, '{"allowance":2,"isPaid":true}'))->>'allowance', '2', 'HR allows two paid optional holidays in 2027');
select throws_ok($$select public.hr_admin_optional_rule_save(2027, '{"allowance":99}')$$, 'The allowance is how many optional holidays each employee may take in the year (0 to 30).', 'the allowance is bounded');
select is((select r->>'allowance' || '/' || (r->>'isSet') || '/' || (r->>'optionalHolidays') from jsonb_array_elements(public.hr_admin_optional_rules()) r where r->>'year' = '2027'), '2/true/4', 'the rules list shows the year');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
insert into t select 'oh1', (public.hr_optional_holiday_pick(pg_temp.v('fol1'), 'Family celebration'))->>'id';
insert into t select 'oh2', (public.hr_optional_holiday_pick(pg_temp.v('fol2')))->>'id';
select is((select r->>'status' from jsonb_array_elements((public.hr_optional_holidays_my(2027))->'requests') r where r->>'id' = pg_temp.v('oh1')::text), 'pending', 'a pick is pending');
select is((public.hr_optional_holidays_my(2027))->>'remaining', '0', 'two picks use the allowance');
select throws_ok($$select public.hr_optional_holiday_pick(pg_temp.v('labday'))$$, '2 optional holidays for 2027 already picked, the most allowed.', 'a third pick is refused');
select throws_ok($$select public.hr_optional_holiday_decide(pg_temp.v('oh1'), 'approved')$$, 'You cannot approve your own record.', 'no self-approval');
select pg_temp.as('b0000000-0000-0000-0000-000000000005');
select throws_ok($$select public.hr_optional_holiday_decide(pg_temp.v('oh1'), 'approved')$$, 'Only HR or the person''s manager can do this.', 'an unrelated employee cannot approve');
select throws_ok($$select public.hr_optional_holiday_list()$$, 'Only HR or a manager can see this.', 'an unrelated employee sees no list');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select is(jsonb_array_length((public.hr_optional_holiday_list('pending'))->'requests'), 2, 'the manager sees the two pending picks');
select is((public.hr_my_team())->>'pendingOptional', '2', 'the team badge counts them');
select is((public.hr_optional_holiday_decide(pg_temp.v('oh1'), 'approved', 'Enjoy'))->>'status', 'approved', 'the manager approves the first day');
select is((public.hr_optional_holiday_decide(pg_temp.v('oh2'), 'rejected', 'Too many away'))->>'status', 'rejected', 'and rejects the second');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is(((public.hr_optional_holidays_my(2027))->>'used') || '/' || ((public.hr_optional_holidays_my(2027))->>'remaining'), '1/1', 'a rejected pick gives the allowance back');
insert into t select 'oh3', (public.hr_optional_holiday_pick(pg_temp.v('labday')))->>'id';
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_optional_holiday_decide(pg_temp.v('oh3'), 'approved'))->>'status', 'approved', 'HR approves the third pick');
select throws_ok($$select public.hr_admin_optional_holiday_add('c0000000-0000-0000-0000-000000000003', pg_temp.v('fol2'))$$, '2 optional holidays for 2027 already picked, the most allowed.', 'HR cannot exceed the allowance either');
select is((public.hr_admin_optional_holiday_add('c0000000-0000-0000-0000-000000000004', pg_temp.v('labday'), 'Agreed in person'))->>'status', 'approved', 'an HR entry is approved at once');
select throws_ok($$select public.hr_admin_holiday_delete(pg_temp.v('fol1'))$$, '1 employee picked this optional holiday. Cancel those requests first.', 'a picked optional holiday cannot be deleted (the rejected pick does not count)');
select pg_temp.su();

-- ---------------------------------------------------------------- the timesheet, leave days and the Xero export across the DST end (Melbourne, 2027-04-04)
-- Eve: Sat 3 Apr 22:00 -> Sun 4 Apr 04:00 (7 h, clocks go back), Tue 6 and Wed 7 Apr 09:00-17:00; approved optional days Mon 5 and Thu 8 Apr;
-- Easter Monday 29 Mar is a confirmed public holiday in the same period. Ordinary = 76.
select pg_temp.shift('c0000000-0000-0000-0000-000000000003', date '2027-04-03', '22:00', '2027-04-04 04:00');
select pg_temp.shift('c0000000-0000-0000-0000-000000000003', date '2027-04-06', '09:00', '17:00');
select pg_temp.shift('c0000000-0000-0000-0000-000000000003', date '2027-04-07', '09:00', '17:00');
select is(pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->>'workedHours', '23.00', 'DST-end night shift is 7 h of elapsed time: 7 + 8 + 8');
select is(pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->>'holidayHours', '22.80', 'Easter Monday + two approved paid optional days = 3 x 7.6');
select is(pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->>'unpaidHolidayHours', '0.00', 'nothing unpaid while the rule says paid');
select is(pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->>'countedHours', '45.80', 'counted = 23 worked + 22.8 holidays');
select is((select string_agg(h->>'day' || ':' || (h->>'isOptional'), ',' order by h->>'day') from jsonb_array_elements(pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->'holidays') h), '2027-03-29:false,2027-04-05:true,2027-04-08:true', 'the timesheet lists the public and the optional days');
select is((select string_agg(day::text || ' ' || pay_item || ' ' || hours, ', ' order by day, pay_item) from hr.period_day_lines(pg_temp.v('p_dst27'), 'c0000000-0000-0000-0000-000000000003')),
 '2027-03-29 Public Holiday 7.60, 2027-04-03 Ordinary 7.00, 2027-04-05 Optional Holiday 7.60, 2027-04-06 Ordinary 8.00, 2027-04-07 Ordinary 8.00, 2027-04-08 Optional Holiday 7.60', 'export lines: the night shift on its start date with 7 h, optional days as Optional Holiday');
select is((select array_agg(d order by d) from hr.leave_dates('c0000000-0000-0000-0000-000000000003', '2027-04-05', '2027-04-09') d), array[date '2027-04-06', date '2027-04-07', date '2027-04-09'], 'leave days skip the approved optional holidays (and a public one)');
select is((select hr.leave_dates('c0000000-0000-0000-0000-000000000004', '2027-04-08', '2027-04-08')), date '2027-04-08', 'a single-day request on an optional holiday still stands on that day');
select is((select count(*) from hr.shifts('c0000000-0000-0000-0000-000000000003', '2027-04-05', '2027-04-05')), 0::bigint, 'an unpicked or picked optional day has no shift of its own');
-- Unpaid optional days: listed, not counted, exported as unpaid.
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.hr_admin_optional_rule_save(2027, '{"allowance":2,"isPaid":false}')$$, 'HR makes 2027 optional days unpaid');
select pg_temp.su();
select is((pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->>'holidayHours') || '/' || (pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->>'unpaidHolidayHours'), '7.60/15.20', 'unpaid optional days move out of the paid hours');
select is(pg_temp.summary('p_dst27', 'c0000000-0000-0000-0000-000000000003')->>'countedHours', '30.60', 'counted = 23 + Easter Monday only');
select is((select count(*) from hr.period_day_lines(pg_temp.v('p_dst27'), 'c0000000-0000-0000-0000-000000000003') where pay_item = 'Optional Holiday (unpaid)'), 2::bigint, 'unpaid optional days export as Optional Holiday (unpaid)');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.hr_admin_optional_rule_save(2027, '{"allowance":2,"isPaid":true}')$$, 'back to paid');
-- A change of an approved optional day reopens the timesheet approval; a locked period refuses changes; the export carries the days.
select is((public.hr_timesheet_decide(pg_temp.v('p_dst27'), 'c0000000-0000-0000-0000-000000000003', 'approved', 'Part of the fortnight only'))->'approval'->>'status', 'approved', 'HR approves Eve''s DST-end timesheet');
select is((public.hr_optional_holiday_cancel(pg_temp.v('oh3'), 'Needed at work'))->>'status', 'cancelled', 'HR cancels the Thursday');
select pg_temp.su();
select is((select count(*) from hr.timesheet_approvals where period_id = pg_temp.v('p_dst27') and profile_id = 'c0000000-0000-0000-0000-000000000003'), 0::bigint, 'the cancelled day reopened the approval');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
insert into t select 'oh4', (public.hr_optional_holiday_pick(pg_temp.v('labday')))->>'id';
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.hr_optional_holiday_decide(pg_temp.v('oh4'), 'approved')$$, 'HR approves it again');
select lives_ok($$select public.hr_timesheet_decide(pg_temp.v('p_dst27'), 'c0000000-0000-0000-0000-000000000003', 'approved', 'Part of the fortnight only')$$, 'and the timesheet again');
select lives_ok($$select public.hr_timesheet_decide(pg_temp.v('p_dst27'), 'c0000000-0000-0000-0000-000000000002', 'approved', 'Did not work this fortnight')$$, 'and the manager''s');
select throws_ok($$select public.hr_admin_period_set_status(pg_temp.v('p_dst27'), 'locked')$$, '22023', null, 'a period in the future cannot be locked');
select pg_temp.su();
update hr.pay_periods set status = 'locked', locked_at = now() where id = pg_temp.v('p_dst27');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_optional_holiday_cancel(pg_temp.v('oh4'))$$, 'That day is in a locked or exported pay period.', 'no change inside a locked period');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select throws_ok($$select public.hr_optional_holiday_pick(pg_temp.v('fol2'))$$, 'That day is in a locked or exported pay period.', 'no new pick inside a locked period either');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'xdst', (public.hr_admin_xero_export(pg_temp.v('p_dst27')))::text;
select is((select count(*) from jsonb_array_elements(v::jsonb->'lines') l where l->>'profileId' = 'c0000000-0000-0000-0000-000000000003' and l->>'payItem' = 'Optional Holiday' and (l->>'hours')::numeric = 7.6), 2::bigint, 'the Xero export carries both optional days at 7.6 h') from t where k = 'xdst';
select is((select (v::jsonb->>'csv') like '%2027-04-03,"Ordinary",7.00,%' and (v::jsonb->>'csv') like '%"Optional Holiday"%' from t where k = 'xdst'), true, 'the CSV dates the night shift on its start day and names the optional pay item');
select throws_ok($$select public.hr_admin_holiday_save(pg_temp.v('fol1'), '{"isOptional":false}')$$, 'Employees have picked this optional holiday. Cancel those requests before making it a public holiday.', 'a picked optional day cannot be turned public');
select pg_temp.su();
select is((select count(*) from shown_holidays where is_optional and source = 'manual' and extract(year from holiday_date) = 2027), 3::bigint, 'the syncs never touched the optional days');

-- ---------------------------------------------------------------- HR-CASUAL-LEAVE (owner 2026-12-30): casual staff build up no paid annual or personal leave
-- One fortnight, 9 to 22 November 2026 (anchor 2026-01-05). Cas is casual, Par part time, Ful full time, Mix full time until 15 November and casual from the 16th,
-- Nul has no job type, Sal is on a salary and casual from the 16th.
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, first_name, last_name, email, status) select ('ca500000-0000-0000-0000-00000000000' || n)::uuid, f, 'Casualcase', 'hrms.cas' || n || '@example.test', case when n = 7 then 'inactive' when n = 8 then 'applied' else 'active' end
  from unnest(array['Cas', 'Par', 'Ful', 'Mix', 'Nul', 'Sal', 'Ina', 'Onb']) with ordinality x(f, n);
alter table hr.staff_profiles enable trigger staff_status_guard;
create function pg_temp.c(n integer) returns uuid language sql immutable as $$ select ('ca500000-0000-0000-0000-00000000000' || n)::uuid $$;
insert into hr.employment(profile_id, job_title, employment_type, joining_date) select pg_temp.c(n), 'Trainer', case n when 1 then 'casual' when 2 then 'part_time' when 5 then null else 'full_time' end, date '2026-02-02' from generate_series(1, 6) n
  on conflict (profile_id) do update set employment_type = excluded.employment_type, joining_date = excluded.joining_date;
select is((select string_agg(coalesce(h.employment_type, '-') || ' ' || h.from_date, ', ' order by h.profile_id) from hr.employment_type_history h where h.profile_id in (select pg_temp.c(n) from generate_series(1, 6) n)),
  'casual -infinity, part_time -infinity, full_time -infinity, full_time -infinity, full_time -infinity', 'the first job type counts from the start; no job type keeps nothing');
update hr.staff_profiles set created_at = now() - interval '300 days' where last_name = 'Casualcase' and first_name <> 'Onb'; -- they work here already
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'cas_s', (public.hr_admin_schedule_save(null, '{"name":"Casual Fortnightly","frequency":"fortnightly","anchorDate":"2026-01-05","payDateOffsetDays":3}'))->>'id';
select public.hr_admin_employee_pay_save(pg_temp.c(n), jsonb_build_object('payScheduleId', pg_temp.v('cas_s'), 'payBasis', case n when 6 then 'salary' else 'hourly' end, 'rate', case n when 6 then 90000 else 40 end, 'ordinaryHoursWeek', case n when 2 then 20 else 38 end)) from generate_series(1, 6) n;
select pg_temp.su();
insert into t select 'cas_p', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('cas_s') and p.start_date = date '2026-11-09';
select pg_temp.shift(pg_temp.c(n), d::date, '09:00', case n when 2 then '13:00' when 3 then '17:00' when 4 then '17:00' else '13:00' end)
  from generate_series(1, 5) n, generate_series(date '2026-11-09', date '2026-11-20', interval '1 day') d where extract(isodow from d) < 6;
-- the change of job type is made today, then its day is set back into the period
update hr.employment set employment_type = 'casual' where profile_id in (pg_temp.c(4), pg_temp.c(6));
select is((select string_agg(h.employment_type || ' ' || case when h.from_date = '-infinity' then 'start' when h.from_date = hr.local_date(now()) then 'today' end, ', ' order by h.from_date) from hr.employment_type_history h where h.profile_id = pg_temp.c(6)), 'full_time start, casual today', 'a change of job type counts from today');
select is(hr.casual_on(pg_temp.c(6), hr.local_date(now()) - 1), false, 'the day before is still full time');
update hr.employment_type_history set from_date = '2026-11-16' where profile_id in (pg_temp.c(4), pg_temp.c(6)) and employment_type = 'casual';
create function pg_temp.earned(n integer) returns text language sql stable as $$
  select coalesce(string_agg(y.code || ' ' || l.hours, ', ' order by y.code), 'none') from hr.leave_ledger l join hr.leave_types y on y.id = l.leave_type_id where l.profile_id = pg_temp.c(n) and l.period_id = pg_temp.v('cas_p') and l.entry_kind = 'accrual' $$;
create function pg_temp.everyone() returns text language sql stable as $$ select string_agg(pg_temp.earned(n), ' | ' order by n) from generate_series(1, 6) n $$;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select public.hr_timesheet_decide(pg_temp.v('cas_p'), pg_temp.c(n), 'approved', 'Hours checked') from generate_series(1, 6) n;
select is(public.hr_admin_period_set_status(pg_temp.v('cas_p'), 'locked')->>'status', 'locked', 'the fortnight is locked; a missing job type stops nothing');
select pg_temp.su();
select is(pg_temp.earned(1), 'long_service 0.67', 'casual: no annual or personal leave, long service leave as before (40 / 60)');
select is(pg_temp.earned(2), 'annual 3.08, long_service 0.67, personal 1.54', 'part time: on 40 hours');
select is(pg_temp.earned(3), 'annual 5.85, long_service 1.27, personal 2.92', 'full time: on 76 of the 80 hours');
select is(pg_temp.earned(4), 'annual 3.08, long_service 1.27, personal 1.54', 'full time, casual from the second week: annual and personal only on the first 40 hours');
select is(pg_temp.earned(5), 'annual 3.08, long_service 0.67, personal 1.54', 'no job type: leave builds up as before');
select is(pg_temp.earned(6), 'annual 2.92, long_service 1.27, personal 1.46', 'a salary, casual from the second week: half the fortnight');
select is((select l.reason from hr.leave_ledger l where l.profile_id = pg_temp.c(4) and l.period_id = pg_temp.v('cas_p') and l.leave_type_id = pg_temp.v('annual')), 'Accrual for 2026-11-09 to 2026-11-22 on 40.00 ordinary hours', 'the entry says on how many hours');
insert into t select 'cas_all', pg_temp.everyone();
-- unlock and lock again: the same leave, also when somebody became casual since
update hr.employment set employment_type = 'casual' where profile_id = pg_temp.c(3);
select is(pg_temp.earned(3), 'annual 5.85, long_service 1.27, personal 2.92', 'becoming casual changes nothing that is locked');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select public.hr_admin_period_set_status(pg_temp.v('cas_p'), 'open');
select pg_temp.su();
select is(pg_temp.everyone(), 'none | none | none | none | none | none', 'unlocking takes off exactly what locking added');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select public.hr_admin_period_set_status(pg_temp.v('cas_p'), 'locked');
select pg_temp.su();
select is(pg_temp.everyone(), (select v from t where k = 'cas_all'), 'locked again: the same leave for everybody, each day with the job type of that day');

-- giving leave
insert into t select 'cas_day', min(d)::date::text from generate_series(hr.local_date(now()) + 30, hr.local_date(now()) + 60, interval '1 day') d where extract(isodow from d) = 1 and not exists (select 1 from shown_holidays h where h.holiday_date between d::date and d::date + 6);
create function pg_temp.off(n integer, p_type text, p_plus integer, p_hours numeric) returns text language plpgsql as $$
begin
  return public.hr_admin_leave_add(pg_temp.c(n), jsonb_build_object('leaveTypeId', pg_temp.v(p_type), 'startDate', pg_temp.d('cas_day') + p_plus, 'unit', 'hours', 'quantity', p_hours))->>'status';
exception when others then return sqlerrm; end $$;
insert into t select 'cas_' || code, id::text from hr.leave_types where code in ('unpaid', 'fdv');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.off(1, 'annual', 0, 4), 'Casual staff have no paid annual leave. Choose Unpaid leave.', 'casual: no paid annual leave');
select matches(pg_temp.off(1, 'personal', 0, 4), '^Casual staff have no paid personal.* Choose Unpaid leave\.$', 'nor personal leave');
select is(pg_temp.off(1, 'cas_unpaid', 0, 4), 'approved', 'unpaid leave works');
select is(pg_temp.off(1, 'cas_fdv', 1, 4), 'approved', 'and so does paid family and domestic violence leave');
select is(pg_temp.off(4, 'annual', 0, 3), 'approved', 'a balance from before they became casual can be taken');
select is(pg_temp.off(4, 'annual', 1, 3), 'Casual staff do not build up paid annual leave. Only 0.08 hours are left from before.', 'and no more than that');
select is(pg_temp.off(2, 'annual', 1, 7), 'Not enough annual leave available (3.08 hours left).', 'everybody else hears what they heard before');
select throws_ok($$select public.hr_admin_leave_adjust(pg_temp.c(1), pg_temp.v('annual'), 5, 'Given by mistake')$$, 'Casual staff have no paid annual leave. They were always casual, so there is none from before.', 'no balance is added for somebody who was always casual');
select lives_ok($$select public.hr_admin_leave_adjust(pg_temp.c(1), pg_temp.v('lsl'), 5, 'From the old payroll', 'opening')$$, 'long service leave can be added');
select lives_ok($$select public.hr_admin_leave_adjust(pg_temp.c(4), pg_temp.v('annual'), 5, 'Left over from before')$$, 'a balance from before can be put right');
select is((select string_agg(public.hr_leave_balances(pg_temp.c(n))->>'casual', ',' order by n) from generate_series(1, 6) n), 'true,false,true,true,false,true', 'the Leave tab is told who is casual today');

-- the rule switched off
select pg_temp.su();
create function pg_temp.casual_rule(p boolean) returns void language sql as $$
  update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', to_jsonb(p)) where v.state = 'published' and v.rule_id = (select r.id from public.business_rules r where r.identifier = 'hrms.casual_no_paid_leave' and r.scope_key = '') $$;
select is(hr.casual_rule(), true, 'the rule is on unless SLIT switches it off');
select pg_temp.casual_rule(false);
select is(pg_temp.earned(1), 'long_service 0.67', 'switching the rule changes nothing that is locked');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select public.hr_admin_period_set_status(pg_temp.v('cas_p'), 'open'); select public.hr_admin_period_set_status(pg_temp.v('cas_p'), 'locked');
select is(public.hr_leave_balances(pg_temp.c(1))->>'casual', 'false', 'the Leave tab shows the figures again');
select is(pg_temp.off(1, 'annual', 2, 3), 'approved', 'and the leave can be taken');
select pg_temp.su();
select is(pg_temp.earned(1) || ' / ' || pg_temp.earned(4), 'annual 3.08, long_service 0.67, personal 1.54 / annual 5.85, long_service 1.27, personal 2.92', 'the rule off: casual staff build up leave like everybody else');
select pg_temp.casual_rule(true);

-- HR-CASUAL-LEAVE-2 (owner 2026-12-30): compassionate and community service leave is unpaid for casual staff, on the days they are casual
create function pg_temp.off_on(n integer, p_type text, p_from date, p_to date, p_hours numeric) returns text language plpgsql as $$
begin
  return public.hr_admin_leave_add(pg_temp.c(n), jsonb_build_object('leaveTypeId', pg_temp.v(p_type), 'startDate', p_from, 'endDate', p_to, 'unit', 'hours', 'quantity', p_hours))->>'status';
exception when others then return sqlerrm; end $$;
create function pg_temp.pays(n integer, p_from date, p_to date) returns text language sql stable as $$
  select string_agg((j->>'leaveTypeCode') || ' ' || case when (j->>'casualUnpaid')::boolean and not (j->>'isPaid')::boolean then 'unpaid' when (j->>'isPaid')::boolean and not (j->>'casualUnpaid')::boolean then 'paid' else 'WRONG' end, ', ' order by j->>'startDate')
    from hr.leave_requests r cross join lateral hr.leave_request_json(r) j where r.profile_id = pg_temp.c(n) and r.status in ('pending', 'approved') and r.start_date between p_from and p_to $$;
insert into t select 'cas_' || code, id::text from hr.leave_types where code in ('compassionate', 'community_service');
insert into t select 'cas_now', hr.local_date(now())::text;
insert into t select 'cas_q', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('cas_s') and p.start_date = date '2026-10-12';
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
-- Cas is casual, Par part time and Ful full time in October
select is((select string_agg(pg_temp.off_on(n, 'cas_compassionate', '2026-10-12', '2026-10-12', 4) || ' ' || pg_temp.off_on(n, 'cas_community_service', '2026-10-13', '2026-10-13', 4) || ' ' || pg_temp.off_on(n, 'cas_fdv', '2026-10-14', '2026-10-14', 4), ', ' order by n) from generate_series(1, 3) n),
  'approved approved approved, approved approved approved, approved approved approved', 'everybody can take compassionate, community service and family violence leave');
select pg_temp.su();
select is(pg_temp.pays(1, '2026-10-12', '2026-10-14'), 'compassionate unpaid, community_service unpaid, fdv paid', 'casual: both are unpaid under their own names, family and domestic violence leave stays paid');
select is(pg_temp.pays(2, '2026-10-12', '2026-10-14'), 'compassionate paid, community_service paid, fdv paid', 'part time: nothing changes');
select is(pg_temp.pays(3, '2026-10-12', '2026-10-14'), 'compassionate paid, community_service paid, fdv paid', 'full time in October, casual only since: nothing changes for October');
select is((select string_agg((s->>'paidLeaveHours') || ' ' || (s->>'unpaidLeaveHours') || ' ' || ((s->>'countedHours')::numeric - (s->>'holidayHours')::numeric), ', ' order by n) from generate_series(1, 3) n cross join lateral (select pg_temp.summary('cas_q', pg_temp.c(n)) s) x),
  '4.00 8.00 4.00, 12.00 0.00 12.00, 12.00 0.00 12.00', 'the timesheet: 0 paid hours for the two of a casual, everything paid for the others');
select is((select string_agg(d.pay_item || ' ' || d.leave_type_code || ' ' || d.hours, ', ' order by d.day) from hr.period_day_lines(pg_temp.v('cas_q'), pg_temp.c(1)) d where d.leave_type_code is not null),
  (select string_agg(x, ', ' order by o) from (select 1 o, name || ' (unpaid) unpaid 4.00' x from hr.leave_types where code = 'compassionate' union all select 2, name || ' (unpaid) unpaid 4.00' from hr.leave_types where code = 'community_service' union all select 3, name || ' fdv 4.00' from hr.leave_types where code = 'fdv') q),
  'the export calls them unpaid');
select is((select string_agg(d.leave_type_code, ', ' order by d.day) from hr.period_day_lines(pg_temp.v('cas_q'), pg_temp.c(2)) d where d.leave_type_code is not null), 'compassionate, community_service, fdv', '...and those of everybody else as before');
-- the job type of the day decides
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.off_on(4, 'cas_compassionate', '2026-10-12', '2026-10-12', 4) || ' ' || pg_temp.off_on(4, 'cas_community_service', '2026-11-24', '2026-11-24', 4), 'approved approved', 'Mix was full time until 15 November and is casual from the 16th');
select matches(pg_temp.off_on(3, 'cas_community_service', pg_temp.d('cas_now') - 14, pg_temp.d('cas_now') + 14, 8), '^The job type changes during this leave, and community service leave is unpaid for casual staff\. Enter the days before .* separately\.$', 'one leave over a change of job type is refused, with what to do');
select is(pg_temp.off_on(3, 'cas_unpaid', pg_temp.d('cas_now') - 14, pg_temp.d('cas_now') + 14, 8), 'approved', '...only for these two types');
select pg_temp.su();
select is(pg_temp.pays(4, '2026-10-12', '2026-11-30'), 'compassionate paid, community_service unpaid', 'paid before the change of job type, unpaid after it');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.off(2, 'cas_compassionate', 14, 4), 'approved', 'part time, leave in the coming months');
select pg_temp.su();
insert into hr.employment_type_history(profile_id, from_date, employment_type) values (pg_temp.c(2), pg_temp.d('cas_day') + 10, 'casual');
select is(pg_temp.pays(2, pg_temp.d('cas_day') + 14, pg_temp.d('cas_day') + 14), 'compassionate unpaid', 'casual before that day comes: unpaid, because the job type on the day decides');
delete from hr.employment_type_history where profile_id = pg_temp.c(2) and from_date = pg_temp.d('cas_day') + 10;
-- what the screens are told before anything is saved
select is((public.hr_leave_balances(pg_temp.c(4)))->'casualSpans', '[{"from": "2026-11-16", "to": null}]'::jsonb, 'the days somebody is casual');
select is((select string_agg((public.hr_leave_balances(pg_temp.c(n))->'casualSpans')::text, ' ' order by n) from generate_series(1, 2) n), '[{"to": null, "from": null}] []', 'always casual, and never');
select is((select string_agg(b->>'code', ',' order by b->>'code') from jsonb_array_elements(public.hr_leave_balances(pg_temp.c(1))->'balances') b where (b->>'casualUnpaid')::boolean), 'community_service,compassionate', 'the two types that are unpaid for casual staff, and no other');
select is((select x->'casualSpans' from jsonb_array_elements(public.hr_leave_report('2026-07-01', '2026-12-30')->'rows') x where x->>'profileId' = pg_temp.c(4)::text), '[{"from": "2026-11-16", "to": null}]'::jsonb, 'Add leave knows it for everybody');
select is((select string_agg((x->>'typeCode') || ' ' || (x->>'isPaid'), ', ' order by x->>'start') from jsonb_array_elements(public.hr_leave_calendar('2026-10-01', '2026-10-31')->'leave') x where x->>'profileId' = pg_temp.c(1)::text), 'compassionate false, community_service false, fdv true', 'the calendar says unpaid as well');
-- a request that waits, and a fix of missing hours
insert into t select 'cas_ask', hr.leave_request_create(pg_temp.c(1), jsonb_build_object('leaveTypeId', pg_temp.v('cas_compassionate'), 'startDate', pg_temp.d('cas_day') + 14, 'unit', 'hours', 'quantity', 4), false)::text;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select x->>'what' from jsonb_array_elements(public.approvals_waiting()) x where x->>'id' = pg_temp.v('cas_ask')::text), 'Compassionate leave, 4 hours (unpaid for casual staff)', 'whoever approves it sees it');
select pg_temp.su();
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-000000000001', true);
select matches((select array_to_string(hr.timesheet_fix_one(p, pg_temp.c(1), jsonb_build_array(jsonb_build_object('date', '2026-10-15', 'kind', 'leave', 'leaveTypeId', pg_temp.v('cas_community_service'), 'reason', 'Jury duty'))), ' ') from hr.pay_periods p where p.id = pg_temp.v('cas_q')), 'community service leave \(unpaid for casual staff\), [0-9.]+ h$', 'missing hours can be filled with it, and the preview says it is unpaid');
select pg_temp.su();
-- approved before, and the switch
update hr.leave_requests set casual_rule = null where profile_id = pg_temp.c(1) and start_date = '2026-10-12';
select is(pg_temp.pays(1, '2026-10-12', '2026-10-13'), 'compassionate paid, community_service unpaid', 'leave approved before the rule was extended stays paid');
select pg_temp.casual_rule(false);
select is(pg_temp.pays(1, pg_temp.d('cas_day') + 14, pg_temp.d('cas_day') + 14), 'compassionate paid', 'the switch off: a waiting request is paid leave');
select is(pg_temp.pays(1, '2026-10-13', '2026-10-13'), 'community_service unpaid', '...and leave that is approved already is not changed');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.off(1, 'cas_community_service', 15, 4), 'approved', 'approved while the switch is off');
select is((public.hr_leave_balances(pg_temp.c(1))->'casualSpans')::text || (select count(*) from jsonb_array_elements(public.hr_leave_balances(pg_temp.c(1))->'balances') b where (b->>'casualUnpaid')::boolean), '[]0', 'the screens say nothing about casual staff');
select is(pg_temp.off_on(3, 'cas_community_service', pg_temp.d('cas_now') + 15, pg_temp.d('cas_now') + 16, 8), 'approved', 'somebody casual takes paid leave');
select pg_temp.su();
select pg_temp.casual_rule(true);
select is(pg_temp.pays(1, pg_temp.d('cas_day') + 14, pg_temp.d('cas_day') + 15), 'compassionate unpaid, community_service paid', 'on again: the waiting one is unpaid, the one approved in between stays paid');
select is((select v.definition->>'name' from public.business_rule_versions v join public.business_rules r on r.id = v.rule_id where r.identifier = 'hrms.casual_no_paid_leave' and v.state = 'published'), 'Casual staff get no paid annual, personal, compassionate or community service leave', 'one switch, with its new name');

-- a job type is required for active staff
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select pg_temp.su();
update hr.att_divisions set is_active = false where id <> (select id from hr.att_divisions where is_active order by created_at, id limit 1); -- one division, also in a lab that was used
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select public.hr_admin_department_add('Teaching');
create function pg_temp.said(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'done'; exception when others then return sqlerrm; end $$;
select is(pg_temp.said($$select public.hr_admin_emp_save(null, '{"firstName":"Zed","lastName":"Newcasual","email":"hrms.newcas@example.test"}')$$), 'Choose their job type.', 'nobody is added as Active without a job type');
select is(pg_temp.said($$select public.hr_admin_emp_save(null, '{"firstName":"Zed","lastName":"Newcasual","email":"hrms.newcas@example.test","employmentType":"boss"}')$$), 'Choose Full time, Part time, Contract or Casual.', 'and only with one from the list');
select is(pg_temp.said($$select public.hr_admin_emp_save(null, '{"firstName":"Zed","lastName":"Newcasual","email":"hrms.newcas@example.test","employmentType":"casual"}')$$), 'done', 'Casual can be chosen again');
select is(pg_temp.said($$select public.hr_admin_emp_save(null, '{"firstName":"Onb","lastName":"Casualcase","email":"hrms.cas8@example.test","employmentType":"casual"}')$$), 'done', 'somebody still being onboarded, added as Active');
select is(pg_temp.said($$select public.hr_admin_staff_activate(pg_temp.c(7))$$), 'Choose their job type.', 'nobody is made active without a job type');
select is(pg_temp.said($$select public.hr_admin_staff_activate(pg_temp.c(7), null, 'part_time')$$), 'done', 'made active with one');
select is(public.hr_admin_staff_employment_save(pg_temp.c(1), '{"jobTitle":"Tutor","department":"Teaching","employmentType":"casual"}')->'employment'->>'employmentType', 'casual', 'saving the job of a casual keeps the job type');
select is(pg_temp.said($$select public.hr_admin_staff_employment_save(pg_temp.c(1), '{"jobTitle":"Tutor"}')$$), 'Choose their job type.', 'the job type of active staff is not taken away again');
select is(pg_temp.said($$select public.hr_admin_staff_employment_save(pg_temp.c(5), '{"jobTitle":"Tutor","department":"Teaching"}')$$), 'done', 'somebody without one can still be changed');
select is((select string_agg(coalesce(x->>'employmentType', '-'), ',' order by x->>'email') from jsonb_array_elements(public.hr_admin_staff_list(null, 'Casualcase')->'rows') x), 'casual,part_time,casual,casual,-,casual,part_time,casual', 'the Employees list says who has no job type');
select pg_temp.su();
select is((select string_agg(p.first_name || ' ' || h.employment_type || ' ' || case when h.from_date = '-infinity' then 'start' else 'today' end, ', ' order by p.first_name) from hr.employment_type_history h join hr.staff_profiles p on p.id = h.profile_id where p.first_name in ('Zed', 'Onb', 'Ina') and p.last_name in ('Newcasual', 'Casualcase')),
  'Ina part_time today, Onb casual start, Zed casual start', 'a new person has the job type from the start, somebody made active again from today');
select is(hr.casual_always(pg_temp.c(4)) or hr.casual_always(pg_temp.c(5)) or not hr.casual_always(pg_temp.c(1)), false, 'who was always casual');
select is((select bool_or(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p where p.pronamespace = 'hr'::regnamespace and p.proname in ('casual_rule', 'casual_on', 'casual_always', 'casual_leave_problem', 'not_casual_hours', 'need_job_type', 'employment_type_note')), false, 'nobody calls the new steps directly');
select is(has_table_privilege('authenticated', 'hr.employment_type_history', 'select') or has_function_privilege('anon', 'public.hr_admin_staff_activate(uuid,text,text)', 'execute') or has_function_privilege('anon', 'public.people_staff_add(text,text,text,text,text)', 'execute'), false, 'and nobody reads the table past the functions');

-- ---------------------------------------------------------------- HR-JOB-FORM-TIDY (owner 2026-12-30): departments, job titles and the last working day
-- J1 Ann works on the casual fortnight as full time, J2 and J3 are both called Bo, J4 Lin is a trainer with classes, J5 Sal is paid a salary
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, first_name, last_name, email, status, created_at) select ('ca600000-0000-0000-0000-00000000000' || n)::uuid, f, 'Jobcase', 'hrms.job' || n || '@example.test', case when n = 6 then 'applied' else 'active' end, now() - interval '300 days'
  from unnest(array['Ann', 'Bo', 'Bo', 'Lin', 'Sal', 'Onb']) with ordinality x(f, n);
alter table hr.staff_profiles enable trigger staff_status_guard;
create function pg_temp.j(n integer) returns uuid language sql immutable as $$ select ('ca600000-0000-0000-0000-00000000000' || n)::uuid $$;
insert into t select 'j_today', hr.local_date(now())::text; insert into t select 'j_loc', id::text from (select id from hr.locations where is_active order by created_at, id limit 1) q;
with l as (insert into hr.locations(name) values ('Job Campus') returning id) insert into t select 'j_campus', id::text from l;
insert into t select 'j_div', id::text from hr.att_divisions where is_active order by created_at, id limit 1;
create function pg_temp.job(n integer, p_more jsonb) returns text language sql as $$ select pg_temp.said(format('select public.hr_admin_staff_employment_save(%L, %L)', pg_temp.j(n), '{"jobTitle":"Tutor","employmentType":"full_time"}'::jsonb || p_more)) $$;
create function pg_temp.off_work(n integer, p_day date, p_access boolean default null) returns text language sql as $$ select pg_temp.said(format('select public.hr_admin_staff_deactivate(%L, null, %L, %L)', pg_temp.j(n), p_access, p_day)) $$;
create function pg_temp.dep(n integer) returns text language sql stable as $$ select e.department || '/' || coalesce((select d.name from hr.att_departments d where d.id = e.department_id), '-') || '/' || coalesce((select d.name from hr.att_person_on(pg_temp.j(n), hr.local_date(now())) x join hr.att_departments d on d.id = x.department_id), '-') from hr.employment e where e.profile_id = pg_temp.j(n) $$;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.job(1, '{}'), 'Choose their department.', 'a Job form needs a department');
select is(pg_temp.job(1, '{"department":"Nowhere at all"}'), 'Choose the department from the list.', '...from the list of HR settings');
insert into t select 'j_dep', public.hr_admin_department_add('  Front   Office ')->>'id';
select is((select (d->>'name') || ' ' || ((d->>'divisionId')::uuid = pg_temp.v('j_div')) from jsonb_array_elements(public.hr_att_config_get()->'departments') d where d->>'id' = pg_temp.v('j_dep')::text), 'Front Office true', 'a new one is tidied, goes to the only division, and is in HR settings at once');
select is(public.hr_admin_department_add('front office')->>'id', pg_temp.v('j_dep')::text, 'the same name with other capitals is not added twice');
select is(public.hr_admin_department_add('FRONT  OFFICE ')->>'id', pg_temp.v('j_dep')::text, '...nor with other spaces');
select is(pg_temp.said($$select public.hr_att_config_save('department', jsonb_build_object('divisionId', pg_temp.v('j_div'), 'name', 'Front  office'))$$), 'That name is already used.', '...nor in HR settings');
select is(pg_temp.said($$select public.hr_admin_department_add(' x ')$$), 'Enter a department name, 2 to 80 characters.', 'a real name is needed');
select public.hr_att_config_save('division', jsonb_build_object('id', pg_temp.v('j_div'), 'locationId', pg_temp.v('j_campus')));
select is((select d->>'locationId' from jsonb_array_elements(public.hr_admin_job_choices()->'departments') d where d->>'id' = pg_temp.v('j_dep')::text), pg_temp.v('j_campus')::text, 'the division gives the work location to fill in');
select public.hr_att_config_save('division', jsonb_build_object('id', pg_temp.v('j_div'), 'state', 'VIC'));
select is((select d->>'locationId' from jsonb_array_elements(public.hr_att_config_get()->'divisions') d where d->>'id' = pg_temp.v('j_div')::text), pg_temp.v('j_campus')::text, 'saving something else of the division keeps it');
select is(pg_temp.said($$select public.hr_att_config_save('division', jsonb_build_object('id', pg_temp.v('j_div'), 'locationId', gen_random_uuid()))$$), 'Choose an active work location.', 'only a work location of the list');
select is(pg_temp.job(n, jsonb_build_object('departmentId', pg_temp.v('j_dep'), 'locationId', pg_temp.v('j_campus'))), 'done', 'saved with a department') from generate_series(1, 5) n;
select pg_temp.su();
select is(pg_temp.dep(1), 'Front Office/Front Office/Front Office', 'the job record, its link and attendance say the same');
select is((select count(*)::integer from hr.att_people where profile_id = pg_temp.j(1)) || ' ' || coalesce((select x.department_id::text from hr.att_person_on(pg_temp.j(1), pg_temp.d('j_today') - 1) x), 'none'), '1 none', 'from today: yesterday has no department');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.job(1, jsonb_build_object('departmentId', pg_temp.v('j_dep'))), 'done', 'saved again');
insert into t select 'j_dep2', public.hr_admin_department_add('Kitchen')->>'id';
select public.hr_att_config_save('person', jsonb_build_object('id', pg_temp.j(2), 'divisionId', pg_temp.v('j_div'), 'departmentId', pg_temp.v('j_dep2'), 'startsOn', pg_temp.d('j_today')));
select public.hr_att_config_save('person', jsonb_build_object('id', pg_temp.j(3), 'divisionId', pg_temp.v('j_div'), 'departmentId', pg_temp.v('j_dep2'), 'startsOn', pg_temp.d('j_today') + 1));
select public.hr_att_config_save('department', jsonb_build_object('id', pg_temp.v('j_dep'), 'name', 'Reception'));
select pg_temp.su();
select is((select count(*)::integer from hr.att_people where profile_id = pg_temp.j(1)), 1, 'the same department adds no new row');
select is(pg_temp.dep(2) || ' ' || pg_temp.dep(3) || ' ' || pg_temp.dep(1), 'Kitchen/Kitchen/Kitchen Reception/Reception/Reception Reception/Reception/Reception', 'a change in attendance and a new name come back to the job record; a later day waits');
update hr.att_people set starts_on = pg_temp.d('j_today') where profile_id = pg_temp.j(3) and starts_on > pg_temp.d('j_today');
select hr.staff_last_day_due();
select is(pg_temp.dep(3), 'Kitchen/Kitchen/Kitchen', '...until that day has come');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
-- two divisions: it is asked
insert into t select 'j_div2', d->>'id' from jsonb_array_elements(public.hr_att_config_save('division', '{"name":"Geelong"}')->'divisions') d where d->>'name' = 'Geelong';
select is(pg_temp.said($$select public.hr_admin_department_add('Library')$$), 'Choose which division it belongs to.', 'with more than one division it is asked');
select is(pg_temp.said($$select public.hr_admin_department_add('Library', pg_temp.v('j_div2'))$$), 'done', '...and then added there');
select is(pg_temp.said($$select public.hr_att_config_save('department', jsonb_build_object('id', pg_temp.v('j_dep2'), 'name', 'Kitchen', 'active', false))$$), 'done', 'a department is switched off');
select is(pg_temp.job(1, jsonb_build_object('departmentId', pg_temp.v('j_dep2'))) || ' ' || pg_temp.job(2, jsonb_build_object('departmentId', pg_temp.v('j_dep2'))), 'Choose an active department from the list. done', 'nobody new gets it, whoever has it can still be saved');
select is(public.hr_admin_department_add('kitchen', pg_temp.v('j_div'))->>'id', pg_temp.v('j_dep2')::text, 'adding it again switches it on, not a second one');
-- job titles
select is(public.hr_admin_staff_employment_save(pg_temp.j(1), jsonb_build_object('jobTitle', '  tuTOR ', 'employmentType', 'full_time', 'departmentId', pg_temp.v('j_dep')))->'employment'->>'jobTitle', 'Tutor', 'a title in use keeps its spelling');
select is(public.hr_admin_staff_employment_save(pg_temp.j(1), jsonb_build_object('jobTitle', 'Night   Porter', 'employmentType', 'full_time', 'departmentId', pg_temp.v('j_dep')))->'employment'->>'jobTitle', 'Night Porter', 'a new one is tidied');
select is((select count(*)::integer from jsonb_array_elements_text(public.hr_admin_job_choices()->'titles') x where lower(x) = 'tutor' or x = 'Night Porter'), 2, 'each title is offered once');
-- the manager: every active employee, also one without an employment record
select pg_temp.su();
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('ca600000-0000-0000-0000-000000000009', 'New', 'Manager', 'hrms.job9@example.test', 'active');
alter table hr.staff_profiles enable trigger staff_status_guard;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.job(1, jsonb_build_object('departmentId', pg_temp.v('j_dep'), 'managerId', pg_temp.j(9))), 'done', 'an active employee without an employment record can be the manager');
select is(public.hr_admin_staff_detail(pg_temp.j(1))->'employment'->>'managerEmail', 'hrms.job9@example.test', 'their email is known, for two people with one name');
-- not an Admin
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select is((select string_agg(distinct pg_temp.said(q), ' ') from unnest(array['select public.hr_admin_department_add(''Mine'')', 'select public.hr_admin_job_choices()', format('select public.hr_admin_staff_keep_active(%L)', pg_temp.j(1)), format('select public.hr_admin_staff_leaving_preview(%L, null)', pg_temp.j(1)), format('select public.hr_admin_staff_deactivate(%L, null, null, %L)', pg_temp.j(1), pg_temp.d('j_today'))]) q),
  'Only an administrator can do this.', 'only an HR Admin adds departments and sets a last day');
-- ---- the last working day
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.off_work(1, null), 'Choose their last working day.', 'the last working day is required');
select is(pg_temp.off_work(1, pg_temp.d('j_today') - 1), 'The last working day must be today or later.', 'a past day is refused by the database');
select is(pg_temp.off_work(1, pg_temp.d('j_today') + 5), 'done', 'a later day');
select is((select (x->>'status') || ' ' || (x->'leaving'->>'lastDay') || ' ' || (x->'leaving'->>'done') from (select public.hr_admin_emp_get(pg_temp.j(1)) x) q), 'active ' || (pg_temp.d('j_today') + 5) || ' false', 'they stay active, and their page shows the day');
select is((select x->'leaving'->>'lastDay' from jsonb_array_elements(public.hr_admin_staff_list(null, 'hrms.job1@')->'rows') x) || ' ' || (select x->'leaving'->>'lastDay' from jsonb_array_elements(public.people_list()->'people') x where x->>'staffId' = pg_temp.j(1)::text), (pg_temp.d('j_today') + 5) || ' ' || (pg_temp.d('j_today') + 5), 'so do the Employees list and Users & Permissions');
select is(pg_temp.off_work(1, pg_temp.d('j_today') + 3), 'done', 'the day is changed');
select pg_temp.su();
select is((select count(*) || ' ' || max(last_day) from hr.staff_leaving where profile_id = pg_temp.j(1)), '1 ' || (pg_temp.d('j_today') + 3), 'one last day per person');
-- midnight in Melbourne decides, not midnight in UTC
select is(hr.staff_last_day_due(pg_temp.mel((pg_temp.d('j_today') + 3) || ' 23:59:59')), 0, 'nobody to change at 23:59 of the last day');
select is((select status from hr.staff_profiles where id = pg_temp.j(1)), 'active', 'active until the end of the last day');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.said(format('select public.hr_admin_staff_keep_active(%L)', pg_temp.j(1))), 'done', 'kept active');
select is(coalesce((public.hr_admin_emp_get(pg_temp.j(1))->'leaving')::text, ''), 'null', '...nothing waits any more');
select pg_temp.su();
select is(hr.staff_last_day_due(pg_temp.mel((pg_temp.d('j_today') + 30) || ' 00:00')), 0, 'nobody to change after it was cancelled');
select is((select status from hr.staff_profiles where id = pg_temp.j(1)), 'active', '...and the night changes nothing');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.said(format('select public.hr_admin_staff_keep_active(%L)', pg_temp.j(1))), 'No last working day is set for them, or they are inactive already.', 'nothing to cancel twice');
select is(pg_temp.off_work(1, pg_temp.d('j_today') + 3), 'done', 'set again');
select pg_temp.su();
select is(hr.staff_last_day_due(pg_temp.mel((pg_temp.d('j_today') + 4) || ' 00:00')), 1, 'one to change at midnight in Melbourne');
select is((select status from hr.staff_profiles where id = pg_temp.j(1)), 'inactive', 'inactive from the first minute of the next day in Melbourne');
select is((select e.actor_id::text || ' ' || e.note from hr.staff_status_events e where e.profile_id = pg_temp.j(1) order by e.id desc limit 1), 'b0000000-0000-0000-0000-000000000001 Deactivated. Last working day ' || to_char(pg_temp.d('j_today') + 3, 'FMDD Mon YYYY'), 'the history names who set it, and the day');
select is(hr.staff_last_day_due(pg_temp.mel((pg_temp.d('j_today') + 4) || ' 00:05')), 0, 'the next tick finds nothing to do');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(pg_temp.said(format('select public.hr_admin_staff_activate(%L)', pg_temp.j(1))), 'done', 'made active again');
select is(coalesce((public.hr_admin_emp_get(pg_temp.j(1))->'leaving')::text, ''), 'null', '...the last day is over');
select is(pg_temp.off_work(1, pg_temp.d('j_today')), 'done', 'the last day is today');
select is(public.hr_admin_emp_get(pg_temp.j(1))->>'status', 'inactive', '...inactive at once');
select public.hr_admin_staff_activate(pg_temp.j(1));
-- leave and hours after the last day, and what still waits
select pg_temp.su();
insert into t select 'j_mon', min(d)::date::text from generate_series(pg_temp.d('j_today') + 7, pg_temp.d('j_today') + 60, interval '1 day') d where extract(isodow from d) = 1 and not exists (select 1 from shown_holidays h where h.holiday_date between d::date and d::date + 13);
insert into t select 'j_ask', hr.leave_request_create(pg_temp.j(1), jsonb_build_object('leaveTypeId', pg_temp.v('cas_unpaid'), 'startDate', pg_temp.d('j_mon') + 3, 'endDate', pg_temp.d('j_mon') + 4), false)::text;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select (x->'leave'->0->>'status') || ' ' || (x->'leave'->0->>'after') || ' ' || jsonb_array_length(x->'leave') from (select public.hr_admin_staff_leaving_preview(pg_temp.j(1), pg_temp.d('j_mon') + 1) x) q), 'pending true 1', 'leave that still waits is shown before saving');
select is(pg_temp.off_work(1, pg_temp.d('j_mon') + 1), 'done', 'the last day before that leave');
select matches(pg_temp.said(format('select public.hr_leave_decide(%L, ''approved'', null)', pg_temp.v('j_ask'))), '^The last working day is .* No leave can be taken after it\.$', 'it cannot be approved any more');
select is(pg_temp.said(format('select public.hr_leave_decide(%L, ''rejected'', ''After the last day'')', pg_temp.v('j_ask'))), 'done', '...only refused');
select matches(pg_temp.said(format('select public.hr_admin_leave_add(%L, %L)', pg_temp.j(1), jsonb_build_object('leaveTypeId', pg_temp.v('cas_unpaid'), 'startDate', pg_temp.d('j_mon') + 1, 'endDate', pg_temp.d('j_mon') + 2))), 'No leave can be taken after it\.$', 'no leave past the last day');
select is(pg_temp.said(format('select public.hr_admin_leave_add(%L, %L)', pg_temp.j(1), jsonb_build_object('leaveTypeId', pg_temp.v('cas_unpaid'), 'startDate', pg_temp.d('j_mon'), 'endDate', pg_temp.d('j_mon') + 1))), 'done', 'up to that day it can');
select pg_temp.su();
select matches(pg_temp.said(format('select pg_temp.punch(%L, ''punch_in'', pg_temp.mel(%L))', pg_temp.j(1), (pg_temp.d('j_mon') + 2) || ' 00:01')), 'No hours are added after it\.$', 'no punch in after the last day');
select is(pg_temp.said(format('select pg_temp.shift(%L, %L, ''22:00'', %L)', pg_temp.j(1), pg_temp.d('j_mon') + 1, (pg_temp.d('j_mon') + 2) || ' 02:00')), 'done', 'a shift that began on it can be finished after midnight');
-- classes: on the day itself, and never a class of the last day
insert into t select 'j_class', gen_random_uuid()::text;
set local session_replication_role = replica;
insert into public.cms_courses(id, slug) values ('zz-job-course', 'zz-job-course');
insert into public.course_intakes(id, course_id, start_date) values (pg_temp.v('j_class'), 'zz-job-course', pg_temp.d('j_today'));
insert into public.intake_batches(id, intake_id, course_id, code) values (pg_temp.v('j_class'), pg_temp.v('j_class'), 'zz-job-course', 'ZZJOB1');
insert into public.class_sessions(id, batch_id, intake_id, session_date, start_time, end_time, session_type, trainer_id) select gen_random_uuid(), pg_temp.v('j_class'), pg_temp.v('j_class'), pg_temp.d('j_today') + n, '09:00', '12:00', 'theory', pg_temp.j(4) from unnest(array[-1, 0, 1, 5]) n;
set local session_replication_role = origin;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select string_agg(public.hr_admin_staff_leaving_preview(pg_temp.j(4), pg_temp.d('j_today') + n)->>'classes', ' ' order by n) from unnest(array[0, 1, 4, 5]) n), '3 1 1 0', 'how many classes they have after the last day; today counts the classes of today too');
select is(pg_temp.off_work(4, pg_temp.d('j_today') + 4), 'done', 'a trainer with a last day');
select pg_temp.su();
select is((select count(*)::integer from public.class_sessions where intake_id = pg_temp.v('j_class') and trainer_id = pg_temp.j(4)), 4, 'their classes stay theirs until then');
update hr.staff_leaving set last_day = pg_temp.d('j_today') - 1 where profile_id = pg_temp.j(4); -- the days go by
select is(public.staff_last_day_tick(), 1, 'the day after, the system tick changes one person');
select is((select string_agg((session_date - pg_temp.d('j_today'))::text, ',' order by session_date) from public.class_sessions where intake_id = pg_temp.v('j_class') and trainer_id = pg_temp.j(4)), '-1', 'after it the upcoming classes are taken off, the class of the last day stays theirs');
select is((select count(*)::integer from public.system_tick_tasks where task = 'staff-last-day' and kind = 'tick' and enabled) || ' ' || (strpos((select prosrc from pg_proc where oid = 'public.system_tick()'::regprocedure), 'staff_last_day_tick') > 0), '1 true', 'the system tick does it');
-- admin access as chosen, on that day; the last Admin stays
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into auth.users(id, email, email_confirmed_at, aud, role) values ('ca600000-0000-0000-0000-0000000000a2', 'hrms.job2@example.test', now(), 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values ('hrms-job-2', 'Bo Jobcase', 'hrms.job2@example.test', 'Admin', 'Active', 'ca600000-0000-0000-0000-0000000000a2', false);
alter table hr.staff_profiles enable trigger staff_status_guard;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select matches(pg_temp.off_work(2, pg_temp.d('j_today') + 2), 'also has Admin access to the admin site\. Choose whether to remove it too\.$', 'also an Admin: asked when the day is set');
select is(pg_temp.off_work(2, pg_temp.d('j_today') + 2, true), 'done', 'answered');
select pg_temp.su();
select is((select status from public.cms_users where id = 'hrms-job-2'), 'Active', 'they keep it until then');
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.role', '', true); -- the tick has no signed-in person
create temp table kept as select id from public.cms_users where role = 'Admin' and status = 'Active' and id <> 'hrms-job-2';
update public.cms_users set status = 'Inactive' where id in (select id from kept);
select is(hr.staff_last_day_due(pg_temp.mel((pg_temp.d('j_today') + 3) || ' 00:00')), 0, 'the last Admin cannot be changed');
select is((select p.status || ' ' || l.problem from hr.staff_profiles p join hr.staff_leaving l on l.profile_id = p.id and l.ended_at is null where p.id = pg_temp.j(2)), 'active This is the last Admin. Give another person Admin access first.', 'the last Admin is not switched off overnight, and the reason is kept for their page');
update public.cms_users set status = 'Active' where id in (select id from kept);
select is(hr.staff_last_day_due(pg_temp.mel((pg_temp.d('j_today') + 3) || ' 00:05')), 1, 'tried again by itself');
select is((select p.status || ' ' || l.problem || c.status from hr.staff_profiles p join hr.staff_leaving l on l.profile_id = p.id and l.ended_at is null join public.cms_users c on c.id = 'hrms-job-2' where p.id = pg_temp.j(2)), 'inactive Inactive', '...with the access as chosen');
-- pay: up to the last day, and the final pay is done in Xero
insert into t select 'j_per', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('cas_s') and p.start_date = date '2026-10-26';
insert into t select 'j_before', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('cas_s') and p.start_date = date '2026-10-12';
insert into t select 'j_after', p.id::text from hr.pay_periods p where p.schedule_id = pg_temp.v('cas_s') and p.start_date = date '2026-11-09';
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select public.hr_admin_employee_pay_save(pg_temp.j(n), jsonb_build_object('payScheduleId', pg_temp.v('cas_s'), 'payBasis', case n when 5 then 'salary' else 'hourly' end, 'rate', case n when 5 then 90000 else 40 end, 'ordinaryHoursWeek', 38)) from unnest(array[3, 5]) n;
select pg_temp.su();
update hr.employment set joining_date = '2026-02-02' where profile_id in (pg_temp.j(3), pg_temp.j(5));
select pg_temp.shift(pg_temp.j(3), d::date, '09:00', '16:36') from generate_series(date '2026-10-26', date '2026-10-30', interval '1 day') d;
select is((select count(*)::integer from hr.period_expected_days(pg_temp.v('j_per'), pg_temp.j(3))), 10, 'ten normal days in the fortnight');
insert into hr.staff_leaving(profile_id, last_day) values (pg_temp.j(3), '2026-10-30'), (pg_temp.j(5), '2026-10-30');
select hr.staff_last_day_due();
select is((select string_agg(status, ' ') from hr.staff_profiles where id in (pg_temp.j(3), pg_temp.j(5))), 'inactive inactive', 'both left on 30 October');
select is((select count(*)::integer from hr.period_expected_days(pg_temp.v('j_per'), pg_temp.j(3))) || ' ' || (hr.timesheet_state(pg_temp.v('j_per'), pg_temp.j(3))->>'state') || ' ' || trim_scale((pg_temp.summary('j_per', pg_temp.j(3))->>'holidayHours')::numeric), '5 ready 0', 'no normal hours and no public holiday (3 November) after the last day: their hours are ready to approve');
select is((select string_agg((pg_temp.j(3) in (select hr.period_employees(pg_temp.v(k))))::text, ' ' order by o) from unnest(array['j_before', 'j_per', 'j_after']) with ordinality x(k, o)), 'true true false', 'they stay in the pay periods up to the last day, and in none after it');
select is((select string_agg((s->>'name') || ' ' || (s->>'lastDay') || ' ' || (s->>'state'), ', ') from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('j_per'))->'staff') s where s->>'profileId' = pg_temp.j(3)::text), 'Bo Jobcase 2026-10-30 none', 'Payroll knows the last day in this period, and somebody who left stops nobody');
select is((select coalesce(s->>'lastDay', 'none') from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('j_before'))->'staff') s where s->>'profileId' = pg_temp.j(3)::text), 'none', '...not in the period before');
select ok(hr.accrue_period(pg_temp.v('j_per'), pg_temp.j(5)) > 0, 'leave is added for the fortnight of the last day');
select is((select bool_and(reason like '% on 38.00 ordinary hours') from hr.leave_ledger where profile_id = pg_temp.j(5) and period_id = pg_temp.v('j_per')), true, 'a salary builds up leave only to the last day');
select is((select bool_or(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p where (p.pronamespace = 'hr'::regnamespace and p.proname in ('department_set', 'department_follow', 'staff_leave_now', 'staff_last_day_due', 'last_day', 'leaving_json')) or p.proname = 'staff_last_day_tick') or has_table_privilege('authenticated', 'hr.staff_leaving', 'select') or has_function_privilege('anon', 'public.hr_admin_staff_deactivate(uuid,text,boolean,date)', 'execute'), false, 'nobody reaches the steps or the table past the functions');

select * from finish();
rollback;
