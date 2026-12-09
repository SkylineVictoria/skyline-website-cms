begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- QUALIFICATION-BRIEF (owner 2026-11-27): the owner's Qualification brief, with the owner's decisions of 2026-11-27, checked against the
-- Qualification (20261128003517_qualification and later, 20261128014517_qualification_brief_fixes): creation at Enrolled (the CoE / VoE
-- enrols in one step), documents (study copies, personal ones linked), the moves and their reasons (from the list, Other with a note;
-- resume and complete without), PRISMS tasks, the daily start and no-show, completion and its dates, the Admin's date edit, the links
-- on unit enrolments and attempts, and the portal view. The released placement path (auto at Enrolled) is kept; no student_type column
-- or student_qualifications view (owner).
-- Fixtures only; rolled back. Run: node scripts/lab/staff-lab.mjs sql
select plan(136);
-- USI-VERIFIED-PLACEMENT (20261207240000): these fixture students come through an application, so (as for a real student) the USI their
-- record holds counts as verified by the USI Registry: each fixture application gets a valid application_usi row for that USI.
create function pg_temp.fx_usi_valid() returns trigger language plpgsql as $fx$ begin
  insert into public.application_usi(application_id, usi, status, environment)
  select new.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_students s
   where s.id = new.student_id and nullif(btrim(s.details->>'usi_number'), '') is not null
  on conflict (application_id) do nothing;
  return null; end $fx$;
create trigger zz_fx_usi_valid after insert on public.enrollment_applications for each row execute function pg_temp.fx_usi_valid();

create temp table t(k text primary key, v text);
grant all on t to public;
create function pg_temp.v(text) returns uuid language sql stable as $$ select v::uuid from t where k = $1 $$;
create function pg_temp.put(text, text) returns void language sql as $$ insert into t values ($1, $2) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claim.sub', p::text, true); end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claim.sub', '', true); end $$;
-- runs a statement and always rolls it back: 'accepted' or 'refused: <message>' (a probe never changes the state of later checks)
create function pg_temp.probe(p_sql text) returns text language plpgsql as $$
begin
 begin execute p_sql; raise exception 'QBRIEF_PROBE_ACCEPTED';
 exception when others then if sqlerrm = 'QBRIEF_PROBE_ACCEPTED' then return 'accepted'; end if; return 'refused: ' || sqlerrm; end;
end $$;
create function pg_temp.reason(p_status text) returns text language sql stable as $$
 select label from public.qualification_status_reasons where status = p_status and is_active and not is_other order by sort, label limit 1 $$;

-- ---------------------------------------------------------------- fixtures
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8000000-0000-0000-0000-000000000001', 'qb.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8000000-0000-0000-0000-000000000011', 'qb.student1@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('qb-admin', 'QB Admin', 'qb.admin@example.test', 'Admin', 'Active', 'a8000000-0000-0000-0000-000000000001', false, true);
insert into public.agencies(id, name, code) values ('c8000000-0000-0000-0000-000000000001', 'QB Agency', 'QB-AG');
insert into public.business_documents(business_id, kind, file_name, storage_path) values ('c8000000-0000-0000-0000-000000000001', 'agent_agreement', 'a.pdf', 'fixtures/qb/agreement.pdf');
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e8000000-0000-0000-0000-000000000011', 'c8000000-0000-0000-0000-000000000001', 'Zz Brief One', 'qb.student1@example.test'),
 ('e8000000-0000-0000-0000-000000000012', 'c8000000-0000-0000-0000-000000000001', 'Zz Brief Two', 'qb.student2@example.test'),
 ('e8000000-0000-0000-0000-000000000013', 'c8000000-0000-0000-0000-000000000001', 'Zz Brief Three', 'qb.student3@example.test'),
 ('e8000000-0000-0000-0000-000000000014', 'c8000000-0000-0000-0000-000000000001', 'Zz Brief Four', 'qb.student4@example.test');
update public.enrollment_students set sex_code = 'F', birth_country_code = '7103', home_language_code = '1201', indigenous_status_code = '4', school_level_code = '12',
  school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', 'Zz', 'last_name', split_part(full_name, ' ', 3))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India"}'::jsonb
 where id in ('e8000000-0000-0000-0000-000000000011', 'e8000000-0000-0000-0000-000000000012', 'e8000000-0000-0000-0000-000000000013', 'e8000000-0000-0000-0000-000000000014');
update public.enrollment_students set residency_status = 'international' where id in ('e8000000-0000-0000-0000-000000000011', 'e8000000-0000-0000-0000-000000000012', 'e8000000-0000-0000-0000-000000000013', 'e8000000-0000-0000-0000-000000000014');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d8000000-0000-0000-0000-000000000011', 'a8000000-0000-0000-0000-000000000011', 'Zz Brief One', 'qb.student1@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d8000000-0000-0000-0000-000000000011', 'c8000000-0000-0000-0000-000000000001', 'student', 'e8000000-0000-0000-0000-000000000011');
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
 values ('course-qb-test', 'qb-test-course', 'QB101', 'QB Test Course', 'Draft', 'Face to Face', '0403', '332211', 'Certificate III');
insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('unit-qb-1', 'course-qb-test', 'QBU1', 'Prepare surfaces', 40, '040300', 'Y');
-- intake 1 starts in ten days (Tentative until then); intake 2 started eight days ago (the daily job starts it; the released no-show rule waits 7 days)
insert into public.course_intakes(id, course_id, start_date, end_date, label, study_load) values
 ('f8000000-0000-0000-0000-000000000001', 'course-qb-test', current_date + 10, current_date + 200, 'QB later', 'coe'),
 ('f8000000-0000-0000-0000-000000000002', 'course-qb-test', current_date - 8, current_date + 190, 'QB now', 'coe');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values
 ('f8000000-0000-0000-0000-000000000001', 'unit-qb-1', current_date + 10, current_date + 200),
 ('f8000000-0000-0000-0000-000000000002', 'unit-qb-1', current_date - 8, current_date + 190);
-- an intake is a class group once it has a classroom (as the released suite does)
update public.course_intakes set classroom_id = (select x.classroom_id from public.course_intakes x where x.classroom_id is not null limit 1)
 where id in ('f8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-000000000002') and exists (select 1 from public.course_intakes x where x.classroom_id is not null);
update public.cms_courses set status = 'Published' where id = 'course-qb-test';
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b8000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000011', 'Zz Brief One', 'qb.student1@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-QB-1'),
 ('b8000000-0000-0000-0000-000000000002', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000012', 'Zz Brief Two', 'qb.student2@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-QB-2'),
 ('b8000000-0000-0000-0000-000000000003', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000013', 'Zz Brief Three', 'qb.student3@example.test', 'offer_accepted', '{"values":{"study_reason":"12"}}', 'ZZ-QB-3'),
 ('b8000000-0000-0000-0000-000000000004', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000014', 'Zz Brief Four', 'qb.student4@example.test', 'offer_accepted', '{"values":{"study_reason":"12"}}', 'ZZ-QB-4');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values
 ('b8000000-0000-0000-0000-000000000001', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000001'),
 ('b8000000-0000-0000-0000-000000000002', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000002'),
 ('b8000000-0000-0000-0000-000000000003', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000001'),
 ('b8000000-0000-0000-0000-000000000004', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000001');
insert into public.enrollment_registrations(id, application_id, state, coe_number, lodged_at, lodged_by, verified_at, verified_by) values
 ('98000000-0000-0000-0000-000000000003', 'b8000000-0000-0000-0000-000000000003', 'verified', 'E3333333', now(), 'a8000000-0000-0000-0000-000000000001', now(), 'a8000000-0000-0000-0000-000000000001');
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000001', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E1234567', current_date),
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000002', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E7654321', current_date);
insert into public.enrollment_offer_letters(application_id, source, recipient_kind, file_name, size_bytes, sha256, content, signed_content, signed_sha256, accepted_at, accepted_via)
 values ('b8000000-0000-0000-0000-000000000001', 'upload', 'student', 'offer.pdf', 8, repeat('b', 64), '\x255044462d312e34'::bytea, '\x255044462d312e35'::bytea, repeat('c', 64), now(), 'signing');
insert into public.enrollment_application_documents(application_id, category, bucket_name, storage_path, filename, mime_type, file_size, is_current) values
 ('b8000000-0000-0000-0000-000000000001', 'Other', 'enrollment-documents', 'b8000000-0000-0000-0000-000000000001/validated-1.pdf', 'credit-evidence.pdf', 'application/pdf', 100, true),
 ('b8000000-0000-0000-0000-000000000001', 'Passport', 'enrollment-documents', 'b8000000-0000-0000-0000-000000000001/validated-2.pdf', 'passport.pdf', 'application/pdf', 100, true);
set local session_replication_role = origin;
-- USI-VERIFIED-PLACEMENT: the applications above were written with triggers off; their students' USIs count as verified too
insert into public.application_usi(application_id, usi, status, environment)
select a.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id
 where nullif(btrim(s.details->>'usi_number'), '') is not null on conflict (application_id) do nothing;

-- ---------------------------------------------------------------- created at Enrolled
update public.enrollment_applications set status = 'enrolled' where id = 'b8000000-0000-0000-0000-000000000001';
select pg_temp.put('q1', (select id::text from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000001'));
select ok(pg_temp.v('q1') is not null, 'CREATE the application becoming Enrolled creates its Qualification');
select is((select status || '|' || coalesce(coe_number, '-') || '|' || enrolment_type from public.intake_enrolments where id = pg_temp.v('q1')), 'tentative|E1234567|CoE', 'CREATE Tentative, with the CoE number');
select is((select count(*)::int || '|' || max(to_status) from public.intake_enrolment_status_history where enrolment_id = pg_temp.v('q1')), '1|tentative', 'CREATE the history starts with the creation');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q1') and kind = 'coe' and content is not null), 1, 'DOCS the CoE is copied as its own document');
select is((select (content = '\x255044462d312e35'::bytea)::text from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q1') and kind = 'signed_offer'), 'true', 'DOCS the signed offer is copied (the signed one)');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q1') and kind = 'application_document' and file_name = 'credit-evidence.pdf'), 1, 'DOCS a non-personal application document gets its own copy');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q1') and file_name = 'passport.pdf'), 0, 'DOCS a personal document (passport) is not copied: it stays on the student record');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok((select bool_or(d->>'fileName' = 'passport.pdf' and (d->>'isCurrent')::boolean) from jsonb_array_elements(public.qualification_get(pg_temp.v('q1'))->'personalDocuments') d),
  'DOCS the passport is linked from the student record on the Qualification');
select pg_temp.as_postgres();
select pg_temp.put('docs', (select count(*)::text from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q1')));
select lives_ok($$select public.qualification_create_from_application('b8000000-0000-0000-0000-000000000001')$$, 'CREATE running it again is harmless');
select is((select count(*)::int from public.intake_enrolments where student_id = 'e8000000-0000-0000-0000-000000000011'), 1, 'CREATE one record per student and intake');
select is((select count(*)::text from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q1')), (select v from t where k = 'docs'), 'DOCS nothing copied twice');

-- ---------------------------------------------------------------- the moves and their reasons (as an Admin)
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'active', '')$$, pg_temp.v('q1'))) like 'refused:%', 'START by hand (Tentative -> In Progress) needs a reason');
select is(pg_temp.probe(format($$select public.qualification_set_status('%s', 'active', '%s')$$, pg_temp.v('q1'), pg_temp.reason('active'))), 'accepted', 'START by hand with a reason from the list is allowed');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', '', '', null, current_date + 60)$$, pg_temp.v('q1'))) like 'refused:%', 'REASON a reason is required to defer');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', 'Not a reason from the list', '', null, current_date + 60)$$, pg_temp.v('q1'))) like 'refused:%', 'REASON the reason comes from the list');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', '%s')$$, pg_temp.v('q1'), pg_temp.reason('deferred'))) like 'refused:%', 'DEFER a resume date is required');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', (select label from public.qualification_status_reasons where status = 'deferred' and is_other limit 1), '', null, current_date + 60)$$, pg_temp.v('q1'))) like 'refused:%', 'REASON an "Other" reason needs a note');
select lives_ok(format($$select public.qualification_set_status('%s', 'deferred', '%s', 'Surgery', null, current_date + 60)$$, pg_temp.v('q1'), pg_temp.reason('deferred')), 'DEFER with a reason and a resume date');
select is((select status || '|' || resume_date::text from public.intake_enrolments where id = pg_temp.v('q1')), 'deferred|' || (current_date + 60)::text, 'DEFER status and resume date stored');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open' and due_on = public.course_intake_today() + 14), 1, 'PRISMS an international deferral opens "Report in PRISMS within 14 days"');
select pg_temp.as_postgres();
select ok(pg_temp.probe(format($$update public.intake_enrolments set status = 'completed' where id = '%s'$$, pg_temp.v('q1'))) like 'refused:%', 'RULES the database refuses Deferred -> Completed, whoever writes it');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.qualification_moves('deferred'), array['active', 'withdrawn'], 'MOVES Deferred: In Progress or Cancelled');
select lives_ok(format($$select public.qualification_set_status('%s', 'active')$$, pg_temp.v('q1')), 'RESUME Deferred -> In Progress needs no reason');
select is((select status || '|' || coalesce(resume_date::text, '-') from public.intake_enrolments where id = pg_temp.v('q1')), 'active|-', 'RESUME In Progress, the resume date cleared');
select is(public.qualification_moves('active'), array['deferred', 'suspended', 'withdrawn', 'completed'], 'MOVES In Progress: Deferred, Suspended, Cancelled, Completed');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'completed', 'All units competent')$$, pg_temp.v('q1'))) like 'refused:%', 'COMPLETE refused while a unit has no result');
select lives_ok(format($$select public.qualification_set_status('%s', 'suspended', '%s', '', null, current_date + 30)$$, pg_temp.v('q1'), pg_temp.reason('suspended')), 'SUSPEND In Progress -> Suspended');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open'), 2, 'PRISMS a suspension opens its own task');
select lives_ok(format($$select public.qualification_set_status('%s', 'withdrawn', '%s', 'Returned home', current_date)$$, pg_temp.v('q1'), pg_temp.reason('withdrawn')), 'CANCEL Suspended -> Cancelled');
select is((select status || '|' || (withdrawn_on = current_date)::text from public.intake_enrolments where id = pg_temp.v('q1')), 'withdrawn|true', 'CANCEL Cancelled with its withdrawal date');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'refund_check' and status = 'open'), 1, 'CANCEL flags a refund check');
select is((select actual_completion_date from public.intake_enrolments where id = pg_temp.v('q1')), current_date, 'CANCEL sets the actual completion date (the withdrawal date)');
select is(public.qualification_moves('withdrawn'), array[]::text[], 'FINAL Cancelled offers no move');
select ok(pg_temp.probe(format($$select public.qualification_undo('%s', 'Not a reason from the list')$$, pg_temp.v('q1'))) like 'refused:%', 'UNDO takes a reason from the list');
select lives_ok(format($$select public.qualification_undo('%s', '%s')$$, pg_temp.v('q1'), coalesce(pg_temp.reason('undo'), 'Recorded in error')), 'UNDO an Admin undoes the cancellation with a reason');
select is((select status || '|' || coalesce(actual_completion_date::text, '-') from public.intake_enrolments where id = pg_temp.v('q1')), 'active|-', 'UNDO back to In Progress, the actual completion date cleared');
select is((select count(*)::int from public.intake_enrolment_status_history where enrolment_id = pg_temp.v('q1') and reason is distinct from 'Dates changed'), 6, 'HISTORY every change recorded (created, deferred, resumed, suspended, cancelled, undone)');
select ok(exists (select 1 from public.intake_enrolment_status_history where enrolment_id = pg_temp.v('q1') and reason like 'Undo:%'), 'HISTORY the undo names its reason');
select ok(pg_temp.probe(format($$select public.qualification_task_close('%s', '')$$, (select id from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open' order by created_at limit 1))) like 'refused:%', 'PRISMS closing a task needs the PRISMS reference');
select lives_ok(format($$select public.qualification_task_close('%s', 'PRISMS-REF-1')$$, (select id from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open' order by created_at limit 1)), 'PRISMS closed with the reference');
select ok(pg_temp.probe(format($$select public.qualification_set_dates('%s', current_date + 20, current_date + 5)$$, pg_temp.v('q1'))) like 'refused:%', 'DATES expected completion before commencement is refused');
select lives_ok(format($$select public.qualification_set_dates('%s', current_date + 12, current_date + 210, 'Late arrival agreed')$$, pg_temp.v('q1')), 'DATES an Admin edits commencement and expected completion');
select is((select (course_start_date = current_date + 12)::text || '|' || (course_end_date = current_date + 210)::text from public.intake_enrolments where id = pg_temp.v('q1')), 'true|true', 'DATES stored');
select ok(exists (select 1 from public.intake_enrolment_status_history where enrolment_id = pg_temp.v('q1') and reason = 'Dates changed' and note like '%Late arrival agreed%'), 'DATES the change is logged in the history');
select pg_temp.as_postgres();
select ok(pg_temp.probe(format($$update public.intake_enrolment_status_history set reason = 'x' where enrolment_id = '%s'$$, pg_temp.v('q1'))) like 'refused:%', 'HISTORY append-only: no edits');
select ok(pg_temp.probe(format($$delete from public.intake_enrolment_status_history where enrolment_id = '%s'$$, pg_temp.v('q1'))) like 'refused:%', 'HISTORY append-only: no deletes');

-- ---------------------------------------------------------------- completed only with every unit's result; the brief's links and dates
insert into public.lms_intake_students(intake_id, student_id) values ('f8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000011') on conflict do nothing;
insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, assigned_start_date, assigned_end_date)
 values ('f8000000-0000-0000-0000-000000000001', 'unit-qb-1', 'e8000000-0000-0000-0000-000000000011', 'course-qb-test', current_date + 10, current_date + 200)
 on conflict (intake_id, unit_id, student_id) do nothing;
-- (the result itself is the assessments' business: recorded here directly)
set local session_replication_role = replica;
update public.lms_unit_students set outcome_code = '20', actual_start_date = current_date, actual_end_date = current_date
 where intake_id = 'f8000000-0000-0000-0000-000000000001' and student_id = 'e8000000-0000-0000-0000-000000000011';
set local session_replication_role = origin;
-- USI-VERIFIED-PLACEMENT: the applications above were written with triggers off; their students' USIs count as verified too
insert into public.application_usi(application_id, usi, status, environment)
select a.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id
 where nullif(btrim(s.details->>'usi_number'), '') is not null on conflict (application_id) do nothing;
select is((select qualification_id from public.lms_unit_students where intake_id = 'f8000000-0000-0000-0000-000000000001' and student_id = 'e8000000-0000-0000-0000-000000000011'), pg_temp.v('q1'), 'LINK a unit enrolment carries its Qualification''s id');
select ok(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'asm_attempts' and column_name = 'qualification_id')
   and exists (select 1 from pg_trigger where tgname = 'qualification_attempt_link'), 'LINK an assessment attempt gets its Qualification''s id when it starts');
update public.intake_enrolments set status = 'active' where id = pg_temp.v('q1') and status <> 'active';
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.qualification_set_status('%s', 'completed')$$, pg_temp.v('q1')), 'COMPLETE every unit has a result: Completed, no reason needed');
select is((select status || '|' || (actual_completion_date = public.course_intake_today())::text from public.intake_enrolments where id = pg_temp.v('q1')), 'completed|true', 'COMPLETE stored with its actual completion date');
select pg_temp.as_postgres();
insert into public.course_completions(enrolment_id, student_id, course_id, kind, certificate_no, student_name, issued_at)
 values (pg_temp.v('q1'), 'e8000000-0000-0000-0000-000000000011', 'course-qb-test', 'certificate', 'QB-CERT-1', 'Zz Brief One', now());
select is((select award_issued_date from public.intake_enrolments where id = pg_temp.v('q1')), (now() at time zone public.institution_tz())::date, 'AWARD issuing the certificate sets the award issued date');
update public.course_completions set revoked_at = now(), revoked_by = 'a8000000-0000-0000-0000-000000000001', revoke_reason = 'test' where enrolment_id = pg_temp.v('q1') and kind = 'certificate';
select is((select award_issued_date from public.intake_enrolments where id = pg_temp.v('q1')), null, 'AWARD revoking it clears the date');

-- ---------------------------------------------------------------- the daily start and the no-show
select pg_temp.as_postgres();
update public.enrollment_applications set status = 'enrolled' where id = 'b8000000-0000-0000-0000-000000000002';
select pg_temp.put('q2', (select id::text from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000002'));
select ok(pg_temp.v('q2') is not null, 'DAILY a Qualification in an intake that already started is created');
select lives_ok($$select public.qualification_daily()$$, 'DAILY the job runs');
select is((select status from public.intake_enrolments where id = pg_temp.v('q2')), 'active', 'DAILY it is In Progress from its commencement date');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q2') and kind = 'prisms_report' and status = 'open'), 1, 'NO-SHOW no attendance 7 days after the commencement date (released rule; the brief says by the commencement date): a PRISMS task');

-- ---------------------------------------------------------------- who sees what
select pg_temp.as_user('a8000000-0000-0000-0000-000000000011');
select ok(not (public.portal_qualifications('b8000000-0000-0000-0000-000000000001')::text ~* '"(note|status_?note|statusNote|history)"'), 'PORTAL the student sees no internal note or history');
select ok(pg_temp.probe($$select public.portal_qualifications('b8000000-0000-0000-0000-000000000002')$$) like 'refused:%' or public.portal_qualifications('b8000000-0000-0000-0000-000000000002') = '[]'::jsonb, 'PORTAL another student''s Qualification is not shown');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', 'x', '', null, current_date + 60)$$, pg_temp.v('q2'))) like 'refused:%', 'PORTAL a student cannot change a status');

-- ---------------------------------------------------------------- existing behaviour and the one-step CoE
select pg_temp.as_postgres();
-- PHASE4-REGISTERS (20261130060000): the markable roster comes from class_session_roll (In Progress students only); suspended and deferred
-- students of the cohort are listed apart under offRegister, greyed out, so the trainer sees why they are missing.
select ok(split_part(pg_get_functiondef('public.trainer_session_attendance(uuid)'::regprocedure), '''offRegister''', 1) !~ '''deferred'''
  and pg_get_functiondef('public.trainer_session_attendance(uuid)'::regprocedure) ~ 'class_session_roll'
  and pg_get_functiondef((select oid from pg_proc where proname = 'class_session_roll' and pronamespace = 'public'::regnamespace)) !~ '''deferred''', 'PAUSE the attendance roster lists In Progress students only');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select lives_ok($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000003', 'coe', 'E3333333', current_date, 'coe.pdf', encode(convert_to(E'%PDF-1.4
1 0 obj<<>>endobj
trailer<<>>
%%EOF
', 'UTF8'), 'base64'), '', false)$$,
  'ONE STEP the Admin records the CoE');
select is((select status from public.enrollment_applications where id = 'b8000000-0000-0000-0000-000000000003'), 'awaiting_induction', 'ONE STEP recording the CoE makes the application Awaiting induction (AWAITING-INDUCTION 20261207220000)');
select is((select string_agg(new_status || ':' || coalesce(action_key, ''), '>' order by created_at) from public.enrollment_application_status_history where application_id = 'b8000000-0000-0000-0000-000000000003'),
  'coe_issued:issue_coe>awaiting_induction:enrol', 'ONE STEP the history reads CoE / VoE issued, then Awaiting induction');
select is((select enrolled_on from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000003' limit 1), current_date + 10, 'ONE STEP the enrolment date is the issue date, never before its intake starts (QB later starts in 10 days)');
select ok(exists (select 1 from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000003'), 'ONE STEP and creates its Qualification');
select ok(pg_temp.probe($$select public.change_application_status('b8000000-0000-0000-0000-000000000003', 'enrol', '{}')$$) like 'refused:%', 'ONE STEP "Mark as enrolled" cannot be chosen any more');
select is((select is_automatic from public.application_status_transitions where from_status = 'coe_issued' and action_key = 'enrol'), true, 'ONE STEP the enrol move is automatic (not in Take action)');
select is((select to_status from public.application_status_transitions where from_status = 'coe_issued' and action_key = 'enrol'), 'awaiting_induction', 'AWAITING the automatic move goes to Awaiting induction, not Enrolled');
-- COE-RECORDS-REGISTRATION (owner 2026-12-07): with no registration, Issue CoE / VoE records and verifies it from the number and the PDF.
select is((public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000004')->>'ready')::boolean, true, 'CHECK an accepted offer with no registration is ready to issue');
select is(public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000004')->'registration'->>'state', 'none', 'CHECK and says no registration exists yet');
select ok(pg_temp.probe($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000004', 'coe', 'E4 4', current_date, 'coe.pdf', encode(convert_to(E'%PDF-1.4
%%EOF
', 'UTF8'), 'base64'), '', false)$$) like 'refused:%6-20 letters%', 'REGISTRATION a number that cannot be the registration''s CoE number is refused');
select lives_ok($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000004', 'coe', 'e4444444', current_date, 'coe4.pdf', encode(convert_to(E'%PDF-1.4
1 0 obj<<>>endobj
trailer<<>>
%%EOF
', 'UTF8'), 'base64'), '', false)$$,
  'REGISTRATION the CoE is issued without a registration recorded first');
select is((select state || ':' || coe_number from public.enrollment_registrations where application_id = 'b8000000-0000-0000-0000-000000000004'), 'verified:E4444444', 'REGISTRATION the issue recorded a verified registration with the CoE number');
select is((select kind from public.enrollment_registration_evidence e join public.enrollment_registrations r on r.id = e.registration_id where r.application_id = 'b8000000-0000-0000-0000-000000000004'), 'coe_document', 'REGISTRATION the uploaded PDF is its evidence');
select is((select string_agg(h.to_state, '>' order by h.created_at) from public.enrollment_registration_history h join public.enrollment_registrations r on r.id = h.registration_id where r.application_id = 'b8000000-0000-0000-0000-000000000004'), 'draft>lodged>verified', 'REGISTRATION created, lodged and verified in that order');
select is((select status from public.enrollment_applications where id = 'b8000000-0000-0000-0000-000000000004'), 'awaiting_induction', 'REGISTRATION and the application is Awaiting induction');
select is((public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000004')->>'ready')::boolean, false, 'CHECK after the issue nothing is ready to issue again');
-- STATUS-DIALOGS (owner 2026-12-07): Offer letter issued, CoE / VoE issued and Awaiting induction only through their dialogs.
select pg_temp.as_postgres();
select ok(pg_temp.probe($$update public.application_status_transitions set is_active = true where action_key = 'set_offer_issued' and from_status = 'submitted'$$) like 'refused:%dialog_statuses%', 'DIALOGS a manual move to Offer letter issued cannot be turned on again');
select ok(pg_temp.probe($$insert into public.application_status_transitions(from_status, action_key, to_status, actor, label, kind) values ('submitted', 'set_awaiting_induction', 'awaiting_induction', 'staff', 'Set to Awaiting induction', 'status')$$) like 'refused:%', 'DIALOGS no manual move into Awaiting induction can be added');
select is((select count(*)::int from public.application_status_transitions where is_active and kind = 'status' and to_status in ('offer_issued', 'coe_issued', 'awaiting_induction')), 0, 'DIALOGS no active manual move leads to a dialog status');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok(pg_temp.probe($$select public.change_application_status('b8000000-0000-0000-0000-000000000004', 'set_offer_issued', '{}')$$) like 'refused:%', 'DIALOGS Set to Offer letter issued is refused by the status command');

-- COE-DOMESTIC-GUARD (owner 2026-12-07): a CoE only for international students; a citizen / NZ / PR student gets a VoE.
select pg_temp.as_postgres();
insert into public.enrollment_students(id, agency_id, full_name, email, residency_status, details) values
 ('e8000000-0000-0000-0000-000000000015', 'c8000000-0000-0000-0000-000000000001', 'Zz Brief Five', 'qb.student5@example.test', 'permanent_resident',
  '{"usi_number": "ABCDE12345"}'); -- USI-VERIFIED-PLACEMENT: a verified USI (below), so the CoE check reaches the residency rule
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b8000000-0000-0000-0000-000000000005', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000015', 'Zz Brief Five', 'qb.student5@example.test', 'offer_accepted', '{"values":{"study_reason":"12"}}', 'ZZ-QB-5');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values
 ('b8000000-0000-0000-0000-000000000005', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000001');
set local session_replication_role = origin;
-- USI-VERIFIED-PLACEMENT: the applications above were written with triggers off; their students' USIs count as verified too
insert into public.application_usi(application_id, usi, status, environment)
select a.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id
 where nullif(btrim(s.details->>'usi_number'), '') is not null on conflict (application_id) do nothing;
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000005')->>'domestic')::boolean, true, 'DOMESTIC the drawer check flags a permanent resident');
select is(public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000005')->>'residencyNote', 'an Australian permanent resident', 'DOMESTIC and says which');
select ok(pg_temp.probe($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000005', 'coe', 'E5555555', current_date, 'coe5.pdf', encode(convert_to(E'%PDF-1.4
1 0 obj<<>>endobj
trailer<<>>
%%EOF
', 'UTF8'), 'base64'), '', false)$$) like 'refused: A CoE is only for international students: this student is recorded as an Australian permanent resident%', 'DOMESTIC a CoE for a permanent resident is refused with the reason');
select is(pg_temp.probe($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000005', 'voe', 'V5555555', current_date, 'voe5.pdf', encode(convert_to(E'%PDF-1.4
1 0 obj<<>>endobj
trailer<<>>
%%EOF
', 'UTF8'), 'base64'), '', false)$$), 'accepted', 'DOMESTIC a VoE for a permanent resident goes through');
-- RECORD-INDUCTION (owner 2026-12-07): Tentative while the application is Awaiting induction, even once the intake has started; Record
-- induction (date, who, note) starts it on the later of the induction date and its start date and the application becomes Active.
select pg_temp.as_postgres();
set local session_replication_role = replica;
update public.enrollment_application_courses set intake_id = 'f8000000-0000-0000-0000-000000000002' where application_id = 'b8000000-0000-0000-0000-000000000004';
set local session_replication_role = origin;
update public.enrollment_applications set status = 'awaiting_induction' where id = 'b8000000-0000-0000-0000-000000000004';
select pg_temp.put('q4', (select id::text from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000004'));
-- the course started eight days ago (as on intake 2)
update public.intake_enrolments set course_start_date = public.course_intake_today() - 8, enrolled_on = public.course_intake_today() - 8 where id = pg_temp.v('q4');
select is((select status from public.intake_enrolments where id = pg_temp.v('q4')) || '|' || public.qualification_start_due(null)::text || '|' || (select status from public.intake_enrolments where id = pg_temp.v('q4')),
  'tentative|0|tentative', 'INDUCTION Awaiting induction: the Qualification stays Tentative though its intake started (the daily start skips it)');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select throws_ok($$select public.application_record_induction('b8000000-0000-0000-0000-000000000004', public.course_intake_today() + 1, null)$$,
  '22023', 'The induction date cannot be in the future.', 'INDUCTION a future induction date is refused');
select is(public.application_record_induction('b8000000-0000-0000-0000-000000000004', public.course_intake_today() - 2, 'ZZ induction')->>'status', 'active',
  'INDUCTION Record induction makes the application Active');
select is((select e.status || '|' || (select h.effective_on from public.intake_enrolment_status_history h where h.enrolment_id = e.id and h.to_status = 'active')::text
           from public.intake_enrolments e where e.id = pg_temp.v('q4')), 'active|' || (public.course_intake_today() - 2)::text,
  'INDUCTION the Qualification is In Progress from the later of the induction date and its start date');
select is((select i.note || '|' || (i.recorded_by is not null)::text from public.application_inductions i where i.application_id = 'b8000000-0000-0000-0000-000000000004'),
  'ZZ induction|true', 'INDUCTION the induction is stored with who recorded it and the note');
-- QUALIFICATION-NO-REOPEN (owner 2026-12-07): a placement / CoE never reactivates a Cancelled Qualification
select pg_temp.as_postgres();
select set_config('qualification.system', 'on', true);
update public.intake_enrolments set status = 'withdrawn', withdrawn_on = public.course_intake_today() where id = pg_temp.v('q4');
select set_config('qualification.system', '', true);
select ok(public.application_cancelled_qualification('b8000000-0000-0000-0000-000000000004') like '%was Cancelled: Issue CoE does not reopen it%',
  'NO-REOPEN Issue CoE sees the Cancelled Qualification in the way');
select set_config('rto.auto_place', 'on', true);
select throws_ok(format($$update public.intake_enrolments set status = 'active' where id = %L$$, pg_temp.v('q4')), '23514', null,
  'NO-REOPEN a placement never reactivates a Cancelled Qualification');
select set_config('rto.auto_place', 'off', true);

-- INDUCTION-ONLINE (owner 2026-12-08, 20261208160000): the student completes the induction from their portal. Only the application's
-- own student signs; signing records the induction (by the student, today), starts the Qualification and makes the application Active;
-- a media consent the student does not choose stays No; the signed copy is stored on the Qualification and never changes.
select pg_temp.as_postgres();
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8000000-0000-0000-0000-000000000016', 'qb.student6@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.enrollment_students(id, agency_id, full_name, email, residency_status, sex_code, birth_country_code, home_language_code, indigenous_status_code,
  school_level_code, school_level_year, at_school_flag, labour_force_code, disability_flag, prior_education_flag, student_number, details) values
 ('e8000000-0000-0000-0000-000000000016', 'c8000000-0000-0000-0000-000000000001', 'Zz Anna Six', 'qb.student6@example.test', 'international', 'F', '7103', '1201', '4',
  '12', '2017', 'N', '01', 'N', 'N', 'ZZQB0006',
  '{"first_name": "Zz", "middle_name": "Anna", "last_name": "Six", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India", "ec_name": "Zz Parent", "ec_phone": "0412345678", "ec_relationship": "Parent"}');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d8000000-0000-0000-0000-000000000016', 'a8000000-0000-0000-0000-000000000016', 'Zz Anna Six', 'qb.student6@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d8000000-0000-0000-0000-000000000016', 'c8000000-0000-0000-0000-000000000001', 'student', 'e8000000-0000-0000-0000-000000000016');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b8000000-0000-0000-0000-000000000006', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000016', 'Zz Anna Six', 'qb.student6@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-QB-6');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values
 ('b8000000-0000-0000-0000-000000000006', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000002');
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000006', 'coe', 'coe6.pdf', 8, repeat('6', 64), '\x255044462d312e34'::bytea, now(), 'E6666666', current_date);
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment) values ('b8000000-0000-0000-0000-000000000006', 'ABCDE12345', 'valid', 'test') on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'awaiting_induction' where id = 'b8000000-0000-0000-0000-000000000006';
select pg_temp.put('q6', (select id::text from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000006' and archived_at is null limit 1));
select is((select status from public.intake_enrolments where id = pg_temp.v('q6')), 'tentative', 'ONLINE fixture: Awaiting induction, the Qualification is Tentative');
-- the current form version, read here (the table has no grant to the signed-in roles; only the functions read it)
select pg_temp.put('tv', (select max(version)::text from public.induction_templates));
create function pg_temp.sign(p_media jsonb, p_oshc jsonb, p_card boolean default true) returns text language sql as $$
  select format($s$select public.induction_submit('b8000000-0000-0000-0000-000000000006', (select v::int from t where k = 'tv'), public.course_intake_today(), %L::jsonb,
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%%%EOF\n', 'UTF8'), 'base64')), %s)$s$,
    jsonb_build_object('topicsConfirmed', true, 'cctvAcknowledged', true) || coalesce(p_media, '{}'::jsonb) || coalesce(p_oshc, '{}'::jsonb),
    case when p_card then $c$jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%oshc\n%%EOF\n', 'UTF8'), 'base64'))$c$ else 'null' end);
$$;
-- non-students cannot sign
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01"}}')) like 'refused: Only the student can sign%', 'ONLINE staff cannot sign the student''s induction');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000011');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01"}}')) like 'refused: Only the student can sign%', 'ONLINE another student cannot sign it');
select ok(pg_temp.probe($$select public.induction_form('b8000000-0000-0000-0000-000000000006')$$) like 'refused:%', 'ONLINE another student cannot open it');
-- the student
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
select is((select (f->>'canSign') || '|' || (f->>'domestic') || '|' || (f->>'initials') || '|' || (f->'details'->>'studentId') from (select public.induction_form('b8000000-0000-0000-0000-000000000006') f) x),
  'true|false|ZAS|ZZQB0006', 'ONLINE the student opens it: can sign, international, initials from the name, details from the record');
select ok(public.induction_mine() @> '[{"applicationId": "b8000000-0000-0000-0000-000000000006", "todo": true}]'::jsonb, 'ONLINE the portal home lists "Complete your induction"');
select ok(pg_temp.probe(pg_temp.sign(null, null)) like 'refused: Enter your health insurance (OSHC) provider%', 'ONLINE an international student gives their OSHC');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2000-01-01"}}')) like 'refused: Your OSHC has expired%', 'ONLINE an expired OSHC is refused');
select ok(pg_temp.probe(replace(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01"}}'), '"cctvAcknowledged": true', '"cctvAcknowledged": false')) like 'refused: Acknowledge the CCTV notice%',
  'ONLINE the CCTV acknowledgement is required');
-- INDUCTION-OSHC (20261209110000): the member named on the certificate, a cover type the form offers, start not after the end, the certificate itself
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01"}}')) like 'refused: Enter the member name on your OSHC certificate%', 'OSHC the member name is required');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01", "memberName": "Zz Anna Six", "coverType": "Dual"}}')) like 'refused: Choose your OSHC cover type%', 'OSHC only the cover types the form offers');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01", "memberName": "Zz Anna Six", "start": "2099-02-01"}}')) like 'refused: Your OSHC start date is after its end date%', 'OSHC the cover starts on or before it ends');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01", "memberName": "Zz Anna Six"}}', false)) like 'refused: Upload your OSHC certificate or card%', 'OSHC an international student uploads the certificate');
select is((select (f->'courseEnd' is not null)::text || '|' || (f->'oshc' ? 'memberName')::text from (select public.induction_form('b8000000-0000-0000-0000-000000000006') f) x), 'true|true', 'OSHC the form gives the course end (the coverage warning) and the member name');
select is(public.induction_submit('b8000000-0000-0000-0000-000000000006', (select v::int from t where k = 'tv'), public.course_intake_today(),
    '{"topicsConfirmed": true, "cctvAcknowledged": true, "oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01", "memberName": "ZZ ANNA SIX", "coverType": "Single", "start": "2026-02-01"}}'::jsonb,
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'UTF8'), 'base64')), jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%oshc\n%%EOF\n', 'UTF8'), 'base64')))->>'status',
  'active', 'ONLINE the student signs: the application is Active');
select pg_temp.as_postgres();
select is((select oshc_member_name || '|' || oshc_cover_type || '|' || oshc_cover_start::text from public.application_induction_submissions where application_id = 'b8000000-0000-0000-0000-000000000006'),
  'ZZ ANNA SIX|Single|2026-02-01', 'OSHC member name, cover type and start date stored with the induction');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q6') and kind = 'oshc' and content is not null and student_visible), 1, 'OSHC the certificate is stored on the Qualification');
select pg_temp.as_postgres();
select is((select e.status || '|' || (select h.effective_on from public.intake_enrolment_status_history h where h.enrolment_id = e.id and h.to_status = 'active')::text
           from public.intake_enrolments e where e.id = pg_temp.v('q6')), 'active|' || public.course_intake_today()::text,
  'ONLINE the Qualification is In Progress from the induction date (later than its start date)');
select is((select (i.inducted_on = public.course_intake_today())::text || '|' || (i.recorded_by = 'a8000000-0000-0000-0000-000000000016')::text || '|' || i.recorded_by_name
           from public.application_inductions i where i.application_id = 'b8000000-0000-0000-0000-000000000006'), 'true|true|Zz Anna Six', 'ONLINE the induction is recorded: today, by the student');
select is((select media_publications::text || '|' || media_events::text || '|' || initials || '|' || jsonb_array_length(topics)::text || '|' || (oshc_provider = 'Bupa')::text
           from public.application_induction_submissions where application_id = 'b8000000-0000-0000-0000-000000000006'),
  'false|false|ZAS|' || (select jsonb_array_length(content->'topics') from public.induction_templates order by version desc limit 1)::text || '|true',
  'ONLINE media consent stays No unless chosen; every topic recorded with the initials; OSHC stored');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q6') and kind = 'induction' and content is not null and student_visible),
  1, 'ONLINE the signed form is stored on the Qualification');
select ok(pg_temp.probe(format($$update public.intake_enrolment_documents set content = '\x25504446'::bytea where enrolment_id = '%s' and kind = 'induction'$$, pg_temp.v('q6'))) like 'refused: A stored induction form never changes%',
  'ONLINE the stored copy never changes');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01"}}')) like 'refused:%', 'ONLINE it is signed once');
-- staff: office use (a new revision), a withdrawal only of a consent given
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.induction_office_use_save('b8000000-0000-0000-0000-000000000006', 'QB Admin', public.course_intake_today(), null, null,
  jsonb_build_object('name', 'r2.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%revision 2\n%%EOF\n', 'UTF8'), 'base64')))->>'revision', '2', 'OFFICE USE saved as revision 2');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q6') and kind = 'induction'), 2, 'OFFICE USE a new stored copy; the signed one kept');
select ok(pg_temp.probe($$select public.induction_media_consent_withdraw('b8000000-0000-0000-0000-000000000006', 'events', public.course_intake_today(), 'letter')$$) like 'refused: The student does not consent%',
  'MEDIA nothing to withdraw when the student did not consent');

-- TEST-USI-PLACEMENT (owner 2026-12-08, 20261208230000): while the USI test environment is not configured, a TEST student is placed
-- without a Registry-verified USI (logged "TEST student, USI test environment not configured"); a real student still needs one.
select pg_temp.as_postgres();
insert into public.enrollment_students(id, agency_id, full_name, email, residency_status, sex_code, birth_country_code, home_language_code, indigenous_status_code,
  school_level_code, school_level_year, at_school_flag, labour_force_code, disability_flag, prior_education_flag, details) values
 ('e8000000-0000-0000-0000-000000000017', 'c8000000-0000-0000-0000-000000000001', 'Zz Test Seven', 'qb.student7@example.test', 'international', 'F', '7103', '1201', '4',
  '12', '2017', 'N', '01', 'N', 'N',
  '{"first_name": "Zz", "last_name": "Seven", "dob": "2000-01-01", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India"}'),
 ('e8000000-0000-0000-0000-000000000018', 'c8000000-0000-0000-0000-000000000001', 'Zz Real Eight', 'qb.student8@example.test', 'international', 'F', '7103', '1201', '4',
  '12', '2017', 'N', '01', 'N', 'N',
  '{"first_name": "Zz", "last_name": "Eight", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India"}');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, is_test, data, reference) values
 ('b8000000-0000-0000-0000-000000000007', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000017', 'Zz Test Seven', 'qb.student7@example.test', 'coe_issued', true, '{"values":{"study_reason":"12"}}', 'ZZ-QB-7'),
 ('b8000000-0000-0000-0000-000000000008', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000018', 'Zz Real Eight', 'qb.student8@example.test', 'coe_issued', false, '{"values":{"study_reason":"12"}}', 'ZZ-QB-8');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values
 ('b8000000-0000-0000-0000-000000000007', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000001'),
 ('b8000000-0000-0000-0000-000000000008', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000001');
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000007', 'coe', 'coe7.pdf', 8, repeat('7', 64), '\x255044462d312e34'::bytea, now(), 'E7777777', current_date),
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000008', 'coe', 'coe8.pdf', 8, repeat('8', 64), '\x255044462d312e34'::bytea, now(), 'E8888888', current_date);
set local session_replication_role = origin;
-- (written with triggers off: the student follows their applications as the trigger would)
select public.student_test_sync('e8000000-0000-0000-0000-000000000017');
select is((select string_agg(is_test::text, '|' order by id) from public.enrollment_students where id in ('e8000000-0000-0000-0000-000000000017', 'e8000000-0000-0000-0000-000000000018')),
  'true|false', 'TEST-USI fixture: a TEST student (no USI) and a real student whose USI is not verified');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (x->>'ok') || '|' || (x->>'detail') from jsonb_array_elements(public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000007')->'items') x where x->>'key' = 'usi'),
  'true|TEST student, USI test environment not configured: placed without a verified USI (logged)', 'TEST-USI the Issue check passes the USI item for a TEST student and says why');
select is((select x->>'ok' from jsonb_array_elements(public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000008')->'items') x where x->>'key' = 'usi'),
  'false', 'TEST-USI a real student still needs a verified USI before Issue');
select pg_temp.as_postgres();
update public.enrollment_applications set status = 'enrolled' where id = 'b8000000-0000-0000-0000-000000000007';
select is((select status from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000007' and archived_at is null), 'tentative',
  'TEST-USI the TEST student is placed without a verified USI');
select is((select detail ->> 'note' from public.portal_audit_log where action = 'usi_test_exempt' and target_id = 'e8000000-0000-0000-0000-000000000017'),
  'TEST student, USI test environment not configured', 'TEST-USI the placement is logged');
update public.enrollment_applications set status = 'enrolled' where id = 'b8000000-0000-0000-0000-000000000008';
select is((select count(*)::int from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000008'), 0, 'TEST-USI a real student is not placed without a verified USI');
select ok(exists (select 1 from public.qualification_tasks where application_id = 'b8000000-0000-0000-0000-000000000008' and kind = 'place_manually'
  and detail like '%a USI verified with the USI Registry%'), 'TEST-USI ...the refusal (a USI verified with the USI Registry) is a Place student manually task');

-- INDUCTION-PLACEMENT (owner 2026-12-09, 20261209010000): a signed induction is never lost to a placement problem. The signed form,
-- its PDF and the induction are recorded; the Qualification stays Tentative, the application Awaiting induction, staff get the task
-- "Induction done: placement needs attention" with the reason, and the student is not shown it. Record induction again starts it.
select pg_temp.as_postgres();
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8000000-0000-0000-0000-000000000019', 'qb.student9@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.enrollment_students(id, agency_id, full_name, email, residency_status, sex_code, birth_country_code, home_language_code, indigenous_status_code,
  school_level_code, school_level_year, at_school_flag, labour_force_code, disability_flag, prior_education_flag, student_number, details) values
 ('e8000000-0000-0000-0000-000000000019', 'c8000000-0000-0000-0000-000000000001', 'Zz Nina Nine', 'qb.student9@example.test', 'international', 'F', '7103', '1201', '4',
  '12', '2017', 'N', '01', 'N', 'N', 'ZZQB0009',
  '{"first_name": "Zz", "middle_name": "Nina", "last_name": "Nine", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India", "ec_name": "Zz Parent", "ec_phone": "0412345678", "ec_relationship": "Parent"}');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d8000000-0000-0000-0000-000000000019', 'a8000000-0000-0000-0000-000000000019', 'Zz Nina Nine', 'qb.student9@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d8000000-0000-0000-0000-000000000019', 'c8000000-0000-0000-0000-000000000001', 'student', 'e8000000-0000-0000-0000-000000000019');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b8000000-0000-0000-0000-000000000009', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000019', 'Zz Nina Nine', 'qb.student9@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-QB-9');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values
 ('b8000000-0000-0000-0000-000000000009', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000002');
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000009', 'coe', 'coe9.pdf', 8, repeat('9', 64), '\x255044462d312e34'::bytea, now(), 'E9999999', current_date);
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment) values ('b8000000-0000-0000-0000-000000000009', 'ABCDE12345', 'valid', 'test') on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'awaiting_induction' where id = 'b8000000-0000-0000-0000-000000000009';
select pg_temp.put('q9', (select id::text from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000009' and archived_at is null limit 1));
select is((select status from public.intake_enrolments where id = pg_temp.v('q9')), 'tentative', 'PLACEMENT fixture: Awaiting induction, the Qualification is Tentative');
-- the placement problem (a stand-in for the CoE weekly limit refusing the batch place when the Qualification starts)
create function pg_temp.zz_refuse_start() returns trigger language plpgsql as $$
begin
  if new.student_id = 'e8000000-0000-0000-0000-000000000019' and new.status = 'active' and old.status = 'tentative' then
    raise exception 'Zz Nina Nine would have 40 h of classes in the week of 8 Mar 2027: a CoE student has 20 h a week at most, catch-up and every other batch included.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger zz_refuse_start before update of status on public.intake_enrolments for each row execute function pg_temp.zz_refuse_start();
select pg_temp.as_user('a8000000-0000-0000-0000-000000000019');
select is((select (r->>'status') || '|' || (r->>'placementPending') || '|' || coalesce(r->>'placementProblem', '-') || '|' || (r ? 'submissionId')::text
           from (select public.induction_submit('b8000000-0000-0000-0000-000000000009', (select v::int from t where k = 'tv'), public.course_intake_today(),
    '{"topicsConfirmed": true, "cctvAcknowledged": true, "oshc": {"provider": "Bupa", "policyNumber": "P9", "expiry": "2099-01-01", "memberName": "Zz Nina Nine"}}'::jsonb,
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'UTF8'), 'base64')), jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%oshc\n%%EOF\n', 'UTF8'), 'base64'))) r) x),
  'awaiting_induction|true|-|true', 'PLACEMENT the student signs: no error, placement pending, the reason not shown to the student');
select is((select (f->>'placementPending') || '|' || (f->>'canSign') || '|' || coalesce(f->>'placementProblem', '-') || '|' || (f->'inducted' is not null)::text
           from (select public.induction_form('b8000000-0000-0000-0000-000000000009') f) x), 'true|false|-|true',
  'PLACEMENT the student''s form: inducted, placement pending ("We''ll confirm your class timetable shortly"), nothing to sign again');
select pg_temp.as_postgres();
select is((select e.status || '|' || a.status from public.intake_enrolments e join public.enrollment_applications a on a.id = e.application_id where e.id = pg_temp.v('q9')),
  'tentative|awaiting_induction', 'PLACEMENT the Qualification stays Tentative and the application Awaiting induction');
select is((select (i.recorded_by = 'a8000000-0000-0000-0000-000000000019')::text || '|' || (s.id is not null)::text
                  || '|' || (select count(*) from public.intake_enrolment_documents d where d.enrolment_id = pg_temp.v('q9') and d.kind = 'induction' and d.content is not null)::text
           from public.application_inductions i left join public.application_induction_submissions s on s.application_id = i.application_id
           where i.application_id = 'b8000000-0000-0000-0000-000000000009'), 'true|true|1', 'PLACEMENT the induction, the signed form and its PDF are stored');
select is((select count(*)::int from public.qualification_tasks where application_id = 'b8000000-0000-0000-0000-000000000009' and kind = 'induction_placement' and status = 'open'
             and enrolment_id = pg_temp.v('q9')::uuid and title = 'Induction done: placement needs attention' and detail like '%40 h of classes in the week of 8 Mar 2027%'), 1,
  'PLACEMENT staff get the task "Induction done: placement needs attention" with the real reason');
select ok(exists (select 1 from public.portal_audit_log where application_id = 'b8000000-0000-0000-0000-000000000009' and action = 'induction_placement_problem'
  and detail->>'reason' like '%40 h of classes%'), 'PLACEMENT the problem is in the audit log');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok((select f->>'placementProblem' from (select public.induction_form('b8000000-0000-0000-0000-000000000009') f) x) like '%40 h of classes%',
  'PLACEMENT staff see the reason on the induction');
-- once the placement is fixed, Record induction starts the Qualification and closes the task
select pg_temp.as_postgres();
drop trigger zz_refuse_start on public.intake_enrolments;
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (r->>'status') || '|' || (r->>'placementPending') from (select public.application_record_induction('b8000000-0000-0000-0000-000000000009', public.course_intake_today(), 'placement fixed') r) x),
  'active|false', 'PLACEMENT Record induction again starts the Qualification once the placement works');
select pg_temp.as_postgres();
select is((select string_agg(status, ',') from public.qualification_tasks where application_id = 'b8000000-0000-0000-0000-000000000009' and kind = 'induction_placement'), 'done',
  'PLACEMENT ...and closes the task');
select is((select (i.recorded_by = 'a8000000-0000-0000-0000-000000000019')::text || '|' || i.recorded_by_name || '|' || (i.inducted_on = public.course_intake_today())::text
             || '|' || (select count(*) from public.portal_audit_log l where l.application_id = i.application_id and l.action = 'induction_placement_retry')::text
           from public.application_inductions i where i.application_id = 'b8000000-0000-0000-0000-000000000009'), 'true|Zz Nina Nine|true|1',
  'PLACEMENT the retry keeps the student''s signed induction as recorded (the retry is logged)');
select * from finish();
rollback;
