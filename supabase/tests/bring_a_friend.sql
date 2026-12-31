begin;
-- BRING-A-FRIEND (owner 2026-12-24): the switch, who counts, when a credit is ready, the money, and privacy, checked in the database.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Set skyline.allow_hosted to on only for an approved, rolled-back hosted test.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
set local session_replication_role = replica;
do $c$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'friend\_%' loop execute format('delete from public.%I', t); end loop; delete from public.guest_link_hits where bucket like 'friend:%'; end $c$;

-- people: 1 Admin, 2 other staff, 3 the RTO Manager, 4 the CEO; students 11 and 12 (current), 13 withdrew, 14 is also an agent, 15 of another organisation, 21 an agent
create or replace function pg_temp.u(k text, n int) returns uuid language sql immutable as $$ select ('5f0000' || k || '-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select pg_temp.u('00', n), 'zz.friend' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from unnest(array[1, 2, 3, 4, 11, 12, 13, 14, 15, 21]) n;
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('zz-friend-1', 'Zz Friend Admin', 'zz.friend1@example.test', 'Admin', 'Active', pg_temp.u('00', 1), false, false), ('zz-friend-2', 'Zz Friend Editor', 'zz.friend2@example.test', 'Editor', 'Active', pg_temp.u('00', 2), false, false),
 ('zz-friend-3', 'Zz Friend Manager', 'zz.friend3@example.test', 'Editor', 'Active', pg_temp.u('00', 3), false, true), ('zz-friend-4', 'Zz Friend Ceo', 'zz.friend4@example.test', 'Admin', 'Active', pg_temp.u('00', 4), false, false);
insert into public.cms_permissions(user_id, permission) values (pg_temp.u('00', 4), 'finance.ceo');
insert into public.tenants(id, slug, name) values (pg_temp.u('aa', 1), 'zz-friend-other', 'Zz Other RTO');
insert into public.agencies(id, name, code) values (pg_temp.u('ab', 1), 'Zz Friend Agency', 'ZZ-FRIEND');
insert into public.portal_profiles(id, auth_user_id, full_name, email) select pg_temp.u('ac', n), pg_temp.u('00', n), 'Zz Person ' || n, 'zz.friend' || n || '@example.test' from unnest(array[11, 12, 13, 14, 21]) n;
select pg_temp.rto(pg_temp.u('aa', 1)::text);
insert into public.portal_profiles(id, auth_user_id, full_name, email) values (pg_temp.u('ac', 15), pg_temp.u('00', 15), 'Zz Person 15', 'zz.friend15@example.test');
select pg_temp.rto();
create temp table direct as select id from public.agencies where is_direct limit 1;
insert into public.enrollment_students(id, agency_id, full_name, email, phone, date_of_birth, student_number, tenant_id, residency_status, created_at) values
 (pg_temp.u('ad', 11), pg_temp.u('ab', 1), 'Asha Zzinviter', 'asha.f@example.test', '+61400110011', '2000-01-01', 'ZZF011', null, 'international', now() - interval '1 year'),
 (pg_temp.u('ad', 12), (select id from direct), 'Ben Zzinviter', 'ben.f@example.test', '+61400110012', '2000-01-02', 'ZZF012', null, 'australian_citizen', now() - interval '1 year'),
 (pg_temp.u('ad', 13), (select id from direct), 'Cal Zzleft', 'cal.f@example.test', '+61400110013', '2000-01-03', 'ZZF013', null, 'australian_citizen', now() - interval '1 year'),
 (pg_temp.u('ad', 14), (select id from direct), 'Dee Zzagent', 'dee.f@example.test', '+61400110014', '2000-01-04', 'ZZF014', null, 'australian_citizen', now() - interval '1 year');
select pg_temp.rto(pg_temp.u('aa', 1)::text);
insert into public.agencies(id, name, code) values (pg_temp.u('ab', 15), 'Zz Friend Agency', 'ZZ-FRIEND'); -- each RTO keeps its own record of an agency
insert into public.enrollment_students(id, agency_id, full_name, email, phone, date_of_birth, student_number, tenant_id, residency_status, created_at) values
 (pg_temp.u('ad', 15), pg_temp.u('ab', 15), 'Eve Zzother', 'eve.f@example.test', '+61400110015', '2000-01-05', 'ZZF015', pg_temp.u('aa', 1), 'australian_citizen', now() - interval '1 year');
select pg_temp.rto('');
insert into public.agents(id, business_id, full_name, email, status) values (pg_temp.u('af', 14), pg_temp.u('ab', 1), 'Dee Zzagent', 'dee.f@example.test', 'Active');
insert into public.agency_memberships(user_id, agency_id, role, student_id, status) select pg_temp.u('ac', n), pg_temp.u('ab', case n when 15 then 15 else 1 end), 'student', pg_temp.u('ad', n), 'Active' from unnest(array[11, 12, 13, 14, 15]) n;
insert into public.agency_memberships(user_id, agency_id, role, status) values (pg_temp.u('ac', 21), pg_temp.u('ab', 1), 'agent', 'Active');
select pg_temp.rto();
insert into public.cms_courses(id, slug, code, name, status) values ('zz-friend-course', 'zz-friend-course', 'ZZF', 'Zz Friend Course', 'Draft');
insert into public.course_intakes(id, course_id, start_date, label) values (pg_temp.u('a0', 1), 'zz-friend-course', current_date - 60, 'Zz Friend intake'); -- the classes belong to it
select pg_temp.rto(pg_temp.u('aa', 1)::text);
insert into public.cms_courses(id, slug, code, name, status) values ('zz-friend-course-15', 'zz-friend-course', 'ZZF', 'Zz Friend Course', 'Draft');
select pg_temp.rto('');
insert into public.intake_enrolments(id, intake_id, student_id, status, course_id, course_start_date, enrolled_on) select pg_temp.u('ae', n), pg_temp.u('a0', case n when 15 then 15 else 1 end), pg_temp.u('ad', n), case when n = 13 then 'withdrawn' else 'active' end, case n when 15 then 'zz-friend-course-15' else 'zz-friend-course' end, current_date - 60, current_date - 60 from unnest(array[11, 12, 13, 14, 15]) n;
select pg_temp.rto();
insert into public.enrollment_applications(id, agency_id, student_id, status, submitted_at) values (pg_temp.u('be', 912), (select id from direct), pg_temp.u('ad', 12), 'enrolled', now() - interval '1 year');
update public.intake_enrolments set application_id = pg_temp.u('be', 912) where id = pg_temp.u('ae', 12);
set local session_replication_role = origin;

create or replace function pg_temp.be(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', case when n is null then '{}' else jsonb_build_object('sub', pg_temp.u('00', n), 'role', 'authenticated', 'aal', 'aal1')::text end, true); perform set_config('skyline.view_switch', '', true); end $$;
create or replace function pg_temp.join(p_code text, p_name text, p_phone text, p_more jsonb default '{}') returns jsonb language plpgsql as $$
begin return public.friend_join(jsonb_build_object('code', p_code, 'name', p_name, 'phone', p_phone, 'local', 'true', 'agent', 'false', 'consent', 'true') || p_more); end $$;
-- a friend's own record moves on, the way the application, class roll and payments move it
create or replace function pg_temp.friend(n int, p_name text, p_phone text, p_step text, p_direct boolean default true, p_residency text default 'australian_citizen', p_more jsonb default '{}') returns void language plpgsql as $$
begin
  insert into public.enrollment_students(id, agency_id, full_name, email, phone, date_of_birth, residency_status, created_at, details) values (pg_temp.u('bd', n), case when p_direct then (select id from direct) else pg_temp.u('ab', 1) end, p_name,
    coalesce(p_more->>'email', 'zz.new' || n || '@example.test'), p_phone, coalesce(p_more->>'dob', '2003-03-03')::date, p_residency, clock_timestamp(), jsonb_build_object('usi_number', p_more->>'usi')) on conflict (id) do update set agency_id = excluded.agency_id, residency_status = excluded.residency_status;
  if p_step in ('applied', 'enrolled', 'class', 'paid', 'both') then
    insert into public.enrollment_applications(id, agency_id, student_id, status, submitted_at) values (pg_temp.u('be', n), (select agency_id from public.enrollment_students where id = pg_temp.u('bd', n)), pg_temp.u('bd', n), 'submitted', now()) on conflict (id) do nothing; end if;
  if p_step in ('enrolled', 'class', 'paid', 'both') then
    insert into public.intake_enrolments(id, intake_id, student_id, status, course_id, enrolled_on) values (pg_temp.u('bf', n), pg_temp.u('a0', 1), pg_temp.u('bd', n), 'active', 'zz-friend-course', current_date) on conflict (id) do nothing; end if;
  if p_step in ('class', 'both') then
    insert into public.intake_batches(id, intake_id, code, course_id) values (pg_temp.u('a1', n), pg_temp.u('a0', 1), 'ZZFR' || n, (select c.id from public.cms_courses c where c.tenant_id = current_setting('zz.slit')::uuid order by c.id limit 1)) on conflict (id) do nothing;
    insert into public.lms_attendance_register(id, class_date, state, intake_id, batch_id, unit_batch_id) values (pg_temp.u('b1', n), current_date, 'final', pg_temp.u('a0', 1), pg_temp.u('a1', n), pg_temp.u('a2', n)) on conflict (id) do nothing;
    insert into public.lms_attendance_marks(register_id, enrolment_id, status) values (pg_temp.u('b1', n), pg_temp.u('bf', n), 'present') on conflict do nothing; end if;
  if p_step in ('paid', 'both') then
    insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, invoice_number, due_date, total_cents, paid_cents, balance_cents, kind) values (pg_temp.u('b2', n), pg_temp.u('bd', n), pg_temp.u('bf', n), 'zz-friend-course', 'ZZF-FEE-' || n, current_date, 50000, 50000, 0, 'tuition') on conflict (id) do nothing;
    insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, status, paid_at, student_id, intake_enrolment_id, ledger, reconciled_at, source) values (pg_temp.u('b3', n), 'other', pg_temp.u('b3', n), 'First fee', 50000, 50000, 'paid', now(), pg_temp.u('bd', n), pg_temp.u('bf', n), true, now(), 'manual') on conflict (id) do nothing;
    insert into public.payment_allocations(payment_id, invoice_id, amount_cents) select pg_temp.u('b3', n), pg_temp.u('b2', n), 50000 where not exists (select 1 from public.payment_allocations where payment_id = pg_temp.u('b3', n)); end if;
end $$;
create or replace function pg_temp.bill(n int, k int, p_cents bigint, p_days int) returns void language plpgsql as $$
begin
  insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, kind) values (pg_temp.u('c1', k), pg_temp.u('ad', n), pg_temp.u('ae', n), 'zz-friend-course', 'ZZF-' || lpad(k::text, 3, '0'), current_date, current_date + p_days, 'tuition');
  insert into public.student_invoice_items(invoice_id, description, fee_type, unit_cents, total_cents) values (pg_temp.u('c1', k), 'Tuition', 'tuition', p_cents, p_cents); perform public.student_invoice_recalc(pg_temp.u('c1', k)); end $$;
create or replace function pg_temp.st(p_name text, n int default 11) returns text language sql as $$ select state || coalesce(':' || reason, '') from public.friend_invites where first_name = p_name and inviter_id = pg_temp.u('ad', n) $$;
create or replace function pg_temp.id(p_name text, n int default 11) returns uuid language sql as $$ select id from public.friend_invites where first_name = p_name and inviter_id = pg_temp.u('ad', n) $$;
create or replace function pg_temp.look(p_name text, n int default 11) returns text language plpgsql as $$ begin perform skyline_private.friend_refresh(pg_temp.id(p_name, n)); return pg_temp.st(p_name, n); end $$;
create or replace function pg_temp.ceo(p_name text, p_decision text default 'approve', n int default 11) returns text language plpgsql as $$
begin perform pg_temp.be(4); perform public.finance_approval_decide((select id from public.finance_approvals where subject_type = 'friend_credit' and subject_id = pg_temp.id(p_name, n) and status = 'pending'), p_decision, case when p_decision <> 'approve' then 'Zz reason' end);
  perform pg_temp.be(1); return pg_temp.st(p_name, n); end $$;
create or replace function pg_temp.bal(k int) returns bigint language sql as $$ select balance_cents from public.student_invoices where id = pg_temp.u('c1', k) $$;

-- 1. Off by default: nobody sees it and every function refuses
select pg_temp.be(1);
select is(public.friend_state(), '{"on": false, "role": "admin", "canSwitch": true}'::jsonb, 'OFF: off by default; an Admin can only turn it on');
select throws_ok('select public.friend_list()', '42501', 'Bring a friend is switched off.', 'OFF: the staff list refuses');
select throws_ok($$select public.friend_get(gen_random_uuid())$$, '42501', 'Bring a friend is switched off.', 'OFF: a friend refuses');
select throws_ok($$select public.friend_credit_decide(gen_random_uuid(), 'approve')$$, '42501', 'Bring a friend is switched off.', 'OFF: approving refuses');
select throws_ok($$select public.friend_credit_amount(gen_random_uuid(), '10', 'why')$$, '42501', 'Bring a friend is switched off.', 'OFF: changing an amount refuses');
select throws_ok($$select public.friend_looked(gen_random_uuid())$$, '42501', 'Bring a friend is switched off.', 'OFF: looked at refuses');
select throws_ok($$select public.friend_stop(gen_random_uuid())$$, '42501', 'Bring a friend is switched off.', 'OFF: stop refuses');
select pg_temp.be(11);
select is(public.friend_state(), '{"on": false, "role": null, "canSwitch": false}'::jsonb, 'OFF: a student learns nothing');
select throws_ok('select public.friend_mine()', '42501', 'Bring a friend is not open.', 'OFF: the student screen refuses');
select throws_ok('select public.friend_switch(true)', '42501', 'You do not have access to this.', 'OFF: a student cannot turn it on');
insert into public.friend_links(student_id, code) values (pg_temp.u('ad', 11), 'BF00000000A1'), (pg_temp.u('ad', 12), 'BF00000000A2'), (pg_temp.u('ad', 13), 'BF00000000A3'), (pg_temp.u('ad', 14), 'BF00000000A4');
select is(public.friend_page('BF00000000A1'), '{"open": false}'::jsonb, 'OFF: the friend page is not open');
select throws_ok($$select pg_temp.join('BF00000000A1', 'Zz Off', '+61400990001')$$, 'P0002', 'This page is not open.', 'OFF: the friend form refuses');
select doesnt_match(public.friend_tick(), 'checked [1-9]', 'OFF: the daily run checks nobody');

-- 2. Settings
select pg_temp.be(2);
select throws_ok('select public.friend_settings_get()', '42501', 'You do not have access to this.', 'SETTINGS: other staff have no access');
select pg_temp.be(3);
select throws_ok($$select public.friend_settings_save('{"amount":"100","maxPerYear":"3","rememberDays":"90"}')$$, '42501', 'Only an Admin can do this.', 'SETTINGS: the RTO Manager reads, an Admin saves');
select pg_temp.be(1);
select throws_ok('select public.friend_switch(true)', '22023', null, 'SETTINGS: it cannot be turned on without an amount');
select throws_ok(format($$select public.friend_settings_save(jsonb_build_object('amount', %L, 'maxPerYear', '3', 'rememberDays', '90'))$$, v), '22023', 'Write an amount from $1 to $5,000.', 'AMOUNT: refused: "' || coalesce(v, 'empty') || '"') from unnest(array['0', '', 'abc', '5001', '-5', '1e3', '0.99', '5000.01', '10.555', null]) v;
select is(public.friend_settings_save('{"amount":"5000","maxPerYear":"3","rememberDays":"90"}')->>'amountCents', '500000', 'AMOUNT: $5,000 is allowed');
select is(public.friend_settings_save('{"amount":"1","maxPerYear":"3","rememberDays":"90"}')->>'amountCents', '100', 'AMOUNT: $1 is allowed');
select throws_ok($$select public.friend_settings_save('{"amount":"300","maxPerYear":"0","rememberDays":"90"}')$$, '22023', null, 'SETTINGS: 0 friends each year is refused');
select throws_ok($$select public.friend_settings_save('{"amount":"300","maxPerYear":"3","rememberDays":"400"}')$$, '22023', null, 'SETTINGS: 400 days is refused');
select throws_ok($$select public.friend_settings_save('{"amount":"300","maxPerYear":"3","rememberDays":"90","who":"all"}')$$, '22023', null, 'OVERSEAS: locked without the signed confirmation');
select throws_ok($$select public.friend_confirm_sign('c.pdf', 'application/pdf', encode('%PDF-1.4' || repeat('x', 200)::bytea, 'base64'), 'Zz Name', true)$$, '42501', 'Only the RTO Manager can sign this.', 'OVERSEAS: an Admin cannot sign it');
select lives_ok($$select public.friend_settings_save('{"amount":"300","maxPerYear":"3","rememberDays":"90"}')$$, 'SETTINGS: saved');
select is(public.friend_switch(true)->>'on', 'true', 'SWITCH: an Admin turns it on');
select ok(not exists (select 1 from public.system_tick_tasks where task = 'bring-a-friend') and position('''bring-a-friend''' in pg_get_functiondef('public.system_tick()'::regprocedure)) = 0, 'TASKS-REMOVED: the bring-a-friend daily run is not on the timer (removed by the owner 2026-12-30, to be defined again)');

-- 3. Who may invite, and what each person sees
select pg_temp.be(11);
select is(public.friend_state()->>'role', 'student', 'ACCESS: a current student');
select is(public.friend_mine()->>'code', 'BF00000000A1', 'ACCESS: the student has one code');
select throws_ok('select public.friend_list()', '42501', 'You do not have access to this.', 'ACCESS: a student cannot open the staff list');
select throws_ok('select public.friend_settings_get()', '42501', 'You do not have access to this.', 'ACCESS: a student cannot read the settings');
select throws_ok('select * from public.friend_invites', null, null, 'ACCESS: no table can be read directly') from (select set_config('role', 'authenticated', true)) x;
select set_config('role', 'postgres', true);
select pg_temp.be(13); select throws_ok('select public.friend_mine()', '42501', null, 'ACCESS: a student who left is refused');
select pg_temp.be(14); select throws_ok('select public.friend_mine()', '42501', null, 'ACCESS: an agent with a student login is refused');
select pg_temp.be(15); select throws_ok('select public.friend_mine()', '42501', null, 'ACCESS: a student of another organisation is refused');
select pg_temp.be(21); select throws_ok('select public.friend_mine()', '42501', null, 'ACCESS: an agent is refused');
select pg_temp.be(2); select throws_ok('select public.friend_list()', '42501', null, 'ACCESS: other staff are refused');
select pg_temp.be(null);
select is(public.friend_page('BF00000000A3'), '{"open": false}'::jsonb, 'PAGE: the link of a student who left is not open');
select is(public.friend_page('BFFFFFFFFFFF'), '{"open": false}'::jsonb, 'PAGE: an unknown code looks the same as a closed page');
select is(public.friend_page('BF00000000A1') - 'courses', '{"open": true, "firstName": "Asha", "wording": "SLIT can call or text me. I know Asha may get money off their fees if I join.", "rememberDays": 90}'::jsonb, 'PAGE: only the first name of the student');
select ok(not has_function_privilege('anon', 'public.friend_join(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.friend_join(jsonb)', 'execute'), 'PAGE: the form works only through the human check');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and p.proname like 'friend\_%' and p.proname <> 'friend_page' and has_function_privilege('anon', p.oid, 'execute')), 0::bigint, 'ACCESS: no other function is open to visitors');

-- 4. A friend joins
select throws_ok($$select pg_temp.join('BF00000000A1', 'Finn Zznew', '+61400220001', '{"consent":"false"}')$$, '22023', 'Tick the box so we may contact you.', 'JOIN: the yes is needed');
select throws_ok($$select pg_temp.join('BF00000000A1', '', '+61400220001')$$, '22023', 'Write your name.', 'JOIN: the name is needed');
select throws_ok($$select pg_temp.join('BF00000000A1', 'Finn Zznew', 'abc')$$, '22023', 'Write your mobile number.', 'JOIN: the mobile is needed');
select throws_ok($$select pg_temp.join('BF00000000A1', 'Finn Zznew', '+61400220001', '{"agent":""}')$$, '22023', 'Tell us if you have an agent.', 'JOIN: the agent answer is needed');
select is(pg_temp.join('BF00000000A1', 'Finn Zznew', '0400 220 001'), '{"ok": true}'::jsonb, 'JOIN: a new friend');
select is(pg_temp.st('Finn'), 'waiting', 'JOIN: the credit waits');
select is((select l.may_contact and k.wording like 'SLIT can call or text me.%Asha%' from public.social_leads l join public.social_consents k on k.lead_id = l.id join public.friend_invites i on i.lead_id = l.id where i.first_name = 'Finn'), true, 'JOIN: a lead with the words the friend agreed to, while Social is off');
select is(pg_temp.join('BF00000000A1', 'Finn Zznew', '0400 220 001'), '{"ok": true}'::jsonb, 'JOIN: the same number again gives the same answer');
select is((select count(*) from public.friend_invites where first_name = 'Finn'), 1::bigint, 'JOIN: and does not count twice');
select is(pg_temp.join('BF00000000A1', 'Old Zzstudent', '+61400110012'), '{"ok": true}'::jsonb, 'JOIN: a number SLIT knows gives the same answer');
select is(pg_temp.st('Old'), 'no_credit:known', 'WHO: a friend who was already a student gives no credit');
select is(pg_temp.join('BF00000000A1', 'Selfie Zz', '+61400110011'), '{"ok": true}'::jsonb, 'JOIN: own number gives the same answer');
select is(pg_temp.st('Selfie'), 'no_credit:self', 'WHO: own details give no credit');
select lives_ok($$select pg_temp.join('BF00000000A2', 'Finn Zznew', '+61400220001')$$, 'JOIN: a second student invites the same friend');
select is(pg_temp.st('Finn', 12), 'no_credit:other_first', 'WHO: one friend counts for the first student only');
select lives_ok($$select pg_temp.join('BF00000000A1', 'Agi Zznew', '+61400220003', '{"agent":"true"}')$$, 'JOIN: a friend with an agent');
select is(pg_temp.st('Agi'), 'no_credit:agent', 'WHO: a friend with an agent gives no credit');
select lives_ok($$select pg_temp.join('BF00000000A1', 'Ovi Zznew', '+61400220004', '{"local":"false"}')$$, 'JOIN: an overseas friend can still ask');
select is(pg_temp.st('Ovi'), 'no_credit:overseas', 'WHO: an overseas friend gives no credit');
insert into public.social_leads(name, phone) values ('Leo Zzlead', '+61400220005');
select lives_ok($$select pg_temp.join('BF00000000A1', 'Leo Zzlead', '+61400220005')$$, 'JOIN: somebody who already asked SLIT');
select is(pg_temp.st('Leo'), 'no_credit:known', 'WHO: an earlier lead gives no credit');
select skyline_private.social_stop_lead((select id from public.social_leads where phone = '+61400220005'), 'link');
select lives_ok($$select pg_temp.join('BF00000000A1', 'Leo Zzlead', '+61400220005')$$, 'STOP: their number is typed again');
select is((select may_contact from public.social_leads where phone = '+61400220005'), false, 'STOP: stop means stop');

-- 5. The amount of the day the friend joined
select pg_temp.be(1);
select lives_ok($$select public.friend_settings_save('{"amount":"450","maxPerYear":"3","rememberDays":"90"}')$$, 'AMOUNT: Settings change after the friend joined');
select lives_ok($$select pg_temp.join('BF00000000A1', 'Gia Zznew', '+61400220006')$$, 'JOIN: a later friend');
select is((select array_agg(amount_cents order by joined_at, first_name) from public.friend_invites where first_name in ('Finn', 'Gia') and inviter_id = pg_temp.u('ad', 11)), array[30000, 45000], 'AMOUNT: the first friend keeps the first amount');
select throws_ok($$update public.friend_invites set joined_amount_cents = 1000 where first_name = 'Finn'$$, '55000', null, 'AMOUNT: the joined amount can never change');

-- 6. The stage comes from the application by itself; ready needs a class and a cleared payment
set local session_replication_role = replica; select pg_temp.friend(1, 'Finn Zznew', '+61400220001', 'applied'); set local session_replication_role = origin;
select is(pg_temp.look('Finn'), 'waiting', 'STAGE: applied'); select is((select stage from public.friend_invites where id = pg_temp.id('Finn')), 'applied', 'STAGE: applied is read from the application');
set local session_replication_role = replica; select pg_temp.friend(1, 'Finn Zznew', '+61400220001', 'enrolled'); set local session_replication_role = origin;
select pg_temp.look('Finn'); select is((select stage from public.friend_invites where id = pg_temp.id('Finn')), 'enrolled', 'STAGE: enrolled');
select throws_ok(format($$select public.friend_credit_decide(%L, 'approve')$$, pg_temp.id('Finn')), '22023', null, 'READY: no approval before class and payment');
set local session_replication_role = replica; select pg_temp.friend(1, 'Finn Zznew', '+61400220001', 'class'); set local session_replication_role = origin;
select is(pg_temp.look('Finn'), 'waiting', 'READY: a class without a payment is not enough'); select is((select stage from public.friend_invites where id = pg_temp.id('Finn')), 'started', 'STAGE: started');
set local session_replication_role = replica; select pg_temp.friend(1, 'Finn Zznew', '+61400220001', 'paid'); set local session_replication_role = origin;
set local session_replication_role = replica; update public.payments set reconciled_at = null where id = pg_temp.u('b3', 1); set local session_replication_role = origin;
select is(pg_temp.look('Finn'), 'waiting', 'READY: a payment that has not cleared is not enough');
set local session_replication_role = replica; update public.payments set reconciled_at = now() where id = pg_temp.u('b3', 1); set local session_replication_role = origin;
select is(pg_temp.look('Finn'), 'ready', 'READY: a class and a cleared first fee');
set local session_replication_role = replica; select pg_temp.friend(6, 'Gia Zznew', '+61400220006', 'paid'); set local session_replication_role = origin; select is(pg_temp.look('Gia'), 'waiting', 'READY: a payment without a class is not enough');

-- 7. Who counts, found later from the application
select pg_temp.join('BF00000000A2', 'Hal Zznew', '+61400220007'); set local session_replication_role = replica; select pg_temp.friend(7, 'Hal Zznew', '+61400220007', 'applied', false); set local session_replication_role = origin; select is(pg_temp.look('Hal', 12), 'no_credit:agent', 'WHO: an agent added before starting gives no credit');
select pg_temp.join('BF00000000A2', 'Ivy Zznew', '+61400220008'); set local session_replication_role = replica; select pg_temp.friend(8, 'Ivy Zznew', '+61400220008', 'both', true, 'international'); set local session_replication_role = origin; select is(pg_temp.look('Ivy', 12), 'no_credit:overseas', 'WHO: the passport shows an overseas friend');
select pg_temp.join('BF00000000A2', 'Jon Zznew', '+61400220009'); set local session_replication_role = replica; select pg_temp.friend(9, 'Asha Zzinviter', '+61400220009', 'both', true, 'australian_citizen', '{"dob":"2000-01-01"}'); set local session_replication_role = origin; select is(pg_temp.look('Jon', 12), 'no_credit:known', 'WHO: the same name and date of birth as an older student');
select pg_temp.join('BF00000000A2', 'Kim Zznew', '+61400220010');
set local session_replication_role = replica; update public.enrollment_students set details = '{"usi_number":"ZZUSI23456"}' where id = pg_temp.u('ad', 11); set local session_replication_role = origin;
set local session_replication_role = replica; select pg_temp.friend(10, 'Kim Zznew', '+61400220010', 'both', true, 'australian_citizen', '{"usi":"ZZUSI23456"}'); set local session_replication_role = origin; select is(pg_temp.look('Kim', 12), 'no_credit:known', 'WHO: the same USI as an older student');
select pg_temp.join('BF00000000A2', 'Lou Zznew', '+61400220011'); set local session_replication_role = replica; select pg_temp.friend(11, 'Ben Zzinviter', '+61400220011', 'both', true, 'australian_citizen', '{"dob":"2000-01-02"}'); set local session_replication_role = origin; select is(pg_temp.look('Lou', 12), 'no_credit:self', 'WHO: the inviter under another phone');
select pg_temp.join('BF00000000A2', 'Nia Zznew', '+61400220012'); set local session_replication_role = replica; select pg_temp.friend(12, 'Nia Zznew', '+61400220012', 'both', true, null); set local session_replication_role = origin; select is(pg_temp.look('Nia', 12), 'waiting', 'WHO: no citizenship on the application yet = not ready');
set local session_replication_role = replica; update public.enrollment_students set residency_status = 'permanent_resident' where id = pg_temp.u('bd', 12); set local session_replication_role = origin;
select is(pg_temp.look('Nia', 12), 'ready', 'WHO: a permanent resident counts');

-- 8. Approval: an Admin, then the finance approver of credit notes; one credit only
select pg_temp.bill(11, 1, 20000, 5); select pg_temp.bill(11, 2, 80000, 35);
create temp table others as select count(*) n, sum(balance_cents) b, sum(credited_cents) c from public.student_invoices where student_id <> pg_temp.u('ad', 11);
select pg_temp.be(3); select throws_ok(format($$select public.friend_credit_decide(%L, 'approve')$$, pg_temp.id('Finn')), '42501', 'Only an Admin can do this.', 'APPROVE: only an Admin');
select pg_temp.be(11); select throws_ok(format($$select public.friend_credit_decide(%L, 'approve')$$, pg_temp.id('Finn')), '42501', null, 'APPROVE: a student cannot approve their own credit');
select throws_ok(format($$select public.friend_get(%L)$$, pg_temp.id('Finn', 12)), '42501', null, 'PRIVACY: a student cannot open a friend by calling the server');
select pg_temp.be(1);
select throws_ok(format($$select public.friend_credit_amount(%L, '5001', 'why')$$, pg_temp.id('Finn')), '22023', 'Write an amount from $1 to $5,000.', 'AMOUNT: one credit has the same limits');
select throws_ok(format($$select public.friend_credit_amount(%L, '350', '')$$, pg_temp.id('Finn')), '22023', 'Write the reason.', 'AMOUNT: a change needs a reason');
select is(public.friend_credit_amount(pg_temp.id('Finn'), '350', 'Zz helped a lot')->>'amountCents', '35000', 'AMOUNT: an Admin changes one credit');
select is((select jsonb_build_object('o', old_cents, 'n', new_cents, 'w', words, 'b', by_name) from public.friend_history where invite_id = pg_temp.id('Finn') and what = 'amount'), '{"o": 30000, "n": 35000, "w": "Zz helped a lot", "b": "Zz Friend Admin"}'::jsonb, 'AMOUNT: the old amount, the reason and the name are kept');
select is(public.friend_credit_decide(pg_temp.id('Finn'), 'approve')->>'state', 'finance', 'APPROVE: goes to the finance approver');
select is(public.friend_credit_decide(pg_temp.id('Finn'), 'approve')->>'state', 'finance', 'APPROVE: a double tap');
select is((select array_agg(role) from public.finance_approvals where subject_type = 'friend_credit' and subject_id = pg_temp.id('Finn')), array['ceo'], 'APPROVE: one request, for the CEO as for every credit note of a plan');
select throws_ok(format($$select public.friend_credit_amount(%L, '10', 'why')$$, pg_temp.id('Finn')), '22023', null, 'AMOUNT: fixed once it is with finance');
select is((select count(*) from public.finance_credit_notes where source_type = 'friend_credit'), 0::bigint, 'APPROVE: no credit note before the CEO');
select throws_ok(format($$select public.finance_approval_decide(%L, 'approve')$$, (select id from public.finance_approvals where subject_type = 'friend_credit' and status = 'pending')), '42501', null, 'APPROVE: an Admin without the CEO right cannot do the finance step');

-- 9. The money
select is(pg_temp.ceo('Finn'), 'used', 'MONEY: approved and used');
select is(array[pg_temp.bal(1), pg_temp.bal(2)], array[0, 65000]::bigint[], 'MONEY: a credit larger than the bill: never below $0, the rest comes off the next one');
select is((select array_agg(amount_cents order by amount_cents) from public.finance_credit_notes where source_type = 'friend_credit' and source_id = pg_temp.id('Finn') and status = 'applied' and number is not null and not refund_designated and freed_cents = 0), array[15000, 20000]::bigint[], 'MONEY: two numbered credit notes, nothing freed for a refund');
select is(public.friend_credit_decide(pg_temp.id('Finn'), 'approve')->>'state', 'used', 'MONEY: pressing Approve again makes no second credit');
select skyline_private.friend_apply(pg_temp.id('Finn')); select is((select sum(amount_cents) from public.friend_credit_uses), 35000::bigint, 'MONEY: still $350 in all');
select is((select row(count(*), sum(balance_cents), sum(credited_cents))::text from public.student_invoices where student_id <> pg_temp.u('ad', 11)), (select row(n, b, c)::text from others), 'MONEY: the bills of every other student did not change');
select throws_ok(format($$update public.friend_invites set amount_cents = 100 where id = %L$$, pg_temp.id('Finn')), '55000', null, 'MONEY: an approved credit never changes');
select pg_temp.be(11);
select is(public.friend_mine()->'savings', jsonb_build_object('savedCents', 35000, 'waitingCents', 0, 'restCents', 0, 'next', jsonb_build_object('number', 'ZZF-002', 'dueDate', current_date + 35, 'totalCents', 80000, 'toPayCents', 65000, 'creditCents', 15000)), 'SAVINGS: saved, and the next invoice with its credit line');
select is((select f - 'id' from jsonb_array_elements(public.friend_mine()->'friends') f where f->>'firstName' = 'Old'), '{"stage": "joined", "credit": "later", "firstName": "Old", "usedCents": 0, "amountCents": 30000}'::jsonb, 'PRIVACY: a friend SLIT already knew looks like any new friend');
select ok(public.friend_mine()::text !~* 'Zznew|22000|known|overseas|agent|asha\.f', 'PRIVACY: no family name, phone or reason');

-- 10. The agent's commission stays as if the student had paid it all
set local session_replication_role = replica;
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, status, paid_at, student_id, intake_enrolment_id, ledger, reconciled_at, source) values (pg_temp.u('c3', 1), 'other', pg_temp.u('c3', 1), 'Fee', 65000, 65000, 'paid', now(), pg_temp.u('ad', 11), pg_temp.u('ae', 11), true, now(), 'manual');
insert into public.payment_allocations(id, payment_id, invoice_id, amount_cents) values (pg_temp.u('c4', 1), pg_temp.u('c3', 1), pg_temp.u('c1', 2), 25000), (pg_temp.u('c4', 2), pg_temp.u('c3', 1), pg_temp.u('c1', 2), 40000);
set local session_replication_role = origin;
select is((select sum((c->>'cents')::bigint) from public.payment_allocations a cross join lateral jsonb_array_elements(public.acm_allocation_components(a.id)) c where a.payment_id = pg_temp.u('c3', 1)), 100000::numeric, 'COMMISSION: worked out on the full $1,000 of both bills, not on $650');
select is(public.acm_allocation_components((select id from public.payment_allocations where payment_id = pg_temp.u('b3', 1))), '[{"cents": 50000, "component": "tuition"}]'::jsonb, 'COMMISSION: a student without a friend credit: as before');
set local session_replication_role = replica; delete from public.payment_allocations where payment_id = pg_temp.u('c3', 1); delete from public.payments where id = pg_temp.u('c3', 1); set local session_replication_role = origin;

-- 11. Cancelled before use, told to an Admin after use
select pg_temp.be(1);
select is(public.friend_credit_decide(pg_temp.id('Nia', 12), 'approve')->>'state', 'finance', 'CANCEL: another credit is with finance');
select is(pg_temp.ceo('Nia', 'approve', 12), 'approved', 'CANCEL: approved, no bill to use it on yet');
select is((select restc from (select pg_temp.be(12)) x, lateral (select public.friend_mine()->'savings'->>'restCents' restc) y), '45000', 'SAVINGS: the rest waits for the next bill');
set local session_replication_role = replica; update public.intake_enrolments set status = 'withdrawn' where id = pg_temp.u('bf', 12); set local session_replication_role = origin;
select is(pg_temp.look('Nia', 12), 'cancelled:left', 'CANCEL: the friend withdrew before the credit was used');
select pg_temp.bill(12, 5, 90000, 3); select public.friend_tick(); select is(pg_temp.bal(5), 90000::bigint, 'CANCEL: a cancelled credit is never used');
set local session_replication_role = replica; update public.payments set amount_refunded_cents = 50000, status = 'refunded' where id = pg_temp.u('b3', 1); set local session_replication_role = origin;
select is(pg_temp.look('Finn'), 'used', 'REFUND: after use the credit stays'); select is(array[pg_temp.bal(1)], array[0]::bigint[], 'REFUND: no money is taken back by itself');
select pg_temp.be(1); select is(public.friend_get(pg_temp.id('Finn'))->>'lookReason', 'refunded', 'REFUND: an Admin is told');
select ok((select count(*) from jsonb_array_elements(public.approvals_waiting(false)) e where e->>'kind' = 'friend' and e->>'id' = pg_temp.id('Finn')::text) = 1, 'REFUND: it is in the existing list of things waiting');
select is(public.friend_looked(pg_temp.id('Finn'))->>'lookReason', null, 'REFUND: the Admin has looked');

-- 12. A credit on a later bill, the yearly limit, no credit, finance says no
set local session_replication_role = replica; select pg_temp.friend(6, 'Gia Zznew', '+61400220006', 'both'); set local session_replication_role = origin; select is(pg_temp.look('Gia'), 'ready', 'LATER: the next friend is ready');
select is(public.friend_credit_decide(pg_temp.id('Gia'), 'approve')->>'state', 'finance', 'FINANCE: asked'); select is(pg_temp.ceo('Gia', 'return'), 'ready', 'FINANCE: returned = back to the Admin');
select is(public.friend_credit_decide(pg_temp.id('Gia'), 'approve')->>'state', 'finance', 'FINANCE: asked again');
update public.friend_settings set enabled = false; select throws_ok($$select pg_temp.ceo('Gia')$$, '42501', 'Bring a friend is switched off.', 'OFF: the finance step refuses too'); update public.friend_settings set enabled = true;
select is(pg_temp.ceo('Gia'), 'used', 'LATER: used on the open bill'); select is(pg_temp.bal(2), 20000::bigint, 'LATER: $450 off');
select pg_temp.be(1);
select pg_temp.join('BF00000000A1', 'Pia Zznew', '+61400220013'); set local session_replication_role = replica; select pg_temp.friend(13, 'Pia Zznew', '+61400220013', 'both'); set local session_replication_role = origin; select is(pg_temp.look('Pia'), 'ready', 'YEAR: the third friend counts');
select throws_ok(format($$select public.friend_credit_decide(%L, 'no', '')$$, pg_temp.id('Pia')), '22023', 'Write the reason.', 'NO CREDIT: needs a reason');
select pg_temp.join('BF00000000A1', 'Quin Zznew', '+61400220014'); set local session_replication_role = replica; select pg_temp.friend(14, 'Quin Zznew', '+61400220014', 'both'); set local session_replication_role = origin; select is(pg_temp.look('Quin'), 'no_credit:limit', 'YEAR: one more than the yearly limit gives no credit');
select is(public.friend_credit_decide(pg_temp.id('Pia'), 'no', 'Zz not right')->>'state', 'no_credit', 'NO CREDIT: with a reason');
select pg_temp.be(11); select ok(public.friend_mine()::text !~ 'not right', 'PRIVACY: the student does not see why');

-- 13. A credit that waits for a bill; the student leaves; the daily run
select pg_temp.be(1);
select pg_temp.join('BF00000000A2', 'Rae Zznew', '+61400220015'); set local session_replication_role = replica; select pg_temp.friend(15, 'Rae Zznew', '+61400220015', 'both'); set local session_replication_role = origin; select pg_temp.look('Rae', 12);
set local session_replication_role = replica; update public.student_invoices set balance_cents = 0, paid_cents = 90000 where id = pg_temp.u('c1', 5); set local session_replication_role = origin;
select public.friend_credit_decide(pg_temp.id('Rae', 12), 'approve'); select is(pg_temp.ceo('Rae', 'approve', 12), 'approved', 'WAITS: no open bill, the credit waits');
select pg_temp.bill(12, 6, 10000, 9); select matches(public.friend_tick(), 'credits used 1', 'WAITS: the daily run uses it on the new bill'); select is((select row(used_cents, state)::text from public.friend_invites where id = pg_temp.id('Rae', 12)), '(10000,approved)', 'WAITS: the rest keeps waiting');
set local session_replication_role = replica; update public.intake_enrolments set status = 'withdrawn' where id = pg_temp.u('ae', 12); set local session_replication_role = origin;
select is(pg_temp.look('Rae', 12), 'used:student_left', 'LEFT: the student left'); select is((select dropped_cents from public.friend_invites where id = pg_temp.id('Rae', 12)), 35000, 'LEFT: the unused part ends, and staff see it');
set local session_replication_role = replica; update public.intake_enrolments set status = 'active' where id = pg_temp.u('ae', 12); set local session_replication_role = origin;

-- 14. The referral code of the enrolment form
create temp table su as select public.portal_self_register('student', '{"email":"zz.signup1@example.test","firstName":"Sam","lastName":"Zzcode","phone":"+61400220016","dateOfBirth":"2001-01-01","referralCode":"BF00000000A2"}') r;
select is((select (r->>'direct')::boolean from su), true, 'CODE: a friend code enrols directly, never with an agency'); select is(pg_temp.st('Sam', 12), 'waiting', 'CODE: the friend is linked to the student');
select lives_ok($$select public.portal_self_register('student', '{"email":"zz.signup2@example.test","firstName":"Tam","lastName":"Zzcode","phone":"+61400220017","dateOfBirth":"2001-01-01","referralCode":"BFFFFFFFFFFF"}')$$, 'CODE: an old friend code never stops an enrolment');
select throws_ok($$select public.portal_self_register('student', '{"email":"zz.signup3@example.test","firstName":"Uma","lastName":"Zzcode","phone":"+61400220018","dateOfBirth":"2001-01-01","referralCode":"NOPE"}')$$, '22023', null, 'CODE: an agency code is checked as before');
select pg_temp.join('BF00000000A2', 'Vic Zzcode', '+61400220019'); select public.portal_self_register('student', '{"email":"zz.signup4@example.test","firstName":"Vic","lastName":"Zzcode","phone":"+61400220020","dateOfBirth":"2001-01-01","referralCode":"BF00000000A2"}');
select is((select count(*) from public.friend_invites where first_name = 'Vic'), 1::bigint, 'CODE: the page and the enrolment are one friend');

-- 15. Overseas, privacy after 12 months, limits, other organisations
select pg_temp.be(3);
select throws_ok($$select public.friend_confirm_sign('c.exe', 'application/pdf', encode(repeat('x', 200)::bytea, 'base64'), 'Zz Manager', true)$$, '22023', 'Use a PDF, PNG or JPG file.', 'OVERSEAS: a file that is not a PDF is refused');
select throws_ok($$select public.friend_confirm_sign('c.pdf', 'application/pdf', encode('%PDF-1.4' || repeat('x', 200)::bytea, 'base64'), '', true)$$, '22023', null, 'OVERSEAS: a signature is needed');
select is(public.friend_confirm_sign('c.pdf', 'application/pdf', encode('%PDF-1.4' || repeat('x', 200)::bytea, 'base64'), 'Zz Manager', true)->'confirmation'->>'signedName', 'Zz Manager', 'OVERSEAS: the RTO Manager signs');
select throws_ok('update public.friend_confirmations set signed_name = $$x$$', '55000', null, 'OVERSEAS: a signed confirmation never changes');
select pg_temp.be(1); select is(public.friend_settings_save('{"amount":"450","maxPerYear":"3","rememberDays":"90","who":"all"}')->>'who', 'all', 'OVERSEAS: open after the signature');
select pg_temp.join('BF00000000A2', 'Wen Zznew', '+61400220021', '{"local":"false"}'); select is(pg_temp.st('Wen', 12), 'waiting', 'OVERSEAS: now an overseas friend can count');
set local session_replication_role = replica; update public.friend_invites set joined_at = now() - interval '13 months' where first_name in ('Wen', 'Finn'); update public.social_leads set last_contact_at = now() - interval '13 months' where phone in ('+61400220021', '+61400220001'); set local session_replication_role = origin;
select public.friend_tick(); select is((select count(*) from public.social_leads where phone = '+61400220021') + (select count(*) from public.friend_invites where first_name = 'Wen'), 0::bigint, 'PRIVACY: a friend who never applied is deleted after 12 months');
select is(pg_temp.st('Finn'), 'used', 'PRIVACY: a used credit stays with the finance records');
select lives_ok($x$do $d$ begin for n in 1..30 loop begin perform pg_temp.join('BF00000000A1', 'Many Zz' , '+6140033' || lpad(n::text, 4, '0')); exception when sqlstate '22023' then null; end; end loop; end $d$$x$, 'LIMIT: many people on one link');
select ok((select count(*) from public.friend_invites where first_name = 'Many') < 20, 'LIMIT: one link takes at most 20 a day');
-- as if this friend had joined at the other RTO (a record never moves on the live system, so the owner check is off for this one line)
alter table public.friend_invites disable trigger a0000_tenant; set local session_replication_role = replica; update public.friend_invites set tenant_id = pg_temp.u('aa', 1) where first_name = 'Gia'; set local session_replication_role = origin; alter table public.friend_invites enable always trigger a0000_tenant;
select throws_ok(format($$select public.friend_get(%L)$$, pg_temp.id('Gia')), 'P0002', null, 'TENANT: a friend of another organisation is not here');
select ok(public.friend_list()::text !~ 'Gia', 'TENANT: nor in the list');
select is((select last_run->'failed' from public.friend_settings where tenant_id = current_setting('zz.slit')::uuid), '[]'::jsonb, 'DAILY: no failure');
select lives_ok('select public.friend_switch(false)', 'SWITCH: off again'); select throws_ok('select public.friend_list()', '42501', 'Bring a friend is switched off.', 'SWITCH: off = refuses again');

select * from finish();
rollback;
