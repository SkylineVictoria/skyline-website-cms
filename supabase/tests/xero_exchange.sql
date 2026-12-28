begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- XERO-EMPLOYEE-EXCHANGE (owner 2026-12-28): matching staff to Xero employees, filling blanks, adding one at a time, sending approved hours of a locked
-- period, another Xero organisation, and who may do it. Xero itself is never called here (its answers are given by hand). Fixtures only; rolled back.
select plan(107);

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('b0000000-0000-0000-0000-000000000001', 'zx.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('b0000000-0000-0000-0000-000000000002', 'zx.outsider@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values
 ('zx-test-admin', 'ZX Admin', 'zx.admin@example.test', 'Admin', 'Active', 'b0000000-0000-0000-0000-000000000001', false);
-- the lab's own staff and Xero link are put aside for this run
update hr.xero_link set tenant_id = '', tenant_name = '', earnings_rate_id = '', overtime_rate_id = '', payroll_calendar_id = '', synced_at = null, org_change = null where id;
delete from hr.xero_employee_links where true; delete from hr.xero_employees where true; update hr.leave_types set xero_leave_type_id = null where true;
create temp table t(k text primary key, v text);
grant select, insert on t to public;
create function pg_temp.v(text) returns uuid language sql stable as $$ select v::uuid from t where k = $1 $$;
create function pg_temp.d(text) returns date language sql stable as $$ select v::date from t where k = $1 $$;
create function pg_temp.mel(text) returns timestamptz language sql immutable as $$ select $1::timestamp at time zone 'Australia/Melbourne' $$;
create function pg_temp.as(p_uid text) returns void language plpgsql as $$ begin execute 'set local role authenticated'; perform set_config('request.jwt.claim.sub', p_uid, true); end $$;
create function pg_temp.su() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create function pg_temp.punch(p_profile uuid, p_kind text, p_at timestamptz) returns uuid language sql as $$
 insert into hr.time_events(profile_id, kind, at, source, recorded_by) values (p_profile, p_kind, p_at, 'web', 'b0000000-0000-0000-0000-000000000001') returning id $$;
create function pg_temp.shift(p_profile uuid, p_day date, p_from text, p_to text) returns void language sql as $$
 select pg_temp.punch(p_profile, 'punch_in', pg_temp.mel(p_day || ' ' || p_from)),
  pg_temp.punch(p_profile, 'punch_out', pg_temp.mel(case when position(' ' in p_to) > 0 then p_to else p_day || ' ' || p_to end)) $$;
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, first_name, last_name, email, phone_e164, status, date_of_birth, address_street, address_suburb, address_state, address_postcode, address_country) values
 ('c1000000-0000-0000-0000-000000000001', 'Zanna', 'Emailson', 'zx.anna@example.test', null, 'active', null, '', '', '', '', ''),
 ('c1000000-0000-0000-0000-000000000002', 'Zben', 'Nameson', 'zx.ben@example.test', '+61400000202', 'active', '1990-01-02', '1 Old St', 'Carlton', 'Victoria', '3053', 'Australia'),
 ('c1000000-0000-0000-0000-000000000003', 'Zmihir', 'Amin', 'zx.mihir1@example.test', '+61400000203', 'active', null, '', '', '', '', ''),
 ('c1000000-0000-0000-0000-000000000004', 'Zmihir', 'Amin', 'zx.mihir2@example.test', '+61400000204', 'active', null, '', '', '', '', ''),
 ('c1000000-0000-0000-0000-000000000005', 'Zsal', 'Salaried', 'zx.sal@example.test', '+61400000205', 'active', null, '', '', '', '', ''),
 ('c1000000-0000-0000-0000-000000000006', 'Zsub', 'Contractor', 'zx.sub@example.test', '+61400000206', 'active', null, '', '', '', '', ''),
 ('c1000000-0000-0000-0000-000000000007', 'Zadd', 'Newperson', 'zx.add@example.test', '+61400000207', 'active', '1992-03-04', '5 New Rd', 'Fitzroy', 'VIC', '3065', 'Australia'),
 ('c1000000-0000-0000-0000-000000000008', 'Zgone', 'Leaver', 'zx.gone@example.test', '+61400000208', 'active', null, '', '', '', '', '');
alter table hr.staff_profiles enable trigger staff_status_guard;
insert into hr.employment(profile_id, job_title, employment_type, joining_date) select id, case when id::text like '%7' then 'Trainer' else '' end, case when id::text like '%6' then 'contract' else 'full_time' end, case when id::text like '%7' then date '2026-02-02' end
  from hr.staff_profiles where id::text like 'c1000000-%' on conflict (profile_id) do update set job_title = excluded.job_title, employment_type = excluded.employment_type, joining_date = excluded.joining_date;
create function pg_temp.zp(n integer) returns uuid language sql immutable as $$ select ('c1000000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.xs(n integer) returns jsonb language sql stable as $$ select s from jsonb_array_elements(public.hr_xero_state()->'staff') s where s->>'profileId' = pg_temp.zp(n)::text $$;
create function pg_temp.xread(p_tenant text, p_people jsonb) returns jsonb language sql as $$ select public.hr_xero_sync_store(jsonb_build_object('tenantId', p_tenant, 'tenantName', p_tenant || ' Pty Ltd', 'isDemo', false, 'canAdd', true, 'employees', p_people,
  'rates', '[{"id":"R-ORD","name":"Ordinary Hours"},{"id":"R-OT","name":"Overtime Hours"}]'::jsonb, 'calendars', '[{"id":"CAL","name":"Fortnightly","type":"FORTNIGHTLY","startDate":"2026-12-15"},{"id":"WEEK","name":"Weekly","type":"WEEKLY","startDate":"2026-12-14"}]'::jsonb,
  'leaveTypes', '[{"id":"LT-A","name":"Annual leave"}]'::jsonb)) $$;
create function pg_temp.xpeople() returns jsonb language sql immutable as $$ select '[{"id":"ZE1","firstName":"Zanna","lastName":"Emailson","email":"ZX.Anna@example.test","status":"ACTIVE","payrollCalendarId":"CAL"},
 {"id":"ZE2","firstName":"zben","lastName":"NAMESON","email":"other.ben@example.test","status":"ACTIVE","payrollCalendarId":"CAL"},
 {"id":"ZE3","firstName":"Zmihir","lastName":"Amin","email":"zx.mihir1@example.test","status":"ACTIVE","payrollCalendarId":"CAL"},
 {"id":"ZE8","firstName":"Zgone","lastName":"Leaver","email":"zx.gone@example.test","status":"TERMINATED","payrollCalendarId":"CAL"},
 {"id":"ZE6","firstName":"Zsub","lastName":"Contractor","email":"zx.sub@example.test","status":"ACTIVE","payrollCalendarId":"CAL"},
 {"id":"ZE9","firstName":"Zdup","lastName":"One","email":"zx.sal@example.test","status":"ACTIVE","payrollCalendarId":"CAL"},{"id":"ZE10","firstName":"Zdup","lastName":"Two","email":"zx.sal@example.test","status":"ACTIVE","payrollCalendarId":"CAL"}]'::jsonb $$;

select is((select count(*) from hr.employee_pay where xero_employee_id <> ''), 0::bigint, 'the pay record holds no second copy of the Xero match');
select lives_ok($$select public.hr_xero_sync_store('{"tenantId":"ZORG-A","tenantName":"ZORG-A Pty Ltd"}')$$, 'the organisation is known');
insert into t select 'xr1', (pg_temp.xread('ZORG-A', pg_temp.xpeople()))::text;
select is((select v::jsonb->>'matchedByEmail' from t where k = 'xr1'), '1', 'only the exact same email, one to one, is matched by itself');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select array[s->>'status', s->>'xeroEmployeeId', s->>'matchedBy'] from pg_temp.xs(1) s), array['matched', 'ZE1', 'email'], 'the same email (capitals do not matter) is matched');
select is((public.hr_admin_employee_pay(pg_temp.zp(1)))->>'xeroEmployeeId', 'ZE1', 'the pay details show the email match');
select is((select array[s->>'status', s->'candidates'->0->>'id', s->'candidates'->0->>'by'] from pg_temp.xs(2) s), array['suggested', 'ZE2', 'name'], 'the same name with another email is a suggestion');
select is((select array[s->>'status', s->>'xeroEmployeeId'] from pg_temp.xs(3) s), array['choose', null], 'two staff with one name are never matched by the system, not even by email');
select is((select s->>'status' from pg_temp.xs(4) s), 'choose', 'the other one with the same name needs a choice too');
select is((select array[s->>'status', jsonb_array_length(s->'candidates')::text] from pg_temp.xs(5) s), array['choose', '2'], 'an email used twice in Xero is a choice');
select is((select s from pg_temp.xs(6) s), null, 'a subcontractor never appears');
select is((select s->>'status' from pg_temp.xs(7) s), 'add', 'somebody with every detail who is not in Xero can be added');
select is((select array[s->>'status', s->'missing'->>0] from pg_temp.xs(8) s), array['missing', 'Date of birth'], 'an employee who left Xero is ignored; what is missing is listed');
select is((select count(*) from jsonb_array_elements(public.hr_xero_state()->'employees') e where e->>'id' = 'ZE8'), 0::bigint, 'an employee who left Xero is not offered');
select throws_ok($$select public.hr_xero_map(pg_temp.zp(8), 'ZE8')$$, 'That employee has left in Xero. Choose somebody who still works there.', 'nor can they be chosen');
select throws_ok($$select public.hr_xero_map(pg_temp.zp(2), 'ZE1')$$, 'That Xero employee is already matched to another staff member.', 'one Xero employee, one person');
select throws_ok($$select public.hr_xero_map(pg_temp.zp(6), 'ZE6')$$, 'Only active staff who are paid through payroll are matched to Xero.', 'a subcontractor is not matched');
select lives_ok($$select public.hr_xero_map(pg_temp.zp(2), 'ZE2')$$, 'the suggestion is confirmed');
select is((select s->>'status' from pg_temp.xs(2) s), 'matched', '...and is matched');
select throws_ok($$select public.hr_admin_employee_pay_save(pg_temp.zp(7), '{"xeroEmployeeId":"NOBODY"}')$$, 'That Xero employee is not in the list. Match the person on HR, Xero export.', 'a made-up Xero id is refused with the pay details');
select lives_ok($$select public.hr_admin_employee_pay_save(pg_temp.zp(1), '{"payBasis":"hourly","rate":40}')$$, 'saving pay details without a Xero id');
select pg_temp.su();
select is(hr.xero_id(pg_temp.zp(1)), 'ZE1', '...keeps the match');

-- Xero to Skyline: blanks only
select is(public.hr_xero_details_store('[{"id":"ZE1","status":"ACTIVE","payrollCalendarId":"CAL","details":{"firstName":"Zanna","lastName":"Emailson","email":"zx.anna@example.test","phone":"0400 000 201","dateOfBirth":"1991-05-06","startDate":"2025-07-01","jobTitle":"Officer","taxFileNumber":"123456782","address":{"line1":"9 Blank St","suburb":"Coburg","state":"VIC","postcode":"3058"}}},
 {"id":"ZE2","status":"ACTIVE","payrollCalendarId":"CAL","details":{"firstName":"Zben","lastName":"Nameson","email":"zx.ben@example.test","phone":"0400000202","dateOfBirth":"1990-01-02","startDate":"2024-01-01","jobTitle":"Trainer","address":{"line1":"2 Xero St","suburb":"Carlton","state":"VIC","postcode":"3053"}}}]'), 2, 'the details of matched people are stored');
select is((select details ? 'taxFileNumber' from hr.xero_employees where xero_employee_id = 'ZE1'), false, 'a tax file number is never kept, even if it were sent');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select s->>'fill' from pg_temp.xs(1) s), '5', 'what Skyline is missing is counted');
select is((select string_agg(c->>'field' || ':' || (c->>'state'), ',' order by c->>'field') from pg_temp.xs(2) s, jsonb_array_elements(s->'compare') c where c->>'state' <> 'same'), 'address:different,jobTitle:missing_here,startDate:missing_here', 'both sides are compared');
insert into t select 'xf1', (public.hr_xero_fill(jsonb_build_array(
  jsonb_build_object('profileId', pg_temp.zp(1), 'fields', '[{"field":"phone"},{"field":"dateOfBirth"},{"field":"address"},{"field":"startDate"},{"field":"jobTitle"}]'::jsonb),
  jsonb_build_object('profileId', pg_temp.zp(2), 'fields', '[{"field":"address"},{"field":"jobTitle"}]'::jsonb)))->'results')::text;
select pg_temp.su();
select is((select array[phone_e164, date_of_birth::text, address_street, address_suburb, address_state, address_postcode] from hr.staff_profiles where id = pg_temp.zp(1)), array['+61400000201', '1991-05-06', '9 Blank St', 'Coburg', 'VIC', '3058'], 'blanks are filled');
select is((select array[joining_date::text, job_title] from hr.employment where profile_id = pg_temp.zp(1)), array['2025-07-01', 'Officer'], 'start date and job title too');
select is((select address_street from hr.staff_profiles where id = pg_temp.zp(2)), '1 Old St', 'a value that is already here is not overwritten');
select is((select v::jsonb->1->'left'->0->>'reason' from t where k = 'xf1'), 'Skyline has another value. Choose which one to keep.', '...and the admin is told');
select is((select detail from hr.staff_audit where profile_id = pg_temp.zp(1) and action = 'xero_details_filled'), '{"fields": ["Phone", "Date of birth", "Address", "Start date", "Job title"]}'::jsonb, 'which fields were taken is logged, not their values');
select is((select actor_id from hr.staff_audit where profile_id = pg_temp.zp(1) and action = 'xero_details_filled'), 'b0000000-0000-0000-0000-000000000001'::uuid, '...with who did it');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_xero_fill(jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(2), 'fields', '[{"field":"address","replace":true,"here":"something else"}]'::jsonb)))->'results'->0->'filled'), '[]'::jsonb, 'a value that changed since the admin looked is not replaced');
select is((public.hr_xero_fill(jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(2), 'fields', '[{"field":"address","replace":true,"here":"1 Old St, Carlton VIC 3053"}]'::jsonb)))->'results'->0->'filled'), '["Address"]'::jsonb, 'the admin can choose Xero''s value');
select throws_ok($$select public.hr_xero_fill(jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'fields', '[{"field":"email"}]'::jsonb)))$$, 'That detail is not taken from Xero.', 'only the listed details are taken');
select is((select s->>'status' from pg_temp.xs(1) s), 'matched', 'nothing differs any more');
select pg_temp.su();
update hr.employment set job_title = 'Senior officer' where profile_id = pg_temp.zp(1);
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select s->>'status' from pg_temp.xs(1) s), 'different', 'a later change here shows as different in Xero');
select pg_temp.su();

-- Skyline to Xero: one add at a time
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-A', null))->>'reason', 'Choose the payroll calendar first.', 'the payroll calendar comes first');
update hr.xero_link set payroll_calendar_id = 'CAL' where id;
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-A', null))->>'reason', 'Choose the pay item for ordinary hours first.', '...then the ordinary pay item, without which Xero refuses the hours');
update hr.xero_link set earnings_rate_id = 'R-ORD' where id;
select is((public.hr_xero_add_claim(pg_temp.zp(8), 'ZORG-A', null))->>'outcome', 'missing', 'somebody with missing details is skipped');
select is((public.hr_xero_add_claim(pg_temp.zp(3), 'ZORG-A', null))->>'outcome', 'exists', 'somebody with the same name in Xero is offered instead');
select is((public.hr_xero_add_claim(pg_temp.zp(1), 'ZORG-A', null))->>'outcome', 'matched', 'a matched person is not added');
select is((public.hr_xero_add_claim(pg_temp.zp(6), 'ZORG-A', null))->>'outcome', 'refused', 'a subcontractor is not added');
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-B', null))->>'outcome', 'refused', 'nothing goes to another organisation');
insert into t select 'xc1', (public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-A', 'b0000000-0000-0000-0000-000000000001'))::text;
select is((select array[v::jsonb->>'outcome', v::jsonb->'details'->>'dateOfBirth', v::jsonb->>'payrollCalendarId'] from t where k = 'xc1'), array['send', '1992-03-04', 'CAL'], 'everything needed is given to the sender');
select is((select array[v::jsonb->'details'->>'ordinaryRateId', v::jsonb->'details'->>'employmentType', v::jsonb->'details'->>'incomeType'] from t where k = 'xc1'), array['R-ORD', 'EMPLOYEE', 'SALARYANDWAGES'], '...with the pay item, the employment type and the income type');
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-A', null))->>'outcome', 'busy', 'a double click or a second admin does not send it twice');
-- Xero accepted, saving failed: the next read finds the employee
select is((public.hr_xero_sync_store(jsonb_build_object('tenantId', 'ZORG-A', 'tenantName', 'ZORG-A Pty Ltd', 'employees', pg_temp.xpeople() || '[{"id":"ZE7","firstName":"Zadd","lastName":"Newperson","email":"zx.add@example.test","status":"ACTIVE","payrollCalendarId":"CAL"}]'::jsonb)))->>'recovered', '1', 'an add whose answer was not saved is found again');
select is((select array[xero_employee_id, matched_by] from hr.xero_employee_links where profile_id = pg_temp.zp(7)), array['ZE7', 'added'], '...and matched, not made a second time');
select is((select count(*) from hr.xero_employee_adds), 0::bigint, 'nothing is left waiting');
select is((select count(*) from hr.xero_link where rates = '[]'::jsonb), 0::bigint, 'reading only the employees keeps the pay items');

-- XERO-EMPLOYMENT-DETAILS: what payroll sets in Xero is offered only when it is blank there
update hr.xero_employees set details = details || '{"ordinaryRateId":"","employmentType":"","incomeType":""}' where xero_employee_id = 'ZE2';
select is((select string_agg(c->>'field', ',') from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(2))->'compare') c where c->>'state' = 'missing_there'), 'ordinaryRate,employmentType,incomeType', 'what is blank in Xero is offered');
update hr.staff_profiles set visa_subclass = '417' where id = pg_temp.zp(2);
select is(hr.xero_here(pg_temp.zp(2))->>'incomeType', '', 'the income type of a working holiday visa is left to payroll');
update hr.xero_employees set details = details || '{"ordinaryRateId":"PAYROLL","employmentType":"EMPLOYEE","incomeType":"CLOSELYHELDPAYEES"}' where xero_employee_id = 'ZE2';
select is((select count(*) from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(2))->'compare') c where c->>'field' in ('ordinaryRate', 'employmentType', 'incomeType') and c->>'state' <> 'same'), 0::bigint, 'what payroll chose is never called different');

-- XERO-HOURLY-RATE: only an hourly rate, only a blank in Xero, never the amount Xero has
update hr.xero_link set rates = '[{"id":"R-ORD","name":"Ordinary Hours","rateType":"RATEPERUNIT"},{"id":"R-OT","name":"Overtime Hours","rateType":"MULTIPLE"}]' where id;
update hr.xero_employees set details = details || '{"payRate":""}' where xero_employee_id = 'ZE1';
select is((select c->>'here' from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(1))->'compare') c where c->>'field' = 'payRate' and c->>'state' = 'missing_there'), '$40.00 an hour', 'a blank hourly rate in Xero is offered');
select is(hr.xero_details_clean('{"payRate":"61.23"}')->>'payRate', 'set', 'the amount in Xero is never kept');
update hr.xero_employees set details = details || '{"payRate":"set"}' where xero_employee_id = 'ZE1';
select is((select c->>'state' from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(1))->'compare') c where c->>'field' = 'payRate'), 'same', 'a rate payroll set is never called different');

-- approved hours of a locked period
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'zfn', (public.hr_admin_schedule_save(null, '{"name":"ZZ Xero fortnight","frequency":"fortnightly","anchorDate":"2026-01-05","payDateOffsetDays":3}'))->>'id';
select pg_temp.su();
insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) select pg_temp.zp(n), pg_temp.v('zfn'), case n when 5 then 'salary' else 'hourly' end, 40, case n when 5 then 38 else 4 end from unnest(array[1, 2, 5, 6]) n
  on conflict (profile_id) do update set pay_schedule_id = excluded.pay_schedule_id, pay_basis = excluded.pay_basis, ordinary_hours_week = excluded.ordinary_hours_week;
insert into t select 'zp', id from hr.pay_periods where schedule_id = pg_temp.v('zfn') and end_date < hr.local_date(now()) - 14 order by start_date desc limit 1;
insert into t select 'zs', start_date from hr.pay_periods where id = pg_temp.v('zp');
select pg_temp.shift(pg_temp.zp(1), pg_temp.d('zs') + 1, '08:00', '14:00'); select pg_temp.shift(pg_temp.zp(1), pg_temp.d('zs') + 2, '08:00', '13:00'); select pg_temp.shift(pg_temp.zp(2), pg_temp.d('zs') + 1, '08:00', '12:00'); select pg_temp.shift(pg_temp.zp(5), pg_temp.d('zs') + 1, '08:00', '12:00');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
create function pg_temp.xh(n integer) returns jsonb language sql stable as $$ select s from jsonb_array_elements(public.hr_xero_hours(pg_temp.v('zp'))->'staff') s where s->>'profileId' = pg_temp.zp(n)::text $$;
select is((public.hr_xero_hours(pg_temp.v('zp')))->'block'->>0, 'Lock this period in Approve hours first. Only approved hours of a locked period go to Xero.', 'an open period is not sent');
select is((select array[s->>'state', s->>'ordinary'] from pg_temp.xh(1) s), array['blocked', '0'], '...and shows no hours');
select pg_temp.su();
insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by, hours) select pg_temp.v('zp'), pg_temp.zp(n), 'approved', 'b0000000-0000-0000-0000-000000000001', 0 from unnest(array[1, 5]) n;
update hr.pay_periods set status = 'locked', locked_at = now() where id = pg_temp.v('zp');
update hr.xero_link set calendars = jsonb_build_array(jsonb_build_object('id', 'CAL', 'name', 'Fortnightly', 'type', 'FORTNIGHTLY', 'startDate', (pg_temp.d('zs') + 29)::text)) where id;
select is((public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->>'error' like '%overtime hours and no pay item for overtime is chosen%The dates do not match. Skyline: %', true, 'overtime without its pay item, and other dates in Xero, stop the sending');
select is((public.hr_xero_hours(pg_temp.v('zp')))->'calendar'->>'from', (pg_temp.d('zs') + 1)::text, 'the Xero dates are shown beside ours');
update hr.xero_link set calendars = jsonb_build_array(jsonb_build_object('id', 'CAL', 'name', 'Fortnightly', 'type', 'FORTNIGHTLY', 'startDate', (pg_temp.d('zs') + 28)::text), '{"id":"WEEK","name":"Weekly","type":"WEEKLY","startDate":"2026-12-14"}'::jsonb) where id;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_xero_settings_save('{"overtimeRateId":"R-ORD"}')$$, 'Ordinary hours and overtime need two different pay items.', 'two pay items');
select lives_ok($$select public.hr_xero_settings_save('{"overtimeRateId":"R-OT"}')$$, 'the overtime pay item is chosen');
select is((public.hr_xero_state())->>'earningsRateId', 'R-ORD', '...and the other choices stay');
select is((public.hr_xero_hours(pg_temp.v('zp')))->'block', '[]'::jsonb, 'nothing stops it now');
select is((select array[s->>'state', s->>'ordinary', s->>'overtime'] from pg_temp.xh(1) s), array['ready', '8.00', '3.00'], 'ordinary and overtime are separate');
select is((select s->>'reason' from pg_temp.xh(2) s), 'Hours not approved', 'hours that are not approved are not sent');
select is((select array[s->>'state', s->>'reason'] from pg_temp.xh(5) s), array['salary', 'Paid by salary in Xero, no timesheet sent'], 'salaried staff get no timesheet');
select is((select s from pg_temp.xh(6) s), null, 'a subcontractor is not in the hours');
select pg_temp.su();
update hr.xero_employees set details = details || '{"ordinaryRateId":""}' where xero_employee_id = 'ZE1';
select is((select array[s->>'state', s->>'setup'] from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('zp'))->'staff') s where s->>'profileId' = pg_temp.zp(1)::text), array['blocked', 'blank'], 'hours of somebody without an ordinary pay item in Xero are stopped before sending');
update hr.xero_employees set details = details || '{"ordinaryRateId":"R-ORD"}' where xero_employee_id = 'ZE1';
select pg_temp.su();
update hr.timesheet_approvals set hours = null where period_id = pg_temp.v('zp');
insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by) values (pg_temp.v('zp'), pg_temp.zp(2), 'approved', 'b0000000-0000-0000-0000-000000000001');
insert into t select 'xt1', (public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))::text;
select is((select jsonb_array_length(v::jsonb->'take') from t where k = 'xt1'), 2, 'both hourly people are taken');
select is(jsonb_array_length((public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->'take'), 0, 'a second click takes nobody');
select is((select sum((d->>'ordinary')::numeric + (d->>'overtime')::numeric) from t, jsonb_array_elements(v::jsonb->'take') s, jsonb_array_elements(s->'days') d where k = 'xt1'),
  (select sum((l->>'hours')::numeric) from jsonb_array_elements(hr.xero_period_lines(pg_temp.v('zp'))) l where l->>'payItem' in ('Ordinary', 'Overtime') and l->>'profileId' <> pg_temp.zp(5)::text), 'the timesheets and the CSV have the same hours');
insert into t select 'xt2', (public.hr_xero_timesheets_done(pg_temp.v('zp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'status', 'sent', 'timesheetId', 'TS1'), jsonb_build_object('profileId', pg_temp.zp(2), 'status', 'failed', 'error', 'Xero says no')), 'b0000000-0000-0000-0000-000000000001'))::text;
select is((select status from hr.pay_periods where id = pg_temp.v('zp')), 'locked', 'a failed timesheet does not make the period final');
select is((select array[status, tenant_name] from hr.xero_pushes where period_id = pg_temp.v('zp')), array['partial', 'ZORG-A Pty Ltd'], 'the sending is kept with its organisation');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select array[(select s->>'state' from pg_temp.xh(1) s), (select s->>'state' from pg_temp.xh(2) s), (select s->>'reason' from pg_temp.xh(2) s)]), array['sent', 'failed', 'Xero says no'], 'each person has their own result');
select throws_ok($$select public.hr_admin_xero_export(pg_temp.v('zp'))$$, 'Some timesheets of this period are already in Xero. Send the rest to Xero instead of exporting a CSV, so nobody is paid twice.', 'no CSV once part of it is in Xero');
select throws_ok($$select public.hr_admin_period_set_status(pg_temp.v('zp'), 'open')$$, 'Timesheets of this period are already in Xero. Delete them in Xero, press Check Xero on Xero export, then unlock.', 'no unlocking either');
select pg_temp.su();
insert into t select 'xt3', (public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->>'take';
select is((select jsonb_agg(s->>'profileId') from t, jsonb_array_elements(v::jsonb) s where k = 'xt3'), jsonb_build_array(pg_temp.zp(2)), 'only the failed one is sent again');
select is((select v::jsonb->0->>'attempt' from t where k = 'xt3'), '1', '...as a new request, so Xero looks at it again');
select lives_ok($$select public.hr_xero_timesheets_done(pg_temp.v('zp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(2), 'status', 'sent', 'timesheetId', 'TS2')), 'b0000000-0000-0000-0000-000000000001')$$, 'the retry works');
select is((select array[p.status, x.via, x.tenant_name] from hr.pay_periods p join hr.xero_exports x on x.period_id = p.id where p.id = pg_temp.v('zp')), array['exported', 'xero', 'ZORG-A Pty Ltd'], 'with everybody in Xero the period is final, and the CSV can still be downloaded');
-- what Xero already has is never sent again, and a demo company leaves the period open for the real one
delete from hr.xero_exports where period_id = pg_temp.v('zp'); delete from hr.xero_timesheets where period_id = pg_temp.v('zp'); update hr.pay_periods set status = 'locked', exported_at = null where id = pg_temp.v('zp');
select lives_ok($$select public.hr_xero_timesheets_seen(pg_temp.v('zp'), 'ZORG-A', '[{"xeroEmployeeId":"ZE1","timesheetId":"HAND","status":"DRAFT","hours":11},{"xeroEmployeeId":"ZE2","timesheetId":"HAND2","status":"DRAFT","hours":3}]')$$, 'timesheets typed in Xero are seen');
select is((select array_agg(s->>'state' order by s->>'name') from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('zp'))->'staff') s where s->>'payBasis' = 'hourly'), array['in_xero', 'check'], 'the same hours are done, other hours need a look');
select is(jsonb_array_length((public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->'take'), 0, 'neither is sent again');
update hr.xero_timesheets set updated_at = now() - interval '5 minutes' where period_id = pg_temp.v('zp');
select lives_ok($$select public.hr_xero_timesheets_seen(pg_temp.v('zp'), 'ZORG-A', '[]')$$, 'they were deleted in Xero');
select is(jsonb_array_length((public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->'take'), 2, '...so they can be sent');
update hr.xero_link set is_demo = true where id; update hr.xero_timesheets set is_demo = true where period_id = pg_temp.v('zp');
select is((public.hr_xero_timesheets_done(pg_temp.v('zp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'status', 'sent', 'timesheetId', 'D1'), jsonb_build_object('profileId', pg_temp.zp(2), 'status', 'sent', 'timesheetId', 'D2')), 'b0000000-0000-0000-0000-000000000001'))->>'final', 'false', 'a demo company never makes the period final');

-- the CSV: the same people and the same state
insert into t select 'zp2', id from hr.pay_periods where schedule_id = pg_temp.v('zfn') and end_date < pg_temp.d('zs') order by start_date desc limit 1;
update hr.pay_periods set status = 'locked', locked_at = now() where id = pg_temp.v('zp2');
insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by) select pg_temp.v('zp2'), pg_temp.zp(n), 'approved', 'b0000000-0000-0000-0000-000000000001' from unnest(array[1, 2, 5]) n;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select string_agg((e->>'name') || ':' || (e->>'xeroEmployeeId'), ',' order by e->>'name') from jsonb_array_elements((public.hr_admin_xero_readiness(pg_temp.v('zp2')))->'employees') e), 'Zanna Emailson:ZE1,Zben Nameson:ZE2,Zsal Salaried:', 'a person matched by email is ready for the CSV; the subcontractor is not in it');
select throws_ok($$select public.hr_admin_xero_export(pg_temp.v('zp2'))$$, 'Missing Xero employee id: Zsal Salaried.', 'the CSV needs everybody matched');
select lives_ok($$select public.hr_xero_map(pg_temp.zp(5), 'ZE9')$$, 'the last one is matched by hand');
select is((public.hr_admin_xero_export(pg_temp.v('zp2')))->>'employeeCount', '3', 'the CSV is made');
select is((public.hr_xero_hours(pg_temp.v('zp2')))->'block'->>0 like 'This period was exported as a CSV%could pay people twice.', true, '...and the same period is not sent to Xero as well');
select pg_temp.su();

-- another organisation: nothing carries over
insert into t select 'xo', (pg_temp.xread('ZORG-B', '[]'::jsonb))::text;
select is((select v::jsonb->>'organisationChanged' from t where k = 'xo'), 'true', 'the change is noticed');
select is((select count(*) from hr.xero_employee_links), 0::bigint, 'the staff matches are cleared');
select is((select array[earnings_rate_id, overtime_rate_id, payroll_calendar_id, org_change->>'from', org_change->>'to'] from hr.xero_link where id), array['', '', '', 'ZORG-A Pty Ltd', 'ZORG-B Pty Ltd'], 'pay items and calendar too, and the admin is shown the change');
select is((select count(*) from hr.leave_types where xero_leave_type_id is not null), (select count(*) from hr.leave_types where lower(name) = 'annual leave'), 'leave types are matched again from the new list');
select is((select count(*) from hr.xero_pushes where tenant_name = 'ZORG-A Pty Ltd' and period_id = pg_temp.v('zp')) > 0, true, 'the send history keeps its organisation');
select is(jsonb_array_length(hr.xero_hours_json(pg_temp.v('zp'))->'staff'), 3, 'the period can be sent to the new organisation');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_xero_change_seen())->>'orgChange', null, 'the notice goes once it was read');

-- who may do this
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_xero_state()$$, 'Only HR can do this.', 'a manager who is not an Admin sees nothing');
select throws_ok($$select public.hr_xero_fill('[]')$$, '42501', null, '...takes nothing from Xero');
select throws_ok($$select public.hr_xero_hours(pg_temp.v('zp'))$$, 'Only HR can do this.', '...sees no hours to send');
select throws_ok($$select public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-A', null)$$, '42501', null, '...and adds nobody');
select throws_ok($$select public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null)$$, '42501', null, '...and sends nothing');
select pg_temp.su();
select is((select count(*) from pg_proc p where p.prokind = 'f' and ((p.pronamespace = 'public'::regnamespace and p.proname like 'hr\_xero\_%') or (p.pronamespace = 'hr'::regnamespace and p.proname like 'xero\_%')) and has_function_privilege('anon', p.oid, 'execute')), 0::bigint, 'nobody without a sign-in can call any of it');
select is((select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.prokind = 'f' and p.pronamespace in ('public'::regnamespace, 'hr'::regnamespace) and p.proname ~ '^(hr_)?xero_' and has_function_privilege('authenticated', p.oid, 'execute')),
  'hr_xero_change_seen,hr_xero_fill,hr_xero_hours,hr_xero_leave_map,hr_xero_map,hr_xero_settings_save,hr_xero_state', 'signed-in people can only call the functions that check for an Admin');
select is(array[(hr.xero_calendar_period('{"type":"MONTHLY","startDate":"2027-01-01"}', '2026-11-01', '2026-11-30'))->>'ok', (hr.xero_calendar_period('{"type":"WEEKLY","startDate":"2026-12-14"}', '2026-11-30', '2026-12-13'))->>'ok',
  (hr.xero_calendar_period('{"type":"FORTNIGHTLY","startDate":"2026-12-15"}', '2026-12-14', '2026-12-27'))->>'to'], array['true', 'false', '2026-12-28'], 'monthly, weekly and fortnightly calendars');

select * from finish();
rollback;
