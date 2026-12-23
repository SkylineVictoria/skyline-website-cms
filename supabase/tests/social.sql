begin;
-- SOCIAL (owner 2026-12-23): the rules of the Social module, part by part.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- rows left by a browser run on the lab are set aside inside this transaction
set local session_replication_role = replica; delete from public.social_audit; delete from public.social_members; delete from public.social_brand; delete from public.social_settings; set local session_replication_role = origin;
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
select is((select string_agg(c.relname, ', ') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'social\_%' and c.relkind = 'r'
  and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'select, insert, update, delete') or has_table_privilege('anon', c.oid, 'select, insert, update, delete'))), null, 'RLS: every Social table has RLS and no browser grants');
select is((select string_agg(p.proname, ', ') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'social\_%' and has_function_privilege('anon', p.oid, 'execute')), null, 'ROLE: no Social function is open to the public');
-- PARTS (later parts add their cases above this line)
select * from finish();
rollback;
