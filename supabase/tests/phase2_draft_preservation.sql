begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
select plan(13);
insert into agencies(id,name,code) values('16000000-0000-0000-0000-000000000001','Draft preservation','DRAFT-PRESERVE');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into portal_profiles(id,auth_user_id,email) values('26000000-0000-0000-0000-000000000001','36000000-0000-0000-0000-000000000001','draft-preserve@example.test');
insert into agency_memberships(user_id,agency_id) values('26000000-0000-0000-0000-000000000001','16000000-0000-0000-0000-000000000001');
insert into enrollment_applications(id,agency_id,assigned_agent_id,data) values('46000000-0000-0000-0000-000000000001','16000000-0000-0000-0000-000000000001','26000000-0000-0000-0000-000000000001','{"wizard":{"confirmed":["first_name"]},"provenance":{"first_name":"Reviewed passport"}}');
-- 20261123170457: browsers save drafts through portal_save_draft_v2 (draft lock + expected version); the old command is owner-only
-- APP-COURSE-CHECK (20261217200000): a course for the draft (the application has no organisation, as on hosted)
insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('zz-draft-course', 'zz-draft-course-slug', 'DPC01', 'ZZ Draft course', 'Published', '0803', '511111', 'Certificate III');
create function pg_temp.dv(p_id uuid) returns bigint language sql stable security definer as $$ select draft_version from public.enrollment_applications where id = p_id $$;
select has_function('public','portal_save_draft_v2',array['uuid','bigint','jsonb'],'atomic draft command exists');
select is(has_function_privilege('authenticated','public.portal_save_application_draft(uuid,jsonb,text,text,text,integer)','execute'),false,'the old draft command is closed to browsers');
set local role authenticated;
set local request.jwt.claim.sub='36000000-0000-0000-0000-000000000001';
select lives_ok($$select portal_save_draft_v2('46000000-0000-0000-0000-000000000001',pg_temp.dv('46000000-0000-0000-0000-000000000001'),'{"values":{"first_name":"Reviewed"}}')$$,'own draft saves');
reset role; -- the checks read the tables as the owner (no browser table grant)
select is((select data->'wizard'->'confirmed' from enrollment_applications where id='46000000-0000-0000-0000-000000000001'),'["first_name"]'::jsonb,'confirmed wizard metadata preserved');
select is((select s.details->>'first_name' from enrollment_applications a join enrollment_students s on s.id = a.student_id where a.id='46000000-0000-0000-0000-000000000001'),'Reviewed','edited form value saved (on the student record since 20261104120000)');
set local role authenticated;
set local request.jwt.claim.sub='36000000-0000-0000-0000-000000000001';
select throws_ok($$select portal_save_draft_v2('46000000-0000-0000-0000-000000000001',pg_temp.dv('46000000-0000-0000-0000-000000000001'),'{"provenance":{}}')$$,'22023',null,'draft command cannot replace review metadata');
select lives_ok($$select portal_save_draft_v2('46000000-0000-0000-0000-000000000001',pg_temp.dv('46000000-0000-0000-0000-000000000001'),'{"courses":[{"courseId":"zz-draft-course","code":"DPC01","title":"ZZ Draft course","variant":""}]}')$$,'APP-COURSE-CHECK an existing course id saves (application without an organisation)');
select throws_ok($$select portal_save_draft_v2('46000000-0000-0000-0000-000000000001',pg_temp.dv('46000000-0000-0000-0000-000000000001'),'{"courses":[{"courseId":"zz-draft-course-slug","code":"DPC01","title":"ZZ Draft course","variant":""}]}')$$,'23503','This course no longer exists. Choose another course.','APP-COURSE-CHECK a slug (or any value that is not a course id) is refused with a plain message');
set local request.jwt.claim.sub='36000000-0000-0000-0000-000000000002';
select throws_ok($$select portal_save_draft_v2('46000000-0000-0000-0000-000000000001',pg_temp.dv('46000000-0000-0000-0000-000000000001'),'{}')$$,'42501',null,'foreign actor denied');
reset role;
select set_config('portal.draft_command', '46000000-0000-0000-0000-000000000001', true);
select throws_ok($$insert into enrollment_application_courses(application_id, course_id, course_code, course_title) values ('46000000-0000-0000-0000-000000000001', 'zz-no-such-course', 'X', 'X')$$,'23503','This course no longer exists. Choose another course.','APP-COURSE-CHECK every writer is checked, not only the draft command');
-- a row stored before the check (kept as it is): it can still be changed without touching its course
alter table enrollment_application_courses disable trigger portal_course_exists;
insert into enrollment_application_courses(application_id, course_id, course_code, course_title) values ('46000000-0000-0000-0000-000000000001', 'zz-old-slug', 'OLD', 'Old');
alter table enrollment_application_courses enable trigger portal_course_exists;
select lives_ok($$update enrollment_application_courses set course_title = 'Old kept' where application_id = '46000000-0000-0000-0000-000000000001' and course_id = 'zz-old-slug'$$,'APP-COURSE-CHECK a row saved before the check is not re-checked');
-- fixture only: a submitted application (the submit guards need the full AVETMISS record since 20261126124153; paused for this one row)
set local session_replication_role = replica; update enrollment_applications set status='submitted' where id='46000000-0000-0000-0000-000000000001'; set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub='36000000-0000-0000-0000-000000000001';
select throws_ok($$select portal_save_draft_v2('46000000-0000-0000-0000-000000000001',pg_temp.dv('46000000-0000-0000-0000-000000000001'),'{}')$$,'42501',null,'submitted draft save denied');
select throws_ok($$select portal_save_draft_v2('46000000-0000-0000-0000-000000000099',0,'{}')$$,'42501',null,'missing application denied');
select * from finish();
rollback;
