-- Positive preservation + direct mutation boundaries, synthetic and rollback-only.
begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
select plan(1101);
insert into public.agencies(id,name,code) values ('13000000-0000-0000-0000-000000000001','Positive A','P2-POS-A'),('13000000-0000-0000-0000-000000000002','Positive B','P2-POS-B');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into public.portal_profiles(id,auth_user_id,full_name,email) values
 ('23000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','Positive agent','positive@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001','agent');
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data) values
 ('43000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000001','draft','{}');
-- SQL actor claims are stand-ins; native Auth provisioning is tested separately.
-- The SEC-11 contract requires an explicit UID mapping, never email alone.
-- cms_users.auth_user_id references auth.users (migration 0004): provision the Auth row inside the rolled-back transaction.
insert into auth.users(id,email) values ('33000000-0000-0000-0000-000000000002','positive-admin@example.test');
insert into public.cms_users(id,name,email,role,status,auth_user_id) values ('phase2-positive-admin','Positive admin','positive-admin@example.test','Admin','Active','33000000-0000-0000-0000-000000000002');
insert into public.portal_notifications(id,recipient,title) values ('63000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','Original');
-- Website settings: hosted always has the row (saved from CMS > Settings); a fresh lab has none, so the letters below get one here.
insert into public.cms_settings(id,name,legal_name,abn,address) select 1,'Positive Institute','Positive Institute Pty Ltd','98 765 432 109','1 Head Office Street, Melbourne VIC 3000' where not exists (select 1 from public.cms_settings);
-- Checked categories (20261112100000): a document in a category whose contents are read needs its Storage object and the uploader's
-- validation receipt before its row can be written. Fixture files stand for files the Edge Function checked.
-- Holder-name matching (20261113160000): the receipt names the application's current passport at the time (none before the first one).
create function pg_temp.checked_upload(p_path text, p_category text, p_owner uuid default null) returns void language plpgsql security definer as $$
begin
  insert into storage.objects(bucket_id, name) values ('enrollment-documents', p_path) on conflict do nothing;
  perform public.record_passport_matched_document('enrollment-documents', p_path, p_category,
    (public.current_upload_passport('enrollment-documents', coalesce(p_owner, case when split_part(p_path, '/', 1) ~ '^[0-9a-f-]{36}$' then split_part(p_path, '/', 1)::uuid end))->>'id')::uuid);
end $$;
-- 20261123170457: browsers save document reviews through portal_review_draft_v2 (draft lock + expected version)
create function pg_temp.dv(p_id uuid) returns bigint language sql stable security definer as $$ select draft_version from public.enrollment_applications where id = p_id $$;
-- APP-COURSE-CHECK (20261217200000): the draft's course must be an existing course id.
insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('positive', 'positive-course', 'POS', 'Positive', 'Published', '0803', '511111', 'Certificate III') on conflict (id) do nothing;
select pg_temp.checked_upload(p, 'Passport') from unnest(array['43000000-0000-0000-0000-000000000001/a.pdf', '43000000-0000-0000-0000-000000000001/b.pdf', 'foreign/b.pdf']) as p;
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.agencies),1,'agent can only read own agency');
select lives_ok($$update public.portal_profiles set phone='123',full_name='Updated' where id='23000000-0000-0000-0000-000000000001'$$,'own contact fields remain editable');
select throws_ok($$update public.portal_profiles set email='forged@example.test' where id='23000000-0000-0000-0000-000000000001'$$,'42501',null,'identity email cannot be changed directly');
select throws_ok($$update public.portal_profiles set auth_user_id='33000000-0000-0000-0000-000000000003' where id='23000000-0000-0000-0000-000000000001'$$,'42501',null,'auth identity cannot be rebound');
select lives_ok($$select public.portal_save_draft_v2('43000000-0000-0000-0000-000000000001',0,'{"courses":[{"courseId":"positive","code":"POS","title":"Positive"}]}')$$,'draft course command preserved');
select lives_ok($$select public.portal_review_draft_v2('43000000-0000-0000-0000-000000000001',pg_temp.dv('43000000-0000-0000-0000-000000000001'),'{"first_name":"Ada"}','{}','["first_name"]','[]')$$,'draft manual confirmation preserved');
select lives_ok($$insert into public.enrollment_application_documents(id,application_id,category,storage_path,filename) values('53000000-0000-0000-0000-000000000001','43000000-0000-0000-0000-000000000001','Passport','43000000-0000-0000-0000-000000000001/a.pdf','a.pdf')$$,'draft document registration preserved');
select throws_ok($$update public.enrollment_application_documents set storage_path='43000000-0000-0000-0000-000000000001/b.pdf' where id='53000000-0000-0000-0000-000000000001'$$,'42501',null,'draft locator is immutable too');
-- The foreign file's receipt names the application's passport (as a checked upload would), so only the prefix rule can refuse it.
select pg_temp.checked_upload('foreign/b.pdf', 'Passport', '43000000-0000-0000-0000-000000000001');
select throws_ok($$insert into public.enrollment_application_documents(application_id,category,storage_path,filename) values('43000000-0000-0000-0000-000000000001','Passport','foreign/b.pdf','b.pdf')$$,'42501',null,'foreign prefix insertion denied');
select throws_ok($$insert into public.enrollment_application_messages(application_id,author,body) values('43000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','Agency message')$$,'42501',null,'a direct message row on a draft is refused (wizard_only_messages, 20261123165817)');
select throws_ok($$insert into public.enrollment_application_messages(application_id,author,body,visibility) values('43000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','Forged note','internal')$$,'42501',null,'agency internal-note insertion denied');
select throws_ok($$insert into public.enrollment_application_consents(application_id,method) values('43000000-0000-0000-0000-000000000001','Signed')$$,'42501',null,'a direct consent row on a draft is refused (wizard_only_consents, 20261123165817: consents come from the student signing)');
select lives_ok($$update public.portal_notifications set read=true where id='63000000-0000-0000-0000-000000000001'$$,'notification acknowledgement preserved');
select throws_ok($$update public.portal_notifications set title='Forged' where id='63000000-0000-0000-0000-000000000001'$$,'42501',null,'notification contents cannot be forged');
select throws_ok($$select public.portal_submit_application('43000000-0000-0000-0000-000000000001','{"values":{"first_name":"Ada"},"wizard":{"confirmed":["first_name"]}}')$$,'42501',null,'the legacy submit command is closed to browsers (students sign through portal_submit_v2)');
select is((select count(*)::int from public.enrollment_application_versions),0,'rejected submission writes no snapshot');
select is((select count(*)::int from public.enrollment_application_status_history),0,'rejected submission writes no history');
reset role;
-- fixture only: submitted (the submit guards need the full AVETMISS record since 20261126124153; paused for this one row)
set local session_replication_role = replica; update enrollment_applications set status='submitted' where id='43000000-0000-0000-0000-000000000001'; set local session_replication_role = origin;
set local role authenticated;
select throws_ok($$select public.portal_review_draft_v2('43000000-0000-0000-0000-000000000001',pg_temp.dv('43000000-0000-0000-0000-000000000001'),'{"first_name":"Tamper"}')$$,'42501',null,'submitted manual changes denied');
set local request.jwt.claims='{"email":"positive-admin@example.test"}';
select is(public.portal_is_slit_admin(),false,'matching email cannot grant another UID administrator access');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select is((select count(*)::int from public.agencies where id in ('13000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000002')),2,'SLIT admin agency visibility preserved');
select throws_ok($$select public.portal_review_draft_v2('43000000-0000-0000-0000-000000000001',pg_temp.dv('43000000-0000-0000-0000-000000000001'),'{"first_name":"Admin correction"}')$$,'42501',null,'SIGNED-APPLICATION: a SLIT admin cannot change a signed (Submitted) application either');
select lives_ok($$insert into public.enrollment_application_messages(application_id,author,body,visibility) values('43000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000002','Private','internal')$$,'SLIT admin internal note preserved');
select is((select count(*)::int from public.enrollment_application_messages where visibility='internal' and application_id='43000000-0000-0000-0000-000000000001'),1,'SLIT admin internal-note visibility preserved');
-- Migration 86: agency invitations and scoped user administration (actor-parameterised, as the edge function calls them).
reset role;
insert into auth.users(id,email,email_confirmed_at) values
 ('33000000-0000-0000-0000-000000000010','agency-admin-a@example.test',now()),('33000000-0000-0000-0000-000000000011','agency-admin-b@example.test',now()),
 ('33000000-0000-0000-0000-000000000012','agent-b@example.test',now()),('33000000-0000-0000-0000-000000000013','accept.me@example.test',now()),
 ('33000000-0000-0000-0000-000000000014','agency-admin-a2@example.test',now());
insert into public.portal_profiles(id,auth_user_id,full_name,email) values
 ('23000000-0000-0000-0000-000000000010','33000000-0000-0000-0000-000000000010','Admin A','agency-admin-a@example.test'),
 ('23000000-0000-0000-0000-000000000011','33000000-0000-0000-0000-000000000011','Admin B','agency-admin-b@example.test'),
 ('23000000-0000-0000-0000-000000000012','33000000-0000-0000-0000-000000000012','Agent B','agent-b@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values
 ('23000000-0000-0000-0000-000000000010','13000000-0000-0000-0000-000000000001','agency_admin'),
 ('23000000-0000-0000-0000-000000000011','13000000-0000-0000-0000-000000000002','agency_admin'),
 ('23000000-0000-0000-0000-000000000012','13000000-0000-0000-0000-000000000002','agent');
-- Since migration 20261118004521 an agent invitation needs the agent's Active record in that business (Add agent / onboarding first).
insert into public.agents(business_id,full_name,email,role,status) values
 ('13000000-0000-0000-0000-000000000001','New Agent','new.agent@example.test','agent','Active'),
 ('13000000-0000-0000-0000-000000000001','Second','second.admin@example.test','agent','Active'),
 ('13000000-0000-0000-0000-000000000002','B Agent','b.agent@example.test','agent','Active'),
 ('13000000-0000-0000-0000-000000000001','Accepted','accept.me@example.test','agent','Active'),
 ('13000000-0000-0000-0000-000000000001','Mixed Case','mixed.case@example.test','agent','Active');
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010',null,'new.agent@example.test','New Agent','agent')$$,'agency admin invites an agent; agency comes from their own membership');
select is((select agency_id from public.agency_invitations where email='new.agent@example.test'),'13000000-0000-0000-0000-000000000001'::uuid,'invitation is bound to the inviter agency');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010','13000000-0000-0000-0000-000000000002','other@example.test','Other','agent')$$,'42501',null,'agency admin cannot target another agency');
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010','13000000-0000-0000-0000-000000000001','second.admin@example.test','Second','agency_admin')$$,'agency admin may invite another agency admin into the same agency');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010',null,'esc@example.test','Esc','slit_admin')$$,'42501',null,'agency admin cannot invite an organization admin role');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010',null,'positive-admin@example.test','Esc','agent')$$,'42501',null,'an existing organization admin cannot be invited into an agency');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010',null,'esc2@example.test','Esc','owner')$$,'22023',null,'unknown role rejected');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000001',null,'by.agent@example.test','X','agent')$$,'42501',null,'agent cannot invite');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010',null,'new.agent@example.test','Dup','agent')$$,'23505',null,'already-invited email rejected');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010',null,'positive@example.test','Dup','agent')$$,'23505',null,'already-member email rejected');
update public.agency_invitations set expires_at=now()-interval '1 day' where email='new.agent@example.test';
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000010',null,'new.agent@example.test','Dup','agent')$$,'23505',null,'expired invitation must be resent, not recreated');
select lives_ok($$select public.portal_invitation_resend('33000000-0000-0000-0000-000000000010',(select id from public.agency_invitations where email='new.agent@example.test'))$$,'inviting agency admin resends an expired invitation');
select ok((select expires_at>now() from public.agency_invitations where email='new.agent@example.test'),'resend renews the expiry');
select throws_ok($$select public.portal_invitation_resend('33000000-0000-0000-0000-000000000011',(select id from public.agency_invitations where email='new.agent@example.test'))$$,'42501',null,'another agency admin cannot resend');
select lives_ok($$select public.portal_invitation_resend('33000000-0000-0000-0000-000000000002',(select id from public.agency_invitations where email='new.agent@example.test'))$$,'organization admin can resend any invitation');
select throws_ok($$select public.portal_invitation_revoke('33000000-0000-0000-0000-000000000001',(select id from public.agency_invitations where email='new.agent@example.test'))$$,'42501',null,'agent cannot revoke');
select lives_ok($$select public.portal_invitation_revoke('33000000-0000-0000-0000-000000000010',(select id from public.agency_invitations where email='new.agent@example.test'))$$,'inviting agency admin revokes');
select throws_ok($$select public.portal_invitation_revoke('33000000-0000-0000-0000-000000000010',(select id from public.agency_invitations where email='new.agent@example.test'))$$,'22023',null,'revoked invitation cannot be revoked again');
-- BIZ-ONB (20261113025808): a business is added Inactive with its point of contact (no invitation, no login); the old one-step
-- path portal_agency_create_with_admin is closed. admin_business_create reads the actor from auth.uid().
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select lives_ok($$select public.admin_business_create('{"name":"Atomic Agency","code":"ATOMIC-1","registration_number":"12 345 678 901"}'::jsonb,'atomic.admin@example.test','Atomic Admin')$$,'organization admin adds a business with its point of contact');
select is((select a.status||'|'||g.role||'|'||g.status from public.agencies a join public.agents g on g.business_id=a.id where a.code='ATOMIC-1' and g.email='atomic.admin@example.test'),'Onboarding|agency_admin|Inactive','the business starts in onboarding with its contact as an inactive agency admin');
select throws_ok($$select public.admin_business_create('{"name":"Bad Agency","code":"ATOMIC-BAD","registration_number":"12 345 678 901"}'::jsonb,'not-an-email','Bad')$$,'22023',null,'invalid contact email fails the whole creation');
select is((select count(*)::int from public.agencies where code='ATOMIC-BAD'),0,'no agency is left behind without its point of contact');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000010';
select throws_ok($$select public.admin_business_create('{"name":"Mine","code":"MINE-1","registration_number":"12 345 678 901"}'::jsonb,'x@example.test','X')$$,'42501',null,'agency admin cannot create agencies');
reset role;
select throws_ok($$select public.portal_agency_create_with_admin('33000000-0000-0000-0000-000000000002','{"name":"Old Path","code":"OLD-1"}'::jsonb,'old@example.test','Old')$$,'22023',null,'the one-step agency-with-admin path is closed');
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000002','b.agent@example.test','B Agent','agent')$$,'organization admin adds an agent to any agency');
select throws_ok($$select public.portal_member_update('33000000-0000-0000-0000-000000000010','23000000-0000-0000-0000-000000000012',null,'Inactive')$$,'42501',null,'agency admin cannot deactivate another agency agent');
select throws_ok($$select public.portal_member_update('33000000-0000-0000-0000-000000000010','23000000-0000-0000-0000-000000000011',null,'Inactive')$$,'42501',null,'agency admin cannot touch another agency admin');
select throws_ok($$select public.portal_member_update('33000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000001',null,'Inactive')$$,'42501',null,'agent has no user-management rights');
select throws_ok($$select public.portal_member_update('33000000-0000-0000-0000-000000000010','23000000-0000-0000-0000-000000000010',null,'Inactive')$$,'23514',null,'last agency admin cannot remove themselves');
select throws_ok($$select public.portal_member_update('33000000-0000-0000-0000-000000000002','23000000-0000-0000-0000-000000000010','agent',null)$$,'23514',null,'last agency admin cannot be demoted, even by an organization admin');
select lives_ok($$select public.portal_member_update('33000000-0000-0000-0000-000000000010','23000000-0000-0000-0000-000000000001',null,'Inactive')$$,'agency admin deactivates an agent in their own agency');
select is((select status from public.agency_memberships where user_id='23000000-0000-0000-0000-000000000001'),'Inactive','deactivation is recorded');
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001','accept.me@example.test','Accepted','agent')$$,'invite for acceptance');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000013';
select is((public.portal_resolve_access()->>'accepted')::boolean,true,'first sign-in accepts the invitation for the verified email');
reset role;
select is((select m.role||'/'||m.status from public.agency_memberships m join public.portal_profiles p on p.id=m.user_id where p.auth_user_id='33000000-0000-0000-0000-000000000013'),'agent/Active','accepted invitation becomes an active agent membership');
select is((select status from public.agency_invitations where email='accept.me@example.test'),'accepted','invitation is marked accepted');
insert into auth.users(id,email) values ('33000000-0000-0000-0000-000000000015','pending.only@example.test');
insert into public.agency_invitations(agency_id,email,role) values ('13000000-0000-0000-0000-000000000001','pending.only@example.test','agent');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000015';
select is(public.portal_resolve_access()->>'state','no_access','unconfirmed email never accepts an invitation');
reset role;
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-000000000014','33000000-0000-0000-0000-000000000014','Admin A2','agency-admin-a2@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-000000000014','13000000-0000-0000-0000-000000000001','agency_admin');
select lives_ok($$select public.portal_member_update('33000000-0000-0000-0000-000000000010','23000000-0000-0000-0000-000000000010',null,'Inactive')$$,'an agency admin may step down once another active admin exists');
select ok((select count(*) from public.portal_audit_log where action in ('invite_user','resend_invitation','revoke_invitation','create_agency','deactivate_user','accept_invitation'))>=8,'invitations and role changes are audited');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000011';
select is((select count(*)::int from public.agency_invitations where agency_id='13000000-0000-0000-0000-000000000001'),0,'agency admin cannot read another agency invitations');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000011',null,'direct@example.test','D','agent')$$,'42501',null,'actor-parameterised functions are not callable by signed-in users');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000012';
select is((select count(*)::int from public.agency_invitations),0,'agents cannot read invitations');
-- Migration 87: notification sender identity comes from the database, per organization.
reset role;
insert into auth.users(id,email) values ('33000000-0000-0000-0000-000000000020','org-one-admin@example.test'),('33000000-0000-0000-0000-000000000021','platform@example.test');
insert into public.tenants(id,slug,name) values ('1b000000-0000-0000-0000-000000000001','sender-one','Org One "Uni"'),('1b000000-0000-0000-0000-000000000002','sender-two','Org Two');
insert into public.tenant_memberships(tenant_id,auth_user_id,role) values ('1b000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000020','tenant_admin');
insert into public.platform_admins(auth_user_id) values ('33000000-0000-0000-0000-000000000021');
set local role service_role;
select is(public.notification_resolve_sender(null),'{"name":"Skyline Institute of Technology","email":"it@slit.edu.au"}'::jsonb,'legacy scope defaults to it@slit.edu.au with the Skyline name');
reset role;
set local role service_role;
select pg_temp.rto('1b000000-0000-0000-0000-000000000001');
select is(public.notification_resolve_sender('1b000000-0000-0000-0000-000000000001'),null,'an organization without a sender configuration resolves to nothing (fails safely, no platform fallback)');
reset role;
insert into public.notification_sender_domains(tenant_id,domain,note) values ('1b000000-0000-0000-0000-000000000001','one.example.test','test');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000020';
select lives_ok($$select public.notification_save_sender('1b000000-0000-0000-0000-000000000001','IT@one.example.test',null,null)$$,'organization admin saves a sender on a verified domain');
reset role;
set local role service_role;
select is(public.notification_resolve_sender('1b000000-0000-0000-0000-000000000001')->>'name','Org One  Uni','the sender name defaults to the organization name (quotes neutralised)');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000020';
select throws_ok($$select public.notification_save_sender('1b000000-0000-0000-0000-000000000001','ceo@evil.example.test',null,null)$$,'22023',null,'an address on an unverified domain is rejected on save');
select throws_ok($$select public.notification_save_sender('1b000000-0000-0000-0000-000000000001','not-an-address',null,null)$$,'22023',null,'a malformed address is rejected on save');
select throws_ok($$select public.notification_set_sender_domain('1b000000-0000-0000-0000-000000000001','evil.example.test',true,'self-approve')$$,'42501',null,'an organization admin cannot declare a domain verified');
select throws_ok($$select public.notification_save_sender('1b000000-0000-0000-0000-000000000002','it@one.example.test',null,null)$$,'42501',null,'an organization admin cannot change another organization sender');
select pg_temp.rto();
select throws_ok($$select public.notification_save_sender(null,'it@slit.edu.au',null,null)$$,'42501',null,'an organization admin cannot change the legacy sender');
reset role;
set local role service_role;
select pg_temp.rto('1b000000-0000-0000-0000-000000000002');
select is(public.notification_sender_allowed('1b000000-0000-0000-0000-000000000002','it@one.example.test'),false,'another organization cannot use this organization sender address');
reset role;
set local role service_role;
select is(public.notification_resolve_sender('1b000000-0000-0000-0000-000000000002'),null,'the other organization still has no sender');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000011';
select pg_temp.rto();
select throws_ok($$select public.notification_save_sender(null,'it@slit.edu.au','Mine',null)$$,'42501',null,'an agency admin cannot change sender settings');
select throws_ok($$select public.notification_set_sender_domain(null,'evil.example.test',true,'x')$$,'42501',null,'an agency admin cannot verify domains');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000012';
select pg_temp.rto('1b000000-0000-0000-0000-000000000001');
select throws_ok($$select public.notification_save_sender('1b000000-0000-0000-0000-000000000001','it@one.example.test','Mine',null)$$,'42501',null,'an agent cannot change sender settings');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000021';
select pg_temp.rto('1b000000-0000-0000-0000-000000000002');
select lives_ok($$select public.notification_set_sender_domain('1b000000-0000-0000-0000-000000000002','two.example.test',true,'verified in Postmark')$$,'a platform admin verifies a domain for an organization');
select lives_ok($$select public.notification_save_sender('1b000000-0000-0000-0000-000000000002','it@two.example.test','Two Override','help@two.example.test')$$,'name and reply-to can be overridden');
reset role;
set local role service_role;
select is(public.notification_resolve_sender('1b000000-0000-0000-0000-000000000002'),'{"name":"Two Override","email":"it@two.example.test","replyTo":"help@two.example.test"}'::jsonb,'the resolved sender carries the override and reply-to');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select pg_temp.rto();
select throws_ok($$select public.notification_save_sender(null,'ceo@evil.example.test',null,null)$$,'22023',null,'SLIT admin cannot save an unverified legacy address either');
select lives_ok($$select public.notification_save_sender(null,'admissions@slit.edu.au','Skyline Admissions',null)$$,'SLIT admin saves the legacy sender');
reset role;
update public.notification_sender_domains set revoked_at=now() where tenant_id=current_setting('zz.slit')::uuid and domain='slit.edu.au';
set local role service_role;
select is(public.notification_resolve_sender(null),null,'revoking the verified domain stops the sender (fails safely)');
reset role;
-- Migration 88: notification-delivery scheduler (pg_cron + pg_net, key from Vault at run time).
reset role;
select has_function('public','notification_dispatch_worker',array[]::text[],'the dispatcher function exists');
-- INSTANT-WORKERS (20261215040000): the polling job became queue-retry (delayed work only); new work starts its worker at once.
-- SYSTEM-TICK (20261215070000): queue-retry became a task of the one system-tick job, which is now the off switch.
select is((select count(*)::int from cron.job),1,'exactly one cron job exists (system-tick)');
select is((select schedule||'|'||active::text from cron.job where jobname='system-tick'),'*/5 * * * *|false','system-tick runs every 5 minutes and is inactive until the owner activates it, like the job it replaced');
select is((select command from cron.job where jobname='system-tick'),'select public.system_tick();','the job command is only the system tick (no key, no header)');
select ok((select prosrc !~ 'eyJ' and prosrc ~ 'tenancy.vault_secrets' and prosrc ~ 'notification_service_role_key' from pg_proc where proname='notification_dispatch_worker'),'the dispatcher reads the key from Vault and embeds no key material');
select is(public.notification_dispatch_worker(),null,'without the Vault secret the dispatcher makes no request');
select is((select count(*)::int from cron.job where jobname in ('notification-delivery-worker','support-ticket-mail','acm-outbox','portal-document-extraction-worker',
  'public-assistant-index-worker','lms-bulk-resource-worker','signing-notifications','usi-reverify','unit-foe-fill','intake-groups')),0,'the ten polling jobs are gone (INSTANT-WORKERS)');
select ok(not has_function_privilege('authenticated','public.queue_retry_tick()','execute') and not has_function_privilege('anon','public.queue_retry_tick()','execute')
  and not has_function_privilege('authenticated','public.queue_kick()','execute'),'browsers cannot run the queue starter or the retry tick');
create temp table iw_base as select (select count(*) from public.cron_http_calls where job='notification-delivery-worker') n, (select count(*) from public.cron_http_calls where job='support-ticket-mail') m;
do $iw$ begin perform vault.create_secret('lab-only-not-a-key','notification_service_role_key'); end $iw$;
insert into public.notification_deliveries(recipient_email,event,template_source,subject,body) values ('zz-iw1@blackhole.postmarkapp.com','finance_zz_instant','default','ZZ instant','ZZ');
select is((select count(*)::int from public.cron_http_calls where job in ('notification-delivery-worker','support-ticket-mail')) - (select (n+m)::int from iw_base),0,'while system-tick is switched off a new delivery starts no worker (one off switch)');
do $iw$ begin perform cron.alter_job((select jobid from cron.job where jobname='system-tick'), active := true); end $iw$;
insert into public.notification_deliveries(recipient_email,event,template_source,subject,body) values ('zz-iw2@blackhole.postmarkapp.com','finance_zz_instant','default','ZZ instant','ZZ');
select is((select count(*)::int from public.cron_http_calls where job='notification-delivery-worker') - (select n::int from iw_base),1,'switched on: a new delivery starts the delivery worker at once (sent only on commit; this suite rolls back)');
select is((select count(*)::int from public.cron_http_calls where job='support-ticket-mail') - (select m::int from iw_base),1,'and starts the mail sender at once');
insert into public.notification_deliveries(recipient_email,event,template_source,subject,body) values ('zz-iw3@blackhole.postmarkapp.com','finance_zz_instant','default','ZZ instant','ZZ');
select is((select count(*)::int from public.cron_http_calls where job='notification-delivery-worker') - (select n::int from iw_base),1,'a second delivery while the first call has no answer yet starts nothing more (no pile-up)');
insert into public.acm_outbox(dedupe_key,event,audience,subject,body) values ('zz-iw-acm','zz_instant','consultant','ZZ','ZZ');
select is((select status from public.acm_outbox where dedupe_key='zz-iw-acm'),'suppressed','a finance outbox row is handled at once (no recipient: suppressed without waiting for a job)');
select is(public.queue_retry_tick()->'failed','[]'::jsonb,'the retry tick runs all eleven parts (deposit reminders included) and nothing fails in a quiet lab');
do $iw$ begin perform cron.alter_job((select jobid from cron.job where jobname='system-tick'), active := false); delete from vault.secrets where name='notification_service_role_key'; end $iw$;
-- AXCELERATE-CALENDAR-GRANTS (20261215050000): the aXcelerate calendar writers are not callable from the API.
select ok(not has_function_privilege('anon','public.axcelerate_calendars_extend(text)','execute') and not has_function_privilege('authenticated','public.axcelerate_calendars_extend(text)','execute')
  and not has_function_privilege('anon','public.axcelerate_class_calendar(uuid,uuid,uuid,text,text,jsonb,text)','execute') and not has_function_privilege('authenticated','public.axcelerate_class_calendar(uuid,uuid,uuid,text,text,jsonb,text)','execute')
  and not has_function_privilege('anon','public.axcelerate_course_calendars(uuid,uuid,uuid,text,text,jsonb)','execute') and not has_function_privilege('authenticated','public.axcelerate_course_calendars(uuid,uuid,uuid,text,text,jsonb)','execute'),
  'nobody can call the aXcelerate calendar writers from the API (signed in or not)');
set local role authenticated;
select throws_ok($$select public.notification_dispatch_worker()$$,'42501',null,'signed-in users cannot run the dispatcher');
reset role;
-- Migration 89: invitation input rules (name 2-100 without control characters; email trimmed, lower-cased, max 254).
reset role;
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001','v1@example.test','   ','agent')$$,'22023',null,'a blank name is rejected');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001','v2@example.test','A','agent')$$,'22023',null,'a 1-character name is rejected');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001','v3@example.test',repeat('n',101),'agent')$$,'22023',null,'a 101-character name is rejected');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001','v4@example.test',E'Bad\x01Name','agent')$$,'22023',null,'a name with a control character is rejected');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001',repeat('x',250)||'@example.test','Long Email','agent')$$,'22023',null,'an email over 254 characters is rejected');
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001','  MiXed.Case@Example.TEST ','  Mixed Case  ','agent')$$,'a padded, mixed-case email and name are accepted');
select is((select email||'|'||full_name from public.agency_invitations where email like 'mixed.case@%'),'mixed.case@example.test|Mixed Case','the email is stored trimmed and lower-cased and the name trimmed');
-- Migration 91 (P08-04): new default status graph, legacy rows move forward only, no agent / agency-admin status transitions after submission, labels.
reset role;
insert into auth.users(id,email) values ('33000000-0000-0000-0000-000000000030','status-agent@example.test');
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-000000000030','33000000-0000-0000-0000-000000000030','Status agent','status-agent@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-000000000030','13000000-0000-0000-0000-000000000001','agent');
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data) values
 ('43000000-0000-0000-0000-000000000030','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000031','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000032','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000033','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000034','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000035','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000036','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000037','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-0000000000e6','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-000000000030' then 'submitted' when '43000000-0000-0000-0000-000000000031' then 'under_review' when '43000000-0000-0000-0000-000000000032' then 'under_review' when '43000000-0000-0000-0000-000000000033' then 'offer_issued' when '43000000-0000-0000-0000-000000000034' then 'offer_issued' when '43000000-0000-0000-0000-000000000035' then 'action_required' when '43000000-0000-0000-0000-000000000036' then 'submitted' when '43000000-0000-0000-0000-000000000037' then 'submitted' when '43000000-0000-0000-0000-0000000000e6' then 'action_required' end where id::text in ('43000000-0000-0000-0000-000000000030','43000000-0000-0000-0000-000000000031','43000000-0000-0000-0000-000000000032','43000000-0000-0000-0000-000000000033','43000000-0000-0000-0000-000000000034','43000000-0000-0000-0000-000000000035','43000000-0000-0000-0000-000000000036','43000000-0000-0000-0000-000000000037','43000000-0000-0000-0000-0000000000e6'); set local session_replication_role = origin;
-- Migration 20261113260000: statuses and actions from the catalogue tables; Offer letter issued only through the offer letter
-- command; the applicant resubmits and accepts; staff marking an offer accepted, rejecting or asking for action add a note.
update public.enrollment_applications set created_by='23000000-0000-0000-0000-000000000030' where id='43000000-0000-0000-0000-000000000030';
update public.enrollment_applications set student_email='direct.student@example.test', student_name='Direct Student' where id='43000000-0000-0000-0000-000000000036';
-- fixture only: answers on an already signed application (SIGNED-APPLICATION refuses them since 20261128015517)
set local session_replication_role = replica; update public.enrollment_applications set student_email='mismatch@example.test', data='{"values":{"declaration_name":"Asha Patel","digital_signature":"Someone Else"}}' where id='43000000-0000-0000-0000-000000000037'; set local session_replication_role = origin;
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data) values
 ('43000000-0000-0000-0000-000000000038','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-000000000039','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-000000000038' then 'submitted' when '43000000-0000-0000-0000-000000000039' then 'submitted' end where id::text in ('43000000-0000-0000-0000-000000000038','43000000-0000-0000-0000-000000000039'); set local session_replication_role = origin;
-- Reads the offer letters table as its owner (the tests run as the signed-in user, who has no direct access).
create function pg_temp.letter(p_app uuid, p_expr text) returns text language plpgsql security definer as $$ declare r text; begin execute format('select %s from public.enrollment_offer_letters where application_id = $1 order by issued_at desc limit 1', p_expr) into r using p_app; return r; end $$;
-- Any read as the owner, for tables the signed-in user cannot read (outbox, deliveries).
create function pg_temp.q(p_sql text) returns text language plpgsql security definer as $$ declare r text; begin execute p_sql into r; return r; end $$;
create function pg_temp.loo() returns text language sql as $$ select encode(convert_to(E'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'UTF8'), 'base64') $$;
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','under_review')$$,'22023',null,'"Under review" is not a target of the default graph');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','offer_issued')$$,'22023',null,'Offer letter issued is reached only through Issue offer letter');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','offer_accepted','by email')$$,'22023',null,'submitted cannot jump to offer_accepted (an offer is accepted from an issued letter)');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000039','rejected')$$,'22023',null,'a rejection needs a note');
select lives_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000039','rejected','Course full')$$,'an admin can reject a submitted application with a note');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000038','withdrawn','Student request')$$,'42501',null,'WITHDRAW-BEFORE-ACCEPT: SLIT staff cannot withdraw an application (only the agency or the student)');
select lives_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','action_required','Please correct the passport')$$,'submitted -> action_required');
-- SUBMITTED-NEEDS-SIGNATURE (20261127180517, owner): only the student's signature makes an application Submitted (the phase-4 finding
-- "a SLIT admin Set to Submitted from Action required records no student signature" is closed by it): staff and agents are refused,
-- nothing changes, and the student re-signs (application_student_signs covers the signed resubmission).
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','submitted')$$,'42501',null,'staff do not set Submitted from Action required: only the student, by signing');
select throws_ok($$select public.portal_application_resubmit('43000000-0000-0000-0000-0000000000e6','Fixed','{"method":"electronic","confirmed":true,"authorised":false}')$$,'42501',null,'staff do not resubmit: the student reviews and signs');
select throws_ok($$select public.portal_application_resubmit('43000000-0000-0000-0000-0000000000e6','Fixed the passport','{"method":"electronic","confirmed":true,"authorised":true,"declarationVersion":"1.0"}')$$,'42501',null,'staff do not resubmit even with both declaration confirmations');
select is(pg_temp.q($q$select (select status from public.enrollment_applications where id='43000000-0000-0000-0000-0000000000e6')||'|'||(select count(*) from public.enrollment_application_consents where application_id='43000000-0000-0000-0000-0000000000e6')$q$),'action_required|0','refused: still Action required, no declaration recorded');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select throws_ok($$select public.portal_application_resubmit('43000000-0000-0000-0000-000000000030','Passport replaced')$$,'42501',null,'the agent does not resubmit either: the student signs');
-- fixture only: the student's signed resubmission (the signed path sets portal.signed_submit for its own application) puts 030 back to
-- Submitted, so the offer-letter steps below run as before
reset role;
set local session_replication_role = replica;
insert into public.enrollment_application_status_history(application_id, previous_status, new_status, actor_role, note, tenant_id)
 select id, status, 'submitted', 'student', 'Passport replaced', tenant_id from public.enrollment_applications where id = '43000000-0000-0000-0000-000000000030';
update public.enrollment_applications set status = 'submitted' where id = '43000000-0000-0000-0000-000000000030';
set local session_replication_role = origin;
set local role authenticated;
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000030'),'submitted','fixture: the student''s signed resubmission puts it back to Submitted');
select ok(exists(select 1 from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-000000000030' and new_status='submitted' and note='Passport replaced'),'the resubmission is in the history with its note');
select throws_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-000000000030','upload','LOO.pdf',pg_temp.loo())$$,'42501',null,'an agent cannot issue an offer letter');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-000000000030','upload','LOO.pdf',encode('not a pdf','base64'))$$,'22023',null,'the letter must be a PDF');
select is(public.portal_offer_letter_recipient('43000000-0000-0000-0000-000000000030')->>'kind','agent','started by an agent: the letter goes to the agent');
select is(public.portal_offer_letter_recipient('43000000-0000-0000-0000-000000000036')->>'kind','student','created by staff for the student: the letter goes to the student');
-- COURSE-ENROLMENT-PAUSE (20261208120000) added overloads with p_override_reason first (text, uuid, ...): a positional call with 5+ untyped
-- arguments (or portal_coe_voe_issue with 2) matches both, so the application id is typed here (the app and functions pass named arguments).
select lives_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-000000000030'::uuid,'upload','LOO.pdf',pg_temp.loo(),null,'Welcome aboard')$$,'Send offer letter (upload)');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000030'),'offer_issued','the application is now Offer letter issued');
select is(pg_temp.letter('43000000-0000-0000-0000-000000000030',$q$recipient_kind||'|'||recipient_email$q$),'agent|status-agent@example.test','the letter is stored with the routed recipient');
select is(pg_temp.q($q$select count(*) from public.admission_event_outbox where application_id='43000000-0000-0000-0000-000000000030' and event='offer_letter_issued'$q$)::int,1,'the offer letter email is queued');
select is(pg_temp.q($q$select string_agg(case when signing then 'student:'||state||':'||coalesce(state_reason,'') else recipient_email||':'||(body like '%/agency/applications/43000000-0000-0000-0000-000000000030%' and body not like '%#t=%')::text end, ',' order by signing) from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000030' and event='offer_letter_issued'$q$),'status-agent@example.test:true,student:suppressed:invalid_recipient','OFFER-SIGN: the agent keeps the portal email (never a signing link); the student''s signing copy is suppressed without an address');
select ok(exists(select 1 from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-000000000030' and new_status='offer_issued' and note like 'Offer letter sent to agent status-agent@example.test%'),'the history says who the letter went to');
select throws_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-000000000030','upload','LOO.pdf',pg_temp.loo())$$,'22023',null,'no second letter while one waits for acceptance');
select lives_ok($$select public.portal_offer_letter_resend('43000000-0000-0000-0000-000000000030')$$,'Resend offer letter');
select is(pg_temp.q($q$select count(*) from public.admission_event_outbox where application_id='43000000-0000-0000-0000-000000000030' and event='offer_letter_issued'$q$)::int,2,'the resend queues the email again');
select throws_ok($$select public.portal_offer_accept('43000000-0000-0000-0000-000000000030')$$,'42501',null,'staff record acceptance with Mark offer accepted, not the applicant accept');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select is((public.portal_offer_letter_current('43000000-0000-0000-0000-000000000030'))->>'fileName','LOO.pdf','the agent sees the current letter');
select lives_ok($$select public.portal_offer_accept('43000000-0000-0000-0000-000000000030')$$,'the agent accepts the offer for the student');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000030'),'offer_accepted','accepting moves the application to Offer accepted');
select is(pg_temp.letter('43000000-0000-0000-0000-000000000030',$q$(accepted_at is not null)::text||'|'||accepted_via$q$),'true|portal','the acceptance time and channel are recorded on the letter');
select throws_ok($$select public.portal_offer_accept('43000000-0000-0000-0000-000000000030')$$,'22023',null,'an accepted offer cannot be accepted again');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000035','submitted')$$,'42501',null,'an agent has no staff status command');
select throws_ok($$select public.portal_submit_v2('43000000-0000-0000-0000-000000000035',0,'p0804-resubmit','{}')$$,'PT409',null,'portal_submit_v2 still submits drafts only (the resubmit command handles Action required)');
select throws_ok($$update public.enrollment_applications set status='enrolled' where id='43000000-0000-0000-0000-000000000035'$$,'42501',null,'a direct status write by an agent is refused');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000014';
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000035','submitted')$$,'42501',null,'an agency admin has no staff status command');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','submitted')$$,'42501',null,'offer_accepted cannot go back to submitted without the student''s signature (Set to Submitted, SUBMITTED-NEEDS-SIGNATURE)');
select lives_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','coe_issued')$$,'offer_accepted -> coe_issued');
select lives_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','awaiting_induction')$$,'coe_issued -> awaiting_induction (AWAITING-INDUCTION 20261207220000)');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000030','withdrawn')$$,'22023',null,'awaiting induction withdraws only with a reason');
-- Staff mark an offer accepted (e.g. by email) with a note; a declaration mismatch needs a note to issue the letter.
select lives_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-000000000036','template','Offer.pdf',pg_temp.loo())$$,'Send offer letter (template) to a student');
select is(pg_temp.letter('43000000-0000-0000-0000-000000000036',$q$recipient_kind||'|'||recipient_email$q$),'student|direct.student@example.test','the letter goes to the student');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000036','offer_accepted','Accepted by email on 12 Nov')$$,'22023',null,'staff cannot mark an offer accepted: only the recipient accepts (20261113280000)');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000036'),'offer_issued','the offer stays issued until the recipient accepts');
select ok(not exists(select 1 from public.application_status_transitions where action_key='mark_accepted'),'there is no manual Mark offer accepted');
select throws_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-000000000037','upload','LOO.pdf',pg_temp.loo())$$,'22023',null,'a declaration mismatch stops the letter without a note');
select lives_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-000000000037'::uuid,'upload','LOO.pdf',pg_temp.loo(),null,'','Checked with the student by phone')$$,'staff can issue it with a note');
select ok(exists(select 1 from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-000000000037' and new_status='offer_issued' and note like '%Declaration mismatch accepted: Checked with the student by phone%'),'the override note is in the history');
-- Legacy rows move forward only; a reminder keeps the status.
select lives_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000031','action_required','Need the visa')$$,'a legacy under_review row moves forward');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000032','submitted')$$,'42501',null,'a legacy under_review row cannot move back to submitted without the student''s signature');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000033','offer_accepted','Accepted by phone')$$,'22023',null,'a legacy offer_issued row is accepted only by the recipient');
select throws_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000034','under_review')$$,'22023',null,'a legacy offer_issued row cannot move back to under_review');
select lives_ok($$select public.portal_application_reminder('43000000-0000-0000-0000-000000000035','Please upload the passport')$$,'Send reminder on Action required');
select is(pg_temp.q($q$select count(*) from public.admission_event_outbox where application_id='43000000-0000-0000-0000-000000000035' and event='action_required_reminder'$q$)::int,1,'the reminder email is queued');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000035'),'action_required','a reminder keeps the status');
select throws_ok($$select public.portal_application_reminder('43000000-0000-0000-0000-000000000036')$$,'22023',null,'no reminder outside Action required');
reset role;
select is(jsonb_array_length(public.application_status_workflow()->'statuses'),14,'the catalogue lists every status (Active since APP-ACTIVE-STATUS, Awaiting induction since 20261207220000, Draft – Awaiting Student Signature since 20261221140000)');
select is((select s->>'label' from jsonb_array_elements(public.application_status_workflow()->'statuses') s where s->>'value'='offer_issued'),'Offer letter issued','the new status label');
select is((select string_agg(x->>'action', ',' order by (x->>'sort')::int) from jsonb_array_elements(public.application_status_workflow()->'actions') x where x->>'from'='submitted' and x->>'actor'='staff' and x->>'action' not like 'set_%'),'issue_offer,action_required,withdraw,reject','Submitted offers Issue offer letter, Action required, Withdraw, Reject (plus the Admin Set to moves)');
select is((select count(*)::int from jsonb_array_elements_text(public.tenant_config_defaults('workflow')->'statuses') x where x='under_review'),0,'the default workflow does not list the legacy status');
select is((select count(*)::int from jsonb_array_elements(public.tenant_config_defaults('workflow')->'transitions') t where t->>'to'='offer_issued'),1,'new tenant workflows reach Offer letter issued from Submitted');
select lives_ok($$select public.tenant_config_validate('workflow', public.tenant_config_defaults('workflow'))$$,'the default workflow passes the existing validator');
select is(public.portal_status_label('coe_issued'),'CoE / VoE issued','coe_issued reads "CoE / VoE issued" in notification text');
select is(public.portal_status_label('action_required'),'Action required','labels come from the catalogue');
-- Migration 20261113270000: offer letter templates. One registry; values from the application, the chosen course / intake and its
-- fee setup (an intake's fees override the course's); unmapped tokens keep a template inactive; Send needs every required detail.
reset role;
insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('loo-course', 'loo-course', 'BSB50120', 'Diploma of Business', 'Published', '0803', '511111', 'Certificate III');
-- COURSE-NEEDS-STAFF (20261210160000): an offer needs the course to have an active trainer and an active room
insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('7f000000-0000-0000-0000-0000000004a1', 'ZZ', 'P4 course trainer', 'zz.p4.course.trainer@example.test', 'active');
insert into public.course_trainers(course_id, staff_id, status, source) values ('loo-course', '7f000000-0000-0000-0000-0000000004a1', 'confirmed', 'manual');
insert into public.course_default_rooms(course_id, room_id) select 'loo-course', k.id from public.classrooms k where k.is_active order by k.name limit 1;
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('53000000-0000-0000-0000-0000000000f1', 'loo-course', '2027-02-03', '2028-02-02', 'February 2027');
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,student_email,student_name,data) values
 ('43000000-0000-0000-0000-0000000000f0','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','loo.student@example.test','Asha Patel',
  '{"values":{"title":"ms","first_name":"ASHA","middle_name":"rani","last_name":"o''neil-smith","dob":"2001-04-12","nationality":"India","passport_number":"N1234567","au_street":"1 Example St","au_suburb":"Melbourne","au_state":"VIC","au_zip":"3000"}}'),
 ('43000000-0000-0000-0000-0000000000f1','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','loo.two@example.test','Ravi Kumar',
  '{"values":{"first_name":"Ravi","last_name":"Kumar","dob":"2000-01-31","nationality":"India"}}');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-0000000000f0' then 'submitted' when '43000000-0000-0000-0000-0000000000f1' then 'submitted' end where id::text in ('43000000-0000-0000-0000-0000000000f0','43000000-0000-0000-0000-0000000000f1'); set local session_replication_role = origin;
select set_config('portal.draft_command','43000000-0000-0000-0000-0000000000f0',true);
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values ('43000000-0000-0000-0000-0000000000f0','loo-course','BSB50120','Diploma of Business','53000000-0000-0000-0000-0000000000f1');
select set_config('portal.draft_command','43000000-0000-0000-0000-0000000000f1',true);
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values ('43000000-0000-0000-0000-0000000000f1','loo-course','BSB50120','Diploma of Business','53000000-0000-0000-0000-0000000000f1');
select set_config('portal.draft_command','',true);
insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee) values ('loo-course', null, 14000, 250), ('loo-course', '53000000-0000-0000-0000-0000000000f1', 14500, null);
insert into hr.sign_templates(id, name, title, body_html, kind, audience, category, created_by) values
 ('73000000-0000-0000-0000-0000000000a1','LOO standard','Letter of offer','<p>Dear {{student.full_name}}, born {{student.dob}}. {{course.name}} ({{course.cricos}}) from {{course.start_date}}. Tuition {{fees.tuition}}, material {{fees.material}}. Orientation {{course.orientation}}. Conditions {{offer.conditions}}. Page {{page.number}} of {{page.total}}.</p>',
  'text','student','student_offer_letter','33000000-0000-0000-0000-000000000002'),
 ('73000000-0000-0000-0000-0000000000a2','LOO old','Letter of offer','<p>Dear $[dogField], {example2:inline} [Page Number] [optional note] {{student.dob|shout}}</p>','text','student','student_offer_letter','33000000-0000-0000-0000-000000000002');
select is(public.letter_format_name('ASHA o''neil-smith'),'Asha O''Neil-Smith','names print in Title Case, also after an apostrophe or hyphen');
insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('loo-c2', 'loo-c2-public-slug', 'LOOC2', 'Slug course', 'Published', '0803', '511111', 'Certificate III');
select is(public.letter_course_id('loo-c2-public-slug', 'LOOC2'),'loo-c2','a course row holding the public slug resolves to the course setup (20261113290000)');
select is(cardinality(public.letter_template_unmapped('<p>$[dogField] {example2:inline} [Page Number] [optional note] {{student.dob|shout}} {{foo.bar}} {{student.dob|upper}}</p>')),5,'old placeholders, an unknown variable and an unknown modifier are unmapped');
select ok(not ('[optional note]' = any(public.letter_template_unmapped('<p>[Page Number] [optional note]</p>'))),'other text in square brackets stays text');
select ok(hr.rich_html_problem('<p><img src="https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/template-assets/default/'||gen_random_uuid()||'.png"></p>') is null,'a picture in template-assets is allowed in a template');
select ok(hr.rich_html_problem('<p><img src="https://evil.example/logo.png"></p>') is not null,'a picture from another site is refused');
select is((select status from hr.sign_templates where id='73000000-0000-0000-0000-0000000000a2'),'archived','a template with unmapped tokens is saved inactive');
select is((select status from hr.sign_templates where id='73000000-0000-0000-0000-0000000000a1'),'active','a fully mapped template stays active');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
create temporary view loo_v as select public.portal_letter_values('43000000-0000-0000-0000-0000000000f0') v;
select is((select v->'values'->'student.full_name'->>'value' from loo_v),'Ms Asha Rani O''Neil-Smith','full name = title + given + middle + family, Title Case');
select is((select v->'values'->'student.dob'->>'value' from loo_v),'12/04/2001','date of birth as DD/MM/YYYY');
select is((select v->'values'->'student.passport_number'->>'value' from loo_v),'N1234567','passport number from the final answers');
select is((select v->'values'->'student.nationality'->>'value' from loo_v),'India','nationality');
select is((select v->'values'->'student.address'->>'value' from loo_v),'1 Example St, Melbourne VIC 3000','address with the empty line 2 left out');
select is((select v->'values'->'course.name'->>'value' from loo_v),'Diploma of Business','course from the course setup');
select is((select v->'values'->'course.intake'->>'value' from loo_v),'February 2027','the intake chosen on the application');
select is((select v->'values'->'course.start_date'->>'value' from loo_v),'03/02/2027','the intake''s start date');
select is((select v->'values'->'fees.tuition'->>'value' from loo_v),'AUD$14,500.00','the intake''s tuition overrides the course''s');
select is((select v->'values'->'fees.enrolment'->>'value' from loo_v),'AUD$250.00','the course''s enrolment fee where the intake sets none');
select is((select v->'values'->'fees.total'->>'value' from loo_v),'AUD$14,750.00','total fees');
select ok((select (v->'values'->'course.cricos'->>'missing')::boolean from loo_v),'an empty CRICOS code is missing');
select ok((select v->'values'->'fees.tuition'->>'source' from loo_v) like '%for intake February 2027%','the source says which fee setup it came from');
select ok(exists(select 1 from jsonb_array_elements(public.letter_templates()) t where t->>'id'='73000000-0000-0000-0000-0000000000a2' and t->'unmapped' ? '$[dogField]'),'the template list shows the unmapped tokens');
select throws_ok($$select public.letter_template_set_active('73000000-0000-0000-0000-0000000000a2', true)$$,'22023',null,'a template with unmapped tokens cannot be made active');
-- OFFER-AUTOFILL (20261207290000): nothing is typed in but the orientation date; a missing course detail blocks Send; the orientation date
-- is required, not in the past and before the start date; the Stripe deposit is the course's stored deposit.
select throws_ok($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo())$$,'22023',null,'Send is refused while a course detail (CRICOS, material fee) is missing');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),'[{"key":"course.cricos","mode":"letter","value":"0101234"}]')$$,'six digits and a letter','OFFER-LETTER-OVERRIDES a CRICOS code typed for the letter is checked as the course field is; a value typed in for a course detail is refused');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),'[{"key":"fees.material","mode":"blank"}]')$$,'Enter the material fee','OFFER-LETTER-OVERRIDES a missing fee cannot be left blank: it is typed for the letter or set in the course');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),'[{"key":"student.passport_number","mode":"source","value":"X1"}]')$$,'cannot be typed in on the offer letter','nor saved to its source from the letter');
reset role;
-- OFFER-LETTER-OVERRIDES (20261221130000): the course keeps no CRICOS code (typed on the letter below) and no duration
update public.cms_courses set duration = '', cricos_duration_weeks = 52 where id = 'loo-course';
update public.course_fee_setups set material_fee = 500 where course_id = 'loo-course';
-- fixture only: the intake starts two months from today, so the orientation checks do not depend on the date the suite runs
update public.course_intakes set start_date = (now() at time zone public.institution_tz())::date + 60, end_date = (now() at time zone public.institution_tz())::date + 425 where id = '53000000-0000-0000-0000-0000000000f1';
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
-- PAYMENT-CHARTS (client clarification 1, 2026-12-09): the initial fees are the Application / Enrolment fee + the Material fee of the course
-- (never a typed or separate deposit figure); the stored deposit no longer counts.
reset role;
update public.course_fee_setups set deposit = 2000 where course_id = 'loo-course';
select is((public.application_letter_values('43000000-0000-0000-0000-0000000000f0')->'values'->'fees.deposit'->>'raw')::numeric, 750::numeric,'the initial fees are the enrolment fee (250) + the material fee (500), not the stored deposit');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo())$$,'missing: .*Orientation day','the orientation date is required when the letter prints it');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date - 1)::text,'mode','letter')))$$,'orientation date cannot be in the past','an orientation date in the past is refused (Melbourne)');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((select start_date from public.course_intakes where id='53000000-0000-0000-0000-0000000000f1'))::text,'mode','letter')))$$,'orientation date must be before the course start date','an orientation date on the start date is refused');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((select start_date from public.course_intakes where id='53000000-0000-0000-0000-0000000000f1') + 10)::text,'mode','letter')))$$,'orientation date must be before the course start date','an orientation date after the start date is refused');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),'[{"key":"course.orientation","raw":"2027-13-45","mode":"letter"}]')$$,'as a date','an orientation date that is not a date is refused');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739C','mode','letter')),'','','','{"amount":2500,"currency":"AUD"}')$$,'must equal the initial deposit','a payment other than the stored deposit is refused');
select throws_ok($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',9,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter')))$$,'40001',null,'a preview of another template version is refused');
select is(public.portal_offer_conditions('43000000-0000-0000-0000-0000000000f0'),'','no offer conditions yet (the letter prints Nil)');
select throws_ok($$select public.portal_offer_conditions_set('43000000-0000-0000-0000-0000000000f0', repeat('x', 2001))$$,'22023',null,'offer conditions are at most 2,000 characters');
select is(public.portal_offer_conditions_set('43000000-0000-0000-0000-0000000000f0', '  Provide your IELTS result before the start date.  '),'Provide your IELTS result before the start date.','Change conditions saves the text on the application');
select is(pg_temp.q($q$select count(*) from public.portal_audit_log where application_id='43000000-0000-0000-0000-0000000000f0' and action='offer_conditions_set'$q$)::int,1,'changing the offer conditions is audited');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739C','mode','letter'),jsonb_build_object('key','course.name','value','Other name','mode','letter')))$$,'Course name is already filled','OFFER-LETTER-OVERRIDES a value the course has is never changed on the letter');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739C','mode','letter'),jsonb_build_object('key','fees.oshc','value','600','mode','letter')))$$,'OSHC is not used on this offer letter','OFFER-LETTER-OVERRIDES a typed value the letter does not print is refused');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739C','mode','letter'),jsonb_build_object('key','fees.deposit','value','100','mode','letter')))$$,'already filled','OFFER-LETTER-OVERRIDES the initial fees are typed only when the course has none');
-- DYNAMIC-DOCUMENTS release 4: the offer letter's own question is answered before Send (tried and undone: the letter below is as before).
reset role;
create temp table loo_was as select body_html from hr.sign_templates where id = '73000000-0000-0000-0000-0000000000a1';
update hr.sign_templates set body_html = body_html || '<p>Start on: {{x_start_day}}</p>', form = '{"added":[{"key":"x_start_day","label":"Start day","type":"date","required":true,"by":"staff","step":"after 1"}]}' where id = '73000000-0000-0000-0000-0000000000a1';
create function pg_temp.loo_try() returns void language plpgsql as $f$ begin perform public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739c','mode','letter'),jsonb_build_object('key','x_start_day','raw','2027-02-15','value','anything','mode','letter')),'','','','{"amount":750,"currency":"AUD"}'); raise exception 'issued %', pg_temp.letter('43000000-0000-0000-0000-0000000000f0', $q$(variable_values->>'x_start_day') || ' ' || (select m->>'label' from jsonb_array_elements(manual_values) m where m->>'key' = 'x_start_day')$q$); end $f$;
set local role authenticated;
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739c','mode','letter')),'','','','{"amount":750,"currency":"AUD"}')$$, 'missing: .*Start day', 'DYNAMIC-DOCUMENTS letters: Send waits for the answer');
select throws_imatching($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739c','mode','letter'),jsonb_build_object('key','x_start_day','raw','soon','mode','letter')),'','','','{"amount":750,"currency":"AUD"}')$$, 'Start day', 'DYNAMIC-DOCUMENTS letters: a wrong answer is refused on the server');
select throws_imatching($$select pg_temp.loo_try()$$, 'issued 15/02/2027 Start day', 'DYNAMIC-DOCUMENTS letters: the answer is printed and kept with the letter');
reset role;
update hr.sign_templates set body_html = (select body_html from loo_was), form = null where id = '73000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select lives_ok($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f0','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo(),jsonb_build_array(jsonb_build_object('key','course.orientation','raw',((now() at time zone public.institution_tz())::date + 7)::text,'mode','letter'),jsonb_build_object('key','course.cricos','value','112739c','mode','letter')),'Typed conditions','Welcome','','{"amount":750,"currency":"AUD"}')$$,'OFFER-LETTER-OVERRIDES Send with the orientation date and the missing CRICOS code typed for this letter: every other value from its source');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-0000000000f0'),'offer_issued','the application is Offer letter issued');
select is(pg_temp.letter('43000000-0000-0000-0000-0000000000f0',$q$template_name||'|'||template_version||'|'||(select string_agg(m->>'key',',' order by m->>'key') from jsonb_array_elements(manual_values) m)||'|'||(variable_values->>'course.cricos')||'|'||(variable_values->>'fees.material')||'|'||payment_amount_cents||'|'||(variable_values->>'course.orientation' = to_char((now() at time zone public.institution_tz())::date + 7,'DD/MM/YYYY'))::text$q$),'LOO standard|1|course.cricos,course.orientation|112739C|AUD$500.00|75000|true','the letter keeps the source values, the orientation date and the CRICOS code as entered, and the initial fees from the course''s fees as the Stripe amount');
select ok(exists(select 1 from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-0000000000f0' and new_status='offer_issued'
  and note like '%(template "LOO standard" v1)%Entered: Orientation day %Initial fees (enrolment and material) AUD 750.00, sent in a separate email with the pay link after signing (nothing is paid at signing)%' and note not like '%Filled by hand%'),'the status history names the orientation date and the initial fees (a separate email with the pay link; nothing paid at signing)');
select is(pg_temp.q($q$select coalesce(cricos, '') from public.cms_courses where id = 'loo-course'$q$),'','OFFER-LETTER-OVERRIDES the typed CRICOS code is not written to the course');
select is(pg_temp.letter('43000000-0000-0000-0000-0000000000f0',$q$(select (m->>'override') || '|' || (m->>'raw') || '|' || (m->>'value') || '|' || ((m->>'by') is not null and (m->>'at') is not null)::text from jsonb_array_elements(manual_values) m where m->>'key' = 'course.cricos')$q$),'true|112739C|112739C|true','OFFER-LETTER-OVERRIDES the typed value is kept on the letter''s snapshot with who and when');
select ok(exists(select 1 from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-0000000000f0' and new_status='offer_issued'
  and note like '%Offer letter sent with manually entered: CRICOS course code%' and note not like '%112739C%'),'OFFER-LETTER-OVERRIDES the history names the typed details, never their values');
select is(pg_temp.letter('43000000-0000-0000-0000-0000000000f0',$q$variable_values->>'offer.conditions'$q$),'Provide your IELTS result before the start date.','the letter prints the application''s offer conditions (a text sent with the letter is ignored)');
select ok(not public.offer_letter_default_layout(3) @> '[{"type":"choice"}]' and public.offer_letter_default_layout(3) @> '[{"type":"signature"},{"type":"date"}]','the default signing layout has no "elect to pay more" answer');
select lives_ok(format($$select public.portal_offer_letter_sign_layout(%L, '[{"type":"signature","page":1,"x":0.3,"y":0.7,"w":0.3,"h":0.05,"label":"Student signature"},{"type":"choice","page":1,"x":0.5,"y":0.6,"w":0.2,"h":0.03,"label":"I elect to pay more than the required pre-paid fee"}]')$$, pg_temp.letter('43000000-0000-0000-0000-0000000000f0','id::text')),'a layout from an old page with a YES / NO answer is accepted');
select is(pg_temp.letter('43000000-0000-0000-0000-0000000000f0',$q$(select string_agg(f->>'type', ',' order by f->>'type') from jsonb_array_elements(sign_layout) f)$q$),'signature','the YES / NO answer is left out of the stored layout');
select is(public.portal_offer_letter_current('43000000-0000-0000-0000-0000000000f0')->>'templateVersion','1','the current letter shows its template version');
-- Fill and save to source: written where the variable comes from, only where allowed, and audited.
select throws_ok($$select public.portal_letter_save_to_source('43000000-0000-0000-0000-0000000000f1','student.passport_number','P7654321')$$,'42501',null,'a signed application is not changed by Save to source: Action required, the student corrects and signs (SIGNED-APPLICATION)');
select isnt(public.portal_letter_values('43000000-0000-0000-0000-0000000000f1')->'values'->'student.passport_number'->>'value','P7654321','the letter value is not taken from a refused save');
select isnt(pg_temp.q($q$select public.application_values('43000000-0000-0000-0000-0000000000f1')->>'passport_number'$q$),'P7654321','the signed application''s answer is unchanged');
select throws_ok($$select public.portal_letter_save_to_source('43000000-0000-0000-0000-0000000000f1','student.full_name','Someone')$$,'42501',null,'a computed variable cannot be saved to a source');
select throws_ok($$select public.portal_letter_save_to_source('43000000-0000-0000-0000-0000000000f1','fees.material','abc')$$,'22023',null,'an amount must be a number');
select lives_ok($$select public.portal_letter_save_to_source('43000000-0000-0000-0000-0000000000f1','fees.material','AUD$500')$$,'save a material fee to the fee setup');
select is(public.portal_letter_values('43000000-0000-0000-0000-0000000000f1')->'values'->'fees.material'->>'value','AUD$500.00','the intake''s fee setup now has the material fee');
select is(public.portal_letter_values('43000000-0000-0000-0000-0000000000f1')->'values'->'fees.tuition'->>'value','AUD$14,500.00','saving one fee keeps the others');
select lives_ok($$select public.portal_letter_save_to_source('43000000-0000-0000-0000-0000000000f1','institute.abn','12 345 678 901')$$,'save the institute ABN to the settings');
select is(public.portal_letter_values('43000000-0000-0000-0000-0000000000f1')->'values'->'institute.abn'->>'value','12 345 678 901','the ABN now comes from the settings');
select is(pg_temp.q($q$select count(*) from public.portal_audit_log where application_id='43000000-0000-0000-0000-0000000000f1' and action='letter_value_saved_to_source'$q$)::int,2,'each save to source is audited (the refused one is not saved)');
select lives_ok($$select public.letter_template_set_active('73000000-0000-0000-0000-0000000000a1', false)$$,'a template can be made inactive');
select throws_ok($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f1','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo())$$,'22023',null,'an inactive template cannot be used');
select lives_ok($$select public.letter_template_set_active('73000000-0000-0000-0000-0000000000a1', true)$$,'a mapped template can be made active again');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select throws_ok($$select public.portal_letter_values('43000000-0000-0000-0000-0000000000f1')$$,'42501',null,'an agent cannot read the letter values');
select throws_ok($$select public.portal_letter_save_to_source('43000000-0000-0000-0000-0000000000f1','student.passport_number','X1')$$,'42501',null,'an agent cannot save to source');
select throws_ok($$select public.portal_offer_conditions_set('43000000-0000-0000-0000-0000000000f1','x')$$,'42501',null,'an agent cannot change the offer conditions');
select throws_ok($$select public.portal_offer_letter_issue_template('43000000-0000-0000-0000-0000000000f1','73000000-0000-0000-0000-0000000000a1',1,'Offer.pdf',pg_temp.loo())$$,'42501',null,'an agent cannot issue a letter');
select throws_ok($$select public.letter_template_set_active('73000000-0000-0000-0000-0000000000a1', false)$$,'42501',null,'an agent cannot change a template');
reset role;
-- Migration 20261113280000: change_application_status (transition, active, not automatic, role, access, reason), notify, undo, enrol;
-- admins write the configuration (audited), guards keep it consistent.
reset role;
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data) values
 ('43000000-0000-0000-0000-0000000000e0','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-0000000000e1','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-0000000000e2','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-0000000000e3','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-0000000000e4','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}'),
 ('43000000-0000-0000-0000-0000000000e5','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-0000000000e0' then 'submitted' when '43000000-0000-0000-0000-0000000000e1' then 'submitted' when '43000000-0000-0000-0000-0000000000e2' then 'submitted' when '43000000-0000-0000-0000-0000000000e3' then 'submitted' when '43000000-0000-0000-0000-0000000000e4' then 'coe_issued' when '43000000-0000-0000-0000-0000000000e5' then 'submitted' end where id::text in ('43000000-0000-0000-0000-0000000000e0','43000000-0000-0000-0000-0000000000e1','43000000-0000-0000-0000-0000000000e2','43000000-0000-0000-0000-0000000000e3','43000000-0000-0000-0000-0000000000e4','43000000-0000-0000-0000-0000000000e5'); set local session_replication_role = origin;
-- fixture only: e5 was signed by the student when submitted (its signed version), so an Undo back to Submitted keeps that signature (SUBMITTED-NEEDS-SIGNATURE)
insert into public.enrollment_application_versions(application_id, version, snapshot) values ('43000000-0000-0000-0000-0000000000e5', 1, '{}');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select ok('Admin' = any(public.application_caller_roles()),'a CMS admin''s role is Admin');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e0','reject','{}')$$,'22023',null,'Reject needs a reason');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e0','reject',jsonb_build_object('reason_id',(select id from public.status_reasons where status='withdrawn' and label='Student request')))$$,'22023',null,'a reason of another status is refused');
select lives_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e0','reject',jsonb_build_object('reason_id',(select id from public.status_reasons where status='rejected' and label='Course or intake full'),'note','February is full'))$$,'Reject with a reason');
select is((select new_status||'|'||action_key||'|'||reason||'|'||note from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-0000000000e0' order by created_at desc limit 1),
  'rejected|reject|Course or intake full|Course or intake full — February is full','the history records the action, the reason and the note');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e1','action_required',jsonb_build_object('reason_id',(select id from public.status_reasons where status='action_required' and is_other)))$$,'22023',null,'"Other" needs its text');
select lives_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e1','action_required',jsonb_build_object('reason_id',(select id from public.status_reasons where status='action_required' and is_other),'reason_text','Upload the visa grant'))$$,'Action required with Other and its text');
select is((select reason from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-0000000000e1' order by created_at desc limit 1),'Upload the visa grant','the Other text is the reason');
select lives_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e2','reject',jsonb_build_object('reason_id',(select id from public.status_reasons where status='rejected' and is_active and not is_other order by sort limit 1),'notify',false))$$,'Reject without notifying');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e3','withdraw',jsonb_build_object('reason_id',(select id from public.status_reasons where status='withdrawn' and label='Student request')))$$,'42501',null,'WITHDRAW-BEFORE-ACCEPT: Withdraw is not a SLIT staff action');
select is(pg_temp.q($q$select count(*) from public.admission_event_outbox where application_id='43000000-0000-0000-0000-0000000000e2'$q$)::int,0,'"Notify student/agent" unticked: no email is queued');
select is(pg_temp.q($q$select count(*) from public.admission_event_outbox where application_id='43000000-0000-0000-0000-0000000000e0'$q$)::int,1,'ticked (the default): the email is queued');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-000000000036','accept_offer','{}')$$,'22023',null,'accepting an offer is automatic, never a staff action');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e3','issue_offer','{}')$$,'22023',null,'Issue offer letter goes through its own command (it needs the letter)');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e3','enrol','{}')$$,'22023',null,'an action of another status is refused');
-- Enrolled is set automatically when the CoE / VoE is recorded (never chosen by staff); Enrolled offers Withdraw, plus the Admin Set to moves
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e4','enrol','{"enrolment_date":"2027-02-03","note":"Orientation done"}')$$,'22023',null,'Mark as enrolled is automatic (when the CoE / VoE is recorded), never chosen');
select isnt((select new_status||'|'||coalesce(payload->>'enrolment_date', '') from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-0000000000e4' order by created_at desc limit 1),'enrolled|2027-02-03','refused: no Enrolled row in the history');
select is((select string_agg(x->>'action', ',') from jsonb_array_elements(public.application_status_workflow()->'actions') x where x->>'from'='enrolled' and x->>'action' not like 'set\_%'),null,'WITHDRAW-BEFORE-ACCEPT: Enrolled offers no Withdraw (only the Admin Set to moves)');
select is((select string_agg(x->>'action', ',' order by (x->>'sort')::int) from jsonb_array_elements(public.application_status_workflow()->'actions') x where x->>'from'='offer_accepted' and not (x->>'automatic')::boolean and x->>'action' not like 'set_%'),'issue_coe,reject','WITHDRAW-BEFORE-ACCEPT: Offer accepted offers Issue CoE / VoE and Reject, no Withdraw (plus the Admin Set to moves)');
select is((select count(*)::int from jsonb_array_elements(public.application_status_workflow()->'actions') x where x->>'from' in ('rejected','withdrawn') and x->>'action' not like 'set_%'),0,'Rejected and Withdrawn are final (only the Admin Set to moves leave them)');
select lives_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e5','reject',jsonb_build_object('reason_id',(select id from public.status_reasons where status='rejected' and label='Course or intake full')))$$,'a reject to undo');
select lives_ok($$select public.revert_application_status('43000000-0000-0000-0000-0000000000e5')$$,'Undo within the toast''s time');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-0000000000e5'),'submitted','undone: back to Submitted');
select is(pg_temp.q($q$select count(*) from public.notification_deliveries where application_id='43000000-0000-0000-0000-0000000000e5' and state='pending'$q$)::int,0,'no email of the undone change is left to send');
select throws_ok($$select public.revert_application_status('43000000-0000-0000-0000-0000000000e5')$$,'22023',null,'an undo cannot be undone');
select throws_ok($$update public.enrollment_applications set status='rejected' where id='43000000-0000-0000-0000-0000000000e3'$$,'42501',null,'a direct status write by an admin is refused (only the commands change it)');
-- The configuration: admins write it, every change is audited, the guards hold.
select lives_ok($$update public.application_statuses set label='Submitted for review' where value='submitted'$$,'an admin renames a status');
select is(public.portal_status_label('submitted'),'Submitted for review','the new label is used at once');
select ok(exists(select 1 from public.status_config_audit where table_name='application_statuses' and row_key='submitted' and after->>'label'='Submitted for review' and changed_by='33000000-0000-0000-0000-000000000002'),'the change is audited with who made it');
select is(jsonb_array_length(public.status_config_history('application_statuses'))>0,true,'the History link reads the audit');
select lives_ok($$update public.application_statuses set label='Submitted' where value='submitted'$$,'and back');
select throws_ok($$update public.application_statuses set is_active=false where value='submitted'$$,'23503',null,'a status in use cannot be deactivated');
select throws_ok($$update public.application_statuses set value='sent' where value='submitted'$$,'22023',null,'a status key cannot change');
select throws_ok($$update public.application_status_transitions set is_primary=true where from_status='submitted' and action_key='reject'$$,'23505',null,'one primary action per status');
select throws_ok($$update public.application_status_transitions set is_active=false where from_status='offer_issued' and action_key='accept_offer'$$,'42501',null,'automatic moves are locked');
select lives_ok($$update public.application_status_transitions set is_active=false where from_status='submitted' and action_key='action_required'$$,'an admin turns a transition off');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e3','action_required','{}')$$,'22023',null,'a transition that is off is refused');
select lives_ok($$update public.application_status_transitions set is_active=true where from_status='submitted' and action_key='action_required'$$,'and on again');
select lives_ok($$insert into public.status_reasons(status,label,sort) values ('rejected','Late application',60)$$,'an admin adds a reason');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select ok(not ('Admin' = any(public.application_caller_roles())) and 'agent' = any(public.application_caller_roles()),'an agent''s role is agent');
select throws_ok($$select public.change_application_status('43000000-0000-0000-0000-0000000000e3','reject',jsonb_build_object('reason_id',(select id from public.status_reasons where status='rejected' and label='Course or intake full')))$$,'42501',null,'an agent''s role is not allowed to reject');
select throws_ok($$insert into public.status_reasons(status,label) values ('rejected','Agent reason')$$,'42501',null,'an agent cannot add a reason');
select is((select count(*)::int from (select 1 from public.application_statuses) x),14,'an agent reads the statuses (14 with Active, Awaiting induction and Draft – Awaiting Student Signature)');
update public.application_statuses set label='Hacked' where value='draft';
select is(public.portal_status_label('draft'),'Draft','an agent''s update changes nothing');
select is((select count(*)::int from public.status_config_audit),0,'an agent cannot read the audit');
reset role;
-- Migration 20261113320000: packaged offers (a value set per course), the course name without its code, institute details from the
-- Website settings, the agent's copy (CC) recorded in the status history.
reset role;
insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('pk-a', 'pk-a', 'PKA1', 'PKA1 Certificate III in Packaging', 'Published', '0803', '511111', 'Certificate III'), ('pk-b', 'pk-b', 'PKB2', 'Diploma of Packaging', 'Published', '0803', '511111', 'Certificate III');
-- COURSE-NEEDS-STAFF (20261210160000): an offer needs the course to have an active trainer and an active room
insert into public.course_trainers(course_id, staff_id, status, source) values ('pk-a', '7f000000-0000-0000-0000-0000000004a1', 'confirmed', 'manual'), ('pk-b', '7f000000-0000-0000-0000-0000000004a1', 'confirmed', 'manual');
insert into public.course_default_rooms(course_id, room_id) select c.id, (select k.id from public.classrooms k where k.is_active order by k.name limit 1) from unnest(array['pk-a', 'pk-b']) c(id);
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('53000000-0000-0000-0000-0000000000a1', 'pk-a', '2027-02-01', '2027-12-17', 'February 2027'),
 ('53000000-0000-0000-0000-0000000000a2', 'pk-b', '2028-02-07', '2029-02-02', 'February 2028');
insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee) values ('pk-a', null, 14000, 250), ('pk-b', null, 16000, 250);
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,student_email,data) values
 ('43000000-0000-0000-0000-0000000000c0','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','pk.student@example.test','{"values":{"first_name":"Pack","last_name":"Age"}}');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-0000000000c0' then 'submitted' end where id::text in ('43000000-0000-0000-0000-0000000000c0'); set local session_replication_role = origin;
select set_config('portal.draft_command','43000000-0000-0000-0000-0000000000c0',true);
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, created_at) values
 ('43000000-0000-0000-0000-0000000000c0','pk-a','PKA1','PKA1 Certificate III in Packaging','53000000-0000-0000-0000-0000000000a1', now() - interval '1 minute'),
 ('43000000-0000-0000-0000-0000000000c0','pk-b','PKB2','Diploma of Packaging','53000000-0000-0000-0000-0000000000a2', now());
select set_config('portal.draft_command','',true);
create temporary view pk_v as select public.application_letter_values('43000000-0000-0000-0000-0000000000c0') v;
select is((select v->'values'->'course.name'->>'value' || '|' || (v->'values'->'course.code_and_name'->>'value') from pk_v),'Certificate III in Packaging|PKA1 Certificate III in Packaging','the course name drops its code; code and name print the code once');
select is((select jsonb_array_length(v->'courses') from pk_v),2,'one value set per course of the application');
select is((select (v->'courses'->1->'course.code_and_name'->>'value') || '|' || (v->'courses'->1->'fees.total'->>'value') from pk_v),'PKB2 Diploma of Packaging|AUD$16,000.00','the second course has its own course and fee values (MC-7: the application fee is paid with the first course only)');
select is((select v->'values'->'fees.combined_total'->>'value' from pk_v),'AUD$30,250.00','the combined total of the courses (MC-7)');
select is((select (v->'values'->'offer.first_start_date'->>'value') || '|' || (v->'values'->'offer.last_end_date'->>'value') from pk_v),'01/02/2027|05/02/2029','first start and last end across the courses');
select ok((select (v->'values'->'course.campus'->>'value') <> '' and (v->'values'->'course.campus'->>'source') like 'Website settings%' from pk_v),'without a campus the location is the head office address');
select ok((select (v->'values'->'institute.legal_name'->>'value') <> '' and (v->'values'->'institute.abn'->>'value') <> '' from pk_v),'the legal name and ABN come from the Website settings');
select is(cardinality(public.letter_template_unmapped('<p>{{#each courses}}</p><p>{{course.code_and_name}}</p><p>{{/each}}</p><p>{{#if multiple_courses}}</p><p>{{fees.combined_total}}</p><p>{{/if}}</p>')),0,'the block markers are allowed');
select is(public.letter_template_keys('<p>{{#each courses}}</p><p>{{course.name}}</p><p>{{/each}}</p>'),array['course.name'],'the block markers are not variables');
-- The letter seeds (20261113300000 / 20261113320000) need an active CMS admin at migration time; a lab creates its admins afterwards, so they skip there.
select case when exists (select 1 from hr.sign_templates where category='student_offer_letter' and name='SLIT Letter of Offer and Written Agreement') then is((select status || '|' || is_default::text from hr.sign_templates where category='student_offer_letter' and name='SLIT Letter of Offer and Written Agreement'),'active|false','the real SLIT letter is active and has no default flag') else skip('the SLIT letter seed did not run (no CMS admin at migration time)') end;
select case when exists (select 1 from hr.sign_templates where category='student_offer_letter' and name='SLIT Letter of Offer and Written Agreement') then is((select status || '|' || is_default::text || '|' || (header_html = public.letter_standard_header())::text from hr.sign_templates where category='student_offer_letter' and name='Standard Letter of Offer'),'archived|false|true','the starter has the standard letterhead and is an inactive example') else skip('the Standard Letter of Offer seed did not run (no CMS admin at migration time)') end;
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select is((public.application_cc_default('43000000-0000-0000-0000-0000000000c0'))->>'email','status-agent@example.test','the agent is copied by default');
select lives_ok($$select public.portal_offer_letter_issue('43000000-0000-0000-0000-0000000000c0'::uuid,'upload','LOO.pdf',pg_temp.loo(),null,'','Packaged fixture')$$,'an offer letter for the packaged application');
select throws_ok($$select public.portal_notification_cc('43000000-0000-0000-0000-0000000000c0','offer_letter_issued',array['someone@else.test'])$$,'42501',null,'only the agent or agency can be copied');
reset role;
-- The recipient of this fixture is the agent itself (it was routed to the agent); the copy goes to the agency's email instead.
update public.agencies set business_email = 'agency.office@example.test' where id = '13000000-0000-0000-0000-000000000001';
set local role authenticated;
select lives_ok($$select public.portal_notification_cc('43000000-0000-0000-0000-0000000000c0','offer_letter_issued',array['agency.office@example.test'])$$,'the agency is copied');
select is(pg_temp.q($q$select count(*) from public.notification_deliveries where application_id='43000000-0000-0000-0000-0000000000c0' and event='offer_letter_issued' and recipient_email='agency.office@example.test'$q$)::int,1,'the copy is queued with the letter');
select ok(exists(select 1 from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-0000000000c0' and new_status='offer_issued' and note like '%CC: agency.office@example.test%'),'the copy is in the status history');
reset role;
-- Migration 92 (P08-05): per-event recipients, non-user deliveries, event naming, validation, permissions.
reset role;
delete from public.notification_activation where tenant_id is null;
update public.portal_profiles set email='status-agent@example.test' where id='23000000-0000-0000-0000-000000000030';
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data,student_email) values
 ('43000000-0000-0000-0000-000000000040','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000041','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000042','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}','Student@Example.test'),
 ('43000000-0000-0000-0000-000000000043','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000044','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000045','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000046','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000047','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000048','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000049','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}','');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-000000000040' then 'submitted' when '43000000-0000-0000-0000-000000000041' then 'submitted' when '43000000-0000-0000-0000-000000000042' then 'offer_accepted' when '43000000-0000-0000-0000-000000000043' then 'submitted' when '43000000-0000-0000-0000-000000000044' then 'submitted' when '43000000-0000-0000-0000-000000000045' then 'submitted' when '43000000-0000-0000-0000-000000000046' then 'submitted' when '43000000-0000-0000-0000-000000000047' then 'offer_issued' when '43000000-0000-0000-0000-000000000048' then 'offer_accepted' when '43000000-0000-0000-0000-000000000049' then 'submitted' end where id::text in ('43000000-0000-0000-0000-000000000040','43000000-0000-0000-0000-000000000041','43000000-0000-0000-0000-000000000042','43000000-0000-0000-0000-000000000043','43000000-0000-0000-0000-000000000044','43000000-0000-0000-0000-000000000045','43000000-0000-0000-0000-000000000046','43000000-0000-0000-0000-000000000047','43000000-0000-0000-0000-000000000048','43000000-0000-0000-0000-000000000049'); set local session_replication_role = origin;
-- Before activation: the agent's copy is created but suppressed (migration 84 rule, unchanged).
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000040',null,'offer_accepted','{"from":"submitted","to":"offer_accepted"}');
select is((select string_agg(recipient_email||':'||state||':'||coalesce(state_reason,''),',') from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000040'),'status-agent@example.test:suppressed:legacy_scope_not_activated','offer_accepted defaults to the assigned agent only; not activated stays suppressed');
insert into public.notification_activation(tenant_id,note) values (null,'p08-05 test activation');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000041',null,'offer_accepted','{"from":"submitted","to":"offer_accepted"}');
select is((select string_agg(recipient_email||':'||state,',') from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000041'),'status-agent@example.test:pending','after activation the agent copy is pending');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000042',null,'coe_voe_issued','{"from":"offer_accepted","to":"coe_issued"}');
select is((select string_agg(recipient_email||':'||(recipient_user is null)::text,',' order by recipient_email) from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000042'),'status-agent@example.test:false,student@example.test:true','coe_voe_issued goes to the agent and to the student (a recipient without a portal account, lower-cased)');
select ok((select bool_and(subject like '%CoE / VoE issued%') from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000042'),'the CoE / VoE template is used');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000043',null,'application_submitted','{"reference":"X"}');
select is((select string_agg(recipient_email,',' order by recipient_email) from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000043' and coalesce(recipient_email, '') <> ''),'agency-admin-a2@example.test,status-agent@example.test','application_submitted keeps its default recipients: assigned agent and agency admins (a recipient without an address is suppressed, never sent)');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select throws_ok($$select public.notification_save_legacy_event('application_submitted','{"recipients":["x@example.test"]}')$$,'42501',null,'an agent cannot change event recipients');
select throws_ok($$select public.notification_event_settings_state(null)$$,'42501',null,'an agent cannot read the recipient settings');
select lives_ok($$select public.portal_set_notification_preference('coe_voe_issued',false)$$,'users can opt out of the new events');
select throws_ok($$select public.portal_set_notification_preference('bogus',false)$$,'22023',null,'unknown preference events are refused');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.notification_save_legacy_event('application_submitted','{"recipients":["a@example.test","A@example.test"]}')$$,'22023',null,'duplicate recipients (case-insensitive) are rejected');
select throws_ok($$select public.notification_save_legacy_event('application_submitted','{"recipients":["not-an-email"]}')$$,'22023',null,'an invalid recipient address is rejected');
select throws_ok($$select public.notification_save_legacy_event('application_submitted',(select jsonb_build_object('recipients',jsonb_agg('r'||g||'@example.test')) from generate_series(1,21) g))$$,'22023',null,'more than 20 recipients are rejected');
select throws_ok($$select public.notification_save_legacy_event('application_submitted','{"notifyAgent":"yes"}')$$,'22023',null,'toggles must be booleans');
select throws_ok($$select public.notification_save_legacy_event('application_submitted','{"notifyEveryone":true}')$$,'22023',null,'unknown settings are rejected');
select throws_ok($$select public.notification_save_legacy_event('bogus','{}')$$,'22023',null,'unknown events are rejected');
select lives_ok($$select public.notification_save_legacy_event('application_submitted','{"recipients":["  IT-Admin@Example.test "],"notifyAgent":false,"notifyAgencyAdmins":false}')$$,'a SLIT admin saves internal recipients for the legacy scope');
select is((public.notification_event_settings_state(null)->'events'->'application_submitted'->'recipients')::text,'["it-admin@example.test"]','recipients are stored trimmed and lower-cased');
reset role;
select is((select count(*)::int from public.tenant_access_audit where tenant_id is null and action='notification_event_settings' and details::text not like '%@%'),1,'the change is audited without recipient addresses');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000044',null,'application_submitted','{"reference":"Y"}');
select is((select string_agg(recipient_email||':'||(recipient_user is null)::text||':'||state,',') from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000044'),'it-admin@example.test:true:pending','with the agent toggles off only the internal recipient is emailed, without a portal account');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select lives_ok($$select public.notification_save_legacy_event('offer_accepted','{"recipients":["status-agent@example.test"]}')$$,'an internal address may equal the agent address');
reset role;
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000045',null,'offer_accepted','{"from":"submitted","to":"offer_accepted"}');
select is(pg_temp.q($q$select count(*) from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000045'$q$)::int,1,'a person already receiving a copy is not emailed twice');
insert into public.notification_preferences(auth_user_id,event,email_enabled) values ('33000000-0000-0000-0000-000000000030','offer_accepted',false);
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000046',null,'offer_accepted','{"from":"submitted","to":"offer_accepted"}');
select is((select string_agg(state||':'||coalesce(state_reason,''),',') from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000046'),'suppressed:recipient_opted_out','a recipient opt-out still suppresses the delivery');
insert into public.enrollment_offer_letters(application_id, source, file_name, size_bytes, sha256, content, recipient_kind, recipient_email) values ('43000000-0000-0000-0000-000000000047', 'upload', 'LOO.pdf', 5, 'x', convert_to('%PDF-', 'UTF8'), 'agent', 'status-agent@example.test');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select lives_ok($$select public.portal_offer_accept('43000000-0000-0000-0000-000000000047')$$,'the system path: the recipient accepts, offer_issued -> offer_accepted');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select lives_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000048','coe_issued')$$,'status command: offer_accepted -> coe_issued');
select lives_ok($$select public.portal_set_application_status('43000000-0000-0000-0000-000000000049','action_required','Please correct the passport')$$,'status command: submitted -> action_required');
reset role;
select is((select string_agg(application_id::text,'|' order by application_id)||'='||string_agg(event,'|' order by application_id) from public.admission_event_outbox where application_id in ('43000000-0000-0000-0000-000000000047','43000000-0000-0000-0000-000000000048','43000000-0000-0000-0000-000000000049')),'43000000-0000-0000-0000-000000000047|43000000-0000-0000-0000-000000000048|43000000-0000-0000-0000-000000000049=offer_accepted|coe_voe_issued|application_status_changed','the event is named after the target status');
select lives_ok($$select public.tenant_config_validate('notifications','{"events":{"offer_accepted":{"recipients":["ops@example.test"],"notifyAgent":true,"notifyStudent":false}}}')$$,'tenant configuration accepts per-event settings');
select throws_ok($$select public.tenant_config_validate('notifications','{"events":{"nope":{}}}')$$,'22023',null,'tenant configuration rejects an unknown event');
select throws_ok($$select public.tenant_config_validate('notifications','{"events":{"offer_accepted":{"recipients":["bad"]}}}')$$,'22023',null,'tenant configuration rejects an invalid recipient');
select throws_ok($$select public.tenant_config_validate('notifications','{"events":{"offer_accepted":{"notifyStudent":"no"}}}')$$,'22023',null,'tenant configuration rejects a non-boolean toggle');
select is((select count(*)::int from jsonb_object_keys(public.tenant_config_defaults('notifications')->'templates')),6,'the default templates cover all six events (with the offer letter and the reminder)');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000020';
select pg_temp.rto('1b000000-0000-0000-0000-000000000001');
select lives_ok($$select public.tenant_config_save_draft('1b000000-0000-0000-0000-000000000001','notifications','{"events":{"coe_voe_issued":{"recipients":["tenant-ops@example.test"],"notifyStudent":false}}}'::jsonb,0)$$,'a tenant administrator saves a draft with event settings');
select is(public.tenant_config_publish('1b000000-0000-0000-0000-000000000001','notifications',0),1,'and publishes it (versioned and audited)');
select is((public.notification_event_settings_state('1b000000-0000-0000-0000-000000000001')->'events'->'coe_voe_issued')::jsonb,'{"recipients":["tenant-ops@example.test"],"notifyAgent":true,"notifyAgencyAdmins":false,"notifyStudent":false}'::jsonb,'the tenant settings overlay the defaults for that event only');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000011';
select throws_ok($$select public.notification_event_settings_state('1b000000-0000-0000-0000-000000000001')$$,'42501',null,'an agency admin cannot read another organization recipient settings');
select throws_ok($$select public.tenant_config_save_draft('1b000000-0000-0000-0000-000000000001','notifications','{"events":{}}'::jsonb,1)$$,'42501',null,'and cannot change them');
reset role;
set local role service_role;
select pg_temp.rto('1b000000-0000-0000-0000-000000000002');
select is(public.notification_event_settings('1b000000-0000-0000-0000-000000000002','coe_voe_issued'),'{"recipients":[],"notifyAgent":true,"notifyAgencyAdmins":false,"notifyStudent":true}'::jsonb,'another organization still resolves its own defaults, never a neighbour''s recipients');
select pg_temp.rto();
reset role;
-- Migration 93 (P08-06): submission PDF option and the lease-checked snapshot read.
reset role;
update public.notification_deliveries set state='suppressed', state_reason='test isolation' where state='pending';
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data,student_email) values
 ('43000000-0000-0000-0000-000000000050','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}',''),
 ('43000000-0000-0000-0000-000000000051','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}','student2@example.test');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-000000000050' then 'submitted' when '43000000-0000-0000-0000-000000000051' then 'coe_issued' end where id::text in ('43000000-0000-0000-0000-000000000050','43000000-0000-0000-0000-000000000051'); set local session_replication_role = origin;
insert into public.enrollment_application_versions(application_id,version,snapshot,created_by_name) values
 ('43000000-0000-0000-0000-000000000050',1,'{"values":{"first_name":"Ada","passport_copy":"x"},"courses":[{"title":"Cert IV","code":"C4"}],"submission":{"consent":{"method":"electronic","declarationVersion":"1.0"}}}','tester');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000050',null,'application_submitted','{"version":1}');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000051',null,'coe_voe_issued','{"from":"offer_accepted","to":"coe_issued"}');
select set_config('p0806.d1',(select id::text from public.notification_claim_delivery()),true);
select set_config('p0806.l1',(select lease_token::text from public.notification_deliveries where id=current_setting('p0806.d1')::uuid),true);
-- 20261112160438_email_html_all: every event other than application_submitted is claimed by support_mail_claim (email-sender).
select set_config('p0806.d2',(select id::text from public.support_mail_claim()),true);
select set_config('p0806.l2',(select lease_token::text from public.notification_deliveries where id=current_setting('p0806.d2')::uuid),true);
set local role service_role;
select is(public.notification_delivery_submission(current_setting('p0806.d1')::uuid,current_setting('p0806.l1')::uuid)->>'mode','attach','the default is to attach the PDF; the claimed submitted delivery releases its snapshot');
select is(public.notification_delivery_submission(current_setting('p0806.d1')::uuid,current_setting('p0806.l1')::uuid)#>>'{snapshot,values,first_name}','Ada','the snapshot is the immutable submitted version');
select is(public.notification_delivery_submission(current_setting('p0806.d1')::uuid,gen_random_uuid()),null,'a wrong lease releases nothing');
select is(public.notification_delivery_submission(current_setting('p0806.d2')::uuid,current_setting('p0806.l2')::uuid),null,'only application_submitted deliveries get a submission');
reset role;
select is(pg_temp.q($q$select count(*) from public.notification_deliveries where subject||body like '%Ada%'$q$)::int,0,'delivery rows never contain form content');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.notification_delivery_submission(current_setting('p0806.d1')::uuid,current_setting('p0806.l1')::uuid)$$,'42501',null,'signed-in users cannot read a submission snapshot');
select throws_ok($$select public.notification_save_attachment_mode(null,'zip')$$,'22023',null,'only attach or link are accepted');
select lives_ok($$select public.notification_save_attachment_mode(null,'link')$$,'a SLIT admin switches the legacy scope to a secure link');
select is(public.notification_attachment_state(null)->>'submissionPdf','link','the option is stored');
reset role;
set local role service_role;
-- 20261112144811_main_site_host: the host of the sign-in link is main_site_host(), not a fixed domain.
select ok((select (r->>'link') = 'https://' || public.main_site_host() || '/' || case when r->>'recipientKind' = 'portal' then 'agency' else 'admin' end || '/applications/43000000-0000-0000-0000-000000000050' and ((r->'snapshot') = 'null'::jsonb or (r->>'storeCopy')::boolean)
  from public.notification_delivery_submission(current_setting('p0806.d1')::uuid,current_setting('p0806.l1')::uuid) r),'link mode returns the sign-in-protected link of the recipient''s own site (portal or CMS); a snapshot only to store the signed copy (SIGNED-APPLICATION)');
reset role;
update public.notification_deliveries set state='sent' where id=current_setting('p0806.d1')::uuid;
set local role service_role;
select is(public.notification_delivery_submission(current_setting('p0806.d1')::uuid,current_setting('p0806.l1')::uuid),null,'a delivery that is no longer being sent releases nothing');
reset role;
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select throws_ok($$select public.notification_save_attachment_mode(null,'attach')$$,'42501',null,'an agent cannot change the option');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000020';
select pg_temp.rto('1b000000-0000-0000-0000-000000000001');
select is(public.notification_attachment_state('1b000000-0000-0000-0000-000000000001')->>'submissionPdf','attach','an organization defaults to attaching the PDF');
select lives_ok($$select public.notification_save_attachment_mode('1b000000-0000-0000-0000-000000000001','link')$$,'an organization administrator changes their own option');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000011';
select throws_ok($$select public.notification_save_attachment_mode('1b000000-0000-0000-0000-000000000001','attach')$$,'42501',null,'an agency admin cannot change another organization option');
select pg_temp.rto();
reset role;
select is((select count(*)::int from public.tenant_access_audit where action='notification_attachment_mode' and details::text not like '%@%'),2,'both changes are audited without personal data');
-- Migration 94 (P08-07): CoE / VoE issue flow, relaxed verification, invalid_recipient visibility.
reset role;
delete from public.notification_preferences where auth_user_id='33000000-0000-0000-0000-000000000030';
insert into auth.users(id,email) values ('33000000-0000-0000-0000-000000000031','blank-email-agent@example.test');
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-000000000031','33000000-0000-0000-0000-000000000031','Blank email agent','');
insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-000000000031','13000000-0000-0000-0000-000000000001','agent');
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status,data,student_email) values
 ('43000000-0000-0000-0000-000000000060','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}','student3@example.test'),
 ('43000000-0000-0000-0000-000000000061','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}','student4@example.test'),
 ('43000000-0000-0000-0000-000000000062','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}','student5@example.test'),
 ('43000000-0000-0000-0000-000000000063','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000030','draft','{}','not-an-email'),
 ('43000000-0000-0000-0000-000000000064','13000000-0000-0000-0000-000000000001','23000000-0000-0000-0000-000000000031','draft','{}','');
-- fixture only: inserted as draft, then given the status the test needs (submit / enrolment guards need full AVETMISS, signing and offer records since 20261126124153; paused for these rows)
set local session_replication_role = replica; update public.enrollment_applications set status = case id::text when '43000000-0000-0000-0000-000000000060' then 'offer_accepted' when '43000000-0000-0000-0000-000000000061' then 'offer_accepted' when '43000000-0000-0000-0000-000000000062' then 'submitted' when '43000000-0000-0000-0000-000000000063' then 'coe_issued' when '43000000-0000-0000-0000-000000000064' then 'offer_accepted' end where id::text in ('43000000-0000-0000-0000-000000000060','43000000-0000-0000-0000-000000000061','43000000-0000-0000-0000-000000000062','43000000-0000-0000-0000-000000000063','43000000-0000-0000-0000-000000000064'); set local session_replication_role = origin;
-- INDUCTION-NO-QUALIFICATION (2026-12-17): issuing a CoE makes the Qualification or fails. This suite tests access and the issue events,
-- not placement (qualification / qualification_brief do): application 60 is on course 'positive' and already has its Tentative Qualification.
set local session_replication_role = replica;
insert into public.course_intakes(id, course_id, start_date) values ('43000000-0000-0000-0000-0000000000a0', 'positive', current_date + 30);
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values ('43000000-0000-0000-0000-000000000060', 'positive', 'POS', 'Positive', '43000000-0000-0000-0000-0000000000a0');
insert into public.intake_enrolments(intake_id, course_id, student_id, application_id, enrolment_type, status, enrolled_on) values ('43000000-0000-0000-0000-0000000000a0', 'positive', '23000000-0000-0000-0000-000000000030', '43000000-0000-0000-0000-000000000060', 'CoE', 'tentative', current_date + 30);
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select set_config('p0807.r1',public.portal_registration_create('43000000-0000-0000-0000-000000000060')::text,true);
select set_config('p0807.r2',public.portal_registration_create('43000000-0000-0000-0000-000000000061')::text,true);
select lives_ok($$select public.portal_registration_add_evidence(current_setting('p0807.r1')::uuid,'external_confirmation','Registered in the external system')$$,'evidence for the first registration');
select lives_ok($$select public.portal_registration_transition(current_setting('p0807.r1')::uuid,'lodged')$$,'lodged while the application reads offer_accepted');
select lives_ok($$select public.portal_registration_transition(current_setting('p0807.r1')::uuid,'verified','E0000000060')$$,'a registration can be verified while the offer is merely accepted');
select lives_ok($$select public.portal_registration_transition(current_setting('p0807.r2')::uuid,'lodged')$$,'the second registration is only lodged');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r2')::uuid,'coe','coe.pdf',encode(convert_to(E'%PDF-1.4\n%%EOF\n','LATIN1'),'base64'))$$,'22023',null,'upload needs a verified registration');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'zip','coe.pdf',encode(convert_to(E'%PDF-1.4\n%%EOF\n','LATIN1'),'base64'))$$,'22023',null,'the type must be CoE or VoE');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','coe.pdf',encode(convert_to('hello world, not a pdf','LATIN1'),'base64'))$$,'22023',null,'only PDF content is accepted');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','coe.pdf',encode(convert_to(E'%PDF-1.4\ntruncated','LATIN1'),'base64'))$$,'22023',null,'a PDF without an end-of-file marker is refused');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','coe.pdf','@@@not base64@@@')$$,'22023',null,'unreadable content is refused');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','../coe.pdf',encode(convert_to(E'%PDF-1.4\n%%EOF\n','LATIN1'),'base64'))$$,'22023',null,'a path-like file name is refused');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','coe.pdf',repeat('A',4300001))$$,'22023',null,'an oversize upload is refused');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','coe.pdf',encode(convert_to(E'%PDF-1.4\n%%EOF\n','LATIN1'),'base64'))$$,'42501',null,'an agent cannot upload a CoE / VoE');
select throws_ok($$select public.portal_coe_voe_issue('43000000-0000-0000-0000-000000000060')$$,'42501',null,'an agent cannot issue');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.portal_coe_voe_issue('43000000-0000-0000-0000-000000000060')$$,'22023',null,'issuing needs an uploaded PDF');
select lives_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','coe-first.pdf',encode(convert_to(E'%PDF-1.4\nfirst\n%%EOF\n','LATIN1'),'base64'))$$,'a reviewer uploads the CoE PDF');
select lives_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'voe','voe-second.pdf',encode(convert_to(E'%PDF-1.4\nsecond\n%%EOF\n','LATIN1'),'base64'))$$,'a new upload supersedes the earlier one before issue');
select is(public.portal_coe_document_list('43000000-0000-0000-0000-000000000060')->>'kind','voe','only the latest upload is current');
select is(convert_from(decode(public.portal_coe_document_content('43000000-0000-0000-0000-000000000060')->>'contentBase64','base64'),'LATIN1'),E'%PDF-1.4\nsecond\n%%EOF\n','a reviewer can read back exactly what was uploaded');
select throws_ok($$select count(*) from public.enrollment_coe_documents$$,'42501',null,'browser roles have no direct access to the stored documents');
select throws_ok($$select public.portal_coe_voe_issue('43000000-0000-0000-0000-000000000061')$$,'22023',null,'issuing needs a verified registration');
select throws_ok($$select public.portal_coe_voe_issue('43000000-0000-0000-0000-000000000062')$$,'22023',null,'issuing needs the offer to be accepted');
reset role;
update public.notification_deliveries set state='suppressed', state_reason='test isolation' where state='pending';
select is((select count(*)::int from public.enrollment_coe_documents where application_id='43000000-0000-0000-0000-000000000060' and superseded_at is not null),1,'the earlier upload is kept as superseded, never deleted');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select lives_ok($$select public.portal_coe_voe_issue('43000000-0000-0000-0000-000000000060'::uuid,'Approved by the registrar')$$,'Approve and issue');
reset role;
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000060'),'awaiting_induction','the application moved to coe_issued and on to awaiting_induction');
select is((select string_agg(new_status, '>' order by created_at) from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-000000000060' and new_status in ('coe_issued','awaiting_induction')),'coe_issued>awaiting_induction','the issue records CoE / VoE issued, then Awaiting induction');
select is(pg_temp.q($q$select count(*) from public.admission_event_outbox where application_id='43000000-0000-0000-0000-000000000060' and event='coe_voe_issued'$q$)::int,1,'exactly one coe_voe_issued event was produced');
select is((select string_agg(recipient_email||':'||state,',' order by recipient_email) from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000060'),'status-agent@example.test:pending,student3@example.test:pending','the agent and the student are the recipients');
select ok((select issued_at is not null and issued_by is not null from public.enrollment_coe_documents where application_id='43000000-0000-0000-0000-000000000060' and superseded_at is null),'the document is marked issued');
select is((select string_agg(action||':'||(detail->>'kind'),',' order by action,created_at) from public.portal_audit_log where application_id='43000000-0000-0000-0000-000000000060' and action like 'coe_voe_%'),'coe_voe_issue:voe,coe_voe_upload:coe,coe_voe_upload:voe','uploads and the issue are audited, without file content');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.portal_coe_voe_issue('43000000-0000-0000-0000-000000000060')$$,'22023',null,'it cannot be issued twice');
select throws_ok($$select public.portal_coe_document_upload(current_setting('p0807.r1')::uuid,'coe','again.pdf',encode(convert_to(E'%PDF-1.4\n%%EOF\n','LATIN1'),'base64'))$$,'22023',null,'nothing can be uploaded after issue');
reset role;
select throws_ok($$update public.enrollment_coe_documents set content='\x00' where application_id='43000000-0000-0000-0000-000000000060'$$,'42501',null,'an issued document is immutable');
select throws_ok($$delete from public.enrollment_coe_documents where application_id='43000000-0000-0000-0000-000000000060'$$,'42501',null,'and is never deleted');
select set_config('p0807.d1',(select id::text from public.support_mail_claim()),true);
select set_config('p0807.l1',(select lease_token::text from public.notification_deliveries where id=current_setting('p0807.d1')::uuid),true);
set local role service_role;
select is(convert_from(decode(public.notification_delivery_coe_document(current_setting('p0807.d1')::uuid,current_setting('p0807.l1')::uuid)->>'contentBase64','base64'),'LATIN1'),E'%PDF-1.4\nsecond\n%%EOF\n','the worker gets the issued document for a claimed coe_voe_issued delivery');
select is(public.notification_delivery_coe_document(current_setting('p0807.d1')::uuid,gen_random_uuid()),null,'a wrong lease gets nothing');
reset role;
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000063',null,'coe_voe_issued','{"from":"offer_accepted","to":"coe_issued"}');
insert into public.admission_event_outbox(application_id,tenant_id,event,payload) values ('43000000-0000-0000-0000-000000000064',null,'offer_accepted','{"from":"submitted","to":"offer_accepted"}');
select is((select string_agg(state||':'||state_reason,',') from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000063' and recipient_user is null),'suppressed:invalid_recipient','a malformed student address becomes a visible suppressed delivery');
select is((select string_agg(state||':'||state_reason,',') from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000064'),'suppressed:invalid_recipient','a recipient user without an address becomes a visible suppressed delivery');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select ok(jsonb_array_length(public.notification_invalid_recipients(null))>=2 and public.notification_invalid_recipients(null)::text not like '%not-an-email%','administrators see them, masked');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select throws_ok($$select public.notification_invalid_recipients(null)$$,'42501',null,'an agent cannot list them');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000020';
select is(public.notification_invalid_recipients('1b000000-0000-0000-0000-000000000001'),'[]'::jsonb,'another organization sees none of the legacy scope deliveries');
reset role;
-- Agency detail isolation: one agency's agents and applications never appear under another agency.
insert into public.agencies(id,name,code) values ('1c000000-0000-0000-0000-00000000000a','Isolation A','ISO-A'),('1c000000-0000-0000-0000-00000000000b','Isolation B','ISO-B');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into public.portal_profiles(id,auth_user_id,full_name,email) values
 ('2c000000-0000-0000-0000-00000000000a','3c000000-0000-0000-0000-00000000000a','Agent A1','a1@example.test'),
 ('2c000000-0000-0000-0000-00000000000b','3c000000-0000-0000-0000-00000000000b','Agent B1','b1@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values
 ('2c000000-0000-0000-0000-00000000000a','1c000000-0000-0000-0000-00000000000a','agent'),
 ('2c000000-0000-0000-0000-00000000000b','1c000000-0000-0000-0000-00000000000b','agent');
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,data,status) values
 ('4c000000-0000-0000-0000-00000000000a','1c000000-0000-0000-0000-00000000000a','2c000000-0000-0000-0000-00000000000a','{}','draft'),
 ('4c000000-0000-0000-0000-00000000000b','1c000000-0000-0000-0000-00000000000b','2c000000-0000-0000-0000-00000000000b','{}','draft');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select is((select array_agg(user_id::text) from public.agency_memberships where agency_id='1c000000-0000-0000-0000-00000000000a'),array['2c000000-0000-0000-0000-00000000000a'],'agency A lists only its own agents');
select is((select array_agg(user_id::text) from public.agency_memberships where agency_id='1c000000-0000-0000-0000-00000000000b'),array['2c000000-0000-0000-0000-00000000000b'],'agency B lists only its own agents');
select is((select array_agg(r->>'id') from jsonb_array_elements(public.portal_query_applications('','','1c000000-0000-0000-0000-00000000000a',null,'','','updated','desc',25,0)->'rows') r),array['4c000000-0000-0000-0000-00000000000a'],'agency A lists only its own applications');
select is((public.portal_query_applications('','','1c000000-0000-0000-0000-00000000000b',null,'','','updated','desc',25,0)->>'total')::int,1,'agency B count covers only its own applications');
-- Migration 118: student sign-in. A student is invited from their record, accepts, sees only their own applications and starts their own.
-- The inviting agency admin is Admin A2 (auth 33…0014): Admin A stepped down (Inactive) in the member-management block above.
reset role;
insert into public.enrollment_students(id,agency_id,full_name,email,status) values
 ('73000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001','Stu Dent','stu.dent@example.test','Active'),
 ('73000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000002','Other Stu','other.stu@example.test','Active'),
 ('73000000-0000-0000-0000-000000000003','13000000-0000-0000-0000-000000000001','No Mail',null,'Active');
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000014',null,'stu.dent@example.test','Stu Dent','student','73000000-0000-0000-0000-000000000001')$$,'agency admin invites their student to sign in');
select is((select role||':'||student_id::text from public.agency_invitations where email='stu.dent@example.test'),'student:73000000-0000-0000-0000-000000000001','student invitation carries the role and the student record');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000014',null,'other.stu@example.test','Other Stu','student','73000000-0000-0000-0000-000000000002')$$,'42501',null,'a student of another business cannot be invited');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000014',null,'','No Mail','student','73000000-0000-0000-0000-000000000003')$$,'22023',null,'a student without an email cannot be invited');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000014',null,'x@example.test','X','student')$$,'22023',null,'a student invitation names the student');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000014',null,'x@example.test','X','agent','73000000-0000-0000-0000-000000000001')$$,'22023',null,'an agent invitation names no student');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000014',null,'stu.dent@example.test','Stu Dent','student','73000000-0000-0000-0000-000000000001')$$,'23505',null,'an already-invited student is not invited twice');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000014',null,'wrong@example.test','Stu Dent','student','73000000-0000-0000-0000-000000000001')$$,'22023',null,'the invitation goes to the email on the student record');
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-000000000077','stu.dent@example.test',now());
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000077';
select is((public.portal_resolve_access()->>'accepted')::boolean,true,'the student accepts their invitation on first sign-in');
select is((select m.role||':'||m.student_id::text from public.agency_memberships m join public.portal_profiles p on p.id=m.user_id where p.auth_user_id='33000000-0000-0000-0000-000000000077'),'student:73000000-0000-0000-0000-000000000001','the membership is a student membership tied to the record');
select is(public.portal_identity()->>'role','student','the student signs in as a student');
select is(public.portal_identity()->>'student_id','73000000-0000-0000-0000-000000000001','identity names the student record');
select lives_ok($$select public.portal_create_student_application('stu-key-1','73000000-0000-0000-0000-000000000001')$$,'the student starts their own application');
reset role;
select ok((select student_id='73000000-0000-0000-0000-000000000001' and assigned_agent_id is null from public.enrollment_applications where client_key='stu-key-1'),'the application belongs to the student and is not assigned to them as an agent');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000077';
-- 20261123165817 restrict_student_application_data: the scoped set is private (lists use their own projections); read here as its owner, with the student's claims
select throws_ok($$select count(*) from public.portal_scoped_applications()$$,'42501',null,'a signed-in user cannot read the scoped set directly');
select is(pg_temp.q($q$select count(*) from public.portal_scoped_applications()$q$)::int,1,'the student is scoped to their own application only');
select is(public.portal_can_access_application('43000000-0000-0000-0000-000000000001'),false,'another student''s application in the same business is out of reach');
select throws_ok($$select public.portal_create_student_application('stu-key-2','73000000-0000-0000-0000-000000000003')$$,'42501',null,'a student cannot start another student''s application');
select is((select count(*)::int from public.enrollment_applications),1,'direct reads show the student only their own application');
reset role;
update public.enrollment_students set status='Inactive' where id='73000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000077';
select is(public.portal_resolve_access()->>'state','user_suspended','a disabled student is suspended');
select is(public.portal_identity()->>'role',null::text,'a disabled student has no portal role');
reset role;
update public.enrollment_students set status='Active' where id='73000000-0000-0000-0000-000000000001';
select is(public.student_login_state('73000000-0000-0000-0000-000000000001')->>'status','active','the CMS sees the student as able to sign in');
select is(public.student_login_state('73000000-0000-0000-0000-000000000003')->>'status','none','a student never invited has no sign-in');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select is((select r->'login'->>'status' from jsonb_array_elements(public.admin_students_list('stu.dent','',null,null,25,0,'')->'rows') r limit 1),'active','the Students list reports the sign-in state');
reset role;
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000011',null,'other.stu@example.test','Other Stu','student','73000000-0000-0000-0000-000000000002')$$,'the other business''s admin invites their own student');
select lives_ok($$select public.portal_invitation_resend('33000000-0000-0000-0000-000000000002',(select id from public.agency_invitations where email='other.stu@example.test'))$$,'organization admin resends a student invitation');
-- STUDENT-PORTAL-NOT-AGENCY-GATED (owner 2026-12-04): a suspended agency blocks its admins and agents, never a student's own portal.
reset role;
insert into public.enrollment_applications(id,agency_id,student_id,status,data) values
 ('43000000-0000-0000-0000-0000000000f2','13000000-0000-0000-0000-000000000002','73000000-0000-0000-0000-000000000002','draft','{}');
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-0000000000a8','spa.agent@example.test',now());
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-0000000000a8','33000000-0000-0000-0000-0000000000a8','Spa Agent','spa.agent@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-0000000000a8','13000000-0000-0000-0000-000000000001','agent');
update public.agencies set status='Inactive' where id='13000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000077';
select is(public.portal_resolve_access()->>'state','active','SPA a student of a suspended agency is not told the agency is suspended');
select is((select count(*)::int from jsonb_array_elements(public.portal_query_applications('','',null,null,'','','updated','desc',25,0)->'rows')),1,'SPA their Applications list shows their own application');
select is((public.portal_scope_options()->>'legacyAllowed')::boolean,true,'SPA a student of a suspended agency can open the portal');
select is(public.portal_identity()->>'role','student','SPA a student of a suspended agency signs in as a student');
select is(public.portal_student_id(),'73000000-0000-0000-0000-000000000001'::uuid,'SPA their own record (qualifications, assessments, timetable, documents) still resolves');
select is(public.asm_student_id(),'73000000-0000-0000-0000-000000000001'::uuid,'SPA their assessments resolve to their own record');
select is((select count(*)::int from public.enrollment_applications where student_id='73000000-0000-0000-0000-000000000001'),1,'SPA a student of a suspended agency reads their own application');
select is((select count(*)::int from public.enrollment_applications where id='43000000-0000-0000-0000-0000000000f2'),0,'SPA a student cannot read another student''s application');
select is((select count(*)::int from public.enrollment_applications where student_id is distinct from '73000000-0000-0000-0000-000000000001'),0,'SPA a student reads no application but their own');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000014';
select is(public.portal_resolve_access()->>'state','agency_suspended','SPA the suspended agency''s admin is still told it is suspended');
select is(public.portal_identity()->>'role',null::text,'SPA the suspended agency''s admin has no portal role');
select is((public.portal_scope_options()->>'legacyAllowed')::boolean,false,'SPA the suspended agency''s admin cannot open the portal');
select is((select count(*)::int from public.enrollment_applications),0,'SPA the suspended agency''s admin reads no applications');
set local request.jwt.claim.sub='33000000-0000-0000-0000-0000000000a8';
select is(public.portal_resolve_access()->>'state','agency_suspended','SPA the suspended agency''s agent is still told it is suspended');
select is(public.portal_identity()->>'role',null::text,'SPA the suspended agency''s agent has no portal role');
reset role;
update public.agencies set status='Active' where id='13000000-0000-0000-0000-000000000001';
-- a student with no agent (direct or website enrolment): agency_id is required everywhere, so they are under the direct business;
-- even with the direct business made Inactive, their own portal opens
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-0000000000a7','no.agency@example.test',now());
insert into public.enrollment_students(id,agency_id,full_name,email,status) values ('73000000-0000-0000-0000-0000000000a7',(select id from public.agencies where is_direct order by created_at limit 1),'No Agency','no.agency@example.test','Active');
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-0000000000a7','33000000-0000-0000-0000-0000000000a7','No Agency','no.agency@example.test');
insert into public.agency_memberships(user_id,agency_id,role,status,student_id) values ('23000000-0000-0000-0000-0000000000a7',(select id from public.agencies where is_direct order by created_at limit 1),'student','Active','73000000-0000-0000-0000-0000000000a7');
insert into public.enrollment_applications(id,agency_id,student_id,status,data) values
 ('43000000-0000-0000-0000-0000000000a7',(select id from public.agencies where is_direct order by created_at limit 1),'73000000-0000-0000-0000-0000000000a7','draft','{}');
select is((select a.is_direct from public.enrollment_students s join public.agencies a on a.id=s.agency_id where s.id='73000000-0000-0000-0000-0000000000a7'),true,'SPA a student with no agent is under the direct business');
update public.agencies set status='Inactive' where is_direct;
select is((select count(*)::int from public.agencies a where a.is_direct and public.agency_is_operational(a.id)),0,'SPA the direct business is made Inactive for this check');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-0000000000a7';
select is(public.portal_resolve_access()->>'state','active','SPA a student with no agency opens the portal');
select is(public.portal_identity()->>'role','student','SPA a student with no agency signs in as a student');
select is(public.asm_student_id(),'73000000-0000-0000-0000-0000000000a7'::uuid,'SPA a student with no agency reaches their own assessments');
select is((select count(*)::int from public.enrollment_applications),1,'SPA a student with no agency reads their own application only');
select is((select count(*)::int from public.enrollment_applications where id='43000000-0000-0000-0000-0000000000f2'),0,'SPA nor another student''s application');
reset role;
update public.agencies set status='Active' where is_direct;
-- Switch view stays read-only: the student's session opened by an admin's switch can read, never sign, mark, sign off or do office use
insert into public.admin_view_events(admin_auth_user, admin_name, kind, target_auth_user, target_name, target_type)
values ('33000000-0000-0000-0000-000000000002', 'Positive Admin', 'student', '33000000-0000-0000-0000-000000000077', 'Stu Dent', 'student');
insert into auth.sessions(id, user_id, created_at, updated_at) values ('5e550000-0000-4000-8000-0000000000a1', '33000000-0000-0000-0000-000000000077', now(), now());
update public.agencies set status='Inactive' where id='13000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '{"sub": "33000000-0000-0000-0000-000000000077", "role": "authenticated", "session_id": "5e550000-0000-4000-8000-0000000000a1"}', true);
select set_config('request.jwt.claim.sub', '33000000-0000-0000-0000-000000000077', true);
select is(public.admin_view_current()->>'adminName','Positive Admin','SPA the switched-to student session is Switch view');
select is(public.portal_identity()->>'role','student','SPA Switch view to a student of a suspended agency opens the student portal');
select throws_like($$insert into public.application_signatures default values$$,'%Switch view%','SPA signing an application is blocked in Switch view');
select throws_like($$insert into public.asm_pdf_signatures default values$$,'%Switch view%','SPA signing a workbook is blocked in Switch view');
select throws_like($$insert into public.asm_results default values$$,'%Switch view%','SPA marking is blocked in Switch view');
select throws_like($$insert into public.asm_unit_outcomes default values$$,'%Switch view%','SPA assessor sign-off is blocked in Switch view');
select throws_like($$insert into public.asm_office_use default values$$,'%Switch view%','SPA office use is blocked in Switch view');
select set_config('request.jwt.claims', '', true);
update public.agencies set status='Active' where id='13000000-0000-0000-0000-000000000001';
-- Migration 119: self-enrolment. A student enrols under a referral code or the direct business and gets the student
-- invitation; an agent registers a pending business, can set a password at once, and waits for SLIT's decision.
reset role;
select ok((select status = 'Active' and is_permanent from public.agencies where is_direct),'the direct business exists and is active');
select lives_ok($$select public.portal_self_register('student','{"firstName":"Self","lastName":"Starter","email":"self.starter@example.test","phone":"+61412345678","dateOfBirth":"2000-01-02","course":"X - Y"}')$$,'a student enrols without a referral code');
select is((select a.is_direct from public.enrollment_students s join public.agencies a on a.id=s.agency_id where s.email='self.starter@example.test'),true,'they go under the direct business');
select is((select role||':'||(student_id is not null)::text from public.agency_invitations where email='self.starter@example.test'),'student:true','they get a student sign-in invitation');
select is((select details->>'course_of_interest' from public.enrollment_students where email='self.starter@example.test'),'X - Y','the course they asked about is kept');
select is((public.portal_self_register('student','{"firstName":"Self","lastName":"Starter","email":"self.starter@example.test","phone":"+61412345678","dateOfBirth":"2000-01-02"}'))->>'invitationId',(select id::text from public.agency_invitations where email='self.starter@example.test'),'enrolling again reuses the record and its invitation');
select is((select count(*)::int from public.enrollment_students where email='self.starter@example.test'),1,'no second student record is created');
select lives_ok($$select public.portal_self_register('student','{"firstName":"Ref","lastName":"Erred","email":"ref.erred@example.test","phone":"+61412345679","dateOfBirth":"1999-05-06","referralCode":"p2-pos-a"}')$$,'a referral code picks the business');
select is((select agency_id from public.enrollment_students where email='ref.erred@example.test'),'13000000-0000-0000-0000-000000000001','the student is under the referred business');
select throws_ok($$select public.portal_self_register('student','{"firstName":"No","lastName":"Code","email":"no.code@example.test","phone":"+61412345680","dateOfBirth":"1999-05-06","referralCode":"NOPE"}')$$,'22023',null,'an unknown referral code is refused');
select throws_ok($$select public.portal_self_register('student','{"firstName":"Dup","lastName":"Mobile","email":"dup.mobile@example.test","phone":"+61 412 345 678","dateOfBirth":"1999-05-06"}')$$,'23505',null,'a mobile already on record is refused');
select throws_ok($$select public.portal_self_register('student','{"firstName":"Staff","lastName":"Mail","email":"positive-admin@example.test","phone":"+61412345681","dateOfBirth":"1999-05-06"}')$$,'23505',null,'an email that already signs in is refused');
-- 20261112112500_close_agent_self_registration: agency registration is by invitation only (businesses are added in the CMS, BIZ-ONB).
select throws_ok($$select public.portal_self_register('agent','{"businessName":"Self Reg Agency","abn":"85165345717","contactName":"Reg Istrar","email":"reg.istrar@example.test","phone":"0398765432"}')$$,'22023','Agency registration is by invitation only. Please contact Skyline to become a registered agent.','an agent cannot register a business');
select is((select count(*)::int from public.agencies where registration_number='85165345717'),0,'no business is created by the refused registration');
select is((select count(*)::int from public.agency_invitations where email='reg.istrar@example.test')+(select count(*)::int from public.agents where email='reg.istrar@example.test'),0,'and no invitation or agent');
-- Signing up with Google, Facebook or a phone number: the signed-in account completes its details and becomes a student.
reset role;
select is((select count(*)::int from public.agents a join public.portal_profiles p on p.id = a.profile_id where p.auth_user_id = '33000000-0000-0000-0000-000000000077'),0,'a student''s sign-in is never mirrored as an agent');
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-000000000040','google.student@example.test',now());
insert into auth.users(id,phone,phone_confirmed_at) values ('33000000-0000-0000-0000-000000000041','61498765432',now());
insert into auth.users(id,email) values ('33000000-0000-0000-0000-000000000042','unconfirmed@example.test');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000040';
select lives_ok($$select public.portal_self_enrol_complete('{"firstName":"Goo","lastName":"Gle","phone":"+61498000001","dateOfBirth":"2001-03-04"}')$$,'a Google sign-up completes its details');
select is(public.portal_identity()->>'role','student','and signs in as a student straight away');
select is((select a.is_direct from public.enrollment_students s join public.agencies a on a.id=s.agency_id where s.email='google.student@example.test'),true,'under the direct business');
select throws_ok($$select public.portal_self_enrol_complete('{"firstName":"Goo","lastName":"Gle","phone":"+61498000001","dateOfBirth":"2001-03-04"}')$$,'23505',null,'it cannot be completed twice');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000041';
select throws_ok($$select public.portal_self_enrol_complete('{"firstName":"Pho","lastName":"Ne","email":"stu.dent@example.test","dateOfBirth":"2001-03-04"}')$$,'23505',null,'a typed email already on record cannot be claimed');
select lives_ok($$select public.portal_self_enrol_complete('{"firstName":"Pho","lastName":"Ne","email":"phone.student@example.test","dateOfBirth":"2001-03-04"}')$$,'a phone sign-up completes with its verified mobile');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000042';
select throws_ok($$select public.portal_self_enrol_complete('{"firstName":"Un","lastName":"Confirmed","phone":"+61498000002","dateOfBirth":"2001-03-04"}')$$,'42501',null,'an account with nothing verified cannot enrol');
-- An agent signs up with Google: their business waits for review with them as its administrator.
reset role;
select ok(public.abn_checksum_ok('85165345717') and not public.abn_checksum_ok('85165345718') and not public.abn_checksum_ok('8516534571'),'the ABN checksum is enforced');
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-000000000043','google.agent@example.test',now());
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000043';
-- 20261112112500: the post-sign-in agency form refuses agents too.
select throws_ok($$select public.portal_self_register_agent_complete('{"abn":"53004085616","businessName":"Google Agency","contactName":"Goo Agent","phone":"0398765400"}')$$,'42501','Agency registration is by invitation only. Please contact Skyline to become a registered agent.','a signed-in account cannot register a business (invitation only)');
reset role;
select is((select count(*)::int from public.agencies where registration_number='53004085616'),0,'no business is created by the refused form');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000043';
select is(public.portal_resolve_access()->>'state','no_access','the account is told it has no access');
-- A Google student gives only a mobile (migration 20261105100000): no date of birth needed.
reset role;
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-000000000044','mobile.only@example.test',now());
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000044';
select lives_ok($$select public.portal_self_enrol_complete('{"firstName":"Mob","lastName":"Only","phone":"+61498000044"}')$$,'a Google student needs only their mobile');
select throws_ok($$select public.portal_self_enrol_complete('{"firstName":"Bad","lastName":"Dob","phone":"+61498000045","dateOfBirth":"2025-01-01"}')$$,'23505',null,'once set up, the account cannot enrol again');
-- An approved agent is Active before setting a password; an agent of a business waiting for approval is Invited (20261105130000).
reset role;
insert into public.agents(id,business_id,full_name,email,role,status) values
 ('53000000-0000-0000-0000-000000000090','13000000-0000-0000-0000-000000000001','No Password Yet','no.password@example.test','agent','Active');
insert into public.agencies(id,name,code,status,registration_requested_at) values ('13000000-0000-0000-0000-000000000090','Waiting Co','P2-WAIT','Inactive',now());
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
-- pre-existing data (before 20261118023417 no agent is made Active without an agreement): seeded with triggers off
set local session_replication_role = replica;
insert into public.agents(id,business_id,full_name,email,role,status) values
 ('53000000-0000-0000-0000-000000000091','13000000-0000-0000-0000-000000000090','Waiting Admin','waiting.admin@example.test','agency_admin','Active');
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select is((select r->>'status' from jsonb_array_elements(public.admin_business_agents('13000000-0000-0000-0000-000000000001')) r where r->>'email'='no.password@example.test'),'Invited','an approved agent without a password yet is Invited (waiting for their password)');
select is((select r->>'status' from jsonb_array_elements(public.admin_business_agents('13000000-0000-0000-0000-000000000090')) r where r->>'email'='waiting.admin@example.test'),'Invited','an agent of a business waiting for approval is Invited');
-- Agent sign-up checks (20261105140000): the ABN first, then the email and phone against agents of other companies.
reset role;
select is(public.portal_abn_registered('12 345 678 901'),true,'a registered ABN is found, spaces or not');
select is(public.portal_abn_registered('33102417032'),false,'a new ABN is not');
-- The sign-up email / phone clash checks are unreachable while agent self-registration is closed (20261112112500).
reset role;

-- ---------------------------------------------------------------- INT-01 course intakes (20261113200000, 20261113210000)
reset role;
insert into public.agencies(id, name, code) values ('13000000-0000-0000-0000-0000000000a1', 'Intake agency', 'INT-AGENCY');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('23000000-0000-0000-0000-0000000000a1', '33000000-0000-0000-0000-0000000000a1', 'Intake agent', 'intake.agent@example.test');
insert into public.agency_memberships(user_id, agency_id, role) values ('23000000-0000-0000-0000-0000000000a1', '13000000-0000-0000-0000-0000000000a1', 'agent');
insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('int-course-a', 'int-course-a', 'INTA1', 'Intake course A', 'Published', '0803', '511111', 'Certificate III'), ('int-course-b', 'int-course-b', 'INTB1', 'Intake course B', 'Published', '0803', '511111', 'Certificate III');
insert into public.enrollment_students(id, agency_id, full_name, email) values ('73000000-0000-0000-0000-0000000000a1', '13000000-0000-0000-0000-0000000000a1', 'Ina Take', 'ina.take@example.test');
insert into public.enrollment_applications(id, reference, agency_id, assigned_agent_id, status, data, student_id) values
 ('43000000-0000-0000-0000-0000000000a1', 'APP-INT-0001', '13000000-0000-0000-0000-0000000000a1', '23000000-0000-0000-0000-0000000000a1', 'draft', '{}', '73000000-0000-0000-0000-0000000000a1');
create temp table intake_ids(k text primary key, v uuid);
grant select, insert on intake_ids to public;
set local role authenticated;
set local request.jwt.claim.sub = '33000000-0000-0000-0000-0000000000a1';
select throws_ok($$select public.course_intakes_admin('save', 'int-course-a', null, '{"startDate":"2030-01-01"}')$$, '42501', 'Only CMS staff can manage intakes', 'INT-01: an agent cannot manage intakes');
-- NO NEW INTAKES BUT THE COURSE WIZARD (20261121160000): course_intakes_admin no longer creates intakes; the fixture intakes are made
-- directly (as the wizard would), and staff still list, rename, deactivate and delete them through course_intakes_admin.
reset role;
insert into public.course_intakes(course_id, start_date, end_date, label, is_active) values
 ('int-course-a', current_date + 60, null, null, true), ('int-course-a', current_date + 20, current_date + 400, 'Early start', true),
 ('int-course-a', current_date - 10, null, null, true), ('int-course-a', current_date + 90, null, null, false), ('int-course-b', current_date + 30, null, null, true);
-- COURSE-PUBLISH-NEEDS-INTAKE (20261119152917): a course is Published only with an active unit and an open intake (inserted as Published it stays Draft)
insert into public.cms_course_units(id, course_id, code, name, field_of_education_code, vet_flag, nominal_hours, slit_hours, theory_hours, practical_hours, assessment_hours) values
 ('int-unit-a', 'int-course-a', 'INTU1', 'Intake unit A', '040325', true, 80, 80, 32, 32, 16), ('int-unit-b', 'int-course-b', 'INTU2', 'Intake unit B', '040325', true, 80, 80, 32, 32, 16);
-- a course goes live only with a tuition fee (TUITION-BEFORE-LIVE, 20261210160000)
insert into public.course_fee_items(course_id, item_type, label, amount_cents) values ('int-course-a', 'tuition', 'Tuition', 1000000), ('int-course-b', 'tuition', 'Tuition', 1000000);
-- an operational course is Published and Active (the insert made it Draft and Inactive until its fees were set); SIGN-SENT-DRAFT-COURSE (20261214140000) refuses an Inactive (withdrawn) course at submission
update public.cms_courses set status = 'Published', is_active = true where id in ('int-course-a', 'int-course-b');
set local role authenticated;
set local request.jwt.claim.sub = '33000000-0000-0000-0000-000000000002';
select throws_ok(format($$select public.course_intakes_admin('save', 'int-course-a', null, '{"startDate":"%s"}')$$, current_date + 60), '42501', 'Intakes are created only by the course wizard.', 'INT-01: staff cannot add an intake outside the course wizard (20261121160000)');
select is(jsonb_array_length(public.course_intakes_admin('list', 'int-course-a')), 4, 'INT-01: staff list every intake of the course');
select is((select count(*)::int from jsonb_array_elements(public.course_intakes_admin('list', 'int-course-a')) x where x->>'label' = 'Early start'), 1, 'INT-01: with its label');
select is((select count(*)::int from jsonb_array_elements(public.course_intakes_admin('list', 'int-course-a')) x where (x->>'startDate')::date < current_date), 1, 'INT-01: a past intake is listed');
select is((select count(*)::int from jsonb_array_elements(public.course_intakes_admin('list', 'int-course-a')) x where x->>'isActive' = 'false'), 1, 'INT-01: and an inactive one');
select is(jsonb_array_length(public.course_intakes_admin('list', 'int-course-b')), 1, 'INT-01: another course has its own intakes');
reset role;
update public.course_intakes set name = 'INT same name' where course_id = 'int-course-a' and start_date = current_date + 60;
select throws_ok($$update public.course_intakes set name = 'int same name ' where course_id = 'int-course-a' and start_date = current_date + 20$$, '23505', 'This course already has an intake named "int same name". Choose another name.', 'INT-01: two live intakes of a course cannot share a name (INTAKE-NAME-LIVE-ONLY 20261203172000)');
update public.course_intakes set name = null where course_id = 'int-course-a' and start_date = current_date + 60;
set local role authenticated;
set local request.jwt.claim.sub = '33000000-0000-0000-0000-000000000002';
select throws_ok(format($$select public.course_intakes_admin('save', 'int-course-a', null, '{"startDate":"%s","endDate":"%s"}')$$, current_date + 61, current_date + 1), '22023', 'The end date is before the start date', 'INT-01: an end date before the start is refused');
select throws_ok($$select public.course_intakes_admin('list', 'no-such-course')$$, 'P0002', 'Course not found', 'INT-01: an unknown course is refused');
reset role;
insert into intake_ids select 'a20', id from public.course_intakes where course_id = 'int-course-a' and start_date = current_date + 20;
insert into intake_ids select 'a60', id from public.course_intakes where course_id = 'int-course-a' and start_date = current_date + 60;
insert into intake_ids select 'past', id from public.course_intakes where course_id = 'int-course-a' and start_date = current_date - 10;
insert into intake_ids select 'off', id from public.course_intakes where course_id = 'int-course-a' and start_date = current_date + 90;
insert into intake_ids select 'b30', id from public.course_intakes where course_id = 'int-course-b';
create function pg_temp.iv(text) returns uuid language sql stable as $$ select v from intake_ids where k = $1 $$;
set local role authenticated;
set local request.jwt.claim.sub = '33000000-0000-0000-0000-0000000000a1';
select is((select string_agg(x->>'name', ',' order by n) from jsonb_array_elements(public.course_intakes_open('int-course-a')) with ordinality as e(x, n)),
 'Early start', 'INT-01: the dropdown lists only the first active intake that has not started, per study load (ROLLING-INTAKES 20261128161517: lms.intake_upcoming_per_load 1)');
select is((select count(*)::int from jsonb_array_elements(public.course_intakes_open('int-course-a')) x where (x->>'id')::uuid = pg_temp.iv('a60')), 0, 'INT-01: a later upcoming intake of the same study load waits until the earlier one starts');
select is(public.course_intakes_open('int-course-a')->0->>'display', (select public.course_intake_display(i) from public.course_intakes i where i.id = pg_temp.iv('a20')), 'INT-01: the display label comes from course_intake_display (COURSE-MGMT 20261113340000+)');
select is(jsonb_array_length(public.course_intakes_open('int-course-b')), 1, 'INT-01: each course lists its own intakes');
select is((select count(*)::int from public.course_intakes where course_id in ('int-course-a', 'int-course-b')), 4, 'INT-01: an applicant reads only active intakes of courses they can see (the inactive one is hidden)');
select lives_ok(format($$select public.portal_save_draft_v2('43000000-0000-0000-0000-0000000000a1', 0, '{"values":{"preferred_intake":"Next month please"},"courses":[{"courseId":"int-course-a","code":"INTA1","title":"Intake course A","intakeId":"%s"}]}')$$, pg_temp.iv('a20')),
 'INT-01: a draft saves an open intake of its course');
select throws_ok(format($$select public.portal_save_draft_v2('43000000-0000-0000-0000-0000000000a1', 1, '{"courses":[{"courseId":"int-course-a","code":"INTA1","title":"Intake course A","intakeId":"%s"}]}')$$, pg_temp.iv('b30')),
 '22023', 'This intake is not open for the chosen course. Choose the course again and pick one of its intakes.', 'INT-01: a tampered course / intake pair is refused');
select throws_ok(format($$select public.portal_save_draft_v2('43000000-0000-0000-0000-0000000000a1', 1, '{"courses":[{"courseId":"int-course-a","code":"INTA1","title":"Intake course A","intakeId":"%s"}]}')$$, pg_temp.iv('past')),
 '22023', 'This intake is not open for the chosen course. Choose the course again and pick one of its intakes.', 'INT-01: an intake that has started is refused');
select throws_ok(format($$select public.portal_save_draft_v2('43000000-0000-0000-0000-0000000000a1', 1, '{"courses":[{"courseId":"int-course-a","code":"INTA1","title":"Intake course A","intakeId":"%s"}]}')$$, pg_temp.iv('off')),
 '22023', 'This intake is not open for the chosen course. Choose the course again and pick one of its intakes.', 'INT-01: an inactive intake is refused');
select throws_ok($$select public.portal_save_draft_v2('43000000-0000-0000-0000-0000000000a1', 1, '{"courses":[{"courseId":"int-course-a","code":"INTA1","title":"Intake course A","intakeId":"00000000-0000-4000-8000-000000000000"}]}')$$,
 '22023', 'This intake is not open for the chosen course. Choose the course again and pick one of its intakes.', 'INT-01: an unknown intake is refused');
reset role;
select is((select a.data#>>'{values,preferred_intake}' || '|' || a.intake || '|' || c.intake_id from public.enrollment_applications a join public.enrollment_application_courses c on c.application_id = a.id where a.id = '43000000-0000-0000-0000-0000000000a1'),
  (select public.course_intake_display(i) from public.course_intakes i where i.id = pg_temp.iv('a20')) || '|' || (select public.course_intake_display(i) from public.course_intakes i where i.id = pg_temp.iv('a20')) || '|' || pg_temp.iv('a20'), 'INT-01: the application records the intake''s own label, not the text the client sent');
select is(public.application_intake_problem('43000000-0000-0000-0000-0000000000a1'), null, 'INT-01: submission accepts an open intake of the course');
select is((hr.sign_subject('student', '73000000-0000-0000-0000-0000000000a1')->'values') - array['current_date', 'student.address', 'student.phone', 'student.date_of_birth', 'student.passport_number', 'student.nationality', 'course.fees', 'course.duration', 'course.cricos', 'student.first_name', 'student.last_name', 'student.email', 'student.full_name', 'agency.name'],
 jsonb_build_object('course.name', 'Intake course A', 'course.code', 'INTA1', 'course.intake', 'Early start', 'course.start_date', to_char(current_date + 20, 'FMDD FMMonth YYYY'), 'course.end_date', to_char(current_date + 400, 'FMDD FMMonth YYYY'),
  'student.id', 'APP-INT-0001', 'agent.name', 'Intake agent'), 'INT-01: [Intake], [Start Date], [Student ID] and [Agent Name] fill from the student''s record');
update public.enrollment_applications set data = jsonb_set(data, '{values,preferred_intake}', '"Hand edited"') where id = '43000000-0000-0000-0000-0000000000a1';
select is(public.application_intake_problem('43000000-0000-0000-0000-0000000000a1'), 'The preferred intake does not match the chosen intake. Choose the intake again.', 'INT-01: a hand-edited intake label is refused at submission');
update public.course_intakes set is_active = false where id = pg_temp.iv('a20');
select is(public.application_intake_problem('43000000-0000-0000-0000-0000000000a1'), 'The chosen intake is not open for this course any more. Choose another intake.', 'INT-01: an intake closed after it was chosen is refused at submission');
update public.course_intakes set is_active = true where id = pg_temp.iv('a20');
set local role authenticated;
set local request.jwt.claim.sub = '33000000-0000-0000-0000-000000000002';
select throws_ok(format($$select public.course_intakes_admin('delete', 'int-course-a', '%s')$$, pg_temp.iv('a20')), '23514', 'This intake is chosen on 1 application(s). Deactivate it instead of deleting it.', 'INT-01: a chosen intake is not deleted');
select throws_ok(format($$select public.course_intakes_admin('save', 'int-course-a', '%s', '{"startDate":"%s"}')$$, pg_temp.iv('a20'), current_date + 21), '23514', null, 'INT-01: a chosen intake keeps its start date');
select lives_ok(format($$select public.course_intakes_admin('save', 'int-course-a', '%s', '{"startDate":"%s","label":"Renamed"}')$$, pg_temp.iv('a20'), current_date + 20), 'INT-01: its label can change');
do $$ begin perform public.course_intakes_admin('delete', 'int-course-a', pg_temp.iv('off')); end $$;
select is(pg_temp.q(format('select (archived_at is not null)::text from public.course_intakes where id = %L', pg_temp.iv('off'))), 'true', 'INT-01: an unused intake is deleted (archived: lms_intake_archive, the row is kept)');
set local request.jwt.claim.sub = '33000000-0000-0000-0000-0000000000a1';
select lives_ok(format($$select public.portal_save_draft_v2('43000000-0000-0000-0000-0000000000a1', %s, '{"courses":[{"courseId":"int-course-a","code":"INTA1","title":"Intake course A"}]}')$$, pg_temp.q($$select draft_version::text from public.enrollment_applications where id = '43000000-0000-0000-0000-0000000000a1'$$)),
 'INT-01: a client without the intake dropdown still saves (release 1)');
reset role;
select is(public.application_intake_problem('43000000-0000-0000-0000-0000000000a1'), 'Choose an intake for the course', 'INT-01: but such an application cannot be submitted once 20261113210000 is released');
select is(has_function_privilege('anon', 'public.course_intakes_open(text)', 'execute') or has_function_privilege('anon', 'public.course_intakes_admin(text, text, uuid, jsonb)', 'execute')
 or has_function_privilege('authenticated', 'public.application_intake_problem(uuid)', 'execute') or has_table_privilege('authenticated', 'public.course_intakes', 'insert'), false, 'INT-01: no anonymous access, no direct writes');
-- Fallback (owner's decision 2026-11-11): a course without open intakes offers the next twelve months, as before.
reset role;
insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('int-course-c', 'int-course-c', 'INTC1', 'Intake course C', 'Published', '0803', '511111', 'Certificate III');
-- a course Published before COURSE-PUBLISH-NEEDS-INTAKE (20261119152917; past rows are not re-checked): the fallback months still apply to it
set local session_replication_role = replica;
update public.cms_courses set status = 'Published', is_active = true where id = 'int-course-c'; -- operational (SIGN-SENT-DRAFT-COURSE refuses an Inactive course)
set local session_replication_role = origin;
insert into public.enrollment_applications(id, reference, agency_id, assigned_agent_id, status, data, student_id) values
 ('43000000-0000-0000-0000-0000000000a2', 'APP-INT-0002', '13000000-0000-0000-0000-0000000000a1', '23000000-0000-0000-0000-0000000000a1', 'draft', '{}', '73000000-0000-0000-0000-0000000000a1');
set local role authenticated;
set local request.jwt.claim.sub = '33000000-0000-0000-0000-0000000000a1';
select is(jsonb_array_length(public.course_intakes_open('int-course-c')), 12, 'INT-01 fallback: a course without intakes lists twelve start months');
select is(public.course_intakes_open('int-course-c')->0->>'display', to_char(date_trunc('month', public.course_intake_today()::timestamp) + interval '1 month', 'FMMonth YYYY'), '...from next month, labelled by the database');
select is((select bool_and((x->>'fallback')::boolean and x->>'id' is null) from jsonb_array_elements(public.course_intakes_open('int-course-c')) x), true, '...marked as fallback months, with no intake row');
select is((select bool_or((x->>'fallback')::boolean) from jsonb_array_elements(public.course_intakes_open('int-course-a')) x), false, 'INT-01 fallback: a course with real intakes lists only those');
select lives_ok(format($$select public.portal_save_draft_v2('43000000-0000-0000-0000-0000000000a2', 0, '{"values":{"preferred_intake":"%s"},"courses":[{"courseId":"int-course-c","code":"INTC1","title":"Intake course C"}]}')$$, to_char(date_trunc('month', public.course_intake_today()::timestamp) + interval '1 month', 'FMMonth YYYY')),
 'INT-01 fallback: a draft saves a start month for a course without intakes');
reset role;
select is(public.application_intake_problem('43000000-0000-0000-0000-0000000000a2'), null, 'INT-01 fallback: submission accepts a listed month');
update public.enrollment_applications set data = jsonb_set(data, '{values,preferred_intake}', '"Whenever suits"') where id = '43000000-0000-0000-0000-0000000000a2';
select is(public.application_intake_problem('43000000-0000-0000-0000-0000000000a2'), 'Choose one of the listed start months for the course.', 'INT-01 fallback: any other text is refused');
insert into public.course_intakes(course_id, start_date) values ('int-course-c', current_date + 50);
select is(public.application_intake_problem('43000000-0000-0000-0000-0000000000a2'), 'Choose an intake for the course', 'INT-01 fallback: once the course has a real intake, a month alone is refused');
select is((select bool_or((x->>'fallback')::boolean) from jsonb_array_elements(public.course_intakes_open('int-course-c')) x), false, '...and only the real intake is listed');

-- An email is unique WITHIN a role (hosted 20261112042544 email_unique_per_role, 20261112042642 portal_invite_single_login_role;
-- local 20261113230000 find_student_by_email). Same-role duplicates (also by case / spaces) are refused with 23505 + hint
-- email_taken. EMAIL-ONE-ROLE (20261125080517): one email belongs to one role only (student, agent or staff); within a role the
-- person's own linked records stay allowed (a CMS user with an HR profile). pg_temp.email_err returns
-- 'ok' or '<sqlstate>:<hint>' so the hint the forms map is asserted, not only the code.
reset role;
create function pg_temp.email_err(p_sql text) returns text language plpgsql as $$
declare c text; h text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics c = returned_sqlstate, h = pg_exception_hint;
  return c || ':' || coalesce(h, '');
end $$;
grant execute on function pg_temp.email_err(text) to authenticated, anon;
insert into public.agencies(id, name, code) values
 ('ee000000-0000-0000-0000-0000000000a1', 'Identity X', 'IDX-X'), ('ee000000-0000-0000-0000-0000000000a2', 'Identity Y', 'IDX-Y');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into auth.users(id, email, email_confirmed_at) values
 ('ee000000-0000-0000-0000-0000000000b1', 'idx.admin.x@example.test', now()),
 ('ee000000-0000-0000-0000-0000000000b2', 'agent.one@example.test', now()),
 ('ee000000-0000-0000-0000-0000000000b3', 'cms.admin@example.test', now());
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('ee000000-0000-0000-0000-0000000000c1', 'ee000000-0000-0000-0000-0000000000b1', 'Identity admin X', 'idx.admin.x@example.test'),
 ('ee000000-0000-0000-0000-0000000000c2', 'ee000000-0000-0000-0000-0000000000b2', 'Agent One', 'agent.one@example.test');
-- The agent record first: agent_membership_sync links a membership to it (and makes one for the agency admin).
insert into public.agents(id, business_id, profile_id, full_name, email) values
 ('ee000000-0000-0000-0000-0000000000d1', 'ee000000-0000-0000-0000-0000000000a1', 'ee000000-0000-0000-0000-0000000000c2', 'Agent One', 'agent.one@example.test');
insert into public.agency_memberships(user_id, agency_id, role) values
 ('ee000000-0000-0000-0000-0000000000c1', 'ee000000-0000-0000-0000-0000000000a1', 'agency_admin'),
 ('ee000000-0000-0000-0000-0000000000c2', 'ee000000-0000-0000-0000-0000000000a1', 'agent');
insert into public.enrollment_students(id, agency_id, agent_id, full_name, email, phone) values
 ('ee000000-0000-0000-0000-0000000000e1', 'ee000000-0000-0000-0000-0000000000a1', 'ee000000-0000-0000-0000-0000000000d1', 'Stu X', 'stu.x@example.test', '+61400000101'),
 ('ee000000-0000-0000-0000-0000000000e2', 'ee000000-0000-0000-0000-0000000000a2', null, 'Stu Y', 'stu.y@example.test', '+61400000102'),
 ('ee000000-0000-0000-0000-0000000000e4', 'ee000000-0000-0000-0000-0000000000a1', null, 'Stu Unassigned', 'stu.unassigned@example.test', '+61400000106');
insert into public.cms_users(id, name, email, role, status, auth_user_id) values
 ('idx-cms-admin', 'Identity CMS admin', 'cms.admin@example.test', 'Admin', 'Active', 'ee000000-0000-0000-0000-0000000000b3');
insert into hr.staff_profiles(id, first_name, last_name, email) values ('ee000000-0000-0000-0000-0000000000f1', 'Hr', 'One', 'hr.one@example.test');
-- CMS staff users
select is(pg_temp.email_err($$insert into public.cms_users(id, name, email, role, status) values ('idx-cms-dup', 'Dup', ' CMS.Admin@Example.test ', 'Editor', 'Active')$$), '23505:email_taken', 'identity: a second CMS user with the same email (case and spaces differ) is refused as email_taken');
select is(pg_temp.email_err($$insert into public.cms_users(id, name, email, role, status) values ('idx-cms-agent', 'Agent as staff', 'agent.one@example.test', 'Editor', 'Active')$$), '23505:email_taken', 'identity: an agent''s email cannot also be a CMS user (EMAIL-ONE-ROLE 20261125080517)');
select is(pg_temp.email_err($$update public.cms_users set name = 'Renamed' where id = 'idx-cms-admin'$$), 'ok', 'identity: editing a CMS user without changing the email works');
select is(pg_temp.email_err($$insert into public.cms_users(id, name, email, role, status) values ('idx-cms-new', 'New', 'cms.new@example.test', 'Editor', 'Active')$$), 'ok', 'identity: a brand-new CMS user email works');
-- HR staff profiles
select is(pg_temp.email_err($$insert into hr.staff_profiles(first_name, last_name, email) values ('Dup', 'Hr', 'HR.One@example.test ')$$), '23505:email_taken', 'identity: a second HR staff profile with the same email (case and spaces differ) is refused');
select is(pg_temp.email_err($$insert into hr.staff_profiles(first_name, last_name, email) values ('Cms', 'Admin', 'cms.admin@example.test')$$), 'ok', 'identity: a CMS user may also have an HR staff profile');
select is(pg_temp.email_err($$update hr.staff_profiles set first_name = 'Harriet' where id = 'ee000000-0000-0000-0000-0000000000f1'$$), 'ok', 'identity: editing an HR staff profile without changing the email works');
select is(pg_temp.email_err($$insert into hr.staff_profiles(first_name, last_name, email) values ('New', 'Hr', 'hr.new@example.test')$$), 'ok', 'identity: a brand-new HR staff email works');
-- Agents (agent + agency admin = one role)
select is(pg_temp.email_err($$insert into public.agents(business_id, full_name, email) values ('ee000000-0000-0000-0000-0000000000a2', 'Dup', ' Agent.One@Example.test')$$), '23505:email_taken', 'identity: an agent email already used in another agency is refused (case and spaces differ)');
select is(pg_temp.email_err($$insert into public.agents(business_id, full_name, email, role) values ('ee000000-0000-0000-0000-0000000000a1', 'Dup admin', 'agent.one@example.test', 'agency_admin')$$), '23505:email_taken', 'identity: agent and agency admin are one role: a second agent record in the same agency is refused');
select is(pg_temp.email_err($$insert into public.agents(business_id, full_name, email) values ('ee000000-0000-0000-0000-0000000000a2', 'Student as agent', 'stu.y@example.test')$$), '23505:email_taken', 'identity: a student''s email cannot also be an agent (EMAIL-ONE-ROLE)');
select is(pg_temp.email_err($$update public.agents set phone = '+61400000999' where id = 'ee000000-0000-0000-0000-0000000000d1'$$), 'ok', 'identity: editing an agent without changing the email works');
select is(pg_temp.email_err($$insert into public.agents(business_id, full_name, email) values ('ee000000-0000-0000-0000-0000000000a1', 'New agent', 'agent.new@example.test')$$), 'ok', 'identity: a brand-new agent email works');
-- Students
select is(pg_temp.email_err($$insert into public.enrollment_students(agency_id, full_name, email, phone) values ('ee000000-0000-0000-0000-0000000000a1', 'Dup', ' STU.Y@example.test', '+61400000103')$$), '23505:email_taken', 'identity: another business''s student email is refused for a new student (case and spaces differ)');
select is(pg_temp.email_err($$insert into public.enrollment_students(id, agency_id, full_name, email, phone) values ('ee000000-0000-0000-0000-0000000000e3', 'ee000000-0000-0000-0000-0000000000a1', 'Agent as student', 'agent.one@example.test', '+61400000104')$$), '23505:email_taken', 'identity: an agent''s email cannot also be a student (EMAIL-ONE-ROLE)');
select is(pg_temp.email_err($$update public.enrollment_students set full_name = 'Stu X Renamed' where id = 'ee000000-0000-0000-0000-0000000000e1'$$), 'ok', 'identity: editing a student without changing the email works');
select is(pg_temp.email_err($$update public.enrollment_students set email = 'stu.x@example.test', phone = '+61400000111' where id = 'ee000000-0000-0000-0000-0000000000e1'$$), 'ok', 'identity: saving a student with their own email again works');
select is(pg_temp.email_err($$insert into public.enrollment_students(agency_id, full_name, email, phone) values ('ee000000-0000-0000-0000-0000000000a1', 'New student', 'stu.new@example.test', '+61400000105')$$), 'ok', 'identity: a brand-new student email works');
-- Self-service student profiles
select is(pg_temp.email_err($$insert into public.student_profiles(id, email) values ('ee000000-0000-0000-0000-000000000071', 'sp.one@example.test')$$), 'ok', 'identity: a brand-new student profile email works');
select is(pg_temp.email_err($$insert into public.student_profiles(id, email) values ('ee000000-0000-0000-0000-000000000072', ' SP.One@example.test')$$), '23505:email_taken', 'identity: a second student profile with the same email (case and spaces differ) is refused');
select is(pg_temp.email_err($$insert into public.student_profiles(id, email) values ('ee000000-0000-0000-0000-000000000073', 'agent.new@example.test')$$), '23505:email_taken', 'identity: an agent''s email cannot also be a student profile (EMAIL-ONE-ROLE)');
select is(pg_temp.email_err($$update public.student_profiles set email = 'sp.one@example.test' where id = 'ee000000-0000-0000-0000-000000000071'$$), 'ok', 'identity: saving a student profile with its own email works');
-- Live check (CMS admin signed in)
set local role authenticated;
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b3';
select is(public.email_available(' Agent.One@Example.test ', 'agent')->>'available', 'false', 'email_available: an agent email is taken for another agent (case and spaces differ)');
select is(public.email_available('agent.one@example.test', 'agent', 'ee000000-0000-0000-0000-0000000000d1')->>'available', 'true', 'email_available: an agent editing their own record is not flagged');
select is(public.email_available('hr.one@example.test', 'agent')->>'available', 'false', 'email_available: an HR staff email is taken for an agent (EMAIL-ONE-ROLE)');
select is(public.email_available('hr.one@example.test', 'hr_staff')->>'message', 'This email is already used by a staff member (HRMS › Employees): Harriet One. One email can be used for one role only.', 'email_available: a second HR staff profile is flagged with the field message, naming the place for a CMS admin (EMAIL-ONE-ROLE)');
select is(public.email_available('hr.one@example.test', 'staff')->>'available', 'true', 'email_available: a CMS user and an HR profile are separate records');
select is(pg_temp.email_err($$select public.email_available('x@example.test', null)$$), '22023:', 'email_available: the role is required');
set local role anon;
select is(pg_temp.email_err($$select public.email_available('x@example.test', 'agent')$$), '42501:', 'email_available: signed-out callers are refused');
-- Portal invitations
reset role;
select is(pg_temp.email_err($$insert into public.agency_invitations(agency_id, email, role, full_name) values ('ee000000-0000-0000-0000-0000000000a2', 'Agent.One@example.test', 'agent', 'Agent One')$$), '23505:email_taken', 'identity: an agent cannot be invited into a second agency');
select is(pg_temp.email_err($$insert into public.agency_invitations(id, agency_id, email, role, full_name) values ('ee000000-0000-0000-0000-000000000091', 'ee000000-0000-0000-0000-0000000000a1', 'agent.one@example.test', 'agent', 'Agent One')$$), 'ok', 'identity: inviting an agent into their own agency works');
select is(pg_temp.email_err($$update public.agency_invitations set status = 'pending', email = email, sent_count = sent_count + 1, expires_at = now() + interval '7 days' where id = 'ee000000-0000-0000-0000-000000000091'$$), 'ok', 'identity: resending an agent invite to the same person works');
select is(pg_temp.email_err($$insert into public.agency_invitations(agency_id, email, role, full_name, student_id) values ('ee000000-0000-0000-0000-0000000000a1', 'agent.one@example.test', 'student', 'Agent as student', 'ee000000-0000-0000-0000-0000000000e4')$$), '23505:email_taken', 'identity: a student invite to an email that signs in as an agent is refused (email_taken: EMAIL-ONE-ROLE runs before the login-role check)');
select is(pg_temp.email_err($$insert into public.agency_invitations(agency_id, email, role, full_name, student_id) values ('ee000000-0000-0000-0000-0000000000a1', 'stu.y@example.test', 'student', 'Wrong student', 'ee000000-0000-0000-0000-0000000000e1')$$), '23505:email_taken', 'identity: a student invite to another student''s email is refused');
select is(pg_temp.email_err($$insert into public.agency_invitations(id, agency_id, email, role, full_name, student_id) values ('ee000000-0000-0000-0000-000000000092', 'ee000000-0000-0000-0000-0000000000a1', 'stu.x@example.test', 'student', 'Stu X', 'ee000000-0000-0000-0000-0000000000e1')$$), 'ok', 'identity: inviting a student with their own email works');
select is(pg_temp.email_err($$update public.agency_invitations set status = 'pending', email = email, sent_count = sent_count + 1 where id = 'ee000000-0000-0000-0000-000000000092'$$), 'ok', 'identity: resending a student invite to the same student works');
-- Applications: the email step (find_student_by_email, 20261113230000)
set local role authenticated;
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b1';
select is(public.find_student_by_email('stu.x@example.test')->>'status', 'student', 'applications: an agency admin is offered their business''s student for reuse');
select is(public.find_student_by_email(' STU.X@Example.test ')->>'id', 'ee000000-0000-0000-0000-0000000000e1', '...found by a case / spaces variant');
select is(public.find_student_by_email('stu.y@example.test'), '{"status": "taken"}'::jsonb, 'applications: another business''s student is only "taken" (no id, name or business)');
select is(public.find_student_by_email('hr.one@example.test'), jsonb_build_object('status', 'in_use', 'message', 'This email is already in use. Please use a different email address.', 'detail', null, 'where', null), 'applications: a staff member''s email is refused up front with the save''s words, no place for a portal user (STUDENT-EMAIL-STEP-ONE-ROLE; no where since EMAIL-IN-USE-WHERE)');
select is(public.find_student_by_email('idx.admin.x@example.test')->>'status', 'in_use', 'applications: an agent''s login email is refused up front, as the save refuses it (STUDENT-EMAIL-STEP-ONE-ROLE)');
select is(public.find_student_by_email('brand.new@example.test')->>'status', 'free', 'applications: a brand-new email is free');
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b2';
select is(public.find_student_by_email('stu.x@example.test')->>'status', 'student', 'applications: an agent is offered their own student for reuse');
select is(public.find_student_by_email('stu.unassigned@example.test'), '{"status": "taken"}'::jsonb, 'applications: an agent is not offered another agent''s (or an unassigned) student in the business');
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b3';
select is(public.find_student_by_email('stu.y@example.test')->>'status', 'student', 'applications: a SLIT admin is offered any student for reuse');
select is(public.find_student_by_email('hr.one@example.test')->>'detail' like 'Used by a staff member (HRMS › Employees)% One email can be used for one role only.', true, 'applications: an Admin gets the detail (where the email is used; EMAIL-IN-USE-WHERE: Admin or RTO Manager only)');
select is(public.find_student_by_email('hr.one@example.test')->'where'->>'table', 'staff_profiles', 'applications: ...and the record that holds it, for the drawer link (EMAIL-IN-USE-WHERE)');
set local role anon;
select is(pg_temp.email_err($$select public.find_student_by_email('stu.x@example.test')$$), '42501:', 'applications: signed-out callers cannot look up students');
set local role authenticated;
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b1';
select is(pg_temp.email_err($$select public.portal_student_save(null, 'ee000000-0000-0000-0000-0000000000d1', 'Dup', 'stu.y@example.test', '+61400000106')$$), '23505:email_taken', 'applications: a new student with another business''s student email is refused as email_taken');
select is(pg_temp.email_err($$select public.portal_student_save(null, 'ee000000-0000-0000-0000-0000000000d1', 'Again', 'Stu.X@example.test', '+61400000107')$$), '23505:email_taken', 'applications: a second student with an existing student''s email is refused as email_taken');
select is(pg_temp.email_err($$select public.portal_student_save(null, 'ee000000-0000-0000-0000-0000000000d1', 'Staff email student', 'hr.one@example.test', '+61400000108')$$), '23505:email_taken', 'applications: a staff member''s email cannot be a new student (EMAIL-ONE-ROLE 20261125080517)');
select is(pg_temp.email_err($$select public.portal_create_student_application('idx-reuse-1', 'ee000000-0000-0000-0000-0000000000e1')$$), 'ok', 'applications: the existing student gets the new application');
reset role;
select is((select count(*)::int from public.enrollment_students where lower(btrim(email)) = 'stu.x@example.test'), 1, 'applications: reuse made no second student');
select is((select count(*)::int from public.enrollment_applications where student_id = 'ee000000-0000-0000-0000-0000000000e1'), 1, '...and the application belongs to that student');
select is(pg_temp.email_err($$update public.enrollment_applications set student_name = 'Stu X', data = jsonb_set(data, '{values,first_name}', '"Stu"') where student_id = 'ee000000-0000-0000-0000-0000000000e1'$$), 'ok', 'applications: editing the draft without changing the email works');
-- 20261113240000: the functions' own duplicate-email refusals carry hint email_taken (a mobile duplicate does not).
set local role authenticated;
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b3';
select is(pg_temp.email_err($$select public.admin_student_update('ee000000-0000-0000-0000-0000000000e1', 'Stu X', 'STU.Y@example.test', '+61400000111', null, '', '', null)$$), '23505:email_taken', 'hints: Edit student to another student''s email is email_taken');
select is(pg_temp.email_err($$select public.admin_student_update('ee000000-0000-0000-0000-0000000000e1', 'Stu X', 'stu.x@example.test', '+61400000102', null, '', '', null)$$), '23505:', 'hints: Edit student to another student''s mobile has no email hint');
select is(pg_temp.email_err($$select public.admin_student_update('ee000000-0000-0000-0000-0000000000e1', 'Stu X Again', 'stu.x@example.test', '+61400000111', null, '', '', null)$$), 'ok', 'hints: Edit student keeping the email works');
select is(pg_temp.email_err($$select public.admin_agent_activate(null, 'ee000000-0000-0000-0000-0000000000a1', 'Second Agent One', 'agent.one@example.test')$$), '23505:email_taken', 'hints: Activate agent with an email already in the business is email_taken');
reset role;
select is(pg_temp.email_err($$select public.portal_invitation_create('ee000000-0000-0000-0000-0000000000b1', null, 'agent.one@example.test', 'Agent One', 'agent')$$), '23505:email_taken', 'hints: a second invitation to a pending invitee is email_taken');
select is(pg_temp.email_err($$select public.portal_invitation_create('ee000000-0000-0000-0000-0000000000b1', null, 'idx.admin.x@example.test', 'Identity admin X', 'agent')$$), '23505:email_taken', 'hints: inviting an email that already signs in to the portal is email_taken');
insert into auth.users(id, phone, phone_confirmed_at) values ('ee000000-0000-0000-0000-0000000000b4', '61400000199', now());
set local role authenticated;
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b4';
select is(pg_temp.email_err($$select public.portal_self_enrol_complete('{"email":"Stu.Y@example.test","firstName":"Phone","lastName":"Person"}')$$), '23505:email_taken', 'hints: Complete profile with another student''s email is email_taken');
-- 20261113250000: the live check knows the agent's own business; the student search hides other people's students.
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b3';
select is(public.email_available('agent.one@example.test', 'agent', 'ee000000-0000-0000-0000-0000000000d1')->>'available', 'true', 'rule fix: an agent''s own pending invite in their own business is not "taken"');
reset role;
insert into public.agency_invitations(agency_id, email, role, full_name) values ('ee000000-0000-0000-0000-0000000000a2', 'pending.y@example.test', 'agent', 'Pending Y');
set local role authenticated;
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b3';
select is(public.email_available('pending.y@example.test', 'agent', 'ee000000-0000-0000-0000-0000000000d1')->>'available', 'false', 'rule fix: a pending agent invite into another business still counts');
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b1';
select is(public.portal_student_find('stu.y@example.test'), '[{"taken": true}]'::jsonb, 'rule fix: another business''s student is only {"taken": true} (no business name)');
select is(public.portal_student_find('stu.x@example.test')->0->>'id', 'ee000000-0000-0000-0000-0000000000e1', 'rule fix: the agency admin still finds their business''s student');
set local request.jwt.claim.sub = 'ee000000-0000-0000-0000-0000000000b2';
select is(public.portal_student_find('stu.unassigned@example.test'), '[{"taken": true}]'::jsonb, 'rule fix: an agent does not see an unassigned student of the business');
select is(public.portal_student_find('', '+61400000111')->0->>'name', 'Stu X Again', 'rule fix: an agent finds their own student by mobile');
-- OFFER-DEPOSIT (20261116230000): signing accepts the offer at once; the initial deposit is tracked on its own (pending until Stripe verifies it), with reminders.
reset role;
insert into hr.sign_requests(id, title, recipient_name, recipient_email, original_path, original_hash, state, created_by, reference, category, offer_letter_id) values
 ('7a000000-0000-0000-0000-0000000000a1','Letter of Offer','Direct Student','direct.student@example.test','7a000000-0000-0000-0000-0000000000a1/original.pdf',repeat('a',64),'sent','33000000-0000-0000-0000-000000000002','SLIT-TEST-0001','student_offer_letter',(select id from public.enrollment_offer_letters where application_id='43000000-0000-0000-0000-000000000036' order by issued_at desc limit 1)),
 ('7a000000-0000-0000-0000-0000000000a2','Letter of Offer','Asha Patel','mismatch@example.test','7a000000-0000-0000-0000-0000000000a2/original.pdf',repeat('b',64),'sent','33000000-0000-0000-0000-000000000002','SLIT-TEST-0002','student_offer_letter',(select id from public.enrollment_offer_letters where application_id='43000000-0000-0000-0000-000000000037' order by issued_at desc limit 1));
insert into hr.sign_recipients(id, request_id, role_key, role_label, name, email, signing_order, required, state) values
 ('7c000000-0000-0000-0000-0000000000c1','7a000000-0000-0000-0000-0000000000a1','student','Student','Direct Student','direct.student@example.test',1,true,'sent'),
 ('7c000000-0000-0000-0000-0000000000c2','7a000000-0000-0000-0000-0000000000a2','student','Student','Asha Patel','mismatch@example.test',1,true,'sent');
update public.enrollment_offer_letters set payment_amount_cents=150000, payment_currency='aud', payment_description='Initial deposit', signing_request_id='7a000000-0000-0000-0000-0000000000a1' where application_id='43000000-0000-0000-0000-000000000036';
update public.enrollment_offer_letters set signing_request_id='7a000000-0000-0000-0000-0000000000a2' where application_id='43000000-0000-0000-0000-000000000037';
insert into public.payments(id, subject_type, subject_id, description, amount_cents, currency, timing, status) values ('7b000000-0000-0000-0000-0000000000b1','sign_request','7a000000-0000-0000-0000-0000000000a1','Initial deposit',150000,'aud','after_sign','pending');
select is(public.offer_money_label(150000,'aud'),'AUD$1,500.00','OFFER-DEPOSIT: money prints as AUD$1,500.00');
select lives_ok($$select public.offer_letter_accept_signed((select id from public.enrollment_offer_letters where application_id='43000000-0000-0000-0000-000000000036' order by issued_at desc limit 1),'7a000000-0000-0000-0000-0000000000a1','Direct Student','\x255044462d312e34'::bytea,repeat('c',64),'\x255044462d312e34'::bytea,repeat('d',64),'NO','203.0.113.1')$$,'signing a letter that asks for a deposit');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000036'),'offer_accepted','signing accepts the offer at once, deposit or not');
select is(pg_temp.letter('43000000-0000-0000-0000-000000000036',$q$(signed_at is not null)::text||'|'||(accepted_at is not null)::text||'|'||accepted_via||'|'||(deposit_paid_at is null)::text$q$),'true|true|signing|true','the letter is signed and accepted via signing; the deposit is still pending');
select is((select count(*)||'|'||max(payload->>'deposit') from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-000000000036' and new_status='offer_accepted' and action_key='accept_offer'),'1|pending','one accept_offer history row, noting the pending deposit');
select is((select public.offer_letter_payment_required(l) from public.enrollment_offer_letters l where l.application_id='43000000-0000-0000-0000-000000000036' order by issued_at desc limit 1),false,'INITIAL-FEES (20261211240000): signing never asks for the deposit; the initial fees are invoiced on the application');
select throws_ok($$select public.offer_letter_accept_signed((select id from public.enrollment_offer_letters where application_id='43000000-0000-0000-0000-000000000036' order by issued_at desc limit 1),'7a000000-0000-0000-0000-0000000000a1','Direct Student','\x255044462d312e34'::bytea,repeat('c',64),'\x255044462d312e34'::bytea,repeat('d',64),'NO','203.0.113.1')$$,'P0001','This offer was already accepted','an accepted letter is not signed twice');
select is((select (s->>'offer')||'|'||(s->>'acceptedVia')||'|'||(s->>'paymentRequired')||'|'||(s->>'hasPayment')||'|'||(s->>'coeLabel')||'|'||(s->'institution' is not null)::text from public.offer_signing_state('7a000000-0000-0000-0000-0000000000a1') s),'true|signing|false|true|CoE|true','offer_signing_state: accepted, no payment asked (INITIAL-FEES), CoE wording');
select is((public.offer_signing_state('7a000000-0000-0000-0000-0000000000ff'))->>'offer','false','a request that is not an offer letter reports offer false');
-- The completion email of the signer carries the deposit (amount and a fresh token); the administrator's copy does not.
select is((select (j->>'label')||'|'||(length(j->>'token'))::text from public.offer_deposit_mail_json('7a000000-0000-0000-0000-0000000000a1','completed','recipient') j),null,'INITIAL-FEES: the signer''s completion email carries no deposit link');
select is(public.offer_deposit_mail_json('7a000000-0000-0000-0000-0000000000a1','completed','admin'),null,'no deposit link in the administrator''s copy');
select hr.sign_queue('7a000000-0000-0000-0000-0000000000a1','7c000000-0000-0000-0000-0000000000c1','completed','completed:test:7c000000-0000-0000-0000-0000000000c1');
select is((select j->'deposit'->>'label' from jsonb_array_elements(public.signing_service('notify_claim',null,null,'{"limit":50}')) j where j->>'request_id'='7a000000-0000-0000-0000-0000000000a1' and j->>'kind'='completed'),null,'INITIAL-FEES: notify_claim hands the completion job no deposit');
select ok(not exists(select 1 from hr.sign_tokens t where t.recipient_id='7c000000-0000-0000-0000-0000000000c1'),'INITIAL-FEES: no payment token is made for the signer');
-- INITIAL-FEES (20261211240000): deposit reminders are retired (the application's initial fees have their own reminders).
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.offer_deposit_reminder_send('43000000-0000-0000-0000-000000000036')$$,'22023','There is no outstanding deposit on this offer','staff: no deposit reminder');
select throws_ok($$select public.offer_deposit_reminder_send('43000000-0000-0000-0000-000000000036', true)$$,'22023','There is no outstanding deposit on this offer','staff: not even forced');
select ok(true,'(reminder slot kept)');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000030';
select throws_ok($$select public.offer_deposit_reminder_send('43000000-0000-0000-0000-000000000036')$$,'22023',null,'the agency''s agent: no deposit reminder either');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000077';
select throws_ok($$select public.offer_deposit_reminder_send('43000000-0000-0000-0000-000000000036', true)$$,'42501',null,'a student cannot send reminders');
reset role;
select is((select reminder_count::text||'|'||(last_reminder_at is not null)::text from public.payments where id='7b000000-0000-0000-0000-0000000000b1'),'0|false','no reminders counted');
select is((select count(*) from public.notification_deliveries d where d.application_id='43000000-0000-0000-0000-000000000036' and d.event='offer_deposit_reminder' and d.recipient_email='direct.student@example.test' and d.signing)::int,0,'no deposit reminder email');
select is((select count(*) from public.portal_audit_log where application_id='43000000-0000-0000-0000-000000000036' and action='offer_deposit_reminder')::int,0,'nothing in the audit log');
select ok(not exists(select 1 from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000036' and event='offer_deposit_reminder'),'email-sender gets no deposit reminder');
-- Automatic deposit reminders are retired too (initial_fees_reminders_tick replaces them).
update public.enrollment_offer_letters set deposit_auto_remind=true where application_id='43000000-0000-0000-0000-000000000036';
update public.payments set last_reminder_at=now()-interval '4 days' where id='7b000000-0000-0000-0000-0000000000b1';
select is(public.offer_deposit_reminders_tick(),0,'INITIAL-FEES: no automatic deposit reminder');
select is(public.offer_deposit_reminders_tick(),0,'and not again until 3 more days');
update public.payments set last_reminder_at=now()-interval '4 days' where id='7b000000-0000-0000-0000-0000000000b1';
select is(public.offer_deposit_reminders_tick()::text||'|'||(select reminder_count from public.payments where id='7b000000-0000-0000-0000-0000000000b1')::text,'0|0','never any');
-- The verified deposit: amount and currency must match; then deposit_paid_at, one history row, the confirmation email.
update public.payments set status='paid', amount_cents=100000, amount_paid_cents=100000, paid_at=now() where id='7b000000-0000-0000-0000-0000000000b1';
select lives_ok($$select public.offer_letter_deposit_paid('7a000000-0000-0000-0000-0000000000a1','7b000000-0000-0000-0000-0000000000b1')$$,'a paid amount that differs from the letter is handled without error');
select is(pg_temp.letter('43000000-0000-0000-0000-000000000036',$q$(deposit_paid_at is null)::text$q$),'true','a mismatched amount does not count as the deposit');
select ok(exists(select 1 from public.portal_audit_log where application_id='43000000-0000-0000-0000-000000000036' and action='offer_deposit_mismatch' and detail->>'reason'='amount' and (detail->>'expected_cents')::int=150000 and (detail->>'paid_cents')::int=100000),'the mismatch is flagged in the audit log with both amounts');
select public.offer_letter_deposit_paid('7a000000-0000-0000-0000-0000000000a1','7b000000-0000-0000-0000-0000000000b1');
select is((select count(*) from public.portal_audit_log where application_id='43000000-0000-0000-0000-000000000036' and action='offer_deposit_mismatch')::int,1,'a retried event flags the same payment once');
update public.payments set amount_cents=150000, amount_paid_cents=150000, receipt_url='https://pay.stripe.com/receipts/test' where id='7b000000-0000-0000-0000-0000000000b1';
select lives_ok($$select public.offer_letter_deposit_paid('7a000000-0000-0000-0000-0000000000a1','7b000000-0000-0000-0000-0000000000b1')$$,'the matching deposit');
select is(pg_temp.letter('43000000-0000-0000-0000-000000000036',$q$(deposit_paid_at is not null)::text||'|'||accepted_via$q$),'true|signing','deposit_paid_at is recorded; the acceptance is unchanged');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000036'),'offer_accepted','the status stays Offer accepted (no status between it and CoE / VoE issued)');
select is((select count(*)||'|'||max(note)||'|'||max(previous_status)||'>'||max(new_status) from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-000000000036' and action_key='deposit_paid'),'1|Initial deposit paid AUD$1,500.00|offer_accepted>offer_accepted','one "Initial deposit paid" history row');
select is((select count(*) from public.notification_deliveries d where d.application_id='43000000-0000-0000-0000-000000000036' and d.event='offer_deposit_paid' and d.recipient_email='direct.student@example.test' and d.body like '%Payment received, thank you%' and d.body like '%CoE will be issued soon%' and d.body like '%https://pay.stripe.com/receipts/test%')::int,1,'the confirmation email (CoE wording, receipt link) is queued for the student');
select public.offer_letter_deposit_paid('7a000000-0000-0000-0000-0000000000a1','7b000000-0000-0000-0000-0000000000b1');
select is((select count(*) from public.enrollment_application_status_history where application_id='43000000-0000-0000-0000-000000000036' and action_key='deposit_paid')::text||'|'||(select count(*) from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000036' and event='offer_deposit_paid' and recipient_email='direct.student@example.test')::text,'1|1','a retried webhook changes nothing (idempotent)');
select ok(exists(select 1 from public.notification_deliveries where application_id='43000000-0000-0000-0000-000000000036' and event='offer_deposit_paid' and recipient_email<>'direct.student@example.test'),'the CC''d agent gets the confirmation too');
select is((select public.offer_letter_payment_required(l) from public.enrollment_offer_letters l where l.application_id='43000000-0000-0000-0000-000000000036' order by issued_at desc limit 1),false,'the deposit is no longer pending');
select is(public.offer_deposit_reminders_tick(),0,'no automatic reminder once paid');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select throws_ok($$select public.offer_deposit_reminder_send('43000000-0000-0000-0000-000000000036', true)$$,'22023',null,'no reminder once the deposit is paid');
reset role;
-- A letter without a deposit: signing accepts, nothing else happens.
select lives_ok($$select public.offer_letter_accept_signed((select id from public.enrollment_offer_letters where application_id='43000000-0000-0000-0000-000000000037' order by issued_at desc limit 1),'7a000000-0000-0000-0000-0000000000a2','Asha Patel','\x255044462d312e34'::bytea,repeat('e',64),'\x255044462d312e34'::bytea,repeat('f',64),'YES','203.0.113.2')$$,'signing a letter without a deposit');
select is((select status from public.enrollment_applications where id='43000000-0000-0000-0000-000000000037'),'offer_accepted','a letter without a deposit: signing accepts');
select is((select (s->>'hasPayment')||'|'||(s->>'paymentRequired') from public.offer_signing_state('7a000000-0000-0000-0000-0000000000a2') s),'false|false','and reports no deposit');
select is(public.offer_deposit_mail_json('7a000000-0000-0000-0000-0000000000a2','completed','recipient'),null,'its completion email carries no payment link');
select is(has_function_privilege('authenticated','public.offer_signing_state(uuid)','execute'),false,'offer_signing_state is not callable by signed-in users');
select is(has_function_privilege('authenticated','public.offer_letter_deposit_paid(uuid,uuid)','execute')::text||has_function_privilege('authenticated','public.payment_apply_stripe(uuid,text,jsonb)','execute')::text||has_function_privilege('anon','public.offer_letter_accept_apply(uuid,text,text,text,jsonb)','execute')::text||has_function_privilege('authenticated','hr.sign_payment_token(uuid)','execute')::text||has_function_privilege('authenticated','public.offer_deposit_mail(uuid,text,uuid)','execute')::text,'falsefalsefalsefalsefalse','nothing a student or agent calls can mark a deposit paid, accept an offer, mint a link or queue the emails');
select is(has_function_privilege('authenticated','public.offer_deposit_reminder_send(uuid,boolean)','execute')::text||has_function_privilege('anon','public.offer_deposit_reminder_send(uuid,boolean)','execute')::text,'truefalse','reminders are for signed-in staff and agents only');
select ok(not exists(select 1 from pg_policies where schemaname='public' and tablename='payments' and cmd in ('INSERT','UPDATE','ALL') and permissive='PERMISSIVE' and roles && array['public','anon','authenticated']::name[]),'payments has no write policy for signed-in users');
-- Leave the claim the way the suites after this one expect it (they set request.jwt.claims; a leftover request.jwt.claim.sub would win).
set local request.jwt.claim.sub = '';


-- SMS opt-in (migration 20261116160000): only a portal user with a saved number and SMS on for the event gets an SMS; the queue is service_role only.
insert into auth.users(id,email) values ('3a000000-0000-0000-0000-0000000000a1','sms-user@example.test');
select is(public.notification_normalize_phone('0412 345 678'),'+61412345678','an Australian mobile normalises to E.164');
select is(public.notification_normalize_phone('03 9123 4567'),null,'a landline is refused');
set local role authenticated;
set local request.jwt.claims='{"sub":"3a000000-0000-0000-0000-0000000000a1"}';
select throws_ok($$select public.portal_set_sms_preference('offer_accepted',true)$$,'22023',null,'SMS cannot be turned on before a number is saved');
select throws_ok($$select public.portal_set_sms_contact('12')$$,'22023',null,'an invalid number is refused');
select is(public.portal_set_sms_contact('0412 345 678'),'+61412345678','a number is saved with consent');
select lives_ok($$select public.portal_set_sms_preference('offer_accepted',true)$$,'SMS is turned on for an event');
select throws_ok($$select * from public.notification_claim_sms_delivery()$$,'42501',null,'a portal user cannot claim SMS deliveries');
select throws_ok($$select * from public.notification_sms_deliveries$$,'42501',null,'a portal user cannot read the SMS queue');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select is((select count(*)::int from public.notification_sms_contacts),0,'another user cannot read that number');
reset role;
select is((select count(*)::int from public.notification_sms_contacts where auth_user_id='3a000000-0000-0000-0000-0000000000a1' and phone_e164='+61412345678' and consent_text<>''),1,'the number and consent wording are stored');
select is((select sms_enabled and email_enabled from public.notification_preferences where auth_user_id='3a000000-0000-0000-0000-0000000000a1' and event='offer_accepted'),true,'turning SMS on keeps email on');
set local role authenticated;
set local request.jwt.claims='{"sub":"3a000000-0000-0000-0000-0000000000a1"}';
select lives_ok($$select public.portal_remove_sms_contact()$$,'the user removes the number');
reset role;
select is((select count(*)::int from public.notification_preferences where auth_user_id='3a000000-0000-0000-0000-0000000000a1' and sms_enabled),0,'removing the number turns SMS off everywhere');
-- Communication Hub conversations (migration 20261116210000): admin only; replies only through the service role.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.comm_people('','',10)$$,'42501',null,'a portal user cannot list people in the Communication Hub');
select throws_ok($$select * from public.comm_messages$$,'42501',null,'a portal user cannot read hub messages');
select throws_ok($$select public.comm_record_inbound('email','x@example.test','X','s','b',null)$$,'42501',null,'a portal user cannot record a fake reply');
reset role;
-- Communication Hub teams (migration 20261116213517): admin only, members-only chat.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.comm_teams_list(false)$$,'42501',null,'a portal user cannot list staff teams');
select throws_ok($$select public.comm_team_post(gen_random_uuid(),'x')$$,'42501',null,'a portal user cannot post to a staff team');
select throws_ok($$select * from public.comm_team_messages$$,'42501',null,'a portal user cannot read team messages');
reset role;
-- Microsoft Teams channel link for staff teams (migration 20261116224113): admin only; the link table is never readable.
select ok(public.comm_team_microsoft_host_ok('https://prod-1.au.logic.azure.com:443/workflows/w') and not public.comm_team_microsoft_host_ok('https://logic.azure.com@evil.test/x'),'only Microsoft webhook hosts are accepted');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.comm_team_microsoft_set(gen_random_uuid(),'')$$,'42501',null,'a portal user cannot link a Teams channel');
select throws_ok($$select * from public.comm_team_microsoft$$,'42501',null,'the Teams link table is not readable');
reset role;
-- Communication Hub channels (migrations 20261116231907, 20261116235211): accounts live in Integrations; details never readable; helpers not callable.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.integration_comm_credentials_save(gen_random_uuid(),'{}')$$,'P0002',null,'saving needs a real Integrations connection');
select throws_ok($$select public.integration_comm_fields('clicksend')$$,'42501',null,'saved account details are not readable');
select throws_ok($$select public.comm_channel_secret('sms')$$,'42501',null,'the secret helper is not callable');
reset role;
-- Switch view (migration 20261117003406): only the service role prepares test accounts; a real user is never used.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.admin_view_as_seed('agent','33000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000002')$$,'42501',null,'a signed-in user cannot prepare a test account');
select throws_ok($$select * from public.admin_view_accounts$$,'42501',null,'test accounts are not readable');
reset role;
select throws_ok($$select public.admin_view_as_seed('agent','33000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000002')$$,'42501',null,'switch view refuses an account that is not the fixed test account');
-- Sign in as a person (migration 20261117181523): admins only, real members of the workspace, never a CMS user, recorded.
insert into auth.users(id,email) select '33000000-0000-0000-0000-000000000001','positive@example.test' where not exists (select 1 from auth.users where id = '33000000-0000-0000-0000-000000000001');
-- VIEW-AS-ALL-AGENTS (20261126210517): only an active agent is listed and can be signed in as; the positive agent was deactivated in the
-- member-management block above, so it is made active again here
update public.portal_profiles set status = 'Active' where id = '23000000-0000-0000-0000-000000000001';
update public.agency_memberships set status = 'Active' where user_id = '23000000-0000-0000-0000-000000000001' and role = 'agent';
update public.agents set status = 'Active' where profile_id = '23000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.admin_view_as_person('agent','33000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000002')$$,'42501',null,'sign in as a person is only callable by the service role');
reset role;
select is(jsonb_array_length(public.admin_view_as_people('agent','positive','33000000-0000-0000-0000-000000000002')),1,'an admin finds the agent by name');
select throws_ok($$select public.admin_view_as_people('agent','','33000000-0000-0000-0000-000000000001')$$,'42501',null,'a non-admin cannot list people');
select is(public.admin_view_as_person('agent','33000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000002')->>'email','positive@example.test','an admin can sign in as the agent');
select is((select count(*)::int from public.admin_view_events where target_auth_user = '33000000-0000-0000-0000-000000000001'),1,'the switch is recorded with the person');
select throws_ok($$select public.admin_view_as_person('staff','33000000-0000-0000-0000-000000000002','33000000-0000-0000-0000-000000000002')$$,'42501',null,'an admin can never sign in as a CMS user');
-- Sign in as any agent (migration 20261126210517): every agent grouped by business, with or without a login; admins only; audited.
set local session_replication_role = replica;
insert into public.agencies(id,name,code,status) values ('13000000-0000-0000-0000-0000000000b7','Zeta Viewas Co','P2-VIEWAS','Active');
-- AGENT-AGREEMENT-REQUIRED (20261118023417): the business's uploaded signed agreement covers its agents, so signing in as one again can
-- switch the made login back on (the agents above are inserted with triggers off)
insert into public.business_documents(business_id, kind, file_name, storage_path) values ('13000000-0000-0000-0000-0000000000b7', 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/13000000-0000-0000-0000-0000000000b7/agreement.pdf');
insert into auth.users(id,email,encrypted_password) values ('33000000-0000-0000-0000-0000000000b7','viewas.haslogin@example.test','x');
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-0000000000b7','33000000-0000-0000-0000-0000000000b7','Viewas Haslogin','viewas.haslogin@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values ('23000000-0000-0000-0000-0000000000b7','13000000-0000-0000-0000-0000000000b7','agent');
insert into public.agents(id,business_id,profile_id,full_name,email,role,status) values
 ('53000000-0000-0000-0000-0000000000b7','13000000-0000-0000-0000-0000000000b7','23000000-0000-0000-0000-0000000000b7','Viewas Haslogin','viewas.haslogin@example.test','agent','Active'),
 ('53000000-0000-0000-0000-0000000000b8','13000000-0000-0000-0000-0000000000b7',null,'Viewas Nologin','viewas.nologin@example.test','agent','Active');
set local session_replication_role = origin;
select is((select jsonb_array_length(g->'agents') from jsonb_array_elements(public.admin_view_as_agents('','33000000-0000-0000-0000-000000000002')) g where g->'business'->>'name' = 'Zeta Viewas Co'),2,'view-as agents: every agent of the business is listed, also one without a login');
select is((select a->>'hasLogin' from jsonb_array_elements(public.admin_view_as_agents('zeta viewas','33000000-0000-0000-0000-000000000002')) g, jsonb_array_elements(g->'agents') a where a->>'name'='Viewas Nologin'),'false','view-as agents: an agent without a login is listed as No login yet');
select is((select a->>'hasLogin' from jsonb_array_elements(public.admin_view_as_agents('zeta viewas','33000000-0000-0000-0000-000000000002')) g, jsonb_array_elements(g->'agents') a where a->>'name'='Viewas Haslogin'),'true','view-as agents: an agent with a password is listed as Has login');
select is((select string_agg(a->>'name', ',') from jsonb_array_elements(public.admin_view_as_agents('ZETA VIEWAS','33000000-0000-0000-0000-000000000002')) g, jsonb_array_elements(g->'agents') a),'Viewas Haslogin,Viewas Nologin','view-as agents: search by business name (any case), agents A-Z');
select is((select string_agg(a->>'name', ',') from jsonb_array_elements(public.admin_view_as_agents('viewas nolog','33000000-0000-0000-0000-000000000002')) g, jsonb_array_elements(g->'agents') a),'Viewas Nologin','view-as agents: search by agent name');
select is((select string_agg(a->>'name', ',') from jsonb_array_elements(public.admin_view_as_agents('VIEWAS.HASLOGIN@','33000000-0000-0000-0000-000000000002')) g, jsonb_array_elements(g->'agents') a),'Viewas Haslogin','view-as agents: search by agent email');
select is((select count(*)::int from jsonb_array_elements(public.admin_view_as_agents('zeta viewas','33000000-0000-0000-0000-000000000002')) g, jsonb_array_elements(g->'agents') a, jsonb_object_keys(a) k where k not in ('id','name','email','status','hasLogin')),0,'view-as agents: only id, name, email, status and hasLogin are returned');
select throws_ok($$select public.admin_view_as_agents('','33000000-0000-0000-0000-000000000001')$$,'42501',null,'view-as agents: a non-admin cannot list agents');
select throws_ok($$select public.admin_view_as_agent_start('53000000-0000-0000-0000-0000000000b7','33000000-0000-0000-0000-000000000001')$$,'42501',null,'view-as agents: a non-admin cannot sign in as an agent');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.admin_view_as_agents('','33000000-0000-0000-0000-000000000002')$$,'42501',null,'view-as agents: the list is service role only (admin-view-as), never called from a browser');
reset role;
select is(public.admin_view_as_agent_target('53000000-0000-0000-0000-0000000000b8','33000000-0000-0000-0000-000000000002')->>'authUserId',null,'view-as agents: an agent without a login needs one made');
-- admin-view-as makes the Auth account (no password, nothing emailed); a plain row stands for it here.
insert into auth.users(id,email) values ('33000000-0000-0000-0000-0000000000b8','viewas.nologin@example.test');
select lives_ok($$select public.admin_view_as_agent_link('53000000-0000-0000-0000-0000000000b8','33000000-0000-0000-0000-0000000000b8','33000000-0000-0000-0000-000000000002')$$,'view-as agents: the password-less login is linked to the agent');
select is(public.admin_view_as_agent_start('53000000-0000-0000-0000-0000000000b8','33000000-0000-0000-0000-000000000002')->>'email','viewas.nologin@example.test','view-as agents: an admin can sign in as an agent without a login');
select is((select m.status from public.agency_memberships m join public.agents a on a.profile_id = m.user_id where a.id = '53000000-0000-0000-0000-0000000000b8'),'Active','view-as agents: the agent''s workspace opens while the admin is signed in as them');
select is((select count(*)::int from public.admin_view_events where agent_id = '53000000-0000-0000-0000-0000000000b8' and business_id = '13000000-0000-0000-0000-0000000000b7' and target_type = 'agent' and ended_at is null),1,'view-as agents: the start is recorded with admin, agent and business');
select is((select a->>'hasLogin' from jsonb_array_elements(public.admin_view_as_agents('viewas nolog','33000000-0000-0000-0000-000000000002')) g, jsonb_array_elements(g->'agents') a),'false','view-as agents: the made login is still No login yet (no password)');
select throws_ok($$select public.admin_view_as_agent_start('53000000-0000-0000-0000-0000000000b7','33000000-0000-0000-0000-0000000000b8')$$,'42501',null,'view-as agents: a signed-in-as session cannot start another switch (nested refused)');
select is(public.admin_view_as_end('33000000-0000-0000-0000-000000000002') >= 1,true,'view-as agents: Back to admin ends the switch');
select is((select count(*)::int from public.admin_view_events where agent_id = '53000000-0000-0000-0000-0000000000b8' and ended_at is not null),1,'view-as agents: the end is recorded');
select is((select m.status from public.agency_memberships m join public.agents a on a.profile_id = m.user_id where a.id = '53000000-0000-0000-0000-0000000000b8'),'Active','view-as agents: Back to admin never changes the agent''s membership status (SWITCH-VIEW-KEEPS-STATUS 20261217330000)');
select ok(pg_get_functiondef('public.portal_invitation_create(uuid,uuid,text,text,text,uuid)'::regprocedure) like '%admin_view_agent_logins%','view-as agents: the normal invitation is not refused for an agent signed in as before being invited');
select is(public.admin_view_as_agent_start('53000000-0000-0000-0000-0000000000b8','33000000-0000-0000-0000-000000000002')->>'name','Viewas Nologin','view-as agents: signing in again switches the made login on again');
select is((select count(*)::int from public.admin_view_events where admin_auth_user = '33000000-0000-0000-0000-000000000002' and ended_at is null),1,'view-as agents: one open switch per admin');
-- AGENT-LOGIN-AT-APPROVAL (20261217330000): the password chosen while signing the F04 is linked at approval (profile, membership, agent, invitation)
insert into auth.users(id,email,encrypted_password,email_confirmed_at) values ('33000000-0000-0000-0000-0000000000b9','viewas.f04@example.test','x',now());
set local session_replication_role = replica;
insert into public.agents(id,business_id,profile_id,full_name,email,role,status) values ('53000000-0000-0000-0000-0000000000b9','13000000-0000-0000-0000-0000000000b7',null,'Viewas Fzerofour','viewas.f04@example.test','agency_admin','Active');
insert into public.agency_invitations(id,agency_id,email,full_name,role,status,expires_at) values ('63000000-0000-0000-0000-0000000000b9','13000000-0000-0000-0000-0000000000b7','viewas.f04@example.test','Viewas Fzerofour','agency_admin','pending',now() + interval '7 days');
set local session_replication_role = origin;
select is(public.portal_invitation_preconfirm('63000000-0000-0000-0000-0000000000b9'),true,'approval link: the invitation is unlocked');
select is((select p.status||'|'||m.status||'|'||m.role||'|'||m.agency_id from public.portal_profiles p join public.agency_memberships m on m.user_id = p.id where p.auth_user_id = '33000000-0000-0000-0000-0000000000b9'),'Active|Active|agency_admin|13000000-0000-0000-0000-0000000000b7','approval link: the F04 password login has its profile and Active membership at approval, before any sign-in');
select is((select a.profile_id = p.id from public.agents a join public.portal_profiles p on p.auth_user_id = '33000000-0000-0000-0000-0000000000b9' where a.id = '53000000-0000-0000-0000-0000000000b9'),true,'approval link: the agent record points at that login (Switch view finds it)');
select is((select status from public.agency_invitations where id = '63000000-0000-0000-0000-0000000000b9'),'accepted','approval link: the invitation is accepted');
-- PRESEND-DRAFT-BLANK-SIGNATORY (20261217360000): Add business opens the draft before SLIT's signatory is chosen (blank, not refused)
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.agency_onboarding_presend_save('13000000-0000-0000-0000-0000000000b7', '{"agentId":"53000000-0000-0000-0000-0000000000b9"}'::jsonb)$$, 'draft without a signatory: Add business can open the application draft');
reset role;
select is((select admin_name || '|' || admin_position from public.agency_onboarding where agency_id = '13000000-0000-0000-0000-0000000000b7' and stage = 'draft'), '|', 'draft without a signatory: the name and position stay blank until Send');
-- Messages popup (migration 20261117024731): finding a contact and sharing into a team are admin only.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.comm_find_or_open('x','x@example.test',null)$$,'42501',null,'a portal user cannot look people up in the Communication Hub');
select throws_ok($$select public.comm_send_to_team(gen_random_uuid(),gen_random_uuid(),'x')$$,'42501',null,'a portal user cannot share into a staff team');
reset role;
-- Unit learning content (migration 20261117064117): only RTO Managers write; only Admins / RTO Managers read.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select is((select count(*)::int from public.unit_contents),0,'a portal user sees no unit content');
select throws_ok($$insert into public.unit_contents(unit_id,kind,title) values ((select id from public.cms_course_units limit 1),'text','x')$$,'42501',null,'a portal user cannot add unit content');
reset role;
-- Student timeline and attendance summary (migration 20261117081523): staff / SLIT administrators only.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select ok(to_regprocedure('public.admin_student_timeline(uuid)') is null,'the old student timeline is retired (STUDENT-PLACE-RETIRE; student_timeline replaces it)');
select throws_ok($$select public.lms_attendance_summary(null, gen_random_uuid())$$,'42501',null,'a portal user cannot read attendance summaries');
reset role;
-- Course completion (migration 20261117093847): only RTO Managers issue; only staff list.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.course_completion_issue(gen_random_uuid(), 'certificate')$$,'42501',null,'a portal user cannot issue a certificate');
select throws_ok($$select public.course_completion_list(gen_random_uuid())$$,'42501',null,'a portal user cannot list completions');
reset role;
-- Dashboard (migration 20261117105219): Admins and RTO Managers only.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.admin_today()$$,'42501',null,'a portal user cannot read the admin dashboard');
reset role;
-- Agent onboarding documents (migration 20261117120000): both blanks as ONE signing request; the values from our records; the keys of the
-- request's fields; the send recorded on the agency; completion stores the two PDFs and the answers; members read their own, nobody else.
insert into public.agents(id,business_id,profile_id,full_name,email,role,status) values ('53000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001',null,'Ravi Kumar','ravi.agent@example.test','agency_admin','Active');
-- The onboarding row's id, readable from the member checks below (the table itself is never readable by a signed-in user).
create function pg_temp.onb(p_request uuid) returns uuid language sql stable security definer as $$ select id from public.agency_onboarding where request_id = p_request $$;
update public.agencies set registration_number='98765432109', address='VIC 3000', country='Australia', phone='+61 3 9000 0000', profile='{"agent_website":"https://positive.example"}' where id='13000000-0000-0000-0000-000000000001';
-- The membership of the fixture agent may have been deactivated by earlier cases: the member checks below need an active one.
update public.agency_memberships set status='Active', role='agent' where user_id='23000000-0000-0000-0000-000000000001' and agency_id='13000000-0000-0000-0000-000000000001';
insert into public.agency_memberships(user_id,agency_id,role) select '23000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001','agent' where not exists (select 1 from public.agency_memberships where user_id='23000000-0000-0000-0000-000000000001' and agency_id='13000000-0000-0000-0000-000000000001');
select is(public.agent_onboarding_values('53000000-0000-0000-0000-000000000001')->>'agent_abn','98765432109','the form prints the ABN from the agency');
select is(public.agent_onboarding_values('53000000-0000-0000-0000-000000000001')->>'contact_family_name','Kumar','the contact family name comes from the agent');
select is(public.agent_onboarding_values('53000000-0000-0000-0000-000000000001')->>'office_state','VIC','the state comes from the sign-up address');
select is(public.agent_onboarding_values('53000000-0000-0000-0000-000000000001')->>'declarant_name','Ravi Kumar','the declarant is the contact');
select is(public.agent_onboarding_values('53000000-0000-0000-0000-000000000001')->>'agent_website','https://positive.example','what the agent entered last time prefills');
-- F04 prefill fix (20261119153412): the sign-up postcode is printed in the Suburb box, never in Province.
-- F04 round 3 (20261119171538): the Suburb box never holds a postcode alone; the postcode joins a named suburb.
select ok(not (public.agent_onboarding_values('53000000-0000-0000-0000-000000000001') ? 'office_suburb'),'no suburb name known: no Suburb box value (the sign-up postcode alone is no suburb)');
update public.agencies set profile = profile || '{"office_suburb":"Footscray"}' where id='13000000-0000-0000-0000-000000000001';
select is(public.agent_onboarding_values('53000000-0000-0000-0000-000000000001')->>'office_suburb','Footscray 3000','the sign-up postcode joins a named suburb');
update public.agencies set profile = profile || '{"office_suburb":"3011"}' where id='13000000-0000-0000-0000-000000000001';
select ok(not (public.agent_onboarding_values('53000000-0000-0000-0000-000000000001') ? 'office_suburb'),'a postcode kept as the suburb is dropped');
update public.agencies set profile = profile - 'office_suburb' where id='13000000-0000-0000-0000-000000000001';
select ok(not (public.agent_onboarding_values('53000000-0000-0000-0000-000000000001') ? 'office_province'),'office_province never holds the sign-up postcode');
select is((hr.sign_subject('agent','53000000-0000-0000-0000-000000000001')->'values')->>'contact_email','ravi.agent@example.test','hr.sign_subject(agent) adds the form variables');
select is((hr.sign_subject('agent','53000000-0000-0000-0000-000000000001')->'values')->>'agent.name','Ravi Kumar','the agent.* variables stay');
select is(jsonb_array_length(hr.sign_template_fields('[{"type":"checkbox","role":"sender","page":1,"x":0.1,"y":0.1,"w":0.02,"h":0.01,"key":"agent_gst_registered:YES","value":"{{agent_gst_registered}}"},{"type":"signature","role":"sender","page":1,"x":0.1,"y":0.2,"w":0.2,"h":0.03,"key":"admin_signature"}]'::jsonb,'[{"key":"agent","label":"Agent","order":1,"required":true}]'::jsonb)),2,'the sender may print a tick box and a signature');
select is(hr.sign_template_fields('[{"type":"text","role":"agent","page":1,"x":0.1,"y":0.1,"w":0.2,"h":0.02,"key":"ref1_email"}]'::jsonb,'[{"key":"agent","label":"Agent","order":1,"required":true}]'::jsonb)->0->>'key','ref1_email','a template field keeps its key');
select throws_ok($$select hr.sign_template_fields('[{"type":"initials","role":"sender","page":1,"x":0.1,"y":0.1,"w":0.2,"h":0.02}]'::jsonb,'[]'::jsonb)$$,null,'The sender can print text, a tick box, a signature or a date','the sender cannot print initials');
select throws_ok($$select hr.sign_template_fields('[{"type":"text","role":"sender","page":1,"x":0.1,"y":0.1,"w":0.2,"h":0.02,"key":"Bad Key"}]'::jsonb,'[]'::jsonb)$$,null,'A field key is lowercase letters, numbers and underscores','a key is checked');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.agency_onboarding_prepare('13000000-0000-0000-0000-000000000001')$$,'42501',null,'an agent cannot prepare the onboarding send');
select throws_ok($$select public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')$$,'42501',null,'an agent cannot list sends');
select throws_ok($$select public.agency_onboarding_templates()$$,'42501',null,'an agent cannot read the onboarding templates');
select throws_ok($$select public.agency_onboarding_template_install('agent_agreement',null)$$,'42501',null,'an agent cannot install a template');
select throws_ok($$select public.cms_user_signature_save('x')$$,'42501',null,'an agent has no saved CMS signature');
select throws_ok($$select * from public.agency_onboarding$$,'42501',null,'the onboarding table is not readable');
select is(public.portal_agency_onboarding('13000000-0000-0000-0000-000000000001')->>'agreementStatus','none','a member reads their agency''s agreement status');
select throws_ok($$select public.portal_agency_onboarding('13000000-0000-0000-0000-000000000002')$$,'42501',null,'not another agency''s');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.agency_onboarding_prepare('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001')->'agent'->>'email','ravi.agent@example.test','the business admin agent is the default signer');
select is(public.agency_onboarding_prepare('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001')->'values'->>'agent_organisation_name','Positive A','the organisation name is the agency name until the ABN lookup says otherwise');
select is(public.agency_onboarding_prepare('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001')->'admin'->>'name','Positive admin','the signatory is the sending administrator');
select is(public.cms_user_signature_save(null)->>'saved','false','a saved signature can be cleared');
select throws_ok($$select public.cms_user_signature_save('notapng')$$,null,'Draw or upload a PNG signature first','a saved signature must be a PNG');
select is(jsonb_typeof(public.agency_onboarding_templates()),'array','the onboarding templates are listed (none installed in the lab)');
-- Installing a blank is idempotent (migration 20261117190000): one template per key, reused by every later install, brought back when archived.
select is(public.agency_onboarding_template_install('agent_agreement',null),null,'nothing to reuse before the blank is installed');
select throws_ok($$select public.agency_onboarding_template_install('student_offer_letter','{}')$$,null,'Unknown onboarding template','only the three agent blanks have a key');
select is(public.agency_onboarding_template_install('agent_agreement','{"id":"73000000-0000-0000-0000-000000000040","name":"Agent Agreement","title":"Agent Agreement","category":"agency_agreement","roles":[{"key":"agent","label":"Agent","order":1,"required":true}],"fields":[],"source_path":"templates/73000000-0000-0000-0000-000000000040/source.pdf","source_hash":"4040404040404040404040404040404040404040404040404040404040404040","source_pages":13}')->>'reused','false','the first install makes the template');
select is(public.agency_onboarding_template_install('agent_agreement','{"id":"73000000-0000-0000-0000-000000000041","name":"Agent Agreement","title":"Agent Agreement","category":"agency_agreement","roles":[{"key":"agent","label":"Agent","order":1,"required":true}],"fields":[],"source_path":"templates/73000000-0000-0000-0000-000000000041/source.pdf","source_hash":"4141414141414141414141414141414141414141414141414141414141414141","source_pages":13}')->>'id','73000000-0000-0000-0000-000000000040','installing again reuses the first template');
select is(public.agency_onboarding_template_install('agent_agreement',null)->>'reused','true','a bare lookup reuses it too');
select is((select count(*) from jsonb_array_elements(public.agency_onboarding_templates()) x where x->>'systemKey'='agent_agreement')::int,1,'one Agent Agreement template is listed');
select lives_ok($$select public.signing_admin('template_archive','73000000-0000-0000-0000-000000000040')$$,'staff archive it');
select is(public.agency_onboarding_template_install('agent_agreement',null)->>'status','active','installing brings an archived template back');
-- A corrected blank (migration 20261117200000): refresh replaces the file and fields of the same template, version + 1, never a new row.
select throws_ok($$select public.agency_onboarding_template_install('agent_agreement','{"refresh":true,"fields":[]}')$$,null,'The refreshed template needs its source file','a refresh needs the new file');
select is(public.agency_onboarding_template_install('agent_agreement','{"refresh":true,"fields":[{"type":"text","role":"sender","page":10,"x":0.1,"y":0.5,"w":0.3,"h":0.02,"key":"agent_organisation_name","label":"Organisation","value":"{{agent_organisation_name}}"}],"source_path":"templates/73000000-0000-0000-0000-000000000040/source-2.pdf","source_hash":"4343434343434343434343434343434343434343434343434343434343434343","source_pages":13}')->>'refreshed','true','the template is refreshed');
select is((select t->>'id'||'|'||(t->>'version')||'|'||(t->>'sourceHash')||'|'||jsonb_array_length(t->'fields')::text from jsonb_array_elements(public.agency_onboarding_templates()) t where t->>'systemKey'='agent_agreement'),'73000000-0000-0000-0000-000000000040|2|4343434343434343434343434343434343434343434343434343434343434343|1','the same row at version 2 with the new file and the new fields');
reset role;
select throws_ok($$insert into hr.sign_templates(id,name,title,kind,audience,category,system_key,source_path,source_hash,source_pages,created_by) values ('73000000-0000-0000-0000-000000000042','Agent Agreement','Agent Agreement','pdf','agent','agency_agreement','agent_agreement','templates/73000000-0000-0000-0000-000000000042/source.pdf','4242424242424242424242424242424242424242424242424242424242424242',13,'33000000-0000-0000-0000-000000000002')$$,'23505',null,'the unique index refuses a second live template with the key');
select is((select count(*)::int from hr.sign_templates where system_key='agent_agreement' and deleted_at is null),1,'one live template per key');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000001','{"title":"Agent onboarding documents: Positive A","original_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","recipients":[{"name":"Ravi Kumar","email":"ravi.agent@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[{"type":"checkbox","role":"agent","page":1,"x":0.7,"y":0.3,"w":0.02,"h":0.01,"required":true,"label":"Involved in litigation: Yes","key":"litigation_involved:YES"},{"type":"checkbox","role":"agent","page":1,"x":0.75,"y":0.3,"w":0.02,"h":0.01,"required":true,"label":"Involved in litigation: No","key":"litigation_involved:NO"},{"type":"text","role":"agent","page":13,"x":0.6,"y":0.2,"w":0.3,"h":0.02,"required":true,"label":"Agent signatory name","key":"agent_signatory_name","value":"Ravi Kumar"},{"type":"signature","role":"agent","page":13,"x":0.6,"y":0.25,"w":0.3,"h":0.02,"required":true,"label":"Agent signature","key":"agent_signature"}],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000001","category":"agency_agreement","signing_mode":"sequential"}'::jsonb)$$,'the administrator makes the request as the function does');
reset role;
select is((select count(*)::int from hr.sign_fields where request_id='73000000-0000-0000-0000-000000000001' and key is not null),4,'the request''s fields keep their keys');
select is((select value from hr.sign_fields where request_id='73000000-0000-0000-0000-000000000001' and key='agent_signatory_name'),'Ravi Kumar','a prefilled value is kept on the field');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
-- The first version sent both documents as one request: such a row is kept as legacy (the stages never apply to it).
reset role;
insert into public.agency_onboarding(agency_id, agent_id, request_id, stage, commencement_date, expiry_date, territory, commission_percent, admin_name, admin_position, form_pages, sent_by)
 values ('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001','legacy','2026-11-17','2028-11-16','India',25,'Positive admin','CEO',2,'33000000-0000-0000-0000-000000000002');
update hr.sign_requests set agency_onboarding_id=(select id from public.agency_onboarding where request_id='73000000-0000-0000-0000-000000000001') where id='73000000-0000-0000-0000-000000000001';
update public.agencies set agreement_status='sent', agreement_onboarding_id=(select id from public.agency_onboarding where request_id='73000000-0000-0000-0000-000000000001') where id='13000000-0000-0000-0000-000000000001';
update public.agency_onboarding set created_at = now() - interval '1 day' where request_id='73000000-0000-0000-0000-000000000001';
select is((select stage from public.agency_onboarding where request_id='73000000-0000-0000-0000-000000000001'),'legacy','a merged onboarding of the first version is kept as legacy');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.agency_onboarding_create('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001','{"commencement_date":"2026-11-17","expiry_date":"2028-11-16"}')$$,null,'The signing request does not match this agent','a request is one onboarding only');
select is(jsonb_array_length(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')),1,'the business page lists the send');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->'request'->>'state','draft','with the request''s state');
reset role;
select is((select agreement_status from public.agencies where id='13000000-0000-0000-0000-000000000001'),'sent','the agency shows the agreement as sent');
select is((select agency_onboarding_id from hr.sign_requests where id='73000000-0000-0000-0000-000000000001'),pg_temp.onb('73000000-0000-0000-0000-000000000001'),'the request points at the onboarding');
select is(public.agency_onboarding_plan(pg_temp.onb('73000000-0000-0000-0000-000000000001'))->>'formPages','2','the plan carries the form page count');
select is(public.agency_onboarding_plan(null),null,'no plan without an onboarding');
select is(hr.sign_group_ticked('73000000-0000-0000-0000-000000000001',(select id from hr.sign_recipients where request_id='73000000-0000-0000-0000-000000000001'),'litigation_involved:NO',jsonb_build_object((select id::text from hr.sign_fields where request_id='73000000-0000-0000-0000-000000000001' and key='litigation_involved:YES'),'true')),true,'a ticked sibling satisfies a required tick-box question');
select is(hr.sign_group_ticked('73000000-0000-0000-0000-000000000001',(select id from hr.sign_recipients where request_id='73000000-0000-0000-0000-000000000001'),'litigation_involved:NO','{}'::jsonb),false,'nothing ticked: the question is still open');
update hr.sign_fields set value='true', filled_at=now() where request_id='73000000-0000-0000-0000-000000000001' and key='litigation_involved:YES';
update hr.sign_fields set value='false', filled_at=now() where request_id='73000000-0000-0000-0000-000000000001' and key='litigation_involved:NO';
update hr.sign_fields set value='Ravi Kumar', filled_at=now() where request_id='73000000-0000-0000-0000-000000000001' and key='agent_signatory_name';
update hr.sign_recipients set signer_name='Ravi Kumar' where request_id='73000000-0000-0000-0000-000000000001';
select throws_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb('73000000-0000-0000-0000-000000000001'),'73000000-0000-0000-0000-000000000001',(select id from hr.sign_recipients where request_id='73000000-0000-0000-0000-000000000001'),decode('255044462d312e34','hex'),decode('255044462d312e34','hex'),'{"form_base64":"eA=="}')$$,null,'The signed documents could not be stored. Please select Sign again','both PDFs must be real');
select lives_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb('73000000-0000-0000-0000-000000000001'),'73000000-0000-0000-0000-000000000001',(select id from hr.sign_recipients where request_id='73000000-0000-0000-0000-000000000001'),decode('255044462d312e34','hex'),decode('255044462d312e34','hex'),jsonb_build_object('form_base64',encode(decode('255044462d312e34','hex'),'base64'),'agreement_base64',encode(decode('255044462d312e35','hex'),'base64')))$$,'completion stores the two signed PDFs and the certificate');
select is((select status from public.agency_onboarding where request_id='73000000-0000-0000-0000-000000000001'),'signed','the onboarding is signed');
select is((select agreement_status||' '||agreement_commencement_date||' '||agreement_expiry_date from public.agencies where id='13000000-0000-0000-0000-000000000001'),'signed 2026-11-17 2028-11-16','the agency keeps the status and the two-year term');
select is((select profile->>'litigation_involved' from public.agencies where id='13000000-0000-0000-0000-000000000001'),'YES','a tick-box answer goes to the agency profile as one word');
select is((select profile->>'agent_signatory_name' from public.agencies where id='13000000-0000-0000-0000-000000000001'),'Ravi Kumar','text answers go to the profile');
select is((select profile->>'agent_website' from public.agencies where id='13000000-0000-0000-0000-000000000001'),'https://positive.example','earlier profile values stay');
select is((select agreement_content from public.agency_onboarding where request_id='73000000-0000-0000-0000-000000000001'),decode('255044462d312e35','hex'),'the agreement bytes are the ones sent');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select is(public.agency_onboarding_file(pg_temp.onb('73000000-0000-0000-0000-000000000001'),'agreement')->>'base64',encode(decode('255044462d312e35','hex'),'base64'),'a member downloads the signed agreement');
select is(public.portal_agency_onboarding('13000000-0000-0000-0000-000000000001')->>'agreementStatus','signed','the portal shows the agreement signed');
select is(public.portal_agency_onboarding('13000000-0000-0000-0000-000000000001')->'documents'->0->'files'->>'form','true','and which signed copies exist');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.agency_onboarding_file(pg_temp.onb('73000000-0000-0000-0000-000000000001'),'form')->>'base64',encode(decode('255044462d312e34','hex'),'base64'),'the administrator downloads the signed form');
select is(public.admin_business_detail('13000000-0000-0000-0000-000000000001')->'agreement'->>'status','signed','the business page knows the agreement status');
select is(public.admin_business_detail('13000000-0000-0000-0000-000000000001')->'profile'->>'litigation_involved','YES','and the agent profile');
-- A second send that is voided closes its onboarding; the signed agreement stays.
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000002','{"title":"Agent onboarding documents: Positive A","original_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","recipients":[{"name":"Ravi Kumar","email":"ravi.agent@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000001","category":"agency_agreement"}'::jsonb)$$,'a second request');
select lives_ok($$select public.agency_onboarding_create('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000002','{"commencement_date":"2026-12-01","expiry_date":"2028-11-30","form_pages":2}')$$,'a second send');
select is((select agreement_status from public.agencies where id='13000000-0000-0000-0000-000000000001'),'signed','a new send does not undo a signed agreement');
reset role;
update hr.sign_requests set state='void', closed_reason='test' where id='73000000-0000-0000-0000-000000000002';
select is((select status||':'||closed_reason from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000002'),'closed:void','a voided request closes its onboarding');
update public.agency_onboarding set created_at = now() - interval '1 hour' where application_request_id='73000000-0000-0000-0000-000000000002';
select is((select status from public.agency_onboarding where request_id='73000000-0000-0000-0000-000000000001'),'signed','the signed one is untouched');
-- Agent onboarding in stages (migration 20261117140000): the form alone, the referees it names, their checks made from the database,
-- References received by signature or by upload, the agreement gated (or an override with a reason), legacy rows untouched, members
-- never see a referee's form. Direct table reads stay outside the authenticated role; pg_temp helpers give ids to the member checks.
create function pg_temp.onb2(p_request uuid) returns uuid language sql stable security definer as $$ select id from public.agency_onboarding where application_request_id = p_request $$;
create function pg_temp.onb_activated(p_request uuid) returns boolean language sql stable security definer as $$ select activated_at is not null and activation_invitation_id is not null from public.agency_onboarding where application_request_id = p_request $$;
create function pg_temp.ref(p_request uuid, p_position integer) returns uuid language sql stable security definer as $$ select f.id from public.agency_onboarding_referees f join public.agency_onboarding o on o.id = f.onboarding_id where o.application_request_id = p_request and f.position = p_position $$;
create function pg_temp.rcp(p_request uuid) returns uuid language sql stable security definer as $$ select id from hr.sign_recipients where request_id = p_request order by signing_order limit 1 $$;
select is((select stage from public.agency_onboarding where request_id='73000000-0000-0000-0000-000000000001'),'legacy','an onboarding made before the stages is legacy');
select is(public.agency_onboarding_request_plan('73000000-0000-0000-0000-000000000001')->>'kind','merged','its request is the merged kind');
select is(public.agency_onboarding_domain('Priya.Nair@Harbour.EDU.au'),'harbour.edu.au','the domain of an email address');
select is(public.agency_onboarding_domain('https://www.acme.example/about'),'acme.example','the domain of a web address');
update public.agencies set business_email='info@acme.example' where id='13000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000003','{"title":"Agent application form: Positive A","original_hash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","recipients":[{"name":"Ravi Kumar","email":"ravi.agent@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[{"type":"text","role":"agent","page":1,"x":0.1,"y":0.1,"w":0.3,"h":0.02,"required":true,"label":"Contact email","key":"contact_email","value":"ravi.agent@example.test"},{"type":"text","role":"agent","page":2,"x":0.1,"y":0.2,"w":0.3,"h":0.02,"required":true,"label":"Reference 1: contact name","key":"ref1_contact_name"},{"type":"text","role":"agent","page":2,"x":0.1,"y":0.22,"w":0.3,"h":0.02,"required":true,"label":"Reference 1: organisation","key":"ref1_organisation"},{"type":"text","role":"agent","page":2,"x":0.1,"y":0.24,"w":0.3,"h":0.02,"required":false,"label":"Reference 1: position","key":"ref1_position"},{"type":"text","role":"agent","page":2,"x":0.1,"y":0.26,"w":0.3,"h":0.02,"required":true,"label":"Reference 1: email","key":"ref1_email"},{"type":"text","role":"agent","page":2,"x":0.1,"y":0.28,"w":0.3,"h":0.02,"required":true,"label":"Reference 1: phone","key":"ref1_phone"},{"type":"text","role":"agent","page":2,"x":0.5,"y":0.2,"w":0.3,"h":0.02,"required":true,"label":"Reference 2: contact name","key":"ref2_contact_name"},{"type":"text","role":"agent","page":2,"x":0.5,"y":0.22,"w":0.3,"h":0.02,"required":true,"label":"Reference 2: organisation","key":"ref2_organisation"},{"type":"text","role":"agent","page":2,"x":0.5,"y":0.26,"w":0.3,"h":0.02,"required":true,"label":"Reference 2: email","key":"ref2_email"},{"type":"text","role":"agent","page":2,"x":0.5,"y":0.28,"w":0.3,"h":0.02,"required":true,"label":"Reference 2: phone","key":"ref2_phone"},{"type":"checkbox","role":"agent","page":1,"x":0.7,"y":0.3,"w":0.02,"h":0.01,"required":true,"label":"Involved in litigation: Yes","key":"litigation_involved:YES"},{"type":"checkbox","role":"agent","page":1,"x":0.75,"y":0.3,"w":0.02,"h":0.01,"required":true,"label":"Involved in litigation: No","key":"litigation_involved:NO"},{"type":"checkbox","role":"agent","page":1,"x":0.7,"y":0.4,"w":0.02,"h":0.01,"required":true,"label":"EATC completed: Yes","key":"eatc_completed:YES"},{"type":"checkbox","role":"agent","page":1,"x":0.75,"y":0.4,"w":0.02,"h":0.01,"required":true,"label":"EATC completed: No","key":"eatc_completed:NO"},{"type":"signature","role":"agent","page":2,"x":0.3,"y":0.8,"w":0.3,"h":0.03,"required":true,"label":"Agent signature","key":"agent_signature_form"},{"type":"date","role":"agent","page":2,"x":0.6,"y":0.8,"w":0.2,"h":0.03,"required":true,"label":"Agent signed date","key":"agent_signed_date_form"}],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000001","category":"other","signing_mode":"sequential"}'::jsonb)$$,'the application form request, as the function makes it');
select is(public.agency_onboarding_create('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000003','{"form_pages":2,"values":{"agent_agency_name":"Positive A"},"admin_name":"Positive admin"}')->>'stage','application_sent','the form alone starts the onboarding');
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000004','{"title":"Another form","original_hash":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","recipients":[{"name":"Ravi Kumar","email":"ravi.agent@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000001","category":"other"}'::jsonb)$$,'a second draft form');
select throws_ok($$select public.agency_onboarding_create('13000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000004','{"form_pages":2}')$$,null,'This business already has an onboarding in progress. Cancel its open request first, or continue it.','one onboarding in progress per business');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->>'stage','application_sent','the business page shows the stage');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->'application'->>'reference',(select public.signing_admin('detail','73000000-0000-0000-0000-000000000003')->>'reference'),'and the form''s request');
select throws_ok($$select public.agency_onboarding_agreement_create(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000004','{"commencement_date":"2026-11-17","expiry_date":"2028-11-16","override_reason":"too early"}')$$,null,'The agreement can be sent once the application form is signed and the references are approved','no agreement before the form is signed, reason or not');
reset role;
select is(public.agency_onboarding_request_plan('73000000-0000-0000-0000-000000000003')->>'kind','application','the request is the application kind');
-- F04 wizard (2026-11-19): "Save and continue later" drafts (service role only), the register's facts on the business, the extras after signing.
create temp table f04_abn as select registration_number from public.agencies where id='13000000-0000-0000-0000-000000000001';
update public.agencies set registration_number='86 603 584 676' where id='13000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.agency_onboarding_draft_save('73000000-0000-0000-0000-000000000003',pg_temp.rcp('73000000-0000-0000-0000-000000000003'),'{"step":1}')$$,'42501',null,'a signed-in user cannot write a link holder''s draft');
select throws_ok($$select public.agency_abr_facts_record('13000000-0000-0000-0000-000000000001','{"abn":"12345678901"}')$$,null,'The ABN Lookup facts are for another business.','facts for another ABN are refused');
reset role;
select lives_ok($$select public.agency_onboarding_draft_save('73000000-0000-0000-0000-000000000003',pg_temp.rcp('73000000-0000-0000-0000-000000000003'),'{"step":1,"marn":"1234567","answers":{"contact_position":"Director"}}')$$,'the function saves the draft');
select is(public.agency_onboarding_wizard_get('73000000-0000-0000-0000-000000000003')->'draft'->>'step','1','the draft comes back');
select is(public.agency_onboarding_wizard_get('73000000-0000-0000-0000-000000000003')->>'abn','86603584676','with the business''s ABN for the lookup');
select throws_ok($$select public.agency_onboarding_draft_save('73000000-0000-0000-0000-000000000003','73000000-0000-0000-0000-0000000000ff','{"step":2}')$$,null,'This application form is no longer waiting for a signature','another recipient cannot save a draft');
select lives_ok($$select public.agency_onboarding_facts_save('73000000-0000-0000-0000-000000000003','{"abn":"86603584676","acn":"603584676","abnStatus":"Active","statusFrom":"2015-01-07","entityName":"PURVA TECH PTY LTD","entityType":"Australian Private Company","gstRegistered":true,"gstFrom":"2015-01-07","sourceUrl":"https://abr.business.gov.au/ABN/View?abn=86603584676","fetchedAt":"2026-11-19T00:00:00Z"}')$$,'the register''s facts are kept on the business');
select is((select profile->'abr_facts'->>'gstFrom'||'|'||(profile->'abr_facts'->>'acn')||'|'||(profile->'abr_facts'->>'entityType') from public.agencies where id='13000000-0000-0000-0000-000000000001'),'2015-01-07|603584676|Australian Private Company','GST date, ACN and entity type on the profile');
select public.agency_onboarding_facts_save('73000000-0000-0000-0000-000000000003','{"abn":"86603584676","acn":"603584676","abnStatus":"Cancelled","statusFrom":"2015-01-07","entityName":"PURVA TECH PTY LTD","entityType":"Australian Private Company","gstRegistered":true,"gstFrom":"2015-01-07","sourceUrl":"https://abr.business.gov.au/ABN/View?abn=86603584676","fetchedAt":"2026-11-19T00:00:00Z"}');
select is((select profile->'abr_facts'->>'abnStatus' from public.agencies where id='13000000-0000-0000-0000-000000000001'),'Active','a later open does not overwrite the facts kept');
select throws_ok($$select public.agency_onboarding_application_extra('73000000-0000-0000-0000-000000000003','{"agent_marn":"1234567"}')$$,null,'The application form is not signed yet','the extras wait for the signature');
-- The agent signs the form: the referees are checked before anything is stored.
update hr.sign_recipients set signer_name='Ravi Kumar' where request_id='73000000-0000-0000-0000-000000000003';
update hr.sign_fields set value='true', filled_at=now() where request_id='73000000-0000-0000-0000-000000000003' and key in ('litigation_involved:NO','eatc_completed:YES');
update hr.sign_fields set value='false', filled_at=now() where request_id='73000000-0000-0000-0000-000000000003' and key in ('litigation_involved:YES','eatc_completed:NO');
update hr.sign_fields f set value = v.value, filled_at = now() from (values ('ref1_contact_name','Priya Nair'),('ref1_organisation','Harbour College'),('ref1_position','Admissions Lead'),('ref1_phone','0400 111 222'),('ref2_contact_name','Sam Lee'),('ref2_organisation','Metro Institute'),('ref2_phone','0400 333 444'),('ref1_email','ravi.agent@example.test'),('ref2_email','sam@acme.example')) as v(key, value) where f.request_id='73000000-0000-0000-0000-000000000003' and f.key = v.key;
select throws_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000003',pg_temp.rcp('73000000-0000-0000-0000-000000000003'),decode('255044462d312e34','hex'),decode('255044462d312e34','hex'),'{}')$$,null,'Reference 1 cannot use your own email address','a referee cannot be the agent''s own address');
update hr.sign_fields set value='sam@acme.example' where request_id='73000000-0000-0000-0000-000000000003' and key='ref1_email';
select throws_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000003',pg_temp.rcp('73000000-0000-0000-0000-000000000003'),decode('255044462d312e34','hex'),decode('255044462d312e34','hex'),'{}')$$,null,'The two references need different email addresses','the two referees differ');
update hr.sign_fields set value='not-an-email' where request_id='73000000-0000-0000-0000-000000000003' and key='ref1_email';
select throws_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000003',pg_temp.rcp('73000000-0000-0000-0000-000000000003'),decode('255044462d312e34','hex'),decode('255044462d312e34','hex'),'{}')$$,null,'Enter a valid email address for reference 1','a referee email is well-formed');
update hr.sign_fields set value='Priya@Harbour.EDU.au' where request_id='73000000-0000-0000-0000-000000000003' and key='ref1_email';
select lives_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000003',pg_temp.rcp('73000000-0000-0000-0000-000000000003'),decode('255044462d312e34','hex'),decode('255044462d312e35','hex'),'{}')$$,'the application form completes');
select is((select stage from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000003'),'application_signed','stage: application signed');
select throws_ok($$select public.agency_onboarding_draft_save('73000000-0000-0000-0000-000000000003',pg_temp.rcp('73000000-0000-0000-0000-000000000003'),'{"step":4}')$$,null,'This application form is no longer waiting for a signature','no draft once the form is signed');
create temp table f04_state as select state, signed_path, signed_hash, signed_at from hr.sign_requests where id='73000000-0000-0000-0000-000000000003';
update hr.sign_requests set state='signed', signed_path='73000000-0000-0000-0000-000000000003/signed-1.pdf', signed_hash=repeat('a',64), signed_at=now() where id='73000000-0000-0000-0000-000000000003';
select throws_ok($$select public.agency_onboarding_application_extra('73000000-0000-0000-0000-000000000003','{"agent_marn":"12A"}')$$,null,'The MARN is a number: digits only.','a MARN with letters is refused');
select lives_ok($$select public.agency_onboarding_application_extra('73000000-0000-0000-0000-000000000003','{"agent_acn":"603 584 676","agent_marn":"1234567","declarations":{"dha_policies":true,"education_policies":true,"national_code":true,"conflicts_of_interest":true,"code_of_ethics":true},"declared_at":"2026-11-19T01:00:00Z"}')$$,'the ACN, the MARN and the declarations are recorded');
select is((select answers->>'agent_acn'||'|'||(answers->>'agent_marn') from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000003'),'603584676|1234567','with the signed answers');
select is((select count(*)::int from jsonb_object_keys((select answers->'declarations' from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000003'))),5,'every declaration kept');
select is((select profile->>'agent_marn'||'|'||(profile->>'agent_acn')||'|'||coalesce(profile->>'declarations','none') from public.agencies where id='13000000-0000-0000-0000-000000000001'),'1234567|603584676|none','the ACN and the MARN on the business profile (not the declarations)');
select is((select count(*)::int from public.agency_onboarding_drafts where request_id='73000000-0000-0000-0000-000000000003'),0,'the draft is removed');
select is((select count(*)::int from public.agency_onboarding_events where onboarding_id=pg_temp.onb2('73000000-0000-0000-0000-000000000003') and event='application_declarations'),1,'the history says so');
update hr.sign_requests r set state=s.state, signed_path=s.signed_path, signed_hash=s.signed_hash, signed_at=s.signed_at from f04_state s where r.id='73000000-0000-0000-0000-000000000003';
update public.agencies set registration_number=(select registration_number from f04_abn), profile=profile - 'abr_facts' - 'agent_acn' - 'agent_marn' where id='13000000-0000-0000-0000-000000000001';
select is((select form_content||application_certificate_content from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000003'),decode('255044462d312e34255044462d312e35','hex'),'the signed form and its certificate are stored');
select is((select count(*)::int from public.agency_onboarding_referees where onboarding_id=pg_temp.onb2('73000000-0000-0000-0000-000000000003')),2,'two referee rows from the form');
select is((select email||'|'||contact_name||'|'||organisation||'|'||position_title||'|'||status from public.agency_onboarding_referees where id=pg_temp.ref('73000000-0000-0000-0000-000000000003',1)),'priya@harbour.edu.au|Priya Nair|Harbour College|Admissions Lead|pending','reference 1 as the form named them (email lower-cased)');
select is((select domain_warning from public.agency_onboarding_referees where id=pg_temp.ref('73000000-0000-0000-0000-000000000003',2)),true,'a referee on the agency''s own email domain is flagged');
select is((select domain_warning from public.agency_onboarding_referees where id=pg_temp.ref('73000000-0000-0000-0000-000000000003',1)),false,'the other is not');
select is((select profile->>'ref1_email' from public.agencies where id='13000000-0000-0000-0000-000000000001'),'Priya@Harbour.EDU.au','the answers reach the agency profile');
select is(jsonb_array_length(public.agency_onboarding_followup(pg_temp.onb2('73000000-0000-0000-0000-000000000003'))->'referees'),2,'the follow-up lists both referees');
select is(public.agency_onboarding_followup(pg_temp.onb2('73000000-0000-0000-0000-000000000003'))->'values'->>'agent_agency_name','Positive A','with the agency name for the F05');
select is(public.agency_onboarding_followup(pg_temp.onb2('73000000-0000-0000-0000-000000000003'))->'notified'->>'agentReferees','false','the agent is not told yet');
-- The referee checks are made from the database (the function stored the prefilled F05 first).
select ok((public.agency_onboarding_referee_request_create(pg_temp.ref('73000000-0000-0000-0000-000000000003',1),'{"id":"73000000-0000-0000-0000-000000000005","title":"Agent referee check: Positive A (reference 1)","original_hash":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","message":"Ravi Kumar of Positive A named you as a referee","fields":[{"type":"signature","role":"referee","page":1,"x":0.3,"y":0.3,"w":0.3,"h":0.04,"required":true,"label":"Referee signature","key":"referee_signature"},{"type":"text","role":"referee","page":1,"x":0.3,"y":0.5,"w":0.3,"h":0.03,"required":true,"label":"Referee organisation","key":"referee_organisation","value":"Harbour College"}]}')->>'reference') ~ '^[A-Z]+-[0-9]{4}-[0-9]+','a referee check request is made and sent');
select is((select state||'|'||recipient_email||'|'||coalesce(message,'') from hr.sign_requests where id='73000000-0000-0000-0000-000000000005'),'sent|priya@harbour.edu.au|Ravi Kumar of Positive A named you as a referee','sent to the referee with the message the email carries');
select is((select email||'|'||state||'|'||role_key from hr.sign_recipients where request_id='73000000-0000-0000-0000-000000000005'),'priya@harbour.edu.au|sent|referee','the referee is the one recipient');
select is((select count(*)::int from hr.sign_notifications where request_id='73000000-0000-0000-0000-000000000005' and kind='invite' and state='queued'),1,'the invite email is queued');
select is((select value from hr.sign_fields where request_id='73000000-0000-0000-0000-000000000005' and key='referee_organisation'),'Harbour College','the prefilled field is editable by the referee');
select is((select status||'|'||request_id::text from public.agency_onboarding_referees where id=pg_temp.ref('73000000-0000-0000-0000-000000000003',1)),'sent|73000000-0000-0000-0000-000000000005','the referee row points at its request');
select is((select stage from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000003'),'references_pending','stage: waiting for referees');
select throws_ok($$select public.agency_onboarding_referee_request_create(pg_temp.ref('73000000-0000-0000-0000-000000000003',1),'{"original_hash":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"}')$$,null,'This referee already has a request','one request per referee');
select is(public.agency_onboarding_request_plan('73000000-0000-0000-0000-000000000005')->>'kind','referee','the request is the referee kind');
select ok((public.agency_onboarding_referee_request_create(pg_temp.ref('73000000-0000-0000-0000-000000000003',2),'{"id":"73000000-0000-0000-0000-000000000006","original_hash":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff","fields":[]}')->>'requestId') = '73000000-0000-0000-0000-000000000006','the second referee check');
-- Referee 1 signs online: 1 of 2.
update hr.sign_recipients set signer_name='Priya Nair' where request_id='73000000-0000-0000-0000-000000000005';
update hr.sign_fields set value='Harbour College (Sydney campus)', filled_at=now() where request_id='73000000-0000-0000-0000-000000000005' and key='referee_organisation';
select lives_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000005',pg_temp.rcp('73000000-0000-0000-0000-000000000005'),decode('255044462d312e36','hex'),decode('255044462d312e37','hex'),'{}')$$,'referee 1 signs');
select is((select status||'|'||received_via||'|'||(answers->>'referee_organisation') from public.agency_onboarding_referees where id=pg_temp.ref('73000000-0000-0000-0000-000000000003',1)),'received|signed|Harbour College (Sydney campus)','received, with the referee''s edited answers');
select is((select stage from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000003'),'references_pending','still waiting for the other referee');
select throws_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000005',pg_temp.rcp('73000000-0000-0000-0000-000000000005'),decode('255044462d312e36','hex'),decode('255044462d312e37','hex'),'{}')$$,null,'This reference is already received','a reference is received once');
-- The agreement is gated at 1 of 2: a draft agreement request, then the refusal without a reason.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000007','{"title":"Agent agreement: Positive A","original_hash":"abababababababababababababababababababababababababababababababab","recipients":[{"name":"Ravi Kumar","email":"ravi.agent@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[{"type":"signature","role":"agent","page":11,"x":0.6,"y":0.25,"w":0.3,"h":0.02,"required":true,"label":"Agent signature","key":"agent_signature"}],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000001","category":"agency_agreement"}'::jsonb)$$,'a draft agreement request');
select throws_ok($$select public.agency_onboarding_agreement_create(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000007','{"commencement_date":"2026-11-17","expiry_date":"2028-11-16","territory":"India","commission_percent":"25","admin_name":"Positive admin","admin_position":"CEO"}')$$,null,'Give a reason for sending the agreement before the references are approved','no agreement at 1 of 2 without a reason');
select throws_ok($$select public.agency_onboarding_agreement_create(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000007','{"commencement_date":"2026-11-17","expiry_date":"2028-11-16","override_reason":"ok"}')$$,null,'Give a reason for sending the agreement before the references are approved','a two-letter reason is no reason');
-- Change referee 2's email: pending again, logged; the function voids the old request.
select throws_ok($$select public.agency_onboarding_referee_change_email(pg_temp.ref('73000000-0000-0000-0000-000000000003',2),'priya@harbour.edu.au')$$,null,'The two references need different email addresses','the new address must differ from the other referee');
select throws_ok($$select public.agency_onboarding_referee_change_email(pg_temp.ref('73000000-0000-0000-0000-000000000003',1),'other@example.test')$$,null,'This reference is already received','a received reference cannot be changed');
select is(public.agency_onboarding_referee_change_email(pg_temp.ref('73000000-0000-0000-0000-000000000003',2),'Sam.Lee@newplace.test','Sam Lee')->>'previousRequestId','73000000-0000-0000-0000-000000000006','the old request is reported for voiding');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->'referees'->1->>'status','pending','reference 2 is pending again');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->'referees'->1->>'email','sam.lee@newplace.test','with the new address');
reset role;
update hr.sign_requests set state='void', closed_reason='Referee email address changed' where id='73000000-0000-0000-0000-000000000006';
select is((select status from public.agency_onboarding_referees where id=pg_temp.ref('73000000-0000-0000-0000-000000000003',2)),'pending','voiding the old request leaves the re-pointed referee pending');
select is((select count(*)::int from public.agency_onboarding_events where onboarding_id=pg_temp.onb2('73000000-0000-0000-0000-000000000003') and event='referee_email_changed' and detail->>'from'='sam@acme.example' and detail->>'to'='sam.lee@newplace.test'),1,'the change is in the history with both addresses');
select ok((public.agency_onboarding_referee_request_create(pg_temp.ref('73000000-0000-0000-0000-000000000003',2),'{"id":"73000000-0000-0000-0000-000000000008","original_hash":"0101010101010101010101010101010101010101010101010101010101010101","fields":[]}')->>'requestId') = '73000000-0000-0000-0000-000000000008','a new check goes to the new address');
select is((select recipient_email from hr.sign_requests where id='73000000-0000-0000-0000-000000000008'),'sam.lee@newplace.test','to the new address');
-- Reference 2 comes back by email: staff upload the signed form; both are in.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.agency_onboarding_referee_upload(pg_temp.ref('73000000-0000-0000-0000-000000000003',2),'x.pdf','bm90IGEgcGRm')$$,null,'Upload the signed referee check as a PDF (up to 15 MB)','an upload must be a PDF');
select is(public.agency_onboarding_referee_upload(pg_temp.ref('73000000-0000-0000-0000-000000000003',2),'sam-signed.pdf',encode(decode('255044462d312e38','hex'),'base64'))->>'stage','references_received','the upload counts: both references are in');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->>'stage','references_received','the business page shows References received');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->'referees'->1->>'receivedVia','upload','reference 2 received by upload');
select is(public.agency_onboarding_file(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'referee:'||pg_temp.ref('73000000-0000-0000-0000-000000000003',2)::text)->>'base64',encode(decode('255044462d312e38','hex'),'base64'),'the administrator opens the uploaded referee check');
select is(public.agency_onboarding_file(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'referee:'||pg_temp.ref('73000000-0000-0000-0000-000000000003',1)::text)->>'base64',encode(decode('255044462d312e36','hex'),'base64'),'and the signed one');
select throws_ok($$select public.agency_onboarding_referee_upload(pg_temp.ref('73000000-0000-0000-0000-000000000003',2),'again.pdf',encode(decode('255044462d312e38','hex'),'base64'))$$,null,'This reference is already received','a received reference is not uploaded twice');
-- The agency's own member: the stage and counts, never a referee's form; the referee's request is not theirs.
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select is(public.portal_agency_onboarding('13000000-0000-0000-0000-000000000001')->'documents'->0->>'stage','references_received','a member sees the stage');
select is(public.portal_agency_onboarding('13000000-0000-0000-0000-000000000001')->'documents'->0->'referees'->>'received','2','and how many references are in');
select is(public.portal_agency_onboarding('13000000-0000-0000-0000-000000000001')->'documents'->0->'referees'->>'total','2','of how many');
select ok(not (public.portal_agency_onboarding('13000000-0000-0000-0000-000000000001')::text like '%Harbour College%'),'but nothing a referee wrote');
select throws_ok($$select public.agency_onboarding_file(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'referee:'||pg_temp.ref('73000000-0000-0000-0000-000000000003',1)::text)$$,'42501',null,'a member cannot open a referee''s form');
select is(public.agency_onboarding_file(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'form')->>'base64',encode(decode('255044462d312e34','hex'),'base64'),'a member opens the agency''s own signed form');
select throws_ok($$select * from public.agency_onboarding_referees$$,'42501',null,'the referee table is not readable');
select throws_ok($$select * from public.agency_onboarding_events$$,'42501',null,'the history table is not readable');
select throws_ok($$select public.agency_onboarding_followup(pg_temp.onb2('73000000-0000-0000-0000-000000000003'))$$,'42501',null,'the follow-up is not callable by a member');
select throws_ok($$select public.agency_onboarding_referee_request_create(pg_temp.ref('73000000-0000-0000-0000-000000000003',1),'{}')$$,'42501',null,'nor is making a referee request');
select throws_ok($$select public.agency_onboarding_referee_upload(pg_temp.ref('73000000-0000-0000-0000-000000000003',1),'x.pdf','x')$$,'42501',null,'nor uploading a referee form');
select throws_ok($$select public.agency_onboarding_referee_change_email(pg_temp.ref('73000000-0000-0000-0000-000000000003',1),'x@example.test')$$,'42501',null,'nor changing a referee');
select throws_ok($$select public.signing_mine('token',pg_temp.rcp('73000000-0000-0000-0000-000000000005'))$$,'42501',null,'a referee''s link is not the agent''s: signing_mine refuses the referee''s recipient');
-- Staff approval (migration 20261117220000): at References received the agreement needs the approval or a typed reason; Approve records who and when.
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.agency_onboarding_agreement_create(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000007','{"commencement_date":"2026-11-17","expiry_date":"2028-11-16","territory":"India","commission_percent":"25","admin_name":"Positive admin","admin_position":"CEO"}')$$,null,'Give a reason for sending the agreement before the references are approved','no agreement at References received without the approval or a reason');
select is(public.agency_onboarding_approve_references(pg_temp.onb2('73000000-0000-0000-0000-000000000003'))->>'stage','references_approved','staff approve the references');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->'approval'->>'by','Positive admin','the approval records who');
select is(public.agency_onboarding_approve_references(pg_temp.onb2('73000000-0000-0000-0000-000000000003'))->>'stage','references_approved','approving again changes nothing');
-- Now the agreement goes without a reason.
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.agency_onboarding_agreement_create(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000007','{"commencement_date":"2026-11-17","expiry_date":"2028-11-16","territory":"India","commission_percent":"25","admin_name":"Positive admin","admin_position":"CEO"}')->>'override','false','at References received the agreement goes without a reason');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->>'stage','agreement_sent','stage: agreement sent');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000001')->0->>'override',null,'no override on the record');
reset role;
select is(public.agency_onboarding_request_plan('73000000-0000-0000-0000-000000000007')->>'kind','agreement','the request is the agreement kind');
select is((select agreement_status from public.agencies where id='13000000-0000-0000-0000-000000000001'),'signed','a renewal keeps the signed agreement until the new one is signed');
update hr.sign_recipients set signer_name='Ravi Kumar' where request_id='73000000-0000-0000-0000-000000000007';
select lives_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000003'),'73000000-0000-0000-0000-000000000007',pg_temp.rcp('73000000-0000-0000-0000-000000000007'),decode('255044462d312e39','hex'),decode('255044462d322e30','hex'),'{}')$$,'the agent signs the agreement');
select is((select stage||'|'||status||'|'||agreement_content::text from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000003'),'agreement_signed|signed|\x255044462d312e39','stage: agreement signed, the signed agreement stored');
-- Signed (migration 20261119091733): the signature activates nothing and makes no invitation; business A (a renewal) stays as it was.
select is((select status from public.agencies where id='13000000-0000-0000-0000-000000000001'),'Active','the signed agreement keeps business A active');
select is(pg_temp.onb_activated('73000000-0000-0000-0000-000000000003'),false,'the signature activates nothing');
select is((select count(*)::int from public.agency_invitations where email='ravi.agent@example.test'),0,'and makes no invitation');
select is(public.agency_onboarding_activation(pg_temp.onb2('73000000-0000-0000-0000-000000000003'))->'invitation','null'::jsonb,'an older function calling the activation after the signature gets no invitation');
select is((select agreement_status||' '||agreement_commencement_date||' '||agreement_expiry_date from public.agencies where id='13000000-0000-0000-0000-000000000001'),'signed 2026-11-17 2028-11-16','the agency keeps the status and the two-year term');
select is((select array_agg(event order by id) from public.agency_onboarding_events where onboarding_id=pg_temp.onb2('73000000-0000-0000-0000-000000000003'))::text,
 '{application_sent,application_signed,application_declarations,referee_check_sent,referee_check_sent,referee_received,referee_email_changed,referee_check_sent,referee_uploaded,references_received,references_approved,agreement_sent,agreement_signed,ready_to_activate}','the history tells the whole story');
-- A second business: the override (a reason at 0 of 2) is logged; cancelling its agreement request cancels the onboarding.
insert into public.agents(id,business_id,profile_id,full_name,email,role,status) values ('53000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000002',null,'Bea Agent','bea.agent@example.test','agency_admin','Active');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000009','{"title":"Agent application form: Positive B","original_hash":"0202020202020202020202020202020202020202020202020202020202020202","recipients":[{"name":"Bea Agent","email":"bea.agent@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[{"type":"text","role":"agent","page":2,"x":0.1,"y":0.2,"w":0.3,"h":0.02,"required":true,"label":"Reference 1: contact name","key":"ref1_contact_name","value":"Ann"},{"type":"text","role":"agent","page":2,"x":0.1,"y":0.26,"w":0.3,"h":0.02,"required":true,"label":"Reference 1: email","key":"ref1_email","value":"ann@example.test"},{"type":"text","role":"agent","page":2,"x":0.5,"y":0.2,"w":0.3,"h":0.02,"required":true,"label":"Reference 2: contact name","key":"ref2_contact_name","value":"Bob"},{"type":"text","role":"agent","page":2,"x":0.5,"y":0.26,"w":0.3,"h":0.02,"required":true,"label":"Reference 2: email","key":"ref2_email","value":"bob@example.test"}],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000002","category":"other"}'::jsonb)$$,'business B''s form');
select lives_ok($$select public.agency_onboarding_create('13000000-0000-0000-0000-000000000002','53000000-0000-0000-0000-000000000002','73000000-0000-0000-0000-000000000009','{"form_pages":2}')$$,'business B starts');
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000010','{"title":"Agent agreement: Positive B","original_hash":"0303030303030303030303030303030303030303030303030303030303030303","recipients":[{"name":"Bea Agent","email":"bea.agent@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000002","category":"agency_agreement"}'::jsonb)$$,'business B''s draft agreement');
reset role;
update hr.sign_fields set filled_at=now() where request_id='73000000-0000-0000-0000-000000000009';
update hr.sign_recipients set signer_name='Bea Agent' where request_id='73000000-0000-0000-0000-000000000009';
select lives_ok($$select public.agency_onboarding_accept_signed(pg_temp.onb2('73000000-0000-0000-0000-000000000009'),'73000000-0000-0000-0000-000000000009',pg_temp.rcp('73000000-0000-0000-0000-000000000009'),decode('255044462d312e34','hex'),decode('255044462d312e34','hex'),'{}')$$,'business B''s form is signed');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.agency_onboarding_agreement_create(pg_temp.onb2('73000000-0000-0000-0000-000000000009'),'73000000-0000-0000-0000-000000000010','{"commencement_date":"2026-12-01","expiry_date":"2028-11-30","override_reason":"Referees confirmed by phone on 17 Nov"}')->>'override','true','a reason sends the agreement at 0 of 2');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000002')->0->'override'->>'reason','Referees confirmed by phone on 17 Nov','the override and its reason are on the record');
select is(public.agency_onboarding_list('13000000-0000-0000-0000-000000000002')->0->'override'->>'by','Positive admin','with who did it');
reset role;
select is((select count(*)::int from public.agency_onboarding_events where onboarding_id=pg_temp.onb2('73000000-0000-0000-0000-000000000009') and event='override' and detail->>'received'='0'),1,'and in the history');
update hr.sign_requests set state='void', closed_reason='test' where id='73000000-0000-0000-0000-000000000010';
select is((select stage||'|'||status from public.agency_onboarding where application_request_id='73000000-0000-0000-0000-000000000009'),'cancelled|closed','voiding the agreement request cancels the onboarding');
select is((select agreement_status from public.agencies where id='13000000-0000-0000-0000-000000000002'),'none','and the agency is back to no agreement');
-- The gate (migration 20261117220000): a staff-made business starts Onboarding; no invitation, no Add agent, no workspace until the agreement is signed;
-- reject declines the onboarding (restartable); an expired agreement closes the workspace but staff keep seeing the records; SLIT-DIRECT is exempt.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_business_create('{"name":"Gate Co","code":"GATE-1","registration_number":"12 345 678 902"}'::jsonb,'gate.admin@example.test','Gate Admin')->>'onboarding','true','staff add Gate Co');
reset role;
create function pg_temp.gate() returns uuid language sql stable security definer as $$ select id from public.agencies where code = 'GATE-1' $$;
update public.agents set id='53000000-0000-0000-0000-000000000021' where email='gate.admin@example.test';
select is((select status from public.agencies where code='GATE-1'),'Onboarding','a staff-made business starts as Onboarding');
select is(public.agency_is_operational(pg_temp.gate()),false,'and is not operational');
select is((select public.agency_effective_status(a) from public.agencies a where a.code='GATE-1'),'Onboarding','its effective status is Onboarding');
select is((select public.agency_is_operational(a.id) from public.agencies a where coalesce(a.is_direct,false)),true,'SLIT-DIRECT is exempt: operational without an agreement');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002',pg_temp.gate(),'gate.admin@example.test','Gate Admin','agency_admin')$$,'22023',null,'no invitation into an onboarding business');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_agent_activate(null,pg_temp.gate(),'Held Agent','held.gate@example.test','','','agent')->>'held','true','Add agent into an onboarding business holds the agent''s invitation');
select is(public.admin_business_detail(pg_temp.gate())->>'operational','false','the business page says it is not operational');
select alike(public.admin_business_detail(pg_temp.gate())->>'gateReason','%onboarding%','with the reason');
select is(public.agency_onboarding_prepare(pg_temp.gate())->'agent'->>'email','gate.admin@example.test','Start onboarding offers the point of contact');
select is(public.admin_agency_directory('Gate Co','Onboarding',25,0)->>'total','1','the businesses list filters Onboarding');
-- The point of contact somehow signed in (a login from elsewhere): still no workspace.
reset role;
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-0000000000c1','gate.admin@example.test',now());
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-0000000000c1','33000000-0000-0000-0000-0000000000c1','Gate Admin','gate.admin@example.test');
-- since 20261118023417 that login can no longer make the contact an Active agent (no agreement): seeded with triggers off
select throws_ok($q$insert into public.agency_memberships(user_id,agency_id,role) select '23000000-0000-0000-0000-0000000000c1',pg_temp.gate(),'agency_admin'$q$,'23514',null,'a login cannot make an agent Active without an agreement');
set local session_replication_role = replica;
insert into public.agency_memberships(user_id,agency_id,role) select '23000000-0000-0000-0000-0000000000c1',pg_temp.gate(),'agency_admin';
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-0000000000c1"}';
select is(public.portal_agency_id(),null,'a member of an onboarding business has no workspace');
select is(public.portal_resolve_access()->>'state','agency_onboarding','and is told the onboarding is not complete');
select throws_ok($$insert into public.enrollment_students(agency_id,agent_id,full_name,email,created_by) values (pg_temp.gate(),'53000000-0000-0000-0000-000000000021','Gate Student','gate.student@example.test','23000000-0000-0000-0000-0000000000c1')$$,'42501',null,'and cannot add a student');
-- Reject: the onboarding is declined with a reason kept for staff; it can start again.
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000021','{"title":"Agent application form: Gate Co","original_hash":"2121212121212121212121212121212121212121212121212121212121212121","recipients":[{"name":"Gate Admin","email":"gate.admin@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000021","category":"other"}'::jsonb)$$,'the form request for Gate Co');
select is(public.agency_onboarding_create(pg_temp.gate(),'53000000-0000-0000-0000-000000000021','73000000-0000-0000-0000-000000000021','{"form_pages":2}')->>'stage','application_sent','Gate Co starts its onboarding');
select throws_ok($$select public.agency_onboarding_decline(pg_temp.onb2('73000000-0000-0000-0000-000000000021'),'no')$$,null,'Give the reason for declining (kept for staff; the agent is not shown it)','a decline needs a reason');
select is(public.agency_onboarding_decline(pg_temp.onb2('73000000-0000-0000-0000-000000000021'),'Referee 2 could not confirm the agency')->>'stage','declined','staff decline it');
select is(public.agency_onboarding_list(pg_temp.gate())->0->'decline'->>'reason','Referee 2 could not confirm the agency','the reason is on the record for staff');
select is(public.agency_onboarding_list(pg_temp.gate())->0->'decline'->>'by','Positive admin','with who declined');
select throws_ok($$select public.agency_onboarding_decline(pg_temp.onb2('73000000-0000-0000-0000-000000000021'),'again and again')$$,null,'This onboarding is not open','a declined onboarding is not declined twice');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-0000000000c1"}';
select is(public.portal_agency_id(),null,'the declined business still has no workspace');
select is(jsonb_array_length(public.portal_agency_onboarding(pg_temp.gate())->'documents'),0,'the agency dashboard does not list the declined onboarding');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-000000000022','{"title":"Agent application form: Gate Co (again)","original_hash":"2222222222222222222222222222222222222222222222222222222222222222","recipients":[{"name":"Gate Admin","email":"gate.admin@example.test","role":"agent","label":"Agent","order":1,"required":true}],"fields":[],"subject_type":"agent","subject_id":"53000000-0000-0000-0000-000000000021","category":"other"}'::jsonb)$$,'a second form request');
select is(public.agency_onboarding_create(pg_temp.gate(),'53000000-0000-0000-0000-000000000021','73000000-0000-0000-0000-000000000022','{"form_pages":2}')->>'stage','application_sent','after a decline the onboarding can start again');
-- Expiry: an Active business whose agreement has run out shows Inactive for its agents; staff keep its records.
reset role;
update public.agencies set status='Active', agreement_status='signed', agreement_commencement_date=current_date-interval '2 years', agreement_expiry_date=current_date-1 where code='GATE-1';
select is((select public.agency_effective_status(a) from public.agencies a where a.code='GATE-1'),'Inactive','an expired agreement makes the business Inactive for its agents');
select alike((select public.agency_gate_reason(a) from public.agencies a where a.code='GATE-1'),'%expired%','and says so');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-0000000000c1"}';
select is(public.portal_agency_id(),null,'its agent has no workspace');
select is(public.portal_resolve_access()->>'state','agreement_expired','and is told the agreement expired');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_business_detail(pg_temp.gate())->>'effectiveStatus','Inactive','staff see it as Inactive');
select is(public.admin_business_detail(pg_temp.gate())->'counts'->>'students','0','and still see its records');
select throws_ok($$select public.admin_agent_activate(null,pg_temp.gate(),'Extra Agent','extra.gate@example.test','','','agent')$$,'23514',null,'Add agent is refused while the agreement is expired');
reset role;
update public.agencies set agreement_expiry_date=current_date+interval '1 year' where code='GATE-1';
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-0000000000c1"}';
select is(public.portal_agency_id(),pg_temp.gate(),'renewed: the workspace is back');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_agent_activate(null,pg_temp.gate(),'Extra Agent','extra.gate@example.test','','','agent')->>'held','false','and Add agent works again (the agent is added at once, no onboarding of their own since 20261119091733)');
-- SLIT's direct business (migration 20261117230000): agents there are @slit.edu.au only; an uploaded signed copy needs a reason and is logged.
reset role;
create function pg_temp.direct() returns uuid language sql stable security definer as $$ select id from public.agencies where coalesce(is_direct, false) limit 1 $$;
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.admin_agent_activate(null,pg_temp.direct(),'Outside Agent','outside.agent@example.test','','','agent')$$,'22023',null,'an outside address cannot be an agent on the direct business');
select is(public.admin_agent_activate(null,pg_temp.direct(),'SLIT Staff Agent','staff.agent@slit.edu.au','','','agent')->>'role','agent','a @slit.edu.au address can');
reset role;
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002',pg_temp.direct(),'outside.agent@example.test','Outside Agent','agent')$$,'22023',null,'nor can an outside address be invited as an agent there');
insert into public.agents(id,business_id,full_name,email,role,status) values ('53000000-0000-0000-0000-000000000031',pg_temp.direct(),'Legacy Outside','legacy.outside@example.test','agent','Active');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is((select r->>'externalOnDirect' from jsonb_array_elements(public.admin_business_agents(pg_temp.direct())) r where r->>'email'='legacy.outside@example.test'),'true','an existing outside agent there is flagged');
select is((select r->>'externalOnDirect' from jsonb_array_elements(public.admin_business_agents(pg_temp.direct())) r where r->>'email'='staff.agent@slit.edu.au'),'false','a @slit.edu.au agent is not');
reset role;
insert into storage.objects(bucket_id, name) select 'business-documents', pg_temp.gate()::text || '/signed-copy.pdf';
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.admin_business_document_add(pg_temp.gate(),'agent_agreement',pg_temp.gate()::text || '/signed-copy.pdf','signed-copy.pdf',1000)$$,'22023',null,'a signed copy needs a reason');
select is(public.admin_business_document_add(pg_temp.gate(),'agent_agreement',pg_temp.gate()::text || '/signed-copy.pdf','signed-copy.pdf',1000,'Signed on paper at the agent fair')->>'reason','Signed on paper at the agent fair','with a reason it is recorded');
select is((select d->>'reason' from jsonb_array_elements(public.admin_business_documents(pg_temp.gate())) d where d->>'fileName'='signed-copy.pdf'),'Signed on paper at the agent fair','the document list shows the reason');
select is((select count(*)::int from jsonb_array_elements(public.agency_onboarding_list(pg_temp.gate())) o, jsonb_array_elements(o->'events') e where e->>'event'='agreement_uploaded' and e->'detail'->>'reason'='Signed on paper at the agent fair'),1,'and the onboarding history has it');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.admin_business_document_add(pg_temp.gate(),'agent_agreement',pg_temp.gate()::text || '/signed-copy.pdf','signed-copy.pdf',1000,'An agent tries')$$,'42501',null,'only administrators record a signed copy');
-- Onboarding per business (migration 20261119091733): the onboarding runs once per business with its point of contact (POC); agents only
-- get the sign-in invitation (held while the business is onboarding, made at Activate); the signed agreement makes the business Ready to
-- activate; an administrator activates (one invitation each); a signed copy uploaded with a reason stands in; per-agent onboarding is
-- refused; SLIT-DIRECT is unchanged. Plus addresses are accepted.
reset role;
insert into public.agencies(id,name,code,registration_number,business_email,status) values ('13000000-0000-0000-0000-0000000000f1','Flow Co','FLOW-1','11111111111','info@flow.example','Active');
insert into public.business_documents(business_id, kind, file_name, storage_path) values ('13000000-0000-0000-0000-0000000000f1','agent_agreement','fixture-agreement.pdf','fixtures/flow/agreement.pdf');
insert into auth.users(id,email,email_confirmed_at) values ('33000000-0000-0000-0000-0000000000f2','flow.admin@example.test',now());
insert into public.portal_profiles(id,auth_user_id,full_name,email) values ('23000000-0000-0000-0000-0000000000f2','33000000-0000-0000-0000-0000000000f2','Flow Admin','flow.admin@example.test');
insert into public.agency_memberships(user_id,agency_id,role,status) values ('23000000-0000-0000-0000-0000000000f2','13000000-0000-0000-0000-0000000000f1','agency_admin','Active');
create function pg_temp.fa(p_email text) returns public.agents language sql stable security definer as $$ select * from public.agents where email = p_email $$;
create function pg_temp.biz(p_code text) returns uuid language sql stable security definer as $$ select id from public.agencies where code = p_code $$;
create function pg_temp.bonb(p_code text) returns public.agency_onboarding language sql stable security definer as $$ select o.* from public.agency_onboarding o where o.agency_id = pg_temp.biz(p_code) and o.kind = 'business' order by o.created_at desc limit 1 $$;
create function pg_temp.binv(p_code text) returns integer language sql stable security definer as $$ select count(*)::int from public.agency_invitations where agency_id = pg_temp.biz(p_code) $$;
-- An operational business: Add agent adds the agent and nothing but the sign-in invitation follows (sent by the CMS at once).
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_agent_activate(null,'13000000-0000-0000-0000-0000000000f1','Zed Agent','zed+agent@example.test','','','agent')->>'held','false','per business: Add agent into an operational business adds the agent at once (a plus address is fine)');
reset role;
select is((pg_temp.fa('zed+agent@example.test')).status,'Active','per business: the agent is Active');
select is((select count(*)::int from public.agency_onboarding where agent_id=(pg_temp.fa('zed+agent@example.test')).id),0,'per business: and has no onboarding of their own');
select lives_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-0000000000f2',null,'new.portal@example.test','New Portal','agent')$$,'per business: a business admin agent invites a new agent from the portal (the agent record comes with the accepted invitation)');
-- Agents have no onboarding of their own: every per-agent RPC is refused.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.agent_onboarding_agent_add('13000000-0000-0000-0000-0000000000f1','X','x.flow@example.test','','agent')$$,'22023',null,'per business: the agent''s own onboarding is refused');
select throws_ok($$select public.agency_onboarding_agent_activate(gen_random_uuid())$$,'22023',null,'per business: activating an agent onboarding is refused');
select throws_ok($$select public.agency_onboarding_agent_agreement_create(gen_random_uuid(),gen_random_uuid())$$,'22023',null,'per business: an individual agent agreement is refused');
select throws_ok($$select public.agency_onboarding_agent_agreement_upload(gen_random_uuid(),'x.pdf','eA==','Signed on paper',true)$$,'22023',null,'per business: an individual agreement upload is refused');
select throws_ok($$select public.agency_onboarding_agent_countersign_claim(gen_random_uuid())$$,'22023',null,'per business: countersigning an individual agreement is refused');
-- ZZ Test Agency: Add business with a required, checked POC.
select is(public.admin_business_create('{"name":"ZZ Test Agency","code":"ZZ-TEST","registration_number":"11 111 111 113"}'::jsonb,'zz-test-poc@blackhole.postmarkapp.com','ZZ Contact')->>'onboarding','true','ZZ: Add business');
select throws_ok($$select public.admin_business_create('{"name":"ZZ Two","code":"ZZ-TWO","registration_number":"11 111 111 115"}'::jsonb,'not-an-email','ZZ Two')$$,'22023',null,'ZZ: the POC email is checked');
select throws_ok($$select public.admin_business_create('{"name":"ZZ Two","code":"ZZ-TWO","registration_number":"11 111 111 115"}'::jsonb,'zz-two@blackhole.postmarkapp.com','')$$,'22023',null,'ZZ: the POC name is required');
-- The F04 to the POC (what document-signing agent_onboarding_business_create does right after saving): one, and only one.
reset role;
create function pg_temp.zzpoc() returns uuid language sql stable security definer as $$ select id from public.agents where email = 'zz-test-poc@blackhole.postmarkapp.com' $$;
create function pg_temp.f04(p_id text, p_agent uuid, p_email text) returns jsonb language sql as $$ select format('{"title":"Agent application form","original_hash":"%s","recipients":[{"name":"ZZ Contact","email":"%s","role":"agent","label":"Agent","order":1,"required":true}],"fields":[],"subject_type":"agent","subject_id":"%s","category":"other"}', repeat(right(p_id,1),64), p_email, p_agent)::jsonb $$;
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-0000000000a1',pg_temp.f04('73000000-0000-0000-0000-0000000000a1',pg_temp.zzpoc(),'zz-test-poc@blackhole.postmarkapp.com'))$$,'ZZ: the F04 request for the POC');
select is(public.agency_onboarding_create(pg_temp.biz('ZZ-TEST'),pg_temp.zzpoc(),'73000000-0000-0000-0000-0000000000a1','{"form_pages":2}')->>'stage','application_sent','ZZ: the onboarding starts at the POC');
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-0000000000a2',pg_temp.f04('73000000-0000-0000-0000-0000000000a2',pg_temp.zzpoc(),'zz-test-poc@blackhole.postmarkapp.com'))$$,'ZZ: a second draft (a double click)');
select throws_ok($$select public.agency_onboarding_create(pg_temp.biz('ZZ-TEST'),pg_temp.zzpoc(),'73000000-0000-0000-0000-0000000000a2','{"form_pages":2}')$$,null,'This business already has an onboarding in progress. Cancel its open request first, or continue it.','ZZ: a second F04 for the business is refused');
reset role;
select throws_ok($$insert into public.agency_onboarding(kind,agency_id,agent_id,stage,form_pages) values ('business',pg_temp.biz('ZZ-TEST'),pg_temp.zzpoc(),'application_sent',1)$$,'23505',null,'ZZ: the unique index stops a second open onboarding');
select is((select count(*)::int from hr.sign_requests where agency_onboarding_id=(pg_temp.bonb('ZZ-TEST')).id),1,'ZZ: exactly one F04 request on the onboarding');
select is((select recipient_email from hr.sign_requests where agency_onboarding_id=(pg_temp.bonb('ZZ-TEST')).id),'zz-test-poc@blackhole.postmarkapp.com','ZZ: addressed to the POC');
-- Three agents before activation: added with the invitation held; nothing is sent to them.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_agent_activate(null,pg_temp.biz('ZZ-TEST'),'ZZ Agent 1','zz-test-agent-1@blackhole.postmarkapp.com','','','agent')->>'held','true','ZZ: agent 1 added, invitation held');
select is(public.admin_agent_activate(null,pg_temp.biz('ZZ-TEST'),'ZZ Agent 2','zz-test-agent-2@blackhole.postmarkapp.com','','','agent')->>'held','true','ZZ: agent 2 added, invitation held');
select is(public.admin_agent_activate(null,pg_temp.biz('ZZ-TEST'),'ZZ Agent 3','zz-test-agent-3@blackhole.postmarkapp.com','','','agency_admin')->>'held','true','ZZ: agent 3 (business admin agent) added, invitation held');
reset role;
select is((select count(*)::int from public.agents where business_id=pg_temp.biz('ZZ-TEST') and status='Onboarding'),3,'ZZ: three agents waiting for the business');
select is(pg_temp.binv('ZZ-TEST'),0,'ZZ: no invitation for anyone yet');
select is((select count(*)::int from public.agency_onboarding where agency_id=pg_temp.biz('ZZ-TEST') and kind='agent'),0,'ZZ: no onboarding for the agents');
select is((select count(*)::int from hr.sign_requests r join public.agents g on g.id=r.subject_id where g.business_id=pg_temp.biz('ZZ-TEST') and g.email like 'zz-test-agent-%'),0,'ZZ: no signing request for the agents');
select throws_ok($$select public.portal_invitation_create('33000000-0000-0000-0000-000000000002',pg_temp.biz('ZZ-TEST'),'zz-test-agent-1@blackhole.postmarkapp.com','ZZ Agent 1','agent')$$,'22023',null,'ZZ: a held agent cannot be invited early');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.admin_business_set_status(pg_temp.biz('ZZ-TEST'),'Active')$$,'23514',null,'ZZ: Activate & invite by hand is refused while onboarding');
select throws_ok($$select public.agency_business_activate(pg_temp.biz('ZZ-TEST'))$$,'23514',null,'ZZ: Activate is refused before the agreement is signed');
select is(public.admin_business_detail(pg_temp.biz('ZZ-TEST'))->'onboarding'->>'readyToActivate','false','ZZ: not ready yet');
-- The agreement is signed (what agency_onboarding_accept_signed writes; business A above runs the real signature): Ready to activate, not Active.
reset role;
update public.agency_onboarding set stage='agreement_signed', status='signed', signed_at=now(), commencement_date=current_date, expiry_date=current_date+730 where id=(pg_temp.bonb('ZZ-TEST')).id;
update public.agencies set agreement_status='signed', agreement_commencement_date=current_date, agreement_expiry_date=current_date+730, agreement_onboarding_id=(pg_temp.bonb('ZZ-TEST')).id where id=pg_temp.biz('ZZ-TEST');
select is((select status from public.agencies where id=pg_temp.biz('ZZ-TEST')),'Onboarding','ZZ: signed is not Active');
select is(public.agency_is_operational(pg_temp.biz('ZZ-TEST')),false,'ZZ: no workspace before Activate');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_business_detail(pg_temp.biz('ZZ-TEST'))->'onboarding'->>'readyToActivate','true','ZZ: Ready to activate');
select is(public.admin_business_detail(pg_temp.biz('ZZ-TEST'))->'onboarding'->>'heldAgents','3','ZZ: with three agents waiting');
select alike(public.admin_business_detail(pg_temp.biz('ZZ-TEST'))->>'gateReason','%ready to activate%','ZZ: and says so');
-- Activate: the business, the POC and the three agents Active; one invitation each (document-signing emails each once).
select is(jsonb_array_length(public.agency_business_activate(pg_temp.biz('ZZ-TEST'))->'invitations'),4,'ZZ: Activate makes four invitations (the POC and three agents)');
reset role;
select is((select status from public.agencies where id=pg_temp.biz('ZZ-TEST')),'Active','ZZ: the business is Active');
select is(public.agency_is_operational(pg_temp.biz('ZZ-TEST')),true,'ZZ: and operational');
select is((select string_agg(status||'/'||role, ',' order by email) from public.agents where business_id=pg_temp.biz('ZZ-TEST')),'Active/agent,Active/agent,Active/agency_admin,Active/agency_admin','ZZ: everyone Active, the POC as business admin agent');
select is((select count(*)::int from public.agency_invitations where agency_id=pg_temp.biz('ZZ-TEST') and status='pending' and link_sent_at is null),4,'ZZ: exactly one invitation each, none emailed by the database');
select is((pg_temp.bonb('ZZ-TEST')).activated_at is not null,true,'ZZ: the activation is on the record');
select is((select count(*)::int from public.agency_onboarding_events where onboarding_id=(pg_temp.bonb('ZZ-TEST')).id and event='activated' and detail->>'heldAgents'='3'),1,'ZZ: in the history, with the held agents');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.agency_business_activate(pg_temp.biz('ZZ-TEST'))$$,'23514',null,'ZZ: a second Activate is refused (no second email)');
reset role;
select is(pg_temp.binv('ZZ-TEST'),4,'ZZ: still one invitation each');
select is(public.portal_invitation_self_resend('zz-test-poc@blackhole.postmarkapp.com',repeat('a',64))->>'sent','true','ZZ: the POC can ask for a set-password link');
select is(public.portal_invitation_self_resend('zz-test-poc@blackhole.postmarkapp.com',repeat('b',64))->>'why','recent','but not twice within two minutes');
select is((select link_token_hash from public.agency_invitations where email='zz-test-poc@blackhole.postmarkapp.com' and status='pending'),repeat('a',64),'the first link stands: the refused resend did not replace it');
select is(public.portal_invitation_self_resend('nobody@example.test',repeat('c',64))->>'sent','false','an unknown address gets nothing (and the same answer from the function)');
-- A signed copy uploaded instead of the online agreement: reason required, in the onboarding history; Activate closes the open requests silently.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.admin_business_create('{"name":"ZZ Upload Co","code":"ZZ-UPLOAD","registration_number":"11 111 111 114"}'::jsonb,'zz-test-upload@blackhole.postmarkapp.com','ZZ Upload')->>'onboarding','true','upload: Add business');
reset role;
create function pg_temp.uppoc() returns uuid language sql stable security definer as $$ select id from public.agents where email = 'zz-test-upload@blackhole.postmarkapp.com' $$;
insert into storage.objects(bucket_id, name) select 'business-documents', pg_temp.biz('ZZ-UPLOAD')::text || '/signed.pdf';
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.signing_admin('create','73000000-0000-0000-0000-0000000000a3',pg_temp.f04('73000000-0000-0000-0000-0000000000a3',pg_temp.uppoc(),'zz-test-upload@blackhole.postmarkapp.com'))$$,'upload: the F04 request');
select is(public.agency_onboarding_create(pg_temp.biz('ZZ-UPLOAD'),pg_temp.uppoc(),'73000000-0000-0000-0000-0000000000a3','{"form_pages":2}')->>'stage','application_sent','upload: the onboarding is open');
select throws_ok($$select public.admin_business_document_add(pg_temp.biz('ZZ-UPLOAD'),'agent_agreement',pg_temp.biz('ZZ-UPLOAD')::text || '/signed.pdf','signed.pdf',1000)$$,'22023',null,'upload: a signed copy needs a reason');
select is(public.admin_business_document_add(pg_temp.biz('ZZ-UPLOAD'),'agent_agreement',pg_temp.biz('ZZ-UPLOAD')::text || '/signed.pdf','signed.pdf',1000,'Signed on paper at the agent fair')->>'reason','Signed on paper at the agent fair','upload: recorded with the reason');
select is(public.admin_business_detail(pg_temp.biz('ZZ-UPLOAD'))->'onboarding'->>'readyToActivate','true','upload: ready to activate');
reset role;
select is((select count(*)::int from public.agency_onboarding_events where onboarding_id=(pg_temp.bonb('ZZ-UPLOAD')).id and event='agreement_uploaded' and detail->>'reason'='Signed on paper at the agent fair'),1,'upload: logged in the onboarding history');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.agency_business_activate(pg_temp.biz('ZZ-UPLOAD'))$$,'42501',null,'upload: only an administrator activates');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select is(public.agency_business_activate(pg_temp.biz('ZZ-UPLOAD'))->'contact'->>'email','zz-test-upload@blackhole.postmarkapp.com','upload: Activate invites the POC');
reset role;
select is((select status from public.agencies where id=pg_temp.biz('ZZ-UPLOAD')),'Active','upload: the business is Active');
select is((select state from hr.sign_requests where id='73000000-0000-0000-0000-0000000000a3'),'void','upload: the open application form is closed');
select is((select count(*)::int from hr.sign_notifications where request_id='73000000-0000-0000-0000-0000000000a3' and state='queued'),0,'upload: with nothing left to send');
select is((pg_temp.bonb('ZZ-UPLOAD')).stage,'cancelled','upload: the online onboarding is closed, its history kept');
-- SLIT-DIRECT: unchanged, never an onboarding.
select is((select count(*)::int from public.agency_onboarding where agency_id=pg_temp.direct()),0,'SLIT-DIRECT: no onboarding was ever made for it (its Add agent sends no documents)');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.agency_business_activate(pg_temp.direct())$$,'22023',null,'SLIT-DIRECT: nothing to activate');
reset role;
-- ABN prefill (migration 20261119103517): the ABR answer is cached by ABN (administrators), copied onto the business with what staff
-- confirmed (a cancelled ABN needs a reason; no lookup, no copy), and the F04 prefill is recorded once and compared with the signed answers.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.abr_lookup_save('4900402807','{"Abn":"4900402807"}','{"abn":"4900402807"}')$$,'22023',null,'ABR: a short ABN is not cached');
select throws_ok($$select public.abr_lookup_save('49004028077','{"Abn":"49004028077"}','{"abn":"53004085616"}')$$,'22023',null,'ABR: an answer for another ABN is not cached');
select lives_ok($$select public.abr_lookup_save('49 004 028 077','{"Abn":"49004028077","EntityName":"BHP GROUP LIMITED"}','{"abn":"49004028077","active":true,"abnStatus":"Active","entityName":"BHP GROUP LIMITED","businessNames":["BHP","BHP BILLITON"]}')$$,'ABR: an administrator caches an answer');
select lives_ok($$select public.abr_lookup_save('53004085616','{"Abn":"53004085616","AbnStatus":"Cancelled"}','{"abn":"53004085616","active":false,"abnStatus":"Cancelled","entityName":"OLD CO PTY LTD","businessNames":[]}')$$,'ABR: a cancelled ABN is cached too');
select is(public.admin_business_create('{"name":"BHP BILLITON","code":"ABR-1","registration_number":"49 004 028 077"}'::jsonb,'abr-poc@blackhole.postmarkapp.com','Pat Contact')->>'onboarding','true','ABR: Add business');
select is(public.agency_abr_get(pg_temp.biz('ABR-1')),null,'ABR: nothing kept before the confirmation');
select is((public.agency_abr_attach(pg_temp.biz('ABR-1'),'{"legalEntity":" BHP GROUP  LIMITED ","tradingName":"BHP BILLITON","gstRegistered":true,"state":"vic","postcode":"30x0","givenName":"Pat","familyName":"Contact"}'))->'confirmed'->>'legalEntity','BHP GROUP LIMITED','ABR: the confirmed values are kept, spaces tidied');
select is(public.agency_abr_get(pg_temp.biz('ABR-1'))->'confirmed'->>'state','VIC','ABR: the state is one of the eight');
select is(public.agency_abr_get(pg_temp.biz('ABR-1'))->'confirmed'->>'postcode','','ABR: a bad postcode is dropped');
select is(public.agency_abr_get(pg_temp.biz('ABR-1'))->'details'->>'entityName','BHP GROUP LIMITED','ABR: the register''s answer is on the business');
select is(public.admin_business_create('{"name":"Old Co","code":"ABR-2","registration_number":"53 004 085 616"}'::jsonb,'abr-old@blackhole.postmarkapp.com','Old Contact')->>'onboarding','true','ABR: Add business with a cancelled ABN');
select throws_ok($$select public.agency_abr_attach(pg_temp.biz('ABR-2'),'{"legalEntity":"OLD CO PTY LTD","tradingName":"Old Co"}')$$,'22023',null,'ABR: a cancelled ABN needs a reason');
select lives_ok($$select public.agency_abr_attach(pg_temp.biz('ABR-2'),'{"legalEntity":"OLD CO PTY LTD","tradingName":"Old Co","cancelledOverride":"Re-registering under a new ABN next month"}')$$,'ABR: added anyway with a reason');
select throws_ok($$select public.agency_abr_attach(pg_temp.biz('FLOW-1'),'{"legalEntity":"Flow Co"}')$$,'22023',null,'ABR: no lookup for this ABN, nothing to keep');
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-0000000000f2"}';
select throws_ok($$select public.abr_lookup_save('49004028077','{"Abn":"49004028077"}','{"abn":"49004028077"}')$$,'42501',null,'ABR: an agent cannot cache an answer');
select throws_ok($$select public.agency_abr_get(pg_temp.biz('ABR-1'))$$,'42501',null,'ABR: an agent cannot read a business''s ABR record');
reset role;
select is((select abr_raw->>'EntityName' from public.agencies where id=pg_temp.biz('ABR-1')),'BHP GROUP LIMITED','ABR: the raw answer is on the business');
select ok((select abr_fetched_at is not null from public.agencies where id=pg_temp.biz('ABR-1')),'ABR: with when it was fetched');
select is((select count(*)::int from public.portal_audit_log where action='abr_confirmed' and agency_id=pg_temp.biz('ABR-2') and detail->>'cancelledOverride' is not null),1,'ABR: the override reason is in the business history');
-- The F04 prefill is recorded once; the signed answers are compared with it once.
insert into public.agency_onboarding(kind,agency_id,agent_id,stage,form_pages) select 'business',pg_temp.biz('ABR-1'),id,'application_sent',2 from public.agents where email='abr-poc@blackhole.postmarkapp.com';
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000002"}';
select lives_ok($$select public.agency_onboarding_prefill_record((pg_temp.bonb('ABR-1')).id,'{"agent_legal_entity":"BHP GROUP LIMITED","agent_abn":"49004028077","office_suburb":"3000","Bad Key":"x","contact_title":""}')$$,'ABR: the prefill is recorded');
select lives_ok($$select public.agency_onboarding_prefill_record((pg_temp.bonb('ABR-1')).id,'{"agent_legal_entity":"Changed"}')$$,'ABR: a second record changes nothing');
reset role;
select is((pg_temp.bonb('ABR-1')).prefill,'{"agent_abn":"49004028077","office_suburb":"3000","agent_legal_entity":"BHP GROUP LIMITED"}'::jsonb,'ABR: only valid, non-empty keys, kept once');
select is((select count(*)::int from public.agency_onboarding_events where onboarding_id=(pg_temp.bonb('ABR-1')).id and event='application_prefilled'),1,'ABR: one history line for the prefill');
update public.agency_onboarding set answers='{"agent_legal_entity":"BHP GROUP LIMITED","agent_abn":"49 004 028 077","office_suburb":"Melbourne 3000","ref1_email":"a@example.test"}' where id=(pg_temp.bonb('ABR-1')).id;
select is((select detail->'changed'->0->>'field' from public.agency_onboarding_events where onboarding_id=(pg_temp.bonb('ABR-1')).id and event='prefill_reviewed'),'office_suburb','ABR: the value the contact changed is named');
select is((select jsonb_array_length(detail->'kept') from public.agency_onboarding_events where onboarding_id=(pg_temp.bonb('ABR-1')).id and event='prefill_reviewed'),2,'ABR: the ABN as printed counts as kept');
update public.agency_onboarding set answers=answers || '{"office_suburb":"Southbank 3006"}' where id=(pg_temp.bonb('ABR-1')).id;
select is((select count(*)::int from public.agency_onboarding_events where onboarding_id=(pg_temp.bonb('ABR-1')).id and event='prefill_reviewed'),1,'ABR: compared once');
-- Intake schedule preview (migration 20261117121733): staff only.
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.intake_schedule_preview(gen_random_uuid(), current_date)$$,'42501',null,'a portal user cannot preview an intake schedule');
reset role;
-- F04 prefill fix (20261119153412): the register cached by ABN in abr_businesses; the open fills blanks only; service role only.
select lives_ok($$select public.abr_business_cache_put('{"abn":"86603584676","acn":"603584676","abnStatus":"Active","statusFrom":"2015-01-07","entityName":"PURVA TECH PTY LTD","businessNames":[],"gstRegistered":true,"state":"VIC","postcode":"3029"}')$$,'ABR cache: an answer is kept by ABN');
select is(public.abr_business_cache_get('86 603 584 676')->>'statusFrom','2015-01-07','ABR cache: read back by ABN (spaces ignored)');
select is(public.abr_business_cache_get('11111111111'),null,'ABR cache: nothing for an ABN never looked up');
set local role authenticated;
set local request.jwt.claims='{"sub":"33000000-0000-0000-0000-000000000001"}';
select throws_ok($$select public.agency_onboarding_prefill_blanks(gen_random_uuid(),'{}')$$,'42501',null,'a signed-in user cannot fill an application form');
select throws_ok($$select public.abr_business_cache_get('86603584676')$$,'42501',null,'a signed-in user cannot read the ABR cache');
select throws_ok($$select public.agency_onboarding_attachments_list(gen_random_uuid())$$,'42501',null,'only administrators list the uploaded files');
-- F04 follow-ups (20261119190841): a company's ACN from its ABN; a postcode never stays in the Province of the stored values; service role only.
select throws_ok($$select public.agency_onboarding_record_fill(gen_random_uuid(),'{}')$$,'42501',null,'a signed-in user cannot change an application''s stored values');
-- Review loop (20261119232741): the release of held invitations and a correction's flags are for document-signing (service role) only.
select throws_ok($$select public.agency_business_release(gen_random_uuid())$$,'42501',null,'a signed-in user cannot release a business''s invitations');
select throws_ok($$select public.agency_onboarding_correction_of(gen_random_uuid())$$,'42501',null,'a signed-in user cannot read a correction''s flags');
select throws_ok($$select public.agency_onboarding_resubmitted(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'\x25'::bytea,'\x25'::bytea,'{}')$$,'42501',null,'a signed-in user cannot resubmit an application directly');
reset role;
select is(public.acn_from_abn('86 603 584 676','Australian Private Company'),'603584676','ACN: the last nine digits of a company''s ABN (check digit passes)');
select is(public.acn_from_abn('86603584676','Individual/Sole Trader'),null,'ACN: none for an entity that is not a company');
select is(public.agency_onboarding_office_fix('{"office_province":"3029","office_state":"VIC"}'),'{"office_state":"VIC","office_postcode":"3029"}'::jsonb,'stored values: a Province postcode leaves the Province');
select is(public.agency_onboarding_office_fix('{"office_province":"3029","office_suburb":"Altona North"}'),'{"office_suburb":"Altona North 3029"}'::jsonb,'stored values: the postcode joins a named suburb');
-- STUDENT-DELETE-FILES (20261127080517): the Delete preview and delete-all are admin-only (anon cannot run them; a caller who
-- is not a SLIT admin is refused by admin_business_require).
select ok(not has_function_privilege('anon', 'public.admin_student_delete_preview(uuid)', 'execute'), 'anon cannot read a student delete preview');
select ok(not has_function_privilege('anon', 'public.admin_student_delete_all(uuid, text)', 'execute'), 'anon cannot delete a student');
select throws_ok($$select public.admin_student_delete_preview(gen_random_uuid())$$, null, null, 'a non-admin caller is refused the preview');
select throws_ok($$select public.admin_student_delete_all(gen_random_uuid(), 'DELETE')$$, null, null, 'a non-admin caller is refused the delete');
-- SMS-DELIVERY-REPORTS (20261127090517): reports are applied only by the service role with the right key; the key is admin-only.
select ok(not has_function_privilege('authenticated', 'public.sms_receipt_apply(text, text, text, text, text)', 'execute'), 'a signed-in user cannot apply a delivery report');
select ok(not has_function_privilege('anon', 'public.sms_receipt_apply(text, text, text, text, text)', 'execute'), 'anon cannot apply a delivery report');
select ok(not has_function_privilege('authenticated', 'public.sms_message_sent(text, uuid, text, text)', 'execute'), 'a signed-in user cannot record a sent text');
select is(public.sms_receipt_apply(repeat('0', 48), 'NO-SUCH-MESSAGE', 'Delivered', '201', ''), 'refused', 'a report with a wrong key is refused');
select throws_ok($$select public.sms_receipt_key_rotate()$$, null, null, 'a non-admin caller cannot make a delivery report key');
select ok(not has_function_privilege('anon', 'public.admin_student_login_plan(uuid)', 'execute'), 'anon cannot read a student login plan');
select throws_ok($$select public.admin_student_login_plan(gen_random_uuid())$$, null, null, 'a non-admin caller is refused the login plan');
-- DOCUMENT-CARRY (20261127130517) is replaced by STUDENT-DOCUMENTS (20261127150517): no copies are made any more.
reset role;
insert into public.enrollment_students(id, agency_id, full_name, email, status) values
 ('c7000000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000001', 'Carry Student', 'carry@example.test', 'Active');
select ok(not exists (select 1 from pg_trigger where tgname = 'application_document_carry_dispatch'), 'no document copies are made for a new application');
-- STUDENT-OWNS-ANSWERS (20261127140517): the student's answers are stored once on the student; an application keeps only its own.
insert into public.enrollment_applications(id, agency_id, student_id, status, data) values
 ('c7100000-0000-0000-0000-000000000003', '13000000-0000-0000-0000-000000000001', 'c7000000-0000-0000-0000-000000000001', 'draft',
  '{"values":{"passport_number":"N1234567","prior_ed":"Yes","prior_education":"[{\"code\":\"008\",\"recognition\":\"I\",\"name\":\"\"}]","courses_of_interest":["AUR30620"],"consent":"Yes"}}'),
 ('c7100000-0000-0000-0000-000000000004', '13000000-0000-0000-0000-000000000001', 'c7000000-0000-0000-0000-000000000001', 'draft', '{"values":{"courses_of_interest":["BSB80120"]}}');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys((select data->'values' from public.enrollment_applications where id = 'c7100000-0000-0000-0000-000000000003')) k)
  ~ 'passport_number|prior_ed', false, 'the student''s answers are not kept on the application');
select is(public.application_data('c7100000-0000-0000-0000-000000000004') -> 'values' ->> 'passport_number', 'N1234567', 'another application of the student reads them from the student');
select is((select count(*)::int from public.student_prior_education where student_id = 'c7000000-0000-0000-0000-000000000001' and prior_education_code = '008'), 1,
  'the prior qualification reaches the AVETMISS table from the student''s answers');
-- STUDENT-DOCUMENTS (20261127150517): personal documents belong to the student and are shared by their applications.
insert into public.enrollment_students(id, agency_id, full_name, email, status) values
 ('c8000000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000001', 'Shared Docs', 'shared-docs@example.test', 'Active');
insert into public.enrollment_applications(id, agency_id, student_id, status, data) values
 ('c8100000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000001', 'draft', '{}');
select pg_temp.checked_upload('c8100000-0000-0000-0000-000000000001/validated-p.pdf', 'Passport');
insert into public.enrollment_application_documents(id, application_id, category, storage_path, filename) values
 ('c8200000-0000-0000-0000-000000000001', 'c8100000-0000-0000-0000-000000000001', 'Passport', 'c8100000-0000-0000-0000-000000000001/validated-p.pdf', 'p.pdf');
select pg_temp.checked_upload('c8100000-0000-0000-0000-000000000001/validated-v.pdf', 'Visa');
insert into storage.objects(bucket_id, name) values ('enrollment-documents', 'c8100000-0000-0000-0000-000000000001/consent.pdf');
insert into public.enrollment_application_documents(id, application_id, category, storage_path, filename) values
 ('c8200000-0000-0000-0000-000000000002', 'c8100000-0000-0000-0000-000000000001', 'Visa', 'c8100000-0000-0000-0000-000000000001/validated-v.pdf', 'v.pdf'),
 ('c8200000-0000-0000-0000-000000000003', 'c8100000-0000-0000-0000-000000000001', 'Consent', 'c8100000-0000-0000-0000-000000000001/consent.pdf', 'c.pdf');
select is((select string_agg(category || ':' || (student_id is not null), ',' order by category) from public.enrollment_application_documents where application_id = 'c8100000-0000-0000-0000-000000000001'),
  'Consent:false,Passport:true,Visa:true', 'personal documents belong to the student, application documents to the application');
insert into public.enrollment_applications(id, agency_id, student_id, status, data) values
 ('c8100000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000001', 'draft', '{}');
select is((select string_agg(d.category, ',' order by d.category) from public.enrollment_application_documents d where d.id in (select public.application_document_ids('c8100000-0000-0000-0000-000000000002'))),
  'Passport,Visa', 'a second application uses the student''s documents, without copies');
select is(public.current_upload_passport('enrollment-documents', 'c8100000-0000-0000-0000-000000000002') ->> 'id', 'c8200000-0000-0000-0000-000000000001', 'and the student''s passport');
select pg_temp.checked_upload('c8100000-0000-0000-0000-000000000002/validated-v2.pdf', 'Visa');
select lives_ok($$insert into public.enrollment_application_documents(id, application_id, category, storage_path, filename) values
 ('c8200000-0000-0000-0000-000000000004', 'c8100000-0000-0000-0000-000000000002', 'Visa', 'c8100000-0000-0000-0000-000000000002/validated-v2.pdf', 'v2.pdf')$$, 'a new visa can be uploaded in the second application');
select is((select is_current from public.enrollment_application_documents where id = 'c8200000-0000-0000-0000-000000000002'), false, 'it retires the student''s earlier visa');
select is((select string_agg(d.category, ',') from public.enrollment_application_documents d where d.id in (select public.application_delete_document_ids('c8100000-0000-0000-0000-000000000001'))),
  'Consent', 'deleting the first draft would remove only its application documents');
insert into public.enrollment_application_versions(application_id, version, snapshot) values ('c8100000-0000-0000-0000-000000000002', 1, '{}');
select is((select string_agg(x->>'category', ',' order by x->>'category') from public.enrollment_application_versions v, jsonb_array_elements(v.snapshot->'documentVersions') x where v.application_id = 'c8100000-0000-0000-0000-000000000002'),
  'Passport,Visa', 'the submitted record names the document versions it used');
delete from public.enrollment_applications where id = 'c8100000-0000-0000-0000-000000000001';
select is((select application_id from public.enrollment_application_documents where id = 'c8200000-0000-0000-0000-000000000001'), 'c8100000-0000-0000-0000-000000000002'::uuid,
  'deleting a draft moves the student''s documents to their other application');
select is((select count(*)::int from public.enrollment_application_documents where id = 'c8200000-0000-0000-0000-000000000003'), 0, 'and removes its own application documents');
select ok(not has_function_privilege('anon', 'public.portal_application_document_ids(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.application_document_ids(uuid)', 'execute'),
  'only the checked function lists an application''s documents for signed-in users');
select throws_ok($$select public.portal_student_document_removal('c8200000-0000-0000-0000-000000000001')$$, '42501', null, 'removing a student document needs a signed-in editor');
-- STUDENT-PICKER (20261127160517): the New application student search; agency users find their own agency's students only.
reset role;
insert into public.enrollment_students(id, agency_id, agent_id, full_name, email, phone, passport_number, status) values
 ('c9000000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000001',
  (select id from public.agents where profile_id = '23000000-0000-0000-0000-000000000001'), 'Pickme Mine', 'pickme.mine@example.test', '+61412000111', 'PK1234567', 'Active'),
 ('c9000000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000001', null, 'Pickme Colleague', 'pickme.colleague@example.test', '+61412000222', '', 'Active'),
 ('c9000000-0000-0000-0000-000000000003', '13000000-0000-0000-0000-000000000002', null, 'Pickme Elsewhere', 'pickme.elsewhere@example.test', '+61412000333', '', 'Active');
select ok(not has_function_privilege('anon', 'public.portal_student_search(text, integer)', 'execute'), 'anon cannot search students');
set local role authenticated;
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000001';
select is((select string_agg((x->>'name') || ':' || (x->>'canStart'), ',' order by x->>'name') from jsonb_array_elements(public.portal_student_search('pickme')) x),
  'Pickme Colleague:false,Pickme Mine:true', 'an agent finds their agency''s students and may start only for their own');
select is(jsonb_array_length(public.portal_student_search('pickme.elsewhere@example.test')), 0, 'an agent cannot find another agency''s student');
select is((select string_agg(x->>'name', ',') from jsonb_array_elements(public.portal_student_search('0412 000 111')) x), 'Pickme Mine', 'search by mobile in local format');
select is(jsonb_array_length(public.portal_student_search('p')), 0, 'one character searches nothing');
set local request.jwt.claim.sub='33000000-0000-0000-0000-000000000002';
select is((select count(*)::int from jsonb_array_elements(public.portal_student_search('pickme')) x), 3, 'a SLIT admin finds students of every agency');
reset role;
-- CMS-USER-REMOVE (owner 2026-12-08): Remove user deletes the CMS user and says whether its sign-in is still used by another role.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('cd000000-0000-0000-0000-0000000000a1', 'zz.cmsdel.one@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('cd000000-0000-0000-0000-0000000000a2', 'zz.cmsdel.two@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id) values
 ('zz-cmsdel-one', 'ZZ Cmsdel One', 'zz.cmsdel.one@example.test', 'Editor', 'Inactive', 'cd000000-0000-0000-0000-0000000000a1'),
 ('zz-cmsdel-two', 'ZZ Cmsdel Two', 'zz.cmsdel.two@example.test', 'Editor', 'Active', 'cd000000-0000-0000-0000-0000000000a2');
insert into public.portal_profiles(auth_user_id, email) values ('cd000000-0000-0000-0000-0000000000a2', 'zz.cmsdel.two.portal@example.test');
select is(public.cms_user_remove('zz-cmsdel-one')->'signInShared', 'false'::jsonb, 'cms users: Remove of a CMS-only user says its sign-in is not used elsewhere (CMS-USER-REMOVE)');
select is((select count(*)::int from public.cms_users where id = 'zz-cmsdel-one'), 0, 'cms users: the removed CMS user is deleted, not set Inactive');
select is(public.cms_user_remove('zz-cmsdel-two')->'signInShared', 'true'::jsonb, 'cms users: a sign-in that is also a portal profile is reported shared (kept)');
select is(pg_temp.email_err($$select public.cms_user_remove('nobody')$$), 'P0002:', 'cms users: an unknown CMS user is refused');
select ok(not has_function_privilege('authenticated', 'public.cms_user_remove(text)', 'execute') and has_function_privilege('service_role', 'public.cms_user_remove(text)', 'execute'),
  'cms users: only the service role (cms-admin-users) runs the removal');
select * from finish();
rollback;
