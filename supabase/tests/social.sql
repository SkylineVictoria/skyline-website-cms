begin;
-- SOCIAL (owner 2026-12-23): the rules of the Social module, part by part.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- rows left by a browser run on the lab are set aside inside this transaction
set local session_replication_role = replica; set local storage.allow_delete_query = 'true';
do $c$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'social\_%' loop execute format('delete from public.%I', t); end loop; delete from storage.objects where bucket_id = 'social-media'; end $c$;
set local session_replication_role = origin;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('5c000000-0000-0000-0000-00000000000' || n)::uuid, 'zz.social' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from generate_series(1, 5) n;
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('zz-social-1', 'Zz Admin', 'zz.social1@example.test', 'Admin', 'Active', '5c000000-0000-0000-0000-000000000001', false, false),
 ('zz-social-2', 'Zz Approver', 'zz.social2@example.test', 'Editor', 'Active', '5c000000-0000-0000-0000-000000000002', false, false),
 ('zz-social-3', 'Zz Writer', 'zz.social3@example.test', 'Editor', 'Active', '5c000000-0000-0000-0000-000000000003', false, false),
 ('zz-social-4', 'Zz Editor', 'zz.social4@example.test', 'Editor', 'Active', '5c000000-0000-0000-0000-000000000004', false, false);
-- person 5 has a login but no staff account (an agent, trainer or student)
create or replace function pg_temp.be(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '5c000000-0000-0000-0000-00000000000' || n, true); perform set_config('request.jwt.claims', json_build_object('sub', '5c000000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); end $$;

-- 1. Off by default, and nobody is told
select pg_temp.be(1);
select is(public.social_state(), '{"on": false, "role": "admin", "canSwitch": true}'::jsonb, 'SWITCH: off by default; an Admin may turn it on');
select throws_ok('select public.social_brand_get()', '42501', 'Social is switched off.', 'SWITCH: off = every function refuses, for an Admin too');
select throws_ok('select public.social_team()', '42501', 'Social is switched off.', 'SWITCH: the team is closed while off');
select pg_temp.be(4);
select is(public.social_state(), '{"on": false, "role": null, "canSwitch": false}'::jsonb, 'SWITCH: an Editor learns nothing while it is off');
select throws_ok('select public.social_switch(true)', '42501', 'Only an Admin can do this.', 'SWITCH: an Editor cannot turn it on');
select pg_temp.be(1);
select is(public.social_switch(true)->>'on', 'true', 'SWITCH: an Admin turns it on');
select lives_ok('select public.social_switch(true)', 'SWITCH: a second press changes nothing');

-- 2. Roles
select lives_ok($$select public.social_team_save('zz-social-2', 'approver')$$, 'TEAM: an Admin adds an Approver');
select lives_ok($$select public.social_team_save('zz-social-3', 'writer')$$, 'TEAM: an Admin adds a Writer');
select throws_ok($$select public.social_team_save('zz-social-1', 'writer')$$, '22023', null, 'TEAM: an Admin needs no part');
select throws_ok($$select public.social_team_save('zz-social-3', 'owner')$$, '22023', null, 'TEAM: only Approver or Writer');
select pg_temp.be(2);
select is(public.social_state()->>'role', 'approver', 'ROLE: the Approver');
select throws_ok($$select public.social_team_save('zz-social-4', 'writer')$$, '42501', 'Only an Admin can do this.', 'ROLE: an Approver cannot change the team');
select is(public.social_brand_save('{"tagline":" Skills ","hashtags":["#Slit","slit","car care!",""],"avoidWords":["cheap","Cheap"],"look":"teal"}'::jsonb) - 'name' - 'logo' - 'rto' - 'cricos' - 'website' - 'phone',
  '{"tagline":"Skills","voice":"","hashtags":["#Slit","#carcare"],"avoidWords":["cheap"],"look":"teal"}'::jsonb, 'BRAND: an Approver saves it; hashtags are cleaned, doubles dropped');
select throws_ok($$select public.social_brand_save('{"look":"pink"}')$$, '22023', null, 'BRAND: only the four looks');
select pg_temp.be(3);
select is(public.social_brand_get()->>'look', 'teal', 'ROLE: a Writer reads the brand kit');
select throws_ok($$select public.social_brand_save('{}')$$, '42501', 'Only an Admin or an Approver can do this.', 'ROLE: a Writer cannot change it');
select throws_ok('select public.social_switch(false)', '42501', null, 'ROLE: a Writer cannot switch the module');
select pg_temp.be(4);
select is(public.social_state()->>'on', 'false', 'ROLE: an Editor outside the team does not see it');
select throws_ok('select public.social_brand_get()', '42501', null, 'ROLE: an Editor outside the team is refused');
select pg_temp.be(5);
select is(public.social_state(), '{"on": false, "role": null, "canSwitch": false}'::jsonb, 'ROLE: a student, trainer or agent sees nothing');
select throws_ok('select public.social_brand_get()', '42501', null, 'ROLE: a student, trainer or agent is refused');
select throws_ok('select * from public.social_members', '42501', null, 'RLS: the tables are closed to the browser');
select pg_temp.be(1);
select lives_ok($$select public.social_team_save('zz-social-3', null)$$, 'TEAM: an Admin removes a Writer');
select pg_temp.be(3);
select throws_ok('select public.social_brand_get()', '42501', null, 'TEAM: removed means refused at once');
reset role;
set local role anon;
select throws_ok('select public.social_state()', '42501', null, 'ROLE: not signed in = no function at all');
reset role;

-- 3. History and closed tables
select is((select count(*)::int from public.social_audit where action = 'switched_on'), 1, 'HISTORY: switched on once, by one press');
select throws_ok($$update public.social_audit set action = 'x'$$, '42501', null, 'HISTORY: cannot be changed');
-- PART 2. Accounts, posts, approval, results
select pg_temp.be(1);
select lives_ok($$select public.social_team_save('zz-social-3', 'writer')$$, 'P2: the Writer is back');
select set_config('zz.conn', public.social_connection_start('meta')::text, true);
select is(public.social_connection_start('meta')::text, current_setting('zz.conn'), 'ACCOUNTS: one connection, however often Connect is pressed');
select pg_temp.be(2);
select throws_ok($$select public.social_connection_start('meta')$$, '42501', 'Only an Admin can do this.', 'ACCOUNTS: an Approver cannot connect an account');
select throws_ok($$select public.social_work_claim(1)$$, '42501', null, 'WORK: the queue is closed to every signed-in person');
reset role;
update public.comms_testing_mode set enabled = false;
select public.social_accounts_found(current_setting('zz.conn')::uuid, '[{"platform":"facebook","id":"101","name":"Zz Page"},{"platform":"facebook","id":"102","name":"Zz Other"},{"platform":"instagram","id":"201","name":"zz_insta"}]');
insert into storage.objects(bucket_id, name) values ('social-media', 'main/media/5c000000-0000-0000-0000-0000000000a1.jpg'), ('social-media', 'main/permissions/5c000000-0000-0000-0000-0000000000b1.pdf');
create or replace function pg_temp.post(p jsonb) returns uuid language sql as $$ select (public.social_post_save('{"title":"Zz","body":"Check your oil","people":"none","platforms":["facebook"]}'::jsonb || p)->>'id')::uuid $$;
create or replace function pg_temp.why(p jsonb) returns text language sql as $$ select coalesce(string_agg(q, ' '), '') from jsonb_array_elements_text(public.social_post_save('{"title":"Zz","body":"Check your oil","people":"none","platforms":["facebook"]}'::jsonb || p)->'problems') q $$;
create or replace function pg_temp.day(n int) returns date language sql as $$ select (now() at time zone 'Australia/Melbourne')::date + n $$;
select pg_temp.be(3);
select is((select count(*)::int from jsonb_array_elements(public.social_accounts_list()) a where a->>'platform' = 'facebook' and (a->>'inUse')::boolean), 1, 'ACCOUNTS: one Facebook page is in use');

-- words that stop a post
select is(pg_temp.why('{}'), '', 'CHECK: a plain post is ready');
select is(pg_temp.why('{"body":"Starts [date]"}'), 'Fill in every [gap] first.', 'CHECK: a [gap] stops it');
select is(pg_temp.why('{"bigWords":"[number] places"}'), 'Fill in every [gap] first.', 'CHECK: a [gap] on the picture stops it');
select is((select string_agg(w, ' / ') from unnest(array['Study with us, guaranteed PR', 'We guarantee you a job', 'Job guaranteed!', 'The easy way to a visa', 'You will get a job', 'Pathway to permanent residency', '100% pass']) w where pg_temp.why(jsonb_build_object('body', w)) !~ 'promise'), null, 'CHECK: promises of PR, a visa, a job or a result stop it');
select is((select string_agg(w, ' / ') from unnest(array['Learn to service brakes', 'Our trainers know the job', 'Ask Home Affairs about visas', 'Prepare for work in a workshop']) w where pg_temp.why(jsonb_build_object('body', w)) <> ''), null, 'CHECK: honest words pass');
select is(pg_temp.why('{"body":"Cheap oil"}'), 'Take out "cheap": the brand kit says we never use it.', 'CHECK: the brand kit''s own words');
select ok(pg_temp.why('{"platforms":["instagram"]}') ~ 'needs a picture', 'CHECK: Instagram needs a picture');
select ok(pg_temp.why('{"platforms":["linkedin"]}') ~ 'LinkedIn is not connected', 'CHECK: only connected places');
select ok(pg_temp.why('{"people":null}') ~ 'shows or names a student', 'PERMISSION: the question must be answered');
select throws_ok($$select pg_temp.post('{"linkUrl":"javascript:alert(1)"}')$$, '22023', null, 'CHECK: only https links');

-- course posts
reset role;
insert into public.cms_courses(id, slug, code, name, status, mode, is_active, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('zz-social-c', 'zz-social-c', 'ZZS101', 'Zz Course', 'Draft', 'On campus', true, '0305', '321211', 'Certificate III');
insert into public.cms_settings(name, rto, cricos) select 'Zz Institute', '45989', '04114B' where not exists (select 1 from public.cms_settings where tenant_id is null);
update public.cms_settings set name = coalesce(nullif(btrim(name), ''), 'Zz Institute'), rto = '45989', cricos = '04114B' where tenant_id is null;
select pg_temp.be(3);
select ok(pg_temp.why('{"courseId":"zz-social-c"}') ~ 'not published' and pg_temp.why('{"courseId":"zz-social-c"}') ~ 'CRICOS code. One is missing', 'COURSE: a draft course without a CRICOS code is stopped');
reset role; set local session_replication_role = replica; update public.cms_courses set status = 'Published', is_active = true, archived_at = null, tga_on_scope = true, cricos = '112739C' where id = 'zz-social-c'; set local session_replication_role = origin; select pg_temp.be(3);
select is(pg_temp.why('{"courseId":"zz-social-c"}'), 'This course has no coming intake.', 'COURSE: it needs a real coming intake');
reset role; set local session_replication_role = replica; insert into public.course_intakes(course_id, start_date, is_active) values ('zz-social-c', pg_temp.day(20), true); set local session_replication_role = origin; select pg_temp.be(3);
select is(pg_temp.why('{"courseId":"zz-social-c"}'), '', 'COURSE: published, in scope, with an intake is ready');
select set_config('zz.co', pg_temp.post('{"courseId":"zz-social-c"}')::text, true);
select ok(public.social_post_get(current_setting('zz.co')::uuid)->'texts'->>'facebook' ~ 'RTO 45989 \| CRICOS Provider 04114B \| ZZS101 Zz Course \(CRICOS 112739C\)', 'COURSE: our name, RTO, CRICOS and the course code are added');
reset role; set local session_replication_role = replica; update public.cms_courses set tga_on_scope = false where id = 'zz-social-c'; set local session_replication_role = origin; select pg_temp.be(3);
select is(pg_temp.why('{"courseId":"zz-social-c"}'), 'This course is not on our scope.', 'COURSE: not on scope is stopped');

-- written permission
select throws_ok($$select public.social_permission_save('Zz Student', current_date - 5, 'main/permissions/5c000000-0000-0000-0000-0000000000b1.pdf', true)$$, '22023', null, 'PERMISSION: under 18 needs a parent or guardian');
select throws_ok($$select public.social_permission_save('Zz Student', current_date - 5, 'main/permissions/none.pdf', false)$$, '22023', 'Add the signed form.', 'PERMISSION: needs the signed form');
select set_config('zz.perm', public.social_permission_save('Zz Student', current_date - 5, 'main/permissions/5c000000-0000-0000-0000-0000000000b1.pdf', true, 'Zz Parent')::text, true);
select ok(pg_temp.why('{"people":"yes"}') ~ 'written permission', 'PERMISSION: a post with a student needs one');
select is(pg_temp.why(jsonb_build_object('people', 'yes', 'permissionIds', jsonb_build_array(current_setting('zz.perm')))), '', 'PERMISSION: with it, ready');

-- approval, double taps, Melbourne time
select set_config('zz.a', pg_temp.post(jsonb_build_object('people', 'yes', 'permissionIds', jsonb_build_array(current_setting('zz.perm'))))::text, true);
select throws_ok($$select public.social_post_schedule(current_setting('zz.a')::uuid, 1)$$, '42501', null, 'APPROVAL: a Writer cannot post');
select is(public.social_post_send(current_setting('zz.a')::uuid, 1, pg_temp.day(3), '10:00')->>'status', 'waiting', 'APPROVAL: a Writer sends for approval');
select is(public.social_post_send(current_setting('zz.a')::uuid, 1, pg_temp.day(3), '10:00')->>'time', '10:00', 'APPROVAL: a second tap changes nothing, and the time is Melbourne time');
select throws_ok($$select public.social_post_step(current_setting('zz.a')::uuid, 'back', 'no')$$, '42501', null, 'APPROVAL: a Writer cannot send back');
select throws_ok($$select public.social_post_send(current_setting('zz.a')::uuid, 1, pg_temp.day(-1), '10:00')$$, '22023', null, 'TIME: the past is refused');
select throws_ok($$select skyline_private.social_when('2027-10-03', '02:30')$$, '42501', null, 'TIME: the inner functions are closed');
reset role;
select throws_ok($$select skyline_private.social_when('2027-10-03', '02:30')$$, '22023', null, 'TIME: an hour the clocks skip is refused');
select is(skyline_private.social_when('2027-10-02', '09:00'), '2027-10-01 23:00+00'::timestamptz, 'TIME: the day before the clocks change');
select is(skyline_private.social_when('2027-10-03', '09:00'), '2027-10-02 22:00+00'::timestamptz, 'TIME: the day they change, still 9 am in Melbourne');
select pg_temp.be(2);
select throws_ok($$select public.social_post_step(current_setting('zz.a')::uuid, 'back', ' ')$$, '22023', null, 'APPROVAL: sending back needs a note');
select is(public.social_post_schedule(current_setting('zz.a')::uuid, 1, pg_temp.day(3), '10:00')->>'status', 'scheduled', 'APPROVAL: an Approver schedules');
select is(public.social_post_step(current_setting('zz.a')::uuid, 'move', null, pg_temp.day(4), '11:30')->>'status', 'scheduled', 'PLANNER: a new time keeps the approval');
select pg_temp.be(3);
select is((public.social_post_save(jsonb_build_object('id', current_setting('zz.a'), 'version', 1, 'title', 'Zz', 'body', 'New words', 'people', 'yes', 'permissionIds', jsonb_build_array(current_setting('zz.perm')), 'platforms', '["facebook"]'::jsonb)))->>'status', 'draft', 'APPROVAL: an edited post needs approval again');
select throws_ok($$select public.social_post_save(jsonb_build_object('id', current_setting('zz.a'), 'version', 1, 'body', 'Old window'))$$, '40001', null, 'EDIT: an old window cannot overwrite newer words');
select pg_temp.be(2);
select lives_ok($$select public.social_post_schedule(current_setting('zz.a')::uuid, 2, pg_temp.day(3), '10:00')$$, 'APPROVAL: approved again');
select is(public.social_permission_take_back(current_setting('zz.perm')::uuid)->>'stopped', '1', 'PERMISSION: taken back stops the waiting post');
select is(public.social_post_get(current_setting('zz.a')::uuid)->>'status', 'draft', 'PERMISSION: it does not go out');
select throws_ok($$select public.social_post_schedule(current_setting('zz.a')::uuid, 2, pg_temp.day(3), '10:00')$$, '22023', null, 'PERMISSION: and cannot be scheduled again');

-- going out: two places, one fails, only that one is tried again; a lost answer is never sent twice
select set_config('zz.m', public.social_media_add('main/media/5c000000-0000-0000-0000-0000000000a1.jpg', 'image', 'image/jpeg', 1080, 1350)::text, true);
select set_config('zz.b', pg_temp.post(jsonb_build_object('mediaId', current_setting('zz.m'), 'alt', 'A car', 'platforms', '["facebook","instagram"]'::jsonb, 'linkUrl', 'https://example.test/x'))::text, true);
select is(public.social_post_schedule(current_setting('zz.b')::uuid, 1)->>'status', 'scheduled', 'POST NOW: goes to the queue');
select is(public.social_post_schedule(current_setting('zz.b')::uuid, 1)->>'version', '1', 'POST NOW: a second tap changes nothing');
reset role;
select set_config('zz.w', public.social_work_claim(5)::text, true);
select is(jsonb_array_length(current_setting('zz.w')::jsonb), 2, 'WORK: both places are taken once');
select is(jsonb_array_length(public.social_work_claim(5)), 0, 'WORK: a second worker gets nothing');
create or replace function pg_temp.w(p text, k text) returns text language sql as $$ select q->>k from jsonb_array_elements(current_setting('zz.w')::jsonb) q where q->>'platform' = p $$;
select ok(pg_temp.w('facebook', 'text') ~ '/go/[0-9a-f]{10}', 'LINK: each place has its own tracked link');
select ok(public.social_work_go(pg_temp.w('facebook', 'target')::uuid, pg_temp.w('facebook', 'lease')::uuid), 'WORK: the last look says go');
select ok(not public.social_work_go(pg_temp.w('facebook', 'target')::uuid, pg_temp.w('facebook', 'lease')::uuid), 'WORK: go is said once only');
select public.social_work_done(pg_temp.w('facebook', 'target')::uuid, pg_temp.w('facebook', 'lease')::uuid, 'posted', null, '101_9', 'https://facebook.test/9');
select public.social_work_done(pg_temp.w('instagram', 'target')::uuid, pg_temp.w('instagram', 'lease')::uuid, 'failed', 'Picture refused');
select is((select status from public.social_posts where id = current_setting('zz.b')::uuid), 'failed', 'RESULT: one place failed');
select pg_temp.be(2);
select throws_ok($$select public.social_post_step(current_setting('zz.b')::uuid, 'retry', null, null, null, 'facebook')$$, '22023', null, 'RETRY: never where it already went out');
select is(public.social_post_step(current_setting('zz.b')::uuid, 'retry', null, null, null, 'instagram')->>'status', 'posting', 'RETRY: only the place that failed');
reset role;
select set_config('zz.w', public.social_work_claim(5)::text, true);
select is((select string_agg(q->>'platform', ',') from jsonb_array_elements(current_setting('zz.w')::jsonb) q), 'instagram', 'RETRY: only Instagram goes again');
select public.social_work_go(pg_temp.w('instagram', 'target')::uuid, pg_temp.w('instagram', 'lease')::uuid);
update public.social_post_targets set lease_until = now() - interval '1 second' where id = pg_temp.w('instagram', 'target')::uuid;
select public.social_tick();
select is((select state from public.social_post_targets where id = pg_temp.w('instagram', 'target')::uuid), 'unknown', 'RESULT: a lost answer says so');
select is(jsonb_array_length(public.social_work_claim(5)), 0, 'RESULT: and is never sent again by itself');
set local role anon;
select is(public.social_link_open((select substring(pg_temp.w('instagram', 'text') from '/go/([0-9a-f]{10})'))), 'https://example.test/x', 'LINK: opens for anyone and is counted');
select is(public.social_link_open('nothing'), null, 'LINK: an unknown code opens nothing');
reset role;
select is((select count(*)::int from public.social_link_clicks), 1, 'LINK: one click counted');

-- too late, testing mode, switched off
select pg_temp.be(3); select set_config('zz.c', pg_temp.post('{}')::text, true); select public.social_post_send(current_setting('zz.c')::uuid, 1, pg_temp.day(1), '10:00');
select pg_temp.be(2); select set_config('zz.d', pg_temp.post('{}')::text, true); select public.social_post_schedule(current_setting('zz.d')::uuid, 1); select set_config('zz.e', pg_temp.post('{}')::text, true); select public.social_post_schedule(current_setting('zz.e')::uuid, 1);
reset role; update public.social_posts set go_at = now() - interval '1 minute' where id = current_setting('zz.c')::uuid;
select public.social_tick();
select is((select status || ': ' || note from public.social_posts where id = current_setting('zz.c')::uuid), 'draft: Not approved in time, so it did not go out.', 'APPROVAL: not approved in time does not go out');
select set_config('zz.w', public.social_work_claim(1)::text, true);
update public.comms_testing_mode set enabled = true;
select is(public.social_work_claim(5), '[]'::jsonb, 'TESTING MODE: nothing is taken');
select ok(not public.social_work_go(pg_temp.w('facebook', 'target')::uuid, pg_temp.w('facebook', 'lease')::uuid), 'TESTING MODE: what was already taken stops too');
select public.social_tick();
select is((select count(*)::int from public.social_post_targets where post_id in (current_setting('zz.d')::uuid, current_setting('zz.e')::uuid) and error = 'Testing mode is on. Nothing was sent.'), 2, 'TESTING MODE: the post says nothing was sent');
update public.comms_testing_mode set enabled = false;
select pg_temp.be(2); select set_config('zz.f', pg_temp.post('{}')::text, true); select public.social_post_schedule(current_setting('zz.f')::uuid, 1);
reset role; update public.social_settings set enabled = false;
select is(public.social_work_claim(5), '[]'::jsonb, 'SWITCH: off = nothing goes out');
select is(public.social_tick(), 'off', 'SWITCH: off = the timer does nothing');
update public.social_settings set enabled = true; update public.social_posts set go_at = now() - interval '7 hours' where id = current_setting('zz.f')::uuid; select public.social_tick();
select is((select state from public.social_post_targets where post_id = current_setting('zz.f')::uuid), 'failed', 'SWITCH: turned on again later, an old post does not suddenly go out');
select pg_temp.be(4);
select throws_ok($$insert into storage.objects(bucket_id, name) values ('social-media', 'main/media/5c000000-0000-0000-0000-0000000000a2.jpg')$$, '42501', null, 'FILES: only the team adds files');
select is((select count(*)::int from storage.objects where bucket_id = 'social-media'), 0, 'FILES: only the team sees them');
select pg_temp.be(3);
select is((select count(*)::int from storage.objects where bucket_id = 'social-media'), 2, 'FILES: the team reads its own');
select throws_ok($$insert into storage.objects(bucket_id, name) values ('social-media', 'other/media/5c000000-0000-0000-0000-0000000000a2.jpg')$$, '42501', null, 'FILES: not in another organisation''s folder');
reset role;

-- SHORT: a finished tall video of 3 to 90 seconds
insert into storage.objects(bucket_id, name) select 'social-media', 'main/media/5c000000-0000-0000-0000-0000000000b' || g || '.mp4' from generate_series(1, 4) g;
create or replace function pg_temp.short(p_n int, p_w int, p_h int, p_s numeric) returns text language sql as $$
  select coalesce((select string_agg(q, ' ') from jsonb_array_elements_text(public.social_post_save(jsonb_build_object('kind', 'short', 'body', 'Zz short', 'people', 'none', 'alt', 'A car', 'platforms', '["facebook"]'::jsonb,
    'mediaId', public.social_media_add('main/media/5c000000-0000-0000-0000-0000000000b' || p_n || '.mp4', 'video', 'video/mp4', p_w, p_h, p_s)))->'problems') q where q like 'A Short%'), '') $$;
select pg_temp.be(3);
select is(pg_temp.short(1, 1080, 1920, 20), '', 'SHORT: a tall 20 second video is fine');
select matches(pg_temp.short(2, 1080, 1920, 120), '3 to 90 seconds', 'SHORT: two minutes is too long');
select matches(pg_temp.short(3, 1920, 1080, 20), 'tall video', 'SHORT: a wide video is stopped');
select matches(pg_temp.short(4, null, null, null), '3 to 90 seconds.*tall video', 'SHORT: an unread video is stopped');
reset role;

-- PART 5. Leads and the enquiry page
create or replace function pg_temp.ask(p jsonb) returns jsonb language sql as $$ select public.social_enquiry_save('{"name":"Zz Lead","phone":"0400 111 222","email":"","over18":"true","consent":"true","wording":"Yes, contact me"}'::jsonb || p) $$;
create or replace function pg_temp.lead(p_phone text) returns public.social_leads language sql as $$ select * from public.social_leads where phone = p_phone $$;
set local role anon;
select throws_ok($$select public.social_enquiry_save('{}')$$, '42501', null, 'ENQUIRY: only our own function saves it, after the human check');
select is(public.social_enquiry_page()->>'open', 'true', 'ENQUIRY: the page is open while Social is on');
select is(public.social_enquiry_page('nothing')->>'open', 'false', 'ENQUIRY: a wrong campaign link is closed');
reset role;
select throws_ok($$select pg_temp.ask('{"consent":"false"}')$$, '22023', 'Tick the box so we may contact you.', 'CONSENT: no tick, no enquiry');
select throws_ok($$select pg_temp.ask('{"over18":""}')$$, '22023', null, 'ENQUIRY: 18 or over must be answered');
select throws_ok($$select pg_temp.ask('{"over18":"false"}')$$, '22023', null, 'ENQUIRY: under 18 needs a parent or guardian');
select throws_ok($$select pg_temp.ask('{"phone":""}')$$, '22023', 'Write your phone number or your email.', 'ENQUIRY: a phone or an email');
select throws_ok($$select pg_temp.ask('{"phone":"12"}')$$, '22023', null, 'ENQUIRY: a phone that cannot be right is refused');
select is(pg_temp.ask('{}'), '{"ok": true}'::jsonb, 'ENQUIRY: saved, and it tells nothing else');
select is(pg_temp.ask('{"phone":"+61 400 111 222","email":"Zz.Lead@example.test"}'), '{"ok": true}'::jsonb, 'ENQUIRY: the same person again gets the same answer');
select is(pg_temp.ask('{"phone":"","email":"zz.lead@example.test "}'), '{"ok": true}'::jsonb, 'ENQUIRY: and again by email');
select is((select count(*)::int from public.social_leads), 1, 'LEAD: the same phone or email makes one lead');
select is((pg_temp.lead('+61400111222')).email, 'zz.lead@example.test', 'LEAD: the missing email was filled in');
select is((select count(*)::int from public.notification_deliveries d join public.comm_messages m on m.id = d.hub_message_id where d.recipient_email = 'zz.lead@example.test'), 1, 'THANK YOU: one email, not three');
select ok((select d.body from public.notification_deliveries d where d.recipient_email = 'zz.lead@example.test') ~ '/stop/[0-9a-f]{32}', 'STOP: every email carries the stop link');
select set_config('zz.lead', (pg_temp.lead('+61400111222')).id::text, true);
select pg_temp.be(3);
select throws_ok('select public.social_leads_list()', '42501', 'Only an Admin or an Approver can do this.', 'LEAD: a Writer does not see people''s details');
select pg_temp.be(5);
select throws_ok('select public.social_leads_list()', '42501', null, 'LEAD: an agent, trainer or student is refused');
select pg_temp.be(2);
select is(jsonb_array_length(public.social_leads_list()), 1, 'LEAD: an Approver sees the board');
select is(public.social_lead_step(current_setting('zz.lead')::uuid, 'no_answer')->>'stage', 'called', 'LEAD: a call moves New to Called');
select is(public.social_lead_step(current_setting('zz.lead')::uuid, 'interested')->>'stage', 'interested', 'LEAD: interested');
select throws_ok($$select public.social_lead_step(current_setting('zz.lead')::uuid, 'move', 'enrolled')$$, '22023', 'Enrolled fills by itself when the student is enrolled.', 'LEAD: nobody types Enrolled');
select throws_ok($$select public.social_lead_step(current_setting('zz.lead')::uuid, 'lost', '')$$, '22023', 'Say why.', 'LEAD: not interested asks why');
select throws_ok($$select public.social_lead_send(current_setting('zz.lead')::uuid, gen_random_uuid(), 'email', 'Hi', 'We guarantee you a visa')$$, '22023', null, 'SEND: no promises');
select throws_ok($$select public.social_lead_send(current_setting('zz.lead')::uuid, gen_random_uuid(), 'email', 'Hi', 'We start on [date]')$$, '22023', null, 'SEND: no [gap]');
select lives_ok($$select public.social_lead_send(current_setting('zz.lead')::uuid, '5c000000-0000-0000-0000-0000000000e1', 'email', 'Our course', 'Come and see us') from generate_series(1, 3)$$, 'SEND: pressed three times');
reset role;
select is((select count(*)::int from public.comm_messages where subject = 'Our course'), 1, 'SEND: it goes once');
update public.comms_testing_mode set enabled = true, allow_emails = '{}', allow_domains = '{}', allow_phones = '{}';
select pg_temp.be(2);
select throws_ok($$select public.social_lead_send(current_setting('zz.lead')::uuid, gen_random_uuid(), 'email', 'Hi', 'Hello')$$, '22023', 'Testing mode is on. Nothing was sent.', 'TESTING: nothing is sent');
reset role; update public.comms_testing_mode set enabled = false; select pg_temp.be(2);
select is(public.social_lead_save('{"name":"Zz Other","phone":"0400111222"}')->>'joined', 'true', 'LEAD: adding the same phone by hand opens the lead we have');
select set_config('zz.l2', public.social_lead_save('{"name":"Zz Walk","phone":"0400333444","platform":"visit"}')->>'id', true);
select throws_ok($$select public.social_lead_step(current_setting('zz.l2')::uuid, 'talked')$$, '42501', null, 'CONSENT: without a yes, no call');
select throws_ok($$select public.social_lead_send(current_setting('zz.l2')::uuid, gen_random_uuid(), 'sms', '', 'Hello')$$, '42501', null, 'CONSENT: without a yes, no text');
select throws_ok($$select public.social_lead_save(jsonb_build_object('id', current_setting('zz.l2'), 'name', 'Zz Walk', 'email', 'zz.lead@example.test'))$$, '23505', null, 'LEAD: a correction cannot take another lead''s email');
-- stop on every channel, and it stays
reset role; set local role anon;
select is(public.social_stop('0'), true, 'STOP: a wrong link tells nothing');
reset role; select public.social_stop((select stop_code from public.social_leads where id = current_setting('zz.lead')::uuid));
select pg_temp.be(2);
select is(public.social_lead_get(current_setting('zz.lead')::uuid)->>'canContact', 'false', 'STOP: the link stops the person');
select throws_ok($$select public.social_lead_step(current_setting('zz.lead')::uuid, 'talked')$$, '42501', null, 'STOP: no call');
select throws_ok($$select public.social_lead_send(current_setting('zz.lead')::uuid, gen_random_uuid(), 'email', 'Hi', 'Hello')$$, '42501', null, 'STOP: no email');
select throws_ok($$select public.social_lead_send(current_setting('zz.lead')::uuid, gen_random_uuid(), 'sms', '', 'Hello')$$, '42501', null, 'STOP: no text');
select is(public.social_lead_erase(current_setting('zz.lead')::uuid), true, 'REMOVE: the details can be removed');
reset role;
select is((select count(*)::int from public.social_leads where name ~ 'Lead' or email ~ 'zz.lead' or phone = '+61400111222') + (select count(*)::int from public.comm_messages where to_address = 'zz.lead@example.test') + (select count(*)::int from public.comm_conversations where email = 'zz.lead@example.test'), 0, 'REMOVE: name, phone, email and messages are gone');
select is((select count(*)::int from public.social_leads), 2, 'REMOVE: the row stays for the counts');
select pg_temp.be(2);
select is(public.social_lead_save('{"name":"Zz Back","phone":"0400111222"}')->>'canContact', 'false', 'STOP: still kept after the details are gone');
reset role; select pg_temp.ask('{}');
select is(skyline_private.social_can_contact(pg_temp.lead('+61400111222')), true, 'CONSENT: the person says yes again on the form');
-- a reply, a stop by text, enrolment, 12 months
insert into public.comm_conversations(person_kind, display_name, phone) values ('other', 'Zz Back', '+61400111222');
update public.social_leads set conversation_id = (select id from public.comm_conversations where phone = '+61400111222'), last_contact_at = now() - interval '2 days', waiting_since = null where phone = '+61400111222';
insert into public.comm_messages(conversation_id, direction, channel, body, status, created_at) select conversation_id, 'in', 'sms', 'When do you start?', 'received', now() - interval '1 day' from public.social_leads where phone = '+61400111222';
select public.social_tick();
select ok((pg_temp.lead('+61400111222')).waiting_since is not null, 'REPLY: a reply puts the person back in the waiting line');
insert into public.comm_messages(conversation_id, direction, channel, body, status, created_at) select conversation_id, 'in', 'sms', ' STOP please', 'received', now() + interval '1 second' from public.social_leads where phone = '+61400111222';
select public.social_tick();
select is(skyline_private.social_can_contact(pg_temp.lead('+61400111222')), false, 'STOP: a STOP text stops every channel');
set local session_replication_role = replica;
insert into public.agencies(id, name, code, is_direct) values ('5c000000-0000-0000-0000-0000000000f1', 'Zz Agency', 'zzsocag', false);
insert into public.enrollment_students(id, agency_id, full_name, email, phone) values ('5c000000-0000-0000-0000-0000000000f2', '5c000000-0000-0000-0000-0000000000f1', 'Zz Walk', 'zz.walk@example.test', '0400 333 444');
insert into public.enrollment_applications(id, agency_id, student_id, status, created_at) values ('5c000000-0000-0000-0000-0000000000f3', '5c000000-0000-0000-0000-0000000000f1', '5c000000-0000-0000-0000-0000000000f2', 'enrolled', now() - interval '1 year');
set local session_replication_role = origin;
select public.social_tick(); select pg_temp.be(2);
select is(public.social_lead_get(current_setting('zz.l2')::uuid)->>'agency', 'Zz Agency', 'AGENT: a person who already has an agent shows the agency');
select is(public.social_lead_get(current_setting('zz.l2')::uuid)->>'stage', 'new', 'ENROLLED: an old enrolment does not count for a new lead');
reset role; set local session_replication_role = replica; update public.enrollment_applications set created_at = now() + interval '1 second' where id = '5c000000-0000-0000-0000-0000000000f3'; set local session_replication_role = origin;
select public.social_tick();
select is((select stage from public.social_leads where id = current_setting('zz.l2')::uuid), 'enrolled', 'ENROLLED: fills by itself from the student''s own application');
update public.comm_messages set created_at = now() - interval '14 months' where direction = 'in';
update public.social_leads set last_contact_at = now() - interval '13 months'; select public.social_tick();
select is((select count(*)::int from public.social_leads where erased_at is null), 0, '12 MONTHS: details go 12 months after the last contact');
select is((select email from public.enrollment_students where id = '5c000000-0000-0000-0000-0000000000f2'), 'zz.walk@example.test', '12 MONTHS: the student record is never touched');

-- PART 6. The Inbox
insert into public.integration_definitions(id, name, auth_type, availability, description) values ('social_meta', 'Facebook and Instagram (Social)', 'oauth2', 'available', 'x') on conflict (id) do nothing;
insert into public.integration_connections(id, connector_id) select '5c000000-0000-0000-0000-0000000000c6', 'social_meta' where not exists (select 1 from public.integration_connections where connector_id = 'social_meta' and tenant_id is null);
delete from public.social_accounts where platform in ('facebook', 'instagram') and not exists (select 1 from public.social_post_targets t where t.account_id = social_accounts.id);
update public.social_accounts set in_use = false where platform in ('facebook', 'instagram');
insert into public.social_accounts(platform, connection_id, external_id, name, in_use) select p, (select id from public.integration_connections where connector_id = 'social_meta' and tenant_id is null limit 1), x, n, true from (values ('facebook', 'PG6', 'Zz Page'), ('instagram', 'IG6', '@zz')) v(p, x, n);
create or replace function pg_temp.ev(p jsonb) returns jsonb language sql as $$ select public.social_inbox_receive(jsonb_build_array('{"platform":"facebook","account":"PG6","kind":"comment","what":"add","personId":"P1","personName":"Zz Ana","words":"How much is it?","post":"PG6_1"}'::jsonb || jsonb_build_object('at', now() - interval '1 hour') || p)) $$;
create or replace function pg_temp.th(p_ext text) returns public.social_inbox_threads language sql as $$ select * from public.social_inbox_threads where external_id = p_ext $$;
update public.comms_testing_mode set enabled = false;
select is(pg_temp.ev('{"id":"C1"}')->>'saved', '1', 'INBOX: a comment comes in');
select is(pg_temp.ev('{"id":"C1"}')->>'saved', '0', 'INBOX: the same comment again is saved once');
select ok((pg_temp.th('C1')).waiting_since is not null, 'INBOX: it waits for a reply');
select pg_temp.ev('{"id":"C2","parent":"C1","personName":"Zz Ben","words":"Me too"}');
select is((select count(*)::int from public.social_inbox_threads), 1, 'INBOX: an answer under a comment joins its conversation');
select is(pg_temp.ev('{"id":"X1","account":"OTHER"}')->>'saved', '0', 'INBOX: a page that is not ours is ignored');
select is(pg_temp.ev('{"id":"C9","own":true,"parent":"NONE"}')->>'saved', '0', 'INBOX: our own first comment makes no conversation');
select is(pg_temp.ev('{"id":"M1","kind":"message","personId":"U1","personName":"","words":"Hi, call me on 0400 111 333"}')->'names'->0->>'person', 'U1', 'INBOX: a private message without a name asks for the name');
select public.social_inbox_named((pg_temp.th('U1')).id, 'Zz Cara'); select is((pg_temp.th('U1')).person_name, 'Zz Cara', 'INBOX: the name is filled in');
select set_config('zz.t1', (pg_temp.th('C1')).id::text, true), set_config('zz.t2', (pg_temp.th('U1')).id::text, true), set_config('zz.m1', (select id::text from public.social_inbox_messages where external_id = 'C1'), true);
select pg_temp.be(3); select throws_ok($$select public.social_inbox_list('comment')$$, '42501', null, 'INBOX: a Writer does not see it');
select pg_temp.be(5); select throws_ok($$select public.social_inbox_list('comment')$$, '42501', null, 'INBOX: an agent, trainer or student has no access');
select throws_ok($$select public.social_inbox_receive('[]')$$, '42501', null, 'INBOX: nobody signed in can put a message in');
select pg_temp.be(2);
select is(public.social_inbox_list('comment')->'waiting', '{"comment":1,"message":1,"review":0}'::jsonb, 'INBOX: how many wait');
select is(jsonb_array_length(public.social_inbox_list('comment', 'answered')->'rows'), 0, 'INBOX: nothing answered yet');
select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), 'We guarantee you a job')$$, current_setting('zz.t1')), '22023', 'Take out the promise about PR, a visa, a job or a result.', 'REPLY: no promises');
select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), 'It is [price]')$$, current_setting('zz.t1')), '22023', 'Fill in every [gap] first.', 'REPLY: no [gap]');
select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), %L)$$, current_setting('zz.t1'), w), '22023', 'Everyone can read this reply. Do not say or hint that this person is a student.', 'PUBLIC REPLY: never confirms a student: ' || w) from unnest(array['Thank you for studying with us', 'You were a great student', 'Your trainer will call you', 'Sorry about your enrolment', 'As our student you know this']) w;
select lives_ok(format($$select public.social_inbox_reply(%L, '5c000000-0000-0000-0000-0000000006a1', 'Thank you for asking. Please send us a message.')$$, current_setting('zz.t1')), 'REPLY: an Approver replies');
select is(public.social_inbox_reply(current_setting('zz.t1')::uuid, '5c000000-0000-0000-0000-0000000006a1', 'Thank you for asking. Please send us a message.')->>'again', 'true', 'DOUBLE TAP: the same press changes nothing');
select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), 'Another one')$$, current_setting('zz.t1')), '22023', 'A reply is going out now. Wait a moment.', 'REPLY: one at a time');
reset role;
select is((select count(*)::int from public.social_inbox_messages where way = 'out'), 1, 'DOUBLE TAP: one reply is waiting to go');
select is(public.social_inbox_claim('5c000000-0000-0000-0000-0000000006a1')->>'to', 'C1', 'SEND: goes under the first comment');
select is(public.social_inbox_claim('5c000000-0000-0000-0000-0000000006a1'), null, 'SEND: taken once, never twice');
select pg_temp.ev('{"id":"R1","parent":"C1","own":true,"words":"Thank you for asking. Please send us a message."}');
select public.social_inbox_sent('5c000000-0000-0000-0000-0000000006a1', 'sent', 'R1');
select is((select count(*)::int from public.social_inbox_messages where way = 'out'), 1, 'SEND: the platform telling us about our own reply makes no second one');
select is((select state from public.social_inbox_messages where external_id = 'R1'), 'sent', 'SEND: sent');
select ok((pg_temp.th('C1')).waiting_since is null, 'INBOX: answered');
select pg_temp.ev(jsonb_build_object('id', 'C3', 'parent', 'C1', 'words', 'Can I get PR with this?', 'at', now() + interval '1 second'));
select pg_temp.be(2);
select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), 'Yes, call us')$$, current_setting('zz.t1')), '22023', 'This is a visa question. Send them to Home Affairs or a registered migration agent.', 'VISA: a visa question needs the safe reply');
select lives_ok(format($$select public.social_inbox_reply(%L, '5c000000-0000-0000-0000-0000000006a2', 'We cannot give visa advice. Please ask the Department of Home Affairs or a registered migration agent.')$$, current_setting('zz.t1')), 'VISA: the safe reply goes');
reset role; select public.social_inbox_claim('5c000000-0000-0000-0000-0000000006a2');
update public.social_inbox_messages set lease_until = now() - interval '1 minute' where id = '5c000000-0000-0000-0000-0000000006a2'; select public.social_tick();
select is((select state from public.social_inbox_messages where id = '5c000000-0000-0000-0000-0000000006a2'), 'unknown', 'SEND: no answer = we could not tell');
select is(public.social_inbox_claim('5c000000-0000-0000-0000-0000000006a2'), null, 'SEND: and it is never sent again by itself');
select pg_temp.be(2); select lives_ok(format($$select public.social_inbox_hide(%L, true)$$, current_setting('zz.m1')), 'HIDE: an Approver may hide a comment'); reset role;
select public.social_inbox_hidden(current_setting('zz.m1')::uuid, true); select is(skyline_private.social_thread_json(pg_temp.th('C1'))->>'hidden', 'true', 'HIDE: hidden');
update public.comms_testing_mode set enabled = true; select pg_temp.be(2);
select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), 'Hello there')$$, current_setting('zz.t2')), '22023', 'Testing mode is on. Nothing was sent.', 'TESTING MODE: no reply goes out');
select throws_ok(format($$select public.social_inbox_hide(%L, false)$$, current_setting('zz.m1')), '22023', 'Testing mode is on. Nothing was sent.', 'TESTING MODE: nothing is hidden or shown');
reset role; update public.comms_testing_mode set enabled = false; select pg_temp.be(2);
select set_config('zz.il', public.social_lead_save('{"name":"Zz Cara","phone":"0400 111 333","platform":"facebook","consent":"true","consentHow":"In the chat"}')->>'id', true);
select is(public.social_inbox_step(current_setting('zz.t2')::uuid, 'lead', current_setting('zz.il')::uuid)->>'leadId', current_setting('zz.il'), 'LEAD: the conversation is joined to the lead');
select lives_ok(format($$select public.social_inbox_reply(%L, '5c000000-0000-0000-0000-0000000006a3', 'Your trainer will call you')$$, current_setting('zz.t2')), 'PRIVATE: a private message may speak about their class');
reset role; select public.social_inbox_claim('5c000000-0000-0000-0000-0000000006a3'); select public.social_inbox_sent('5c000000-0000-0000-0000-0000000006a3', 'failed', null, 'Facebook said no');
select is((select state from public.social_inbox_messages where id = '5c000000-0000-0000-0000-0000000006a3'), 'failed', 'SEND: a clear no is shown as failed');
select ok((pg_temp.th('U1')).waiting_since is not null, 'SEND: a failed reply leaves the person waiting');
select pg_temp.ev('{"id":"M2","kind":"message","personId":"U1","words":"STOP"}'); 
select ok((pg_temp.th('U1')).stopped_at is not null and not (select may_contact from public.social_leads where id = current_setting('zz.il')::uuid), 'STOP: a stop in the chat stops every channel');
select pg_temp.be(2); select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), 'Hello')$$, current_setting('zz.t2')), '42501', 'This person asked us to stop. Do not write to them.', 'STOP: no reply after a stop');
reset role; update public.social_inbox_threads set stopped_at = null, last_in_at = now() - interval '25 hours' where external_id = 'U1'; select pg_temp.be(2);
select throws_ok(format($$select public.social_inbox_reply(%L, gen_random_uuid(), 'Hello')$$, current_setting('zz.t2')), '42501', 'More than 24 hours have passed. You can reply when they write again.', '24 HOURS: a private message is answered within a day');
reset role;
select pg_temp.ev('{"id":"C1","what":"edit","words":"How much is it now?"}'); select is((select words from public.social_inbox_messages where external_id = 'C1'), 'How much is it now?', 'INBOX: an edited comment changes');
select pg_temp.ev('{"id":"C1","what":"remove"}'); select is((select words from public.social_inbox_messages where external_id = 'C1'), '', 'INBOX: a deleted comment loses its words');
select is(skyline_private.social_inbox_no(pg_temp.th('C1')), 'This comment was deleted.', 'INBOX: no reply under a deleted comment');
select pg_temp.be(2); select public.social_lead_step(current_setting('zz.il')::uuid, 'lost', 'Other'); select public.social_lead_erase(current_setting('zz.il')::uuid); reset role;
select is((select count(*)::int from public.social_inbox_messages m join public.social_inbox_threads t on t.id = m.thread_id where t.id = current_setting('zz.t2')::uuid and (m.words <> '' or t.person_name <> '')), 0, 'DELETE: a person''s details go from the Inbox too');
update public.social_inbox_threads set last_at = now() - interval '13 months'; select public.social_tick();
select is((select count(*)::int from public.social_inbox_threads where erased_at is null), 0, '12 MONTHS: conversations go 12 months after the last contact');
update public.social_settings set enabled = false; select is(pg_temp.ev('{"id":"C8"}')->>'saved', '0', 'SWITCH: while off nothing comes in'); update public.social_settings set enabled = true;

-- PART 7. Campaigns
reset role;
select pg_temp.be(2);
create or replace function pg_temp.camp(p jsonb, n int default 1) returns jsonb language sql as $$ select public.social_campaign_make(jsonb_build_object('id', '5c000000-0000-0000-0000-00000000070' || n, 'kind', 'intake', 'name', 'Zz Campaign ' || n, 'courseId', 'zz-camp-c', 'startsOn', pg_temp.day(1), 'endsOn', pg_temp.day(15), 'ownerId', 'zz-social-2',
  'answers', jsonb_build_object('audience', 'career', 'startDate', pg_temp.day(20)), 'posts', jsonb_build_array(jsonb_build_object('title', 'Zz 1', 'body', 'Start with us', 'people', 'none', 'platforms', '["facebook"]'::jsonb, 'day', pg_temp.day(1), 'time', '17:30', 'enquire', true),
  jsonb_build_object('title', 'Zz 2', 'body', 'Come and see', 'people', 'none', 'platforms', '["facebook"]'::jsonb, 'day', pg_temp.day(3), 'time', '17:30'))) || p) $$;
reset role; set local session_replication_role = replica;
insert into public.cms_courses(id, slug, code, name, status, mode, is_active, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level, tga_on_scope, cricos) values ('zz-camp-c', 'zz-camp-c', 'ZZK101', 'Zz Camp Course', 'Published', 'On campus', true, '0305', '321211', 'Certificate III', true, '112741D') on conflict do nothing;
insert into public.course_intakes(course_id, start_date, is_active) values ('zz-camp-c', pg_temp.day(20), true);
delete from public.social_leads;
insert into public.social_leads(name, phone, course_id, stage, may_contact, last_contact_at, lost_reason) select 'Zz Old ' || i, '+6140000' || (1000 + i), 'zz-camp-c', case when i = 1 then 'lost' else 'called' end, i <= 13, now() - interval '60 days', case when i = 1 then 'Too far' end from generate_series(1, 14) i;
insert into public.social_leads(name, phone, stage, may_contact, last_contact_at) values ('Zz New', '+61400002001', 'called', true, now()), ('Zz In', '+61400002002', 'enrolled', true, now() - interval '60 days');
set local session_replication_role = origin;
select pg_temp.be(3); select throws_ok($$select pg_temp.camp('{}')$$, '42501', null, 'CAMPAIGN: a Writer cannot make one'); select throws_ok($$select public.social_campaigns_list()$$, '42501', null, 'CAMPAIGN: a Writer does not see them');
select pg_temp.be(5); select throws_ok($$select pg_temp.camp('{}')$$, '42501', null, 'CAMPAIGN: an agent, trainer or student has no access');
select pg_temp.be(2);
select throws_ok($$select pg_temp.camp('{"answers":{"audience":"indian students"}}')$$, '22023', null, 'CAMPAIGN: the audience comes from the list only');
select throws_ok($$select pg_temp.camp(jsonb_build_object('answers', jsonb_build_object('startDate', pg_temp.day(21))))$$, '22023', 'Choose a real start date of this course.', 'CAMPAIGN: a made-up start date is refused');
select throws_ok($$select pg_temp.camp('{"courseId":"zz-social-c"}')$$, '22023', null, 'CAMPAIGN: a course that is not on our scope is refused');
select throws_ok($$select pg_temp.camp('{"ownerId":"zz-social-3"}')$$, '22023', 'Choose who follows up.', 'CAMPAIGN: only an Admin or an Approver follows up');
select throws_ok($$select pg_temp.camp(jsonb_build_object('endsOn', pg_temp.day(2)))$$, '22023', 'A post is outside the days of the campaign.', 'CAMPAIGN: posts stay inside its days');
select throws_ok($$select pg_temp.camp(jsonb_build_object('startsOn', pg_temp.day(-1)))$$, '22023', null, 'CAMPAIGN: it cannot start in the past');
select throws_ok($$select pg_temp.camp('{"posts":[]}')$$, '22023', null, 'CAMPAIGN: it has posts');
select throws_ok($$select pg_temp.camp('{"kind":"stories"}')$$, '22023', 'Choose the written permission of the student first.', 'CAMPAIGN: a student story needs written permission');
select throws_ok($$select pg_temp.camp('{"kind":"open_day","answers":{"date":"2020-01-01","place":"Zz"}}')$$, '22023', null, 'CAMPAIGN: an open day needs a day to come');
select is((select count(*)::int from jsonb_array_elements(public.social_campaigns_list())), 0, 'CAMPAIGN: a refusal leaves nothing behind');
select is(pg_temp.camp('{}')->>'posts', '2', 'CAMPAIGN: two drafts are made');
select is(pg_temp.camp('{}')->>'posts', '2', 'CAMPAIGN: a second tap makes nothing new');
select is((select string_agg((x->>'status') || ' ' || (x->>'time'), ', ') from jsonb_array_elements(public.social_campaign_get('5c000000-0000-0000-0000-000000000701')->'plan') x), 'draft 17:30, draft 17:30', 'CAMPAIGN: they are drafts with their Melbourne time');
select is((select count(*)::int from jsonb_array_elements(public.social_posts_list(pg_temp.day(0), pg_temp.day(7))) x where x->>'campaign' = 'Zz Campaign 1'), 2, 'CAMPAIGN: the Planner shows them with the name');
select ok(public.social_campaign_get('5c000000-0000-0000-0000-000000000701')->'plan'->0->>'linkUrl' = public.social_campaign_get('5c000000-0000-0000-0000-000000000701')->>'link', 'CAMPAIGN: the link goes to its own enquiry page');
select set_config('zz.k1', public.social_campaign_get('5c000000-0000-0000-0000-000000000701')->'plan'->0->>'id', true), set_config('zz.k2', public.social_campaign_get('5c000000-0000-0000-0000-000000000701')->'plan'->1->>'id', true);
select is(public.social_post_get(current_setting('zz.k1')::uuid)->'problems', '[]'::jsonb, 'CAMPAIGN: a draft is ready to approve');
select is(public.social_post_schedule(current_setting('zz.k1')::uuid, 1, pg_temp.day(1), '17:30')->>'status', 'scheduled', 'CAMPAIGN: each post is approved by itself');
select is(public.social_campaign_step('5c000000-0000-0000-0000-000000000701', 'pause')->>'status', 'paused', 'PAUSE: paused');
select throws_ok($$select public.social_post_schedule(current_setting('zz.k2')::uuid, 1, pg_temp.day(3), '17:30')$$, '22023', 'The campaign is paused.', 'PAUSE: nothing new can be approved');
reset role; update public.social_posts set go_at = now() - interval '1 minute' where id = current_setting('zz.k1')::uuid; update public.comms_testing_mode set enabled = false;
select is(public.social_work_claim(10), '[]'::jsonb, 'PAUSE: a waiting post does not go out');
select public.social_tick(); select is((select status || ' ' || note from public.social_posts where id = current_setting('zz.k1')::uuid), 'draft The campaign was paused, so it did not go out.', 'PAUSE: its time passes, it goes back to draft');
select pg_temp.be(2);
select is(public.social_campaign_step('5c000000-0000-0000-0000-000000000701', 'resume')->>'status', 'active', 'PAUSE: it goes on');
select is(public.social_post_schedule(current_setting('zz.k2')::uuid, 1, pg_temp.day(3), '17:30')->>'status', 'scheduled', 'PAUSE: approving works again');
select is(public.social_campaign_step('5c000000-0000-0000-0000-000000000701', 'stop')->>'posts', '0', 'STOP: its waiting posts are cancelled');
select throws_ok($$select public.social_campaign_step('5c000000-0000-0000-0000-000000000701', 'resume')$$, '22023', null, 'STOP: a stopped campaign stays stopped');
-- leads and enrolled
select is(public.social_campaign_people('zz-camp-c'), 13, 'BRING BACK: only people who said yes, quiet for 30 days, not enrolled');
select is(pg_temp.camp('{"kind":"bring_back"}', 2)->>'leads', '13', 'BRING BACK: they join the campaign');
reset role;
select is((select string_agg(n::text, ',' order by d) from (select call_on d, count(*) n from public.social_leads where call_on is not null group by 1) z), '10,3', 'BRING BACK: ten calls a working day');
select is((select count(*)::int from public.social_leads where extract(isodow from call_on) > 5), 0, 'BRING BACK: no calls on a weekend');
select is((select stage || ' ' || owner_id from public.social_leads where name = 'Zz Old 1'), 'new zz-social-2', 'BRING BACK: a closed one opens again with its staff member');
select is((select call_on from public.social_leads where name = 'Zz Old 14'), null, 'BRING BACK: no consent means no call');
select is((select lead from skyline_private.social_lead_put(null, 'Zz Old 2', '+61400001002', null, '{"campaignId":"5c000000-0000-0000-0000-000000000701"}', null)), (select id from public.social_leads where name = 'Zz Old 2'), 'CAMPAIGN: the same phone stays one lead');
update public.social_leads set stage = 'enrolled' where name = 'Zz Old 2';
select pg_temp.be(1); select is((select (x->>'leads') || ' ' || (x->>'enrolled') from jsonb_array_elements(public.social_campaigns_list()) x where x->>'name' = 'Zz Campaign 1'), '1 1', 'CAMPAIGN: leads and enrolled are counted');
reset role;

-- PART 8. The Library
reset role; delete from public.social_slots; delete from public.social_library; delete from public.social_topics;
create or replace function pg_temp.lib(n int, p jsonb default '{}', q jsonb default '{}') returns uuid language sql as $$ select public.social_library_save(jsonb_build_object('id', ('5c000000-0000-0000-0000-0000000008' || lpad(n::text, 2, '0'))::uuid, 'topicId', current_setting('zz.tp'), 'reuse', 'again', 'stop', 'never',
  'post', jsonb_build_object('title', 'Zz tip ' || n, 'body', 'Check your oil ' || n, 'people', 'none', 'platforms', '["facebook"]'::jsonb) || q) || p) $$;
create or replace function pg_temp.why(n int) returns text language sql as $$ select x->>'why' from jsonb_array_elements(public.social_library_get()->'posts') x where x->>'id' = '5c000000-0000-0000-0000-0000000008' || lpad(n::text, 2, '0') $$;
select pg_temp.be(5); select throws_ok($$select public.social_library_get()$$, '42501', null, 'LIBRARY: an agent, trainer or student has no access');
select pg_temp.be(3);
select is((select string_agg(x->>'name', ', ') from jsonb_array_elements(public.social_library_get()->'topics') x), 'Courses, Student stories, Workshop tips, Life in Melbourne, SLIT news', 'LIBRARY: the five topics are there');
select set_config('zz.tp', (select x->>'id' from jsonb_array_elements(public.social_library_get()->'topics') x where x->>'name' = 'Workshop tips'), true);
select throws_ok($$select public.social_topic_save(null, 'Zz')$$, '42501', null, 'LIBRARY: a Writer does not change topics');
select throws_ok($$select public.social_slot_set(1, '10:00', current_setting('zz.tp')::uuid)$$, '42501', null, 'LIBRARY: a Writer does not change the times');
select throws_ok($$select public.social_fill(1)$$, '42501', null, 'LIBRARY: a Writer does not fill the planner');
select lives_ok($$select pg_temp.lib(1)$$, 'LIBRARY: a Writer adds a post'); select pg_temp.lib(1);
select is(jsonb_array_length(public.social_library_get()->'posts'), 1, 'LIBRARY: a second tap adds nothing');
select throws_ok($$select pg_temp.lib(2, '{"stop":"date"}')$$, '22023', 'Choose the last day.', 'LIBRARY: a stop date needs a day');
select throws_ok($$select pg_temp.lib(2, '{"stop":"times","stopTimes":0}')$$, '22023', null, 'LIBRARY: a number of times is 1 to 100');
select throws_ok($$select pg_temp.lib(2, '{}', '{"linkUrl":"http://x"}')$$, '22023', null, 'LIBRARY: a link starts with https');
select pg_temp.lib(3, '{}', '{"body":"[What does this show?]"}'), pg_temp.lib(4, '{}', '{"body":"We guarantee you a job"}'), pg_temp.lib(5, '{}', '{"people":"yes"}'), pg_temp.lib(6, '{}', '{"courseId":"zz-social-c"}');
select is(pg_temp.why(1), null, 'LIBRARY: a good post is ready'); select is(pg_temp.why(3), 'Fill in the [gap].', 'LIBRARY: a [gap] is not used'); select matches(pg_temp.why(4), 'promise', 'LIBRARY: a promise is not used');
select matches(pg_temp.why(5), 'written permission', 'LIBRARY: a student needs written permission'); select matches(pg_temp.why(6), 'course', 'LIBRARY: a course that is not open is not used');
select pg_temp.be(2);
select throws_ok($$select public.social_fill(1)$$, '22023', 'Choose your posting times first.', 'FILL: it needs times');
select throws_ok($$select public.social_topic_save(null, ' workshop TIPS ')$$, '22023', null, 'LIBRARY: a topic name is used once');
select throws_ok($$select public.social_slot_set(1, '23:00', current_setting('zz.tp')::uuid)$$, '22023', null, 'LIBRARY: no posting at night');
select public.social_slot_set(d, '10:00', current_setting('zz.tp')::uuid) from generate_series(1, 7) d; select public.social_slot_set(7, '10:00', current_setting('zz.tp')::uuid);
select is(jsonb_array_length(public.social_library_get()->'slots'), 7, 'LIBRARY: one topic for each time');
select set_config('zz.f', public.social_fill(1)::text, true); select is(current_setting('zz.f')::jsonb->>'made', '1', 'FILL: one ready post makes one draft');
select ok((current_setting('zz.f')::jsonb->'empty'->>'Workshop tips')::int >= 5, 'FILL: it says which times stay empty');
reset role; select is((select status || ' ' || to_char(go_at at time zone 'Australia/Melbourne', 'HH24:MI') from public.social_posts where library_id is not null), 'draft 10:00', 'FILL: a draft at the Melbourne time, not approved');
select pg_temp.be(2); select is(pg_temp.why(1), 'Used in the last 14 days.', 'LIBRARY: the same post waits 14 days');
select is(public.social_fill(1)->>'made', '0', 'FILL: pressing again adds nothing');
select pg_temp.lib(7, '{"reuse":"once"}'), pg_temp.lib(8, jsonb_build_object('stop', 'date', 'stopOn', pg_temp.day(-1))), pg_temp.lib(9, '{"stop":"times","stopTimes":1}');
select is(pg_temp.why(8), 'Its last day has passed.', 'LIBRARY: it stops on its date');
select is(public.social_fill(1)->>'made', '2', 'FILL: the two new posts fill two empty times');
select pg_temp.lib(10, '{"reuse":"once"}');
reset role;
select is(skyline_private.social_fill_core(null, 1, true)->>'made', '1', 'AUTO FILL: shared engine creates a system draft');
select is(skyline_private.social_fill_core(null, 1, true)->>'made', '0', 'AUTO FILL: repeat is idempotent');
select ok(exists(select 1 from public.social_posts where library_id = '5c000000-0000-0000-0000-000000000810' and status = 'draft' and approved_version is null and created_by is null and created_by_name = 'Social automation'), 'AUTO FILL: no fabricated approver, no automatic approval');
select pg_temp.be(2);
select is(pg_temp.why(7), 'Used once.', 'LIBRARY: once is once'); select is(pg_temp.why(9), 'Used 1 times.', 'LIBRARY: it stops after its number of times');
select ok((public.social_fill(8)->>'made')::int between 2 and 3, 'FILL: over eight weeks only the endless post comes back, 14 days apart');
reset role; select ok((select min(g) >= interval '14 days' from (select slot_at - lag(slot_at) over (order by slot_at) g from public.social_posts where library_id = '5c000000-0000-0000-0000-000000000801') z where g is not null), 'FILL: never sooner than 14 days');
select is((select count(*)::int from (select slot_at from public.social_posts where library_id is not null group by 1 having count(*) > 1) z), 0, 'FILL: one post for each time');
select pg_temp.be(2); select public.social_topic_save(current_setting('zz.tp')::uuid, 'Workshop tips', true); select pg_temp.lib(10);
select is(public.social_fill(1)->>'made', '0', 'FILL: a paused topic is left out');
select public.social_library_remove('5c000000-0000-0000-0000-000000000801'); select is(pg_temp.why(1), null, 'LIBRARY: a post taken out is gone');
reset role; select ok((select count(*) > 0 from public.social_posts where library_id = '5c000000-0000-0000-0000-000000000801'), 'LIBRARY: its drafts stay in the Planner');
select pg_temp.be(2); select throws_ok($$select pg_temp.lib(1, '{}', '{"body":"New"}')$$, 'P0002', null, 'LIBRARY: a post taken out cannot be changed');
select ok((select count(*) = 0 from jsonb_array_elements(public.social_our_pages()) x where x->>'link' !~ '^https://' or x->>'link' ~ '(404|:)$'), 'LIBRARY: only our own open pages and courses');
reset role;

-- PART 9. Results
reset role; update public.social_accounts set in_use = true, state = 'connected' where platform in ('facebook', 'instagram') and external_id in ('PG6', 'IG6'); update public.social_leads set created_at = now() - interval '2 years'; delete from public.social_link_clicks; update public.social_post_targets set state = 'cancelled' where state = 'posted'; update public.social_inbox_messages set at = now() - interval '2 years', created_at = now() - interval '2 years';
insert into public.social_posts(id, title, body, status, platforms) values ('5c000000-0000-0000-0000-000000000901', 'Zz Best', 'x', 'posted', '{facebook,instagram}'), ('5c000000-0000-0000-0000-000000000902', 'Zz Quiet', 'x', 'posted', '{facebook}');
insert into public.social_post_targets(id, post_id, platform, account_id, state, external_id, posted_at) select v.i::uuid, v.p::uuid, v.f, (select id from public.social_accounts where platform = v.f and in_use limit 1), 'posted', v.e, now() - v.d from (values
  ('5c000000-0000-0000-0000-000000000911', '5c000000-0000-0000-0000-000000000901', 'facebook', 'PG6_1', interval '1 second'), ('5c000000-0000-0000-0000-000000000912', '5c000000-0000-0000-0000-000000000901', 'instagram', '178', interval '1 second'), ('5c000000-0000-0000-0000-000000000913', '5c000000-0000-0000-0000-000000000902', 'facebook', 'PG6_2', interval '1 second')) v(i, p, f, e, d);
insert into public.social_link_clicks(target_id, at) select '5c000000-0000-0000-0000-000000000911', now() from generate_series(1, 3);
insert into public.social_leads(name, phone, platform, post_id, stage, called_at, may_contact, last_contact_at) values ('Zz R1', '+61400003001', 'facebook', '5c000000-0000-0000-0000-000000000901', 'enrolled', now(), true, now()), ('Zz R2', '+61400003002', 'facebook', '5c000000-0000-0000-0000-000000000901', 'called', now(), true, now()), ('Zz R3', '+61400003003', 'phone', null, 'new', null, true, now());
delete from public.social_inbox_messages where thread_id = (select id from public.social_inbox_threads order by id limit 1);
insert into public.social_inbox_messages(tenant_id, account_id, thread_id, way, external_id, words, state, at) select t.tenant_id, t.account_id, t.id, v.w, v.e, 'x', v.s, now() - v.d from (select * from public.social_inbox_threads order by id limit 1) t, (values ('in', 'ZR1', 'received', interval '30 minutes'), ('in', 'ZR2', 'received', interval '25 minutes'), ('out', 'ZR3', 'sent', interval '10 minutes'), ('out', 'ZR4', 'failed', interval '5 minutes')) v(w, e, s, d);
select pg_temp.be(3); select throws_ok($$select public.social_results()$$, '42501', null, 'RESULTS: a Writer does not see them'); select pg_temp.be(5); select throws_ok($$select public.social_results()$$, '42501', null, 'RESULTS: an agent, trainer or student has no access');
select throws_ok($$select public.social_insights_claim(5)$$, '42501', null, 'RESULTS: nobody signed in reads the queue');
select pg_temp.be(2); select throws_ok($$select public.social_results('year')$$, '22023', null, 'RESULTS: this month or the last 3 months');
select set_config('zz.r', public.social_results('quarter')::text, true);
select is((select string_agg(current_setting('zz.r')::jsonb->>k, ' ' order by o) from unnest(array['posts', 'leads', 'called', 'enrolled', 'clicks']) with ordinality u(k, o)), '2 3 2 1 3', 'RESULTS: posts, leads, called, enrolled and taps');
select is(current_setting('zz.r')::jsonb->'platforms'->0->>'platform', 'facebook', 'RESULTS: the platform with the most leads is first'); select is(current_setting('zz.r')::jsonb->'platforms'->0->>'leads', '2', 'RESULTS: leads of each platform');
select is(current_setting('zz.r')::jsonb->'best'->0->>'title', 'Zz Best', 'RESULTS: the best post brought the most leads'); select is((current_setting('zz.r')::jsonb->>'replyMinutes')::int, 20, 'RESULTS: reply time counts from the first question to our answer; a failed reply does not count');
select is(current_setting('zz.r')::jsonb->>'stars', null, 'RESULTS: no reviews, no stars'); select ok((select sum((x->>'n')::int) from jsonb_array_elements(current_setting('zz.r')::jsonb->'times') x) >= 7, 'RESULTS: active times are taps, messages and leads');
reset role; select is(jsonb_array_length(public.social_insights_claim(40)), 3, 'NUMBERS: each post that is out is asked once'); select is(public.social_insights_claim(40), '[]'::jsonb, 'NUMBERS: not again the same day');
select public.social_insights_save('5c000000-0000-0000-0000-000000000911', 5, 1, 2, null); select public.social_insights_save('5c000000-0000-0000-0000-000000000911', null, 4, null, null);
select is((select likes || ' ' || comments || ' ' || shares || ' ' || coalesce(views::text, '-') from public.social_post_targets where id = '5c000000-0000-0000-0000-000000000911'), '5 4 2 -', 'NUMBERS: a missing number never wipes an old one');
update public.social_post_targets set numbers_at = null, posted_at = now() - interval '91 days' where id = '5c000000-0000-0000-0000-000000000911'; select is(public.social_insights_claim(40), '[]'::jsonb, 'NUMBERS: they stop after 90 days');
update public.social_post_targets set numbers_at = null where id = '5c000000-0000-0000-0000-000000000912'; update public.social_settings set enabled = false; select is(public.social_insights_claim(40), '[]'::jsonb, 'NUMBERS: nothing is read while Social is off'); update public.social_settings set enabled = true;

-- PART 10. AI and the trainer's link
reset role; insert into public.social_leads(name, phone, platform, may_contact, last_contact_at) values ('Zz Harpreet Singh', '+61400003009', 'website', true, now()); update public.cms_settings set phone = '03 9125 1661'; insert into public.social_brand(tenant_id, avoid_words) values (public.tenant_current(), '{cheap}') on conflict do nothing; update public.social_brand set avoid_words = '{cheap}';
select pg_temp.be(5); select throws_ok($$select public.social_ai_start('{"action":"make","words":{}}')$$, '42501', null, 'AI: an agent, trainer or student has no access');
select pg_temp.be(3); select set_config('zz.ai', public.social_ai_start('{"action":"make","words":{"main":"zz harpreet singh passed, call 0400 111 222 or a@b.com, or us on 03 9125 1661, starts 1 March 2027"}}')::text, true);
select is(current_setting('zz.ai')::jsonb->'words'->>'main', '[name] passed, call [phone] or [email], or us on 03 9125 1661, starts 1 March 2027', 'AI: names, emails and phone numbers are taken out before anything is sent; ours stays');
select ok(position('CRICOS' in current_setting('zz.ai')) = 0, 'AI: only what is needed is sent'); select is(current_setting('zz.ai')::jsonb->>'left', '99', 'AI: the uses of the day are counted');
select throws_ok(format('select public.social_ai_start(%L)', jsonb_build_object('action', 'replies', 'words', '{}'::jsonb, 'thread', gen_random_uuid())), '42501', null, 'AI: a Writer gets nothing from the Inbox');
select is(public.social_ai_check('Learn to change a tyre.'), null, 'AI CHECK: good words pass'); select ok(public.social_ai_check('We guarantee a job.') is not null, 'AI CHECK: no promise'); select ok(public.social_ai_check('A cheap course') like '%cheap%', 'AI CHECK: no word the brand kit forbids'); select ok(public.social_ai_check('Good for your visa') is not null, 'AI CHECK: no visa words');
select ok(jsonb_array_length(public.social_ask_options()->'courses') >= 0, 'ASK ME: a Writer reads the open courses');
reset role; insert into public.social_audit(action, actor, at) select 'ai', (select actor from public.social_audit where action = 'ai' order by at desc limit 1), now() from generate_series(1, 99);
select pg_temp.be(3); select throws_ok($$select public.social_ai_start('{"action":"make","words":{}}')$$, '54000', null, 'AI: at most 100 a day for one person');
reset role; insert into public.social_inbox_threads(id, tenant_id, account_id, platform, kind, external_id, person_name, last_words, last_at) select '5c000000-0000-0000-0000-000000000a01', tenant_id, id, platform, 'comment', 'ZAIT', 'Zz Priya', 'x', now() from public.social_accounts where in_use and platform = 'facebook' limit 1;
insert into public.social_inbox_messages(tenant_id, account_id, thread_id, way, external_id, words, at) select tenant_id, account_id, id, 'in', 'ZAI1', 'I am zz priya, is it hard?', now() from public.social_inbox_threads where id = '5c000000-0000-0000-0000-000000000a01';
select set_config('zz.th', (select thread_id::text from public.social_inbox_messages where external_id = 'ZAI1'), true); select pg_temp.be(2);
select ok(public.social_ai_start(jsonb_build_object('action', 'replies', 'words', '{}'::jsonb, 'thread', current_setting('zz.th')))->'talk'->>'said' like '%I am [name], is it hard?%', 'AI: the name of a person who wrote to us is not sent');
select ok(public.social_ai_check('Thank you for studying with us', current_setting('zz.th')::uuid) is not null, 'AI CHECK: a public reply never hints that somebody is a student');
select pg_temp.be(3); select set_config('zz.tip', public.social_tip_ask('5c000000-0000-0000-0000-000000000902', 'Sam Trainer'), true); select throws_ok($$select public.social_tip_ask('5c000000-0000-0000-0000-000000000902', ' ')$$, '22023', null, 'TIP: the trainer has a name');
reset role; select is((select count(*)::int from public.social_tip_checks where token_hash = current_setting('zz.tip')), 0, 'TIP: the link itself is not kept');
set local role anon; select is(public.social_tip_open(current_setting('zz.tip'))->>'words', 'x', 'TIP: the link shows this one tip'); select is(public.social_tip_open(repeat('a', 36)), null, 'TIP: another link shows nothing');
select throws_ok(format('select public.social_tip_answer(%L, false, null)', current_setting('zz.tip')), '22023', null, 'TIP: a change needs words'); select public.social_tip_answer(current_setting('zz.tip'), true); select public.social_tip_answer(current_setting('zz.tip'), false, 'later');
select throws_ok($$select public.social_tip_state('5c000000-0000-0000-0000-000000000902')$$, '42501', null, 'TIP: nobody outside reads the answers');
select pg_temp.be(3); select is(public.social_tip_state('5c000000-0000-0000-0000-000000000902')->>'answer', 'right', 'TIP: the first answer counts'); select is(public.social_tip_state('5c000000-0000-0000-0000-000000000902')->>'changed', 'false', 'TIP: checked as it is now');
reset role; update public.social_posts set body = 'y' where id = '5c000000-0000-0000-0000-000000000902'; select pg_temp.be(3); select is(public.social_tip_state('5c000000-0000-0000-0000-000000000902')->>'changed', 'true', 'TIP: words changed after the check are named');
select set_config('zz.tip2', public.social_tip_ask('5c000000-0000-0000-0000-000000000902', 'Sam Trainer'), true); reset role; set local role anon; select is(public.social_tip_open(current_setting('zz.tip')), null, 'TIP: a new link closes the old one');
reset role; update public.social_settings set enabled = false; set local role anon; select is(public.social_tip_open(current_setting('zz.tip2')), null, 'TIP: nothing opens while Social is off'); reset role; update public.social_settings set enabled = true;

-- PART 11. Google reviews and Ask for a review
reset role; update public.comms_testing_mode set enabled = false; update public.social_settings set enabled = true;
insert into public.integration_definitions(id, name, auth_type, availability, description) values ('social_google', 'Google (Social)', 'oauth2', 'available', 'x') on conflict (id) do nothing;
insert into public.integration_connections(id, connector_id) select '5c000000-0000-0000-0000-0000000000cb', 'social_google' where not exists (select 1 from public.integration_connections where connector_id = 'social_google' and tenant_id is null);
update public.social_accounts set in_use = false where platform = 'google';
select public.social_accounts_found((select id from public.integration_connections where connector_id = 'social_google' and tenant_id is null limit 1), '[{"platform":"google","id":"accounts/1/locations/2","name":"Zz SLIT","link":"https://g.example.invalid/review"}]');
select is((select link from public.social_accounts where external_id = 'accounts/1/locations/2'), 'https://g.example.invalid/review', 'REVIEWS: the place where people write a review is saved');
create or replace function pg_temp.ga() returns uuid language sql as $$ select id from public.social_accounts where external_id = 'accounts/1/locations/2' $$;
create or replace function pg_temp.gr(p jsonb, p_complete boolean default true) returns integer language sql as $$ select public.social_reviews_save(pg_temp.ga(), jsonb_build_object('average', 4.5, 'total', 2, 'complete', p_complete, 'rows', p)) $$;
create or replace function pg_temp.gt(p text) returns public.social_inbox_threads language sql as $$ select * from public.social_inbox_threads where account_id = pg_temp.ga() and external_id = p $$;
select set_config('zz.r1', jsonb_build_object('id', 'R1', 'name', 'Zz Mia', 'stars', 2, 'words', 'Too slow', 'at', now() - interval '2 hours')::text, true), set_config('zz.r2', jsonb_build_object('id', 'R2', 'name', '', 'stars', 5, 'words', '', 'at', now() - interval '1 hour')::text, true);
select is(jsonb_array_length(public.social_reviews_claim()), 1, 'REVIEWS: a connected Google account is read'); select is(public.social_reviews_claim(), '[]'::jsonb, 'REVIEWS: not again for half an hour');
select is(pg_temp.gr(jsonb_build_array(current_setting('zz.r1')::jsonb, current_setting('zz.r2')::jsonb)), 2, 'REVIEWS: they come in'); select is(pg_temp.gr(jsonb_build_array(current_setting('zz.r1')::jsonb, current_setting('zz.r2')::jsonb)), 0, 'REVIEWS: reading again adds nothing');
select is((pg_temp.gt('R2')).last_words, '(No words, only stars)', 'REVIEWS: only stars is also a review'); select is((select stars from public.social_accounts where id = pg_temp.ga()), 4.5, 'REVIEWS: the average is Google''s own');
select is(pg_temp.gr(jsonb_build_array(jsonb_build_object('id', 'R0', 'name', 'Zz Old', 'stars', 5, 'words', 'x', 'at', now() - interval '13 months')), false), 0, 'REVIEWS: one older than 12 months is not taken in');
select pg_temp.be(3); select throws_ok($$select public.social_review_asking()$$, '42501', null, 'REVIEWS: a Writer has no access'); select throws_ok($$select public.social_reviews_save(gen_random_uuid(), '{}')$$, '42501', null, 'REVIEWS: nobody signed in writes reviews');
reset role; select set_config('zz.r1id', (pg_temp.gt('R1')).id::text, true);
select pg_temp.be(2); select is(jsonb_array_length(public.social_inbox_list('review', 'waiting')->'rows'), 2, 'REVIEWS: an Approver sees who waits');
select throws_ok(format('select public.social_inbox_reply(%L, gen_random_uuid(), %L)', current_setting('zz.r1id'), 'Thank you for being our student.'), '22023', 'Everyone can read this reply. Do not say or hint that this person is a student.', 'REVIEWS: a public answer never says who is a student');
select throws_ok(format('select public.social_review_unreply(%L)', current_setting('zz.r1id')), '22023', null, 'REVIEWS: no reply, nothing to delete');
select lives_ok(format('select public.social_inbox_reply(%L, %L, %L)', current_setting('zz.r1id'), '5c000000-0000-0000-0000-000000000b01', 'We are sorry to hear this. Please call us.'), 'REVIEWS: a person answers');
reset role; select is(public.social_inbox_claim('5c000000-0000-0000-0000-000000000b01')->>'to', 'R1', 'REVIEWS: it goes to that review'); select is(public.social_inbox_claim('5c000000-0000-0000-0000-000000000b01'), null, 'REVIEWS: and once');
select public.social_inbox_sent('5c000000-0000-0000-0000-000000000b01', 'sent', 'R1/reply');
select pg_temp.be(2); select lives_ok(format('select public.social_inbox_reply(%L, %L, %L)', current_setting('zz.r1id'), '5c000000-0000-0000-0000-000000000b02', 'Sorry. Please call us today.'), 'REVIEWS: the answer can be changed');
reset role; select public.social_inbox_claim('5c000000-0000-0000-0000-000000000b02'); select public.social_inbox_sent('5c000000-0000-0000-0000-000000000b02', 'sent', 'R1/reply');
select is((select string_agg(words, '|') from public.social_inbox_messages where thread_id = current_setting('zz.r1id')::uuid and way = 'out'), 'Sorry. Please call us today.', 'REVIEWS: Google keeps one answer, so we show one');
select pg_temp.gr(jsonb_build_array(current_setting('zz.r1')::jsonb || jsonb_build_object('reply', jsonb_build_object('words', 'Sorry. Please call us today.', 'at', now(), 'state', 'REJECTED'))), false);
select ok((pg_temp.gt('R1')).waiting_since is not null, 'REVIEWS: an answer Google refused waits again'); select ok((select state = 'failed' and error like 'Google did not accept%' from public.social_inbox_messages where external_id = 'R1/reply'), 'REVIEWS: and says why');
update public.comms_testing_mode set enabled = true; select pg_temp.be(2); select throws_ok(format('select public.social_review_unreply(%L)', current_setting('zz.r1id')), '22023', 'Testing mode is on. Nothing was sent.', 'REVIEWS: testing mode deletes nothing on Google');
reset role; update public.comms_testing_mode set enabled = false; select pg_temp.be(2); select ok(public.social_review_unreply(current_setting('zz.r1id')::uuid), 'REVIEWS: our answer can be taken away');
reset role; select public.social_review_unreplied(current_setting('zz.r1id')::uuid); select ok((pg_temp.gt('R1')).waiting_since is not null, 'REVIEWS: then it waits for a new one');
select pg_temp.gr(jsonb_build_array(current_setting('zz.r1')::jsonb || jsonb_build_object('stars', 4, 'words', 'Better now', 'at', now()))); select ok((select h.stars = 4 and h.last_words = 'Better now' from public.social_inbox_threads h where h.external_id = 'R1'), 'REVIEWS: a changed review is changed here');
select is((pg_temp.gt('R2')).last_words, '(Deleted)', 'REVIEWS: one that is gone from Google is gone here');
select skyline_private.social_thread_forget(current_setting('zz.r1id')::uuid); select is(pg_temp.gr(jsonb_build_array(current_setting('zz.r1')::jsonb)), 0, 'REVIEWS: one we deleted does not come back');
select pg_temp.be(2); select throws_ok($$select public.social_review_asking_set(true)$$, '42501', null, 'ASK A REVIEW: only an Admin turns it on'); select is(public.social_review_asking()->>'on', 'false', 'ASK A REVIEW: it starts off');
select ok(public.social_review_asking()->>'text' ~ 'good or bad' and public.social_review_asking()->>'text' !~* 'gift|discount|voucher|win', 'ASK A REVIEW: the same words for everyone, and nothing in return');
select pg_temp.be(1); select is(public.social_review_asking_set(true)->>'on', 'true', 'ASK A REVIEW: an Admin turns it on');
reset role; update public.social_settings set ask_reviews_since = now() - interval '5 days';
alter table public.course_completions disable trigger user;
insert into public.enrollment_students(id, agency_id, full_name, email) select ('5c000000-0000-0000-0000-000000000c0' || i)::uuid, (select id from public.agencies order by id limit 1), 'Zz Done ' || i, case when i <> 3 then 'zzdone' || i || '@example.invalid' end from generate_series(1, 4) i;
set local session_replication_role = replica;
insert into public.course_completions(student_id, enrolment_id, course_id, kind, certificate_no, student_name, course_name, issued_at) select ('5c000000-0000-0000-0000-000000000c0' || v.i)::uuid, gen_random_uuid(), (select id from public.cms_courses where tenant_id is null limit 1), v.k, 'ZZC' || v.i || v.k, 'x', 'Zz Course', now() - v.d
  from (values (1, 'certificate', interval '2 days'), (1, 'statement', interval '3 days'), (2, 'statement', interval '2 days'), (3, 'certificate', interval '2 days'), (4, 'certificate', interval '1 hour')) v(i, k, d);
set local session_replication_role = origin; alter table public.course_completions enable trigger user;
insert into public.social_stops(tenant_id, contact_hash) values (null, skyline_private.social_hash('zzdone2@example.invalid')) on conflict do nothing;
update public.comms_testing_mode set enabled = true; select skyline_private.social_reviews_tick(); select is((select count(*)::integer from public.social_review_asks), 0, 'ASK A REVIEW: testing mode asks nobody and uses nobody up');
update public.comms_testing_mode set enabled = false; select is(skyline_private.social_reviews_tick(), 'asked for a review 1', 'ASK A REVIEW: the student who finished is asked'); select is(skyline_private.social_reviews_tick(), 'asked for a review 0', 'ASK A REVIEW: once, also with two documents');
select is((select string_agg(right(student_id::text, 1) || outcome, ',' order by student_id) from public.social_review_asks), '1sent,2stopped,3no_email', 'ASK A REVIEW: a person who said stop, or has no email, is not asked; the day after, not at once');
select is((select count(*)::integer from public.notification_deliveries where event = 'ops_social_review' and recipient_email = 'zzdone1@example.invalid' and body like '%https://g.example.invalid/review%' and body like '%/stop/%'), 1, 'ASK A REVIEW: one email with the review place and a stop link');
select public.social_stop((select stop_code from public.social_review_asks where outcome = 'sent')); select ok(exists (select 1 from public.social_stops where contact_hash = skyline_private.social_hash('zzdone1@example.invalid')), 'ASK A REVIEW: stop is stop everywhere');

-- SOCIAL-WORKSPACE: safe default and role boundaries without calling any provider.
reset role;
select is(skyline_private.social_timer_allowed(), false, 'website.social_timer_enabled defaults to paused');
select is(skyline_private.social_image_limit(), 0, 'website.social_image_monthly_limit defaults to no spending');
select ok(exists(select 1 from public.system_tick_tasks where task = 'social' and enabled), 'SOCIAL: guarded task is registered');
select pg_temp.be(1);
select is((public.social_automation_status()->>'imageLimit')::integer, 0, 'SOCIAL: admin sees the configured image budget');
select throws_ok('select public.social_image_reserve()', '54000', null, 'SOCIAL: zero budget refuses generation');
select pg_temp.be(3);
select throws_ok('select public.social_image_reserve()', '42501', null, 'SOCIAL: writer cannot reserve paid image');
reset role;

-- SOCIAL-CAROUSEL / SOCIAL-AUTO-FILL / SOCIAL-MOTION regressions, synthetic only.
select is(skyline_private.social_auto_fill_weeks(), 0, 'website.social_auto_fill_weeks defaults to paused');
select is(skyline_private.social_auto_fill_tick(), 'draft filling paused', 'AUTO FILL: no timer draft writes by default');
select is(skyline_private.social_motion_limit(), 0, 'website.social_motion_monthly_limit defaults to zero');
select ok(not has_function_privilege('authenticated', 'skyline_private.social_post_save_core(jsonb,uuid,boolean)', 'execute'), 'AUTO FILL: private core cannot be invoked by staff');
select ok(not has_function_privilege('authenticated', 'skyline_private.social_fill_core(uuid,integer,boolean)', 'execute'), 'AUTO FILL: private tenant engine is not a browser RPC');
select pg_temp.be(1);
select throws_ok('select public.social_motion_reserve()', '54000', null, 'MOTION: zero budget refuses paid generation');
select ok(pg_temp.why('{"kind":"carousel","lines":[]}'::jsonb) ~ '2 to 10', 'CAROUSEL: cannot approve without slides');
select ok(pg_temp.why('{"kind":"carousel","platforms":["linkedin"],"lines":[]}'::jsonb) ~ 'Facebook and Instagram only', 'CAROUSEL: unsupported channel is refused');
select ok(pg_temp.why('{"kind":"carousel","lines":[{"mediaId":"fake","path":"other/media/a.jpg","alt":"A"},{"mediaId":"fake","path":"other/media/b.jpg","alt":"B"}]}'::jsonb) ~ 'Review every carousel picture', 'CAROUSEL: forged or wrong-tenant paths cannot be approved');
reset role;
insert into public.social_media(id,path,kind,mime,width,height) values
 ('5c000000-0000-0000-0000-000000000fa1','main/media/5c000000-0000-0000-0000-000000000fa1.jpg','image','image/jpeg',1080,1350),
 ('5c000000-0000-0000-0000-000000000fa2','main/media/5c000000-0000-0000-0000-000000000fa2.jpg','image','image/jpeg',1080,1350);
select is(skyline_private.social_carousel_problems(jsonb_populate_record(null::public.social_posts,
 '{"kind":"carousel","platforms":["facebook"],"media_id":"5c000000-0000-0000-0000-000000000fa1","lines":[{"mediaId":"5c000000-0000-0000-0000-000000000fa1","path":"main/media/5c000000-0000-0000-0000-000000000fa1.jpg","alt":"First"},{"mediaId":"5c000000-0000-0000-0000-000000000fa2","path":"main/media/5c000000-0000-0000-0000-000000000fa2.jpg","alt":"Second"}]}'::jsonb)), '{}'::text[], 'CAROUSEL: two valid owned images in order pass slide validation');
select pg_temp.be(3);
select throws_ok('select public.social_motion_reserve()', '42501', null, 'MOTION: writer cannot use paid video');
reset role;

-- BLOG-STUDIO: no enabled timer on migration, no anonymous management or direct counters.
select is(skyline_private.blog_tick(), 'paused', 'website.blog_timer_enabled defaults to false');
select ok(not has_function_privilege('anon','public.cms_blog_schedule(text,timestamptz,jsonb)','execute'), 'BLOG: anonymous scheduling denied');
select ok(not has_function_privilege('anon','public.cms_blog_context(text,text)','execute'), 'BLOG: anonymous AI denied');
select ok(not has_table_privilege('anon','public.cms_blog_views','insert'), 'BLOG: direct counter writes denied');
select ok(not has_function_privilege('authenticated','skyline_private.blog_tick()','execute'), 'BLOG: timer inaccessible to browsers');
select pg_temp.be(1);
reset role;
insert into public.cms_articles(id,title,slug,summary,body,seo_title,seo_description,status)
values ('5c000000-0000-0000-0000-00000000ba01','Test blog','zz-blog-test','Test article',E'Test article\n\n## Study tips','Test blog','Test article','draft');
select pg_temp.be(1);
select throws_ok($q$select public.cms_blog_schedule('5c000000-0000-0000-0000-00000000ba01', now()+interval '1 day', '{}'::jsonb)$q$, 'PT409', null, 'BLOG: stale content cannot be approved');
select throws_ok($q$select public.cms_blog_schedule('5c000000-0000-0000-0000-00000000ba01', now()+interval '1 day', jsonb_build_object('updated_at',now()))$q$, 'P0001', null, 'BLOG: timer paused refuses schedule');
select pg_temp.be(3);
select throws_ok($q$select public.cms_blog_schedule('5c000000-0000-0000-0000-00000000ba01',null,null)$q$, '42501', null, 'BLOG: writer cannot schedule or cancel');
select pg_temp.be(1);
reset role;
update public.cms_articles set status='published',published_at=now() where id='5c000000-0000-0000-0000-00000000ba01';
select pg_temp.be(1);
select is(public.cms_blog_social('5c000000-0000-0000-0000-00000000ba01','["One","Two","Three","Four","Five"]'::jsonb),5,'BLOG: five social drafts created');
select throws_ok($q$select public.cms_blog_social('5c000000-0000-0000-0000-00000000ba01','["One","Two","Three","Four","Five"]'::jsonb)$q$,'P0001',null,'BLOG: repeated batch refuses duplicate drafts');
select is(public.cms_blog_source('5c000000-0000-0000-0000-00000000ba01')->'headings','["Study tips"]'::jsonb,'BLOG: source headings for carousel and short');
reset role;
-- LAST: every table and function of every part
select is((select string_agg(c.relname, ', ') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'social\_%' and c.relkind = 'r'
  and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'select, insert, update, delete') or has_table_privilege('anon', c.oid, 'select, insert, update, delete'))), null, 'RLS: every Social table has RLS and no browser grants');
select is((select string_agg(p.proname, ', ' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'social\_%' and has_function_privilege('anon', p.oid, 'execute')), 'social_enquiry_page, social_link_open, social_stop, social_tip_answer, social_tip_open', 'ROLE: only the tracked link, the enquiry page, the stop page and the trainer link are open to the public');
select * from finish();
rollback;
