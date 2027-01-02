-- Security assertions (REG-AUTH/SEC), originally red until P02-03/04, now green; includes the P06-01 tenant administration matrix.
-- Synthetic SQL actor simulation; every write is rolled back.
begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
select plan(586);
-- Backend-driven admin navigation: grants, protection and fail-closed reads.
select is(has_table_privilege('anon','public.admin_menu_items','select'),false,'menu is not public');
select is(has_table_privilege('authenticated','public.admin_menu_items','insert'),false,'browser cannot insert menu');
select is(has_table_privilege('authenticated','public.admin_menu_items','update'),false,'browser cannot update menu');
select is(has_table_privilege('authenticated','public.admin_menu_items','delete'),false,'browser cannot delete menu');
select is((select relrowsecurity from pg_class where oid='public.admin_menu_items'::regclass),true,'menu has RLS');
-- 32 seeded rows plus later menu migrations (businesses, agents, students, staff item, Staff group, Jobs, HRMS pages, ...) on a full repo replay.
select is((select count(*)::int from public.admin_menu_items),76,'desired menu seeded (76 with Website › Sections, theme and wording 20270102010000; 75 with Finance › Commissions 20261211003000 on a full replay, 74 before it; 71 with aXcelerate Import 20261205160000; 70 with Finance › Invoices 20261128131517; 69 with Admissions › Qualifications 20261128003517; 68 with Finance + Payments 20261116170000 and Business Rules & Policies 20261120220000; 65 with Tickets, Bookings, Assessments 20261113430000; 49 with Document signing 20261110154917 and HRMS Locations 20261113090000, 58 with the External Integrations group and its eight pages 20261113180001, 59 with Application statuses 20261113280000)');
-- Seeded hidden: students (unimplemented group), media (unimplemented). 20261102095335: agent_users and agency_directory
-- (replaced by Agencies > Businesses / Agents / Students). 20261103090000: courses (the group emptied when Course Catalogue
-- moved under Website).
select is((select string_agg(id, ',' order by id) from public.admin_menu_items where not is_enabled),'agency_candidates,agency_directory,agency_employees,agent_users,courses,media,rto_classrooms,rto_intakes,students','unimplemented and retired menu items disabled (exact set)');
select throws_ok($$delete from public.admin_menu_items where id='dashboard'$$,'23514',null,'system menu cannot be deleted');
select throws_ok($$update public.admin_menu_items set route='/admin/users' where id='dashboard'$$,'23514',null,'system destination protected');
select throws_ok($$update public.admin_menu_items set permission_key='cms.read' where id='users'$$,'23514',null,'system permission protected');
select throws_ok($$update public.admin_menu_items set is_system=false where id='dashboard'$$,'23514',null,'system flag protected');
select lives_ok($$update public.admin_menu_items set sort_order=0 where id='dashboard'$$,'ordering remains dynamic');
select throws_ok($$insert into public.admin_menu_items(id,label,route,permission_key) values('bad_url','Bad','//evil.test','cms.read')$$,'23514',null,'external routes rejected');
select throws_ok($$insert into public.admin_menu_items(id,parent_id,label,permission_key) values('bad_parent','missing','Bad','cms.read')$$,'23503',null,'missing parent rejected');
insert into public.admin_menu_items(id,parent_id,label,permission_key) values ('test_root',null,'Test','cms.read'),('test_child','test_root','Child','cms.read');
select throws_ok($$update public.admin_menu_items set parent_id='test_child' where id='test_root'$$,'23514',null,'hierarchy cycles rejected');
delete from public.admin_menu_items where id='test_child';
delete from public.admin_menu_items where id='test_root';
set local role authenticated;
select is((select count(*)::int from public.admin_menu_items),0,'missing identity gets no menu');
reset role;
insert into public.agencies(id,name,code) values
 ('12000000-0000-0000-0000-000000000001','Security A','P2-SEC-A'),
 ('12000000-0000-0000-0000-000000000002','Security B','P2-SEC-B');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into public.portal_profiles(id,auth_user_id,full_name,email) values
 ('22000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','Security agent','security@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values
 ('22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','agent');
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data) values
 ('42000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','draft','{"values":{"first_name":"Confirmed"}}'),
 ('42000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-000000000002',null,'draft','{}');
-- fixture only: a submitted application (the submit guards need the full AVETMISS record since 20261126124153; paused for this one row)
set local session_replication_role = replica; update public.enrollment_applications set status='submitted' where id='42000000-0000-0000-0000-000000000001'; set local session_replication_role = origin;
insert into public.enrollment_application_messages(application_id,body,visibility) values
 ('42000000-0000-0000-0000-000000000001','Private staff note','internal'),
 ('42000000-0000-0000-0000-000000000001','Agency message','agency');
-- Checked categories (20261112100000): a document in a category whose contents are read needs its Storage object and the uploader's
-- validation receipt before its row can be written. Fixture files stand for files the Edge Function checked.
create function pg_temp.checked_upload(p_path text, p_category text) returns void language plpgsql as $$
begin
  insert into storage.objects(bucket_id, name) values ('enrollment-documents', p_path) on conflict do nothing;
  perform public.record_validated_document_category('enrollment-documents', p_path, p_category);
end $$;
select pg_temp.checked_upload('42000000-0000-0000-0000-000000000001/own.pdf', 'Passport'), pg_temp.checked_upload('42000000-0000-0000-0000-000000000002/foreign.pdf', 'Passport');
insert into public.enrollment_application_documents(id,application_id,category,storage_path,filename) values
 ('52000000-0000-0000-0000-000000000001','42000000-0000-0000-0000-000000000001','Passport','42000000-0000-0000-0000-000000000001/own.pdf','own.pdf'),
 ('52000000-0000-0000-0000-000000000002','42000000-0000-0000-0000-000000000002','Passport','42000000-0000-0000-0000-000000000002/foreign.pdf','foreign.pdf');
set local role authenticated;
set local request.jwt.claim.sub='32000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.enrollment_application_messages where visibility='agency'),1,'agent retains public agency messages');
select is((select count(*)::int from public.enrollment_applications where id='42000000-0000-0000-0000-000000000002'),0,'agent cannot read foreign agency application');
select is((select count(*)::int from public.enrollment_application_messages where visibility='internal'),0,'SEC-01 internal notes are hidden');
with changed as (update public.enrollment_application_documents set storage_path='42000000-0000-0000-0000-000000000002/foreign.pdf' where id='52000000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from changed),0,'SEC-02 document locator cannot be substituted');
select throws_ok($$insert into public.enrollment_application_courses(application_id,course_id) values ('42000000-0000-0000-0000-000000000001','forged')$$,'42501',null,'SEC-04 submitted course changes denied');
select throws_ok($$insert into public.enrollment_application_versions(application_id,version,snapshot) values ('42000000-0000-0000-0000-000000000001',999,'{}')$$,'42501',null,'SEC-12 snapshot forgery denied');
select throws_ok($$insert into public.enrollment_application_status_history(application_id,new_status,actor_name) values ('42000000-0000-0000-0000-000000000001','enrolled','Forged admin')$$,'42501',null,'SEC-12 history forgery denied');
select throws_ok($$select public.portal_save_document_review('42000000-0000-0000-0000-000000000001','{"first_name":"Changed"}','{}','[]','[]')$$,'42501',null,'SEC-03 submitted review changes denied');
-- Separate parent-link case on editable draft, so status cannot mask the issue.
reset role;
update public.enrollment_applications set status='draft' where id='42000000-0000-0000-0000-000000000001';
set local role authenticated;
select throws_ok($$select public.portal_save_document_review('42000000-0000-0000-0000-000000000001','{}','{}','[]','[{"field":"first_name","documentId":"52000000-0000-0000-0000-000000000002","state":"confirmed"}]')$$,'42501',null,'SEC-03 foreign-document review linkage denied');
reset role;
update public.agencies set status='Inactive' where id='12000000-0000-0000-0000-000000000001';
set local role authenticated;
select is((select count(*)::int from public.enrollment_applications where id='42000000-0000-0000-0000-000000000001'),0,'SEC-05 inactive agency loses application access');
reset role;
update public.portal_profiles set status='Inactive' where id='22000000-0000-0000-0000-000000000001';
set local role authenticated;
with changed as (update public.portal_profiles set status='Active' where id='22000000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from changed),0,'SEC-05 self-reactivation denied');
-- P06-01 REG-AUTH/SEC tenant administration matrix: scoped commands, no platform escalation, domain verify/revoke.
reset role;
insert into auth.users(id,email,email_confirmed_at) values
 ('a0000000-0000-0000-0000-000000000001','admin-a@example.test',now()),('a0000000-0000-0000-0000-000000000002','admin-b@example.test',now()),
 ('a0000000-0000-0000-0000-000000000003','platform@example.test',now()),('a0000000-0000-0000-0000-000000000004','editor-a@example.test',now()),
 ('a0000000-0000-0000-0000-000000000005','newcomer@example.test',now());
insert into public.tenants(id,slug,name) values ('1a000000-0000-0000-0000-000000000001','p06-a','Institution A'),('1a000000-0000-0000-0000-000000000002','p06-b','Institution B');
update public.tenants set short_name = name, number_prefix = upper(right(slug, 1)) || 'P6' where slug in ('p06-a', 'p06-b');
-- set up as a new RTO is: its own statuses, settings and lists
select pg_temp.rto('1a000000-0000-0000-0000-000000000001'); select tenancy.provision('1a000000-0000-0000-0000-000000000001'); select pg_temp.rto('1a000000-0000-0000-0000-000000000002'); select tenancy.provision('1a000000-0000-0000-0000-000000000002');
-- each RTO keeps its own record of a shared agency: ...a1 is B's, ...a2 is A's
select pg_temp.rto('1a000000-0000-0000-0000-000000000001'); insert into public.agencies(id,name,code) values ('12000000-0000-0000-0000-0000000000a2','P06 shared agency','P6-SHARED');
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
select pg_temp.rto('1a000000-0000-0000-0000-000000000002'); insert into public.agencies(id,name,code) values ('12000000-0000-0000-0000-0000000000a1','P06 shared agency','P6-SHARED'), ('12000000-0000-0000-0000-0000000000a3','P06 other agency','P6-OTHER');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
select pg_temp.rto(''); -- these are other RTOs' records: each names its RTO, and a signed-in person works at the RTO of their web address or their own
insert into public.tenant_memberships(tenant_id,auth_user_id,role) values
 ('1a000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','tenant_admin'),
 ('1a000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000004','editor'),
 ('1a000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000002','tenant_admin');
-- the staff of an RTO have their CMS user record at that RTO
select pg_temp.rto('1a000000-0000-0000-0000-000000000001'); insert into public.cms_users(id, name, email, role, status, auth_user_id, home_tenant_id) values ('zz-p06-1', 'Admin A', 'admin-a@example.test', 'Admin', 'Active', 'a0000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-000000000001'), ('zz-p06-4', 'Editor A', 'editor-a@example.test', 'Editor', 'Active', 'a0000000-0000-0000-0000-000000000004', '1a000000-0000-0000-0000-000000000001');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002'); insert into public.cms_users(id, name, email, role, status, auth_user_id, home_tenant_id) values ('zz-p06-2', 'Admin B', 'admin-b@example.test', 'Admin', 'Active', 'a0000000-0000-0000-0000-000000000002', '1a000000-0000-0000-0000-000000000002'), ('zz-p06-3', 'Platform and B', 'platform@example.test', 'Admin', 'Active', 'a0000000-0000-0000-0000-000000000003', '1a000000-0000-0000-0000-000000000002'); -- the platform person is also an Admin at B (platform rights alone open no RTO)
select pg_temp.rto('');
insert into public.platform_admins(auth_user_id) values ('a0000000-0000-0000-0000-000000000003');
insert into public.tenant_domains(hostname,tenant_id,verified_at,verification_evidence) values
 ('a.p06.example.test','1a000000-0000-0000-0000-000000000001',now(),'DNS proof'),('b.p06.example.test','1a000000-0000-0000-0000-000000000002',now(),'DNS proof');
set local role authenticated;
set local request.headers='{"x-tenant-domain":"a.p06.example.test"}';
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
-- Owner, 2026-12-31 (DECISIONS 44): every RTO gets the full menu. Was: 1 row 'institution' (the short menu a second RTO used to get); that screen is part of Settings in the full menu.
select is((select count(*)::int from public.admin_menu_items where id='settings'),1,'an RTO administrator sees the full menu (Settings)');
-- Owner, 2026-12-31 (DECISIONS 44): was 0; Users is on every RTO's menu now, and lists that RTO's own people only (next case).
select is((select count(*)::int from public.admin_menu_items where id='users'),1,'an RTO administrator sees Users, as every RTO does');
select is((select array_agg(email order by email) from public.cms_users),array['admin-a@example.test','editor-a@example.test'],'the user list holds only the people of that RTO');
select is((select count(*)::int from public.admin_menu_items where id='applications'),1,'reviewer sees admissions');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select is((select count(*)::int from public.admin_menu_items where id='institution'),0,'editor cannot see administration');
select is((select count(*)::int from public.admin_menu_items where id='pages'),1,'editor sees website pages');
select is((select count(*)::int from public.admin_menu_items where id='applications'),0,'editor cannot see admissions');
select is((select count(*)::int from public.admin_menu_items where not is_enabled),0,'disabled entries never leave backend');
set local request.headers='{"x-tenant-domain":"b.p06.example.test"}';
select is((select count(*)::int from public.admin_menu_items),0,'foreign tenant membership cannot read menu');
set local request.headers='{"x-tenant-domain":"unknown.example.test"}';
select is((select count(*)::int from public.admin_menu_items),0,'unknown tenant fails closed');
reset role;
set local request.headers='{}';
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select is(public.tenant_admin_overview('1a000000-0000-0000-0000-000000000001')->'tenant'->>'name','Institution A','tenant admin reads own institution overview');
select throws_ok($$select public.tenant_admin_overview('1a000000-0000-0000-0000-000000000002')$$,'42501',null,'tenant admin cannot read another institution');
select lives_ok($$select public.tenant_update_details('1a000000-0000-0000-0000-000000000001','  Institution A Renamed ')$$,'tenant admin updates own details');
select is((select name from public.tenants where id='1a000000-0000-0000-0000-000000000001'),'Institution A Renamed','details are trimmed and saved');
select is((select count(*)::int from public.tenant_access_audit where tenant_id='1a000000-0000-0000-0000-000000000001' and action='details' and actor='a0000000-0000-0000-0000-000000000001'),1,'details change is audited with the actor');
select throws_ok($$select public.tenant_update_details('1a000000-0000-0000-0000-000000000002','Hijack')$$,'42501',null,'tenant admin cannot rename another institution');
select throws_ok($$select public.tenant_update_details('1a000000-0000-0000-0000-000000000001','   ')$$,'22023',null,'blank institution name rejected');
select lives_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','  Newcomer@Example.test ','staff',true)$$,'tenant admin adds a member by email');
select is((select count(*)::int from public.tenant_member_invites where tenant_id='1a000000-0000-0000-0000-000000000001' and email='newcomer@example.test' and role='staff' and accepted_at is null),1,'adding a member by email records an invitation, not a membership');
select lives_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','nobody@example.test','staff',true)$$,'an address without an account gets exactly the same response');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
set local request.headers='{"x-tenant-domain":"a.p06.example.test"}';
select pg_temp.rto('');
select is(public.tenant_accept_pending_invites(),1,'the invited account receives its role when it signs in');
select is((select role from public.tenant_memberships where tenant_id='1a000000-0000-0000-0000-000000000001' and auth_user_id='a0000000-0000-0000-0000-000000000005'),'staff','the accepted invitation created the membership with the invited role');
set local request.headers='{}';
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select throws_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','newcomer@example.test','platform_admin',true)$$,'22023',null,'platform role cannot be granted through membership');
select throws_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000002','newcomer@example.test','staff',true)$$,'42501',null,'tenant admin cannot add members to another institution');
select throws_ok($$insert into public.platform_admins(auth_user_id) values ('a0000000-0000-0000-0000-000000000005')$$,'42501',null,'tenant admin cannot write platform admins directly');
select throws_ok($$insert into public.tenant_memberships(tenant_id,auth_user_id,role) values ('1a000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000005','tenant_admin')$$,'42501',null,'memberships are not directly writable');
select throws_ok($$select public.tenant_set_membership('1a000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','viewer',true)$$,'23514',null,'the last tenant administrator cannot be demoted');
select throws_ok($$select public.tenant_set_agency('1a000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-0000000000a1',true)$$,'42501',null,'agency links are platform-only');
select lives_ok($$select public.tenant_claim_domain('1a000000-0000-0000-0000-000000000001','New.P06.Example.test')$$,'tenant admin claims a hostname');
select is(public.tenant_resolve('new.p06.example.test'),null,'a claimed hostname resolves nothing until verified');
select throws_ok($$select public.tenant_claim_domain('1a000000-0000-0000-0000-000000000001','b.p06.example.test')$$,'23505',null,'a hostname owned by another institution cannot be claimed');
select throws_ok($$select public.tenant_verify_domain('1a000000-0000-0000-0000-000000000001','new.p06.example.test','self-attested')$$,'42501',null,'tenant admin cannot verify a domain');
select throws_ok($$select public.tenant_revoke_domain('1a000000-0000-0000-0000-000000000002','b.p06.example.test','hostile')$$,'42501',null,'tenant admin cannot revoke another institution domain');
select throws_ok($$select public.tenant_revoke_domain('1a000000-0000-0000-0000-000000000001','a.p06.example.test','lockout')$$,'23514',null,'the only verified domain cannot be revoked by a tenant admin');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select throws_ok($$select public.tenant_update_details('1a000000-0000-0000-0000-000000000001','Editor rename')$$,'42501',null,'editor cannot administer the institution');
select throws_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','newcomer@example.test','tenant_admin',true)$$,'42501',null,'editor cannot self-escalate by granting roles');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select throws_ok($$select public.tenant_verify_domain('1a000000-0000-0000-0000-000000000001','new.p06.example.test','  ')$$,'22023',null,'verification needs evidence');
select lives_ok($$select public.tenant_verify_domain('1a000000-0000-0000-0000-000000000001','new.p06.example.test','DNS TXT record checked')$$,'platform admin verifies a claimed domain');
select is(public.tenant_resolve('new.p06.example.test'),'1a000000-0000-0000-0000-000000000001'::uuid,'verified domain resolves to its institution');
select throws_ok($$select public.tenant_verify_domain('1a000000-0000-0000-0000-000000000002','new.p06.example.test','wrong tenant')$$,'23505',null,'a domain cannot be verified for another institution');
select lives_ok($$select public.tenant_set_agency('1a000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-0000000000a1',true)$$,'platform admin links a shared agency');
select lives_ok($$select public.tenant_set_agency('1a000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-0000000000a1',true)$$,'the same agency is shared with a second institution');
select lives_ok($$select public.tenant_set_agency('1a000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-0000000000a1',false)$$,'platform admin ends one link');
select is((select count(*)::int from public.agency_tenants where agency_id='12000000-0000-0000-0000-0000000000a1' and tenant_id='1a000000-0000-0000-0000-000000000002' and active),1,'the other institution keeps the shared agency');
reset role;
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select status from public.agencies where id='12000000-0000-0000-0000-0000000000a1'),'Active','the shared agency itself is untouched');
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select lives_ok($$select public.tenant_revoke_domain('1a000000-0000-0000-0000-000000000001','a.p06.example.test','Retired hostname')$$,'tenant admin revokes a domain once another verified one exists');
select is(public.tenant_resolve('a.p06.example.test'),null,'a revoked domain stops resolving immediately');
select is((select details->>'reason' from public.tenant_access_audit where tenant_id='1a000000-0000-0000-0000-000000000001' and action='domain_revoke'),'Retired hostname','revocation is audited with its reason');
-- P06-02 versioned configuration: schema validation, versioning, restore, secret safety, workflow pinning.
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','branding','{"primaryColor":"#112233","headingFont":"Georgia"}',0)$$,'valid branding draft is saved');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','branding','{"primaryColor":"blue"}',0)$$,'22023',null,'invalid colour rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','branding','{"primaryColor":"#112233","logo":"x"}',0)$$,'22023',null,'unknown branding field rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','workflow','{"statuses":["draft","submitted","enrolled"],"transitions":[{"from":"draft","to":"submitted"}]}',0)$$,'22023',null,'workflow with an unreachable status rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','workflow','{"statuses":["draft","submitted","rejected"],"transitions":[{"from":"draft","to":"submitted"},{"from":"submitted","to":"rejected"},{"from":"rejected","to":"submitted"}]}',0)$$,'22023',null,'transition out of a terminal status rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','roles','{"roles":{"tenant_admin":["cms.read"]}}',0)$$,'22023',null,'administrators cannot be stripped of member and configuration management');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','roles','{"roles":{"platform_admin":["cms.read"],"tenant_admin":["members.manage","config.manage"]}}',0)$$,'22023',null,'a platform role cannot be defined');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','integration','{"integrations":[{"provider":"azure","enabled":true,"settings":{"endpoint":"eyJhbGciOiJIUzI1NiJ9.payload.signature"}}]}',0)$$,'22023',null,'a credential-looking setting value is rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','integration','{"integrations":[{"provider":"azure","enabled":true,"settings":{"apiKey":"x"}}]}',0)$$,'22023',null,'a credential-named setting is rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','integration','{"integrations":[{"provider":"azure","enabled":true,"secretNames":["sk_live_abcdef123456"]}]}',0)$$,'22023',null,'a secret value cannot be stored as a secret name');
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','integration','{"integrations":[{"provider":"azure","enabled":true,"secretNames":["EF_AZURE_DOCUMENT_API_KEY"],"settings":{"model":"prebuilt-idDocument"}}]}',0)$$,'integration stores environment variable names only');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','branding','{"primaryColor":"#112233"}',7)$$,'40001',null,'a stale base version is rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','branding','{"primaryColor":"#112233"}',0)$$,'42501',null,'tenant admin cannot configure another institution');
select throws_ok($$insert into public.tenant_config_versions(tenant_id,kind,state,config) values ('1a000000-0000-0000-0000-000000000001','branding','draft','{}')$$,'42501',null,'configuration is not directly writable');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000001','branding',0),1,'first publish is version 1');
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','branding','{"primaryColor":"#445566","bodyFont":"Verdana"}',1)$$,'next draft is based on version 1');
select throws_ok($$select public.tenant_config_publish('1a000000-0000-0000-0000-000000000001','branding',0)$$,'40001',null,'publishing from a stale base is rejected');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000001','branding',1),2,'second publish is version 2');
select is((select count(*)::int from public.tenant_config_versions where tenant_id='1a000000-0000-0000-0000-000000000001' and kind='branding' and state='published'),1,'exactly one published version per kind');
select is(public.tenant_config_effective('1a000000-0000-0000-0000-000000000001','branding')->>'version','2','effective branding is the latest published version');
select lives_ok($$select public.tenant_config_restore('1a000000-0000-0000-0000-000000000001','branding',1)$$,'an old version can be restored as a draft');
select is((select restored_from from public.tenant_config_versions where tenant_id='1a000000-0000-0000-0000-000000000001' and kind='branding' and state='draft'),1,'the restored draft records its source version');
select is(public.tenant_config_effective('1a000000-0000-0000-0000-000000000001','branding')->>'version','2','restoring changes nothing until published');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000001','branding',2),3,'restore is published as a new version, history intact');
select is(public.tenant_config_effective('1a000000-0000-0000-0000-000000000001','branding')->'config'->>'primaryColor','#112233','restored configuration equals version 1');
select is((select count(*)::int from public.tenant_config_versions where tenant_id='1a000000-0000-0000-0000-000000000001' and kind='branding' and state<>'draft'),3,'all three versions are retained');
select is(public.tenant_config_effective('1a000000-0000-0000-0000-000000000001','workflow')->>'source','default','no published workflow falls back to safe defaults');
select is((select count(*)::int from public.tenant_access_audit where tenant_id='1a000000-0000-0000-0000-000000000001' and action='config_publish' and actor='a0000000-0000-0000-0000-000000000001'),3,'each publish is audited with its actor');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','branding','{"primaryColor":"#000000"}',3)$$,'42501',null,'an editor cannot change configuration');
select throws_ok($$select public.tenant_config_effective('1a000000-0000-0000-0000-000000000001','integration')$$,'42501',null,'integration configuration is administrator-only');
select lives_ok($$select public.tenant_config_effective('1a000000-0000-0000-0000-000000000001','branding')$$,'members can read the effective branding');
reset role;
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select throws_ok($$update public.tenant_config_versions set config='{"primaryColor":"#ffffff"}' where tenant_id='1a000000-0000-0000-0000-000000000001' and kind='branding' and version=1$$,'55000',null,'a superseded version is immutable');
select throws_ok($$delete from public.tenant_config_versions where tenant_id='1a000000-0000-0000-0000-000000000001'$$,'55000',null,'configuration history cannot be deleted');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.tenant_config_versions where config::text ~ '(eyJ|sk_live)'),0,'no credential value exists in stored configuration');
-- Workflow pinning: platform admin publishes versions for institution B; applications keep the version in force at creation.
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','workflow','{"statuses":["draft","submitted","under_review","enrolled"],"transitions":[{"from":"draft","to":"submitted"},{"from":"submitted","to":"under_review"},{"from":"under_review","to":"enrolled"}]}',0)$$,'platform admin drafts a workflow for an institution');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000002','workflow',0),1,'workflow version 1 published');
reset role;
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.enrollment_applications(id,agency_id,tenant_id,status,data) values ('42000000-0000-0000-0000-0000000000b1','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','{}');
set local role authenticated;
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','workflow','{"statuses":["draft","submitted","under_review","action_required","enrolled"],"transitions":[{"from":"draft","to":"submitted"},{"from":"submitted","to":"under_review"},{"from":"under_review","to":"action_required"},{"from":"action_required","to":"under_review"},{"from":"under_review","to":"enrolled"}]}',1)$$,'a second workflow version is drafted');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000002','workflow',1),2,'workflow version 2 published');
reset role;
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.enrollment_applications(id,agency_id,tenant_id,status,data) values ('42000000-0000-0000-0000-0000000000b2','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','{}');
select is((select v.version from public.enrollment_applications a join public.tenant_config_versions v on v.id=a.workflow_version_id where a.id='42000000-0000-0000-0000-0000000000b1'),1,'an existing application stays pinned to the version it started on');
select is((select v.version from public.enrollment_applications a join public.tenant_config_versions v on v.id=a.workflow_version_id where a.id='42000000-0000-0000-0000-0000000000b2'),2,'a new application pins the newly published version');
update public.enrollment_applications set workflow_version_id=null where id='42000000-0000-0000-0000-0000000000b1';
select is((select v.version from public.enrollment_applications a join public.tenant_config_versions v on v.id=a.workflow_version_id where a.id='42000000-0000-0000-0000-0000000000b1'),1,'the pinned version cannot be changed afterwards');
-- P06-04 enforcement: default config equals the hard-coded rules; published roles/pinned workflows are enforced server-side.
reset role;
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into auth.users(id,email) values ('a0000000-0000-0000-0000-000000000006','viewer-a@example.test');
select pg_temp.rto('');
insert into public.tenant_memberships(tenant_id,auth_user_id,role) values ('1a000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000006','viewer');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
insert into public.cms_pages(id,slug,title,tenant_id) values ('p06-page','p06-page','Original','1a000000-0000-0000-0000-000000000001');
-- P08-04 (deliberate): the default workflow no longer contains under_review; 20261113260000 adds offer_issued, so parity is over the 9 default statuses (81 pairs); offer_issued -> offer_accepted is in tenant graphs for reachability but is the recipient's acceptance, never a staff move (20261113280000).
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from (select f,t from unnest(array['draft','submitted','action_required','offer_issued','offer_accepted','coe_issued','enrolled','rejected','withdrawn']) f cross join unnest(array['draft','submitted','action_required','offer_issued','offer_accepted','coe_issued','enrolled','rejected','withdrawn']) t
  where not (f='offer_issued' and t='offer_accepted') and public.portal_legacy_transition_allowed(f,t) is distinct from public.portal_pinned_transition_allowed(public.tenant_config_defaults('workflow'),f,t,null,true)) x),0,'the default workflow allows exactly the catalogue transitions (81 pairs)');
select is(public.portal_pinned_transition_allowed('{"transitions":[{"from":"draft","to":"submitted"}]}','draft','submitted','tenant_admin',true),false,'a configured workflow cannot move a draft through the reviewer command');
select is(public.portal_pinned_transition_allowed('{"transitions":[{"from":"submitted","to":"rejected","roles":["tenant_admin"]}]}','submitted','rejected','staff',false),false,'a role-limited transition denies other roles');
select is(public.portal_pinned_transition_allowed('{"transitions":[{"from":"submitted","to":"rejected","roles":["tenant_admin"]}]}','submitted','rejected','tenant_admin',false),true,'a role-limited transition admits the named role');
select is(public.portal_pinned_transition_allowed('{"transitions":[{"from":"submitted","to":"rejected","roles":["tenant_admin"]}]}','submitted','rejected',null,true),true,'platform administrators are not role-limited');
select is(public.portal_pinned_transition_allowed('{"transitions":[{"from":"submitted","to":"rejected","roles":["tenant_admin"]}]}','submitted','rejected',null,false),false,'a caller without an institution role cannot use a role-limited transition');
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001'))),'t,t,t,t','default roles: administrator passes every check');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['editor','tenant_admin']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001'))),'t,t,f,t','default roles: editor matches the hard-coded arrays');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001'))),'f,t,t,t','default roles: staff matches the hard-coded arrays');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000006';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001'))),'f,f,f,t','default roles: viewer matches the hard-coded arrays');
-- Real RLS: the editor can update a CMS page by default.
set local request.headers='{"x-tenant-domain":"new.p06.example.test"}';
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select pg_temp.rto('');
with changed as (update public.cms_pages set title='Edited by editor' where id='p06-page' returning id) select is((select count(*)::int from changed),1,'default roles: an editor can update CMS content');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','roles','{"roles":{"tenant_admin":["members.manage","domains.manage","config.manage"],"editor":["members.manage"]}}',0)$$,'22023',null,'administration permissions cannot be given to other roles');
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','roles','{"roles":{"tenant_admin":["cms.read","cms.edit","applications.review","members.manage","domains.manage","config.manage"],"editor":["cms.read"],"viewer":["cms.read"]}}',0)$$,'a restricted role configuration is drafted');
select is((select public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor'])),true,'a draft role configuration changes nothing');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000001','roles',0),1,'the restricted role configuration is published');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor','staff']))),'f,t','published roles: editor loses cms.edit and keeps cms.read');
with changed as (update public.cms_pages set title='Blocked edit' where id='p06-page' returning id) select is((select count(*)::int from changed),0,'published roles: RLS now blocks the editor from updating CMS content');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000006';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']))),'t,f','published roles: a viewer granted cms.read gains exactly that');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']))),'t,t','published roles: a role the configuration omits keeps its defaults');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select is((select public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor'])),true,'published roles: the administrator cannot be locked out');
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000001','roles','{"roles":{"tenant_admin":["cms.read","cms.edit","applications.review","members.manage","domains.manage","config.manage"],"editor":["cms.read","cms.edit"],"staff":["cms.read","applications.review"],"viewer":[]}}',1)$$,'the default-equivalent configuration is drafted');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000001','roles',1),2,'publishing the default-equivalent configuration is version 2');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']))),'t,f','restore regression: default-equivalent configuration behaves like no configuration');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select lives_ok($$select public.tenant_config_restore('1a000000-0000-0000-0000-000000000001','roles',1)$$,'the restricted version is restored as a draft');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000001','roles',2),3,'the restored configuration is published as version 3');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select is(public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','editor']),false,'restore regression: the restored restriction is enforced again');
-- Workflow versions on institution B: v1 has no action_required; v2 does. Both applications are reviewed through the real command.
reset role;
set local request.jwt.claim.sub='';
-- fixture only: submitted applications (the submit guards need the full AVETMISS record since 20261126124153; paused for these rows)
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
set local session_replication_role = replica; update public.enrollment_applications set status='submitted' where id in ('42000000-0000-0000-0000-0000000000b1','42000000-0000-0000-0000-0000000000b2'); set local session_replication_role = origin;
-- Fixture only: give an application's student a complete AVETMISS record (NAT00080) and a study reason, as the wizard would, so
-- moves out of Draft / Action required pass the submit guard (enrollment_applications_avetmiss_submit, 20261126124153).
-- Only what is missing is filled: the fixture's own names and answers win.
create or replace function pg_temp.avetmiss_ready(p_app uuid) returns void language plpgsql as $$
declare v_student uuid;
begin
  select student_id into v_student from public.enrollment_applications where id = p_app;
  if v_student is null then raise exception 'fixture application % has no student', p_app; end if;
  update public.enrollment_students set sex_code = coalesce(sex_code, 'F'), birth_country_code = coalesce(birth_country_code, '1101'),
    home_language_code = coalesce(home_language_code, '1201'), indigenous_status_code = coalesce(indigenous_status_code, '4'),
    school_level_code = coalesce(school_level_code, '12'), school_level_year = coalesce(school_level_year, '2017'),
    at_school_flag = coalesce(at_school_flag, 'N'), labour_force_code = coalesce(labour_force_code, '01'),
    disability_flag = coalesce(disability_flag, 'N'), prior_education_flag = coalesce(prior_education_flag, 'N'),
    full_name = coalesce(nullif(full_name, ''), 'Fixture Student'),
    details = '{"first_name": "Fixture", "last_name": "Student", "dob": "2000-01-01", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "study_reason": "To get a job - 01"}'::jsonb
      || jsonb_strip_nulls(coalesce(details, '{}'::jsonb))
   where id = v_student;
end $$;
select pg_temp.avetmiss_ready(id) from public.enrollment_applications where id in ('42000000-0000-0000-0000-0000000000b1','42000000-0000-0000-0000-0000000000b2');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local request.headers='{"x-tenant-domain":"b.p06.example.test"}';
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b1','under_review')$$,'pinned v1: a listed transition is allowed');
select throws_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b1','action_required','needs fix')$$,'22023',null,'pinned v1: a transition the version lacks is denied');
select throws_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b1','offer_issued')$$,'22023',null,'pinned v1: a hard-coded transition the version lacks is denied');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','under_review')$$,'pinned v2: a listed transition is allowed');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','action_required','needs fix')$$,'pinned v2: the transition added in v2 is allowed');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','under_review')$$,'pinned v2: the status can return from action_required');
select is((select detail->>'workflowVersion' from public.portal_audit_log where application_id='42000000-0000-0000-0000-0000000000b2' and action='status_change' order by created_at desc limit 1),'2','the audit entry records the workflow version used');
reset role;
-- P06-03 lifecycle: onboarding, invitations, suspension, revocation, shared identity, audit.
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into auth.users(id,email,email_confirmed_at) values
 ('a0000000-0000-0000-0000-000000000007','unconfirmed@example.test',null),
 ('a0000000-0000-0000-0000-000000000008','first-admin@example.test',now());
select pg_temp.rto('');
insert into public.tenant_memberships(tenant_id,auth_user_id,role) values ('1a000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000005','editor');
set local role authenticated;
set local request.headers='{}';
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select throws_ok($$select public.tenant_onboard('p06-c','Institution C','first-admin@example.test')$$,'42501',null,'tenant admin cannot onboard institutions');
select throws_ok($$select public.tenant_set_status('1a000000-0000-0000-0000-000000000001','inactive','self-suspend')$$,'42501',null,'tenant admin cannot suspend an institution');
select lives_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','unconfirmed@example.test','viewer',true)$$,'an invitation for an unconfirmed account is recorded like any other');
select is(jsonb_array_length(public.tenant_admin_overview('1a000000-0000-0000-0000-000000000001')->'invites'),2,'the administrator sees pending invitations (nobody@ and unconfirmed@)');
select lives_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','nobody@example.test','viewer',false)$$,'a pending invitation can be cancelled');
select is((select count(*)::int from public.tenant_member_invites where tenant_id='1a000000-0000-0000-0000-000000000001' and email='nobody@example.test' and accepted_at is null),0,'cancelling removes only the pending invitation');
select throws_ok($$insert into public.tenant_member_invites(tenant_id,email,role) values ('1a000000-0000-0000-0000-000000000001','x@example.test','tenant_admin')$$,'42501',null,'invitations are not directly writable');
select throws_ok($$insert into public.tenant_access_audit(tenant_id,actor,action) values ('1a000000-0000-0000-0000-000000000001',null,'forged')$$,'42501',null,'the audit trail cannot be forged by a browser role');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000007';
set local request.headers='{"x-tenant-domain":"new.p06.example.test"}';
select pg_temp.rto('');
select is(public.tenant_accept_pending_invites(),0,'an unconfirmed email cannot claim an invitation');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000004';
select is(public.tenant_accept_pending_invites(),0,'a member without an invitation gains nothing');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select throws_ok($$select public.tenant_onboard('p06-c','Institution C','not-an-email')$$,'22023',null,'onboarding validates the first administrator address');
select isnt(public.tenant_onboard('p06-c','Institution C','First-Admin@Example.test'),null,'a platform administrator onboards an institution');
select is((select count(*)::int from public.tenant_access_audit where tenant_id=(select id from public.tenants where slug='p06-c') and action='create' and actor='a0000000-0000-0000-0000-000000000003'),1,'onboarding is audited with actor and tenant');
select lives_ok($$select public.tenant_set_domain((select id from public.tenants where slug='p06-c'),'c.p06.example.test','DNS proof')$$,'the new institution gets a verified domain');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000008';
set local request.headers='{"x-tenant-domain":"c.p06.example.test"}';
select is(public.tenant_accept_pending_invites(),1,'the invited first administrator claims the institution');
select is(public.tenant_accept_pending_invites(),0,'a claimed invitation cannot be claimed twice');
select is(public.tenant_admin_overview((select id from public.tenants where slug='p06-c'))->'tenant'->>'name','Institution C','the first administrator can administer the new institution');
set local request.headers='{"x-tenant-domain":"new.p06.example.test"}';
select is(public.tenant_accept_pending_invites(),0,'an invitation is only claimable on its own institution');
-- Suspension and shared identity.
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select throws_ok($$select public.tenant_set_status('1a000000-0000-0000-0000-000000000001','inactive','')$$,'42501',null,'only a platform administrator can suspend');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select throws_ok($$select public.tenant_set_status('1a000000-0000-0000-0000-000000000001','inactive','  ')$$,'22023',null,'suspension needs a reason');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select set_config('p06.members_before',(select count(*)::text from public.tenant_memberships where tenant_id='1a000000-0000-0000-0000-000000000001'),true);
select set_config('p06.pages_before',(select count(*)::text from public.cms_pages where tenant_id='1a000000-0000-0000-0000-000000000001'),true);
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.tenant_set_status('1a000000-0000-0000-0000-000000000001','inactive','Contract lapsed')$$,'a platform administrator suspends an institution');
select is(public.tenant_resolve('new.p06.example.test'),null,'a suspended institution stops resolving its domain');
select is((select count(*)::int from jsonb_array_elements(public.tenant_platform_audit('1a000000-0000-0000-0000-000000000001')) e where e->>'action'='suspend' and e->>'actor'='platform@example.test' and e->'details'->>'reason'='Contract lapsed'),1,'suspension is audited with actor, tenant and reason');
select is((select (e->>'status') from jsonb_array_elements(public.tenant_platform_overview()) e where e->>'slug'='p06-a'),'inactive','the platform overview still lists the suspended institution');
select is(jsonb_array_length(public.tenant_platform_audit('1a000000-0000-0000-0000-000000000001')) > 0,true,'the platform can read the audit of a suspended institution');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select throws_ok($$select public.tenant_admin_overview('1a000000-0000-0000-0000-000000000001')$$,'42501',null,'a suspended institution denies its own administrators new operations');
select throws_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','late@example.test','viewer',true)$$,'42501',null,'a suspended institution accepts no new invitations');
set local request.headers='{"x-tenant-domain":"new.p06.example.test"}';
with changed as (update public.cms_pages set title='During suspension' where id='p06-page' returning id) select is((select count(*)::int from changed),0,'a suspended institution cannot change content');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select is(public.tenant_has_role('1a000000-0000-0000-0000-000000000002',array['tenant_admin','editor']),true,'shared identity: the same account keeps its other institution');
select is(public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']),false,'shared identity: access to the suspended institution is denied');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select throws_ok($$insert into public.enrollment_applications(agency_id,tenant_id,status,data) values ('12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000001','draft','{}')$$,'42501',null,'no new application can be created for a suspended institution');
select is((select count(*)::text from public.tenant_memberships where tenant_id='1a000000-0000-0000-0000-000000000001'),current_setting('p06.members_before'),'suspension keeps every membership');
select is((select count(*)::text from public.cms_pages where tenant_id='1a000000-0000-0000-0000-000000000001'),current_setting('p06.pages_before'),'suspension keeps every content record');
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select pg_temp.rto('');
select lives_ok($$select public.tenant_set_status('1a000000-0000-0000-0000-000000000001','active','Contract renewed')$$,'a platform administrator reactivates the institution');
select is(public.tenant_resolve('new.p06.example.test'),'1a000000-0000-0000-0000-000000000001'::uuid,'reactivation restores the domain');
select is((select count(*)::int from public.tenant_access_audit where tenant_id='1a000000-0000-0000-0000-000000000001' and action='reactivate' and actor='a0000000-0000-0000-0000-000000000003'),1,'reactivation is audited');
-- Revocation and reinvitation.
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select lives_ok($$select public.tenant_set_membership('1a000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000005','staff',false)$$,'an administrator revokes a member');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select is((select concat_ws(',',public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']),public.tenant_has_role('1a000000-0000-0000-0000-000000000001'))),'f,f','a revoked member loses access to that institution at once');
select is(public.tenant_has_role('1a000000-0000-0000-0000-000000000002',array['tenant_admin','editor']),true,'shared identity: revocation in one institution leaves the other untouched');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.tenant_access_audit where tenant_id='1a000000-0000-0000-0000-000000000001' and action='membership' and target='a0000000-0000-0000-0000-000000000005' and actor='a0000000-0000-0000-0000-000000000001' and (details->>'active')='false'),1,'revocation is audited with actor, tenant and target');
select lives_ok($$select public.tenant_grant_membership('1a000000-0000-0000-0000-000000000001','newcomer@example.test','staff',true)$$,'a revoked member can be invited again');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
set local request.headers='{"x-tenant-domain":"new.p06.example.test"}';
select is(public.tenant_accept_pending_invites(),1,'the re-invited member accepts');
select is(public.tenant_has_role('1a000000-0000-0000-0000-000000000001',array['tenant_admin','staff']),true,'acceptance reactivates the revoked membership');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.tenant_member_invites(tenant_id,email,role) values ('1a000000-0000-0000-0000-000000000002','b-invite@example.test','viewer');
set local role authenticated;
select pg_temp.rto('');
select is((select count(*)::int from public.tenant_member_invites where tenant_id='1a000000-0000-0000-0000-000000000002'),0,'another institution''s invitations are invisible');
-- P07-01 transactional notification outbox: one event per committed transition, durable deliveries, versioned templates.
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.notification_activation(tenant_id,note) values ('1a000000-0000-0000-0000-000000000002','test activation') on conflict do nothing;
insert into auth.users(id,email,email_confirmed_at) values ('a0000000-0000-0000-0000-000000000009','notify-admin@example.test',now());
insert into public.portal_profiles(id,auth_user_id,full_name,email,status) values
 ('23000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-000000000009','Notify admin','Notify-Admin@Example.test','Active'),
 ('23000000-0000-0000-0000-0000000000c2','a0000000-0000-0000-0000-00000000000a','Inactive admin','inactive-admin@example.test','Inactive'),
 ('23000000-0000-0000-0000-0000000000c3','a0000000-0000-0000-0000-00000000000b','Other agency agent','other-agent@example.test','Active'),
 ('23000000-0000-0000-0000-0000000000c4','a0000000-0000-0000-0000-00000000000c','Unassigned agent','unassigned-agent@example.test','Active');
insert into public.agency_memberships(user_id,agency_id,role) values
 ('23000000-0000-0000-0000-0000000000c1','12000000-0000-0000-0000-0000000000a1','agency_admin'),
 ('23000000-0000-0000-0000-0000000000c2','12000000-0000-0000-0000-0000000000a1','agency_admin'),
 ('23000000-0000-0000-0000-0000000000c3','12000000-0000-0000-0000-0000000000a3','agent'),
 ('23000000-0000-0000-0000-0000000000c4','12000000-0000-0000-0000-0000000000a1','agent');
create temporary table p07_probe(msg text);
create temporary table p07_base as select (select count(*)::int from public.admission_event_outbox where application_id='42000000-0000-0000-0000-0000000000b2' and event='application_status_changed') events;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local request.headers='{"x-tenant-domain":"b.p06.example.test"}';
select pg_temp.rto('');
do $$ declare e int; d int; begin
  perform public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','action_required','needs fix');
  select count(*) into e from public.admission_event_outbox where application_id='42000000-0000-0000-0000-0000000000b2' and event='application_status_changed';
  select count(*) into d from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2';
  raise exception 'probe:%:%', e, d;
exception when others then insert into p07_probe values (sqlerrm);
end $$;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select msg from p07_probe),'probe:'||((select events from p07_base)+1)||':1','inside the transaction the transition wrote one event and one delivery');
select is((select count(*)::int from public.admission_event_outbox where application_id='42000000-0000-0000-0000-0000000000b2' and event='application_status_changed'),(select events from p07_base),'a rolled-back transition leaves no event');
select is((select count(*)::int from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2'),0,'a rolled-back transition leaves no delivery');
select is((select status from public.enrollment_applications where id='42000000-0000-0000-0000-0000000000b2'),'under_review','a rolled-back transition leaves the status unchanged');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','action_required','needs fix')$$,'a committed transition (built-in template)');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','action_required','needs fix again')$$,'the same request repeated is a no-op');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.admission_event_outbox where application_id='42000000-0000-0000-0000-0000000000b2' and event='application_status_changed')-(select events from p07_base),1,'a committed transition yields exactly one outbox event, even when requested twice');
select is((select count(*)::int from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2'),1,'one delivery for the one recipient');
select is((select recipient_email||'|'||subject||'|'||template_source||'|'||state from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2'),'notify-admin@example.test|Application 42000000 is now Action required|default|pending','the delivery is rendered from the built-in template and addressed in lower case');
select is((select count(*)::int from public.notification_deliveries where recipient_user in ('a0000000-0000-0000-0000-00000000000a','a0000000-0000-0000-0000-00000000000b','a0000000-0000-0000-0000-00000000000c')),0,'inactive, other-agency and unassigned profiles receive nothing');
select is((select count(*)::int from public.portal_notifications where recipient='a0000000-0000-0000-0000-000000000009' and application_id='42000000-0000-0000-0000-0000000000b2' and event='status_change'),1,'the in-app inbox notification is preserved');
select throws_ok($$insert into public.notification_deliveries(outbox_id,tenant_id,application_id,recipient_user,recipient_email,event,template_source,subject,body) select outbox_id,tenant_id,application_id,recipient_user,recipient_email,event,template_source,subject,body from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2'$$,'23505',null,'a recipient cannot receive the same event twice');
set local role authenticated;
select pg_temp.rto('');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"templates":{"application_status_changed":{"subject":"x {{password}}","body":"b"}}}',0)$$,'22023',null,'unknown template placeholder rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"templates":{"application_status_changed":{"subject":"x","body":"<b>{{reference}}</b>"}}}',0)$$,'22023',null,'HTML in a template rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"templates":{"application_status_changed":{"subject":"x {{reference","body":"b"}}}',0)$$,'22023',null,'malformed placeholder rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"templates":{"application_deleted":{"subject":"x","body":"b"}}}',0)$$,'22023',null,'unknown event rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"sender":{"name":"Admissions","email":"not-an-address"}}',0)$$,'22023',null,'invalid sender address rejected');
select throws_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"sender":{"name":"Evil\nBcc: x","email":"a@example.test"}}',0)$$,'22023',null,'header injection in the sender name rejected');
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"sender":{"name":"Skyline Admissions","email":"admissions@example.test"},"templates":{"application_status_changed":{"subject":"[{{institution}}] {{reference}}: {{status}}","body":"{{reference}} moved from {{previousStatus}} to {{status}}."}}}',0)$$,'a valid notification configuration is drafted');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000002','notifications',0),1,'notification configuration version 1 published');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','under_review')$$,'a transition after publishing');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select subject||'|'||template_source||'|'||coalesce(sender->>'email','none')||'|'||(template_version_id is not null)::text from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2' order by seq desc limit 1),'[Institution B] 42000000: Under review|published|none|true','the delivery uses the published template; an unapproved sender is not used');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"templates":{"application_status_changed":{"subject":"v2 {{reference}}","body":"Changed to {{status}}."}}}',1)$$,'a second version is drafted');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000002','notifications',1),2,'notification configuration version 2 published');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2' and subject='[Institution B] 42000000: Under review'),1,'publishing a new version never rewrites a delivery already created');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','action_required','third')$$,'a transition under version 2');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select subject from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2' order by seq desc limit 1),'v2 42000000','the next delivery uses version 2');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000009';
set local role authenticated;
select pg_temp.rto('');
select throws_ok($$select public.portal_set_notification_preference('application_deleted',false)$$,'22023',null,'an unknown event cannot be set as a preference');
select lives_ok($$select public.portal_set_notification_preference('application_status_changed',false)$$,'a recipient opts out of status emails');
select is((select count(*)::int from public.notification_preferences),1,'a user sees only their own preference');
select throws_ok($$select count(*) from public.notification_deliveries$$,'42501',null,'browser roles cannot read deliveries');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','under_review')$$,'a transition after the recipient opted out');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||state_reason from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b2' order by seq desc limit 1),'suppressed|recipient_opted_out','an opted-out recipient gets a suppressed delivery for the audit trail');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"defaults":{"application_status_changed":false}}',2)$$,'status emails are switched off for the institution');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000002','notifications',2),3,'notification configuration version 3 published');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select set_config('p07.deliveries_before',(select count(*)::text from public.notification_deliveries),true);
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.portal_set_application_status('42000000-0000-0000-0000-0000000000b2','action_required','fourth')$$,'a transition while the event is switched off');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::text from public.notification_deliveries),current_setting('p07.deliveries_before'),'a switched-off event creates no deliveries');
select is((select count(*)::int from public.admission_event_outbox where application_id='42000000-0000-0000-0000-0000000000b2' and event='application_status_changed')-(select events from p07_base),5,'but the outbox still records every committed transition');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('42000000-0000-0000-0000-0000000000b1','1a000000-0000-0000-0000-000000000002','application_submitted','{"reference":"X","version":1}');
select is((select subject||'|'||state from public.notification_deliveries where application_id='42000000-0000-0000-0000-0000000000b1' and event='application_submitted'),'Application 42000000 was submitted|pending','a submission event is also expanded into a delivery');
-- P07-02 delivery lifecycle: leased claim, bounded retries, no automatic resend after an unknown outcome, deduplicated callbacks.
reset role;
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.notification_activation(tenant_id,note) values ('1a000000-0000-0000-0000-000000000002','test activation') on conflict do nothing;
update public.notification_deliveries set state='suppressed', state_reason='test isolation';
delete from public.notification_preferences;
insert into public.admission_event_outbox(application_id,tenant_id,event,payload)
 select '42000000-0000-0000-0000-0000000000b1','1a000000-0000-0000-0000-000000000002','application_submitted','{}'::jsonb from generate_series(1,7);
create temporary table p0702_d as select row_number() over (order by seq)::int n, id from public.notification_deliveries where state='pending';
create temporary table p0702_c(n int, id uuid, lease uuid, attempt int);
grant all on p0702_d, p0702_c to service_role;
select is((select count(*)::int from p0702_d),7,'seven fresh pending deliveries');
set local role service_role;
select pg_temp.rto('');
insert into p0702_c select 1, id, lease_token, attempt_count from public.notification_claim_delivery();
insert into p0702_c select 2, id, lease_token, attempt_count from public.notification_claim_delivery();
select is((select string_agg(c.n::text||':'||(c.id=d.id)::text||':'||c.attempt,',' order by c.n) from p0702_c c join p0702_d d on d.n=c.n),'1:true:1,2:true:1','claims take pending deliveries in order and never the same one twice');
select is(public.notification_record_attempt((select id from p0702_c where n=1),gen_random_uuid(),'accepted','pm-1',null,false,null),false,'a wrong lease cannot record an outcome');
select throws_ok($$select public.notification_record_attempt((select id from p0702_c where n=1),(select lease from p0702_c where n=1),'accepted',' ',null,false,null)$$,'22023',null,'an accepted outcome needs a provider message id');
select is(public.notification_record_attempt((select id from p0702_c where n=1),(select lease from p0702_c where n=1),'accepted','pm-1',null,false,null),true,'the lease holder records acceptance');
select is(public.notification_record_attempt((select id from p0702_c where n=1),(select lease from p0702_c where n=1),'accepted','pm-1',null,false,null),false,'a replayed outcome is refused');
select is(public.notification_apply_provider_event('Delivery:pm-1:','Delivery','pm-1','{}'),'applied','a delivery callback is applied');
select is(public.notification_apply_provider_event('Delivery:pm-1:','Delivery','pm-1','{}'),'duplicate','the same callback again is a duplicate');
select is(public.notification_apply_provider_event('Bounce:pm-1:77','Bounce','pm-1','{"type":"HardBounce"}'),'applied','a bounce after delivery is applied');
select is(public.notification_apply_provider_event('Delivery:pm-1:other','Delivery','pm-1','{}'),'applied','a late delivery callback is recorded');
select throws_ok($$select public.notification_apply_provider_event('x','Open','pm-1','{}')$$,'22023',null,'an unsupported event type is rejected');
select is(public.notification_apply_provider_event('Delivery:pm-future:','Delivery','pm-future','{}'),'unmatched','a callback for an unknown message is kept, not applied');
select is(public.notification_record_attempt((select id from p0702_c where n=2),(select lease from p0702_c where n=2),'accepted','pm-future',null,false,null),true,'the second delivery is accepted afterwards');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||coalesce(last_error_code,'') from public.notification_deliveries where id=(select id from p0702_c where n=1)),'bounced|HardBounce','callbacks only move a delivery forward (a late delivery never undoes a bounce)');
select is((select state from public.notification_deliveries where id=(select id from p0702_c where n=2)),'delivered','an early callback is applied once the message id is recorded');
select is((select count(*)::int from public.notification_provider_events where provider_message_id='pm-1'),3,'every distinct callback is stored exactly once');
select is((select count(*)::int from public.notification_delivery_attempts where delivery_id in (select id from p0702_c)),2,'each accepted attempt is recorded');
set local role service_role;
select pg_temp.rto('');
insert into p0702_c select 3, id, lease_token, attempt_count from public.notification_claim_delivery();
select is(public.notification_record_attempt((select id from p0702_c where n=3),(select lease from p0702_c where n=3),'failed',null,'rate_limit',true,600),true,'a rate-limited attempt is recorded for retry');
insert into p0702_c select 4, id, lease_token, attempt_count from public.notification_claim_delivery();
select is((select (c.id=d.id)::text from p0702_c c join p0702_d d on d.n=4 where c.n=4),'true','a delivery waiting for its retry time is skipped');
select is(public.notification_record_attempt((select id from p0702_c where n=4),(select lease from p0702_c where n=4),'unknown',null,'timeout',false,null),true,'a timed-out request is recorded as unknown');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state from public.notification_deliveries where id=(select id from p0702_c where n=4)),'unknown','an unknown outcome is never retried automatically');
update public.notification_deliveries set next_attempt_at=now() where id=(select id from p0702_c where n=3);
set local role service_role;
select pg_temp.rto('');
insert into p0702_c select 33, id, lease_token, attempt_count from public.notification_claim_delivery();
select is(public.notification_record_attempt((select id from p0702_c where n=33),(select lease from p0702_c where n=33),'failed',null,'rate_limit',true,600),true,'attempt 2 fails and is retried');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
update public.notification_deliveries set next_attempt_at=now() where id=(select id from p0702_c where n=3);
set local role service_role;
select pg_temp.rto('');
insert into p0702_c select 333, id, lease_token, attempt_count from public.notification_claim_delivery();
select is(public.notification_record_attempt((select id from p0702_c where n=333),(select lease from p0702_c where n=333),'failed',null,'rate_limit',true,600),true,'attempt 3 fails');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||attempt_count||'|'||last_error_code from public.notification_deliveries where id=(select id from p0702_c where n=3)),'failed|3|rate_limit','retries are bounded: the third failure dead-letters the delivery');
select is((select count(*)::int from public.notification_delivery_attempts where delivery_id=(select id from p0702_c where n=3)),3,'all three attempts are recorded');
set local role service_role;
select pg_temp.rto('');
insert into p0702_c select 5, id, lease_token, attempt_count from public.notification_claim_delivery();
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
update public.notification_deliveries set lease_expires_at=now()-interval '1 second' where id=(select id from p0702_c where n=5);
insert into public.notification_preferences(auth_user_id,event,email_enabled) values ('a0000000-0000-0000-0000-000000000009','application_submitted',false);
set local role service_role;
select pg_temp.rto('');
select is((select count(*)::int from public.notification_claim_delivery()),0,'a claim that meets an opted-out recipient sends nothing');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||last_error_code from public.notification_deliveries where id=(select id from p0702_c where n=5)),'unknown|lease_expired','a worker that died while sending leaves an unknown outcome, never a resend');
select is((select state||'|'||state_reason from public.notification_deliveries where id=(select id from p0702_d where n=6)),'suppressed|recipient_opted_out','opting out after creation suppresses the delivery before sending');
delete from public.notification_preferences;
select pg_temp.rto('');
update public.tenants set status='inactive' where id='1a000000-0000-0000-0000-000000000002';
set local role service_role;
select is((select count(*)::int from public.notification_claim_delivery()),0,'a suspended institution sends nothing');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state from public.notification_deliveries where id=(select id from p0702_d where n=7)),'pending','its delivery waits instead of being lost');
select pg_temp.rto('');
update public.tenants set status='active' where id='1a000000-0000-0000-0000-000000000002';
set local role service_role;
select is((select count(*)::int from public.notification_claim_delivery()),1,'after reactivation the delivery is sent');
set local role authenticated;
select throws_ok($$select * from public.notification_claim_delivery()$$,'42501',null,'browser roles cannot claim deliveries');
select throws_ok($$select public.notification_apply_provider_event('k','Delivery','pm-1','{}')$$,'42501',null,'browser roles cannot inject provider callbacks');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is(public.notification_render('{{reference}} / {{institution}}','{"reference":"A-1","institution":"{{reference}}"}'),'A-1 / {{reference}}','a value that looks like a placeholder is never expanded');
select is(public.notification_render('S: {{status}}','{"status":"a\r\nBcc: x\tb"}'),'S: a Bcc: x b','line breaks in values cannot inject headers');
select is(public.notification_render('{{status}}','{"status":"<script>alert(1)</script>"}'),'<script>alert(1)</script>','values are inserted as literal plain text (the email has no HTML part)');
-- P07-03 recovery, sender ownership, activation gate and administrator visibility.
reset role;
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
create temporary table p0703(n int, id uuid);
grant all on p0703 to service_role, authenticated;
insert into p0703 select row_number() over (order by seq)::int, id from public.notification_deliveries where tenant_id='1a000000-0000-0000-0000-000000000002' and state='unknown';
select is((select count(*)::int from p0703),2,'two deliveries are waiting for review after the earlier crash and timeout tests');
select is(public.notification_sender_allowed('1a000000-0000-0000-0000-000000000002','admissions@example.test'),false,'an unapproved sender address is not allowed');
select is(public.notification_sender_allowed('1a000000-0000-0000-0000-000000000002','anyone@b.p06.example.test'),true,'an address on one of the institution''s verified hostnames is allowed');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select is(public.notification_sender_allowed('1a000000-0000-0000-0000-000000000001','anyone@b.p06.example.test'),false,'another institution''s hostname gives no ownership');
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000002';
select pg_temp.rto('');
select throws_ok($$select public.tenant_set_notification_sender('1a000000-0000-0000-0000-000000000002','admissions@example.test',true,'self-approved')$$,'42501',null,'an institution administrator cannot approve its own sender');
select throws_ok($$select public.notification_set_activation('1a000000-0000-0000-0000-000000000002',true,'self-activated')$$,'42501',null,'an institution administrator cannot activate sending');
select ok(public.tenant_notification_overview('1a000000-0000-0000-0000-000000000002')::text not like '%notify-admin@example.test%','the overview never exposes a full recipient address');
select is((select count(*)::int from jsonb_array_elements(public.tenant_notification_overview('1a000000-0000-0000-0000-000000000002')->'review')),2,'the overview lists the deliveries needing review');
select is((select public.tenant_notification_overview('1a000000-0000-0000-0000-000000000002')->'review'->0->>'recipient'),'n***@example.test','recipients in the overview are masked');
select ok(not (public.tenant_notification_overview('1a000000-0000-0000-0000-000000000002')::text like '%Application 42000000%'),'message text is never returned');
select is((public.tenant_notification_overview('1a000000-0000-0000-0000-000000000002')->'counts'->>'unknown')::int,2,'counts are grouped by state');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select throws_ok($$select public.tenant_notification_overview('1a000000-0000-0000-0000-000000000002')$$,'42501',null,'another institution''s administrator cannot read the overview');
select throws_ok($$select public.tenant_notification_resolve('1a000000-0000-0000-0000-000000000001',(select id from p0703 where n=1),'retry','probing')$$,'P0002',null,'a delivery of another institution cannot be resolved through your own');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select throws_ok($$select public.tenant_notification_resolve('1a000000-0000-0000-0000-000000000002',(select id from p0703 where n=1),'retry','editor')$$,'42501',null,'a non-administrator cannot resolve a delivery');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000002';
select throws_ok($$select public.tenant_notification_resolve('1a000000-0000-0000-0000-000000000002',(select id from p0703 where n=1),'retry','  ')$$,'22023',null,'a review decision needs a reason');
select throws_ok($$select public.tenant_notification_resolve('1a000000-0000-0000-0000-000000000002',(select id from p0703 where n=1),'resend','x')$$,'22023',null,'an unknown action is rejected');
select lives_ok($$select public.tenant_notification_resolve('1a000000-0000-0000-0000-000000000002',(select id from p0703 where n=2),'abandon','Recipient confirmed by phone')$$,'an administrator abandons an unknown delivery');
select throws_ok($$select public.tenant_notification_resolve('1a000000-0000-0000-0000-000000000002',(select id from p0703 where n=2),'retry','again')$$,'22023',null,'a closed delivery cannot be reopened');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||last_error_code from public.notification_deliveries where id=(select id from p0703 where n=2)),'failed|abandoned','the abandoned delivery is closed');
set local role service_role;
select pg_temp.rto('');
select is((select count(*)::int from public.notification_claim_delivery()),0,'an unresolved unknown delivery is still not sent');
set local role authenticated;
select lives_ok($$select public.tenant_notification_resolve('1a000000-0000-0000-0000-000000000002',(select id from p0703 where n=1),'retry','Provider log shows it was not sent')$$,'an administrator accepts the duplicate risk and requeues one');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||last_error_code from public.notification_deliveries where id=(select id from p0703 where n=1)),'pending|review_retry','the requeued delivery is pending again');
select is((select count(*)::int from public.tenant_access_audit where tenant_id='1a000000-0000-0000-0000-000000000002' and action in ('notification_retry','notification_abandon') and actor='a0000000-0000-0000-0000-000000000002' and (action='notification_abandon' or (details->>'duplicateRiskAccepted')='true')),2,'both decisions are audited with actor, tenant and the duplicate-risk flag');
-- Activation gate.
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select pg_temp.rto('');
select throws_ok($$select public.notification_set_activation('1a000000-0000-0000-0000-000000000002',false,'  ')$$,'22023',null,'activation changes need a note');
select lives_ok($$select public.notification_set_activation('1a000000-0000-0000-0000-000000000002',false,'Owner pause')$$,'a platform administrator pauses sending for an institution');
set local role service_role;
select is((select count(*)::int from public.notification_claim_delivery()),0,'a paused institution sends nothing');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state from public.notification_deliveries where id=(select id from p0703 where n=1)),'pending','its deliveries wait instead of being lost');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.notification_set_activation('1a000000-0000-0000-0000-000000000002',true,'Owner reviewed templates and sender')$$,'the owner activates sending again');
set local role service_role;
select is((select count(*)::int from public.notification_claim_delivery()),0,'after the pause and resume an older pending delivery is not released');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||state_reason from public.notification_deliveries where id=(select id from p0703 where n=1)),'suppressed|created_before_activation','it is suppressed instead of being sent late');
reset role;
select pg_temp.rto('');
-- Sender ownership in practice.
set local role authenticated;
select lives_ok($$select public.tenant_config_save_draft('1a000000-0000-0000-0000-000000000002','notifications','{"sender":{"name":"Skyline Admissions","email":"admissions@example.test"},"defaults":{"application_submitted":true,"application_status_changed":true}}',3)$$,'a configuration naming an external sender is drafted');
select is(public.tenant_config_publish('1a000000-0000-0000-0000-000000000002','notifications',3),4,'it is published as version 4');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('42000000-0000-0000-0000-0000000000b1','1a000000-0000-0000-0000-000000000002','application_submitted','{}');
select is((select coalesce(sender->>'email','none') from public.notification_deliveries order by seq desc limit 1),'none','an unapproved configured sender is not used');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.tenant_set_notification_sender('1a000000-0000-0000-0000-000000000002','Admissions@Example.test',true,'Registrar confirmed ownership')$$,'a platform administrator approves the sender');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('42000000-0000-0000-0000-0000000000b1','1a000000-0000-0000-0000-000000000002','application_submitted','{}');
select is((select coalesce(sender->>'email','none') from public.notification_deliveries order by seq desc limit 1),'admissions@example.test','an approved sender is snapshotted on the delivery');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.tenant_set_notification_sender('1a000000-0000-0000-0000-000000000002','admissions@example.test',false,'Approval withdrawn')$$,'the approval is withdrawn before sending');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
update public.notification_deliveries set state='suppressed', state_reason='test isolation' where state='pending' and tenant_id='1a000000-0000-0000-0000-000000000002' and sender is null;
update public.notification_deliveries set next_attempt_at=now() where state='pending' and tenant_id='1a000000-0000-0000-0000-000000000002';
set local role service_role;
select pg_temp.rto('');
select is((select coalesce(sender->>'email','none') from public.notification_claim_delivery()),'none','a withdrawn sender is dropped again at claim time');
-- Recovery sweep.
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
update public.notification_deliveries set state='sending', lease_token=gen_random_uuid(), lease_expires_at=now()-interval '1 minute' where id=(select id from p0703 where n=2);
set local role service_role;
select pg_temp.rto('');
select is(public.notification_recover_stuck(),1,'the recovery sweep finds a delivery whose worker died');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state||'|'||last_error_code from public.notification_deliveries where id=(select id from p0703 where n=2)),'unknown|lease_expired','and marks it unknown rather than resending it');
set local role authenticated;
select pg_temp.rto('');
select throws_ok($$select public.notification_recover_stuck()$$,'42501',null,'browser roles cannot run the recovery sweep');
-- P08-01 manual registration (CoE) model: authority, lifecycle, evidence, duplicates, tenant relations, append-only history.
reset role;
set local request.jwt.claim.sub='';
set local request.headers='{}';
insert into public.tenant_memberships(tenant_id,auth_user_id,role) values ('1a000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000006','staff') on conflict (tenant_id,auth_user_id) do update set role='staff', active=true;
-- the people who review applications at an RTO are its CMS Admins
select pg_temp.rto('1a000000-0000-0000-0000-000000000002'); insert into public.cms_users(id, name, email, role, status, auth_user_id, home_tenant_id) values ('zz-p06-6', 'Reviewer B', 'viewer-a@example.test', 'Admin', 'Active', 'a0000000-0000-0000-0000-000000000006', '1a000000-0000-0000-0000-000000000002');
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
update public.agency_tenants set active=true where tenant_id='1a000000-0000-0000-0000-000000000001' and agency_id='12000000-0000-0000-0000-0000000000a1';
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.enrollment_applications(id,agency_id,tenant_id,status,data) values
 ('45000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','{}'),
 ('45000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','{}'),
 ('45000000-0000-0000-0000-000000000003','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','{}'),
 ('45000000-0000-0000-0000-000000000004','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','{}');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
insert into public.enrollment_applications(id,agency_id,tenant_id,status,data) values
 ('45000000-0000-0000-0000-0000000000a1','12000000-0000-0000-0000-0000000000a2','1a000000-0000-0000-0000-000000000001','draft','{}');
select pg_temp.rto('');
-- fixture only: the statuses these registrations need (the submit / enrolment guards need full AVETMISS and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '45000000-0000-0000-0000-000000000001' then 'coe_issued' when '45000000-0000-0000-0000-000000000002' then 'offer_accepted' when '45000000-0000-0000-0000-000000000003' then 'submitted' when '45000000-0000-0000-0000-000000000004' then 'coe_issued' when '45000000-0000-0000-0000-0000000000a1' then 'coe_issued' end where id in ('45000000-0000-0000-0000-000000000001','45000000-0000-0000-0000-000000000002','45000000-0000-0000-0000-000000000003','45000000-0000-0000-0000-000000000004','45000000-0000-0000-0000-0000000000a1'); set local session_replication_role = origin;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select pg_temp.checked_upload('45000000-0000-0000-0000-000000000001/a.pdf', 'Passport'), pg_temp.checked_upload('45000000-0000-0000-0000-000000000004/a.pdf', 'Passport');
insert into public.enrollment_application_documents(id,application_id,category,storage_path,filename) values
 ('55000000-0000-0000-0000-000000000001','45000000-0000-0000-0000-000000000001','Passport','45000000-0000-0000-0000-000000000001/a.pdf','a.pdf'),
 ('55000000-0000-0000-0000-000000000004','45000000-0000-0000-0000-000000000004','Passport','45000000-0000-0000-0000-000000000004/a.pdf','a.pdf');
create temporary table p0801(n int, id uuid);
grant all on p0801 to authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local request.headers='{"x-tenant-domain":"b.p06.example.test"}';
set local role authenticated;
select pg_temp.rto('');
select throws_ok($$select public.portal_registration_create('45000000-0000-0000-0000-000000000003','early')$$,'22023',null,'registration cannot start before the offer is accepted');
select throws_ok($$select public.portal_registration_create('45000000-0000-0000-0000-0000000000a1','foreign')$$,'42501',null,'a reviewer of one institution cannot register another institution''s application');
select throws_ok($$select public.portal_registration_create('45000000-0000-0000-0000-000000000099','missing')$$,'42501',null,'an unknown application is refused like a foreign one');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select throws_ok($$select public.portal_registration_create('45000000-0000-0000-0000-000000000001','editor')$$,'42501',null,'an editor cannot create a registration');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select throws_ok($$select public.portal_registration_create('45000000-0000-0000-0000-000000000001','other tenant admin')$$,'42501',null,'another institution''s administrator cannot create one');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
insert into p0801 select 1, public.portal_registration_create('45000000-0000-0000-0000-000000000001','Prepared for external lodgement');
select throws_ok($$select public.portal_registration_create('45000000-0000-0000-0000-000000000001','again')$$,'23505',null,'an application has at most one active registration');
select throws_ok($$insert into public.enrollment_registrations(application_id,tenant_id) values ('45000000-0000-0000-0000-000000000004','1a000000-0000-0000-0000-000000000002')$$,'42501',null,'registrations are not directly writable');
select throws_ok($$update public.enrollment_registrations set state='verified'$$,'42501',null,'registrations cannot be changed directly');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000006';
select is((select count(*)::int from public.enrollment_registrations),1,'a staff reviewer of the institution can read the registration');
select is((select count(*)::int from public.enrollment_registration_history),1,'and its history');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select is((select count(*)::int from public.enrollment_registrations),0,'an editor sees no registrations');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.enrollment_registrations),0,'another institution''s administrator sees no registrations');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000006';
select throws_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=1),'screenshot','x')$$,'22023',null,'an unknown evidence kind is rejected');
select throws_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=1),'other','   ')$$,'22023',null,'evidence needs a description');
select throws_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=1),'coe_document','wrong application','55000000-0000-0000-0000-000000000004')$$,'22023',null,'evidence cannot point at another application''s document');
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'verified','E0000000001')$$,'22023',null,'a draft cannot jump to verified');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'lodged',null,'Lodged in the external system by hand')$$,'a staff reviewer records the manual lodgement');
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'verified','E0000000001')$$,'22023',null,'verification needs evidence');
select lives_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=1),'external_confirmation','Confirmation page printed to PDF','55000000-0000-0000-0000-000000000001')$$,'evidence linked to the application''s document is recorded');
select lives_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=1),'correspondence','Email from the compliance officer')$$,'evidence without a document is recorded');
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'verified',null)$$,'22023',null,'verification needs a CoE number');
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'verified','x!')$$,'22023',null,'a malformed CoE number is rejected');
-- coe_issued is not a verified registration.
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select is((select count(*)::int from public.enrollment_registrations where application_id='45000000-0000-0000-0000-000000000004' and state='verified'),0,'an application that reads coe_issued has no verified registration until an operator records one');
insert into p0801 select 4, public.portal_registration_create('45000000-0000-0000-0000-000000000004');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=4),'lodged')$$,'a second application is lodged');
insert into p0801 select 2, public.portal_registration_create('45000000-0000-0000-0000-000000000002');
select lives_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=2),'other','Prepared early')$$,'evidence can be prepared before the CoE exists');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=2),'lodged')$$,'lodged while the application still reads offer_accepted');
-- P08-07 (deliberate): verification is possible from offer_accepted, so the status gate no longer fires here; the first failure is now the CoE number format.
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=2),'verified','x')$$,'22023','A CoE number of 6-20 letters, digits or hyphens is required','verification is no longer blocked by an offer_accepted application; the CoE number check is what refuses');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'verified','e0000000001')$$,'an operator verifies the external registration');
select is((select state||'|'||coe_number from public.enrollment_registrations where id=(select id from p0801 where n=1)),'verified|E0000000001','the CoE number is normalised and stored');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select status from public.enrollment_applications where id='45000000-0000-0000-0000-000000000001'),'coe_issued','verifying a registration does not change the application status');
set local request.jwt.claim.sub='';
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
update public.enrollment_applications set status='enrolled' where id='45000000-0000-0000-0000-000000000001';
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select pg_temp.rto('');
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select state from public.enrollment_registrations where id=(select id from p0801 where n=1)),'verified','and changing the application status does not change the registration');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=4),'other','Evidence for the second application')$$,'evidence for the second application');
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=4),'verified','E0000000001')$$,'23505',null,'a CoE number cannot be on two active registrations of an institution');
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'cancelled')$$,'22023',null,'cancelling needs a reason');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'cancelled',null,'Registered against the wrong course')$$,'a verified registration can be cancelled with a reason');
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=1),'lodged')$$,'22023',null,'a cancelled registration is terminal');
select throws_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=1),'other','late')$$,'22023',null,'and accepts no more evidence');
insert into p0801 select 5, public.portal_registration_create('45000000-0000-0000-0000-000000000001','Replacement after cancellation');
select lives_ok($$select public.portal_registration_add_evidence((select id from p0801 where n=5),'coe_document','Replacement CoE')$$,'the replacement gets its own evidence');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=5),'lodged')$$,'the replacement is lodged');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=5),'verified','E0000000001')$$,'a cancelled registration releases its CoE number');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select string_agg(coalesce(from_state,'-')||'>'||to_state, ',' order by id) from public.enrollment_registration_history where registration_id=(select id from p0801 where n=1)),'->draft,draft>lodged,lodged>verified,verified>cancelled','the history records every transition in order');
select is((select actor::text from public.enrollment_registration_history where registration_id=(select id from p0801 where n=1) and to_state='lodged'),'a0000000-0000-0000-0000-000000000006','the history attributes each step to the acting operator');
select throws_ok($$update public.enrollment_registration_history set note='rewritten'$$,'55000',null,'history cannot be rewritten');
select throws_ok($$delete from public.enrollment_registration_history$$,'55000',null,'history cannot be deleted');
select throws_ok($$delete from public.enrollment_registration_evidence$$,'55000',null,'evidence cannot be deleted');
select throws_ok($$delete from public.enrollment_registrations where id=(select id from p0801 where n=1)$$,'23503',null,'a registration with history cannot be deleted');
select throws_ok($$delete from public.enrollment_applications where id='45000000-0000-0000-0000-000000000001'$$,'23503',null,'an application with a registration cannot be deleted');
select throws_ok($$update public.enrollment_registrations set state='verified', coe_number=null where id=(select id from p0801 where n=4)$$,'23514',null,'the table itself refuses a verified registration without a CoE number');
select throws_ok($$update public.enrollment_registrations set coe_number='abc' where id=(select id from p0801 where n=4)$$,'23514',null,'and a malformed CoE number');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
select throws_ok($$insert into public.enrollment_registration_evidence(registration_id,tenant_id,kind,description) values ((select id from p0801 where n=4),'1a000000-0000-0000-0000-000000000001','other','wrong tenant')$$,'23503',null,'evidence must carry its registration''s tenant');
select pg_temp.rto('');
update public.tenants set status='inactive' where id='1a000000-0000-0000-0000-000000000002';
set local role authenticated;
select throws_ok($$select public.portal_registration_transition((select id from p0801 where n=2),'cancelled',null,'suspended')$$,'P0002','Registration not found','a suspended institution accepts no registration changes');
reset role;
update public.tenants set status='active' where id='1a000000-0000-0000-0000-000000000002';
-- P08-02 workbench reads, warning, minimized export and audit.
reset role;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local request.headers='{"x-tenant-domain":"b.p06.example.test"}';
set local role authenticated;
select is(jsonb_array_length(public.portal_registration_workbench()),3,'the workbench lists only registrable applications of the institution (offer accepted, coe_issued, enrolled)');
select is((select (e->>'warning')::text from jsonb_array_elements(public.portal_registration_workbench()) e where e->>'applicationId'='45000000-0000-0000-0000-000000000004'),'true','coe_issued without a verified registration is flagged');
select is((select (e->>'warning')::text from jsonb_array_elements(public.portal_registration_workbench()) e where e->>'applicationId'='45000000-0000-0000-0000-000000000001'),'false','enrolled with a verified registration is not flagged');
select is((select (e->>'warning')::text from jsonb_array_elements(public.portal_registration_workbench()) e where e->>'applicationId'='45000000-0000-0000-0000-000000000002'),'false','an application that has only accepted the offer is not flagged');
select is(public.portal_registration_workbench()->0->>'applicationId','45000000-0000-0000-0000-000000000004','flagged applications are listed first');
select is((select e->'registration'->>'state'||'|'||(e->'registration'->>'coeNumber') from jsonb_array_elements(public.portal_registration_workbench()) e where e->>'applicationId'='45000000-0000-0000-0000-000000000001'),'verified|E0000000001','the workbench shows the active registration, not the cancelled one');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_workbench()) e where e->>'applicationId'='45000000-0000-0000-0000-0000000000a1'),0,'another institution''s application is never listed');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000006';
select is(jsonb_array_length(public.portal_registration_workbench()),3,'a staff reviewer of the institution sees the workbench');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select throws_ok($$select public.portal_registration_workbench()$$,'42501',null,'an editor cannot open the workbench');
select throws_ok($$select public.portal_registration_detail((select id from p0801 where n=5))$$,'42501',null,'an editor cannot read registration detail');
select throws_ok($$select public.portal_registration_export(array['45000000-0000-0000-0000-000000000001'::uuid])$$,'42501',null,'an editor cannot export');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000001';
select throws_ok($$select public.portal_registration_workbench()$$,'42501',null,'another institution''s administrator cannot open it');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000006';
select is(jsonb_array_length(public.portal_registration_detail((select id from p0801 where n=5))->'history'),3,'detail returns the full history');
select is(jsonb_array_length(public.portal_registration_detail((select id from p0801 where n=5))->'evidence'),1,'detail returns the evidence');
select is((public.portal_registration_detail((select id from p0801 where n=5))->'evidence'->0->>'recordedBy') is not null,true,'evidence is attributed to an operator');
select throws_ok($$select public.portal_registration_detail(gen_random_uuid())$$,'42501',null,'an unknown registration is refused like a foreign one');
select throws_ok($$select public.portal_registration_export(array[]::uuid[])$$,'22023',null,'an export must name its applications');
select throws_ok($$select public.portal_registration_export(array(select gen_random_uuid() from generate_series(1,501)))$$,'22023',null,'an export is bounded');
select is((select array_agg(k order by k) from jsonb_object_keys(public.portal_registration_export(array['45000000-0000-0000-0000-000000000001'::uuid])->0) k),array['applicationStatus','coeNumber','courses','intake','lodgedAt','reference','registrationState','studentName','verifiedAt'],'an export contains only the minimal operational columns');
select is(jsonb_array_length(public.portal_registration_export(array['45000000-0000-0000-0000-000000000001'::uuid,'45000000-0000-0000-0000-000000000004'::uuid,'45000000-0000-0000-0000-0000000000a1'::uuid])),2,'applications outside the caller''s scope are omitted from an export');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.portal_audit_log where action='registration_exported' and detail->>'requested'='3' and detail->>'exported'='2'),1,'every export is audited with how many were requested and exported');
select is((select count(*)::int from public.portal_audit_log where action='registration_created' and application_id='45000000-0000-0000-0000-000000000001'),2,'creating registrations is audited');
select is((select detail->>'coeNumber' from public.portal_audit_log where action='registration_verified' and application_id='45000000-0000-0000-0000-000000000001' order by created_at desc, id limit 1),'E0000000001','verification is audited with the CoE number');
select is((select detail->>'note' from public.portal_audit_log where action='registration_cancelled' and application_id='45000000-0000-0000-0000-000000000001'),'Registered against the wrong course','cancellation is audited with its reason');
set local role authenticated;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select pg_temp.rto('');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=4),'verified','e0000000004')$$,'the flagged application is verified by an operator');
select is((select (e->>'warning')::text from jsonb_array_elements(public.portal_registration_workbench()) e where e->>'applicationId'='45000000-0000-0000-0000-000000000004'),'false','the warning clears once a registration is verified');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select status from public.enrollment_applications where id='45000000-0000-0000-0000-000000000004'),'coe_issued','and the application status is untouched');
select pg_temp.rto('');
update public.tenants set status='inactive' where id='1a000000-0000-0000-0000-000000000002';
set local role authenticated;
select throws_ok($$select public.portal_registration_workbench()$$,'42501',null,'a suspended institution has no workbench');
reset role;
update public.tenants set status='active' where id='1a000000-0000-0000-0000-000000000002';
-- P08-03 reconciliation: computed exceptions, reviewed decisions, attributable corrections, retention.
reset role;
set local request.jwt.claim.sub='';
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.enrollment_applications(id,agency_id,tenant_id,status,student_name,data) values
 ('46000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','Unregistered Student','{}'),
 ('46000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','Waiting Student','{}'),
 ('46000000-0000-0000-0000-000000000003','12000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000002','draft','Withdrawing Student','{}');
-- fixture only: the statuses these applications need (submit / enrolment guards need full AVETMISS and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '46000000-0000-0000-0000-000000000001' then 'enrolled' when '46000000-0000-0000-0000-000000000002' then 'coe_issued' when '46000000-0000-0000-0000-000000000003' then 'coe_issued' end where id in ('46000000-0000-0000-0000-000000000001','46000000-0000-0000-0000-000000000002','46000000-0000-0000-0000-000000000003'); set local session_replication_role = origin;
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
update public.enrollment_applications set status='enrolled' where id='45000000-0000-0000-0000-0000000000a1';
-- fixture only: answers on an already signed application (SIGNED-APPLICATION refuses them since 20261128015517)
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
set local session_replication_role = replica; update public.enrollment_applications set student_name='Same Person', data='{"values":{"dob":"2000-01-02"}}' where id in ('45000000-0000-0000-0000-000000000001','45000000-0000-0000-0000-000000000004'); set local session_replication_role = origin;
update public.enrollment_registrations set lodged_at=now()-interval '20 days' where id=(select id from p0801 where n=2);
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local request.headers='{"x-tenant-domain":"b.p06.example.test"}';
set local role authenticated;
select pg_temp.rto('');
insert into p0801 select 6, public.portal_registration_create('46000000-0000-0000-0000-000000000003');
select public.portal_registration_add_evidence((select id from p0801 where n=6),'other','Evidence before withdrawal');
select public.portal_registration_transition((select id from p0801 where n=6),'lodged');
select public.portal_registration_transition((select id from p0801 where n=6),'verified','E0000000030');
reset role;
set local request.jwt.claim.sub='';
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
update public.enrollment_applications set status='withdrawn' where id='46000000-0000-0000-0000-000000000003';
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local role authenticated;
select pg_temp.rto('');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='enrolled_without_verified' and e->>'applicationId'='46000000-0000-0000-0000-000000000001'),1,'an enrolled application without a verified registration is listed as an exception');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='enrolled_without_verified' and e->>'applicationId'='45000000-0000-0000-0000-000000000001'),0,'an enrolled application with a verified registration is not');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'applicationId'='46000000-0000-0000-0000-000000000002'),0,'coe_issued without a registration is only a workbench warning, not an exception');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='lodged_stale' and e->>'applicationId'='45000000-0000-0000-0000-000000000002'),1,'a registration lodged for more than 14 days is stale');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='verified_application_closed' and e->>'applicationId'='46000000-0000-0000-0000-000000000003'),1,'a verified registration on a withdrawn application is outdated');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='possible_duplicate'),2,'two applications of one student both holding a verified registration are flagged as possible duplicates');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'applicationId'='45000000-0000-0000-0000-0000000000a1'),0,'another institution''s exceptions are never listed');
select ok(not (public.portal_registration_exceptions()::text like '%2000-01-02%'),'the list never exposes the date of birth used for matching');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select throws_ok($$select public.portal_registration_exceptions()$$,'42501',null,'an editor cannot list exceptions');
select throws_ok($$select public.portal_registration_review_exception('46000000-0000-0000-0000-000000000001','enrolled_without_verified','accept','editor')$$,'42501',null,'an editor cannot accept an exception');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select throws_ok($$select public.portal_registration_review_exception('46000000-0000-0000-0000-000000000001','enrolled_without_verified','accept','  ')$$,'22023',null,'accepting an exception needs a note');
select throws_ok($$select public.portal_registration_review_exception('46000000-0000-0000-0000-000000000001','made_up','accept','x')$$,'22023',null,'an unknown exception kind is rejected');
select throws_ok($$select public.portal_registration_review_exception('45000000-0000-0000-0000-000000000001','enrolled_without_verified','accept','not an exception')$$,'22023',null,'an exception that does not exist cannot be accepted');
select throws_ok($$select public.portal_registration_review_exception('45000000-0000-0000-0000-000000000002','lodged_stale','reopen','nothing to reopen')$$,'22023',null,'only an accepted exception can be reopened');
select throws_ok($$select public.portal_registration_review_exception('45000000-0000-0000-0000-0000000000a1','enrolled_without_verified','accept','foreign')$$,'42501',null,'another institution''s application is refused');
select lives_ok($$select public.portal_registration_review_exception('46000000-0000-0000-0000-000000000001','enrolled_without_verified','accept','Enrolled before manual registration was introduced; legacy CoE on file')$$,'a reviewer accepts an exception with a note');
select is((select e->'accepted'->>'note' from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='enrolled_without_verified' and e->>'applicationId'='46000000-0000-0000-0000-000000000001'),'Enrolled before manual registration was introduced; legacy CoE on file','the exception stays listed, marked as accepted with its note');
select lives_ok($$select public.portal_registration_review_exception('46000000-0000-0000-0000-000000000001','enrolled_without_verified','reopen','Legacy CoE could not be found')$$,'the decision can be reopened');
select is((select (e->'accepted')::text from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='enrolled_without_verified' and e->>'applicationId'='46000000-0000-0000-0000-000000000001'),'null','a reopened exception is no longer marked as accepted');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.enrollment_registration_reviews where application_id='46000000-0000-0000-0000-000000000001' and actor='a0000000-0000-0000-0000-000000000003'),2,'both decisions are recorded with the acting operator');
select is((select count(*)::int from public.portal_audit_log where action in ('registration_exception_accept','registration_exception_reopen') and application_id='46000000-0000-0000-0000-000000000001'),2,'and appear in the audit log');
select throws_ok($$update public.enrollment_registration_reviews set note='rewritten'$$,'55000',null,'review decisions cannot be rewritten');
-- Corrections.
set local role authenticated;
select pg_temp.rto('');
select throws_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=2),'E0000000050','not verified yet')$$,'22023',null,'only a verified registration has a CoE number to correct');
select throws_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=5),'x!','bad')$$,'22023',null,'a malformed replacement number is refused');
select throws_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=5),'E0000000001','same')$$,'22023',null,'an unchanged number is refused');
select throws_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=5),'E0000000050','   ')$$,'22023',null,'a correction needs a reason');
select throws_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=4),'E0000000001','clash')$$,'23505',null,'a correction cannot duplicate another active CoE number');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000005';
select throws_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=5),'E0000000050','editor')$$,'42501',null,'an editor cannot correct a registration');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
select lives_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=5),'e0000000050','The external record shows a different number')$$,'a reviewer corrects a mismatching CoE number');
select is((select state||'|'||coe_number from public.enrollment_registrations where id=(select id from p0801 where n=5)),'verified|E0000000050','the registration stays verified under the corrected number');
select lives_ok($$select public.portal_registration_correct_coe((select id from p0801 where n=4),'E0000000001','Number freed by the previous correction')$$,'the old number can be used again once it is released');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select old_value||'>'||new_value||'|'||(actor_name<>'')::text from public.enrollment_registration_corrections where registration_id=(select id from p0801 where n=5)),'E0000000001>E0000000050|true','the correction keeps the old and new values and who made it');
select is((select to_state||'|'||note from public.enrollment_registration_history where registration_id=(select id from p0801 where n=5) order by id desc limit 1),'verified|CoE number corrected: The external record shows a different number','the registration history records the correction');
select is((select detail->>'from'||'>'||(detail->>'to') from public.portal_audit_log where action='registration_corrected' and target_id=(select id::text from p0801 where n=5)),'E0000000001>E0000000050','the audit log records the correction');
select is((select count(*)::int from public.enrollment_registration_evidence where registration_id=(select id from p0801 where n=5)),1,'a correction never touches the evidence');
select is((select status from public.enrollment_applications where id='45000000-0000-0000-0000-000000000001'),'enrolled','and never touches the application status');
select throws_ok($$delete from public.enrollment_registration_corrections$$,'55000',null,'corrections cannot be deleted');
select is((select count(*)::int from public.enrollment_registration_evidence where registration_id=(select id from p0801 where n=1)),2,'a cancelled registration keeps all of its evidence');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.portal_registration_transition((select id from p0801 where n=6),'cancelled',null,'Application withdrawn; external registration cancelled by hand')$$,'cancelling resolves an outdated registration');
select is((select count(*)::int from jsonb_array_elements(public.portal_registration_exceptions()) e where e->>'kind'='verified_application_closed'),0,'the resolved exception disappears from the list');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.enrollment_registration_history where registration_id=(select id from p0801 where n=6)),4,'and its full history is retained');
select pg_temp.rto('');
update public.tenants set status='inactive' where id='1a000000-0000-0000-0000-000000000002';
set local role authenticated;
select throws_ok($$select public.portal_registration_exceptions()$$,'42501',null,'a suspended institution has no reconciliation view');
reset role;
update public.tenants set status='active' where id='1a000000-0000-0000-0000-000000000002';
select pg_temp.rto();
-- Release fix: deliveries are never sent retroactively (legacy scope, activation point in time).
reset role;
set local request.jwt.claim.sub='';
set local request.headers='{}';
insert into public.agencies(id,name,code) values ('12000000-0000-0000-0000-0000000000a4','P06 shared agency','P6-SHARED'); -- SLIT's own record of the shared agency
insert into public.business_documents(business_id, kind, file_name, storage_path) values ('12000000-0000-0000-0000-0000000000a4', 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/p06-a4/agreement.pdf');
-- the same agency admin works for this agency at each RTO
insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-0000000000c1','12000000-0000-0000-0000-0000000000a4','agency_admin');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001'); insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-0000000000c1','12000000-0000-0000-0000-0000000000a2','agency_admin'); select pg_temp.rto();
insert into public.enrollment_applications(id,agency_id,tenant_id,status,student_name,data) values ('47000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-0000000000a4',null,'draft','Legacy Student','{}');
-- fixture only: a submitted legacy application (the submit guard needs the full AVETMISS record since 20261126124153; paused for this row)
set local session_replication_role = replica; update public.enrollment_applications set status='submitted' where id='47000000-0000-0000-0000-000000000001'; set local session_replication_role = origin;
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('47000000-0000-0000-0000-000000000001',null,'application_status_changed','{"from":"submitted","to":"under_review"}');
select is((select state||'|'||state_reason from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001'),'suppressed|legacy_scope_not_activated','an application without a tenant produces a suppressed delivery, never a pending one');
select pg_temp.rto('1a000000-0000-0000-0000-000000000001');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('45000000-0000-0000-0000-0000000000a1','1a000000-0000-0000-0000-000000000001','application_status_changed','{"from":"coe_issued","to":"enrolled"}');
select is((select state||'|'||state_reason from public.notification_deliveries where application_id='45000000-0000-0000-0000-0000000000a1' order by seq desc limit 1),'suppressed|legacy_scope_not_activated','an institution that has not been activated also produces suppressed deliveries');
select pg_temp.rto();
set local role service_role;
select is((select count(*)::int from public.notification_claim_delivery() where tenant_id = current_setting('zz.slit')::uuid),0,'a suppressed legacy delivery can never be claimed');
reset role;
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local role authenticated;
select lives_ok($$select public.notification_set_activation(null,true,'Legacy scope reviewed by the owner')$$,'a platform administrator can activate the legacy scope on purpose');
reset role;
set local request.jwt.claim.sub='';
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('47000000-0000-0000-0000-000000000001',null,'application_status_changed','{"from":"under_review","to":"offer_issued"}');
select is((select count(*)::int from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and state='pending'),1,'once the scope is activated, new events create pending deliveries');
select is((select count(*)::int from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and state='suppressed' and state_reason='legacy_scope_not_activated'),1,'and the earlier suppressed delivery stays suppressed');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local role authenticated;
select lives_ok($$select public.notification_set_activation(null,false,'Pause legacy')$$,'the legacy scope is paused again');
reset role;
set local request.jwt.claim.sub='';
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('47000000-0000-0000-0000-000000000001',null,'application_status_changed','{"from":"offer_issued","to":"offer_accepted"}');
select is((select count(*)::int from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and state='pending'),1,'pausing does not touch what is already pending');
select is((select count(*)::int from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and state_reason='legacy_scope_not_activated'),2,'but events during the pause are suppressed');
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local role authenticated;
select lives_ok($$select public.notification_set_activation(null,true,'Legacy scope resumed')$$,'the scope is activated again');
reset role;
select is((select count(*)::int from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and state='pending'),0,'activating again releases nothing from before: the old pending delivery is suppressed');
select is((select count(*)::int from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and state_reason='created_before_activation'),1,'with the reason created_before_activation');
set local request.jwt.claim.sub='';
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('47000000-0000-0000-0000-000000000001',null,'application_status_changed','{"from":"offer_accepted","to":"coe_issued"}');
set local role service_role;
-- 20261112160438_email_html_all: notification_claim_delivery keeps application_submitted (PDF); support_mail_claim claims every other event.
select is((select count(*)::int from public.support_mail_claim() where tenant_id = current_setting('zz.slit')::uuid),1,'a delivery created after the activation is claimable');
reset role;
select is((select count(*)::int from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and state in ('sending','sent','unknown')),1,'and exactly that one is in flight');
-- The claim itself refuses anything older than the activation, even if a sweep were missed.
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('47000000-0000-0000-0000-000000000001',null,'application_status_changed','{"from":"coe_issued","to":"enrolled"}');
update public.notification_deliveries set created_at=(select approved_at from public.notification_activation where tenant_id = current_setting('zz.slit')::uuid and revoked_at is null)-interval '1 minute' where application_id='47000000-0000-0000-0000-000000000001' and state='pending';
set local role service_role;
select is((select count(*)::int from public.support_mail_claim() where tenant_id = current_setting('zz.slit')::uuid),0,'the claim ignores a pending delivery that predates the activation');
reset role;
select is((select state from public.notification_deliveries where application_id='47000000-0000-0000-0000-000000000001' and created_at<(select approved_at from public.notification_activation where tenant_id = current_setting('zz.slit')::uuid and revoked_at is null) and state='pending' limit 1),'pending','which stays pending (never sent) until the next activation suppresses it');
-- Tenant scope: backlog built up while an institution was active is not released by a pause and resume.
set local request.jwt.claim.sub='a0000000-0000-0000-0000-000000000003';
set local request.headers='{"x-tenant-domain":"b.p06.example.test"}';
select pg_temp.rto('');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('45000000-0000-0000-0000-000000000004','1a000000-0000-0000-0000-000000000002','application_submitted','{}');
select is((select count(*)::int from public.notification_deliveries where application_id='45000000-0000-0000-0000-000000000004' and state='pending'),1,'an activated institution still creates pending deliveries');
set local role authenticated;
select pg_temp.rto('');
select lives_ok($$select public.notification_set_activation('1a000000-0000-0000-0000-000000000002',false,'Pause institution')$$,'the institution is paused');
select lives_ok($$select public.notification_set_activation('1a000000-0000-0000-0000-000000000002',true,'Resume institution after review')$$,'and resumed');
reset role;
select pg_temp.rto('1a000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.notification_deliveries where application_id='45000000-0000-0000-0000-000000000004' and state='pending'),0,'the backlog from before the resume is suppressed, not released');
select is((select count(*)::int from public.notification_deliveries where application_id='45000000-0000-0000-0000-000000000004' and state_reason='created_before_activation'),1,'with the reason created_before_activation');
select is((select count(*)::int from public.notification_deliveries where state in ('sending','sent','unknown','delivered','bounced','complained','failed') and state_reason='created_before_activation'),0,'deliveries already sent or in flight are never rewritten');
select pg_temp.rto();
-- Unified agencies: registry grouping, page boundaries, status and duplicate protection.
reset role;
insert into auth.users(id,email,email_confirmed_at) values ('a9000000-0000-0000-0000-000000000001','directory-admin@example.test',now());
insert into public.cms_users(id,name,email,role,status,auth_user_id,must_change_password) values
 ('directory-fixture-admin','Directory administrator','directory-admin@example.test','Admin','Active','a9000000-0000-0000-0000-000000000001',false);
-- The OMARA registry import was retired (20261103054300): the directory is the businesses on the portal, one row each.
insert into public.agencies(id,name,code,status,country) values
 ('a9000000-0000-0000-0000-000000000002','Directory Fixture Alpha','DIR-FIX-ALPHA','Inactive','Australia'),
 ('a9000000-0000-0000-0000-000000000003','Directory Fixture Local','DIR-FIX-LOCAL','Active','Australia');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
set local request.headers='{}'; select pg_temp.rto();
set local request.jwt.claim.sub='a9000000-0000-0000-0000-000000000001';
set local role authenticated;
select is((public.admin_agency_directory('Directory Fixture')->>'total')::int,2,'the directory lists the businesses on the portal (the registry import was retired)');
select is(jsonb_array_length(public.admin_agency_directory('Directory Fixture')->'rows'),2,'one row per business');
select is(public.admin_agency_directory('Directory Fixture')->'rows'->0->>'name','Directory Fixture Alpha','sorted by name');
select is(public.admin_agency_directory('Directory Fixture')->'rows'->0->>'status','Inactive','the status is the business record''s own');
select is(public.admin_agency_directory('Directory Fixture')->'rows'->1->>'status','Active','...for every row');
select is((public.admin_agency_directory('Directory Fixture','Active')->>'total')::int,1,'active filter');
select is((public.admin_agency_directory('Directory Fixture','Inactive')->>'total')::int,1,'inactive filter');
select is(jsonb_array_length(public.admin_agency_directory('Directory Fixture','',1)->'rows'),1,'bounded first page');
select is(public.admin_agency_directory('Directory Fixture','',1,1)->'rows'->0->>'name','Directory Fixture Local','second page has no overlap');
select is(jsonb_array_length(public.admin_agency_directory('Directory Fixture','',25,999999)->'rows'),0,'empty out-of-range page');
select is((public.admin_agency_directory('Directory Fixture Alpha')->>'total')::int,1,'a business is listed once');
select is(public.admin_agency_directory('Directory Fixture Alpha')->'rows'->0->>'source','portal','the row is the portal record');
select is(public.admin_agency_directory('','',1,0,public.agency_directory_key('Directory Fixture Local','Australia'))->'rows'->0->>'name','Directory Fixture Local','exact directory-key selection returns that business');
select is(coalesce(public.admin_agency_directory('Directory Fixture Alpha')->'rows'->0->>'registration_number',''),'','no registration number is invented for a business without one');
-- The directory key still folds case and spacing (a second record with the same name is matched to the first by that key); the unique index
-- on it was retired by 20261104090000 (one business, agent and student chain), where the code and the ABN are the unique facts.
select is(public.agency_directory_key(' DIRECTORY   FIXTURE ALPHA ',' Australia '), public.agency_directory_key('Directory Fixture Alpha','Australia'), 'the directory key folds case and spacing');
select is((select count(*)::int from public.admin_menu_items where id in ('agent_users','agency_directory')),0,'retired admin links hidden');
select is((select coalesce(route,'(group)') || '|' || (select route from public.admin_menu_items where id='agency_businesses') from public.admin_menu_items where id='agencies'),'(group)|/admin/agencies','Master Data is a menu group (20261109153953); Agencies (was Businesses, AGENCY-RENAME 20261218231000) is the direct destination');
set local request.headers='{"x-tenant-domain":"unknown-directory-fixture.invalid"}'; select pg_temp.rto(''); -- the web address chooses the RTO
select throws_ok($$select public.admin_agency_directory()$$,'42501',null,'unknown tenant cannot query the directory');
set local request.headers='{}'; select pg_temp.rto();
set local request.jwt.claim.sub='';
select throws_ok($$select public.admin_agency_directory()$$,'42501',null,'missing identity denied');
reset role;
set local role anon;
select throws_ok($$select public.admin_agency_directory()$$,'42501',null,'anonymous execution denied');
-- Offer letter templates (20261113270000): the registry, letter values, fees and template pictures are for staff only.
select throws_ok($$select public.letter_variable_registry()$$,'42501',null,'anonymous cannot read the letter variable registry');
select throws_ok($$select public.portal_letter_values(gen_random_uuid())$$,'42501',null,'anonymous cannot read letter values');
reset role;
select is(has_table_privilege('authenticated','public.letter_variables','select'),false,'the registry table is read through its function only');
select is(has_table_privilege('authenticated','public.course_fee_setups','select'),false,'fee setups are read through their functions only');
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-0000000000ee';
select is(jsonb_array_length(public.letter_variable_registry()),0,'a signed-in user who is not staff gets no registry');
select throws_ok($$select public.cms_course_fee_save('any-course',null,'{"tuition":"1"}')$$,'42501',null,'a non-admin cannot change fees');
select throws_ok($$insert into storage.objects(bucket_id,name) values ('template-assets','default/'||gen_random_uuid()||'.png')$$,'42501',null,'a non-admin cannot add a template picture');
reset role;
-- ANON-FUNCTION-BLOCK (2026-12-22): internal functions refused to signed-out and signed-in callers; the flows that use them run as the owner.
set local role anon;
select throws_ok($$select public.intake_group_contact('student', gen_random_uuid())$$,'42501',null,'signed out: a student''s or staff member''s contact details is refused');
select throws_ok($$select public.payment_scholarship_json(gen_random_uuid(), true)$$,'42501',null,'signed out: scholarship details is refused');
select throws_ok($$select public.payment_scholarship_rows(gen_random_uuid(), 0, 'x', null)$$,'42501',null,'signed out: a payment plan''s instalments is refused');
select throws_ok($$select public.payment_scholarship_total(gen_random_uuid())$$,'42501',null,'signed out: a plan''s scholarship total is refused');
select throws_ok($$select public.payment_scholarship_credited(gen_random_uuid())$$,'42501',null,'signed out: a plan''s credited total is refused');
select throws_ok($$select public.intake_group_row(null::public.intake_groups)$$,'42501',null,'signed out: an intake group''s last message is refused');
select throws_ok($$select public.intake_group_ensure(gen_random_uuid())$$,'42501',null,'signed out: creating an intake group is refused');
select throws_ok($$select public.support_mail_send()$$,'42501',null,'signed out: starting the support mail sender is refused');
select throws_ok($$select public.session_trainers_json(gen_random_uuid(), gen_random_uuid(), 'X')$$,'42501',null,'signed out: trainer names is refused');
select throws_ok($$select public.course_scope_continuing('X', gen_random_uuid())$$,'42501',null,'signed out: whether a student is enrolled is refused');
select throws_ok($$select public.portal_next_application_reference()$$,'42501',null,'signed out: using up an application reference is refused');
select throws_ok($$select nextval('public.enrollment_application_ref_seq')$$,'42501',null,'signed out: the application reference counter is refused');
reset role;
set local role authenticated;
select throws_ok($$select public.intake_group_contact('student', gen_random_uuid())$$,'42501',null,'signed in: a student''s or staff member''s contact details is refused');
select throws_ok($$select public.payment_scholarship_json(gen_random_uuid(), true)$$,'42501',null,'signed in: scholarship details is refused');
select throws_ok($$select public.payment_scholarship_rows(gen_random_uuid(), 0, 'x', null)$$,'42501',null,'signed in: a payment plan''s instalments is refused');
select throws_ok($$select public.payment_scholarship_total(gen_random_uuid())$$,'42501',null,'signed in: a plan''s scholarship total is refused');
select throws_ok($$select public.payment_scholarship_credited(gen_random_uuid())$$,'42501',null,'signed in: a plan''s credited total is refused');
select throws_ok($$select public.intake_group_row(null::public.intake_groups)$$,'42501',null,'signed in: an intake group''s last message is refused');
select throws_ok($$select public.intake_group_ensure(gen_random_uuid())$$,'42501',null,'signed in: creating an intake group is refused');
select throws_ok($$select public.support_mail_send()$$,'42501',null,'signed in: starting the support mail sender is refused');
select throws_ok($$select public.session_trainers_json(gen_random_uuid(), gen_random_uuid(), 'X')$$,'42501',null,'signed in: trainer names is refused');
select throws_ok($$select public.course_scope_continuing('X', gen_random_uuid())$$,'42501',null,'signed in: whether a student is enrolled is refused');
select throws_ok($$select public.portal_next_application_reference()$$,'42501',null,'signed in: using up an application reference is refused');
select throws_ok($$select nextval('public.enrollment_application_ref_seq')$$,'42501',null,'signed in: the application reference counter is refused');
reset role;
-- ANON-FUNCTION-GUARD (owner 2026-12-22: "Add a test that fails if a new database function can be called without signing in, unless it is on
-- an approved list"): every database function a signed-out caller (anon) can run must be on this list (the hosted list of 2026-12-22).
-- A new function is closed with "revoke all on function ... from public, anon, authenticated;" (and granted to who needs it), or, when a
-- public page, link, payment page, survey, sign-up or webhook really needs it without signing in, added here in the same commit with the reason.
-- Trigger functions are left out (the API cannot call them); so are extension functions and Supabase's own schemas.
select is(
  array(
    select n.nspname || '.' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')'
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname not in ('pg_catalog','information_schema','pg_toast','extensions','graphql','graphql_public','pgbouncer','realtime','storage','vault','cron','net','supabase_functions','supabase_migrations','auth','pgsodium','pgsodium_masks','_realtime','_analytics','pgtle','tiger','topology')
       and n.nspname not like 'pg_temp%' and p.prokind = 'f' and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
       and has_function_privilege('anon', p.oid, 'execute') and has_schema_privilege('anon', n.oid, 'usage')
    except
    select a from (values
    ('public.abn_checksum_ok(text)'),
    ('public.admin_search_words(text)'),
    ('public.admissions_field_optional(text)'),
    ('public.admissions_verification_requires(text)'),
    ('public.agency_onboarding_answer_key(text)'),
    ('public.agency_onboarding_clean(text, integer)'),
    ('public.agency_onboarding_domain(text)'),
    ('public.agent_phone_key(text)'),
    ('public.agent_referee_emails_distinct()'),
    ('public.application_course_key(text)'),
    ('public.application_document_carry_category(text)'),
    ('public.application_document_expiry(jsonb)'),
    ('public.application_field(text)'),
    ('public.application_only_values(jsonb)'),
    ('public.application_status_workflow()'),
    ('public.avetmiss_application_problem(jsonb)'),
    ('public.avetmiss_code(text, text)'),
    ('public.avetmiss_code_search(text, text, integer)'),
    ('public.avetmiss_details_invalid(jsonb)'),
    ('public.avetmiss_field_errors(jsonb)'),
    ('public.avetmiss_is_code(text, text)'),
    ('public.avetmiss_location_id_suggest(text, text, uuid)'),
    ('public.avetmiss_split_street(text, text)'),
    ('public.axcelerate_array(jsonb, text[])'),
    ('public.axcelerate_attendance_status(text)'),
    ('public.axcelerate_batch_code(text)'),
    ('public.axcelerate_cents(text)'),
    ('public.axcelerate_fee_type(text, text)'),
    ('public.backup_rule_on(jsonb)'),
    ('public.batch_pick(text, uuid)'),
    ('public.booking_cancel(text, uuid, text)'),
    ('public.booking_confirm(text)'),
    ('public.booking_create(text, text, timestamp with time zone, text, text, text, text, text)'),
    ('public.booking_initial_hours()'),
    ('public.booking_manage(text)'),
    ('public.booking_new_type_defaults()'),
    ('public.booking_public_host(text)'),
    ('public.booking_reminder_when()'),
    ('public.booking_reschedule(timestamp with time zone, text, uuid)'),
    ('public.booking_slots(text, text, date, integer, text)'),
    ('public.business_rule_values(text[])'),
    ('public.certificate_check_file(text)'),
    ('public.certificate_verify(text, text, text)'),
    ('public.cms_course_fee_save(text, uuid, jsonb)'),
    ('public.cms_course_fees(text)'),
    ('public.cms_is_admin()'),
    ('public.cms_is_staff()'),
    ('public.cms_public_revision()'),
    ('public.cms_website_public()'), -- WEBSITE-CMS-1: the published theme, wording and page sections of the public website
    ('public.cms_public_snapshot()'),
    ('public.course_batch_choices(text, text, date)'),
    ('public.course_enrolment_open(text, text)'),
    ('public.course_enrolment_today()'),
    ('public.course_fee_item_gst_cents(bigint, text)'),
    ('public.course_fee_item_total_cents(bigint, text)'),
    ('public.course_fee_type_rank(text)'),
    ('public.course_join_options(text)'),
    ('public.course_label(text, text, text)'),
    ('public.course_name_variant(text, text, text)'),
    ('public.course_prereq_gap_report(text, text, date, integer)'),
    ('public.course_prereq_options(text)'),
    ('public.course_prereq_source_get(text)'),
    ('public.course_prereq_source_set(text, text, text)'),
    ('public.course_scope_lapsed(date, boolean)'),
    ('public.course_trainers_can()'),
    ('public.course_variant_suffix(text, text)'),
    ('public.course_week_end(text, date, integer)'),
    ('public.course_week_start(text, date)'),
    ('public.course_weekly_hours(text, text)'),
    ('public.document_backup_configure(jsonb, text)'),
    ('public.document_backup_group(text)'),
    ('public.document_backup_is_video(text)'),
    ('public.document_backup_map(timestamp with time zone, integer)'),
    ('public.document_backup_overview()'),
    ('public.document_backup_request_run()'),
    ('public.document_backup_safe(text)'),
    ('public.document_may_fill(text, text)'),
    ('public.edge_function_error_report(text, integer, text)'),
    ('public.email_brand_document(jsonb, text, text, text)'),
    ('public.email_brand_footer(jsonb)'),
    ('public.email_brand_header(jsonb)'),
    ('public.finance_dollars(numeric)'),
    ('public.finance_mel_day(timestamp with time zone)'),
    ('public.finance_role_label(text)'),
    ('public.identity_norm(text, text)'),
    ('public.institution_tz()'),
    ('public.intake_auto_name(text, date, date)'),
    ('public.intake_batch_label(text, text, text)'),
    ('public.intake_group_address_norm(text, text)'),
    ('public.intake_group_can_manage()'),
    ('public.is_name_field(text)'),
    ('public.is_student_field(text)'),
    ('public.jobs_open(uuid)'),
    ('public.letter_format_abn(text)'),
    ('public.letter_format_date(text, text)'),
    ('public.letter_format_money(numeric)'),
    ('public.letter_format_name(text)'),
    ('public.letter_institute_value(text, text)'),
    ('public.letter_norm(text)'),
    ('public.letter_number_words(integer)'),
    ('public.letter_other_fee_amount(bigint)'),
    ('public.letter_standard_footer(text, text)'),
    ('public.letter_standard_header()'),
    ('public.letter_template_keys(text)'),
    ('public.letter_template_set_active(uuid, boolean)'),
    ('public.letter_templates()'),
    ('public.letter_test_applications(text)'),
    ('public.letter_test_values(uuid)'),
    ('public.lms_attendance(text, uuid, uuid, date, jsonb, text)'),
    ('public.lms_attendance_counts_as(text)'),
    ('public.lms_hours_share(text)'),
    ('public.lms_number_format_ok(text)'),
    ('public.lms_working_isodows()'),
    ('public.main_site_host()'),
    ('public.offer_letter_default_layout(integer)'),
    ('public.offer_letter_portal_note(text)'),
    ('public.offer_letter_terms()'),
    ('public.offer_money_label(integer, text)'),
    ('public.payment_change_type_label(text)'),
    ('public.payment_day(date)'),
    ('public.payment_freq_date(date, text, integer, integer)'),
    ('public.payment_late_fee_cents(text)'),
    ('public.payment_money(bigint)'),
    ('public.payment_month_add(date, integer, integer)'),
    ('public.payment_months_between(date, date)'),
    ('public.payment_notice_text(text, jsonb)'),
    ('public.payment_scholarship_schedule_text(jsonb)'),
    ('public.payment_scholarship_type_label(text)'),
    ('public.payment_split_amounts(bigint, bigint, text)'),
    ('public.payment_template_def(payment_plan_templates)'),
    ('public.placement_plan(uuid, uuid, date, date, uuid, uuid)'),
    ('public.portal_agency_id()'),
    ('public.portal_application_reminder(uuid, text)'),
    ('public.portal_assign_agent(uuid, uuid)'),
    ('public.portal_can_access_application(uuid)'),
    ('public.portal_condition_met(jsonb, jsonb)'),
    ('public.portal_identity()'),
    ('public.portal_is_agency_admin()'),
    ('public.portal_is_agency_member()'),
    ('public.portal_is_agent()'),
    ('public.portal_is_slit_admin()'),
    ('public.portal_letter_save_to_source(uuid, text, text)'),
    ('public.portal_letter_values(uuid)'),
    ('public.portal_offer_accept(uuid)'),
    ('public.portal_offer_letter_content(uuid)'),
    ('public.portal_offer_letter_current(uuid)'),
    ('public.portal_offer_letter_issue(uuid, text, text, text, uuid, text, text)'),
    ('public.portal_offer_letter_list(uuid)'),
    ('public.portal_offer_letter_recipient(uuid)'),
    ('public.portal_offer_letter_resend(uuid, text)'),
    ('public.portal_path_app_id(text)'),
    ('public.portal_profile_id()'),
    ('public.portal_qualifications(uuid)'),
    ('public.portal_required_schema()'),
    ('public.portal_set_application_status(uuid, text, text)'),
    ('public.portal_status_label(text)'),
    ('public.prereq_side_for(text, text)'),
    ('public.prereq_week_hours(text, text)'),
    ('public.public_course_facts(text, uuid)'),
    ('public.qi_survey_get(text)'),
    ('public.qi_survey_submit(text, jsonb)'),
    ('public.qualification_actor_name()'),
    ('public.qualification_can_change()'),
    ('public.qualification_consistency()'),
    ('public.qualification_document_add(uuid, text, text, text, text, text, boolean)'),
    ('public.qualification_document_store_copy(uuid, text)'),
    ('public.qualification_get(uuid)'),
    ('public.qualification_label(text)'),
    ('public.qualification_list(text[], text, uuid, uuid)'),
    ('public.qualification_move_allowed(text, text)'),
    ('public.qualification_moves(text)'),
    ('public.qualification_set_status(uuid, text, text, text, date, date, uuid)'),
    ('public.qualification_task_close(uuid, text, text)'),
    ('public.qualification_tasks_open()'),
    ('public.resource_links_since()'),
    ('public.rto_batch_unit_trainer(uuid, uuid, uuid)'),
    ('public.rto_batch_unit_trainers_get(uuid)'),
    ('public.rto_next_working_day(date)'),
    ('public.rto_slot(time without time zone)'),
    ('public.rule_bool(text, boolean)'),
    ('public.rule_int(text, integer)'),
    ('public.rule_json(text, jsonb)'),
    ('public.rule_num(text, numeric)'),
    ('public.rule_text(text, text)'),
    ('public.rule_value(text, jsonb)'),
    ('public.session_hours(time without time zone, time without time zone)'),
    ('public.social_enquiry_page(text)'), -- SOCIAL: what the public enquiry page shows (title and open courses); closed while the module is off
    ('public.friend_page(text)'), -- BRING-A-FRIEND: the first name and open courses on a student's invite page; closed while the switch is off
    ('public.social_link_open(text)'), -- SOCIAL: a tapped link in a post; answers only the post's own https address while the module is on
    ('public.social_tip_open(text)'), -- SOCIAL: a trainer reads the one car tip of their own link; nothing while the module is off
    ('public.social_tip_answer(text, boolean, text)'), -- SOCIAL: that trainer answers right or needs a change, once
    ('public.social_stop(text)'), -- SOCIAL: the stop link in every message to a lead; a 32 letter private code, and always the same answer
    ('public.staff_mfa_needed()'),
    ('public.staff_mfa_ok()'),
    ('public.staff_mfa_overview()'),
    ('public.staff_mfa_status()'),
    ('public.staff_mfa_uid()'),
    ('public.student_absence_reasons()'),
    ('public.student_document_category(text)'),
    ('public.student_identity_keys()'),
    ('public.student_phone_key(text)'),
    ('public.student_start_options(text, text, uuid, uuid, uuid)'),
    ('public.compliance_policy_links()'), -- COMPLIANCE-MODULE: the website's policy links (current approved versions only)
    ('public.compliance_policy_public(text)'), -- COMPLIANCE-MODULE: the public policy page (/policies/<name>, current approved version only)
    ('public.student_letter_check(text)'), -- STUDENT-LETTERS: the public letter check (an unguessable code; valid, type, date issued, name only)
    ('public.student_values(jsonb)'),
    ('public.support_category_label(text)'),
    ('public.support_html(text)'),
    ('public.support_site_origin()'),
    ('public.support_status_label(text)'),
    ('public.tenant_current()'),
    ('public.tenant_request_domain()'),
    ('public.tenant_resolve(text)'),
    ('public.tenant_roles_permission(text[])'),
    ('public.tenant_scope(uuid)'),
    ('public.tenant_scope_write(uuid)'),
    ('public.tenant_website_context()'),
    ('public.unit_enrolment_from_skyline_allowed(uuid)'),
    ('public.usi_call_values(jsonb)'),
    ('public.usi_limits()'),
    ('public.usi_mask(text)'),
    ('public.usi_person_hash(jsonb)'),
    ('public.week_monday(date)'),
    ('public.week_monday_on_or_after(date)'),
    ('public.week_sunday_on_or_after(date)'),
    -- MULTI-TENANT (owner, 2026-12-31, DECISIONS 45): each with its reason; here, holiday_shown, may_edit_shared, new_owner, official_on and own_folders lost it.
    ('public.rto_by_address(text)'), -- the desktop app's first start: name, address and logo of an active RTO whose address is confirmed
    ('public.rto_profile()'), -- the website's own name, logo, colours and contact details, for the RTO of the page's address only
    ('tenancy.ctx()'), -- the ownership rules of the public pages ask it which RTO the web address belongs to; answers an RTO number only
    ('tenancy.pre_request()'), -- runs at the start of every request, signed in or not; answers nothing
    ('tenancy.request_host()'), -- reads the caller's own web address; used by pre_request and tenant_request_domain
    ('tenancy.module_blocks(text)'), -- pre_request asks it whether a switched-off module was called
    ('tenancy.file_here(text, text)'), -- the rules on public pictures ask it whether the file belongs to this RTO; yes or no
    ('tenancy.file_new(text, text)'), -- the same rules, for a file being added (the public forms' uploads); yes or no
    ('tenancy.file_owner(text, text)'), -- the same rules; answers an RTO number only
    ('tenancy.words(text)'), -- puts the RTO's own name in public wording (portal_required_schema)
    ('tenancy.zone()') -- the RTO's own day (course_enrolment_today, finance_mel_day)
    ) approved(a)
    order by 1),
  '{}'::text[],
  'no database function can be called without signing in unless it is on the approved list');
-- SIGNED-IN-UNKNOWN-CALLER (owner 2026-12-22): each of the 13 functions refuses another student, another agency (incl. an agency
-- admin whose agency is not active yet), another staff member and a wrong ID; the owner still gets their own record.
reset role;
create function pg_temp.siu_as(p uuid) returns void language plpgsql as $$
begin perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claim.sub', p::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true); end $$;
create function pg_temp.siu_pg() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '', true); end $$;
-- refused = raises, or returns nothing (null / empty)
create function pg_temp.siu_denied(p_sql text) returns boolean language plpgsql as $$
declare v text; begin execute p_sql into v; return v is null or v in ('[]', 'null', '{}'); exception when others then return true; end $$;
grant execute on function pg_temp.siu_denied(text) to authenticated;

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a1c00000-0000-4000-8000-000000000001', 'siu.student.a@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a1c00000-0000-4000-8000-000000000002', 'siu.student.b@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a1c00000-0000-4000-8000-000000000003', 'siu.admin.x@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a1c00000-0000-4000-8000-000000000004', 'siu.admin.y@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a1c00000-0000-4000-8000-000000000005', 'siu.admin.z@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a1c00000-0000-4000-8000-000000000006', 'siu.editor@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a1c00000-0000-4000-8000-000000000007', 'siu.employee@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a1c00000-0000-4000-8000-000000000008', 'siu.leave.owner@example.test', now(), '{}', 'authenticated', 'authenticated');
set local session_replication_role = replica;
insert into public.agencies(id, name, code, status) values
 ('a1c10000-0000-4000-8000-00000000000a', 'SIU Agency X', 'SIU-X', 'Active'),
 ('a1c10000-0000-4000-8000-00000000000b', 'SIU Agency Y', 'SIU-Y', 'Active'),
 ('a1c10000-0000-4000-8000-00000000000c', 'SIU Agency Z', 'SIU-Z', 'Onboarding');
insert into public.business_documents(business_id, kind, file_name, storage_path) values
 ('a1c10000-0000-4000-8000-00000000000a', 'agent_agreement', 'a.pdf', 'fixtures/siu/x.pdf'),
 ('a1c10000-0000-4000-8000-00000000000b', 'agent_agreement', 'a.pdf', 'fixtures/siu/y.pdf');
insert into public.enrollment_students(id, agency_id, full_name, email, status) values
 ('a1c20000-0000-4000-8000-000000000001', 'a1c10000-0000-4000-8000-00000000000a', 'Zz Siu A', 'siu.student.a@example.test', 'Active'),
 ('a1c20000-0000-4000-8000-000000000002', 'a1c10000-0000-4000-8000-00000000000a', 'Zz Siu B', 'siu.student.b@example.test', 'Active');
insert into public.portal_profiles(id, auth_user_id, full_name, email, status) values
 ('a1c30000-0000-4000-8000-000000000001', 'a1c00000-0000-4000-8000-000000000001', 'Zz Siu A', 'siu.student.a@example.test', 'Active'),
 ('a1c30000-0000-4000-8000-000000000002', 'a1c00000-0000-4000-8000-000000000002', 'Zz Siu B', 'siu.student.b@example.test', 'Active'),
 ('a1c30000-0000-4000-8000-000000000003', 'a1c00000-0000-4000-8000-000000000003', 'SIU Admin X', 'siu.admin.x@example.test', 'Active'),
 ('a1c30000-0000-4000-8000-000000000004', 'a1c00000-0000-4000-8000-000000000004', 'SIU Admin Y', 'siu.admin.y@example.test', 'Active'),
 ('a1c30000-0000-4000-8000-000000000005', 'a1c00000-0000-4000-8000-000000000005', 'SIU Admin Z', 'siu.admin.z@example.test', 'Active');
insert into public.agency_memberships(user_id, agency_id, role, student_id, status) values
 ('a1c30000-0000-4000-8000-000000000001', 'a1c10000-0000-4000-8000-00000000000a', 'student', 'a1c20000-0000-4000-8000-000000000001', 'Active'),
 ('a1c30000-0000-4000-8000-000000000002', 'a1c10000-0000-4000-8000-00000000000a', 'student', 'a1c20000-0000-4000-8000-000000000002', 'Active'),
 ('a1c30000-0000-4000-8000-000000000003', 'a1c10000-0000-4000-8000-00000000000a', 'agency_admin', null, 'Active'),
 ('a1c30000-0000-4000-8000-000000000004', 'a1c10000-0000-4000-8000-00000000000b', 'agency_admin', null, 'Active'),
 ('a1c30000-0000-4000-8000-000000000005', 'a1c10000-0000-4000-8000-00000000000c', 'agency_admin', null, 'Active');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('siu-editor', 'SIU Editor', 'siu.editor@example.test', 'Editor', 'Active', 'a1c00000-0000-4000-8000-000000000006', false, false);
insert into hr.staff_profiles(id, auth_user_id, email, status) values
 ('a1c40000-0000-4000-8000-000000000007', 'a1c00000-0000-4000-8000-000000000007', 'siu.employee@example.test', 'active'),
 ('a1c40000-0000-4000-8000-000000000008', 'a1c00000-0000-4000-8000-000000000008', 'siu.leave.owner@example.test', 'active');
insert into hr.leave_types(id, code, name, accrual_method) values ('a1c50000-0000-4000-8000-000000000001', 'siu_leave', 'SIU leave', 'none');
insert into hr.leave_requests(id, profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, created_by, status) values
 ('a1c50000-0000-4000-8000-000000000002', 'a1c40000-0000-4000-8000-000000000008', 'a1c50000-0000-4000-8000-000000000001', current_date + 30, current_date + 30, 'hours', 4, 4, 'a1c00000-0000-4000-8000-000000000008', 'pending');
insert into hr.public_holidays(id, name, holiday_date) values ('a1c50000-0000-4000-8000-000000000003', 'SIU optional day', current_date + 40);
insert into hr.optional_holiday_requests(id, profile_id, holiday_id, created_by, status) values
 ('a1c50000-0000-4000-8000-000000000004', 'a1c40000-0000-4000-8000-000000000008', 'a1c50000-0000-4000-8000-000000000003', 'a1c00000-0000-4000-8000-000000000008', 'pending');
insert into public.cms_courses(id, slug, code, name, status) values ('siu-course', 'siu-course', 'SIU', 'SIU course', 'Draft') on conflict (id) do nothing;
insert into public.course_completions(id, enrolment_id, student_id, course_id, kind, certificate_no, student_name) values
 ('a1c60000-0000-4000-8000-000000000001', gen_random_uuid(), 'a1c20000-0000-4000-8000-000000000001', 'siu-course', 'certificate', 'ZZ-SIU-1', 'Zz Siu A');
insert into public.asm_attempts(id, assignment_id, version_id, student_id) values
 ('a1c60000-0000-4000-8000-000000000002', gen_random_uuid(), gen_random_uuid(), 'a1c20000-0000-4000-8000-000000000001');
insert into public.intake_enrolments(id, intake_id, student_id, course_id) values
 ('a1c60000-0000-4000-8000-000000000003', gen_random_uuid(), 'a1c20000-0000-4000-8000-000000000001', 'siu-course');
insert into public.agency_branches(id, agency_id, name) values ('a1c70000-0000-4000-8000-000000000001', 'a1c10000-0000-4000-8000-00000000000a', 'SIU X branch');
insert into public.agents(id, business_id, full_name, email, status, profile_id) values ('a1c70000-0000-4000-8000-000000000002', 'a1c10000-0000-4000-8000-00000000000a', 'SIU Agent X', 'siu.agent.x@example.test', 'Active', 'a1c30000-0000-4000-8000-000000000003');
insert into public.enrollment_applications(id, agency_id, student_id, status) values
 ('a1c70000-0000-4000-8000-000000000003', 'a1c10000-0000-4000-8000-00000000000a', 'a1c20000-0000-4000-8000-000000000001', 'draft');
insert into public.acm_announcements(id, title, body, audience) values ('a1c70000-0000-4000-8000-000000000004', 'SIU agency admins', 'For agency admins only.', 'agency_admin');
set local session_replication_role = origin;

-- HR leave: another student, another agency, another staff member, a wrong ID
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000002');
select ok(pg_temp.siu_denied($$ select public.hr_leave_cancel('a1c50000-0000-4000-8000-000000000002') $$), 'SIGNED-IN-UNKNOWN-CALLER: a student cannot cancel a staff member''s leave');
select ok(pg_temp.siu_denied($$ select public.hr_optional_holiday_cancel('a1c50000-0000-4000-8000-000000000004') $$), 'SIGNED-IN-UNKNOWN-CALLER: a student cannot cancel a staff member''s optional holiday');
select ok(pg_temp.siu_denied($$ select public.hr_leave_balances('a1c40000-0000-4000-8000-000000000008') $$), 'SIGNED-IN-UNKNOWN-CALLER: a student cannot read a staff member''s leave balances');
select ok(pg_temp.siu_denied($$ select public.hr_leave_evidence_set('a1c50000-0000-4000-8000-000000000002', null) $$), 'SIGNED-IN-UNKNOWN-CALLER: a student cannot change a staff member''s leave evidence');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000004');
select ok(pg_temp.siu_denied($$ select public.hr_leave_cancel('a1c50000-0000-4000-8000-000000000002') $$), 'SIGNED-IN-UNKNOWN-CALLER: an agency admin cannot cancel a staff member''s leave');
select ok(pg_temp.siu_denied($$ select public.hr_optional_holiday_cancel('a1c50000-0000-4000-8000-000000000004') $$), 'SIGNED-IN-UNKNOWN-CALLER: an agency admin cannot cancel a staff member''s optional holiday');
select ok(pg_temp.siu_denied($$ select public.hr_leave_balances('a1c40000-0000-4000-8000-000000000008') $$), 'SIGNED-IN-UNKNOWN-CALLER: an agency admin cannot read a staff member''s leave balances');
select ok(pg_temp.siu_denied($$ select public.hr_leave_evidence_set('a1c50000-0000-4000-8000-000000000002', null) $$), 'SIGNED-IN-UNKNOWN-CALLER: an agency admin cannot change a staff member''s leave evidence');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000007');
select ok(pg_temp.siu_denied($$ select public.hr_leave_cancel('a1c50000-0000-4000-8000-000000000002') $$), 'SIGNED-IN-UNKNOWN-CALLER: another staff member cannot cancel someone''s leave');
select ok(pg_temp.siu_denied($$ select public.hr_optional_holiday_cancel('a1c50000-0000-4000-8000-000000000004') $$), 'SIGNED-IN-UNKNOWN-CALLER: another staff member cannot cancel someone''s optional holiday');
select ok(pg_temp.siu_denied($$ select public.hr_leave_balances('a1c40000-0000-4000-8000-000000000008') $$), 'SIGNED-IN-UNKNOWN-CALLER: another staff member cannot read someone''s leave balances');
select ok(pg_temp.siu_denied($$ select public.hr_leave_cancel(gen_random_uuid()) $$), 'SIGNED-IN-UNKNOWN-CALLER: a wrong leave ID is refused');
select pg_temp.siu_pg();
select is((select status from hr.leave_requests where id = 'a1c50000-0000-4000-8000-000000000002'), 'pending', 'SIGNED-IN-UNKNOWN-CALLER: the leave is still pending after the refused calls');
select is((select status from hr.optional_holiday_requests where id = 'a1c50000-0000-4000-8000-000000000004'), 'pending', 'SIGNED-IN-UNKNOWN-CALLER: the optional holiday is still pending after the refused calls');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000008');
select ok(not pg_temp.siu_denied($$ select public.hr_leave_balances('a1c40000-0000-4000-8000-000000000008') $$), 'SIGNED-IN-UNKNOWN-CALLER: the staff member still reads their own leave balances');

-- student signatures, certificates, study plan
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000002');
select ok(pg_temp.siu_denied($$ select public.asm_signatures('a1c60000-0000-4000-8000-000000000002') $$), 'SIGNED-IN-UNKNOWN-CALLER: another student cannot read a student''s signatures');
select ok(pg_temp.siu_denied($$ select public.course_completion_get('a1c60000-0000-4000-8000-000000000001') $$), 'SIGNED-IN-UNKNOWN-CALLER: another student cannot read a certificate');
select ok(pg_temp.siu_denied($$ select public.course_completion_verify_code('a1c60000-0000-4000-8000-000000000001') $$), 'SIGNED-IN-UNKNOWN-CALLER: another student cannot read a certificate code');
select ok(pg_temp.siu_denied($$ select public.student_timeline('a1c60000-0000-4000-8000-000000000003') $$), 'SIGNED-IN-UNKNOWN-CALLER: another student cannot read a study plan');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000004');
select ok(pg_temp.siu_denied($$ select public.asm_signatures('a1c60000-0000-4000-8000-000000000002') $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot read a student''s signatures');
select ok(pg_temp.siu_denied($$ select public.course_completion_get('a1c60000-0000-4000-8000-000000000001') $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot read a certificate');
select ok(pg_temp.siu_denied($$ select public.course_completion_verify_code('a1c60000-0000-4000-8000-000000000001') $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot read a certificate code');
select ok(pg_temp.siu_denied($$ select public.student_timeline('a1c60000-0000-4000-8000-000000000003') $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot read a study plan');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000006');
select ok(pg_temp.siu_denied($$ select public.asm_signatures('a1c60000-0000-4000-8000-000000000002') $$), 'SIGNED-IN-UNKNOWN-CALLER: a staff member who is not the trainer or an Admin cannot read a student''s signatures');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000001');
select ok(pg_temp.siu_denied($$ select public.course_completion_get(gen_random_uuid()) $$), 'SIGNED-IN-UNKNOWN-CALLER: a wrong certificate ID is refused');
select ok(pg_temp.siu_denied($$ select public.asm_signatures(gen_random_uuid()) $$), 'SIGNED-IN-UNKNOWN-CALLER: a wrong attempt ID is refused');
select ok(not pg_temp.siu_denied($$ select public.course_completion_get('a1c60000-0000-4000-8000-000000000001') $$), 'SIGNED-IN-UNKNOWN-CALLER: the student still reads their own certificate');
select lives_ok($$ select public.asm_signatures('a1c60000-0000-4000-8000-000000000002') $$, 'SIGNED-IN-UNKNOWN-CALLER: the student still reads their own signatures');

-- agency branches and agents: an agency admin of another agency, of an agency not active yet, a student
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000005');
select ok(pg_temp.siu_denied($$ select public.agency_branch_save('a1c70000-0000-4000-8000-000000000001', null, '{"name": "taken over"}'::jsonb) $$), 'SIGNED-IN-UNKNOWN-CALLER: an admin of an agency not active yet cannot edit another agency''s branch');
select ok(pg_temp.siu_denied($$ select public.agency_branch_save(null, 'a1c10000-0000-4000-8000-00000000000a', '{"name": "new branch"}'::jsonb) $$), 'SIGNED-IN-UNKNOWN-CALLER: an admin of an agency not active yet cannot add a branch to another agency');
select ok(pg_temp.siu_denied($$ select public.agent_branch_set('a1c70000-0000-4000-8000-000000000002', 'a1c70000-0000-4000-8000-000000000001') $$), 'SIGNED-IN-UNKNOWN-CALLER: an admin of an agency not active yet cannot move another agency''s consultant');
select ok(pg_temp.siu_denied($$ select public.agent_branch_admin_set('a1c70000-0000-4000-8000-000000000002', true) $$), 'SIGNED-IN-UNKNOWN-CALLER: an admin of an agency not active yet cannot appoint another agency''s Branch Admin');
select ok(pg_temp.siu_denied($$ select public.agent_picker_options('a1c10000-0000-4000-8000-00000000000a') $$), 'SIGNED-IN-UNKNOWN-CALLER: an admin of an agency not active yet cannot list another agency''s consultants');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000004');
select ok(pg_temp.siu_denied($$ select public.agency_branch_save('a1c70000-0000-4000-8000-000000000001', null, '{"name": "taken over"}'::jsonb) $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot edit a branch');
select ok(pg_temp.siu_denied($$ select public.agent_branch_admin_set('a1c70000-0000-4000-8000-000000000002', true) $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot appoint a Branch Admin');
select ok(pg_temp.siu_denied($$ select public.agent_picker_options('a1c10000-0000-4000-8000-00000000000a') $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot list the consultants');
select ok(pg_temp.siu_denied($$ select public.identity_lock_state('a1c20000-0000-4000-8000-000000000001', 'a1c70000-0000-4000-8000-000000000003') $$), 'SIGNED-IN-UNKNOWN-CALLER: another agency cannot ask whether a student''s identity is locked');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000002');
select ok(pg_temp.siu_denied($$ select public.identity_lock_state('a1c20000-0000-4000-8000-000000000001', 'a1c70000-0000-4000-8000-000000000003') $$), 'SIGNED-IN-UNKNOWN-CALLER: another student cannot ask whether a student''s identity is locked');
select ok(pg_temp.siu_denied($$ select public.acm_announcement_ack('a1c70000-0000-4000-8000-000000000004') $$), 'SIGNED-IN-UNKNOWN-CALLER: a student cannot acknowledge an announcement meant for agency admins');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000006');
select ok(pg_temp.siu_denied($$ select public.acm_announcement_ack('a1c70000-0000-4000-8000-000000000004') $$), 'SIGNED-IN-UNKNOWN-CALLER: a staff member cannot acknowledge an announcement meant for agency admins');
select ok(pg_temp.siu_denied($$ select public.agent_branch_set(gen_random_uuid(), 'a1c70000-0000-4000-8000-000000000001') $$), 'SIGNED-IN-UNKNOWN-CALLER: a wrong consultant ID is refused');
select pg_temp.siu_pg();
select is((select name || '|' || (select count(*) from public.agency_branches where agency_id = 'a1c10000-0000-4000-8000-00000000000a')::text from public.agency_branches where id = 'a1c70000-0000-4000-8000-000000000001'), 'SIU X branch|1', 'SIGNED-IN-UNKNOWN-CALLER: the branch is unchanged and no branch was added');
select is((select coalesce(branch_admin, false)::text || '|' || coalesce(branch_id::text, '-') from public.agents where id = 'a1c70000-0000-4000-8000-000000000002'), 'false|-', 'SIGNED-IN-UNKNOWN-CALLER: the consultant was not moved or made Branch Admin');
select is((select count(*)::int from public.acm_announcement_acks where announcement_id = 'a1c70000-0000-4000-8000-000000000004'), 0, 'SIGNED-IN-UNKNOWN-CALLER: no acknowledgement was recorded');
select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000003');
select ok(not pg_temp.siu_denied($$ select public.agent_picker_options('a1c10000-0000-4000-8000-00000000000a') $$), 'SIGNED-IN-UNKNOWN-CALLER: the agency''s own admin still lists its consultants');
select pg_temp.siu_pg();
select is((select count(*)::int from unnest(array['public.batch_is_soft(uuid)', 'public.class_session_soft_x(uuid, uuid, text, date)', 'public.course_break_day(text, date)', 'public.course_fee_gst_cents(text, uuid)', 'public.course_fee_total_cents(text, uuid)', 'public.course_join_options_intake(text)', 'public.course_master_locked(text)', 'public.course_master_plan_end(text)', 'public.course_master_starts(uuid)', 'public.course_prereq_source_needed(text)', 'public.course_prereq_source_ready(text)', 'public.course_prereq_voe_available(text)', 'public.course_prereq_voe_source(text)', 'public.course_scope_ended(text)', 'public.course_scope_message(text)', 'public.email_brand(uuid)', 'public.intake_group_can_send(uuid)', 'public.intake_group_nickname(uuid)', 'public.intake_group_title(uuid)', 'public.intake_is_soft(uuid)', 'public.room_free_x(uuid, date, time without time zone, time without time zone)', 'public.tenant_role_permission(uuid, text, text)', 'public.unit_block_has_students(uuid)']::text[]) f
  where has_function_privilege('authenticated', f::regprocedure, 'execute') or has_function_privilege('anon', f::regprocedure, 'execute')), 0,
  'ANON-FUNCTION-CLOSE-23: the 23 internal functions are closed to signed-out and signed-in callers');
-- PUBLIC-FUNCTION-HARDENING (owner 2026-12-22, "The 6 weaker functions, approved as proposed"): certificate check by number answers
-- only valid / revoked; guest bookings need the human check (booking-guest) and the emailed confirmation; booking links expire; a used
-- invitation link shows no email and only the function opens it; survey links are fingerprints that close with the survey; the error
-- report counts a signed-out reporter by the address Cloudflare saw.
reset role;
insert into auth.users(id,email) values ('9f500000-0000-4000-8000-000000000001','zz-hard-host@blackhole.postmarkapp.com');
set local session_replication_role = replica;
insert into public.cms_courses(id, slug, code, name, status) values ('zz-hard-course', 'zz-hard-course', 'ZZ002', 'Zz hard course', 'Draft');
insert into public.course_completions (enrolment_id, student_id, course_id, kind, certificate_no, student_name, course_code, course_name, units, issued_at)
values (gen_random_uuid(), gen_random_uuid(), 'zz-hard-course', 'certificate', 'ZZHARD-1', 'Zz Hard Person', 'ZZ002', 'Zz hard course', '[]', now());
insert into public.booking_hosts (user_id, handle, display_name, email, timezone) values ('9f500000-0000-4000-8000-000000000001', 'zz-hard-host', 'Zz Hard Host', 'zz-hard-host@blackhole.postmarkapp.com', 'UTC');
set local session_replication_role = origin;
insert into public.booking_availability (user_id, weekday, start_time, end_time) select '9f500000-0000-4000-8000-000000000001', d, '00:00', '23:30' from generate_series(0, 6) d;
insert into public.booking_types (id, user_id, slug, name, duration_min, location_kind, min_notice_hours, max_days_ahead)
values ('9f500000-0000-4000-8000-000000000002', '9f500000-0000-4000-8000-000000000001', 'chat', 'Zz chat', 30, 'phone', 0, 30);
create temp table pfh_slot on commit drop as select s from public.booking_free_slots((select t from public.booking_types t where t.id = '9f500000-0000-4000-8000-000000000002'),
  (select h from public.booking_hosts h where h.user_id = '9f500000-0000-4000-8000-000000000001'), current_date + 2, current_date + 2) s order by s limit 1;
grant select on pfh_slot to public;
create temp table pfh_res (k text primary key, v jsonb) on commit drop;
grant all on pfh_res to public;

set local role anon;
select is(public.certificate_verify(p_number := 'ZZHARD-1', p_family_name := 'person')->>'status', 'valid', 'PUBLIC-FUNCTION-HARDENING: a certificate number with the family name answers valid');
select ok(not (public.certificate_verify(p_number := 'ZZHARD-1', p_family_name := 'person') ?| array['holder', 'courseName', 'courseCode', 'verifyCode', 'issuedAt']),
  'PUBLIC-FUNCTION-HARDENING: by number, the holder, qualification, code and date are not shown');
reset role;
select is((select public.certificate_verify(p_code := (select verify_code from public.course_completions where certificate_no = 'ZZHARD-1'))->>'holder'), 'Zz Hard Person',
  'PUBLIC-FUNCTION-HARDENING: with the 12-character code the holder and qualification are shown');

-- Bookings: a guest straight to the database is refused; through the function (service role) the booking waits for the email.
set local role anon;
select throws_ok($$ select public.booking_create('zz-hard-host', 'chat', (select s from pfh_slot), 'Zz Guest', 'zz-guest@blackhole.postmarkapp.com') $$, '42501', null,
  'PUBLIC-FUNCTION-HARDENING: a guest cannot book without the human check');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
insert into pfh_res select 'pending', public.booking_create('zz-hard-host', 'chat', (select s from pfh_slot), 'Zz Guest', 'zz-guest@blackhole.postmarkapp.com');
reset role;
select set_config('request.jwt.claims', '', true);
select is((select v->>'status' || '|' || (v ? 'token')::text || '|' || (v->>'confirmBy' is not null)::text from pfh_res where k = 'pending'), 'pending|false|true',
  'PUBLIC-FUNCTION-HARDENING: a guest booking waits for the emailed confirmation and returns no link');
select is((select count(*)::int from public.notification_deliveries d join public.bookings b on b.id = d.booking_id where b.id = (select (v->>'id')::uuid from pfh_res where k = 'pending')
  and lower(d.recipient_email) = 'zz-hard-host@blackhole.postmarkapp.com'), 0, 'PUBLIC-FUNCTION-HARDENING: the host hears nothing until the guest confirms');
select ok(not exists (select 1 from public.booking_free_slots((select t from public.booking_types t where t.id = '9f500000-0000-4000-8000-000000000002'),
  (select h from public.booking_hosts h where h.user_id = '9f500000-0000-4000-8000-000000000001'), current_date + 2, current_date + 2) s where s = (select s from pfh_slot)),
  'PUBLIC-FUNCTION-HARDENING: the time stays held while the guest confirms');
update public.bookings set token_hash = encode(sha256(convert_to('zz-hard-token-1', 'UTF8')), 'hex') where id = (select (v->>'id')::uuid from pfh_res where k = 'pending');
set local role anon;
select is(public.booking_confirm('zz-hard-token-1')->>'status', 'confirmed', 'PUBLIC-FUNCTION-HARDENING: the emailed link confirms the booking');
reset role;
select ok((select count(*) from public.notification_deliveries d where d.booking_id = (select (v->>'id')::uuid from pfh_res where k = 'pending')
  and lower(d.recipient_email) = 'zz-hard-host@blackhole.postmarkapp.com') >= 1, 'PUBLIC-FUNCTION-HARDENING: once confirmed, the host is told');
set local role anon;
select is(public.booking_cancel('zz-hard-token-1')->>'status', 'cancelled', 'PUBLIC-FUNCTION-HARDENING: the link cancels the booking');
select throws_ok($$ select public.booking_manage('zz-hard-token-1') $$, 'P0002', null, 'PUBLIC-FUNCTION-HARDENING: the link stops working once the booking is cancelled');
reset role;
-- A meeting 31 days ago and one 29 days ago; an unconfirmed booking past its confirmation time.
insert into public.bookings (type_id, host_user, starts_at, ends_at, booker_name, booker_email, type_name, token_hash) values
 ('9f500000-0000-4000-8000-000000000002', '9f500000-0000-4000-8000-000000000001', now() - interval '31 days', now() - interval '31 days' + interval '30 minutes', 'Zz Old', 'zz-old@blackhole.postmarkapp.com', 'Zz chat', encode(sha256(convert_to('zz-hard-old', 'UTF8')), 'hex')),
 ('9f500000-0000-4000-8000-000000000002', '9f500000-0000-4000-8000-000000000001', now() - interval '29 days', now() - interval '29 days' + interval '30 minutes', 'Zz Recent', 'zz-recent@blackhole.postmarkapp.com', 'Zz chat', encode(sha256(convert_to('zz-hard-recent', 'UTF8')), 'hex'));
insert into public.bookings (type_id, host_user, starts_at, ends_at, booker_name, booker_email, type_name, token_hash, status, confirm_by) values
 ('9f500000-0000-4000-8000-000000000002', '9f500000-0000-4000-8000-000000000001', (select s from pfh_slot) + interval '1 hour', (select s from pfh_slot) + interval '90 minutes', 'Zz Late', 'zz-late@blackhole.postmarkapp.com', 'Zz chat',
  encode(sha256(convert_to('zz-hard-late', 'UTF8')), 'hex'), 'pending', now() - interval '1 minute');
set local role anon;
select throws_ok($$ select public.booking_manage('zz-hard-old') $$, 'P0002', null, 'PUBLIC-FUNCTION-HARDENING: a booking link stops working 30 days after the meeting');
select is(public.booking_manage('zz-hard-recent')->>'bookerName', 'Zz Recent', 'PUBLIC-FUNCTION-HARDENING: ...and still works 29 days after it');
select throws_ok($$ select public.booking_confirm('zz-hard-late') $$, '23514', 'This booking was not confirmed in time, so the time was released. Please book again.',
  'PUBLIC-FUNCTION-HARDENING: a booking not confirmed within 30 minutes cannot be confirmed');
reset role;
select ok(exists (select 1 from public.booking_free_slots((select t from public.booking_types t where t.id = '9f500000-0000-4000-8000-000000000002'),
  (select h from public.booking_hosts h where h.user_id = '9f500000-0000-4000-8000-000000000001'), current_date + 2, current_date + 2) s where s = (select s from pfh_slot) + interval '1 hour'),
  'PUBLIC-FUNCTION-HARDENING: ...and its time is free again');

-- Invitation links: only the activation function opens them.
select ok(not has_function_privilege('anon', 'public.portal_invitation_link_confirm(text)', 'execute') and not has_function_privilege('authenticated', 'public.portal_invitation_link_confirm(text)', 'execute')
  and has_function_privilege('service_role', 'public.portal_invitation_link_confirm(text)', 'execute'), 'PUBLIC-FUNCTION-HARDENING: only the activation function opens an invitation link');

-- Survey links.
insert into public.qi_survey_invites (report_year, kind, employer_name) values (extract(year from now())::int, 'employer', 'Zz Hard Employer'), (2020, 'employer', 'Zz Closed Employer');
insert into public.qi_survey_invites (report_year, kind, employer_name, legacy_token_hash) values (extract(year from now())::int, 'employer', 'Zz Legacy Employer', encode(sha256(convert_to('zzlegacyzzlegacyzzlegacyzzlegacyzz12', 'UTF8')), 'hex'));
insert into pfh_res select 'qi', to_jsonb(public.qi_survey_link_token(id)) from public.qi_survey_invites where employer_name = 'Zz Hard Employer';
insert into pfh_res select 'qi-closed', to_jsonb(public.qi_survey_link_token(id)) from public.qi_survey_invites where employer_name = 'Zz Closed Employer';
select is((select count(*)::int from public.qi_survey_invites where employer_name like 'Zz % Employer' and token is null and token_hash is not null), 3,
  'PUBLIC-FUNCTION-HARDENING: survey links are kept only as fingerprints');
set local role anon;
select is(public.qi_survey_get((select v #>> '{}' from pfh_res where k = 'qi'))->>'closed', 'false', 'PUBLIC-FUNCTION-HARDENING: a survey link opens its survey');
select lives_ok($$ select public.qi_survey_submit((select v #>> '{}' from pfh_res where k = 'qi'), '{"q1": 4}') $$, 'PUBLIC-FUNCTION-HARDENING: ...and answers it');
select is(public.qi_survey_get('zzlegacyzzlegacyzzlegacyzzlegacyzz12')->>'answered', 'false', 'PUBLIC-FUNCTION-HARDENING: a link sent before the change still works');
select is(public.qi_survey_get((select v #>> '{}' from pfh_res where k = 'qi-closed'))->>'closed', 'true', 'PUBLIC-FUNCTION-HARDENING: a survey link after 30 June of the next year says closed');
select throws_ok($$ select public.qi_survey_submit((select v #>> '{}' from pfh_res where k = 'qi-closed'), '{"q1": 4}') $$, '23514', 'This survey has closed. Thank you.',
  'PUBLIC-FUNCTION-HARDENING: ...and takes no answers');
select ok(public.qi_survey_get('0123456789abcdef0123456789abcdef0123') is null, 'PUBLIC-FUNCTION-HARDENING: a made-up survey link finds nothing');
select ok(not has_function_privilege('anon', 'public.qi_survey_links(integer, text)', 'execute'), 'PUBLIC-FUNCTION-HARDENING: the public cannot list survey links');
reset role;

-- Error reports: a signed-out reporter is the address Cloudflare saw, else the last proxy hop.
select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1, 203.0.113.7"}', true);
set local role anon;
select public.edge_function_error_report('booking-guest', 500, 'zz test');
reset role;
select is((select reporter from public.edge_function_errors where function_name = 'booking-guest' and error like '%zz test%' order by id desc limit 1),
  'ip:' || left(encode(extensions.hmac(convert_to('203.0.113.7', 'UTF8'), (select salt from public.edge_function_error_salt), 'sha256'), 'hex'), 40),
  'PUBLIC-FUNCTION-HARDENING: a signed-out error report is counted by the address Cloudflare saw');
select set_config('request.headers', '{"x-forwarded-for": "198.51.100.1, 192.0.2.9"}', true);
set local role anon;
select public.edge_function_error_report('booking-guest', 502, 'zz test two');
reset role;
select is((select reporter from public.edge_function_errors where function_name = 'booking-guest' and status = 502 order by id desc limit 1),
  'ip:' || left(encode(extensions.hmac(convert_to('192.0.2.9', 'UTF8'), (select salt from public.edge_function_error_salt), 'sha256'), 'hex'), 40),
  'PUBLIC-FUNCTION-HARDENING: ...else by the last proxy hop, never the first address the caller sent');
select set_config('request.headers', '', true);
-- STUDENT-FOUR-FOLDERS (owner 2026-12-23): the student's Communications list is for staff who can open the student; it is matched by the
-- student's record (never an email address alone), and links and sign-in texts are hidden.
select pg_temp.siu_pg();
set local session_replication_role = replica;
insert into public.comm_conversations(id, person_kind, person_ref, display_name, email) values
 ('a1c80000-0000-4000-8000-000000000001', 'student', 'a1c20000-0000-4000-8000-000000000001', 'Zz Siu A', 'siu.student.a@example.test'),
 ('a1c80000-0000-4000-8000-000000000002', 'student', 'a1c20000-0000-4000-8000-000000000002', 'Zz Siu B', 'siu.student.b@example.test');
insert into public.comm_messages(conversation_id, direction, channel, subject, body, status, sent_by_name) values
 ('a1c80000-0000-4000-8000-000000000001', 'out', 'note', 'ZZ SFF note', 'Called about the visa', 'recorded', 'SIU Admin'),
 ('a1c80000-0000-4000-8000-000000000002', 'out', 'email', 'ZZ SFF B private', 'For student B only', 'queued', 'SIU Admin');
insert into public.notification_deliveries(application_id, recipient_user, recipient_email, event, template_source, subject, body, state) values
 ('a1c70000-0000-4000-8000-000000000003', null, 'siu.agent.x@example.test', 'offer_letter_issued', 'default', 'ZZ SFF agent copy', 'For the agent', 'sent'),
 ('a1c70000-0000-4000-8000-000000000003', null, 'SIU.Student.A@example.test', 'offer_letter_issued', 'default', 'ZZ SFF offer', 'Sign here https://slit.test/sign#t=secret123 today', 'delivered'),
 (null, 'a1c00000-0000-4000-8000-000000000001', 'siu.student.a@example.test', 'intake_group_invite', 'default', 'ZZ SFF invite', 'Your code is 123456', 'sent'),
 (null, null, 'siu.student.a@example.test', 'support_ticket_reply', 'default', 'ZZ SFF address only', 'Not linked to the record', 'sent');
insert into public.portal_notifications(recipient, application_id, event, title, message) values
 ('a1c00000-0000-4000-8000-000000000001', 'a1c70000-0000-4000-8000-000000000003', 'status', 'ZZ SFF notice', 'Your application moved');
set local session_replication_role = origin;
create temp table sff_res (k text primary key, v jsonb) on commit drop;
grant all on sff_res to public;
select set_config('role', 'anon', true);
select throws_ok($$ select public.student_communications('a1c20000-0000-4000-8000-000000000001') $$, '42501', null, 'STUDENT-FOUR-FOLDERS: signed out, a student''s communications are refused');
select pg_temp.siu_pg(); select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000001');
select throws_ok($$ select public.student_communications('a1c20000-0000-4000-8000-000000000001') $$, '42501', null, 'STUDENT-FOUR-FOLDERS: a student cannot read the staff list, not even their own');
select pg_temp.siu_pg(); select pg_temp.siu_as('a1c00000-0000-4000-8000-000000000003');
select throws_ok($$ select public.student_communications('a1c20000-0000-4000-8000-000000000001') $$, '42501', null, 'STUDENT-FOUR-FOLDERS: an agent cannot read a student''s communications');
select pg_temp.siu_pg(); select pg_temp.siu_as('a9000000-0000-0000-0000-000000000001');
insert into sff_res select 'a', public.student_communications('a1c20000-0000-4000-8000-000000000001');
select throws_ok($$ select public.student_communications('a1c2ffff-0000-4000-8000-000000000009') $$, 'P0002', null, 'STUDENT-FOUR-FOLDERS: an unknown student is not found');
select pg_temp.siu_pg();
select is((select string_agg(i->>'subject', ',' order by i->>'subject') from sff_res r, jsonb_array_elements(r.v->'items') i where r.k = 'a' and i->>'subject' like 'ZZ SFF%'),
  'ZZ SFF invite,ZZ SFF note,ZZ SFF notice,ZZ SFF offer', 'STUDENT-FOUR-FOLDERS: staff see the student''s note, emails to the student and notices');
select ok(not exists (select 1 from sff_res r, jsonb_array_elements(r.v->'items') i where i->>'subject' in ('ZZ SFF agent copy', 'ZZ SFF B private')),
  'STUDENT-FOUR-FOLDERS: an email about the application to the agent, and another student''s message, never show');
select ok(not exists (select 1 from sff_res r, jsonb_array_elements(r.v->'items') i where i->>'subject' = 'ZZ SFF address only'),
  'STUDENT-FOUR-FOLDERS: an email matched only by the address (not by the record) does not show');
select is((select i->>'body' from sff_res r, jsonb_array_elements(r.v->'items') i where i->>'subject' = 'ZZ SFF offer'), 'Sign here [link removed] today',
  'STUDENT-FOUR-FOLDERS: links in a message are replaced, so no sign-in or signing token shows');
select is((select (i->>'hidden') || '|' || coalesce(i->>'body', 'none') from sff_res r, jsonb_array_elements(r.v->'items') i where i->>'subject' = 'ZZ SFF invite'), 'true|none',
  'STUDENT-FOUR-FOLDERS: the text of an invitation or sign-in message is not shown');
select is((select (i->>'kind') || '|' || (i->>'status') from sff_res r, jsonb_array_elements(r.v->'items') i where i->>'subject' = 'ZZ SFF offer'), 'letter|delivered',
  'STUDENT-FOUR-FOLDERS: a letter email shows as a letter with its delivery result');
select ok((select (v->>'lastEmailAt') is not null from sff_res where k = 'a'), 'STUDENT-FOUR-FOLDERS: the last email''s time is given for the folder card');

select * from finish();
rollback;
