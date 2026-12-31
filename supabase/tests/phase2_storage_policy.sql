begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- Policy-only test: native Storage's API sets this transaction-local context.
-- RLS remains enabled; real byte/API deletion is covered by native-auth-storage.
set local storage.allow_delete_query = 'true';
select plan(553);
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
 (1,'CPCCWHS2001_CPC30620.zip/Assessor/CPCCWHS2001_Assessment Benchmarks.pdf','assessor','assessor_only'),
 (2,'CPCCWHS2001_CPC30620.zip/Assessor/CPCCWHS2001_Assessment Mapping Matrix.pdf','assessor','assessor_only'),
 (3,'CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Assessment Instructions.pdf','assessment','student_safe'),
 (4,'CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Direct observation checklist.pdf','assessment','mixed'),
 (5,'CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Learner Workbook.pdf','learning','student_safe'),
 (6,'CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Self-Assessment Checklist.pdf','assessment','student_safe'),
 (7,'CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Student Assessment Pack.pdf','assessment','mixed'),
 (8,'CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Training Delivery Presentation.pdf','learning','student_safe'),
 -- ZIP-FOLDER-RULES safety net: a file in Student/ that the AI reads as fully assessor-only (model answers)
 (9,'CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Model Answers.pdf','assessor','assessor_only');
create temp view p2_review_suggest as select o, public.lms_bulk_suggest(regexp_replace(path,'^.*/',''), path, jsonb_build_object('category',ai,'confidentiality',conf)) s from p2_review_names;
-- ZIP-FOLDER-RULES (owner 2026-12-04): the folder beats the AI's reading and the file-name rules.
select is((select string_agg(s->>'category', ',' order by o) from p2_review_suggest where o <= 8),
  'assessor,assessor,learning,learning,learning,self_assessment,assessment,learning',
  'folder rules: Assessor/ -> Assessor Resources; in Student/ only the assessment pack -> Assessments, self-assessment -> Self-Assessment, the rest (Learner Workbook, slides, instructions, direct observation checklist) Learning Materials');
select is((select coalesce(string_agg(o::text, ',' order by o), 'none') from p2_review_suggest where o <= 8 and (s->>'check')::boolean), 'none',
  'no file of the owner''s ZIP is marked Check category: the folder decides');
select is((select string_agg(o::text, ',' order by o) from p2_review_suggest where (s->>'studentSafe')::boolean), '3,4,5,6,8',
  'the Student folder''s Learning Materials / Self-Assessment may be shown to students; Assessor/ files, the pack and assessor-only content never');
select is((select string_agg(distinct s->>'reason', ' | ') from p2_review_suggest where o <= 8), 'From folder Assessor/. | From folder Student/.',
  'the review table shows the folder as the reason');
select is((select coalesce(string_agg(o::text, ',' order by o), 'none') from p2_review_suggest where (s->>'mixed')::boolean), 'none',
  'a Student folder''s file is not "mixed": the AI''s mixed reading does not hide it');
select is((select (s->>'category') || ':' || (s->>'check') || ':' || (s->>'studentSafe') || ':' || (s->>'reason') from p2_review_suggest where o = 9),
  'learning:true:false:From folder Student/. Check category: the AI read assessor-only content (for example model answers); it stays hidden from students.',
  'safety net: an assessor-only reading in Student/ keeps the folder''s category, marked Check category and never for students');
select is((select string_agg(public.lms_bulk_suggest(regexp_replace(x,'^.*/',''), x, null)->>'category', ',' order by i) from unnest(array[
    'CPCCWHS2001_Direct observation checklist.pdf', 'a.zip/Learners/Unit Student Workbook.pdf', 'a.zip/Marking/Week 1 notes.pdf',
    'a.zip/Student/Assessor/Guide.pdf', 'a.zip/Trainer/Self-Assessment.pdf']) with ordinality u(x, i)),
  'assessor,assessment,assessor,assessor,assessor',
  'without a folder the earlier rules apply (the name says observation); Learner(s)/ is a student folder, Marking/ and Trainer/ assessor folders, and the nearest folder decides');
select is((select string_agg(e->>'category', ',' order by o) from jsonb_array_elements(public.lms_bulk_suggest_names(array(select regexp_replace(path, '^[^/]*\.zip/', '') from p2_review_names where o <= 8 order by o))) with ordinality z(e, o)),
  'assessor,assessor,learning,learning,learning,self_assessment,assessment,learning',
  'the plain uploader and Upload ZIP package (entry paths Assessor/... and Student/..., no AI reading) follow the same folder rules');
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
  '{"category":"self_assessment","confidentiality":"student_safe","unitCode":"P2SU1","title":"Topic summary","confidence":90}'),
 ('55000000-0000-0000-0000-000000000020','55000000-0000-0000-0000-000000000001','CPCCWHS2001_Model Answers.pdf','CPCCWHS2001_CPC30620.zip/Student/CPCCWHS2001_Model Answers.pdf','55000000-0000-0000-0000-000000000001/20',100,'pdf','review','sha-p2-answers',
  '{"category":"assessor","confidentiality":"assessor_only","unitCode":"P2SU1","title":"Model Answers","confidence":95}'),
 ('55000000-0000-0000-0000-000000000021','55000000-0000-0000-0000-000000000001','CPCCWHS2001_Direct observation checklist.pdf','CPCCWHS2001_Direct observation checklist.pdf','55000000-0000-0000-0000-000000000001/21',100,'pdf','review','sha-p2-observation',
  '{"category":"assessment","confidentiality":"mixed","unitCode":"P2SU1","title":"Direct observation checklist","confidence":90}'),
 ('55000000-0000-0000-0000-000000000022','55000000-0000-0000-0000-000000000001','Held observation.pdf','Held observation.pdf','55000000-0000-0000-0000-000000000001/22',100,'pdf','imported','sha-p2-held-obs',
  '{"category":"assessment","confidentiality":"mixed","unitCode":"P2SU1","title":"Held observation","confidence":90}'),
 ('55000000-0000-0000-0000-000000000023','55000000-0000-0000-0000-000000000001','Held pack.pdf','Held pack.pdf','55000000-0000-0000-0000-000000000001/23',100,'pdf','imported','sha-p2-held-pack',
  '{"category":"assessment","confidentiality":"mixed","unitCode":"P2SU1","title":"Held pack","confidence":90}');
-- CONFIRM-CATEGORY fixture: files held by the earlier rules (moved out of Assessor Resources / a mixed pack), not read as assessor-only.
insert into public.lms_unit_resources(tenant_id, unit_id, file_id, title, category, audience, security_hold, sha256, published_at) values
 (null, 'unit-p2-storage', '55000000-0000-0000-0000-000000000022', 'Held observation', 'learning', 'assessor', true, 'sha-p2-held-obs', now()),
 (null, 'unit-p2-storage', '55000000-0000-0000-0000-000000000023', 'Held pack', 'assessment', 'assessor', true, 'sha-p2-held-pack', now());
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
-- ZIP-FOLDER-RULES safety net: model answers in Student/ are saved in Learning Materials but held for assessors, marked Check category.
select is(public.lms_bulk_admin('approve', '{"job":"55000000-0000-0000-0000-000000000001","items":[{"id":"55000000-0000-0000-0000-000000000020","category":"learning","units":["unit-p2-storage"]}]}')->0->>'filed',
  '1', 'a Student folder file read as assessor-only is saved in the folder''s category');
select is((select category || ':' || audience || ':' || security_hold::text from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000020'),
  'learning:assessor:true', 'it is saved hidden (assessors only, held), never shown to students automatically');
select is((select (r->>'check')::boolean from jsonb_array_elements(public.lms_bulk_resources('unit-p2-storage')) r where r->>'name' = 'CPCCWHS2001_Model Answers.pdf'), true,
  'it is marked Check category in the unit''s list');
select throws_ok($$select public.lms_bulk_admin('visibility', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000020'), 'visible', true))$$,
  'P0001', 'This file has assessor-only content and stays hidden from students.', 'one click does not show it to students');
-- ZIP-FOLDER-RULES move: the direct observation checklist filed in Assessor Resources (earlier name rule) moves to Learning Materials and is shown.
select lives_ok($$select public.lms_bulk_admin('approve', '{"job":"55000000-0000-0000-0000-000000000001","items":[{"id":"55000000-0000-0000-0000-000000000021","category":"assessor","units":["unit-p2-storage"]}]}');
  select public.lms_bulk_admin('move', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000021'), 'category', 'learning'))$$,
  'a file in Assessor Resources that was not read as assessor-only moves to Learning Materials');
select is((select category || ':' || audience || ':' || security_hold::text from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000021'),
  'learning:staff:false', 'leaving Assessor Resources clears the hold; the file stays hidden from students until a person shows it');
select lives_ok($$select public.lms_bulk_admin('visibility', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000021'), 'visible', true))$$,
  'Show to students works on the moved file');
-- CONFIRM-CATEGORY (owner 2026-12-04): one click clears the hold / Check category; student-facing categories are shown to students.
select is((select (r->>'check')::boolean || ':' || (r->>'assessor_only') from jsonb_array_elements(public.lms_bulk_resources('unit-p2-storage')) r where r->>'name' = 'Held observation.pdf'), 'true:false',
  'a held file in Learning Materials is marked Check category and may be confirmed');
select lives_ok($$select public.lms_bulk_admin('confirm', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000022')))$$,
  'Confirm category on the held file');
select is((select category || ':' || audience || ':' || security_hold::text from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000022'),
  'learning:student_staff:false', 'the hold is cleared and the Learning Materials file is shown to students');
select is((select (r->>'check')::boolean from jsonb_array_elements(public.lms_bulk_resources('unit-p2-storage')) r where r->>'name' = 'Held observation.pdf'), false,
  'it is no longer marked Check category');
select lives_ok($$select public.lms_bulk_admin('confirm', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000023')))$$,
  'Confirm category on a held assessment');
select is((select category || ':' || audience || ':' || security_hold::text from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000023'),
  'assessment:staff:false', 'a confirmed assessment is for staff and trainers, never students');
select throws_ok($$select public.lms_bulk_admin('confirm', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000020')))$$,
  'P0001', 'Confirm category is not offered for Assessor Resources or files with assessor-only content.', 'never for a file read as assessor-only content');
select throws_ok($$select public.lms_bulk_admin('confirm', jsonb_build_object('id', (select id from public.lms_unit_resources where file_id = '55000000-0000-0000-0000-000000000015' and unit_id = 'unit-p2-storage')))$$,
  'P0001', 'Confirm category is not offered for Assessor Resources or files with assessor-only content.', 'never for Assessor Resources');
reset role;
select is((select r.audience || ':' || (select string_agg(a.action || coalesce(':' || (a.detail->>'from') || '>' || (a.detail->>'to'), ''), ',' order by a.id) from public.lms_resource_audit a where a.file_id = r.file_id)
    from public.lms_unit_resources r where r.file_id = '55000000-0000-0000-0000-000000000021'),
  'student_staff:approve,move:assessor>learning,show', 'shown to students; the approve, the move and the show are logged');
select is((select string_agg(a.action || ':' || (a.actor = '35000000-0000-0000-0000-000000000009') || ':' || (a.detail->>'audienceFrom') || '>' || (a.detail->>'audienceTo') || ':' || (a.detail->>'holdFrom'), ',' order by a.file_id)
    from public.lms_resource_audit a where a.file_id in ('55000000-0000-0000-0000-000000000022','55000000-0000-0000-0000-000000000023')),
  'confirm:true:assessor>student_staff:true,confirm:true:assessor>staff:true', 'Confirm category is logged with who did it, the audience change and the cleared hold');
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
reset role;
-- STORAGE-DELETE-HOTFIX (owner 2026-12-09): 20261209364000 made every signed-in delete fail ("permission denied for table sign_requests"):
-- its signing-documents policy read hr.sign_requests, which signed-in users cannot read. No storage policy may read such a table.
select is((select count(*)::int from pg_policy p join pg_depend d on d.classid = 'pg_policy'::regclass and d.objid = p.oid and d.refclassid = 'pg_class'::regclass
    where p.polrelid = 'storage.objects'::regclass and d.refobjid <> 'storage.objects'::regclass
      and (p.polroles @> array[0::oid] or p.polroles @> array['authenticated'::regrole::oid])
      and not has_table_privilege('authenticated', d.refobjid, 'select')), 0, 'no storage policy reads a table signed-in users cannot read');
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('35000000-0000-0000-0000-0000000000a1', 'storage.student@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('25000000-0000-0000-0000-0000000000a1', '35000000-0000-0000-0000-0000000000a1', 'Storage student', 'storage.student@example.test');
insert into public.enrollment_students(id, agency_id, full_name, email) values ('55000000-0000-0000-0000-0000000000a1', '15000000-0000-0000-0000-000000000001', 'Storage Student', 'storage.student@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('25000000-0000-0000-0000-0000000000a1', '15000000-0000-0000-0000-000000000001', 'student', '55000000-0000-0000-0000-0000000000a1');
insert into public.enrollment_applications(id, agency_id, student_id, status) values ('45000000-0000-0000-0000-0000000000a1', '15000000-0000-0000-0000-000000000001', '55000000-0000-0000-0000-0000000000a1', 'draft');
insert into storage.objects(bucket_id, name) values ('enrollment-documents', '45000000-0000-0000-0000-0000000000a1/my-upload.pdf'),
 ('signing-documents', '65000000-0000-0000-0000-0000000000a1/original.pdf'), ('signing-documents', '65000000-0000-0000-0000-0000000000a2/original.pdf');
set local session_replication_role = replica;
insert into hr.sign_requests(id, title, recipient_name, recipient_email, original_path, original_hash, created_by, reference)
 values ('65000000-0000-0000-0000-0000000000a2', 'Storage fixture', 'Storage Person', 'storage.person@example.test', '65000000-0000-0000-0000-0000000000a2/original.pdf', repeat('a', 64), '35000000-0000-0000-0000-000000000009', 'STORAGE-FIXTURE');
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub='35000000-0000-0000-0000-0000000000a1';
with changed as (delete from storage.objects where bucket_id = 'enrollment-documents' and name = '45000000-0000-0000-0000-0000000000a1/my-upload.pdf' returning id)
select is((select count(*)::int from changed), 1, 'a student deletes their own upload on their draft application');
select is(public.signing_document_admin_orphan('65000000-0000-0000-0000-0000000000a1/original.pdf'), false, 'the signing helper answers false for a non-admin (it reveals nothing)');
with changed as (delete from storage.objects where bucket_id = 'signing-documents' returning id)
select is((select count(*)::int from changed), 0, 'a student cannot delete signing documents');
set local request.jwt.claim.sub='35000000-0000-0000-0000-000000000009';
with changed as (delete from storage.objects where bucket_id = 'signing-documents' and name = '65000000-0000-0000-0000-0000000000a1/original.pdf' returning id)
select is((select count(*)::int from changed), 1, 'a staff Admin deletes their own signing upload no sign request uses');
with changed as (delete from storage.objects where bucket_id = 'signing-documents' and name = '65000000-0000-0000-0000-0000000000a2/original.pdf' returning id)
select is((select count(*)::int from changed), 0, 'a signing file a sign request uses cannot be deleted');
set local request.jwt.claim.sub='35000000-0000-0000-0000-000000000001';
select lives_ok($$delete from storage.objects where bucket_id = 'signing-documents'$$, 'an agent delete on another bucket no longer fails on hr.sign_requests');
reset role;
select is(has_function_privilege('anon', 'public.signing_document_admin_orphan(text)', 'execute'), false, 'anon cannot call the signing helper');
-- CERT-STORAGE-READ (owner 2026-12-22): "Add a test that fails if a storage rule reads a table signed-in users cannot read."
reset role;
select is((select coalesce(array_agg(distinct p.polrelid::regclass::text || ' :: ' || p.polname || ' reads ' || d.refobjid::regclass::text), '{}')
  from pg_policy p
  join pg_depend d on d.classid = 'pg_policy'::regclass and d.objid = p.oid and d.refclassid = 'pg_class'::regclass and d.refobjid <> p.polrelid
  join pg_class c on c.oid = d.refobjid and c.relkind in ('r', 'v', 'm', 'p', 'f')
  where (0 = any(p.polroles) or 'authenticated'::regrole = any(p.polroles)) and not has_any_column_privilege('authenticated', d.refobjid, 'select')),
  '{}'::text[], 'CERT-STORAGE-READ: no storage or table access rule reads a table signed-in users cannot read');
-- two students with portal logins, a certificate each, and its stored copy
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('35000000-0000-0000-0000-0000000000c1', 'storage.cert1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('35000000-0000-0000-0000-0000000000c2', 'storage.cert2@example.test', now(), '{}', 'authenticated', 'authenticated');
set local session_replication_role = replica;
insert into public.enrollment_students(id, agency_id, full_name, email, status) values
 ('55000000-0000-0000-0000-0000000000c1', '15000000-0000-0000-0000-000000000001', 'Zz Cert One', 'storage.cert1@example.test', 'Active'),
 ('55000000-0000-0000-0000-0000000000c2', '15000000-0000-0000-0000-000000000001', 'Zz Cert Two', 'storage.cert2@example.test', 'Active');
insert into public.portal_profiles(id, auth_user_id, full_name, email, status) values
 ('25000000-0000-0000-0000-0000000000c1', '35000000-0000-0000-0000-0000000000c1', 'Zz Cert One', 'storage.cert1@example.test', 'Active'),
 ('25000000-0000-0000-0000-0000000000c2', '35000000-0000-0000-0000-0000000000c2', 'Zz Cert Two', 'storage.cert2@example.test', 'Active');
insert into public.agency_memberships(user_id, agency_id, role, student_id, status) values
 ('25000000-0000-0000-0000-0000000000c1', '15000000-0000-0000-0000-000000000001', 'student', '55000000-0000-0000-0000-0000000000c1', 'Active'),
 ('25000000-0000-0000-0000-0000000000c2', '15000000-0000-0000-0000-000000000001', 'student', '55000000-0000-0000-0000-0000000000c2', 'Active');
insert into public.course_completions(id, enrolment_id, student_id, course_id, kind, certificate_no, student_name) values
 ('65000000-0000-0000-0000-0000000000c1', gen_random_uuid(), '55000000-0000-0000-0000-0000000000c1', 'course-p2-storage', 'certificate', 'ZZ-STORAGE-1', 'Zz Cert One'),
 ('65000000-0000-0000-0000-0000000000c2', gen_random_uuid(), '55000000-0000-0000-0000-0000000000c2', 'course-p2-storage', 'certificate', 'ZZ-STORAGE-2', 'Zz Cert Two');
insert into public.course_completion_files(completion_id, sha256, path, bytes) values
 ('65000000-0000-0000-0000-0000000000c1', repeat('a', 64), '65000000-0000-0000-0000-0000000000c1/' || repeat('a', 64) || '.pdf', 8),
 ('65000000-0000-0000-0000-0000000000c2', repeat('b', 64), '65000000-0000-0000-0000-0000000000c2/' || repeat('b', 64) || '.pdf', 8);
insert into storage.objects(bucket_id, name) values
 ('certificates', '65000000-0000-0000-0000-0000000000c1/' || repeat('a', 64) || '.pdf'),
 ('certificates', '65000000-0000-0000-0000-0000000000c2/' || repeat('b', 64) || '.pdf');
set local session_replication_role = origin; select pg_temp.rto_files();
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is((select array_agg(split_part(name, '/', 1) order by name) from storage.objects where bucket_id = 'certificates'), array['65000000-0000-0000-0000-0000000000c1'],
  'CERT-STORAGE-READ: a student opens their own certificate copy and not another student''s');
select is((select array_agg(completion_id::text) from public.course_completion_files), array['65000000-0000-0000-0000-0000000000c1'],
  'CERT-STORAGE-READ: a student sees only their own certificate copy record');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select is((select count(*)::int from storage.objects where bucket_id = 'certificates'), 0, 'CERT-STORAGE-READ: an agent cannot open students'' certificate copies');
select lives_ok($$ select count(*) from storage.objects where bucket_id = 'enrollment-documents' $$, 'CERT-STORAGE-READ: a signed-in agent can read storage again');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select count(*)::int from storage.objects where bucket_id = 'certificates' and name like '65000000-0000-0000-0000-0000000000c_/%'), 2, 'CERT-STORAGE-READ: staff open every certificate copy');
reset role;
-- CERT-SHARE (owner 2026-12-22): a student shares only their own certificates; the PIN, expiry and Stop hold; staff see links without the link itself.
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
create temp table cert_share_t on commit drop as select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 30, '123456', 'employer@example.test', 'Zz Employer') j;
select is((select j->>'state' || ' ' || (j->>'hasPin') || ' ' || jsonb_array_length(j->'documents') from cert_share_t), 'active true 1', 'CERT-SHARE: a student makes a link with a PIN');
select ok((select j->>'link' ~ '/shared#t=[A-Za-z0-9_-]{43}$' from cert_share_t), 'CERT-SHARE: the link carries a private 43-character token after #');
select ok((select not (j ? 'pinHash') and j::text not like '%123456%' from cert_share_t), 'CERT-SHARE: the PIN is never given back');
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c2']::uuid[], 30) $$, '42501', null, 'CERT-SHARE: another student''s certificate cannot be shared');
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1','65000000-0000-0000-0000-0000000000c2']::uuid[], 30) $$, '42501', null, 'CERT-SHARE: nor together with an own one');
select throws_ok($$ select public.certificate_share_create('{}'::uuid[], 30) $$, '23514', null, 'CERT-SHARE: at least one document');
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 91) $$, '23514', null, 'CERT-SHARE: no longer than the setting (90 days)');
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 30, '1234') $$, '23514', null, 'CERT-SHARE: a PIN is 6 numbers');
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 30, null, 'not-an-email') $$, '23514', null, 'CERT-SHARE: the email is checked');
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 30, null, 'a@example.test', 'see http://evil.test') $$, '23514', null, 'CERT-SHARE: no web address in the name');
select throws_ok($$ select * from public.certificate_shares $$, '42501', null, 'CERT-SHARE: the table itself is closed');
select throws_ok($$ select public.certificate_share_open('x') $$, '42501', null, 'CERT-SHARE: a signed-in user cannot open links in the database');
select throws_ok($$ select public.certificate_share_staff_list() $$, '42501', null, 'CERT-SHARE: a student cannot list everyone''s links');
select throws_ok($$ select public.certificate_issued_list() $$, '42501', null, 'CERT-SHARE: a student cannot list issued certificates');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c2';
select is(jsonb_array_length(public.certificate_share_mine()->'shares'), 0, 'CERT-SHARE: another student does not see the link');
select throws_ok(format($$ select public.certificate_share_stop(%L) $$, (select j->>'id' from cert_share_t)), '42501', null, 'CERT-SHARE: another student cannot stop it');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select throws_ok($$ select public.certificate_share_mine() $$, '42501', null, 'CERT-SHARE: an agent has no certificates to share');
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 30) $$, '42501', null, 'CERT-SHARE: an agent cannot share a student''s certificate');
reset role;
select is((select d.recipient_email || ' ' || d.event from public.notification_deliveries d join public.certificate_shares s on s.email_delivery_id = d.id where s.id = (select (j->>'id')::uuid from cert_share_t)),
  'employer@example.test certificate_share', 'CERT-SHARE: the email is queued to the recipient');
select ok((select d.body not like '%123456%' and d.body like '%PIN separately%' from public.notification_deliveries d where d.event = 'certificate_share' order by d.created_at desc limit 1), 'CERT-SHARE: the email says a PIN is needed and never contains it');
create temp table cert_token_t on commit drop as select split_part(j->>'link', '#t=', 2) t from cert_share_t;
select is(public.certificate_share_open((select t from cert_token_t))->>'status', 'pin', 'CERT-SHARE: the PIN is asked for');
select is(public.certificate_share_open((select t from cert_token_t), '000000')->>'status', 'bad_pin', 'CERT-SHARE: a wrong PIN opens nothing');
select is(public.certificate_share_open((select t from cert_token_t), '123456')->'documents'->0->>'path', '65000000-0000-0000-0000-0000000000c1/' || repeat('a', 64) || '.pdf', 'CERT-SHARE: the right PIN gives the stored official copy');
select is((select public.certificate_share_open((select t from cert_token_t), '123456', false)->>'status' || ' ' || (select open_count from public.certificate_shares where token = (select t from cert_token_t))), 'ok 1', 'CERT-SHARE: opening is counted once, reading the file is not');
do $$ begin for i in 1..4 loop perform public.certificate_share_open((select t from cert_token_t), '000000'); end loop; end $$;
select is(public.certificate_share_open((select t from cert_token_t), '123456')->>'status', 'locked', 'CERT-SHARE: after 5 wrong PINs even the right one waits');
do $$ begin for i in 1..15 loop update public.certificate_shares set pin_locked_until = null where token = (select t from cert_token_t); perform public.certificate_share_open((select t from cert_token_t), '000000'); end loop; end $$;
select is((select stop_note from public.certificate_shares where token = (select t from cert_token_t)), 'Stopped: too many wrong PINs', 'CERT-SHARE: the 20th wrong PIN stops the link');
select is(public.certificate_share_open('unknown')->>'status', 'gone', 'CERT-SHARE: an unknown link opens nothing');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
create temp table cert_share2_t on commit drop as select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 7) j;
reset role;
select is(public.certificate_share_open((select split_part(j->>'link', '#t=', 2) from cert_share2_t))->>'status', 'ok', 'CERT-SHARE: a link without a PIN opens');
update public.certificate_shares set expires_at = now() - interval '1 minute' where id = (select (j->>'id')::uuid from cert_share2_t);
select is(public.certificate_share_open((select split_part(j->>'link', '#t=', 2) from cert_share2_t))->>'status', 'gone', 'CERT-SHARE: an expired link opens nothing');
update public.certificate_shares set expires_at = now() + interval '1 day' where id = (select (j->>'id')::uuid from cert_share2_t);
set local session_replication_role = replica;
update public.course_completions set revoked_at = now() where id = '65000000-0000-0000-0000-0000000000c1';
set local session_replication_role = origin;
select is((select (d->>'revoked') || ' ' || coalesce(d->>'path', 'no file') from (select public.certificate_share_open((select split_part(j->>'link', '#t=', 2) from cert_share2_t))->'documents'->0 d) x), 'true no file', 'CERT-SHARE: a revoked certificate shows as revoked and its file is not given');
select is(public.certificate_check_file(repeat('a', 64))->>'status', 'revoked', 'CERT-CHECK-FILE: a revoked certificate''s PDF says revoked');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select throws_ok($$ select public.certificate_share_create(array['65000000-0000-0000-0000-0000000000c1']::uuid[], 7) $$, '42501', null, 'CERT-SHARE: a revoked certificate cannot be shared');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select ok((select l::text not like '%#t=%' and jsonb_array_length(l->'shares') >= 2 and (l->>'canStop')::boolean from public.certificate_share_staff_list() l), 'CERT-SHARE: staff see every link without the link itself');
select is(public.certificate_share_stop((select (j->>'id')::uuid from cert_share2_t))->>'stopNote', 'Stopped by the college', 'CERT-SHARE: an RTO Manager stops a link');
select ok(jsonb_array_length(public.certificate_issued_list()) >= 2, 'CERT-SHARE: staff list the issued certificates');
reset role;
select is(public.certificate_share_open((select split_part(j->>'link', '#t=', 2) from cert_share2_t))->>'status', 'gone', 'CERT-SHARE: a stopped link opens nothing');
set local role anon;
select is(public.certificate_check_file(repeat('B', 64))->>'status', 'valid', 'CERT-CHECK-FILE: anyone can check an official copy');
select ok(public.certificate_check_file(repeat('d', 64)) is null, 'CERT-CHECK-FILE: a changed file matches nothing');
select throws_ok($$ select public.certificate_share_mine() $$, '42501', null, 'CERT-SHARE: signed-out callers cannot list links');
reset role;
-- CERT-BADGE / CERT-SIGNED-PDF (owner 2026-12-22): the student and staff read a badge's facts; nobody signed in reads a key; a cancelled badge is listed.
set local role anon;
select throws_ok($$ select public.certificate_badge_data('65000000-0000-0000-0000-0000000000c2') $$, '42501', null, 'CERT-BADGE: a signed-out caller gets no badge');
select throws_ok($$ select public.certificate_trust_public() $$, '42501', null, 'CERT-BADGE: the public facts go through the function only');
reset role;
insert into public.certificate_badges(completion_id) values ('65000000-0000-0000-0000-0000000000c1'), ('65000000-0000-0000-0000-0000000000c2') on conflict do nothing;
select ok(exists (select 1 from pg_trigger where tgname = 'certificate_badge_place' and tgrelid = 'public.course_completions'::regclass and tgenabled = 'O'), 'CERT-BADGE: a new certificate gets its place in the status list');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c2';
select is((select (j->>'holder') || '|' || (j->>'certificateNo') || '|' || (j->>'statusIndex' is not null)::text || '|' || (j->>'verifyUrl' like '%/verify/' || (j->>'verifyCode'))::text from (select public.certificate_badge_data('65000000-0000-0000-0000-0000000000c2') j) x),
  'Zz Cert Two|ZZ-STORAGE-2|true|true', 'CERT-BADGE: a student gets the badge of their own certificate');
select ok(not (public.certificate_badge_data('65000000-0000-0000-0000-0000000000c2')::text ~* 'storage\.cert2|birth|"units"'), 'CERT-BADGE: a badge holds no email, date of birth or unit results');
select throws_ok($$ select public.certificate_badge_data('65000000-0000-0000-0000-0000000000c1') $$, '42501', null, 'CERT-BADGE: another student''s badge is refused');
select throws_ok($$ select public.certificate_badge_data(gen_random_uuid()) $$, '42501', null, 'CERT-BADGE: a wrong ID is refused');
select throws_ok($$ select public.certificate_signing_key('badge') $$, '42501', null, 'CERT-SIGNED-PDF: a student cannot read a signing key');
select throws_ok($$ select * from public.certificate_signing_keys $$, '42501', null, 'CERT-SIGNED-PDF: the key table is closed');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select throws_ok($$ select public.certificate_badge_data('65000000-0000-0000-0000-0000000000c2') $$, '42501', null, 'CERT-BADGE: an agent gets no badge');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is(public.certificate_badge_data('65000000-0000-0000-0000-0000000000c2')->>'status', 'valid', 'CERT-BADGE: staff can make a badge');
select throws_ok($$ select public.certificate_badge_data('65000000-0000-0000-0000-0000000000c1') $$, '23514', null, 'CERT-BADGE: a revoked certificate has no badge');
reset role;
select is(public.certificate_trust_public()->'revoked', (select jsonb_agg(status_index) from public.certificate_badges where completion_id = '65000000-0000-0000-0000-0000000000c1'), 'CERT-BADGE: only the revoked certificate is on the public list');
-- STATEMENT-UNITS (owner 2026-12-22): a statement lists the chosen achieved units; earlier ones stay valid; one current certificate
reset role;
set local session_replication_role = replica;
insert into public.course_intakes(id, course_id, start_date, label, study_load) values ('76000000-0000-0000-0000-0000000000c1', 'course-p2-storage', current_date - 10, 'ZZ statement intake', 'coe');
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on) values
 ('75000000-0000-0000-0000-0000000000c1', '76000000-0000-0000-0000-0000000000c1', '55000000-0000-0000-0000-0000000000c1', 'course-p2-storage', 'CoE', 'active', current_date);
set local session_replication_role = origin;
create or replace function public.course_completion_units(p_enrolment uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(nullif(current_setting('zz.units', true), ''), '[]')::jsonb $$;
select set_config('zz.units', '[{"code":"ZZU1","name":"One","outcome":"C"},{"code":"ZZU2","name":"Two","outcome":"C"},{"code":"ZZU3","name":"Three","outcome":null}]', true);
update public.cms_users set rto_manager = true where auth_user_id = '35000000-0000-0000-0000-000000000009';
create function pg_temp.issue(p_kind text, p_units text[] default null) returns text language sql as $$
  select string_agg(u->>'code', ',' order by o) from jsonb_array_elements(public.course_completion_issue('75000000-0000-0000-0000-0000000000c1', p_kind, p_units)->'units') with ordinality x(u, o) $$;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select throws_ok($$ select public.course_completion_issue('75000000-0000-0000-0000-0000000000c1', 'statement', array['ZZU1']) $$, '42501', null, 'STATEMENT-UNITS a student cannot issue');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
-- CERT-ISSUE-USI (owner 2026-12-22): no certificate or statement without a verified USI, from the screen as from a file
select is(public.course_completion_usi(array['75000000-0000-0000-0000-0000000000c1']::uuid[]), '["75000000-0000-0000-0000-0000000000c1"]'::jsonb, 'CERT-ISSUE-USI the screen is told which enrolment has no USI');
select throws_ok($$ select pg_temp.issue('statement', array['ZZU1']) $$, '23514', 'A certificate or statement needs the student''s verified USI (Student Identifiers Act 2014 s53). Verify the USI on the student record first.', 'CERT-ISSUE-USI no USI: refused');
reset role;
set local session_replication_role = replica;
update public.enrollment_students set details = '{"usi_number":"ABC"}' where id = '55000000-0000-0000-0000-0000000000c1';
set local session_replication_role = origin;
set local role authenticated;
select throws_ok($$ select pg_temp.issue('statement', array['ZZU1']) $$, '23514', null, 'CERT-ISSUE-USI a malformed USI: refused');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is(public.course_completion_usi(array['75000000-0000-0000-0000-0000000000c1']::uuid[]), '[]'::jsonb, 'CERT-ISSUE-USI a student gets no answer');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
reset role;
set local session_replication_role = replica;
update public.enrollment_students set details = '{"usi_number":"ABCDEFGH23"}' where id = '55000000-0000-0000-0000-0000000000c1';
insert into public.enrollment_applications(id, agency_id, student_id, student_name, status) values ('77000000-0000-0000-0000-0000000000c1', '15000000-0000-0000-0000-000000000001', '55000000-0000-0000-0000-0000000000c1', 'Zz Cert One', 'draft');
set local session_replication_role = origin;
select is(public.student_award_usi_message('55000000-0000-0000-0000-0000000000c1') is null, false, 'CERT-ISSUE-USI a Skyline application: a USI that only looks right is refused, whatever the placement setting');
set local session_replication_role = replica;
update public.enrollment_applications set source = 'direct enrolment' where id = '77000000-0000-0000-0000-0000000000c1';
set local session_replication_role = origin;
select is(public.student_award_usi_message('55000000-0000-0000-0000-0000000000c1'), null, 'CERT-ISSUE-USI a direct enrolment: a USI in the Registry format is accepted, as before');
select ok(not has_function_privilege('authenticated', 'public.student_award_usi_message(uuid)', 'execute') and not has_function_privilege('anon', 'public.course_completion_usi(uuid[])', 'execute'), 'CERT-ISSUE-USI the inner answer is closed');
set local role authenticated;
select is(public.course_completion_usi(array['75000000-0000-0000-0000-0000000000c1']::uuid[]), '[]'::jsonb, 'CERT-ISSUE-USI cleared on the screen');
select is(pg_temp.issue('statement', array['ZZU1']), 'ZZU1', 'STATEMENT-UNITS one chosen unit');
select is(pg_temp.issue('statement'), 'ZZU1,ZZU2', 'STATEMENT-UNITS without a choice: every achieved unit, the first statement not revoked');
select is(pg_temp.issue('statement', array['ZZU2']), 'ZZU2', 'STATEMENT-UNITS a third statement for another unit');
select throws_ok($$ select pg_temp.issue('statement', array['ZZU2', 'ZZU1']) $$, '23505', null, 'STATEMENT-UNITS the same units again are refused, in any order');
select throws_ok($$ select pg_temp.issue('statement', array['ZZU1', 'ZZU3']) $$, '22023', 'Only achieved units can go on a statement. Not achieved: ZZU3', 'STATEMENT-UNITS a unit not achieved is refused and named');
select throws_ok($$ select pg_temp.issue('statement', array['NOPE']) $$, '22023', null, 'STATEMENT-UNITS a unit of another course is refused');
select throws_ok($$ select pg_temp.issue('statement', array[null]::text[]) $$, '22023', null, 'STATEMENT-UNITS a blank unit is refused');
select throws_ok($$ select pg_temp.issue('statement', array[]::text[]) $$, '22023', null, 'STATEMENT-UNITS no units is refused');
select throws_ok($$ select pg_temp.issue('certificate') $$, '22023', null, 'STATEMENT-UNITS a certificate still needs every unit');
select throws_ok($$ select pg_temp.issue('certificate', array['ZZU1']) $$, '22023', 'A certificate always lists every unit', 'STATEMENT-UNITS a certificate takes no choice');
reset role;
select is((select count(*)::int from public.course_completions where enrolment_id = '75000000-0000-0000-0000-0000000000c1' and revoked_at is null), 3, 'STATEMENT-UNITS three current statements');
update public.course_completions set revoked_at = now() where enrolment_id = '75000000-0000-0000-0000-0000000000c1' and units->0->>'code' = 'ZZU1' and jsonb_array_length(units) = 1;
set local role authenticated;
select is(pg_temp.issue('statement', array['ZZU1']), 'ZZU1', 'STATEMENT-UNITS a revoked statement can be issued again');
reset role;
select throws_ok($$ insert into public.course_completions(enrolment_id, student_id, course_id, kind, certificate_no, student_name) select '75000000-0000-0000-0000-0000000000c1', '55000000-0000-0000-0000-0000000000c1', 'course-p2-storage', 'certificate', 'ZZ-DUP-' || k, 'Zz' from generate_series(1, 2) k $$, '23505', null, 'STATEMENT-UNITS two current certificates are refused');
select ok(not has_function_privilege('anon', 'public.course_completion_issue(uuid, text, text[])', 'execute') and to_regprocedure('public.course_completion_issue(uuid, text)') is null, 'STATEMENT-UNITS closed to signed-out callers; one version only');
-- CERT-ISSUED-EMAIL / COMPLETION-LETTER / CERT-TAMPER-LOCK / CERT-TEST-DATA / CERT-ONE-SCREEN (owner 2026-12-23)
reset role;
create temp table zz_kv(k text primary key, v text) on commit drop;
grant all on zz_kv to authenticated, anon;
create function pg_temp.put(p_k text, p_v text) returns void language sql as $f$ insert into zz_kv values (p_k, p_v) on conflict (k) do update set v = excluded.v $f$;
create function pg_temp.v_text(p_k text) returns text language sql stable as $f$ select v from zz_kv where k = p_k $f$;
create function pg_temp.v(p_k text) returns uuid language sql stable as $f$ select v::uuid from zz_kv where k = p_k $f$;
select set_config('zz.units', '[{"code":"ZZU1","name":"One","outcome":"C","date":"2026-11-01"},{"code":"ZZU2","name":"Two","outcome":"C","date":"2026-11-15"},{"code":"ZZU3","name":"Three","outcome":"C","date":"2026-11-20"}]', true);
select pg_temp.put('ck', (public.certificate_signing_key_add('document', 'ZZ CERT', '{"kty":"RSA"}', 'ZZ PRIVATE')->>'id'));
create function pg_temp.copy(p_id uuid, p_letter text, p_reason text default null) returns jsonb language plpgsql as $f$
begin
  set local session_replication_role = replica;
  insert into storage.objects(bucket_id, name) values ('certificates', p_id::text || '/' || repeat(p_letter, 64) || '.pdf') on conflict do nothing;
  perform pg_temp.rto_files();
  set local session_replication_role = origin;
  return public.certificate_signed_copy_record('35000000-0000-0000-0000-000000000009', p_id, repeat(p_letter, 64), 100, pg_temp.v('ck'), null, p_reason);
end $f$;
create function pg_temp.mails(p_like text default '%') returns int language sql as $f$
  select count(*)::int from public.notification_deliveries where event = 'certificate_issued' and subject like p_like $f$;
-- one-screen ready list
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select throws_ok($$ select public.certificate_ready_list() $$, '42501', null, 'CERT-ONE-SCREEN: a student cannot read the ready list');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select throws_ok($$ select public.certificate_ready_list() $$, '42501', null, 'CERT-ONE-SCREEN: an agent cannot read the ready list');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select jsonb_agg(r->'enrolmentId') from jsonb_array_elements(public.certificate_ready_list()->'rows') r where r->>'courseId' = 'course-p2-storage'),
  (select jsonb_agg(r->'enrolmentId') from jsonb_array_elements(public.course_completion_list_course('course-p2-storage')) r
    where r->>'enrolmentStatus' <> 'withdrawn' and not exists (select 1 from jsonb_array_elements(r->'completions') x where x->>'kind' = 'certificate')),
  'CERT-ONE-SCREEN: the ready list holds the same students as the per-course screen');
select ok(public.certificate_ready_list() ?& array['dues', 'usiMissing', 'duesKnown'], 'CERT-ONE-SCREEN: dues and USI come with the list');
-- the email: one per document, from the first official copy
reset role;
insert into public.course_completions(enrolment_id, student_id, intake_id, course_id, kind, certificate_no, student_name, course_code, course_name, units, issued_by_name)
values ('75000000-0000-0000-0000-0000000000c1', '55000000-0000-0000-0000-0000000000c1', '76000000-0000-0000-0000-0000000000c1', 'course-p2-storage', 'certificate',
  public.course_completion_number('certificate'), 'Zz Cert One', 'P2S101', 'Storage Course', current_setting('zz.units')::jsonb, 'Storage Admin');
select pg_temp.put('cert1', (select id::text from public.course_completions where enrolment_id = '75000000-0000-0000-0000-0000000000c1' and kind = 'certificate' and revoked_at is null));
select is(pg_temp.mails(), 0, 'CERT-ISSUED-EMAIL: issuing alone sends nothing');
select throws_ok($$ select public.certificate_signed_copy_record('35000000-0000-0000-0000-000000000009', pg_temp.v('cert1'), repeat('e', 64), 100, pg_temp.v('ck')) $$, 'P0002', null, 'CERT-ISSUED-EMAIL: storing fails (not uploaded)');
select is(pg_temp.mails(), 0, 'CERT-ISSUED-EMAIL: ...and no email is queued');
select lives_ok($$ select pg_temp.copy(pg_temp.v('cert1'), 'e') $$, 'CERT-ISSUED-EMAIL: storing then works');
select is(pg_temp.mails('Your Certificate is ready'), 1, 'CERT-ISSUED-EMAIL: the first official copy queues exactly one email');
select lives_ok($$ select pg_temp.copy(pg_temp.v('cert1'), 'e') $$, 'CERT-ISSUED-EMAIL: the same copy again');
select lives_ok($$ select pg_temp.copy(pg_temp.v('cert1'), 'f', 'new signatory') $$, 'CERT-ISSUED-EMAIL: a later copy');
select is(pg_temp.mails(), 1, 'CERT-ISSUED-EMAIL: ...queue no more emails');
select ok((select recipient_email = 'storage.cert1@example.test' and body like '%/agency/certificates%' and body not like '%ABCDEFGH23%' and body !~* 'birth|usi|pin|competent'
  from public.notification_deliveries where event = 'certificate_issued' order by created_at desc limit 1), 'CERT-ISSUED-EMAIL: to the student, with the My certificates link and no USI, birth date, results or PIN');
select is((select count(*)::int from public.course_completions c where c.enrolment_id = '75000000-0000-0000-0000-0000000000c1' and c.kind = 'statement' and c.revoked_at is null), 3, 'CERT-ISSUED-EMAIL: three current statements');
select lives_ok($$ select pg_temp.copy(c.id, l) from (select c.id, chr(48 + row_number() over (order by c.issued_at)::int) l from public.course_completions c
  where c.enrolment_id = '75000000-0000-0000-0000-0000000000c1' and c.kind = 'statement' and c.revoked_at is null) c $$, 'CERT-ISSUED-EMAIL: three statements stored at once');
select is(pg_temp.mails('Your Statement of Attainment is ready'), 3, 'CERT-ISSUED-EMAIL: three emails, each named Statement of Attainment');
select is(public.certificate_issued_email_queue('65000000-0000-0000-0000-0000000000c1', null, false), 'revoked', 'CERT-ISSUED-EMAIL: a revoked document sends nothing');
set local session_replication_role = replica;
update public.enrollment_students set email = null where id = '55000000-0000-0000-0000-0000000000c2';
set local session_replication_role = origin;
select is(public.certificate_issued_email_queue('65000000-0000-0000-0000-0000000000c2', null, false), 'no_email', 'CERT-ISSUED-EMAIL: no email address: nothing is sent');
select is(public.certificate_email_state('65000000-0000-0000-0000-0000000000c2')->>'state', 'no_email', 'CERT-ISSUED-EMAIL: ...and staff are told');
select ok(public.certificate_email_state(pg_temp.v('cert1'))->>'state' in ('queued', 'held'), 'CERT-ISSUED-EMAIL: staff see the true state');
-- Send again
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select throws_ok($$ select public.certificate_issued_email_resend(pg_temp.v('cert1')) $$, '42501', null, 'CERT-ISSUED-EMAIL: a student cannot send it again');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select throws_ok($$ select public.certificate_issued_email_resend(pg_temp.v('cert1')) $$, '42501', null, 'CERT-ISSUED-EMAIL: nor an agent');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ select public.certificate_issued_email_resend(pg_temp.v('cert1')) $$, '23514', null, 'CERT-ISSUED-EMAIL: Send again waits 2 minutes');
reset role;
set local session_replication_role = replica;
update public.certificate_issued_emails set last_sent_at = now() - interval '3 minutes' where completion_id = pg_temp.v('cert1');
set local session_replication_role = origin;
set local role authenticated;
select is(public.certificate_issued_email_resend(pg_temp.v('cert1'))->>'sends', '2', 'CERT-ISSUED-EMAIL: an Admin / RTO Manager sends it again');
reset role;
select is(pg_temp.mails('Your Certificate is ready'), 2, 'CERT-ISSUED-EMAIL: ...one more email');
select ok(exists (select 1 from public.certificate_events where completion_id = pg_temp.v('cert1') and event = 'email_resent' and actor = '35000000-0000-0000-0000-000000000009'), 'CERT-ISSUED-EMAIL: ...logged with who');
-- completion letter
update public.cms_certificate_templates set signer_name = 'Zz Signer', signer_title = 'CEO' where is_default;
select pg_temp.put('stmt', (select id::text from public.course_completions where enrolment_id = '75000000-0000-0000-0000-0000000000c1' and kind = 'statement' and revoked_at is null limit 1));
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ select public.completion_letter_data(pg_temp.v('stmt')) $$, '23514', null, 'COMPLETION-LETTER: a Statement alone is not enough');
select throws_ok($$ select public.completion_letter_data('65000000-0000-0000-0000-0000000000c1') $$, '23514', null, 'COMPLETION-LETTER: a revoked certificate is refused');
select is((select jsonb_agg(m order by m) from jsonb_array_elements_text(public.completion_letter_data(pg_temp.v('cert1'))->'missing') m), '["completion.course_start_date", "completion.signatory_signature", "completion.student_id"]'::jsonb, 'COMPLETION-LETTER: missing values are named');
select is(public.completion_letter_data(pg_temp.v('cert1'), '{"completion.student_id":"ZZ001"}')->'values'->'completion.student_id'->>'value', 'ZZ001', 'COMPLETION-LETTER: staff type a missing value for this letter');
select ok((select d->'values'->'completion.completion_date'->>'value' = '20/11/2026' and d->'values'->'completion.certificate_number'->>'value' like 'SLIT-%' and (d->'values')::text !~* 'usi|ABCDEFGH23'
  from (select public.completion_letter_data(pg_temp.v('cert1')) d) x), 'COMPLETION-LETTER: the values come from the certificate, with no USI');
select ok((public.completion_letter_data(pg_temp.v('cert1'))->'template'->>'bodyHtml') like '%It is not an AQF certificate or a Statement of Attainment.%', 'COMPLETION-LETTER: the owner''s wording');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select throws_ok($$ select public.completion_letter_data(pg_temp.v('cert1')) $$, '42501', null, 'COMPLETION-LETTER: a student cannot make one');
reset role;
select ok(not has_function_privilege('authenticated', 'public.completion_letter_store(uuid, uuid, text, text, uuid, text)', 'execute'), 'COMPLETION-LETTER: only the server stores the signed letter');
select pg_temp.put('pdf', encode(convert_to('%PDF-1.7 ' || repeat('x', 200), 'UTF8'), 'base64'));
select pg_temp.put('letter', (public.completion_letter_store('35000000-0000-0000-0000-000000000009', pg_temp.v('cert1'), pg_temp.v_text('pdf'), encode(sha256(decode(pg_temp.v_text('pdf'), 'base64')), 'hex'), pg_temp.v('ck'))->>'documentId'));
select throws_ok($$ select public.completion_letter_store('35000000-0000-0000-0000-000000000009', pg_temp.v('cert1'), pg_temp.v_text('pdf'), encode(sha256(decode(pg_temp.v_text('pdf'), 'base64')), 'hex'), pg_temp.v('ck')) $$, '23514', null, 'COMPLETION-LETTER: another letter needs a reason');
select throws_ok($$ select public.completion_letter_store('35000000-0000-0000-0000-000000000009', pg_temp.v('cert1'), pg_temp.v_text('pdf'), encode(sha256(decode(pg_temp.v_text('pdf'), 'base64')), 'hex'), gen_random_uuid(), 'again') $$, '23514', null, 'COMPLETION-LETTER: an unsigned letter is refused');
select throws_ok(format($$ insert into public.intake_enrolment_documents(enrolment_id, kind, title, source_table, source_id) values ('75000000-0000-0000-0000-0000000000c1', 'completion_letter', 'x', 'course_completions', %L) $$, pg_temp.v('stmt')), '23514', null, 'COMPLETION-LETTER: the database refuses a letter for a Statement');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is(public.completion_letter_get(pg_temp.v('letter'))->>'mimeType', 'application/pdf', 'COMPLETION-LETTER: the student opens their letter');
select is(jsonb_array_length((select x from jsonb_array_elements(public.certificate_share_mine()->'certificates') x where x->>'id' = pg_temp.v_text('cert1'))->'letters'), 1, 'COMPLETION-LETTER: ...listed under the certificate in My certificates');
select throws_ok($$ select public.qualification_document_get(pg_temp.v('letter')) $$, 'P0002', null, 'COMPLETION-LETTER: not through the general document list');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c2';
select throws_ok($$ select public.completion_letter_get(pg_temp.v('letter')) $$, 'P0002', null, 'COMPLETION-LETTER: another student is refused');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select throws_ok($$ select public.completion_letter_get(pg_temp.v('letter')) $$, 'P0002', null, 'COMPLETION-LETTER: an agency user is refused');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select lives_ok($$ select public.course_completion_revoke(pg_temp.v('cert1'), 'ZZ test revoke') $$, 'COMPLETION-LETTER: the certificate is revoked');
select is(public.completion_letter_get(pg_temp.v('letter'))->>'certificateRevoked', 'true', 'COMPLETION-LETTER: staff still open it, marked revoked');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select throws_ok($$ select public.completion_letter_get(pg_temp.v('letter')) $$, 'P0002', null, 'COMPLETION-LETTER: after a revoke the student cannot open it');
reset role;
set local role anon;
select throws_ok($$ select public.completion_letter_get(gen_random_uuid()) $$, '42501', null, 'COMPLETION-LETTER: a signed-out caller is refused');
reset role;
select is(public.certificate_issued_email_queue(pg_temp.v('cert1'), null, true), 'revoked', 'CERT-ISSUED-EMAIL: a revoked document is never emailed again');
-- tamper lock
select throws_ok($$ update public.course_completions set student_name = 'Changed' where id = pg_temp.v('cert1') $$, '42501', null, 'CERT-TAMPER-LOCK: an issued certificate cannot be changed');
select throws_ok($$ update public.course_completions set revoke_reason = 'other' where id = pg_temp.v('cert1') $$, '42501', null, 'CERT-TAMPER-LOCK: a revoke cannot be edited');
select throws_ok($$ update public.course_completions set revoked_at = null, revoked_by = null, revoke_reason = null where id = pg_temp.v('cert1') $$, '42501', null, 'CERT-TAMPER-LOCK: nor undone');
select throws_ok($$ delete from public.course_completions where id = pg_temp.v('cert1') $$, '42501', null, 'CERT-TAMPER-LOCK: a certificate cannot be deleted');
select throws_ok($$ truncate public.course_completions cascade $$, '42501', null, 'CERT-TAMPER-LOCK: nobody empties the certificates');
select throws_ok($$ truncate public.course_completion_files $$, '42501', null, 'CERT-TAMPER-LOCK: nor the official copies');
select throws_ok($$ update public.certificate_events set actor_name = 'x' $$, '42501', null, 'CERT-TAMPER-LOCK: the log cannot be changed');
select throws_ok($$ delete from public.certificate_events $$, '42501', null, 'CERT-TAMPER-LOCK: nor deleted');
select is((select string_agg(event, ',' order by at, event) from public.certificate_events where completion_id = pg_temp.v('cert1') and event in ('issued', 'official_copy', 'revoked')),
  'issued,official_copy,official_copy,revoked', 'CERT-TAMPER-LOCK: issue, each official copy and the revoke are logged');
select ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee in ('authenticated', 'anon')
  and table_name in ('course_completions', 'course_completion_files', 'certificate_badges', 'certificate_signing_keys', 'certificate_shares', 'certificate_share_items', 'certificate_events')
  and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')), 'CERT-TAMPER-LOCK: no signed-in right to empty, link to or add triggers to certificate tables');
select pg_temp.put('vc1', (select verify_code from public.course_completions where id = pg_temp.v('cert1')));
set local role anon;
select is(public.certificate_verify(p_code := pg_temp.v_text('vc1'))->'unitCodes', '["ZZU1", "ZZU2", "ZZU3"]'::jsonb, 'CERT-TAMPER-LOCK: /verify lists the unit codes');
select ok(public.certificate_verify(p_code := pg_temp.v_text('vc1'))::text !~* '"outcome"|usi|birth', 'CERT-TAMPER-LOCK: ...with no results, USI or birth date');
reset role;
-- test certificates
set local session_replication_role = replica;
insert into public.enrollment_students(id, agency_id, full_name, email, status, is_test) values ('55000000-0000-0000-0000-0000000000c3', '15000000-0000-0000-0000-000000000001', 'ZZ Cert Test', 'zz.cert.test@blackhole.postmarkapp.com', 'Active', true);
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on) values
 ('75000000-0000-0000-0000-0000000000c3', '76000000-0000-0000-0000-0000000000c1', '55000000-0000-0000-0000-0000000000c3', 'course-p2-storage', 'Domestic', 'active', current_date);
set local session_replication_role = origin;
select pg_temp.put('seq', (select last_value::text from public.course_completion_seq));
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select pg_temp.put('tcert', (public.course_completion_issue('75000000-0000-0000-0000-0000000000c3', 'statement', array['ZZU1'])->>'id'));
reset role;
select ok((select is_test and certificate_no ~ '^ZZTEST-[0-9]{4}-[0-9]{4}$' from public.course_completions where id = pg_temp.v('tcert')), 'CERT-TEST-DATA: a test student''s document is a test one, numbered ZZTEST');
select is((select last_value::text from public.course_completion_seq), pg_temp.v_text('seq'), 'CERT-TEST-DATA: the real number counter is untouched (own counter)');
select throws_ok($$ update public.course_completions set is_test = false where id = pg_temp.v('tcert') $$, '42501', null, 'CERT-TEST-DATA: the test mark never changes');
select throws_ok($$ insert into public.course_completions(enrolment_id, student_id, course_id, kind, certificate_no, student_name) values (gen_random_uuid(), '55000000-0000-0000-0000-0000000000c2', 'course-p2-storage', 'statement', 'ZZTEST-2026-9999', 'x') $$, '23514', null, 'CERT-TEST-DATA: a real student never gets a ZZTEST number');
select pg_temp.put('vct', (select verify_code from public.course_completions where id = pg_temp.v('tcert')));
set local role anon;
select is(public.certificate_verify(p_code := pg_temp.v_text('vct'))->>'isTest', 'true', 'CERT-TEST-DATA: /verify knows it is a test');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select throws_ok($$ select public.cert_test_students_make('course-p2-storage') $$, '42501', null, 'CERT-TEST-DATA: only an Admin makes test students');
select throws_ok($$ select public.cert_test_cleanup() $$, '42501', null, 'CERT-TEST-DATA: only an Admin removes test certificates');
reset role;
-- A course ready for enrolments (units with RTO hours and field of education) and a training location, as the test students need.
update public.cms_course_units set slit_hours = 40, field_of_education_code = '040399', vet_flag = 'Y' where course_id = 'course-p2-storage';
insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ storage campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZST1');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is(public.cert_test_students_make('course-p2-storage')->>'made', '5', 'CERT-TEST-DATA: the test students are made');
select is(public.cert_test_students_make('course-p2-storage')->>'made', '0', 'CERT-TEST-DATA: running it again makes nothing twice');
select is((select count(*)::int from jsonb_array_elements(public.certificate_ready_list() -> 'rows') r where r->>'studentName' like 'ZZ Cert Ready%' and not exists (select 1 from jsonb_array_elements(r->'units') u where u->>'outcome' is distinct from 'C')), 3, 'CERT-TEST-DATA: the three ready test students have every unit achieved');
select is(public.cert_test_cleanup()->>'removed', '1', 'CERT-TEST-DATA: the clean-up removes the test certificate');
reset role;
select is((select count(*)::int from public.course_completions where id = pg_temp.v('cert1')), 1, 'CERT-TEST-DATA: ...and never a real one');
select ok(not exists (select 1 from public.enrollment_students where full_name like 'ZZ Cert%' and not is_test), 'CERT-TEST-DATA: every made student is a test student');
-- DIGITAL-ID: who holds a valid ID, the screen QR, printed codes, the public check, and that nobody reads another person's ID or photo.
reset role;
grant all on zz_kv to service_role;
select pg_temp.put('ids1', (select id::text from public.enrollment_students where full_name = 'ZZ Cert Partial' and is_test));
select pg_temp.put('ids2', (select id::text from public.enrollment_students where full_name = 'ZZ Cert No Email' and is_test));
select pg_temp.put('ide1', (select id::text from public.intake_enrolments where student_id = pg_temp.v('ids1') order by id limit 1));
insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, aud, role) values
 ('35000000-0000-0000-0000-0000000000d1', 'id.student1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('35000000-0000-0000-0000-0000000000d4', 'id.student2@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('35000000-0000-0000-0000-0000000000d2', 'id.staff1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('35000000-0000-0000-0000-0000000000d3', 'id.staff2@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email, status) values
 ('25000000-0000-0000-0000-0000000000d1', '35000000-0000-0000-0000-0000000000d1', 'ZZ Cert Partial', 'id.student1@example.test', 'Active'),
 ('25000000-0000-0000-0000-0000000000d4', '35000000-0000-0000-0000-0000000000d4', 'ZZ Cert No Email', 'id.student2@example.test', 'Active');
insert into public.agency_memberships(user_id, agency_id, role, student_id, status)
select '25000000-0000-0000-0000-0000000000d1', agency_id, 'student', id, 'Active' from public.enrollment_students where id = pg_temp.v('ids1');
insert into public.agency_memberships(user_id, agency_id, role, student_id, status)
select '25000000-0000-0000-0000-0000000000d4', agency_id, 'student', id, 'Active' from public.enrollment_students where id = pg_temp.v('ids2');
do $$ begin perform set_config('hr.actor_kind', 'admin', true); end $$;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) values
 ('45000000-0000-0000-0000-0000000000d2', '35000000-0000-0000-0000-0000000000d2', 'Zz', 'Staffone', 'id.staff1@example.test', 'applied'),
 ('45000000-0000-0000-0000-0000000000d3', '35000000-0000-0000-0000-0000000000d3', 'Zz', 'Stafftwo', 'id.staff2@example.test', 'active');
insert into hr.employment(profile_id, job_title) values ('45000000-0000-0000-0000-0000000000d2', 'Student Support Officer');
set local session_replication_role = replica;
update public.intake_enrolments set course_end_date = (now() at time zone 'Australia/Melbourne')::date + 200, expected_end_date = (now() at time zone 'Australia/Melbourne')::date + 200 where id = pg_temp.v('ide1');
set local session_replication_role = origin;
create function pg_temp.st(p_kind text, p_holder uuid) returns jsonb language sql as $f$ select skyline_private.digital_id_state(p_kind, p_holder) $f$;

-- Staff number
select ok((select staff_number is null from hr.staff_profiles where id = '45000000-0000-0000-0000-0000000000d2'), 'DIGITAL-ID: an applicant has no staff number yet');
select ok((select staff_number ~ '^ST[0-9]{4,}$' from hr.staff_profiles where id = '45000000-0000-0000-0000-0000000000d3'), 'DIGITAL-ID: an active staff member gets a staff number');
update hr.staff_profiles set status = 'active' where id = '45000000-0000-0000-0000-0000000000d2';
select ok((select a.staff_number <> b.staff_number from hr.staff_profiles a, hr.staff_profiles b where a.id = '45000000-0000-0000-0000-0000000000d2' and b.id = '45000000-0000-0000-0000-0000000000d3'), 'DIGITAL-ID: staff numbers are unique');
select throws_ok($$ update hr.staff_profiles set staff_number = 'ST9999' where id = '45000000-0000-0000-0000-0000000000d2' $$, '42501', null, 'DIGITAL-ID: a staff number never changes');
select ok(not exists (select 1 from hr.staff_profiles where status in ('active', 'inactive') and staff_number is null), 'DIGITAL-ID: every existing active or past staff member has a number');

-- Student: photo, statuses, end date and extension
select is(pg_temp.st('student', pg_temp.v('ids1'))->>'valid', 'false', 'DIGITAL-ID: no photo = no ID');
select is(pg_temp.st('student', pg_temp.v('ids1'))->'missing'->0->>'key', 'photo', 'DIGITAL-ID: the missing photo is named');
insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible)
values (pg_temp.v('ide1'), 'photo', 'Student ID photo', 'student-id-photo.jpg', 'image/jpeg', 4, encode(sha256('\xffd8ffe0'::bytea), 'hex'), '\xffd8ffe0'::bytea, true);
select is(pg_temp.st('student', pg_temp.v('ids1'))->>'valid', 'true', 'DIGITAL-ID: an active Qualification with a photo = a valid ID');
select is(pg_temp.st('student', pg_temp.v('ids1'))->>'validTo', public.qualification_course_end_info(pg_temp.v('ide1'))->>'courseEnd', 'DIGITAL-ID: valid to = the course end');
select is(pg_temp.st('student', pg_temp.v('ids1'))->>'label', 'Current student', 'DIGITAL-ID: a student is shown as Current student');
set local session_replication_role = replica;
with doc as (insert into public.intake_enrolment_documents(id, enrolment_id, kind, title, content) values (gen_random_uuid(), pg_temp.v('ide1'), 'voe', 'Zz extension', '\x00') returning id)
insert into public.qualification_end_extensions(intake_enrolment_id, kind, document_number, previous_end_date, new_end_date, reason, document_id, created_by_name)
select pg_temp.v('ide1'), 'voe', 'ZZ-EXT-1', current_date, (now() at time zone 'Australia/Melbourne')::date + 400, 'test extension', doc.id, 'Test' from doc;
set local session_replication_role = origin;
select is((pg_temp.st('student', pg_temp.v('ids1'))->>'validTo')::date, (now() at time zone 'Australia/Melbourne')::date + 400, 'DIGITAL-ID: an extension moves valid to');
create function pg_temp.with_status(p_status text) returns text language plpgsql as $f$
declare v text; begin
  set local session_replication_role = replica;
  update public.intake_enrolments set status = p_status where id = pg_temp.v('ide1');
  set local session_replication_role = origin;
  v := pg_temp.st('student', pg_temp.v('ids1'))->>'valid';
  set local session_replication_role = replica;
  update public.intake_enrolments set status = 'active' where id = pg_temp.v('ide1');
  set local session_replication_role = origin;
  return v;
end $f$;
select is(array[pg_temp.with_status('tentative'), pg_temp.with_status('deferred'), pg_temp.with_status('suspended'), pg_temp.with_status('withdrawn'), pg_temp.with_status('completed')],
  array['false', 'false', 'false', 'false', 'false'], 'DIGITAL-ID: tentative, deferred, suspended, withdrawn and completed = not valid at once');
select is(pg_temp.st('student', pg_temp.v('ids1'))->>'valid', 'true', 'DIGITAL-ID: back to active = valid again');
set local session_replication_role = replica;
update public.enrollment_students set status = 'Inactive' where id = pg_temp.v('ids1');
set local session_replication_role = origin;
select is(pg_temp.st('student', pg_temp.v('ids1'))->>'valid', 'false', 'DIGITAL-ID: an inactive student record = not valid');
set local session_replication_role = replica;
update public.enrollment_students set status = 'Active' where id = pg_temp.v('ids1');
with doc as (insert into public.intake_enrolment_documents(id, enrolment_id, kind, title, content) values (gen_random_uuid(), pg_temp.v('ide1'), 'voe', 'Zz extension 2', '\x00') returning id)
insert into public.qualification_end_extensions(intake_enrolment_id, kind, document_number, previous_end_date, new_end_date, reason, document_id, created_by_name, created_at)
select pg_temp.v('ide1'), 'voe', 'ZZ-EXT-2', current_date - 30, (now() at time zone 'Australia/Melbourne')::date - 1, 'test ended', doc.id, 'Test', clock_timestamp() + interval '1 second' from doc;
set local session_replication_role = origin;
select is(pg_temp.st('student', pg_temp.v('ids1'))->>'valid', 'false', 'DIGITAL-ID: after the course end date = not valid');
set local session_replication_role = replica;
delete from public.qualification_end_extensions where document_number = 'ZZ-EXT-2';
set local session_replication_role = origin;

-- Staff: photo, job title, trainer, valid to, inactive
select is(pg_temp.st('staff', '45000000-0000-0000-0000-0000000000d2')->>'valid', 'false', 'DIGITAL-ID: a staff member without a photo has no ID');
select is(pg_temp.st('staff', '45000000-0000-0000-0000-0000000000d2')->>'line', 'Student Support Officer', 'DIGITAL-ID: the job title comes from the staff record');
select is((pg_temp.st('staff', '45000000-0000-0000-0000-0000000000d2')->>'validTo')::date, make_date(extract(year from (now() at time zone 'Australia/Melbourne'))::int + 1, 12, 31),
  'DIGITAL-ID: staff IDs are valid to 31 December next year');
insert into storage.objects(bucket_id, name, metadata) values
 ('id-photos', 'staff/45000000-0000-0000-0000-0000000000d2/p1.jpg', '{"mimetype":"image/jpeg","size":1000}'),
 ('id-photos', 'staff/45000000-0000-0000-0000-0000000000d3/p1.jpg', '{"mimetype":"image/jpeg","size":1000}'),
 ('id-photos', 'staff/45000000-0000-0000-0000-0000000000d3/big.jpg', '{"mimetype":"image/jpeg","size":20000000}');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d2';
select throws_ok($$ select public.digital_id_staff_photo_set('45000000-0000-0000-0000-0000000000d3', 'staff/45000000-0000-0000-0000-0000000000d3/p1.jpg') $$, '42501', null, 'DIGITAL-ID: a staff member cannot set another person''s photo');
select is(public.digital_id_staff_photo_set('45000000-0000-0000-0000-0000000000d2', 'staff/45000000-0000-0000-0000-0000000000d2/p1.jpg')->>'valid', 'true', 'DIGITAL-ID: a staff member adds their own photo and the ID is valid');
select is((select count(*)::int from storage.objects where bucket_id = 'id-photos'), 1, 'DIGITAL-ID: a staff member sees only their own photo');
select throws_ok($$ insert into storage.objects(bucket_id, name) values ('id-photos', 'staff/45000000-0000-0000-0000-0000000000d3/x.jpg') $$, '42501', null, 'DIGITAL-ID: a staff member cannot upload into another person''s photo folder');
select lives_ok($$ insert into storage.objects(bucket_id, name) values ('id-photos', 'staff/45000000-0000-0000-0000-0000000000d2/p2.jpg') $$, 'DIGITAL-ID: a staff member can upload their own photo');
select is((select count(*)::int from public.digital_ids), 1, 'DIGITAL-ID: a staff member reads only their own ID');
select pg_temp.put('idq', public.digital_id_qr('staff')->>'code');
select throws_ok($$ select public.digital_id_turn((select id from public.digital_ids limit 1), false, 'test') $$, '42501', null, 'DIGITAL-ID: only an admin turns an ID off');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ select public.digital_id_staff_photo_set('45000000-0000-0000-0000-0000000000d3', 'staff/45000000-0000-0000-0000-0000000000d3/big.jpg') $$, '22023', null, 'DIGITAL-ID: a photo over 10 MB is refused');
select is(public.digital_id_staff_photo_set('45000000-0000-0000-0000-0000000000d3', 'staff/45000000-0000-0000-0000-0000000000d3/p1.jpg')->>'valid', 'true', 'DIGITAL-ID: an admin adds a staff member''s photo');
reset role;
insert into hr.staff_roles(profile_id, role, granted_by) values ('45000000-0000-0000-0000-0000000000d3', 'trainer', '35000000-0000-0000-0000-000000000009');
select is(pg_temp.st('staff', '45000000-0000-0000-0000-0000000000d3')->>'line', 'Trainer', 'DIGITAL-ID: a trainer''s ID says Trainer');
select pg_temp.put('idd3', (select id::text from public.digital_ids where profile_id = '45000000-0000-0000-0000-0000000000d3'));

-- The public check: only the service role; valid answers carry name, type and photo only
set local role anon;
select throws_ok($$ select public.digital_id_check('x') $$, '42501', null, 'DIGITAL-ID: the public cannot call the check directly (only the check function)');
reset role;
set local role service_role;
select is((select array_agg(k order by k) from jsonb_object_keys(public.digital_id_check(pg_temp.v_text('idq'))) k), array['label', 'name', 'photo', 'valid'],
  'DIGITAL-ID: a valid check answers only valid, name, type and photo');
select is(public.digital_id_check(pg_temp.v_text('idq'))->>'label', 'Staff', 'DIGITAL-ID: the screen QR checks as Staff');
select is(public.digital_id_check(left(pg_temp.v_text('idq'), -1) || case when right(pg_temp.v_text('idq'), 1) = '0' then '1' else '0' end), '{"valid": false}'::jsonb, 'DIGITAL-ID: an altered code is Not valid');
select is(public.digital_id_check('AAAAAAAAAAAAAAAAAAAAAAAA.' || floor(extract(epoch from now()) / 30)::bigint || '.' || repeat('0', 32)), '{"valid": false}'::jsonb, 'DIGITAL-ID: a guessed code is Not valid');
reset role;
select pg_temp.put('idold', (select d.public_ref || '.' || (floor(extract(epoch from clock_timestamp()) / 30)::bigint - 2) || '.' ||
  left(encode(extensions.hmac(convert_to(d.public_ref || ':' || (floor(extract(epoch from clock_timestamp()) / 30)::bigint - 2), 'UTF8'), k.secret, 'sha256'), 'hex'), 32)
  from public.digital_ids d join skyline_private.digital_id_keys k on k.digital_id = d.id where d.profile_id = '45000000-0000-0000-0000-0000000000d2'));
select is(public.digital_id_check(pg_temp.v_text('idold')), '{"valid": false}'::jsonb, 'DIGITAL-ID: a correctly signed code older than 60 seconds is Not valid');
update hr.staff_profiles set status = 'inactive' where id = '45000000-0000-0000-0000-0000000000d2';
select is(public.digital_id_check(pg_temp.v_text('idq')), '{"valid": false}'::jsonb, 'DIGITAL-ID: an inactive staff member''s code is Not valid at once');
update hr.staff_profiles set status = 'active' where id = '45000000-0000-0000-0000-0000000000d2';

-- Students in their portal: own ID only, QR, printed codes
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is(public.digital_id_mine('student')->>'valid', 'true', 'DIGITAL-ID: the student opens their own valid ID');
select is(public.digital_id_mine('staff')->>'available', 'false', 'DIGITAL-ID: a student has no staff ID');
select pg_temp.put('ids1id', (select id::text from public.digital_ids where student_id = pg_temp.v('ids1')));
select pg_temp.put('idp1', public.digital_id_print(pg_temp.v('ids1id'))->>'printCode');
select pg_temp.put('idp2', public.digital_id_print(pg_temp.v('ids1id'))->>'printCode');
select pg_temp.put('idsq', public.digital_id_qr('student')->>'code');
select throws_ok($$ select public.digital_id_print(pg_temp.v('idd3')) $$, '42501', null, 'DIGITAL-ID: a student cannot print another person''s ID');
select throws_ok($$ select public.digital_id_report_lost(pg_temp.v('idd3')) $$, '42501', null, 'DIGITAL-ID: a student cannot report another person''s ID lost');
select is((select count(*)::int from public.digital_ids), 1, 'DIGITAL-ID: a student reads only their own ID');
select is((select count(*)::int from storage.objects where bucket_id = 'id-photos'), 0, 'DIGITAL-ID: a student reads no staff photo');
select throws_ok($$ update public.digital_ids set off_at = null $$, '42501', null, 'DIGITAL-ID: nobody changes an ID row directly');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d4';
select is((select count(*)::int from public.digital_ids where student_id = pg_temp.v('ids1')), 0, 'DIGITAL-ID: another student cannot read this student''s ID');
select is((select count(*)::int from public.digital_id_events e where e.digital_id = pg_temp.v('ids1id')), 0, 'DIGITAL-ID: ...nor its history');
reset role;
set local role service_role;
select is(public.digital_id_check(pg_temp.v_text('idp1')), '{"valid": false}'::jsonb, 'DIGITAL-ID: a reprint cancels the old printed code');
select is(public.digital_id_check(pg_temp.v_text('idp2'))->>'label', 'Current student', 'DIGITAL-ID: the new printed code checks as Current student');
select is(public.digital_id_check(pg_temp.v_text('idsq'))->>'valid', 'true', 'DIGITAL-ID: the student''s screen QR checks valid');
select is(public.digital_id_check(pg_temp.v_text('idsq'))->'photo'->>'type', 'data', 'DIGITAL-ID: the student check carries the induction photo');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is(public.digital_id_report_lost(pg_temp.v('ids1id'))->>'hadPrinted', 'true', 'DIGITAL-ID: the student reports the printed ID lost');
reset role;
set local role service_role;
select is(public.digital_id_check(pg_temp.v_text('idp2')), '{"valid": false}'::jsonb, 'DIGITAL-ID: a printed ID reported lost is Not valid');
reset role;

-- Admin: off with a reason, only an admin turns it back on; history; append-only log
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ select public.digital_id_turn(pg_temp.v('ids1id'), false, '') $$, '22023', null, 'DIGITAL-ID: turning an ID off needs a reason');
select is(public.digital_id_turn(pg_temp.v('ids1id'), false, 'Card misuse reported')->>'valid', 'false', 'DIGITAL-ID: an admin turns an ID off');
reset role;
set local role service_role;
select is(public.digital_id_check(pg_temp.v_text('idsq')), '{"valid": false}'::jsonb, 'DIGITAL-ID: a turned-off ID checks Not valid at once');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is(public.digital_id_mine('student')->>'off', 'true', 'DIGITAL-ID: the student sees their ID is turned off');
select throws_ok($$ select public.digital_id_turn(pg_temp.v('ids1id'), true, null) $$, '42501', null, 'DIGITAL-ID: the student cannot turn it back on');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is(public.digital_id_turn(pg_temp.v('ids1id'), true, 'Resolved')->>'valid', 'true', 'DIGITAL-ID: an admin turns it back on');
select is((select string_agg(h->>'action', ',' order by ord desc) from jsonb_array_elements(public.digital_id_admin_open('student', pg_temp.v('ids1'))->'history') with ordinality t(h, ord)),
  'issued,printed,reprinted,reported_lost,turned_off,turned_on', 'DIGITAL-ID: the history keeps every step in order');
-- DIGITAL-ID-FIX: an admin adds a student's photo from the ID cards drawer.
select throws_ok($$ select public.digital_id_student_photo_save(pg_temp.v('ids1')::uuid, jsonb_build_object('name', 'x.gif', 'content', encode('GIF89a'::bytea, 'base64')), 'upload') $$, '22023', null, 'DIGITAL-ID-FIX: a student photo must be a JPEG or PNG');
select is(public.digital_id_student_photo_save(pg_temp.v('ids1')::uuid, jsonb_build_object('name', 'p.png', 'content', encode('\x89504e470d0a1a0a00'::bytea, 'base64')), 'upload')->>'photo', 'true', 'DIGITAL-ID-FIX: an admin adds a student''s ID photo');
select ok(exists (select 1 from public.intake_enrolment_documents where enrolment_id = pg_temp.v('ide1')::uuid and kind = 'photo' and mime_type = 'image/png' and student_visible), 'DIGITAL-ID-FIX: the photo is kept on the student''s Qualification');
select ok(jsonb_array_length(public.digital_id_admin_list('ZZ Cert', 'students')->'rows') >= 1, 'DIGITAL-ID: the admin list finds students');
select ok((select bool_and((r->>'photo')::boolean = false) from jsonb_array_elements(public.digital_id_admin_list(null, 'photo_missing')->'rows') r), 'DIGITAL-ID: the photo-missing filter lists only people without a photo');
select ok((select bool_and(r->>'label' = 'Trainer') from jsonb_array_elements(public.digital_id_admin_list(null, 'trainers')->'rows') r), 'DIGITAL-ID: the trainers filter lists only trainers');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d2';
select throws_ok($$ select public.digital_id_admin_list(null, 'all') $$, '42501', null, 'DIGITAL-ID: only an admin sees the Cards list');
select throws_ok($$ select public.digital_id_student_photo_save(pg_temp.v('ids1')::uuid, jsonb_build_object('name', 'p.png', 'content', encode('\x89504e470d0a1a0a00'::bytea, 'base64')), 'upload') $$, '42501', null, 'DIGITAL-ID-FIX: only an admin adds a student''s ID photo');
reset role;
select throws_ok($$ update public.digital_id_events set reason = 'x' $$, '42501', null, 'DIGITAL-ID: the ID history cannot be changed');
select throws_ok($$ delete from public.digital_id_events $$, '42501', null, 'DIGITAL-ID: ...or deleted');

-- BUSINESS-CARD: staff by default, trainers only when an admin turns it on; the public card sends only what the person turned on.
reset role;
insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, aud, role) values
 ('35000000-0000-0000-0000-0000000000e1', 'card.staff@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('35000000-0000-0000-0000-0000000000e2', 'card.trainer@example.test', now(), '{}', 'authenticated', 'authenticated');
do $$ begin perform set_config('hr.actor_kind', 'admin', true); end $$;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, phone_e164, status) values
 ('45000000-0000-0000-0000-0000000000e1', '35000000-0000-0000-0000-0000000000e1', 'Zz', 'Cardstaff', 'card.staff@example.test', '+61400000001', 'active'),
 ('45000000-0000-0000-0000-0000000000e2', '35000000-0000-0000-0000-0000000000e2', 'Zz', 'Cardtrainer', 'card.trainer@example.test', '+61400000002', 'active');
insert into hr.employment(profile_id, job_title) values ('45000000-0000-0000-0000-0000000000e1', 'Student Support Officer');
insert into hr.staff_roles(profile_id, role, granted_by) values ('45000000-0000-0000-0000-0000000000e2', 'trainer', '35000000-0000-0000-0000-000000000009');
select ok(not has_function_privilege('anon', 'public.business_card_public(text)', 'execute'), 'BUSINESS-CARD: the public card is read only through the check function');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000e2';
select is(public.business_card_mine()->>'on', 'false', 'BUSINESS-CARD: a trainer has no business card until an admin turns it on');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000e1';
select is(public.business_card_mine()->>'on', 'true', 'BUSINESS-CARD: an active employee has a business card');
select is(public.business_card_mine()->'show'->>'mobile', 'false', 'BUSINESS-CARD: the personal mobile is hidden by default');
select is((select count(*)::int from public.business_cards), 1, 'BUSINESS-CARD: a staff member reads only their own card');
select throws_ok($$ select public.business_card_save('{"whatsapp": "call me"}'::jsonb) $$, '23514', null, 'BUSINESS-CARD: a WhatsApp number must be a phone number');
select throws_ok($$ select public.business_card_admin_set('45000000-0000-0000-0000-0000000000e2', 'on', null) $$, '42501', null, 'BUSINESS-CARD: only an admin turns a card on');
select pg_temp.put('bc1', (select slug from public.business_cards where profile_id = '45000000-0000-0000-0000-0000000000e1'));
reset role;
create function pg_temp.bc(k text) returns jsonb language sql as $f$ select public.business_card_public((select v from zz_kv where zz_kv.k = bc.k)) $f$;
select is(pg_temp.bc('bc1')->>'name', 'Zz Cardstaff', 'BUSINESS-CARD: the public card shows the name');
select ok(not (pg_temp.bc('bc1') ? 'mobile'), 'BUSINESS-CARD: a hidden personal mobile is never sent to the public card');
select ok(not (pg_temp.bc('bc1') ?| array['date_of_birth', 'staffNumber', 'profile', 'slug', 'values']), 'BUSINESS-CARD: the public card holds only the allowed fields');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000e1';
select is(public.business_card_save('{"show": {"mobile": true, "email": false}, "whatsapp": "0400 000 003"}'::jsonb)->'show'->>'mobile', 'true', 'BUSINESS-CARD: the person turns their mobile on');
reset role;
select is(pg_temp.bc('bc1')->>'mobile', '+61400000001', 'BUSINESS-CARD: a mobile turned on is shown');
select ok(not (pg_temp.bc('bc1') ? 'email'), 'BUSINESS-CARD: an email turned off is not sent');
select is(pg_temp.bc('bc1')->>'whatsapp', '0400 000 003', 'BUSINESS-CARD: the work WhatsApp number is shown');
select is(public.business_card_public('nope-not-a-card')->>'active', 'false', 'BUSINESS-CARD: an unknown card is not active');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is(public.business_card_admin_set('45000000-0000-0000-0000-0000000000e2', 'on', null)->>'on', 'true', 'BUSINESS-CARD: an admin turns a trainer''s card on');
select throws_ok($$ select public.business_card_admin_set('45000000-0000-0000-0000-0000000000e1', 'off', '') $$, '22023', null, 'BUSINESS-CARD: turning a card off needs a reason');
select is(public.business_card_admin_set('45000000-0000-0000-0000-0000000000e1', 'off', 'Left SLIT (ZZ test)')->>'on', 'false', 'BUSINESS-CARD: an admin turns a card off');
reset role;
select is(pg_temp.bc('bc1')->>'active', 'false', 'BUSINESS-CARD: a card that is off shows no longer active');
select ok(not (pg_temp.bc('bc1') ? 'name'), 'BUSINESS-CARD: ...without the person''s name, only SLIT''s contact');
select is(pg_temp.bc('bc1')->>'active', 'false', 'BUSINESS-CARD: the same link keeps working after a change');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is(public.business_card_admin_set('45000000-0000-0000-0000-0000000000e1', 'default', null)->>'on', 'true', 'BUSINESS-CARD: an admin turns it back on');
reset role;
do $$ begin perform set_config('hr.actor_kind', 'admin', true); end $$;
update hr.staff_profiles set status = 'inactive' where id = '45000000-0000-0000-0000-0000000000e1';
select is(pg_temp.bc('bc1')->>'active', 'false', 'BUSINESS-CARD: when someone leaves, the card is no longer active at once');
select throws_ok($$ update public.business_card_events set reason = 'x' $$, '42501', null, 'BUSINESS-CARD: the card history cannot be changed');
-- STUDENT-LETTERS: requests, approval, making, the public check, cancelling, one email each, and that nobody reads another student's letters.
reset role;
set local session_replication_role = replica;
update public.intake_enrolments set status = 'active', archived_at = null where id = pg_temp.v('ide1');
update public.enrollment_students set email = 'zz.letter1@blackhole.postmarkapp.com', status = 'Active' where id = pg_temp.v('ids1');
set local session_replication_role = origin;
insert into public.certificate_signing_keys(id, kind, certificate, public_jwk, secret_id) select '5e000000-0000-0000-0000-0000000000a1', 'document', 'test', '{}', gen_random_uuid()
 where not exists (select 1 from public.certificate_signing_keys where kind = 'document' and retired_at is null);
select pg_temp.put('lcert', (exists (select 1 from public.course_completions c where c.student_id = pg_temp.v('ids1') and c.kind = 'certificate' and c.revoked_at is null))::text);
select pg_temp.put('lkey', (select id::text from public.certificate_signing_keys where kind = 'document' and retired_at is null limit 1));
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select ok((select bool_and((c->>'available')::boolean) from jsonb_array_elements(public.student_letters_mine()->'choices') c where c->>'type' in ('enrolment', 'holiday', 'bank_address', 'attendance', 'other')),
  'STUDENT-LETTERS: an enrolled student can ask for the standard letters');
select is((select (c->>'available')::boolean from jsonb_array_elements(public.student_letters_mine()->'choices') c where c->>'type' = 'completion'),
  pg_temp.v_text('lcert')::boolean,
  'STUDENT-LETTERS: a completion letter only once the course is completed (a valid Certificate)');
select pg_temp.put('lt1', public.student_letter_request('enrolment', 'For my bank')->>'id');
select is((select status from public.student_letter_requests where id = pg_temp.v('lt1')), 'approved', 'STUDENT-LETTERS: an enrolment letter needs no approval');
select throws_ok($$ select public.student_letter_request('enrolment', null) $$, '23514', null, 'STUDENT-LETTERS: one open request per letter type');
select throws_ok($$ select public.student_letter_request('other', 'x') $$, '23514', null, 'STUDENT-LETTERS: an other letter needs what it should say');
select throws_ok($$ select public.student_letter_request('leave', 'x') $$, '23514', null, 'STUDENT-LETTERS-MORE: a leave letter needs its dates and reason');
select is((select c->>'label' from jsonb_array_elements(public.student_letters_mine()->'choices') c where c->>'type' = 'transcript'), 'Transcript of Competency Record', 'STUDENT-LETTERS-MORE: the transcript is offered');
select pg_temp.put('lt2', public.student_letter_request('attendance', null)->>'id');
select is((select status from public.student_letter_requests where id = pg_temp.v('lt2')), 'requested', 'STUDENT-LETTERS: an attendance letter waits for staff');
select throws_ok($$ select public.student_letter_decide(pg_temp.v('lt2'), true, null, null) $$, '42501', null, 'STUDENT-LETTERS: a student cannot approve a letter');
select throws_ok($$ select public.student_letter_cancel(pg_temp.v('lt1'), 'no reason') $$, '42501', null, 'STUDENT-LETTERS: a student cannot cancel a letter');
select throws_ok($$ insert into public.student_letter_requests(student_id, type, status) values (pg_temp.v('ids1'), 'enrolment', 'ready') $$, '42501', null, 'STUDENT-LETTERS: no direct writes');
select throws_ok($$ select public.student_letter_data(pg_temp.v('lt2')) $$, '23514', null, 'STUDENT-LETTERS: a letter waiting for approval cannot be made');
select pg_temp.put('ld1', public.student_letter_data(pg_temp.v('lt1'))::text);
select ok((pg_temp.v_text('ld1')::jsonb->>'letterNo') ~ '^SL-[0-9]{4}-[0-9]{5}$', 'STUDENT-LETTERS: the letter gets its number');
select ok((pg_temp.v_text('ld1')::jsonb->>'checkCode') ~ '^[A-Za-z0-9_-]{24}$', 'STUDENT-LETTERS: ...and an unguessable check code');
select ok((pg_temp.v_text('ld1')::jsonb->>'checkUrl') like '%/check-letter/' || (pg_temp.v_text('ld1')::jsonb->>'checkCode'), 'STUDENT-LETTERS: the QR address is the public check page');
select is((pg_temp.v_text('ld1')::jsonb->'values'->'letter.student_name'->>'value'), 'ZZ Cert Partial', 'STUDENT-LETTERS: the letter fills from the student record');
select ok(not (pg_temp.v_text('ld1')::jsonb->'values') ?| array['letter.date_of_birth', 'letter.usi', 'letter.visa'], 'STUDENT-LETTERS: no date of birth, USI or visa');
select is((public.student_letter_data(pg_temp.v('lt1'))->>'letterNo'), pg_temp.v_text('ld1')::jsonb->>'letterNo', 'STUDENT-LETTERS: making it again keeps the same number');
-- PRINTED-VERSION: a letter prints the version it is made from; the next one, after a new version, prints the new number
reset role;
update hr.sign_templates set footer_html = '<p>ENROLMENT LETTER | Version {{document.version}} | Page {{page.number}}</p>', version = version + 1 where category = 'enrolment_letter' and status = 'active' and deleted_at is null;
select pg_temp.put('pv1', (select version_major || '.' || version_minor || '/' || version_major || '.' || (version_minor + 1) from hr.sign_templates where category = 'enrolment_letter' and status = 'active' and deleted_at is null));
set local role authenticated;
select pg_temp.put('pv2', public.student_letter_data(pg_temp.v('lt1'))->'template'->>'footerHtml');
reset role;
update hr.sign_templates set title = title || ' ', version = version + 1 where category = 'enrolment_letter' and status = 'active' and deleted_at is null;
set local role authenticated;
select is(pg_temp.v_text('pv2'), '<p>ENROLMENT LETTER | Version ' || split_part(pg_temp.v_text('pv1'), '/', 1) || ' | Page {{page.number}}</p>', 'PRINTED-VERSION: a letter prints the version it is made from');
select is(public.student_letter_data(pg_temp.v('lt1'))->'template'->>'footerHtml', '<p>ENROLMENT LETTER | Version ' || split_part(pg_temp.v_text('pv1'), '/', 2) || ' | Page {{page.number}}</p>', 'PRINTED-VERSION: ...and after a new version, the new number');
-- another student and an agent
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d4';
select is((select count(*)::int from public.student_letter_requests), 0, 'STUDENT-LETTERS: another student reads none of these requests');
select is((select count(*)::int from public.student_letter_events), 0, 'STUDENT-LETTERS: ...nor their history');
select throws_ok($$ select public.student_letter_data(pg_temp.v('lt1')) $$, 'P0002', null, 'STUDENT-LETTERS: ...cannot make their letter');
select throws_ok($$ select public.student_letter_get(pg_temp.v('lt1')) $$, 'P0002', null, 'STUDENT-LETTERS: ...cannot open their letter');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.student_letter_requests), 0, 'STUDENT-LETTERS: an agent reads none of these');
select throws_ok($$ select public.student_letters_mine() $$, '42501', null, 'STUDENT-LETTERS: an agent has no Letters');
select throws_ok($$ select public.student_letters_staff('all', null) $$, '42501', null, 'STUDENT-LETTERS: an agent cannot list letter requests');
-- the signing function stores it
reset role; set local role service_role;
select throws_ok($$ select public.student_letter_store('35000000-0000-0000-0000-0000000000d1', pg_temp.v('lt2'), encode(convert_to('%PDF-1.4 ' || repeat('x', 200), 'utf8'), 'base64'), encode(sha256(convert_to('%PDF-1.4 ' || repeat('x', 200), 'utf8')), 'hex'), pg_temp.v('lkey')::uuid) $$,
  '23514', null, 'STUDENT-LETTERS: an unapproved letter cannot be stored');
select throws_ok($$ select public.student_letter_store('35000000-0000-0000-0000-0000000000d1', pg_temp.v('lt1'), encode(convert_to('%PDF-1.4 ' || repeat('x', 200), 'utf8'), 'base64'), repeat('0', 64), pg_temp.v('lkey')::uuid) $$,
  '22023', null, 'STUDENT-LETTERS: a file that does not match its SHA-256 is refused');
select ok((public.student_letter_store('35000000-0000-0000-0000-0000000000d1', pg_temp.v('lt1'), encode(convert_to('%PDF-1.4 ' || repeat('x', 200), 'utf8'), 'base64'), encode(sha256(convert_to('%PDF-1.4 ' || repeat('x', 200), 'utf8')), 'hex'), pg_temp.v('lkey')::uuid)->>'stored')::boolean,
  'STUDENT-LETTERS: the signed letter is stored');
reset role;
select is((select status from public.student_letter_requests where id = pg_temp.v('lt1')), 'ready', 'STUDENT-LETTERS: the letter is ready');
select is((select count(*)::int from public.notification_deliveries where event = 'student_letter_ready' and recipient_email = 'zz.letter1@blackhole.postmarkapp.com'), 1, 'STUDENT-LETTERS: exactly one email when it is ready');
select is((select string_agg(action, ',' order by at, id) from public.student_letter_events where request_id = pg_temp.v('lt1')), 'requested,made,emailed', 'STUDENT-LETTERS: the history keeps every step');
-- the public check
set local role anon;
select is((select array_agg(k order by k) from jsonb_object_keys(public.student_letter_check(pg_temp.v_text('ld1')::jsonb->>'checkCode')) k), array['issued', 'name', 'type', 'valid'],
  'STUDENT-LETTERS: the public check returns only valid, type, date issued and name');
select is(public.student_letter_check(pg_temp.v_text('ld1')::jsonb->>'checkCode')->>'valid', 'true', 'STUDENT-LETTERS: a ready letter checks valid');
select is(public.student_letter_check(overlay(pg_temp.v_text('ld1')::jsonb->>'checkCode' placing (case when substr(pg_temp.v_text('ld1')::jsonb->>'checkCode', 1, 1) = 'A' then 'B' else 'A' end) from 1 for 1)), '{"valid": false}'::jsonb,
  'STUDENT-LETTERS: an altered code is Not valid, with nothing else');
select is(public.student_letter_check('AAAAAAAAAAAAAAAAAAAAAAAA'), '{"valid": false}'::jsonb, 'STUDENT-LETTERS: a guessed code is Not valid');
select is(public.student_letter_check(pg_temp.v_text('ld1')::jsonb->>'letterNo'), '{"valid": false}'::jsonb, 'STUDENT-LETTERS: the printed number alone does not check');
select throws_ok($$ select public.student_letter_get(pg_temp.v('lt1')) $$, '42501', null, 'STUDENT-LETTERS: the public cannot open a letter');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select ok(length(public.student_letter_get(pg_temp.v('lt1'))->>'content') > 100, 'STUDENT-LETTERS: the student opens their own ready letter');
-- staff: refuse, approve, cancel
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select ok(pg_temp.v('ids1')::uuid = any (public.student_letters_waiting()), 'STUDENT-LETTERS: a waiting request is in staff Needs attention');
-- DYNAMIC-DOCUMENTS release 4: a letter that asks staff a question waits for the answer
reset role;
create temp table att_was as select id, body_html from hr.sign_templates where category = 'attendance_letter' and is_default and deleted_at is null and status = 'active';
grant select on att_was to authenticated;
update hr.sign_templates set body_html = body_html || '<p>Room: {{x_room}}</p>' where id = (select id from att_was);
select ok(skyline_private.student_letter_needs_approval('attendance') and not skyline_private.student_letter_needs_approval('enrolment'), 'DYNAMIC-DOCUMENTS letters: the other letters wait for nobody');
set local role authenticated;
select is(public.student_letter_staff_open(pg_temp.v('lt2'))->'form'->'added'->0->>'label', 'Room', 'DYNAMIC-DOCUMENTS letters: staff see the question');
select throws_ok($$ select public.student_letter_decide(pg_temp.v('lt2'), true, null, null) $$, '23514', 'Answer the letter''s questions first.', 'DYNAMIC-DOCUMENTS letters: approval waits for the answer');
select is(public.student_letter_answers_save(pg_temp.v('lt2'), '{"x_room":"B12"}')->>'missing', '[]', 'DYNAMIC-DOCUMENTS letters: staff answer it');
select is(public.student_letter_staff_open(pg_temp.v('lt2'))->'answers'->>'x_room', 'B12', 'DYNAMIC-DOCUMENTS letters: the answer is kept on the request');
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select throws_ok($$ select public.student_letter_answers_save(pg_temp.v('lt2'), '{"x_room":"C1"}') $$, '42501', null, 'DYNAMIC-DOCUMENTS letters: a student cannot answer');
select ok(not (public.student_letters_mine()::text like '%Room%' or public.student_letters_mine()::text like '%B12%'), 'DYNAMIC-DOCUMENTS letters: ...and does not see the question or the answer');
reset role;
update hr.sign_templates set body_html = (select body_html from att_was) where id = (select id from att_was);
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ select public.student_letter_decide(pg_temp.v('lt2'), false, '', null) $$, '23514', null, 'STUDENT-LETTERS: a refusal needs a reason');
select is(public.student_letter_decide(pg_temp.v('lt2'), false, 'No classes recorded yet', null)->>'status', 'refused', 'STUDENT-LETTERS: staff refuse with a reason');
reset role;
select is((select count(*)::int from public.notification_deliveries where event = 'student_letter_refused' and recipient_email = 'zz.letter1@blackhole.postmarkapp.com'), 1, 'STUDENT-LETTERS: exactly one email when refused');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ select public.student_letter_decide(pg_temp.v('lt2'), true, null, null) $$, '23514', null, 'STUDENT-LETTERS: an answered request cannot be answered again');
select throws_ok($$ select public.student_letter_cancel(pg_temp.v('lt1'), '') $$, '23514', null, 'STUDENT-LETTERS: cancelling needs a reason');
select is(public.student_letter_cancel(pg_temp.v('lt1'), 'Issued with the wrong course')->>'status', 'cancelled', 'STUDENT-LETTERS: staff cancel a letter');
select ok(length(public.student_letter_get(pg_temp.v('lt1'))->>'content') > 100, 'STUDENT-LETTERS: staff still open a cancelled letter');
reset role; set local role anon;
select is(public.student_letter_check(pg_temp.v_text('ld1')::jsonb->>'checkCode'), '{"valid": false}'::jsonb, 'STUDENT-LETTERS: a cancelled letter is Not valid');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select throws_ok($$ select public.student_letter_get(pg_temp.v('lt1')) $$, 'P0002', null, 'STUDENT-LETTERS: the student cannot open a cancelled letter');
select ok(public.student_my_attendance() ? 'counts', 'STUDENT-LETTERS: My attendance still answers (one shared calculation)');
reset role;
select is((select count(*)::int from public.notification_deliveries where event like 'student_letter_%' and recipient_email = 'zz.letter1@blackhole.postmarkapp.com'), 2, 'STUDENT-LETTERS: cancelling sends no email');
select throws_ok($$ update public.student_letter_events set note = 'x' $$, '42501', null, 'STUDENT-LETTERS: the letter history cannot be changed');
select throws_ok($$ delete from public.student_letter_events $$, '42501', null, 'STUDENT-LETTERS: ...or deleted');
reset role;
select pg_temp.put('ids1name', (select btrim(concat_ws(' ', coalesce(nullif(btrim(details->>'preferred_name'), ''), nullif(btrim(details->>'first_name'), '')), nullif(btrim(details->>'last_name'), ''))) from public.enrollment_students where id = pg_temp.v('ids1')));
-- CAREER-BUILDER: the career profile is the student's own, filled from Skyline, never holds private identity data; Switch view cannot change it.
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is(public.career_profile_mine()->'skyline'->'contact'->>'name', pg_temp.v_text('ids1name'), 'CAREER-BUILDER: the name comes from Skyline (first and last name)');
select ok(jsonb_array_length(public.career_profile_mine()->'skyline'->'courses') >= 1, 'CAREER-BUILDER: the student''s SLIT course is filled in');
select is((select c->>'status' from jsonb_array_elements(public.career_profile_mine()->'skyline'->'courses') c where c->>'enrolmentId' = pg_temp.v_text('ide1')), 'in_progress',
  'CAREER-BUILDER: the current course is in progress');
select ok((select bool_and(u ? 'code' and u ? 'name' and not (u ? 'outcome')) from jsonb_array_elements(public.career_profile_mine()->'skyline'->'courses') c, jsonb_array_elements(c->'finishedUnits') u) is not false,
  'CAREER-BUILDER: finished units show only their code and name');
select is(public.career_profile_mine()->'profile', '{}'::jsonb, 'CAREER-BUILDER: a new profile starts empty');
select is(public.career_profile_save('{"about": {"text": "Keen carpentry student."}, "skills": [{"name": "Measuring"}], "contact": {"suburb": "Footscray"}}')->>'saved', 'true',
  'CAREER-BUILDER: the student saves their profile');
select is(public.career_profile_mine()->'profile'->'about'->>'text', 'Keen carpentry student.', 'CAREER-BUILDER: ...and reads it back');
select is((select count(*)::int from public.career_profiles), 1, 'CAREER-BUILDER: the student reads only their own row');
select throws_ok($$ select public.career_profile_save('{"contact": {"dob": "2000-01-01"}}') $$, '23514', null, 'CAREER-BUILDER: a date of birth is refused');
select throws_ok($$ select public.career_profile_save('{"work": [{"role": "x", "visa_status": "500"}]}') $$, '23514', null, 'CAREER-BUILDER: a visa is refused, even deep inside');
select throws_ok($$ select public.career_profile_save('{"contact": {"USI": "ABC"}}') $$, '23514', null, 'CAREER-BUILDER: a USI is refused');
select throws_ok($$ select public.career_profile_save('{"extra": 1}') $$, '22023', null, 'CAREER-BUILDER: unknown parts are refused');
select throws_ok($$ select public.career_profile_save(jsonb_build_object('skills', (select jsonb_agg(jsonb_build_object('name', 'S' || g)) from generate_series(1, 31) g))) $$, '23514', null,
  'CAREER-BUILDER: at most 30 entries in a list');
select throws_ok($$ select public.career_profile_save(jsonb_build_object('about', jsonb_build_object('text', repeat('a', 2001)))) $$, '23514', null, 'CAREER-BUILDER: one text is at most 2,000 characters');
select throws_ok($$ insert into public.career_profiles(student_id, data) values (pg_temp.v('ids1'), '{}') $$, '42501', null, 'CAREER-BUILDER: no direct writes');
select throws_ok($$ update public.career_profiles set data = '{}' $$, '42501', null, 'CAREER-BUILDER: ...and no direct changes');
-- CAREER-GUIDED (owner 2026-12-23): no AI use before the student's own yes.
select is(public.career_profile_mine()->'aiHelp', 'null'::jsonb, 'CAREER-GUIDED: AI help is not chosen yet');
select throws_ok($$ select public.career_ai_context() $$, '55000', null, 'CAREER-GUIDED: nothing goes to AI before the student says yes');
select is(public.career_ai_choice_set(false)->>'aiHelp', 'false', 'CAREER-GUIDED: No thanks is remembered');
select throws_ok($$ select public.career_ai_context() $$, '55000', null, 'CAREER-GUIDED: ...and nothing goes to AI after No thanks');
select is(public.career_ai_choice_set(true)->>'aiHelp', 'true', 'CAREER-GUIDED: the student can change their mind');
select is(public.career_profile_mine()->>'aiHelp', 'true', 'CAREER-GUIDED: ...and the screen knows');
select throws_ok($$ select * from public.career_ai_choices $$, '42501', null, 'CAREER-GUIDED: the choices are not read directly');
select is(public.career_profile_mine()->'answers', '{}'::jsonb, 'CAREER-GUIDED: no answers yet');
select is(public.career_answers_draft('{"had": "no", "at": {"step": "had", "job": 0}}')->>'kept', 'true', 'CAREER-GUIDED: an answer is kept');
select is(public.career_answers_draft('{"tools": {"pick": ["Drill"], "own": ""}}')->>'kept', 'true', 'CAREER-GUIDED: ...and the next one');
select is(public.career_profile_mine()->'answers'->>'had', 'no', 'CAREER-GUIDED: ...without wiping the first (another device reads both)');
select is(public.career_profile_mine()->'profile'->'about'->>'text', 'Keen carpentry student.', 'CAREER-GUIDED: answers do not change the saved profile');
select throws_ok($$ select public.career_answers_draft('{"visa": "500"}') $$, '22023', null, 'CAREER-GUIDED: only the resume questions');
select throws_ok($$ select public.career_answers_draft('{"jobs": [{}, {}, {}, {}, {}]}') $$, '23514', null, 'CAREER-GUIDED: at most four jobs');
select throws_ok($$ select public.career_answers_draft(jsonb_build_object('course', jsonb_build_object('text', repeat('a', 2001)))) $$, '23514', null, 'CAREER-GUIDED: one answer is at most 2,000 characters');
select throws_ok($$ select * from public.career_answers $$, '42501', null, 'CAREER-GUIDED: the answers are not read directly');
reset role;
select is((select details->>'au_suburb' is distinct from 'Footscray' from public.enrollment_students where id = pg_temp.v('ids1')), true,
  'CAREER-BUILDER: the official student record is untouched by a profile save');
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d4';
select is((select count(*)::int from public.career_profiles), 0, 'CAREER-BUILDER: another student reads none of it');
select is(public.career_profile_mine()->'profile', '{}'::jsonb, 'CAREER-BUILDER: another student gets only their own (empty) profile');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.career_profiles), 0, 'CAREER-BUILDER: an agent reads none of it');
select throws_ok($$ select public.career_profile_mine() $$, '42501', null, 'CAREER-BUILDER: an agent has no career builder');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select count(*)::int from public.career_profiles), 0, 'CAREER-BUILDER: staff read none of it (private until shared)');
reset role; set local role anon;
select throws_ok($$ select public.career_profile_mine() $$, '42501', null, 'CAREER-BUILDER: the public has no access');
-- COMPLIANCE-MODULE section 2: policy files (bucket compliance-policies)
reset role; select set_config('request.jwt.claims', '', true);
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
create temp table zz_pol on commit drop as select public.compliance_policy_save('{"title": "ZZ Storage Policy", "area": "qa2", "ownerName": "ZZ Owner"}') as pid;
grant select on zz_pol to authenticated, anon;
create temp table zz_polv on commit drop as select id as vid, policy_id as pid from public.compliance_policy_versions where policy_id = (select pid from zz_pol);
grant select on zz_polv to authenticated, anon;
select lives_ok($$ insert into storage.objects(bucket_id, name, metadata) select 'compliance-policies', pid || '/' || vid || '/p.pdf', '{"mimetype":"application/pdf","size":900}' from zz_polv $$, 'POLICIES: an admin adds a file to a draft');
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-policies', pid || '/' || gen_random_uuid() || '/p.pdf' from zz_polv $$, '42501', null, 'POLICIES: a file goes only into a draft''s own folder');
select lives_ok($$ select public.compliance_policy_draft_set((select vid from zz_polv), (select pid || '/' || vid || '/p.pdf' from zz_polv), 'First') $$, 'POLICIES: the draft takes the file');
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-policies' and name like (select pid::text from zz_pol) || '/%'), 1, 'POLICIES: Compliance staff read the draft file');
update storage.objects set name = name || 'x' where bucket_id = 'compliance-policies';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-policies' and name like (select pid::text from zz_pol) || '/%x'), 0, 'POLICIES: nobody renames or replaces a policy file');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-policies' and name like (select pid::text from zz_pol) || '/%'), 0, 'POLICIES: a student reads no draft policy file');
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-policies', pid || '/' || vid || '/s.pdf' from zz_polv $$, '42501', null, 'POLICIES: a student cannot add a policy file');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d2';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-policies' and name like (select pid::text from zz_pol) || '/%'), 0, 'POLICIES: other staff read no draft policy file');
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-policies', pid || '/' || vid || '/t.pdf' from zz_polv $$, '42501', null, 'POLICIES: other staff cannot add a policy file');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-policies' and name like (select pid::text from zz_pol) || '/%'), 0, 'POLICIES: an agent reads no draft policy file');
reset role; set local role anon;
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-policies-public', pid || '/' || vid || '/p.pdf' from zz_polv $$, '42501', null, 'POLICIES: a draft never goes on the website');
select lives_ok($$ select public.compliance_policy_send((select vid from zz_polv)); select public.compliance_policy_approve((select vid from zz_polv), repeat('A', 200)) $$, 'POLICIES: the admin sends and approves it');
reset role; set local role anon;
select is(public.compliance_policy_public('zz-storage-policy')->>'state', 'none', 'POLICIES: the public link waits for the website copy');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-policies-public', pid || '/' || vid || '/p.pdf' from zz_polv $$, '42501', null, 'POLICIES: a student cannot put a file on the website');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-policies-public', pid || '/' || vid || '/other.pdf' from zz_polv $$, '42501', null, 'POLICIES: only the current version''s own file goes on the website');
select lives_ok($$ insert into storage.objects(bucket_id, name, metadata) select 'compliance-policies-public', pid || '/' || vid || '/p.pdf', '{"mimetype":"application/pdf","size":900}' from zz_polv $$, 'POLICIES: the approver puts the current version on the website');
select ok(not ((select pid::text from zz_pol) = any(public.compliance_policy_unpublished())), 'POLICIES: once copied, the policy no longer waits for its website copy');
reset role; set local role anon;
select is(public.compliance_policy_public('zz-storage-policy')->>'state', 'current', 'POLICIES: the public link finds the current version');
select throws_ok($$ select public.compliance_policy_save('{"title": "ZZ Anon"}') $$, '42501', null, 'POLICIES: the public cannot add a policy');
reset role;
-- COMPLIANCE-MODULE section 4: self-assurance pack files (bucket compliance-packs, stored only by the server)
reset role; select set_config('request.jwt.claims', '', true);
create temp table zz_pack on commit drop as select gen_random_uuid() as id;
grant select on zz_pack to authenticated, anon;
insert into public.compliance_packs(id, period_from, period_to, areas, built_by_name) select id, current_date - 30, current_date, array['qa1'], 'ZZ' from zz_pack;
insert into storage.objects(bucket_id, name, metadata) select 'compliance-packs', id || '/' || repeat('c', 64) || '.pdf', '{"mimetype":"application/pdf","size":900}' from zz_pack;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-packs' and name like (select id::text from zz_pack) || '/%'), 1, 'PACK: an admin opens a pack file');
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-packs', id || '/' || repeat('d', 64) || '.pdf' from zz_pack $$, '42501', null, 'PACK: only the server stores pack files');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-packs'), 0, 'PACK: a student opens no pack file');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d2';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-packs'), 0, 'PACK: other staff open no pack file');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-packs'), 0, 'PACK: an agent opens no pack file');
reset role; set local role anon;
select throws_ok($$ select count(*) from storage.objects where bucket_id = 'compliance-packs' $$, '42501', null, 'PACK: the public opens no pack file');
reset role;
-- COMPLIANCE-MODULE section 5: third-party agreement files (bucket compliance-third-parties, the party's own folder, Admin / RTO Manager add)
reset role; select set_config('request.jwt.claims', '', true);
create temp table zz_tp on commit drop as select gen_random_uuid() as id;
grant select on zz_tp to authenticated, anon;
insert into public.compliance_third_parties(id, kind, name, services, monitor_name, next_review_on) select id, 'delivery_partner', 'ZZ Storage Partner', 'ZZ delivers', 'ZZ Monitor', current_date + 30 from zz_tp;
insert into storage.objects(bucket_id, name, metadata) select 'compliance-third-parties', id || '/a.pdf', '{"mimetype":"application/pdf","size":900}' from zz_tp;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-third-parties' and name like (select id::text from zz_tp) || '/%'), 1, 'THIRD-PARTIES: an admin opens an agreement file');
select lives_ok($$ insert into storage.objects(bucket_id, name, owner) select 'compliance-third-parties', id || '/b.pdf', auth.uid() from zz_tp $$, 'THIRD-PARTIES: an admin adds an agreement in the party''s folder');
select throws_ok($$ insert into storage.objects(bucket_id, name) values ('compliance-third-parties', gen_random_uuid() || '/c.pdf') $$, '42501', null, 'THIRD-PARTIES: no file outside a third party''s folder');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-third-parties'), 0, 'THIRD-PARTIES: a student opens no agreement file');
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-third-parties', id || '/d.pdf' from zz_tp $$, '42501', null, 'THIRD-PARTIES: a student adds no agreement file');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d2';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-third-parties'), 0, 'THIRD-PARTIES: other staff open no agreement file');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-third-parties'), 0, 'THIRD-PARTIES: an agent opens no agreement file');
reset role; set local role anon;
select throws_ok($$ select count(*) from storage.objects where bucket_id = 'compliance-third-parties' $$, '42501', null, 'THIRD-PARTIES: the public opens no agreement file');
reset role;
-- COMPLIANCE-MODULE section 8: More register files (bucket compliance-more, the record's own folder, Admin / RTO Manager add)
reset role; select set_config('request.jwt.claims', '', true);
create temp table zz_mo on commit drop as select gen_random_uuid() as id;
grant select on zz_mo to authenticated, anon;
insert into public.compliance_more_records(id, kind, on_date, attendees) select id, 'meeting', current_date, 'ZZ Storage attendees' from zz_mo;
insert into storage.objects(bucket_id, name, metadata) select 'compliance-more', id || '/minutes.pdf', '{"mimetype":"application/pdf","size":900}' from zz_mo;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-more' and name like (select id::text from zz_mo) || '/%'), 1, 'MORE: an admin opens a register file');
select lives_ok($$ insert into storage.objects(bucket_id, name, owner) select 'compliance-more', id || '/b.pdf', auth.uid() from zz_mo $$, 'MORE: an admin adds a file in the record''s folder');
select throws_ok($$ insert into storage.objects(bucket_id, name) values ('compliance-more', gen_random_uuid() || '/c.pdf') $$, '42501', null, 'MORE: no file outside a record''s folder');
update storage.objects set name = name || '.x' where bucket_id = 'compliance-more';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-more' and name like '%.x'), 0, 'MORE: a file is never renamed or replaced');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-more'), 0, 'MORE: a student opens no register file');
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'compliance-more', id || '/d.pdf' from zz_mo $$, '42501', null, 'MORE: a student adds no register file');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d2';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-more'), 0, 'MORE: other staff open no register file');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from storage.objects where bucket_id = 'compliance-more'), 0, 'MORE: an agent opens no register file');
reset role; set local role anon;
select throws_ok($$ select count(*) from storage.objects where bucket_id = 'compliance-more' $$, '42501', null, 'MORE: the public opens no register file');
reset role;
-- STUDENT-BOARD: ad photos (bucket board-photos): read only by people who may see the ad, never written from the browser
reset role; select set_config('request.jwt.claims', '', true);
create temp table zz_bp on commit drop as select gen_random_uuid() as id;
grant select on zz_bp to authenticated, anon;
insert into public.board_settings(tenant_id, enabled, safety_person, safety_phone, after_hours) values (current_setting('zz.slit')::uuid, true, 'Zz', '1', 'Zz') on conflict (tenant_id) do update set enabled = true;
insert into public.board_ads(id, kind, category, title, staff_user, status, ends_on, photo_path) select id, 'job', 'jobs', 'ZZ storage job', null, 'removed', current_date + 5, 'main/' || id || '/5b0000ef-0000-0000-0000-000000000002.jpg' from zz_bp;
update public.board_ads set status = 'live', past_student = true where id = (select id from zz_bp);
insert into storage.objects(bucket_id, name, metadata) select 'board-photos', 'main/' || id || '/5b0000ef-0000-0000-0000-000000000002.jpg', '{"mimetype":"image/jpeg","size":900}' from zz_bp;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select count(*)::int from storage.objects where bucket_id = 'board-photos'), 1, 'BOARD: an admin opens an ad photo');
select throws_ok($$ insert into storage.objects(bucket_id, name) select 'board-photos', 'main/' || id || '/5b0000ef-0000-0000-0000-000000000003.jpg' from zz_bp $$, '42501', null, 'BOARD: nobody writes a photo from the browser');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is((select count(*)::int from storage.objects where bucket_id = 'board-photos'), 1, 'BOARD: a current student opens the photo of a live ad');
reset role; update public.board_ads set hidden = true where id = (select id from zz_bp); set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
select is((select count(*)::int from storage.objects where bucket_id = 'board-photos'), 0, 'BOARD: a student opens no photo of an ad that is not on the board');
reset role; set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from storage.objects where bucket_id = 'board-photos'), 0, 'BOARD: an agent opens no photo');
reset role; set local role anon;
select throws_ok($$ select count(*) from storage.objects where bucket_id = 'board-photos' $$, '42501', null, 'BOARD: the public opens no photo');
reset role;
update public.board_settings set enabled = false where tenant_id = current_setting('zz.slit')::uuid;
set local role authenticated;
set local request.jwt.claim.sub = '35000000-0000-0000-0000-000000000009';
select is((select count(*)::int from storage.objects where bucket_id = 'board-photos'), 0, 'BOARD: with the board off nobody opens a photo');
reset role;
-- Switch view
reset role;
insert into public.admin_view_events(admin_auth_user, admin_name, kind, target_auth_user, target_name, target_type)
values ('35000000-0000-0000-0000-000000000009', 'Storage Admin', 'student', '35000000-0000-0000-0000-0000000000d1', 'ZZ Cert Partial', 'student');
insert into auth.sessions(id, user_id, created_at, updated_at) values ('5e550000-0000-4000-8000-0000000000c1', '35000000-0000-0000-0000-0000000000d1', now(), now());
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "35000000-0000-0000-0000-0000000000d1", "role": "authenticated", "session_id": "5e550000-0000-4000-8000-0000000000c1"}', true);
set local request.jwt.claim.sub = '35000000-0000-0000-0000-0000000000d1';
-- CAREER-WRITER (owner 2026-12-23: "allow me to edit full resume"): an admin in Switch view edits the profile; the write is logged.
select is(public.career_profile_mine()->>'readOnly', 'false', 'CAREER-WRITER: Switch view may edit the profile');
select is(public.career_profile_mine()->>'switchView', 'true', 'CAREER-WRITER: ...and the screen says it is Switch view');
select is(public.career_profile_save('{"about": {"text": "changed"}, "design": "site", "linkedin": {"headline": "Carpentry student"}}')->>'saved', 'true', 'CAREER-WRITER: Switch view saves, with design and LinkedIn');
select throws_ok($$ select public.career_profile_save('{"design": "fancy"}') $$, '23514', null, 'CAREER-WRITER: only the known resume designs');
select is(public.career_profile_save('{"about": {"text": "changed"}, "design": "nightpanel", "colour": "blue", "letters": [{"id": "1", "job": "Cook", "text": "x", "design": "warmstart"}]}')->>'saved', 'true', 'CAREER-GUIDED: a new design, a colour and a cover letter are saved');
select throws_ok($$ select public.career_profile_save('{"colour": "pink"}') $$, '23514', null, 'CAREER-GUIDED: only the known colours');
select throws_ok($$ select public.career_profile_save('{"letters": [{"design": "fancy"}]}') $$, '23514', null, 'CAREER-GUIDED: only the known letter designs');
select throws_ok($$ select public.career_profile_save(jsonb_build_object('letters', (select jsonb_agg(jsonb_build_object('id', g)) from generate_series(1, 11) g))) $$, '23514', null, 'CAREER-GUIDED: at most 10 cover letters');
select throws_ok($$ select public.career_profile_save('{"letters": [{"passport": "x"}]}') $$, '23514', null, 'CAREER-GUIDED: no identity details in a letter');
select throws_ok($$ select public.career_ai_choice_set(true) $$, '42501', null, 'CAREER-GUIDED: an admin in Switch view never answers for the student');
select is(public.career_ai_context()->'profile'->'about'->>'text', 'changed', 'CAREER-WRITER: the AI context holds the profile');
select ok(not (public.career_ai_context()->'profile' ?| array['contact', 'referees', 'linkedin', 'design', 'hiddenCourses', 'letters', 'colour']), 'CAREER-WRITER: ...never contact details or referees');
select ok(public.career_profile_mine()->'profile' ? 'letters', 'CAREER-GUIDED: the letters are kept with the profile');
select ok(jsonb_array_length(public.career_ai_context()->'courses') >= 1, 'CAREER-WRITER: ...and the student''s SLIT course');
select is((public.career_ai_context()->>'usesLeft')::int, 16, 'CAREER-WRITER: each AI write counts (20 a day)');
select ok(public.career_ai_context()->'names' ? pg_temp.v_text('ids1name'), 'CAREER-GUIDED: the function gets the names it must take out of typed text');
select throws_ok($$ select public.career_ai_context() from generate_series(1, 20) $$, '54000', null, 'CAREER-WRITER: the 21st AI write in a day is refused');
reset role;
select ok(exists (select 1 from public.admin_view_writes w where w.table_name = 'public.career_profiles'), 'CAREER-WRITER: the Switch view edit is logged');
set local role authenticated;
reset role;
select set_config('request.jwt.claims', '', true);
-- ---------------------------------------------------------------- MULTI-COURSE MC-2 (20261223260000): agency per Qualification
-- Two made-up agencies (A = the storage fixture business, B = ZZ Agency B), one made-up student with two courses of one application.
reset role;
select set_config('request.jwt.claims', '', true);
create function pg_temp.mc_as(p uuid) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', p::text, true);
  execute 'set local role authenticated';
end $f$;
create function pg_temp.mc_try(p_sql text) returns text language plpgsql as $f$
begin execute p_sql; return 'ok'; exception when others then return 'refused ' || sqlstate; end $f$;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('3a000000-0000-0000-0000-0000000000b2', 'mc.agentb@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('3a000000-0000-0000-0000-0000000000e1', 'mc.student@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.agencies(id, name, code, status) values ('1a000000-0000-0000-0000-0000000000b2', 'ZZ Agency B', 'P2-MCB', 'Active');
insert into public.business_documents(business_id, kind, file_name, storage_path)
  select id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || id::text || '/agreement.pdf' from public.agencies
   where id = '1a000000-0000-0000-0000-0000000000b2' and not exists (select 1 from public.business_documents d where d.business_id = '1a000000-0000-0000-0000-0000000000b2');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('2a000000-0000-0000-0000-0000000000b2', '3a000000-0000-0000-0000-0000000000b2', 'ZZ Agent B', 'mc.agentb@example.test'),
 ('2a000000-0000-0000-0000-0000000000e1', '3a000000-0000-0000-0000-0000000000e1', 'ZZ MC Student', 'mc.student@example.test');
insert into public.agency_memberships(user_id, agency_id, role) values ('2a000000-0000-0000-0000-0000000000b2', '1a000000-0000-0000-0000-0000000000b2', 'agent');
set local session_replication_role = replica;
insert into public.agents(business_id, profile_id, full_name, email, status) values
 ('15000000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000001', 'Storage agent', 'storage@example.test', 'Active'),
 ('1a000000-0000-0000-0000-0000000000b2', '2a000000-0000-0000-0000-0000000000b2', 'ZZ Agent B', 'mc.agentb@example.test', 'Active') on conflict (profile_id, business_id) do nothing;
create temp table mc_ids on commit drop as select 'A'::text k, (select id from public.agents where profile_id = '25000000-0000-0000-0000-000000000001') v
  union all select 'B', (select id from public.agents where profile_id = '2a000000-0000-0000-0000-0000000000b2');
grant select on mc_ids to public;
insert into public.enrollment_students(id, agency_id, agent_id, full_name, email, phone) values
 ('5a000000-0000-0000-0000-0000000000e1', '15000000-0000-0000-0000-000000000001', (select v from mc_ids where k = 'A'), 'ZZ MC Student', 'mc.student@example.test', '0400000001');
insert into public.agency_memberships(user_id, agency_id, role, student_id, status) values
 ('2a000000-0000-0000-0000-0000000000e1', '15000000-0000-0000-0000-000000000001', 'student', '5a000000-0000-0000-0000-0000000000e1', 'Active');
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, student_id, status) values
 ('4a000000-0000-0000-0000-0000000000e1', '15000000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-0000000000e1', 'enrolled');
insert into public.acm_attributions(application_id, agency_id, consultant_profile_id, source, assigned_at) values
 ('4a000000-0000-0000-0000-0000000000e1', '15000000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000001', 'application', now() - interval '30 days');
insert into public.cms_courses(id, slug, code, name, status, mode) values ('course-p2-mc2', 'p2-mc2', 'P2M201', 'ZZ Second Course', 'Published', 'Face to Face');
insert into public.course_intakes(id, course_id, start_date, label, study_load) values
 ('7aaa0000-0000-0000-0000-0000000000e1', 'course-p2-storage', current_date - 10, 'ZZ MC intake 1', 'coe'),
 ('7aaa0000-0000-0000-0000-0000000000e2', 'course-p2-mc2', current_date + 300, 'ZZ MC intake 2', 'coe');
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on, application_id, agency_id, agent_id) values
 ('79aa0000-0000-0000-0000-0000000000e1', '7aaa0000-0000-0000-0000-0000000000e1', '5a000000-0000-0000-0000-0000000000e1', 'course-p2-storage', 'CoE', 'active', current_date, '4a000000-0000-0000-0000-0000000000e1', '15000000-0000-0000-0000-000000000001', (select v from mc_ids where k = 'A')),
 ('79aa0000-0000-0000-0000-0000000000e2', '7aaa0000-0000-0000-0000-0000000000e2', '5a000000-0000-0000-0000-0000000000e1', 'course-p2-mc2', 'CoE', 'tentative', current_date, '4a000000-0000-0000-0000-0000000000e1', '15000000-0000-0000-0000-000000000001', (select v from mc_ids where k = 'A'));
insert into public.intake_enrolment_documents(id, enrolment_id, kind, title, file_name, mime_type, content, copy_state, student_visible) values
 ('7daa0000-0000-0000-0000-0000000000e1', '79aa0000-0000-0000-0000-0000000000e1', 'coe', 'CoE course 1', 'coe1.pdf', 'application/pdf', '\x25504446', 'copied', true),
 ('7daa0000-0000-0000-0000-0000000000e2', '79aa0000-0000-0000-0000-0000000000e2', 'coe', 'CoE course 2', 'coe2.pdf', 'application/pdf', '\x25504446', 'copied', true);
insert into storage.objects(bucket_id, name) values ('enrollment-documents', '4a000000-0000-0000-0000-0000000000e1/passport.pdf');
insert into public.enrollment_application_documents(id, application_id, student_id, category, bucket_name, storage_path, filename, uploaded_by, is_current) values
 ('7eaa0000-0000-0000-0000-0000000000e1', '4a000000-0000-0000-0000-0000000000e1', '5a000000-0000-0000-0000-0000000000e1', 'Passport', 'enrollment-documents', '4a000000-0000-0000-0000-0000000000e1/passport.pdf', 'passport.pdf', '25000000-0000-0000-0000-000000000001', true);
insert into public.student_payment_plans(id, student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status) values
 ('7faa0000-0000-0000-0000-0000000000e1', '5a000000-0000-0000-0000-0000000000e1', '79aa0000-0000-0000-0000-0000000000e1', 'course-p2-storage', 'ZZ plan course 1', 100000, current_date, 'active'),
 ('7faa0000-0000-0000-0000-0000000000e2', '5a000000-0000-0000-0000-0000000000e1', '79aa0000-0000-0000-0000-0000000000e2', 'course-p2-mc2', 'ZZ plan course 2', 50000, current_date + 300, 'active');
insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, total_cents, paid_cents, balance_cents, application_id) values
 ('7caa0000-0000-0000-0000-0000000000e1', '5a000000-0000-0000-0000-0000000000e1', '79aa0000-0000-0000-0000-0000000000e1', 'course-p2-storage', 20000, 20000, 0, '4a000000-0000-0000-0000-0000000000e1');
insert into public.payments(id, subject_type, subject_id, description, amount_cents, status, paid_at, student_id, intake_enrolment_id) values
 ('7baa0000-0000-0000-0000-0000000000e1', 'other', '7baa0000-0000-0000-0000-0000000000e1', 'ZZ before the change', 10000, 'paid', now() - interval '2 days', '5a000000-0000-0000-0000-0000000000e1', '79aa0000-0000-0000-0000-0000000000e1'),
 ('7baa0000-0000-0000-0000-0000000000e2', 'other', '7baa0000-0000-0000-0000-0000000000e2', 'ZZ after the change', 10000, 'paid', now() + interval '1 minute', '5a000000-0000-0000-0000-0000000000e1', '79aa0000-0000-0000-0000-0000000000e1');
insert into public.payment_allocations(payment_id, invoice_id, amount_cents) values
 ('7baa0000-0000-0000-0000-0000000000e1', '7caa0000-0000-0000-0000-0000000000e1', 10000), ('7baa0000-0000-0000-0000-0000000000e2', '7caa0000-0000-0000-0000-0000000000e1', 10000);
set local session_replication_role = origin; select pg_temp.rto_files();

-- Before any change: agency A sees both courses (as today); agency B sees nothing
select pg_temp.mc_as('35000000-0000-0000-0000-000000000001');
select is(jsonb_array_length(public.portal_qualifications('4a000000-0000-0000-0000-0000000000e1')), 2, 'MC-2 before: agency A sees both courses of its application (unchanged)');
select is(pg_temp.mc_try($$select public.qualification_set_agency('79aa0000-0000-0000-0000-0000000000e2', '1a000000-0000-0000-0000-0000000000b2', null, 'Moved to B for the second course')$$), 'refused 42501', 'MC-2: an agent cannot change a course''s agency');
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000b2');
select is((public.portal_agency_courses() ->> 'total')::int, 0, 'MC-2 before: agency B has no course');
select is(public.portal_can_access_qualification('79aa0000-0000-0000-0000-0000000000e2'), false, 'MC-2 before: agency B cannot open the course');
reset role;
select is((select agency_id from public.intake_enrolments where id = '79aa0000-0000-0000-0000-0000000000e1'), '15000000-0000-0000-0000-000000000001'::uuid, 'MC-2: the course carries its application''s agency');

-- An Admin / RTO Manager moves course 2 to agency B, with a reason
select pg_temp.mc_as('35000000-0000-0000-0000-000000000009');
select is(pg_temp.mc_try($$select public.qualification_set_agency('79aa0000-0000-0000-0000-0000000000e2', '1a000000-0000-0000-0000-0000000000b2', null, 'no')$$), 'refused 23514', 'MC-2: a reason is required');
select is(pg_temp.mc_try($$select public.qualification_set_agency('79aa0000-0000-0000-0000-0000000000e2', '1a000000-0000-0000-0000-0000000000b2', (select v from mc_ids where k = 'A'), 'Second course through agency B')$$), 'refused 23514', 'MC-2: the agent must work for the new agency');
select ok(public.qualification_set_agency('79aa0000-0000-0000-0000-0000000000e2', '1a000000-0000-0000-0000-0000000000b2', (select v from mc_ids where k = 'B'), 'Second course through agency B') ->> 'ok' = 'true', 'MC-2: an Admin / RTO Manager sets agency B on course 2');
select is(public.qualification_get('79aa0000-0000-0000-0000-0000000000e2') -> 'agency' ->> 'name', 'ZZ Agency B', 'MC-2: the staff record shows the course''s agency');
reset role;
select ok(exists (select 1 from public.lms_audit_log where action = 'qualification_agency_changed' and entity_id = '79aa0000-0000-0000-0000-0000000000e2'), 'MC-2: the change is logged');
select ok(exists (select 1 from public.acm_attributions where enrolment_id = '79aa0000-0000-0000-0000-0000000000e2' and agency_id = '1a000000-0000-0000-0000-0000000000b2' and source = 'qualification'), 'MC-2: commission history gets the course''s own row');

-- Agency A: its course only
select pg_temp.mc_as('35000000-0000-0000-0000-000000000001');
select is((select string_agg(x ->> 'courseCode', ',') from jsonb_array_elements(public.portal_qualifications('4a000000-0000-0000-0000-0000000000e1')) x), 'P2S101', 'MC-2 agency A: sees its own course only');
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e2')$$), 'refused P0002', 'MC-2 agency A: refused agency B''s course file');
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e1')$$), 'ok', 'MC-2 agency A: opens its own course file');
select is((select string_agg(coalesce(x ->> 'id', x -> 'plan' ->> 'id'), ',') from jsonb_array_elements(public.portal_student_payments('5a000000-0000-0000-0000-0000000000e1') -> 'plans') x), '7faa0000-0000-0000-0000-0000000000e1', 'MC-2 agency A: sees the payments of its own course only');
select is((select count(*)::int from storage.objects where bucket_id = 'enrollment-documents' and name = '4a000000-0000-0000-0000-0000000000e1/passport.pdf'), 1, 'MC-2 agency A: opens the passport it uploaded');
select is((public.portal_agency_courses() ->> 'total')::int, 1, 'MC-2 agency A: one course on its Courses list');

-- Agency B: the student's name and contact details and its own course only
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000b2');
select is((public.portal_agency_courses() ->> 'total')::int, 1, 'MC-2 agency B: one course on its Courses list');
select is(public.portal_agency_courses() -> 'rows' -> 0 ->> 'studentName', 'ZZ MC Student', 'MC-2 agency B: sees the student''s name');
select is(public.portal_agency_courses() -> 'rows' -> 0 ->> 'email', 'mc.student@example.test', 'MC-2 agency B: sees the student''s contact details');
select ok(public.portal_agency_courses()::text not like '%Storage fixture%' and public.portal_agency_courses()::text not like '%P2S101%' and public.portal_agency_courses()::text not like '%Storage agent%',
  'MC-2 agency B: nothing names agency A, its agent or its course');
select is(pg_temp.mc_try($$select public.portal_qualifications('4a000000-0000-0000-0000-0000000000e1')$$), 'refused P0002', 'MC-2 agency B: cannot open agency A''s application');
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e2')$$), 'ok', 'MC-2 agency B: opens its own course file');
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e1')$$), 'refused P0002', 'MC-2 agency B: refused agency A''s course file');
select is((select string_agg(coalesce(x ->> 'id', x -> 'plan' ->> 'id'), ',') from jsonb_array_elements(public.portal_student_payments('5a000000-0000-0000-0000-0000000000e1') -> 'plans') x), '7faa0000-0000-0000-0000-0000000000e2', 'MC-2 agency B: sees the payments of its own course only');
select is((select count(*)::int from storage.objects where bucket_id = 'enrollment-documents' and name = '4a000000-0000-0000-0000-0000000000e1/passport.pdf'), 0, 'MC-2 agency B: refused agency A''s passport file');
select is((select count(*)::int from public.enrollment_application_documents where id = '7eaa0000-0000-0000-0000-0000000000e1'), 0, 'MC-2 agency B: refused agency A''s passport record');
select is((select count(*)::int from public.enrollment_students where id = '5a000000-0000-0000-0000-0000000000e1'), 0, 'MC-2 agency B: no access to the full student record');
select is((select count(*)::int from public.enrollment_applications where id = '4a000000-0000-0000-0000-0000000000e1'), 0, 'MC-2 agency B: no access to agency A''s application');
select is(jsonb_array_length(coalesce(public.portal_student_search('ZZ MC', 10) -> 'rows', public.portal_student_search('ZZ MC', 10))), 0, 'MC-2 agency B: search does not show the student as its own');
select is(pg_temp.mc_try($$select public.portal_create_student_application('5a000000-0000-0000-0000-0000000000e1')$$) like 'refused%', true, 'MC-2 agency B: cannot start an application for the student');
select is(pg_temp.mc_try('select count(*) from public.acm_attributions'), 'refused 42501', 'MC-2 agency B: no direct access to commission history');

-- The student still sees all their own courses
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000e1');
select is(jsonb_array_length(public.portal_my_qualifications()), 2, 'MC-2 student: sees both of their courses');
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e2')$$), 'ok', 'MC-2 student: opens a file of either course');

-- SLIT staff see everything; emails about the moved course copy agency B's agent
select pg_temp.mc_as('35000000-0000-0000-0000-000000000009');
select is(jsonb_array_length(public.portal_qualifications('4a000000-0000-0000-0000-0000000000e1')), 2, 'MC-2 admin: sees both courses');
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e1')$$), 'ok', 'MC-2 admin: opens any course file');
select is(public.application_cc_default('4a000000-0000-0000-0000-0000000000e1') ->> 'agentEmail', 'mc.agentb@example.test', 'MC-2 email: the copy about the moved course goes to its agent (agency B)');

-- MULTI-COURSE MC-6 (20261223300000): an agency uploads files on its own course; only that agency, SLIT staff and the student open them
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000b2');
select is(pg_temp.mc_try($$select public.qualification_agency_document_add('79aa0000-0000-0000-0000-0000000000e2', 'ZZ B offer letter', 'zz.pdf', 'application/pdf', encode('%PDF-1.4 zz'::bytea, 'base64'))$$), 'ok', 'MC-6 agency B: uploads a file on its own course');
select is(pg_temp.mc_try($$select public.qualification_agency_document_add('79aa0000-0000-0000-0000-0000000000e1', 'ZZ B on A', 'zz.pdf', 'application/pdf', encode('%PDF-1.4 zz'::bytea, 'base64'))$$), 'refused 42501', 'MC-6 agency B: cannot upload on agency A''s course');
select pg_temp.mc_as('35000000-0000-0000-0000-000000000001');
select is(pg_temp.mc_try($$select public.qualification_agency_document_add('79aa0000-0000-0000-0000-0000000000e1', 'ZZ A visa copy', 'zz.pdf', 'application/pdf', encode('%PDF-1.4 zz'::bytea, 'base64'))$$), 'ok', 'MC-6 agency A: uploads a file on its own course');
select is(pg_temp.mc_try($$select public.qualification_agency_document_add('79aa0000-0000-0000-0000-0000000000e2', 'ZZ A on B', 'zz.pdf', 'application/pdf', encode('%PDF-1.4 zz'::bytea, 'base64'))$$), 'refused 42501', 'MC-6 agency A: cannot upload on agency B''s course');
reset role;
insert into mc_ids select 'DOCA', id from public.intake_enrolment_documents where title = 'ZZ A visa copy';
insert into mc_ids select 'DOCB', id from public.intake_enrolment_documents where title = 'ZZ B offer letter';
create function pg_temp.mc6_open(k text) returns text language sql as $f$ select pg_temp.mc_try(format($q$select public.qualification_document_get('%s')$q$, (select v from mc_ids where mc_ids.k = $1))) $f$;
select pg_temp.mc_as('35000000-0000-0000-0000-000000000001');
select is(pg_temp.mc6_open('DOCA') || '|' || pg_temp.mc6_open('DOCB'), 'ok|refused P0002', 'MC-6 agency A: opens its own file, refused agency B''s');
select ok(public.portal_agency_courses()::text like '%ZZ A visa copy%' and public.portal_agency_courses()::text not like '%ZZ B offer letter%', 'MC-6 agency A: its Courses list shows its own file only');
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000b2');
select is(pg_temp.mc6_open('DOCB') || '|' || pg_temp.mc6_open('DOCA'), 'ok|refused P0002', 'MC-6 agency B: opens its own file, refused agency A''s');
select ok(public.portal_agency_courses()::text like '%ZZ B offer letter%' and public.portal_agency_courses()::text not like '%ZZ A visa copy%', 'MC-6 agency B: its Courses list shows its own file only');
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000e1');
select is(pg_temp.mc6_open('DOCA') || '|' || pg_temp.mc6_open('DOCB'), 'ok|ok', 'MC-6 student: opens both agencies'' files on their own courses');
select is(pg_temp.mc_try($$select public.qualification_agency_document_add('79aa0000-0000-0000-0000-0000000000e1', 'ZZ student', 'zz.pdf', 'application/pdf', encode('%PDF-1.4 zz'::bytea, 'base64'))$$), 'refused 42501', 'MC-6 student: the agency upload is for agencies only');
select pg_temp.mc_as('35000000-0000-0000-0000-000000000009');
select is(pg_temp.mc6_open('DOCA') || '|' || pg_temp.mc6_open('DOCB'), 'ok|ok', 'MC-6 admin: opens both files');
reset role;
-- Commission: the agency on the course on the day the payment was received; a later change does not move earned commission
reset role;
select is(public.acm_payment_agency('7baa0000-0000-0000-0000-0000000000e1'), '15000000-0000-0000-0000-000000000001'::uuid, 'MC-2 commission: before any course change, course 1 pays agency A');
select pg_temp.mc_as('35000000-0000-0000-0000-000000000009');
select ok(public.qualification_set_agency('79aa0000-0000-0000-0000-0000000000e1', '1a000000-0000-0000-0000-0000000000b2', (select v from mc_ids where k = 'B'), 'Agency changed in the middle of the course') ->> 'ok' = 'true',
  'MC-2: an agency change in the middle of course 1');
reset role;
select is(public.acm_payment_agency('7baa0000-0000-0000-0000-0000000000e1'), '15000000-0000-0000-0000-000000000001'::uuid, 'MC-2 commission: a payment received before the change stays with agency A');
select is(public.acm_payment_agency('7baa0000-0000-0000-0000-0000000000e2'), '1a000000-0000-0000-0000-0000000000b2'::uuid, 'MC-2 commission: a payment received after the change goes to agency B');
-- one agency with both courses
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000b2');
select is((public.portal_agency_courses() ->> 'total')::int, 2, 'MC-2 one agency with both courses: agency B sees both');
select pg_temp.mc_as('35000000-0000-0000-0000-000000000001');
select is(jsonb_array_length(public.portal_qualifications('4a000000-0000-0000-0000-0000000000e1')), 0, 'MC-2 one agency with both courses: agency A sees neither course any more');
-- Direct: no agency, no commission
select pg_temp.mc_as('35000000-0000-0000-0000-000000000009');
select ok(public.qualification_set_agency('79aa0000-0000-0000-0000-0000000000e2', null, null, 'The student now deals with SLIT directly') ->> 'direct' = 'true', 'MC-2 Direct: a course can be Direct');
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000b2');
select is((public.portal_agency_courses() ->> 'total')::int, 1, 'MC-2 Direct: agency B no longer sees the Direct course');
reset role;
select set_config('request.jwt.claims', '', true);
-- MC-2 (owner 2026-12-23): agency B gets nothing about agency A in reports, exports, notifications, messages and notes
reset role;
set local session_replication_role = replica;
insert into public.acm_transactions(code, allocation_id, component, payment_id, invoice_id, enrolment_id, student_id, course_id, application_id, agency_id, gross_basis, reconciled_at, eligibility_status)
values ('CT-ZZMC2A', gen_random_uuid(), 'tuition', '7baa0000-0000-0000-0000-0000000000e1', '7caa0000-0000-0000-0000-0000000000e1', '79aa0000-0000-0000-0000-0000000000e1', '5a000000-0000-0000-0000-0000000000e1', 'course-p2-storage', '4a000000-0000-0000-0000-0000000000e1', '15000000-0000-0000-0000-000000000001', 10000, now(), 'eligible');
insert into public.portal_notifications(recipient, application_id, event, title, message) values ('35000000-0000-0000-0000-000000000001', '4a000000-0000-0000-0000-0000000000e1', 'status_changed', 'ZZ MC notice for A', 'ZZ MC message for agency A');
insert into public.enrollment_application_messages(application_id, author, author_name, body, visibility) values ('4a000000-0000-0000-0000-0000000000e1', '35000000-0000-0000-0000-000000000001', 'Storage agent', 'ZZ MC message from agency A', 'agency');
insert into public.student_external_notes(student_id, source_key, body) values ('5a000000-0000-0000-0000-0000000000e1', 'zz-mc-note', 'ZZ MC internal note');
-- a course without an application: Agency to confirm
insert into public.course_intakes(id, course_id, start_date, label, study_load) values ('7aaa0000-0000-0000-0000-0000000000e3', 'course-p2-mc2', current_date + 700, 'ZZ MC intake 3', 'coe');
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on, agency_id, agency_confirmed) values
 ('79aa0000-0000-0000-0000-0000000000e3', '7aaa0000-0000-0000-0000-0000000000e3', '5a000000-0000-0000-0000-0000000000e1', 'course-p2-mc2', 'CoE', 'tentative', current_date, '15000000-0000-0000-0000-000000000001', false);
insert into public.intake_enrolment_documents(id, enrolment_id, kind, title, file_name, mime_type, content, copy_state, student_visible) values
 ('7daa0000-0000-0000-0000-0000000000e3', '79aa0000-0000-0000-0000-0000000000e3', 'coe', 'CoE course 3', 'coe3.pdf', 'application/pdf', '\x25504446', 'copied', true);
set local session_replication_role = origin;
create temp table mc_codes on commit drop as select code from public.acm_report_catalog;
grant select on mc_codes to public;
create function pg_temp.mc_reports() returns text language plpgsql as $f$
declare c record; out text := ''; begin
  for c in select code from mc_codes loop
    begin out := out || coalesce(public.acm_report_build(c.code, '{}'::jsonb)::text, ''); exception when others then out := out || ' refused'; end;
  end loop; return out; end $f$;
select pg_temp.mc_as('3a000000-0000-0000-0000-0000000000b2');
select ok(pg_temp.mc_reports() !~ '(Storage fixture|CT-ZZMC2A|15000000-0000-0000-0000-000000000001|P2S101)', 'MC-2 agency B: commission reports hold nothing of agency A');
select is(pg_temp.mc_try($$select public.portal_registration_export(array['4a000000-0000-0000-0000-0000000000e1']::uuid[])$$) like 'refused%', true, 'MC-2 agency B: cannot export agency A''s application');
select is((select count(*)::int from public.portal_notifications where application_id = '4a000000-0000-0000-0000-0000000000e1'), 0, 'MC-2 agency B: no notification about agency A''s application');
select is((select count(*)::int from public.enrollment_application_messages where application_id = '4a000000-0000-0000-0000-0000000000e1'), 0, 'MC-2 agency B: no message of agency A');
select is((select count(*)::int from public.student_external_notes where student_id = '5a000000-0000-0000-0000-0000000000e1'), 0, 'MC-2 agency B: no notes about the student');
select is(pg_temp.mc_try($$select public.application_mailbox_log('4a000000-0000-0000-0000-0000000000e1', 'sent', '{}'::jsonb)$$) like 'refused%', true, 'MC-2 agency B: cannot read or write agency A''s mailbox log');
select pg_temp.mc_as('35000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.enrollment_application_messages where application_id = '4a000000-0000-0000-0000-0000000000e1'), 1, 'MC-2 agency A: still reads its own message');
-- Agency to confirm: no agency access and no commission until an Admin confirms it
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e3')$$), 'refused P0002', 'MC-2 Agency to confirm: the agency cannot open the course before it is confirmed');
select pg_temp.mc_as('35000000-0000-0000-0000-000000000009');
select is(public.qualification_get('79aa0000-0000-0000-0000-0000000000e3') -> 'agency' ->> 'confirmed', 'false', 'MC-2 Agency to confirm: the staff record says so');
select ok(public.qualification_set_agency('79aa0000-0000-0000-0000-0000000000e3', '15000000-0000-0000-0000-000000000001', (select v from mc_ids where k = 'A'), 'Confirmed with the student: agency A') ->> 'ok' = 'true', 'MC-2 Agency to confirm: an Admin confirms the same agency');
select pg_temp.mc_as('35000000-0000-0000-0000-000000000001');
select is(pg_temp.mc_try($$select public.qualification_document_get('7daa0000-0000-0000-0000-0000000000e3')$$), 'ok', 'MC-2 Agency to confirm: once confirmed the agency opens the course');
reset role;
select set_config('request.jwt.claims', '', true);
-- UPLOAD-50MB (owner 2026-12-24): unit resources up to 50 MiB per file and per ZIP.
-- UPLOAD-DIRECT (owner 2026-12-24): unit files go straight to storage, up to 500 MiB, videos included.
select is((select file_size_limit from storage.buckets where id = 'unit-content'), 524288000::bigint, 'UPLOAD-DIRECT: the unit-content bucket accepts 500 MiB');
select ok((select 'video/mp4' = any(allowed_mime_types) and 'video/webm' = any(allowed_mime_types) and 'application/pdf' = any(allowed_mime_types) from storage.buckets where id = 'unit-content'), 'UPLOAD-DIRECT: the unit-content bucket takes MP4 and WebM videos and keeps its document types');
select is((select count(*) from storage.buckets where file_size_limit is null), 0::bigint, 'UPLOAD-DIRECT: every bucket has its own size, so the project-wide 500 MiB setting widens none of them');
select ok((select pg_get_constraintdef(oid) like '%524288000%' from pg_constraint where conname = 'unit_contents_size_bytes_check'), 'UPLOAD-DIRECT: a unit file row may record up to 500 MiB');
select ok(not exists (select 1 from public.unit_contents where storage_path like 'incoming/%') and not exists (select 1 from public.cms_course_units where id = 'incoming'), 'UPLOAD-DIRECT: an upload that is not checked yet (incoming/) belongs to no unit row, so students and trainers cannot read it');
select is((select file_size_limit from storage.buckets where id = 'lms-bulk-resources'), 52428800::bigint, 'UPLOAD-50MB: the AI Bulk Upload bucket accepts 50 MiB');
select is(public.business_rule_evaluate('', 'lms.bulk_max_mib', '{}'), '50'::jsonb, 'UPLOAD-50MB: the upload size rule is published at 50 MiB');
select is(public.business_rule_evaluate('', 'lms.unit_upload_max_bytes', '{}'), '524288000'::jsonb, 'UPLOAD-DIRECT: the learning file limit is published at 500 MiB');
select * from finish();
rollback;
