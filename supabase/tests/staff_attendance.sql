-- STAFF-ATTENDANCE (owner 2026-12-24): punches, breaks, location, settings by date, corrections, who sees whom, the desktop app's functions,
-- screenshots and the clean-up. Every person here is a ZZ test person; the whole file is rolled back.
begin;
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project.'; end if; end $hosted_guard$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 1 Admin (no staff record), 2 manager, 3 and 4 the manager's team, 5 another team, 6 a second manager, 7 Sydney
set local session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('7d000000-0000-0000-0000-00000000000' || n)::uuid, 'zz.att' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from generate_series(1, 7) n;
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values ('zz-att-1', 'Zz Att Admin', 'zz.att1@example.test', 'Admin', 'Active', '7d000000-0000-0000-0000-000000000001', false);
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) select ('7d0000a0-0000-0000-0000-00000000000' || n)::uuid, ('7d000000-0000-0000-0000-00000000000' || n)::uuid, 'Zz', 'Att' || n, 'zz.att' || n || '@example.test', 'active' from generate_series(2, 7) n;
insert into hr.employment(profile_id, manager_id) values ('7d0000a0-0000-0000-0000-000000000003', '7d0000a0-0000-0000-0000-000000000002'), ('7d0000a0-0000-0000-0000-000000000004', '7d0000a0-0000-0000-0000-000000000002'), ('7d0000a0-0000-0000-0000-000000000005', '7d0000a0-0000-0000-0000-000000000006');
set local session_replication_role = origin;

create function pg_temp.be(n int) returns void language plpgsql as $$ declare v text := '7d000000-0000-0000-0000-00000000000' || n; begin
 perform set_config('request.jwt.claim.sub', v, true); perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal2')::text, true); end $$;
create function pg_temp.p(n int) returns uuid language sql as $$ select ('7d0000a0-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return 'ran'; exception when others then return sqlerrm; end $$;
create function pg_temp.melb() returns uuid language sql as $$ select id from hr.att_divisions where name = 'Melbourne' $$;
create function pg_temp.here(k text, b text default null, r text default null) returns jsonb language sql as $$ select public.hr_att_punch(k, b, -37.8128, 144.9546, 20, r) $$;
-- a finished or open past day, in the local time of the person's division: 'in 09:00', 'break_start:tea 10:30' ...
create function pg_temp.day(n int, d date, variadic ev text[]) returns uuid language plpgsql as $$ declare v uuid; e text; z text := hr.att_person_tz(pg_temp.p(n)); x record; begin
 select * into x from hr.att_person_on(pg_temp.p(n), d);
 insert into hr.att_days(profile_id, work_date, division_id, department_id, rules) values (pg_temp.p(n), d, x.division_id, x.department_id, hr.att_rules_for(pg_temp.p(n), d)) returning id into v;
 foreach e in array ev loop insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, place) values (pg_temp.p(n), v, split_part(split_part(e, ' ', 1), ':', 1), nullif(split_part(split_part(e, ' ', 1), ':', 2), ''), (d::text || ' ' || split_part(e, ' ', 2))::timestamp at time zone z, 'web', 'inside'); end loop;
 return v; end $$;
create function pg_temp.ago(n int) returns date language sql as $$ select (now() at time zone 'Australia/Melbourne')::date - n $$;
create function pg_temp.weekday() returns date language sql as $$ select max(d)::date from generate_series(pg_temp.ago(9), pg_temp.ago(3), interval '1 day') d where extract(isodow from d) between 1 and 5 $$;

-- ---------------------------------------------------------------- off at release
select is((select ask_notice from hr.att_settings), false, 'NO-QUESTION-IN-APP: the app does not ask');
select matches((select lines->-1->>'text' from hr.att_notices order by version desc limit 1), 'does not ask you again', 'and the notice says so');
update hr.att_settings set ask_notice = true where id; select hr.att_notice_sync(); -- the cases below are with asking on
select matches((select lines->-1->>'text' from hr.att_notices order by version desc limit 1), 'If you do not accept, the app records nothing', 'with asking on the notice offers the choice');
select is((select row(attendance_on, agent_on, shots_on, download_on)::text from hr.att_settings), '(f,f,f,f)', 'the four switches are off');
select pg_temp.be(3);
select is(public.hr_att_me()->>'on', 'false', 'attendance is off for staff');
select is(pg_temp.err($$select pg_temp.here('in')$$), 'Attendance is not switched on.', 'no punch while attendance is off');
select is(pg_temp.err($$select public.hr_att_config_get()$$), 'Only an administrator can do this.', 'staff cannot open the settings');
select is(pg_temp.err($$select public.hr_att_config_save('settings', '{"attendance_on":true}')$$), 'Only an administrator can do this.', 'staff cannot change the settings');
select pg_temp.be(1);
select is(pg_temp.err($$select public.hr_att_config_save('settings', '{"agent_on":true}')$$), 'Switch on attendance first.', 'the agent needs attendance on');
select is(pg_temp.err($$select public.hr_att_config_save('settings', '{"attendance_on":true,"shots_on":true}')$$), 'Switch on the desktop agent first.', 'screenshots need the agent on');
select is(public.hr_att_config_save('settings', '{"attendance_on":true}')->'settings'->>'attendance_on', 'true', 'an Admin switches attendance on');
select is((select detail->'changed'->'attendance_on'->>'to' from hr.att_log order by id desc limit 1), 'true', 'the change is logged, old and new');

-- ---------------------------------------------------------------- location
select pg_temp.be(3);
select is(public.hr_att_punch('in')->>'refused', 'location', 'no location: refused, with a request offered');
select is(public.hr_att_punch('in', null, -37.8128, 144.9546, 900)->>'refused', 'location', 'a location less accurate than the radius is not good enough');
select matches(public.hr_att_punch('in', null, -37.8200, 144.9546, 20)->>'message', '^You are 8[0-9]{2} m from Melbourne\.', 'outside the radius: blocked, with the distance');
select is((select count(*)::int from hr.att_events), 0, 'a refused punch saves nothing');
select is(pg_temp.here('in')->>'state', 'in', 'inside: punched in');
select is((select row(place, source, distance_m < 20, recorded_by)::text from hr.att_events), '(inside,web,t,7d000000-0000-0000-0000-000000000003)', 'the place and distance are kept');
select is((select count(*)::int from information_schema.columns where table_schema = 'hr' and table_name = 'att_events' and column_name ~ '^(lat|lng|latitude|longitude|point)$'), 0, 'where the person was is never stored');
select ok((select at between now() - interval '1 second' and clock_timestamp() from hr.att_events), 'the server sets the time');
select is(pg_temp.here('in')->>'message', 'You are already punched in.', 'no double punch in');

-- ---------------------------------------------------------------- breaks: on this surface or another, the same state
select is(public.hr_att_punch('break_start', 'tea', p_phone => true)->>'state', 'break', 'tea started on the phone, no location asked');
select is(public.hr_att_me()->>'breakKey', 'tea', 'the website shows the same break');
select is(public.hr_att_punch('break_start', 'lunch')->>'message', 'You are already on a break.', 'one break at a time');
select is(public.hr_att_punch('break_end')->>'state', 'in', 'back from tea');
select is(public.hr_att_punch('break_start', 'tea')->>'message', 'You have taken Tea once today, which is the most allowed.', 'tea once a day');
select is(public.hr_att_punch('break_start', 'nap')->>'message', 'That break is not available today.', 'only the Admin''s breaks');
select is(public.hr_att_punch('break_start', 'lunch')->>'state', 'break', 'lunch');
select is(pg_temp.here('out')->>'state', 'out', 'punch out on a break ends the break too');
select is((select string_agg(kind, ',' order by at, case kind when 'break_end' then 0 else 1 end, recorded_at) from hr.att_events where profile_id = pg_temp.p(3)), 'in,break_start,break_end,break_start,break_end,out', 'the whole day, in order');
select is(pg_temp.here('out')->>'message', 'You are not punched in.', 'no second punch out');
select is(pg_temp.here('in')->>'state', 'in', 'punching in again the same day continues that day');
select is((select count(*)::int from hr.att_days where profile_id = pg_temp.p(3)), 1, 'one day row');
select is(pg_temp.err($$update hr.att_events set at = now()$$), 'This record is never changed or deleted. Add a correction instead.', 'a punch is never changed');
select is(pg_temp.err($$delete from hr.att_log$$), 'This record is never changed or deleted. Add a correction instead.', 'the log is never deleted');

-- a repeat of the same press (bad connection) is one punch
select is(public.hr_att_punch('break_start', 'lunch', p_client => '7d0000c0-0000-0000-0000-000000000001')->>'message', 'You have taken Lunch once today, which is the most allowed.', 'lunch is used up');
select pg_temp.be(4);
select is(public.hr_att_punch('in', null, -37.8128, 144.9546, 20, null, '7d0000c0-0000-0000-0000-000000000002')->>'state', 'in', 'person 4 in');
select is(public.hr_att_punch('in', null, -37.8128, 144.9546, 20, null, '7d0000c0-0000-0000-0000-000000000002')->>'repeated', 'true', 'the same press sent twice is taken once');

-- ---------------------------------------------------------------- unknown location: request to the manager
select pg_temp.be(5);
select is(public.hr_att_punch('in', null, null, null, null, 'My laptop has no location')->>'state', 'in', 'with a reason the punch waits for approval and the person can start');
select is(public.hr_att_requests()->0->>'kind', 'location', 'the person sees the request');
select is(pg_temp.err(format($$select public.hr_att_decide(%L, true)$$, (select id from hr.att_requests where profile_id = pg_temp.p(5)))), 'You cannot approve your own request.', 'never your own');
select pg_temp.be(2);
select is(public.hr_att_requests(), '[]'::jsonb, 'another team''s manager does not see it');
select is(pg_temp.err(format($$select public.hr_att_decide(%L, true)$$, (select id from hr.att_requests where profile_id = pg_temp.p(5)))), 'Only the person''s manager or an Admin can decide this.', 'nor decide it');
select pg_temp.be(6);
select is(pg_temp.err(format($$select public.hr_att_decide(%L, false, '')$$, (select id from hr.att_requests where profile_id = pg_temp.p(5)))), 'Write a reason of at least 5 characters.', 'a refusal needs a reason');
select is(public.hr_att_decide((select id from hr.att_requests where profile_id = pg_temp.p(5)), false, 'You were not at work')->>'status', 'refused', 'their manager refuses it');
select pg_temp.be(5);
select is(public.hr_att_me()->>'state', 'out', 'a refused punch in does not count');
select is((select count(*)::int from hr.att_events where profile_id = pg_temp.p(5)), 2, 'the original is still there, marked void');
select is(public.hr_att_punch('in', null, null, null, null, 'My laptop has no location')->>'state', 'in', 'a second try');
select pg_temp.be(6);
select is(public.hr_att_decide((select id from hr.att_requests where profile_id = pg_temp.p(5) and status = 'pending'), true)->>'status', 'approved', 'approved this time');
select is(public.hr_att_day(pg_temp.p(5), (now() at time zone 'Australia/Melbourne')::date)->'day'->'places'->0->>'place', 'approved', 'the day shows it as approved');

-- ---------------------------------------------------------------- two divisions, two time zones
select pg_temp.be(1);
select is(pg_temp.err($$select public.hr_att_config_save('division', jsonb_build_object('name', 'Zz Perth', 'state', 'WA', 'startsOn', current_date + 1, 'rules', '{"start":"09:00","finish":"17:00"}'::jsonb))$$), 'A division needs its hours, work days, minutes before late and breaks.', 'a new division needs its rules');
select is(jsonb_array_length(public.hr_att_config_save('division', jsonb_build_object('name', 'Zz Perth', 'address', '1 Test Street', 'state', 'WA', 'startsOn', (now() at time zone 'Australia/Melbourne')::date, 'rules',
 '{"timeZone":"Australia/Perth","lat":-31.95,"lng":115.86,"radius":300,"outside":"flag","start":"08:00","finish":"16:00","workDays":[1,2,3,4,5],"lateMinutes":5,"breaks":[{"name":"Morning tea","start":"10:00","minutes":10,"times":1},{"name":"Lunch","start":"12:00","minutes":45,"times":1},{"name":"Afternoon tea","start":"14:00","minutes":10,"times":2},{"name":"Prayer","start":"13:00","minutes":15,"times":3}]}'::jsonb))->'divisions'), 2, 'Perth added with four breaks');
select ok(public.hr_att_config_save('person', jsonb_build_object('id', pg_temp.p(7), 'divisionId', (select id from hr.att_divisions where name = 'Zz Perth'), 'startsOn', (now() at time zone 'Australia/Melbourne')::date)) is not null, 'person 7 works in Perth');
select pg_temp.be(7);
select is(public.hr_att_me()->>'timeZone', 'Australia/Perth', 'their times are in Perth time');
select is(jsonb_array_length(public.hr_att_me()->'breaks'), 4, 'they have Perth''s four breaks');
select is(public.hr_att_punch('in', null, -31.90, 115.86, 20)->>'state', 'in', 'outside in Perth: allowed');
select ok(public.hr_att_me()->'day'->'flags' ? 'outside', 'and flagged');
select is((select work_date from hr.att_days where profile_id = pg_temp.p(7)), (now() at time zone 'Australia/Perth')::date, 'the day is Perth''s date');
select is((select rules->'breaks'->3->>'times' from hr.att_days where profile_id = pg_temp.p(7)), '3', 'the prayer break three times');
select is(public.hr_att_punch('break_start', (select b->>'key' from hr.att_days d, jsonb_array_elements(d.rules->'breaks') b where d.profile_id = pg_temp.p(7) and b->>'name' = 'Afternoon tea'))->>'state', 'break', 'a break with several uses');
select is(public.hr_att_punch('break_end')->>'state', 'in', 'ended');
select is(public.hr_att_punch('break_start', (select b->>'key' from hr.att_days d, jsonb_array_elements(d.rules->'breaks') b where d.profile_id = pg_temp.p(7) and b->>'name' = 'Afternoon tea'))->>'state', 'break', 'and used a second time');
select public.hr_att_punch('break_end');
-- allowed at a second division, and works from anywhere
select pg_temp.be(1);
select ok(public.hr_att_config_save('person', jsonb_build_object('id', pg_temp.p(2), 'divisionId', pg_temp.melb(), 'allowed', jsonb_build_array((select id from hr.att_divisions where name = 'Zz Perth')), 'startsOn', (now() at time zone 'Australia/Melbourne')::date)) is not null, 'person 2 may also work in Perth');
select ok(public.hr_att_config_save('person', jsonb_build_object('id', pg_temp.p(6), 'divisionId', pg_temp.melb(), 'anywhere', true, 'startsOn', (now() at time zone 'Australia/Melbourne')::date)) is not null, 'person 6 works from anywhere');
select pg_temp.be(2);
select is(public.hr_att_punch('in', null, -31.95, 115.86, 20)->>'state', 'in', 'punched in at the other allowed division');
select pg_temp.be(6);
select is(public.hr_att_punch('in')->>'state', 'in', 'anywhere: no location asked');

-- ---------------------------------------------------------------- a past day: late, breaks too long, net time, and settings never rewrite it
select pg_temp.be(1);
select ok(pg_temp.day(3, pg_temp.weekday(), 'in 09:25', 'break_start:tea 10:30', 'break_end:tea 10:52', 'break_start:lunch 12:30', 'break_end:lunch 13:00', 'out 17:00') is not null, 'a finished day');
create temp table d3 as select public.hr_att_day(pg_temp.p(3), pg_temp.weekday()) j;
select is((select j->'day'->>'netMinutes' from d3), '403', 'net work = in to out less the breaks');
select is((select j->'day'->>'breakMinutes' from d3), '52', 'break minutes');
select is((select j->'day'->>'lateBy' from d3), '25', 'late by 25 min');
select is((select string_agg(s->>'overBy', ',') from d3, jsonb_array_elements(j->'day'->'segments') s where s->>'kind' = 'break'), '7,0', 'tea over by 7 min, lunch not');
select is(pg_temp.err(format($$select public.hr_att_config_save('rules', jsonb_build_object('scope', 'division', 'id', %L, 'startsOn', %L::date, 'rules', '{}'::jsonb))$$, pg_temp.melb(), pg_temp.ago(1))), 'Choose today or a later date. Past days are never changed.', 'a change cannot start in the past');
select is(public.hr_att_config_save('rules', jsonb_build_object('scope', 'division', 'id', pg_temp.melb(), 'startsOn', pg_temp.ago(0), 'rules', hr.att_scope_rules('division', pg_temp.melb(), pg_temp.ago(0)) || '{"start":"07:00","finish":"15:00","breaks":[{"key":"tea","name":"Tea","start":"10:30","minutes":60,"times":1}]}'))->'divisions'->0->'rules'->>'start', '07:00', 'new hours and one longer break from today');
select is(public.hr_att_day(pg_temp.p(3), pg_temp.weekday())->'day', (select j->'day' from d3), 'the past day is exactly as it was');
select is(public.hr_att_config_save('rules', jsonb_build_object('scope', 'person', 'id', pg_temp.p(4), 'startsOn', pg_temp.ago(-3), 'rules', '{"start":"11:00","finish":"19:00"}'::jsonb)) is not null, true, 'one person''s hours from a later date');
select is(hr.att_rules_for(pg_temp.p(4), pg_temp.ago(0))->>'start', '07:00', 'not yet today');
select is(row(hr.att_rules_for(pg_temp.p(4), pg_temp.ago(-3))->>'start', hr.att_rules_for(pg_temp.p(4), pg_temp.ago(-3))->'breaks'->0->>'minutes')::text, '(11:00,60)', 'from that date their hours, with the division''s breaks');

-- ---------------------------------------------------------------- forgotten punch out, corrections
select ok(pg_temp.day(4, pg_temp.ago(20), 'in 09:00', 'break_start:tea 10:30', 'break_end:tea 10:45') is not null, 'a day without a punch out');
select is((select row(j->>'missing', j->>'lastOut', j->>'netMinutes')::text from (select public.hr_att_day(pg_temp.p(4), pg_temp.ago(20))->'day' j) x), '(true,,90)', 'flagged; the unknown time is not counted or guessed');
select pg_temp.be(4);
select ok(public.hr_att_me()->'missing' ? pg_temp.ago(20)::text, 'the person is told which day');
select is(public.hr_att_me()->>'state', 'in', 'and can still work today');
create function pg_temp.at(d date, t text) returns text language sql as $$ select ((d::text || ' ' || t)::timestamp at time zone 'Australia/Melbourne')::text $$;
select is(pg_temp.err(format($$select public.hr_att_correction(null, %L, jsonb_build_array(jsonb_build_object('action','add','kind','out','at',%L)), '')$$, pg_temp.ago(20), pg_temp.at(pg_temp.ago(20), '17:00'))), 'Write a reason of at least 5 characters.', 'a correction needs a reason');
select is(public.hr_att_correction(null, pg_temp.ago(20), jsonb_build_array(jsonb_build_object('action', 'add', 'kind', 'out', 'at', pg_temp.at(pg_temp.ago(20), '17:00')),
  jsonb_build_object('action', 'change', 'eventId', (select id from hr.att_events where profile_id = pg_temp.p(4) and kind = 'in' order by at limit 1), 'at', pg_temp.at(pg_temp.ago(20), '08:30'))), 'I forgot to punch out')->>'status', 'pending', 'asked');
select is(public.hr_att_day(null, pg_temp.ago(20))->'day'->>'missing', 'true', 'nothing changes until it is approved');
select pg_temp.be(6);
select is(pg_temp.err(format($$select public.hr_att_decide(%L, true)$$, (select id from hr.att_requests where kind = 'correction'))), 'Only the person''s manager or an Admin can decide this.', 'another manager is refused');
select pg_temp.be(2);
select is(public.hr_att_decide((select id from hr.att_requests where kind = 'correction'), true)->>'status', 'approved', 'the manager approves');
select is((select row(j->>'missing', j->>'netMinutes')::text from (select public.hr_att_day(pg_temp.p(4), pg_temp.ago(20))->'day' j) x), '(false,495)', 'the day is complete');
select is((select count(*)::int from hr.att_events where profile_id = pg_temp.p(4) and kind = 'in' and at = pg_temp.at(pg_temp.ago(20), '09:00')::timestamptz), 1, 'the original time is kept');
select pg_temp.be(4);
select ok(public.hr_att_correction(null, pg_temp.ago(20), jsonb_build_array(jsonb_build_object('action', 'add', 'kind', 'in', 'at', pg_temp.at(pg_temp.ago(20), '16:00'))), 'A wrong request') is not null, 'a request that does not fit the day');
select pg_temp.be(2);
select matches(pg_temp.err(format($$select public.hr_att_decide(%L, true)$$, (select id from hr.att_requests where kind = 'correction' and status = 'pending'))), '^These times are not in order', 'cannot be approved');

-- ---------------------------------------------------------------- who sees whom
select pg_temp.be(3);
select is(pg_temp.err(format($$select public.hr_att_day(%L, current_date)$$, pg_temp.p(4))), 'You can only see your own attendance and your team''s.', 'a colleague is refused the day');
select is(pg_temp.err(format($$select public.hr_att_month(%L, current_date)$$, pg_temp.p(4))), 'You can only see your own attendance and your team''s.', 'and the month');
select is(pg_temp.err($$select public.hr_att_board()$$), 'Only an Admin or a manager can open this.', 'staff cannot open the Attendance screen');
select pg_temp.be(2);
select is((select string_agg(r->>'name', ',') from jsonb_array_elements(public.hr_att_board()->'rows') r), 'Zz Att3,Zz Att4', 'a manager sees only their team');
select is(pg_temp.err(format($$select public.hr_att_day(%L, current_date)$$, pg_temp.p(5))), 'You can only see your own attendance and your team''s.', 'and is refused another team');
select pg_temp.be(1);
select is((select count(*)::int from jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'name' like 'Zz Att%'), 6, 'an Admin sees everyone');
select is((select r->>'status' from jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'name' = 'Zz Att6'), 'in', 'person 6 is in');
select ok(public.hr_att_config_save('department', jsonb_build_object('divisionId', pg_temp.melb(), 'name', 'Zz Admissions', 'managerId', pg_temp.p(6))) is not null, 'a department with a manager');
select ok(public.hr_att_config_save('person', jsonb_build_object('id', pg_temp.p(4), 'divisionId', pg_temp.melb(), 'departmentId', (select id from hr.att_departments where name = 'Zz Admissions'), 'startsOn', pg_temp.ago(0))) is not null, 'person 4 moves into it');
select pg_temp.be(6);
select is((select string_agg(r->>'name', ',') from jsonb_array_elements(public.hr_att_board()->'rows') r), 'Zz Att4,Zz Att5', 'the department''s manager sees its staff as well as their own reports');

-- ---------------------------------------------------------------- leave and public holiday show
set local session_replication_role = replica;
insert into hr.leave_requests(profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, created_by) select pg_temp.p(3), id, pg_temp.ago(30), pg_temp.ago(30), 'days', 1, 7.6, 'approved', '7d000000-0000-0000-0000-000000000001' from hr.leave_types order by sort_order limit 1;
set local session_replication_role = origin;
select pg_temp.be(3);
select isnt((select x->>'leave' from jsonb_array_elements(public.hr_att_month(null, pg_temp.ago(30))->'days') x where x->>'date' = pg_temp.ago(30)::text), null, 'approved leave shows in the month');
select is(jsonb_array_length(public.hr_att_month(null, date '2027-02-10')->'days'), 28, 'every day of the month is listed');

-- ---------------------------------------------------------------- desktop app
select pg_temp.be(4);
select is(pg_temp.err(format($$select public.hr_att_device_link(%L, 'PC', 'Windows 11', '1.0.0')$$, repeat('a', 64))), 'The desktop agent is not switched on.', 'no computer is linked while the agent is off');
select pg_temp.be(1); select public.hr_att_config_save('settings', '{"agent_on":true,"shots_on":true}');
select pg_temp.be(4);
select is(pg_temp.err(format($$select public.hr_att_device_link(%L, 'PC', 'Windows 11', '1.0.0')$$, repeat('a', 64))), 'Read and accept what is recorded first.', 'notice not accepted: no agent');
select is(pg_temp.err($$select public.hr_att_notice_accept(0)$$), 'The notice has changed. Read the new one first.', 'only the current notice can be accepted');
select isnt(public.hr_att_notice_accept((public.hr_att_me()->'notice'->>'version')::int)->'notice'->>'acceptedAt', null, 'accepted, with the date');
select is(public.hr_att_device_link(repeat('a', 64), 'PC', 'Windows 11', '1.0.0')->>'linked', 'true', 'linked');
-- time does not pass inside one transaction: person 4 started ten minutes ago
set local session_replication_role = replica; update hr.att_events set at = at - interval '10 minutes' where profile_id = pg_temp.p(4) and at > now() - interval '1 minute'; set local session_replication_role = origin;
select is(public.hr_att_agent(repeat('9', 64), 'sync')->>'error', 'not_linked', 'an unknown token gets nothing');
select is((select row(j->>'record', j->>'shots', j->>'shotSeconds', j->>'state')::text from (select public.hr_att_agent(repeat('a', 64), 'sync', '{"recording":true}') j) x), '(true,true,300,in)', 'the app follows the punch made on the website');
select is((select row(r->>'online', r->>'recording')::text from (select pg_temp.be(1)) z, jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'name' = 'Zz Att4'), '(true,true)', 'the screen shows the app online and recording');
select is(public.hr_att_agent(repeat('a', 64), 'shot', '{"group":"7d0000d0-0000-0000-0000-000000000001","screen":1,"bytes":90000}')->>'path' ~ ('^' || pg_temp.p(4)), true, 'a screenshot is taken under the token''s own person');
select ok((public.hr_att_agent(repeat('a', 64), 'shot_stored', jsonb_build_object('id', (select id from hr.att_shots limit 1)))->>'ok')::boolean, 'stored');
select ok(public.hr_att_agent(repeat('a', 64), 'shot', '{"group":"7d0000d0-0000-0000-0000-000000000001","screen":2,"bytes":90000}')->>'id' is not null, 'the second screen of the same moment');
select is((select count(distinct taken_at)::int from hr.att_shots), 1, 'both have the same time');
select is(public.hr_att_agent(repeat('a', 64), 'shot', '{"group":"7d0000d0-0000-0000-0000-000000000002","screen":1}')->>'skip', 'too_soon', 'not more often than the setting');
select is(public.hr_att_agent(repeat('a', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-000000000009","kind":"break_start","breakKey":"tea"}')->>'state', 'break', 'tea from the tray');
select pg_temp.be(4); select is(public.hr_att_me()->>'state', 'break', 'the website shows it');
select is(public.hr_att_agent(repeat('a', 64), 'sync')->>'record', 'false', 'recording stops on the break');
set local session_replication_role = replica; update hr.att_events set at = at - interval '1 minute' where profile_id = pg_temp.p(4) and at > now() - interval '1 minute'; set local session_replication_role = origin;
select is(public.hr_att_agent(repeat('a', 64), 'shot', '{"group":"7d0000d0-0000-0000-0000-000000000003","screen":1}')->>'skip', 'not_working', 'a screenshot on a break is refused');
select is(public.hr_att_agent(repeat('a', 64), 'activity', '{"items":[{"id":"7d0000e0-0000-0000-0000-000000000001","kind":"active","startAge":0,"endAge":0}]}')->>'saved', '0', 'activity on a break is refused');
select is(public.hr_att_agent(repeat('a', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-000000000009","kind":"break_start","breakKey":"tea"}')->>'repeated', 'true', 'the same tray press sent twice is taken once');
select is(public.hr_att_agent(repeat('a', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-000000000010","kind":"break_end"}')->>'state', 'in', 'back');

-- offline and late: person 5 with an open past stretch
select pg_temp.be(5); select public.hr_att_notice_accept((public.hr_att_me()->'notice'->>'version')::int); select public.hr_att_device_link(repeat('b', 64), 'PC5', 'Windows 11', '1.0.0');
select is(public.hr_att_agent(repeat('b', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-000000000011","kind":"out","age":7200,"lat":-37.8128,"lng":144.9546,"accuracy":20}')->>'refused', 'request', 'a late punch that no longer fits goes to the manager');
select is((select row(kind, status, changes->0->>'kind')::text from hr.att_requests where profile_id = pg_temp.p(5) order by created_at desc, kind limit 1), '(correction,pending,out)', 'as a request, never lost');
select pg_temp.day(6, pg_temp.ago(25), 'in 09:00', 'out 17:00');
select pg_temp.be(6); select public.hr_att_punch('out');
set local session_replication_role = replica; delete from hr.att_events where profile_id = pg_temp.p(6) and at > now() - interval '1 day'; delete from hr.att_days where profile_id = pg_temp.p(6) and work_date >= pg_temp.ago(1); set local session_replication_role = origin;
select public.hr_att_notice_accept((public.hr_att_me()->'notice'->>'version')::int); select public.hr_att_device_link(repeat('c', 64), 'PC6', 'Windows 11', '1.0.0');
select is(public.hr_att_agent(repeat('c', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-000000000012","kind":"in","age":3600}')->>'state', 'in', 'an offline punch in an hour ago');
select is((select row(late, round(extract(epoch from now() - at) / 60)::int, source)::text from hr.att_events where client_id = '7d0000c0-0000-0000-0000-000000000012'), '(t,60,desktop)', 'keeps its real time and is marked late');
select is(public.hr_att_agent(repeat('c', 64), 'activity', '{"items":[{"id":"7d0000e0-0000-0000-0000-000000000002","kind":"active","startAge":3500,"endAge":1700},{"id":"7d0000e0-0000-0000-0000-000000000003","kind":"idle","startAge":1700,"endAge":0}]}')->>'saved', '2', 'its activity follows');
select is((select row(j->>'activityPercent', j->>'idleMinutes')::text from (select pg_temp.be(1)) z, (select public.hr_att_day(pg_temp.p(6), pg_temp.ago(0))->'day' j) x), '(50,28)', 'activity % = active / net work');
select is((select r->>'status' from (select pg_temp.be(1)) z, jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'name' = 'Zz Att6'), 'idle', 'the screen shows idle');
select is(public.hr_att_agent(repeat('c', 64), 'shot', '{"group":"7d0000d0-0000-0000-0000-000000000009","screen":1,"age":1800}')->>'id' is not null, true, 'a late screenshot');
select is((select late from hr.att_shots where profile_id = pg_temp.p(6)), true, 'is marked late');
select is(public.hr_att_agent(repeat('c', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-000000000013","kind":"break_start","breakKey":"tea","age":600}')->>'state', 'break', 'a break taken offline ten minutes ago');
select ok((select max(ended_at) <= now() - interval '9 minutes' from hr.att_activity where profile_id = pg_temp.p(6)), 'activity is cut at the break');

-- screenshots: who may open them, and the log
select pg_temp.be(3);
select is(pg_temp.err(format($$select public.hr_att_shots_open(array[%L]::uuid[])$$, (select id from hr.att_shots where profile_id = pg_temp.p(4) and stored))), 'Only an Admin or the person''s manager can open this. Ask HR for a copy of your own records.', 'a colleague cannot open a screenshot');
select pg_temp.be(6);
select ok(public.hr_att_shots_open(array[(select id from hr.att_shots where profile_id = pg_temp.p(4) and stored)]) is not null, 'the manager can');
select is((select viewer from hr.att_shot_views), '7d000000-0000-0000-0000-000000000006'::uuid, 'and the view is logged');
select pg_temp.be(4);
select is(pg_temp.err(format($$select public.hr_att_shots_open(array[%L]::uuid[])$$, (select id from hr.att_shots where profile_id = pg_temp.p(4) and stored))), 'Only an Admin or the person''s manager can open this. Ask HR for a copy of your own records.', 'staff cannot open their own by a direct call');
select is(pg_temp.err(format($$select public.hr_att_shot_views(%L, %L)$$, pg_temp.p(4), pg_temp.ago(0))), 'Only an Admin or the person''s manager can open this. Ask HR for a copy of your own records.', 'nor who opened them');
select is((select count(*)::int from pg_policy where polrelid = 'storage.objects'::regclass and (pg_get_expr(polqual, polrelid) like '%staff-screenshots%' or pg_get_expr(polwithcheck, polrelid) like '%staff-screenshots%')), 0, 'no storage rule opens the bucket');
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id in ('staff-screenshots', 'desktop-app')), 0, 'a signed-in person lists nothing in the private buckets');
select throws_ok($$insert into storage.objects(bucket_id, name) values ('staff-screenshots', 'zz.jpg')$$, '42501', null, 'and cannot add a file');
select throws_ok($$select * from hr.att_events$$, '42501', null, 'the tables are closed');
select throws_ok($$select public.hr_att_agent(repeat('a', 64), 'sync')$$, '42501', null, 'the app''s function is for the server only');
select throws_ok($$select public.hr_att_purge()$$, '42501', null, 'so is the clean-up');
reset role;

-- cancelled computer, another person on the same computer, a new notice
select pg_temp.be(1); select public.hr_att_config_save('device_cancel', jsonb_build_object('id', (select id from hr.att_devices where token_hash = repeat('a', 64))));
select is(public.hr_att_agent(repeat('a', 64), 'sync')->>'error', 'cancelled', 'a cancelled computer gets nothing');
select is(public.hr_att_agent(repeat('a', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-000000000014","kind":"out"}')->>'error', 'cancelled', 'and cannot punch');
select pg_temp.be(4); select is(public.hr_att_device_link(repeat('a', 64), 'PC', '', '')->>'reason', 'cancelled', 'nor link again with the old token');
select is(pg_temp.err($$select public.hr_att_config_save('device_allow', '{}')$$), 'Only an administrator can do this.', 'only an Admin allows it again');
select pg_temp.be(1); select public.hr_att_config_save('device_allow', jsonb_build_object('id', (select id from hr.att_devices where token_hash = repeat('a', 64))));
select is(public.hr_att_agent(repeat('a', 64), 'sync')->>'error', null, 'allowed again by an Admin');
select pg_temp.be(4);
select is(public.hr_att_device_link(repeat('c', 64), 'PC6', '', '')->>'reason', 'changed', 'another person signing in ends the first person''s link');
select is(public.hr_att_agent(repeat('c', 64), 'sync')->>'error', 'cancelled', 'so nothing is recorded under the wrong name');
select pg_temp.be(1); select public.hr_att_config_save('settings', '{"shot_seconds":60}');
select is((select max(version) from hr.att_notices), 6, 'a new interval makes a new notice');
select is(public.hr_att_agent(repeat('b', 64), 'sync')->>'agent', 'false', 'and recording waits until it is accepted');
select matches((select lines->1->>'text' from hr.att_notices where version = 6), 'every minute', 'the notice states the interval');

-- ---------------------------------------------------------------- the table: day, week and month (a past Monday to Sunday of person 5)
create function pg_temp.mon(n int) returns date language sql as $$ select date_trunc('week', now() at time zone 'Australia/Melbourne')::date - 42 + n $$;
create function pg_temp.cell(n int) returns jsonb language sql as $$ select d from jsonb_array_elements(public.hr_att_grid(pg_temp.mon(0), pg_temp.mon(6))->'people') p, jsonb_array_elements(p->'days') d where p->>'name' = 'Zz Att5' and d->>'date' = pg_temp.mon(n)::text $$;
set local session_replication_role = replica;
update hr.att_rules set starts_on = pg_temp.mon(-14) where scope = 'division' and starts_on = (select min(starts_on) from hr.att_rules);
delete from hr.public_holidays where holiday_date between pg_temp.mon(0) and pg_temp.mon(6);
insert into hr.att_log(action, detail, at) values ('settings', '{"changed":{"attendance_on":{"from":false,"to":true}}}', pg_temp.mon(-7)::timestamp + interval '15 hours');
update hr.staff_profiles set created_at = pg_temp.mon(-60) where id = pg_temp.p(5);
insert into hr.public_holidays(holiday_date, name, state, status) values (pg_temp.mon(4), 'Zz Holiday', 'VIC', 'confirmed');
insert into hr.leave_requests(profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, created_by) select pg_temp.p(5), id, pg_temp.mon(3), pg_temp.mon(3), 'days', 1, 7.6, 'approved', '7d000000-0000-0000-0000-000000000001' from hr.leave_types order by sort_order limit 1;
set local session_replication_role = origin;
select pg_temp.day(5, pg_temp.mon(0), 'in 09:00', 'break_start:tea 10:30', 'break_end 10:45', 'break_start:lunch 12:30', 'break_end 13:12', 'out 17:00');
select pg_temp.day(5, pg_temp.mon(1), 'in 09:35', 'out 15:00');
select pg_temp.day(5, pg_temp.mon(2), 'in 09:00');
select pg_temp.be(6);
select is((select row(c->>'status', c->>'grossMinutes', c->>'netMinutes', c->>'expectedMinutes', c->>'breakMinutes', c->>'open')::text from pg_temp.cell(0) c), '(out,480,423,435,57,false)', 'a whole day: 8 h in all, 42 + 15 min of breaks, 7 h 15 min expected');
select is((select string_agg(b->>'name' || ' ' || (b->>'minutes') || '/' || (b->>'allowed') || ' over ' || (b->>'overBy') || ' x' || (b->>'used'), ', ' order by b->>'name') from pg_temp.cell(0) c, jsonb_array_elements(c->'breaks') b), 'Lunch 42/30 over 12 x1, Tea 15/15 over 0 x1', 'each break: used, allowed and over by');
select is((select row(c->>'status', c->>'lateBy', c->>'netMinutes')::text from pg_temp.cell(1) c), '(out,35,325)', 'a late start and a short day');
select is((select row(c->>'status', c->>'lastOut', c->>'grossMinutes', c->>'netMinutes')::text from pg_temp.cell(2) c), '(missing,,,0)', 'no punch out: flagged, no hours guessed');
select is((select row(c->>'status', c->>'expectedMinutes')::text from pg_temp.cell(3) c), '(leave,)', 'on leave: nothing is expected');
select is((select row(c->>'status', c->>'holiday', c->>'expectedMinutes')::text from pg_temp.cell(4) c), '(holiday,"Zz Holiday",)', 'a public holiday');
select is((select c->>'status' from pg_temp.cell(5) c), 'off', 'Saturday is a day off');
select is((select string_agg(d->>'status', ',' order by d->>'date') from jsonb_array_elements(public.hr_att_grid(pg_temp.mon(-7), pg_temp.mon(-5))->'people') p, jsonb_array_elements(p->'days') d where p->>'name' = 'Zz Att5'), 'unused,absent,absent', 'switched on during a day: that day is not missed, the next ones are');
select is((select string_agg(distinct d->>'status', ',') from jsonb_array_elements(public.hr_att_grid(pg_temp.mon(0), pg_temp.mon(2))->'people') p, jsonb_array_elements(p->'days') d where p->>'name' = 'Zz Att4'), 'unused', 'before a person was on the staff list no day is missed');
select is((select r - array['profileId', 'name', 'photo', 'divisionSet', 'waiting', 'noticeWaiting', 'hasApp', 'lastSeenAt'] from jsonb_array_elements(public.hr_att_board(pg_temp.mon(0))->'rows') r where r->>'name' = 'Zz Att5'), pg_temp.cell(0), 'the day table and the week show the same');
select is((select string_agg(p->>'name', ',') from jsonb_array_elements(public.hr_att_grid(pg_temp.mon(0), pg_temp.mon(6))->'people') p), 'Zz Att4,Zz Att5', 'a manager''s week holds their team only');
select is((select row(p->>'divisionSet')::text from jsonb_array_elements(public.hr_att_grid(pg_temp.mon(0), pg_temp.mon(6))->'people') p where p->>'name' = 'Zz Att5'), '(false)', 'nobody chose a division for person 5, and the screen says so');
select is(pg_temp.err($$select public.hr_att_grid(current_date - 40, current_date)$$), 'Choose a week or a month.', 'at most one month');
-- HR-PORTAL-TIDY: nobody is late on a confirmed public holiday; the hours are the same as on a working day
select pg_temp.day(5, pg_temp.mon(4), 'in 09:35', 'out 15:00');
select is((select row(c->>'status', c->>'lateBy', c->>'netMinutes', c->'flags' ? 'late')::text from pg_temp.cell(4) c), '(out,,325,f)', 'worked on a public holiday: never late, the hours as punched');
select pg_temp.be(1); update hr.public_holidays set status = 'review' where name = 'Zz Holiday'; select pg_temp.be(6);
select is((select c->>'lateBy' from pg_temp.cell(4) c), '35', 'a holiday nobody confirmed yet changes nothing');
select pg_temp.be(1); update hr.public_holidays set status = 'confirmed' where name = 'Zz Holiday'; select pg_temp.be(6);
select is((select string_agg(distinct d->>'status', ',') from jsonb_array_elements(public.hr_att_grid(pg_temp.ago(-7), pg_temp.ago(-7))->'people') p, jsonb_array_elements(p->'days') d where d->>'status' not in ('off', 'holiday', 'leave')), case when extract(isodow from pg_temp.ago(-7)) < 6 and not exists (select 1 from hr.public_holidays h where h.holiday_date = pg_temp.ago(-7) and h.state = 'VIC' and h.status = 'confirmed' and not h.is_optional) then 'future' end, 'a day to come is not a missed day');
select is(public.hr_att_board()->'noStaff', '[]'::jsonb, 'a manager is not told who has no staff record');
select pg_temp.be(1);
select ok(exists (select 1 from jsonb_array_elements(public.hr_att_board()->'noStaff') x where x->>'name' = 'Zz Att Admin'), 'an Admin sees the Admins without a staff record');
select pg_temp.be(3);
select is(pg_temp.err($$select public.hr_att_grid(current_date, current_date)$$), 'Only an Admin or a manager can open this.', 'staff cannot open the week or month of others');
select pg_temp.be(1);

-- the installer
select is(public.hr_att_release_info()->'release', 'null'::jsonb, 'no installer yet');
select ok(public.hr_att_release_start('1.0.0', 'Skyline.exe', '', '') is not null, 'an Admin starts an upload');
select public.hr_att_release_finish((select id from hr.att_releases), 5000000, repeat('f', 64), (select path from hr.att_releases));
select pg_temp.be(3); select is(public.hr_att_release_info(), '{"on": false}'::jsonb, 'staff see nothing while the link is off');
select is(pg_temp.err($$select public.hr_att_release_open()$$), 'The desktop app is not available yet.', 'and cannot download it');
select is(pg_temp.err($$select public.hr_att_release_start('1.0.1', 'x.exe', '', '')$$), 'Only an administrator can do this.', 'staff cannot upload');
select pg_temp.be(1); select public.hr_att_config_save('settings', '{"download_on":true}');
select pg_temp.be(3); select is(public.hr_att_release_info()->'release'->>'version', '1.0.0', 'on: staff see the version');
select ok(public.hr_att_release_open()->>'path' like 'windows/%', 'and can download it');
select is(public.hr_att_agent(repeat('b', 64), 'update')->>'update', null, 'an unsigned version never installs itself');
select set_config('request.jwt.claim.sub', '7d000000-0000-0000-0000-0000000000ff', true), set_config('request.jwt.claims', '{"sub":"7d000000-0000-0000-0000-0000000000ff","role":"authenticated"}', true);
select is(pg_temp.err($$select public.hr_att_release_info()$$), 'Staff only.', 'a student or agent login is refused');
select is(public.hr_att_me()->>'staff', 'false', 'and is not staff');

-- the clean-up
set local session_replication_role = replica;
update hr.att_shots set taken_at = now() - interval '31 days', path = 'old' where id = (select id from hr.att_shots where profile_id = pg_temp.p(4) order by screen limit 1);
insert into hr.att_activity(id, profile_id, kind, started_at, ended_at) values (gen_random_uuid(), pg_temp.p(3), 'idle', now() - interval '92 days', now() - interval '91 days'), (gen_random_uuid(), pg_temp.p(3), 'idle', now() - interval '80 days', now() - interval '79 days');
set local session_replication_role = origin;
select is((select row(jsonb_array_length(j->'shots'), j->>'activity', j->'shots'->0->>'path')::text from (select public.hr_att_purge() j) x), '(1,1,old)', 'a 31-day-old screenshot is listed and 91-day-old activity is gone');
select is((select count(*)::int from hr.att_activity where profile_id = pg_temp.p(3)), 1, 'the 79-day-old one stays');
select public.hr_att_purge((select array_agg(id) from hr.att_shots));
select is((select count(*)::int from hr.att_shots where taken_at < now() - interval '30 days'), 0, 'its row goes once the file is deleted');
select ok((select count(*) from hr.att_shots) >= 2, 'newer ones stay, even when asked');
select is((select last_ok from public.system_tick_tasks where task = 'attendance-purge'), null, 'the clean-up is one of the system tick''s tasks');
select matches(pg_get_functiondef('public.system_tick()'::regprocedure), 'attendance-purge', 'and the tick runs it');
select ok(not exists (select 1 from hr.att_events e where e.profile_id in (select pg_temp.p(n) from generate_series(2, 7) n) and e.recorded_at > (select one_punch_since from hr.att_settings) and e.at >= (select one_punch_since from hr.att_settings) and e.source <> 'correction' and not exists (select 1 from hr.att_time_links l where l.att_event_id = e.id)), 'every punch since attendance was switched on has its pay punch');
-- DESKTOP-LINK-FIX: the app is installed, its notice is not accepted
create function pg_temp.waits(n int) returns text language sql as $w$ select r->>'noticeWaiting' from jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'profileId' = pg_temp.p(n)::text $w$;
delete from hr.att_devices where profile_id = pg_temp.p(7); delete from hr.att_notice_acceptances where profile_id = pg_temp.p(7);
select pg_temp.be(1);
select is(pg_temp.waits(7), 'false', 'no app: nothing is said about a notice');
select pg_temp.be(7);
select ok(public.hr_att_app_opened('1.0.1'), 'the app tells that this person opened it');
select ok(public.hr_att_app_opened('1.0.2'), 'and again after an update');
select ok(pg_temp.err($$select public.hr_att_app_opened('<b>')$$) <> '', 'only a version number is taken');
select pg_temp.be(1);
select is((select row(count(*), max(app_version))::text from hr.att_app_opened where profile_id = pg_temp.p(7)), '(1,1.0.2)', 'one row for a person');
select is(pg_temp.waits(7), 'true', 'the Attendance screen knows the app is installed and the notice waits');
insert into hr.att_notice_acceptances(profile_id, version) select pg_temp.p(7), max(version) from hr.att_notices;
select is(pg_temp.waits(7), 'false', 'accepted: no longer');
select ok(not has_table_privilege('authenticated', 'hr.att_app_opened', 'select') and not has_function_privilege('anon', 'public.hr_att_app_opened(text)', 'execute'), 'nobody reads the table directly');

-- ---------------------------------------------------------------- ONE-PUNCH: one press is one attendance punch and one pay punch
-- 8 and 9 report to manager 2; 8 has never punched, 9 is still punched in on the old clock
set local session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('7d000000-0000-0000-0000-00000000000' || n)::uuid, 'zz.att' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from unnest(array[8, 9, 0]) n;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) select pg_temp.p(n), ('7d000000-0000-0000-0000-00000000000' || n)::uuid, 'Zz', 'Att' || n, 'zz.att' || n || '@example.test', 'active' from unnest(array[8, 9, 0]) n;
insert into hr.employment(profile_id, manager_id) select pg_temp.p(n), pg_temp.p(2) from unnest(array[8, 9, 0]) n;
insert into hr.time_events(profile_id, kind, at, source, recorded_by) values (pg_temp.p(9), 'punch_in', now() - interval '3 hours', 'web', '7d000000-0000-0000-0000-000000000009');
set local session_replication_role = origin;
create function pg_temp.pay(n int) returns text language sql as $$ select string_agg(kind || '/' || source, ',' order by at, recorded_at, case kind when 'break_end' then 0 else 1 end) from hr.time_events where profile_id = pg_temp.p(n) $$;
create function pg_temp.board(n int) returns jsonb language sql as $$ select r from jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'profileId' = pg_temp.p(n)::text $$;
select is((select count(*)::int from hr.att_time_links l join hr.time_events e on e.id = l.time_event_id where e.at < (select one_punch_since from hr.att_settings)), 0, 'nothing from before attendance was switched on is copied to pay');
select pg_temp.be(1);
select ok(public.hr_att_config_save('rules', jsonb_build_object('scope', 'person', 'id', pg_temp.p(8), 'startsOn', pg_temp.ago(0), 'rules', '{"breaks":[{"key":"tea","name":"Tea","start":"10:30","minutes":15,"times":1},{"key":"lunch","name":"Lunch","start":"12:30","minutes":30,"times":1}]}'::jsonb)) is not null, 'person 8 has tea and lunch');
select pg_temp.be(8);
select is(pg_temp.here('in')->>'state', 'in', 'person 8 punches in on the website');
select is((select row(t.kind, t.source, t.at = e.at, t.recorded_by)::text from hr.time_events t join hr.att_time_links l on l.time_event_id = t.id join hr.att_events e on e.id = l.att_event_id where t.profile_id = pg_temp.p(8)), '(punch_in,web,t,7d000000-0000-0000-0000-000000000008)', 'the pay punch has the same server time');
select is(pg_temp.err($$select public.hr_time_punch('punch_out', 'web')$$), 'Punch in from Attendance.', 'the old punch call is refused');
select is(public.hr_att_punch('break_start', 'tea', p_phone => true, p_client => '7d0000c0-0000-0000-0000-0000000000a1')->>'state', 'break', 'tea on the phone');
select is(public.hr_att_punch('break_start', 'tea', p_phone => true, p_client => '7d0000c0-0000-0000-0000-0000000000a1')->>'repeated', 'true', 'sent twice');
select public.hr_att_notice_accept((public.hr_att_me()->'notice'->>'version')::int), public.hr_att_device_link(repeat('8', 64), 'PC8', 'Windows 11', '1.0.1');
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.hr_att_agent(repeat('8', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-0000000000a2","kind":"break_end"}')->>'state', 'in', 'back, from the tray');
select is((select recorded_by from hr.time_events where profile_id = pg_temp.p(8) and kind = 'break_end'), '7d000000-0000-0000-0000-000000000008'::uuid, 'the tray''s pay punch is the person''s own');
select pg_temp.be(8);
select public.hr_att_punch('break_start', 'lunch');
select is(pg_temp.here('out')->>'state', 'out', 'punch out on lunch');
select is(pg_temp.pay(8), 'punch_in/web,break_start/mobile,break_end/web,break_start/web,break_end/web,punch_out/web', 'every press once in pay, whichever way it came');
select is((select row(count(*), bool_or(is_open), string_agg(array_to_string(flags, ','), ''))::text from hr.shifts(pg_temp.p(8), pg_temp.ago(1), pg_temp.ago(0))), '(1,f,"")', 'one closed pay shift with nothing to check');
-- if one of the two fails, neither is saved
create function pg_temp.no() returns trigger language plpgsql as $$ begin raise exception 'pay is not available'; end $$;
create trigger zz_no before insert on hr.time_events for each row execute function pg_temp.no();
select is(pg_temp.err($$select pg_temp.here('in')$$), 'pay is not available', 'the pay punch fails');
select is(row((select count(*) from hr.att_events where profile_id = pg_temp.p(8)), (select count(*) from hr.time_events where profile_id = pg_temp.p(8)))::text, '(6,6)', 'and neither is saved');
drop trigger zz_no on hr.time_events;

-- a full day: the breaks are taken out once, in both
update hr.att_settings set one_punch_since = now() - interval '10 days';
select pg_temp.day(8, pg_temp.ago(2), 'in 09:00', 'break_start:tea 10:30', 'break_end:tea 10:45', 'break_start:lunch 12:30', 'break_end:lunch 13:00', 'out 17:00');
create function pg_temp.both(n int, d date) returns text language sql as $$ select row((hr.att_day_json((select id from hr.att_days where profile_id = pg_temp.p(n) and work_date = d))->>'netMinutes')::int, (select sum(worked_minutes)::int from hr.shifts(pg_temp.p(n), d, d)), (select sum(break_minutes)::int from hr.shifts(pg_temp.p(n), d, d)))::text $$;
select is(pg_temp.both(8, pg_temp.ago(2)), '(435,435,45)', '8 h less 45 min of breaks, the same in Attendance and in pay');
-- corrections, both ways
select pg_temp.be(1);
select ok(public.hr_admin_time_correct(pg_temp.p(8), (select id from hr.time_events where profile_id = pg_temp.p(8) and kind = 'punch_out' and at < now() - interval '1 day'), 'punch_out', pg_temp.at(pg_temp.ago(2), '17:30')::timestamptz, 'Stayed later') is not null, 'HR corrects the pay punch');
select is(pg_temp.both(8, pg_temp.ago(2)), '(465,465,45)', 'Attendance follows');
select pg_temp.be(8);
select ok(public.hr_att_correction(null, pg_temp.ago(2), jsonb_build_array(jsonb_build_object('action', 'change', 'eventId', (select e.id from hr.att_effective((select id from hr.att_days where profile_id = pg_temp.p(8) and work_date = pg_temp.ago(2))) e where e.kind = 'out'), 'at', pg_temp.at(pg_temp.ago(2), '18:00'))), 'I left at six') is not null, 'the person asks for a correction');
select is(pg_temp.both(8, pg_temp.ago(2)), '(465,465,45)', 'nothing changes yet');
select pg_temp.be(2);
select public.hr_att_decide((select id from hr.att_requests where profile_id = pg_temp.p(8) and status = 'pending'), true);
select is(pg_temp.both(8, pg_temp.ago(2)), '(495,495,45)', 'approved: both change');
-- a refused location counts in neither
select pg_temp.be(8); select public.hr_att_punch('in', null, null, null, null, 'No location here');
select is((select last_kind || '' from (select kind last_kind from hr.time_effective(pg_temp.p(8)) order by at desc limit 1) x), 'punch_in', 'waiting for the manager, already in pay');
select pg_temp.be(2); select public.hr_att_decide((select id from hr.att_requests where profile_id = pg_temp.p(8) and status = 'pending'), false, 'You were not at work');
select is((select kind from hr.time_effective(pg_temp.p(8)) order by at desc, recorded_at desc limit 1), 'punch_out', 'refused: gone from pay too');
-- the press sent later
select pg_temp.be(8);
select is(public.hr_att_agent(repeat('8', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-0000000000a3","kind":"in","age":0}')->>'refused', 'location', 'the tray needs a location too');
set local session_replication_role = replica; delete from hr.att_time_links; delete from hr.time_events where profile_id = pg_temp.p(8); delete from hr.att_events where profile_id = pg_temp.p(8); delete from hr.att_requests where profile_id = pg_temp.p(8); delete from hr.att_days where profile_id = pg_temp.p(8); set local session_replication_role = origin;
select is(public.hr_att_agent(repeat('8', 64), 'punch', '{"id":"7d0000c0-0000-0000-0000-0000000000a4","kind":"in","age":600,"lat":-37.8128,"lng":144.9546,"accuracy":20}')->>'state', 'in', 'an offline punch from ten minutes ago');
select is((select round(extract(epoch from clock_timestamp() - at) / 60)::int from hr.time_events where profile_id = pg_temp.p(8)), 10, 'keeps its real time in pay');

-- the old clock's open punch: shown, asked for, never closed or guessed
select pg_temp.be(9);
select is((select row(public.hr_att_me()->'oldPunch'->>'waiting', public.hr_att_me()->>'state')::text), '(false,out)', 'the person is told about the old punch');
select is(pg_temp.here('in')->>'state', 'in', 'and can punch in on Attendance');
select is((select count(*)::int from hr.time_events where profile_id = pg_temp.p(9)), 2, 'the old punch is not closed');
select pg_temp.be(1); select isnt(pg_temp.board(9)->>'oldPunch', null, 'HR sees Old punch still open');
select pg_temp.be(9);
select is(pg_temp.err(format($$select public.hr_att_old_punch(null, %L, now() - interval '4 hours', 'I forgot it')$$, public.hr_att_me()->'oldPunch'->>'id')), 'The punch out must be after the punch in, within 24 hours and before the next punch in.', 'not before the punch in');
select is(public.hr_att_old_punch(null, (public.hr_att_me()->'oldPunch'->>'id')::uuid, now() - interval '1 hour', 'I forgot to punch out')->>'done', 'false', 'the person asks');
select is(public.hr_att_me()->'oldPunch'->>'waiting', 'true', 'waiting');
select pg_temp.be(3); select is(pg_temp.err(format($$select public.hr_att_old_punch(%L, null, now(), 'not mine at all')$$, pg_temp.p(9))), 'You can only see your own attendance and your team''s.', 'a colleague cannot');
select pg_temp.be(2); select public.hr_att_decide((select id from hr.att_requests where profile_id = pg_temp.p(9) and kind = 'old_punch'), true);
select is((select string_agg(worked_minutes::text || is_open, ',' order by started_at) from hr.shifts(pg_temp.p(9), pg_temp.ago(1), pg_temp.ago(0)) where not is_open), '120false', 'approved: the old shift is two hours');
select is((select count(*)::int from hr.att_events where profile_id = pg_temp.p(9)), 1, 'and Attendance has only its own punch');
select pg_temp.be(9); select is(public.hr_att_me()->>'oldPunch', null, 'nothing left to correct');

-- attendance off: the old clock as before; on again
select pg_temp.be(1); select public.hr_att_config_save('settings', '{"attendance_on":false,"agent_on":false,"shots_on":false}');
select pg_temp.be(0);
select ok(public.hr_time_punch('punch_in', 'web') is not null, 'off: the old punch works');
select is((select count(*)::int from hr.att_events where profile_id = pg_temp.p(0)), 0, 'and writes nothing to Attendance');
select pg_temp.be(9); select ok(public.hr_time_punch('punch_out', 'web') is not null, 'a shift begun on Attendance is finished on the old clock');
select pg_temp.be(1); select public.hr_att_config_save('settings', '{"attendance_on":true}'); select public.hr_att_config_save('settings', '{"agent_on":true,"shots_on":true}');
select ok(not (public.hr_att_config_get()->'settings' ? 'one_punch_since'), 'the date is not a setting');

select pg_temp.be(9); select is(pg_temp.here('out')->>'state', 'out', 'and closed on Attendance');
select is((select count(*)::int from hr.time_events where profile_id = pg_temp.p(9) and kind = 'punch_out' and source = 'web'), 1, 'one punch out in pay, not two');

-- location: outside where it is allowed waits for the manager; the screen has it for punch in and out
select pg_temp.be(1);
select ok(public.hr_att_config_save('rules', jsonb_build_object('scope', 'division', 'id', pg_temp.melb(), 'startsOn', pg_temp.ago(0), 'rules', hr.att_scope_rules('division', pg_temp.melb(), pg_temp.ago(0)) || '{"outside":"flag"}')) is not null, 'the division allows a punch outside');
select pg_temp.be(0);
select is(public.hr_att_punch('in', null, -37.8200, 144.9546, 20)->>'state', 'in', 'outside: punched in');
select is((select row(kind, status, reason ~ '^Punched in outside the office, 8[0-9]{2} m from Melbourne\.')::text from hr.att_requests where profile_id = pg_temp.p(0)), '(location,pending,t)', 'and waits for the manager');
select pg_temp.be(1);
select is((select row(b->'placeIn'->>'place', b->'placeIn'->>'request', b->>'placeOut')::text from pg_temp.board(0) b), '(outside,pending,)', 'the table shows Outside, waiting');
select is((select row(b->'placeIn'->>'place', (b->'placeIn'->>'distance')::int < 20)::text from pg_temp.board(9) b), '(inside,t)', 'and the office with the distance');

-- the employee's own screens carry no activity and no screenshots; the Admin's do; an export is Admin only and logged
set local session_replication_role = replica; update hr.att_shots set stored = true where profile_id = pg_temp.p(4); set local session_replication_role = origin;
select pg_temp.be(4);
create temp table mine as select public.hr_att_me() me, public.hr_att_day(null, pg_temp.ago(0)) d, public.hr_att_day(pg_temp.p(4), pg_temp.ago(0)) d2, public.hr_att_month(null, pg_temp.ago(0)) m;
select ok((select bool_and(x::text !~ 'activityPercent|activeMinutes|idleMinutes') from mine, lateral (values (me), (d), (d2), (m)) v(x)), 'no activity figures anywhere');
select is((select row(d->'shots', d->'activity', d2->'shots', d2->'activity')::text from mine), '([],[],[],[])', 'no screenshots and no activity, by name either');
select is((select string_agg(k, ',') from mine, jsonb_array_elements(me->'devices') x, jsonb_object_keys(x) k), 'hash', 'only the computer''s fingerprint, which the app needs');
select pg_temp.be(1);
select ok((select jsonb_array_length(x->'shots') > 0 and x->'day' ? 'activityPercent' from (select public.hr_att_day(pg_temp.p(4), pg_temp.ago(0)) x) y), 'the Admin still sees both');
select is((select row(jsonb_array_length(x->'shots') > 0, x->>'name')::text from (select public.hr_att_export(pg_temp.p(4), pg_temp.ago(6), pg_temp.ago(0)) x) y), '(t,"Zz Att4")', 'an Admin exports a person''s own records');
select is((select row(actor, detail->>'from')::text from hr.att_log where action = 'data_exported' and profile_id = pg_temp.p(4)), row('7d000000-0000-0000-0000-000000000001'::uuid, pg_temp.ago(6))::text, 'and it is logged');
select is(pg_temp.err(format($$select public.hr_att_export(%L, current_date - 40, current_date)$$, pg_temp.p(4))), 'Choose a period of up to 31 days.', 'at most 31 days');
select pg_temp.be(6); select is(pg_temp.err(format($$select public.hr_att_export(%L, current_date, current_date)$$, pg_temp.p(4))), 'Only an administrator can do this.', 'not a manager');
select pg_temp.be(4); select is(pg_temp.err(format($$select public.hr_att_export(%L, current_date, current_date)$$, pg_temp.p(4))), 'Only an administrator can do this.', 'nor the person');
select ok(not has_table_privilege('authenticated', 'hr.att_time_links', 'select') and not has_function_privilege('authenticated', 'hr.att_old_close(uuid,uuid,timestamptz,text)', 'execute'), 'nothing is open directly');
select ok((select lines::text !~ 'Who sees it", "text": "You,' from hr.att_notices order by version desc limit 1), 'the notice no longer says staff see it on their screens');

-- OFFICE-QR (owner 2026-12-24): one code for each office; a scan with the person's own phone punches in, never out
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('7d000000-0000-0000-0000-0000000000a1', 'zz.qr1@example.test', now(), '{}', 'authenticated', 'authenticated'), ('7d000000-0000-0000-0000-0000000000a2', 'zz.qr2@example.test', now(), '{}', 'authenticated', 'authenticated');
set local session_replication_role = replica;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) values ('7d0000a0-0000-0000-0000-0000000000a1', '7d000000-0000-0000-0000-0000000000a1', 'Zz', 'Qr', 'zz.qr1@example.test', 'active');
insert into hr.employment(profile_id) values ('7d0000a0-0000-0000-0000-0000000000a1');
set local session_replication_role = origin;
create function pg_temp.qr(n int) returns void language plpgsql as $$ declare v text := '7d000000-0000-0000-0000-0000000000a' || n; begin
 perform set_config('request.jwt.claim.sub', v, true); perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal2')::text, true); end $$;
create function pg_temp.scan(c text, lat float8 default -37.8128, acc float8 default 20, again boolean default false, client uuid default null) returns jsonb language sql as $$ select public.hr_att_scan(c, lat, case when lat is null then null else 144.9546 end, acc, client, again) $$;
create temp table qr(n int, code text);
select pg_temp.be(1);
select ok(public.hr_att_config_save('rules', jsonb_build_object('scope', 'division', 'id', pg_temp.melb(), 'startsOn', pg_temp.ago(0), 'rules', hr.att_scope_rules('division', pg_temp.melb(), pg_temp.ago(0)) || '{"outside":"block"}')) is not null, 'outside is blocked again');
insert into qr select 1, substring(public.hr_att_office_code(pg_temp.melb())->>'link' from '/punch/([0-9a-f]{32})$');
select ok((select code is not null from qr where n = 1), 'an Admin gets the office''s code');
select ok((select public.hr_att_office_code(pg_temp.melb())->>'link' like '%' || code from qr where n = 1), 'opening it again gives the same code');
select pg_temp.qr(1);
select is(pg_temp.err(format($$select public.hr_att_office_code(%L)$$, pg_temp.melb())), 'Only an administrator can do this.', 'staff cannot open or make a code');
select is((select pg_temp.scan('nope'))->>'refused', 'code', 'an unknown code');
select matches((select pg_temp.scan(code, -37.9) from qr where n = 1)->>'message', '^You are [0-9]+ m from Melbourne', 'a photo of the code does not work away from the office');
select is((select count(*)::int from hr.att_events where profile_id = '7d0000a0-0000-0000-0000-0000000000a1'), 0, 'nothing is saved by a refused scan');
select is((select row(r->>'scan', r->>'state', r->>'office')::text from (select pg_temp.scan(code, client => '7d0000c0-0000-0000-0000-0000000000a1') r from qr where n = 1) x), '(in,in,Melbourne)', 'one scan at the office: punched in');
select is((select pg_temp.scan(code, client => '7d0000c0-0000-0000-0000-0000000000a1') from qr where n = 1)->>'scan', 'in', 'the same scan sent again answers the same');
select is((select pg_temp.scan(code) from qr where n = 1)->>'scan', 'already', 'a second scan changes nothing');
select is((select string_agg(kind || ':' || source || ':' || place, ',') from hr.att_events where profile_id = '7d0000a0-0000-0000-0000-0000000000a1'), 'in:qr:inside', 'one punch, marked as the office QR');
select is((select string_agg(kind, ',') from hr.time_events where profile_id = '7d0000a0-0000-0000-0000-0000000000a1'), 'punch_in', 'and it is in the pay hours, once');
select is(public.hr_att_punch('break_start', 'tea')->>'state', 'break', 'a break as always');
select is((select row(r->>'scan', r->>'state')::text from (select pg_temp.scan(code) r from qr where n = 1) x), '(already,break)', 'a scan on a break does not end it');
select is(pg_temp.here('out')->>'state', 'out', 'punch out with the button');
select is((select row(r->>'scan', r->>'state')::text from (select pg_temp.scan(code) r from qr where n = 1) x), '(just_out,out)', 'a scan right after a punch out asks first');
select is((select row(r->>'scan', r->>'state')::text from (select pg_temp.scan(code, null, null, true) r from qr where n = 1) x), '(in,in)', 'scanned again on purpose, without a location: punched in');
select is((select row(kind, status, reason)::text from hr.att_requests where profile_id = '7d0000a0-0000-0000-0000-0000000000a1'), '(location,pending,"Scanned the office QR code of Melbourne. The phone gave no usable location.")', 'and the manager checks it');
select pg_temp.qr(2);
select is((select pg_temp.scan(code) from qr where n = 1)->>'refused', 'staff', 'an account without a staff record is not punched in');
select pg_temp.be(1);
insert into qr select 2, substring(public.hr_att_office_code(pg_temp.melb(), true)->>'link' from '/punch/([0-9a-f]{32})$');
select ok((select count(distinct code) = 2 from qr) and (select count(*) = 1 from hr.att_office_codes where stopped_at is null and division_id = pg_temp.melb()), 'a new code, one in use');
select is((select count(*)::int from hr.att_log where action = 'office_qr'), 2, 'each code made is logged');
select pg_temp.qr(1);
select is((select pg_temp.scan(code) from qr where n = 1)->>'refused', 'code', 'the old poster stops working');
select is((select pg_temp.scan(code) from qr where n = 2)->>'scan', 'already', 'the new one works');
select ok(not has_table_privilege('authenticated', 'hr.att_office_codes', 'select') and not has_function_privilege('anon', 'public.hr_att_scan(text,double precision,double precision,double precision,uuid,boolean)', 'execute'), 'the codes are not readable and a scan needs a sign-in');


-- ATTENDANCE-APPROVALS (owner 2026-12-24): one waiting list, the reason limit, own requests, a manager's team only, and the person is told
set local session_replication_role = replica;
delete from hr.att_requests; delete from hr.leave_requests; delete from hr.optional_holiday_requests; delete from hr.time_events; delete from hr.timesheet_approvals; delete from public.asm_notifications;
update hr.employment set manager_id = pg_temp.p(6) where profile_id = pg_temp.p(5);
insert into hr.leave_requests(id, profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, note, status, created_at, created_by) select x.id::uuid, pg_temp.p(x.n), t.id, pg_temp.ago(-20), pg_temp.ago(-20), 'days', 1, 7.6, 'Family', 'pending', now() - x.w::interval, '7d000000-0000-0000-0000-000000000001'
 from (values ('7d0000d0-0000-0000-0000-000000000003', 3, '3 days'), ('7d0000d0-0000-0000-0000-000000000005', 5, '1 day')) x(id, n, w), (select id from hr.leave_types where not requires_balance order by code limit 1) t;
insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('7d0000e0-0000-0000-0000-000000000001', 'ZZ approvals', 'fortnightly', date_trunc('week', pg_temp.ago(20))::date);
insert into hr.pay_periods(id, schedule_id, start_date, end_date, pay_date, status) values ('7d0000e0-0000-0000-0000-000000000002', '7d0000e0-0000-0000-0000-000000000001', pg_temp.ago(20), pg_temp.ago(7), pg_temp.ago(3), 'open'), ('7d0000e0-0000-0000-0000-000000000003', '7d0000e0-0000-0000-0000-000000000001', pg_temp.ago(6), pg_temp.ago(-7), pg_temp.ago(-9), 'open');
insert into hr.employee_pay(profile_id, pay_schedule_id) values (pg_temp.p(3), '7d0000e0-0000-0000-0000-000000000001'), (pg_temp.p(4), '7d0000e0-0000-0000-0000-000000000001') on conflict (profile_id) do update set pay_schedule_id = excluded.pay_schedule_id;
insert into hr.time_events(profile_id, kind, at, source, recorded_by) select pg_temp.p(3), k, (pg_temp.ago(d) + t::time) at time zone 'Australia/Melbourne', 'web', '7d000000-0000-0000-0000-000000000003' from (values ('punch_in', '09:00', 10), ('punch_out', '17:00', 10), ('punch_in', '09:00', 2), ('punch_out', '17:00', 2)) x(k, t, d);
-- the Admin of this file also has a staff record and asks for leave: another Admin must decide
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) values ('7d0000a0-0000-0000-0000-0000000000b1', '7d000000-0000-0000-0000-000000000001', 'Zz', 'Boss', 'zz.att1@example.test', 'active');
insert into hr.leave_requests(id, profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, created_by) select '7d0000d0-0000-0000-0000-000000000001', '7d0000a0-0000-0000-0000-0000000000b1', id, pg_temp.ago(-30), pg_temp.ago(-30), 'days', 1, 7.6, 'pending', '7d000000-0000-0000-0000-000000000001' from hr.leave_types where not requires_balance order by code limit 1;
insert into hr.att_requests(id, profile_id, kind, work_date, reason, changes, created_at) values ('7d0000d0-0000-0000-0000-0000000000c4', pg_temp.p(4), 'correction', pg_temp.ago(1), 'Forgot the tea break', jsonb_build_array(jsonb_build_object('action', 'add', 'kind', 'in', 'at', (pg_temp.ago(1) + time '09:00') at time zone 'Australia/Melbourne')), now() - interval '2 days');
set local session_replication_role = origin;
create function pg_temp.waiting(team boolean default false) returns text language sql as $$ select coalesce(string_agg(e->>'kind' || ' ' || (e->>'who'), ', ' order by n), '') from jsonb_array_elements(public.approvals_waiting(team)) with ordinality x(e, n) where e->>'kind' ~ '^(att_|leave|optional|timesheet)' $$;
select pg_temp.be(1);
select is(pg_temp.waiting(), 'timesheet Zz Att3, leave Zz Att3, att_correction Zz Att4, leave Zz Att5, leave Zz Boss', 'an Admin sees each request once, oldest first; an ended pay period with hours waits, the running one does not');
select is(pg_temp.waiting(true), '', 'an Admin who manages nobody has an empty team card');
select is((select string_agg(e->>'mine', ',') from jsonb_array_elements(public.approvals_waiting()) e where e->>'who' = 'Zz Boss'), 'true', 'their own request is marked as their own');
select is(pg_temp.err($$select public.hr_leave_decide('7d0000d0-0000-0000-0000-000000000001', 'approved', null)$$), 'You cannot approve your own leave.', 'and they cannot approve it');
select is((select row(e->>'what', e->>'cannot', e->>'periodId')::text from jsonb_array_elements(public.approvals_waiting()) e where e->>'kind' = 'timesheet'), '("8 hours worked",,7d0000e0-0000-0000-0000-000000000002)', 'the timesheet says what is in it');
select pg_temp.be(2);
select is(pg_temp.waiting(true), 'timesheet Zz Att3, leave Zz Att3, att_correction Zz Att4', 'a manager sees their own team only');
select pg_temp.be(6); select is(pg_temp.waiting(true), 'att_correction Zz Att4, leave Zz Att5', 'another manager sees theirs: who reports to them, and the attendance of the department they manage');
select pg_temp.be(3); select is(pg_temp.waiting(true) || pg_temp.waiting(), '', 'a staff member sees nobody''s, not even their own');
-- 0, 4 and 5 characters, and spaces
select pg_temp.be(2);
create function pg_temp.reasons(q text) returns text language sql as $$ select string_agg(case when pg_temp.err(format(q, r)) = 'Write a reason of at least 5 characters.' then 'no' else 'yes' end, ',' order by n) from unnest(array['', 'abcd', '        ', '  ab  ']) with ordinality x(r, n) $$;
select is(pg_temp.reasons($$select public.hr_att_decide('7d0000d0-0000-0000-0000-0000000000c4', false, %L)$$), 'no,no,no,no', 'refuse attendance: 5 characters');
select is(pg_temp.reasons($$select public.hr_leave_decide('7d0000d0-0000-0000-0000-000000000003', 'rejected', %L)$$), 'no,no,no,no', 'refuse leave: 5 characters');
select is(pg_temp.reasons($$select public.hr_timesheet_decide('7d0000e0-0000-0000-0000-000000000002', pg_temp.p(3), 'rejected', %L)$$), 'no,no,no,no', 'refuse a timesheet: 5 characters');
select is(pg_temp.reasons($$select public.hr_admin_time_correct(pg_temp.p(3), null, 'punch_in', now() - interval '1 hour', %L)$$), 'no,no,no,no', 'correct a punch: 5 characters');
select is(pg_temp.reasons($$select public.hr_att_correction(pg_temp.p(4), pg_temp.ago(1), '[]', %L)$$), 'no,no,no,no', 'ask for a correction: 5 characters');
select pg_temp.be(1);
select is(pg_temp.reasons($$select public.hr_admin_leave_adjust(pg_temp.p(3), (select id from hr.leave_types where requires_balance limit 1), 1, %L)$$), 'no,no,no,no', 'adjust a leave balance: 5 characters');
select is(pg_temp.reasons($$select public.hr_admin_staff_reject(pg_temp.p(3), %L)$$), 'no,no,no,no', 'reject a staff application: 5 characters');
select is(pg_temp.reasons($$select public.hr_staff_reopen(pg_temp.p(3), %L)$$), 'no,no,no,no', 'reopen one: 5 characters');
select is(pg_temp.reasons($$select public.hr_admin_staff_offer_withdraw(pg_temp.p(3), %L)$$), 'no,no,no,no', 'withdraw an offer: 5 characters');
-- the decisions: gone from the list, and the person is told what, by whom and why
select pg_temp.be(2);
select is(public.hr_att_decide('7d0000d0-0000-0000-0000-0000000000c4', false, 'abcde')->>'status', 'refused', 'exactly 5 characters is enough');
select is(public.hr_leave_decide('7d0000d0-0000-0000-0000-000000000003', 'approved', null)->>'status', 'approved', 'approving needs no reason');
select is(public.hr_timesheet_decide('7d0000e0-0000-0000-0000-000000000002', pg_temp.p(3), 'approved')->'approval'->>'status', 'approved', 'the timesheet too');
select is(pg_temp.waiting(true), '', 'nothing waits for this manager any more');
select is((select string_agg(right(recipient_auth_user::text, 1) || ' ' || title || ' | ' || body, E'\n' order by title) from public.asm_notifications where event = 'staff_decision'),
 '4 Your attendance correction was refused | ' || to_char(pg_temp.ago(1), 'DD/MM/YYYY') || ', by Zz Att2. Reason: abcde' || E'\n3 Your ' || (select lower(name) from hr.leave_types where not requires_balance order by code limit 1) || ' was approved | ' || to_char(pg_temp.ago(-20), 'DD/MM/YYYY') || ', by Zz Att2.'
 || E'\n3 Your timesheet was approved | ' || to_char(pg_temp.ago(20), 'DD/MM/YYYY') || ' to ' || to_char(pg_temp.ago(7), 'DD/MM/YYYY') || ', by Zz Att2.', 'each person is told once: what, by whom and why');
select is((select count(*)::int from public.notification_deliveries where recipient_email like 'zz.att%'), 0, 'and no email is sent');
-- every other approval in Skyline: one waiting row of each kind is listed once; what this login cannot decide is not
set local session_replication_role = replica;
update public.cms_users set rto_manager = true where id = 'zz-att-1';
insert into public.cms_permissions(user_id, permission) values ('7d000000-0000-0000-0000-000000000001', 'finance.ceo'), ('7d000000-0000-0000-0000-000000000001', 'finance.accountant');
update public.board_settings set enabled = true; insert into public.board_settings(enabled) select true where not exists (select 1 from public.board_settings);
update public.social_settings set enabled = true; insert into public.social_settings(enabled) select true where not exists (select 1 from public.social_settings);
create temp table seen as select e->>'id' id from jsonb_array_elements('[]'::jsonb) e; grant all on seen to public;
select pg_temp.be(1); insert into seen select e->>'id' from jsonb_array_elements(public.approvals_waiting()) e;
insert into public.agencies(id, code, name) values ('7d0000f0-0000-0000-0000-000000000001', 'ZZATT', 'Zz Agency');
insert into public.enrollment_students(id, agency_id, full_name) values ('7d0000f0-0000-0000-0000-000000000002', '7d0000f0-0000-0000-0000-000000000001', 'Zz Student');
insert into public.intake_enrolments(id, student_id, intake_id, course_id) values ('7d0000f0-0000-0000-0000-000000000003', '7d0000f0-0000-0000-0000-000000000002', gen_random_uuid(), 'zz-none');
insert into public.class_reschedule_requests(id, session_id, kind, data, requested_by) values ('7d0000f0-0000-0000-0000-000000000010', gen_random_uuid(), 'later', '{"reason":"unwell"}', '7d000000-0000-0000-0000-000000000001');
insert into public.student_absence_requests(student_id, from_date, to_date, reason) values ('7d0000f0-0000-0000-0000-000000000002', current_date, current_date, 'Doctor');
insert into public.qualification_deferral_requests(enrolment_id, effective_on, resume_date, reason) values ('7d0000f0-0000-0000-0000-000000000003', current_date, current_date + 30, 'Family');
insert into public.qualification_return_requests(enrolment_id, return_on) values ('7d0000f0-0000-0000-0000-000000000003', current_date + 10);
insert into public.asm_reassessments(attempt_id, student_id, requested_role, state) values (gen_random_uuid(), '7d0000f0-0000-0000-0000-000000000002', 'student', 'requested');
insert into public.student_breaks(enrolment_id, requested_start_date, requested_end_date, reason, approval_status) values ('7d0000f0-0000-0000-0000-000000000003', current_date, current_date + 9, 'Travel', 'requested');
insert into public.student_letter_requests(student_id, type, status) values ('7d0000f0-0000-0000-0000-000000000002', 'enrolment', 'requested');
insert into public.finance_approvals(subject_type, subject_id, step, role, status, action, summary) values ('refund', gen_random_uuid(), 1, 'rto_manager', 'pending', 'approve', 'Zz refund'), ('plan_activation', gen_random_uuid(), 1, 'ceo', 'pending', 'approve', 'Zz plan: on its own card');
insert into public.acm_bank_accounts(agency_id, version, holder_enc, status) values ('7d0000f0-0000-0000-0000-000000000001', 1, '\x00', 'pending');
insert into public.compliance_rule_requests(rule_id, from_mode, to_mode, reason, asked_by, asker_name, state) select id, 'warn', 'block', 'A made-up reason', gen_random_uuid(), 'Zz Asker', 'waiting' from public.compliance_rules order by id limit 1;
insert into public.compliance_policies(id, slug, title) values ('7d0000f0-0000-0000-0000-000000000004', 'zz-att', 'Zz policy'); insert into public.compliance_policy_versions(policy_id, version_no, state) values ('7d0000f0-0000-0000-0000-000000000004', 1, 'awaiting');
insert into hr.staff_applications(id, profile_id, submitted_at) values ('7d0000f0-0000-0000-0000-000000000005', pg_temp.p(5), now()); insert into hr.staff_documents(application_id, profile_id, category, storage_path, filename, mime_type, file_size, status) values ('7d0000f0-0000-0000-0000-000000000005', pg_temp.p(5), 'Visa', 'zz/none.pdf', 'none.pdf', 'application/pdf', 10, 'pending');
insert into public.board_topics(topic, question, status, student_id) values ('study', 'Is this a question?', 'waiting', '7d0000f0-0000-0000-0000-000000000002');
insert into public.social_posts(body, status) values ('Zz post', 'waiting');
set local session_replication_role = origin;
select pg_temp.be(1);
select is((select string_agg(e->>'kind', ',' order by e->>'kind') from jsonb_array_elements(public.approvals_waiting()) e where e->>'id' not in (select id from seen)), 'agency_bank,board,class_change,compliance_rule,deferral,deferral_return,finance,letter,policy,reassessment,social,staff_document,student_break,student_leave', 'one line for each other kind of approval, each listed once');
select ok((select bool_and(coalesce(e->>'who', '') <> '' and e->>'at' is not null and e->>'id' is not null) from jsonb_array_elements(public.approvals_waiting()) e), 'each says who and since when');
select is(pg_temp.err($$select public.class_reschedule_decide('7d0000f0-0000-0000-0000-000000000010', true, null, null)$$), 'You cannot approve your own request. Another Admin must decide.', 'an Admin cannot approve the reschedule they asked for');
select is((select count(*)::int from jsonb_array_elements(public.approvals_waiting(true)) e), 0, 'none of these is on a team card');
select pg_temp.be(5); select is((select count(*)::int from jsonb_array_elements(public.approvals_waiting()) e), 0, 'and a staff member without a login to the admin site sees none');

select ok(not has_function_privilege('anon', 'public.approvals_waiting(boolean)', 'execute') and not has_function_privilege('authenticated', 'hr.need_reason(text)', 'execute') and not has_function_privilege('authenticated', 'hr.decision_notice()', 'execute'), 'only signed-in people can ask for the list');

-- QR-TO-COMPUTER (owner 2026-12-24): a punch in from anywhere starts the person's computer counting; the minutes to start it; two people on one computer
set local session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('7d000000-0000-0000-0000-0000000000f' || n)::uuid, 'zz.qc' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from generate_series(1, 9) n;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) select ('7d0000a0-0000-0000-0000-0000000000f' || n)::uuid, ('7d000000-0000-0000-0000-0000000000f' || n)::uuid, 'Zz', 'Qc' || n, 'zz.qc' || n || '@example.test', 'active' from generate_series(1, 9) n;
insert into hr.employment(profile_id) select ('7d0000a0-0000-0000-0000-0000000000f' || n)::uuid from generate_series(1, 9) n;
set local session_replication_role = origin;
create function pg_temp.q(n int) returns uuid language sql as $$ select ('7d0000a0-0000-0000-0000-0000000000f' || n)::uuid $$;
create function pg_temp.asq(n int) returns void language plpgsql as $$ declare v text := '7d000000-0000-0000-0000-0000000000f' || n; begin
 perform set_config('request.jwt.claim.sub', v, true); perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal2')::text, true); end $$;
-- a punch some minutes ago, as the server would have saved it then
create function pg_temp.qp(n int, k text, mins numeric, src text default 'qr', br text default null) returns uuid language plpgsql as $$ declare v uuid; e uuid; d date := (now() at time zone 'Australia/Melbourne')::date; begin
 select id into v from hr.att_days where profile_id = pg_temp.q(n) order by work_date desc limit 1;
 if v is null then insert into hr.att_days(profile_id, work_date, division_id, rules) values (pg_temp.q(n), d, pg_temp.melb(), hr.att_rules_for(pg_temp.q(n), d)) returning id into v; end if;
 insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, place) values (pg_temp.q(n), v, k, br, now() - make_interval(secs => (mins * 60)::int), src, 'inside') returning id into e; return e; end $$;
create function pg_temp.qday(n int) returns uuid language sql as $$ select id from hr.att_days where profile_id = pg_temp.q(n) order by work_date desc limit 1 $$;
create function pg_temp.comp(n int) returns text language sql as $$ select coalesce((select row((j->>'linked')::boolean, j->>'startingUntil' is not null, j->>'minutes', jsonb_array_length(j->'gaps'), (j->'gaps'->0->>'open'))::text from (select hr.att_computer_json(pg_temp.qday(n)) j) x where j is not null), 'none') $$;
create function pg_temp.sync(n int, ready numeric default null, extra jsonb default '{}') returns jsonb language sql as $$ select public.hr_att_agent(repeat(n || 'e', 32), 'sync', extra || case when ready is null then '{}'::jsonb else jsonb_build_object('readyAge', ready * 60) end) $$;
select pg_temp.be(1);
select ok(public.hr_att_config_save('settings', '{"attendance_on":true,"agent_on":true,"idle_minutes":5}') is not null, 'the desktop agent is on');
select is(public.hr_att_config_get()->'settings'->>'start_minutes', '5', 'five minutes to start the computer');
select is(pg_temp.err($$select public.hr_att_config_save('settings', '{"start_minutes":31}')$$), 'One of the values is not allowed. Check the name and the numbers.', 'at most 30');
select is(pg_temp.err($$select public.hr_att_config_save('settings', '{"start_minutes":-1}')$$), 'One of the values is not allowed. Check the name and the numbers.', 'not less than 0');
select matches((select lines->0->>'text' from hr.att_notices order by version desc limit 1), 'starts with Windows and begins recording by itself when you punch in on any device', 'the notice says it starts by itself');
insert into hr.att_notice_acceptances(profile_id, version) select pg_temp.q(n), (select max(version) from hr.att_notices) from generate_series(1, 9) n where n <> 9;
insert into hr.att_devices(profile_id, token_hash, name) select pg_temp.q(n), repeat(n || 'e', 32), 'ZZ-PC' || n from generate_series(1, 7) n;

update hr.att_settings set one_punch_since = now() - interval '3 hours';
create temp table paid as select (select count(*) from hr.time_events) n;
select isnt(pg_temp.qp(1, 'in', 3), null, 'punched in 3 minutes ago');
select is(pg_temp.comp(1), '(t,t,0,0,)', 'within the time: starting, no gap');
select is(public.hr_att_agent(repeat('1e', 32), 'activity', '{"items":[]}')->>'saved', '0', 'nothing counted yet');
select is((select row(j->>'state', j->>'record', j->>'punchedText' ~ '^Punched in [0-9]{1,2}:[0-9]{2} (am|pm), by QR$', round((j->>'sinceAge')::numeric))::text from (select pg_temp.sync(1, 0) j) x), '(in,true,t,180)', 'the app starts after 3 minutes: it records at once, and says when and how');
select is(pg_temp.comp(1), '(t,f,0,0,)', 'started within the time: no gap');
select is((select round(extract(epoch from now() - started_at))::int from hr.att_computer_starts where profile_id = pg_temp.q(1)), 0, 'since the app started');

select isnt(pg_temp.qp(2, 'in', 8, 'phone'), null, 'punched in 8 minutes ago on the phone');
select is(pg_temp.comp(2), '(t,f,8,1,true)', 'not started in time: 8 minutes so far');
select matches(pg_temp.sync(2, 0)->>'punchedText', ', on the phone$', 'the tray says on the phone');
select is(pg_temp.comp(2), '(t,f,8,1,false)', 'started at 8 minutes: the gap is from the punch in, and closed');
select is((select row(day->>'netMinutes', day->>'late', day->>'activeMinutes')::text from (select hr.att_day_json(pg_temp.qday(2)) as day) x), (select row('8', day->>'late', null)::text from (select hr.att_day_json(pg_temp.qday(2)) as day) x), 'the hours follow the punch, and nothing counts as active');
select pg_temp.be(1); select is(public.hr_att_config_save('settings', '{"start_minutes":0}')->'settings'->>'start_minutes', '0', 'an Admin changes it to 0');
select is((select detail->'changed'->'start_minutes'->>'to' from hr.att_log where action = 'settings' order by id desc limit 1), '0', 'and it is logged');
select is(pg_temp.comp(1), '(t,f,0,0,)', 'an earlier punch keeps the minutes it had');
select isnt(pg_temp.qp(3, 'in', 2), null, 'a punch with 0 minutes'); select is(pg_temp.comp(3), '(t,f,2,1,true)', 'with 0 it counts straight away');
select ok(pg_temp.sync(3, 600) is not null, 'a computer that was on all along'); select is(pg_temp.comp(3), '(t,f,0,0,)', 'on before the punch in: no gap');
select is((select started_at = punched_at from hr.att_computer_starts where profile_id = pg_temp.q(3)), true, 'and it is counted from the punch in, not before');
select ok(public.hr_att_config_save('settings', '{"start_minutes":5}') is not null, 'back to 5');

-- never started, with a break and a punch out
select isnt(pg_temp.qp(4, 'in', 100), null, 'in'); select isnt(pg_temp.qp(4, 'break_start', 70, 'phone', 'tea'), null, 'break'); select isnt(pg_temp.qp(4, 'break_end', 60, 'phone', 'tea'), null, 'back'); select isnt(pg_temp.qp(4, 'out', 10, 'phone'), null, 'out');
select is(pg_temp.comp(4), '(t,f,80,1,false)', 'never started: the work minutes until the punch out, without the break');
select ok(pg_temp.sync(4, 5) is not null, 'the computer is on now'); select is(pg_temp.comp(4), '(t,f,80,1,false)', 'started after the punch out: it changes nothing');
select isnt(pg_temp.qp(8, 'in', 30), null, 'a person without a linked computer'); select is(pg_temp.comp(8), '(f,f,0,0,)', 'no computer linked: never a gap');
select pg_temp.be(1);
select is((select row(r->'computer'->>'linked', r->>'hasApp', r->>'status')::text from jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'profileId' = pg_temp.q(8)::text), '(false,false,in)', 'the table says so');
select is((select r->'computer'->>'minutes' from jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'profileId' = pg_temp.q(2)::text), '8', 'and shows the minutes of a late start');
select is(public.hr_att_day(pg_temp.q(2), pg_temp.ago(0))->'computer'->>'minutes', '8', 'an Admin sees it on the day');
select pg_temp.asq(2); select is(public.hr_att_day(null, pg_temp.ago(0))->'computer', 'null'::jsonb, 'the person''s own screen does not have it');

-- a corrected time keeps the judgement of the real punch; a punch put in by hand has none
insert into hr.att_events(profile_id, day_id, kind, at, source, place, supersedes, reason) select profile_id, day_id, 'in', at - interval '20 minutes', 'correction', 'inside', id, 'Forgot to scan' from hr.att_events where profile_id = pg_temp.q(1) and kind = 'in';
select is(pg_temp.comp(1), '(t,f,0,0,)', 'an earlier time by a correction makes no gap');
select isnt(pg_temp.qp(5, 'in', 60, 'correction'), null, 'put in by hand'); select is(pg_temp.comp(5), 'none', 'nothing is said about the computer');

-- activity is cut to the punches by the server's times
select isnt(pg_temp.qp(6, 'in', 60), null, 'in'); select isnt(pg_temp.qp(6, 'break_start', 40, 'phone', 'tea'), null, 'break'); select isnt(pg_temp.qp(6, 'break_end', 30, 'phone', 'tea'), null, 'back'); select isnt(pg_temp.qp(6, 'out', 10, 'phone'), null, 'out');
select is(public.hr_att_agent(repeat('6e', 32), 'activity', '{"items":[{"id":"7d0000e0-0000-0000-0000-0000000000f1","kind":"active","startAge":4500,"endAge":0}]}')->>'saved', '1', 'a stretch sent after an hour without a connection');
select is((select string_agg(round(extract(epoch from now() - started_at) / 60) || '-' || round(extract(epoch from now() - ended_at) / 60), ',' order by started_at) from hr.att_activity where profile_id = pg_temp.q(6)), '60-40,30-10', 'only what was inside the punches: not before, not the break, not after');
select is(public.hr_att_agent(repeat('6e', 32), 'activity', '{"items":[{"id":"7d0000e0-0000-0000-0000-0000000000f1","kind":"active","startAge":4500,"endAge":0}]}')->>'saved', '1', 'sent twice');
select is((select sum(round(extract(epoch from ended_at - started_at) / 60))::int from hr.att_activity where profile_id = pg_temp.q(6)), 40, 'and counted once');
select is(hr.att_day_json(pg_temp.qday(6))->>'activeMinutes', '40', 'active time is work time only');

-- auto-start; an app from before this version
select ok(pg_temp.sync(7, 1, '{"autostart":"blocked","version":"1.0.2"}') is not null, 'the app says Windows blocks its start'); select pg_temp.be(1);
select is((select r->>'autoStart' from jsonb_array_elements(public.hr_att_board()->'rows') r where r->>'profileId' = pg_temp.q(7)::text), 'blocked', 'the Admin sees it');
select is((select d->>'autoStart' from jsonb_array_elements(public.hr_att_config_get()->'devices') d where d->>'name' = 'ZZ-PC7'), 'blocked', 'in the list of computers too');
select ok(pg_temp.sync(7, null, '{"autostart":"rubbish","recording":false}') is not null, 'an unknown word'); select is((select autostart from hr.att_devices where name = 'ZZ-PC7'), 'blocked', 'is ignored');
select isnt(pg_temp.qp(7, 'in', 1), null, 'version 1.0.1'); select ok(pg_temp.sync(7) is not null, 'which does not say since when it is on'); select is(pg_temp.comp(7), '(t,f,0,0,)', 'still counts as started');

-- another person signs in on this computer: the first link ends at once, also before they accept the notice
select pg_temp.asq(9);
select is(public.hr_att_device_link(repeat('1e', 32), 'ZZ-PC1', 'Windows', '1.0.2')->>'reason', 'changed', 'another person, notice not accepted yet: the first person''s link ends');
select is(public.hr_att_agent(repeat('1e', 32), 'activity', '{"items":[{"id":"7d0000e0-0000-0000-0000-0000000000f2","kind":"active","startAge":60,"endAge":0}]}')->>'error', 'cancelled', 'so nothing they do is the first person''s');
select is(pg_temp.err($$select public.hr_att_device_link(repeat('9e', 32), 'ZZ-PC1', 'Windows', '1.0.2')$$), 'Read and accept what is recorded first.', 'and it is linked to them only after they accept');
select is((select count(*) from hr.time_events) - (select n from paid), (select count(*) from hr.att_events where profile_id::text like '7d0000a0-0000-0000-0000-0000000000f%'), 'every punch is in the pay hours once, nothing else is');
select ok(not has_table_privilege('authenticated', 'hr.att_computer_starts', 'select') and not has_function_privilege('authenticated', 'hr.att_computer_json(uuid)', 'execute'), 'nobody reads the table directly');

-- ---------------------------------------------------------------- NO-QUESTION-IN-APP: linked and recording without a question, nobody marked as accepted
create temp table asked as select count(*) n from hr.att_notice_acceptances;
select is(public.hr_att_me()->'notice'->>'ask', 'true', 'asking is on: the app is told');
select is(pg_temp.err($$select public.hr_att_config_save('settings', '{"ask_notice":false}')$$), 'Only an administrator can do this.', 'staff cannot switch the question off');
create temp table who as select current_setting('request.jwt.claims') c, current_setting('request.jwt.claim.sub') s;
select pg_temp.be(1);
select is(public.hr_att_config_save('settings', '{"ask_notice":false}')->'settings'->>'ask_notice', 'false', 'an Admin switches it off');
select is((select detail->'changed'->'ask_notice'->>'to' from hr.att_log where action = 'settings' order by id desc limit 1), 'false', 'and it is logged');
select set_config('request.jwt.claims', c, true), set_config('request.jwt.claim.sub', s, true) from who;
select is(public.hr_att_me()->'notice'->>'ask', 'false', 'the app is told not to ask');
select is(public.hr_att_me()->'notice'->>'acceptedAt', null, 'this person has not accepted');
select is(public.hr_att_device_link(repeat('9e', 32), 'ZZ-PC1', 'Windows', '1.0.2')->>'linked', 'true', 'and is linked at once');
select is(public.hr_att_agent(repeat('9e', 32), 'sync')->>'agent', 'true', 'the app may record');
select is((select count(*) from hr.att_notice_acceptances), (select n from asked), 'nobody is marked as having accepted');
select pg_temp.be(1); select ok(public.hr_att_config_save('settings', '{"ask_notice":true}') is not null, 'asking on again');
select is(public.hr_att_agent(repeat('9e', 32), 'sync')->>'agent', 'false', 'then it waits for that person');

select * from finish();
rollback;
