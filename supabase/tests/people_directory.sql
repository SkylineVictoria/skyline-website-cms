-- STAFF-USERS (owner 2026-12-24): one list of people for Users & Permissions and Employees, the shared count, Admin and Editor access with a reason and a
-- log, deactivating someone who is also an Admin, the last Admin, possible duplicates, and that staff stay out of the admin site. All ZZ people; rolled back.
begin;
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 1 Admin only, 2 Admin and staff (same login), 3 trainer, 4 staff without a login (his login waits: invited), 5 inactive staff, 6 Editor only, 7 staff with an
-- Admin's email but no link of its own, 8 the Admin of 7, 9 staff without any login
set local session_replication_role = replica;
delete from public.cms_users; delete from hr.staff_profiles; delete from public.people_access_log;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('7e000000-0000-0000-0000-00000000000' || n)::uuid, 'zz.ppl' || case when n = 8 then 7 else n end || '@example.test', case when n <> 4 then now() end, '{}', 'authenticated', 'authenticated' from unnest(array[1, 2, 3, 4, 5, 6, 8]) n;
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password)
 select 'zz-ppl-' || n, 'Zz User ' || chr(64 + n), 'zz.ppl' || case when n = 8 then 7 else n end || '@example.test', case when n = 6 then 'Editor' else 'Admin' end, 'Active', ('7e000000-0000-0000-0000-00000000000' || n)::uuid, false from unnest(array[1, 2, 6, 8]) n;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status)
 select ('7e0000a0-0000-0000-0000-00000000000' || n)::uuid, case when n in (2, 3, 4, 5) then ('7e000000-0000-0000-0000-00000000000' || n)::uuid end, 'Zz', 'Staff' || chr(64 + n), 'zz.ppl' || n || '@example.test', case when n = 5 then 'inactive' else 'active' end from unnest(array[2, 3, 4, 5, 7, 9]) n;
insert into hr.staff_roles(profile_id, role, granted_by) values ('7e0000a0-0000-0000-0000-000000000003', 'trainer', '7e000000-0000-0000-0000-000000000001');
set local session_replication_role = origin;

create function pg_temp.be(n int) returns void language plpgsql as $$ declare v text := '7e000000-0000-0000-0000-00000000000' || n; begin
 perform set_config('request.jwt.claim.sub', v, true); perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal2')::text, true); end $$;
create function pg_temp.s(n int) returns uuid language sql as $$ select ('7e0000a0-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.k(n int) returns text language sql as $$ select 's:' || pg_temp.s(n) $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return 'ran'; exception when others then return sqlerrm; end $$;
create function pg_temp.who(k text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.people_list()->'people') x where x->>'key' = k $$;

-- ---------------------------------------------------------------- the list and the count
select pg_temp.be(1);
select is(public.people_counts(), '{"people":7,"staff":5,"admins":4,"both":2,"noLogin":1,"inactive":1,"duplicates":0}'::jsonb, 'each active person counted once: 5 staff + 4 admins and editors - 2 who are both');
select is(public.people_list()->'counts', public.people_counts(), 'both pages read the same count');
select is(jsonb_array_length(public.people_list()->'people'), 8, 'the list holds the active people and the inactive one');
select is((select count(distinct x->>'key')::int from jsonb_array_elements(public.people_list()->'people') x), 8, 'nobody twice');
select is((select row(x->>'staffStatus', x->>'cmsRole', x->>'matchedBy')::text from pg_temp.who(pg_temp.k(2)) x), '(active,Admin,login)', 'both: matched by login');
select is((select row(x->>'cmsId', x->>'matchedBy', x->>'staffLinked', x->>'login')::text from pg_temp.who(pg_temp.k(7)) x), '(zz-ppl-8,email,false,active)', 'both: matched by email when the staff record has no login');
select is((select row(x->>'staffRole', x->>'cmsRole', x->>'login')::text from pg_temp.who(pg_temp.k(3)) x), '(trainer,,active)', 'staff only: a trainer without admin access');
select is((select row(x->>'staffId', x->>'cmsRole')::text from pg_temp.who('c:zz-ppl-1') x), '(,Admin)', 'an Admin without a staff record');
select is((select string_agg(x->>'login', ',' order by x->>'key') from jsonb_array_elements(public.people_list()->'people') x where x->>'key' in (pg_temp.k(4), pg_temp.k(9))), 'invited,none', 'invited, and no login');
select is((select x->>'active' from pg_temp.who(pg_temp.k(5)) x), 'false', 'inactive');
select is((select count(*)::int from public.cms_users), 4, 'listing people creates no admin-site user');

select is((select count(*)::int from jsonb_array_elements(public.hr_admin_staff_list(null, null, 200)->'rows') x where x->>'status' = 'active'), (public.people_counts()->>'staff')::int, 'the Employees list holds the same active staff as the count, also without an application');

-- ---------------------------------------------------------------- a trainer stays out
select pg_temp.be(3);
select is(pg_temp.err(q), 'Only an administrator can do this.', q) from unnest(array['select public.people_list()', 'select public.people_counts()', $$select public.people_access_set('c:zz-ppl-6', 'none', 'no reason')$$, $$select public.people_access_history('c:zz-ppl-6')$$,
 $$select public.people_staff_add('zz-ppl-1', 'A', 'B')$$, $$select public.people_staff_link(pg_temp.s(7))$$, $$select public.people_not_duplicate('a', 'b')$$, $$select public.hr_admin_staff_deactivate(pg_temp.s(4))$$]) q;
select is(public.cms_is_admin(), false, 'a trainer is no Admin');
select is(public.cms_is_staff(), false, 'and not an admin-site user');
set local role authenticated;
select is((select count(*)::int from public.cms_users), 0, 'a trainer reads no admin-site users');
select is(pg_temp.err($$insert into public.cms_users(id, name, email, role, status, auth_user_id) values ('zz-self', 'Zz', 'zz.ppl3@example.test', 'Admin', 'Active', '7e000000-0000-0000-0000-000000000003')$$) = 'ran', false, 'and cannot make themselves one');
select is(pg_temp.err($$select count(*) from public.people_access_log$$), 'permission denied for table people_access_log', 'nobody reads the log table directly');
reset role;

-- ---------------------------------------------------------------- giving and removing access
select pg_temp.be(1);
select is(pg_temp.err($$select public.people_access_set(pg_temp.k(3), 'Editor', 'no')$$), 'Give the reason (at least 5 characters).', 'a reason is needed');
select is(pg_temp.err($$select public.people_access_set(pg_temp.k(9), 'Editor', 'Needs the website')$$), 'This person has no login yet: send the sign-in link first.', 'no login: refused');
select is(pg_temp.err($$select public.people_access_set(pg_temp.k(5), 'Editor', 'Needs the website')$$), 'This staff member is inactive. Make them active first.', 'inactive staff: refused');
select is(pg_temp.err($$select public.people_access_set('c:zz-ppl-1', 'none', 'Leaving soon')$$), 'You cannot change your own access. Ask another Admin.', 'not your own access');
select public.people_access_set(pg_temp.k(3), 'Editor', 'Writes the news page');
select is((select row(x->>'cmsRole', x->>'cmsStatus', x->>'staffStatus')::text from pg_temp.who(pg_temp.k(3)) x), '(Editor,Active,active)', 'the trainer is an Editor now');
select is((public.people_access_history(pg_temp.k(3))->0) - 'at', '{"before":null,"after":"Editor","reason":"Writes the news page","by":"Zz User A"}'::jsonb, 'logged: who, what and why');
select public.people_access_set(pg_temp.k(3), 'none', 'The news page is done');
select is((select x->>'cmsStatus' from pg_temp.who(pg_temp.k(3)) x), 'Inactive', 'access removed');
select is((select status from hr.staff_profiles where id = pg_temp.s(3)), 'active', 'the staff record is untouched');
select is(jsonb_array_length(public.people_access_history(pg_temp.k(3))), 2, 'both changes are in the log');
set local role authenticated;
select is(pg_temp.err($$update public.cms_users set role = 'Editor' where id = 'zz-ppl-8'$$), 'Give or remove Admin and Editor access on Users & Permissions, with a reason.', 'a direct change of access is refused, also for an Admin');
select is(pg_temp.err($$delete from public.cms_users where id = 'zz-ppl-8'$$), 'Give or remove Admin and Editor access on Users & Permissions, with a reason.', 'a direct removal is refused');
select is(pg_temp.err($$update public.cms_users set name = 'Zz User F2' where id = 'zz-ppl-6'$$), 'ran', 'a name may still be changed');
reset role;

-- ---------------------------------------------------------------- deactivating
select is(pg_temp.err($$select public.hr_admin_staff_deactivate(pg_temp.s(2), 'Left', null, (now() at time zone 'Australia/Melbourne')::date)$$), 'Zz StaffB also has Admin access to the admin site. Choose whether to remove it too.', 'also an Admin: the choice is asked');
select is((select status from hr.staff_profiles where id = pg_temp.s(2)), 'active', 'and nothing changed');
select is(pg_temp.err($$select public.hr_admin_emp_set_status(pg_temp.s(2), 'inactive')$$), 'Choose their last working day.', 'HR-JOB-FORM-TIDY: nobody is made inactive without a last working day');
select public.hr_admin_staff_deactivate(pg_temp.s(2), 'Left the company', true, (now() at time zone 'Australia/Melbourne')::date);
select is((select row(x->>'staffStatus', x->>'cmsStatus', x->>'active')::text from pg_temp.who(pg_temp.k(2)) x), '(inactive,Inactive,false)', 'both removed');
select is(public.people_access_history(pg_temp.k(2))->0->>'reason', 'Left the company. Last working day ' || to_char((now() at time zone 'Australia/Melbourne')::date, 'FMDD Mon YYYY'), 'with the reason in the log');
select public.hr_admin_staff_activate(pg_temp.s(2), null, 'full_time');
select is((select row(x->>'staffStatus', x->>'cmsStatus')::text from pg_temp.who(pg_temp.k(2)) x), '(active,Inactive)', 'reactivated as staff: Admin access does not come back by itself');
select public.hr_admin_staff_deactivate(pg_temp.s(3), null, null, (now() at time zone 'Australia/Melbourne')::date);
select pg_temp.be(3);
select is(hr.me_profile(), null, 'a deactivated staff member is refused by every staff function');
select is(pg_temp.err($$select public.hr_att_punch('in')$$) = 'ran', false, 'and cannot punch');
select pg_temp.be(1);
select is(public.people_counts()->>'inactive', '2', 'the count follows at once');
select public.hr_admin_staff_deactivate(pg_temp.s(7), 'Only the office now', false, (now() at time zone 'Australia/Melbourne')::date);
select is((select row(x->>'staffStatus', x->>'cmsStatus', x->>'active')::text from pg_temp.who(pg_temp.k(7)) x), '(inactive,Active,true)', 'or the Admin access stays when the caller says so');

-- ---------------------------------------------------------------- the last Admin
select public.people_access_set(pg_temp.k(7), 'none', 'No longer an Admin');
select is((select count(*)::int from public.cms_users where role = 'Admin' and status = 'Active'), 1, 'one Admin left');
select is(pg_temp.err($$update public.cms_users set status = 'Inactive' where id = 'zz-ppl-1'$$), 'This is the last Admin. Give another person Admin access first.', 'the last Admin cannot be switched off');
select is(pg_temp.err($$update public.cms_users set role = 'Editor' where id = 'zz-ppl-1'$$), 'This is the last Admin. Give another person Admin access first.', 'or made an Editor');
select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true);
select is(pg_temp.err($$delete from public.cms_users where id = 'zz-ppl-1'$$), 'This is the last Admin. Give another person Admin access first.', 'or removed through a function of the server');
select pg_temp.be(1);

-- ---------------------------------------------------------------- staff records and links
select is(pg_temp.err($$select public.people_staff_add('zz-ppl-1', 'Zz', 'UserA')$$), 'Choose their job type.', 'a staff record needs a job type');
select public.people_staff_add('zz-ppl-1', 'Zz', 'UserA', null, 'part_time');
select is((select row(auth_user_id, status, email)::text from hr.staff_profiles where auth_user_id = '7e000000-0000-0000-0000-000000000001'), '(7e000000-0000-0000-0000-000000000001,active,zz.ppl1@example.test)', 'the staff record is linked to the login the Admin already has');
select is((select count(*)::int from hr.staff_emails e join hr.staff_profiles p on p.id = e.profile_id where p.email = 'zz.ppl1@example.test'), 0, 'and nothing is emailed');
select is(pg_temp.err($$select public.people_staff_add('zz-ppl-1', 'Zz', 'UserA')$$), 'This person already has a staff record.', 'once only');
select public.hr_admin_staff_activate(pg_temp.s(7), null, 'full_time');
select public.people_staff_link(pg_temp.s(7));
select is((select row(x->>'matchedBy', x->>'staffLinked')::text from pg_temp.who(pg_temp.k(7)) x), '(login,true)', 'a staff record is joined to its Admin''s login on a click');
update hr.staff_profiles set last_name = 'Renamed' where id = pg_temp.s(7);
select is((select name from public.cms_users where id = 'zz-ppl-8'), 'Zz Renamed', 'a new staff name shows in both');

-- ---------------------------------------------------------------- possible duplicates
insert into hr.staff_profiles(id, first_name, last_name, email, status) values (pg_temp.s(0), 'ZZ', 'Renamed', 'zz.other@example.test', 'active');
select is((select row(x->>'a', x->>'b', x->'why')::text from jsonb_array_elements(public.people_list()->'duplicates') x), row(pg_temp.k(0), pg_temp.k(7), '["name"]'::jsonb)::text, 'the same name on two records is shown as a possible duplicate');
select is((select count(*)::int from hr.staff_profiles where last_name = 'Renamed'), 2, 'and nothing is merged');
select public.people_not_duplicate(pg_temp.k(7), pg_temp.k(0));
select is(public.people_counts()->>'duplicates', '0', 'an Admin says they are different people');
select is(pg_temp.err($$select public.people_not_duplicate('x', 'y')$$), 'These two are not marked as a possible duplicate.', 'only for a marked pair');
-- ---------------------------------------------------------------- CHANGE-PASSWORD: who may change a password
insert into auth.users(id, email, email_confirmed_at, encrypted_password, raw_user_meta_data, aud, role)
 select ('7f000000-0000-0000-0000-00000000000' || n)::uuid, 'zz.pw' || n || '@example.test', now(), case when n <> 6 then 'old' else '' end, '{}', 'authenticated', 'authenticated' from generate_series(1, 7) n;
set local session_replication_role = replica;
-- 1 Admin, 2 active staff, 3 inactive staff, 4 inactive staff who is still an Editor, 5 suspended portal user, 6 no password and nothing here yet, 7 suspended with an open invitation
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values ('zz-pw-1', 'Zz Admin', 'zz.pw1@example.test', 'Admin', 'Active', '7f000000-0000-0000-0000-000000000001', false),
 ('zz-pw-4', 'Zz Editor', 'zz.pw4@example.test', 'Editor', 'Active', '7f000000-0000-0000-0000-000000000004', false);
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) select ('7f0000a0-0000-0000-0000-00000000000' || n)::uuid, ('7f000000-0000-0000-0000-00000000000' || n)::uuid, 'Zz', 'Pw' || chr(64 + n), 'zz.pw' || n || '@example.test',
 case when n = 2 then 'active' else 'inactive' end from generate_series(2, 4) n;
insert into public.portal_profiles(id, auth_user_id, email, full_name, status) select ('7f0000b0-0000-0000-0000-00000000000' || n)::uuid, ('7f000000-0000-0000-0000-00000000000' || n)::uuid, 'zz.pw' || n || '@example.test', 'Zz Portal', 'Inactive' from unnest(array[5, 7]) n;
insert into public.agency_invitations(email, status, expires_at, agency_id, role) values ('zz.pw7@example.test', 'pending', now() + interval '1 day', gen_random_uuid(), 'agent');
set local session_replication_role = origin;
create function pg_temp.u(n int) returns uuid language sql as $$ select ('7f000000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.setpw(n int, p text) returns text language plpgsql as $$ begin update auth.users set encrypted_password = p where id = pg_temp.u(n); return 'saved'; exception when others then return sqlerrm; end $$;
select is((select string_agg(n || ':' || public.account_inactive(pg_temp.u(n)), ' ' order by n) from generate_series(1, 7) n), '1:false 2:false 3:true 4:false 5:true 6:false 7:false',
 'inactive: every use of the login is off; a login with one active use, none yet, or an open invitation is not');
select is(pg_temp.setpw(2, 'new'), 'saved', 'an active person''s password is saved');
select is(pg_temp.setpw(3, 'new'), 'This login is inactive. Its password cannot be changed.', 'an inactive login cannot change or reset its password, also straight at the sign-in table');
select is(pg_temp.setpw(3, 'old'), 'saved', 'an update that leaves the password as it is passes');
-- the sign-in service names no organisation: the guard must hold without one
create function pg_temp.nobody() returns void language sql as $n$ select set_config('zz.claims', coalesce(current_setting('request.jwt.claims', true), ''), true), set_config('request.jwt.claims', '', true), set_config('request.headers', '', true), set_config('app.tenant_id', '', true) $n$;
select pg_temp.nobody();
select is(pg_temp.setpw(3, 'new'), 'This login is inactive. Its password cannot be changed.', 'an inactive login is refused when no organisation is named (the sign-in service)');
select is(pg_temp.setpw(2, 'newer'), 'saved', 'and an active person''s password is still saved');
select pg_temp.rto(), set_config('request.jwt.claims', current_setting('zz.claims'), true);

-- an Admin opens person 2 in Switch view
insert into public.admin_view_events(kind, admin_auth_user, admin_name, target_auth_user, target_name) values ('staff', pg_temp.u(1), 'Zz Admin', pg_temp.u(2), 'Zz PwB');
insert into auth.sessions(id, user_id, created_at, updated_at) values ('7f0000c0-0000-0000-0000-000000000001', pg_temp.u(2), now(), now()), ('7f0000c0-0000-0000-0000-000000000002', pg_temp.u(2), now() - interval '1 day', now()),
 ('7f0000c0-0000-0000-0000-000000000003', pg_temp.u(1), now(), now());
select pg_temp.nobody();
select is(pg_temp.setpw(2, 'viewer'), 'Only the person can change their own password.', 'Switch view cannot change the password when no organisation is named (the sign-in service)');
select pg_temp.rto(), set_config('request.jwt.claims', current_setting('zz.claims'), true);
select is(public.account_password_state(pg_temp.u(2), '7f0000c0-0000-0000-0000-000000000001')->>'switched', 'true', 'the Admin''s session is known as Switch view');
select is(public.account_password_state(pg_temp.u(2), '7f0000c0-0000-0000-0000-000000000002')->>'switched', 'false', 'the person''s own session is not');
insert into auth.sessions(id, user_id, created_at, updated_at) values ('7f0000c0-0000-0000-0000-000000000004', pg_temp.u(2), now(), now());
insert into auth.mfa_amr_claims(id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), '7f0000c0-0000-0000-0000-000000000004', now(), now(), 'password');
select is(public.account_password_state(pg_temp.u(2), '7f0000c0-0000-0000-0000-000000000004')->>'switched', 'false', 'nor one they open with their password right after the Admin did');
select is(pg_temp.setpw(2, 'by admin'), 'Only the person can change their own password.', 'a direct change while Switch view is open is refused');
select public.account_password_ticket(pg_temp.u(2));
select is(pg_temp.setpw(2, 'by person'), 'saved', 'the person''s own checked change passes meanwhile');
select is(pg_temp.setpw(2, 'again'), 'Only the person can change their own password.', 'and the pass works once');
insert into public.account_password_tickets values (pg_temp.u(2), now() - interval '1 second');
select is(pg_temp.setpw(2, 'late'), 'Only the person can change their own password.', 'an old pass does not work');
select is(pg_temp.setpw(4, 'x'), 'saved', 'nobody else is held up');
update public.admin_view_events set created_at = now() - interval '2 hours' where target_auth_user = pg_temp.u(2);
update auth.sessions set created_at = now() - interval '2 hours' where id = '7f0000c0-0000-0000-0000-000000000001';
select is(pg_temp.setpw(2, 'y'), 'saved', 'a Switch view that ran out no longer holds the person up');
update auth.sessions set refreshed_at = now() at time zone 'utc' where id = '7f0000c0-0000-0000-0000-000000000001';
select is(pg_temp.setpw(2, 'z'), 'Only the person can change their own password.', 'one kept open does');

-- the two-step code, links and tries
select is(public.account_password_state(pg_temp.u(1), '7f0000c0-0000-0000-0000-000000000003') - 'email' - 'name', '{"switched":false,"inactive":false,"hasPassword":true,"mfa":false,"codeFresh":true,"mayset":false,"wrong":0,"asked":0}'::jsonb, 'an Admin without two-step sign-in');
insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at) values (gen_random_uuid(), pg_temp.u(1), 'totp', 'verified', now(), now());
select is(public.account_password_state(pg_temp.u(1), '7f0000c0-0000-0000-0000-000000000003')->>'codeFresh', 'false', 'with two-step sign-in the code comes first');
insert into auth.mfa_amr_claims(id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), '7f0000c0-0000-0000-0000-000000000003', now() - interval '1 day', now() - interval '16 minutes', 'totp');
select is(public.account_password_state(pg_temp.u(1), '7f0000c0-0000-0000-0000-000000000003')->>'codeFresh', 'false', 'a code of 16 minutes ago is asked again');
update auth.mfa_amr_claims set updated_at = now() where session_id = '7f0000c0-0000-0000-0000-000000000003';
select is(public.account_password_state(pg_temp.u(1), '7f0000c0-0000-0000-0000-000000000003')->>'codeFresh', 'true', 'a code given just now counts');
insert into auth.mfa_amr_claims(id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), '7f0000c0-0000-0000-0000-000000000002', now(), now(), 'otp');
select is((select string_agg(public.account_password_state(pg_temp.u(x.n), x.s)->>'mayset', ' ' order by x.i) from (values (1, 2, '7f0000c0-0000-0000-0000-000000000002'::uuid), (2, 2, '7f0000c0-0000-0000-0000-000000000001'), (3, 6, null)) x(i, n, s)), 'true false true',
 'a new password without the current one: only from an emailed link, or when there is none yet');
select public.account_password_note(pg_temp.u(1), 'wrong', pg_temp.u(1)) from generate_series(1, 5);
select is(public.account_password_state(pg_temp.u(1), null)->>'wrong', '5', 'wrong tries are counted');
select is((select count(*)::int from public.cms_activity_log where area = 'Password and sign-in' and item = 'Zz Admin'), 0, 'and are not in the Activity log');
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true); -- as the Edge Function calls it
select public.account_password_note(pg_temp.u(1), 'reset_sent', pg_temp.u(2)); select public.account_password_note(pg_temp.u(1), 'changed', null);
select is((select string_agg("user" || ' / ' || action || ' / ' || item, ', ' order by action) from public.cms_activity_log where area = 'Password and sign-in' and item = 'Zz Admin'), 'Zz Admin / Changed their password / Zz Admin, Zz PwB / Sent a password reset link / Zz Admin', 'who did what for whom is in the Activity log');

-- the reset link of Users & Permissions
select pg_temp.be(1);
select is(public.account_reset_target('s:7f0000a0-0000-0000-0000-000000000002')->>'email', 'zz.pw2@example.test', 'a staff member''s link goes to their own login email');
select is(pg_temp.err($$select public.account_reset_target('s:7f0000a0-0000-0000-0000-000000000003')$$), 'This login is inactive. Make the person active first.', 'not for an inactive person');
select is(pg_temp.err(format('select public.account_reset_target(%L)', pg_temp.k(9))), 'This person has no login yet. Send the sign-in link instead.', 'nor without a login');

-- who may call what
select is((select string_agg(p.proname, ' ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'account\_%' and has_function_privilege('authenticated', p.oid, 'execute')), 'account_password_mine', 'signed-in people read their own state only');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'account\_%' and has_function_privilege('anon', p.oid, 'execute')), 0, 'and visitors nothing');
select ok(not has_table_privilege('authenticated', 'public.account_password_events', 'select') and not has_table_privilege('service_role', 'public.account_password_tickets', 'insert'), 'the tables are closed');
select * from finish();
rollback;
