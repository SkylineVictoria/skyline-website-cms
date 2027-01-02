begin;
-- STUDENT-BOARD (owner 2026-12-23): the rules of the Student board, checked in the database.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Set skyline.allow_hosted to on only for an approved, rolled-back hosted test.'; end if; end $hosted_guard$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- rows left by a browser run on the lab are set aside inside this transaction
set local session_replication_role = replica; set local storage.allow_delete_query = 'true';
do $c$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'board\_%' loop execute format('delete from public.%I', t); end loop; delete from storage.objects where bucket_id = 'board-photos'; end $c$;

-- people: 1 Admin, 2 other staff, 11-15 students (14 is 17 years old, 15 has left), 16 a student of another organisation, 21 an agent
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('5b000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  'zz.board' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from unnest(array[1, 2, 11, 12, 13, 14, 15, 16, 21, 31, 32]) n;  -- 31, 32: outside employers (EMPLOYER-JOBS)
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('zz-board-1', 'Zz Board Admin', 'zz.board1@example.test', 'Admin', 'Active', '5b000000-0000-0000-0000-000000000001', false, false),
 ('zz-board-2', 'Zz Board Editor', 'zz.board2@example.test', 'Editor', 'Active', '5b000000-0000-0000-0000-000000000002', false, false);
insert into public.tenants(id, slug, name) values ('5b0000aa-0000-0000-0000-000000000001', 'zz-board-other', 'Zz Other RTO');
insert into public.agencies(id, name, code) values ('5b0000ab-0000-0000-0000-000000000001', 'Zz Board Agency', 'ZZ-BOARD');
insert into public.portal_profiles(id, auth_user_id, full_name, email) select ('5b0000ac-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  ('5b000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Zz Person ' || n, 'zz.board' || n || '@example.test' from unnest(array[11, 12, 13, 14, 15, 16, 21]) n;
insert into public.enrollment_students(id, agency_id, full_name, email, phone, date_of_birth, student_number, tenant_id) values
 ('5b0000ad-0000-0000-0000-000000000011', '5b0000ab-0000-0000-0000-000000000001', 'Asha Zzstudent', 'asha.secret@example.test', '0400111222', date '2000-01-01', 'ZZB011', null),
 ('5b0000ad-0000-0000-0000-000000000012', '5b0000ab-0000-0000-0000-000000000001', 'Ben Zzstudent', 'ben.secret@example.test', '0400333444', date '2001-01-01', 'ZZB012', null),
 ('5b0000ad-0000-0000-0000-000000000013', '5b0000ab-0000-0000-0000-000000000001', 'Chen Zzstudent', 'chen.secret@example.test', '0400555666', date '1999-01-01', 'ZZB013', null),
 ('5b0000ad-0000-0000-0000-000000000014', '5b0000ab-0000-0000-0000-000000000001', 'Dev Zzyoung', 'dev@example.test', null, (now() at time zone 'Australia/Melbourne')::date - interval '17 years', 'ZZB014', null),
 ('5b0000ad-0000-0000-0000-000000000015', '5b0000ab-0000-0000-0000-000000000001', 'Eli Zzleft', 'eli@example.test', null, date '1998-01-01', 'ZZB015', null),
 ('5b0000ad-0000-0000-0000-000000000016', '5b0000ab-0000-0000-0000-000000000001', 'Fay Zzother', 'fay@example.test', null, date '1998-01-01', 'ZZB016', '5b0000aa-0000-0000-0000-000000000001');
insert into public.agency_memberships(user_id, agency_id, role, student_id, status) select ('5b0000ac-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, '5b0000ab-0000-0000-0000-000000000001', 'student',
  ('5b0000ad-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Active' from unnest(array[11, 12, 13, 14, 15, 16]) n;
insert into public.agency_memberships(user_id, agency_id, role, status) values ('5b0000ac-0000-0000-0000-000000000021', '5b0000ab-0000-0000-0000-000000000001', 'agent', 'Active');
-- current enrolments (the system places students; the fixture does it directly); 11 is on course ZZ-A and new, 12 and 13 on ZZ-B, 15 withdrew
insert into public.intake_enrolments(intake_id, student_id, status, course_id, course_start_date, enrolled_on) values
 ('5b0000ae-0000-0000-0000-000000000001', '5b0000ad-0000-0000-0000-000000000011', 'active', 'zz-board-course-a', (now() at time zone 'Australia/Melbourne')::date - 10, current_date),
 ('5b0000ae-0000-0000-0000-000000000001', '5b0000ad-0000-0000-0000-000000000012', 'active', 'zz-board-course-b', date '2025-01-01', current_date),
 ('5b0000ae-0000-0000-0000-000000000001', '5b0000ad-0000-0000-0000-000000000013', 'active', 'zz-board-course-b', date '2025-01-01', current_date),
 ('5b0000ae-0000-0000-0000-000000000001', '5b0000ad-0000-0000-0000-000000000014', 'active', 'zz-board-course-b', date '2025-01-01', current_date),
 ('5b0000ae-0000-0000-0000-000000000001', '5b0000ad-0000-0000-0000-000000000015', 'withdrawn', 'zz-board-course-b', date '2025-01-01', current_date),
 ('5b0000ae-0000-0000-0000-000000000001', '5b0000ad-0000-0000-0000-000000000016', 'active', 'zz-board-course-b', date '2025-01-01', current_date);
insert into public.cms_courses(id, slug, code, name, status) values ('zz-board-course-a', 'zz-board-course-a', 'ZZA', 'Zz Course A', 'Draft'), ('zz-board-course-b', 'zz-board-course-b', 'ZZB', 'Zz Course B', 'Draft');
set local session_replication_role = origin;

create or replace function pg_temp.be(n int) returns void language plpgsql as $$
declare v text := '5b000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0');
begin perform set_config('request.jwt.claim.sub', v, true); perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal2')::text, true); end $$;
create or replace function pg_temp.k(n int) returns uuid language sql as $$ select ('5b0000ee-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create temp table ids(name text primary key, id uuid) on commit drop;

-- 1. Off by default: nobody sees it and every function refuses
select pg_temp.be(1);
select is(public.board_state() - 'reason', '{"on": false, "role": "admin", "canSwitch": true}'::jsonb, 'SWITCH: off by default; only an Admin learns it exists');
select throws_ok('select public.board_queue()', '42501', 'The Student board is switched off.', 'SWITCH: off = staff functions refuse, for an Admin too');
select pg_temp.be(11);
select is(public.board_state(), '{"on": false, "role": null, "reason": "off", "canSwitch": false}'::jsonb, 'SWITCH: a student learns nothing while it is off');
select throws_ok('select public.board_home()', '42501', 'The Student board is switched off.', 'SWITCH: off = the board refuses a student');
select throws_ok($$select public.board_ad_save('{"kind":"offer","category":"books","title":"Book","truth":true}')$$, '42501', 'The Student board is switched off.', 'SWITCH: off = posting refuses');
select throws_ok('select public.board_settings_get()', '42501', 'Only an Admin can do this.', 'SWITCH: a student cannot read the settings');
select pg_temp.be(2);
select throws_ok('select public.board_switch(true)', '42501', 'Only an Admin can do this.', 'SWITCH: other staff cannot turn it on');

-- 2. The switch cannot be turned on without the safety contacts
select pg_temp.be(1);
select throws_ok('select public.board_switch(true)', '22023', null, 'SAFETY: no contacts = cannot turn on');
select lives_ok($$select public.board_settings_save('{"safetyPerson":"Zz Safety Lead","safetyPhone":"0399990000"}')$$, 'SAFETY: an Admin fills in the named person');
select throws_ok('select public.board_switch(true)', '22023', null, 'SAFETY: the night and weekend contact is needed too');
select lives_ok($$select public.board_settings_save('{"afterHours":"Zz on-call 0399990001"}')$$, 'SAFETY: and the night and weekend contact');
select is(public.board_switch(true)->>'on', 'true', 'SWITCH: an Admin turns it on');
select throws_ok($$select public.board_settings_save('{"safetyPhone":" "}')$$, '22023', null, 'SAFETY: the contacts cannot be emptied while it is on');
select is(public.board_settings_get()->>'phoneAlerts', 'false', 'ALERTS: Skyline has no phone alerts; the settings say so');
select ok(not exists (select 1 from public.system_tick_tasks where task = 'student-board') and position('''student-board''' in pg_get_functiondef('public.system_tick()'::regprocedure)) = 0, 'TASKS-REMOVED: the Student board clean-up is not on the timer (removed by the owner 2026-12-30, to be defined again)');

-- 3. Who may use it
select pg_temp.be(11);
select is(public.board_state()->>'role', 'student', 'ACCESS: a current student 18 or over');
select pg_temp.be(14);
select is(public.board_state()->>'reason', 'under18', 'ACCESS: a student under 18 has no access');
select throws_ok('select public.board_home()', '42501', 'The Student board is for students 18 and over.', 'ACCESS: under 18 = refused');
select pg_temp.be(15);
select is(public.board_state()->>'reason', 'left', 'ACCESS: a student who left has no access');
select throws_ok('select public.board_home()', '42501', null, 'ACCESS: a student who left is refused');
select pg_temp.be(16);
select is(public.board_state()->>'reason', 'none', 'ACCESS: a student of another organisation has no access');
select throws_ok('select public.board_home()', '42501', null, 'ACCESS: another organisation is refused');
select pg_temp.be(21);
select is(public.board_state()->>'reason', 'none', 'ACCESS: an agent has no access');
select throws_ok('select public.board_home()', '42501', null, 'ACCESS: an agent is refused');
select throws_ok('select public.board_queue()', '42501', null, 'ACCESS: an agent cannot open staff screens');
-- nothing is open to the browser directly
set local role authenticated;
select throws_ok('select count(*) from public.board_ads', '42501', null, 'ACCESS: the tables are closed to the browser');
select throws_ok('select count(*) from public.board_messages', '42501', null, 'ACCESS: messages are closed to the browser');
reset role;
set local role anon;
select throws_ok('select public.board_state()', '42501', null, 'ACCESS: signed-out people cannot call the board');
reset role;
select ok(not exists (select 1 from pg_tables t where t.schemaname = 'public' and t.tablename like 'board\_%' and not t.rowsecurity), 'ACCESS: row security on every board table');
select ok(not exists (select 1 from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name like 'board\_%' and g.grantee in ('anon', 'authenticated')), 'ACCESS: no browser grants on any board table');

-- 4. Post an ad: a student cannot make anything live
select pg_temp.be(11);
select throws_ok($$select public.board_ad_save('{"kind":"offer","category":"books","title":"Maths book","suburb":"Footscray","truth":false}')$$, '22023', null, 'POST: the "This is true" tick is needed');
select throws_ok($$select public.board_ad_save('{"kind":"offer","category":"rooms","title":"Room","suburb":"12 Smith St","truth":true}')$$, '22023', null, 'POST: suburb only, never an address');
select throws_ok($$select public.board_ad_save('{"kind":"offer","category":"jobs","title":"Shop job","suburb":"Sunshine","truth":true}')$$, '22023', null, 'POST: a job only from the student''s own workplace');
insert into ids select 'ad1', (public.board_ad_save(jsonb_build_object('kind', 'offer', 'category', 'books', 'title', 'Maths book', 'details', 'Good as new', 'priceKind', 'amount',
  'price', 20, 'suburb', 'Footscray', 'days', 10, 'truth', true, 'clientKey', pg_temp.k(1)))->>'id')::uuid;
select is((public.board_ad_save(jsonb_build_object('kind', 'offer', 'category', 'books', 'title', 'Maths book', 'priceKind', 'amount', 'price', 20, 'suburb', 'Footscray',
  'days', 10, 'truth', true, 'clientKey', pg_temp.k(1)))->>'id')::uuid, (select id from ids where name = 'ad1'), 'DOUBLE TAP: the same form twice is one ad');
select is((select count(*) from public.board_ads where student_id = '5b0000ad-0000-0000-0000-000000000011')::int, 1, 'DOUBLE TAP: one row');
select is((select status from public.board_ads where id = (select id from ids where name = 'ad1')), 'waiting', 'POST: a new ad waits for an Admin');
select is(jsonb_array_length(public.board_home()->'ads'), 0, 'POST: an unapproved ad never shows');
-- a student calling the server cannot approve
select throws_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','approve'))$$, '42501', null, 'POST: a student cannot approve, even calling the server');
select throws_ok($$select public.board_ad_admin_action((select id from ids where name = 'ad1'), 'show')$$, '42501', null, 'POST: a student cannot show an ad');
-- other staff cannot approve either
select pg_temp.be(2);
select throws_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','approve'))$$, '42501', 'Only an Admin can do this.', 'APPROVE: only an Admin');
-- approve; a second Admin action sees "Already done"
select pg_temp.be(1);
select lives_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','approve'))$$, 'APPROVE: an Admin approves');
select throws_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','approve'))$$, '40001', 'Already done. Someone has dealt with this.', 'APPROVE: the second Admin sees "Already done"');
select is((select count(*) from public.board_history where item_id = (select id from ids where name = 'ad1') and action = 'approve')::int, 1, 'HISTORY: who approved is kept');
select pg_temp.be(12);
select is(jsonb_array_length(public.board_home()->'ads'), 1, 'BOARD: an approved ad shows');
select is(public.board_home()->'ads'->0->>'who', 'Asha', 'PRIVACY: another student sees the first name only');
select ok(position('asha.secret' in public.board_ad((select id from ids where name = 'ad1'))::text) = 0 and position('0400111222' in public.board_ad((select id from ids where name = 'ad1'))::text) = 0
  and position('ZZB011' in public.board_ad((select id from ids where name = 'ad1'))::text) = 0 and position('Zzstudent' in public.board_ad((select id from ids where name = 'ad1'))::text) = 0,
  'PRIVACY: no email, phone, student number or surname in the answer');
select pg_temp.be(11);
select is(public.board_alerts()->0->>'kind', 'approved', 'ALERTS: the student is told it was approved');

-- 5. Edit takes it offline; keep longer does not
select lives_ok($$select public.board_ad_action((select id from ids where name = 'ad1'), 'keep_longer', 20)$$, 'KEEP LONGER: allowed');
select is((select status from public.board_ads where id = (select id from ids where name = 'ad1')), 'live', 'KEEP LONGER: needs no new approval');
select is((select ends_on from public.board_ads where id = (select id from ids where name = 'ad1')), (now() at time zone 'Australia/Melbourne')::date + 20, 'KEEP LONGER: ends on the new date');
select throws_ok($$select public.board_ad_action((select id from ids where name = 'ad1'), 'keep_longer', 31)$$, '22023', null, 'KEEP LONGER: never past 30 days');
select lives_ok($$select public.board_ad_save(jsonb_build_object('id',(select id from ids where name = 'ad1'),'kind','offer','category','books','title','Maths book (cheaper)','priceKind','amount','price',15,'suburb','Footscray','truth',true))$$, 'EDIT: the student changes a live ad');
select is((select status from public.board_ads where id = (select id from ids where name = 'ad1')), 'waiting', 'EDIT: a changed ad goes offline until approved again');
select pg_temp.be(12);
select is(jsonb_array_length(public.board_home()->'ads'), 0, 'EDIT: the changed ad does not show');
select throws_ok($$select public.board_ad((select id from ids where name = 'ad1'))$$, 'P0002', null, 'EDIT: nor can it be opened by another student');
select pg_temp.be(1);
select lives_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','approve'))$$, 'EDIT: approved again');

-- 6. Ended items disappear at once, before the clean-up; an ended unapproved ad never goes live; a reposted ad waits
update public.board_ads set ends_on = (now() at time zone 'Australia/Melbourne')::date - 1 where id = (select id from ids where name = 'ad1');
select pg_temp.be(12);
select is(jsonb_array_length(public.board_home()->'ads'), 0, 'END: an ended ad disappears at once');
select pg_temp.be(11);
select lives_ok($$select public.board_ad_action((select id from ids where name = 'ad1'), 'repost')$$, 'REPOST: an ended ad can be posted again');
select is((select status from public.board_ads where id = (select id from ids where name = 'ad1')), 'waiting', 'REPOST: and it waits for an Admin');
update public.board_ads set ends_on = (now() at time zone 'Australia/Melbourne')::date - 1 where id = (select id from ids where name = 'ad1');
select pg_temp.be(1);
select throws_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','approve'))$$, '22023', null, 'END: an ad nobody approved before its end date never goes live');
update public.board_ads set ends_on = (now() at time zone 'Australia/Melbourne')::date + 10 where id = (select id from ids where name = 'ad1');
select lives_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','approve'))$$, 'END: back on for the next tests');

-- 7. Limits
select pg_temp.be(13);
select lives_ok($$select public.board_ad_save(jsonb_build_object('kind','need','category','help','title','Need help ' || n,'suburb','Carlton','truth',true)) from generate_series(1,5) n$$, 'LIMIT: five new ads in a day');
select throws_ok($$select public.board_ad_save('{"kind":"need","category":"help","title":"One more","suburb":"Carlton","truth":true}')$$, '22023', null, 'LIMIT: open ads for each student (5)');
update public.board_ads set status = 'gone' where student_id = '5b0000ad-0000-0000-0000-000000000013';
select throws_ok($$select public.board_ad_save('{"kind":"need","category":"help","title":"One more","suburb":"Carlton","truth":true}')$$, '54000', null, 'LIMIT: at most five new ads a day');

-- 8. Reports: two different students hide an ad until an Admin checks it
select pg_temp.be(12);
select lives_ok($$select public.board_report(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'reason','scam'))$$, 'REPORT: a student reports an ad');
select lives_ok($$select public.board_report(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'reason','scam'))$$, 'REPORT: a second tap is still one report');
select is((select hidden from public.board_ads where id = (select id from ids where name = 'ad1')), false, 'REPORT: one report does not hide it');
select pg_temp.be(13);
select lives_ok($$select public.board_report(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'reason','rude'))$$, 'REPORT: a second student reports it');
select is((select hidden from public.board_ads where id = (select id from ids where name = 'ad1')), true, 'REPORT: two different students hide it');
select is(jsonb_array_length(public.board_home()->'ads'), 0, 'REPORT: hidden from the board');
select pg_temp.be(1);
select is(jsonb_array_length(public.board_queue()->'reportedAds'), 1, 'REPORT: it is in To approve › Reported ads');
select lives_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad1'),'action','keep'))$$, 'REPORT: an Admin keeps it');
select is((select hidden from public.board_ads where id = (select id from ids where name = 'ad1')), false, 'REPORT: kept = shown again');

-- 9. Chats: private, no approval, staff read one only after it is reported
select pg_temp.be(12);
insert into ids select 'chat1', (public.board_chat_start((select id from ids where name = 'ad1'))->>'id')::uuid;
select is((public.board_chat_start((select id from ids where name = 'ad1'))->>'id')::uuid, (select id from ids where name = 'chat1'), 'CHAT: one chat per student per ad');
select lives_ok($$select public.board_chat_send((select id from ids where name = 'chat1'), 'Is it still there?', '5b0000ee-0000-0000-0000-000000000101')$$, 'CHAT: a message is sent with no approval');
select lives_ok($$select public.board_chat_send((select id from ids where name = 'chat1'), 'Is it still there?', '5b0000ee-0000-0000-0000-000000000101')$$, 'CHAT: a double tap');
select is((select count(*) from public.board_messages where chat_id = (select id from ids where name = 'chat1'))::int, 1, 'DOUBLE TAP: one message');
select pg_temp.be(11);
select is((public.board_alerts()->0->>'kind'), 'message', 'ALERTS: the writer is told about the message');
select is(public.board_chat((select id from ids where name = 'chat1'))->>'with', 'Ben', 'CHAT: first name only');
select pg_temp.be(13);
select throws_ok($$select public.board_chat((select id from ids where name = 'chat1'))$$, 'P0002', null, 'CHAT: another student cannot read it');
select pg_temp.be(1);
select throws_ok($$select public.board_chat((select id from ids where name = 'chat1'))$$, '42501', 'Staff can read a chat only after a student in it reports it.', 'CHAT: staff cannot read a chat that was not reported');
select pg_temp.be(11);
select lives_ok($$select public.board_report(jsonb_build_object('kind','chat','id',(select id from ids where name = 'chat1'),'reason','rude'))$$, 'CHAT: a student in it reports it');
select pg_temp.be(2);
select throws_ok($$select public.board_chat((select id from ids where name = 'chat1'))$$, '42501', null, 'CHAT: other staff still cannot read it');
select pg_temp.be(1);
select is(jsonb_array_length(public.board_chat((select id from ids where name = 'chat1'))->'messages'), 1, 'CHAT: an Admin reads a reported chat');
select is((select count(*) from public.board_history where item_id = (select id from ids where name = 'chat1') and action = 'opened_reported_chat')::int, 1, 'CHAT: the opening is recorded');
select lives_ok($$select public.board_decide(jsonb_build_object('kind','chat','id',(select id from ids where name = 'chat1'),'action','checked'))$$, 'CHAT: marked as checked');
select pg_temp.be(11);
select lives_ok($$select public.board_chat_block((select id from ids where name = 'chat1'), true)$$, 'BLOCK: the writer blocks the chat');
select pg_temp.be(12);
select throws_ok($$select public.board_chat_send((select id from ids where name = 'chat1'), 'Hello?')$$, '22023', null, 'BLOCK: no more messages');
-- safety words in a chat flag it so an Admin can read it
select pg_temp.be(13);
insert into ids select 'chat2', (public.board_chat_start((select id from ids where name = 'ad1'))->>'id')::uuid;
select is((public.board_chat_send((select id from ids where name = 'chat2'), 'I am not safe at home'))->>'unsafe', 'true', 'SAFETY: the answer tells the screen to show 000 and Lifeline');
select ok((select reported_at is not null from public.board_chats where id = (select id from ids where name = 'chat2')), 'SAFETY: the chat is flagged to staff');
select ok(exists (select 1 from public.portal_notifications where recipient = '5b000000-0000-0000-0000-000000000001' and event = 'board_safety' and message like '%Zz Safety Lead%'),
  'SAFETY: every board Admin is alerted inside Skyline, with the safety contacts');
select ok(not exists (select 1 from public.portal_notifications where recipient = '5b000000-0000-0000-0000-000000000002' and event = 'board_safety'), 'SAFETY: other staff are not');
-- message limit
select throws_ok($$select public.board_chat_send((select id from ids where name = 'chat2'), 'msg ' || n) from generate_series(1, 40) n$$, '54000', null, 'LIMIT: at most 30 messages in 10 minutes');

-- 10. Announcements reach only the chosen students, at the right Melbourne time
select pg_temp.be(2);
insert into ids select 'news_staff', (public.board_news_save('{"kind":"news","heading":"Library hours","message":"Open late","audience":"all","days":7}')->>'id')::uuid;
select is((select status from public.board_news where id = (select id from ids where name = 'news_staff')), 'waiting', 'NEWS: another staff member''s announcement waits');
select throws_ok($$select public.board_news_save('{"kind":"offer","heading":"Cheap phones","message":"From a shop","audience":"all","days":7}')$$, '22023', null, 'NEWS: an offer must be SLIT''s own');
select pg_temp.be(1);
insert into ids select 'news_course', (public.board_news_save('{"kind":"important","heading":"Class moved","message":"Room 2","audience":"course","courseId":"zz-board-course-a","days":7}')->>'id')::uuid;
select is((select status from public.board_news where id = (select id from ids where name = 'news_course')), 'live', 'NEWS: an Admin''s own goes live at once');
insert into ids select 'news_new', (public.board_news_save('{"kind":"event","heading":"Welcome BBQ","message":"Friday","audience":"new","days":7}')->>'id')::uuid;
insert into ids select 'news_later', (public.board_news_save(jsonb_build_object('kind','news','heading','Later news','message','Tomorrow','audience','all','days',7,
  'startsAt', to_char((now() at time zone 'Australia/Melbourne') + interval '1 day', 'YYYY-MM-DD"T"HH24:MI')))->>'id')::uuid;
select ok(abs(extract(epoch from (select starts_at from public.board_news where id = (select id from ids where name = 'news_later')) - (now() + interval '1 day'))) < 120,
  'NEWS: a chosen start is Melbourne time');
select pg_temp.be(11);
select is((select array_agg(x->>'heading' order by x->>'heading') from jsonb_array_elements(public.board_news()) x), array['Class moved', 'Welcome BBQ'], 'NEWS: student on course A and new sees both, not the later one');
select pg_temp.be(12);
select is(jsonb_array_length(public.board_news()), 0, 'NEWS: a student of another course who is not new sees none');
select pg_temp.be(11);
select lives_ok($$select public.board_news_mark((select id from ids where name = 'news_new'), 'coming')$$, 'NEWS: "I am coming"');
select throws_ok($$select public.board_news_mark((select id from ids where name = 'news_course'), 'coming')$$, '22023', null, 'NEWS: only an event asks who is coming');
update public.board_news set starts_at = now() - interval '1 minute' where id = (select id from ids where name = 'news_later');
select is(jsonb_array_length(public.board_news()), 3, 'NEWS: shows once its time has come');
update public.board_news set ends_on = (now() at time zone 'Australia/Melbourne')::date - 1 where id = (select id from ids where name = 'news_later');
select is(jsonb_array_length(public.board_news()), 2, 'NEWS: gone at once after its end date');
select pg_temp.be(1);
select is((select (x->>'coming')::int from jsonb_array_elements(public.board_news_admin()) x where x->>'id' = (select id::text from ids where name = 'news_new')), 1, 'NEWS: staff see how many are coming');

-- 11. Discussions: new ones wait; hidden names never reach other students
select pg_temp.be(11);
insert into ids select 'topic1', (public.board_topic_save(jsonb_build_object('topic','study','question','How do I book a study room?','details','Thanks','hideName',true,'clientKey',pg_temp.k(2)))->>'id')::uuid;
select is((public.board_topic_save(jsonb_build_object('topic','study','question','How do I book a study room?','hideName',true,'clientKey',pg_temp.k(2)))->>'id')::uuid, (select id from ids where name = 'topic1'), 'DOUBLE TAP: one discussion');
select is((select status from public.board_topics where id = (select id from ids where name = 'topic1')), 'waiting', 'TALK: a new discussion waits for an Admin');
select pg_temp.be(12);
select is(jsonb_array_length(public.board_topics()), 0, 'TALK: not shown before approval');
select pg_temp.be(1);
select lives_ok($$select public.board_decide(jsonb_build_object('kind','topic','id',(select id from ids where name = 'topic1'),'action','approve'))$$, 'TALK: an Admin approves');
select ok(public.board_topic((select id from ids where name = 'topic1'))->>'who' like 'Asha Zzstudent%', 'TALK: staff can still see a hidden name');
select pg_temp.be(12);
select is(public.board_topics()->0->>'who', 'Name hidden', 'TALK: another student sees "Name hidden"');
select lives_ok($$select public.board_reply_save(jsonb_build_object('topicId',(select id from ids where name = 'topic1'),'body','Use the library page','clientKey','5b0000ee-0000-0000-0000-000000000201'))$$, 'TALK: a safe reply');
select lives_ok($$select public.board_reply_save(jsonb_build_object('topicId',(select id from ids where name = 'topic1'),'body','Use the library page','clientKey','5b0000ee-0000-0000-0000-000000000201'))$$, 'TALK: a double tap');
select is((select count(*) from public.board_replies where topic_id = (select id from ids where name = 'topic1'))::int, 1, 'DOUBLE TAP: one reply');
select is((select status from public.board_replies where topic_id = (select id from ids where name = 'topic1')), 'live', 'TALK: a safe reply shows at once');
select is((public.board_reply_save(jsonb_build_object('topicId',(select id from ids where name = 'topic1'),'body','I can do your assignment for $50')))->>'status', 'waiting', 'TALK: a reply with a warning word waits');
select pg_temp.be(11);
select lives_ok($$select public.board_reply_save(jsonb_build_object('topicId',(select id from ids where name = 'topic1'),'body','Thanks, found it'))$$, 'TALK: the asker replies');
select pg_temp.be(13);
select ok(position('Asha' in public.board_topic((select id from ids where name = 'topic1'))::text) = 0 and position('Asha' in public.board_topics()::text) = 0,
  'PRIVACY: a hidden name is in no answer to another student');
select ok(exists (select 1 from jsonb_array_elements(public.board_topic((select id from ids where name = 'topic1'))->'replyList') x where x->>'who' = 'The student who asked'),
  'TALK: the asker''s own reply shows "The student who asked"');
select is(jsonb_array_length(public.board_topic((select id from ids where name = 'topic1'))->'replyList'), 2, 'TALK: the waiting reply is not shown');
-- many replies are one alert
select pg_temp.be(11);
select is((select count(*) from public.board_alerts where student_id = '5b0000ad-0000-0000-0000-000000000011' and kind = 'replies')::int, 1, 'ALERTS: many replies are one alert');
-- helpful: one per student, can be undone
select pg_temp.be(13);
select is(public.board_vote((select id from public.board_replies where body = 'Use the library page'))->>'helpful', '1', 'HELPFUL: one vote');
select is(public.board_vote((select id from public.board_replies where body = 'Use the library page'))->>'helpful', '0', 'HELPFUL: a second tap takes it back');
select pg_temp.be(12);
select throws_ok($$select public.board_vote((select id from public.board_replies where body = 'Use the library page'))$$, '22023', null, 'HELPFUL: not on your own reply');
-- a student deletes only their own
select pg_temp.be(13);
select throws_ok($$select public.board_delete_mine('reply', (select id from public.board_replies where body = 'Use the library page'))$$, '42501', null, 'DELETE: not another student''s reply');
select throws_ok($$select public.board_delete_mine('topic', (select id from ids where name = 'topic1'))$$, '42501', null, 'DELETE: not another student''s question');
select pg_temp.be(12);
select lives_ok($$select public.board_delete_mine('reply', (select id from public.board_replies where body = 'Use the library page'))$$, 'DELETE: their own reply');
-- staff: correct answer, guide
select pg_temp.be(1);
select lives_ok($$select public.board_reply_save(jsonb_build_object('topicId',(select id from ids where name = 'topic1'),'body','Book at reception.'))$$, 'TALK: an Admin replies as SLIT');
select lives_ok($$select public.board_topic_admin_action((select id from ids where name = 'topic1'), 'correct', (select id from public.board_replies where body = 'Book at reception.'))$$, 'TALK: mark the correct answer');
select is(public.board_topic((select id from ids where name = 'topic1'))->'replyList'->0->>'who', 'SLIT', 'TALK: the correct answer is first');
select lives_ok($$select public.board_topic_admin_action((select id from ids where name = 'topic1'), 'guide')$$, 'TALK: keep as a guide');

-- 12. SLIT jobs
select pg_temp.be(2);
insert into ids select 'job1', (public.board_job_save('{"title":"Library helper","details":"Shelve books","daysHours":"Mon 10-2","pay":"$30 an hour","place":"Melbourne","days":14}')->>'id')::uuid;
select is((select status from public.board_ads where id = (select id from ids where name = 'job1')), 'waiting', 'JOBS: another staff member''s job waits');
select pg_temp.be(1);
select lives_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'job1'),'action','approve'))$$, 'JOBS: an Admin approves it');
select pg_temp.be(12);
select is(public.board_ad((select id from ids where name = 'job1'))->>'who', 'SLIT', 'JOBS: shows as a SLIT job');
select throws_ok($$select public.board_chat_start((select id from ids where name = 'job1'))$$, '22023', null, 'JOBS: students tap "I am interested" instead of messaging');
select is(public.board_interest_toggle((select id from ids where name = 'job1'))->>'interested', 'true', 'JOBS: I am interested');
select pg_temp.be(2);
select is(jsonb_array_length(public.board_jobs_admin()->0->'interestedList'), 1, 'JOBS: staff see who is interested');
insert into ids select 'jobchat', (public.board_job_invite((select id from ids where name = 'job1'), '5b0000ad-0000-0000-0000-000000000012')->>'chatId')::uuid;
select lives_ok($$select public.board_chat_send((select id from ids where name = 'jobchat'), 'Can you come Monday?')$$, 'JOBS: the poster writes in the job chat');
select pg_temp.be(12);
select ok(exists (select 1 from jsonb_array_elements(public.board_alerts()) x where x->>'kind' = 'job_invite'), 'JOBS: the student gets the invitation alert');

-- 12b. SLIT ads (BOARD-STAFF-POSTS): staff post ordinary ads too
select pg_temp.be(1);
insert into ids select 'slitad', (public.board_staff_ad_save('{"kind":"offer","category":"books","title":"Free cookery books","details":"At reception","priceKind":"free","suburb":"Level 3 reception","days":14}')->>'id')::uuid;
select is((select status from public.board_ads where id = (select id from ids where name = 'slitad')), 'live', 'SLIT AD: an Admin''s goes live at once');
select throws_ok($$select public.board_staff_ad_save('{"kind":"offer","category":"jobs","title":"Helper"}')$$, '22023', 'Choose a category.', 'SLIT AD: a job uses the job form');
select throws_ok($$select public.board_staff_ad_save('{"kind":"offer","category":"books","title":"A"}')$$, '22023', null, 'SLIT AD: a title is needed');
select is((public.board_staff_ad_save(jsonb_build_object('kind','need','category','help','title','Open day helpers','clientKey',pg_temp.k(900)))->>'id'),
  (public.board_staff_ad_save(jsonb_build_object('kind','need','category','help','title','Open day helpers','clientKey',pg_temp.k(900)))->>'id'), 'SLIT AD: a double tap makes one ad');
select pg_temp.be(2);
insert into ids select 'slitad2', (public.board_staff_ad_save('{"kind":"offer","category":"lost","title":"Found: blue bottle"}')->>'id')::uuid;
select is((select status from public.board_ads where id = (select id from ids where name = 'slitad2')), 'waiting', 'SLIT AD: other staff''s waits for an Admin');
select throws_ok($$select public.board_staff_ad_save(jsonb_build_object('id',(select id from ids where name = 'slitad'),'kind','offer','category','books','title','Changed'))$$, 'P0002', null, 'SLIT AD: other staff cannot change an Admin''s ad');
select throws_ok($$select public.board_ad_photo_check((select id from ids where name = 'slitad'))$$, '42501', null, 'SLIT AD: nor put a photo on it');
select lives_ok($$select public.board_ad_photo_check((select id from ids where name = 'slitad2'))$$, 'SLIT AD: staff may add a photo to their own');
select ok(not (public.board_overview()::text ~ 'Zzstudent'), 'OVERVIEW: other staff see first names only');
select pg_temp.be(1);
select throws_ok($$select public.board_staff_ad_save(jsonb_build_object('id',(select id from public.board_ads where student_id is not null limit 1),'kind','offer','category','books','title','Changed'))$$, 'P0002', null, 'SLIT AD: staff cannot rewrite a student''s ad');
select lives_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'slitad2'),'action','approve'))$$, 'SLIT AD: an Admin approves it');
select pg_temp.be(2);
insert into storage.objects(bucket_id, name) select 'board-photos', 'main/' || id || '/5b0000ef-0000-0000-0000-0000000000aa.jpg' from ids where name = 'slitad2';
select lives_ok($$select public.board_ad_photo_set((select id from ids where name = 'slitad2'), 'main/' || (select id from ids where name = 'slitad2') || '/5b0000ef-0000-0000-0000-0000000000aa.jpg')$$, 'SLIT AD: a photo is set');
select is((select status from public.board_ads where id = (select id from ids where name = 'slitad2')), 'waiting', 'SLIT AD: a new photo by other staff waits for an Admin again');
select pg_temp.be(12);
select throws_ok($$select public.board_staff_ad_save('{"kind":"offer","category":"books","title":"Sneaky"}')$$, '42501', null, 'SLIT AD: a student cannot post as SLIT');
select throws_ok('select public.board_overview()', '42501', null, 'OVERVIEW: not for students');
select throws_ok('select public.board_ad_limits()', '42501', null, 'SLIT AD: its limits are for staff');
select is(public.board_ad((select id from ids where name = 'slitad'))->>'who', 'SLIT', 'SLIT AD: students see SLIT');
select ok(not (public.board_ad((select id from ids where name = 'slitad'))::text ~ 'Zz Board'), 'SLIT AD: never the staff name');
select throws_ok($$select public.board_chat_start((select id from ids where name = 'slitad'))$$, '22023', null, 'SLIT AD: a student taps I am interested, not Message');
select is(public.board_interest_toggle((select id from ids where name = 'slitad'))->>'interested', 'true', 'SLIT AD: I am interested');
select throws_ok($$select public.board_interest_toggle((select id from public.board_ads a where a.student_id is not null and skyline_private.board_ad_live(a) limit 1))$$, 'P0002', null, 'SLIT AD: a student''s ad takes no interest taps');
select pg_temp.be(1);
select is((public.board_overview()->>'waitingForSlit')::int, 1, 'OVERVIEW: one student waits for SLIT');
insert into ids select 'adchat', (public.board_job_invite((select id from ids where name = 'slitad'), '5b0000ad-0000-0000-0000-000000000012')->>'chatId')::uuid;
select is((public.board_overview()->>'waitingForSlit')::int, 0, 'OVERVIEW: invited, nobody waits');
select pg_temp.be(12);
select lives_ok($$select public.board_chat_send((select id from ids where name = 'adchat'), 'Can I collect today?')$$, 'SLIT AD: the student answers');
select pg_temp.be(1);
select is((public.board_overview()->>'waitingForSlit')::int, 1, 'OVERVIEW: the student answered last, so they wait');
select ok(exists (select 1 from jsonb_array_elements(public.board_jobs_admin()) j, jsonb_array_elements(j->'interestedList') i where (i->>'replied')::boolean), 'SLIT AD: the list marks who answered');
select ok(jsonb_array_length(public.board_overview()->'ads') > 0 and (public.board_overview()->>'liveAds')::int > 0, 'OVERVIEW: shows what is on the board');
select is(public.board_staff_ad_save(jsonb_build_object('id',(select id from ids where name = 'slitad'),'kind','offer','category','books','title','Free cookbooks','days',7))->>'status', 'live', 'SLIT AD: an Admin''s change stays live');
select lives_ok($$select public.board_job_close((select id from ids where name = 'slitad'))$$, 'SLIT AD: close it');

-- EMPLOYER-JOBS (owner 2027-01-02): an outside employer posts a job, an Admin approves it, a student applies with an interview time
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$select public.board_employer_register('{"userId":"5b000000-0000-0000-0000-000000000031","businessName":"ZZ Garage","abn":"12345678901","contactName":"Zz Owner","email":"zz.board31@example.test"}')$$, '23514', 'Enter a valid 11-digit ABN.', 'EMPLOYER: an ABN that fails its check digits is refused');
select lives_ok($$select public.board_employer_register('{"userId":"5b000000-0000-0000-0000-000000000031","businessName":"ZZ Garage","abn":"51 824 753 556","contactName":"Zz Owner","phone":"0400000000","email":"zz.board31@example.test"}')$$, 'EMPLOYER: an employer account is made for a valid ABN');
select throws_ok($$select public.board_employer_register('{"userId":"5b000000-0000-0000-0000-000000000032","businessName":"ZZ Copy","abn":"51824753556","contactName":"Zz Other","email":"zz.board32@example.test"}')$$, '23505', null, 'EMPLOYER: one employer account for an ABN');
select pg_temp.be(11);
select throws_ok($$select public.board_employer_jobs()$$, '42501', 'This sign-in is not an employer account.', 'EMPLOYER: a student is not an employer');
select is(public.board_employer_me(), null, 'EMPLOYER: the sign-in screen is told a student is not an employer, without an error');
select pg_temp.be(31);
select is(public.board_employer_me() ->> 'business', 'ZZ Garage', 'EMPLOYER: the employer is recognised at sign-in');
select throws_ok($$select public.board_home('{}')$$, '42501', null, 'EMPLOYER: an employer cannot read the Student board');
select throws_ok($$select public.board_employer_job_save(jsonb_build_object('title', 'ZZ workshop hand', 'details', 'ZZ help in the workshop', 'pay', '$30 an hour', 'place', 'Footscray', 'interviewTimes', jsonb_build_array(now() + interval '2 days')))$$, '22023', 'Enter the hours a week, from 1 to 60.', 'EMPLOYER: the hours a week are required');
select throws_ok($$select public.board_employer_job_save(jsonb_build_object('title', 'ZZ workshop hand', 'details', 'ZZ help in the workshop', 'hoursPerWeek', 15, 'pay', '$30 an hour', 'place', 'Footscray', 'interviewTimes', jsonb_build_array(now() - interval '1 hour')))$$, '22023', 'Every interview time must still be ahead.', 'EMPLOYER: an interview time in the past is refused');
insert into ids select 'ejob', (public.board_employer_job_save(jsonb_build_object('title', 'ZZ workshop hand', 'details', 'ZZ help in the workshop', 'hoursPerWeek', 15, 'pay', '$30 an hour', 'place', 'Footscray',
  'interviewTimes', jsonb_build_array(date_trunc('hour', now()) + interval '2 days', date_trunc('hour', now()) + interval '3 days'))) ->> 'id')::uuid;
select is((select status || '|' || (employer_id is not null)::text || '|' || (extra ->> 'hoursPerWeek') from public.board_ads where id = (select id from ids where name = 'ejob')), 'waiting|true|15', 'EMPLOYER: a posted job waits for an Admin');
select pg_temp.be(11);
select ok(not exists (select 1 from jsonb_array_elements(public.board_home('{}') -> 'ads') a where a ->> 'id' = (select id::text from ids where name = 'ejob')), 'EMPLOYER: students do not see a job before it is approved');
select pg_temp.be(1);
select throws_ok($$select public.board_decide(jsonb_build_object('kind', 'ad', 'id', (select id from ids where name = 'ejob'), 'action', 'approve'))$$, '22023', 'Confirm the employer''s ABN first.', 'EMPLOYER: a job is not approved before the ABN is confirmed');
select lives_ok($$select public.board_employer_admin(jsonb_build_object('id', (select id from public.board_employers where abn = '51824753556'), 'action', 'abn_ok'))$$, 'EMPLOYER: an Admin confirms the ABN');
select lives_ok($$select public.board_decide(jsonb_build_object('kind', 'ad', 'id', (select id from ids where name = 'ejob'), 'action', 'approve'))$$, 'EMPLOYER: then the job is approved');
select pg_temp.be(11);
select is((select (a ->> 'who') || '|' || (a ->> 'employer') || '|' || (a ->> 'slit') from jsonb_array_elements(public.board_home('{}') -> 'ads') a where a ->> 'id' = (select id::text from ids where name = 'ejob')), 'ZZ Garage|true|false', 'EMPLOYER: students see the job under the business name, not as a SLIT job');
select throws_ok($$select public.board_job_apply((select id from ids where name = 'ejob'), now() + interval '5 days', 'ZZ hello', false)$$, '22023', 'Choose one of the interview times the employer offers.', 'APPLY: only a time the employer offers can be chosen');
select is(public.board_job_apply((select id from ids where name = 'ejob'), date_trunc('hour', now()) + interval '2 days', 'ZZ I can start Monday', false) ->> 'applied', 'true', 'APPLY: a student applies with an interview time');
select is(public.board_job_mine((select id from ids where name = 'ejob')) ->> 'message', 'ZZ I can start Monday', 'APPLY: the student sees their own application');
select throws_ok($$select public.board_interest_toggle((select id from ids where name = 'ejob'))$$, 'P0002', null, 'APPLY: the SLIT interest button does not work on an employer job');
select pg_temp.be(31);
select is((select (j -> 'applicants' -> 0 ->> 'message') || '|' || (j -> 'applicants' -> 0 ->> 'phone') || '|' || jsonb_array_length(j -> 'applicants') from jsonb_array_elements(public.board_employer_jobs() -> 'jobs') j where j ->> 'id' = (select id::text from ids where name = 'ejob')),
  'ZZ I can start Monday||1', 'EMPLOYER: the employer sees the applicant, the message and the time, and no phone number that was not shared');
select pg_temp.be(12);
select is(public.board_job_apply((select id from ids where name = 'ejob'), date_trunc('hour', now()) + interval '3 days', '', true) ->> 'applied', 'true', 'APPLY: a second student applies and shares their phone');
select pg_temp.be(32);
select throws_ok($$select public.board_employer_job_close((select id from ids where name = 'ejob'))$$, '42501', null, 'EMPLOYER: someone who is not that employer cannot close the job');
select pg_temp.be(31);
select is(public.board_employer_job_save(jsonb_build_object('id', (select id from ids where name = 'ejob'), 'title', 'ZZ workshop hand', 'details', 'ZZ changed', 'hoursPerWeek', 20, 'pay', '$30 an hour', 'place', 'Footscray',
  'interviewTimes', jsonb_build_array(date_trunc('hour', now()) + interval '4 days'))) ->> 'status', 'waiting', 'EMPLOYER: a changed job waits for an Admin again');
-- board.employer_open_jobs (default 5): the employer has one job open; four more fit, the sixth is refused
select public.board_employer_job_save(jsonb_build_object('title', 'ZZ extra job ' || n, 'details', 'ZZ', 'hoursPerWeek', 10, 'pay', '$30', 'place', 'Footscray', 'interviewTimes', jsonb_build_array(now() + interval '2 days'))) from generate_series(1, 4) n;
select throws_ok($$select public.board_employer_job_save(jsonb_build_object('title', 'ZZ one too many', 'details', 'ZZ', 'hoursPerWeek', 10, 'pay', '$30', 'place', 'Footscray', 'interviewTimes', jsonb_build_array(now() + interval '2 days')))$$, '22023', 'You already have the most jobs one employer can have open. Close one first.', 'EMPLOYER: one employer has at most the set number of jobs open (board.employer_open_jobs)');
select pg_temp.be(1);
select lives_ok($$select public.board_employer_admin(jsonb_build_object('id', (select id from public.board_employers where abn = '51824753556'), 'action', 'block', 'note', 'ZZ not a real business'))$$, 'EMPLOYER: an Admin blocks an employer with a reason');
select is((select status from public.board_ads where id = (select id from ids where name = 'ejob')), 'removed', 'EMPLOYER: a blocked employer''s jobs leave the board');
select pg_temp.be(31);
select throws_ok($$select public.board_employer_jobs()$$, '42501', 'This employer account is blocked. Contact the college.', 'EMPLOYER: a blocked employer cannot use the account');
set local role authenticated;
select throws_ok($$select count(*) from public.board_employers$$, '42501', null, 'EMPLOYER: the employer table is reached only through its functions');
reset role;

-- 13. Warn and stop
select pg_temp.be(1);
select lives_ok($$select public.board_student_action('5b0000ad-0000-0000-0000-000000000013', 'warn', 'Please be kind')$$, 'STUDENTS: warn');
select lives_ok($$select public.board_student_action('5b0000ad-0000-0000-0000-000000000013', 'stop', 'Repeated scams')$$, 'STUDENTS: stop');
select pg_temp.be(13);
select is(public.board_state()->>'reason', 'stopped', 'STUDENTS: a stopped student has no board access');
select ok(public.portal_student_id() is not null, 'STUDENTS: stopping never touches the Skyline login');
select pg_temp.be(1);
select lives_ok($$select public.board_student_action('5b0000ad-0000-0000-0000-000000000013', 'allow')$$, 'STUDENTS: allow again');
select is((select count(*) from public.board_history where item_id = '5b0000ad-0000-0000-0000-000000000013')::int, 3, 'HISTORY: warn, stop and allow are kept');

-- 14. Deleting an ad takes everything with it (an unreported one)
select pg_temp.be(12);
insert into ids select 'ad2', (public.board_ad_save('{"kind":"offer","category":"buysell","title":"Desk lamp","suburb":"Carlton","truth":true}')->>'id')::uuid;
select pg_temp.be(1);
select lives_ok($$select public.board_decide(jsonb_build_object('kind','ad','id',(select id from ids where name = 'ad2'),'action','approve'))$$, 'DELETE: setup');
update public.board_ads set photo_path = coalesce(tenant_id::text, 'main') || '/' || id || '/5b0000ef-0000-0000-0000-000000000001.jpg' where id = (select id from ids where name = 'ad2');
select pg_temp.be(11);
select lives_ok($$select public.board_save_toggle((select id from ids where name = 'ad2'))$$, 'DELETE: saved by another student');
select lives_ok($$select public.board_chat_start((select id from ids where name = 'ad2'))$$, 'DELETE: and a chat');
select pg_temp.be(12);
select lives_ok($$select public.board_ad_action((select id from ids where name = 'ad2'), 'delete')$$, 'DELETE: the student deletes it');
select ok(not exists (select 1 from public.board_ads where id = (select id from ids where name = 'ad2')) and not exists (select 1 from public.board_saves where ad_id = (select id from ids where name = 'ad2'))
  and not exists (select 1 from public.board_chats where ad_id = (select id from ids where name = 'ad2')), 'DELETE: the ad, its saves and chats are gone');
select ok(exists (select 1 from public.board_file_queue where path like '%/' || (select id from ids where name = 'ad2') || '/%'), 'DELETE: its photo file is queued for deletion');

-- 15. Clean-up: runs twice without harm and leaves nothing without its parent
update public.board_ads set ends_on = (now() at time zone 'Australia/Melbourne')::date - 31, hidden = false where id = (select id from ids where name = 'ad1');
update public.board_reports set state = 'done' where ad_id = (select id from ids where name = 'ad1');
update public.board_topics set last_activity_at = now() - interval '61 days' where guide = false;
select pg_temp.be(1);
select ok(public.board_cleanup_tick() like 'ok %', 'CLEAN-UP: runs');
select ok(public.board_cleanup_tick() like 'ok %', 'CLEAN-UP: runs twice without harm');
select ok(not exists (select 1 from public.board_ads where id = (select id from ids where name = 'ad1')), 'CLEAN-UP: an ad 30 days past its end is deleted');
select ok(not exists (select 1 from public.board_chats c where not exists (select 1 from public.board_ads a where a.id = c.ad_id))
  and not exists (select 1 from public.board_messages m where not exists (select 1 from public.board_chats c where c.id = m.chat_id))
  and not exists (select 1 from public.board_votes v where not exists (select 1 from public.board_replies r where r.id = v.reply_id))
  and not exists (select 1 from public.board_interest i where not exists (select 1 from public.board_ads a where a.id = i.ad_id))
  and not exists (select 1 from public.board_alerts x where (x.ad_id is not null and not exists (select 1 from public.board_ads a where a.id = x.ad_id))),
  'CLEAN-UP: no chat, message, vote, interest or alert without its parent');
select ok(exists (select 1 from public.board_topics where id = (select id from ids where name = 'topic1')), 'CLEAN-UP: a guide stays');
select ok((select (last_cleanup->>'ok')::boolean from public.board_settings limit 1), 'CLEAN-UP: counts are kept for Settings');
-- a student who left: content goes, a guide stays as "Past student"
-- the student withdraws (set directly; the fixture skips the enrolment's own checks)
set local session_replication_role = replica;
update public.intake_enrolments set status = 'withdrawn' where student_id = '5b0000ad-0000-0000-0000-000000000011';
set local session_replication_role = origin;
select ok(public.board_cleanup_tick() like 'ok %', 'LEFT: clean-up runs');
select ok(not exists (select 1 from public.board_ads where student_id = '5b0000ad-0000-0000-0000-000000000011') and not exists (select 1 from public.board_alerts where student_id = '5b0000ad-0000-0000-0000-000000000011'),
  'LEFT: their ads and alerts are deleted');
select is((select past_student from public.board_topics where id = (select id from ids where name = 'topic1')), true, 'LEFT: their guide stays as "Past student"');
select pg_temp.be(12);
select is(public.board_topic((select id from ids where name = 'topic1'))->>'who', 'Past student', 'LEFT: shown as "Past student"');

-- 16. Switch off again: every function refuses
select pg_temp.be(1);
select lives_ok('select public.board_switch(false)', 'SWITCH: off again');
select pg_temp.be(12);
select throws_ok('select public.board_topics()', '42501', 'The Student board is switched off.', 'SWITCH: off = Talk refuses');
select throws_ok('select public.board_chats()', '42501', 'The Student board is switched off.', 'SWITCH: off = Messages refuse');

select * from finish();
rollback;
