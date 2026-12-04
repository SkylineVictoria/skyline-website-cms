begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- Policy-only test: native Storage's API sets this transaction-local context.
-- RLS remains enabled; real byte/API deletion is covered by native-auth-storage.
set local storage.allow_delete_query = 'true';
select plan(37);
-- UPLOAD-PATHS fixture: an Admin and a unit, for the unit-content bucket (files go only through unit-content-upload).
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('35000000-0000-0000-0000-000000000009', 'storage.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('p2-storage-admin', 'Storage Admin', 'storage.admin@example.test', 'Admin', 'Active', '35000000-0000-0000-0000-000000000009', false, true);
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('course-p2-storage', 'p2-storage-course', 'P2S101', 'Storage Course', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III');
insert into public.cms_course_units(id, course_id, code, name) values ('unit-p2-storage', 'course-p2-storage', 'P2SU1', 'Storage unit');
insert into public.agencies(id,name,code) values('15000000-0000-0000-0000-000000000001','Storage fixture','P2-STORAGE');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into public.portal_profiles(id,auth_user_id,full_name,email) values('25000000-0000-0000-0000-000000000001','35000000-0000-0000-0000-000000000001','Storage agent','storage@example.test');
insert into public.agency_memberships(user_id,agency_id,role) values('25000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000001','agent');
insert into public.enrollment_applications(id,agency_id,assigned_agent_id,status) values
 ('45000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000001','draft'),
 ('45000000-0000-0000-0000-000000000002','15000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000001','draft');
-- fixture only: a submitted application (the submit guards need the full AVETMISS record since 20261126124153; paused for this one row)
set local session_replication_role = replica; update public.enrollment_applications set status='submitted' where id='45000000-0000-0000-0000-000000000002'; set local session_replication_role = origin;
insert into storage.objects(bucket_id,name) values
 ('enrollment-documents','45000000-0000-0000-0000-000000000001/passport.pdf'),
 ('enrollment-documents','45000000-0000-0000-0000-000000000001/consent.pdf');
-- Checked categories (20261112100000): the passport row needs the uploader's validation receipt on its object; a consent form is not read.
select public.record_validated_document_category('enrollment-documents','45000000-0000-0000-0000-000000000001/passport.pdf','Passport');
insert into public.enrollment_application_documents(application_id,category,storage_path,filename) values
 ('45000000-0000-0000-0000-000000000001','Passport','45000000-0000-0000-0000-000000000001/passport.pdf','passport.pdf'),
 ('45000000-0000-0000-0000-000000000001','Consent','45000000-0000-0000-0000-000000000001/consent.pdf','consent.pdf');
set local role authenticated;
set local request.jwt.claim.sub='35000000-0000-0000-0000-000000000001';
select lives_ok($$insert into storage.objects(bucket_id,name) values('enrollment-documents','45000000-0000-0000-0000-000000000001/orphan.pdf')$$,'draft upload object insert preserved');
select throws_ok($$insert into storage.objects(bucket_id,name) values('enrollment-documents','45000000-0000-0000-0000-000000000002/new.pdf')$$,'42501',null,'submitted direct upload denied');
with changed as (update storage.objects set metadata='{"tampered":true}' where name='45000000-0000-0000-0000-000000000001/passport.pdf' returning id)
select is((select count(*)::int from changed),0,'registered object cannot be overwritten directly');
with changed as (delete from storage.objects where name='45000000-0000-0000-0000-000000000001/consent.pdf' returning id)
select is((select count(*)::int from changed),0,'retained consent cannot be deleted directly');
with changed as (delete from storage.objects where name='45000000-0000-0000-0000-000000000001/passport.pdf' returning id)
select is((select count(*)::int from changed),0,'registered object deletion requires coordinated handler');
with changed as (delete from storage.objects where name='45000000-0000-0000-0000-000000000001/orphan.pdf' returning id)
select is((select count(*)::int from changed),1,'failed registration orphan cleanup remains allowed');
-- UPLOAD-PATHS (owner 2026-12-04, "no unchecked path left"): not even an Admin writes to unit-content from the browser; the
-- unit-content-upload function (service role) stores every unit file and outcome evidence after its checks.
set local request.jwt.claim.sub='35000000-0000-0000-0000-000000000009';
select throws_ok($$insert into storage.objects(bucket_id,name) values('unit-content','unit-p2-storage/direct.pdf')$$,'42501',null,'an Admin cannot upload to unit-content directly');
reset role;
set local role service_role;
select lives_ok($$insert into storage.objects(bucket_id,name) values('unit-content','unit-p2-storage/checked.pdf')$$,'the upload function (service role) still stores unit files');
reset role;
-- UPLOAD-REVIEW (owner 2026-12-04): the folder rules on the owner's ZIP (file names and folders as fixtures, no contents), nothing filed
-- without a person, the review's folder / units / "Show to students", move and one-click visibility, and where an identical copy is.
create temp table p2_review_names(o int, path text, ai text, conf text) on commit drop;
insert into p2_review_names values
 (1,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Assessor/CPCCWHS2001_Assessment Benchmarks.pdf','assessor','assessor_only'),
 (2,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Assessor/CPCCWHS2001_Assessment Mapping Matrix.pdf','assessor','assessor_only'),
 (3,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Student/CPCCWHS2001_Assessment Instructions.pdf','assessment','student_safe'),
 (4,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Student/CPCCWHS2001_Direct observation checklist.pdf','assessment','mixed'),
 (5,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Student/CPCCWHS2001_Learner Workbook.pdf','learning','student_safe'),
 (6,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Student/CPCCWHS2001_Self-Assessment Checklist.pdf','assessment','student_safe'),
 (7,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Student/CPCCWHS2001_Student Assessment Pack.pdf','assessment','mixed'),
 (8,'CPCCWHS2001 Apply WHS requirements, policies and procedures in the construction industry/Student/CPCCWHS2001_Training Delivery Presentation.pdf','learning','student_safe');
create temp view p2_review_suggest as select o, public.lms_bulk_suggest(regexp_replace(path,'^.*/',''), path, jsonb_build_object('category',ai,'confidentiality',conf)) s from p2_review_names;
select is((select string_agg(s->>'category', ',' order by o) from p2_review_suggest),
  'assessor,assessor,learning,assessor,learning,self_assessment,assessment,learning',
  'folder rules: benchmarks / mapping / observation -> Assessor Resources, self-assessment -> Self-Assessment, the pack -> Assessments, the rest Learning Materials');
select is((select string_agg(o::text, ',' order by o) from p2_review_suggest where (s->>'check')::boolean), '3',
  'only Assessment Instructions (the AI read an assessment) is marked Check category');
select is((select string_agg(o::text, ',' order by o) from p2_review_suggest where (s->>'studentSafe')::boolean), '3,5,6,8',
  'only Learning Materials / Self-Assessment without assessor content may be shown to students');
-- Fixture: the same unit code in a second course, an AI import of three files (review), and an identical copy of the slides on both units.
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('course-p2-review', 'p2-review-course', 'P2R101', 'Review Course', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III');
insert into public.cms_course_units(id, course_id, code, name) values ('unit-p2-review', 'course-p2-review', 'P2SU1', 'Storage unit');
insert into public.lms_resource_imports(id, tenant_id, created_by, unit_hint) values ('55000000-0000-0000-0000-000000000001', null, '35000000-0000-0000-0000-000000000009', null);
insert into public.lms_resource_import_files(id, import_id, name, source_path, object_path, bytes, extension, state, sha256, result) values
 ('55000000-0000-0000-0000-000000000011','55000000-0000-0000-0000-000000000001','CPCCWHS2001_Learner Workbook.pdf','pack.zip/P2SU1/Student/CPCCWHS2001_Learner Workbook.pdf','55000000-0000-0000-0000-000000000001/11',100,'pdf','review','sha-p2-workbook',
  '{"category":"learning","confidentiality":"student_safe","unitCode":"P2SU1","courseCode":"ZZ999","title":"Learner Workbook","confidence":99}'),
 ('55000000-0000-0000-0000-000000000012','55000000-0000-0000-0000-000000000001','CPCCWHS2001_Student Assessment Pack.pdf','pack.zip/P2SU1/Student/CPCCWHS2001_Student Assessment Pack.pdf','55000000-0000-0000-0000-000000000001/12',100,'pdf','review','sha-p2-pack',
  '{"category":"assessment","confidentiality":"mixed","unitCode":"P2SU1","courseCode":"ZZ999","title":"Student Assessment Pack","confidence":100}'),
 ('55000000-0000-0000-0000-000000000013','55000000-0000-0000-0000-000000000001','CPCCWHS2001_Training Delivery Presentation.pdf','pack.zip/P2SU1/Student/CPCCWHS2001_Training Delivery Presentation.pdf','55000000-0000-0000-0000-000000000001/13',100,'pdf','review','sha-p2-slides',
  '{"category":"learning","confidentiality":"student_safe","unitCode":"P2SU1","courseCode":"ZZ999","title":"Training Delivery Presentation","confidence":98}'),
 ('55000000-0000-0000-0000-000000000014','55000000-0000-0000-0000-000000000001','CPCCWHS2001_Assessment Instructions.pdf','pack.zip/P2SU1/Student/CPCCWHS2001_Assessment Instructions.pdf','55000000-0000-0000-0000-000000000001/14',100,'pdf','review','sha-p2-instructions',
  '{"category":"assessment","confidentiality":"student_safe","unitCode":"P2SU1","title":"Assessment Instructions","confidence":95}'),
 ('55000000-0000-0000-0000-000000000015','55000000-0000-0000-0000-000000000001','CPCCWHS2001_Assessment Benchmarks.pdf','pack.zip/P2SU1/Assessor/CPCCWHS2001_Assessment Benchmarks.pdf','55000000-0000-0000-0000-000000000001/15',100,'pdf','review','sha-p2-benchmarks',
  '{"category":"assessor","confidentiality":"assessor_only","unitCode":"P2SU1","title":"Assessment Benchmarks","confidence":99}'),
 ('55000000-0000-0000-0000-000000000019','55000000-0000-0000-0000-000000000001','older slides.pdf','older slides.pdf','55000000-0000-0000-0000-000000000001/19',100,'pdf','imported','sha-p2-slides',
  '{"category":"learning","confidentiality":"student_safe","unitCode":"P2SU1","title":"Slides","confidence":98}');
insert into public.lms_unit_resources(tenant_id, unit_id, file_id, title, category, audience, security_hold, sha256, published_at) values
 (null, 'unit-p2-storage', '55000000-0000-0000-0000-000000000019', 'Slides', 'learning', 'student_staff', false, 'sha-p2-slides', now()),
 (null, 'unit-p2-review', '55000000-0000-0000-0000-000000000019', 'Slides', 'learning', 'staff', false, 'sha-p2-slides', null);
-- UPLOAD-AUTO-PUBLISH fixture: notes (student safe), a reading guide the AI found mixed, a summary the AI read as a self-assessment (Check category).
insert into public.lms_resource_import_files(id, import_id, name, source_path, object_path, bytes, extension, state, sha256, result) values
 ('55000000-0000-0000-0000-000000000016','55000000-0000-0000-0000-000000000001','Week 1 notes.pdf','Week 1 notes.pdf','55000000-0000-0000-0000-000000000001/16',100,'pdf','review','sha-p2-notes',
  '{"category":"learning","confidentiality":"student_safe","unitCode":"P2SU1","title":"Week 1 notes","confidence":99}'),
 ('55000000-0000-0000-0000-000000000017','55000000-0000-0000-0000-000000000001','Reading guide.pdf','Reading guide.pdf','55000000-0000-0000-0000-000000000001/17',100,'pdf','review','sha-p2-reading',
  '{"category":"learning","confidentiality":"mixed","unitCode":"P2SU1","title":"Reading guide","confidence":90}'),
 ('55000000-0000-0000-0000-000000000018','55000000-0000-0000-0000-000000000001','Topic summary.pdf','Topic summary.pdf','55000000-0000-0000-0000-000000000001/18',100,'pdf','review','sha-p2-summary',
  '{"category":"self_assessment","confidentiality":"student_safe","unitCode":"P2SU1","title":"Topic summary","confidence":90}');
select is((select string_agg(f.name || '=' || (s->>'assessorOnly') || '/' || (s->>'mixed'), ',' order by f.id) from public.lms_resource_import_files f,
    lateral public.lms_bulk_suggest(f.name, f.source_path, f.result) s where f.id between '55000000-0000-0000-0000-000000000015' and '55000000-0000-0000-0000-000000000017'),
  'CPCCWHS2001_Assessment Benchmarks.pdf=true/false,Week 1 notes.pdf=false/false,Reading guide.pdf=false/true',
  'the rules say which files hold assessor-only content and which may hold assessor content (mixed)');
select is((select string_agg(t, ',') from unnest(public.lms_bulk_targets('55000000-0000-0000-0000-000000000011')) t), 'unit-p2-review,unit-p2-storage',
  'a file naming a course that is not offered goes, by default, to its unit in every course that has it');
select is(public.lms_bulk_autofile('55000000-0000-0000-0000-000000000011') || ':' || (select state from public.lms_resource_import_files where id = '55000000-0000-0000-0000-000000000011')
  || ':' || (select count(*) from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000011'), '0:review:0',
  'nothing is filed without a person: a confident reading waits in the review table');
select is(public.lms_bulk_autofile('55000000-0000-0000-0000-000000000013'), 0, 'an identical file is not filed again');
select is((select state || ': ' || failure from public.lms_resource_import_files where id = '55000000-0000-0000-0000-000000000013'),
  'excluded: Already on P2SU1 in P2R101 (Learning Materials, hidden from students); P2SU1 in P2S101 (Learning Materials, visible to students) (identical file).',
  'the skip says where the existing copies are (unit, course, folder, visibility)');
set local role authenticated;
set local request.jwt.claim.sub='35000000-0000-0000-0000-000000000009';
select matches(public.lms_bulk_admin('approve', '{"job":"55000000-0000-0000-0000-000000000001","items":[{"id":"55000000-0000-0000-0000-000000000012","category":"assessment","units":["unit-p2-storage"],"visible":true}]}')->0->>'error',
  'cannot be shown to students', 'an assessment is never shown to students');
select is(public.lms_bulk_admin('approve', '{"job":"55000000-0000-0000-0000-000000000001","items":[
  {"id":"55000000-0000-0000-0000-000000000011","category":"learning","units":["unit-p2-storage"],"visible":true},
  {"id":"55000000-0000-0000-0000-000000000012","category":"assessment","units":["unit-p2-storage","unit-p2-review"],"visible":false}]}'),
  '[{"id": "55000000-0000-0000-0000-000000000011", "ok": true, "filed": 1}, {"id": "55000000-0000-0000-0000-000000000012", "ok": true, "filed": 2}]'::jsonb,
  'Confirm files each file into the folder and the units the reviewer kept');
select is(public.lms_bulk_admin('approve', '{"job":"55000000-0000-0000-0000-000000000001","items":[{"id":"55000000-0000-0000-0000-000000000014","category":"learning","units":["unit-p2-storage"],"visible":true}]}')->0->>'filed',
  '1', 'the reviewer decides the folder: Assessment Instructions (read as an assessment, no assessor content) go to Learning Materials, shown to students');
select is(public.lms_bulk_admin('approve', '{"job":"55000000-0000-0000-0000-000000000001","items":[{"id":"55000000-0000-0000-0000-000000000015","category":"learning","units":["unit-p2-storage"],"visible":false}]}')->0->>'error',
  'This file was read as assessor-only content and stays in Assessor Resources.', 'a file read as assessor-only content never leaves Assessor Resources');
select throws_ok($$select public.lms_bulk_admin('visibility', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000012' and unit_id = 'unit-p2-storage'), 'visible', true))$$,
  'P0001', 'Assessments and assessor resources are never shown to students.', 'one click never shows an assessment to students');
select lives_ok($$select public.lms_bulk_admin('move', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000012' and unit_id = 'unit-p2-review'), 'category', 'assessor'))$$,
  'a filed file moves to another folder');
select lives_ok($$select public.lms_bulk_admin('visibility', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000011'), 'visible', false))$$,
  'one click hides a file from students');
-- UPLOAD-AUTO-PUBLISH: a saved file is live at once; without a tick students see Learning Materials unless mixed or Check category.
select is((select string_agg((e->>'ok') || ':' || (e->>'filed'), ',') from jsonb_array_elements(public.lms_bulk_admin('approve', '{"job":"55000000-0000-0000-0000-000000000001","items":[
  {"id":"55000000-0000-0000-0000-000000000015","category":"assessor","units":["unit-p2-storage"]},
  {"id":"55000000-0000-0000-0000-000000000016","category":"learning","units":["unit-p2-storage"]},
  {"id":"55000000-0000-0000-0000-000000000017","category":"learning","units":["unit-p2-storage"]},
  {"id":"55000000-0000-0000-0000-000000000018","category":"learning","units":["unit-p2-storage"]}]}')) e), 'true:1,true:1,true:1,true:1',
  'files approved without a tick are filed');
select lives_ok($$select public.lms_bulk_admin('visibility', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000017'), 'visible', true))$$,
  'a person confirms a mixed file with Show to students');
select throws_ok($$select public.lms_bulk_admin('move', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000015'), 'category', 'learning'))$$,
  'P0001', 'This file was read as assessor-only content and stays in Assessor Resources.', 'an assessor-only file never moves to Learning Materials');
select throws_ok($$select public.lms_bulk_admin('move', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000015'), 'category', 'self_assessment'))$$,
  'P0001', 'This file was read as assessor-only content and stays in Assessor Resources.', 'an assessor-only file never moves to Self-Assessment');
select throws_ok($$select public.lms_bulk_admin('visibility', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000015'), 'visible', true))$$,
  'P0001', 'Assessments and assessor resources are never shown to students.', 'an assessor-only file is never shown to students');
select throws_ok($$select public.lms_bulk_admin('publish', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000016')))$$,
  'P0001', 'Files are live as soon as they are saved. Use Show to students or Hide from students instead.', 'Publish is gone');
select throws_ok($$select public.lms_bulk_admin('unpublish', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000016')))$$,
  'P0001', 'Files are live as soon as they are saved. Use Show to students or Hide from students instead.', 'Unpublish is gone');
reset role;
select is((select string_agg(right(file_id::text, 2) || ':' || category || ':' || audience || ':' || (published_at is not null)::text, ',' order by file_id) from public.lms_unit_resources
    where unit_id = 'unit-p2-storage' and file_id between '55000000-0000-0000-0000-000000000015' and '55000000-0000-0000-0000-000000000018'),
  '15:assessor:assessor:true,16:learning:student_staff:true,17:learning:student_staff:true,18:learning:staff:true',
  'live at once: assessor-only for assessors, notes for students, the mixed guide once confirmed, the Check category summary hidden from students');
select throws_ok($$update public.lms_unit_resources set audience = 'student_staff' where file_id = '55000000-0000-0000-0000-000000000012' and unit_id = 'unit-p2-storage'$$,
  '23514', null, 'an assessment is never for students, whoever writes it');
select throws_ok($$insert into public.unit_contents(unit_id, kind, title, body, visible_to_students) values ('unit-p2-storage', 'text', 'Assessments: Quiz', 'x', true)$$,
  '23514', 'Assessments are never shown to students.', 'a plain Assessments file is never shown to students');
insert into public.unit_contents(id, unit_id, kind, title, body, visible_to_students) values ('55000000-0000-0000-0000-0000000000c1', 'unit-p2-storage', 'text', 'Reading list', 'x', true);
update public.unit_contents set visible_to_students = false where id = '55000000-0000-0000-0000-0000000000c1';
select is((select string_agg(action || ':' || actor || ':' || (after->>'visible_to_students'), ',') from public.lms_audit_log where entity = 'unit_contents' and entity_id = '55000000-0000-0000-0000-0000000000c1'),
  'hide:35000000-0000-0000-0000-000000000009:false', 'Hide from students on a plain unit file is logged with who did it');
select is((select string_agg(unit_id || ':' || category || ':' || audience || ':' || (published_at is not null)::text, ',' order by unit_id, file_id) from public.lms_unit_resources where file_id in ('55000000-0000-0000-0000-000000000011','55000000-0000-0000-0000-000000000012')),
  'unit-p2-review:assessor:assessor:true,unit-p2-storage:learning:staff:true,unit-p2-storage:assessment:staff:true',
  'all live: the workbook only on the kept unit (shown, then hidden: staff); the pack for staff and trainers only, moved to Assessor Resources in one course');
select is((select string_agg(action || coalesce(':' || (detail->>'from') || '>' || (detail->>'to'), ''), ',' order by action, detail->>'to') from public.lms_resource_audit where file_id in ('55000000-0000-0000-0000-000000000011','55000000-0000-0000-0000-000000000012') and actor is not null),
  'approve,approve,approve,hide,move:assessment>assessor', 'every review, move and visibility change is logged with who did it');
select is((select (r->>'check')::boolean from jsonb_array_elements(public.lms_bulk_resources('unit-p2-review')) r where r->>'title' = 'Slides'), false,
  'a filed resource is not marked Check category when the rules agree with its folder');
select * from finish();
rollback;
