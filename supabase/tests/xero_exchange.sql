begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- XERO-EMPLOYEE-EXCHANGE (owner 2026-12-28): matching staff to Xero employees, filling blanks, adding one at a time, sending approved hours of a locked
-- period, another Xero organisation, the pay on both sides (XERO-PAY-SYNC), bank and tax (XERO-BANK-TAX), and who may do it. Xero itself is never called here (its answers are given by hand). Fixtures only; rolled back.
select plan(461);
-- PAYROLL-ADDRESS-TFN: the older cases below are about the choices that come back when the rule is switched off
create function pg_temp.tfn_rule(p boolean) returns void language sql as $$
  update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', to_jsonb(p)) where v.state = 'published' and v.rule_id = (select r.id from public.business_rules r where r.identifier = 'hrms.tfn_required' and r.scope_key = '') $$;
select is(hr.tfn_required(), true, 'a tax file number is required unless SLIT switches the rule off');
select pg_temp.tfn_rule(false);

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
insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('c2000000-0000-0000-0000-000000000001', 'ZZ Xero seven', 'fortnightly', '2026-01-05');
insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('c1000000-0000-0000-0000-000000000007', 'c2000000-0000-0000-0000-000000000001', 'hourly', 45, 38);
update hr.staff_profiles set tax_residency = 'resident', tax_free_threshold = 'yes', study_loan = 'no' where id = 'c1000000-0000-0000-0000-000000000007';
insert into hr.employee_tax(profile_id, no_number_reason) values ('c1000000-0000-0000-0000-000000000007', 'PENDING');
select hr.bank_store('c1000000-0000-0000-0000-000000000007', '{"accountName":"Zadd Newperson","bsb":"062-000","accountNumber":"1234 5321"}', null);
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
select throws_ok($$select public.hr_admin_employee_pay_save(pg_temp.zp(7), '{"xeroEmployeeId":"NOBODY"}')$$, 'That Xero employee is not in the list. Match the person in Payroll setup.', 'a made-up Xero id is refused with the pay details');
select lives_ok($$select public.hr_admin_employee_pay_save(pg_temp.zp(1), '{"payBasis":"hourly","rate":40}')$$, 'saving pay details without a Xero id');
select pg_temp.su();
select is(hr.xero_id(pg_temp.zp(1)), 'ZE1', '...keeps the match');

-- Xero to Skyline: blanks only
select is(public.hr_xero_details_store('[{"id":"ZE1","status":"ACTIVE","payrollCalendarId":"CAL","details":{"firstName":"Zanna","lastName":"Emailson","email":"zx.anna@example.test","phone":"0400 000 201","dateOfBirth":"1991-05-06","startDate":"2025-07-01","jobTitle":"Officer","taxFileNumber":"123456782","address":{"line1":"9 Blank St","suburb":"Coburg","state":"VIC","postcode":"3058"}}},
 {"id":"ZE2","status":"ACTIVE","payrollCalendarId":"CAL","details":{"firstName":"Zben","lastName":"Nameson","email":"zx.ben@example.test","phone":"0400000202","dateOfBirth":"1990-01-02","startDate":"2024-01-01","jobTitle":"Trainer","address":{"line1":"2 Xero St","suburb":"Carlton","state":"VIC","postcode":"3053"}}}]'), 2, 'the details of matched people are stored');
select is((select details ? 'taxFileNumber' from hr.xero_employees where xero_employee_id = 'ZE1'), false, 'a tax file number is never kept, even if it were sent');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select s->>'fill' from pg_temp.xs(1) s), '5', 'what Skyline is missing is counted');
select is((select string_agg(c->>'field' || ':' || (c->>'state'), ',' order by c->>'field') from pg_temp.xs(2) s, jsonb_array_elements(s->'compare') c where c->>'state' not in ('same', 'unread')), 'address:different,jobTitle:missing_here,startDate:missing_here', 'both sides are compared');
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
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-A', null))->>'reason', 'Choose the payroll calendar of their pay schedule in Payroll setup first.', 'the payroll calendar comes first');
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

-- XERO-PAY-SYNC: the pay in Xero is kept with its kind, for HR admins only, and compared
create function pg_temp.pay(n integer) returns jsonb language sql stable as $$ select c from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(n))->'compare') c where c->>'field' = 'pay' $$;
create function pg_temp.xpay(p_id text, p_pay jsonb) returns void language sql as $$ update hr.xero_employees set details = details || jsonb_build_object('pay', p_pay) where xero_employee_id = p_id $$;
update hr.xero_link set rates = '[{"id":"R-ORD","name":"Ordinary Hours","rateType":"RATEPERUNIT"},{"id":"R-OT","name":"Overtime Hours","rateType":"MULTIPLE"}]' where id;
select is(array[pg_temp.pay(1)->>'state', pg_temp.pay(1)->>'send'], array['unread', 'false'], 'pay that was not read yet is not called different');
select is(hr.xero_details_clean('{"pay":{"kind":"hourly","amount":"61.234","hoursWeek":"9","extra":"x"}}')->'pay', '{"kind":"hourly","amount":"61.23","hoursWeek":""}'::jsonb, 'the amount and the kind are kept, nothing else');
select is(hr.xero_details_clean('{"pay":{"kind":"several","amount":"61"}}')->'pay', '{"kind":"several","amount":"","hoursWeek":""}'::jsonb, 'several ordinary lines keep no amount');
select is(array[hr.xero_pay_text('{"kind":"hourly","amount":"50"}'), hr.xero_pay_text('{"kind":"salary","amount":"85000","hoursWeek":"38.00"}'), hr.xero_pay_text('{"kind":""}')], array['Hourly $50.00', 'Salary $85,000.00 a year, 38 hours a week', ''], 'pay in words');
select pg_temp.xpay('ZE1', '{"kind":"","amount":"","hoursWeek":""}');
select is(array[pg_temp.pay(1)->>'state', pg_temp.pay(1)->>'here', pg_temp.pay(1)->>'send'], array['missing_there', 'Hourly $40.00', 'true'], 'blank pay in Xero is offered');
select pg_temp.xpay('ZE1', '{"kind":"hourly","amount":"40.00","hoursWeek":""}');
select is(pg_temp.pay(1)->>'state', 'same', 'the same amount is the same');
select pg_temp.xpay('ZE1', '{"kind":"hourly","amount":"50.00","hoursWeek":""}');
select is(array[pg_temp.pay(1)->>'state', pg_temp.pay(1)->>'there', pg_temp.pay(1)->>'send', pg_temp.pay(1)->>'fill'], array['different', 'Hourly $50.00', 'true', 'true'], 'another amount shows both, and either can be chosen');
select pg_temp.xpay('ZE1', '{"kind":"salary","amount":"85000.00","hoursWeek":"38"}');
select is(array[pg_temp.pay(1)->>'state', pg_temp.pay(1)->>'send', pg_temp.pay(1)->>'fill', pg_temp.pay(1)->>'note'], array['different', 'false', 'false', 'Moving somebody between hourly and salary is done by payroll in Xero'], 'hourly to salary is left to payroll');
select pg_temp.xpay('ZE1', '{"kind":"several","amount":"","hoursWeek":""}');
select is(array[pg_temp.pay(1)->>'state', pg_temp.pay(1)->>'send'], array['payroll', 'false'], 'several ordinary lines are left to payroll');
update hr.employee_pay set pay_basis = 'salary', rate = 85000, ordinary_hours_week = 38 where profile_id = pg_temp.zp(1); select pg_temp.xpay('ZE1', '{"kind":"salary","amount":"85000.00","hoursWeek":"30"}');
select is(pg_temp.pay(1)->>'state', 'different', 'a salary with other weekly hours is different');
update hr.employee_pay set pay_basis = 'hourly', rate = 40, ordinary_hours_week = null where profile_id = pg_temp.zp(1); select pg_temp.xpay('ZE1', '{"kind":"hourly","amount":"50.00","hoursWeek":""}');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_admin_employee_pay(pg_temp.zp(1)))->'xero'->'pay'->>'amount', '50.00', 'an HR admin sees the pay in Xero on the pay setup');
select is((public.hr_admin_staff_xero(pg_temp.zp(1)))->'person'->>'status', 'different', '...and on the person');
select is((public.hr_xero_fill(jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'fields', '[{"field":"pay","replace":true,"here":"Hourly $40.00","there":"Hourly $49.00"}]'::jsonb)))->'results'->0->'left'->0->>'reason'), 'It changed in Xero since you looked. Look again.', 'an amount that changed since it was shown is not taken');
select is((public.hr_xero_fill(jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'fields', '[{"field":"pay","replace":true,"here":"Hourly $40.00","there":"Hourly $50.00"}]'::jsonb)))->'results'->0->'filled'), '["Pay"]'::jsonb, 'Xero''s amount can be taken');
select pg_temp.su();
select is((select rate from hr.employee_pay where profile_id = pg_temp.zp(1)), 50.00, '...and is the pay here');
select is((select detail from hr.staff_audit where profile_id = pg_temp.zp(1) and action = 'xero_pay_taken'), '{"from":"Hourly $40.00","to":"Hourly $50.00"}'::jsonb, '...with old and new in the HR audit log');
-- an update on its way, refused, and done
update hr.employee_pay set rate = 60 where profile_id = pg_temp.zp(1);
select is((public.hr_xero_update_claim(pg_temp.zp(1), 'ZORG-A', array['pay'], 'b0000000-0000-0000-0000-000000000001'))->>'outcome', 'send', 'an update is claimed');
select is((public.hr_xero_update_claim(pg_temp.zp(1), 'ZORG-A', array['pay'], null))->>'outcome', 'busy', 'a second click does not send it again');
select is((public.hr_xero_update_claim(pg_temp.zp(1), 'ZORG-B', array['pay'], null))->>'outcome', 'refused', '...nor to another organisation');
select is((hr.xero_person_json(pg_temp.zp(1))->'pending'->>'sending'), 'true', 'it shows as being sent');
select lives_ok($$select public.hr_xero_update_failed(pg_temp.zp(1), 'ZORG-A', array['pay'], 'Xero says no', 'b0000000-0000-0000-0000-000000000001')$$, 'Xero refused');
select is(array[hr.xero_person_json(pg_temp.zp(1))->'pending'->>'reason', hr.xero_person_json(pg_temp.zp(1))->>'status'], array['Xero says no', 'different'], 'the reason stays, and it is never shown as done');
select is((select rate from hr.employee_pay where profile_id = pg_temp.zp(1)), 60.00, 'the pay stays saved here');
select is((public.hr_xero_update_claim(pg_temp.zp(1), 'ZORG-A', array['pay'], 'b0000000-0000-0000-0000-000000000001'))->>'attempt', '1', 'a retry is a new request');
select lives_ok($$select public.hr_xero_update_finish(pg_temp.zp(1), array['pay'], (select details from hr.xero_employees where xero_employee_id = 'ZE1') || '{"pay":{"kind":"hourly","amount":"60","hoursWeek":""}}', 'b0000000-0000-0000-0000-000000000001')$$, 'the retry works');
select is(array[pg_temp.pay(1)->>'state', (select count(*)::text from hr.xero_pending_updates)], array['same', '0'], 'nothing is waiting any more');
select is((select detail || jsonb_build_object('by', actor_id) from hr.staff_audit where profile_id = pg_temp.zp(1) and action = 'xero_pay_updated'), '{"from":"Hourly $50.00","to":"Hourly $60.00","by":"b0000000-0000-0000-0000-000000000001"}'::jsonb, 'who, old and new are in the HR audit log');
select is((select count(*) from public.admin_view_writes where row_id ~ '60'), 0::bigint, 'the Switch view log holds no amounts');

-- the start date of somebody who works here
select pg_temp.punch(pg_temp.zp(8), 'punch_in', pg_temp.mel('2026-03-02 09:00'));
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_admin_start_date_save(pg_temp.zp(8), '2026-02-02', 'abc')$$, 'Write a reason of at least 5 characters.', 'a start date needs a reason');
select throws_ok($$select public.hr_admin_start_date_save(pg_temp.zp(8), null, 'Typed wrong')$$, 'Enter the start date.', '...and a date');
select throws_ok($$select public.hr_admin_start_date_save(pg_temp.zp(8), '2039-02-02', 'Typed wrong')$$, '22023', null, 'years ahead is refused');
select is((public.hr_admin_start_date_save(pg_temp.zp(8), '2020-02-03', 'Typed wrong before'))->>'saved', 'true', 'a past date is allowed');
select is((public.hr_admin_start_date_save(pg_temp.zp(8), '2026-06-01', 'Typed wrong before'))->>'warning', 'Hours are already recorded from 2 Mar 2026, before this start date.', 'hours before the new date are said first');
select is((public.hr_admin_start_date_save(pg_temp.zp(8), '2026-06-01', 'Typed wrong before', true))->>'startDate', '2026-06-01', '...and the admin decides');
select pg_temp.su();
select is((select jsonb_agg(detail order by id) from hr.staff_audit where profile_id = pg_temp.zp(8) and action = 'start_date_changed'), '[{"from":null,"to":"2020-02-03","reason":"Typed wrong before"},{"from":"2020-02-03","to":"2026-06-01","reason":"Typed wrong before"}]'::jsonb, 'old, new and the reason are logged');
select is((select joining_date from hr.employment where profile_id = pg_temp.zp(8)), date '2026-06-01', 'the date is saved');

-- everything Xero still needs, asked for in one go
select is((select string_agg(f->>'field', ',') from jsonb_array_elements(hr.xero_missing_fields(hr.xero_here(pg_temp.zp(8)))) f), 'dateOfBirth,address,jobTitle,payScheduleId,payBasis,rate,hoursWeek,accountName,bsb,accountNumber,taxResidency,taxThreshold,studyLoan,tfn', 'only what is missing is asked for');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_admin_xero_ready_save(pg_temp.zp(8), '{"dateOfBirth":"","address":{"line1":"","suburb":"","state":"XX","postcode":"30"},"jobTitle":" ","payScheduleId":"","payBasis":"","rate":"abc","hoursWeek":"99"}'))->'errors',
  '{"dateOfBirth":"Enter their date of birth.","line1":"Enter the street address.","suburb":"Enter the suburb.","state":"Choose the state or territory.","postcode":"Enter the 4-digit postcode.","jobTitle":"Enter the job title.","payScheduleId":"Choose the pay schedule.","payBasis":"Choose hourly or salary.","rate":"Enter the hourly rate, for example 38.50.","hoursWeek":"Enter the weekly hours, more than 0 and at most 80."}'::jsonb, 'each field has its own error');
select is((public.hr_admin_xero_ready_save(pg_temp.zp(8), '{"payBasis":"salary","rate":"50"}'))->'errors'->>'rate', 'That annual salary looks too low. Check hourly or salary.', 'the pay limits of SLIT count');
select is((public.hr_admin_staff_xero(pg_temp.zp(8)))->'here'->>'jobTitle', '', 'nothing is saved while something is wrong');
select is((public.hr_admin_xero_ready_save(pg_temp.zp(8), '{"phone":"0400 111 222","dateOfBirth":"1995-05-05","address":{"line1":"3 Ready St","suburb":"Coburg","state":"Victoria","postcode":"3058"},"jobTitle":"Officer","payScheduleId":"c2000000-0000-0000-0000-000000000001","payBasis":"salary","rate":"85000","hoursWeek":"38","accountName":"Zgone Leaver","bsb":"063-111","accountNumber":"0098 7654","statementText":"Wages","taxResidency":"foreign","studyLoan":"yes","tfn":"NOTQUOTED"}'))->'xero'->'person'->'missingFields', '[]'::jsonb, 'then nothing is missing');
select is((public.hr_admin_staff_xero(pg_temp.zp(8)))->'here'->>'phone', '+61400000208', 'a detail that was already here is not changed');
select throws_ok($$select public.hr_admin_xero_ready_save(pg_temp.zp(6), '{}')$$, 'Only active staff who are paid through payroll are added to Xero.', 'a subcontractor is not asked');
select pg_temp.su();
select is((select detail->'fields' from hr.staff_audit where profile_id = pg_temp.zp(8) and action = 'details_completed'), '["Date of birth","Home address in Australia","Job title","Pay schedule","Hourly or salary","Pay rate","Weekly hours","Bank account name","BSB","Bank account number","Resident for tax","Study or training loan","Tax file number, or why there is none"]'::jsonb, 'which details were added is logged, not their values');
select is((public.hr_xero_add_claim(pg_temp.zp(8), 'ZORG-A', null))->'details'->'pay', '{"kind":"salary","amount":"85000.00","payable":true,"hoursWeek":"38"}'::jsonb, 'the salary goes with a new employee');
select lives_ok($$select public.hr_xero_add_finish(pg_temp.zp(8), 'ZORG-A', null, null, null)$$, 'put back');

insert into t select 'ze1', details::text from hr.xero_employees where xero_employee_id = 'ZE1';
-- XERO-BANK-TAX (owner 2026-12-28): what is needed, who sees it, what is logged; made-up details only
insert into t select 'bt1', (public.hr_xero_add_claim(pg_temp.zp(8), 'ZORG-A', null))::text;
select is((select v::jsonb->'bank' from t where k = 'bt1'), '{"accountName":"Zgone Leaver","bsb":"063111","accountNumber":"00987654","statementText":"Wages"}'::jsonb, 'the Xero function gets the bank account in full');
select is((select (v::jsonb->'details'->'bank') - 'at'::text from t where k = 'bt1'), '{"accountName":"Zgone Leaver","bsb":"06••••","last3":"654","statementText":"Wages"}'::jsonb, '...everything else gets it masked');
select is((select array[d->>'residency', d->>'threshold', d->>'loan', d->>'jobType', d->>'tfnReason'] from t, lateral (select v::jsonb->'details'->'tax' d) x where k = 'bt1'), array['foreign', 'no', 'yes', 'full_time', 'NOTQUOTED'], 'the tax answers go too; a foreign resident never claims the threshold');
select lives_ok($$select public.hr_xero_add_finish(pg_temp.zp(8), 'ZORG-A', null, null, null)$$, 'put back again');
delete from hr.employee_tax where profile_id = pg_temp.zp(8);
select is((public.hr_xero_add_claim(pg_temp.zp(8), 'ZORG-A', null))->>'reason', 'Details missing: Tax file number, or why there is none.', 'without a number or a reason nobody is added');
select is((public.hr_xero_add_claim(pg_temp.zp(8), 'ZORG-A', null, true))->>'outcome', 'send', 'a number typed for this request is enough');
select lives_ok($$select public.hr_xero_add_finish(pg_temp.zp(8), 'ZORG-A', null, null, null, true)$$, 'Xero refused the person');
select is((select count(*) from hr.employee_tax where profile_id = pg_temp.zp(8)), 0::bigint, '...so nothing says a number was given');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_admin_tax_save(pg_temp.zp(8), '{}'))->'errors', '{"taxResidency":"Choose Australian resident or foreign resident.","taxThreshold":"Say whether they claim the tax-free threshold.","studyLoan":"Say whether they have a study or training loan."}'::jsonb, 'each tax answer has its own error');
select is((public.hr_admin_tax_save(pg_temp.zp(8), '{"taxResidency":"foreign","taxThreshold":"yes","studyLoan":"no"}'))->'errors', '{"taxThreshold":"A foreign resident cannot claim the tax-free threshold."}'::jsonb, 'a foreign resident with the threshold is refused');
select throws_ok($$select public.hr_admin_tax_save(pg_temp.zp(8), '{"taxResidency":"resident","taxThreshold":"no","studyLoan":"no","taxFileNumber":"123456782"}')$$, '22023', 'The tax file number is never saved in Skyline.', 'a number is refused, not stored');
select throws_ok($$select public.hr_admin_xero_ready_save(pg_temp.zp(8), '{"tfn":"number","taxFileNumber":"123456782"}')$$, '22023', 'The tax file number is never saved in Skyline.', '...there too');
select is((public.hr_admin_tax_save(pg_temp.zp(8), '{"taxResidency":"resident","taxThreshold":"no","studyLoan":"no","tfn":"123456782"}'))->'errors'->>'tfn', 'Choose whether they gave a tax file number, or why there is none.', '...nor as an answer');
select is((public.hr_admin_tax_save(pg_temp.zp(8), '{"taxResidency":"resident","taxThreshold":"no","studyLoan":"no","tfn":"UNDER18"}'))->'xero'->'person'->'missingFields', '[]'::jsonb, 'the answers are saved');
select throws_ok($$select public.hr_admin_tax_save(pg_temp.zp(6), '{}')$$, '23514', null, 'a subcontractor has no tax details');
select is((public.hr_admin_xero_ready_save(pg_temp.zp(5), '{"accountName":"A name that is much longer than Xero takes","bsb":"12","accountNumber":"1","statementText":"More than eighteen characters"}'))->'errors', '{"accountName":"The account name must be 32 characters or fewer for Xero.","bsb":"The BSB must be 6 digits, for example 062-000.","accountNumber":"The account number must be 4 to 10 digits.","statementText":"The statement text must be 18 characters or fewer."}'::jsonb, 'each bank detail has its own error');
select is((public.hr_admin_emp_bank_get(pg_temp.zp(8)))->>'statementText', 'Wages', 'the statement text is kept');
select lives_ok($$select public.hr_admin_emp_bank_save(pg_temp.zp(8), '{"accountName":"Zgone Leaver","bsb":"063111","accountNumber":"11112321"}')$$, 'the account changes');
select is((public.hr_admin_emp_bank_get(pg_temp.zp(8)))->>'statementText', 'Wages', '...and the statement text stays');
select pg_temp.su();
select throws_ok($$update hr.staff_profiles set tax_residency = 'foreign', tax_free_threshold = 'yes' where id = pg_temp.zp(8)$$, '23514', null, 'the database itself refuses a foreign resident with the threshold');
select is((select detail from hr.staff_audit where profile_id = pg_temp.zp(8) and action = 'tax_details_saved'), '{"fields":["Resident for tax","Tax-free threshold","Study or training loan","Why there is no tax file number"]}'::jsonb, 'a tax change is logged by name, not by answer');
select is((select detail from hr.staff_audit where profile_id = pg_temp.zp(8) and action = 'bank_saved' order by id desc limit 1), '{"from":"BSB 06••••, account ending 654","to":"BSB 06••••, account ending 321"}'::jsonb, 'a bank change is logged with the numbers masked');
update hr.staff_profiles set visa_subclass = '417', tax_residency = '', tax_free_threshold = '' where id = pg_temp.zp(8);
select is(hr.xero_missing(hr.xero_here(pg_temp.zp(8))), '{}'::text[], 'a working holiday maker is not asked what payroll sets in Xero');
update hr.staff_profiles set visa_subclass = '', study_loan = '' where id = pg_temp.zp(8); delete from hr.employee_bank where profile_id = pg_temp.zp(8); delete from hr.employee_tax where profile_id = pg_temp.zp(8);
-- somebody in Xero: what is compared, masked
create function pg_temp.cmp(p_field text) returns jsonb language sql stable as $$ select c from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(1))->'compare') c where c->>'field' = p_field $$;
create function pg_temp.keep(d jsonb) returns void language sql as $$ select public.hr_xero_details_store(jsonb_build_array(jsonb_build_object('id', 'ZE1', 'details', (select x.details from hr.xero_employees x where x.xero_employee_id = 'ZE1') || d))) $$;
select hr.bank_store(pg_temp.zp(1), '{"accountName":"Zanna Emailson","bsb":"062000","accountNumber":"0098765432"}', null);
update hr.staff_profiles set tax_residency = 'resident', tax_free_threshold = 'yes', study_loan = 'no' where id = pg_temp.zp(1);
select pg_temp.keep('{"bank":{"count":1,"split":false,"bsb":"062000","number":"98765432"},"tax":{"residency":"resident","threshold":"yes","loan":"no","jobType":"full_time","scale":"REGULAR","tfn":"number"}}');
select is((select array[pg_temp.cmp('bank')->>'state', pg_temp.cmp('bank')->>'there', pg_temp.cmp('tax')->>'state', pg_temp.cmp('tfn')->>'there']), array['same', 'Account ending 432', 'same', 'In Xero'], 'the same account and tax answers on both sides');
select is((select details::text like '%98765432%' or details::text like '%062000%' from hr.xero_employees where xero_employee_id = 'ZE1'), false, 'the account in Xero is kept as its last 3 digits only');
select pg_temp.keep('{"bank":{"count":1,"split":false,"bsb":"062000","number":"11111432"},"tax":{"residency":"resident","threshold":"no","loan":"no","jobType":"full_time","scale":"REGULAR","tfn":""}}');
select is((select array[pg_temp.cmp('bank')->>'state', pg_temp.cmp('bank')->>'send', pg_temp.cmp('tax')->>'state', (pg_temp.cmp('bank')->>'note') <> '']::text[]), array['different', 'true', 'different', 'true'], 'another account with the same last digits is still another account');
select pg_temp.keep('{"bank":{"count":2,"split":true},"tax":{"residency":"whm","threshold":"no","loan":"no","jobType":"full_time","scale":"WORKINGHOLIDAYMAKER","tfn":"number"}}');
select is((select array[pg_temp.cmp('bank')->>'state', pg_temp.cmp('bank')->>'send', pg_temp.cmp('tax')->>'state', pg_temp.cmp('tax')->>'send']), array['payroll', 'false', 'payroll', 'false'], 'several accounts and working holiday tax are left to payroll');
select is((select count(*) from hr.xero_person_json(pg_temp.zp(1)) p where (p->'details'->'bank')::text like '%98765432%' or p::text like '%062000%'), 0::bigint, 'the person on the screen never carries a full number');
select throws_ok($$select public.hr_xero_fill(jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'fields', array['bank'])))$$, null, null, 'bank details are never taken from Xero');
-- a tax file number: a send, a refusal and a retry; only that it was given is kept
select pg_temp.keep('{"bank":{"count":0,"split":false},"tax":{"residency":"resident","threshold":"yes","loan":"no","jobType":"full_time","scale":"REGULAR","tfn":""}}');
select is((public.hr_xero_update_claim(pg_temp.zp(1), 'ZORG-A', array['tfn'], 'b0000000-0000-0000-0000-000000000001')) ? 'bank', false, 'the bank account is handed out only when it is sent');
select lives_ok($$select public.hr_xero_update_failed(pg_temp.zp(1), 'ZORG-A', array['tfn'], 'Xero did not accept the change. TFN 123 456 782 (123456782) from 2026-12-28 is not valid', 'b0000000-0000-0000-0000-000000000001')$$, 'Xero refused the number');
select is((hr.xero_person_json(pg_temp.zp(1)))->'pending'->'fields', '["tfn"]'::jsonb, 'it stays on the list until it is typed again');
select matches((select reason from hr.xero_pending_updates where profile_id = pg_temp.zp(1)), '2026-12-28 is not valid$', 'dates in a reason stay');
select is((public.hr_xero_update_claim(pg_temp.zp(1), 'ZORG-A', array['tfn', 'bank'], 'b0000000-0000-0000-0000-000000000001'))->'bank'->>'accountNumber', '0098765432', 'the retry gets the bank account');
select lives_ok($$select public.hr_xero_update_finish(pg_temp.zp(1), array['tfn', 'bank'], (select details from hr.xero_employees where xero_employee_id = 'ZE1') || '{"bank":{"count":1,"split":false,"bsb":"062000","number":"98765432"}}', 'b0000000-0000-0000-0000-000000000001', true)$$, 'Xero took it');
select is((select array[h->'tax'->>'tfnGivenBy', (h->'tax'->>'tfnGivenAt' <> '')::text, pg_temp.cmp('tfn')->>'here', pg_temp.cmp('tfn')->>'state', pg_temp.cmp('bank')->>'state'] from hr.xero_here(pg_temp.zp(1)) h), array['ZX Admin', 'true', 'Given to Xero', 'same', 'same'], 'who gave it and when is kept');
select is((select detail::text from hr.staff_audit where profile_id = pg_temp.zp(1) and action = 'xero_tfn_given'), '{}', 'the log says only that it was given');
create function pg_temp.holding(p_pattern text) returns text language sql as $$ select string_agg(q.tbl, ',' order by q.tbl) from (select format('%I.%I', b.table_schema, b.table_name) tbl from information_schema.tables b where b.table_type = 'BASE TABLE' and b.table_schema in ('hr', 'public')) q
  where (xpath('/row/n/text()', query_to_xml(format('select count(*) n from %s z where z::text ~ %L', q.tbl, p_pattern), false, true, '')))[1]::text <> '0' $$;
select matches(pg_temp.holding('Zanna'), 'hr.staff_profiles', 'the search below looks into every table');
select is(pg_temp.holding('123[ .-]?456[ .-]?782'), null, 'after a send, a refusal and a retry no table of Skyline holds the number: no column, log, retry record or claim row');
select is((select count(*) from information_schema.columns where table_schema = 'hr' and (column_name ilike '%tfn%' or column_name ilike '%tax_file%')), 0::bigint, 'and there is no column for one');
-- only HR admins
select is((select count(*) from (values ('anon'), ('authenticated'), ('service_role')) r(n), unnest(array['select', 'insert', 'update', 'delete']) p where has_table_privilege(r.n, 'hr.employee_tax', p)), 0::bigint, 'nobody reads the tax table itself');
select is(has_function_privilege('anon', 'public.hr_admin_tax_save(uuid, jsonb)', 'execute'), false, 'nobody without a sign-in saves tax answers');
select is((select count(*) from pg_proc p where p.pronamespace = 'hr'::regnamespace and p.proname in ('bank_masked', 'tax_problems', 'tax_store', 'tfn_given', 'xero_bank_full', 'xero_tax_here', 'xero_details_keep') and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))), 0::bigint, 'the inner steps are for the functions themselves');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_admin_tax_save(pg_temp.zp(1), '{}')$$, '42501', null, 'somebody who is not an Admin saves no tax answers');
select is((select count(*) from hr.staff_profiles where tax_residency <> ''), 0::bigint, '...and reads none');
select throws_ok($$select public.hr_admin_emp_bank_get(pg_temp.zp(1))$$, '42501', null, '...nor a bank account');
select pg_temp.su();
delete from hr.employee_bank where profile_id = pg_temp.zp(1); delete from hr.employee_tax where profile_id = pg_temp.zp(1); delete from hr.xero_pending_updates where profile_id = pg_temp.zp(1);
update hr.staff_profiles set tax_residency = '', tax_free_threshold = '', study_loan = '' where id = pg_temp.zp(1); update hr.xero_employees set details = (select v::jsonb from t where k = 'ze1') where xero_employee_id = 'ZE1';
update hr.staff_profiles set date_of_birth = null, address_street = '' where id = pg_temp.zp(8); delete from hr.employee_pay where profile_id = pg_temp.zp(8);

-- a match by hand to somebody else asks first
insert into hr.xero_employees(xero_employee_id, first_name, last_name, email, status) values ('ZSAMPLE', 'Odette', 'Garrison', 'odette@example.test', 'ACTIVE');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_xero_map(pg_temp.zp(4), 'ZSAMPLE')$$, 'The name and the email are both different. Skyline: Zmihir Amin (zx.mihir2@example.test). Xero: Odette Garrison (odette@example.test). Confirm that this is the same person.', 'another name and email needs a confirmation, with both shown');
select lives_ok($$select public.hr_xero_map(pg_temp.zp(4), 'ZSAMPLE', true)$$, '...and is matched once confirmed');
select lives_ok($$select public.hr_xero_map(pg_temp.zp(4), null)$$, '...and can be undone');
select pg_temp.su();
delete from hr.xero_employees where xero_employee_id = 'ZSAMPLE';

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
select pg_temp.su();
select is((public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->>'error' is not null, true, 'an open period is not sent');
select is((select array[s->>'state', s->>'ordinary'] from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('zp'))->'staff') s where s->>'profileId' = pg_temp.zp(1)::text), array['ready', '8.00'], '...and its hours can be checked already');
select pg_temp.su();
insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by, hours) select pg_temp.v('zp'), pg_temp.zp(n), 'approved', 'b0000000-0000-0000-0000-000000000001', case n when 1 then 11 end from unnest(array[1, 5, 6]) n;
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
select is((select s->>'reason' from pg_temp.xh(2) s), 'Their hours need a look first', 'hours that need a look are not sent');
select is((select array[s->>'state', s->>'reason'] from pg_temp.xh(5) s), array['blocked', 'Not matched to a Xero employee. Missing: Date of birth, Home address in Australia, Start date, Job title, Bank account name, BSB, Bank account number, Resident for tax, Tax-free threshold, Study or training loan, Tax file number, or why there is none'], 'salaried staff are matched too, for their leave');
select is((select s->>'state' from pg_temp.xh(6) s), 'outside', 'a subcontractor is not paid through Xero');
select is((select s->'time'->>'reason' from pg_temp.xh(5) s), 'Paid by salary, no timesheet needed', 'salaried staff get no timesheet');
select pg_temp.su();
insert into hr.xero_employees(xero_employee_id, first_name, last_name, status, payroll_calendar_id, details) values ('ZE55', 'Zsal', 'Salaried', 'ACTIVE', 'CAL', '{"ordinaryRateId":"R-ORD"}');
insert into hr.xero_employee_links(profile_id, xero_employee_id) values (pg_temp.zp(5), 'ZE55');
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
insert into t select 'xt2', (public.hr_xero_timesheets_done(pg_temp.v('zp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'status', 'approved', 'timesheetId', 'TS1'), jsonb_build_object('profileId', pg_temp.zp(2), 'status', 'failed', 'error', 'Xero says no')), 'b0000000-0000-0000-0000-000000000001'))::text;
select is((select status from hr.pay_periods where id = pg_temp.v('zp')), 'locked', 'a failed timesheet does not make the period final');
select is((select array[status, tenant_name] from hr.xero_pushes where period_id = pg_temp.v('zp')), array['partial', 'ZORG-A Pty Ltd'], 'the sending is kept with its organisation');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select array[(select s->>'state' from pg_temp.xh(1) s), (select s->>'state' from pg_temp.xh(2) s), (select s->>'reason' from pg_temp.xh(2) s)]), array['done', 'failed', 'Xero says no'], 'each person has their own result');
select throws_ok($$select public.hr_admin_xero_export(pg_temp.v('zp'))$$, 'Some timesheets of this period are already in Xero. Send the rest to Xero instead of exporting a CSV, so nobody is paid twice.', 'no CSV once part of it is in Xero');
select throws_ok($$select public.hr_admin_period_set_status(pg_temp.v('zp'), 'open')$$, 'Timesheets of this period are already in Xero. Delete them in Xero, open HR › Payroll so Skyline sees it, then unlock.', 'no unlocking either');
select pg_temp.su();
insert into t select 'xt3', (public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->>'take';
select is((select jsonb_agg(s->>'profileId') from t, jsonb_array_elements(v::jsonb) s where k = 'xt3'), jsonb_build_array(pg_temp.zp(2)), 'only the failed one is sent again');
select is((select v::jsonb->0->>'attempt' from t where k = 'xt3'), '1', '...as a new request, so Xero looks at it again');
select lives_ok($$select public.hr_xero_timesheets_done(pg_temp.v('zp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(2), 'status', 'approved', 'timesheetId', 'TS2')), 'b0000000-0000-0000-0000-000000000001')$$, 'the retry works');
select is((select status from hr.pay_periods where id = pg_temp.v('zp')), 'locked', 'with everybody in Xero the period waits, locked, for its pay run');
select lives_ok($$select public.hr_xero_pay_run_seen(pg_temp.v('zp'), 'ZORG-A', 'ZPR', 'POSTED', current_date, now(), 'b0000000-0000-0000-0000-000000000001')$$, 'payroll made and posted the pay run in Xero');
select is((select array[p.status, x.via, x.tenant_name] from hr.pay_periods p join hr.xero_exports x on x.period_id = p.id where p.id = pg_temp.v('zp')), array['exported', 'xero', 'ZORG-A Pty Ltd'], 'a posted pay run finishes the period, and the CSV can still be downloaded');
-- what Xero already has is never sent again, and a demo company leaves the period open for the real one
delete from hr.xero_pay_runs where period_id = pg_temp.v('zp'); delete from hr.xero_exports where period_id = pg_temp.v('zp'); delete from hr.xero_timesheets where period_id = pg_temp.v('zp'); update hr.pay_periods set status = 'locked', exported_at = null where id = pg_temp.v('zp');
select lives_ok($$select public.hr_xero_timesheets_seen(pg_temp.v('zp'), 'ZORG-A', '[{"xeroEmployeeId":"ZE1","timesheetId":"HAND","status":"DRAFT","hours":11},{"xeroEmployeeId":"ZE2","timesheetId":"HAND2","status":"DRAFT","hours":3}]')$$, 'timesheets typed in Xero are seen');
select is((select array_agg(s->>'state' order by s->>'name') from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('zp'))->'staff') s where s->>'payBasis' = 'hourly' and s->>'state' <> 'outside'), array['ready', 'check'], 'a draft with the same hours is only approved, other hours need a look');
select is((select jsonb_agg(x->>'timesheetId') from jsonb_array_elements((public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->'take') x), '["HAND"]', 'the draft that is there is approved, and nothing is made a second time');
update hr.xero_timesheets set updated_at = now() - interval '5 minutes' where period_id = pg_temp.v('zp');
select lives_ok($$select public.hr_xero_timesheets_seen(pg_temp.v('zp'), 'ZORG-A', '[]')$$, 'they were deleted in Xero');
select is(jsonb_array_length((public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null))->'take'), 2, '...so they can be sent');
update hr.xero_link set is_demo = true where id; update hr.xero_timesheets set is_demo = true where period_id = pg_temp.v('zp');
select is((public.hr_xero_timesheets_done(pg_temp.v('zp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.zp(1), 'status', 'approved', 'timesheetId', 'D1'), jsonb_build_object('profileId', pg_temp.zp(2), 'status', 'approved', 'timesheetId', 'D2')), 'b0000000-0000-0000-0000-000000000001'))->'hours'->>'left', '0', 'a demo company takes them too');
select lives_ok($$select public.hr_xero_pay_run_seen(pg_temp.v('zp'), 'ZORG-A', 'ZPD', 'POSTED', current_date, now(), 'b0000000-0000-0000-0000-000000000001')$$, 'a pay run posted in the demo company');
select is((select status from hr.pay_periods where id = pg_temp.v('zp')), 'locked', '...never finishes the period: it can still go to the real organisation');
select is(hr.xero_hours_json(pg_temp.v('zp'))->'block'->>0, 'The pay run of this period is posted in Xero.', '...but nothing more goes to the demo company');
delete from hr.xero_pay_runs where period_id = pg_temp.v('zp');

-- hours seen or sent under a match that was removed since
delete from hr.xero_timesheets where period_id = pg_temp.v('zp'); update hr.xero_link set is_demo = false where id;
insert into hr.xero_timesheets(period_id, profile_id, tenant_id, xero_employee_id, status, hours) values (pg_temp.v('zp'), pg_temp.zp(1), 'ZORG-A', 'ZOLD', 'in_xero', 48);
select is((select array[s->>'state', s->>'reason'] from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('zp'))->'staff') s where s->>'profileId' = pg_temp.zp(1)::text), array['ready', null], 'hours seen for the old match are not shown as this person''s');
select is(hr.xero_period_sent(pg_temp.v('zp')), 0, '...and do not keep the period locked');
update hr.xero_timesheets set status = 'sent' where period_id = pg_temp.v('zp');
select is((select s->>'state' from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('zp'))->'staff') s where s->>'profileId' = pg_temp.zp(1)::text), 'check', 'what we sent for the old match needs a look, so nobody is paid twice');
select is(hr.xero_period_sent(pg_temp.v('zp')), 1, '...and keeps the period locked');
select lives_ok($$select public.hr_xero_timesheets_seen(pg_temp.v('zp'), 'ZORG-A', '[{"xeroEmployeeId":"ZE1","timesheetId":"N1","status":"DRAFT","hours":11},{"xeroEmployeeId":"ZOLD","timesheetId":"O1","status":"DRAFT","hours":48}]')$$, 'both timesheets are in Xero');
select is((select xero_employee_id || ' ' || status from hr.xero_timesheets where period_id = pg_temp.v('zp') and profile_id = pg_temp.zp(1)), 'ZOLD sent', '...and ours is not forgotten');
delete from hr.xero_timesheets where period_id = pg_temp.v('zp'); update hr.xero_link set is_demo = true where id;

-- PAYROLL-ONE-PLACE stage 2: one Payroll page. Approve, lock and send in one click; leave, public holidays, a calendar per pay schedule, the demo tick
update hr.xero_link set is_demo = false where id;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('b0000000-0000-0000-0000-000000000003', 'zx.admin2@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values ('zx-test-admin2', 'ZX Admin Two', 'zx.admin2@example.test', 'Admin', 'Active', 'b0000000-0000-0000-0000-000000000003', false);
create function pg_temp.q(n integer) returns uuid language sql immutable as $$ select ('c3000000-0000-0000-0000-00000000000' || n)::uuid $$;
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, first_name, last_name, email, status, auth_user_id) values (pg_temp.q(1), 'Zadmin', 'Own', 'q1@example.test', 'active', 'b0000000-0000-0000-0000-000000000001'), (pg_temp.q(2), 'Zhana', 'Hourly', 'q2@example.test', 'active', null),
  (pg_temp.q(3), 'Zjon', 'Salary', 'q3@example.test', 'active', null), (pg_temp.q(4), 'Zkim', 'Outside', 'q4@example.test', 'active', null), (pg_temp.q(5), 'Zlou', 'Away', 'q5@example.test', 'active', null);
alter table hr.staff_profiles enable trigger staff_status_guard;
insert into hr.employment(profile_id, job_title, employment_type, joining_date) select pg_temp.q(n), 'Trainer', 'full_time', '2026-01-05' from generate_series(1, 5) n on conflict (profile_id) do update set joining_date = excluded.joining_date, employment_type = excluded.employment_type;
insert into hr.employee_payroll(profile_id, in_xero) values (pg_temp.q(4), false) on conflict (profile_id) do update set in_xero = false;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'qs', (public.hr_admin_schedule_save(null, '{"name":"ZZ Payroll page","frequency":"fortnightly","anchorDate":"2026-01-05","payDateOffsetDays":3}'))->>'id';
select pg_temp.su();
insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) select pg_temp.q(n), pg_temp.v('qs'), case n when 3 then 'salary' else 'hourly' end, 40, 40 from generate_series(1, 5) n on conflict (profile_id) do update set pay_schedule_id = excluded.pay_schedule_id, pay_basis = excluded.pay_basis, ordinary_hours_week = excluded.ordinary_hours_week;
insert into t select 'qp', id from hr.pay_periods where schedule_id = pg_temp.v('qs') and end_date < hr.local_date(now()) - 30 order by start_date desc limit 1;
insert into t select 'q0', start_date from hr.pay_periods where id = pg_temp.v('qp');
insert into t select 'qn', id from hr.pay_periods where schedule_id = pg_temp.v('qs') and start_date = pg_temp.d('q0') + 14;
-- this fortnight has one public holiday, on its second Monday, whatever the calendar says
delete from hr.optional_holiday_requests where true; delete from hr.public_holidays where holiday_date between pg_temp.d('q0') and pg_temp.d('q0') + 27;
insert into hr.public_holidays(holiday_date, name, state, status) values (pg_temp.d('q0') + 7, 'ZZ Holiday', 'VIC', 'confirmed');
select pg_temp.shift(pg_temp.q(n), pg_temp.d('q0') + d, '08:00', '16:00') from unnest(array[1, 2, 4]) n, unnest(array[0, 1, 2, 3, 4, 8, 9, 10, 11]) d;
select pg_temp.shift(pg_temp.q(3), pg_temp.d('q0') + d, '08:00', '16:00') from unnest(array[0, 1, 2, 3, 4, 8, 9]) d; select pg_temp.shift(pg_temp.q(5), pg_temp.d('q0') + d, '08:00', '16:00') from unnest(array[0, 1, 2, 3, 4, 8]) d;
-- Zjon: annual leave from the last two days into the next fortnight; Zlou: unpaid on the ninth day, personal on the two after it
insert into hr.leave_requests(id, profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, created_by) select x.id::uuid, pg_temp.q(x.n), t.id, pg_temp.d('q0') + x.a, pg_temp.d('q0') + x.b, 'hours', x.h, x.h, 'approved', 'b0000000-0000-0000-0000-000000000001'
  from (values ('d1000000-0000-0000-0000-000000000001', 3, 'annual', 10, 14, 24), ('d1000000-0000-0000-0000-000000000002', 5, 'unpaid', 9, 9, 8), ('d1000000-0000-0000-0000-000000000003', 5, 'personal', 10, 11, 16)) x(id, n, code, a, b, h) join hr.leave_types t on t.code = x.code;
insert into hr.xero_employees(xero_employee_id, first_name, last_name, email, status, payroll_calendar_id, details) select 'QE' || n, 'Q', n::text, 'q' || n || '@x.test', 'ACTIVE', 'QCAL', '{"ordinaryRateId":"R-ORD"}' from unnest(array[1, 2, 3, 5]) n;
insert into hr.xero_employee_links(profile_id, xero_employee_id) select pg_temp.q(n), 'QE' || n from unnest(array[1, 2, 3, 5]) n;
update hr.xero_link set calendars = calendars || jsonb_build_array(jsonb_build_object('id', 'QCAL', 'name', 'Page fortnight', 'type', 'FORTNIGHTLY', 'startDate', pg_temp.d('q0')::text)), leave_types = '[{"id":"LT-A","name":"Annual leave","isPaid":true,"units":"Hours"},{"id":"LT-P","name":"Personal/Carer''s Leave","isPaid":true,"units":"Hours"},{"id":"LT-D","name":"Days off","isPaid":true,"units":"Days"}]',
  rates = rates || '[{"id":"R-PH","name":"Public holiday"}]' where id;
update hr.leave_types set xero_leave_type_id = null where true;
insert into t select 'qc', id from hr.pay_periods where schedule_id = pg_temp.v('qs') and end_date >= hr.local_date(now()) order by start_date limit 1;
create function pg_temp.qh(n integer, p_by text default 'b0000000-0000-0000-0000-000000000001') returns jsonb language sql stable as $$ select s from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('qp'), p_by::uuid)->'staff') s where s->>'profileId' = pg_temp.q(n)::text $$;

select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((select q->'fits' from jsonb_array_elements(public.hr_xero_state()->'schedules') q where q->>'id' = pg_temp.v('qs')::text) ? 'QCAL', true, 'the calendar with the same dates is suggested');
select throws_ok($$select public.hr_xero_settings_save(jsonb_build_object('scheduleId', pg_temp.v('qs'), 'scheduleCalendarId', 'NOPE'))$$, 'Pick a payroll calendar from the list read from Xero.', 'only a calendar Xero has');
select lives_ok($$select public.hr_xero_settings_save(jsonb_build_object('scheduleId', pg_temp.v('qs'), 'scheduleCalendarId', 'QCAL'))$$, 'a pay schedule has its own calendar');
select throws_ok($$select public.hr_xero_settings_save('{"holidayRateId":"NOPE"}')$$, 'Pick a pay item from the list read from Xero.', 'only a pay item Xero has');
select pg_temp.su();
select is(array[hr.xero_calendar_of(pg_temp.v('qs')), hr.xero_calendar_of(pg_temp.v('zfn')), hr.xero_here(pg_temp.q(2))->>'calendarId'], array['QCAL', (select payroll_calendar_id from hr.xero_link where id), 'QCAL'], 'the other schedules keep the one chosen before, and a person is put on the calendar of their schedule');

-- what is shown for each person, before anything is approved
select is((select array[s->>'state', s->>'ordinary', s->>'overtime', s->>'holiday', s->>'leaveHours'] from pg_temp.qh(2) s), array['ready', '72.00', '0', '8.00', '0'], 'hourly: hours and the paid public holiday');
select is((select s->>'state' || ', ' || (s->>'reason') from pg_temp.qh(1) s), 'waiting, Your own hours wait for another Admin', 'nobody approves their own hours');
select is((select s->>'state' from pg_temp.qh(1, 'b0000000-0000-0000-0000-000000000003') s), 'ready', '...and for another Admin they are ready');
select is((select array[s->>'state', s->'time'->>'state', s->'leave'->0->>'hours', s->'leave'->0->>'allHours'] from pg_temp.qh(3) s), array['blocked', 'none', '16.00', '24.00'], 'salary: no timesheet, and paid leave without a match stops the person');
select is((select s->>'reason' || '/' || (s->>'fix') from pg_temp.qh(3) s), 'Annual leave is not matched to a Xero leave type. Match it in Payroll setup/setup', '...with the reason and where it is put right');
select is((select s->>'state' || ', ' || (s->>'reason') from pg_temp.qh(4) s), 'outside, Not paid through Xero', 'somebody not paid through Xero is shown as that');
select is((select jsonb_agg(o->>'item' || ' ' || (o->>'hours') || ' ' || (o->>'reason') order by o->>'item') from jsonb_array_elements(pg_temp.qh(4)->'notSent') o), '["Ordinary 72.00 Not paid through Xero", "Public Holiday 8.00 Not paid through Xero"]', '...with every line that is not sent');
update hr.leave_types set xero_leave_type_id = case code when 'annual' then 'LT-A' when 'personal' then 'LT-D' end where code in ('annual', 'personal');
select is((select s->>'state' || ', ' || (s->>'reason') from pg_temp.qh(5) s), 'blocked, Personal / carer''s leave is counted in days in Xero, and Skyline sends hours. Change it to hours in Xero', 'a leave type counted in days cannot take our hours');
update hr.leave_types set xero_leave_type_id = 'LT-P' where code = 'personal';
select is((select s->>'state' || ' ' || (s->>'ordinary') || ' ' || (s->>'leaveHours') || ' ' || (s->>'unpaidLeaveHours') from pg_temp.qh(5) s), 'ready 48.00 16.00 8.00', 'leave is never among the timesheet hours');
select is((select jsonb_agg(o->>'item' || ': ' || (o->>'reason')) from jsonb_array_elements(pg_temp.qh(5)->'notSent') o), '["Unpaid leave: Unpaid leave: nothing is paid for it"]', 'unpaid leave without a match is shown as not sent, and stops nobody');
select is(hr.xero_leave_periods('d1000000-0000-0000-0000-000000000001', pg_temp.v('qp')), jsonb_build_array(jsonb_build_object('from', pg_temp.d('q0'), 'to', pg_temp.d('q0') + 13, 'hours', 16.00), jsonb_build_object('from', pg_temp.d('q0') + 14, 'to', pg_temp.d('q0') + 27, 'hours', 8.00)), 'leave over two pay periods has the hours of each');
update hr.xero_employees set details = details || '{"bank":{"count":0}}' where xero_employee_id = 'QE2';
select is((select s->>'state' || ', ' || (s->>'fix') || ', ' || (s->>'reason' like 'Not ready to be paid: %')::text from pg_temp.qh(2) s), 'blocked, payroll, true', 'somebody who is not ready to be paid is stopped, with what is missing');
update hr.xero_employees set details = details - 'bank' where xero_employee_id = 'QE2';

-- approve and lock
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_payroll_start(pg_temp.v('qp'))$$, '42501', null, 'only HR Admins approve and send');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_payroll_start(pg_temp.v('qc'))$$, '22023', null, 'not before the period has ended');
select pg_temp.su();
select is((public.hr_xero_timesheets_claim(pg_temp.v('qp'), null, 'ZORG-A', null))->>'error', 'The hours of this period are not approved and locked yet.', 'nothing is sent before the approval');
insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by, note) values (pg_temp.v('qp'), pg_temp.q(2), 'rejected', 'b0000000-0000-0000-0000-000000000003', 'Wrong day');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_payroll_start(pg_temp.v('qp'))$$, 'Look at these hours first: Zhana Hourly.', 'hours that need a look stop it');
select is((public.hr_xero_hours(pg_temp.v('qp')))->>'wait', 'Zhana Hourly needs a look in step 1 first.', '...and the page says so');
select pg_temp.su();
select is((select status || ' ' || (select count(*) from hr.timesheet_approvals where period_id = p.id and status = 'approved') from hr.pay_periods p where id = pg_temp.v('qp')), 'open 0', '...and nothing was approved');
delete from hr.timesheet_approvals where period_id = pg_temp.v('qp');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'qa', (public.hr_payroll_start(pg_temp.v('qp')))::text;
select is((select v::jsonb from t where k = 'qa'), '{"approved": 4, "waiting": ["Zadmin Own"]}', 'one click approves everybody but the Admin''s own hours');
select pg_temp.su();
select is((select status || ' ' || (select count(*) from hr.timesheet_approvals where period_id = p.id and profile_id = pg_temp.q(1)) from hr.pay_periods p where id = pg_temp.v('qp')), 'locked 0', 'the period is locked and the own hours are not approved');
select is((select count(*) from hr.timesheet_log where period_id = pg_temp.v('qp') and action = 'locked'), 1::bigint, 'the locking is in the history once');

-- one send per person and period, leave once
insert into t select 'q1', (public.hr_xero_timesheets_claim(pg_temp.v('qp'), null, 'ZORG-A', 'b0000000-0000-0000-0000-000000000001'))::text;
select is((select jsonb_agg(x->>'name' || ' ' || (x->>'send') || ' ' || jsonb_array_length(x->'leave') order by x->>'name') from t, jsonb_array_elements(v::jsonb->'take') x where k = 'q1'), '["Zhana Hourly true 0", "Zjon Salary false 1", "Zlou Away true 1"]', 'timesheets for the hourly, leave for both, nothing for the own hours or the outsider');
select is((select jsonb_agg(y->>'type' order by y->>'type') from t, jsonb_array_elements(v::jsonb->'take') x, jsonb_array_elements(x->'leave') y where k = 'q1'), '["Annual leave", "Personal/Carer''s Leave"]', 'leave is sent under the name of the matched Xero type, never our own');
select is(jsonb_array_length((public.hr_xero_timesheets_claim(pg_temp.v('qp'), null, 'ZORG-A', null))->'take'), 0, 'a second click takes nobody');
select is((select array[count(*), count(distinct request_id)] from hr.xero_leave_sent where request_id::text like 'd1000000-%'), array[2::bigint, 2::bigint], 'one row for each leave');
select lives_ok($$select public.hr_xero_timesheets_done(pg_temp.v('qp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.q(2), 'status', 'approved', 'timesheetId', 'Q-T2'), jsonb_build_object('profileId', pg_temp.q(3), 'requestId', 'd1000000-0000-0000-0000-000000000001', 'status', 'approved', 'applicationId', 'Q-L1'),
  jsonb_build_object('profileId', pg_temp.q(5), 'status', 'sent', 'timesheetId', 'Q-T5', 'error', 'It is a draft in Xero, not approved yet.'), jsonb_build_object('profileId', pg_temp.q(5), 'requestId', 'd1000000-0000-0000-0000-000000000003', 'status', 'failed', 'error', 'Xero says no')), 'b0000000-0000-0000-0000-000000000001')$$, 'what Xero answered is kept');
select is((select jsonb_agg(n || ' ' || (pg_temp.qh(n)->>'state') || ' ' || (pg_temp.qh(n)->'time'->>'state') order by n) from unnest(array[1, 2, 3, 5]) n), '["1 waiting ready", "2 done approved", "3 done none", "5 failed failed"]', 'each person has their own state; a draft that was not approved is not called approved');
select is((select status from hr.pay_periods where id = pg_temp.v('qp')), 'locked', 'the period waits for the others');
insert into t select 'q2', (public.hr_xero_timesheets_claim(pg_temp.v('qp'), null, 'ZORG-A', null))->>'take';
select is((select jsonb_agg(array[x->>'name', x->>'timesheetId', x->'leave'->0->>'attempt']) from t, jsonb_array_elements(v::jsonb) x where k = 'q2'), '[["Zlou Away", "Q-T5", "1"]]', 'the retry approves the draft that is there, and tries only the failed leave again');
update hr.xero_timesheets set updated_at = now() - interval '5 minutes' where period_id = pg_temp.v('qp'); update hr.xero_leave_sent set updated_at = now() - interval '5 minutes' where true;
-- an answer that was lost: the leave is found in Xero by who, what and when
create function pg_temp.la(p_id text, p_emp text, p_type text, a integer, b integer, h numeric, p_status text default 'SCHEDULED') returns jsonb language sql stable as $$ select jsonb_build_object('applicationId', p_id, 'xeroEmployeeId', p_emp, 'leaveTypeId', p_type, 'from', pg_temp.d('q0') + a, 'to', pg_temp.d('q0') + b, 'hours', h, 'status', p_status) $$;
select lives_ok($$select public.hr_xero_leave_seen(pg_temp.v('qp'), 'ZORG-A', jsonb_build_array(pg_temp.la('Q-L1', 'QE3', 'LT-A', 10, 14, 24), pg_temp.la('Q-L3', 'QE5', 'LT-P', 10, 11, 16)))$$, 'the leave in Xero is read');
select is((select array_agg(status || ' ' || application_id order by request_id) from hr.xero_leave_sent where request_id::text like 'd1000000-%'), array['sent Q-L1', 'sent Q-L3'], '...so the lost one is known and not sent twice');
select lives_ok($$select public.hr_xero_leave_seen(pg_temp.v('qp'), 'ZORG-A', jsonb_build_array(pg_temp.la('Q-L1', 'QE3', 'LT-A', 10, 14, 30), pg_temp.la('Q-L3', 'QE5', 'LT-P', 10, 11, 16, 'REQUESTED')))$$, 'other hours, and a leave that waits there');
select is((select array[pg_temp.qh(3)->>'state', pg_temp.qh(3)->>'reason']), array['check', 'Annual leave: Xero has 30 hours, Skyline has 24. Delete it in Xero to send the hours of Skyline'], 'different hours stop and show both');
select is((select error from hr.xero_leave_sent where application_id = 'Q-L3'), 'It waits for approval in Xero. Approve it there', 'leave that is not approved there is not called sent');
select lives_ok($$select public.hr_xero_leave_seen(pg_temp.v('qp'), 'ZORG-A', jsonb_build_array(pg_temp.la('Q-L1', 'QE3', 'LT-A', 10, 14, 24), pg_temp.la('Q-L3', 'QE5', 'LT-P', 10, 11, 16)))$$, 'put right in Xero');
-- cancelled after it was sent
update hr.leave_requests set status = 'cancelled' where id = 'd1000000-0000-0000-0000-000000000001';
select is((select jsonb_agg((x->>'name') || ' ' || (x->>'type') || ' ' || (x->>'hours')) from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('qp'))->'remove') x), '["Zjon Salary Annual leave 24.00"]', 'cancelled leave says exactly what to delete in Xero');
update hr.xero_leave_sent set updated_at = now() - interval '5 minutes' where true;
select lives_ok($$select public.hr_xero_leave_seen(pg_temp.v('qp'), 'ZORG-A', jsonb_build_array(pg_temp.la('Q-L3', 'QE5', 'LT-P', 10, 11, 16)))$$, 'it was deleted there');
select is(hr.xero_hours_json(pg_temp.v('qp'))->'remove', '[]'::jsonb, '...so nothing is left to delete');
delete from hr.xero_leave_sent where request_id = 'd1000000-0000-0000-0000-000000000003';
select lives_ok($$select public.hr_xero_leave_seen(pg_temp.v('qp'), 'ZORG-A', jsonb_build_array(pg_temp.la('BY-HAND', 'QE5', 'LT-P', 10, 11, 16)))$$, 'leave payroll typed in Xero');
select is((select pg_temp.qh(5)->'leave'->1->>'state'), 'sent', '...is not sent a second time');
-- HR-CASUAL-LEAVE-2 (owner 2026-12-30): compassionate and community service leave of casual staff goes to Xero under the unpaid leave type.
-- The same fortnight for four people: Una casual, Ugo full time, Uma part time, Uri full time and casual from the second Monday
create function pg_temp.u(n integer) returns uuid language sql immutable as $$ select ('c7000000-0000-0000-0000-00000000000' || n)::uuid $$;
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, first_name, last_name, email, status) select pg_temp.u(n::integer), f, 'Unpaidcase', 'u' || n || '@example.test', 'active' from unnest(array['Una', 'Ugo', 'Uma', 'Uri']) with ordinality x(f, n);
alter table hr.staff_profiles enable trigger staff_status_guard;
insert into hr.employment(profile_id, job_title, employment_type, joining_date) select pg_temp.u(n), 'Trainer', case n when 1 then 'casual' when 3 then 'part_time' else 'full_time' end, '2026-01-05' from generate_series(1, 4) n on conflict (profile_id) do update set employment_type = excluded.employment_type, joining_date = excluded.joining_date;
insert into hr.employment_type_history(profile_id, from_date, employment_type) values (pg_temp.u(4), pg_temp.d('q0') + 7, 'casual');
insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('c7100000-0000-0000-0000-000000000001', 'ZZ Unpaid', 'fortnightly', '2026-01-05');
insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) select pg_temp.u(n), 'c7100000-0000-0000-0000-000000000001', 'hourly', 40, 40 from generate_series(1, 4) n on conflict (profile_id) do update set pay_schedule_id = excluded.pay_schedule_id, pay_basis = excluded.pay_basis, ordinary_hours_week = excluded.ordinary_hours_week;
insert into hr.pay_periods(schedule_id, start_date, end_date, pay_date) values ('c7100000-0000-0000-0000-000000000001', pg_temp.d('q0'), pg_temp.d('q0') + 13, pg_temp.d('q0') + 16) on conflict do nothing;
insert into t select 'up', id from hr.pay_periods where schedule_id = 'c7100000-0000-0000-0000-000000000001' and start_date = pg_temp.d('q0');
insert into hr.xero_employees(xero_employee_id, first_name, last_name, email, status, payroll_calendar_id, details) select 'UE' || n, 'U', n::text, 'u' || n || '@x.test', 'ACTIVE', 'QCAL', '{"ordinaryRateId":"R-ORD"}' from generate_series(1, 4) n;
insert into hr.xero_employee_links(profile_id, xero_employee_id) select pg_temp.u(n), 'UE' || n from generate_series(1, 4) n;
select pg_temp.shift(pg_temp.u(n), pg_temp.d('q0') + d, '08:00', '16:00') from generate_series(1, 4) n, unnest(array[0, 3, 4, 8, 9, 10]) d;
insert into t select 'ul_all', leave_types::text from hr.xero_link where id;
update hr.xero_link set leave_types = leave_types || '[{"id":"LT-CO","name":"Compassionate paid","isPaid":true,"units":"Hours"},{"id":"LT-CS","name":"Jury duty paid","isPaid":true,"units":"Hours"},{"id":"LT-UN","name":"Other Unpaid Leave","isPaid":false,"units":"Hours"},{"id":"LT-UD","name":"Unpaid in days","isPaid":false,"units":"Days"}]' where id;
insert into t select 'ul_' || code, id::text from hr.leave_types where code in ('compassionate', 'community_service', 'unpaid');
create function pg_temp.uh(n integer) returns jsonb language sql stable as $$ select s from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('up'), 'b0000000-0000-0000-0000-000000000001')->'staff') s where s->>'profileId' = pg_temp.u(n)::text $$;
create function pg_temp.ul(n integer) returns text language sql stable as $$ select string_agg((y->>'type') || ' ' || (y->>'state') || ' ' || coalesce(y->>'xeroLeaveTypeId', '-') || ' ' || case when (y->>'isPaid')::boolean then 'paid' else 'unpaid' end, ', ' order by y->>'from') from jsonb_array_elements(pg_temp.uh(n)->'leave') y $$;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.hr_xero_settings_save('{"scheduleId":"c7100000-0000-0000-0000-000000000001","scheduleCalendarId":"QCAL"}')$$, 'the calendar of their schedule');
-- compassionate on the first Tuesday, jury duty on the Wednesday; Uri has the jury duty on the second Friday, as a casual
select is((select string_agg((public.hr_admin_leave_add(pg_temp.u(n), jsonb_build_object('leaveTypeId', pg_temp.v('ul_compassionate'), 'startDate', pg_temp.d('q0') + 1, 'unit', 'hours', 'quantity', 8))->>'status') || ' '
  || (public.hr_admin_leave_add(pg_temp.u(n), jsonb_build_object('leaveTypeId', pg_temp.v('ul_community_service'), 'startDate', pg_temp.d('q0') + case n when 4 then 11 else 2 end, 'unit', 'hours', 'quantity', 8))->>'status'), ', ') from generate_series(1, 4) n),
  'approved approved, approved approved, approved approved, approved approved', 'both types, for all four');
select public.hr_admin_leave_add(pg_temp.u(n), jsonb_build_object('leaveTypeId', pg_temp.v('ul_unpaid'), 'startDate', pg_temp.d('q0') + case n when 4 then 2 else 11 end, 'unit', 'hours', 'quantity', 8)) from generate_series(1, 4) n;
select pg_temp.su();
select is(pg_temp.ul(1), 'Compassionate leave not_sent - unpaid, Community service leave not_sent - unpaid, Unpaid leave not_sent - unpaid', 'without any match a casual is stopped by nothing: it is unpaid leave');
select is((select string_agg((o->>'item') || ': ' || (o->>'reason'), ', ' order by o->>'item') from jsonb_array_elements(pg_temp.uh(1)->'notSent') o where o->>'item' like 'Comp%'), 'Compassionate leave: Unpaid leave: nothing is paid for it', '...and named as not sent, under its own name');
select is(pg_temp.uh(2)->>'state' || ', ' || pg_temp.ul(2), 'blocked, Compassionate leave blocked - paid, Community service leave blocked - paid, Unpaid leave not_sent - unpaid', 'full time: paid leave without a match stops the person, as before');
-- only Unpaid leave is matched: that is enough for the casual
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.hr_xero_leave_map(pg_temp.v('ul_unpaid'), 'LT-UN')$$, 'Unpaid leave is matched');
select throws_ok($$select public.hr_xero_leave_map(pg_temp.v('ul_compassionate'), 'LT-UN')$$, 'This leave is paid. Choose a paid leave type in Xero, or add one there.', 'the paid type is still never matched to an unpaid one');
select is((select string_agg((q->>'code') || ' ' || (q->>'casualUnpaid'), ', ' order by q->>'code') from jsonb_array_elements(public.hr_xero_state()->'skylineLeaveTypes') q where (q->>'casualUnpaid')::boolean), 'community_service true, compassionate true', 'Payroll setup knows which types are unpaid for casual staff');
select pg_temp.su();
select is(pg_temp.uh(1)->>'state' || ', ' || pg_temp.ul(1), 'ready, Compassionate leave ready LT-UN unpaid, Community service leave ready LT-UN unpaid, Unpaid leave ready LT-UN unpaid', 'casual: ready under the unpaid type, with no extra match');
select is((select array[s->>'leaveHours', s->>'unpaidLeaveHours'] from pg_temp.uh(1) s), array['0', '24.00'], '...with 0 paid hours');
select is(pg_temp.uh(2)->>'state', 'blocked', 'full time still needs the paid types');
update hr.leave_types set xero_leave_type_id = 'LT-UD' where code = 'unpaid';
select matches(pg_temp.uh(1)->>'reason', '^Unpaid leave is counted in days in Xero', 'an unpaid type counted in days is named as what it is');
update hr.leave_types set xero_leave_type_id = case code when 'unpaid' then 'LT-UN' when 'compassionate' then 'LT-CO' else 'LT-CS' end where code in ('unpaid', 'compassionate', 'community_service');
select is(pg_temp.ul(1), 'Compassionate leave ready LT-UN unpaid, Community service leave ready LT-UN unpaid, Unpaid leave ready LT-UN unpaid', 'with the paid types matched too, a casual never goes to a paid one');
select is((select string_agg(pg_temp.ul(n), ' | ' order by n) from unnest(array[2, 3]) n), 'Compassionate leave ready LT-CO paid, Community service leave ready LT-CS paid, Unpaid leave ready LT-UN unpaid | Compassionate leave ready LT-CO paid, Community service leave ready LT-CS paid, Unpaid leave ready LT-UN unpaid', 'full time and part time: paid, under the paid types');
select is(pg_temp.ul(4), 'Compassionate leave ready LT-CO paid, Unpaid leave ready LT-UN unpaid, Community service leave ready LT-UN unpaid', 'a change of job type: each leave as on its own day');
-- a job type that changes in the middle of approved leave
update hr.leave_requests set end_date = end_date + 1 where profile_id = pg_temp.u(3) and leave_type_id = pg_temp.v('ul_community_service');
insert into hr.employment_type_history(profile_id, from_date, employment_type) values (pg_temp.u(3), pg_temp.d('q0') + 3, 'casual');
select is((select array[y->>'state', y->>'reason', pg_temp.uh(3)->>'fix'] from jsonb_array_elements(pg_temp.uh(3)->'leave') y where y->>'type' = 'Community service leave'), array['blocked', 'Their job type changed during this leave, so only a part of it is unpaid. Cancel it, and add the days before and after the change separately', null], 'leave that is only partly unpaid is not sent at all, with what to do');
insert into hr.xero_leave_sent(request_id, tenant_id, profile_id, is_demo, xero_employee_id, leave_type_id, application_id, status, start_date, end_date, hours) select r.id, 'ZORG-A', r.profile_id, false, 'UE3', 'LT-CS', 'U-9', 'sent', r.start_date, r.end_date, r.hours from hr.leave_requests r where r.profile_id = pg_temp.u(3) and r.leave_type_id = pg_temp.v('ul_community_service');
select is((select string_agg((y->>'state') || ' ' || (y->>'reason' like 'Their job type changed%'), '') from jsonb_array_elements(pg_temp.uh(3)->'leave') y where y->>'type' = 'Community service leave'), 'check true', '...and one that is in Xero already asks for a look');
delete from hr.xero_leave_sent where profile_id = pg_temp.u(3);
delete from hr.employment_type_history where profile_id = pg_temp.u(3) and from_date = pg_temp.d('q0') + 3; update hr.leave_requests set end_date = start_date where profile_id = pg_temp.u(3) and leave_type_id = pg_temp.v('ul_community_service');
-- what is handed to the Xero function
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_payroll_start(pg_temp.v('up')))->>'approved', '4', 'the hours are approved and locked');
select pg_temp.su();
insert into t select 'uc', (public.hr_xero_timesheets_claim(pg_temp.v('up'), null, 'ZORG-A', 'b0000000-0000-0000-0000-000000000001'))::text;
create function pg_temp.sends(n integer) returns text language sql stable as $$ select string_agg((y->>'leaveTypeId') || ' ' || (y->>'type') || ' ' || (y->>'isPaid') || ' ' || (y->'periods'->0->>'hours'), ', ' order by y->>'from') from t, jsonb_array_elements(v::jsonb->'take') x, jsonb_array_elements(x->'leave') y where k = 'uc' and x->>'profileId' = pg_temp.u(n)::text $$;
select is(pg_temp.sends(1), 'LT-UN Other Unpaid Leave false 8.00, LT-UN Other Unpaid Leave false 8.00, LT-UN Other Unpaid Leave false 8.00', 'casual: all of it goes as unpaid leave');
select is(pg_temp.sends(2), 'LT-CO Compassionate paid true 8.00, LT-CS Jury duty paid true 8.00, LT-UN Other Unpaid Leave false 8.00', 'full time: as paid leave');
select is(pg_temp.sends(3), pg_temp.sends(2), 'part time: the same');
select is(pg_temp.sends(4), 'LT-CO Compassionate paid true 8.00, LT-UN Other Unpaid Leave false 8.00, LT-UN Other Unpaid Leave false 8.00', 'the change of job type: paid before it, unpaid after it');
-- typed in Xero by hand under the unpaid type: known, not sent again
delete from hr.xero_leave_sent where profile_id = pg_temp.u(1);
select lives_ok($$select public.hr_xero_leave_seen(pg_temp.v('up'), 'ZORG-A', jsonb_build_array(pg_temp.la('U-1', 'UE1', 'LT-UN', 1, 1, 8), pg_temp.la('U-2', 'UE1', 'LT-CS', 2, 2, 8)))$$, 'two leaves typed by hand, the second under a paid type');
select is(pg_temp.ul(1), 'Compassionate leave sent LT-UN unpaid, Community service leave ready LT-UN unpaid, Unpaid leave ready LT-UN unpaid', 'the one under the unpaid type is known; a paid type does not count as this leave');
-- put back what the next cases use
delete from hr.xero_leave_sent where profile_id::text like 'c7000000-%'; delete from hr.xero_timesheets where profile_id::text like 'c7000000-%'; delete from hr.xero_employee_links where profile_id::text like 'c7000000-%'; delete from hr.xero_employees where xero_employee_id like 'UE%';
update hr.employee_pay set pay_schedule_id = null where profile_id::text like 'c7000000-%'; update hr.staff_profiles set status = 'inactive' where id::text like 'c7000000-%';
update hr.leave_types set xero_leave_type_id = null where code in ('unpaid', 'compassionate', 'community_service'); update hr.xero_link set leave_types = (select v::jsonb from t where k = 'ul_all') where id;

-- drafts, the second Admin, and the end
select lives_ok($$select public.hr_xero_timesheets_seen(pg_temp.v('qp'), 'ZORG-A', '[{"xeroEmployeeId":"QE2","timesheetId":"Q-T2","status":"APPROVED","hours":80},{"xeroEmployeeId":"QE5","timesheetId":"Q-T5","status":"APPROVED","hours":56}]')$$, 'both are approved in Xero');
select is((select array[pg_temp.qh(2)->>'state', pg_temp.qh(5)->>'state', pg_temp.qh(1)->>'state']), array['done', 'done', 'waiting'], 'only the own hours are left');
update hr.leave_requests set status = 'approved' where id = 'd1000000-0000-0000-0000-000000000001'; update hr.leave_requests set status = 'cancelled' where id = 'd1000000-0000-0000-0000-000000000001';
select pg_temp.shift(pg_temp.q(3), pg_temp.d('q0') + d, '08:00', '16:00') from unnest(array[10, 11]) d;
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select is((public.hr_payroll_start(pg_temp.v('qp')))->>'waiting', '[]', 'another Admin approves the rest of a locked period');
select pg_temp.su();
select is((select array[count(*), count(distinct profile_id)] from hr.timesheet_approvals where period_id = pg_temp.v('qp') and status = 'approved'), array[5::bigint, 5::bigint], 'everybody is approved once');
select is((select decided_by from hr.timesheet_approvals where period_id = pg_temp.v('qp') and profile_id = pg_temp.q(1)), 'b0000000-0000-0000-0000-000000000003'::uuid, '...the first Admin by the second');
select is((select (pg_temp.qh(1, 'b0000000-0000-0000-0000-000000000003'))->>'approvedByYou'), 'true', 'who approved and sends is told, not stopped');
insert into t select 'q3', (public.hr_xero_timesheets_claim(pg_temp.v('qp'), array[pg_temp.q(1)], 'ZORG-A', 'b0000000-0000-0000-0000-000000000003'))->>'take';
select is((select v::jsonb->0->'days'->5 from t where k = 'q3'), jsonb_build_object('date', pg_temp.d('q0') + 7, 'ordinary', 0, 'overtime', 0, 'holiday', 8.00), 'the public holiday goes on the timesheet');
-- stage 3: the pay run
create function pg_temp.pr() returns jsonb language sql stable as $$ select hr.xero_hours_json(pg_temp.v('qp'), 'b0000000-0000-0000-0000-000000000003')->'payRun' $$;
create function pg_temp.seen(p_run text, p_status text) returns void language sql as $$ select public.hr_xero_pay_run_seen(pg_temp.v('qp'), 'ZORG-A', p_run, p_status, pg_temp.d('q0') + 16, '2026-12-28 03:00+00', 'b0000000-0000-0000-0000-000000000003') $$;
create function pg_temp.claim(p_tenant text default 'ZORG-A') returns jsonb language sql as $$ select public.hr_xero_pay_run_claim(pg_temp.v('qp'), p_tenant, 'b0000000-0000-0000-0000-000000000003') $$;
select is(pg_temp.claim()->>'error', 'Everybody must be in Xero first (step 2).', 'no pay run while somebody is left');
select is((public.hr_xero_timesheets_done(pg_temp.v('qp'), 'ZORG-A', jsonb_build_array(jsonb_build_object('profileId', pg_temp.q(1), 'status', 'approved', 'timesheetId', 'Q-T1')), 'b0000000-0000-0000-0000-000000000003'))->'hours'->>'left', '0', 'everybody is in Xero');
select is((select array[status, (hr.xero_hours_json(id)->'payRun')::text, (hr.xero_hours_json(id)->'block')::text] from hr.pay_periods where id = pg_temp.v('qp')), array['locked', 'null', '[]'], '...and the period waits, locked, for its pay run');
select is(pg_temp.claim('ZORG-X')->>'error', 'The Xero organisation has changed. Open Payroll setup first.', 'not for another organisation');
insert into t select 'pr1', pg_temp.claim()::text;
select is((select array[v::jsonb->>'outcome', v::jsonb->>'from', v::jsonb->>'to', v::jsonb->>'attempt'] from t where k = 'pr1'), array['send', pg_temp.d('q0')::text, (pg_temp.d('q0') + 13)::text, '0'], 'one Admin asks for the draft');
select is(pg_temp.claim()->>'error', 'The pay run is being prepared. Look again in two minutes.', 'a second click makes nothing');
select lives_ok($$select public.hr_xero_pay_run_failed(pg_temp.v('qp'), 'ZORG-A', 'Xero says no')$$, 'Xero did not make it');
select is(array[pg_temp.pr()->>'status', pg_temp.pr()->>'error'], array['failed', 'Xero says no'], '...and says why');
select is(pg_temp.claim()->>'attempt', '1', 'asked again, as a new request');
select lives_ok($$select pg_temp.seen('PR-1', 'DRAFT')$$, 'the draft is there');
select is(array[pg_temp.pr()->>'status', pg_temp.pr()->>'payDate', (pg_temp.pr()->'changed')::text], array['draft', (pg_temp.d('q0') + 16)::text, '[]'], '...with its pay date, and nothing changed since');
select is(pg_temp.claim()->>'outcome', 'exists', 'a draft that is there is never made again');
-- hours and details that changed after it
update hr.xero_pay_runs set hours = jsonb_set(hours, array[pg_temp.q(2)::text], '"72/0/0"') where period_id = pg_temp.v('qp');
insert into hr.staff_audit(profile_id, action, detail, actor_id, actor_kind, created_at) values (pg_temp.q(5), 'xero_employee_updated', '{}', 'b0000000-0000-0000-0000-000000000001', 'admin', now() + interval '1 second');
select is((select jsonb_agg((c->>'name') || ':' || (c->>'what')) from jsonb_array_elements(pg_temp.pr()->'changed') c), '["Zhana Hourly:hours", "Zlou Away:details"]', 'who changed after the draft was made is named');
select lives_ok($$select pg_temp.seen('', '')$$, 'the draft was deleted in Xero');
select is(pg_temp.pr(), 'null'::jsonb, '...so it can be prepared again');
select is(pg_temp.claim()->>'outcome', 'send', '...and is');
select lives_ok($$select pg_temp.seen('PR-2', 'DRAFT')$$, 'the new draft');
-- posted
select lives_ok($$select pg_temp.seen('PR-2', 'POSTED')$$, 'payroll posted it in Xero');
select is((select array[p.status, x.via] from hr.pay_periods p join hr.xero_exports x on x.period_id = p.id where p.id = pg_temp.v('qp')), array['exported', 'xero'], 'the period is finished');
select is(array[pg_temp.pr()->>'status', (pg_temp.pr()->>'postedAt')::timestamptz::text, hr.xero_hours_json(pg_temp.v('qp'))->'block'->>0], array['posted', '2026-12-28 03:00+00'::timestamptz::text, 'The pay run of this period is posted in Xero.'], '...and says when it was posted');
select lives_ok($$select pg_temp.seen('', '')$$, 'an answer without it');
select is(pg_temp.pr()->>'status', 'posted', '...does not undo that');
select is((public.hr_xero_timesheets_claim(pg_temp.v('qp'), null, 'ZORG-A', null))->>'error' is not null, true, 'nothing can be sent again');
update hr.pay_periods set status = 'locked', exported_at = null where id = pg_temp.v('qp');
select pg_temp.as('b0000000-0000-0000-0000-000000000003');
select throws_ok($$select public.hr_admin_period_set_status(pg_temp.v('qp'), 'open')$$, 'The pay run of this period is posted in Xero. The period cannot be unlocked.', 'a posted period cannot be unlocked');
select is((select string_agg(distinct p->>'unlockBlocked', '|') from jsonb_array_elements(public.hr_admin_schedules()) s, jsonb_array_elements(s->'periods') p where p->>'id' = pg_temp.v('qp')::text), 'The pay run of this period is posted in Xero. The period cannot be unlocked.', '...and the screens say so instead of offering Unlock');
select is((select count(*) from jsonb_array_elements(public.hr_admin_schedules()) s, jsonb_array_elements(s->'periods') p where p->>'status' = 'open' and p->>'unlockBlocked' is not null), 0::bigint, '...about a locked period only');
select throws_ok($$select public.hr_payroll_start(pg_temp.v('qp'))$$, 'This period is finished.', '...or sent again');
select throws_ok($$select public.hr_xero_pay_run_claim(pg_temp.v('qp'), 'ZORG-A', null)$$, '42501', null, 'the pay run is asked for by the server only');
select throws_ok($$select public.hr_xero_pay_run_seen(pg_temp.v('qp'), 'ZORG-A', 'X', 'POSTED', null, null, null)$$, '42501', null, '...and nobody can say it is posted');
select throws_ok($$select 1 from hr.xero_pay_runs$$, '42501', null, '...or read the table');
select pg_temp.su();
update hr.pay_periods set status = 'exported', exported_at = now() where id = pg_temp.v('qp');
select is((select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'hr' and table_name = 'xero_pay_runs' and (data_type = 'numeric' or column_name ~ 'gross|tax|super|net|amount|wage')), null, 'no pay amount is kept');
-- somebody who left
update hr.staff_profiles set status = 'inactive' where id = pg_temp.q(5);
select is(hr.xero_leavers(), jsonb_build_array(jsonb_build_object('profileId', pg_temp.q(5), 'name', 'Zlou Away')), 'inactive here and active in Xero: payroll is told');
update hr.xero_employees set status = 'TERMINATED' where xero_employee_id = 'QE5';
select is(hr.xero_leavers(), '[]'::jsonb, '...until Xero ended it too');
update hr.staff_profiles set status = 'active' where id = pg_temp.q(5); update hr.xero_employees set status = 'ACTIVE' where xero_employee_id = 'QE5';
select is(public.rule_num('hrms.pay_change_warning_percent', 0), 25::numeric, 'SLIT can change when a different pay is marked');
update hr.xero_pay_runs set status = 'draft' where period_id = pg_temp.v('qp');
update hr.xero_exports set via = 'csv' where period_id = pg_temp.v('qp');
select is((select array[pg_temp.qh(2)->>'state', pg_temp.qh(2)->>'reason', pg_temp.qh(4)->>'state', hr.xero_hours_json(pg_temp.v('qp'))->>'wait']), array['none', 'This period was exported as a CSV', 'outside', null], 'a period that went out as a CSV asks for nothing more');
update hr.xero_exports set via = 'xero' where period_id = pg_temp.v('qp'); delete from hr.xero_pay_runs where period_id = pg_temp.v('qp');
-- the demo tick, and who may call what
select is((hr.xero_person_json(pg_temp.q(2)))->>'demoOk', 'false', 'the demo tick is asked');
select lives_ok($$select public.hr_xero_demo_ok(array[pg_temp.q(2)], 'b0000000-0000-0000-0000-000000000001')$$, 'ticked');
select is(array[(hr.xero_person_json(pg_temp.q(2)))->>'demoOk', pg_temp.qh(2)->>'demoOk', pg_temp.qh(5)->>'demoOk'], array['true', 'true', 'false'], '...and asked once per person');
select is((public.hr_xero_calendar_context(pg_temp.v('qs')))->>'type', 'FORTNIGHTLY', 'what Xero needs for a new calendar');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_xero_demo_ok(array[pg_temp.q(2)], null)$$, '42501', null, 'the tick is saved by the server only');
select throws_ok($$select public.hr_xero_leave_seen(pg_temp.v('qp'), 'ZORG-A', '[]')$$, '42501', null, '...and so is what Xero has');
select throws_ok($$select 1 from hr.xero_leave_sent$$, '42501', null, 'the sent leave is not read directly');
select pg_temp.su();
select is((select count(*) from information_schema.columns where table_schema = 'hr' and (column_name ~ 'tfn|tax_file' ) and column_name not in ('tfn_given_at', 'tfn_given_by')), 0::bigint, 'no column holds a tax file number');
delete from hr.xero_employee_links where profile_id::text like 'c3000000-%'; update hr.xero_link set is_demo = true where id;

-- the CSV: the same people and the same state
delete from hr.xero_employee_links where xero_employee_id = 'ZE55'; delete from hr.xero_employees where xero_employee_id = 'ZE55';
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
-- PAYROLL-LIVE-TEST: like the real Demo Company, where Community Service Leave is unpaid leave and ours is paid
update hr.leave_types set xero_leave_type_id = null where code in ('community_service', 'long_service');
select public.hr_xero_sync_store(jsonb_build_object('tenantId', 'ZORG-B', 'tenantName', 'ZORG-B Pty Ltd', 'leaveTypes', (select jsonb_agg(jsonb_build_object('id', 'Z-' || code, 'name', name, 'isPaid', case when code = 'community_service' then not is_paid else is_paid end)) from hr.leave_types where code in ('community_service', 'long_service'))));
select is((select xero_leave_type_id from hr.leave_types where code = 'community_service'), null, 'paid leave is not matched by itself to unpaid leave of the same name');
select is((select xero_leave_type_id from hr.leave_types where code = 'long_service'), 'Z-long_service', '...and paid leave to paid leave is');
insert into t select 'lt_' || code, id from hr.leave_types;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_xero_leave_map(pg_temp.v('lt_community_service'), 'Z-community_service')$$, 'This leave is paid. Choose a paid leave type in Xero, or add one there.', 'nor by hand');
select throws_ok($$select public.hr_xero_leave_map(pg_temp.v('lt_unpaid'), 'Z-long_service')$$, 'This leave is unpaid. Choose an unpaid leave type in Xero, or add one there.', '...and unpaid leave not to a paid type');
select lives_ok($$select public.hr_xero_leave_map(pg_temp.v('lt_unpaid'), 'Z-community_service')$$, 'unpaid to unpaid is fine');
select pg_temp.su();
update hr.leave_types set xero_leave_type_id = null where code = 'unpaid'; update hr.leave_types set xero_leave_type_id = 'Z-community_service' where code = 'community_service';
select public.hr_xero_sync_store(jsonb_build_object('tenantId', 'ZORG-B', 'tenantName', 'ZORG-B Pty Ltd', 'leaveTypes', '[{"id":"Z-community_service","name":"Community service leave","isPaid":false},{"id":"Z-SPL","name":"Special Paid Leave","isPaid":true}]'::jsonb));
select is((select xero_leave_type_id from hr.leave_types where code = 'community_service'), null, 'a match made before, paid to unpaid, is cleared');
select is((hr.xero_lines_neutral('[{"payItem":"Family and domestic violence leave","leaveTypeCode":"fdv","hours":8}]'))->0->>'payItem', 'Paid leave', 'the CSV never names family and domestic violence leave');
update hr.leave_types set xero_leave_type_id = 'Z-SPL' where code = 'fdv';
select is((hr.xero_lines_neutral('[{"payItem":"Family and domestic violence leave","leaveTypeCode":"fdv","hours":8},{"payItem":"Annual leave","leaveTypeCode":"annual","hours":8}]')), '[{"payItem":"Special Paid Leave","leaveTypeCode":"","hours":8},{"payItem":"Annual leave","leaveTypeCode":"annual","hours":8}]', '...it has the name of the matched type, and other leave keeps its own');
select is((select prosrc like '%hr.xero_lines_neutral(v_lines)%' from pg_proc where oid = 'hr.xero_export_make(uuid, uuid, text)'::regprocedure), true, '...in every CSV that is made');
select is((select count(*) from hr.leave_types t join hr.xero_link k on k.id cross join lateral jsonb_array_elements(k.leave_types) x where x->>'id' = t.xero_leave_type_id and (x->>'isPaid')::boolean <> t.is_paid), 0::bigint, 'no match mixes paid and unpaid');
select is((select count(*) from hr.xero_pushes where tenant_name = 'ZORG-A Pty Ltd' and period_id = pg_temp.v('zp')) > 0, true, 'the send history keeps its organisation');
select is(jsonb_array_length(hr.xero_hours_json(pg_temp.v('zp'))->'staff'), 4, 'the period can be sent to the new organisation');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_xero_change_seen())->>'orgChange', null, 'the notice goes once it was read');

-- who may do this
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_xero_state()$$, 'Only HR can do this.', 'a manager who is not an Admin sees nothing');
select throws_ok($$select public.hr_xero_fill('[]')$$, '42501', null, '...takes nothing from Xero');
select throws_ok($$select public.hr_admin_staff_xero(pg_temp.zp(1))$$, '42501', null, '...sees no pay from Xero');
select throws_ok($$select public.hr_admin_employee_pay(pg_temp.zp(1))$$, '42501', null, '...on no screen');
select throws_ok($$select public.hr_admin_start_date_save(pg_temp.zp(1), '2026-01-01', 'Typed wrong')$$, '42501', null, '...changes no start date');
select throws_ok($$select public.hr_admin_xero_ready_save(pg_temp.zp(1), '{}')$$, '42501', null, '...saves no details');
select throws_ok($$select 1 from hr.xero_pending_updates$$, '42501', null, '...reads no table');
select throws_ok($$select public.hr_xero_hours(pg_temp.v('zp'))$$, 'Only HR can do this.', '...sees no hours to send');
select throws_ok($$select public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-A', null)$$, '42501', null, '...and adds nobody');
select throws_ok($$select public.hr_xero_timesheets_claim(pg_temp.v('zp'), null, 'ZORG-A', null)$$, '42501', null, '...and sends nothing');
select pg_temp.su();
select is((select count(*) from pg_proc p where p.prokind = 'f' and ((p.pronamespace = 'public'::regnamespace and p.proname like 'hr\_xero\_%') or p.proname in ('hr_admin_staff_xero', 'hr_admin_start_date_save', 'hr_admin_xero_ready_save') or (p.pronamespace = 'hr'::regnamespace and p.proname like 'xero\_%')) and has_function_privilege('anon', p.oid, 'execute')), 0::bigint, 'nobody without a sign-in can call any of it');
select is((select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.prokind = 'f' and p.pronamespace in ('public'::regnamespace, 'hr'::regnamespace) and p.proname ~ '^(hr_)?xero_' and has_function_privilege('authenticated', p.oid, 'execute')),
  'hr_xero_change_seen,hr_xero_fill,hr_xero_hours,hr_xero_leave_map,hr_xero_map,hr_xero_settings_save,hr_xero_state', 'signed-in people can only call the functions that check for an Admin');
select is(array[(hr.xero_calendar_period('{"type":"MONTHLY","startDate":"2027-01-01"}', '2026-11-01', '2026-11-30'))->>'ok', (hr.xero_calendar_period('{"type":"WEEKLY","startDate":"2026-12-14"}', '2026-11-30', '2026-12-13'))->>'ok',
  (hr.xero_calendar_period('{"type":"FORTNIGHTLY","startDate":"2026-12-15"}', '2026-12-14', '2026-12-27'))->>'to'], array['true', 'false', '2026-12-28'], 'monthly, weekly and fortnightly calendars');
insert into hr.employee_tax(profile_id, no_number_reason) values (pg_temp.zp(8), 'PENDING');
select lives_ok($$select hr.staff_anonymise(pg_temp.zp(8))$$, 'retention');
select is((select count(*) from hr.employee_tax where profile_id = pg_temp.zp(8)), 0::bigint, '...removes the tax record');

-- PAYROLL-ONE-PLACE stage 1: one form, super, regular extras, ready to be paid
create function pg_temp.pf() returns jsonb language sql as $$ select '[{"id":"F-AUS","name":"AustralianSuper","type":"REGULATED","abn":"65714394898","usi":"STA0100AU"},{"id":"F-STD","name":"Default Super","type":"REGULATED","abn":"","usi":"DEF0001AU"}]'::jsonb $$;
select lives_ok($$select public.hr_xero_sync_store(jsonb_build_object('tenantId', 'ZORG-B', 'tenantName', 'ZORG-B Pty Ltd', 'canAdd', true, 'access', '["payroll.employees","payroll.settings.read"]'::jsonb, 'superFunds', pg_temp.pf(),
  'rates', '[{"id":"R-ORD","name":"Ordinary Hours","type":"ORDINARYTIMEEARNINGS","rateType":"RATEPERUNIT"},{"id":"A-CAR","name":"Car allowance","type":"ALLOWANCE","rateType":"FIXEDAMOUNT"},{"id":"A-TOOL","name":"Tool allowance","type":"ALLOWANCE","rateType":"FIXEDAMOUNT"},{"id":"A-KM","name":"Kilometres","type":"ALLOWANCE","rateType":"RATEPERUNIT"}]'::jsonb,
  'deductionTypes', '[{"id":"D-LAP","name":"Laptop"}]'::jsonb, 'reimbursementTypes', '[{"id":"M-TEL","name":"Phone bill"}]'::jsonb, 'calendars', '[{"id":"CAL","name":"Fortnightly","type":"FORTNIGHTLY","startDate":"2026-12-15"}]'::jsonb,
  'employees', '[{"id":"ZE7","firstName":"Zadd","lastName":"Newperson","email":"zx.add@example.test","status":"ACTIVE","payrollCalendarId":"CAL"}]'::jsonb))$$, 'super funds, extras and the access of the sign-in are read');
create function pg_temp.save(n integer, p jsonb, p_look boolean default false) returns jsonb language plpgsql as $$ declare r jsonb; begin perform pg_temp.as('b0000000-0000-0000-0000-000000000001'); r := public.hr_admin_payroll_save(pg_temp.zp(n), p, p_look); perform pg_temp.su(); return r; end $$;
create function pg_temp.row7(p_field text) returns jsonb language sql stable as $$ select c from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(7))->'compare') c where c->>'field' = p_field $$;
-- what the function reads of person 7: everything but super and extras
create function pg_temp.read7(p jsonb) returns integer language sql as $$ select public.hr_xero_details_store(jsonb_build_array(jsonb_build_object('id', 'ZE7', 'status', 'ACTIVE', 'payrollCalendarId', 'CAL', 'details', (hr.xero_here(pg_temp.zp(7)) - 'super' - 'extras' - 'calendarId') || jsonb_build_object('calendarId', 'CAL', 'ordinaryRateId', 'R-ORD',
  'pay', '{"kind":"hourly","amount":"45"}'::jsonb, 'bank', '{"count":1,"bsb":"062000","number":"12345321"}'::jsonb, 'tax', '{"residency":"resident","threshold":"yes","loan":"no","jobType":"full_time","scale":"REGULAR","tfn":"PENDING"}'::jsonb) || p))) $$;
select is((select xero_employee_id from hr.xero_employee_links where profile_id = pg_temp.zp(7)), 'ZE7', 'matched by email in the new organisation');
select is((select string_agg(r->>'label', '; ') from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(7))->'ready'->'missing') r), 'Not read from Xero yet', 'before Xero was read, nobody is ready');
update hr.xero_link set earnings_rate_id = 'R-ORD', payroll_calendar_id = 'CAL' where id;
select is(pg_temp.read7('{"super":{"memberships":[],"lines":0},"extras":[]}'), 1, 'their details are read');
select is(hr.xero_person_json(pg_temp.zp(7))->'ready', '{"ready":true,"missing":[],"warnings":[{"field":"super","label":"Super is missing. The law requires it"}]}'::jsonb, 'ready to be paid; missing super is a warning only');
select is(pg_temp.row7('super')->>'state', 'same', 'nothing to compare while nobody has super details');
-- PAYROLL-ADDRESS-TFN (owner 2026-12-29): a tax file number is required before somebody is added to payroll; the rule can be switched off
select pg_temp.tfn_rule(true);
select is(hr.xero_person_json(pg_temp.zp(7))->'ready', '{"ready":true,"missing":[],"warnings":[{"field":"super","label":"Super is missing. The law requires it"},{"field":"tfn","label":"Tax file number missing"}]}'::jsonb, 'somebody in Xero without a number is still paid, with a warning');
select is((select array[pg_temp.row7('tfn')->>'state', pg_temp.row7('tfn')->>'send']), array['same', 'false'], '...and nothing about them changes in Xero');
select is(pg_temp.read7('{"super":{"memberships":[],"lines":0},"extras":[],"tax":{"residency":"resident","threshold":"yes","loan":"no","jobType":"full_time","scale":"REGULAR","tfn":""}}'), 1, 'Xero shows no number and no reason');
select is((select array[pg_temp.row7('tfn')->>'send', p->'ready'->>'ready', p->'ready'->'warnings'->1->>'label'] from hr.xero_person_json(pg_temp.zp(7)) p), array['false', 'true', 'Tax file number missing'], 'the old reason is not sent there, and they are still paid');
select is(pg_temp.read7('{"super":{"memberships":[],"lines":0},"extras":[],"tax":{"residency":"resident","threshold":"yes","loan":"no","jobType":"full_time","scale":"REGULAR","tfn":"number"}}'), 1, 'payroll typed the number in Xero');
select is((select string_agg(w->>'field', ',') from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(7))->'ready'->'warnings') w), 'super', '...and the warning is gone');
select is(pg_temp.save(7, '{"tax":{"tfn":"NOTQUOTED"}}')->'errors', '{"tfn":"Tax file number needed."}'::jsonb, 'no reason can be chosen in place of the number');
select is(pg_temp.save(7, '{"tax":{"studyLoan":"no"}}')->>'saved', 'true', '...and everything else is saved without the number');
select throws_ok($$update hr.employee_tax set no_number_reason = 'NOTQUOTED' where profile_id = pg_temp.zp(7)$$, '23514', 'Tax file number needed.', 'the table refuses a new reason too');
select throws_ok($$insert into hr.employee_tax(profile_id, no_number_reason) values (pg_temp.zp(5), 'PENDING')$$, '23514', 'Tax file number needed.', '...for anybody');
select lives_ok($$update hr.employee_tax set updated_at = now() where profile_id = pg_temp.zp(7)$$, 'what was saved before stays as it is');
create temp table kept_link as select * from hr.xero_employee_links where profile_id = pg_temp.zp(7);
create temp table kept_person as select * from hr.xero_employees where xero_employee_id = 'ZE7';
delete from hr.xero_employee_links where profile_id = pg_temp.zp(7); delete from hr.xero_employees where xero_employee_id = 'ZE7';
select is((select array[p->>'status', p->'missing'->>0, p->'ready'->>'ready', (p->'ready'->'missing')::text] from hr.xero_person_json(pg_temp.zp(7)) p), array['missing', 'Tax file number', 'false', '[{"field": "match", "label": "Not in Xero yet"}, {"field": "tfn", "label": "Tax file number"}]'], 'somebody new without a number is not ready, and it says why');
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-B', null))->>'reason', 'Details missing: Tax file number.', '...and is not added, although a reason was saved before');
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-B', null, true))->>'outcome', 'send', 'with a number typed for this request they are added');
select lives_ok($$select public.hr_xero_add_finish(pg_temp.zp(7), 'ZORG-B', null, null, null)$$, 'put back');
select pg_temp.tfn_rule(false);
select is((public.hr_xero_add_claim(pg_temp.zp(7), 'ZORG-B', null))->>'outcome', 'send', 'the rule switched off: the reason is enough again');
select lives_ok($$select public.hr_xero_add_finish(pg_temp.zp(7), 'ZORG-B', null, null, null)$$, 'put back again');
insert into hr.xero_employees select * from kept_person; insert into hr.xero_employee_links select * from kept_link;
select is(pg_temp.save(7, '{"tax":{"tfn":"NOTQUOTED"}}')->>'saved', 'true', '...and a reason can be chosen');
select is(pg_temp.save(7, '{"tax":{"tfn":"PENDING"}}')->>'saved', 'true', '...and changed');
select is(pg_temp.read7('{"super":{"memberships":[],"lines":0},"extras":[]}'), 1, 'as it was');
select is((select array[has_function_privilege('authenticated', 'hr.tfn_required()', 'execute'), has_function_privilege('service_role', 'hr.employee_tax_guard()', 'execute')]), array[false, false], 'nobody calls the new steps directly');
-- looking ahead saves nothing
insert into t select 'look', pg_temp.save(7, '{"rate":"60","super":{"choice":"own","fundId":"F-AUS","member":"M123456"}}', true)::text;
select is((select v::jsonb->'xero'->'person'->'compare' from t where k = 'look') @> '[{"field":"pay","here":"Hourly $60.00","there":"Hourly $45.00","state":"different"},{"field":"super","here":"AustralianSuper, member M123456","there":"","state":"missing_there"}]'::jsonb, true, 'before saving, the form knows what will change in Xero');
select is((select array[(select rate from hr.employee_pay where profile_id = p.id)::text, super_choice] from hr.staff_profiles p where p.id = pg_temp.zp(7)), array['45.00', ''], '...and nothing is saved by looking');
-- everything or nothing
insert into t select 'bad', pg_temp.save(7, '{"rate":"61","phone":"12","super":{"choice":"smsf","fundName":"Z Fund","fundAbn":"123","member":"1"}}')::text;
select is((select array(select jsonb_object_keys(v::jsonb->'errors') order by 1) from t where k = 'bad'), array['phone', 'superFundAbn'], 'every wrong field has its own error');
select is((select rate from hr.employee_pay where profile_id = pg_temp.zp(7)), 45.00, '...and the good ones are not saved without the rest');
select is(pg_temp.save(7, '{"super":{"choice":"default","member":"9"}}')->'errors', '{"superChoice":"Choose the organisation''s default fund in Payroll setup first."}'::jsonb, 'the default fund has to be chosen first');
select throws_ok($$select pg_temp.save(7, '{"tax":{"taxFileNumber":"123456782"}}')$$, 'The tax file number is never saved in Skyline.', 'a tax file number is refused');
select pg_temp.su();
select is(pg_temp.save(7, '{"rate":"60","super":{"choice":"own","fundId":"F-AUS","member":"M123456"},"extras":[{"kind":"allowance","id":"A-CAR","amount":"50"},{"kind":"deduction","id":"D-LAP","amount":"20.5"}]}')->>'saved', 'true', 'one Save');
select is((select array[super_fund_name, super_usi, super_member_number, (select rate::text from hr.employee_pay where profile_id = p.id)] from hr.staff_profiles p where p.id = pg_temp.zp(7)), array['AustralianSuper', 'STA0100AU', 'M123456', '60.00'], '...saves the pay, the fund and the member number');
select is(array[pg_temp.row7('extras')->>'here', pg_temp.row7('extras')->>'state'], array['Car allowance $50.00, Laptop -$20.50', 'missing_there'], 'the extras are not in Xero yet');
select is((select string_agg(r->>'label', '; ') from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(7))->'ready'->'warnings') r), 'Super is not in Xero yet; Not in Xero yet: Pay', 'what Xero does not have yet is said');
select is(pg_temp.save(7, '{"extras":[{"kind":"allowance","id":"A-KM","amount":"1"},{"kind":"deduction","id":"D-LAP","amount":"0"}]}')->'errors', '{"extra0":"Choose it from Xero''s pay items.","extra1":"Enter the amount for each pay, more than 0."}'::jsonb, 'an allowance by the unit is entered by payroll; an amount is needed');
-- payroll's own lines
select is(pg_temp.read7('{"super":{"memberships":[{"id":"SM9","fundId":"F-STD","number":"77"}],"lines":1,"lineId":"SM9"},"extras":[{"kind":"allowance","id":"A-CAR","amount":"30","count":1},{"kind":"deduction","id":"D-X","amount":"99","count":1}]}'), 1, 'payroll has a super line and a car allowance');
select is(array[pg_temp.row7('super')->>'state', pg_temp.row7('super')->>'there', pg_temp.row7('super')->>'send'], array['payroll', 'Default Super, member 77', 'false'], 'a super line that payroll made is never changed');
select is(array[pg_temp.row7('extras')->>'state', pg_temp.row7('extras')->>'note'], array['different', 'Payroll already has Car allowance in Xero, so it is changed there'], 'an extra that payroll made is left; the other one can still go');
select is((select array[details::text like '%D-X%', (details->>'otherExtras')::int = 1] from hr.xero_employees where xero_employee_id = 'ZE7'), array[false, true], 'of payroll''s other lines only how many there are is kept');
-- Skyline's own lines
select lives_ok($$select public.hr_xero_lines_store(pg_temp.zp(7), '{"fund":{"id":"F-AUS"},"membershipId":"SM1","made":[{"kind":"deduction","id":"D-LAP"}]}')$$, 'what Skyline made in Xero is remembered');
select is(pg_temp.read7('{"super":{"memberships":[{"id":"SM1","fundId":"F-AUS","number":"m123456"}],"lines":1,"lineId":"SM1"},"extras":[{"kind":"deduction","id":"D-LAP","amount":"20.50","count":1},{"kind":"allowance","id":"A-CAR","amount":"50","count":1}]}'), 1, 'Xero has it all');
select is(array[pg_temp.row7('super')->>'state', pg_temp.row7('extras')->>'state'], array['same', 'same'], 'both sides are the same');
select is(pg_temp.save(7, '{"super":{"choice":"own","fundId":"F-STD","member":"5"}}')->>'saved', 'true', 'the fund changes');
select is(array[pg_temp.row7('super')->>'state', pg_temp.row7('super')->>'send'], array['different', 'true'], '...and Skyline''s own line may move');
select is(pg_temp.save(7, '{"extras":[]}')->>'saved', 'true', 'the extras are taken off');
select is(array[pg_temp.row7('extras')->>'there', (select string_agg(xero_item_id, ',') from hr.employee_pay_extras where profile_id = pg_temp.zp(7) and removed)], array['Laptop -$20.50', 'D-LAP'], '...only the line Skyline made is taken off in Xero too');
select lives_ok($$select public.hr_xero_lines_store(pg_temp.zp(7), '{"gone":[{"kind":"deduction","id":"D-LAP"}]}')$$, 'Xero took it off');
select is((select count(*) from hr.employee_pay_extras where profile_id = pg_temp.zp(7)), 0::bigint, '...and it is gone here');
-- a self-managed fund
select is(pg_temp.save(7, '{"super":{"choice":"smsf","fundName":"Zadd Family Fund","fundAbn":"65 714 394 898","bsb":"062-000","accountNumber":"7654 3210","accountName":"Zadd Fund","serviceAddress":"SMSFdataflow","member":"1"}}')->>'saved', 'true', 'a self-managed fund');
select is((select array[(fund_account_enc is not null)::text, (to_jsonb(q)::text like '%76543210%')::text] from hr.employee_payroll q where profile_id = pg_temp.zp(7)), array['true', 'false'], '...its bank account is stored encrypted');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is(array[(public.hr_admin_payroll(pg_temp.zp(7)))->'here'->'super'->>'last3', ((public.hr_admin_payroll(pg_temp.zp(7)))::text like '%76543210%')::text], array['210', 'false'], '...and shown with its last three digits');
select pg_temp.su();
select is(array[(public.hr_xero_super_context(pg_temp.zp(7)))->>'fundAccount', (public.hr_xero_super_context(pg_temp.zp(7)))->>'chosenId'], array['76543210', ''], 'only the Xero function gets the whole number');
select is(pg_temp.save(7, '{"super":{"choice":"smsf","fundName":"Zadd Family Fund","fundAbn":"65714394898","accountName":"Zadd Fund","serviceAddress":"SMSFdataflow","member":"2"}}')->>'saved', 'true', 'a blank account keeps the saved one');
select is(hr.xero_super_here(pg_temp.zp(7))->>'missing', '[]', '...so nothing is missing');
select is(pg_temp.save(7, '{"super":{"choice":"smsf","fundName":"Zadd Family Fund","fundAbn":"65714394898","member":""}}')->>'saved', 'true', 'blank super details can be saved');
select is(array[hr.xero_super_here(pg_temp.zp(7))->>'missing', hr.xero_super_here(pg_temp.zp(7))->>'text'], array['["fundAccountName", "fundServiceAddress", "member"]', ''], '...and are listed as still needed');
-- the default fund
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_xero_settings_save('{"defaultSuperFundId":"NOPE"}')$$, 'Pick a super fund from the list read from Xero.', 'the default fund is one of Xero''s');
select is(public.hr_xero_settings_save('{"defaultSuperFundId":"F-STD"}')->>'defaultSuperFundId', 'F-STD', 'the organisation''s default fund');
select pg_temp.su();
select is(pg_temp.save(7, '{"super":{"choice":"default","member":"88"}}')->>'saved', 'true', 'the default fund for one person');
select is(hr.xero_super_here(pg_temp.zp(7))->>'text', 'Default Super, member 88', '...with their member number');
-- the start date keeps its reason; the bank keeps its account
select is(pg_temp.save(7, '{"startDate":"2026-03-02"}')->'errors', '{"startReason":"Write a reason of at least 5 characters."}'::jsonb, 'another start date needs a reason');
select is(pg_temp.save(7, '{"startDate":"2026-03-02","startReason":"Typed wrong"}')->>'saved', 'true', '...and is saved with it');
select is(pg_temp.save(7, '{"bank":{"accountName":"Z Newperson"}}')->>'saved', 'true', 'the name on the account changes');
select is(hr.xero_bank_full(pg_temp.zp(7))->>'accountNumber', '12345321', '...and the account stays');
-- not through Xero
select is(pg_temp.save(7, '{"inXero":false}')->>'saved', 'true', 'somebody not paid through Xero');
select is((select count(*) from hr.xero_people() i(id) where id = pg_temp.zp(7)), 0::bigint, '...is not in any Xero list');
select is((public.hr_xero_update_claim(pg_temp.zp(7), 'ZORG-B', array['pay'], null))->>'outcome', 'refused', '...and nothing of theirs is sent');
select is((public.hr_xero_add_claim(pg_temp.zp(6), 'ZORG-B', null))->>'outcome', 'refused', 'a subcontractor is never added');
select is(pg_temp.save(6, '{"phone":"0400 000 216","super":{"choice":"default","member":"1"}}')->>'saved', 'true', 'their contact and pay are still saved');
select is((select super_choice from hr.staff_profiles where id = pg_temp.zp(6)), '', '...without super');
select is(pg_temp.save(7, '{"inXero":true}')->'payroll'->>'inXero', 'true', 'and back on');
-- PAYROLL-LIVE-TEST: details saved by mistake are removed with a reason, and only what was chosen
select pg_temp.su();
create temp table was as select (select to_jsonb(b) from hr.employee_bank b where b.profile_id = pg_temp.zp(7)) bank, (select to_jsonb(s) from hr.staff_profiles s where s.id = pg_temp.zp(7)) prof, (select to_jsonb(q) from hr.employee_payroll q where q.profile_id = pg_temp.zp(7)) pay, (select to_jsonb(x) from hr.employee_tax x where x.profile_id = pg_temp.zp(7)) tax, (select count(*) from hr.staff_audit where profile_id = pg_temp.zp(7)) audits;
savepoint clear7;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_admin_payroll_clear(pg_temp.zp(7), array['bank'], ' no ')$$, 'Give a reason of 5 to 500 characters.', 'details are not removed without a reason');
select throws_ok($$select public.hr_admin_payroll_clear(pg_temp.zp(7), array['pay'], 'Entered by mistake')$$, 'Choose what to remove.', '...only the bank account, tax and super');
select is((public.hr_admin_payroll_clear(pg_temp.zp(7), array['bank'], 'Entered by mistake'))->'removed', '["Bank account"]'::jsonb, 'the bank account is removed');
select throws_ok($$select public.hr_admin_payroll_clear(pg_temp.zp(7), array['bank'], 'Entered by mistake')$$, 'Nothing is saved there.', '...once');
select pg_temp.su();
select is((select array[(select count(*) from hr.employee_bank where profile_id = pg_temp.zp(7)), (select count(*) from hr.staff_audit where profile_id = pg_temp.zp(7)) - audits]::bigint[] from was), array[0, 1]::bigint[], '...with one more line in the history, which stays');
select is((select to_jsonb(s) - 'updated_at' from hr.staff_profiles s where s.id = pg_temp.zp(7)), (select prof - 'updated_at' from was), '...and tax and super stay as they were');
select is((select detail->>'reason' || (detail->>'bank' is not null)::text from hr.staff_audit where profile_id = pg_temp.zp(7) and action = 'payroll_cleared'), 'Entered by mistaketrue', '...with the reason and the masked account');
insert into hr.xero_pending_updates(profile_id, tenant_id, xero_employee_id, fields, status) values (pg_temp.zp(7), 'ZORG-B', 'ZE7', array['tax', 'tfn', 'pay'], 'failed') on conflict (profile_id) do update set fields = excluded.fields, status = 'failed';
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_admin_payroll_clear(pg_temp.zp(7), array['tax', 'super'], 'Entered by mistake'))->'removed', '["Tax details", "Super"]'::jsonb, 'tax and super are removed');
select pg_temp.su();
select is((select array[tax_residency, tax_free_threshold, study_loan, super_choice, super_member_number, super_usi] from hr.staff_profiles where id = pg_temp.zp(7)), array['', '', '', '', '', ''], '...every answer');
select is((select fields from hr.xero_pending_updates where profile_id = pg_temp.zp(7)), array['pay'], '...and are not tried again in Xero; the rest is');
update hr.xero_pending_updates set status = 'sending', updated_at = now() where profile_id = pg_temp.zp(7);
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select throws_ok($$select public.hr_admin_payroll_clear(pg_temp.zp(7), array['super'], 'Entered by mistake')$$, 'This person is being updated in Xero. Try again in two minutes.', 'not while Xero is answering');
-- HR-SCREENS-COMPACT: an admin adds, changes or removes the emergency contact; all three answers together, and kept in the history
select is((public.hr_admin_emergency_save(pg_temp.zp(7), '{"name": "Em Contact", "phone": "0412", "relationship": ""}'))->'errors', '{"phone": "Enter the emergency contact''s phone number.", "relationship": "Enter how they are related."}'::jsonb, 'an emergency contact needs a phone number and a relationship');
select is((public.hr_admin_emergency_save(pg_temp.zp(7), '{"name": " Em Contact ", "phone": "+61412345678", "relationship": "Sister"}'))->>'saved', 'true', '...then it is saved');
select pg_temp.su();
select is((select concat_ws('|', emergency_name, emergency_phone_e164, emergency_relationship) || (select count(*) from hr.staff_audit where profile_id = pg_temp.zp(7) and action = 'emergency_contact_saved') from hr.staff_profiles where id = pg_temp.zp(7)), 'Em Contact|+61412345678|Sister1', '...as typed, with a line in their history');
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
select is((public.hr_admin_emergency_save(pg_temp.zp(7), '{}'))->>'saved', 'true', 'all three blank removes it');
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_admin_emergency_save(pg_temp.zp(7), '{}')$$, '42501', null, 'only an HR admin changes an emergency contact');
select throws_ok($$select public.hr_admin_payroll_clear(pg_temp.zp(7), array['bank'], 'Entered by mistake')$$, '42501', null, 'only an Admin removes them');
select pg_temp.su();
rollback to savepoint clear7;
-- hours of somebody who cannot be paid are stopped
select is((select string_agg(r->>'field', ',') from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(1))->'ready'->'missing') r) like 'match,%', true, 'nobody in Xero: everything they need is listed');
select pg_temp.read7('{"bank":{"count":0},"super":{"memberships":[],"lines":0},"extras":[]}');
select is((select string_agg(r->>'label', '; ') from jsonb_array_elements(hr.xero_person_json(pg_temp.zp(7))->'ready'->'missing') r), 'Bank account (not in Xero yet)', 'a bank account that is only here does not pay anybody');
-- PAYROLL-LIVE-TEST 3: a salary is paid without punches, and overtime sits on the day it was worked
create function pg_temp.w(n integer) returns uuid language sql immutable as $$ select ('c4000000-0000-0000-0000-00000000000' || n)::uuid $$;
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, first_name, last_name, email, status) select pg_temp.w(n), 'Zwage' || n, 'Third', 'w' || n || '@example.test', 'active' from generate_series(1, 5) n;
alter table hr.staff_profiles enable trigger staff_status_guard;
select pg_temp.as('b0000000-0000-0000-0000-000000000001');
insert into t select 'ws', (public.hr_admin_schedule_save(null, '{"name":"ZZ Salary and overtime","frequency":"fortnightly","anchorDate":"2026-01-05","payDateOffsetDays":3}'))->>'id';
select pg_temp.su();
insert into t select 'wp', id from hr.pay_periods where schedule_id = pg_temp.v('ws') and end_date < hr.local_date(now()) - 30 order by start_date desc limit 1;
insert into t select 'w0', start_date from hr.pay_periods where id = pg_temp.v('wp');
insert into t select 'wc', id from hr.pay_periods where schedule_id = pg_temp.v('ws') and end_date >= hr.local_date(now()) order by start_date limit 1;
delete from hr.optional_holiday_requests where true; delete from hr.public_holidays where holiday_date between pg_temp.d('w0') and pg_temp.d('w0') + 13;
-- 1 salary without punches, 2 the same with a day of unpaid leave, 3 a salary from the second Monday, 4 and 5 hourly
insert into hr.employment(profile_id, job_title, employment_type, joining_date) select pg_temp.w(n), 'Trainer', 'full_time', case n when 3 then pg_temp.d('w0') + 7 else date '2026-01-05' end from generate_series(1, 5) n on conflict (profile_id) do update set joining_date = excluded.joining_date, employment_type = excluded.employment_type;
insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) select pg_temp.w(n), pg_temp.v('ws'), case when n < 4 then 'salary' else 'hourly' end, case when n < 4 then 78000 else 50 end, 40 from generate_series(1, 5) n on conflict (profile_id) do update set pay_schedule_id = excluded.pay_schedule_id, pay_basis = excluded.pay_basis, rate = excluded.rate, ordinary_hours_week = excluded.ordinary_hours_week;
insert into hr.leave_requests(id, profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, created_by) select 'd4000000-0000-0000-0000-000000000001', pg_temp.w(2), t.id, pg_temp.d('w0') + 1, pg_temp.d('w0') + 1, 'hours', 8, 8, 'approved', 'b0000000-0000-0000-0000-000000000001' from hr.leave_types t where t.code = 'unpaid';
-- 4: ten days, the first Wednesday two hours longer; 5: a Saturday on top, and one long day with a short one
select pg_temp.shift(pg_temp.w(4), pg_temp.d('w0') + d, '09:00', case d when 2 then '19:00' else '17:00' end) from unnest(array[0, 1, 2, 3, 4, 7, 8, 9, 10, 11]) d;
select pg_temp.shift(pg_temp.w(5), pg_temp.d('w0') + d, '09:00', case d when 0 then '19:00' when 1 then '15:00' when 5 then '12:00' else '17:00' end) from unnest(array[0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11]) d;
create function pg_temp.ws(n integer, p text default 'wp') returns jsonb language sql stable as $$ select hr.timesheet_state(pg_temp.v(p), pg_temp.w(n)) $$;
create function pg_temp.wd(n integer, p_item text) returns text language sql stable as $$ select string_agg((l.day - pg_temp.d('w0')) || '=' || l.hours, ' ' order by l.day) from hr.period_day_lines(pg_temp.v('wp'), pg_temp.w(n)) l where l.pay_item = p_item $$;
select is((select array[s->>'state', s->>'problems', s->>'problemDays'] from pg_temp.ws(1) s), array['ready', '[]', '[]'], 'a salary without punches is ready: nothing is missing');
select is(pg_temp.ws(4)->>'state', 'ready', 'hourly with all hours is ready');
select is((select count(*) from jsonb_array_elements(hr.xero_hours_json(pg_temp.v('wp'), 'b0000000-0000-0000-0000-000000000001')->'staff') s where s->>'state' = 'look'), 0::bigint, '...and nobody stops the pay period');
select is(pg_temp.ws(1, 'wc')->>'state', 'look', 'a pay period that has not ended is not ready, for a salary too');
update hr.employee_pay set rate = null where profile_id = pg_temp.w(1); select is(pg_temp.ws(1)->'problems' ? 'rate', true, '...and so does no salary'); update hr.employee_pay set rate = 78000 where profile_id = pg_temp.w(1);
update hr.employee_pay set pay_basis = 'hourly' where profile_id = pg_temp.w(1); select is((select array[s->>'state', s->'problems'->>0] from pg_temp.ws(1) s), array['look', 'hours'], 'paid by the hour, the same person is short'); update hr.employee_pay set pay_basis = 'salary' where profile_id = pg_temp.w(1);
select hr.accrue_period(pg_temp.v('wp'), pg_temp.w(n)) from generate_series(1, 4) n;
select is((select array_agg(l.hours order by l.profile_id) from hr.leave_ledger l join hr.leave_types t on t.id = l.leave_type_id where t.code = 'annual' and l.period_id = pg_temp.v('wp') and l.profile_id = any(array[pg_temp.w(1), pg_temp.w(2), pg_temp.w(3), pg_temp.w(4)])),
 (select array[round(p.hours_per_year / (s.ordinary_hours_week * 52) * 80, 2), round(p.hours_per_year / (s.ordinary_hours_week * 52) * 72, 2), round(p.hours_per_year / (s.ordinary_hours_week * 52) * 40, 2), round(p.hours_per_year / (s.ordinary_hours_week * 52) * 80, 2)] from hr.settings s, hr.leave_types t, lateral hr.policy_for(t.id, pg_temp.d('w0') + 13) p where s.id and t.code = 'annual'),
 'annual leave of a salary: on 80 normal hours without punches, on 72 after a day of unpaid leave, on 40 from the second week; hourly on 80, never on overtime');
select is(array[pg_temp.wd(4, 'Overtime'), pg_temp.wd(4, 'Ordinary')], array['2=2.00', '0=8.00 1=8.00 2=8.00 3=8.00 4=8.00 7=8.00 8=8.00 9=8.00 10=8.00 11=8.00'], 'two hours of overtime sit on the long Wednesday, and every other day is as normal');
select is(array[pg_temp.wd(5, 'Overtime'), pg_temp.wd(5, 'Ordinary')], array['5=3.00', '0=10.00 1=6.00 2=8.00 3=8.00 4=8.00 7=8.00 8=8.00 9=8.00 10=8.00 11=8.00'], 'the latest day that was longer than normal first: the Saturday, not the Monday two hours were made up for');
select pg_temp.punch(pg_temp.w(1), 'punch_in', pg_temp.mel(pg_temp.d('w0') || ' 09:00'));
select is((select array[s->>'state', s->'problems'->>0] from pg_temp.ws(1) s), array['look', 'punch_out'], 'a missing punch-out of a salary still needs a look');

-- who may
select pg_temp.as('b0000000-0000-0000-0000-000000000002');
select throws_ok($$select public.hr_admin_payroll(pg_temp.zp(7))$$, '42501', null, 'only an Admin sees the payroll details');
select throws_ok($$select public.hr_admin_payroll_save(pg_temp.zp(7), '{"rate":"99"}')$$, '42501', null, '...or saves them');
select throws_ok($$select 1 from hr.employee_payroll$$, '42501', null, '...and nobody reads the tables');
select throws_ok($$select 1 from hr.employee_pay_extras$$, '42501', null, '...neither of them');
select throws_ok($$select public.hr_xero_super_context(pg_temp.zp(7))$$, '42501', null, 'the fund''s bank account is for the Xero function only');
select pg_temp.su();
select is((select count(*) from pg_proc p where p.prokind = 'f' and p.pronamespace in ('public'::regnamespace, 'hr'::regnamespace) and p.proname ~ '^(hr_admin_payroll|payroll_)' and has_function_privilege('anon', p.oid, 'execute')), 0::bigint, 'nobody without a sign-in either');
select is((select count(*) from information_schema.columns where table_schema = 'hr' and column_name ~ 'tfn|tax_file'), 0::bigint, 'no column of HR holds a tax file number');
select is((select count(*) from hr.staff_audit where detail::text ~ '12345321|76543210'), 0::bigint, 'no bank account in the audit log');
insert into hr.employee_payroll(profile_id) values (pg_temp.zp(8)) on conflict do nothing;
select lives_ok($$select hr.staff_anonymise(pg_temp.zp(7))$$, 'retention');
select is((select count(*) from hr.employee_payroll where profile_id = pg_temp.zp(7)), 0::bigint, '...removes the payroll record');

select * from finish();
rollback;
