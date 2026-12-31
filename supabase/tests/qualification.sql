begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- QUALIFICATION (20261128003517): the course enrolment record (intake_enrolments) as the Qualification: statuses and allowed moves,
-- resume date, completion needs every unit result, append-only history, PRISMS / refund / manual placement tasks, creation from an
-- Enrolled application through the placement path (tentative, CoE copied), In Progress sets the application Active, no Active by hand,
-- Admin undo, paused attendance, the portal view without notes, the daily start and no-show. Fixtures only; rolled back.
-- Run: node scripts/lab/staff-lab.mjs sql
select plan(247);
-- USI-VERIFIED-PLACEMENT (20261207240000): these fixture students come through an application, so (as for a real student) the USI their
-- record holds counts as verified by the USI Registry: each fixture application gets a valid application_usi row for that USI.
-- SLIT's day is Melbourne's: from 13:00 UTC it is already tomorrow there, so the dates below never come from the server's own clock (current_date).
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Australia/Melbourne')::date $$;
create function pg_temp.fx_usi_valid() returns trigger language plpgsql as $fx$ begin
  insert into public.application_usi(application_id, usi, status, environment)
  select new.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_students s
   where s.id = new.student_id and nullif(btrim(s.details->>'usi_number'), '') is not null
  on conflict (application_id) do nothing;
  return null; end $fx$;
create trigger zz_fx_usi_valid after insert on public.enrollment_applications for each row execute function pg_temp.fx_usi_valid();

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claim.sub', p::text, true); end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claim.sub', '', true); end $$;
create function pg_temp.try(sql text) returns text language plpgsql as $$
begin execute sql; return 'ok'; exception when others then return 'refused: ' || sqlerrm; end $$;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a6000000-0000-0000-0000-000000000001', 'q.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a6000000-0000-0000-0000-000000000002', 'q.editor@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a6000000-0000-0000-0000-000000000011', 'q.student1@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('q-admin', 'Q Admin', 'q.admin@example.test', 'Admin', 'Active', 'a6000000-0000-0000-0000-000000000001', false, true),
 ('q-editor', 'Q Editor', 'q.editor@example.test', 'Editor', 'Active', 'a6000000-0000-0000-0000-000000000002', false, false);
insert into public.agencies(id, name, code) values ('c6000000-0000-0000-0000-000000000001', 'Q Agency', 'Q-AG');
insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/' || a.id::text || '/agreement.pdf' from public.agencies a where a.id = 'c6000000-0000-0000-0000-000000000001' and a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none';
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e6000000-0000-0000-0000-000000000011', 'c6000000-0000-0000-0000-000000000001', 'Zz Quinn', 'q.student1@example.test'),
 ('e6000000-0000-0000-0000-000000000012', 'c6000000-0000-0000-0000-000000000001', 'Zz Quill', 'q.student2@example.test');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id in ('e6000000-0000-0000-0000-000000000011', 'e6000000-0000-0000-0000-000000000012');
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('course-q-test', 'q-test-course', 'Q101', 'Q Test Course', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III');
insert into public.cms_course_units(id, course_id, code, name) values ('unit-q-1', 'course-q-test', 'QU1', 'Work safely'), ('unit-q-2', 'course-q-test', 'QU2', 'Use tools');
insert into public.course_intakes(id, course_id, start_date, end_date, label) values
 ('f6000000-0000-0000-0000-000000000001', 'course-q-test', pg_temp.today() - 30, pg_temp.today() + 300, 'Q now'),
 ('f6000000-0000-0000-0000-000000000002', 'course-q-test', pg_temp.today() + 60, pg_temp.today() + 400, 'Q later');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values
 ('f6000000-0000-0000-0000-000000000001', 'unit-q-1', pg_temp.today() - 30, pg_temp.today() + 100), ('f6000000-0000-0000-0000-000000000001', 'unit-q-2', pg_temp.today() + 101, pg_temp.today() + 300),
 ('f6000000-0000-0000-0000-000000000002', 'unit-q-1', pg_temp.today() + 60, pg_temp.today() + 200), ('f6000000-0000-0000-0000-000000000002', 'unit-q-2', pg_temp.today() + 201, pg_temp.today() + 400);
-- an intake is a class group once it has a classroom or class times (intake_has_group): use any existing classroom when there is one
update public.course_intakes set classroom_id = (select x.classroom_id from public.course_intakes x where x.classroom_id is not null limit 1)
 where id in ('f6000000-0000-0000-0000-000000000001', 'f6000000-0000-0000-0000-000000000002') and exists (select 1 from public.course_intakes x where x.classroom_id is not null);
-- a course goes live only with a tuition fee (TUITION-BEFORE-LIVE, 20261210160000)
insert into public.course_fee_items(course_id, item_type, label, amount_cents) values ('course-q-test', 'tuition', 'Tuition', 1000000);
-- and takes new students only with an active trainer and an active room (COURSE-NEEDS-STAFF, 20261210160000)
insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('7f000000-0000-0000-0000-0000000000a1', 'ZZ', 'Course trainer', 'zz.q.course.trainer@blackhole.postmarkapp.com', 'active');
insert into public.course_trainers(course_id, staff_id, status, source) values ('course-q-test', '7f000000-0000-0000-0000-0000000000a1', 'confirmed', 'manual');
insert into public.course_default_rooms(course_id, room_id) select 'course-q-test', k.id from public.classrooms k where k.is_active order by k.name limit 1;
update public.cms_courses set status = 'Published' where id = 'course-q-test';
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference)
values ('a7000000-0000-0000-0000-000000000001', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000011', 'Zz Quinn', 'q.student1@example.test', 'draft',
  '{"values": {"study_reason": "12", "intake_join_date": ""}}', 'ZZ-Q-1');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id)
values ('a7000000-0000-0000-0000-000000000001', 'course-q-test', 'Q101', 'Q Test Course', 'f6000000-0000-0000-0000-000000000002');
set local session_replication_role = replica;
update public.enrollment_applications set status = 'coe_issued' where id = 'a7000000-0000-0000-0000-000000000001';
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, document_number, issue_date)
values (gen_random_uuid(), 'a7000000-0000-0000-0000-000000000001', 'coe', 'coe.pdf', 9, encode(sha256('%PDF-coe'::bytea), 'hex'), '%PDF-coe'::bytea, 'E1234567', pg_temp.today());
set local session_replication_role = origin;
select set_config('qualification.enrolment_date', '', true);
update public.enrollment_applications set status = 'enrolled' where id = 'a7000000-0000-0000-0000-000000000001';
create temp table q as select id from public.intake_enrolments where student_id = 'e6000000-0000-0000-0000-000000000011';
grant all on q to public;
create function pg_temp.qid() returns uuid language sql stable as $$ select id from q limit 1 $$;

-- ---------------------------------------------------------------- statuses and moves
select is(public.qualification_label('withdrawn'), 'Cancelled', 'withdrawn is shown as Cancelled');
select is(public.qualification_label('active'), 'In Progress', 'active is shown as In Progress');
select ok(pg_get_constraintdef((select oid from pg_constraint where conname = 'intake_enrolments_status_check')) like '%tentative%suspended%', 'tentative and suspended are statuses');
select is(public.qualification_moves('tentative'), array['active', 'deferred', 'withdrawn'], 'tentative moves');
select is(public.qualification_moves('active'), array['deferred', 'suspended', 'withdrawn', 'completed'], 'In Progress moves');
select is(public.qualification_moves('suspended'), array['active', 'withdrawn'], 'suspended moves');
select is(public.qualification_moves('completed'), array[]::text[], 'completed is final');

-- ---------------------------------------------------------------- created from the Enrolled application
select is((select status from public.intake_enrolments where id = pg_temp.qid()), 'tentative', 'Enrolled creates a Tentative Qualification');
select is((select application_id from public.intake_enrolments where id = pg_temp.qid()), 'a7000000-0000-0000-0000-000000000001'::uuid, 'linked to its application');
select is((select coe_number from public.intake_enrolments where id = pg_temp.qid()), 'E1234567', 'the CoE number is copied');
select is((select study_reason_code from public.intake_enrolments where id = pg_temp.qid()), '12', 'the study reason comes from the application answers');
select is((select content from public.intake_enrolment_documents where enrolment_id = pg_temp.qid() and kind = 'coe'), '%PDF-coe'::bytea, 'the CoE file is copied onto the Qualification');
select is((select count(*)::int from public.intake_enrolment_status_history where enrolment_id = pg_temp.qid() and from_status is null and to_status = 'tentative'), 1, 'creation is in the history');
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000001'), 'enrolled', 'the application stays Enrolled before the course starts');
select is(public.qualification_start_due(pg_temp.qid()), 0, 'nothing starts before the course start date');
select ok(pg_temp.try($$update public.intake_enrolments set status = 'suspended', resume_date = pg_temp.today() + 30 where id = pg_temp.qid()$$) like 'refused:%cannot move from Tentative to Suspended%', 'Tentative cannot be suspended');

-- INDUCTION-NO-INPROGRESS (owner 2026-12-17): the course start date alone starts nothing (no daily start); the recorded induction starts
-- it at once, its official start date staying the course start; the application becomes Active
update public.intake_enrolments set course_start_date = pg_temp.today() where id = pg_temp.qid();
select is(public.qualification_start_due(pg_temp.qid()), 0, 'INDUCTION-NO-INPROGRESS the start date alone starts nothing');
select is((public.qualification_daily()->>'started')::int, 0, 'INDUCTION-NO-INPROGRESS the daily job starts no Qualification');
set local session_replication_role = replica; -- a fixture induction row (this course has no payment plan)
insert into public.application_inductions(application_id, inducted_on, note, recorded_by_name, completed_at, completed_by_name) values ('a7000000-0000-0000-0000-000000000001', pg_temp.today(), 'qualification suite', 'Suite', now(), 'Suite'); -- INDUCTION-SETUP-COMPLETE: a completed induction
set local session_replication_role = origin;
select is(public.qualification_start_due(pg_temp.qid()), 1, 'the recorded induction moves it on');
select is((select status from public.intake_enrolments where id = pg_temp.qid()), 'active', 'Tentative -> In Progress once inducted');
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000001'), 'active', 'In Progress sets the application to Active');
select is((select reason from public.intake_enrolment_status_history where enrolment_id = pg_temp.qid() and to_status = 'active'), 'Induction completed', 'the start is in the history');
-- the fixture induction row goes again: the cases below follow an application without an induction (Completed is final once inducted)
set local session_replication_role = replica;
delete from public.application_inductions where application_id = 'a7000000-0000-0000-0000-000000000001';
set local session_replication_role = origin;

-- ---------------------------------------------------------------- Active by hand is refused
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference)
values ('a7000000-0000-0000-0000-000000000002', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000012', 'Zz Quill', 'q.student2@example.test', 'draft', '{"values": {}}', 'ZZ-Q-2');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id)
values ('a7000000-0000-0000-0000-000000000002', 'course-q-test', 'Q101', 'Q Test Course', null);
set local session_replication_role = replica;
update public.enrollment_applications set status = 'coe_issued' where id = 'a7000000-0000-0000-0000-000000000002';
set local session_replication_role = origin;
select ok(pg_temp.try($$update public.enrollment_applications set status = 'active' where id = 'a7000000-0000-0000-0000-000000000002'$$) like 'refused:%becomes Active by itself%', 'staff cannot set an application Active by hand');

-- ---------------------------------------------------------------- placement fails: a task, the status still moves
update public.enrollment_applications set status = 'enrolled' where id = 'a7000000-0000-0000-0000-000000000002';
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000002'), 'enrolled', 'Enrolled goes through when the student cannot be placed');
select is((select count(*)::int from public.intake_enrolments where application_id = 'a7000000-0000-0000-0000-000000000002'), 0, 'no Qualification without an intake');
select ok((select detail from public.qualification_tasks where application_id = 'a7000000-0000-0000-0000-000000000002' and kind = 'place_manually' and status = 'open') like '%could not be placed: This student cannot be enrolled yet. AVETMISS details missing%', 'a Place student manually task says why (CONTINUOUS-ENROLMENT 6.3: no intake -> the ongoing intake, then the AVETMISS check)');

-- ---------------------------------------------------------------- moves, resume date, reasons, tasks
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'deferred', 'Student request', null, null, pg_temp.today() + 30)$$) like 'refused:%Admin or an RTO Manager%', 'an Editor cannot change a Qualification');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'deferred', null, null, null, pg_temp.today() + 30)$$) like 'refused:%reason%', 'deferring needs a reason');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'deferred', 'Student request')$$) like 'refused:%resume date%', 'deferring needs the resume date');
-- DEFERRAL-REQUESTS (20261204210000): staff request a deferral; an Admin approves or rejects it (a rejection needs a reason, the status stays)
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_deferral_request(pg_temp.qid(), public.course_intake_today() + 3, public.course_intake_today() + 40, 'Student request')$$) like 'refused:%start of a unit%', 'DEFERRAL-RETURN-AT-UNIT-START the return date must be a day one of the student''s units starts');
select pg_temp.as_postgres();
insert into public.qualification_deferral_requests(enrolment_id, effective_on, resume_date, reason, requested_via) values (pg_temp.qid(), public.course_intake_today() + 3, public.course_intake_today() + 40, 'Student request', 'staff');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_deferral_request(pg_temp.qid(), public.course_intake_today() + 5, public.course_intake_today() + 40, 'Student request')$$) like 'refused:%already waiting%', 'DEFERRAL-REQUESTS one request waits at a time');
select ok(pg_temp.try($$select public.qualification_deferral_decide((select id from public.qualification_deferral_requests where enrolment_id = pg_temp.qid() and status = 'pending'), true)$$) like 'refused:%Admin or an RTO Manager%', 'DEFERRAL-REQUESTS an Editor cannot approve');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try($$select public.qualification_deferral_decide((select id from public.qualification_deferral_requests where enrolment_id = pg_temp.qid() and status = 'pending'), false, '')$$) like 'refused:%why%', 'DEFERRAL-REQUESTS a rejection needs a reason');
select is(pg_temp.try($$select public.qualification_deferral_decide((select id from public.qualification_deferral_requests where enrolment_id = pg_temp.qid() and status = 'pending'), false, 'No evidence yet')$$) || '/' || (select status from public.intake_enrolments where id = pg_temp.qid()), 'ok/active', 'DEFERRAL-REQUESTS rejected: the status stays');
-- STATUS-DATES (20261201050000 / 20261201051000): the date rules of a status change
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'deferred', 'Student request', null, pg_temp.today() + 5, pg_temp.today() + 2)$$) like 'refused:%resume date must be after the effective date%', 'STATUS-DATES the resume date must be after the effective date');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'deferred', 'Student request', null, pg_temp.today() - 3650, pg_temp.today() + 30)$$) like 'refused:%before the student was enrolled%', 'STATUS-DATES not before the student was enrolled');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'withdrawn', 'Visa refused or cancelled', null, pg_temp.today() + 5)$$) like 'refused:%can''t be in the future%', 'STATUS-DATES a cancellation is not dated in the future');
select is(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'deferred', 'Student request', 'Back after surgery', null, pg_temp.today() + 30)$$), 'ok', 'an Admin defers with a reason and a resume date');
select is((select status_reason || '/' || status_note from public.intake_enrolments where id = pg_temp.qid()), 'Student request/Back after surgery', 'the reason and note are on the Qualification');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.qid() and kind = 'prisms_report' and event = 'deferred' and due_on = public.course_intake_today() + 14), 1, 'a CoE deferral raises Report in PRISMS within 14 days');
select ok(pg_temp.try($$select public.qualification_task_close((select id from public.qualification_tasks where enrolment_id = pg_temp.qid() and kind = 'prisms_report'), null)$$) like 'refused:%PRISMS reference%', 'the PRISMS task closes only with the reference');
select is(pg_temp.try($$select public.qualification_task_close((select id from public.qualification_tasks where enrolment_id = pg_temp.qid() and kind = 'prisms_report'), 'PR-7788')$$), 'ok', 'closed with the PRISMS reference');
-- DEFERRAL-GUARDS (20261204130000): the break can't be asked for again or changed; a new break can't overlap an earlier one
select ok(public.qualification_status_date_problems(pg_temp.qid(), 'deferred', public.course_intake_today(), public.course_intake_today() + 40)::text like '%already deferred%', 'DEFERRAL-GUARDS a deferred student can''t be deferred again');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'withdrawn', 'Visa refused or cancelled', null, public.course_intake_today() - 1)$$) like 'refused:%before the deferral started%', 'DEFERRAL-GUARDS a change during a deferral is not dated before it started');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'completed')$$) like 'refused:%cannot move from Deferred to Completed%', 'Deferred cannot be Completed');
select is(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'active')$$), 'ok', 'Deferred -> In Progress');
select is((select resume_date from public.intake_enrolments where id = pg_temp.qid()), null, 'the resume date is cleared when back in progress');
select ok(public.qualification_status_date_problems(pg_temp.qid(), 'deferred', public.course_intake_today() - 1, public.course_intake_today() + 10)::text like '%overlap the earlier deferral%', 'DEFERRAL-GUARDS a new deferral can''t overlap the first one');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'completed')$$) like 'refused:%every unit has a result (2 without one)%', 'Completed needs a result for every unit');
select pg_temp.as_postgres();
-- the trainer's sign-off (inserted as the fixture, its own guards are tested in assessment_management)
set local session_replication_role = replica;
insert into public.asm_unit_outcomes(student_id, unit_id, outcome, signed_by, signed_role, signed_name) select 'e6000000-0000-0000-0000-000000000011', u, 'C', 'a6000000-0000-0000-0000-000000000001', 'trainer', 'Q Admin' from unnest(array['unit-q-1', 'unit-q-2']) u;
set local session_replication_role = origin;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'completed')$$), 'ok', 'with every unit result it is Completed');
-- APPLICATION-FINISH (20261128010517): the application finishes with its Qualification and is then locked
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000001'), 'completed', 'finish: the Qualification Completed completes the application');
select pg_temp.as_postgres();
select ok(pg_temp.try($$update public.enrollment_applications set status = 'active' where id = 'a7000000-0000-0000-0000-000000000001'$$) like 'refused:%Completed application is final%', 'finish: a Completed application cannot be moved by hand');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'active')$$) like 'refused:%cannot move from Completed to In Progress%', 'Completed is final');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_undo(pg_temp.qid(), 'Recorded by mistake')$$) like 'refused:%Only an Admin%', 'only an Admin can undo');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try($$select public.qualification_undo(pg_temp.qid(), 'Recorded by mistake')$$), 'ok', 'an Admin undoes Completed with a reason');
select is((select status from public.intake_enrolments where id = pg_temp.qid()), 'active', 'back to In Progress');
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000001'), 'active', 'finish: undoing Completed takes the application back to Active');
select is(pg_temp.try($$select public.qualification_set_status(pg_temp.qid(), 'withdrawn', 'Visa refused or cancelled', null, pg_temp.today())$$), 'ok', 'In Progress -> Cancelled');
select is((select string_agg(kind, ',' order by kind) from public.qualification_tasks where enrolment_id = pg_temp.qid() and status = 'open'), 'prisms_report,refund_check', 'cancelling a CoE raises the PRISMS and refund tasks');
select is((select withdrawn_on from public.intake_enrolments where id = pg_temp.qid()), pg_temp.today(), 'the cancellation date is the withdrawal date (AVETMISS outcome 40)');
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000001'), 'withdrawn', 'gate 6: with no live Qualification left the application is Withdrawn');

-- ---------------------------------------------------------------- history is append-only; portal view; paused attendance
select pg_temp.as_postgres();
select ok(pg_temp.try($$update public.intake_enrolment_status_history set note = 'x' where enrolment_id = pg_temp.qid()$$) like 'refused:%cannot be changed%', 'history cannot be changed');
select ok(pg_temp.try($$delete from public.intake_enrolment_status_history where enrolment_id = pg_temp.qid()$$) like 'refused:%cannot be deleted%', 'history cannot be deleted');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(not (public.portal_qualifications('a7000000-0000-0000-0000-000000000001') -> 0 ? 'note') and not (public.portal_qualifications('a7000000-0000-0000-0000-000000000001') -> 0 ? 'reason')
  and public.portal_qualifications('a7000000-0000-0000-0000-000000000001') -> 0 ->> 'label' = 'Cancelled', 'students and agents see the status without reasons or notes');
select pg_temp.as_postgres();
select ok((select prosrc from pg_proc where proname = 'trainer_session_attendance_save') not like '%''active'', ''deferred''%', 'attendance lists only In Progress students (deferred / suspended paused)');

-- daily: a CoE student In Progress for 7+ days with no attendance present or late is a no-show (PRISMS task)
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try($$select public.qualification_undo(pg_temp.qid(), 'Recorded by mistake')$$), 'ok', 'an Admin undoes Cancelled');
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000001'), 'active', 'gate 6: undoing the cancellation brings the application back to Active');
select pg_temp.as_postgres();
update public.intake_enrolments set course_start_date = public.course_intake_today() - 8 where id = pg_temp.qid();
select is((public.qualification_daily() ->> 'noShows')::int, 1, 'the daily check finds the no-show');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.qid() and kind = 'prisms_report' and event = 'no_show'), 1, 'a no-show raises Report in PRISMS within 14 days');
-- ---------------------------------------------------------------- QUALIFICATION-GATES (20261128004517): no orphan statuses
-- 1. a live Qualification keeps its application from moving back
select ok(pg_temp.try($$update public.enrollment_applications set status = 'offer_issued' where id = 'a7000000-0000-0000-0000-000000000001'$$) like 'refused:%cancel the Qualification first%', 'gate 1: an application with a live Qualification cannot move back');
select ok(pg_temp.try($$update public.enrollment_applications set status = 'coe_issued' where id = 'a7000000-0000-0000-0000-000000000001'$$) like 'refused:%live Qualification (In Progress)%', 'gate 1: not even to CoE issued');
-- 3. withdrawing the application cancels its own Qualification
update public.enrollment_applications set status = 'withdrawn' where id = 'a7000000-0000-0000-0000-000000000001';
select is((select status || '/' || status_reason from public.intake_enrolments where id = pg_temp.qid()), 'withdrawn/Application Withdrawn', 'gate 3: the application withdrawn cancels its Qualification');
select is((select withdrawn_on from public.intake_enrolments where id = pg_temp.qid()), public.course_intake_today(), 'gate 3: with the withdrawal date');
-- 2. an undone Mark as enrolled cancels the Tentative Qualification quietly
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference)
values ('a7000000-0000-0000-0000-000000000003', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000012', 'Zz Quill', 'q.student2@example.test', 'draft', '{"values": {"study_reason": "12"}}', 'ZZ-Q-3');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id)
values ('a7000000-0000-0000-0000-000000000003', 'course-q-test', 'Q101', 'Q Test Course', 'f6000000-0000-0000-0000-000000000002');
set local session_replication_role = replica;
update public.enrollment_applications set status = 'coe_issued' where id = 'a7000000-0000-0000-0000-000000000003';
set local session_replication_role = origin;
update public.enrollment_applications set status = 'enrolled' where id = 'a7000000-0000-0000-0000-000000000003';
select is((select status from public.intake_enrolments where application_id = 'a7000000-0000-0000-0000-000000000003'), 'tentative', 'gate 2: Enrolled made a Tentative Qualification');
select set_config('portal.status_note', 'Undone: back to CoE / VoE issued', true);
select is(pg_temp.try($$update public.enrollment_applications set status = 'coe_issued' where id = 'a7000000-0000-0000-0000-000000000003'$$), 'ok', 'gate 2: the enrolment can be undone while the Qualification is Tentative');
select set_config('portal.status_note', '', true);
select is((select status || '/' || status_reason from public.intake_enrolments where application_id = 'a7000000-0000-0000-0000-000000000003'), 'withdrawn/Enrolment undone', 'gate 2: its Tentative Qualification is cancelled');
select is((select count(*)::int from public.qualification_tasks t join public.intake_enrolments e on e.id = t.enrolment_id where e.application_id = 'a7000000-0000-0000-0000-000000000003'), 0, 'gate 2: quietly (no PRISMS or refund task)');
-- 4. Active needs this application's own Qualification, not any placement of the student in the course
select set_config('rto.auto_place', 'on', true);
insert into public.intake_enrolments(intake_id, student_id, enrolment_type, status, enrolled_on, study_reason_code) values ('f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000012', 'CoE', 'active', pg_temp.today(), '12');
select set_config('rto.auto_place', 'off', true);
select set_config('qualification.sync', 'on', true);
select ok(pg_temp.try($$update public.enrollment_applications set status = 'active' where id = 'a7000000-0000-0000-0000-000000000002'$$) like 'refused:%no Qualification In Progress%', 'gate 4: a placement without this application does not make it Active');
select set_config('qualification.sync', '', true);
select is((select count(*)::int from public.intake_enrolment_status_history where enrolment_id = pg_temp.qid() and to_status = 'withdrawn' and reason = 'Application Withdrawn'), 1, 'gate 3: the cancellation is in the history');
-- ---------------------------------------------------------------- QUALIFICATION-LINK (20261128005517): every Qualification has its application
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e6000000-0000-0000-0000-000000000013', 'c6000000-0000-0000-0000-000000000001', 'Zz Quest', 'q.student3@example.test'),
 ('e6000000-0000-0000-0000-000000000014', 'c6000000-0000-0000-0000-000000000001', 'Zz Quill Two', 'q.student4@example.test');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id in ('e6000000-0000-0000-0000-000000000013', 'e6000000-0000-0000-0000-000000000014');
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference)
values ('a7000000-0000-0000-0000-000000000004', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000013', 'Zz Quest', 'q.student3@example.test', 'draft', '{"values": {"study_reason": "12"}}', 'ZZ-Q-4');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id)
values ('a7000000-0000-0000-0000-000000000004', 'course-q-test', 'Q101', 'Q Test Course', 'f6000000-0000-0000-0000-000000000001');
set local session_replication_role = replica;
update public.enrollment_applications set status = 'offer_accepted' where id = 'a7000000-0000-0000-0000-000000000004';
set local session_replication_role = origin;
select public.qualification_open_task('place_manually', 'course-q-test', null, 'a7000000-0000-0000-0000-000000000004', 'e6000000-0000-0000-0000-000000000013', 'Place student manually', 'test', pg_temp.today());
-- 5. Re-add to intake links the Qualification and closes the task
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try($$select public.rto_staff_place('f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000013', 'CoE', pg_temp.today(), 'Re-add test')$$), 'ok', 'gate 5: Re-add to intake places the student');
select pg_temp.as_postgres();
select is((select application_id from public.intake_enrolments where student_id = 'e6000000-0000-0000-0000-000000000013'), 'a7000000-0000-0000-0000-000000000004'::uuid, 'gate 5: the Qualification is linked to the student''s application for the course');
select is((select status || '/' || closed_note from public.qualification_tasks where application_id = 'a7000000-0000-0000-0000-000000000004' and kind = 'place_manually'), 'done/Placed by hand: Re-add test', 'gate 5: its Place student manually task is closed');
-- gate 1 is direction-aware: the linked application still moves forward, never back
select is(pg_temp.try($$update public.enrollment_applications set status = 'coe_issued' where id = 'a7000000-0000-0000-0000-000000000004'$$), 'ok', 'gate 1: a linked application still moves forward');
select ok(pg_temp.try($$update public.enrollment_applications set status = 'offer_issued' where id = 'a7000000-0000-0000-0000-000000000004'$$) like 'refused:%cancel the Qualification first%', 'gate 1: but never back');
update public.enrollment_applications set status = 'enrolled' where id = 'a7000000-0000-0000-0000-000000000004';
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000004'), 'active', 'gate 5: Enrolled with its Qualification already In Progress becomes Active');
select is((select count(*)::int from public.intake_enrolments where application_id = 'a7000000-0000-0000-0000-000000000004'), 1, 'gate 5: no second Qualification is created');
-- 10. a student whose only application for the course was rejected: the direct application is made and linked
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference)
values ('a7000000-0000-0000-0000-000000000005', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000014', 'Zz Quill Two', 'q.student4@example.test', 'draft', '{"values": {"study_reason": "12"}}', 'ZZ-Q-5');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id)
values ('a7000000-0000-0000-0000-000000000005', 'course-q-test', 'Q101', 'Q Test Course', 'f6000000-0000-0000-0000-000000000001');
set local session_replication_role = replica;
update public.enrollment_applications set status = 'rejected' where id = 'a7000000-0000-0000-0000-000000000005';
set local session_replication_role = origin;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try($$select public.rto_staff_place('f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000014', 'CoE', pg_temp.today(), 'No open application')$$), 'ok', 'gate 10: a student whose only application was rejected is placed');
select pg_temp.as_postgres();
select is((select a.source from public.intake_enrolments e join public.enrollment_applications a on a.id = e.application_id where e.student_id = 'e6000000-0000-0000-0000-000000000014'),
  'direct enrolment', 'gate 10: the Qualification is linked to a new direct application, not the rejected one');
-- STAFF-PLACED-ACTIVE (owner 2026-12-13): an aXcelerate student's own draft (no course yet) takes the course and becomes Active when staff place them
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e6000000-0000-0000-0000-000000000015', 'c6000000-0000-0000-0000-000000000001', 'Zz Quark', 'q.student5@example.test');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', 'Zz', 'last_name', 'Quark')
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id = 'e6000000-0000-0000-0000-000000000015';
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, source, data, reference)
values ('a7000000-0000-0000-0000-000000000006', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000015', 'Zz Quark', 'q.student5@example.test', 'draft', 'axcelerate', '{"values": {"study_reason": "12"}}', 'ZZ-Q-6');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try($$select public.rto_staff_place('f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000015', 'CoE', pg_temp.today(), 'aXcelerate student')$$), 'ok', 'STAFF-PLACED-ACTIVE the aXcelerate student is placed');
select pg_temp.as_postgres();
select is((select application_id from public.intake_enrolments where student_id = 'e6000000-0000-0000-0000-000000000015'), 'a7000000-0000-0000-0000-000000000006'::uuid,
  'STAFF-PLACED-ACTIVE the Qualification uses the student''s aXcelerate application (no second draft)');
select is((select status from public.enrollment_applications where id = 'a7000000-0000-0000-0000-000000000006'), 'active', 'STAFF-PLACED-ACTIVE the aXcelerate application is Active');

-- ---------------------------------------------------------------- MONITORING (20261128010517)
-- gate 9: the resume date has come -> Resume or extend
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try($$select public.qualification_set_status((select id from public.intake_enrolments where student_id = 'e6000000-0000-0000-0000-000000000013'), 'deferred', 'Student request', null, null, pg_temp.today() + 30)$$), 'ok', 'gate 9: a deferral whose resume date has passed');
select pg_temp.as_postgres();
-- STATUS-DATES: a resume date can't be set before the effective date, so the passed resume date is made here
update public.intake_enrolments set resume_date = pg_temp.today() - 1 where student_id = 'e6000000-0000-0000-0000-000000000013';
select is((public.qualification_daily() ->> 'resumeChecks')::int, 1, 'gate 9: the daily job finds it');
select is((select title from public.qualification_tasks where kind = 'resume_check' and student_id = 'e6000000-0000-0000-0000-000000000013'), 'Resume or extend', 'gate 9: a Resume or extend task');
select is((public.qualification_daily() ->> 'resumeChecks')::int, 0, 'gate 9: once per resume date');
-- the consistency check lists the mismatches
select ok(exists (select 1 from public.qualification_consistency_problems() where code = 'QUAL-NO-APP' and student_id = 'e6000000-0000-0000-0000-000000000012'), 'check: a live Qualification with no application is listed');
select ok(exists (select 1 from public.qualification_consistency_problems() where code = 'QUAL-RESUME-PASSED' and student_id = 'e6000000-0000-0000-0000-000000000013'), 'check: a passed resume date is listed');
select ok(not exists (select 1 from public.qualification_consistency_problems() where application_id = 'a7000000-0000-0000-0000-000000000004' and code like 'APP-%'), 'check: an application in step is not listed');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok((public.qualification_consistency() ->> 'count')::int >= 2, 'check: staff see the out-of-step count');
select pg_temp.as_postgres();
-- ---------------------------------------------------------------- SIGNUP-PHONE-OPTIONAL + MY-QUALIFICATION (20261128011517)
insert into public.agencies(name, code, status, is_direct) select 'ZZ Direct', 'ZZ-DIRECT', 'Active', true where not exists (select 1 from public.agencies where is_direct and status = 'Active');
select is(pg_temp.try($$select public.portal_self_register('student', '{"email": "zz.nophone@example.test", "phone": ""}'::jsonb)$$), 'ok', 'signup: a student signs up without a mobile number');
select is((select phone is null from public.enrollment_students where email = 'zz.nophone@example.test'), true, 'signup: no mobile is stored as empty (null), never junk');
select is(pg_temp.try($$select public.portal_self_register('student', '{"email": "zz.nophone2@example.test", "phone": ""}'::jsonb)$$), 'ok', 'signup: a second student without a mobile is not a duplicate');
insert into public.enrollment_students(agency_id, full_name, email, phone) select id, 'Zz Existing', 'zz.existing@example.test', '+61412345678' from public.agencies where is_direct and status = 'Active' limit 1;
select ok(pg_temp.try($$select public.portal_self_register('student', '{"email": "zz.existing@example.test", "phone": "+61499999999"}'::jsonb)$$) like 'refused:%mobile number does not match%', 'signup: a given mobile must still match an existing record');
select is(pg_temp.try($$select public.portal_self_register('student', '{"email": "zz.existing@example.test", "phone": ""}'::jsonb)$$), 'ok', 'signup: an existing record is claimed by email (the emailed code proves it)');
-- My qualification: the signed-in student sees their own Qualification and opens its documents
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d6000000-0000-0000-0000-000000000011', 'a6000000-0000-0000-0000-000000000011', 'Zz Quinn', 'q.student1@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d6000000-0000-0000-0000-000000000011', 'c6000000-0000-0000-0000-000000000001', 'student', 'e6000000-0000-0000-0000-000000000011');
create temp table qdoc as select d.id from public.intake_enrolment_documents d where d.enrolment_id = pg_temp.qid() and d.kind = 'coe';
grant all on qdoc to public;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000011');
select is((public.portal_my_qualifications() -> 0 ->> 'courseCode'), 'Q101', 'my qualification: the student sees their Qualification');
select ok(not (public.portal_my_qualifications() -> 0 ? 'reason') and not (public.portal_my_qualifications() -> 0 ? 'note'), 'my qualification: no reasons or internal notes');
select is(pg_temp.try($$select public.qualification_document_get((select id from qdoc))$$), 'ok', 'my qualification: the student opens their CoE copy');
select pg_temp.as_postgres();
-- ---------------------------------------------------------------- STATUS-OVERRIDES (20261128012517): the Admin overrides follow the proper path
select is((select count(*)::int from public.application_status_transitions where action_key like 'set\_%' and action_key <> 'set_active' and is_active
  and (to_status in ('coe_issued', 'enrolled', 'active', 'under_review', 'completed') or from_status in ('coe_issued', 'enrolled', 'active', 'completed'))), 0,
  'overrides: none into CoE issued / Enrolled / Active / Under review, none out of CoE issued / Enrolled / Active (Admin Set to Active excepted: MANUAL-SET-ACTIVE 20261203150000)');
select ok((select count(*) from public.application_status_transitions where action_key like 'set\_%' and is_active and from_status = 'submitted' and to_status = 'draft') = 1,
  'overrides: corrections between the early statuses stay');
select ok(exists (select 1 from public.application_status_transitions where action_key = 'issue_coe' and is_active) and exists (select 1 from public.application_status_transitions where action_key = 'enrol' and is_active),
  'overrides: Issue CoE / VoE and Mark as enrolled stay the way forward');
-- ---------------------------------------------------------------- INDUCTION-START-FAST (20261217320000): starting the Qualification places the student the fast way
select ok((select prosrc from pg_proc where oid = 'public.qualification_start_due(uuid)'::regprocedure) ~ 'lms\.soft_sync_defer' and (select prosrc from pg_proc where oid = 'public.qualification_start_due(uuid)'::regprocedure) ~ 'lms\.prereq_sync_later' and (select prosrc from pg_proc where oid = 'public.qualification_start_due(uuid)'::regprocedure) ~ 'batch_soft_sync',
  'induction start: PreReq runs queued, batch re-checks once at the end (as Add to batch)');
-- ---------------------------------------------------------------- MULTI-COURSE MC-1 (20261223230000): one course runs at a time
select pg_temp.as_postgres();
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values
 ('course-q-mc2', 'q-mc2-course', 'Q201', 'Q Second Course', 'Draft', 'Face to Face', '0403', '331212', 'Certificate IV');
insert into public.cms_course_units(id, course_id, code, name) values ('unit-q-mc2-1', 'course-q-mc2', 'QM1', 'Lead a team');
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('f6000000-0000-0000-0000-000000000031', 'course-q-mc2', pg_temp.today() + 320, pg_temp.today() + 700, 'Q2 later');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('f6000000-0000-0000-0000-000000000031', 'unit-q-mc2-1', pg_temp.today() + 320, pg_temp.today() + 700);
update public.course_intakes set classroom_id = (select x.classroom_id from public.course_intakes x where x.classroom_id is not null limit 1)
 where id = 'f6000000-0000-0000-0000-000000000031' and exists (select 1 from public.course_intakes x where x.classroom_id is not null);
insert into public.course_fee_items(course_id, item_type, label, amount_cents) values ('course-q-mc2', 'tuition', 'Tuition', 900000);
insert into public.course_trainers(course_id, staff_id, status, source) values ('course-q-mc2', '7f000000-0000-0000-0000-0000000000a1', 'confirmed', 'manual');
insert into public.course_default_rooms(course_id, room_id) select 'course-q-mc2', k.id from public.classrooms k where k.is_active order by k.name limit 1;
update public.cms_courses set status = 'Published' where id = 'course-q-mc2';
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e6000000-0000-0000-0000-000000000031', 'c6000000-0000-0000-0000-000000000001', 'Zz Multi', 'q.multi1@example.test'),
 ('e6000000-0000-0000-0000-000000000032', 'c6000000-0000-0000-0000-000000000001', 'Zz Multi Two', 'q.multi2@example.test'),
 ('e6000000-0000-0000-0000-000000000033', 'c6000000-0000-0000-0000-000000000001', 'Zz Multi Three', 'q.multi3@example.test');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', split_part(full_name, ' ', 1), 'last_name', split_part(full_name, ' ', 2))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id in ('e6000000-0000-0000-0000-000000000031', 'e6000000-0000-0000-0000-000000000032', 'e6000000-0000-0000-0000-000000000033');
select set_config('rto.auto_place', 'on', true);
insert into public.intake_enrolments(id, intake_id, student_id, enrolment_type, status, enrolled_on, study_reason_code) values
 ('d6000000-0000-0000-0000-000000000031', 'f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000031', 'CoE', 'active', pg_temp.today(), '12'),
 ('d6000000-0000-0000-0000-000000000032', 'f6000000-0000-0000-0000-000000000031', 'e6000000-0000-0000-0000-000000000031', 'CoE', 'tentative', pg_temp.today(), '12');
select set_config('rto.auto_place', 'off', true);
-- MC-4: the second course is a later course: an Admin starts it (Start next course), with its payment plan and training plan in place
insert into public.student_payment_plans(student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status)
 values ('e6000000-0000-0000-0000-000000000031', 'd6000000-0000-0000-0000-000000000032', 'course-q-mc2', 'ZZ MC1 plan', 900000, pg_temp.today() + 320, 'active');
insert into public.student_training_plans(intake_enrolment_id, student_id, version, status, units, change_note)
 values ('d6000000-0000-0000-0000-000000000032', 'e6000000-0000-0000-0000-000000000031', 1, 'allocated', '[]', 'ZZ MC1');
create function pg_temp.mc_start(p uuid) returns text language plpgsql as $$ declare r text; begin perform set_config('qualification.mc_start_next', 'on', true);
  r := pg_temp.try(format('update public.intake_enrolments set status = %L where id = %L', 'active', p)); perform set_config('qualification.mc_start_next', '', true); return r; end $$;
create function pg_temp.mc_first(p_status text, p_owed bigint) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  update public.intake_enrolments set status = p_status where id = 'd6000000-0000-0000-0000-000000000031';
  delete from public.student_invoices where intake_enrolment_id = 'd6000000-0000-0000-0000-000000000031';
  if p_owed > 0 then
    insert into public.student_invoices(student_id, intake_enrolment_id, course_id, kind, total_cents, paid_cents, balance_cents, due_date, invoice_number)
    values ('e6000000-0000-0000-0000-000000000031', 'd6000000-0000-0000-0000-000000000031', 'course-q-test', 'tuition', p_owed, 0, p_owed, pg_temp.today() + 5, 'ZZ-MC-1');
  end if;
  set local session_replication_role = origin;
end $$;
select ok(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032') = 'refused: Q Second Course can''t start yet: Q Test Course is not finished (still In Progress).',
  'MC-1: a direct database attempt to run a second course while the first runs is refused, with one clear message');
select set_config('rto.auto_place', 'on', true);
select is(pg_temp.try($$insert into public.intake_enrolments(intake_id, student_id, enrolment_type, status, enrolled_on, study_reason_code) values ('f6000000-0000-0000-0000-000000000031', 'e6000000-0000-0000-0000-000000000033', 'CoE', 'active', pg_temp.today(), '12'), ('f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000033', 'CoE', 'active', pg_temp.today(), '12')$$),
  'refused: Q Test Course can''t start yet: Q Second Course is not finished (still In Progress).', 'MC-1: two running courses inserted at once are refused (one course at a time)');
select set_config('rto.auto_place', 'off', true);
select pg_temp.mc_first('deferred', 0);
select ok(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032') like 'refused:%Q Test Course is not finished (still Deferred).', 'MC-1: a Deferred first course still runs: the later one stays Tentative');
select pg_temp.mc_first('suspended', 0);
select ok(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032') like 'refused:%(still Suspended).', 'MC-1: a Suspended first course still runs');
select pg_temp.mc_first('active', 80000);
select ok(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032') like 'refused:%(still In Progress, $800 still owed).', 'MC-1: study not done and money owed: both parts shown');
select pg_temp.mc_first('completed', 80000);
select ok(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032') = 'refused: Q Second Course can''t start yet: Q Test Course is not finished (study done, $800 still owed).',
  'MC-1: study finished but money owed: the later course waits ("study done, $800 still owed")');
select is((select status from public.intake_enrolments where id = 'd6000000-0000-0000-0000-000000000032'), 'tentative', 'MC-1: it stays Tentative');
select pg_temp.mc_first('active', 0);
select ok(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032') like 'refused:%(still In Progress).', 'MC-1: money paid but study not done: the later course waits');
select pg_temp.mc_first('completed', 0);
select is(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032'), 'ok', 'MC-1: study done and every invoice paid: the later course may start');
-- a first course Cancelled after it ran: only an RTO Manager starts the later one, with a reason
set local session_replication_role = replica;
update public.intake_enrolments set status = 'tentative' where id = 'd6000000-0000-0000-0000-000000000032';
update public.intake_enrolments set status = 'withdrawn' where id = 'd6000000-0000-0000-0000-000000000031';
set local session_replication_role = origin;
select ok(pg_temp.mc_start('d6000000-0000-0000-0000-000000000032') = 'refused: Q Second Course can''t start yet: Q Test Course was cancelled. An RTO Manager can start it with a reason.',
  'MC-1: after a cancelled course that ran, the later one needs an RTO Manager');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_start_later('d6000000-0000-0000-0000-000000000032', 'Started before the commencement date', 'Student moved up a level')$$) like 'refused: Only an RTO Manager%',
  'MC-1: staff who are not an RTO Manager cannot start it');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok((public.qualification_get('d6000000-0000-0000-0000-000000000032') -> 'startCheck' ->> 'canOverride')::boolean, 'MC-1: the record tells an RTO Manager they can start it with a reason');
select ok(pg_temp.try($$select public.qualification_start_later('d6000000-0000-0000-0000-000000000032', 'Started before the commencement date', 'no')$$) like 'refused: Say why%',
  'MC-1: the RTO Manager''s reason is required');
select is(pg_temp.try($$select public.qualification_start_later('d6000000-0000-0000-0000-000000000032', 'Started before the commencement date', 'Student moved up a level')$$), 'ok',
  'MC-1: an RTO Manager starts the later course with a reason');
select pg_temp.as_postgres();
select ok((select status = 'active' and status_note like '%Started after a cancelled course (RTO Manager): Student moved up a level%' from public.intake_enrolments where id = 'd6000000-0000-0000-0000-000000000032'),
  'MC-1: the reason is kept on the Qualification');
-- a course Cancelled before it ever ran does not hold the next one back
select set_config('rto.auto_place', 'on', true);
insert into public.intake_enrolments(id, intake_id, student_id, enrolment_type, status, enrolled_on, study_reason_code) values
 ('d6000000-0000-0000-0000-000000000033', 'f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000032', 'CoE', 'tentative', pg_temp.today(), '12'),
 ('d6000000-0000-0000-0000-000000000034', 'f6000000-0000-0000-0000-000000000031', 'e6000000-0000-0000-0000-000000000032', 'CoE', 'tentative', pg_temp.today(), '12');
select set_config('rto.auto_place', 'off', true);
set local session_replication_role = replica;
update public.intake_enrolments set status = 'withdrawn' where id = 'd6000000-0000-0000-0000-000000000033';
set local session_replication_role = origin;
insert into public.student_payment_plans(student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status)
 values ('e6000000-0000-0000-0000-000000000032', 'd6000000-0000-0000-0000-000000000034', 'course-q-mc2', 'ZZ MC1 plan 2', 900000, pg_temp.today() + 320, 'active');
insert into public.student_training_plans(intake_enrolment_id, student_id, version, status, units, change_note)
 values ('d6000000-0000-0000-0000-000000000034', 'e6000000-0000-0000-0000-000000000032', 1, 'allocated', '[]', 'ZZ MC1');
select is(pg_temp.mc_start('d6000000-0000-0000-0000-000000000034'), 'ok', 'MC-1: a course cancelled before it ever ran does not hold the next one back');
-- induction / scheduling: only the first course starts; a later one is skipped (stays Tentative), never an error
select set_config('rto.auto_place', 'on', true);
insert into public.intake_enrolments(id, intake_id, student_id, enrolment_type, status, enrolled_on, study_reason_code) values
 ('d6000000-0000-0000-0000-000000000035', 'f6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000033', 'CoE', 'tentative', pg_temp.today(), '12'),
 ('d6000000-0000-0000-0000-000000000036', 'f6000000-0000-0000-0000-000000000031', 'e6000000-0000-0000-0000-000000000033', 'CoE', 'tentative', pg_temp.today(), '12');
select set_config('rto.auto_place', 'off', true);
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference)
values ('a7000000-0000-0000-0000-000000000031', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-000000000033', 'Zz Multi Three', 'q.multi3@example.test', 'awaiting_induction', '{"values": {}}', 'ZZ-MC-3');
update public.intake_enrolments set application_id = 'a7000000-0000-0000-0000-000000000031' where id in ('d6000000-0000-0000-0000-000000000035', 'd6000000-0000-0000-0000-000000000036');
insert into public.application_inductions(application_id, inducted_on, completed_at, completed_by_name) values ('a7000000-0000-0000-0000-000000000031', pg_temp.today(), now(), 'ZZ');
set local session_replication_role = origin;
select is(jsonb_array_length(skyline_private.induction_setup('a7000000-0000-0000-0000-000000000031') -> 'qualifications'), 1, 'MC-1: the induction asks for the plans of the first course only');
select is(public.qualification_start_due('d6000000-0000-0000-0000-000000000036'), 0, 'MC-1: the later course is not started before the first (skipped, no error)');
select is(public.qualification_start_due('d6000000-0000-0000-0000-000000000035'), 1, 'MC-1: the first course starts');
select is(public.qualification_start_due(null::uuid) >= 0 and (select status from public.intake_enrolments where id = 'd6000000-0000-0000-0000-000000000036') = 'tentative', true,
  'MC-1: a run of the scheduler leaves the later course Tentative (no second start, no error)');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(public.qualification_get('d6000000-0000-0000-0000-000000000036') -> 'startCheck' ->> 'message', 'Q Second Course can''t start yet: Q Test Course is not finished (still In Progress).',
  'MC-1: the record says what the Tentative course waits for');
select pg_temp.as_postgres();
select ok(pg_get_functiondef('public.axcelerate_import_qualification(uuid, uuid, uuid, uuid, jsonb, uuid)'::regprocedure) like '%Imported as Tentative%course_waiting%',
  'MC-1: the aXcelerate import keeps a course that may not start yet Tentative and flags it (never fails)');
select is(pg_temp.try($$insert into public.qualification_tasks(kind, title, student_id, status) values ('course_waiting', 'Course waiting', 'e6000000-0000-0000-0000-000000000033', 'open')$$), 'ok',
  'MC-1: "Course waiting" is a task kind');
-- ---------------------------------------------------------------- MULTI-COURSE MC-3 (20261223270000): fees with several courses
-- Owner's worked example: Cert III 250 application + 750 material (+ 12,000 tuition); Cert IV 500 material (+ 6,000); Graduate Diploma 1,000 material (+ 9,000)
select pg_temp.as_postgres();
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values
 ('course-q-mc3a', 'q-mc3a', 'Q3A', 'Q Cert III', 'Published', 'Face to Face', '0403', '331212', 'Certificate III'), ('course-q-mc3b', 'q-mc3b', 'Q3B', 'Q Cert IV', 'Published', 'Face to Face', '0403', '331212', 'Certificate IV'),
 ('course-q-mc3c', 'q-mc3c', 'Q3C', 'Q Graduate Diploma', 'Published', 'Face to Face', '0403', '331212', 'Graduate Diploma'), ('course-q-mc3d', 'q-mc3d', 'Q3D', 'Q No Material', 'Published', 'Face to Face', '0403', '331212', 'Diploma');
update public.cms_courses set duration = '40 weeks' where id in ('course-q-mc3a', 'course-q-mc3b', 'course-q-mc3c', 'course-q-mc3d');
insert into public.course_fee_items(course_id, item_type, label, amount_cents, gst_treatment) values
 ('course-q-mc3a', 'application', 'Application fee', 25000, 'gst_free'), ('course-q-mc3a', 'material', 'Material fee', 75000, 'gst_free'), ('course-q-mc3a', 'tuition', 'Tuition', 1200000, 'gst_free'),
 ('course-q-mc3b', 'material', 'Material fee', 50000, 'gst_free'), ('course-q-mc3b', 'tuition', 'Tuition', 600000, 'gst_free'),
 ('course-q-mc3c', 'material', 'Material fee', 100000, 'gst_free'), ('course-q-mc3c', 'tuition', 'Tuition', 900000, 'gst_free'),
 ('course-q-mc3d', 'tuition', 'Tuition', 500000, 'gst_free');
insert into public.course_intakes(id, course_id, start_date, end_date, label) values
 ('f6000000-0000-0000-0000-0000000003a1', 'course-q-mc3a', pg_temp.today() - 10, pg_temp.today() + 300, 'Q3A'),
 ('f6000000-0000-0000-0000-0000000003b1', 'course-q-mc3b', pg_temp.today() + 310, pg_temp.today() + 600, 'Q3B'),
 ('f6000000-0000-0000-0000-0000000003c1', 'course-q-mc3c', pg_temp.today() + 610, pg_temp.today() + 900, 'Q3C'),
 ('f6000000-0000-0000-0000-0000000003d1', 'course-q-mc3d', pg_temp.today() + 320, pg_temp.today() + 1200, 'Q3D');
-- three students: one, two and three courses, each through one application
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e6000000-0000-0000-0000-0000000003e1', 'c6000000-0000-0000-0000-000000000001', 'Zz One Course', 'q.mc3one@example.test'),
 ('e6000000-0000-0000-0000-0000000003e2', 'c6000000-0000-0000-0000-000000000001', 'Zz Two Courses', 'q.mc3two@example.test'),
 ('e6000000-0000-0000-0000-0000000003e3', 'c6000000-0000-0000-0000-000000000001', 'Zz Three Courses', 'q.mc3three@example.test');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, status) values
 ('a6000000-0000-0000-0000-0000000003e1', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-0000000003e1', 'offer_accepted'),
 ('a6000000-0000-0000-0000-0000000003e2', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-0000000003e2', 'offer_accepted'),
 ('a6000000-0000-0000-0000-0000000003e3', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-0000000003e3', 'offer_accepted');
insert into public.enrollment_application_courses(application_id, course_id, intake_id, created_at)
select a, c, i, now() + (n || ' seconds')::interval from (values
 ('a6000000-0000-0000-0000-0000000003e1'::uuid, 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000003a1'::uuid, 1),
 ('a6000000-0000-0000-0000-0000000003e2', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000003a1', 1), ('a6000000-0000-0000-0000-0000000003e2', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', 2),
 ('a6000000-0000-0000-0000-0000000003e3', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000003a1', 1), ('a6000000-0000-0000-0000-0000000003e3', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', 2),
 ('a6000000-0000-0000-0000-0000000003e3', 'course-q-mc3c', 'f6000000-0000-0000-0000-0000000003c1', 3)) v(a, c, i, n);
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on, application_id, course_start_date, course_end_date)
select ('d6000000-0000-0000-0000-0000000003' || x)::uuid, i.id, ('e6000000-0000-0000-0000-0000000003e' || left(x, 1))::uuid, i.course_id, 'CoE',
       case when right(x, 1) = 'a' then 'active' else 'tentative' end, pg_temp.today(), ('a6000000-0000-0000-0000-0000000003e' || left(x, 1))::uuid, i.start_date, i.end_date
  from (values ('1a'), ('2a'), ('2b'), ('3a'), ('3b'), ('3c')) v(x) join public.course_intakes i on i.id = ('f6000000-0000-0000-0000-0000000003' || right(x, 1) || '1')::uuid;
set local session_replication_role = origin;
select is((select string_agg(code || ':' || enrol_cents || '+' || material_cents, ',') from public.initial_fee_amounts('a6000000-0000-0000-0000-0000000003e3')), 'Q3A:25000+75000',
  'MC-3: initial fees cover the first course only (application 250 + material 750)');
select is((select sum(public.initial_fees_issue(a))::int from unnest(array['a6000000-0000-0000-0000-0000000003e1', 'a6000000-0000-0000-0000-0000000003e2', 'a6000000-0000-0000-0000-0000000003e3']::uuid[]) a), 3,
  'MC-3: one initial-fees invoice per application');
select is((select string_agg(distinct v.total_cents::text, ',') from public.student_invoices v where v.application_id::text like 'a6000000-0000-0000-0000-0000000003e%' and v.initial_fee), '100000',
  'MC-3: each application pays 1,000 at the start (the first course''s application + material)');
select is((select count(*)::int from public.qualification_later_fees where student_id = 'e6000000-0000-0000-0000-0000000003e1'), 0, 'MC-3: one course: no later fee');
select is((select string_agg(c.code || ':' || l.amount_cents || ':' || l.state, ',' order by c.code) from public.qualification_later_fees l join public.cms_courses c on c.id = l.course_id
  where l.student_id = 'e6000000-0000-0000-0000-0000000003e3'), 'Q3B:50000:waiting_offer,Q3C:100000:waiting_offer', 'MC-3: three courses: Cert IV 500 and Graduate Diploma 1,000 prepared, waiting for the signed offer');
select is((select count(*)::int from public.qualification_later_fees where student_id = 'e6000000-0000-0000-0000-0000000003e2'), 1, 'MC-3: two courses: one later fee');
select is((select skyline_private.mc_later_fee_prepare(('d6000000-0000-0000-0000-0000000003' || x)::uuid) from (values ('3b')) v(x)), false, 'MC-3: a later fee is prepared once');
-- waiting for the signed offer: nothing is invoiced, even when due
set local session_replication_role = replica;
update public.intake_enrolments set status = 'completed', actual_completion_date = pg_temp.today() - 2 where id = ('d6000000-0000-0000-0000-0000000003' || '3a')::uuid;
update public.intake_enrolments set course_start_date = pg_temp.today() - 5 where id = ('d6000000-0000-0000-0000-0000000003' || '3b')::uuid;
set local session_replication_role = origin;
select is(public.qualification_later_fees_tick() ->> 'invoiced', '0', 'MC-3: a fee waiting for the signed offer is never invoiced (no link, email or reminder)');
select is(skyline_private.mc_later_fees_schedule(array['d6000000-0000-0000-0000-0000000003' || '3b', 'd6000000-0000-0000-0000-0000000003' || '3c']::uuid[]), 2, 'MC-3: the signed offer schedules the later fees');
select is(skyline_private.mc_later_fee_due(('d6000000-0000-0000-0000-0000000003' || '3b')::uuid), pg_temp.today() - 2, 'MC-3: due the later of "the course before is completed" and "this course starts"');
select is(skyline_private.mc_later_fee_due(('d6000000-0000-0000-0000-0000000003' || '3c')::uuid), null::date, 'MC-3: no due date while the course before it is not completed');
select is(public.qualification_later_fees_tick() ->> 'invoiced', '1', 'MC-3: on its due date the daily task invoices the fee');
select is((select v.total_cents || ':' || v.due_date::text || ':' || v.description from public.qualification_later_fees l join public.student_invoices v on v.id = l.invoice_id
  where l.enrolment_id = ('d6000000-0000-0000-0000-0000000003' || '3b')::uuid), '50000:' || (pg_temp.today() - 2)::text || ':Material fee · Q3B', 'MC-3: the invoice is the Cert IV material fee, due on the due date');
select is(public.qualification_later_fees_tick() ->> 'invoiced', '0', 'MC-3: invoiced once');
-- later: Cert IV completed 5 days before the Graduate Diploma starts -> due on the start date
set local session_replication_role = replica;
update public.intake_enrolments set status = 'completed', actual_completion_date = pg_temp.today() - 1 where id = ('d6000000-0000-0000-0000-0000000003' || '3b')::uuid;
set local session_replication_role = origin;
select is(skyline_private.mc_later_fee_due(('d6000000-0000-0000-0000-0000000003' || '3c')::uuid), pg_temp.today() + 610, 'MC-3: completed before the next start: due when the next course starts');
-- no material fee: no $0 invoice, and the screen says it is not set
set local session_replication_role = replica;
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date)
 values ('d6000000-0000-0000-0000-0000000003d4', 'f6000000-0000-0000-0000-0000000003d1', 'e6000000-0000-0000-0000-0000000003e3', 'course-q-mc3d', 'CoE', 'tentative', pg_temp.today(), pg_temp.today() + 910);
set local session_replication_role = origin;
select is(skyline_private.mc_later_fee_prepare('d6000000-0000-0000-0000-0000000003d4'), true, 'MC-3: a course added after the others is a later course');
select is((select coalesce(amount_cents, 0) from public.qualification_later_fees where enrolment_id = 'd6000000-0000-0000-0000-0000000003d4'), 0::bigint, 'MC-3: no material fee: nothing to charge (no $0 invoice)');
select is(skyline_private.mc_later_fee_json('d6000000-0000-0000-0000-0000000003d4') ->> 'missing', 'true', 'MC-3: ...and the record says the material fee is not set');
-- a course cancelled before its fee is due: cancelled, never invoiced
set local session_replication_role = replica;
update public.intake_enrolments set status = 'withdrawn' where id = ('d6000000-0000-0000-0000-0000000003' || '2b')::uuid;
set local session_replication_role = origin;
select is(public.qualification_later_fees_tick() ->> 'cancelled', '1', 'MC-3: a cancelled course''s later fee is cancelled');
-- the staff record shows it; clients cannot read the table or run the task
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(public.qualification_get(('d6000000-0000-0000-0000-0000000003' || '3c')::uuid) -> 'laterFee' ->> 'state', 'scheduled', 'MC-3: the Qualification record shows the later fee');
select ok(pg_temp.try('select count(*) from public.qualification_later_fees') like 'refused%', 'MC-3: signed-in users cannot read the later fees table directly');
select ok(pg_temp.try('select public.qualification_later_fees_tick()') like 'refused%', 'MC-3: signed-in users cannot run the daily task');
select pg_temp.as_postgres();
-- ---------------------------------------------------------------- MULTI-COURSE MC-4 (20261223280000): induction and start of a later course
select pg_temp.as_postgres();
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e6000000-0000-0000-0000-0000000004e1', 'c6000000-0000-0000-0000-000000000001', 'Zz Package Four', 'q.mc4@example.test'),
 ('e6000000-0000-0000-0000-0000000004e2', 'c6000000-0000-0000-0000-000000000001', 'Zz Package Five', 'q.mc5@example.test');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, status) values
 ('a6000000-0000-0000-0000-0000000004e1', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-0000000004e1', 'enrolled'),
 ('a6000000-0000-0000-0000-0000000004e2', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-0000000004e2', 'enrolled');
insert into public.enrollment_application_courses(application_id, course_id, intake_id, created_at) values
 ('a6000000-0000-0000-0000-0000000004e1', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000003a1', now()), ('a6000000-0000-0000-0000-0000000004e1', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', now() + interval '1 second'),
 ('a6000000-0000-0000-0000-0000000004e2', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000003a1', now()), ('a6000000-0000-0000-0000-0000000004e2', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', now() + interval '1 second');
insert into public.application_inductions(application_id, inducted_on, completed_at) values
 ('a6000000-0000-0000-0000-0000000004e1', pg_temp.today() - 9, now()), ('a6000000-0000-0000-0000-0000000004e2', pg_temp.today() - 9, now());
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on, application_id, course_start_date, course_end_date, coe_number) values
 ('d6000000-0000-0000-0000-0000000004a1', 'f6000000-0000-0000-0000-0000000003a1', 'e6000000-0000-0000-0000-0000000004e1', 'course-q-mc3a', 'CoE', 'active', pg_temp.today() - 10, 'a6000000-0000-0000-0000-0000000004e1', pg_temp.today() - 10, pg_temp.today() + 300, 'E4A'),
 ('d6000000-0000-0000-0000-0000000004b1', 'f6000000-0000-0000-0000-0000000003b1', 'e6000000-0000-0000-0000-0000000004e1', 'course-q-mc3b', 'CoE', 'tentative', pg_temp.today() - 10, 'a6000000-0000-0000-0000-0000000004e1', pg_temp.today() + 310, pg_temp.today() + 600, null),
 ('d6000000-0000-0000-0000-0000000004a2', 'f6000000-0000-0000-0000-0000000003a1', 'e6000000-0000-0000-0000-0000000004e2', 'course-q-mc3a', 'CoE', 'active', pg_temp.today() - 10, 'a6000000-0000-0000-0000-0000000004e2', pg_temp.today() - 10, pg_temp.today() + 300, 'E5A'),
 ('d6000000-0000-0000-0000-0000000004b2', 'f6000000-0000-0000-0000-0000000003b1', 'e6000000-0000-0000-0000-0000000004e2', 'course-q-mc3b', 'CoE', 'tentative', pg_temp.today() - 10, 'a6000000-0000-0000-0000-0000000004e2', pg_temp.today() + 310, pg_temp.today() + 600, null);
set local session_replication_role = origin;
select skyline_private.mc_later_fee_prepare(x) from unnest(array['d6000000-0000-0000-0000-0000000004b1', 'd6000000-0000-0000-0000-0000000004b2']::uuid[]) x;
create temp table mc4_counts on commit drop as
  select (select count(*) from public.qualification_tasks where student_id = 'e6000000-0000-0000-0000-0000000004e1' and kind like 'induction%') induction_tasks,
         (select count(*) from public.notification_deliveries where event ~* 'induction') deliveries;
select is(public.qualification_waits_induction('a6000000-0000-0000-0000-0000000004e1'), false, 'MC-4: the completed induction counts for the later course of the package (nothing waits for a second induction)');
select ok(skyline_private.mc_is_later('d6000000-0000-0000-0000-0000000004b1') and not skyline_private.mc_is_later('d6000000-0000-0000-0000-0000000004a1'), 'MC-4: the second course of the package is a later course; the first is not');
-- nothing starts it by itself or by a plain status change
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try($$select public.qualification_start_next('d6000000-0000-0000-0000-0000000004b1', null)$$) like 'refused%Q Cert III is not finished%', 'MC-4: Start next course waits for the course before it');
-- the course before it is completed (nothing owed): one Next course ready task listing what is left
select pg_temp.as_postgres();
-- study done (written directly: the unit results are not what this case is about) with 800 still owed, then the last invoice is paid
set local session_replication_role = replica;
update public.intake_enrolments set status = 'completed', actual_completion_date = pg_temp.today() - 1 where id = 'd6000000-0000-0000-0000-0000000004a1';
insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, kind, total_cents, paid_cents, balance_cents, due_date, invoice_number)
 values ('e6000000-0000-0000-0000-0000000004f1', 'e6000000-0000-0000-0000-0000000004e1', 'd6000000-0000-0000-0000-0000000004a1', 'course-q-mc3a', 'tuition', 80000, 0, 80000, pg_temp.today(), 'ZZ-MC-4');
set local session_replication_role = origin;
select is(skyline_private.mc_next_ready_sweep('e6000000-0000-0000-0000-0000000004e1'), 0, 'MC-4: study done but money owed: no Next course ready task yet');
select set_config('skyline.payment_plan', 'on', true);
update public.student_invoices set paid_cents = 80000, balance_cents = 0 where id = 'e6000000-0000-0000-0000-0000000004f1';
select set_config('skyline.payment_plan', '', true);
select is((select count(*)::int from public.qualification_tasks where enrolment_id = 'd6000000-0000-0000-0000-0000000004b1' and kind = 'next_course_ready'), 1, 'MC-4: completing the course before it gives one Next course ready task');
select is((select detail from public.qualification_tasks where enrolment_id = 'd6000000-0000-0000-0000-0000000004b1' and kind = 'next_course_ready'),
  'Q Cert III is completed and paid. Left before it starts: Material fee: $500 not paid; Payment plan: not confirmed; Training plan: not allocated; Batch: not allocated; CoE: no CoE number yet.',
  'MC-4: the task lists what is left: material fee, payment plan, training plan, batch, CoE');
select is(skyline_private.mc_next_ready_sweep('e6000000-0000-0000-0000-0000000004e1'), 0, 'MC-4: one task only (the sweep adds no second)');
select is((select (public.multi_course_daily() ->> 'nextCourseReady')), '0', 'MC-4: the daily catch-up adds no second task either');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try($$select public.qualification_set_status('d6000000-0000-0000-0000-0000000004b1', 'active', 'Started before the commencement date', null, null)$$) like 'refused%later course: an Admin starts it with Start next course%',
  'MC-4: a later course cannot start through a plain status change');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_start_next('d6000000-0000-0000-0000-0000000004b1', null)$$) like 'refused%Only an Admin or RTO Manager%', 'MC-4: other staff cannot start the next course');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(public.qualification_get('d6000000-0000-0000-0000-0000000004b1') -> 'nextStart' ->> 'canStart', 'false', 'MC-4: the record shows it cannot start yet');
select is(pg_temp.try($$select public.qualification_start_next('d6000000-0000-0000-0000-0000000004b1', 'Started before the commencement date')$$), 'refused: Before Q Cert IV starts: confirm its payment plan and allocate its training plan.',
  'MC-4: payment plan confirmed and training plan allocated are required');
select pg_temp.as_postgres();
insert into public.student_payment_plans(student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status)
 values ('e6000000-0000-0000-0000-0000000004e1', 'd6000000-0000-0000-0000-0000000004b1', 'course-q-mc3b', 'ZZ MC4 plan', 600000, pg_temp.today() + 310, 'active');
insert into public.student_training_plans(intake_enrolment_id, student_id, application_id, version, status, units, change_note)
 values ('d6000000-0000-0000-0000-0000000004b1', 'e6000000-0000-0000-0000-0000000004e1', 'a6000000-0000-0000-0000-0000000004e1', 1, 'allocated', '[]', 'ZZ MC4');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(public.qualification_get('d6000000-0000-0000-0000-0000000004b1') -> 'nextStart' ->> 'canStart', 'true', 'MC-4: with both plans it can start');
select ok(pg_temp.try($$select public.qualification_start_next('d6000000-0000-0000-0000-0000000004b1', 'Started before the commencement date')$$) like 'refused%The material fee of $500 for Q Cert IV is not paid. Say why%',
  'MC-4: an unpaid material fee is a warning that needs a reason');
select ok(pg_temp.try($$select public.qualification_start_next('d6000000-0000-0000-0000-0000000004b1', 'Started before the commencement date', null, null, 'Paying it at orientation')$$) = 'ok', 'MC-4: with a reason the Admin starts it');
select is((select status from public.intake_enrolments where id = 'd6000000-0000-0000-0000-0000000004b1'), 'active', 'MC-4: the later course is In Progress');
select is((select status from public.qualification_tasks where enrolment_id = 'd6000000-0000-0000-0000-0000000004b1' and kind = 'next_course_ready'), 'done', 'MC-4: its Next course ready task is closed');
select ok(exists (select 1 from public.lms_audit_log l where l.entity_id = 'd6000000-0000-0000-0000-0000000004b1' and l.action = 'qualification_next_started' and l.reason like '%Paying it at orientation%'),
  'MC-4: the start and its fee reason are logged');
select pg_temp.as_postgres();
select is((select count(*) from public.qualification_tasks where student_id = 'e6000000-0000-0000-0000-0000000004e1' and kind like 'induction%'), (select induction_tasks from mc4_counts),
  'MC-4: no induction task for the later course');
select is((select count(*) from public.notification_deliveries where event ~* 'induction'), (select deliveries from mc4_counts), 'MC-4: no induction email or reminder was queued (the new course''s welcome is the only email)');
-- the course before it is extended, then deferred: the later course stays Tentative, one Review the dates task, nothing moves
update public.intake_enrolments set expected_end_date = pg_temp.today() + 330 where id = 'd6000000-0000-0000-0000-0000000004a2';
select is((select count(*)::int from public.qualification_tasks where enrolment_id = 'd6000000-0000-0000-0000-0000000004b2' and kind = 'course_dates_review' and status = 'open'), 0,
  'COURSE-END-DATE a longer timetable is no extension: the later course needs no review');
update public.intake_enrolments set course_end_date = pg_temp.today() + 330 where id = 'd6000000-0000-0000-0000-0000000004a2';
select is((select count(*)::int from public.qualification_tasks where enrolment_id = 'd6000000-0000-0000-0000-0000000004b2' and kind = 'course_dates_review' and status = 'open'), 1,
  'MC-4: extending the course before it tells an Admin to review the later course''s dates');
select pg_temp.try($$update public.intake_enrolments set status = 'deferred', resume_date = pg_temp.today() + 60 where id = 'd6000000-0000-0000-0000-0000000004a2'$$);
select is((select count(*)::int from public.qualification_tasks where enrolment_id = 'd6000000-0000-0000-0000-0000000004b2' and kind = 'course_dates_review' and status = 'open'), 1,
  'MC-4: one open review task at a time');
select is((select status || ':' || course_start_date::text from public.intake_enrolments where id = 'd6000000-0000-0000-0000-0000000004b2'), 'tentative:' || (pg_temp.today() + 310)::text,
  'MC-4: the later course stays Tentative and its dates do not move');
-- the last-instalment rule reads each course's own end
select ok((public.qualification_course_end_info('d6000000-0000-0000-0000-0000000004a1') ->> 'latestAllowed') is distinct from (public.qualification_course_end_info('d6000000-0000-0000-0000-0000000004b1') ->> 'latestAllowed'),
  'MC-4: each course''s plan has its own last-instalment date (its own course end)');
-- MULTI-COURSE MC-6 (owner 2026-12-23): Add another course (Admin / RTO Manager): summary, blocks, warnings, no application, no email;
-- cancel a course added by mistake.
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into public.agencies(id, name, code, status) values ('c6000000-0000-0000-0000-000000000062', 'Q Agency No Agreement', 'Q-AG-NA', 'Active');
update public.agencies set status = 'Active' where id = 'c6000000-0000-0000-0000-000000000001';
insert into public.acm_agreements(agency_id, version, base_status, start_date) values ('c6000000-0000-0000-0000-000000000001', 99, 'active', pg_temp.today() - 30);
insert into public.agents(id, business_id, full_name, email, status) values ('b6000000-0000-0000-0000-0000000006a1', 'c6000000-0000-0000-0000-000000000001', 'Q Agent Six', 'q.agent6@example.test', 'Active');
insert into public.course_intakes(id, course_id, start_date, end_date, label) values
 ('f6000000-0000-0000-0000-0000000006b2', 'course-q-mc3b', pg_temp.today() + 100, pg_temp.today() + 400, 'Q3B early'),
 ('f6000000-0000-0000-0000-0000000006a2', 'course-q-mc3a', pg_temp.today() + 700, pg_temp.today() + 1000, 'Q3A late');
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e6000000-0000-0000-0000-0000000006e1', 'c6000000-0000-0000-0000-000000000001', 'Zz Add Course', 'q.mc6@example.test'),
 ('e6000000-0000-0000-0000-0000000006e2', 'c6000000-0000-0000-0000-000000000001', 'Zz Add Lower', 'q.mc6b@example.test');
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date, course_end_date, agency_id) values
 ('d6000000-0000-0000-0000-0000000006a1', 'f6000000-0000-0000-0000-0000000003a1', 'e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3a', 'CoE', 'active', pg_temp.today() - 10, pg_temp.today() - 10, pg_temp.today() + 300, 'c6000000-0000-0000-0000-000000000001'),
 ('d6000000-0000-0000-0000-0000000006a2', 'f6000000-0000-0000-0000-0000000003b1', 'e6000000-0000-0000-0000-0000000006e2', 'course-q-mc3b', 'CoE', 'active', pg_temp.today() - 10, pg_temp.today() - 10, pg_temp.today() + 600, 'c6000000-0000-0000-0000-000000000001');
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4', residency_status = 'international',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || '{"first_name": "Zz", "last_name": "Add", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id = 'e6000000-0000-0000-0000-0000000006e1';
update public.intake_enrolments set study_reason_code = '01' where id = 'd6000000-0000-0000-0000-0000000006a1';
set local session_replication_role = origin;
create temp table mc6_counts as select (select count(*) from public.enrollment_applications where student_id = 'e6000000-0000-0000-0000-0000000006e1') apps,
  (select count(*) from public.notification_deliveries) deliveries, (select count(*) from public.qualification_tasks where student_id = 'e6000000-0000-0000-0000-0000000006e1' and kind ~ 'induction') induction_tasks;
grant select on mc6_counts to public;
create function pg_temp.mc6_preview(p_student uuid, p_course text, p_intake uuid, p_agency uuid, p_agent uuid) returns jsonb language sql as $$
  select public.qualification_add_course_preview(p_student, p_course, 'coe', p_intake, p_agency, p_agent) $$;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_add_course_preview('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'coe', 'f6000000-0000-0000-0000-0000000003b1', null, null)$$)
  like 'refused%Only an Admin or RTO Manager adds a course.%', 'MC-6: only an Admin or RTO Manager adds a course');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is((select (j -> 'waitsFor' ->> 'code') || '|' || (j ->> 'gapDays') || '|' || (j -> 'materialFee' ->> 'cents') || '|' || (j ->> 'canSave') || '|' || (j -> 'commission' ->> 'text')
           from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', 'c6000000-0000-0000-0000-000000000001', 'b6000000-0000-0000-0000-0000000006a1') j) z),
  'Q3A|10|50000|true|Q Agency (Q Agent Six) gets commission on this course under its agreement.',
  'MC-6: the summary shows the course it waits for, the gap, the material fee and who gets commission');
select ok((select (j -> 'materialFee' ->> 'due') like '$500.00, due when Q3A is completed or when Q3B starts%whichever is later. It waits for the signed offer%'
           from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', null, null) j) z),
  'MC-6: the material fee and when it is due');
select is((select j -> 'blocks' ->> 0 from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000006a2', null, null) j) z),
  'Q3A is already open for this student.', 'MC-6: the same course twice while one is open is blocked');
select ok((select j -> 'blocks' ->> 0 like 'The course starts on %, before Q3A ends (%).' from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000006b2', null, null) j) z),
  'MC-6: an intake that starts before the earlier course ends is blocked');
select is((select j -> 'blocks' ->> 0 from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', 'c6000000-0000-0000-0000-000000000062', null) j) z),
  'Q Agency No Agreement has no signed agreement in force: choose Direct or another agency.', 'MC-6: an agency without a signed agreement is blocked');
select ok((select j -> 'warnings' @> '["The student has no USI.", "No passport expiry date is recorded.", "No visa end date is recorded."]'::jsonb and (j -> 'blocks' ->> 0) like 'The student record is missing AVETMISS details:%'
           from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e2', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000006a2', null, null) j) z),
  'MC-6: a missing USI, passport or visa date is a warning; missing AVETMISS details block');
select pg_temp.as_postgres();
set local session_replication_role = replica;
update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('passport_expiry', (pg_temp.today() + 400)::text, 'visa_stay_until', (pg_temp.today() + 900)::text)
 where id = 'e6000000-0000-0000-0000-0000000006e1';
set local session_replication_role = origin;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is((select j -> 'warnings' from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', null, null) j) z),
  jsonb_build_array('Add the CRICOS weeks.', 'It starts 10 days after Q3A ends; 14 days are suggested.', format('The passport expires on %s, before the course ends (%s).', to_char(pg_temp.today() + 400, 'DD Mon YYYY'), to_char(public.course_end_from(pg_temp.today() + 310, 40), 'DD Mon YYYY'))),
  'MC-6: a passport ending before the course ends is a warning; under the suggested gap is a warning');
select ok((select j -> 'warnings' ? 'Q3A is a lower AQF level (3) than a course the student already has (level 4).'
           from (select pg_temp.mc6_preview('e6000000-0000-0000-0000-0000000006e2', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000006a2', null, null) j) z),
  'MC-6: a lower AQF level is a warning');
select lives_ok($$select public.qualification_add_course('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'coe', 'f6000000-0000-0000-0000-0000000003b1',
  'c6000000-0000-0000-0000-000000000001', 'b6000000-0000-0000-0000-0000000006a1', 'Student asked for Cert IV after Cert III')$$, 'MC-6: the Admin adds the course');
select pg_temp.as_postgres();
select is((select e.status || '|' || e.enrolment_type || '|' || (e.application_id is null)::text || '|' || e.agency_id::text || '|' || e.agent_id::text || '|' || e.agency_confirmed::text
           from public.intake_enrolments e where e.student_id = 'e6000000-0000-0000-0000-0000000006e1' and e.course_id = 'course-q-mc3b'),
  'tentative|CoE|true|c6000000-0000-0000-0000-000000000001|b6000000-0000-0000-0000-0000000006a1|true', 'MC-6: the new course is Tentative, without an application, with its agency and agent');
select is((select f.state || '|' || f.amount_cents from public.qualification_later_fees f join public.intake_enrolments e on e.id = f.enrolment_id
           where e.student_id = 'e6000000-0000-0000-0000-0000000006e1' and e.course_id = 'course-q-mc3b'), 'waiting_offer|50000', 'MC-6: its material fee waits for the signed offer');
select is((select (select count(*) from public.enrollment_applications where student_id = 'e6000000-0000-0000-0000-0000000006e1') - apps
               + (select count(*) from public.notification_deliveries) - deliveries
               + (select count(*) from public.qualification_tasks where student_id = 'e6000000-0000-0000-0000-0000000006e1' and kind ~ 'induction') - induction_tasks from mc6_counts), 0::bigint,
  'MC-6: no application, no email, no induction');
select ok((select skyline_private.mc_next_start_json(e.id) ->> 'waitMessage' like '%Q Cert III is not finished%' from public.intake_enrolments e where e.student_id = 'e6000000-0000-0000-0000-0000000006e1' and e.course_id = 'course-q-mc3b'),
  'MC-6: the new course says what it waits for');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try($$select public.qualification_add_course('e6000000-0000-0000-0000-0000000006e1', 'course-q-mc3b', 'coe', 'f6000000-0000-0000-0000-0000000003b1', null, null, null)$$)
  like 'refused%Q3B is already open for this student.%', 'MC-6: the same course cannot be added twice');
create temp table mc6_e as select id from public.intake_enrolments where student_id = 'e6000000-0000-0000-0000-0000000006e1' and course_id = 'course-q-mc3b';
grant select on mc6_e to public;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try(format($$select public.qualification_cancel_added('%s', 'Added to the wrong student')$$, (select id from mc6_e))) like 'refused%Only an Admin or RTO Manager%',
  'MC-6: only an Admin or RTO Manager cancels a course added by mistake');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try(format($$select public.qualification_cancel_added('%s', 'no')$$, (select id from mc6_e))) like 'refused%Give the reason%', 'MC-6: a reason is required');
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, kind, total_cents, paid_cents, balance_cents, due_date, invoice_number)
 select 'e6000000-0000-0000-0000-0000000006f1', 'e6000000-0000-0000-0000-0000000006e1', id, 'course-q-mc3b', 'tuition', 10000, 10000, 0, pg_temp.today(), 'ZZ-MC-6' from mc6_e;
set local session_replication_role = origin;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select ok(pg_temp.try(format($$select public.qualification_cancel_added('%s', 'Added to the wrong student')$$, (select id from mc6_e))) like 'refused%Money was paid for this course%',
  'MC-6: a course with money paid is not cancelled this way');
select pg_temp.as_postgres();
set local session_replication_role = replica;
delete from public.student_invoices where id = 'e6000000-0000-0000-0000-0000000006f1';
set local session_replication_role = origin;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(pg_temp.try(format($$select public.qualification_cancel_added('%s', 'Added to the wrong student')$$, (select id from mc6_e))), 'ok', 'MC-6: the Admin cancels a course added by mistake');
select pg_temp.as_postgres();
select is((select (e.archived_at is not null)::text || '|' || f.state || '|' || x.cancel_reason from public.intake_enrolments e join public.qualification_later_fees f on f.enrolment_id = e.id
             join public.qualification_added_courses x on x.enrolment_id = e.id where e.id = (select id from mc6_e)),
  'true|cancelled|Added to the wrong student', 'MC-6: it is archived with the reason and its material fee cancelled');
-- MULTI-COURSE MC-7 (owner 2026-12-23): package applications and the package offer letter (example: Cert III 13,000 + Cert IV 6,500 +
-- Graduate Diploma 10,000 = 29,500; 1,000 paid now).
select pg_temp.as_postgres();
set local session_replication_role = replica;
update public.cms_courses set cricos = '0' || upper(substr(md5(id), 1, 6)) where id in ('course-q-mc3a', 'course-q-mc3b', 'course-q-mc3c', 'course-q-mc3d');
insert into public.course_fee_items(course_id, item_type, label, amount_cents, gst_treatment, included_in_total, refundable) values ('course-q-mc3d', 'application', 'Application fee', 25000, 'gst_free', true, false);
set local session_replication_role = origin;
create function pg_temp.mc7_items(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('courseId', 'course-q-mc3' || x, 'intakeId', case when x = 'd' then 'f6000000-0000-0000-0000-0000000003d1' else 'f6000000-0000-0000-0000-0000000003' || x || '1' end) order by n)
    from unnest(p) with ordinality t(x, n) $$;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select is((select (j ->> 'payNowCents') || '|' || (j ->> 'totalCents') || '|' || (select string_agg(coalesce(c ->> 'gapDays', '-'), ',') from jsonb_array_elements(j -> 'courses') c) || '|'
           || jsonb_array_length(j -> 'blocks') || '|' || jsonb_array_length(j -> 'warnings') || '|' || (j -> 'later' -> 0 ->> 'due')
           from (select public.application_package_check(pg_temp.mc7_items('a', 'b', 'c')) j) z),
  '100000|2950000|-,' || (pg_temp.today() + 310 - public.course_end_from(pg_temp.today() - 10, 40)) || ',' || (pg_temp.today() + 610 - public.course_end_from(pg_temp.today() + 310, 40)) || '|0|3|Due when Q3A is completed or when Q3B starts, whichever is later.', 'MC-7: three courses: 29,500 in total, 1,000 now (first course), the gap from each course end (start + weeks), the later fee''s due line');
select ok((select (j -> 'blocks' ->> 0) = 'Q3B has no start after ' || to_char(public.course_end_from(pg_temp.today() + 610, 40) + 6, 'FMDD Mon YYYY') || ': extend its calendar' and j -> 'warnings' @> '["Q3B is a lower AQF level than Q3C before it."]'
           from (select public.application_package_check(pg_temp.mc7_items('c', 'b')) j) z), 'MC-7: a course starting before the one before it ends is blocked; a falling AQF level is a warning');
select is((select string_agg(b, ' | ') from jsonb_array_elements_text(public.application_package_check(pg_temp.mc7_items('a', 'b', 'c', 'a')) -> 'blocks') b where b like '%at most%' or b like '%twice%'),
  'An application holds at most three courses. | Q3A is on the application twice.', 'MC-7: at most three courses, never the same course twice');
select is(public.application_package_check('[{"courseId": "course-q-mc3a"}]'::jsonb) -> 'blocks' ->> 0, 'Choose the intake of Q3A.', 'MC-7: each course needs its own intake');
select pg_temp.as_postgres();
-- the package letter: one row and one fee box per course; application fee and deposit with the first course only
select is((select trim_scale((j -> 'values' -> 'fees.deposit' ->> 'raw')::numeric) || '|' || trim_scale((j -> 'values' -> 'fees.combined_total' ->> 'raw')::numeric) || '|' || (j -> 'courses' -> 1 -> 'fees.enrolment' ->> 'value') || '|'
           || (j -> 'courses' -> 1 -> 'fees.deposit' ->> 'raw') || '|' || (j -> 'courses' -> 2 -> 'course.code' ->> 'value')
           from (select public.application_letter_values('a6000000-0000-0000-0000-0000000003e3') j) z),
  '1000|29500|Not charged (paid with the first course)||Q3C', 'MC-7: the package letter: deposit 1,000 (first course), combined total 29,500, no application fee or deposit on a later course');
select ok((select (j -> 'courses' -> 2 -> 'fees.material' ->> 'value') like 'AUD$1,000.00, due when Q Graduate Diploma%' or (j -> 'courses' -> 2 -> 'fees.material' ->> 'value') like 'AUD$1,000.00, due when %Cert IV% is completed or when this course starts, whichever is later'
           from (select public.application_letter_values('a6000000-0000-0000-0000-0000000003e3') j) z), 'MC-7: a later course''s material fee says when it is due');
select is((select trim_scale((j -> 'courses' -> 0 -> 'fees.enrolment' ->> 'raw')::numeric)::text from (select public.application_letter_values('a6000000-0000-0000-0000-0000000003e1') j) z), '250', 'MC-7: one course: the letter values are unchanged');
-- the study order is the stored order
set local session_replication_role = replica;
update public.enrollment_application_courses set sort_order = case course_id when 'course-q-mc3a' then 1 when 'course-q-mc3b' then 2 else 3 end where application_id = 'a6000000-0000-0000-0000-0000000003e3';
update public.enrollment_application_courses set created_at = now() - interval '1 day' where application_id = 'a6000000-0000-0000-0000-0000000003e3' and course_id = 'course-q-mc3c';
set local session_replication_role = origin;
select is((select string_agg(c -> 'course.code' ->> 'value', ',' order by n) from jsonb_array_elements(public.application_letter_values('a6000000-0000-0000-0000-0000000003e3') -> 'courses') with ordinality t(c, n)),
  'Q3A,Q3B,Q3C', 'MC-7: the letter lists the courses in study order');
-- before the letter is sent: a later course without a material fee is blocked
set local session_replication_role = replica;
insert into public.course_intakes(id, course_id, start_date, end_date, label) values ('f6000000-0000-0000-0000-0000000003d1', 'course-q-mc3d', pg_temp.today() + 320, pg_temp.today() + 1200, 'Q3D') on conflict (id) do nothing;
insert into public.enrollment_applications(id, agency_id, student_id, status) values ('a6000000-0000-0000-0000-0000000007e1', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-0000000003e3', 'submitted');
insert into public.enrollment_application_courses(application_id, course_id, intake_id, sort_order) values
 ('a6000000-0000-0000-0000-0000000007e1', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000003a1', 1), ('a6000000-0000-0000-0000-0000000007e1', 'course-q-mc3d', 'f6000000-0000-0000-0000-0000000003d1', 2);
set local session_replication_role = origin;
select throws_ok($$select skyline_private.mc7_issue_check('a6000000-0000-0000-0000-0000000007e1')$$, '23514', 'Set the material fee of Q3D (Course setup › Fees) before sending the package letter.',
  'MC-7: the package letter is not sent while a later course has no material fee');
select lives_ok($$select skyline_private.mc7_issue_check('a6000000-0000-0000-0000-0000000003e3')$$, 'MC-7: a complete package passes the check');
select lives_ok($$select skyline_private.mc7_issue_check('a6000000-0000-0000-0000-0000000003e1')$$, 'MC-7: one course: no package check');
-- after signing: a later course's material fee is Scheduled
set local session_replication_role = replica;
insert into public.enrollment_students(id, agency_id, full_name, email) values ('e6000000-0000-0000-0000-0000000007e2', 'c6000000-0000-0000-0000-000000000001', 'Zz Package Signed', 'q.mc7@example.test');
insert into public.enrollment_applications(id, agency_id, student_id, status) values ('a6000000-0000-0000-0000-0000000007e2', 'c6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-0000000007e2', 'offer_accepted');
insert into public.enrollment_application_courses(application_id, course_id, intake_id, sort_order) values
 ('a6000000-0000-0000-0000-0000000007e2', 'course-q-mc3a', 'f6000000-0000-0000-0000-0000000003a1', 1), ('a6000000-0000-0000-0000-0000000007e2', 'course-q-mc3b', 'f6000000-0000-0000-0000-0000000003b1', 2),
 ('a6000000-0000-0000-0000-0000000007e2', 'course-q-mc3c', 'f6000000-0000-0000-0000-0000000003c1', 3);
insert into public.enrollment_offer_letters(application_id, source, file_name, size_bytes, sha256, content, recipient_kind, accepted_at)
values ('a6000000-0000-0000-0000-0000000007e2', 'template', 'zz.pdf', 4, md5('zz'), '\x25504446', 'student', now());
insert into public.intake_enrolments(id, intake_id, student_id, course_id, enrolment_type, status, enrolled_on, application_id, course_start_date, course_end_date)
select ('d6000000-0000-0000-0000-0000000007' || x || '1')::uuid, i.id, 'e6000000-0000-0000-0000-0000000007e2', i.course_id, 'CoE', case when x = 'a' then 'active' else 'tentative' end, pg_temp.today(),
       'a6000000-0000-0000-0000-0000000007e2', i.start_date, i.end_date
  from (values ('a'), ('b'), ('c')) v(x) join public.course_intakes i on i.id = ('f6000000-0000-0000-0000-0000000003' || x || '1')::uuid;
set local session_replication_role = origin;
select is((select count(*)::int from (select skyline_private.mc_later_fee_prepare(id) from public.intake_enrolments where student_id = 'e6000000-0000-0000-0000-0000000007e2') z), 3, 'MC-7: the package''s courses are prepared');
select is((select string_agg(c.code || ':' || l.state, ',' order by c.code) from public.qualification_later_fees l join public.cms_courses c on c.id = l.course_id where l.student_id = 'e6000000-0000-0000-0000-0000000007e2'),
  'Q3B:scheduled,Q3C:scheduled', 'MC-7: after the package offer is signed, each later course''s material fee is Scheduled (the first course is paid through the initial fees)');
-- Issuing the CoE places a course before it is linked to its application, so its fee row may already wait for the offer when it is prepared again.
set local session_replication_role = replica;
update public.qualification_later_fees set state = 'waiting_offer', scheduled_at = null where enrolment_id = 'd6000000-0000-0000-0000-0000000007c1';
set local session_replication_role = origin;
select is(skyline_private.mc_later_fee_prepare('d6000000-0000-0000-0000-0000000007c1'), true, 'MC-7: a fee row made before the course was linked to its signed application is prepared again');
select is((select state from public.qualification_later_fees where enrolment_id = 'd6000000-0000-0000-0000-0000000007c1'), 'scheduled', 'MC-7: ... and is Scheduled (the CoE order of steps)');
select throws_ok($$select skyline_private.mc7_signed_lock('a6000000-0000-0000-0000-0000000007e2', pg_temp.mc7_items('b', 'a', 'c'))$$, '23514',
  'The student signed the offer letter for these courses: a change needs a new letter or a signed change.', 'MC-7: after signing, the package''s courses cannot be reordered or removed from the form');
select lives_ok($$select skyline_private.mc7_signed_lock('a6000000-0000-0000-0000-0000000007e2', pg_temp.mc7_items('a', 'b', 'c'))$$, 'MC-7: saving the signed package unchanged is fine');
-- the student portal says it in plain words
select is(skyline_private.mc7_plain('d6000000-0000-0000-0000-0000000007a1') like 'Running now, until %' and skyline_private.mc7_plain('d6000000-0000-0000-0000-0000000007b1') like 'Waiting: starts after Q Cert III is finished. Planned intake: %',
  true, 'MC-7: the portal says which course is running and which is waiting');
-- the student leaves the package before the later courses start
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
select ok(pg_temp.try($$select public.qualification_leave_package('d6000000-0000-0000-0000-0000000007a1', 'Student request')$$) like 'refused%Only an Admin or an RTO Manager%', 'MC-7: only an Admin or RTO Manager records leaving the package');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is(public.qualification_leave_package('d6000000-0000-0000-0000-0000000007a1', 'Student request') -> 'cancelled', '["Q3B", "Q3C"]'::jsonb, 'MC-7: leaving the package cancels the later courses not started');
select pg_temp.as_postgres();
select is((select string_agg(c.code || ':' || e.status || ':' || l.state, ',' order by c.code) from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id
             left join public.qualification_later_fees l on l.enrolment_id = e.id where e.student_id = 'e6000000-0000-0000-0000-0000000007e2' and e.course_id <> 'course-q-mc3a'),
  'Q3B:withdrawn:cancelled,Q3C:withdrawn:cancelled', 'MC-7: the later courses are withdrawn and their scheduled fees removed');
select is((select public.finance_refund_breakdown(null, 'd6000000-0000-0000-0000-0000000007b1', null) ->> 'stage'), 'before_course_start', 'MC-7: the agreed refund rule applies (a later course not started)');
select is((select status from public.intake_enrolments where id = 'd6000000-0000-0000-0000-0000000007a1'), 'active', 'MC-7: the course already running is not touched');
-- ---------------------------------------------------------------- COURSE-END-DATE (owner 2026-12-24)
select is(array[public.course_end_from('2025-03-10', 66), public.course_end_from('2026-07-06', 36), public.course_end_from('2027-04-05', 52), public.course_end_from('2026-01-01', 66)],
  array['2026-06-15', '2027-03-15', '2028-04-03', '2027-04-12']::date[], 'COURSE-END-DATE start + weeks, moved to the next Monday (the owner''s four examples)');
select is(public.course_last_class_note('2028-11-19', '2028-05-01') || '|' || coalesce(public.course_last_class_note('2028-05-01', '2028-05-01'), 'none'),
  'Classes run until 19 Nov 2028, 29 weeks after the course end date|none', 'COURSE-END-DATE the staff line about the last class');
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into public.cms_courses(id, slug, code, name, status, mode, duration, cricos_duration_weeks, voe_weeks, domestic_weeks) values
 ('course-q-ce1', 'q-ce1', 'QCE1', 'Q End One', 'Published', 'Face to Face', '99 weeks', 66, 40, null), ('course-q-ce2', 'q-ce2', 'QCE2', 'Q End Two', 'Published', 'Face to Face', '52', null, null, null),
 ('course-q-ce3', 'q-ce3', 'QCE3', 'Q End Three', 'Published', 'Face to Face', '12 months', null, null, null);
insert into public.cms_course_units(id, course_id, code, name) values ('unit-q-ce2a', 'course-q-ce2', 'QE1', 'Running unit'), ('unit-q-ce2b', 'course-q-ce2', 'QE2', 'Next unit'), ('unit-q-ce2c', 'course-q-ce2', 'QE3', 'Last unit');
insert into public.course_intakes(id, course_id, start_date, end_date, label, ongoing, study_load, is_active, status) values
 ('f6000000-0000-0000-0000-000000000ce1', 'course-q-ce1', pg_temp.today() - 30, null, 'QCE1', true, 'coe', true, 'open'), ('f6000000-0000-0000-0000-000000000ce2', 'course-q-ce2', pg_temp.today() - 30, null, 'QCE2', true, 'coe', true, 'open'),
 ('f6000000-0000-0000-0000-000000000ce3', 'course-q-ce3', pg_temp.today() - 30, null, 'QCE3', true, 'coe', true, 'open');
insert into public.course_fee_items(course_id, item_type, label, amount_cents, gst_treatment, included_in_total, refundable) select 'course-q-ce' || n, k, k, 50000, 'gst_free', true, false from generate_series(1, 3) n, unnest(array['material', 'tuition']) k;
-- the owner's example: the course before ends 1 Dec; a unit runs 25 Nov to 11 Dec; the next units start 7, 8, 14 and 15 days after the end
insert into public.course_coe_timetables(course_id, start_date) values ('course-q-ce2', '2027-11-25') on conflict do nothing; -- the calendar the dates below belong to
insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values
 ('course-q-ce2', 1, 'unit-q-ce2a', 2, 1, '2027-11-25', '2027-12-11'), ('course-q-ce2', 1, 'unit-q-ce2b', 1, 2, '2027-12-07', '2027-12-13'), ('course-q-ce2', 1, 'unit-q-ce2c', 1, 3, '2027-12-08', '2027-12-13'),
 ('course-q-ce2', 2, 'unit-q-ce2a', 1, 4, '2027-12-14', '2027-12-14'), ('course-q-ce2', 2, 'unit-q-ce2b', 1, 5, '2027-12-15', '2027-12-21'), ('course-q-ce2', 2, 'unit-q-ce2c', 1, 6, '2029-02-05', '2029-02-11');
set local session_replication_role = origin;
select is(array[public.course_official_weeks('course-q-ce1', 'coe'), public.course_official_weeks('course-q-ce1', 'voe'), public.course_official_weeks('course-q-ce1', 'domestic'), public.course_official_weeks('course-q-ce2', 'domestic'), public.course_official_weeks('course-q-ce3', 'coe')],
  array[66, 40, 40, 52, null], 'COURSE-END-DATE the weeks: the course''s own VoE / domestic weeks, else the CRICOS weeks, else a duration in weeks; months are no weeks');
select is((select string_agg((x ->> 'joinDate') || ':' || (x ->> 'gapDays') || ':' || (x ->> 'suggested'), ',') from jsonb_array_elements(skyline_private.course_next_starts('course-q-ce2', 'coe', '2027-12-01') -> 'starts') x)
  || '|' || (skyline_private.course_next_starts('course-q-ce2', 'coe', '2027-12-01') ->> 'suggested'),
  '2027-12-08:7:false,2027-12-14:13:false,2027-12-15:14:true|2027-12-15', 'COURSE-END-DATE the running unit (25 Nov) and the start after 6 days are never offered; 7 and 13 days are for staff; the first start 14 days on is suggested; nothing past 12 months');
select is(skyline_private.course_next_starts('course-q-ce2', 'coe', '2030-01-01') ->> 'message', 'QCE2 has no start after 7 Jan 2030: extend its calendar', 'COURSE-END-DATE no later start: extend the calendar, no made-up dates');
create function pg_temp.ce_pack(p_second date, p_third date default null) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('courseId', 'course-q-ce1', 'intakeId', 'f6000000-0000-0000-0000-000000000ce1', 'joinDate', '2026-08-24'),
    jsonb_build_object('courseId', 'course-q-ce2', 'intakeId', 'f6000000-0000-0000-0000-000000000ce2', 'joinDate', p_second))
   || case when p_third is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('courseId', 'course-q-mc3a', 'intakeId', 'f6000000-0000-0000-0000-0000000003a1', 'joinDate', p_third)) end $$;
select pg_temp.as_user('a6000000-0000-0000-0000-000000000002');
-- 24 Aug 2026 + 66 weeks = Mon 29 Nov 2027: 8 Dec is 9 days later, 7 Dec 8 days, 14 Dec 15 days
select is((select (j -> 'courses' -> 0 ->> 'end') || '|' || (j -> 'courses' -> 0 ->> 'weeks') || '|' || (j -> 'courses' -> 1 ->> 'start') || '|' || (j -> 'courses' -> 1 ->> 'end') || '|' || (j -> 'courses' -> 1 ->> 'gapDays') || '|' ||
    (select count(*) from jsonb_array_elements_text(j -> 'blocks') b where b ~ 'start|QCE2 ends|weeks') from (select public.application_package_check(pg_temp.ce_pack('2027-12-14')) j) z),
  '2027-11-29|66|2027-12-14|2028-12-18|15|0', 'COURSE-END-DATE two courses: each start, end, weeks and the gap');
select ok((select j -> 'warnings' @> '["QCE2 starts 9 days after QCE1 ends; 14 days are suggested.", "QCE2: add the CRICOS weeks."]' from (select public.application_package_check(pg_temp.ce_pack('2027-12-08')) j) z),
  'COURSE-END-DATE staff may choose an earlier start than suggested: a warning; no CRICOS weeks: staff are told');
select ok((select j -> 'blocks' ? 'QCE2 starts on 25 Nov 2027, before QCE1 ends (29 Nov 2027): choose a start at least 7 days after it.' from (select public.application_package_check(pg_temp.ce_pack('2027-11-25')) j) z)
  and (select j -> 'blocks' ? 'QCE2 does not start on 10 Dec 2027 in its calendar: choose a start from the list.' from (select public.application_package_check(pg_temp.ce_pack('2027-12-10')) j) z),
  'COURSE-END-DATE a start before the course before it ends, or one that is not in the calendar, is blocked');
select ok((select j -> 'blocks' ? 'Add the number of weeks for QCE3.' from (select public.application_package_check('[{"courseId": "course-q-ce3", "intakeId": "f6000000-0000-0000-0000-000000000ce3", "joinDate": "2027-02-01"}]') j) z), 'COURSE-END-DATE a course without weeks is blocked');
select is((select (j -> 'courses' -> 2 ->> 'gapDays') is not null and jsonb_array_length(j -> 'courses') = 3 from (select public.application_package_check(pg_temp.ce_pack('2027-12-14', '2029-01-15')) j) z), true, 'COURSE-END-DATE three courses are worked out one after the other');
select pg_temp.as_postgres();
-- a new Qualification keeps its start, weeks and end; the timetable only moves the last class
insert into public.enrollment_students(id, agency_id, full_name, email) values ('e6000000-0000-0000-0000-000000000ce1', 'c6000000-0000-0000-0000-000000000001', 'Zz End Date', 'q.ce1@example.test'),
 ('e6000000-0000-0000-0000-000000000ce2', 'c6000000-0000-0000-0000-000000000001', 'Zz End Date Two', 'q.ce2@example.test');
select set_config('rto.auto_place', 'on', true);
create temp table ce_ids(k text primary key, id uuid);
grant select on ce_ids to public;
update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4', residency_status = 'international',
  school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', 'Zz', 'last_name', 'End', 'dob', '2000-01-01', 'usi_number', case when id::text like '%ce1' then 'ABCDE12346' else 'ABCDE12347' end, 'au_street', '1 Test St', 'au_suburb', 'Melbourne', 'au_zip', '3000', 'au_state', 'VIC')
 where id in ('e6000000-0000-0000-0000-000000000ce1', 'e6000000-0000-0000-0000-000000000ce2');
with x as (insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date, study_reason_code)
  values ('f6000000-0000-0000-0000-000000000ce1', 'e6000000-0000-0000-0000-000000000ce1', 'course-q-ce1', 'CoE', 'tentative', pg_temp.today(), '2026-01-01', '01') returning id) insert into ce_ids select 'a', id from x;
with x as (insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date, study_reason_code)
  values ('f6000000-0000-0000-0000-000000000ce1', 'e6000000-0000-0000-0000-000000000ce2', 'course-q-ce1', 'VoE', 'tentative', pg_temp.today(), '2027-02-01', '01') returning id) insert into ce_ids select 'b', id from x;
select is((select string_agg(k.k || ':' || e.course_end_start || ':' || e.course_end_weeks || ':' || e.course_end_date || ':' || e.course_end_basis, ',' order by k.k) from ce_ids k join public.intake_enrolments e on e.id = k.id),
  'a:2026-01-01:66:2027-04-12:rule,b:2027-02-01:40:2027-11-08:rule', 'COURSE-END-DATE the Qualification saves its start, weeks and end (CoE and VoE)');
update public.intake_enrolments set expected_end_date = '2027-11-01' where id = (select id from ce_ids where k = 'a');
update public.intake_enrolments set expected_end_date = '2028-01-03' where id = (select id from ce_ids where k = 'b');
select is((select string_agg(course_end_date::text, ',' order by course_end_date) from public.intake_enrolments where id in (select id from ce_ids)), '2027-04-12,2027-11-08', 'COURSE-END-DATE a longer timetable moves the last class, never the course end date');
select is((select count(*) || '|' || min(detail) from public.qualification_tasks where kind = 'last_class_late' and event = 'course-q-ce1' and status = 'open'),
  '1|2 students. The longest: classes run until 1 Nov 2027, 29 weeks after the course end date. Nothing was changed: extend the CoE / VoE or shorten the timetable.', 'COURSE-END-DATE one Needs attention item per course');
select ok((select prosrc !~ 'course_end_date *=' from pg_proc where oid = 'public.student_timeline_sync(uuid)'::regprocedure) and (select prosrc !~ 'course_end_date *=' from pg_proc where oid = 'public.enrolment_sync_course_start(uuid)'::regprocedure),
  'COURSE-END-DATE the timetable and scheduling never write the course end date');
insert into public.course_intakes(id, course_id, start_date, end_date, label, study_load, is_active, status) values ('f6000000-0000-0000-0000-000000000ce4', 'course-q-ce1', pg_temp.today() + 5, pg_temp.today() + 700, 'QCE1 dated', 'coe', true, 'open');
update public.intake_enrolments set intake_id = 'f6000000-0000-0000-0000-000000000ce4' where id = (select id from ce_ids where k = 'a');
select is((select course_end_date::text from public.intake_enrolments where id = (select id from ce_ids where k = 'a')), '2027-04-12', 'COURSE-END-DATE a changed intake never changes it');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select is((select (j -> 'courseEnd' ->> 'note') || '|' || (j -> 'courseEnd' ->> 'weeks') from (select public.qualification_get((select id from ce_ids where k = 'b')) j) z), 'Classes run until 3 Jan 2028, 8 weeks after the course end date|40', 'COURSE-END-DATE staff see it on the Qualification');
select ok(pg_temp.try($$select public.qualification_set_dates((select id from ce_ids where k = 'b'), '2027-02-01', '2027-12-06', null)$$) like 'refused%Give the reason for the new course end date (at least 5 characters).%', 'COURSE-END-DATE an Admin''s correction needs a reason');
select lives_ok($$select public.qualification_set_dates((select id from ce_ids where k = 'b'), '2027-02-08', '2027-11-08', null)$$, 'COURSE-END-DATE the Admin changes the start');
select pg_temp.as_postgres();
select is((select course_end_start || ':' || course_end_date from public.intake_enrolments where id = (select id from ce_ids where k = 'b')) || '|' ||
  (select count(*) from public.intake_enrolment_status_history where enrolment_id = (select id from ce_ids where k = 'b') and note like '%moved from 08/11/2027 to 15/11/2027 (40 weeks).'), '2027-02-08:2027-11-15|1', 'COURSE-END-DATE a changed start works the end out again; the old one is kept in the history');
select pg_temp.as_user('a6000000-0000-0000-0000-000000000001');
select lives_ok($$select public.qualification_end_extend((select id from ce_ids where k = 'b'), 'voe', 'V0ZZCE1', '2028-02-07', 'ZZ extension', 'voe.pdf', encode(convert_to('%PDF-1.4' || chr(10) || 'zz' || chr(10) || '%%EOF', 'UTF8'), 'base64'),
  encode(sha256(convert_to('%PDF-1.4' || chr(10) || 'zz' || chr(10) || '%%EOF', 'UTF8')), 'hex'))$$, 'COURSE-END-DATE an extended VoE is added');
select pg_temp.as_postgres();
select is((select e.course_end_date || ':' || e.course_end_basis || ':' || x.previous_end_date from public.intake_enrolments e join public.qualification_end_extensions x on x.intake_enrolment_id = e.id where e.id = (select id from ce_ids where k = 'b')),
  '2028-02-07:extension:2027-11-15', 'COURSE-END-DATE the extension moves the end; the old one is kept');
select is((select coalesce(max(detail), 'none') from public.qualification_tasks where kind = 'last_class_late' and event = 'course-q-ce1' and status = 'open'),
  '1 student. The longest: classes run until 1 Nov 2027, 29 weeks after the course end date. Nothing was changed: extend the CoE / VoE or shorten the timetable.', 'COURSE-END-DATE the item counts the students still late');
update public.intake_enrolments set expected_end_date = '2027-03-01' where id = (select id from ce_ids where k = 'a');
select is((select status from public.qualification_tasks where kind = 'last_class_late' and event = 'course-q-ce1'), 'done', 'COURSE-END-DATE the item closes when no classes run past the end');
select * from finish();
rollback;
