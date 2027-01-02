begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
-- CLASS-DELIVERY: this suite's results were written before the delivered-hours rule (tested in continuous_enrolment.sql, catch-up-delivery)
update public.unit_delivery_settings set active_from = 'infinity';
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- Assessment Management (ASM-01): tenant isolation, student ownership, trainer scope, publication permission, evidence policy,
-- assessor-key leakage, locked attempts, history preservation, sign-off authority, audit, concurrency, tampered ids, versioning,
-- validation, auto-check suggestions, calendar and batch reassignment. Fixtures only; rolled back. Run: node scripts/lab/staff-lab.mjs sql
select plan(888);
-- HELPER-GRANTS: these are used only by other functions, the suite asks them as their owner; the answers are the same
create function pg_temp.asm_late_allowed(uuid) returns boolean language sql security definer as $w$ select public.asm_late_allowed($1) $w$; grant execute on function pg_temp.asm_late_allowed(uuid) to public;
create function pg_temp.asm_attempt_date_rule(uuid) returns jsonb language sql security definer as $w$ select public.asm_attempt_date_rule($1) $w$; grant execute on function pg_temp.asm_attempt_date_rule(uuid) to public;
create function pg_temp.asm_late_until_for(uuid, uuid) returns timestamptz language sql security definer as $w$ select public.asm_late_until_for($1, $2) $w$; grant execute on function pg_temp.asm_late_until_for(uuid, uuid) to public;
create function pg_temp.asm_office_pending(uuid) returns boolean language sql security definer as $w$ select public.asm_office_pending($1) $w$; grant execute on function pg_temp.asm_office_pending(uuid) to public;
create function pg_temp.batch_staff_ready(uuid) returns boolean language sql security definer as $w$ select public.batch_staff_ready($1) $w$; grant execute on function pg_temp.batch_staff_ready(uuid) to public;
-- unit_completion_needs is used only by other functions (MULTI-TENANT): the suite asks it as its owner, the answers are the same
create function pg_temp.unit_needs(p uuid) returns jsonb language sql security definer as $w$ select public.unit_completion_needs(p) $w$;
grant execute on function pg_temp.unit_needs(uuid) to public;
select set_config('asm.qual_sync', 'off', true); -- ASM-QUAL-ASSIGN: the batch-era fixtures below; the Qualification section at the end turns it on

-- ---------------------------------------------------------------- fixtures
create temp table t(k text primary key, v text);
grant all on t to public;
-- ASM-NOTIFY-HOLD (2026-12-01): the checks below expect notifications to go; the held list is switched off here (rolled back) and tested at the end
update public.comms_testing_mode set hold_events = '{}' where id;
create function pg_temp.v(text) returns uuid language sql stable as $$ select v::uuid from t where k = $1 $$;
create function pg_temp.s(text) returns text language sql stable as $$ select v from t where k = $1 $$;
create function pg_temp.put(text, text) returns void language sql as $$ insert into t values ($1, $2) on conflict (k) do update set v = excluded.v $$;

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a5000000-0000-0000-0000-000000000001', 'asm.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a5000000-0000-0000-0000-000000000002', 'asm.editor@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a5000000-0000-0000-0000-000000000003', 'asm.trainer.a@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a5000000-0000-0000-0000-000000000004', 'asm.trainer.b@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a5000000-0000-0000-0000-000000000011', 'asm.student1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a5000000-0000-0000-0000-000000000012', 'asm.student2@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a5000000-0000-0000-0000-000000000013', 'asm.student3@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('asm-admin', 'Asm Admin', 'asm.admin@example.test', 'Admin', 'Active', 'a5000000-0000-0000-0000-000000000001', false, true),
 ('asm-editor', 'Asm Editor', 'asm.editor@example.test', 'Editor', 'Active', 'a5000000-0000-0000-0000-000000000002', false, false);
alter table hr.staff_profiles disable trigger staff_status_guard;
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, phone_e164, status) values
 ('b5000000-0000-0000-0000-000000000003', 'a5000000-0000-0000-0000-000000000003', 'Tara', 'Trainer', 'asm.trainer.a@example.test', '+61400005003', 'active'),
 ('b5000000-0000-0000-0000-000000000004', 'a5000000-0000-0000-0000-000000000004', 'Tom', 'Trainer', 'asm.trainer.b@example.test', '+61400005004', 'active');
alter table hr.staff_profiles enable trigger staff_status_guard;
insert into hr.staff_roles(profile_id, role, granted_by) values ('b5000000-0000-0000-0000-000000000003', 'trainer', 'a5000000-0000-0000-0000-000000000001');
insert into public.agencies(id, name, code) values ('c5000000-0000-0000-0000-000000000001', 'ASM Agency', 'ASM-AG');
-- fixture (migration 20261117220000): an uploaded signed agreement makes the Active fixture businesses operational
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none' and not exists (select 1 from public.business_documents d where d.business_id = a.id);
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('d5000000-0000-0000-0000-000000000011', 'a5000000-0000-0000-0000-000000000011', 'Sam Student', 'asm.student1@example.test'),
 ('d5000000-0000-0000-0000-000000000012', 'a5000000-0000-0000-0000-000000000012', 'Sue Student', 'asm.student2@example.test'),
 ('d5000000-0000-0000-0000-000000000013', 'a5000000-0000-0000-0000-000000000013', 'Sid Student', 'asm.student3@example.test');
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e5000000-0000-0000-0000-000000000011', 'c5000000-0000-0000-0000-000000000001', 'Sam Student', 'asm.student1@example.test'),
 ('e5000000-0000-0000-0000-000000000012', 'c5000000-0000-0000-0000-000000000001', 'Sue Student', 'asm.student2@example.test'),
 ('e5000000-0000-0000-0000-000000000013', 'c5000000-0000-0000-0000-000000000001', 'Sid Student', 'asm.student3@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values
 ('d5000000-0000-0000-0000-000000000011', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000011'),
 ('d5000000-0000-0000-0000-000000000012', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000012'),
 ('d5000000-0000-0000-0000-000000000013', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000013');
-- A course is published only when reportable (20261126124153: code, field of education, ANZSCO code, qualification level, delivery mode)
-- with an active unit and an open intake (cms_courses_needs_intake): inserted as Draft and published once its unit and intakes exist.
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('course-asm-test', 'asm-test-course', 'ASM101', 'ASM Test Course', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III');
insert into public.cms_course_units(id, course_id, code, name) values ('unit-asm-1', 'course-asm-test', 'ASMU1', 'Work safely'), ('unit-asm-2', 'course-asm-test', 'ASMU2', 'Use tools');
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('f5000000-0000-0000-0000-000000000001', 'course-asm-test', date '2026-01-05', date '2026-12-18', 'Jan 2026');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('f5000000-0000-0000-0000-000000000001', 'unit-asm-1', date '2026-01-05', date '2026-12-18');
-- INTAKE-REPLACES-BATCH (2026-11-19): an intake is the class group; G1 and G2 are two intakes of the course (the ids the batches had)
insert into public.course_intakes(id, course_id, start_date, end_date, label) values
 ('f5000000-0000-0000-0000-000000000011', 'course-asm-test', date '2026-01-05', date '2026-12-18', 'G1'),
 ('f5000000-0000-0000-0000-000000000012', 'course-asm-test', date '2026-01-05', date '2026-12-18', 'G2');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values
 ('f5000000-0000-0000-0000-000000000011', 'unit-asm-1', date '2026-01-05', date '2026-12-18'), ('f5000000-0000-0000-0000-000000000012', 'unit-asm-1', date '2026-01-05', date '2026-12-18');
insert into public.intake_trainers(intake_id, staff_id) values ('f5000000-0000-0000-0000-000000000011', 'b5000000-0000-0000-0000-000000000003'), ('f5000000-0000-0000-0000-000000000012', 'b5000000-0000-0000-0000-000000000004');
-- placements are made by the system only (guard intake_enrolments_auto_only, 20261118180000): the fixture places its students as the
-- system's planner does, for this insert only
-- a course goes live only with a tuition fee (TUITION-BEFORE-LIVE, 20261210160000)
insert into public.course_fee_items(course_id, item_type, label, amount_cents) values ('course-asm-test', 'tuition', 'Tuition', 1000000);
-- and takes new students only with an active trainer and an active room (COURSE-NEEDS-STAFF, 20261210160000)
insert into public.course_trainers(course_id, staff_id, status, source) values ('course-asm-test', 'b5000000-0000-0000-0000-000000000003', 'confirmed', 'manual'), ('course-asm-test', 'b5000000-0000-0000-0000-000000000004', 'confirmed', 'manual')
  -- rows the class sessions already brought in (ON-WRITE-JOBS: course_trainers follows class_sessions on write)
  on conflict (course_id, staff_id) do update set status = 'confirmed', source = 'manual';
insert into public.course_default_rooms(course_id, room_id) select 'course-asm-test', k.id from public.classrooms k where k.is_active order by k.name limit 1;
update public.cms_courses set status = 'Published' where id = 'course-asm-test';
select set_config('rto.carry_over_planning', 'on', true);
-- AVETMISS (hosted 20261125025533, 20261126124153) refuses an enrolment without the student's AVETMISS details: the fixture students have them.
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id in ('e5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000012', 'e5000000-0000-0000-0000-000000000013');
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values
 ('f5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000011', '01'), ('f5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000013', '01'),
 ('f5000000-0000-0000-0000-000000000012', 'e5000000-0000-0000-0000-000000000012', '01');
select set_config('rto.carry_over_planning', '', true);
-- a second institution with its own course (tenant isolation)
insert into public.tenants(id, slug, name) values ('15000000-0000-0000-0000-000000000002', 'asm-other', 'Other Institute');
select pg_temp.rto('15000000-0000-0000-0000-000000000002');
insert into public.cms_courses(id, slug, code, name, status, tenant_id, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('course-asm-other', 'asm-other-course', 'ASM202', 'Other Course', 'Draft', '15000000-0000-0000-0000-000000000002', 'Face to Face', '0403', '331212', 'Certificate III');
select pg_temp.rto();

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claim.sub', p::text, true); end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); end $$;
-- ASM-PDF-TEMPLATE phase 4 (2026-11-26): an assessment is its workbook PDF template. The fixture's workbook: task 1 with Q1 and Q2,
-- task 2 with Q1 (keys 1.1, 1.2, 2.1, as printed), one answer box each (all required), the trainer's Yes / No per question.
create function pg_temp.tplmain(p_path text) returns jsonb language sql as $$
 select jsonb_build_object('version', 1, 'pdf', jsonb_build_object('path', p_path, 'unitCode', (select u.code from public.asm_assessments a join public.cms_course_units u on u.id = a.unit_id where a.id::text = split_part(p_path, '/', 1)), 'sha256', repeat('c', 64), 'pages', 3, 'fileName', 'work-safely.pdf'),
  'pages', '[{"page":1,"kind":"cover","audience":"student","task":null},{"page":2,"kind":"question","audience":"student","task":1},{"page":3,"kind":"question","audience":"student","task":2}]'::jsonb,
  'tasks', '[{"number":"1","title":"Knowledge questions","firstPage":2,"lastPage":2},{"number":"2","title":"Practical","firstPage":3,"lastPage":3}]'::jsonb,
  'declarations', '[]'::jsonb,
  'questions', '[{"key":"1.1","seq":"Q1","label":"Describe the PPE you wear","task":1,"header":{"page":2,"x":0.07,"y":0.1,"w":0.86,"h":0.05},"areas":[{"page":2,"x":0.07,"y":0.15,"w":0.86,"h":0.3}]},
   {"key":"1.2","seq":"Q2","label":"Is it safe to work on a live circuit?","task":1,"header":{"page":2,"x":0.07,"y":0.5,"w":0.86,"h":0.05},"areas":[{"page":2,"x":0.07,"y":0.55,"w":0.86,"h":0.3}]},
   {"key":"2.1","seq":"Q1","label":"Isolate the power and report","task":2,"header":{"page":3,"x":0.07,"y":0.1,"w":0.86,"h":0.05},"areas":[{"page":3,"x":0.07,"y":0.15,"w":0.86,"h":0.3}]}]'::jsonb,
  'fields', '[{"id":"s11","page":2,"x":0.08,"y":0.16,"w":0.84,"h":0.28,"role":"student","kind":"text","questionKey":"1.1","label":"Answer"},
   {"id":"s12","page":2,"x":0.08,"y":0.56,"w":0.84,"h":0.28,"role":"student","kind":"text","questionKey":"1.2","label":"Answer"},
   {"id":"s21","page":3,"x":0.08,"y":0.16,"w":0.84,"h":0.28,"role":"student","kind":"text","questionKey":"2.1","label":"Answer"},
   {"id":"t11y","page":2,"x":0.8,"y":0.11,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":"1.1","label":"Satisfactory","option":"yes","group":"q.1.1"},
   {"id":"t11n","page":2,"x":0.85,"y":0.11,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":"1.1","label":"Satisfactory","option":"no","group":"q.1.1"},
   {"id":"a1","page":1,"x":0.3,"y":0.88,"w":0.6,"h":0.03,"role":"auto","kind":"auto","questionKey":null,"label":"Student Name","dataKey":"student_name"}]'::jsonb,
  'detected', '{"by":"asm-pdf-detect/1","at":"2026-11-26T00:00:00Z"}'::jsonb);
$$;
-- every question marked (Q2 of task 1 as given, the rest S): a task's result is worked out from its questions (asm_task_results_auto)
create function pg_temp.all_marks(p_q12 text) returns jsonb language sql immutable as $$
 select jsonb_build_array(jsonb_build_object('questionId', '1.1', 'outcome', 'S'), jsonb_build_object('questionId', '1.2', 'outcome', p_q12), jsonb_build_object('questionId', '2.1', 'outcome', 'S')) $$;
create function pg_temp.responses() returns jsonb language sql immutable as $$
 select '{"pdf":{"s11":"Gloves and safety glasses protect hands and eyes","s12":"No: isolate it first","s21":"Isolated the power and reported it"},"pdfChoice":{}}'::jsonb $$;

-- ---------------------------------------------------------------- unit elements and the assessment (admin)
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.asm_admin('me')->>'assessmentAdmin')::boolean, true, 'an Admin with the RTO Manager flag manages assessments');
select pg_temp.put('elements', (public.asm_admin('unit_elements_save', jsonb_build_object('unitId', 'unit-asm-1', 'items', '[{"kind":"element","code":"1","text":"Prepare for work"},{"kind":"performance_criterion","code":"1.1","text":"Select PPE"},{"kind":"knowledge_evidence","code":"KE1","text":"Types of PPE"}]'::jsonb)))::text);
select is(jsonb_array_length(pg_temp.s('elements')::jsonb), 3, 'unit elements, criteria and knowledge evidence are rows on the unit');
select pg_temp.put('el_pc', (select v->>'id' from jsonb_array_elements(pg_temp.s('elements')::jsonb) v where v->>'code' = '1.1'));
select pg_temp.put('el_ke', (select v->>'id' from jsonb_array_elements(pg_temp.s('elements')::jsonb) v where v->>'code' = 'KE1'));
select pg_temp.put('el_e', (select v->>'id' from jsonb_array_elements(pg_temp.s('elements')::jsonb) v where v->>'code' = '1'));

select pg_temp.put('assessment', (public.asm_admin('assessment_create', jsonb_build_object('courseId', 'course-asm-test', 'unitId', 'unit-asm-1', 'code', 'ASMU1-A1', 'title', 'Work safely: knowledge and practical')))::jsonb->>'id');
select ok(pg_temp.v('assessment') is not null, 'an assessment is created on course > unit');
select is((select count(*)::int from public.asm_versions where assessment_id = pg_temp.v('assessment') and status = 'draft'), 1, 'it starts with one draft version');
select is((select tenant_id from public.asm_assessments where id = pg_temp.v('assessment')), current_setting('zz.slit')::uuid, 'the assessment takes the RTO of its course (it was the legacy null tenant before every record had an owner)');

-- the workbook PDF template: the file under the assessment, then the template on the draft (no PDF, no publishing)
select is((public.asm_admin('version_publish', jsonb_build_object('assessmentId', pg_temp.v('assessment'))))->'errors'->0->>'message', 'Upload the workbook PDF before publishing.', 'P4 nothing publishes without the workbook PDF');
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-templates', '%s/%s.pdf')$$, pg_temp.v('assessment'), repeat('c', 64)), 'the admin uploads the workbook PDF');
select is((public.asm_template_save(pg_temp.v('assessment')::uuid, pg_temp.tplmain(pg_temp.s('assessment') || '/' || repeat('c', 64) || '.pdf')))->>'ok', 'true', 'the workbook PDF template saves on the draft');
select pg_temp.put('draft', (public.asm_admin('draft_save', jsonb_build_object('assessmentId', pg_temp.v('assessment'),
  'mappings', jsonb_build_array(jsonb_build_object('questionId', '1.1', 'elementId', pg_temp.v('el_pc')), jsonb_build_object('questionId', '1.2', 'elementId', pg_temp.v('el_ke'))))))::text);
select throws_ok(format($$select public.asm_admin('draft_save', '{"assessmentId": "%s", "mappings": [{"questionId": "q_short", "elementId": "%s"}]}')$$, pg_temp.v('assessment'), pg_temp.v('el_pc')), '22023', 'Question q_short is not in the workbook PDF', 'P4 the mapping is keyed by the workbook''s printed question numbers');
select is((pg_temp.s('draft')::jsonb->>'ok')::boolean, true, 'the unit mapping saves, keyed by the printed question numbers');
select pg_temp.put('v1', pg_temp.s('draft')::jsonb->>'versionId');
select is((select count(*)::int from public.asm_unit_mappings where version_id = pg_temp.v('v1')), 2, 'the mapping rows are on the draft');
select is(jsonb_array_length(public.asm_admin('coverage', jsonb_build_object('versionId', pg_temp.v('v1')))->'gaps'), 1, 'coverage shows the unmapped element as a gap');
select is(public.asm_admin('coverage', jsonb_build_object('versionId', pg_temp.v('v1')))->'unmappedQuestions', '["2.1"]'::jsonb, 'P4 coverage lists the workbook questions not mapped yet');

-- ASM-ANY-LAYOUT (20261127170517): a field set by AI waits for the admin's Accept / Reject before Publish; layout profiles; AI usage
select is((public.asm_template_save(pg_temp.v('assessment')::uuid, jsonb_set(pg_temp.tplmain(pg_temp.s('assessment') || '/' || repeat('c', 64) || '.pdf'), '{fields,0,review}', '"pending"')))->>'ok', 'true', 'ANY a template with a pending AI field saves (the admin reviews it later)');
select is((public.asm_admin('assessment_get', jsonb_build_object('id', pg_temp.v('assessment')))->'editing'->>'aiPending')::int, 1, 'ANY the editing summary counts the AI fields waiting for review');
select is((public.asm_admin('version_publish', jsonb_build_object('assessmentId', pg_temp.v('assessment'))))->'errors'->0->>'code', 'ai_pending', 'ANY Publish waits until every AI field is accepted or rejected');
select is((public.asm_template_save(pg_temp.v('assessment')::uuid, pg_temp.tplmain(pg_temp.s('assessment') || '/' || repeat('c', 64) || '.pdf')))->>'ok', 'true', 'ANY reviewed: the template saves again without pending fields');
select is(jsonb_array_length(public.asm_layout_profile_save(repeat('a', 64), '["unit code: #"]', '[{"key":"cell|student name|||#1","set":{"role":"auto","kind":"auto","dataKey":"student_name"}},{"key":"tick|by hand||||#1","set":null}]', pg_temp.v('assessment')::uuid)->'corrections'), 2, 'ANY an admin saves a layout profile (two decisions)');
select pg_temp.put('profile2', public.asm_layout_profile_save(repeat('a', 64), '[]', '[{"key":"tick|by hand||||#1","set":{"role":"trainer","kind":"checkbox"}},{"key":"cell|notes|||#1","set":null}]', pg_temp.v('assessment')::uuid)::text);
select is((select string_agg(c->>'key', ',' order by c->>'key') from jsonb_array_elements(pg_temp.s('profile2')::jsonb->'corrections') c)
  || '/' || (select c->'set'->>'kind' from jsonb_array_elements(public.asm_layout_profile_get(repeat('a', 64))->'corrections') c where c->>'key' = 'tick|by hand||||#1'),
  'cell|notes|||#1,cell|student name|||#1,tick|by hand||||#1/checkbox', 'ANY a later save merges: a new decision for the same area replaces the old one, the others stay');
select is(public.asm_ai_usage_summary(pg_temp.v('assessment')::uuid)->>'limitUsd', '2', 'ANY the AI usage of a workbook is reported with its US$2 limit');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok($$select public.asm_layout_profile_get(repeat('a', 64))$$, '42501', null, 'ANY layout profiles are for Admins and RTO Managers only');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');

-- publishing freezes the version
select throws_ok(format($$select public.asm_admin('version_publish', '{"assessmentId": "%s"}')$$, '00000000-0000-0000-0000-000000000000'), 'P0002', null, 'publishing an unknown assessment fails');
select is((public.asm_admin('version_publish', jsonb_build_object('assessmentId', pg_temp.v('assessment')))->>'ok')::boolean, true, 'the draft publishes');
select is((select status from public.asm_versions where id = pg_temp.v('v1')), 'published', 'version 1 is published');
select is((select checksum from public.asm_versions where id = pg_temp.v('v1')), (select encode(sha256(convert_to(template::text, 'UTF8')), 'hex') from public.asm_versions where id = pg_temp.v('v1')), 'the checksum is the sha-256 of the workbook PDF template');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_versions set template = jsonb_set(template, '{tasks,0,title}', '"changed"') where id = '%s'$$, pg_temp.v('v1')), '42501', null, 'a published workbook template cannot be changed, even by the database owner');
select throws_ok(format($$update public.asm_versions set status = 'draft' where id = '%s'$$, pg_temp.v('v1')), '42501', null, 'a published version cannot go back to draft');
select throws_ok(format($$delete from public.asm_versions where id = '%s'$$, pg_temp.v('v1')), '42501', null, 'a published version cannot be deleted');

-- editing after publish creates version 2 as a draft, version 1 stays published
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.put('draft2', (public.asm_admin('draft_save', jsonb_build_object('assessmentId', pg_temp.v('assessment'))))::text);
select is((pg_temp.s('draft2')::jsonb->>'versionNo')::int, 2, 'an edit after publishing opens version 2 as a draft');
select pg_temp.put('v2', pg_temp.s('draft2')::jsonb->>'versionId');
select is((select (template is not null)::text || ':' || (select count(*) from public.asm_unit_mappings m where m.version_id = v.id) from public.asm_versions v where id = pg_temp.v('v2')), 'true:2', 'the new draft inherits the workbook PDF template and the mapping');
select is((select status from public.asm_versions where id = pg_temp.v('v1')), 'published', 'version 1 is still published');
select throws_ok(format($$select public.asm_admin('draft_save', '{"assessmentId": "%s", "expectedUpdatedAt": "2000-01-01T00:00:00Z"}')$$, pg_temp.v('assessment')), '40001', null, 'a stale draft save is refused (concurrency)');

-- ---------------------------------------------------------------- permissions on the admin surface
select pg_temp.as_user('a5000000-0000-0000-0000-000000000002');
select throws_ok($$select public.asm_admin('assessment_list')$$, '42501', null, 'an Editor cannot use the assessment admin');
select is((select count(*)::int from public.asm_assessments), 0, 'an Editor reads no assessment rows');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok($$select public.asm_admin('assessment_list')$$, '42501', null, 'a student cannot use the assessment admin');
select throws_ok($$select public.asm_trainer('my_assignments')$$, '42501', null, 'a student is not a trainer');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok($$select public.asm_admin('assessment_list')$$, '42501', null, 'a trainer cannot use the assessment admin');
select throws_ok($$select public.asm_student('my_assessments')$$, '42501', null, 'a trainer is not a student');
select is((select count(*)::int from public.asm_assessments), 0, 'before any assignment a trainer reads no assessment');

-- ---------------------------------------------------------------- assignment to a batch (brief section 7)
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_admin('assignment_create', '{"assessmentId": "%s", "batchIds": ["f5000000-0000-0000-0000-00000000ffff"], "dueAt": "2026-12-01T06:00:00Z", "lateUntil": "2026-12-08T06:00:00Z"}')$$, pg_temp.v('assessment')), '23503', null, 'a batch that is not on the course is refused');
select pg_temp.put('assign', (public.asm_admin('assignment_create', jsonb_build_object('assessmentId', pg_temp.v('assessment'), 'batchIds', '["f5000000-0000-0000-0000-000000000011"]'::jsonb, 'dueAt', (now() + interval '10 days')::text, 'lateUntil', (now() + interval '20 days')::text,
  'events', jsonb_build_array(jsonb_build_object('kind', 'practical', 'title', 'Workshop observation', 'startsAt', (now() + interval '5 days')::text, 'endsAt', (now() + interval '5 days 2 hours')::text)))))::text);
select is((pg_temp.s('assign')::jsonb->>'created')::int, 1, 'the published version is assigned to batch G1');
select pg_temp.put('assignment', (select id::text from public.asm_assignments where version_id = pg_temp.v('v1') and intake_id = 'f5000000-0000-0000-0000-000000000011'));
select pg_temp.as_postgres();
select is((select array_agg(x order by x) from public.asm_assignment_eligible(pg_temp.v('assignment')) x), array['e5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000013']::uuid[], 'eligible students are the active enrolments of the batch');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_notifications where event = 'published' and recipient_role = 'student' and assignment_id = pg_temp.v('assignment')), 2, 'both students are told the assessment is published');
select is((select count(*)::int from public.asm_notifications where event = 'published' and recipient_role = 'trainer' and assignment_id = pg_temp.v('assignment')), 1, 'the batch trainer is told too');
select is((select count(*)::int from public.notification_deliveries d join public.asm_notifications n on n.id = d.assessment_event_id where n.assignment_id = pg_temp.v('assignment')), 3, 'each notification queued an email through the existing outbox');
select is((select count(*)::int from public.asm_schedule_events where assignment_id = pg_temp.v('assignment')), 2, 'the due date and the practical session are calendar events');

-- ---------------------------------------------------------------- the student completes it
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select is(jsonb_array_length(public.asm_student('my_assessments')), 0, 'a student of another batch sees nothing');
select throws_ok(format($$select public.asm_student('assessment_open', '{"assignmentId": "%s"}')$$, pg_temp.v('assignment')), '42501', null, 'a student of another batch cannot open it');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select is(jsonb_array_length(public.asm_student('my_assessments')), 1, 'the enrolled student sees the assessment');
select pg_temp.put('open', (public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('assignment'))))::text);
select pg_temp.put('attempt', pg_temp.s('open')::jsonb->'attempt'->>'id');
select is(pg_temp.s('open')::jsonb->'attempt'->>'state', 'draft', 'opening creates attempt 1 as a draft');
-- ASM-OPEN-RACE (20261123235517): a start returns the open attempt; one open attempt per student per assignment (the two-session
-- race itself runs in the lab e2e "ASM-OPEN-RACE", pgTAP has one session)
select is((public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('assignment'))))->'attempt'->>'id', pg_temp.s('attempt'), 'open race: opening again returns the same open attempt');
select pg_temp.as_postgres();
select is(public.asm_start_attempt(pg_temp.v('assignment'), (select student_id from public.asm_attempts where id = pg_temp.v('attempt')), null)::text, pg_temp.s('attempt'), 'open race: a start while an attempt is open returns that attempt');
select throws_ok(format($$select public.asm_next_attempt('%s', '%s', now(), null, false)$$, pg_temp.v('assignment'), (select student_id from public.asm_attempts where id = pg_temp.v('attempt'))), '23505', 'The student already has an open attempt', 'open race: a staff reassessment still refuses a second open attempt');
select throws_ok(format($$insert into public.asm_attempts(assignment_id, version_id, student_id, attempt_no, due_at) select assignment_id, version_id, student_id, attempt_no + 1, due_at from public.asm_attempts where id = '%s'$$, pg_temp.v('attempt')), '23505', null, 'open race: the database refuses a second open attempt (asm_attempts_one_open)');
-- ASM-AI-IMPORT stage 3: signatures on an attempt (asm_sign / asm_signatures, migration 20261125120517)
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select is(public.asm_sign(pg_temp.v('attempt'), 'student_declaration', 'typed', null, 'I declare this work is my own.')->>'kind', 'student_declaration', 'SIG the student signs the declaration on a draft attempt');
select is((public.asm_sign(pg_temp.v('attempt'), 'student_declaration', 'typed', null, 'again')->>'statement'), 'I declare this work is my own.', 'SIG signing again returns the first signature (never replaced)');
select throws_ok(format($$select public.asm_sign('%s', 'student_acknowledgement', 'typed', null, '')$$, pg_temp.v('attempt')), '22023', null, 'SIG no acknowledgement before there are results');
select is(jsonb_array_length(public.asm_signatures(pg_temp.v('attempt'))), 1, 'SIG the student reads their own signatures');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select throws_ok(format($$select public.asm_sign('%s', 'student_declaration', 'typed', null, '')$$, pg_temp.v('attempt')), '42501', null, 'SIG a classmate cannot sign someone else''s attempt');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.asm_sign('%s', 'assessor_signoff', 'typed', null, '')$$, pg_temp.v('attempt')), '22023', null, 'SIG the assessor signs off only a marked attempt');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_attempt_signatures set signer_name = 'x' where attempt_id = '%s'$$, pg_temp.v('attempt')), '42501', null, 'SIG a signature is never changed');
select ok(not has_function_privilege('authenticated', 'public.asm_start_attempt(uuid,uuid,uuid)', 'execute') and not has_function_privilege('anon', 'public.asm_start_attempt(uuid,uuid,uuid)', 'execute'), 'open race: asm_start_attempt is called by asm_student only, not by users');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select is(public.asm_jsonb_forbidden_key(pg_temp.s('open')::jsonb), null, 'the student payload carries no key, model answer or assessor guidance');
select ok(not (pg_temp.s('open')::jsonb ? 'keys'), 'the student payload has no keys collection');
select is((select count(*)::int from public.asm_results), 0, 'the student reads no result rows before the attempt is returned');
select is((select count(*)::int from public.asm_assessments), 1, 'the student reads the assigned assessment only');
select is((select count(*)::int from public.asm_versions), 1, 'the student reads the assigned published version and not the draft');

-- storage: the student writes under the draft attempt only
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-evidence', '%s/q_file/evidence.pdf')$$, pg_temp.v('attempt')), 'the student can upload under their draft attempt');
select throws_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-evidence', '%s/assessor/notes.pdf')$$, pg_temp.v('attempt')), '42501', null, 'the student cannot write to the assessor folder');
select throws_ok($$insert into storage.objects(bucket_id, name) values ('assessment-evidence', '00000000-0000-0000-0000-000000000000/q_file/x.pdf')$$, '42501', null, 'the student cannot write under a foreign attempt id');
select pg_temp.put('ev', (public.asm_student('evidence_register', jsonb_build_object('attemptId', pg_temp.v('attempt'), 'questionId', 'q_file', 'path', pg_temp.v('attempt') || '/q_file/evidence.pdf', 'fileName', 'evidence.pdf', 'mime', 'application/pdf', 'bytes', 1234)))->>'id');
select ok(pg_temp.v('ev') is not null, 'the uploaded file is registered as evidence');
-- ASM-IMPORT: an attachment under a text question (config.allowAttachment) is evidence of that question; the answer stays the text
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-evidence', '%s/1.1/photo.png')$$, pg_temp.v('attempt')), 'ASM-IMPORT the student can attach a file under a text question');
select pg_temp.put('ev_att', (public.asm_student('evidence_register', jsonb_build_object('attemptId', pg_temp.v('attempt'), 'questionId', '1.1', 'path', pg_temp.v('attempt') || '/1.1/photo.png', 'fileName', 'photo.png', 'mime', 'image/png', 'bytes', 2048)))->>'id');
select is((select question_id from public.asm_evidence_files where id = pg_temp.v('ev_att')::uuid), '1.1', 'ASM-IMPORT the attachment is registered as evidence of that question');
select is((public.asm_student('evidence_remove', jsonb_build_object('id', pg_temp.v('ev_att'))))->>'ok', 'true', 'ASM-IMPORT the student can remove the attachment while the attempt is a draft');
select throws_ok(format($$select public.asm_student('evidence_register', '{"attemptId": "%s", "questionId": "q_file", "path": "%s/q_file/missing.pdf"}')$$, pg_temp.v('attempt'), pg_temp.v('attempt')), 'P0002', null, 'a path with no uploaded object cannot be registered');

-- drafts, validation, submission
select pg_temp.put('save1', (public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('attempt'), 'responses', '{"pdf": {"s11": "Gloves"}}'::jsonb)))::text);
select is((pg_temp.s('save1')::jsonb->>'ok')::boolean, true, 'a draft saves');
select throws_ok(format($$select public.asm_student('draft_save', '{"attemptId": "%s", "responses": {}, "rowVersion": 1}')$$, pg_temp.v('attempt')), '40001', null, 'a save with a stale row version is refused');
select pg_temp.put('sub_bad', (public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('attempt'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses() #- '{pdf,s11}' #- '{pdf,s21}', 'declaration', '{"signature": "Sam Student", "agreed": true}'::jsonb)))::text);
select is((pg_temp.s('sub_bad')::jsonb->>'ok')::boolean, false, 'a submission with missing required answers is refused');
select is((select count(*)::int from jsonb_array_elements(pg_temp.s('sub_bad')::jsonb->'errors') e where e->>'questionKey' in ('1.1', '2.1')), 2, 'both missing answers are named');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('attempt'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "", "agreed": true}'::jsonb)))->'errors'->0->>'code', 'declaration', 'the declaration needs a typed name');
select pg_temp.put('sub', (public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('attempt'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sam Student", "agreed": true}'::jsonb)))::text);
select is((pg_temp.s('sub')::jsonb->>'ok')::boolean, true, 'a complete submission with the declaration succeeds');
select is((select attempt_on from public.asm_attempts where id = pg_temp.v('attempt')), (now() at time zone 'Australia/Melbourne')::date, 'DATE-RULES attempt 1 submitted before the unit end date is dated the submission day (the earlier of the two)');
select matches(pg_temp.s('sub')::jsonb->>'receiptNo', '^ASM-[0-9]{4}-[0-9]{6}$', 'a receipt number is issued');
select is((select state from public.asm_attempts where id = pg_temp.v('attempt')), 'submitted', 'the attempt is submitted');
select is((select responses_hash from public.asm_attempts where id = pg_temp.v('attempt')), (select encode(sha256(convert_to(responses::text, 'UTF8')), 'hex') from public.asm_attempts where id = pg_temp.v('attempt')), 'the submission hash is the sha-256 of the responses');
select is((select declaration->>'signature' from public.asm_attempts where id = pg_temp.v('attempt')), 'Sam Student', 'the typed signature is kept with the declaration text hash');
select throws_ok(format($$select public.asm_student('draft_save', '{"attemptId": "%s", "responses": {}}')$$, pg_temp.v('attempt')), '42501', null, 'a submitted attempt no longer accepts draft saves');
select throws_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-evidence', '%s/q_file/late.pdf')$$, pg_temp.v('attempt')), '42501', null, 'no more uploads after submission');
select is((select count(*)::int from public.asm_results where attempt_id = pg_temp.v('attempt')), 0, 'the student still reads no results while marking is pending');
select is((select count(*)::int from public.asm_notifications where recipient_auth_user = 'a5000000-0000-0000-0000-000000000011' and event = 'submitted'), 1, 'the student gets a receipt notification');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_attempts set responses = '{}' where id = '%s'$$, pg_temp.v('attempt')), '42501', null, 'submitted responses are locked at the database');
select throws_ok(format($$update public.asm_attempts set version_id = '%s' where id = '%s'$$, pg_temp.v('v2'), pg_temp.v('attempt')), '42501', null, 'an attempt can never move to another version');
select throws_ok(format($$delete from public.asm_attempts where id = '%s'$$, pg_temp.v('attempt')), '42501', null, 'attempts are never deleted');
select is((select count(*)::int from public.asm_unit_outcomes where assessment_id = pg_temp.v('assessment')), 0, 'nothing is marked Competent automatically');

-- ownership: the classmate and the other trainer see nothing of this attempt
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((select count(*)::int from public.asm_attempts where id = pg_temp.v('attempt')), 0, 'a classmate cannot read the attempt');
select is((select count(*)::int from public.asm_evidence_files where attempt_id = pg_temp.v('attempt')), 0, 'a classmate cannot list its evidence');
select is((select count(*)::int from storage.objects where bucket_id = 'assessment-evidence' and name like pg_temp.v('attempt') || '/%'), 0, 'a classmate cannot read its storage objects');
select throws_ok(format($$select public.asm_student('submit', '{"attemptId": "%s", "responses": {}, "declaration": {"signature": "X", "agreed": true}}')$$, pg_temp.v('attempt')), 'P0002', null, 'a classmate cannot submit it (tampered id)');
select throws_ok(format($$select public.asm_student('results', '{"attemptId": "%s"}')$$, pg_temp.v('attempt')), 'P0002', null, 'a classmate cannot read its results');
select is((select count(*)::int from public.asm_notifications where recipient_auth_user <> 'a5000000-0000-0000-0000-000000000013'), 0, 'notifications are private to their recipient');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is(jsonb_array_length(public.asm_trainer('pending_marking')), 0, 'the trainer of another batch has nothing to mark');
select is((select count(*)::int from public.asm_attempts), 0, 'the trainer of another batch reads no attempt');
select throws_ok(format($$select public.asm_trainer('attempt_get', '{"id": "%s"}')$$, pg_temp.v('attempt')), '42501', null, 'the trainer of another batch cannot open the attempt');
select throws_ok(format($$select public.asm_trainer('mark_return', '{"id": "%s", "outcome": "S"}')$$, pg_temp.v('attempt')), '42501', null, 'the trainer of another batch cannot decide it');

-- ---------------------------------------------------------------- the assessor marks
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is(jsonb_array_length(public.asm_trainer('pending_marking')), 1, 'the batch trainer sees the submission to mark');
select is((select count(*)::int from storage.objects where bucket_id = 'assessment-evidence' and name like pg_temp.v('attempt') || '/%'), 2, 'the batch trainer reads the evidence objects (the q_file evidence and the ASM-IMPORT attachment object)');
select pg_temp.put('tget', (public.asm_trainer('attempt_get', jsonb_build_object('id', pg_temp.v('attempt'))))::text);
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('attempt'), 'outcome', 'S')))->'errors'->0->>'message', 'Task 1 · Q1 is not marked yet.', 'the decision waits for every question''s mark');
select pg_temp.put('mark', (public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('attempt'),
  'results', pg_temp.all_marks('NYS') || '[{"questionId":"1.2","outcome":"NYS","feedback":"Never: isolate first"}]'::jsonb,
  'taskResults', '[{"taskId":"1","feedback":"Redo Q2"},{"taskId":"2"}]'::jsonb, 'overallFeedback', 'Nearly there')))::text);
select is(pg_temp.s('mark')::jsonb->>'state', 'marking', 'marking moves the attempt to marking');
select is((select string_agg(task_id || '=' || outcome, ',' order by task_id) from public.asm_task_results where attempt_id = pg_temp.v('attempt')), '1=NYS,2=S', 'ASM-IMPORT-SIMPLE: each task''s result is automatic: task 1 Not Satisfactory (its Q2 is No), task 2 Satisfactory (every question Yes)');
select throws_ok(format($$select public.asm_trainer('mark_return', '{"id": "%s", "outcome": "NYS", "rowVersion": 1}')$$, pg_temp.v('attempt')), '40001', null, 'a decision with a stale row version is refused');
select pg_temp.put('ret', (public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('attempt'), 'outcome', 'NYS', 'overallFeedback', 'Fix Q2 and resubmit')))::text);
select is((pg_temp.s('ret')::jsonb->>'ok')::boolean, true, 'the assessor returns the attempt as Not Yet Satisfactory');
select pg_temp.put('attempt2', pg_temp.s('ret')::jsonb->>'nextAttemptId');
select is((select state from public.asm_attempts where id = pg_temp.v('attempt')), 'returned', 'attempt 1 is returned');
select is((select state || '/' || attempt_no from public.asm_attempts where id = pg_temp.v('attempt2')), 'draft/2', 'attempt 2 opens as a draft (reassessment)');
select is((select responses->'pdf'->>'s11' from public.asm_attempts where id = pg_temp.v('attempt2')), 'Gloves and safety glasses protect hands and eyes', 'attempt 2 carries the previous answers');
select is((select count(*)::int from public.asm_evidence_files where attempt_id = pg_temp.v('attempt2')), 1, 'attempt 2 carries the previous evidence');
select is((select state from public.asm_reassessments where attempt_id = pg_temp.v('attempt')), 'opened', 'the reassessment is recorded');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_results set outcome = 'S' where attempt_id = '%s' and question_id = '1.2'$$, pg_temp.v('attempt')), '42501', null, 'results of a returned attempt are frozen');
-- ASM-DATES (owner 2026-11-27): students never enter dates; the database keeps every date to the rules
select is((select marked_on from public.asm_attempts where id = pg_temp.v('attempt')), (now() at time zone public.institution_tz())::date, 'DATES attempt 1 released without a chosen marking date is marked on the release day');
select throws_like(format($$update public.asm_attempts set marked_on = marked_on - 1 where id = '%s'$$, pg_temp.v('attempt')), '%keeps its marking date%', 'DATES a released result keeps its marking date');
select throws_like(format($$update public.asm_attempts set state = 'submitted', submitted_at = timestamptz '2025-12-01 10:00+11' where id = '%s'$$, pg_temp.v('attempt2')), '%opens on%', 'DATES 1 a submission before the assignment opens is refused');
select throws_like(format($$update public.asm_attempts set state = 'submitted', submitted_at = now() + interval '30 days' where id = '%s'$$, pg_temp.v('attempt2')), '%submission window closed%', 'DATES 1 a submission after the end of the window is refused');
select throws_like(format($$update public.asm_attempts set state = 'submitted', submitted_at = now() - interval '1 day' where id = '%s'$$, pg_temp.v('attempt2')), '%on or after the day the previous attempt was marked%', 'DATES 4 a resubmission before the day attempt 1 was marked is refused');
select throws_like(format($$update public.asm_attempts set acknowledged_at = now() - interval '1 day' where id = '%s'$$, pg_temp.v('attempt')), '%acknowledgement cannot be dated before the marking date%', 'DATES 5 an acknowledgement dated before the marking date is refused');
select throws_like(format($$insert into public.asm_attempt_signatures(attempt_id, kind, signer_user, signer_role, signer_name, method, signed_at) values ('%s', 'student_acknowledgement', 'a5000000-0000-0000-0000-000000000011', 'student', 'Sam Student', 'typed', now() - interval '1 day')$$, pg_temp.v('attempt')), '%acknowledgement cannot be dated before the marking date%', 'DATES 5 a signed acknowledgement dated before the marking date is refused');
select is(jsonb_array_length(public.asm_template_missing(jsonb_set(pg_temp.tplmain('x'), '{fields}', pg_temp.tplmain('x')->'fields' || '[{"id":"sd","page":1,"x":0.1,"y":0.9,"w":0.2,"h":0.03,"role":"student","kind":"date","label":"Date","required":true}]'::jsonb), pg_temp.responses(), '{}'::text[])), 0, 'DATES 2 a student date field is never asked for (the PDF prints the submission date)');

-- the student sees the feedback and completes attempt 2
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select is((select count(*)::int from public.asm_results where attempt_id = pg_temp.v('attempt')), 3, 'once returned, the student reads the results');
select is((public.asm_student('results', jsonb_build_object('attemptId', pg_temp.v('attempt'))))->>'overallFeedback', 'Fix Q2 and resubmit', 'the student reads the overall feedback');
select is((select count(*)::int from public.asm_notifications where recipient_auth_user = 'a5000000-0000-0000-0000-000000000011' and event = 'reassessment'), 1, 'the student is told about the reassessment');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('attempt2'), 'responses', pg_temp.responses(), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature": "Sam Student", "agreed": true}'::jsonb)))->>'ok', 'true', 'attempt 2 submits');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('attempt2'), 'results', '[]'::jsonb, 'taskResults', '[{"taskId":"1","outcome":"S"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'attempt 2: marking starts (Q1.1 and Q2.1 carried Satisfactory from attempt 1, Q1.2 not marked yet)');
-- ASM-IMPORT-SIMPLE: the task results the caller sends are not taken: with Q1.2 unmarked task 1 stays undecided, and the decision waits
select is((select count(*)::int from public.asm_task_results where attempt_id = pg_temp.v('attempt2') and task_id = '1' and outcome is not null), 0, 'ASM-IMPORT-SIMPLE: a task stays undecided while any of its questions is unmarked, whatever the caller sends');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('attempt2'), 'outcome', 'S')))->'errors'->0->>'code', 'unmarked', 'ASM-IMPORT-SIMPLE: the sign-off waits until every question is marked (automatic task results)');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('attempt2'), 'results', pg_temp.all_marks('S'), 'taskResults', '[{"taskId":"1","outcome":"NYS"}]'::jsonb)))->>'state', 'marking', 'attempt 2: every question marked Yes');
select is((select string_agg(task_id || '=' || outcome, ',' order by task_id) from public.asm_task_results where attempt_id = pg_temp.v('attempt2')), '1=S,2=S', 'ASM-IMPORT-SIMPLE: every question Yes: both tasks Satisfactory (the NYS the caller sent for task 1 is not taken)');
select throws_like(format($$select public.asm_trainer('mark_save', '{"id": "%s", "markedOn": "%s"}')$$, pg_temp.v('attempt2'), (now() at time zone public.institution_tz())::date - 1), '%cannot be before the student''s attempt date%', 'DATES 3 a marking date before the student''s attempt date is refused');
select throws_like(format($$select public.asm_trainer('mark_save', '{"id": "%s", "markedOn": "%s"}')$$, pg_temp.v('attempt2'), (now() at time zone public.institution_tz())::date + 1), '%cannot be after today%', 'DATES 3 a marking date after today is refused');
select throws_like(format($$select public.asm_trainer('mark_return', '{"id": "%s", "outcome": "S", "markedOn": "%s"}')$$, pg_temp.v('attempt2'), (now() at time zone public.institution_tz())::date - 1), '%cannot be before the student''s attempt date%', 'DATES 3 the decision refuses it too');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('attempt2'), 'markedOn', (now() at time zone public.institution_tz())::date)))->>'state', 'marking', 'DATES 3 the attempt date itself (today) is accepted');
select is((select marked_on from public.asm_attempts where id = pg_temp.v('attempt2')), (now() at time zone public.institution_tz())::date, 'DATES 3 and stored as the marking date');
select pg_temp.as_postgres();
update public.asm_task_results set outcome = 'NYS' where attempt_id = pg_temp.v('attempt2') and task_id = '2';
select is((select outcome from public.asm_task_results where attempt_id = pg_temp.v('attempt2') and task_id = '2'), 'S', 'ASM-IMPORT-SIMPLE: a task result written directly is put back to the rule');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('attempt2'), 'outcome', 'S')))->>'outcome', 'S', 'attempt 2 is Satisfactory');
select is((select state from public.asm_attempts where id = pg_temp.v('attempt2')), 'final', 'a Satisfactory attempt is final');
select is((select count(*)::int from public.asm_attempts where student_id = 'e5000000-0000-0000-0000-000000000011'), 2, 'the history keeps both attempts');

-- ASM-WORKBOOK: the results sheet / workbook PDF cover (asm_attempt_history): every attempt with task outcomes and assessor names, never keys
select pg_temp.put('hist', public.asm_attempt_history(pg_temp.v('attempt')::uuid)::text);
select is((select jsonb_agg(a->>'outcome' order by (a->>'attemptNo')::int) from jsonb_array_elements(pg_temp.s('hist')::jsonb->'attempts') a), '["NYS", "S"]'::jsonb, 'history: both attempts of the assignment with their outcomes, in order (asked from attempt 1)');
select is(pg_temp.s('hist')::jsonb->'attempts'->1->>'assessor', 'Tara Trainer', 'history: the assessor who decided attempt 2 is named');
select is((select r->>'outcome' || '/' || (r->>'assessor') from jsonb_array_elements(pg_temp.s('hist')::jsonb->'attempts'->1->'tasks') r where r->>'taskId' = '2'), 'S/Tara Trainer', 'history: each task''s outcome and who signed it, per attempt');
-- AVETMISS (hosted 20261124173444): every student has a permanent student number, which is the Student ID
select ok((pg_temp.s('hist')::jsonb->'student'->>'name') || '/' || (pg_temp.s('hist')::jsonb->'student'->>'ref') ~ '^Sam Student/(SK[0-9]+|E5000000)$', 'history: cover details (student name, the student number or the short id)');
select ok(pg_temp.s('hist') !~ '(modelAnswer|answerKey|assessorGuidance)', 'history: no assessor keys');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select throws_ok(format($$select public.asm_attempt_history('%s')$$, pg_temp.v('attempt2')), '42501', null, 'history: a trainer of another batch is refused');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select is(jsonb_array_length(public.asm_attempt_history(pg_temp.v('attempt2')::uuid)->'attempts'), 2, 'history: the student reads their own results sheet');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select throws_ok(format($$select public.asm_attempt_history('%s')$$, pg_temp.v('attempt2')), '42501', null, 'history: a classmate is refused');
-- the stored student number is the Student ID
select pg_temp.as_postgres();
select set_config('asm.test_number', coalesce((select student_number from public.enrollment_students where id = 'e5000000-0000-0000-0000-000000000011'), 'E5000000'), true);
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is(public.asm_attempt_history(pg_temp.v('attempt'))->'student'->>'ref', current_setting('asm.test_number'), 'history: the student number, when stored, is the Student ID');

-- unit outcome: explicit sign-off by an authorised assessor only
select throws_ok($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000011", "unitId": "unit-asm-1", "outcome": "C"}')$$, '22023', null, 'no sign-off tick, no outcome');
select pg_temp.put('uo', (public.asm_trainer('unit_outcome_record', jsonb_build_object('studentId', 'e5000000-0000-0000-0000-000000000011', 'unitId', 'unit-asm-1', 'assessmentId', pg_temp.v('assessment'), 'outcome', 'C', 'signOff', true, 'attemptIds', jsonb_build_array(pg_temp.v('attempt2')))))->>'id');
select is((select outcome || '/' || signed_role || '/' || signed_name from public.asm_unit_outcomes where id = pg_temp.v('uo')), 'C/trainer/Tara Trainer', 'the batch trainer signs the student off as Competent');
select throws_ok($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-1", "outcome": "C", "signOff": true}')$$, '42501', null, 'a trainer cannot sign off a student of another batch');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select throws_ok($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000011", "unitId": "unit-asm-1", "outcome": "NYC", "signOff": true}')$$, '42501', null, 'the other trainer cannot sign off this student');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_unit_outcomes set outcome = 'NYC' where id = '%s'$$, pg_temp.v('uo')), '42501', null, 'a recorded outcome is immutable (a new row supersedes it)');
select throws_ok(format($$delete from public.asm_unit_outcomes where id = '%s'$$, pg_temp.v('uo')), '42501', null, 'a recorded outcome cannot be deleted');
select throws_ok($$update public.asm_audit_log set action = 'x' where id = (select min(id) from public.asm_audit_log)$$, '42501', null, 'the audit log is append-only');
select ok((select array_agg(distinct action) from public.asm_audit_log) @> array['assessment_create', 'draft_save', 'version_publish', 'assignment_create', 'attempt_open', 'submit', 'mark_save', 'mark_return', 'unit_outcome_record'], 'every step of the journey is audited');
select is((select count(*)::int from public.asm_audit_log where actor is null and actor_role <> 'system'), 0, 'every audited action names its actor');

-- the student sees competency progress
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select is((select u->>'outcome' from jsonb_array_elements(public.asm_student('progress')->'units') u where u->>'unitId' = 'unit-asm-1'), 'C', 'the student sees the unit as Competent');
select is((select count(*)::int from public.asm_unit_outcomes), 1, 'the student reads their own outcome only');

-- ---------------------------------------------------------------- versioning across the attempt: v2 publishes, attempts stay on v1
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.asm_admin('version_publish', jsonb_build_object('assessmentId', pg_temp.v('assessment'))))->>'versionNo', '2', 'version 2 publishes');
select is((select count(*)::int from public.asm_attempts where version_id = pg_temp.v('v1')), 2, 'the student attempts stay bound to version 1');
select is((select current_version_id from public.asm_assessments where id = pg_temp.v('assessment')), pg_temp.v('v2'), 'new assignments default to version 2');
select is((select (public.asm_admin('report', jsonb_build_object('kind', 'cohort', 'batchId', 'f5000000-0000-0000-0000-000000000011'))->0->>'unitOutcome')), 'C', 'the cohort report shows the unit outcome');
select is((select count(*)::int from jsonb_array_elements(public.asm_admin('overview')->'pendingMarking') p where p->>'assignmentId' = pg_temp.s('assignment')), 0, 'nothing is pending after the decisions');
-- P4: copying an assessment copies its workbook PDF template (pointed at the new assessment's folder) and its mapping
select pg_temp.put('copy', public.asm_admin('assessment_create', jsonb_build_object('courseId', 'course-asm-test', 'unitId', 'unit-asm-1', 'title', 'A copy', 'fromAssessmentId', pg_temp.v('assessment')))::text);
select is(pg_temp.s('copy')::jsonb->'copyPdf'->>'to', (pg_temp.s('copy')::jsonb->>'id') || '/' || repeat('c', 64) || '.pdf', 'P4 the copy''s template points at its own folder (the browser copies the file there)');
select is((select (v.template->'pdf'->>'path') || ':' || (select count(*) from public.asm_unit_mappings m where m.version_id = v.id) from public.asm_versions v where v.assessment_id = (pg_temp.s('copy')::jsonb->>'id')::uuid), (pg_temp.s('copy')::jsonb->'copyPdf'->>'to') || ':2', 'P4 the copy has the template and the mapping');

-- ---------------------------------------------------------------- calendar (D-10)
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select is((select count(*)::int from jsonb_array_elements(public.asm_calendar(current_date, current_date + 30)) e where e->>'kind' in ('assessment_due', 'assessment_practical')), 2, 'the student calendar shows the due date and the practical session');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select is((select count(*)::int from jsonb_array_elements(public.asm_calendar(current_date, current_date + 30)) e where e->>'kind' like 'assessment_%'), 0, 'a student of another batch sees no assessment events');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((select count(*)::int from jsonb_array_elements(public.asm_calendar(current_date, current_date + 30)) e where e->>'kind' = 'assessment_due'), 1, 'the batch trainer calendar shows the due date');
select throws_ok($$select public.asm_calendar(current_date, current_date + 400)$$, '22023', null, 'the calendar range is capped');

-- ---------------------------------------------------------------- batch membership changes (brief 7.9)
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select pg_temp.put('attempt3', (public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('assignment'))))->'attempt'->>'id');
select pg_temp.as_postgres();
update public.intake_enrolments set status = 'withdrawn', withdrawn_on = current_date where intake_id = 'f5000000-0000-0000-0000-000000000011' and student_id = 'e5000000-0000-0000-0000-000000000013';
select is((select state || '/' || void_reason from public.asm_attempts where id = pg_temp.v('attempt3')), 'void/left the intake', 'a student who leaves the batch loses the open draft (kept as history)');
select is((select count(*)::int from public.asm_assignment_eligible(pg_temp.v('assignment'))), 1, 'and is no longer eligible');
-- QUALIFICATION (20261128003517): Cancelled is final; bringing the student back is an Admin undo.
select set_config('qualification.undo', 'on', true);
update public.intake_enrolments set status = 'active' where intake_id = 'f5000000-0000-0000-0000-000000000011' and student_id = 'e5000000-0000-0000-0000-000000000013';
select set_config('qualification.undo', '', true);
select is((select count(*)::int from public.asm_notifications where recipient_auth_user = 'a5000000-0000-0000-0000-000000000013' and event = 'reassigned'), 1, 'a student who joins is told about the open assessment');

-- ---------------------------------------------------------------- tenant isolation (D-03)
select pg_temp.rto('15000000-0000-0000-0000-000000000002');
insert into public.asm_assessments(course_id, title) values ('course-asm-other', 'Other institute assessment');
select is((select tenant_id from public.asm_assessments where course_id = 'course-asm-other'), '15000000-0000-0000-0000-000000000002', 'rows take the tenant of their course');
select throws_ok($$insert into public.asm_assessments(course_id, title, tenant_id) values ('course-asm-other', 'Wrong tenant', '00000000-0000-0000-0000-000000000009')$$, '23503', null, 'a client-supplied tenant that differs from the course is refused');
select throws_ok(format($$update public.asm_assessments set tenant_id = null where course_id = 'course-asm-other'$$), '42501', null, 'tenant ownership is immutable');
select pg_temp.rto();
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.asm_assessments where course_id = 'course-asm-other'), 0, 'the legacy institution admin does not see the other tenant''s assessment');
select is((select count(*)::int from public.asm_assessments where course_id = 'course-asm-test'), 2, 'but sees their own');

-- ---------------------------------------------------------------- no client writes anywhere
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok($$insert into public.asm_assessments(course_id, title) values ('course-asm-test', 'direct')$$, '42501', null, 'even an admin cannot insert assessment rows directly');
select throws_ok(format($$update public.asm_attempts set state = 'final' where id = '%s'$$, pg_temp.v('attempt')), '42501', null, 'nor change attempts directly');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$insert into public.asm_unit_outcomes(student_id, unit_id, outcome, signed_by, signed_role, signed_name) values ('e5000000-0000-0000-0000-000000000011', 'unit-asm-1', 'C', '%s', 'trainer', 'x')$$, 'a5000000-0000-0000-0000-000000000003'), '42501', null, 'a trainer cannot insert an outcome directly');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$insert into public.asm_results(attempt_id, question_id, outcome) values ('%s', '1.2', 'S')$$, pg_temp.v('attempt')), '42501', null, 'a student cannot write results');
select throws_ok(format($$update public.asm_notifications set read_at = now() where recipient_auth_user = '%s'$$, 'a5000000-0000-0000-0000-000000000011'), '42501', null, 'notifications are read through the RPC, not written directly');
select is((public.asm_student('notification_read'))->>'ok', 'true', 'the student marks their notifications read');
select is((select count(*)::int from public.asm_notifications where recipient_auth_user = 'a5000000-0000-0000-0000-000000000011' and read_at is null), 0, 'and they are read');

-- ---------------------------------------------------------------- hardening T2 (20261113450000): anon, student A vs B, trainer of G2 vs G1, tenant 1 vs 2
select pg_temp.as_postgres();
set local role anon;
select throws_ok($$select public.asm_admin('me')$$, '42501', null, 'T2 anon: asm_admin is not executable');
select throws_ok($$select public.asm_trainer('me')$$, '42501', null, 'T2 anon: asm_trainer is not executable');
select throws_ok($$select public.asm_student('me')$$, '42501', null, 'T2 anon: asm_student is not executable');
select throws_ok($$select public.asm_calendar(current_date, current_date)$$, '42501', null, 'T2 anon: asm_calendar is not executable');
select throws_ok($$select public.asm_evidence_path_readable('x')$$, '42501', null, 'T2 anon: the storage path helpers are not executable');
select throws_ok($$select count(*) from public.asm_attempts$$, '42501', null, 'T2 anon: attempts are not readable');
select pg_temp.as_postgres();
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'asm\_%' and p.proconfig is null), 0, 'T2 every asm_* function pins its search_path');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'asm\_%' and has_function_privilege('anon', p.oid, 'execute')), 0, 'T2 no asm_* function is executable by anon');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'asm\_%' and p.prorettype = 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute')), 0, 'T2 no asm_* trigger function is executable by signed-in users');
-- a fresh draft of student A (student1) through the admin override, for the ownership checks below
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.put('draftA', (public.asm_admin('attempt_reopen', jsonb_build_object('id', pg_temp.v('attempt2'), 'reason', 'T2 fixture')))->>'attemptId');
-- student B (student2, batch G2) against student A's work
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select throws_ok(format($$select public.asm_student('draft_save', '{"attemptId":"%s","responses":{"pdf":{"s11":"mine"}}}')$$, pg_temp.v('draftA')), 'P0002', null, 'T2 student B cannot save student A''s draft');
select throws_ok(format($$select public.asm_student('submit', '{"attemptId":"%s","responses":{},"declaration":{"signature":"Sue","agreed":true}}')$$, pg_temp.v('draftA')), 'P0002', null, 'T2 student B cannot submit student A''s draft');
select throws_ok(format($$select public.asm_student('results', '{"attemptId":"%s"}')$$, pg_temp.v('attempt2')), 'P0002', null, 'T2 student B cannot read student A''s results');
select throws_ok(format($$select public.asm_student('evidence_register', '{"attemptId":"%s","path":"%s/q_file/x.pdf"}')$$, pg_temp.v('draftA'), pg_temp.v('draftA')), 'P0002', null, 'T2 student B cannot register evidence on student A''s attempt');
select throws_ok(format($$select public.asm_student('feedback_post', '{"attemptId":"%s","body":"hi"}')$$, pg_temp.v('attempt2')), 'P0002', null, 'T2 student B cannot post on student A''s thread');
select throws_ok(format($$select public.asm_student('reassessment_request', '{"attemptId":"%s"}')$$, pg_temp.v('attempt')), '42501', null, 'T2 student B cannot request a reassessment of student A''s attempt');
select throws_ok(format($$select public.asm_student('assessment_open', '{"assignmentId":"%s"}')$$, pg_temp.v('assignment')), '42501', null, 'T2 student B is not assigned the G1 assessment');
select is(public.asm_evidence_path_readable(pg_temp.s('attempt2') || '/q_file/x.pdf'), false, 'T2 student B cannot read student A''s evidence path (no signed URL)');
select is(public.asm_evidence_path_writable(pg_temp.s('draftA') || '/q_file/x.pdf'), false, 'T2 student B cannot upload under student A''s draft');
select throws_ok(format($$insert into storage.objects(bucket_id, name, owner) values ('assessment-evidence', '%s/q_file/x.pdf', auth.uid())$$, pg_temp.v('draftA')), '42501', null, 'T2 storage refuses student B''s upload under student A''s attempt');
select is((select count(*)::int from public.asm_attempts where student_id = 'e5000000-0000-0000-0000-000000000011'), 0, 'T2 RLS hides student A''s attempts from student B');
select throws_ok(format($$select public.asm_trainer('attempt_get', '{"id":"%s"}')$$, pg_temp.v('attempt2')), '42501', null, 'T2 a student cannot use the trainer RPC');
select throws_ok($$select public.asm_admin('assessment_list')$$, '42501', null, 'T2 a student cannot use the admin RPC');
-- trainer of G2 (Tom) against G1 work
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select throws_ok(format($$select public.asm_trainer('attempt_get', '{"id":"%s"}')$$, pg_temp.v('attempt2')), '42501', null, 'T2 the G2 trainer cannot open a G1 attempt');
select throws_ok(format($$select public.asm_trainer('mark_save', '{"id":"%s","results":[]}')$$, pg_temp.v('attempt')), '42501', null, 'T2 the G2 trainer cannot mark a G1 attempt');
select throws_ok(format($$select public.asm_trainer('mark_return', '{"id":"%s","outcome":"S"}')$$, pg_temp.v('attempt')), '42501', null, 'T2 the G2 trainer cannot decide a G1 attempt');
select throws_ok(format($$select public.asm_trainer('assignment_students', '{"id":"%s"}')$$, pg_temp.v('assignment')), '42501', null, 'T2 the G2 trainer cannot list the G1 assignment');
select throws_ok(format($$select public.asm_trainer('evidence_register', '{"attemptId":"%s","path":"%s/assessor/x.pdf"}')$$, pg_temp.v('attempt'), pg_temp.v('attempt')), '42501', null, 'T2 the G2 trainer cannot attach assessor files to a G1 attempt');
select throws_ok($$select public.asm_trainer('student_progress', '{"studentId":"e5000000-0000-0000-0000-000000000011"}')$$, '42501', null, 'T2 the G2 trainer cannot read a G1 student''s progress');
select is(public.asm_trainer_on_assignment(pg_temp.v('assignment'), 'b5000000-0000-0000-0000-000000000003'), false, 'T2 the scope helper does not answer for another trainer''s profile');
select is(public.asm_trainer_on_assignment(pg_temp.v('assignment')), false, 'T2 the G2 trainer is not on the G1 assignment');
select is((select count(*)::int from public.asm_attempts where assignment_id = pg_temp.v('assignment')), 0, 'T2 RLS hides G1 attempts from the G2 trainer');
select is(public.asm_evidence_path_readable(pg_temp.s('attempt2') || '/q_file/x.pdf'), false, 'T2 the G2 trainer cannot read G1 evidence');
select is(public.asm_evidence_path_writable(pg_temp.s('attempt') || '/assessor/x.pdf'), false, 'T2 the G2 trainer cannot upload assessor files on G1');
-- tenant 2 (Other Institute, its own domain) with the same CMS admin login
select pg_temp.as_postgres();
select pg_temp.rto(''); -- from here the web address of the request chooses the RTO, as on the live site
insert into public.tenant_domains(hostname, tenant_id, verified_at, verification_evidence) values ('other.asm.example.test', '15000000-0000-0000-0000-000000000002', now(), 'test');
insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values ('15000000-0000-0000-0000-000000000002', 'a5000000-0000-0000-0000-000000000001', 'tenant_admin', true); -- the same person is an Admin at both
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select set_config('request.headers', '{"x-tenant-domain":"other.asm.example.test"}', true);
select is(public.tenant_scope('15000000-0000-0000-0000-000000000002'), true, 'T2 the admin acts inside tenant 2 under its domain');
select throws_ok(format($$select public.asm_admin('assessment_get', '{"id":"%s"}')$$, pg_temp.v('assessment')), 'P0002', null, 'T2 tenant 2 admin cannot read a tenant 1 assessment by id');
select throws_ok(format($$select public.asm_admin('assessment_update', '{"id":"%s","title":"Taken over"}')$$, pg_temp.v('assessment')), 'P0002', null, 'T2 tenant 2 admin cannot edit a tenant 1 assessment');
select throws_ok(format($$select public.asm_admin('draft_save', '{"assessmentId":"%s","definition":{"tasks":[]}}')$$, pg_temp.v('assessment')), 'P0002', null, 'T2 tenant 2 admin cannot write a tenant 1 draft');
select throws_ok(format($$select public.asm_admin('version_get', '{"versionId":"%s"}')$$, pg_temp.v('v1')), 'P0002', null, 'T2 tenant 2 admin cannot read a tenant 1 version (and its keys)');
select throws_ok(format($$select public.asm_admin('assessment_export', '{"id":"%s"}')$$, pg_temp.v('assessment')), 'P0002', null, 'T2 tenant 2 admin cannot export a tenant 1 assessment');
select throws_ok(format($$select public.asm_admin('assignment_get', '{"id":"%s"}')$$, pg_temp.v('assignment')), 'P0002', null, 'T2 tenant 2 admin cannot read a tenant 1 assignment');
select throws_ok(format($$select public.asm_admin('assignment_update', '{"id":"%s","status":"closed"}')$$, pg_temp.v('assignment')), 'P0002', null, 'T2 tenant 2 admin cannot change a tenant 1 assignment');
select throws_ok(format($$select public.asm_admin('attempt_get', '{"id":"%s"}')$$, pg_temp.v('attempt2')), 'P0002', null, 'T2 tenant 2 admin cannot read a tenant 1 attempt');
select throws_ok(format($$select public.asm_admin('attempt_void', '{"id":"%s"}')$$, pg_temp.v('draftA')), 'P0002', null, 'T2 tenant 2 admin cannot void a tenant 1 attempt');
select throws_ok(format($$select public.asm_admin('attempt_reopen', '{"id":"%s"}')$$, pg_temp.v('attempt2')), 'P0002', null, 'T2 tenant 2 admin cannot reopen a tenant 1 attempt');
select throws_ok(format($$select public.asm_admin('assignment_create', '{"assessmentId":"%s","dueAt":"2030-01-01T00:00:00Z","lateUntil":"2030-01-08T00:00:00Z","batchIds":["f5000000-0000-0000-0000-000000000012"]}')$$, pg_temp.v('assessment')), 'P0002', null, 'T2 tenant 2 admin cannot assign a tenant 1 assessment');
select throws_ok($$select public.asm_admin('assessment_create', '{"courseId":"course-asm-test","title":"Cross"}')$$, 'P0002', null, 'T2 tenant 2 admin cannot create on a tenant 1 course');
select throws_ok(format($$select public.asm_admin('assessment_create', '{"courseId":"course-asm-other","title":"Clone","fromAssessmentId":"%s"}')$$, pg_temp.v('assessment')), 'P0002', null, 'T2 tenant 2 admin cannot clone a tenant 1 assessment');
select throws_ok($$select public.asm_admin('unit_elements_list', '{"unitId":"unit-asm-1"}')$$, 'P0002', null, 'T2 tenant 2 admin cannot read tenant 1 unit elements');
select throws_ok($$select public.asm_admin('unit_outcome_record', '{"studentId":"e5000000-0000-0000-0000-000000000011","unitId":"unit-asm-1","outcome":"C","signOff":true}')$$, 'P0002', null, 'T2 tenant 2 admin cannot sign off a tenant 1 unit');
select is(jsonb_array_length(public.asm_admin('assessment_list')), 1, 'T2 the assessment list shows only tenant 2''s own row (inserted above), nothing of tenant 1');
select is(jsonb_array_length(public.asm_admin('assignment_list')), 0, 'T2 the assignment list shows nothing of tenant 1');
select is(jsonb_array_length(public.asm_admin('outcomes_list')), 0, 'T2 the outcomes list shows nothing of tenant 1');
select is(jsonb_array_length(public.asm_admin('audit_list')), 0, 'T2 the audit list shows nothing of tenant 1');
select is(jsonb_array_length(public.asm_admin('batch_list')), 0, 'T2 the batch list shows nothing of tenant 1');
select is((public.asm_admin('overview'))->>'assignments', '0', 'T2 the overview counts nothing of tenant 1');
select is(jsonb_array_length(public.asm_calendar(date '2026-01-01', date '2026-12-31')), 0, 'T2 the calendar shows nothing of tenant 1');
select pg_temp.put('other_as', (public.asm_admin('assessment_create', '{"courseId":"course-asm-other","title":"Other tenant assessment"}'))->>'id');
select is((select tenant_id from public.asm_assessments where id = pg_temp.v('other_as')), '15000000-0000-0000-0000-000000000002', 'T2 tenant 2 admin creates inside tenant 2');
select is(jsonb_array_length(public.asm_admin('assessment_list')), 2, 'T2 and sees only tenant 2 assessments');
select set_config('request.headers', '', true); select pg_temp.rto();
select throws_ok(format($$select public.asm_admin('assessment_get', '{"id":"%s"}')$$, pg_temp.v('other_as')), 'P0002', null, 'T2 the tenant 1 admin cannot read tenant 2''s assessment by id');
select throws_ok(format($$select public.asm_admin('draft_save', '{"assessmentId":"%s","definition":{"tasks":[]}}')$$, pg_temp.v('other_as')), 'P0002', null, 'T2 nor edit it');
select throws_ok($$select public.asm_admin('assessment_create', '{"courseId":"course-asm-other","title":"Cross"}')$$, 'P0002', null, 'T2 nor create on tenant 2''s course');
select is((select count(*)::int from jsonb_array_elements(public.asm_admin('assessment_list')) x where x->>'id' = pg_temp.s('other_as')), 0, 'T2 the tenant 1 list omits tenant 2');
-- a tenant 1 student and trainer under tenant 2's domain see nothing
select pg_temp.rto('');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select set_config('request.headers', '{"x-tenant-domain":"other.asm.example.test"}', true);
select throws_ok($$select public.asm_student('my_assessments')$$, '42501', 'Only a signed-in student can do this', 'T2 a tenant 1 student is no student under tenant 2''s domain (refused, not an empty list)');
select throws_ok(format($$select public.asm_student('draft_save', '{"attemptId":"%s","responses":{}}')$$, pg_temp.v('draftA')), '42501', 'Only a signed-in student can do this', 'T2 and cannot reach their own draft from there');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok($$select public.asm_trainer('my_assignments')$$, '42501', 'Only active staff can assess', 'T2 a tenant 1 trainer is no staff member under tenant 2''s domain (refused, not an empty list)');
select throws_ok(format($$select public.asm_trainer('attempt_get', '{"id":"%s"}')$$, pg_temp.v('attempt2')), '42501', null, 'T2 and cannot open their own batch''s attempt from there');
select set_config('request.headers', '', true); select pg_temp.rto();
select pg_temp.as_postgres();

-- ---------------------------------------------------------------- hardening T3 (20261113460000, D-22): who may mark and sign off
-- Tom (trainer B) is on batch G2 but holds no trainer role; Tara (trainer A) holds it. require_trainer_role defaults to true.
select pg_temp.as_postgres();
select is((select require_trainer_role from public.asm_settings where tenant_id = current_setting('zz.slit')::uuid), true, 'T3 require_trainer_role defaults to true');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.asm_admin('assignment_create', jsonb_build_object('assessmentId', pg_temp.v('assessment'), 'versionId', pg_temp.v('v1'), 'batchIds', jsonb_build_array('f5000000-0000-0000-0000-000000000012'), 'dueAt', now() + interval '14 days', 'lateUntil', now() + interval '21 days')))->>'created', '1', 'T3 version 1 is assigned to batch G2');
select pg_temp.put('assignment2', (select id::text from public.asm_assignments where version_id = pg_temp.v('v1') and intake_id = 'f5000000-0000-0000-0000-000000000012'));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select pg_temp.put('attemptB', (public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('assignment2'))))->'attempt'->>'id');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('attemptB'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sue Student", "agreed": true}'::jsonb)))->>'ok', 'true', 'T3 student 2 submits on G2');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is((public.asm_trainer('me'))->>'isTrainer', 'false', 'T3 Tom has no trainer role');
select is((public.asm_trainer('me'))->>'requireTrainerRole', 'true', 'T3 and the workspace knows the role is required');
select is((select x->>'canAssess' from jsonb_array_elements(public.asm_trainer('my_assignments')) x where x->>'id' = pg_temp.s('assignment2')), 'false', 'T3 the G2 assignment is listed for Tom as not assessable');
select is((public.asm_trainer('attempt_get', jsonb_build_object('id', pg_temp.v('attemptB'))))->>'state', 'submitted', 'T3 a batch trainer without the role still reads the submission');
select is((public.asm_trainer('attempt_get', jsonb_build_object('id', pg_temp.v('attemptB'))))->>'canAssess', 'false', 'T3 and is told they cannot mark it');
select throws_ok(format($$select public.asm_trainer('mark_save', '{"id":"%s","results":[{"questionId":"1.2","outcome":"S"}]}')$$, pg_temp.v('attemptB')), '42501', null, 'T3 a batch trainer without the trainer role cannot mark');
select throws_ok(format($$select public.asm_trainer('mark_return', '{"id":"%s","outcome":"S"}')$$, pg_temp.v('attemptB')), '42501', null, 'T3 nor decide');
select throws_ok(format($$select public.asm_trainer('evidence_register', '{"attemptId":"%s","path":"%s/assessor/notes.pdf"}')$$, pg_temp.v('attemptB'), pg_temp.v('attemptB')), '42501', null, 'T3 nor attach assessor files');
select is(public.asm_evidence_path_writable(pg_temp.s('attemptB') || '/assessor/notes.pdf'), false, 'T3 nor upload them (storage policy)');
select throws_ok($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-1", "outcome": "C", "signOff": true}')$$, '42501', null, 'T3 nor sign the unit off');
select is(public.asm_can_assess(pg_temp.v('assignment2')), false, 'T3 asm_can_assess says no for Tom');
select is(public.asm_can_assess(pg_temp.v('assignment2'), 'b5000000-0000-0000-0000-000000000003'), false, 'T3 and does not answer for another profile');
-- (b) named assessor: role not required
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assignment_update', '{"id":"%s","trainerStaffIds":["b5000000-0000-0000-0000-000000000004"]}')$$, pg_temp.v('assignment2')), 'T3 the admin names Tom as assessor on the G2 assignment');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is(public.asm_can_assess(pg_temp.v('assignment2')), true, 'T3 a named assessor may assess without the role');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('attemptB'), 'results', '[{"questionId":"1.2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'T3 and marks');
select is(public.asm_evidence_path_writable(pg_temp.s('attemptB') || '/assessor/notes.pdf'), true, 'T3 and may upload assessor files');
select pg_temp.put('uoB', (public.asm_trainer('unit_outcome_record', jsonb_build_object('studentId', 'e5000000-0000-0000-0000-000000000012', 'unitId', 'unit-asm-1', 'outcome', 'NYC', 'signOff', true, 'batchId', 'f5000000-0000-0000-0000-000000000012', 'assessmentId', pg_temp.v('assessment'))))->>'id');
select is((select signed_staff_id::text || '|' || outcome from public.asm_unit_outcomes where id = pg_temp.v('uoB')), 'b5000000-0000-0000-0000-000000000004|NYC', 'T3 a named assessor signs the unit off');
select throws_ok($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-1", "outcome": "C", "signOff": true, "batchId": "f5000000-0000-0000-0000-000000000011"}')$$, '22023', null, 'T3 a batch the student is not in is refused');
select throws_ok($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-2", "outcome": "C", "signOff": true}')$$, '42501', null, 'T3 a unit of the course with no assignment and no role is refused');
select throws_ok(format($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-2", "outcome": "C", "signOff": true, "assessmentId": "%s"}')$$, pg_temp.v('assessment')), '22023', null, 'T3 an assessment of another unit is refused');
-- back to a plain batch trainer: the role requirement can be switched off per institution
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assignment_update', '{"id":"%s","trainerStaffIds":[]}')$$, pg_temp.v('assignment2')), 'T3 the admin removes the named assessor');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is(public.asm_can_assess(pg_temp.v('assignment2')), false, 'T3 Tom is a plain batch trainer again and may not assess');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.as_postgres();
update public.asm_settings set require_trainer_role = false;
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((select bool_and(require_trainer_role)::text from public.asm_settings), 'false', 'T3 the admin switches the role requirement off');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is(public.asm_can_assess(pg_temp.v('assignment2')), true, 'T3 with the requirement off every active batch trainer may assess');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('attemptB'), 'results', pg_temp.all_marks('S'), 'taskResults', '[{"taskId":"1","outcome":"S"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'T3 Tom marks as a plain batch trainer');
select lives_ok($$select public.asm_trainer('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-2", "outcome": "NYC", "signOff": true}')$$, 'T3 and signs off a unit of the course without an assignment');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.as_postgres();
update public.asm_settings set require_trainer_role = true;
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((select bool_and(require_trainer_role)::text from public.asm_settings), 'true', 'T3 the requirement is switched back on');
-- (a) the role itself
select pg_temp.as_postgres();
insert into hr.staff_roles(profile_id, role, granted_by) values ('b5000000-0000-0000-0000-000000000004', 'trainer', 'a5000000-0000-0000-0000-000000000001');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is((public.asm_trainer('me'))->>'isTrainer', 'true', 'T3 Tom now holds the trainer role');
select is(public.asm_can_assess(pg_temp.v('assignment2')), true, 'T3 a batch trainer with the role may assess');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('attemptB'), 'outcome', 'S')))->>'outcome', 'S', 'T3 and decides the attempt');
select is(public.asm_can_assess(pg_temp.v('assignment')), false, 'T3 the role does not reach a batch the trainer is not on');
select pg_temp.as_postgres();
update hr.staff_roles set revoked_at = now() where profile_id = 'b5000000-0000-0000-0000-000000000004' and role = 'trainer';
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is(public.asm_can_assess(pg_temp.v('assignment2')), false, 'T3 a revoked role counts as no role');
-- (c) Admin / RTO Manager, and nobody else
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is(public.asm_can_assess(pg_temp.v('assignment2')), true, 'T3 an Admin / RTO Manager may assess');
select lives_ok($$select public.asm_admin('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-1", "outcome": "C", "signOff": true}')$$, 'T3 the administrator signs the unit off');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000002');
select throws_ok($$select public.asm_admin('unit_outcome_record', '{"studentId": "e5000000-0000-0000-0000-000000000012", "unitId": "unit-asm-1", "outcome": "C", "signOff": true}')$$, '42501', null, 'T3 an Editor cannot sign off');
select is(public.asm_can_assess(pg_temp.v('assignment2')), false, 'T3 nor assess');
select pg_temp.as_postgres();

-- ---------------------------------------------------------------- hardening T4 (20261113470000): the attempt pattern
-- Student 3 (Sid, batch G1) had attempt 1 on the G1 assignment voided when they left the batch; they are back in G1.
select pg_temp.as_postgres();
select is((select count(*)::int from pg_indexes where indexname = 'asm_attempts_one_open'), 1, 'T4 one open attempt per student per assignment is a unique index');
select is((select state from public.asm_attempts where id = pg_temp.v('attempt3')), 'void', 'T4 fixture: student 3''s first attempt is void');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select pg_temp.put('s3a', (public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('assignment'))))->'attempt'->>'id');
select is((select attempt_no || '|' || state from public.asm_attempts where id = pg_temp.v('s3a')), '2|draft', 'T4 after a voided draft the student opens attempt 2 (the void does not block or count)');
select pg_temp.as_postgres();
select is(public.asm_attempt_count(pg_temp.v('assignment'), 'e5000000-0000-0000-0000-000000000013'), 1, 'T4 the void attempt is not counted');
select is((select version_id from public.asm_attempts where id = pg_temp.v('s3a')), pg_temp.v('v1'), 'T4 the new attempt is bound to the assignment''s version');
select throws_ok(format($$insert into public.asm_attempts(assignment_id, version_id, student_id, attempt_no) values ('%s', '%s', 'e5000000-0000-0000-0000-000000000013', 9)$$, pg_temp.v('assignment'), pg_temp.v('v1')), '23505', null, 'T4 a second open attempt is refused by the index');
-- autosave conflicts and immutability
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('s3a'), 'responses', '{"pdf": {"s11": "a"}}'::jsonb, 'rowVersion', 1)))->>'rowVersion', '2', 'T4 a save with the current row version moves it');
select throws_ok(format($$select public.asm_student('draft_save', '{"attemptId": "%s", "responses": {"pdf": {"s11": "b"}}, "rowVersion": 1}')$$, pg_temp.v('s3a')), '40001', null, 'T4 a save from a stale window is refused');
select throws_ok(format($$select public.asm_student('submit', '{"attemptId": "%s", "responses": {}, "rowVersion": 1, "declaration": {"signature": "Sid Student", "agreed": true}}')$$, pg_temp.v('s3a')), '40001', null, 'T4 a submit from a stale window is refused');
select is((select responses->'pdf'->>'s11' from public.asm_attempts where id = pg_temp.v('s3a')), 'a', 'T4 the stale writes changed nothing');
-- late rules: allow + late_until in the past refuses; block refuses after due without late_until; block + late_until ahead accepts and flags
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assignment_update', '{"id": "%s", "availableFrom": "%s", "dueAt": "%s", "lateUntil": "%s"}')$$, pg_temp.v('assignment'), (now() - interval '5 days')::text, (now() - interval '3 days')::text, (now() - interval '1 day')::text), 'T4 fixture: due three days ago, late submissions closed yesterday');
select lives_ok(format($$select public.asm_admin('assignment_student_set', '{"id": "%s", "studentId": "e5000000-0000-0000-0000-000000000013", "dueAt": "%s"}')$$, pg_temp.v('assignment'), (now() - interval '2 days')::text), 'T4 fixture: student 3''s own due date is two days ago (a due-date change reaches every draft of the student)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3a'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))->'errors'->0->>'code', 'late', 'T4 after late_until nothing is accepted, even in allow mode');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_like(format($$select public.asm_admin('assignment_update', '{"id": "%s", "lateUntil": null}')$$, pg_temp.v('assignment')), '%set "Late until"%', 'LATE late work allowed: "late until" cannot be cleared');
select is((public.asm_admin('settings_save', '{"lateSubmission": "block"}'))->>'late_submission', 'block', 'T4 fixture: late submissions blocked');
select lives_ok(format($$select public.asm_admin('assignment_update', '{"id": "%s", "lateUntil": null}')$$, pg_temp.v('assignment')), 'T4 fixture: no late_until (late work blocked: allowed)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3a'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))->'errors'->0->>'code', 'late', 'T4 block mode refuses after the due date');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assignment_update', '{"id": "%s", "lateUntil": "%s"}')$$, pg_temp.v('assignment'), (now() + interval '1 day')::text), 'T4 fixture: late_until extended to tomorrow');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3a'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))->>'ok', 'true', 'T4 block mode accepts inside late_until');
select is((select declaration->>'late' from public.asm_attempts where id = pg_temp.v('s3a')), 'true', 'T4 and the submission is flagged late');
-- ASM-ATTEMPT-DATE-RULES: attempt 1 submitted after the unit end date (late) is dated the unit end date; the real submission time is kept
select is((select attempt_on from public.asm_attempts where id = pg_temp.v('s3a')), ((now() - interval '2 days') at time zone 'Australia/Melbourne')::date, 'DATE-RULES late attempt 1 is dated the unit end date (the student''s own end date)');
select ok((select submitted_at = now() from public.asm_attempts where id = pg_temp.v('s3a')), 'DATE-RULES ...and its real submission time stays in submitted_at');
select pg_temp.as_postgres();
select throws_like(format($$update public.asm_attempts set attempt_on = attempt_on + 1 where id = '%s'$$, pg_temp.v('s3a')), '%set when the attempt is submitted%', 'DATE-RULES the attempt date changes only at office use or by an Admin''s correction');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select throws_ok(format($$select public.asm_student('draft_save', '{"attemptId": "%s", "responses": {"pdf": {"s11": "later"}}, "rowVersion": 99}')$$, pg_temp.v('s3a')), '42501', null, 'T4 a submitted attempt is locked for the student');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_attempts set responses = '{}' where id = '%s'$$, pg_temp.v('s3a')), '42501', null, 'T4 a submitted attempt is immutable even for the owner role');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok($$select public.asm_admin('settings_save', '{"lateSubmission": "allow"}')$$, 'T4 fixture: back to allow');
select throws_like(format($$select public.asm_admin('assignment_create', '{"assessmentId": "%s", "batchIds": ["f5000000-0000-0000-0000-000000000012"], "dueAt": "%s"}')$$, pg_temp.v('assessment'), now() + interval '9 days'), '%set "Late until"%', 'LATE late work allowed: a new assignment without "late until" is refused');
select ok(pg_temp.asm_late_allowed(pg_temp.v('assessment')), 'LATE the assignment form is told that late work is allowed (late until required)');
-- max_attempts: NYS decisions open attempts only under the limit (institution 3, voids not counted); the assessor cannot reopen beyond it, the admin only with overrideLimit
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('s3a'), 'results', pg_temp.all_marks('NYS'), 'taskResults', '[{"taskId":"1","outcome":"NYS"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'T4 the trainer marks attempt 2');
select pg_temp.put('s3b', (public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('s3a'), 'outcome', 'NYS')))->>'nextAttemptId');
select is((select attempt_no || '|' || state from public.asm_attempts where id = pg_temp.v('s3b')), '3|draft', 'T4 NYS opens attempt 3 (one counted so far)');
-- ASM-END-DATE-RESET: the reassessment window (5 days) is capped at the student's end date (Late until is tomorrow here)
select pg_temp.as_postgres();
select ok((select due_at = public.asm_student_end(assignment_id, student_id) and due_at < now() + interval '5 days' from public.asm_attempts where id = pg_temp.v('s3b')), 'T4 the reassessment window (5 days) is capped at the end date (Late until, tomorrow)');
-- ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): attempts 2 and 3 carry the student's date, on or after the previous marking date, not after the submission day
select is(pg_temp.asm_attempt_date_rule(pg_temp.v('s3b'))->>'kind' || '|' || (pg_temp.asm_attempt_date_rule(pg_temp.v('s3b'))->>'min'), 'student|' || (select marked_on::text from public.asm_attempts where id = pg_temp.v('s3a')), 'DATE-RULES the submit page offers attempt 2 a date from the previous marking date');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3b'), 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))->'errors'->0->>'code', 'attempt_date', 'DATE-RULES attempt 2 needs the student''s attempt date');
select throws_like(format($$select public.asm_student('submit', jsonb_build_object('attemptId', '%s', 'attemptOn', '%s', 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb))$$, pg_temp.v('s3b'), (select marked_on - 1 from public.asm_attempts where id = pg_temp.v('s3a'))), '%before the previous attempt''s marking date%', 'DATE-RULES attempt 2 cannot be dated before attempt 1''s marking date');
select throws_like(format($$select public.asm_student('submit', jsonb_build_object('attemptId', '%s', 'attemptOn', '%s', 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb))$$, pg_temp.v('s3b'), (now() at time zone 'Australia/Melbourne')::date + 1), '%after the day you submit%', 'DATE-RULES attempt 2 cannot be dated after the submission day');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3b'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))->>'ok', 'true', 'T4 attempt 3 submits');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('s3b'), 'results', pg_temp.all_marks('NYS'), 'taskResults', '[{"taskId":"1","outcome":"NYS"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'T4 the trainer marks attempt 3');
select pg_temp.put('s3c', (public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('s3b'), 'outcome', 'NYS')))->>'nextAttemptId');
select is((select attempt_no || '|' || state from public.asm_attempts where id = pg_temp.v('s3c')), '4|draft', 'T4 the second counted NYS opens attempt 4 (the third counted attempt)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3c'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))->>'ok', 'true', 'T4 attempt 4 submits');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('s3c'), 'results', pg_temp.all_marks('NYS'), 'taskResults', '[{"taskId":"1","outcome":"NYS"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'T4 the trainer marks attempt 4');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('s3c'), 'outcome', 'NYS')))->>'nextAttemptId', null, 'T4 the third counted NYS finalises: no attempt 5');
select is((select state || '|' || outcome from public.asm_attempts where id = pg_temp.v('s3c')), 'final|NYS', 'T4 attempt 4 is final NYS');
select throws_ok(format($$select public.asm_trainer('attempt_reopen', '{"id": "%s"}')$$, pg_temp.v('s3c')), '42501', null, 'T4 the assessor cannot reopen beyond the limit');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select lives_ok(format($$select public.asm_student('reassessment_request', '{"attemptId": "%s", "reason": "please"}')$$, pg_temp.v('s3c')), 'T4 the student asks for a reassessment');
select pg_temp.put('rr', (select id::text from public.asm_reassessments where attempt_id = pg_temp.v('s3c') and state = 'requested'));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_admin('reassessment_decide', '{"id": "%s", "approve": true}')$$, pg_temp.v('rr')), '42501', null, 'T4 approving beyond the limit is refused');
select throws_ok(format($$select public.asm_admin('attempt_reopen', '{"id": "%s"}')$$, pg_temp.v('s3c')), '42501', null, 'T4 the admin reopen beyond the limit is refused');
-- ASM-END-DATE-RESET (owner 2026-11-30): the limit override is replaced by the administrator's reset
select throws_like(format($$select public.asm_admin('reassessment_decide', '{"id": "%s", "approve": true, "overrideLimit": true}')$$, pg_temp.v('rr')), '%An administrator can reset the student''s attempts%', 'RESET the limit override is gone: overrideLimit is refused and points to the reset');
select pg_temp.put('s3d', (public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', pg_temp.v('assignment'), 'studentId', 'e5000000-0000-0000-0000-000000000013', 'mode', 'keep', 'reason', 'T4 a fresh set of attempts')))->>'attemptId');
select is((select attempt_no || '|' || state from public.asm_attempts where id = pg_temp.v('s3d')), '5|draft', 'T4 the admin resets the attempts (keep): attempt 5 opens, attempt 1 of the new round');
select is((select state from public.asm_reassessments where id = pg_temp.v('rr')), 'opened', 'T4 the waiting request is answered by the reset (opened)');
select is((select count(*)::int from public.asm_audit_log where action = 'attempt_reset' and target_id = pg_temp.s('assignment') and detail->>'newAttemptId' = pg_temp.s('s3d') and detail->>'mode' = 'keep'), 1, 'T4 the reset is audited');
select throws_ok(format($$select public.asm_admin('attempt_reopen', '{"id": "%s", "overrideLimit": true}')$$, pg_temp.v('s3c')), '23505', null, 'T4 only one open attempt: a reopen beside the draft is refused');
-- per-assessment override of max_attempts
select lives_ok(format($$select public.asm_admin('assessment_update', '{"id": "%s", "settingsOverride": {"max_attempts": 6}}')$$, pg_temp.v('assessment')), 'T4 the assessment allows six attempts');
select pg_temp.as_postgres();
select is(public.asm_max_attempts(pg_temp.v('assignment')), 6, 'T4 the override is effective for its assignments');
-- ASM-VOID-RESET-REASONS (owner 2026-12-02): only an Admin / RTO Manager voids, always with a reason kept on the attempt; the assessor reopens
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.asm_trainer('attempt_void', '{"id": "%s", "reason": "opened in error"}')$$, pg_temp.v('s3d')), '42501', 'Only an Admin or an RTO Manager can void an attempt.', 'T4 the assessor cannot void (Admin / RTO Manager only)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_admin('attempt_void', '{"id": "%s"}')$$, pg_temp.v('s3d')), '23514', null, 'T4 a void needs a reason');
select throws_ok(format($$select public.asm_admin('attempt_void', '{"id": "%s", "reason": "  "}')$$, pg_temp.v('s3d')), '23514', null, 'T4 a blank reason is no reason');
select is((public.asm_admin('attempt_void', jsonb_build_object('id', pg_temp.v('s3d'), 'reason', 'technical fault')))->>'ok', 'true', 'T4 the Admin voids the draft');
select pg_temp.as_postgres();
select is((select state || '|' || void_reason || '|' || voided_by::text from public.asm_attempts where id = pg_temp.v('s3d')), 'void|technical fault|a5000000-0000-0000-0000-000000000001', 'T4 the void keeps its reason and who voided it');
select is((select count(*)::int from public.asm_audit_log where action = 'attempt_void' and target_id = pg_temp.s('s3d') and detail->>'reason' = 'technical fault'), 1, 'T4 the void is audited with its reason');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select pg_temp.put('s3e', (public.asm_trainer('attempt_reopen', jsonb_build_object('id', pg_temp.v('s3c'), 'reason', 'resubmission agreed')))->>'attemptId');
select is((select attempt_no || '|' || state from public.asm_attempts where id = pg_temp.v('s3e')), '6|draft', 'T4 under the raised limit the assessor reopens: attempt 6');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_audit_log where action = 'attempt_reopen' and target_id = pg_temp.s('s3c') and actor_role = 'trainer'), 1, 'T4 the reopen is audited');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.asm_reassessments where next_attempt_id = pg_temp.v('s3e') and requested_role = 'trainer' and state = 'opened'), 1, 'T4 and recorded as a reassessment');
select throws_ok(format($$select public.asm_trainer('attempt_void', '{"id": "%s"}')$$, pg_temp.v('attempt2')), '42501', null, 'T4 an assessor cannot void an attempt on a batch they are not on');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select throws_ok(format($$select public.asm_trainer('attempt_void', '{"id": "%s"}')$$, pg_temp.v('s3e')), '42501', null, 'T4 a trainer without the marking right cannot void');
select throws_ok(format($$select public.asm_trainer('attempt_reopen', '{"id": "%s"}')$$, pg_temp.v('s3c')), '42501', null, 'T4 nor reopen');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select throws_ok(format($$select public.asm_trainer('attempt_void', '{"id": "%s"}')$$, pg_temp.v('s3e')), '42501', null, 'T4 a student cannot void');
-- a closed assignment opens nothing
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assignment_update', '{"id": "%s", "status": "closed"}')$$, pg_temp.v('assignment')), 'T4 fixture: the assignment is closed');
select is((public.asm_admin('attempt_void', jsonb_build_object('id', pg_temp.v('s3e'), 'reason', 'assignment closed')))->>'ok', 'true', 'T4 fixture: the draft is voided');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.asm_trainer('attempt_reopen', '{"id": "%s"}')$$, pg_temp.v('s3c')), '42501', null, 'T4 a closed assignment opens no attempt');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assignment_update', '{"id": "%s", "status": "open"}')$$, pg_temp.v('assignment')), 'T4 fixture: reopened');
select pg_temp.as_postgres();

-- ---------------------------------------------------------------- ASM-END-DATE-RESET (owner 2026-11-30): end date, extensions, reset
-- Intake G3 with ZZ Test Four (a test student) and Rae Real; Tara assesses G3; the assessment allows three attempts here.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a5000000-0000-0000-0000-000000000014', 'asm.student4@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a5000000-0000-0000-0000-000000000015', 'asm.student5@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('d5000000-0000-0000-0000-000000000014', 'a5000000-0000-0000-0000-000000000014', 'ZZ Test Four', 'asm.student4@example.test'),
 ('d5000000-0000-0000-0000-000000000015', 'a5000000-0000-0000-0000-000000000015', 'Rae Real', 'asm.student5@example.test');
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e5000000-0000-0000-0000-000000000014', 'c5000000-0000-0000-0000-000000000001', 'ZZ Test Four', 'asm.student4@example.test'),
 ('e5000000-0000-0000-0000-000000000015', 'c5000000-0000-0000-0000-000000000001', 'Rae Real', 'asm.student5@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values
 ('d5000000-0000-0000-0000-000000000014', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000014'),
 ('d5000000-0000-0000-0000-000000000015', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000015');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id in ('e5000000-0000-0000-0000-000000000014', 'e5000000-0000-0000-0000-000000000015');
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('f5000000-0000-0000-0000-000000000013', 'course-asm-test', date '2026-01-05', date '2026-12-18', 'G3');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('f5000000-0000-0000-0000-000000000013', 'unit-asm-1', date '2026-01-05', date '2026-12-18');
insert into public.intake_trainers(intake_id, staff_id) values ('f5000000-0000-0000-0000-000000000013', 'b5000000-0000-0000-0000-000000000003');
select set_config('rto.carry_over_planning', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values
 ('f5000000-0000-0000-0000-000000000013', 'e5000000-0000-0000-0000-000000000014', '01'), ('f5000000-0000-0000-0000-000000000013', 'e5000000-0000-0000-0000-000000000015', '01');
select set_config('rto.carry_over_planning', '', true);
-- helpers: the student opens / submits, Tara marks and decides (NYS: task 1 not yet satisfactory)
create function pg_temp.open_as(p_user uuid, p_assignment uuid) returns text language plpgsql as $$
begin perform pg_temp.as_user(p_user); return public.asm_student('assessment_open', jsonb_build_object('assignmentId', p_assignment))->'attempt'->>'id'; end $$;
create function pg_temp.submit_as(p_user uuid, p_attempt uuid) returns text language plpgsql as $$
begin perform pg_temp.as_user(p_user);
 return public.asm_student('submit', jsonb_build_object('attemptId', p_attempt, 'responses', pg_temp.responses(), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature": "Student", "agreed": true}'::jsonb))->>'ok'; end $$;
create function pg_temp.decide(p_attempt uuid, p_outcome text, p_extra jsonb default '{}'::jsonb) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
 perform public.asm_trainer('mark_save', jsonb_build_object('id', p_attempt, 'results', pg_temp.all_marks(case when p_outcome = 'S' then 'S' else 'NYS' end),
  'taskResults', case when p_outcome = 'S' then '[{"taskId":"1","outcome":"S"},{"taskId":"2","outcome":"S"}]'::jsonb else '[{"taskId":"1","outcome":"NYS"},{"taskId":"2","outcome":"S"}]'::jsonb end));
 return public.asm_trainer('mark_return', jsonb_build_object('id', p_attempt, 'outcome', p_outcome) || p_extra); end $$;
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assessment_update', '{"id": "%s", "settingsOverride": {"max_attempts": 3}}')$$, pg_temp.v('assessment')), 'RESET fixture: three attempts');
select lives_ok(format($$select public.asm_admin('assignment_create', jsonb_build_object('assessmentId', '%s', 'batchIds', '["f5000000-0000-0000-0000-000000000013"]'::jsonb, 'dueAt', (now() + interval '9 days')::text, 'lateUntil', (now() + interval '10 days')::text))$$, pg_temp.v('assessment')), 'RESET fixture: assigned to G3');
select pg_temp.as_postgres();
select pg_temp.put('ra', (select id::text from public.asm_assignments where intake_id = 'f5000000-0000-0000-0000-000000000013'));
-- END: a resubmission is due by the student's end date (Late until, else the due date), not decision + 5 days
select pg_temp.put('r4a1', pg_temp.open_as('a5000000-0000-0000-0000-000000000014', pg_temp.v('ra')));
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000014', pg_temp.v('r4a1')), 'true', 'END attempt 1 submits');
select pg_temp.as_postgres();
update public.asm_assignments set due_at = now() + interval '1 day', late_until = now() + interval '2 days' where id = pg_temp.v('ra');
select pg_temp.put('r4a2', pg_temp.decide(pg_temp.v('r4a1'), 'NYS')->>'nextAttemptId');
select pg_temp.as_postgres();
select is((select a.due_at = g.late_until from public.asm_attempts a join public.asm_assignments g on g.id = a.assignment_id where a.id = pg_temp.v('r4a2')), true, 'END with two days left the resubmission is due on the end date (Late until), not in five days');
select is(public.asm_student_end(pg_temp.v('ra'), 'e5000000-0000-0000-0000-000000000014') = (select late_until from public.asm_assignments where id = pg_temp.v('ra')), true, 'END the end date is the assignment''s Late until');
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000014', pg_temp.v('r4a2')), 'true', 'END attempt 2 submits');
select throws_ok(format($$select pg_temp.decide('%s', 'NYS', jsonb_build_object('dueAt', now() + interval '3 days'))$$, pg_temp.v('r4a2')), '23514', null, 'END a trainer cannot set a resubmission date after the end date');
-- EXT: only an administrator extends one student's end date, with a reason, audited; the assignment keeps its dates
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.asm_admin('assignment_student_set', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'dueAt', (now() + interval '30 days')::text, 'reason', 'x'))$$, pg_temp.v('ra')), '42501', null, 'EXT a trainer cannot extend');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_admin('assignment_student_set', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'dueAt', (now() + interval '30 days')::text))$$, pg_temp.v('ra')), '23514', null, 'EXT an extension past the end date needs a reason');
select lives_ok(format($$select public.asm_admin('assignment_student_set', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'dueAt', (now() + interval '30 days')::text, 'reason', 'Medical certificate'))$$, pg_temp.v('ra')), 'EXT the admin extends ZZ Test Four by 30 days with a reason');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_audit_log where action = 'student_extension' and target_id = pg_temp.s('ra') and detail->>'reason' = 'Medical certificate' and detail->>'studentId' = 'e5000000-0000-0000-0000-000000000014'
  and (detail->>'oldEndAt')::timestamptz = (select late_until from public.asm_assignments where id = pg_temp.v('ra')) and (detail->>'newDueAt')::timestamptz > now() + interval '29 days'), 1, 'EXT the extension is audited with the old end date, the new date and the reason');
select ok(public.asm_student_end(pg_temp.v('ra'), 'e5000000-0000-0000-0000-000000000014') > now() + interval '29 days', 'EXT the student''s end date moves');
select ok((select late_until < now() + interval '3 days' and due_at < now() + interval '2 days' from public.asm_assignments where id = pg_temp.v('ra')), 'EXT the assignment keeps its dates');
select ok(public.asm_student_end(pg_temp.v('ra'), 'e5000000-0000-0000-0000-000000000015') < now() + interval '3 days', 'EXT another student''s end date is unchanged');
select pg_temp.put('r4a3', pg_temp.decide(pg_temp.v('r4a2'), 'NYS', jsonb_build_object('dueAt', now() + interval '20 days'))->>'nextAttemptId');
select pg_temp.as_postgres();
select ok((select due_at between now() + interval '19 days' and now() + interval '21 days' from public.asm_attempts where id = pg_temp.v('r4a3')), 'EXT within the extended end date the trainer''s resubmission date is kept');
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000014', pg_temp.v('r4a3')), 'true', 'END attempt 3 submits');
select is(pg_temp.decide(pg_temp.v('r4a3'), 'NYS')->>'nextAttemptId', null, 'END the third NYS ends the attempts');
-- RESET: administrators only, with a reason; Keep starts a fresh round numbered from 1, earlier attempts stay as history
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'keep', 'reason', 'try'))$$, pg_temp.v('ra')), '42501', null, 'RESET a trainer cannot reset');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000014');
select throws_ok(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'keep', 'reason', 'try'))$$, pg_temp.v('ra')), '42501', null, 'RESET a student cannot reset');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'keep'))$$, pg_temp.v('ra')), '23514', null, 'RESET a reason is required');
select throws_ok(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'wipe', 'reason', 'try'))$$, pg_temp.v('ra')), '22023', null, 'RESET the mode is keep or remove');
select is((public.asm_admin('assignment_attempt_reset_preview', jsonb_build_object('id', pg_temp.v('ra'), 'studentId', 'e5000000-0000-0000-0000-000000000014'))->>'testStudent'), 'true', 'RESET the preview knows a ZZ student is a test student');
select pg_temp.put('r4b1', (public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', pg_temp.v('ra'), 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'keep', 'reason', 'Fresh start agreed')))->>'attemptId');
select pg_temp.as_postgres();
select is((select attempt_no || '|' || state || '|' || public.asm_attempt_round_no(id) || '|' || public.asm_attempt_round(id) from public.asm_attempts where id = pg_temp.v('r4b1')), '4|draft|1|2', 'RESET keep opens attempt 1 of round 2 (stored as attempt 4)');
select is((select responses->'pdf'->>'s11' from public.asm_attempts where id = pg_temp.v('r4b1')), pg_temp.responses()->'pdf'->>'s11', 'RESET keep starts from the latest answers');
select is(public.asm_attempt_count(pg_temp.v('ra'), 'e5000000-0000-0000-0000-000000000014'), 1, 'RESET only the new round counts');
select is((select mode || '|' || after_attempt_no || '|' || attempts || '|' || reason || '|' || (reset_by = 'a5000000-0000-0000-0000-000000000001')::text from public.asm_attempt_resets where assignment_id = pg_temp.v('ra') and student_id = 'e5000000-0000-0000-0000-000000000014'), 'keep|3|3|Fresh start agreed|true', 'RESET the reset is recorded: mode, last attempt before it, attempts, reason, who');
select is((select count(*)::int from public.asm_audit_log where action = 'attempt_reset' and target_id = pg_temp.s('ra') and detail->>'mode' = 'keep' and detail->>'reason' = 'Fresh start agreed' and detail->>'studentId' = 'e5000000-0000-0000-0000-000000000014'), 1, 'RESET the reset is audited (who, when, student, assignment, mode, reason)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000014');
select is((select (o->'attempt'->>'attemptNo') || '|' || (o->'attempt'->>'round') || '|' || jsonb_array_length(o->'history') || '|' || jsonb_array_length(o->'resets') || '|' || (o->'resets'->0 ? 'reason')::text
  from (select public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('ra'))) o) x), '1|2|3|1|false', 'RESET keep: the student sees attempt 1, round 2, the three earlier attempts as history and the reset (without the reason)');
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000014', pg_temp.v('r4b1')), 'true', 'RESET round 2 attempt 1 submits');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((select (b->>'attemptNo') || '|' || jsonb_array_length(b->'attempts') || '|' || (b->'attempts'->0->>'attemptNo') from (select public.asm_pdf_attempt(pg_temp.v('r4b1')) b) x), '1|1|1', 'RESET the workbook bundle numbers the attempt 1 and carries its own round only (result columns 1-3)');
select pg_temp.put('r4b2', pg_temp.decide(pg_temp.v('r4b1'), 'NYS')->>'nextAttemptId');
select pg_temp.as_postgres();
select is(public.asm_attempt_round_no(pg_temp.v('r4b2')), 2, 'RESET the next attempt is attempt 2 of round 2');
-- RESET remove, test student: the attempts are deleted
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.put('r4c1', (public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', pg_temp.v('ra'), 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'remove', 'reason', 'Test data cleared')))->>'attemptId');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_attempts where assignment_id = pg_temp.v('ra') and student_id = 'e5000000-0000-0000-0000-000000000014'), 1, 'RESET remove for a test student deletes the earlier attempts (only the new one is left)');
select is((select public.asm_attempt_round_no(id) || '|' || public.asm_attempt_round(id) || '|' || coalesce(responses->'pdf'->>'s11', 'blank') from public.asm_attempts where id = pg_temp.v('r4c1')), '1|3|blank', 'RESET remove opens a blank attempt 1 of round 3');
select is((select string_agg(mode || ':' || hard_deleted, ',' order by reset_at, after_attempt_no) from public.asm_attempt_resets where assignment_id = pg_temp.v('ra') and student_id = 'e5000000-0000-0000-0000-000000000014'), 'keep:false,remove:true', 'RESET both resets stay on record; the remove is marked as deleted');
-- RESET remove, real student: hidden from the student and the trainer, kept on record; an NYC unit outcome does not block a reset
select pg_temp.put('r5a1', pg_temp.open_as('a5000000-0000-0000-0000-000000000015', pg_temp.v('ra')));
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000015', pg_temp.v('r5a1')), 'true', 'RESET Rae''s attempt 1 submits');
select pg_temp.put('r5a2', pg_temp.decide(pg_temp.v('r5a1'), 'NYS')->>'nextAttemptId');
select lives_ok($$select public.asm_trainer('unit_outcome_record', jsonb_build_object('studentId', 'e5000000-0000-0000-0000-000000000015', 'unitId', 'unit-asm-1', 'assessmentId', pg_temp.v('assessment'), 'outcome', 'NYC', 'signOff', true))$$, 'RESET fixture: Rae has a current NYC unit outcome');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.put('r5b1', (public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', pg_temp.v('ra'), 'studentId', 'e5000000-0000-0000-0000-000000000015', 'mode', 'remove', 'reason', 'Wrong workbook used')))->>'attemptId');
select ok(pg_temp.s('r5b1') is not null, 'RESET after an NYC unit outcome the reset is allowed');
select is((select count(*)::int from public.asm_attempts where assignment_id = pg_temp.v('ra') and student_id = 'e5000000-0000-0000-0000-000000000015'), 3, 'RESET remove for a real student keeps every row (attempt 1, the voided draft, the new attempt)');
select is(public.asm_attempt_hidden(pg_temp.v('r5a1')), true, 'RESET the removed attempt is hidden');
select is((select jsonb_agg(t->>'removed' order by (t->>'absoluteAttemptNo')::int) from jsonb_array_elements(public.asm_admin('assignment_students', jsonb_build_object('id', pg_temp.v('ra')))) s, jsonb_array_elements(s->'attempts') t where s->>'studentId' = 'e5000000-0000-0000-0000-000000000015'),
  '["true", "true", "false"]'::jsonb, 'RESET the admin still sees the removed attempts, marked removed');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((select jsonb_array_length(s->'attempts') from jsonb_array_elements(public.asm_trainer('assignment_students', jsonb_build_object('id', pg_temp.v('ra')))) s where s->>'studentId' = 'e5000000-0000-0000-0000-000000000015'), 1, 'RESET the trainer sees only the new attempt');
select throws_ok(format($$select public.asm_pdf_attempt('%s')$$, pg_temp.v('r5a1')), '42501', null, 'RESET the trainer cannot open the removed attempt');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000015');
select is((select jsonb_array_length(o->'history') from (select public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('ra'))) o) x), 0, 'RESET the student''s history no longer shows the removed attempt');
select throws_ok(format($$select public.asm_student('results', '{"attemptId": "%s"}')$$, pg_temp.v('r5a1')), 'P0002', null, 'RESET the student cannot read the removed attempt''s results');
select is((select count(*)::int from public.asm_attempts where id = pg_temp.v('r5a1')), 0, 'RESET row-level security hides the removed attempt from the student');
-- RESET refusals: an attempt waiting for marking, a Satisfactory attempt, a current Competent unit outcome, nothing since the last reset
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000015', pg_temp.v('r5b1')), 'true', 'RESET Rae submits the new attempt 1');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_like(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000015', 'mode', 'keep', 'reason', 'again'))$$, pg_temp.v('ra')), '%waiting for marking%', 'RESET refused while an attempt waits for marking');
select is(pg_temp.decide(pg_temp.v('r5b1'), 'S')->>'outcome', 'S', 'RESET fixture: Rae''s attempt is Satisfactory');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_like(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000015', 'mode', 'keep', 'reason', 'again'))$$, pg_temp.v('ra')), '%Satisfactory%', 'RESET refused on a Satisfactory final attempt');
select is((public.asm_admin('attempt_void', jsonb_build_object('id', pg_temp.v('r4c1'), 'reason', 'opened in error')))->>'ok', 'true', 'RESET fixture: ZZ Test Four''s new draft is voided');
-- ASM-VOID-RESET-REASONS: the full history stays with staff: voided and pre-reset attempts, with their reasons, counted or not
select pg_temp.as_postgres();
select is((select (h->>'counted') || '|' || (h->>'voidReason') from jsonb_array_elements(public.asm_attempt_full_history('e5000000-0000-0000-0000-000000000014', pg_temp.v('assessment'))) h where h->>'id' = pg_temp.s('r4c1')), 'false|opened in error', 'HISTORY a voided attempt is listed, not counted, with its reason');
select ok(exists (select 1 from jsonb_array_elements(public.asm_attempt_full_history('e5000000-0000-0000-0000-000000000015', pg_temp.v('assessment'))) h where h->'reset'->>'reason' = 'Wrong workbook used' and h->>'counted' = 'false'), 'HISTORY an attempt before a Reset (Remove, real student) is still listed, not counted, with the reset''s reason');
select ok((select bool_and(h->>'counted' = 'false') from jsonb_array_elements(public.asm_attempt_full_history('e5000000-0000-0000-0000-000000000015', pg_temp.v('assessment'))) h where jsonb_typeof(h->'reset') = 'object'), 'HISTORY no attempt before a Reset counts');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select ok(exists (select 1 from jsonb_array_elements(public.asm_admin('assignment_students', jsonb_build_object('id', pg_temp.v('ra')))) s cross join jsonb_array_elements(s->'attempts') t where t->>'id' = pg_temp.s('r4c1') and t->>'voidReason' = 'opened in error' and t->>'counted' = 'false'), 'HISTORY the Students list shows the void reason on the attempt');
select is(public.asm_admin('attempt_get', jsonb_build_object('id', pg_temp.v('r4c1')))->>'voidReason', 'opened in error', 'HISTORY the attempt drawer shows the void reason');
select pg_temp.as_postgres();
select is(public.asm_attempt_json(pg_temp.v('r4c1'), 'student')->>'voidReason', null, 'HISTORY the student''s view carries no void reason');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_like(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'keep', 'reason', 'again'))$$, pg_temp.v('ra')), '%no attempt since the last reset%', 'RESET refused when there is no attempt since the last reset');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select lives_ok($$select public.asm_trainer('unit_outcome_record', jsonb_build_object('studentId', 'e5000000-0000-0000-0000-000000000014', 'unitId', 'unit-asm-1', 'assessmentId', pg_temp.v('assessment'), 'outcome', 'C', 'signOff', true))$$, 'RESET fixture: ZZ Test Four is Competent in the unit');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_like(format($$select public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', '%s', 'studentId', 'e5000000-0000-0000-0000-000000000014', 'mode', 'keep', 'reason', 'again'))$$, pg_temp.v('ra')), '%Competent unit outcome%', 'RESET refused on a current Competent unit outcome');
select pg_temp.as_postgres();
select ok(position('asm_round_start' in pg_get_functiondef('public.asm_outcome_apply(uuid,boolean)'::regprocedure)) > 0 and position('asm_outcome_apply' in pg_get_functiondef('public.asm_outcome_to_avetmiss()'::regprocedure)) > 0, 'AVETMISS an NYC sign-off counts the current round''s attempts (30 on its last allowed attempt, else 70; the rule is in asm_outcome_apply since UNIT-ENROLMENT-FROM-ALLOCATION)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_admin('assessment_update', '{"id": "%s", "settingsOverride": {"max_attempts": 6}}')$$, pg_temp.v('assessment')), 'RESET fixture: back to six attempts');
select pg_temp.as_postgres();

-- ---------------------------------------------------------------- ASM-MARKING-CONSISTENCY (owner 2026-11-30): the overall result follows the marks
-- Kai Check (G3): the decision must agree with the question marks, both ways; the checklist rule on a workbook with Evidence Outcome rows.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('a5000000-0000-0000-0000-000000000016', 'asm.student6@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d5000000-0000-0000-0000-000000000016', 'a5000000-0000-0000-0000-000000000016', 'Kai Check', 'asm.student6@example.test');
insert into public.enrollment_students(id, agency_id, full_name, email) values ('e5000000-0000-0000-0000-000000000016', 'c5000000-0000-0000-0000-000000000001', 'Kai Check', 'asm.student6@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d5000000-0000-0000-0000-000000000016', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000016');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || '{"first_name": "Kai", "last_name": "Check", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id = 'e5000000-0000-0000-0000-000000000016';
select set_config('rto.carry_over_planning', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values ('f5000000-0000-0000-0000-000000000013', 'e5000000-0000-0000-0000-000000000016', '01');
select set_config('rto.carry_over_planning', '', true);
select pg_temp.put('k1', pg_temp.open_as('a5000000-0000-0000-0000-000000000016', pg_temp.v('ra')));
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000016', pg_temp.v('k1')), 'true', 'CONSIST Kai''s attempt 1 submits');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('k1'), 'results', pg_temp.all_marks('NYS'), 'taskResults', '[{"taskId":"1","outcome":"NYS"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'CONSIST fixture: Q2 marked Not Satisfactory');
select is((select (r->>'ok') || '|' || (r->'errors'->0->>'code') || '|' || ((r->'errors'->0->>'message') like '%Q2 is Not Satisfactory%')::text from (select public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('k1'), 'outcome', 'S')) r) x),
  'false|outcome_mismatch|true', 'CONSIST Satisfactory is refused while a question is Not Satisfactory, with the reason');
select is((select state from public.asm_attempts where id = pg_temp.v('k1')), 'marking', 'CONSIST nothing was released');
select pg_temp.put('k2', (public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('k1'), 'outcome', 'NYS')))->>'nextAttemptId');
select ok(pg_temp.s('k2') is not null, 'CONSIST Not Yet Satisfactory agrees with the marks and is released');
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000016', pg_temp.v('k2')), 'true', 'CONSIST Kai''s attempt 2 submits');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('k2'), 'results', pg_temp.all_marks('S'), 'taskResults', '[{"taskId":"1","outcome":"S"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'CONSIST fixture: every question Satisfactory');
select is((select (r->>'ok') || '|' || (r->'errors'->0->>'code') || '|' || ((r->'errors'->0->>'message') like '%Every question is Satisfactory%')::text from (select public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('k2'), 'outcome', 'NYS')) r) x),
  'false|outcome_mismatch|true', 'CONSIST Not Yet Satisfactory is refused when every question is Satisfactory (strict both ways)');
-- the checklist: the same attempt read against a workbook with Evidence Outcome rows (pdfChoice saved through mark_save)
create function pg_temp.tplev() returns jsonb language sql as $$
 select jsonb_set(pg_temp.tplmain('x/' || repeat('c', 64) || '.pdf'), '{fields}', pg_temp.tplmain('x/' || repeat('c', 64) || '.pdf')->'fields' || '[
  {"id":"e1y","page":3,"x":0.8,"y":0.70,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Submitted works are identified as free from plagiarism, collusion, and cheating.","option":"yes","group":"ev1","checklist":"evidence"},
  {"id":"e1n","page":3,"x":0.85,"y":0.70,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Submitted works are identified as free from plagiarism, collusion, and cheating.","option":"no","group":"ev1","checklist":"evidence"},
  {"id":"e2y","page":3,"x":0.8,"y":0.75,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Submitted all materials within the agreed timeframe.","option":"yes","group":"ev2","checklist":"evidence"},
  {"id":"e2n","page":3,"x":0.85,"y":0.75,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Submitted all materials within the agreed timeframe.","option":"no","group":"ev2","checklist":"evidence"}]'::jsonb) $$;
select is(public.asm_marking_outcome(pg_temp.tplev(), pg_temp.v('k2'))->>'outcome', null, 'CONSIST checklist rows not answered yet: no result yet');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('k2'), 'assessorResponses', '{"pdfChoice": {"ev1": "no", "ev2": "yes"}}'::jsonb)))->>'state', 'marking', 'CONSIST fixture: plagiarism row No');
select is((select (o->>'outcome') || '|' || ((o->>'message') like '%free from plagiarism, collusion, and cheating.%is No%')::text from (select public.asm_marking_outcome(pg_temp.tplev(), pg_temp.v('k2')) o) x), 'NYS|true', 'CONSIST a required row answered No makes the result Not Yet Satisfactory, with the reason');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('k2'), 'assessorResponses', '{"pdfChoice": {"ev1": "yes", "ev2": "no"}}'::jsonb)))->>'state', 'marking', 'CONSIST fixture: timeframe row No');
select is(public.asm_marking_outcome(pg_temp.tplev(), pg_temp.v('k2'))->>'outcome', 'S', 'CONSIST a record-only row answered No does not block Satisfactory');
select is(public.asm_marking_outcome(jsonb_set(pg_temp.tplev(), '{fields}', (select jsonb_agg(case when f->>'group' = 'ev2' then f || '{"outcomeRole": "required"}' else f end) from jsonb_array_elements(pg_temp.tplev()->'fields') f)), pg_temp.v('k2'))->>'outcome', 'NYS',
  'CONSIST the admin''s per-row role wins over the wording (timeframe made required)');
select is((select string_agg(public.asm_checklist_role(jsonb_build_object('label', l)), ',' order by n) from unnest(array[
  'Submitted answers are identified as free from plagiarism, collusion, and cheating.', 'Submitted written answers covering all the questions.', 'Completed and submitted all the templates including a written report.',
  'Participated in the role-play and performed role-play tasks.', 'Answers are within the range of specified length and depth (Sufficient).', 'Submitted solutions to written activities covering required length and format.',
  'Completed the task and submitted answers within the agreed timeframe.', 'Use of AI tools have been detected and cross checked by verbal questioning.', 'Satisfactory responses were provided for verbal questioning to confirm answer authenticity.']) with ordinality u(l, n)),
  'required,required,required,required,required,required,record,record,record', 'CONSIST the wording rule matches the owner''s list (decision A)');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('k2'), 'outcome', 'S')))->>'ok', 'true', 'CONSIST Satisfactory agrees with the marks and is released');
select pg_temp.as_postgres();

-- ---------------------------------------------------------------- ASM-RESUBMISSION-CARRY (owner 2026-11-30): Satisfactory carries forward, locked
-- Cara Carry (G3): attempt 1 has Q1.1 and Q2.1 Satisfactory, Q1.2 not; attempt 2 carries the two, locked for the student and the trainer.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('a5000000-0000-0000-0000-000000000017', 'asm.student7@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d5000000-0000-0000-0000-000000000017', 'a5000000-0000-0000-0000-000000000017', 'Cara Carry', 'asm.student7@example.test');
insert into public.enrollment_students(id, agency_id, full_name, email) values ('e5000000-0000-0000-0000-000000000017', 'c5000000-0000-0000-0000-000000000001', 'Cara Carry', 'asm.student7@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d5000000-0000-0000-0000-000000000017', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000017');
update public.enrollment_students set sex_code = 'F', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || '{"first_name": "Cara", "last_name": "Carry", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id = 'e5000000-0000-0000-0000-000000000017';
select set_config('rto.carry_over_planning', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values ('f5000000-0000-0000-0000-000000000013', 'e5000000-0000-0000-0000-000000000017', '01');
select set_config('rto.carry_over_planning', '', true);
select pg_temp.put('c1', pg_temp.open_as('a5000000-0000-0000-0000-000000000017', pg_temp.v('ra')));
select is(pg_temp.submit_as('a5000000-0000-0000-0000-000000000017', pg_temp.v('c1')), 'true', 'CARRY Cara''s attempt 1 submits');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_attempt_carry where attempt_id = pg_temp.v('c1')), 0, 'CARRY a round''s first attempt carries nothing');
select pg_temp.put('c2', pg_temp.decide(pg_temp.v('c1'), 'NYS')->>'nextAttemptId');
select pg_temp.as_postgres();
select is((select array_to_string(questions, ',') || '|' || source_round_no || '|' || via || '|' || (source_attempt_id = pg_temp.v('c1'))::text from public.asm_attempt_carry where attempt_id = pg_temp.v('c2')),
  '1.1,2.1|1|open|true', 'CARRY attempt 2 carries the Satisfactory questions of attempt 1 when it opens (recorded: source, questions, how)');
select is((select string_agg(question_id || ':' || outcome || ':' || origin_round_no || ':' || (marked_by = 'a5000000-0000-0000-0000-000000000003')::text || ':' || (origin_attempt_id = pg_temp.v('c1'))::text, ',' order by question_id)
  from public.asm_results where attempt_id = pg_temp.v('c2')), '1.1:S:1:true:true,2.1:S:1:true:true', 'CARRY the carried marks keep the original marker and point to attempt 1; Q1.2 stays unmarked');
select is((select count(*)::int from public.asm_template_marking_missing((select template from public.asm_versions v join public.asm_attempts a on a.version_id = v.id where a.id = pg_temp.v('c2')), pg_temp.v('c2'))), 1, 'CARRY only the resubmitted question is left to mark');
-- the student: the carried answers are locked (any writer), the Not Satisfactory one is editable
select pg_temp.as_user('a5000000-0000-0000-0000-000000000017');
select is((select (o->'attempt'->'carry'->>'sourceAttemptNo') || '|' || jsonb_array_length(o->'attempt'->'carry'->'questions') || '|' || (o->'attempt'->'carry'->'questions'->0->>'attemptNo')
  from (select public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('ra'))) o) x), '1|2|1', 'CARRY the student sees what is carried and locked (Satisfactory in attempt 1)');
select throws_ok(format($$select public.asm_student('draft_save', jsonb_build_object('attemptId', '%s', 'responses', jsonb_set(pg_temp.responses(), '{pdf,s11}', '"Changed"')))$$, pg_temp.v('c2')), '42501', null, 'CARRY the student cannot change a Satisfactory answer (draft save)');
select is((public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('c2'), 'responses', jsonb_set(pg_temp.responses(), '{pdf,s12}', '"Isolate it, test it, then work"'))))->>'ok', 'true', 'CARRY the student can change the Not Satisfactory answer');
select throws_ok(format($$select public.asm_student('submit', jsonb_build_object('attemptId', '%s', 'responses', jsonb_set(jsonb_set(pg_temp.responses(), '{pdf,s12}', '"Isolate it, test it, then work"'), '{pdf,s21}', '"Changed"'), 'declaration', '{"signature": "Cara", "agreed": true}'::jsonb))$$, pg_temp.v('c2')), '42501', null, 'CARRY the student cannot change a Satisfactory answer (submit)');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_attempts set responses = jsonb_set(responses, '{pdf,s21}', '"Changed"') where id = '%s'$$, pg_temp.v('c2')), '42501', null, 'CARRY the lock holds for any writer, not only the student''s function');
select throws_ok(format($$insert into public.asm_evidence_files(attempt_id, question_id, object_path, file_name, mime, bytes) values ('%s', '1.1', '%s/1.1/x.pdf', 'x.pdf', 'application/pdf', 1)$$, pg_temp.v('c2'), pg_temp.v('c2')), '42501', null, 'CARRY no file can be added to a Satisfactory question');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000017');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('c2'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', jsonb_set(pg_temp.responses(), '{pdf,s12}', '"Isolate it, test it, then work"'), 'declaration', '{"signature": "Cara", "agreed": true}'::jsonb)))->>'ok', 'true', 'CARRY attempt 2 submits with the resubmitted answer');
-- the trainer: the carried marks are locked, the resubmitted question is marked
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.asm_trainer('mark_save', jsonb_build_object('id', '%s', 'results', '[{"questionId":"1.1","outcome":"NYS"}]'::jsonb))$$, pg_temp.v('c2')), '42501', null, 'CARRY the trainer cannot change a carried mark');
select throws_ok(format($$select public.asm_trainer('mark_save', jsonb_build_object('id', '%s', 'results', '[{"questionId":"2.1","outcome":"S","feedback":"Rewritten"}]'::jsonb))$$, pg_temp.v('c2')), '42501', null, 'CARRY the trainer cannot rewrite a carried comment');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('c2'), 'results', pg_temp.all_marks('NYS'), 'taskResults', '[{"taskId":"1","outcome":"NYS"},{"taskId":"2","outcome":"S"}]'::jsonb)))->>'state', 'marking', 'CARRY re-sending a carried mark unchanged is accepted; the resubmitted question is marked');
select is((select (r->'carried'->>'attemptNo') || '|' || (r->>'outcome') from (select jsonb_array_elements(public.asm_trainer('attempt_get', jsonb_build_object('id', pg_temp.v('c2')))->'results') r) x where r->>'questionId' = '1.1'), '1|S', 'CARRY the trainer sees the carried mark with its attempt');
select pg_temp.as_postgres();
select is((select (marked_by = 'a5000000-0000-0000-0000-000000000003')::text || '|' || (carried_from_attempt_id = pg_temp.v('c1'))::text from public.asm_results where attempt_id = pg_temp.v('c2') and question_id = '1.1'), 'true|true', 'CARRY the unchanged save kept the original mark');
select throws_ok(format($$delete from public.asm_results where attempt_id = '%s' and question_id = '1.1'$$, pg_temp.v('c2')), '42501', null, 'CARRY a carried mark cannot be deleted');
select throws_ok(format($$insert into public.asm_results(attempt_id, question_id, outcome, carried_from_attempt_id) values ('%s', '9.9', 'S', '%s')$$, pg_temp.v('c2'), pg_temp.v('c1')), '42501', null, 'CARRY carried marks are written only when an attempt opens');
-- cumulative: attempt 3 carries the same two, still "Satisfactory in attempt 1"
select pg_temp.put('c3', (public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('c2'), 'outcome', 'NYS')))->>'nextAttemptId');
select is((select string_agg(question_id || ':' || origin_round_no || ':' || (origin_attempt_id = pg_temp.v('c1'))::text || ':' || (carried_from_attempt_id = pg_temp.v('c2'))::text, ',' order by question_id)
  from public.asm_results where attempt_id = pg_temp.v('c3')), '1.1:1:true:true,2.1:1:true:true', 'CARRY attempt 3 carries them again, still Satisfactory in attempt 1 (cumulative)');
select is(public.asm_carry_forward(pg_temp.v('c3'), 'backfill')->>'already', 'true', 'CARRY the carry is idempotent');
-- the backfill on an open draft: a question whose answer already changed keeps it and stays open
select set_config('asm.unlock_results', 'true', true);
delete from public.asm_results where attempt_id = pg_temp.v('c3');
delete from public.asm_attempt_carry where attempt_id = pg_temp.v('c3');
select set_config('asm.unlock_results', '', true);
update public.asm_attempts set responses = jsonb_set(responses, '{pdf,s21}', '"Changed before the backfill"') where id = pg_temp.v('c3');
select is((select (b->'questions')::text || '|' || (b->'skipped'->0->>'questionId') || ':' || (b->'skipped'->0->>'reason') from (select public.asm_carry_forward(pg_temp.v('c3'), 'backfill') b) x), '["1.1"]|2.1:changed', 'CARRY the backfill carries what is unchanged and skips an answer already changed');
select is((select via from public.asm_attempt_carry where attempt_id = pg_temp.v('c3')), 'backfill', 'CARRY the backfill is recorded as such');
select is((select count(*)::int from public.asm_carry_locked_fields('{"fields":[{"id":"e1","role":"student","kind":"text","questionKey":null},{"id":"s1","role":"student","kind":"signature","questionKey":null},{"id":"q1","role":"student","kind":"text","questionKey":"1.1"}]}'::jsonb, '{}', true)), 1,
  'CARRY a completed learner evaluation is locked; signatures are not (signed again every attempt)');
-- a reset round starts fresh: nothing carried
select pg_temp.as_user('a5000000-0000-0000-0000-000000000017');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('c3'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', (select responses from public.asm_attempts where id = pg_temp.v('c3')), 'declaration', '{"signature": "Cara", "agreed": true}'::jsonb)))->>'ok', 'true', 'CARRY attempt 3 submits');
select ok((pg_temp.decide(pg_temp.v('c3'), 'NYS'))->>'nextAttemptId' is not null, 'CARRY attempt 3 is returned (six attempts allowed here); the reset below voids the open attempt 4');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.put('c4', (public.asm_admin('assignment_attempt_reset', jsonb_build_object('id', pg_temp.v('ra'), 'studentId', 'e5000000-0000-0000-0000-000000000017', 'mode', 'keep', 'reason', 'Fresh round')))->>'attemptId');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_attempt_carry where attempt_id = pg_temp.v('c4')) + (select count(*)::int from public.asm_results where attempt_id = pg_temp.v('c4')), 0, 'CARRY a reset round starts fresh: nothing carried or locked');
select lives_ok(format($$update public.asm_attempts set responses = jsonb_set(responses, '{pdf,s11}', '"New round answer"') where id = '%s'$$, pg_temp.v('c4')), 'CARRY in the new round every answer is editable');

-- ---------------------------------------------------------------- hardening T5 (20261113480000): idempotent submit
-- ASM-RESULT-NOTICE (owner 2026-12-02): no acknowledgement any more; a returned result is sent as a notice (result, feedback, appeal rights)
-- and the time it was sent is kept on the attempt. Student 3's attempts 2..4 are returned / final; attempt 6 was voided.
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select throws_ok(format($$select public.asm_student('result_acknowledge', '{"attemptId": "%s"}')$$, pg_temp.v('s3a')), '22023', null, 'NOTICE the student can no longer acknowledge a result');
select throws_ok(format($$select public.asm_sign('%s', 'student_acknowledgement', 'typed', null, '')$$, pg_temp.v('s3a')), '22023', null, 'NOTICE nor sign an acknowledgement');
select pg_temp.as_postgres();
select is((select result_notified_at is not null and acknowledged_at is null from public.asm_attempts where id = pg_temp.v('s3a')), true, 'NOTICE the returned attempt records when its result notice was sent (no acknowledgement)');
select is((select count(*)::int from public.asm_notifications n where n.event = 'reassessment' and n.attempt_id = pg_temp.v('s3a') and n.body like '%Not Yet Satisfactory%' and n.body like '%not your final result%' and n.body like '%appeal rights%'), 1,
  'NOTICE the returned result notice names the result, that it is not final, and the appeal rights (it opens that attempt)');
select is((select count(*)::int from public.notification_deliveries d join public.asm_notifications n on n.id = d.assessment_event_id where n.attempt_id = pg_temp.v('s3a') and n.event = 'reassessment'), 1, 'NOTICE and it is emailed (a delivery row; testing mode / holds apply at delivery)');
select is((select count(*)::int from public.asm_audit_log where action = 'result_notice' and target_id = pg_temp.s('s3a') and actor_role = 'trainer'), 1, 'NOTICE the notice is audited on the returned attempt');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select pg_temp.put('s3f', (public.asm_trainer('attempt_reopen', jsonb_build_object('id', pg_temp.v('s3c'), 'reason', 'T5 fixture')))->>'attemptId');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select is((public.asm_student('assessment_open', jsonb_build_object('assignmentId', pg_temp.v('assignment'))))->'attempt'->>'id', pg_temp.s('s3f'), 'T5 the reopened attempt 7 is the student''s current attempt');
select pg_temp.as_postgres();
select is((select result_notified_at is null from public.asm_attempts where id = pg_temp.v('s3f')), true, 'NOTICE a draft has no result notice');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select is((public.asm_trainer('attempt_get', jsonb_build_object('id', pg_temp.v('s3a'))))->>'acknowledgedAt' is null, true, 'NOTICE the assessor sees no acknowledgement on a new result');
-- idempotent submit: attempt 7 (s3f) submitted with a request id; the same request again returns the same receipt and sends nothing twice
select pg_temp.as_user('a5000000-0000-0000-0000-000000000013');
select pg_temp.put('sub7', (public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3f'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'requestId', 'req-7-abc', 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))::text);
select is(pg_temp.s('sub7')::jsonb->>'ok', 'true', 'T5 attempt 7 submits with a request id');
select pg_temp.put('sub7b', (public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('s3f'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'responses', pg_temp.responses(), 'requestId', 'req-7-abc', 'declaration', '{"signature": "Sid Student", "agreed": true}'::jsonb)))::text);
select is(pg_temp.s('sub7b')::jsonb->>'receiptNo', pg_temp.s('sub7')::jsonb->>'receiptNo', 'T5 the same request again returns the same receipt');
select is(pg_temp.s('sub7b')::jsonb->>'idempotent', 'true', 'T5 and says so');
select throws_ok(format($$select public.asm_student('submit', '{"attemptId": "%s", "responses": {}, "requestId": "req-7-other", "declaration": {"signature": "Sid Student", "agreed": true}}')$$, pg_temp.v('s3f')), '42501', null, 'T5 a different request after submission is refused');
select throws_ok(format($$select public.asm_student('submit', '{"attemptId": "%s", "responses": {}, "declaration": {"signature": "Sid Student", "agreed": true}}')$$, pg_temp.v('s3f')), '42501', null, 'T5 and so is one without a request id');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_audit_log where action = 'submit' and target_id = pg_temp.s('s3f')), 1, 'T5 one submission is audited');
select is((select count(*)::int from public.asm_notifications where attempt_id = pg_temp.v('s3f') and event = 'submitted'), 2, 'T5 one receipt to the student and one notice to the batch trainer');
select is((select submit_request_id from public.asm_attempts where id = pg_temp.v('s3f')), 'req-7-abc', 'T5 the request id is kept with the submission');

-- ---------------------------------------------------------------- SLIT unit hours (theory, practical, assessment)
select pg_temp.as_user('a5000000-0000-0000-0000-000000000002');
select throws_ok($$select public.rto_unit_hours_save('unit-asm-1', 60, 24, 24, 12)$$, '42501', null, 'HRS an editor who is not an RTO Manager cannot set unit hours');
select is(jsonb_array_length(public.rto_unit_hours_list('course-asm-test')), 2, 'HRS staff can read the course unit hours');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok($$select public.rto_unit_hours_save('unit-asm-1', 60, 24, 24, 10)$$, '22023', null, 'HRS parts that do not add up to the SLIT hours are refused');
select throws_ok($$select public.rto_unit_hours_save('unit-asm-1', 60, -1, 49, 12)$$, '22023', null, 'HRS negative hours are refused');
select throws_ok($$select public.rto_unit_hours_save('unit-missing', 60, 24, 24, 12)$$, 'P0002', null, 'HRS an unknown unit is refused');
select is((public.rto_unit_hours_save('unit-asm-1', 60, 30, 20, 10))->>'theoryHours', '30', 'HRS an RTO Manager saves changed hours');
select pg_temp.as_postgres();
select ok((select hours_confirmed_at is not null and slit_hours = 60 from public.cms_course_units where id = 'unit-asm-1'), 'HRS the saved unit is marked reviewed');
select is((select count(*)::int from public.cms_course_units where id = 'unit-asm-2' and slit_hours is null and hours_confirmed_at is null), 1, 'HRS other units stay unreviewed');

-- ---------------------------------------------------------------- dated class sessions generated from the weekly pattern
-- unit-asm-1 now has 60 SLIT hours: 30 theory, 20 practical, 10 assessment. G1 meets Monday theory, Friday workshop, Sunday assessment, 4 hours each.
insert into public.intake_class_times(intake_id, weekday, slot, start_time, end_time, session_type) values
 ('f5000000-0000-0000-0000-000000000011', 1, 'morning', '09:00', '13:00', 'theory'),
 ('f5000000-0000-0000-0000-000000000011', 5, 'morning', '09:00', '13:00', 'practical'),
 ('f5000000-0000-0000-0000-000000000011', 7, 'morning', '09:00', '13:00', 'assessment');
insert into hr.public_holidays(holiday_date, name, status)
 select date '2026-01-26', 'Australia Day', 'confirmed' where not exists(select 1 from hr.public_holidays where holiday_date = date '2026-01-26' and status = 'confirmed' and not is_optional)
 on conflict (tenant_id, state, holiday_date, name) do update set status = 'confirmed', is_optional = false; -- a synced row still under review counts as confirmed here
select pg_temp.as_user('a5000000-0000-0000-0000-000000000002');
select throws_ok($$select public.rto_class_sessions_generate('f5000000-0000-0000-0000-000000000011')$$, '42501', null, 'CLS an editor who is not an RTO Manager cannot generate classes');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok($$select public.rto_class_sessions_generate('f5000000-0000-0000-0000-000000000012')$$, '22023', null, 'CLS a batch without weekly class times is refused');
select is((public.rto_class_sessions_generate('f5000000-0000-0000-0000-000000000011'))->>'created', '16', 'CLS 8 theory, 5 workshop and 3 assessment sessions cover the hours');
select is(jsonb_array_length(public.rto_class_sessions_list('f5000000-0000-0000-0000-000000000011', date '2026-01-01', date '2026-06-30')), 16, 'CLS staff can list the dated classes');
select pg_temp.as_postgres();
select is((select count(*)::int from public.class_sessions where session_date = date '2026-01-26'), 0, 'CLS a confirmed public holiday is skipped');
select is((select max(session_date) from public.class_sessions where intake_id = 'f5000000-0000-0000-0000-000000000011'), date '2026-03-02', 'CLS the holiday pushes the last theory class a week later');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000002');
select throws_ok($$select public.rto_class_sessions_reset('f5000000-0000-0000-0000-000000000011', true)$$, '42501', null, 'CLS an editor who is not an RTO Manager cannot reset a calendar');
-- the class id is looked up as postgres (staff read classes through the RPCs, not the table)
select pg_temp.as_postgres();
select pg_temp.put('cls_first', (select id::text from public.class_sessions where intake_id = 'f5000000-0000-0000-0000-000000000011' order by session_date limit 1));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
-- classes are never cancelled (CLASS-RESCHEDULE 20261120211741): a class moved by hand is the hand change
select public.rto_class_session_update(pg_temp.v('cls_first'), '{"startTime": "10:00", "endTime": "14:00"}'::jsonb);
select is((public.rto_class_sessions_reset('f5000000-0000-0000-0000-000000000011', true))->>'created', '16', 'CLS recreate builds the whole calendar again from the intake start');
select pg_temp.as_postgres();
select is((select count(*)::int from public.class_sessions where intake_id = 'f5000000-0000-0000-0000-000000000011' and (is_manual or status = 'cancelled')), 0, 'CLS recreate drops hand-changed and cancelled classes');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.rto_class_sessions_reset('f5000000-0000-0000-0000-000000000011', false))->>'removed', '16', 'CLS remove deletes every dated class of the batch');
select pg_temp.as_postgres();
-- INTAKE-STUDY-LOAD: CoE 20 hours a week, VoE 40 hours a week (half the weeks per unit)
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is(public.rto_intake_loads('course-asm-test')->>'f5000000-0000-0000-0000-000000000001', 'coe', 'LOAD an intake is CoE unless set');
select throws_ok($$select public.rto_intake_load_set('f5000000-0000-0000-0000-000000000001', 'part-time')$$, '22023', null, 'LOAD only CoE or VoE');
select pg_temp.put('coe_end', public.rto_intake_load_set('f5000000-0000-0000-0000-000000000001', 'coe')->>'endDate');
select is(public.rto_intake_load_set('f5000000-0000-0000-0000-000000000001', 'voe')->>'studyLoad', 'voe', 'LOAD an RTO Manager sets VoE');
select ok((select end_date from public.course_intakes where id = 'f5000000-0000-0000-0000-000000000001') < (select v from t where k = 'coe_end')::date, 'LOAD a VoE timeline ends sooner than CoE');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000002');
select throws_ok($$select public.rto_intake_load_set('f5000000-0000-0000-0000-000000000001', 'coe')$$, '42501', null, 'LOAD an editor who is not an RTO Manager cannot change it');
select pg_temp.as_postgres();
-- COURSE-BREAKS: a break can belong to one course; other courses keep teaching
insert into public.academic_breaks(label, start_date, end_date, course_id) values ('ASM test course break', date '2026-01-12', date '2026-01-18', 'course-asm-test');
select set_config('rto.course', 'some-other-course', true);
select ok(not public.rto_break_on(date '2026-01-13'), 'BRK a break of another course does not stop this course');
select set_config('rto.course', 'course-asm-test', true);
select ok(public.rto_break_on(date '2026-01-13'), 'BRK the course''s own break applies');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select public.rto_class_sessions_reset('f5000000-0000-0000-0000-000000000011', true);
select pg_temp.as_postgres();
select is((select count(*)::int from public.class_sessions where intake_id = 'f5000000-0000-0000-0000-000000000011' and session_date between date '2026-01-12' and date '2026-01-18'), 0, 'BRK no classes are generated in the course''s break');
-- UNIT-PREREQUISITES: prerequisites come from the Training.gov.au text; prerequisite units are laid out first
update public.cms_course_units set tga_prerequisites = 'ASMU2 Use tools' where id = 'unit-asm-1';
select is((select array_agg(x) from public.rto_unit_requires('unit-asm-1') x), array['unit-asm-2'], 'PRE a unit''s prerequisites are read from its Training.gov.au text');
select is((select count(*)::int from public.rto_unit_requires('unit-asm-2')), 0, 'PRE a unit without prerequisite text needs nothing');
select public.intake_generate_schedule('f5000000-0000-0000-0000-000000000001', date '2026-01-05', null, null);
select is((select unit_id from public.intake_units where intake_id = 'f5000000-0000-0000-0000-000000000001' order by sort limit 1), 'unit-asm-2', 'PRE the prerequisite unit is laid out first');

-- ASM-BUILDER: AI mapping suggestions are ticks to confirm (who and when kept); training.gov.au content is the Edge Function's only
select pg_temp.as_postgres();
insert into public.asm_mapping_suggestions(assessment_id, question_id, element_id, confidence, reason, model)
 values (pg_temp.v('assessment')::uuid, '1.1', pg_temp.v('el_pc')::uuid, 0.8, 'Asks which PPE to select', 'mock'),
        (pg_temp.v('assessment')::uuid, '1.2', pg_temp.v('el_ke')::uuid, 0.4, 'Shares a word', 'mock');
select pg_temp.put('sug1', (select id::text from public.asm_mapping_suggestions where assessment_id = pg_temp.v('assessment')::uuid and question_id = '1.1'));
select pg_temp.put('sug2', (select id::text from public.asm_mapping_suggestions where assessment_id = pg_temp.v('assessment')::uuid and question_id = '1.2'));
select throws_ok($$insert into public.tga_unit_content(code, details) values ('not a code', '{}')$$, '23514', null, 'MAP the training.gov.au cache is kept per unit code');
select ok(pg_get_functiondef('public.asm_admin(text,jsonb)'::regprocedure) !~ 'delete from asm_tmp_(keep|scope);', 'MAP asm_admin empties its temp tables with a WHERE (the API refuses a bare DELETE)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is(jsonb_array_length(public.asm_mapping_suggestions_list(pg_temp.v('assessment')::uuid)), 2, 'MAP an admin lists the suggestions of an assessment');
select is(public.asm_mapping_suggestions_list(pg_temp.v('assessment')::uuid)->0->>'state', 'suggested', 'MAP a suggestion starts as a suggestion, never a mapping');
select ok((select v->>'state' = 'confirmed' and v->>'decidedBy' is not null and v->>'decidedAt' is not null from jsonb_array_elements(public.asm_mapping_decide(array[pg_temp.v('sug1')::uuid], 'confirmed')) v where v->>'id' = pg_temp.s('sug1')), 'MAP confirming records who confirmed and when');
select is(public.asm_mapping_decide(array[pg_temp.v('sug2')::uuid], 'dismissed')->1->>'state', 'dismissed', 'MAP a suggestion can be dismissed');
select throws_ok($$select public.asm_mapping_decide(array[]::uuid[], 'maybe')$$, '22023', null, 'MAP an unknown decision is refused');
select throws_ok($$select count(*) from public.tga_unit_content$$, '42501', null, 'MAP the training.gov.au cache is not read by users (the Edge Function serves it)');
select pg_temp.as_postgres();
select is((select decided_by::text from public.asm_mapping_suggestions where id = pg_temp.v('sug1')::uuid), 'a5000000-0000-0000-0000-000000000001', 'MAP the confirming admin is stored');
select ok(not has_function_privilege('anon', 'public.asm_mapping_decide(uuid[],text)', 'execute') and not has_function_privilege('anon', 'public.asm_mapping_suggestions_list(uuid)', 'execute'), 'MAP anonymous callers cannot list or decide');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_mapping_suggestions_list('%s')$$, pg_temp.v('assessment')), '42501', null, 'MAP a student cannot list suggestions');
select throws_ok(format($$select public.asm_mapping_decide(array['%s']::uuid[], 'confirmed')$$, pg_temp.v('sug2')), '42501', null, 'MAP a student cannot confirm a suggestion');
select throws_ok($$select count(*) from public.asm_mapping_suggestions$$, '42501', null, 'MAP a student reads no suggestion rows');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.asm_mapping_suggestions_list('%s')$$, pg_temp.v('assessment')), '42501', null, 'MAP a trainer cannot list suggestions');
select pg_temp.as_postgres();

-- ASM-UNIT-CHECK (2026-11-25): the unit decision of Add assessment goes to the audit log; kept without a reason is refused
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
-- WORKBOOK-UNIT-EXACT (owner 2026-12-24): Keep is gone; the workbook's code must be the unit's exactly, on the server too
select is(public.asm_import_unit_check(pg_temp.v('assessment')::uuid, jsonb_build_object('kind', 'switched', 'foundCode', (select u.code from public.asm_assessments a join public.cms_course_units u on u.id = a.unit_id where a.id = pg_temp.v('assessment')::uuid), 'selectedCode', 'BSBHRM613'))->>'decision', 'switched', 'UNIT switching to the workbook''s unit is recorded');
select throws_ok(format($$select public.asm_import_unit_check('%s', '{"kind":"switched","foundCode":"RIICWD525E"}')$$, pg_temp.v('assessment')), '22023', null, 'UNIT a switch that did not happen is refused');
select throws_ok(format($$select public.asm_import_unit_check('%s', '{"kind":"kept","reason":"Mapped by the compliance team","foundCode":"RIICWD525E","selectedCode":"BSBHRM613"}')$$, pg_temp.v('assessment')), '22023', 'A workbook cannot be kept under another unit. Upload the right file or switch to the unit it names.', 'UNIT keep is refused, with a reason too');
select pg_temp.as_postgres();
create function pg_temp.unit_try(p_found text, p_code text) returns text language plpgsql as $f$ declare v_a uuid; v_c text; v_u text; begin
 select course_id into v_c from public.asm_assessments where id = pg_temp.v('assessment')::uuid; v_u := 'zz-uc-' || gen_random_uuid();
 insert into public.cms_course_units(id, course_id, code, name) values (v_u, v_c, p_code, 'Zz unit'); insert into public.asm_assessments(course_id, unit_id, title) values (v_c, v_u, 'Zz') returning id into v_a;
 insert into public.asm_versions(assessment_id, version_no, definition, template) values (v_a, 1, '{"tasks":[]}', jsonb_build_object('pdf', jsonb_strip_nulls(jsonb_build_object('path', v_a || '/x.pdf', 'sha256', repeat('e', 64), 'unitCode', p_found))));
 return 'saved'; exception when others then return sqlerrm; end $f$;
select is(pg_temp.unit_try('AURTTF101', 'AURETR123'), 'This workbook is for AURTTF101. You chose AURETR123. Upload the right file or switch to AURTTF101.', 'UNIT another unit''s workbook is not saved');
select is(pg_temp.unit_try('AURTTK002', 'AURTTK102'), 'This workbook is for AURTTK002. You chose AURTTK102. Upload the right file or switch to AURTTK002.', 'UNIT another release is another unit');
select is(pg_temp.unit_try(null, 'AURTTK102'), 'No unit code could be read in this workbook. Show the page where it is printed.', 'UNIT no code read: not saved');
select is(pg_temp.unit_try('aurttk102', 'AURTTK102'), 'saved', 'UNIT the same code is saved');
insert into public.cms_courses(id, slug, code, name, status) values ('course-asm-second', 'asm-second-course', 'ASM303', 'Second Course', 'Draft'); -- another course of the same RTO
select throws_ok($$insert into public.asm_assessments(course_id, unit_id, title) select c.id, u.id, 'Zz' from public.cms_course_units u join public.cms_courses own on own.id = u.course_id join public.cms_courses c on c.id <> own.id and c.tenant_id = own.tenant_id and c.tenant_id = tenancy.ctx() limit 1$$, '22023', 'The unit does not belong to the course', 'UNIT a unit of another course is refused');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_import_unit_check('%s', '{"kind":"switched"}')$$, pg_temp.v('assessment')), '42501', null, 'UNIT a student cannot record a unit decision');
select pg_temp.as_postgres();
-- ASM-PDF-TEMPLATE phase 4 (2026-11-26): the old pipeline is gone (import jobs, questions JSON helpers, model answers, question bank)
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('asm_import_start', 'asm_import_claim', 'asm_import_dispatch', 'asm_import_status', 'asm_import_recent',
  'asm_import_key_trace', 'asm_import_auto_resolved', 'asm_definition_questions', 'asm_question_tree', 'asm_validate_definition', 'asm_validate_responses', 'asm_validate_questions', 'asm_autocheck',
  'asm_autocheck_one', 'asm_rollup', 'asm_overview_save', 'asm_condition_met', 'asm_value_present')), 0, 'P4 the import and questions JSON functions are removed');
select is((select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relname in ('asm_import_jobs', 'asm_question_keys', 'asm_question_bank', 'asm_question_bank_versions', 'asm_version_questions')), 0, 'P4 the import jobs, model answers, question bank and question view are removed');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and policyname like 'asm_import_%'), 0, 'P4 the asm-imports bucket has no policies left');
select ok(not exists (select 1 from pg_namespace where nspname = 'cron') or not exists (select 1 from cron.job where jobname = 'asm-import-worker'), 'P4 the import worker cron job is unscheduled');
select ok(to_regprocedure('public.asm_import_unit_check(uuid,jsonb)') is not null, 'P4 the unit-mismatch audit stays');

-- ASM-PDF-TEMPLATE (2026-11-26): the workbook PDF as an e-sign style template: validated like the browser, saved on the draft,
-- the PDF in a private bucket under the assessment, a published version's template frozen and carried to the next draft
create function pg_temp.tpl(p_path text, p_fields jsonb default null) returns jsonb language sql as $$
 select jsonb_build_object('version', 1, 'pdf', jsonb_build_object('path', p_path, 'unitCode', (select u.code from public.asm_assessments a join public.cms_course_units u on u.id = a.unit_id where a.id::text = split_part(p_path, '/', 1)), 'sha256', repeat('a', 64), 'pages', 3, 'fileName', 'wb.pdf'),
  'pages', '[{"page":1,"kind":"cover","audience":"student","task":null},{"page":2,"kind":"question","audience":"student","task":1},{"page":3,"kind":"declaration","audience":"student","task":1}]'::jsonb, 'tasks', '[]'::jsonb,
  'declarations', '[{"task":1,"page":3,"text":"I declare that the answers I have provided are my own work.","rect":{"page":3,"x":0.3,"y":0.2,"w":0.6,"h":0.3}}]'::jsonb,
  'questions', '[{"key":"1.1","seq":"Q1","label":"Name the legislation","task":1,"header":{"page":2,"x":0.07,"y":0.2,"w":0.86,"h":0.06},"areas":[{"page":2,"x":0.07,"y":0.26,"w":0.86,"h":0.5}]}]'::jsonb,
  'fields', coalesce(p_fields, '[{"id":"p2-1","page":2,"x":0.08,"y":0.27,"w":0.84,"h":0.48,"role":"student","kind":"text","questionKey":"1.1","label":"Answer"},
   {"id":"p2-2","page":2,"x":0.8,"y":0.22,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":"1.1","label":"Satisfactory","option":"yes","group":"q.1.1"},
   {"id":"p1-3","page":1,"x":0.3,"y":0.88,"w":0.6,"h":0.03,"role":"auto","kind":"auto","questionKey":null,"label":"Student Name","dataKey":"student_name"}]'::jsonb),
  'detected', '{"by":"asm-pdf-detect/1","at":"2026-11-26T00:00:00Z"}'::jsonb);
$$;
grant execute on function pg_temp.tpl(text, jsonb) to authenticated;
create temp table tp as select pg_temp.s('assessment') || '/' || repeat('a', 64) || '.pdf' as path;
grant select on tp to authenticated;
select is(jsonb_array_length(public.asm_template_validate(pg_temp.tpl((select path from tp)))), 0, 'TPL a complete template has no problems');
select is(jsonb_array_length(public.asm_template_validate(pg_temp.tpl((select path from tp), '[{"id":"a","page":1,"x":0.1,"y":0.1,"w":0.1,"h":0.1,"role":"auto","kind":"auto","label":"x"},
  {"id":"a","page":9,"x":0.1,"y":0.1,"w":0.1,"h":0.1,"role":"student","kind":"text","label":"x"},
  {"id":"b","page":1,"x":0.95,"y":0.1,"w":0.1,"h":0.1,"role":"student","kind":"text","questionKey":"9.9","label":"x"},
  {"id":"c","page":1,"x":0.1,"y":0.1,"w":0.1,"h":0.1,"role":"trainer","kind":"yes_no","label":"x"}]'::jsonb))), 6, 'TPL every problem is reported (record value, id twice, page, outside, question, choice)');
select is(public.asm_template_validate('{"version":2,"fields":[]}'::jsonb)->>0, 'The template version is not supported.', 'TPL an unknown template version is refused');
select is(jsonb_array_length(public.asm_template_validate(pg_temp.tpl((select path from tp), '[{"id":"m","page":1,"x":0.1,"y":0.1,"w":0.02,"h":0.02,"role":"auto","kind":"auto","label":"Online submission via LMS","dataKey":"submission_method","option":"lms"},
  {"id":"s","page":3,"x":0.3,"y":0.6,"w":0.2,"h":0.05,"role":"student","kind":"signature","label":"Student: Signature","attempt":1,"step":"acknowledge"},
  {"id":"d","page":3,"x":0.3,"y":0.66,"w":0.1,"h":0.02,"role":"auto","kind":"auto","label":"Date","dataKey":"acknowledged_date","attempt":1,"step":"acknowledge"}]'::jsonb))), 0, 'TPL the submission method box and the acknowledgement row are valid');
select is(jsonb_array_length(public.asm_template_validate(pg_temp.tpl((select path from tp), '[{"id":"m","page":1,"x":0.1,"y":0.1,"w":0.02,"h":0.02,"role":"auto","kind":"auto","label":"x","dataKey":"submission_method"},
  {"id":"t","page":3,"x":0.3,"y":0.6,"w":0.2,"h":0.05,"role":"trainer","kind":"signature","label":"x","step":"acknowledge"},
  {"id":"u","page":3,"x":0.3,"y":0.7,"w":0.2,"h":0.05,"role":"student","kind":"text","label":"x","step":"later"}]'::jsonb))), 3, 'TPL a method box needs its method; only the student''s signature and date wait for the acknowledgement; unknown steps refused');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-templates', '%s')$$, (select path from tp)), '42501', null, 'TPL a student cannot upload a workbook');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.asm_template_save(pg_temp.v('assessment')::uuid, pg_temp.tpl((select path from tp))))->'errors'->>0, 'Upload the PDF before saving its template.', 'TPL the PDF is uploaded first');
select throws_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-templates', '%s/workbook.pdf')$$, pg_temp.v('assessment')), '42501', null, 'TPL the file is named by its hash');
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-templates', '%s')$$, (select path from tp)), 'TPL an admin uploads the workbook under the assessment');
select is((public.asm_template_save(pg_temp.v('assessment')::uuid, pg_temp.tpl('00000000-0000-0000-0000-000000000000/' || repeat('a', 64) || '.pdf')))->'errors'->>0, 'The template''s PDF belongs to another assessment.', 'TPL a PDF of another assessment is refused');
select is((public.asm_template_save(pg_temp.v('assessment')::uuid, pg_temp.tpl((select path from tp))))->>'ok', 'true', 'TPL an admin saves the template');
select is((public.asm_template_get(pg_temp.v('assessment')::uuid))->>'status', 'draft', 'TPL the template is read from the draft');
select is(jsonb_array_length((public.asm_template_get(pg_temp.v('assessment')::uuid))->'template'->'fields'), 3, 'TPL its fields come back');
select throws_ok(format($$select public.asm_template_save('%s', pg_temp.tpl((select path from tp)), '2000-01-01T00:00:00Z')$$, pg_temp.v('assessment')), '40001', null, 'TPL a stale save is refused');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_versions where assessment_id = pg_temp.v('assessment')::uuid and status = 'published' and template->'pdf'->>'sha256' <> repeat('c', 64)), 0, 'TPL the published versions are not changed (they keep their own workbook)');
select is((select count(*)::int from public.asm_audit_log where action = 'template_save' and detail->>'assessmentId' = pg_temp.s('assessment') and (detail->>'fields')::int = 3), 1, 'TPL the save is logged once (refused saves are not)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_template_save('%s', '{}')$$, pg_temp.v('assessment')), '42501', null, 'TPL a student cannot save a template');
select is((select count(*)::int from storage.objects where bucket_id = 'assessment-templates' and name = (select path from tp)), 0, 'TPL a student cannot read the draft''s workbook file');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.asm_admin('version_publish', jsonb_build_object('assessmentId', pg_temp.v('assessment'))))->>'ok', 'true', 'TPL the draft with its template publishes');
select is((public.asm_admin('draft_save', jsonb_build_object('assessmentId', pg_temp.v('assessment'), 'definition',
  (select v.definition from public.asm_versions v join public.asm_assessments a on a.current_version_id = v.id where a.id = pg_temp.v('assessment')::uuid))))->>'ok', 'true', 'TPL the Builder starts the next draft');
select pg_temp.as_postgres();
select is((select jsonb_array_length(template->'fields') from public.asm_versions where assessment_id = pg_temp.v('assessment')::uuid and status = 'draft'), 3, 'TPL the next draft carries the published template');
select throws_ok(format($$update public.asm_versions set template = null where assessment_id = '%s' and status = 'published'$$, pg_temp.v('assessment')), '42501', null, 'TPL a published template never changes');
select ok(not has_function_privilege('anon', 'public.asm_template_save(uuid,jsonb,timestamptz)', 'execute'), 'TPL anonymous callers cannot save templates');

-- ASM-PDF-TEMPLATE phase 2: the student answers on the workbook: the published template version assigned to G2, opened by its student
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is(((public.asm_admin('assignment_create', jsonb_build_object('assessmentId', pg_temp.v('assessment'), 'batchIds', '["f5000000-0000-0000-0000-000000000012"]'::jsonb, 'dueAt', (now() + interval '10 days')::text, 'lateUntil', (now() + interval '20 days')::text)))->>'created')::int, 1, 'PDF the workbook version is assigned to G2');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select pg_temp.put('pdf_attempt', (select (public.asm_student('assessment_open', jsonb_build_object('assignmentId', a.id)))->'attempt'->>'id' from public.asm_assignments a where a.assessment_id = pg_temp.v('assessment')::uuid and a.intake_id = 'f5000000-0000-0000-0000-000000000012' and a.version_id = (select current_version_id from public.asm_assessments where id = pg_temp.v('assessment')::uuid) limit 1));
select is((select string_agg(f->>'role' || ':' || (f->>'kind'), ',' order by f->>'id') from jsonb_array_elements(public.asm_student_template(pg_temp.v('pdf_attempt'))->'fields') f), 'auto:auto,student:text', 'PDF the student sees their own and the record''s fields, never the trainer''s');
select is((select count(*)::int from storage.objects where bucket_id = 'assessment-templates' and name = (select path from tp)), 1, 'PDF the student reads the workbook file of their version');
select is((select string_agg(e->>'code', ',' order by e->>'code') from jsonb_array_elements((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('pdf_attempt'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature":"Sue Student","agreed":true}'::jsonb)))->'errors') e),
  'declaration,unanswered', 'PDF submit is refused while a question is unanswered and the task declaration is not signed');
-- signatures keep the login details; an earlier tenant check left the request headers empty
select set_config('request.headers', '{}', true);
select is((public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('pdf_attempt'), 'responses', '{"pdf":{"p2-1":"Gloves protect the hands."}}'::jsonb)))->>'ok', 'true', 'PDF the answer autosaves');
select throws_ok(format($$select public.asm_pdf_sign('%s', 'ack', 'typed')$$, pg_temp.v('pdf_attempt')), '22023', null, 'PDF only declarations are signed this way (the acknowledgement waits for the result)');
select pg_temp.put('decl1', public.asm_pdf_sign(pg_temp.v('pdf_attempt')::uuid, 'decl:1', 'typed', null, 'I declare that the answers I have provided are my own work.')::text);
select is(pg_temp.s('decl1')::jsonb->>'slot', 'decl:1', 'PDF the student signs the Task 1 declaration');
select is((public.asm_pdf_sign(pg_temp.v('pdf_attempt')::uuid, 'decl:1', 'typed'))->>'signedAt', pg_temp.s('decl1')::jsonb->>'signedAt', 'PDF signing it again keeps the first signature and its date');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('pdf_attempt'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature":"Sue Student","agreed":true}'::jsonb)))->>'ok', 'true', 'PDF answered and the declaration signed: submitted');
select throws_ok(format($$select public.asm_pdf_sign('%s', 'decl:2', 'typed')$$, pg_temp.v('pdf_attempt')), '22023', null, 'PDF nothing is signed after the submission');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_student_template('%s')$$, pg_temp.v('pdf_attempt')), '42501', null, 'PDF another student cannot read the attempt''s template');
select throws_ok(format($$select public.asm_pdf_attempt('%s')$$, pg_temp.v('pdf_attempt')), '42501', null, 'PDF another student cannot read the attempt');
select pg_temp.as_postgres();
select is((select declaration->>'text' from public.asm_attempts where id = pg_temp.v('pdf_attempt')::uuid), 'I declare that the answers I have provided are my own work.', 'PDF the workbook''s own declaration wording is kept with the submission');
-- the locked snapshot of the submission
select is((select s.answers->'pdf'->>'p2-1' || ' | ' || (s.signatures ? 'decl:1')::text || ' | ' || (s.record->>'studentName') from public.asm_attempt_snapshots s where s.attempt_id = pg_temp.v('pdf_attempt')::uuid),
  'Gloves protect the hands. | true | Sue Student', 'PDF the submission keeps a snapshot of the answers, the signatures and the record');
select is((select s.hash = public.asm_snapshot_hash(s.answers, s.signatures, s.record, s.template_sha256) from public.asm_attempt_snapshots s where s.attempt_id = pg_temp.v('pdf_attempt')::uuid), true, 'PDF the snapshot''s hash is the SHA-256 of what it holds');
select throws_ok(format($$update public.asm_attempt_snapshots set answers = '{}' where attempt_id = '%s'$$, pg_temp.v('pdf_attempt')), '42501', null, 'PDF a snapshot is never changed');
select throws_ok(format($$delete from public.asm_pdf_signatures where attempt_id = '%s'$$, pg_temp.v('pdf_attempt')), '42501', null, 'PDF a declaration signature is never removed');
select pg_temp.put('snap_hash', (select hash from public.asm_attempt_snapshots where attempt_id = pg_temp.v('pdf_attempt')::uuid));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select is((public.asm_pdf_attempt(pg_temp.v('pdf_attempt')::uuid))->'attempts'->0->'snapshot'->>'hash', pg_temp.s('snap_hash'), 'PDF the student reads their submitted attempt (drawn from its snapshot)');
select is(jsonb_array_length((public.asm_pdf_attempt(pg_temp.v('pdf_attempt')::uuid))->'attempts'->0->'results'), 0, 'PDF no marks reach the student before the result is released');
-- ASM-PDF-TEMPLATE phase 3: marking on the template: task results from the question marks, the release, the final PDF (G2's trainer, given the trainer role)
select pg_temp.as_postgres();
insert into hr.staff_roles(profile_id, role, granted_by) values ('b5000000-0000-0000-0000-000000000004', 'trainer', 'a5000000-0000-0000-0000-000000000001') on conflict do nothing;
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('pdf_attempt'), 'results', '[{"questionId":"1.1","outcome":"S","feedback":"Clear."}]'::jsonb, 'taskResults', '[{"taskId":"1","feedback":"Well done."}]'::jsonb,
  'assessorResponses', '{"pdf":{},"pdfChoice":{}}'::jsonb)))->>'state', 'marking', 'MARK the trainer marks the question on the workbook');
select is((select outcome from public.asm_task_results where attempt_id = pg_temp.v('pdf_attempt')::uuid and task_id = '1'), 'S', 'MARK the task result follows its questions'' marks (all Yes = Satisfactory)');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('pdf_attempt'), 'outcome', 'S', 'overallFeedback', 'Competent.')))->>'ok', 'true', 'MARK every task of the template has a result: the result is released');
select throws_ok(format($$select public.asm_pdf_output_record('%s', '%s/final-%s.pdf', '%s')$$, pg_temp.v('pdf_attempt'), pg_temp.v('pdf_attempt'), repeat('d', 64), repeat('d', 64)), 'P0002', 'Upload the PDF first', 'MARK the final PDF is uploaded before it is recorded');
select throws_ok(format($$select public.asm_pdf_output_record('%s', '%s/final-x.pdf', 'x')$$, pg_temp.v('pdf_attempt'), pg_temp.v('pdf_attempt')), '22023', null, 'MARK the file is named by its SHA-256');
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-output', '%s/final-%s.pdf')$$, pg_temp.v('pdf_attempt'), repeat('d', 64)), 'MARK an assessor uploads the final PDF of a final attempt');
select is((public.asm_pdf_output_record(pg_temp.v('pdf_attempt')::uuid, pg_temp.v('pdf_attempt') || '/final-' || repeat('d', 64) || '.pdf', repeat('d', 64)))->>'snapshot_hash',
  pg_temp.s('snap_hash'), 'MARK the stored final PDF records the snapshot hash it was drawn from');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select is((select count(*)::int from storage.objects where bucket_id = 'assessment-output'), 1, 'MARK the student reads their final PDF');
select is((public.asm_pdf_attempt(pg_temp.v('pdf_attempt')::uuid))->'attempts'->0->'results'->0->>'feedback', 'Clear.', 'MARK once released the student reads the marks and comments');
select throws_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-output', '%s/final-%s.pdf')$$, pg_temp.v('pdf_attempt'), repeat('e', 64)), '42501', null, 'MARK a student cannot store a final PDF');
select pg_temp.as_postgres();
select throws_ok(format($$delete from public.asm_attempt_outputs where attempt_id = '%s'$$, pg_temp.v('pdf_attempt')), '42501', null, 'MARK a stored final PDF record is never removed');
select is(public.asm_template_missing(pg_temp.tpl('a/b.pdf', '[{"id":"s","page":3,"x":0.3,"y":0.6,"w":0.2,"h":0.05,"role":"student","kind":"signature","label":"Student Signature","slot":"pack"},
  {"id":"t","page":2,"x":0.1,"y":0.3,"w":0.8,"h":0.3,"role":"student","kind":"text","questionKey":"1.1","label":"b. Part two","required":true},
  {"id":"u","page":2,"x":0.1,"y":0.7,"w":0.8,"h":0.1,"role":"student","kind":"text","questionKey":"1.1","label":"Answer"}]'::jsonb), '{"pdf":{"u":"x"}}'::jsonb, '{decl:1,pack}')->>0,
  '{"code": "required", "fieldId": "t", "message": "Q1: \"b. Part two\" is empty.", "questionKey": "1.1"}', 'PDF a required part left empty is named like the browser names it');
select is((select string_agg(m->>'message', ' | ') from jsonb_array_elements(public.asm_template_missing(pg_temp.tpl('a/b.pdf', '[{"id":"s","page":3,"x":0.3,"y":0.6,"w":0.2,"h":0.05,"role":"student","kind":"signature","label":"Student Signature","slot":"pack"}]'::jsonb), '{}'::jsonb, '{}')) m),
  'Sign the Task 1 declaration. | Sign the student declaration (page 3).', 'PDF each declaration is signed on its own: the task''s and the whole pack''s');
select is((select string_agg(m->>'message', ' | ') from jsonb_array_elements(public.asm_template_missing(jsonb_build_object('pages', '[]'::jsonb, 'questions', '[{"key":"1.3","seq":"Q3","display":"Q3","task":1},{"key":"2.11","seq":"Q11","display":"Q11","task":2}]'::jsonb,
  'fields', '[{"id":"a","page":1,"role":"student","kind":"table_cell","questionKey":"1.3","label":"x","table":{"row":0,"col":0,"group":"1.3#1","rowKey":"a","fixed":true}},
   {"id":"b","page":1,"role":"student","kind":"table_cell","questionKey":"1.3","label":"x","table":{"row":1,"col":0,"group":"1.3#1","rowKey":"b","fixed":true}},
   {"id":"c","page":1,"role":"student","kind":"table_cell","questionKey":"2.11","label":"x","table":{"row":0,"col":0,"group":"2.11#1","rowKey":"c"}},
   {"id":"d","page":1,"role":"student","kind":"table_cell","questionKey":"2.11","label":"x","table":{"row":0,"col":1,"group":"2.11#1","rowKey":"c"}}]'::jsonb), '{"pdf":{"a":"Brushes","c":"Roller"}}'::jsonb, '{}')) m),
  'Q3: 1 empty cell in the table. | Q11: fill in at least one complete row of the table.', 'PDF tables: every cell of printed rows, at least one complete blank row (as in the browser)');
select is((select string_agg(m->>'message', ' | ') from jsonb_array_elements(public.asm_template_missing(jsonb_build_object('pages', '[]'::jsonb, 'questions', '[{"key":"1.2","seq":"Q2","display":"Q2","task":1},{"key":"2.2","seq":"Q2","display":"Q2","task":2}]'::jsonb, 'fields', '[{"id":"a","page":1,"role":"student","kind":"text","questionKey":"1.2","label":"x"},{"id":"b","page":1,"role":"student","kind":"text","questionKey":"2.2","label":"x"}]'::jsonb), '{}', '{}')) m), 'Task 1 · Q2 is not answered yet. | Task 2 · Q2 is not answered yet.', 'PDF a number printed in two tasks is named with its task, as in the browser');
-- ASM-PDF-TEMPLATE review (owner 2026-11-26): the real submit refuses incomplete tables with the browser's words; each attempt keeps
-- its own snapshot (attempt 1's never changes after a return); the trainer's side locks once released; the final PDF records the marks.
-- A workbook shaped like CPCCPD2012: Task 1 Q3 (a table of printed rows), Task 2 Q3 (a text answer), Task 2 Q11 (two blank-row tables).
create function pg_temp.tpl2(p_path text) returns jsonb language sql as $$
 select jsonb_build_object('version', 1, 'pdf', jsonb_build_object('path', p_path, 'unitCode', (select u.code from public.asm_assessments a join public.cms_course_units u on u.id = a.unit_id where a.id::text = split_part(p_path, '/', 1)), 'sha256', repeat('b', 64), 'pages', 4, 'fileName', 'cpc.pdf'),
  'pages', '[{"page":1,"kind":"question","audience":"student","task":1},{"page":2,"kind":"question","audience":"student","task":2},{"page":3,"kind":"question","audience":"student","task":2},{"page":4,"kind":"marking_checklist","audience":"trainer","task":2}]'::jsonb,
  'tasks', '[{"number":"1","title":"Questioning","firstPage":1,"lastPage":1},{"number":"2","title":"Workshop","firstPage":2,"lastPage":4}]'::jsonb,
  'questions', '[{"key":"1.3","seq":"Q3","display":"Q3","label":"Tools","task":1,"header":{"page":1,"x":0.07,"y":0.1,"w":0.86,"h":0.05},"areas":[]},
    {"key":"2.3","seq":"Q3","display":"Q3","label":"Selection log","task":2,"header":{"page":2,"x":0.07,"y":0.1,"w":0.86,"h":0.05},"areas":[]},
    {"key":"2.11","seq":"Q11","display":"Q11","label":"Cleaning","task":2,"header":{"page":3,"x":0.07,"y":0.1,"w":0.86,"h":0.05},"areas":[]}]'::jsonb,
  'fields', '[
   {"id":"a1","page":1,"x":0.4,"y":0.2,"w":0.2,"h":0.05,"role":"student","kind":"table_cell","questionKey":"1.3","label":"Buckets · Uses","table":{"row":1,"col":1,"rowLabel":"Buckets","column":"Uses","group":"1.3#1","rowKey":"a1","fixed":true}},
   {"id":"a2","page":1,"x":0.4,"y":0.3,"w":0.2,"h":0.05,"role":"student","kind":"table_cell","questionKey":"1.3","label":"Hammers · Uses","table":{"row":2,"col":1,"rowLabel":"Hammers","column":"Uses","group":"1.3#1","rowKey":"a2","fixed":true}},
   {"id":"t23","page":2,"x":0.1,"y":0.2,"w":0.8,"h":0.3,"role":"student","kind":"text","questionKey":"2.3","label":"Answer","required":true},
   {"id":"b1","page":3,"x":0.1,"y":0.2,"w":0.3,"h":0.05,"role":"student","kind":"table_cell","questionKey":"2.11","label":"Tool","table":{"row":1,"col":0,"column":"Tool","group":"2.11#1","rowKey":"b1"}},
   {"id":"b2","page":3,"x":0.5,"y":0.2,"w":0.3,"h":0.05,"role":"student","kind":"table_cell","questionKey":"2.11","label":"Cleaned","table":{"row":1,"col":1,"column":"Cleaned","group":"2.11#1","rowKey":"b1"}},
   {"id":"c1","page":3,"x":0.1,"y":0.5,"w":0.3,"h":0.05,"role":"student","kind":"table_cell","questionKey":"2.11","label":"Waste","table":{"row":3,"col":0,"column":"Waste","group":"2.11#2","rowKey":"c1"}},
   {"id":"c2","page":3,"x":0.5,"y":0.5,"w":0.3,"h":0.05,"role":"student","kind":"table_cell","questionKey":"2.11","label":"Method","table":{"row":3,"col":1,"column":"Method","group":"2.11#2","rowKey":"c1"}},
   {"id":"c3","page":3,"x":0.1,"y":0.6,"w":0.3,"h":0.05,"role":"student","kind":"table_cell","questionKey":"2.11","label":"Waste","table":{"row":4,"col":0,"column":"Waste","group":"2.11#2","rowKey":"c3"}},
   {"id":"c4","page":3,"x":0.5,"y":0.6,"w":0.3,"h":0.05,"role":"student","kind":"table_cell","questionKey":"2.11","label":"Method","table":{"row":4,"col":1,"column":"Method","group":"2.11#2","rowKey":"c3"}},
   {"id":"e1y","page":4,"x":0.75,"y":0.2,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Submitted written answers","option":"yes","group":"p4.ev1","checklist":"evidence"},
   {"id":"e1n","page":4,"x":0.85,"y":0.2,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Submitted written answers","option":"no","group":"p4.ev1","checklist":"evidence"},
   {"id":"p1y","page":4,"x":0.75,"y":0.4,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Plan work","option":"yes","group":"p4.pf1","checklist":"performance"},
   {"id":"p1n","page":4,"x":0.85,"y":0.4,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":null,"label":"Plan work","option":"no","group":"p4.pf1","checklist":"performance"},
   {"id":"p2y","page":4,"x":0.75,"y":0.5,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":"2.3","label":"Selection log","option":"yes","group":"p4.pf2","checklist":"performance"},
   {"id":"p2n","page":4,"x":0.85,"y":0.5,"w":0.02,"h":0.015,"role":"trainer","kind":"yes_no","questionKey":"2.3","label":"Selection log","option":"no","group":"p4.pf2","checklist":"performance"}]'::jsonb);
$$;
grant execute on function pg_temp.tpl2(text) to authenticated;
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.put('cpc', (public.asm_admin('assessment_create', jsonb_build_object('courseId', 'course-asm-test', 'unitId', 'unit-asm-1', 'code', 'ASMU1-PDF', 'title', 'Workbook-shaped')))->>'id');
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-templates', '%s/%s.pdf')$$, pg_temp.v('cpc'), repeat('b', 64)), 'REAL the workbook PDF is uploaded');
select is((public.asm_template_save(pg_temp.v('cpc')::uuid, pg_temp.tpl2(pg_temp.s('cpc') || '/' || repeat('b', 64) || '.pdf')))->>'ok', 'true', 'REAL its template is saved');
select is((public.asm_admin('version_publish', jsonb_build_object('assessmentId', pg_temp.v('cpc'))))->>'ok', 'true', 'REAL a workbook version publishes on its template');
select is(((public.asm_admin('assignment_create', jsonb_build_object('assessmentId', pg_temp.v('cpc'), 'batchIds', '["f5000000-0000-0000-0000-000000000012"]'::jsonb, 'dueAt', (now() + interval '10 days')::text, 'lateUntil', (now() + interval '20 days')::text)))->>'created')::int, 1, 'REAL assigned to G2');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select pg_temp.put('r1', (public.asm_student('assessment_open', jsonb_build_object('assignmentId', (select id from public.asm_assignments where assessment_id = pg_temp.v('cpc')::uuid))))->'attempt'->>'id');
select is((public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('r1'), 'responses', '{"pdf":{"a1":"Holds paint","t23":"Rollers for walls","b1":"Roller","b2":"Yes","c1":"Rags","c2":"Bin","c3":"","c4":""}}'::jsonb)))->>'ok', 'true', 'REAL the answers are saved');
select is((select string_agg(e->>'message', ' | ') from jsonb_array_elements((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('r1'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature":"Sue Student","agreed":true}'::jsonb)))->'errors') e),
  'Task 1 · Q3: 1 empty cell in the table.', 'REAL submit refuses a table of printed rows with one empty cell, in the browser''s words');
select is((public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('r1'), 'responses', '{"pdf":{"a1":"Holds paint","a2":"Sets nails","t23":"Rollers for walls","b1":"Roller","b2":"Yes","c1":"Rags","c2":"","c3":"","c4":""}}'::jsonb)))->>'ok', 'true', 'REAL the answers change');
select is((select string_agg(e->>'message', ' | ') from jsonb_array_elements((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('r1'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature":"Sue Student","agreed":true}'::jsonb)))->'errors') e),
  'Q11: fill in at least one complete row of the table (table 2 of 2).', 'REAL submit refuses a blank-row table whose only row is part-filled, in the browser''s words');
select is((public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('r1'), 'responses', '{"pdf":{"a1":"Holds paint","a2":"Sets nails","t23":"Rollers for walls","b1":"Roller","b2":"Yes","c1":"Rags","c2":"Bin","c3":"","c4":""}}'::jsonb)))->>'ok', 'true', 'REAL one complete row');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('r1'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature":"Sue Student","agreed":true}'::jsonb)))->>'ok', 'true', 'REAL complete: submitted');
select pg_temp.as_postgres();
select pg_temp.put('h1', (select hash from public.asm_attempt_snapshots where attempt_id = pg_temp.v('r1')::uuid));
select pg_temp.put('h1rec', (select s.answers::text || s.signatures::text || s.record::text from public.asm_attempt_snapshots s where s.attempt_id = pg_temp.v('r1')::uuid));
-- the trainer marks attempt 1 Not Yet Satisfactory, signs off and returns it
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('r1'), 'results', '[{"questionId":"1.3","outcome":"S"},{"questionId":"2.3","outcome":"NYS","feedback":"Name the rollers."},{"questionId":"2.11","outcome":"S"}]'::jsonb,
  'taskResults', '[{"taskId":"1","feedback":"Good."},{"taskId":"2","feedback":"Q3 again."}]'::jsonb, 'assessorResponses', '{"pdf":{"office":"x"},"pdfChoice":{}}'::jsonb, 'overallFeedback', 'Nearly there.')))->>'state', 'marking', 'REAL attempt 1 marked');
select is((select string_agg(task_id || ':' || outcome, ',' order by task_id) from public.asm_task_results where attempt_id = pg_temp.v('r1')::uuid), '1:S,2:NYS', 'REAL task results follow the marks');
select is((public.asm_sign(pg_temp.v('r1')::uuid, 'assessor_signoff', 'typed'))->>'kind', 'assessor_signoff', 'REAL the assessor signs off attempt 1');
select is((select string_agg(e->>'message', ' | ') from jsonb_array_elements((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('r1'), 'outcome', 'NYS', 'overallFeedback', 'Nearly there.')))->'errors') e),
  'Marking checklist, page 4: "Submitted written answers" has no Yes / No. | Marking checklist, page 4: "Plan work" has no Yes / No.', 'RELEASE waits for the Evidence row and the activity Performance row, listed (the Performance row of a question follows its mark)');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('r1'), 'assessorResponses', '{"pdf":{"office":"x"},"pdfChoice":{"p4.ev1":"yes","p4.pf1":"no"}}'::jsonb)))->>'state', 'marking', 'RELEASE the trainer ticks the checklist rows');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('r1'), 'outcome', 'NYS', 'overallFeedback', 'Nearly there.')))->>'ok', 'true', 'REAL attempt 1 returned for resubmission');
-- once released the trainer's side of attempt 1 never changes
select throws_ok(format($$select public.asm_trainer('mark_save', jsonb_build_object('id', '%s', 'results', '[{"questionId":"2.3","outcome":"S"}]'::jsonb))$$, pg_temp.v('r1')), '42501', null, 'LOCK a returned attempt is no longer open for marking');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_results set outcome = 'S' where attempt_id = '%s' and question_id = '2.3'$$, pg_temp.v('r1')), '42501', null, 'LOCK a released question mark cannot change');
select throws_ok(format($$update public.asm_task_results set feedback = 'changed' where attempt_id = '%s'$$, pg_temp.v('r1')), '42501', null, 'LOCK a released task result and its feedback cannot change');
select throws_ok(format($$update public.asm_attempts set overall_feedback = 'changed' where id = '%s'$$, pg_temp.v('r1')), '42501', null, 'LOCK the released overall feedback cannot change');
select throws_ok(format($$update public.asm_attempts set outcome = 'S' where id = '%s'$$, pg_temp.v('r1')), '42501', null, 'LOCK the released outcome cannot change');
select throws_ok(format($$update public.asm_attempts set assessor_responses = '{}' where id = '%s'$$, pg_temp.v('r1')), '42501', null, 'LOCK the trainer''s released fields cannot change');
select throws_ok(format($$update public.asm_attempt_signatures set signer_name = 'Someone else' where attempt_id = '%s' and kind = 'assessor_signoff'$$, pg_temp.v('r1')), '42501', null, 'LOCK the assessor''s sign-off cannot change');
-- attempt 2 starts from attempt 1's answers; its own snapshot; attempt 1's never changes
select pg_temp.put('r2', (select id::text from public.asm_attempts where assignment_id = (select assignment_id from public.asm_attempts where id = pg_temp.v('r1')::uuid) and attempt_no = 2));
select is((select responses->'pdf'->>'t23' from public.asm_attempts where id = pg_temp.v('r2')::uuid), 'Rollers for walls', 'SNAP attempt 2 starts from attempt 1''s answers');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select is((public.asm_student('draft_save', jsonb_build_object('attemptId', pg_temp.v('r2'), 'responses', '{"pdf":{"a1":"Holds paint","a2":"Sets nails","t23":"Lambswool rollers for walls, mohair for gloss","b1":"Roller","b2":"Yes","c1":"Rags","c2":"Bin"}}'::jsonb)))->>'ok', 'true', 'SNAP attempt 2 is changed');
select is((public.asm_student('submit', jsonb_build_object('attemptId', pg_temp.v('r2'), 'attemptOn', (now() at time zone 'Australia/Melbourne')::date, 'declaration', '{"signature":"Sue Student","agreed":true}'::jsonb)))->>'ok', 'true', 'SNAP attempt 2 submitted');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_attempt_snapshots where attempt_id in (pg_temp.v('r1')::uuid, pg_temp.v('r2')::uuid)), 2, 'SNAP each attempt has its own snapshot');
select is((select hash from public.asm_attempt_snapshots where attempt_id = pg_temp.v('r1')::uuid), pg_temp.s('h1'), 'SNAP attempt 1''s snapshot hash is unchanged after the return and the resubmission');
select is((select s.answers::text || s.signatures::text || s.record::text from public.asm_attempt_snapshots s where s.attempt_id = pg_temp.v('r1')::uuid), pg_temp.s('h1rec'), 'SNAP attempt 1''s snapshot content is unchanged');
select isnt((select hash from public.asm_attempt_snapshots where attempt_id = pg_temp.v('r2')::uuid), pg_temp.s('h1'), 'SNAP attempt 2 has its own hash');
select is((select answers->'pdf'->>'t23' || ' / ' || (record->>'attemptNo') from public.asm_attempt_snapshots where attempt_id = pg_temp.v('r2')::uuid), 'Lambswool rollers for walls, mohair for gloss / 2', 'SNAP attempt 2''s snapshot holds its own answers');
-- attempt 2: Competent, final; the final PDF records the snapshot and the marks; then nothing of attempt 2 changes
select pg_temp.as_user('a5000000-0000-0000-0000-000000000004');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('r2'), 'results', '[{"questionId":"1.3","outcome":"S"},{"questionId":"2.3","outcome":"S","feedback":"Good."}]'::jsonb,
  'taskResults', '[{"taskId":"1","feedback":"Good."},{"taskId":"2","feedback":"Done."}]'::jsonb, 'overallFeedback', 'Competent.')))->>'state', 'marking', 'REAL attempt 2 partly marked');
select is((public.asm_sign(pg_temp.v('r2')::uuid, 'assessor_signoff', 'typed'))->>'kind', 'assessor_signoff', 'REAL attempt 2 signed off');
select is((select string_agg(e->>'message', ' | ') from jsonb_array_elements((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('r2'), 'outcome', 'S', 'overallFeedback', 'Competent.')))->'errors') e),
  'Marking checklist, page 4: "Submitted written answers" has no Yes / No. | Marking checklist, page 4: "Plan work" has no Yes / No.', 'RELEASE each attempt answers its own checklist: attempt 2 starts with none (Q11, Satisfactory in attempt 1, is carried: ASM-RESUBMISSION-CARRY)');
select is((public.asm_trainer('mark_save', jsonb_build_object('id', pg_temp.v('r2'), 'results', '[{"questionId":"2.11","outcome":"S"}]'::jsonb, 'assessorResponses', '{"pdf":{},"pdfChoice":{"p4.ev1":"no","p4.pf1":"yes"}}'::jsonb)))->>'state', 'marking', 'REAL attempt 2 fully marked, its checklist answered');
select is((select outcome from public.asm_task_results where attempt_id = pg_temp.v('r2')::uuid and task_id = '2'), 'S', 'RELEASE a question marked in a later save updates its task result (the save names no task)');
select is((public.asm_trainer('mark_return', jsonb_build_object('id', pg_temp.v('r2'), 'outcome', 'S', 'overallFeedback', 'Competent.')))->>'ok', 'true', 'REAL attempt 2 released Competent (final)');
select is((public.asm_pdf_attempt(pg_temp.v('r1')::uuid))->'attempts'->0->'assessorResponses'->'pdfChoice'->>'p4.ev1', 'yes', 'HISTORY attempt 1 keeps its own checklist answers after attempt 2 is marked (its PDF is drawn from them)');
select is(jsonb_array_length((public.asm_pdf_attempt(pg_temp.v('r1')::uuid))->'attempts'), 1, 'HISTORY attempt 1''s PDF holds attempt 1 only (its own snapshot and marks)');
select is((public.asm_pdf_attempt(pg_temp.v('r2')::uuid))->'attempts'->1->'assessorResponses'->'pdfChoice'->>'p4.ev1', 'no', 'HISTORY attempt 2 has its own checklist answers');
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-output', '%s/final-%s.pdf')$$, pg_temp.v('r2'), repeat('f', 64)), 'REAL the final PDF is uploaded');
select pg_temp.put('out2', public.asm_pdf_output_record(pg_temp.v('r2')::uuid, pg_temp.s('r2') || '/final-' || repeat('f', 64) || '.pdf', repeat('f', 64))::text);
select pg_temp.as_postgres();
select is((pg_temp.s('out2')::jsonb->>'snapshot_hash') = (select hash from public.asm_attempt_snapshots where attempt_id = pg_temp.v('r2')::uuid), true, 'REAL the final PDF records attempt 2''s snapshot hash');
select is((select (o.marking->>'outcome') || ':' || jsonb_array_length(o.marking->'results') || ':' || (o.marking->'taskResults'->1->>'feedback') || ':' || (o.marking->'signoff'->>'signerName' is not null)::text
  || ':' || (o.marking_hash = encode(sha256(convert_to(o.marking::text, 'UTF8')), 'hex'))::text from public.asm_attempt_outputs o where o.attempt_id = pg_temp.v('r2')::uuid), 'S:3:Done.:true:true', 'REAL the final PDF records the marks, task results, feedback and sign-off, with their hash');
select throws_ok(format($$update public.asm_attempts set overall_feedback = 'changed' where id = '%s'$$, pg_temp.v('r2')), '42501', null, 'LOCK a final result cannot change');
select throws_ok(format($$update public.asm_results set feedback = 'changed' where attempt_id = '%s'$$, pg_temp.v('r2')), '42501', null, 'LOCK a final question comment cannot change');
select throws_ok(format($$update public.asm_attempt_outputs set marking = '{}' where attempt_id = '%s'$$, pg_temp.v('r2')), '42501', null, 'LOCK the stored final PDF record cannot change');
-- the acknowledged copy (owner 2026-11-26): stored once the student has acknowledged, beside the sign-off copy, the official record from then on
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select throws_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-output', '%s/acknowledged-%s.pdf')$$, pg_temp.v('r2'), repeat('a', 64)), '42501', null, 'ACK the student cannot store the acknowledged copy before acknowledging');
select throws_ok(format($$select public.asm_pdf_output_record('%s', '%s/acknowledged-%s.pdf', '%s', 'acknowledged')$$, pg_temp.v('r2'), pg_temp.v('r2'), repeat('a', 64), repeat('a', 64)), '22023', 'The student has not acknowledged the result yet', 'ACK no acknowledged copy before the acknowledgement');
select throws_ok(format($$select public.asm_sign('%s', 'student_acknowledgement', 'typed', null, '')$$, pg_temp.v('r2')), '22023', null, 'ACK a new acknowledgement cannot be signed (ASM-RESULT-NOTICE)');
-- an acknowledgement signed before ASM-RESULT-NOTICE (kept as recorded): its acknowledged copy is still stored and shown
select pg_temp.as_postgres();
insert into public.asm_attempt_signatures(attempt_id, kind, signer_user, signer_role, signer_name, method, statement, signed_at)
  values (pg_temp.v('r2')::uuid, 'student_acknowledgement', 'a5000000-0000-0000-0000-000000000012', 'student', 'Rae Student', 'typed', 'I declare that I have been assessed in this unit, and I have been advised of my result. I also am aware of my appeal rights.', now());
select pg_temp.as_user('a5000000-0000-0000-0000-000000000012');
select throws_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-output', '%s/final-%s.pdf')$$, pg_temp.v('r2'), repeat('b', 64)), '42501', null, 'ACK the student still cannot store a sign-off copy');
select throws_ok(format($$select public.asm_pdf_output_record('%s', '%s/final-%s.pdf', '%s', 'final')$$, pg_temp.v('r2'), pg_temp.v('r2'), repeat('b', 64), repeat('b', 64)), '42501', null, 'ACK the student cannot record a sign-off copy');
select lives_ok(format($$insert into storage.objects(bucket_id, name) values ('assessment-output', '%s/acknowledged-%s.pdf')$$, pg_temp.v('r2'), repeat('a', 64)), 'ACK the student''s browser uploads the acknowledged copy');
select is((public.asm_pdf_output_record(pg_temp.v('r2')::uuid, pg_temp.s('r2') || '/acknowledged-' || repeat('a', 64) || '.pdf', repeat('a', 64), 'acknowledged'))->>'kind', 'acknowledged', 'ACK the acknowledged copy is recorded');
select is((public.asm_pdf_output_record(pg_temp.v('r2')::uuid, pg_temp.s('r2') || '/acknowledged-' || repeat('a', 64) || '.pdf', repeat('a', 64), 'acknowledged'))->>'pdf_sha256', repeat('a', 64), 'ACK recording it again returns the first copy (it stands)');
select is((public.asm_pdf_attempt(pg_temp.v('r2')::uuid))->'attempts'->1->'output'->>'kind', 'acknowledged', 'ACK the official record is the acknowledged copy');
select is((select string_agg(o->>'kind', ',' order by o->>'kind') from jsonb_array_elements((public.asm_pdf_attempt(pg_temp.v('r2')::uuid))->'attempts'->1->'outputs') o), 'acknowledged,final', 'ACK both copies are kept and listed');
select pg_temp.as_postgres();
select is((select string_agg(o.kind || ':' || (o.snapshot_hash = s.hash)::text || ':' || (o.marking_hash = encode(sha256(convert_to(o.marking::text, 'UTF8')), 'hex'))::text
  || ':' || (o.acknowledgement_hash <> '')::text || ':' || (o.acknowledgement_hash = '' or o.acknowledgement_hash = encode(sha256(convert_to(o.acknowledgement::text, 'UTF8')), 'hex'))::text, ',' order by o.kind)
  from public.asm_attempt_outputs o join public.asm_attempt_snapshots s on s.attempt_id = o.attempt_id where o.attempt_id = pg_temp.v('r2')::uuid),
  'acknowledged:true:true:true:true,final:true:true:false:true', 'ACK each copy keeps the snapshot, marking and acknowledgement hashes it was drawn from');
select is((select (a.marking_hash = f.marking_hash)::text || ':' || (a.acknowledgement->>'signerName' is not null)::text || ':' || (a.acknowledgement->>'statement')
  from public.asm_attempt_outputs a join public.asm_attempt_outputs f on f.attempt_id = a.attempt_id and f.kind = 'final' where a.attempt_id = pg_temp.v('r2')::uuid and a.kind = 'acknowledged'),
  'true:true:I declare that I have been assessed in this unit, and I have been advised of my result. I also am aware of my appeal rights.', 'ACK the marking is the same in both copies; the acknowledged copy names who acknowledged and the statement');
select throws_ok(format($$delete from public.asm_attempt_outputs where attempt_id = '%s' and kind = 'acknowledged'$$, pg_temp.v('r2')), '42501', null, 'ACK the acknowledged copy is never removed');
-- ---------------------------------------------------------------- ASM-NOTIFY-HOLD + ASM-NOTIFY-ONCE (owner 2026-12-01)
select pg_temp.as_postgres();
update public.comms_testing_mode set hold_events = array['assessment_*'] where id;
-- ASM-RESULT-NOTICE: a result notice held for review is not evidence the student was informed until an admin releases it
update public.asm_attempts set result_notified_at = null where id = pg_temp.v('r2')::uuid;
select is(public.asm_result_notice(pg_temp.v('r2')::uuid, 'admin') is null and (select result_notified_at is null from public.asm_attempts where id = pg_temp.v('r2')::uuid), true, 'NOTICE a result notice held for review does not stamp the attempt');
select pg_temp.put('heldnotice', (select id::text from public.asm_held_notifications where attempt_id = pg_temp.v('r2')::uuid and event = 'outcome' and status = 'held' order by created_at desc limit 1));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.comms_hold_admin('release', jsonb_build_object('reason', 'NOTICE test', 'ids', jsonb_build_array('%s')))$$, pg_temp.s('heldnotice')), 'NOTICE an admin releases the held result notice');
select pg_temp.as_postgres();
select is((select result_notified_at is not null from public.asm_attempts where id = pg_temp.v('r2')::uuid), true, 'NOTICE releasing it stamps the attempt (the student is informed now)');
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'marked', 'HD marked', 'b', null, pg_temp.v('assignment'), null);
select is((select count(*)::int from public.asm_notifications where title = 'HD marked'), 0, 'HOLD a held assessment notification creates no in-app notification yet');
select is((select count(*)::int from public.notification_deliveries where subject = 'HD marked'), 0, 'HOLD ...and queues no email');
select is((select count(*)::int from public.asm_held_notifications where title = 'HD marked' and status = 'held' and email = 'asm.student1@example.test'), 1, 'HOLD ...it waits in Held for review with its address');
insert into public.notification_deliveries(recipient_email, event, template_source, subject, body) values ('hd.staff@slit.edu.au', 'ops_hd_check', 'default', 'HD normal', 'b');
select is((select state from public.notification_deliveries where subject = 'HD normal'), 'pending', 'HOLD any other email is queued as normal');
select pg_temp.put('held1', (select id::text from public.asm_held_notifications where title = 'HD marked'));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok($$select public.comms_hold_admin('get')$$, '42501', null, 'HOLD only an Admin reviews held notifications');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.comms_hold_admin('release', '{"ids": ["%s"]}')$$, pg_temp.v('held1')), '22023', null, 'HOLD Release needs a reason');
select is((public.comms_hold_admin('release', jsonb_build_object('ids', jsonb_build_array(pg_temp.v('held1')), 'reason', 'checked, send it'))->>'released')::int, 1, 'HOLD the Admin releases it');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_notifications n join public.asm_held_notifications h on h.notification_id = n.id where h.title = 'HD marked' and n.created_at >= h.decided_at - interval '1 second'), 1, 'HOLD released: the in-app notification is created at release time');
select is((select d.event from public.notification_deliveries d join public.asm_held_notifications h on h.delivery_id = d.id where h.title = 'HD marked'), 'assessment_marked', 'HOLD released: its email is queued');
select is((select status || '/' || (decided_by = 'a5000000-0000-0000-0000-000000000001')::text || '/' || reason from public.asm_held_notifications where title = 'HD marked'), 'released/true/checked, send it', 'HOLD the decision records who and why');
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'marked', 'HD discard', 'b', null, pg_temp.v('assignment'), null);
select pg_temp.put('held2', (select id::text from public.asm_held_notifications where title = 'HD discard'));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.comms_hold_admin('discard', jsonb_build_object('ids', jsonb_build_array(pg_temp.v('held2')), 'reason', 'test only'))->>'discarded')::int, 1, 'HOLD the Admin discards one');
select pg_temp.as_postgres();
select is((select count(*)::int from public.asm_notifications where title = 'HD discard') + (select count(*)::int from public.notification_deliveries where subject = 'HD discard'), 0, 'HOLD discarded: nothing is sent');
-- once per assignment and email address
update public.comms_testing_mode set hold_events = '{}' where id;
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'due_soon', 'HD due', 'b', null, pg_temp.v('assignment'), null);
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'due_soon', 'HD due', 'b', null, pg_temp.v('assignment'), null);
select is((select count(*)::int from public.asm_notifications where title = 'HD due'), 1, 'ONCE due soon goes once per assignment and address');
select public.asm_notify('a5000000-0000-0000-0000-000000000012', 'student', 'due_soon', 'HD due', 'b', 'Asm.Student1@example.test', null, pg_temp.v('assignment'), null);
select is((select count(*)::int from public.asm_notifications where title = 'HD due'), 1, 'ONCE ...also for another login or student record with the same email address');
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'overdue', 'HD over', 'b', null, pg_temp.v('assignment'), null);
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'overdue', 'HD over', 'b', null, pg_temp.v('assignment'), null);
select is((select count(*)::int from public.asm_notifications where title = 'HD over'), 1, 'ONCE overdue goes once too (separately from due soon)');
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'marked', 'HD twice', 'b', null, pg_temp.v('assignment'), null);
select public.asm_notify_student('e5000000-0000-0000-0000-000000000011', 'marked', 'HD twice', 'b', null, pg_temp.v('assignment'), null);
select is((select count(*)::int from public.asm_notifications where title = 'HD twice'), 2, 'ONCE other events are not limited');
update public.comms_testing_mode set hold_events = array['assessment_*'] where id;
select public.asm_notify('a5000000-0000-0000-0000-000000000013', 'student', 'reassigned', 'HD avail', 'b', 'hd.new.joiner@example.test', null, pg_temp.v('assignment'), null);
select public.asm_notify('a5000000-0000-0000-0000-000000000013', 'student', 'reassigned', 'HD avail', 'b', 'hd.new.joiner@example.test', null, pg_temp.v('assignment'), null);
select is((select count(*)::int from public.asm_held_notifications where title = 'HD avail'), 1, 'ONCE "Assessment available" counts once even while held');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((public.comms_hold_admin('save_events', '{"holdEvents": ["assessment_marked"], "reason": "hold marking only"}'))->>'holdEvents', '["assessment_marked"]', 'HOLD the Admin edits the held list (with a reason)');
select pg_temp.as_postgres();
select ok(public.comms_event_held('assessment_marked') and not public.comms_event_held('assessment_due_soon'), 'HOLD only the listed events are held');
select ok(exists (select 1 from public.comms_testing_mode_audit where reason = 'hold marking only' and after->'hold_events' = '["assessment_marked"]'::jsonb), 'HOLD the change is in the audit');
-- ---------------------------------------------------------------- ASM-EXTENSION-LATER / -REMIND, ASM-ADD-STUDENT, ASM-NO-ASSESSOR (owner 2026-12-01)
update public.comms_testing_mode set hold_events = '{}' where id;
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select public.asm_admin('assignment_student_set', jsonb_build_object('id', pg_temp.v('assignment'), 'studentId', 'e5000000-0000-0000-0000-000000000013',
  'dueAt', (select due_at - interval '2 days' from public.asm_assignments where id = pg_temp.v('assignment'))));
select pg_temp.as_postgres();
select is(public.asm_due_for(pg_temp.v('assignment'), 'e5000000-0000-0000-0000-000000000013'), (select due_at from public.asm_assignments where id = pg_temp.v('assignment')),
  'EXT a student date before the assignment''s due date never makes the student due earlier (the later date applies)');
select public.asm_notify_student('e5000000-0000-0000-0000-000000000013', 'due_soon', 'EXT due', 'b', null, pg_temp.v('assignment'), null);
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select public.asm_admin('assignment_student_set', jsonb_build_object('id', pg_temp.v('assignment'), 'studentId', 'e5000000-0000-0000-0000-000000000013', 'reason', 'medical certificate',
  'dueAt', (select greatest(due_at, coalesce(late_until, due_at)) + interval '10 days' from public.asm_assignments where id = pg_temp.v('assignment'))));
select pg_temp.as_postgres();
select is(public.asm_due_for(pg_temp.v('assignment'), 'e5000000-0000-0000-0000-000000000013'), (select greatest(due_at, coalesce(late_until, due_at)) + interval '10 days' from public.asm_assignments where id = pg_temp.v('assignment')),
  'EXT a later extension is the student''s due date');
select ok((select due_changed_at is not null from public.asm_assignment_students where assignment_id = pg_temp.v('assignment') and student_id = 'e5000000-0000-0000-0000-000000000013'),
  'EXT the change of date is recorded (the daily sweep counts only reminders after it)');
select public.asm_notify_student('e5000000-0000-0000-0000-000000000013', 'due_soon', 'EXT due', 'b', null, pg_temp.v('assignment'), null);
select is((select count(*)::int from public.asm_notifications where title = 'EXT due'), 2, 'EXT after an extension the student is reminded again (due soon / overdue once per new date)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_assignment_student_candidates('%s', 'sue')$$, pg_temp.v('assignment')), '42501', null, 'ADD only an Admin or RTO Manager searches students to add');
select throws_ok($$select public.asm_intake_trainer_counts(array['f5000000-0000-0000-0000-000000000011'::uuid])$$, '42501', null, 'NOASSESSOR only an Admin or RTO Manager reads the trainer counts');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select ok(public.asm_assignment_student_candidates(pg_temp.v('assignment'), 'sue') @> '[{"id": "e5000000-0000-0000-0000-000000000012"}]', 'ADD a student outside the intake is offered');
select is(jsonb_array_length(public.asm_assignment_student_candidates(pg_temp.v('assignment'), 'sam student')), 0, 'ADD a student already taking the assignment is not offered');
select ok((public.asm_intake_trainer_counts(array['f5000000-0000-0000-0000-000000000011'::uuid]) ? 'f5000000-0000-0000-0000-000000000011'), 'NOASSESSOR trainer count per intake for the Assign dialog');
select public.asm_admin('assignment_student_set', jsonb_build_object('id', pg_temp.v('assignment'), 'studentId', 'e5000000-0000-0000-0000-000000000012', 'addedManually', true));
select pg_temp.as_postgres();
select ok('e5000000-0000-0000-0000-000000000012'::uuid in (select public.asm_assignment_eligible(pg_temp.v('assignment'))), 'ADD the added student takes the assignment');
select is((select count(*)::int from public.asm_notifications where recipient_auth_user = 'a5000000-0000-0000-0000-000000000012' and assignment_id = pg_temp.v('assignment') and event = 'published'), 1, 'ADD the added student is told once');
-- ---------------------------------------------------------------- ASM-SINGLE-STUDENT + ASM-DATES-OVERRIDE (owner 2026-12-01)
select pg_temp.as_postgres();
insert into public.enrollment_students(id, agency_id, full_name, email) values ('e5000000-0000-0000-0000-000000000018', 'c5000000-0000-0000-0000-000000000001', 'Sol Single', 'asm.student8@example.test'),
 ('e5000000-0000-0000-0000-000000000019', 'c5000000-0000-0000-0000-000000000001', 'Jo Joiner', 'asm.student9@example.test');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id in ('e5000000-0000-0000-0000-000000000018', 'e5000000-0000-0000-0000-000000000019');
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('f5000000-0000-0000-0000-000000000014', 'course-asm-test', date '2026-01-05', date '2026-12-18', 'G4');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('f5000000-0000-0000-0000-000000000014', 'unit-asm-1', date '2026-01-05', date '2026-12-18');
insert into public.intake_trainers(intake_id, staff_id) values ('f5000000-0000-0000-0000-000000000014', 'b5000000-0000-0000-0000-000000000004');
select set_config('rto.carry_over_planning', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values ('f5000000-0000-0000-0000-000000000014', 'e5000000-0000-0000-0000-000000000018', '01');
select set_config('rto.carry_over_planning', '', true);
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_single_student_options('%s', 'sol')$$, pg_temp.v('assessment')), '42501', null, 'SINGLE only an Admin or RTO Manager picks a single student');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select ok(public.asm_single_student_options(pg_temp.v('assessment'), 'sol single') @> '[{"id": "e5000000-0000-0000-0000-000000000018", "intakeId": "f5000000-0000-0000-0000-000000000014", "existing": null}]', 'SINGLE a student enrolled in the course who does not take it is offered, with their intake');
select ok((public.asm_single_student_options(pg_temp.v('assessment'), 'sam student')->0->'existing') is not null, 'SINGLE a student already taking it is offered with their existing assignment');
select throws_ok(format($$select public.asm_assign_single_student('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000018", "availableFrom": "%s", "dueAt": "%s"}')$$,
  pg_temp.v('assessment'), now() + interval '1 day', now() + interval '10 days'), '23514', null, 'SINGLE a reason is required');
select throws_ok(format($$select public.asm_assign_single_student('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000011", "availableFrom": "%s", "dueAt": "%s", "reason": "x again"}')$$,
  pg_temp.v('assessment'), now() + interval '1 day', now() + interval '10 days'), '23505', null, 'SINGLE no duplicate for a student who already takes it');
select pg_temp.put('single', public.asm_assign_single_student(jsonb_build_object('assessmentId', pg_temp.v('assessment'), 'studentId', 'e5000000-0000-0000-0000-000000000018',
  'availableFrom', now() + interval '1 day', 'dueAt', date_trunc('minute', now()) + interval '10 days', 'trainerStaffId', 'b5000000-0000-0000-0000-000000000003', 'reason', 'medical: missed the class'))->>'id');
select pg_temp.as_postgres();
select is(array(select public.asm_assignment_eligible(pg_temp.v('single'))), array['e5000000-0000-0000-0000-000000000018'::uuid], 'SINGLE only that student takes it, not the rest of the intake');
select is((select late_until from public.asm_assignments where id = pg_temp.v('single')),
  (select case when pg_temp.asm_late_allowed(assessment_id) then due_at + make_interval(days => public.asm_late_days_after_batch_end()) end from public.asm_assignments where id = pg_temp.v('single')),
  'SINGLE late work until the end + the business rule''s days');
select ok((select only_student_id is not null and unit_batch_id is null and reassign_rule = 'keep' and not window_from_master from public.asm_assignments where id = pg_temp.v('single')), 'SINGLE it never follows the batch or the Master');
select ok(public.asm_trainer_on_assignment(pg_temp.v('single'), 'b5000000-0000-0000-0000-000000000003') and not public.asm_trainer_on_assignment(pg_temp.v('single'), 'b5000000-0000-0000-0000-000000000004'),
  'SINGLE the picked assessor marks it; the intake''s trainer does not');
select is((select public.asm_assignment_json(a)->'trainers'->0->>'staffId' from public.asm_assignments a where id = pg_temp.v('single')) || '/' || (select jsonb_array_length(public.asm_assignment_json(a)->'trainers') from public.asm_assignments a where id = pg_temp.v('single')),
  'b5000000-0000-0000-0000-000000000003/1', 'SINGLE its assessor list is the picked assessor only');
select is(public.asm_available_for(pg_temp.v('single'), 'e5000000-0000-0000-0000-000000000018'), (select available_from from public.asm_assignments where id = pg_temp.v('single')), 'SINGLE it opens on the chosen start');
select ok(exists (select 1 from public.asm_audit_log where action = 'assignment_single_create' and target_id = pg_temp.s('single') and detail->>'reason' = 'medical: missed the class'), 'SINGLE the override is audited with its reason');
select set_config('rto.carry_over_planning', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values ('f5000000-0000-0000-0000-000000000014', 'e5000000-0000-0000-0000-000000000019', '01');
select set_config('rto.carry_over_planning', '', true);
select ok('e5000000-0000-0000-0000-000000000019'::uuid not in (select public.asm_assignment_eligible(pg_temp.v('single'))), 'SINGLE a student joining the intake does not get it');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_assign_single_student('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000018", "availableFrom": "%s", "dueAt": "%s", "reason": "twice"}')$$,
  pg_temp.v('assessment'), now() + interval '1 day', now() + interval '10 days'), '23505', null, 'SINGLE no second one-student assignment');
-- dates override on an existing assignment (Sam)
select throws_ok(format($$select public.asm_student_dates_override('{"assignmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000011", "availableFrom": "%s", "dueAt": "%s"}')$$,
  pg_temp.v('assignment'), now() - interval '1 day', now() + interval '3 days'), '23514', null, 'OVERRIDE a reason is required');
select pg_temp.as_postgres();
update public.comms_testing_mode set hold_events = array['assessment_*'] where id;
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select public.asm_student_dates_override(jsonb_build_object('assignmentId', pg_temp.v('assignment'), 'studentId', 'e5000000-0000-0000-0000-000000000011', 'reason', 'agreed earlier finish',
  'availableFrom', (select due_at - interval '10 days' from public.asm_assignments where id = pg_temp.v('assignment')), 'dueAt', (select due_at - interval '3 days' from public.asm_assignments where id = pg_temp.v('assignment'))));
select pg_temp.as_postgres();
select is(public.asm_due_for(pg_temp.v('assignment'), 'e5000000-0000-0000-0000-000000000011'), (select due_at - interval '3 days' from public.asm_assignments where id = pg_temp.v('assignment')),
  'OVERRIDE an end earlier than the class is kept exactly');
select is(public.asm_available_for(pg_temp.v('assignment'), 'e5000000-0000-0000-0000-000000000011'), (select due_at - interval '10 days' from public.asm_assignments where id = pg_temp.v('assignment')), 'OVERRIDE the student''s own start');
select is(pg_temp.asm_late_until_for(pg_temp.v('assignment'), 'e5000000-0000-0000-0000-000000000011'),
  (select case when pg_temp.asm_late_allowed(assessment_id) then due_at - interval '3 days' + make_interval(days => public.asm_late_days_after_batch_end()) end from public.asm_assignments where id = pg_temp.v('assignment')),
  'OVERRIDE late work until the student''s end + the rule''s days');
select ok(exists (select 1 from public.asm_held_notifications where event = 'extended' and email = 'asm.student1@example.test' and title like 'Your dates changed%'), 'OVERRIDE the student is told (held for review)');
select ok(exists (select 1 from public.asm_audit_log where action = 'student_dates_override' and detail->>'reason' = 'agreed earlier finish' and detail ? 'old'), 'OVERRIDE audited with the old and new dates');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select public.asm_admin('assignment_student_set', jsonb_build_object('id', pg_temp.v('assignment'), 'studentId', 'e5000000-0000-0000-0000-000000000011', 'reason', 'extension after override',
  'dueAt', (select due_at + interval '30 days' from public.asm_assignments where id = pg_temp.v('assignment'))));
select pg_temp.as_postgres();
select ok(public.asm_due_for(pg_temp.v('assignment'), 'e5000000-0000-0000-0000-000000000011') = (select due_at + interval '30 days' from public.asm_assignments where id = pg_temp.v('assignment'))
  and (select dates_override from public.asm_assignment_students where assignment_id = pg_temp.v('assignment') and student_id = 'e5000000-0000-0000-0000-000000000011'),
  'OVERRIDE an extension after it is the new end; the override stays');
update public.comms_testing_mode set hold_events = '{}' where id;
-- ---------------------------------------------------------------- ASM-OFFICE-USE (owner 2026-12-01, decisions D-H)
select pg_temp.as_postgres();
set constraints all immediate;
select pg_temp.put('ou', (select u.id::text from public.asm_office_use u where u.status = 'awaiting'
   and exists (select 1 from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id where t.student_id = u.student_id and a.assessment_id = u.assessment_id and t.marked_on is not null)
 order by u.created_at limit 1));
select ok(pg_temp.s('ou') is not null, 'OFFICE a trainer''s final result waits for office use');
select ok(not exists (select 1 from public.asm_office_use u join public.lms_unit_students l on l.student_id = u.student_id and l.unit_id = u.unit_id
  where u.id = pg_temp.v('ou') and l.outcome_code in ('20', '30')), 'OFFICE nothing final is reported before office use (no 20 / 30)');
select pg_temp.put('ou_att', (select t.id::text from public.asm_office_use u join public.asm_assignments a on a.assessment_id = u.assessment_id
  join public.asm_attempts t on t.assignment_id = a.id and t.student_id = u.student_id where u.id = pg_temp.v('ou') and t.marked_on is not null and t.state <> 'void' order by t.attempt_no limit 1));
select ok(pg_temp.asm_office_pending(pg_temp.v('ou_att')), 'OFFICE the student''s attempt is "being finalised" until office use');
select ok(not exists (select 1 from public.asm_office_use u cross join lateral public.rto_unit_outcome(u.student_id, u.unit_id) r where u.id = pg_temp.v('ou') and r.outcome = u.outcome), 'OFFICE prerequisites, completion and the Units tab do not count the result yet');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok($$select public.asm_office_use_queue('{}')$$, '42501', null, 'OFFICE only an Admin or RTO Manager sees the queue');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "2026-12-01", "signature": "data:image/png;base64,%s"}')$$, pg_temp.v('ou'), repeat('A', 300)), '42501', null, 'OFFICE only an Admin or RTO Manager confirms');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select ok(public.asm_office_use_queue('{}')->'rows' @> jsonb_build_array(jsonb_build_object('id', pg_temp.s('ou'))), 'OFFICE the queue lists the waiting result');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "", "officeDate": "2026-12-01", "signature": "data:image/png;base64,%s"}')$$, pg_temp.v('ou'), repeat('A', 300)), '23514', null, 'OFFICE initials are required');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "2026-12-01", "signature": ""}')$$, pg_temp.v('ou')), '23514', null, 'OFFICE a signature is required');
-- ASM-OFFICE-IN-PERSON (owner 2026-12-02): the in-person confirmation is required, its date is server-checked; ASM-ATTEMPT-DATE-RULES (2026-12-03): office use edits dates again, each with a reason
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "%s", "signature": "data:image/png;base64,%s"}')$$, pg_temp.v('ou'), (now() at time zone 'Australia/Melbourne')::date, repeat('A', 300)), '23514', 'Confirm that the student was shown their result and advised of their appeal rights in person.', 'OFFICE the in-person confirmation is required');
select throws_like(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "%s", "inPersonConfirmed": true, "signature": "data:image/png;base64,%s", "dates": [{"attemptId": "%s", "attemptOn": "%s"}]}')$$,
  pg_temp.v('ou'), (now() at time zone 'Australia/Melbourne')::date, repeat('A', 300), pg_temp.v('ou_att'), (select public.asm_attempt_day(attempt_on, submitted_at) - 1 from public.asm_attempts where id = pg_temp.v('ou_att'))), '%Say why attempt%', 'DATE-RULES a date edit at office use needs its reason');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "%s", "inPersonConfirmed": true, "signature": "data:image/png;base64,%s"}')$$, pg_temp.v('ou'), (now() at time zone 'Australia/Melbourne')::date + 1, repeat('A', 300)), '23514', 'The office-use date cannot be after today.', 'OFFICE the office-use date is not after today (Melbourne)');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "%s", "inPersonConfirmed": true, "signature": "data:image/png;base64,%s"}')$$, pg_temp.v('ou'), (select max(marked_on) - 1 from public.asm_attempts where id = pg_temp.v('ou_att')), repeat('A', 300)), '23514', null, 'OFFICE the office-use date is not before the final marking date');
-- UNIT-COMPLETION-EXCEPTIONS (20261202240000): this student's unit has no unit row (no batch): office use asks for the unit start date and location
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "%s", "inPersonConfirmed": true, "signature": "data:image/png;base64,%s"}')$$, pg_temp.v('ou'), (now() at time zone 'Australia/Melbourne')::date, repeat('A', 300)),
  '23514', 'Enter the unit start date: this unit has no class dates.', 'EXCEPTION a unit without dates needs the start date at office use');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "%s", "inPersonConfirmed": true, "signature": "data:image/png;base64,%s", "activity": {"startDate": "%s"}}')$$, pg_temp.v('ou'), (now() at time zone 'Australia/Melbourne')::date, repeat('A', 300),
  (select (pg_temp.unit_needs(pg_temp.v('ou'))->>'firstAttemptDate')::date)::text), '23514', 'Choose the delivery location: this unit has none.', 'EXCEPTION ...and the delivery location');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "%s", "inPersonConfirmed": true, "signature": "data:image/png;base64,%s", "activity": {"startDate": "%s", "locationId": "%s"}}')$$, pg_temp.v('ou'), (now() at time zone 'Australia/Melbourne')::date, repeat('A', 300),
  (select (pg_temp.unit_needs(pg_temp.v('ou'))->>'firstAttemptDate')::date + 1)::text, pg_temp.unit_needs(pg_temp.v('ou'))->>'suggestedLocationId'),
  '23514', null, 'EXCEPTION a unit start after the first attempt date is refused');
select pg_temp.as_postgres();
select ok((select status from public.asm_office_use where id = pg_temp.v('ou')) = 'awaiting', 'OFFICE ...and nothing was saved');
-- the unit's AVETMISS details for its unit row; a deferral that covers the final marking date
update public.cms_course_units set field_of_education_code = '040301', vet_flag = true where id = 'unit-asm-1';
insert into public.enrolment_pauses(enrolment_id, kind, start_date, reason)
 select (pg_temp.unit_needs(pg_temp.v('ou'))->>'enrolmentId')::uuid, 'deferral', (pg_temp.unit_needs(pg_temp.v('ou'))->>'finalMarkingDate')::date - 30, 'test deferral';
select is(pg_temp.unit_needs(pg_temp.v('ou'))->'kinds', '["finished_while_deferred", "finished_with_missing_dates"]'::jsonb, 'EXCEPTION office use knows the unit is finished while deferred and with missing dates');
select pg_temp.put('ou_final', (select t.id::text from public.asm_office_use u join public.asm_assignments a on a.assessment_id = u.assessment_id join public.asm_attempts t on t.assignment_id = a.id and t.student_id = u.student_id where u.id = pg_temp.v('ou') and t.state = 'final' order by t.attempt_no desc limit 1));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_pdf_output_record('%s', '%s/office_use-%s.pdf', '%s', 'office_use')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('b', 64), repeat('b', 64)), '42501', null, 'PDF no office-use copy before office use is done');
select ok(public.asm_pdf_attempt(pg_temp.v('ou_final'))->'officeUse' = 'null'::jsonb, 'PDF the workbook carries no office-use page before office use');
select pg_temp.as_postgres();
-- BATCH-STAFF-SCOPE (owner 2026-12-11): the result's unit row falls back to the intake's default batch; office use is never refused for a batch
-- without its trainer and room (that rule is for placing students: Regular CoE / VoE batches and batches waiting for their first student)
select pg_temp.put('ou_batch', (select public.intake_default_batch(coalesce(u.intake_id, e.intake_id))::text from public.asm_office_use u join public.intake_enrolments e on e.student_id = u.student_id where u.id = pg_temp.v('ou') limit 1));
select pg_temp.put('ou_cal', (select coalesce(calendar, '') from public.intake_batches where id = pg_temp.v('ou_batch')));
select ok(pg_temp.batch_staff_ready(pg_temp.v('ou_batch')), 'STAFF a Regular batch without a CoE / VoE calendar takes students without its own trainer and room');
select ok(pg_temp.batch_staff_ready(gen_random_uuid()), 'STAFF no batch is never refused');
update public.intake_batches set waiting_students = true where id = pg_temp.v('ou_batch');
select ok(not pg_temp.batch_staff_ready(pg_temp.v('ou_batch')), 'STAFF a batch waiting for its first student needs its trainer and room (CHANGE-TO-WAITING-BATCH)');
update public.intake_batches set waiting_students = false, calendar = 'coe' where id = pg_temp.v('ou_batch');
select ok(not pg_temp.batch_staff_ready(pg_temp.v('ou_batch')), 'STAFF a Regular CoE batch needs its trainer and room (BATCH-NEEDS-STAFF)');
select pg_temp.put('ou_mark', (select marked_on::text from public.asm_attempts where id = pg_temp.v('ou_att')));
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select pg_temp.put('ou_start', pg_temp.unit_needs(pg_temp.v('ou'))->>'firstAttemptDate');
select pg_temp.put('ou_day', (select (public.asm_attempt_day(attempt_on, submitted_at) - 1)::text from public.asm_attempts where id = pg_temp.v('ou_att')));
select pg_temp.put('ou_start', least(pg_temp.s('ou_start')::date, pg_temp.s('ou_day')::date)::text); -- the unit start is not after the edited first attempt date
select pg_temp.put('ou_res', public.asm_office_use_confirm(jsonb_build_object('officeUseId', pg_temp.v('ou'), 'initials', 'ab', 'officeDate', (now() at time zone 'Australia/Melbourne')::date, 'inPersonConfirmed', true, 'signature', 'data:image/png;base64,' || repeat('A', 300),
  'dates', jsonb_build_array(jsonb_build_object('attemptId', pg_temp.v('ou_att'), 'attemptOn', pg_temp.s('ou_day'), 'markedOn', pg_temp.s('ou_mark'), 'reason', 'paper copy dated a day earlier')),
  'activity', jsonb_build_object('startDate', pg_temp.s('ou_start'), 'locationId', pg_temp.unit_needs(pg_temp.v('ou'))->>'suggestedLocationId'), 'note', 'no batch for this unit'))::text);
select pg_temp.as_postgres();
select is((select (x.batch_id = pg_temp.v('ou_batch'))::text || ':' || pg_temp.batch_staff_ready(x.batch_id)::text from public.lms_unit_students x join public.asm_office_use u on u.student_id = x.student_id join public.asm_assessments a on a.id = u.assessment_id and a.unit_id = x.unit_id where u.id = pg_temp.v('ou')),
  'true:false', 'STAFF office use records the unit in a Regular CoE batch without its trainer and room (a result, not a placement)');
update public.intake_batches set calendar = nullif(pg_temp.s('ou_cal'), '') where id = pg_temp.v('ou_batch');
select is((select status || '/' || initials || '/' || office_date::text from public.asm_office_use where id = pg_temp.v('ou')), 'done/AB/' || (now() at time zone 'Australia/Melbourne')::date::text, 'OFFICE done: initials (upper case) and the office-use date are recorded');
select is((select in_person_confirmed::text || '/' || in_person_confirmed_by::text || '/' || (in_person_confirmed_at is not null)::text || '/' || in_person_statement from public.asm_office_use where id = pg_temp.v('ou')),
  'true/a5000000-0000-0000-0000-000000000001/true/I confirm the student was shown their result and advised of their appeal rights in person.', 'OFFICE the in-person confirmation is stored with who and when');
select ok(exists (select 1 from public.asm_audit_log where action = 'office_use_confirm' and target_id = pg_temp.s('ou') and (detail->>'inPersonConfirmed')::boolean), 'OFFICE the in-person confirmation is in the audit log');
select ok(exists (select 1 from public.asm_office_use_changes c where c.attempt_id = pg_temp.v('ou_att') and c.kind = 'office_use' and c.field = 'attempt_on' and c.new_value = pg_temp.s('ou_day')::date and c.new_value = c.old_value - 1 and c.reason = 'paper copy dated a day earlier'), 'DATE-RULES the office-use date edit is logged old -> new with its reason');
select ok(not exists (select 1 from public.asm_office_use_changes c where c.attempt_id = pg_temp.v('ou_att') and c.kind = 'office_use' and c.field = 'marked_on'), 'DATE-RULES an unchanged marking date is not logged');
select is((select jsonb_array_length(detail->'dates') from public.asm_audit_log where action = 'office_use_confirm' and target_id = pg_temp.s('ou')), 1, 'DATE-RULES the audit log carries the edit');
select is((select attempt_on from public.asm_attempts where id = pg_temp.v('ou_att')), pg_temp.s('ou_day')::date, 'DATE-RULES the attempt carries the edited date');
select ok(pg_temp.s('ou_res')::jsonb->>'avetmiss' in ('20', '30', 'no_unit_enrolment', 'ambiguous_unit_enrolment'), 'OFFICE after office use the final outcome is applied (or parked without a unit enrolment)');
select ok(not exists (select 1 from public.asm_office_use u join public.lms_unit_students l on l.student_id = u.student_id and l.unit_id = u.unit_id
  where u.id = pg_temp.v('ou') and l.outcome_code in ('20', '30') and l.actual_end_date <> (select max(t.marked_on) from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id where t.student_id = u.student_id and a.assessment_id = u.assessment_id and t.state <> 'void')), 'OFFICE the AVETMISS end date is the final marking date');
select ok(not pg_temp.asm_office_pending(pg_temp.v('ou_att')), 'OFFICE the student sees the result once office use is done');
select ok(exists (select 1 from public.asm_office_use u join public.lms_unit_students l on l.student_id = u.student_id and l.unit_id = u.unit_id
  where u.id = pg_temp.v('ou') and l.outcome_code in ('20', '30') and l.actual_start_date = pg_temp.s('ou_start')::date and l.location_id is not null and l.actual_end_date >= l.actual_start_date),
  'EXCEPTION the unit row was made at office use: outcome, the start date entered, the location, the end date (final marking date)');
select ok(exists (select 1 from public.unit_completion_exceptions k where k.office_use_id = pg_temp.v('ou') and k.kinds = array['finished_while_deferred', 'finished_with_missing_dates']
  and k.missing @> array['unit_row'] and k.confirmed_by = 'a5000000-0000-0000-0000-000000000001' and k.start_date = pg_temp.s('ou_start')::date and k.avetmiss_result in ('20', '30') and k.note = 'no batch for this unit'),
  'EXCEPTION recorded: both kinds, what was missing, who, the dates, the AVETMISS result, the note');
select ok(exists (select 1 from public.asm_audit_log where action = 'unit_completion_exception' and target_id = pg_temp.s('ou')), 'EXCEPTION audited');
select ok(exists (select 1 from public.student_units su join public.intake_enrolments e on e.id = su.enrolment_id where e.student_id = 'e5000000-0000-0000-0000-000000000011' and su.unit_id = 'unit-asm-1' and su.internal_status in ('completed', 'not_yet_competent')),
  'EXCEPTION the unit is Finished (so the return-from-deferral plan skips it)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select ok(public.asm_office_use_for_enrolment((select e.id from public.intake_enrolments e where e.student_id = 'e5000000-0000-0000-0000-000000000011' and e.course_id = 'course-asm-test' limit 1))->'unit-asm-1'->'exception'->'kinds' ? 'finished_while_deferred',
  'EXCEPTION the Units tab gets the exception (badge)');
select ok(exists (select 1 from jsonb_array_elements(public.avetmiss_units_report('{"exceptionsOnly": true}')->'rows') x where x->>'unitId' = 'unit-asm-1' and x->>'studentId' = 'e5000000-0000-0000-0000-000000000011' and x->'kinds' ? 'finished_with_missing_dates'),
  'REPORT the AVETMISS units report lists the exception');
select ok(exists (select 1 from jsonb_array_elements(public.avetmiss_units_report('{"courseId": "course-asm-test"}')->'rows') x where x->>'unitId' = 'unit-asm-2' and x->'problems' ? 'No unit row (NAT00120): the unit is not reported')
  or not exists (select 1 from public.student_units su where su.unit_id = 'unit-asm-2'),
  'REPORT a unit with no unit row is flagged');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok($$select public.avetmiss_units_report('{}')$$, '42501', null, 'REPORT only an Admin or RTO Manager');
select pg_temp.as_postgres();
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is(public.asm_pdf_attempt(pg_temp.v('ou_final'))->'officeUse'->>'initials', 'AB', 'PDF after office use the workbook carries the office-use page data (initials, name, date, signature, final dates)');
select throws_ok(format($$select public.asm_pdf_output_record('%s', '%s/office_use-%s.pdf', '%s', 'office_use')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('b', 64), repeat('b', 64)), 'P0002', null, 'PDF an Admin may store the office-use copy (here: refused only because no file was uploaded)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_pdf_output_record('%s', '%s/office_use-%s.pdf', '%s', 'office_use')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('b', 64), repeat('b', 64)), '42501', null, 'PDF only an Admin stores the office-use copy');
-- OFFICE-USE-IN-BOX (owner 2026-12-02): office use goes into the workbook's own box (placed fields, confirmed by an Admin); stored copies are never overwritten
select pg_temp.as_postgres();
select pg_temp.put('ou_ver', (select t.version_id::text from public.asm_attempts t where t.id = pg_temp.v('ou_final')));
select pg_temp.put('ou_fields', '[{"id":"o1","key":"initial_tick","page":1,"x":0.5,"y":0.9,"w":0.014,"h":0.01},{"id":"o2","key":"initials","page":1,"x":0.52,"y":0.9,"w":0.04,"h":0.012},{"id":"o3","key":"updated_tick","page":1,"x":0.57,"y":0.9,"w":0.014,"h":0.01},{"id":"o4","key":"date","page":1,"x":0.59,"y":0.9,"w":0.09,"h":0.012}]');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_office_layout_save('%s', '%s', true, true, 'auto')$$, pg_temp.v('ou_ver'), pg_temp.s('ou_fields')), '42501', null, 'OFFICE-BOX only an Admin places the office-use fields');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_office_layout_save('%s', '[{"key":"signature","page":1,"x":0.1,"y":0.1,"w":0.1,"h":0.1}]', true)$$, pg_temp.v('ou_ver')), '22023', 'Unknown office-use field.', 'OFFICE-BOX only Initial / Updated ticks, initials and the date are placed');
select throws_ok(format($$select public.asm_office_layout_save('%s', '[{"key":"date","page":1,"x":1.4,"y":0.1,"w":0.1,"h":0.1}]', true)$$, pg_temp.v('ou_ver')), '22023', 'An office-use field is off the page.', 'OFFICE-BOX a field must sit on the page');
select is(public.asm_office_layout_save(pg_temp.v('ou_ver'), pg_temp.s('ou_fields')::jsonb, true, false, 'auto')->>'confirmedAt', null, 'OFFICE-BOX auto-placed fields wait for the Admin to confirm');
select isnt(public.asm_office_layout_save(pg_temp.v('ou_ver'), pg_temp.s('ou_fields')::jsonb, true, true, 'admin')->>'confirmedAt', null, 'OFFICE-BOX the Admin confirms the placement');
select is(jsonb_array_length(public.asm_pdf_attempt(pg_temp.v('ou_final'))->'officeLayout'->'fields'), 4, 'OFFICE-BOX the attempt bundle carries the placed fields (stamped into the box, not on an extra page)');
select ok(pg_get_functiondef('public.asm_pdf_attempt(uuid)'::regprocedure) ~ 'from public.asm_office_layouts l where l.version_id = v.id' and position('asm_office_layout(v.id)' in pg_get_functiondef('public.asm_pdf_attempt(uuid)'::regprocedure)) = 0, 'OFFICE-BOX the placement travels with the bundle for whoever may read it (the student too), not only staff');
select pg_temp.as_postgres();
select ok(exists (select 1 from public.asm_audit_log where action = 'office_layout_confirm' and target_id = pg_temp.s('ou_ver')), 'OFFICE-BOX confirming the placement is audited');
-- a stored office-use copy, then a new one: a new file and a logged revision; the first stays
insert into storage.objects(bucket_id, name) values ('assessment-output', pg_temp.s('ou_final') || '/office_use-' || repeat('e', 64) || '.pdf'), ('assessment-output', pg_temp.s('ou_final') || '/office_use-' || repeat('9', 64) || '.pdf');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_pdf_output_reissue('%s', '%s/office_use-%s.pdf', '%s', 'boxes placed')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('9', 64), repeat('9', 64)), '22023', 'Store the first office-use copy first.', 'OFFICE-BOX a new copy follows a stored one');
select is(public.asm_pdf_output_record(pg_temp.v('ou_final')::uuid, pg_temp.s('ou_final') || '/office_use-' || repeat('e', 64) || '.pdf', repeat('e', 64), 'office_use')->>'pdf_sha256', repeat('e', 64), 'OFFICE-BOX the first office-use copy is stored');
select throws_ok(format($$select public.asm_pdf_output_reissue('%s', '%s/office_use-%s.pdf', '%s', '')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('9', 64), repeat('9', 64)), '23514', null, 'OFFICE-BOX a new copy needs a reason');
select throws_ok(format($$select public.asm_pdf_output_reissue('%s', '%s/office_use-x.pdf', '%s', 'boxes placed')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('9', 64)), '22023', null, 'OFFICE-BOX the new file is named by its SHA-256');
select throws_ok(format($$select public.asm_pdf_output_reissue('%s', '%s/office_use-%s.pdf', '%s', 'boxes placed')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('8', 64), repeat('8', 64)), 'P0002', null, 'OFFICE-BOX the new file is uploaded first');
select is(public.asm_pdf_output_reissue(pg_temp.v('ou_final')::uuid, pg_temp.s('ou_final') || '/office_use-' || repeat('9', 64) || '.pdf', repeat('9', 64), 'boxes placed')->>'revision', '2', 'OFFICE-BOX the new copy is revision 2');
select throws_ok(format($$select public.asm_pdf_output_reissue('%s', '%s/office_use-%s.pdf', '%s', 'again')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('9', 64), repeat('9', 64)), '23505', null, 'OFFICE-BOX the same copy is not recorded twice');
select is((select left(a->'output'->>'pdfSha256', 1) || ' / ' || (select string_agg((o->>'revision') || ':' || left(o->>'pdfSha256', 1), ',' order by (o->>'revision')::int) from jsonb_array_elements(a->'outputs') o where o->>'kind' = 'office_use')
    from jsonb_array_elements(public.asm_pdf_attempt(pg_temp.v('ou_final'))->'attempts') a where a->>'id' = pg_temp.s('ou_final')),
  '9 / 1:e,2:9', 'OFFICE-BOX the newest office-use copy is the official one and the first is kept');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select throws_ok(format($$select public.asm_pdf_output_reissue('%s', '%s/office_use-%s.pdf', '%s', 'boxes placed')$$, pg_temp.v('ou_final'), pg_temp.v('ou_final'), repeat('7', 64), repeat('7', 64)), '42501', null, 'OFFICE-BOX only an Admin makes a new office-use copy');
select pg_temp.as_postgres();
select throws_ok(format($$update public.asm_attempt_output_reissues set reason = 'x' where attempt_id = '%s'$$, pg_temp.v('ou_final')), null, null, 'OFFICE-BOX a stored new copy cannot be changed');
select throws_ok(format($$delete from public.asm_attempt_output_reissues where attempt_id = '%s'$$, pg_temp.v('ou_final')), null, null, 'OFFICE-BOX a stored new copy cannot be deleted');
select ok(exists (select 1 from public.asm_audit_log where action = 'office_use_pdf_reissue' and target_id = pg_temp.s('ou_final') and detail->>'replacesSha256' = repeat('e', 64)), 'OFFICE-BOX the new copy is audited with the copy it follows');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000011');
select pg_temp.as_postgres();
select ok(exists (select 1 from public.asm_office_use u cross join lateral public.rto_unit_outcome(u.student_id, u.unit_id) r where u.id = pg_temp.v('ou') and r.outcome = u.outcome), 'OFFICE after office use the result counts for prerequisites and completion');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_office_use_confirm('{"officeUseId": "%s", "initials": "AB", "officeDate": "2026-12-01", "signature": "data:image/png;base64,%s"}')$$, pg_temp.v('ou'), repeat('A', 300)), '22023', null, 'OFFICE office use is done once');
select throws_ok(format($$select public.asm_attempt_dates_correct('{"attemptId": "%s", "markedOn": "%s"}')$$, pg_temp.v('ou_att'), pg_temp.s('ou_mark')), '23514', null, 'OFFICE a later correction needs a reason');
select public.asm_attempt_dates_correct(jsonb_build_object('attemptId', pg_temp.v('ou_att'), 'attemptOn', (pg_temp.s('ou_mark')::date - 2)::text, 'reason', 'typed the wrong day'));
select pg_temp.as_postgres();
select ok(exists (select 1 from public.asm_office_use_changes c where c.attempt_id = pg_temp.v('ou_att') and c.kind = 'correction' and c.reason = 'typed the wrong day'), 'OFFICE a correction is audited with its reason');
update public.asm_office_use_changes set changed_at = clock_timestamp() + interval '1 second' where attempt_id = pg_temp.v('ou_att') and kind = 'correction'; -- the suite runs in one transaction: the correction comes after the stored copies
select is(public.asm_office_use_pdf(pg_temp.v('ou_final'))->'copyDue'->>'reason', 'typed the wrong day', 'DATE-RULES a correction after the stored office-use copy makes a new copy due (with its reason)');
-- VIEW-AS-GUARD: a session that began right after an admin's switch is Switch view
insert into public.admin_view_events(admin_auth_user, admin_name, kind, target_auth_user, target_name, target_type)
values ('a5000000-0000-0000-0000-000000000001', 'Asm Admin', 'student', 'a5000000-0000-0000-0000-000000000011', 'Sam Student', 'student');
insert into auth.sessions(id, user_id, created_at, updated_at) values ('5e550000-0000-4000-8000-000000000001', 'a5000000-0000-0000-0000-000000000011', now(), now()),
  ('5e550000-0000-4000-8000-000000000002', 'a5000000-0000-0000-0000-000000000011', now() - interval '1 hour', now());
select set_config('request.jwt.claim.sub', 'a5000000-0000-0000-0000-000000000011', true);
select set_config('request.jwt.claims', '{"sub": "a5000000-0000-0000-0000-000000000011", "role": "authenticated", "session_id": "5e550000-0000-4000-8000-000000000002"}', true);
select ok(public.admin_view_current() is null, 'VIEW the person''s own session is not Switch view');
select set_config('request.jwt.claims', '{"sub": "a5000000-0000-0000-0000-000000000011", "role": "authenticated", "session_id": "5e550000-0000-4000-8000-000000000001"}', true);
select is(public.admin_view_current()->>'adminName', 'Asm Admin', 'VIEW the session the admin''s switch opened is Switch view, naming the admin');
select throws_ok($$insert into public.asm_unit_outcomes(student_id, unit_id, outcome, signed_by, signed_role, signed_name) values ('e5000000-0000-0000-0000-000000000011', 'unit-asm-1', 'C', 'a5000000-0000-0000-0000-000000000011', 'trainer', 'Sam')$$,
  '42501', null, 'VIEW a unit result is refused in Switch view');
select throws_ok(format($$insert into public.asm_pdf_signatures(attempt_id, slot, signer_user, signer_name, method, signature_png) values ('%s', 'decl:9', 'a5000000-0000-0000-0000-000000000011', 'Sam', 'drawn', 'x')$$, pg_temp.v('ou_att')),
  '42501', null, 'VIEW signing is refused in Switch view');
select throws_ok(format($$update public.asm_office_use set note = 'x' where id = '%s'$$, pg_temp.v('ou')), '42501', null, 'VIEW office use is refused in Switch view');
update public.asm_assignments set notes = 'written in switch view' where id = pg_temp.v('assignment');
select is((select admin_name || '/' || table_name || '/' || op from public.admin_view_writes where row_id = pg_temp.s('assignment') order by id desc limit 1), 'Asm Admin/public.asm_assignments/UPDATE',
  'VIEW any write in Switch view records the real admin');
select set_config('request.jwt.claims', '', true);
-- ASM-ACK-CATCH-UP: results released before the result notice: listed with what happens to each; sent only on request, by the release
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok($$select public.asm_result_notice_catch_up(false)$$, '42501', null, 'CATCH-UP not callable from the app');
select pg_temp.as_postgres();
select pg_temp.put('cu_before', (select count(*)::text from public.asm_attempts where result_notified_at is not null));
select ok(jsonb_typeof(public.asm_result_notice_catch_up(false)) = 'array', 'CATCH-UP the dry run lists the waiting results');
select is((select count(*)::text from public.asm_attempts where result_notified_at is not null), pg_temp.s('cu_before'), 'CATCH-UP the dry run sends nothing');
select ok(not exists (select 1 from jsonb_array_elements(public.asm_result_notice_catch_up(false)) e where e->>'action' not in ('notice_now', 'notice_after_office_use', 'superseded')
  or (e->>'action' = 'superseded' and not exists (select 1 from public.asm_attempts l join public.asm_attempts t on t.id = (e->>'attemptId')::uuid where l.assignment_id = t.assignment_id and l.student_id = t.student_id and l.attempt_no > t.attempt_no and l.submitted_at is not null))
  or (e->>'action' = 'notice_after_office_use' and not pg_temp.asm_office_pending((e->>'attemptId')::uuid))), 'CATCH-UP each waiting result moves on: notice now, after office use, or superseded by a later attempt');
-- ASM-QUAL-ASSIGN (owner, client decision 2026-12-02): assessments reach students from their Qualification, on their own unit dates
select pg_temp.as_postgres();
select set_config('asm.qual_sync', 'on', true);
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e5000000-0000-0000-0000-000000000020', 'c5000000-0000-0000-0000-000000000001', 'Quinn Qual', 'asm.student20@example.test'),
 ('e5000000-0000-0000-0000-000000000021', 'c5000000-0000-0000-0000-000000000001', 'Wren Wait', 'asm.student21@example.test');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id in ('e5000000-0000-0000-0000-000000000020', 'e5000000-0000-0000-0000-000000000021');
select set_config('rto.carry_over_planning', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values ('f5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000020', '01');
select set_config('rto.carry_over_planning', '', true);
select ok(not exists (select 1 from public.asm_assignments where assessment_id = pg_temp.v('assessment') and only_student_id = 'e5000000-0000-0000-0000-000000000020' and from_qualification and status <> 'cancelled')
  and exists (select 1 from public.asm_assignments a where a.assessment_id = pg_temp.v('assessment') and a.only_student_id is null and not a.from_qualification and a.status <> 'cancelled' and 'e5000000-0000-0000-0000-000000000020'::uuid in (select public.asm_assignment_eligible(a.id))),
  'QUAL a student still served by a batch-era assignment gets no second row until the conversion');
-- as the conversion does: the batch-era rows end, every published assessment syncs
update public.asm_assignments set status = 'cancelled', converted_at = now() where assessment_id = pg_temp.v('assessment') and not from_qualification and status <> 'cancelled';
select public.asm_qual_sync(pg_temp.v('assessment'), null);
select pg_temp.put('qa', (select id::text from public.asm_assignments where assessment_id = pg_temp.v('assessment') and only_student_id = 'e5000000-0000-0000-0000-000000000020' and from_qualification and status <> 'cancelled'));
select ok(pg_temp.s('qa') is not null, 'QUAL a new Qualification that includes the unit gets the published assessment automatically (its own row)');
select is((select dates_source || '|' || to_char(available_from at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') || '|' || to_char(due_at at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') from public.asm_assignments where id = pg_temp.v('qa')),
  'master|2026-01-05 00:00|2026-12-18 23:59', 'QUAL without own unit dates: the master calendar dates (opens at the unit start, due at the unit end, Melbourne)');
update public.intake_units set end_date = date '2026-11-30' where intake_id = 'f5000000-0000-0000-0000-000000000011' and unit_id = 'unit-asm-1';
select is((select to_char(due_at at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') from public.asm_assignments where id = pg_temp.v('qa')), '2026-12-18 23:59', 'QUAL ASM-DUE-DEFAULT-ONLY (owner 2026-12-17): an opened assessment keeps its due date when the calendar moves (the unit end was only the default)');
update public.asm_assessments set settings_override = coalesce(settings_override, '{}'::jsonb) || '{"late_grace_days": 3}'::jsonb where id = pg_temp.v('assessment');
select is((select to_char(late_until at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') from public.asm_assignments where id = pg_temp.v('qa')), '2026-12-21 23:59', 'QUAL late until = due + the grace days in Settings');
-- ASM-DUE-DEFAULT-ONLY: an assessment that has not opened yet (nothing started) still takes the unit's moved dates (they are still its default)
update public.asm_assignments set available_from = now() + interval '5 days', due_at = now() + interval '10 days', late_until = now() + interval '10 days' where id = pg_temp.v('qa');
update public.intake_units set start_date = current_date + 40, end_date = current_date + 60 where intake_id = 'f5000000-0000-0000-0000-000000000011' and unit_id = 'unit-asm-1';
select is((select to_char(available_from at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') || '|' || to_char(due_at at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') from public.asm_assignments where id = pg_temp.v('qa')),
  to_char(current_date + 40, 'YYYY-MM-DD') || ' 00:00|' || to_char(current_date + 60, 'YYYY-MM-DD') || ' 23:59', 'QUAL ASM-DUE-DEFAULT-ONLY a not-yet-open assessment still follows the unit''s moved dates (its default)');
update public.intake_units set start_date = date '2026-01-05', end_date = date '2026-11-30' where intake_id = 'f5000000-0000-0000-0000-000000000011' and unit_id = 'unit-asm-1';
update public.asm_assignments set due_at = timestamp '2026-12-18 23:59' at time zone 'Australia/Melbourne', late_until = timestamp '2026-12-21 23:59' at time zone 'Australia/Melbourne' where id = pg_temp.v('qa');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_qual_override('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000020", "availableFrom": "2026-06-01T00:00:00+10:00", "dueAt": "2026-06-30T23:59:00+10:00"}')$$, pg_temp.v('assessment')), '23514', null, 'QUAL an override needs a reason');
select lives_ok(format($$select public.asm_qual_override('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000020", "availableFrom": "2026-06-01T00:00:00+10:00", "dueAt": "2026-06-30T23:59:00+10:00", "reason": "Approved extension"}')$$, pg_temp.v('assessment')), 'QUAL an admin overrides one student''s dates with a reason');
select pg_temp.as_postgres();
select is(to_char(public.asm_due_for(pg_temp.v('qa'), 'e5000000-0000-0000-0000-000000000020') at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI'), '2026-06-30 23:59', 'QUAL the override wins');
select is(to_char(pg_temp.asm_late_until_for(pg_temp.v('qa'), 'e5000000-0000-0000-0000-000000000020') at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI'), '2026-07-03 23:59', 'QUAL an override''s late until = the new due + the grace days (ASM-OVERRIDE-LATE-GRACE), not the batch rule');
update public.intake_units set end_date = date '2026-12-18' where intake_id = 'f5000000-0000-0000-0000-000000000011' and unit_id = 'unit-asm-1';
select is(to_char(public.asm_due_for(pg_temp.v('qa'), 'e5000000-0000-0000-0000-000000000020') at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI'), '2026-06-30 23:59', 'QUAL an overridden student''s dates stay when the calendar moves');
select ok(not public.asm_trainer_on_assignment(pg_temp.v('qa'), 'b5000000-0000-0000-0000-000000000003'), 'QUAL an intake trainer who does not teach the student''s class for the unit is not their assessor');
select ok(not public.asm_trainer_on_assignment(pg_temp.v('qa'), 'b5000000-0000-0000-0000-000000000004'), 'QUAL no class trainer and not named: not an assessor');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_qual_assessors_set('%s', array['b5000000-0000-0000-0000-000000000004']::uuid[])$$, pg_temp.v('assessment')), 'QUAL an admin names an assessor in Settings');
select pg_temp.as_postgres();
select ok(public.asm_trainer_on_assignment(pg_temp.v('qa'), 'b5000000-0000-0000-0000-000000000004') and public.asm_can_assess(pg_temp.v('qa'), 'b5000000-0000-0000-0000-000000000004'), 'QUAL a named assessor assesses a student with no class trainer');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.asm_qual_exclude('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000020", "excluded": true}')$$, pg_temp.v('assessment')), '23514', null, 'QUAL excluding needs a reason');
select lives_ok(format($$select public.asm_qual_exclude('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000020", "excluded": true, "reason": "Credit transfer agreed"}')$$, pg_temp.v('assessment')), 'QUAL an admin excludes a student with a reason');
select pg_temp.as_postgres();
select ok('e5000000-0000-0000-0000-000000000020'::uuid not in (select public.asm_assignment_eligible(pg_temp.v('qa'))), 'QUAL an excluded student does not get the assessment');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_qual_exclude('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000020", "excluded": false}')$$, pg_temp.v('assessment')), 'QUAL an admin includes the student again');
select pg_temp.as_postgres();
select ok('e5000000-0000-0000-0000-000000000020'::uuid in (select public.asm_assignment_eligible(pg_temp.v('qa'))), 'QUAL ...and they get it again');
-- no unit dates and no master calendar dates: listed as waiting, no row, not open
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('f5000000-0000-0000-0000-000000000015', 'course-asm-test', date '2026-01-05', date '2026-12-18', 'G5');
select set_config('rto.carry_over_planning', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values ('f5000000-0000-0000-0000-000000000015', 'e5000000-0000-0000-0000-000000000021', '01');
select set_config('rto.carry_over_planning', '', true);
select ok(not exists (select 1 from public.asm_assignments where assessment_id = pg_temp.v('assessment') and only_student_id = 'e5000000-0000-0000-0000-000000000021' and from_qualification), 'QUAL no unit or master dates: no row (waiting, not open)');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((select r->>'source' || '|' || coalesce(r->>'assignmentId', 'none') from jsonb_array_elements(public.asm_qual_list(pg_temp.v('assessment'))) r where r->>'studentId' = 'e5000000-0000-0000-0000-000000000021'), 'none|none', 'QUAL the Assignments tab lists the waiting student');
select is((select (r->>'override') || '|' || (r->>'source') from jsonb_array_elements(public.asm_qual_list(pg_temp.v('assessment'))) r where r->>'studentId' = 'e5000000-0000-0000-0000-000000000020'), 'true|master', 'QUAL the Assignments tab shows the override and where the dates come from');
select pg_temp.as_postgres();
select ok(jsonb_typeof(public.asm_qual_convert(false)->'assignments') = 'array', 'QUAL the conversion dry run lists the batch-era assignments without changing them');
-- QUAL + CLASS-DELIVERY (20261202270000): a Qualification-assigned student's unit completes only when the RTO hours are delivered AND the result is Competent
update public.unit_delivery_settings set active_from = now() - interval '1 day';
-- HOURS-CHOICES (2026-12-18): an 8-hour unit as saved before the 20-120 choices (the rule refuses new values only)
alter table public.cms_course_units disable trigger cms_course_units_hours_choice;
update public.cms_course_units set slit_hours = 8, theory_hours = 6, practical_hours = 2, assessment_hours = 0 where id = (select unit_id from public.asm_assessments where id = pg_temp.v('assessment'));
alter table public.cms_course_units enable trigger cms_course_units_hours_choice;
-- as in the app (asm_office_use_confirm): office use and the result are one change; what follows from them is checked at its end
set constraints public.zzz_batch_leave_when_finished deferred;
do $q$ declare v uuid; begin
  insert into public.asm_unit_outcomes(student_id, unit_id, outcome, signed_by, signed_role, signed_name, intake_id)
   values ('e5000000-0000-0000-0000-000000000020', (select unit_id from public.asm_assessments where id = pg_temp.v('assessment')), 'C', 'a5000000-0000-0000-0000-000000000001', 'admin', 'ZZ Admin', 'f5000000-0000-0000-0000-000000000011') returning id into v;
  update public.asm_office_use set status = 'done', done_at = now() where outcome_id = v;
  perform pg_temp.put('qo', v::text);
end $q$;
select is(public.asm_outcome_apply(pg_temp.v('qo'), true), 'waiting_hours', 'QUAL+DELIVERY Competent with office use done but RTO hours not delivered: the unit waits');
select ok(not exists (select 1 from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000020' and unit_id = (select unit_id from public.asm_assessments where id = pg_temp.v('assessment')) and outcome_code in ('20', '30'))
  and exists (select 1 from public.unit_delivery_waits where outcome_id = pg_temp.v('qo') and released_at is null), 'QUAL+DELIVERY no AVETMISS final outcome until the hours are delivered (and so no "Already competent" elsewhere)');
-- UNIT-WAITS-FOR-HOURS (20261229060000): the unit waiting for its hours is not finished for the Qualification, the certificate or the batches either
set constraints public.zzz_batch_leave_when_finished immediate;
select is((select status from public.intake_enrolments where student_id = 'e5000000-0000-0000-0000-000000000020' and intake_id = 'f5000000-0000-0000-0000-000000000011'), 'active',
  'UNIT-WAITS-FOR-HOURS the Qualification stays In Progress while its last unit waits for RTO hours');
select is((select count(*)::int from public.intake_enrolments e, jsonb_array_elements(public.course_completion_units(e.id)) u
   where e.student_id = 'e5000000-0000-0000-0000-000000000020' and e.intake_id = 'f5000000-0000-0000-0000-000000000011' and u->>'outcome' = 'C'), 0,
  'UNIT-WAITS-FOR-HOURS the unit is not achieved on the certificate list yet');
select ok(not public.student_unit_satisfied('e5000000-0000-0000-0000-000000000020', 'course-asm-test', (select unit_id from public.asm_assessments where id = pg_temp.v('assessment'))),
  'UNIT-WAITS-FOR-HOURS the unit is not finished for planning: its missing classes can still be given');
select is((select string_agg(q.has_result::text, ',') from public.intake_enrolments e, public.qualification_units(e.id) q where e.student_id = 'e5000000-0000-0000-0000-000000000020' and e.intake_id = 'f5000000-0000-0000-0000-000000000011'), 'false',
  'UNIT-WAITS-FOR-HOURS staff cannot complete the Qualification by hand either (the unit has no result yet)');
update public.unit_delivery_settings set active_from = 'infinity';
-- ASM-DATES-PLACEMENT (owner, 2026-12-04): assessment dates follow the student drawer (placement -> unit row -> master calendar -> waiting);
-- a batch week's date change moves the assessment (and, under the AVETMISS conditions, the unit row), only for that week's students.
-- ASM-DUE-DEFAULT-ONLY (owner 2026-12-17: "Default only, never moves"): only while the assessment has not opened, so the unit is still to come here.
select pg_temp.as_postgres();
update public.intake_units set start_date = current_date + 80, end_date = current_date + 100 where intake_id = 'f5000000-0000-0000-0000-000000000011' and unit_id = 'unit-asm-1';
select set_config('asm.qual_sync', 'on', true);
do $f$
declare v_conn uuid; v uuid;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
   ('a5000000-0000-0000-0000-000000000022', 'asm.student22@example.test', now(), '{}', 'authenticated', 'authenticated');
  insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d5000000-0000-0000-0000-000000000022', 'a5000000-0000-0000-0000-000000000022', 'Pia Placed', 'asm.student22@example.test');
  insert into public.enrollment_students(id, agency_id, full_name, email) values
   ('e5000000-0000-0000-0000-000000000022', 'c5000000-0000-0000-0000-000000000001', 'Pia Placed', 'asm.student22@example.test'),
   ('e5000000-0000-0000-0000-000000000023', 'c5000000-0000-0000-0000-000000000001', 'Hal Hand', 'asm.student23@example.test'),
   ('e5000000-0000-0000-0000-000000000024', 'c5000000-0000-0000-0000-000000000001', 'Axel Linked', 'asm.student24@example.test'),
   ('e5000000-0000-0000-0000-000000000025', 'c5000000-0000-0000-0000-000000000001', 'Mo Mover', 'asm.student25@example.test');
  insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d5000000-0000-0000-0000-000000000022', 'c5000000-0000-0000-0000-000000000001', 'student', 'e5000000-0000-0000-0000-000000000022');
  update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
    school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
    details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
      || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
   where id in ('e5000000-0000-0000-0000-000000000022', 'e5000000-0000-0000-0000-000000000023', 'e5000000-0000-0000-0000-000000000024', 'e5000000-0000-0000-0000-000000000025');
  insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn;
  insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'student', 'zz-asm-ax-24', 'public.enrollment_students', 'e5000000-0000-0000-0000-000000000024');
  perform set_config('rto.carry_over_planning', 'on', true);
  insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values
   ('f5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000022', '01'),
   ('f5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000023', '01'),
   ('f5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000024', '01'),
   ('f5000000-0000-0000-0000-000000000011', 'e5000000-0000-0000-0000-000000000025', '01');
  perform set_config('rto.carry_over_planning', '', true);
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values ('unit-asm-1', 'regular', 'course-asm-test', current_date + 30, current_date + 36, null) returning id into v;
  perform pg_temp.put('w1', v::text);
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values ('unit-asm-1', 'regular', 'course-asm-test', current_date + 50, current_date + 56, null) returning id into v;
  perform pg_temp.put('w2', v::text);
  -- a new week is offered to the waiting students (scheduling): Pia (Skyline) and Axel (aXcelerate-linked) are placed in week 1;
  -- Hal (Skyline) is moved to week 2; Quinn (overridden) is placed in week 1 by hand
  insert into public.avetmiss_report_locks(period_from, period_to, status, note) values (current_date, current_date + 60, 'locked', 'test lock while Hal moves');
  update public.batch_allocations a set batch_id = pg_temp.v('w2') from public.intake_enrolments e
   where e.id = a.enrolment_id and e.student_id = 'e5000000-0000-0000-0000-000000000023' and a.unit_id = 'unit-asm-1' and a.allocation_status in ('active', 'suspended');
  delete from public.avetmiss_report_locks;
  insert into public.batch_allocations(enrolment_id, unit_id, batch_id)
  select e.id, 'unit-asm-1', pg_temp.v('w1') from public.intake_enrolments e
   where e.intake_id = 'f5000000-0000-0000-0000-000000000011'
     and e.student_id in ('e5000000-0000-0000-0000-000000000022', 'e5000000-0000-0000-0000-000000000024', 'e5000000-0000-0000-0000-000000000020')
     and not exists (select 1 from public.batch_allocations x where x.enrolment_id = e.id and x.unit_id = 'unit-asm-1' and x.allocation_status in ('active', 'suspended'));
end $f$;
create function pg_temp.asg(p_student text) returns uuid language sql stable as $$
  select id from public.asm_assignments where assessment_id = pg_temp.v('assessment') and only_student_id = p_student::uuid and from_qualification and status <> 'cancelled' $$;
create function pg_temp.win(p_student text) returns text language sql stable as $$
  select to_char(public.asm_available_for(pg_temp.asg(p_student), p_student::uuid) at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') || '|'
      || to_char(public.asm_due_for(pg_temp.asg(p_student), p_student::uuid) at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI') $$;
create function pg_temp.day(p integer, p_time text) returns text language sql stable as $$ select to_char(current_date + p, 'YYYY-MM-DD') || ' ' || p_time $$;
create function pg_temp.notes(p_student text, p_event text) returns bigint language sql stable as $$
  select (select count(*) from public.asm_notifications n where n.recipient_auth_user = 'a5000000-0000-0000-0000-000000000022' and n.event = p_event and n.assignment_id = pg_temp.asg(p_student))
       + (select count(*) from public.asm_held_notifications n where n.recipient_auth_user = 'a5000000-0000-0000-0000-000000000022' and n.event = p_event and n.assignment_id = pg_temp.asg(p_student)) $$;
select is((select dates_source from public.asm_assignments where id = pg_temp.asg('e5000000-0000-0000-0000-000000000022')) || '|' || pg_temp.win('e5000000-0000-0000-0000-000000000022'),
  'placement|' || pg_temp.day(30, '00:00') || '|' || pg_temp.day(36, '23:59'), 'PLACEMENT a placed student''s assessment opens and is due on their batch week (the drawer''s dates), not the master calendar');
select is((select to_char(assigned_start_date, 'YYYY-MM-DD') || '|' || to_char(assigned_end_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'),
  to_char(current_date + 30, 'YYYY-MM-DD') || '|' || to_char(current_date + 36, 'YYYY-MM-DD'), 'PLACEMENT the Skyline student''s unit row has the week''s dates');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000024'), pg_temp.day(30, '00:00') || '|' || pg_temp.day(36, '23:59'), 'PLACEMENT an aXcelerate-linked student gets their placement''s dates');
select ok(exists (select 1 from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000024'), 'PLACEMENT an aXcelerate-linked student also gets the unit enrolment from the placement (IMPORTED-UNIT-STATUS)');
select is(pg_temp.notes('e5000000-0000-0000-0000-000000000022', 'published'), 1::bigint, 'PLACEMENT a brand-new assignment notifies once ("New assessment")');
-- MOVE: Mo leaves week 1 for week 2 (release, then a new placement): the unit row follows (same four conditions), logged as a placement change
select is((select to_char(assigned_start_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000025' and unit_id = 'unit-asm-1'), to_char(current_date + 30, 'YYYY-MM-DD'), 'MOVE Mo starts on week 1''s dates');
update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Moved by hand: test'
  from public.intake_enrolments e where e.id = a.enrolment_id and e.student_id = 'e5000000-0000-0000-0000-000000000025' and a.unit_id = 'unit-asm-1' and a.allocation_status = 'active';
insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason)
  select e.id, 'unit-asm-1', pg_temp.v('w2'), 'Moved by hand: test' from public.intake_enrolments e where e.student_id = 'e5000000-0000-0000-0000-000000000025' and e.intake_id = 'f5000000-0000-0000-0000-000000000011';
select is((select to_char(assigned_start_date, 'YYYY-MM-DD') || '|' || to_char(assigned_end_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000025' and unit_id = 'unit-asm-1'),
  to_char(current_date + 50, 'YYYY-MM-DD') || '|' || to_char(current_date + 56, 'YYYY-MM-DD'), 'MOVE a student moved to another week: the unit row takes the new week''s dates');
select ok(exists (select 1 from public.avetmiss_unit_date_changes where student_id = 'e5000000-0000-0000-0000-000000000025' and cause = 'placement change' and applied and old_start = current_date + 30 and new_start = current_date + 50),
  'MOVE ...in the AVETMISS register history as a placement change (old -> new)');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000025'), pg_temp.day(50, '00:00') || '|' || pg_temp.day(56, '23:59'), 'MOVE ...and the assessment follows the new week');
select ok(exists (select 1 from public.avetmiss_unit_date_changes where student_id = 'e5000000-0000-0000-0000-000000000023' and cause = 'placement change' and not applied and skipped_reason = 'in_locked_report'),
  'MOVE a move while the report is locked leaves the unit row and logs the skip');
select ok(not exists (select 1 from public.avetmiss_unit_date_changes where student_id = 'e5000000-0000-0000-0000-000000000024'), 'MOVE nothing is logged or moved for an aXcelerate-linked student');
-- GUARD: no session setting or client call opens the unit-row exception; a direct update is refused for every user
select throws_ok($$update public.lms_unit_students set assigned_start_date = assigned_start_date - 1 where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'$$,
  '23514', 'Student allocations are permanent. Their original intake and dates must be retained.', 'GUARD a direct update of a unit row''s dates is refused (database owner session)');
select set_config('skyline.batch_date_follow', 'e5000000-0000-0000-0000-000000000022/unit-asm-1', true);
select set_config('skyline.cycle_sync_batch', '', true);
select throws_ok($$update public.lms_unit_students set assigned_start_date = assigned_start_date - 1 where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'$$,
  '23514', 'Student allocations are permanent. Their original intake and dates must be retained.', 'GUARD ...also with any session setting set (there is no setting that opens it)');
select set_config('skyline.batch_date_follow', '', true);
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select throws_ok($$update public.lms_unit_students set assigned_start_date = assigned_start_date - 1 where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'$$,
  '42501', null, 'GUARD an Admin signed in cannot update a unit row''s dates');
select throws_ok($$insert into lms_allocation_private.unit_date_follow_grants(txid, student_id, unit_id) values (txid_current(), 'e5000000-0000-0000-0000-000000000022', 'unit-asm-1')$$,
  '42501', null, 'GUARD a signed-in user cannot write the one-transaction grant');
select throws_ok($$select lms_allocation_private.unit_row_follow('e5000000-0000-0000-0000-000000000022', 'course-asm-test', 'unit-asm-1', null, current_date + 30, current_date + 36, current_date + 1, current_date + 2, 'batch date change')$$,
  '42501', null, 'GUARD a signed-in user cannot call the unit-row follow');
select throws_ok($$select * from public.student_unit_placement('00000000-0000-0000-0000-000000000000', 'unit-asm-1')$$, '42501', null, 'GUARD the placement lookup is not callable from a client');
select pg_temp.as_postgres();
select is((select count(*) from lms_allocation_private.unit_date_follow_grants), 0::bigint, 'GUARD no grant is left after a move');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000023'), pg_temp.day(50, '00:00') || '|' || pg_temp.day(56, '23:59'), 'PLACEMENT a student in another week has that week''s dates');
-- Hal was moved to week 2: his unit row keeps week 1's dates (unit rows are permanent), so they are not his week's
select is(pg_temp.win('e5000000-0000-0000-0000-000000000023'), pg_temp.day(50, '00:00') || '|' || pg_temp.day(56, '23:59'), 'PLACEMENT the placement comes before the unit row');
select pg_temp.put('hal_asg_updated', (select a.xmin::text from public.asm_assignments a where a.id = pg_temp.asg('e5000000-0000-0000-0000-000000000023')));
-- week 1 starts 3 days earlier
select pg_temp.put('ext0', pg_temp.notes('e5000000-0000-0000-0000-000000000022', 'extended')::text);
update public.intake_batch_units set start_date = current_date + 27 where id = pg_temp.v('w1');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000022'), pg_temp.day(27, '00:00') || '|' || pg_temp.day(36, '23:59'), 'BATCH-DATE a batch week''s date change moves the assessment');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000024'), pg_temp.day(27, '00:00') || '|' || pg_temp.day(36, '23:59'), 'BATCH-DATE ...for an aXcelerate-linked student too');
select ok(exists (select 1 from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000024'), 'BATCH-DATE the aXcelerate-linked student keeps their unit enrolment (IMPORTED-UNIT-STATUS)');
select is((select to_char(assigned_start_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'),
  to_char(current_date + 27, 'YYYY-MM-DD'), 'BATCH-DATE the unit row follows (no outcome, dates the week''s, not started, not in a locked report)');
select ok(exists (select 1 from public.avetmiss_unit_date_changes where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1' and applied and cause = 'batch date change'
  and old_start = current_date + 30 and new_start = current_date + 27 and old_end = current_date + 36 and new_end = current_date + 36), 'BATCH-DATE the change is in the AVETMISS register history (old -> new, cause)');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000023'), pg_temp.day(50, '00:00') || '|' || pg_temp.day(56, '23:59'), 'BATCH-DATE a student in another week is untouched');
select is((select a.xmin::text from public.asm_assignments a where a.id = pg_temp.asg('e5000000-0000-0000-0000-000000000023')), pg_temp.s('hal_asg_updated'), 'BATCH-DATE ...not even re-written');
select is(pg_temp.notes('e5000000-0000-0000-0000-000000000022', 'published'), 1::bigint, 'BATCH-DATE no second "New assessment" on a date change');
select is(pg_temp.notes('e5000000-0000-0000-0000-000000000022', 'extended'), pg_temp.s('ext0')::bigint + 1, 'BATCH-DATE one "Your dates changed" notice for the change');
select pg_temp.put('hist', (select count(*)::text from public.avetmiss_unit_date_changes));
update public.intake_batch_units set start_date = current_date + 27 where id = pg_temp.v('w1');
select is(public.asm_qual_sync(pg_temp.v('assessment'), null), 0, 'BATCH-DATE idempotent: a second sync changes nothing');
select is((select count(*)::text from public.avetmiss_unit_date_changes), pg_temp.s('hist'), 'BATCH-DATE idempotent: the same date again logs nothing');
select is(pg_temp.notes('e5000000-0000-0000-0000-000000000022', 'extended'), pg_temp.s('ext0')::bigint + 1, 'BATCH-DATE idempotent: no second notice');
-- Hal's week moves: his unit row (not the week's dates) stays, his assessment follows the week
update public.intake_batch_units set end_date = current_date + 57 where id = pg_temp.v('w2');
select is((select to_char(assigned_start_date, 'YYYY-MM-DD') || '|' || to_char(assigned_end_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000023' and unit_id = 'unit-asm-1'),
  to_char(current_date + 30, 'YYYY-MM-DD') || '|' || to_char(current_date + 36, 'YYYY-MM-DD'), 'BATCH-DATE a unit row whose dates are not the week''s (set otherwise) is not moved');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000023'), pg_temp.day(50, '00:00') || '|' || pg_temp.day(57, '23:59'), 'BATCH-DATE ...the assessment still follows the week');
-- a submitted / locked report: the unit row is left and flagged
insert into public.avetmiss_report_locks(period_from, period_to, status, note) values (current_date, current_date + 60, 'locked', 'test lock');
update public.intake_batch_units set start_date = current_date + 28 where id = pg_temp.v('w1');
select is((select to_char(assigned_start_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'),
  to_char(current_date + 27, 'YYYY-MM-DD'), 'BATCH-DATE a unit row in a locked AVETMISS report is not moved');
select ok(exists (select 1 from public.avetmiss_unit_date_changes where student_id = 'e5000000-0000-0000-0000-000000000022' and not applied and skipped_reason = 'in_locked_report'), 'BATCH-DATE ...the skip is in the register history');
select ok(exists (select 1 from public.avetmiss_full_audit(current_date, current_date + 60) f where f.rule = 'AVM-DATES-001' and f.record_id = 'e5000000-0000-0000-0000-000000000022'), 'BATCH-DATE ...and flagged by the AVETMISS audit (AVM-DATES-001)');
select is(pg_temp.win('e5000000-0000-0000-0000-000000000022'), pg_temp.day(28, '00:00') || '|' || pg_temp.day(36, '23:59'), 'BATCH-DATE ...the assessment still follows the week');
delete from public.avetmiss_report_locks;
-- back to the unit row's dates, then the week starts now: the unit row follows (it had not started); then a started unit is not moved
update public.intake_batch_units set start_date = current_date + 27 where id = pg_temp.v('w1');
update public.intake_batch_units set start_date = current_date - 2, end_date = current_date + 4 where id = pg_temp.v('w1');
select is((select to_char(assigned_start_date, 'YYYY-MM-DD') || '|' || to_char(assigned_end_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'),
  to_char(current_date - 2, 'YYYY-MM-DD') || '|' || to_char(current_date + 4, 'YYYY-MM-DD'), 'BATCH-DATE an unstarted unit row follows its week even when the week now starts in the past');
update public.intake_batch_units set end_date = current_date + 6 where id = pg_temp.v('w1');
select is((select to_char(assigned_end_date, 'YYYY-MM-DD') from public.lms_unit_students where student_id = 'e5000000-0000-0000-0000-000000000022' and unit_id = 'unit-asm-1'),
  to_char(current_date + 4, 'YYYY-MM-DD'), 'BATCH-DATE a unit that has started (Melbourne) keeps its unit row dates');
-- the override wins, and is cleared back to the week
select is(to_char(public.asm_due_for(pg_temp.asg('e5000000-0000-0000-0000-000000000020'), 'e5000000-0000-0000-0000-000000000020') at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI'), '2026-06-30 23:59', 'OVERRIDE the override still wins over the placement');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select is((select r->>'source' || '|' || (r->>'override') || '|' || (r->>'unitStart') from jsonb_array_elements(public.asm_qual_list(pg_temp.v('assessment'))) r where r->>'studentId' = 'e5000000-0000-0000-0000-000000000020'),
  'placement|true|' || to_char(current_date - 2, 'YYYY-MM-DD'), 'OVERRIDE the Assignments tab shows the unit dates under the override');
select throws_ok(format($$select public.asm_qual_override_clear('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000020"}')$$, pg_temp.v('assessment')), '23514', null, 'OVERRIDE clearing needs a reason');
select throws_ok(format($$select public.asm_qual_override_clear('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000022", "reason": "Back to unit dates"}')$$, pg_temp.v('assessment')), '22023', null, 'OVERRIDE nothing to clear without an override');
select lives_ok(format($$select public.asm_qual_override_clear('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000020", "reason": "Back to unit dates"}')$$, pg_temp.v('assessment')), 'OVERRIDE an admin clears the override with a reason');
select pg_temp.as_postgres();
-- ASM-DUE-DEFAULT-ONLY (2026-12-17): this assessment opened before the student was placed, so without the override it has the dates it opened with
select is(pg_temp.win('e5000000-0000-0000-0000-000000000020'), '2026-01-05 00:00|2026-12-18 23:59', 'OVERRIDE cleared: an assessment that had opened is back on the dates it opened with, not the week''s');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_qual_override('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000023", "availableFrom": "%s", "dueAt": "%s", "reason": "Approved extension"}')$$, pg_temp.v('assessment'),
  to_char(current_date + 60, 'YYYY-MM-DD') || 'T00:00:00+11:00', to_char(current_date + 70, 'YYYY-MM-DD') || 'T23:59:00+11:00'), 'OVERRIDE a student whose assessment has not opened gets their own dates');
select pg_temp.as_postgres();
select isnt(pg_temp.win('e5000000-0000-0000-0000-000000000023'), pg_temp.day(50, '00:00') || '|' || pg_temp.day(57, '23:59'), 'OVERRIDE ...the override wins over their week');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.asm_qual_override_clear('{"assessmentId": "%s", "studentId": "e5000000-0000-0000-0000-000000000023", "reason": "Back to unit dates"}')$$, pg_temp.v('assessment')), 'OVERRIDE ...cleared with a reason');
select pg_temp.as_postgres();
select is(pg_temp.win('e5000000-0000-0000-0000-000000000023'), pg_temp.day(50, '00:00') || '|' || pg_temp.day(57, '23:59'), 'OVERRIDE ...cleared: a student whose assessment has not opened is back on the week''s dates');
select ok(exists (select 1 from public.asm_audit_log where action = 'student_dates_override_cleared' and detail->>'reason' = 'Back to unit dates' and detail ? 'old' and detail ? 'new'), 'OVERRIDE clearing is logged with the old and new dates');
-- MY-LEARNING: the portal's unit dates are the drawer's (the active placement); a suspended placement shows no week, as in the drawer
select pg_temp.as_user('a5000000-0000-0000-0000-000000000022');
select is((select u->>'batchStart' from jsonb_array_elements(public.portal_my_learning()) en cross join jsonb_array_elements(en->'units') u where u->>'unitId' = 'unit-asm-1' limit 1),
  to_char(current_date - 2, 'YYYY-MM-DD'), 'MY-LEARNING the student sees their active week (the drawer''s)');
select pg_temp.as_postgres();
update public.batch_allocations a set allocation_status = 'suspended' from public.intake_enrolments e
 where e.id = a.enrolment_id and e.student_id = 'e5000000-0000-0000-0000-000000000022' and a.unit_id = 'unit-asm-1' and a.allocation_status = 'active';
select ok(not exists (select 1 from public.intake_enrolments e cross join public.student_unit_placement(e.id, 'unit-asm-1') where e.student_id = 'e5000000-0000-0000-0000-000000000022'), 'MY-LEARNING a suspended placement is not the drawer''s week');
select pg_temp.as_user('a5000000-0000-0000-0000-000000000022');
select is((select u->>'batchStart' from jsonb_array_elements(public.portal_my_learning()) en cross join jsonb_array_elements(en->'units') u where u->>'unitId' = 'unit-asm-1' limit 1),
  null::text, 'MY-LEARNING ...nor My Learning''s (before: the suspended week showed)');

-- PRACTICE-QUESTION-BANK (owner 2026-12-04, 20261205070000): AI questions are kept per unit and reused for every student before the AI is asked
select pg_temp.as_postgres();
insert into public.unit_contents(unit_id, kind, title, body, visible_to_students) values ('unit-asm-1', 'text', 'ZZ bank guide', 'Report hazards to prevent incidents.', true);
select pg_temp.put('bank_src', (select 'unit:' || id from public.unit_contents where title = 'ZZ bank guide'));
select pg_temp.put('bank_ver', (select updated_at::text from public.unit_contents where title = 'ZZ bank guide'));
insert into public.lms_practice_requests(id, student_id, unit_id, difficulty, source_key, source_version, finished_at)
 values ('b9000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000011', 'unit-asm-1', 'easy', pg_temp.s('bank_src'), pg_temp.s('bank_ver'), now());
insert into public.lms_practice_questions(request_id, student_id, unit_id, prompt, prompt_key, choices, correct, explanation, topic, evidence)
 select 'b9000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000011', 'unit-asm-1', 'ZZ bank question ' || n, md5('zzbankquestion' || n),
  '["A","B","C","D"]'::jsonb, 0, 'Because A.', 'Hazards', 'Report hazards.' from generate_series(1, 2) n;
select is((select count(*)::int from public.lms_practice_bank where unit_id = 'unit-asm-1' and prompt like 'ZZ bank question%'), 2,
 'PRACTICE-QUESTION-BANK questions the AI wrote for a student are kept in the unit''s bank with their answers');
select ok(not exists (select 1 from public.lms_practice_questions where request_id = 'b9000000-0000-0000-0000-000000000001' and bank_id is null),
 'PRACTICE-QUESTION-BANK the student''s copies point at their bank questions');
select is(public.lms_practice_draw('e5000000-0000-0000-0000-000000000022', 'unit-asm-1', null, 'easy', null), 2,
 'PRACTICE-QUESTION-BANK another student gets the bank questions without an AI call');
select ok((select bool_and(r.from_bank and r.finished_at is not null) from public.lms_practice_requests r where r.student_id = 'e5000000-0000-0000-0000-000000000022' and r.unit_id = 'unit-asm-1'),
 'PRACTICE-QUESTION-BANK a bank draw is a finished "from bank" request (not an AI request, not in the daily AI limit)');
select is(public.lms_practice_draw('e5000000-0000-0000-0000-000000000022', 'unit-asm-1', null, 'easy', null), 0,
 'PRACTICE-QUESTION-BANK a student never gets the same bank question twice: when all are used the AI is asked');
select is(public.lms_practice_draw('e5000000-0000-0000-0000-000000000011', 'unit-asm-1', null, 'easy', null), 0,
 'PRACTICE-QUESTION-BANK the student the AI wrote them for already has them');
select is(public.lms_practice_draw('e5000000-0000-0000-0000-000000000014', 'unit-asm-1', null, 'advanced', null), 0,
 'PRACTICE-QUESTION-BANK only questions of the chosen difficulty');
set local session_replication_role = replica; -- the material edited later (its updated_at trigger would keep this transaction's time)
update public.unit_contents set updated_at = now() + interval '1 minute' where title = 'ZZ bank guide';
set local session_replication_role = origin;
select is(public.lms_practice_draw('e5000000-0000-0000-0000-000000000014', 'unit-asm-1', null, 'easy', null), 0,
 'PRACTICE-QUESTION-BANK changed learning material retires its old questions (new ones come from the AI)');
select ok(not has_table_privilege('authenticated', 'public.lms_practice_bank', 'select')
  and position('lms_practice_draw' in pg_get_functiondef('public.student_practice(text,jsonb)'::regprocedure)) > 0
  and position('not r.from_bank' in pg_get_functiondef('public.student_practice(text,jsonb)'::regprocedure)) > 0,
 'PRACTICE-QUESTION-BANK students cannot read the bank (answers); student_practice draws from it first and the daily AI limit leaves bank draws out');
select pg_temp.as_postgres();
select set_config('asm.qual_sync', 'off', true);
select * from finish();
rollback;
