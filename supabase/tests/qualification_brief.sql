begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- QUALIFICATION-BRIEF (owner 2026-11-27): the owner's Qualification brief, with the owner's decisions of 2026-11-27, checked against the
-- Qualification (20261128003517_qualification and later, 20261128014517_qualification_brief_fixes): creation at Enrolled (the CoE / VoE
-- enrols in one step), documents (study copies, personal ones linked), the moves and their reasons (from the list, Other with a note;
-- resume and complete without), PRISMS tasks, the daily start and no-show, completion and its dates, the Admin's date edit, the links
-- on unit enrolments and attempts, and the portal view. The released placement path (auto at Enrolled) is kept; no student_type column
-- or student_qualifications view (owner).
-- Fixtures only; rolled back. Run: node scripts/lab/staff-lab.mjs sql
select plan(320);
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

create temp table t(k text primary key, v text);
grant all on t to public;
create function pg_temp.v(text) returns uuid language sql stable as $$ select v::uuid from t where k = $1 $$;
create function pg_temp.put(text, text) returns void language sql as $$ insert into t values ($1, $2) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claim.sub', p::text, true); end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claim.sub', '', true); end $$;
-- runs a statement and always rolls it back: 'accepted' or 'refused: <message>' (a probe never changes the state of later checks)
-- INDUCTION-ONLY-PATH (2026-12-15): Record induction is retired; a finished induction (the session's confirmation / a staff-screen signature)
-- runs skyline_private.induction_record, called here as that path does (the caller's claims stay).
create function pg_temp.induct(p_app uuid, p_on date, p_note text) returns jsonb language sql security definer set search_path = public as $$
  select skyline_private.induction_record(p_app, p_on, p_note, auth.uid(), 'ZZ staff', 'slit_admin') $$;
grant execute on function pg_temp.induct(uuid, date, text) to authenticated;
create function pg_temp.probe(p_sql text) returns text language plpgsql as $$
begin
 begin execute p_sql; raise exception 'QBRIEF_PROBE_ACCEPTED';
 exception when others then if sqlerrm = 'QBRIEF_PROBE_ACCEPTED' then return 'accepted'; end if; return 'refused: ' || sqlerrm; end;
end $$;
create function pg_temp.reason(p_status text) returns text language sql stable as $$
 select label from public.qualification_status_reasons where status = p_status and is_active and not is_other order by sort, label limit 1 $$;
-- INDUCTION-SETUP-COMPLETE (owner 2026-12-21): an induction completes only with its payment plan confirmed and training plan allocated.
-- The cases below test signing and its effects, so each fixture's training plan is allocated when the induction is recorded (zz_setup_ready);
-- the setup-pending cases at the end drop it.
create function pg_temp.zz_setup_ready() returns trigger language plpgsql as $$
begin
  insert into public.student_training_plans(intake_enrolment_id, student_id, application_id, version, status, units, change_note, created_by_name)
  select e.id, e.student_id, e.application_id, 1, 'allocated', '[]'::jsonb, 'ZZ suite fixture', 'ZZ' from public.intake_enrolments e
   where e.application_id = new.application_id and e.archived_at is null and e.status in ('tentative', 'active')
     and not exists (select 1 from public.student_training_plans x where x.intake_enrolment_id = e.id and x.status = 'allocated');
  return new;
end $$;
create trigger zz_setup_ready before insert on public.application_inductions for each row execute function pg_temp.zz_setup_ready();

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
 ('f8000000-0000-0000-0000-000000000001', 'course-qb-test', pg_temp.today() + 10, pg_temp.today() + 200, 'QB later', 'coe'),
 ('f8000000-0000-0000-0000-000000000002', 'course-qb-test', pg_temp.today() - 8, pg_temp.today() + 190, 'QB now', 'coe');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values
 ('f8000000-0000-0000-0000-000000000001', 'unit-qb-1', pg_temp.today() + 10, pg_temp.today() + 200),
 ('f8000000-0000-0000-0000-000000000002', 'unit-qb-1', pg_temp.today() - 8, pg_temp.today() + 190);
-- an intake is a class group once it has a classroom (as the released suite does)
update public.course_intakes set classroom_id = (select x.classroom_id from public.course_intakes x where x.classroom_id is not null limit 1)
 where id in ('f8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-000000000002') and exists (select 1 from public.course_intakes x where x.classroom_id is not null);
-- a course goes live only with a tuition fee (TUITION-BEFORE-LIVE, 20261210160000)
insert into public.course_fee_items(course_id, item_type, label, amount_cents) values ('course-qb-test', 'tuition', 'Tuition', 1000000);
-- its two intakes override the course fees with $0 tuition (an intake's fees replace the course's), so the inductions here need no payment plan
insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents) values ('course-qb-test', 'f8000000-0000-0000-0000-000000000001', 'tuition', 'Tuition', 0), ('course-qb-test', 'f8000000-0000-0000-0000-000000000002', 'tuition', 'Tuition', 0);
-- and takes new students only with an active trainer and an active room (COURSE-NEEDS-STAFF, 20261210160000)
insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('7f000000-0000-0000-0000-0000000000b1', 'ZZ', 'Course trainer', 'zz.qb.course.trainer@blackhole.postmarkapp.com', 'active');
insert into public.course_trainers(course_id, staff_id, status, source) values ('course-qb-test', '7f000000-0000-0000-0000-0000000000b1', 'confirmed', 'manual');
insert into public.course_default_rooms(course_id, room_id) select 'course-qb-test', k.id from public.classrooms k where k.is_active order by k.name limit 1;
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
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000001', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E1234567', pg_temp.today()),
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000002', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E7654321', pg_temp.today());
insert into public.enrollment_offer_letters(application_id, source, recipient_kind, file_name, size_bytes, sha256, content, signed_content, signed_sha256, accepted_at, accepted_via)
 values ('b8000000-0000-0000-0000-000000000001', 'upload', 'student', 'offer.pdf', 8, repeat('b', 64), '\x255044462d312e34'::bytea, '\x255044462d312e35'::bytea, repeat('c', 64), now(), 'signing');
insert into public.enrollment_application_documents(application_id, category, bucket_name, storage_path, filename, mime_type, file_size, is_current) values
 ('b8000000-0000-0000-0000-000000000001', 'Other', 'enrollment-documents', 'b8000000-0000-0000-0000-000000000001/validated-1.pdf', 'credit-evidence.pdf', 'application/pdf', 100, true),
 ('b8000000-0000-0000-0000-000000000001', 'Passport', 'enrollment-documents', 'b8000000-0000-0000-0000-000000000001/validated-2.pdf', 'passport.pdf', 'application/pdf', 100, true);
set local session_replication_role = origin;
-- APPLICATION-DELETE-TEST-ALL (owner 2026-12-18): a SLIT Admin deletes a test application with everything linked to it (here its CoE registration);
-- anyone else is refused and withdraws it; the student and the other applications stay
-- its own application with a CoE registration (written with triggers off, as the fixtures above)
set local session_replication_role = replica;
insert into public.enrollment_students(id, agency_id, full_name, email) values ('e8000000-0000-0000-0000-000000000099', 'c8000000-0000-0000-0000-000000000001', 'Zz Brief Delete', 'qb.delete@example.test');
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values ('b8000000-0000-0000-0000-000000000099', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000099', 'Zz Brief Delete', 'qb.delete@example.test', 'offer_accepted', '{"values":{"study_reason":"12"}}', 'ZZ-QB-99');
insert into public.enrollment_registrations(id, application_id, state, coe_number, lodged_at, lodged_by, verified_at, verified_by) values ('98000000-0000-0000-0000-000000000099', 'b8000000-0000-0000-0000-000000000099', 'verified', 'E9999999', now(), 'a8000000-0000-0000-0000-000000000001', now(), 'a8000000-0000-0000-0000-000000000001');
set local session_replication_role = origin;
select pg_temp.put('docs', (select count(*)::text from public.enrollment_application_documents where id in (select public.application_delete_document_ids('b8000000-0000-0000-0000-000000000099'))));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000011');
select is(pg_temp.probe($q$select public.portal_delete_draft_prepare('b8000000-0000-0000-0000-000000000001')$q$), 'refused: This application has records linked to it (CoE, payments, invoices, enrolment or induction), so it cannot be deleted. Withdraw it instead; only a SLIT Admin can delete a test application with everything linked to it.', 'a student cannot delete an application other records keep');
select is((public.application_delete_linked_preview('b8000000-0000-0000-0000-000000000099')->>'blocked'), null, 'preview: not for a non-admin');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((public.application_delete_linked_preview('b8000000-0000-0000-0000-000000000099')->>'blocked')::boolean, true, 'preview: the CoE registration blocks a plain delete');
select ok((public.application_delete_linked_preview('b8000000-0000-0000-0000-000000000099')->'linked') ? 'enrollment_registrations', 'preview: lists the registration ' || (public.application_delete_linked_preview('b8000000-0000-0000-0000-000000000099')->'linked')::text);
select is(pg_temp.probe($q$select public.application_purge_linked('b8000000-0000-0000-0000-000000000099', true)$q$), 'refused: permission denied for function application_purge_linked', 'purge: never callable directly');
select ok(public.portal_delete_draft_prepare('b8000000-0000-0000-0000-000000000099') ? 'documents', 'admin: prepare passes');
select ok(public.portal_delete_draft_application('b8000000-0000-0000-0000-000000000099',
  (select v::int from t where k = 'docs')) ? 'linked', 'admin: delete passes');
select pg_temp.as_postgres();
select is((select count(*)::int from public.enrollment_applications where id = 'b8000000-0000-0000-0000-000000000099') + (select count(*)::int from public.enrollment_registrations where application_id = 'b8000000-0000-0000-0000-000000000099'), 0, 'the application and its registration are gone');
select is((select count(*)::int from public.enrollment_students where id = 'e8000000-0000-0000-0000-000000000099') + (select count(*)::int from public.enrollment_applications where id in ('b8000000-0000-0000-0000-000000000001','b8000000-0000-0000-0000-000000000002','b8000000-0000-0000-0000-000000000004')), 4, 'the student and the other applications stay');
select pg_temp.as_postgres();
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
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', '', '', null, pg_temp.today() + 60)$$, pg_temp.v('q1'))) like 'refused:%', 'REASON a reason is required to defer');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', 'Not a reason from the list', '', null, pg_temp.today() + 60)$$, pg_temp.v('q1'))) like 'refused:%', 'REASON the reason comes from the list');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', '%s')$$, pg_temp.v('q1'), pg_temp.reason('deferred'))) like 'refused:%', 'DEFER a resume date is required');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', (select label from public.qualification_status_reasons where status = 'deferred' and is_other limit 1), '', null, pg_temp.today() + 60)$$, pg_temp.v('q1'))) like 'refused:%', 'REASON an "Other" reason needs a note');
select lives_ok(format($$select public.qualification_set_status('%s', 'deferred', '%s', 'Surgery', null, pg_temp.today() + 60)$$, pg_temp.v('q1'), pg_temp.reason('deferred')), 'DEFER with a reason and a resume date');
select is((select status || '|' || resume_date::text from public.intake_enrolments where id = pg_temp.v('q1')), 'deferred|' || (pg_temp.today() + 60)::text, 'DEFER status and resume date stored');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open' and due_on = public.course_intake_today() + 14), 1, 'PRISMS an international deferral opens "Report in PRISMS within 14 days"');
select pg_temp.as_postgres();
select ok(pg_temp.probe(format($$update public.intake_enrolments set status = 'completed' where id = '%s'$$, pg_temp.v('q1'))) like 'refused:%', 'RULES the database refuses Deferred -> Completed, whoever writes it');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.qualification_moves('deferred'), array['active', 'withdrawn'], 'MOVES Deferred: In Progress or Cancelled');
select lives_ok(format($$select public.qualification_set_status('%s', 'active')$$, pg_temp.v('q1')), 'RESUME Deferred -> In Progress needs no reason');
select is((select status || '|' || coalesce(resume_date::text, '-') from public.intake_enrolments where id = pg_temp.v('q1')), 'active|-', 'RESUME In Progress, the resume date cleared');
select is(public.qualification_moves('active'), array['deferred', 'suspended', 'withdrawn', 'completed'], 'MOVES In Progress: Deferred, Suspended, Cancelled, Completed');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'completed', 'All units competent')$$, pg_temp.v('q1'))) like 'refused:%', 'COMPLETE refused while a unit has no result');
select lives_ok(format($$select public.qualification_set_status('%s', 'suspended', '%s', '', null, pg_temp.today() + 30)$$, pg_temp.v('q1'), pg_temp.reason('suspended')), 'SUSPEND In Progress -> Suspended');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open'), 2, 'PRISMS a suspension opens its own task');
select lives_ok(format($$select public.qualification_set_status('%s', 'withdrawn', '%s', 'Returned home', pg_temp.today())$$, pg_temp.v('q1'), pg_temp.reason('withdrawn')), 'CANCEL Suspended -> Cancelled');
select is((select status || '|' || (withdrawn_on = pg_temp.today())::text from public.intake_enrolments where id = pg_temp.v('q1')), 'withdrawn|true', 'CANCEL Cancelled with its withdrawal date');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'refund_check' and status = 'open'), 1, 'CANCEL flags a refund check');
select is((select actual_completion_date from public.intake_enrolments where id = pg_temp.v('q1')), pg_temp.today(), 'CANCEL sets the actual completion date (the withdrawal date)');
select is(public.qualification_moves('withdrawn'), array[]::text[], 'FINAL Cancelled offers no move');
select ok(pg_temp.probe(format($$select public.qualification_undo('%s', 'Not a reason from the list')$$, pg_temp.v('q1'))) like 'refused:%', 'UNDO takes a reason from the list');
select lives_ok(format($$select public.qualification_undo('%s', '%s')$$, pg_temp.v('q1'), coalesce(pg_temp.reason('undo'), 'Recorded in error')), 'UNDO an Admin undoes the cancellation with a reason');
select is((select status || '|' || coalesce(actual_completion_date::text, '-') from public.intake_enrolments where id = pg_temp.v('q1')), 'active|-', 'UNDO back to In Progress, the actual completion date cleared');
select is((select count(*)::int from public.intake_enrolment_status_history where enrolment_id = pg_temp.v('q1') and reason is distinct from 'Dates changed'), 6, 'HISTORY every change recorded (created, deferred, resumed, suspended, cancelled, undone)');
select ok(exists (select 1 from public.intake_enrolment_status_history where enrolment_id = pg_temp.v('q1') and reason like 'Undo:%'), 'HISTORY the undo names its reason');
select ok(pg_temp.probe(format($$select public.qualification_task_close('%s', '')$$, (select id from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open' order by created_at, id limit 1))) like 'refused:%', 'PRISMS closing a task needs the PRISMS reference');
select lives_ok(format($$select public.qualification_task_close('%s', 'PRISMS-REF-1')$$, (select id from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and kind = 'prisms_report' and status = 'open' order by created_at, id limit 1)), 'PRISMS closed with the reference');
select ok(pg_temp.probe(format($$select public.qualification_set_dates('%s', pg_temp.today() + 20, pg_temp.today() + 5)$$, pg_temp.v('q1'))) like 'refused:%', 'DATES expected completion before commencement is refused');
select lives_ok(format($$select public.qualification_set_dates('%s', pg_temp.today() + 12, pg_temp.today() + 210, 'Late arrival agreed')$$, pg_temp.v('q1')), 'DATES an Admin edits commencement and expected completion');
select is((select (course_start_date = pg_temp.today() + 12)::text || '|' || (course_end_date = pg_temp.today() + 210)::text from public.intake_enrolments where id = pg_temp.v('q1')), 'true|true', 'DATES stored');
select ok(exists (select 1 from public.intake_enrolment_status_history where enrolment_id = pg_temp.v('q1') and reason = 'Dates changed' and note like '%Late arrival agreed%'), 'DATES the change is logged in the history');
select pg_temp.as_postgres();
select ok(pg_temp.probe(format($$update public.intake_enrolment_status_history set reason = 'x' where enrolment_id = '%s'$$, pg_temp.v('q1'))) like 'refused:%', 'HISTORY append-only: no edits');
select ok(pg_temp.probe(format($$delete from public.intake_enrolment_status_history where enrolment_id = '%s'$$, pg_temp.v('q1'))) like 'refused:%', 'HISTORY append-only: no deletes');

-- ---------------------------------------------------------------- completed only with every unit's result; the brief's links and dates
insert into public.lms_intake_students(intake_id, student_id) values ('f8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000011') on conflict do nothing;
insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, assigned_start_date, assigned_end_date)
 values ('f8000000-0000-0000-0000-000000000001', 'unit-qb-1', 'e8000000-0000-0000-0000-000000000011', 'course-qb-test', pg_temp.today() + 10, pg_temp.today() + 200)
 on conflict (intake_id, unit_id, student_id) do nothing;
-- (the result itself is the assessments' business: recorded here directly)
set local session_replication_role = replica;
update public.lms_unit_students set outcome_code = '20', actual_start_date = pg_temp.today(), actual_end_date = pg_temp.today()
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
set local session_replication_role = replica;
update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || '{"usi_exemption":"INTOFF"}' where id = 'e8000000-0000-0000-0000-000000000011'; -- CERT-ISSUE-USI fixture
set local session_replication_role = origin;
insert into public.course_completions(enrolment_id, student_id, course_id, kind, certificate_no, student_name, issued_at)
 values (pg_temp.v('q1'), 'e8000000-0000-0000-0000-000000000011', 'course-qb-test', 'certificate', 'QB-CERT-1', 'Zz Brief One', now());
select is((select award_issued_date from public.intake_enrolments where id = pg_temp.v('q1')), (now() at time zone public.institution_tz())::date, 'AWARD issuing the certificate sets the award issued date');
update public.course_completions set revoked_at = now(), revoked_by = 'a8000000-0000-0000-0000-000000000001', revoke_reason = 'test' where enrolment_id = pg_temp.v('q1') and kind = 'certificate';
select is((select award_issued_date from public.intake_enrolments where id = pg_temp.v('q1')), null, 'AWARD revoking it clears the date');
set local session_replication_role = replica;
update public.enrollment_students set details = coalesce(details, '{}'::jsonb) - 'usi_exemption' where id = 'e8000000-0000-0000-0000-000000000011'; -- CERT-ISSUE-USI fixture
set local session_replication_role = origin;

-- ---------------------------------------------------------------- the daily start and the no-show
select pg_temp.as_postgres();
update public.enrollment_applications set status = 'enrolled' where id = 'b8000000-0000-0000-0000-000000000002';
select pg_temp.put('q2', (select id::text from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000002'));
select ok(pg_temp.v('q2') is not null, 'DAILY a Qualification in an intake that already started is created');
select lives_ok($$select public.qualification_daily()$$, 'DAILY the job runs');
-- INDUCTION-NO-INPROGRESS (owner 2026-12-17): the daily job no longer starts it; the recorded induction does, dated from the commencement date
select is((select status from public.intake_enrolments where id = pg_temp.v('q2')), 'tentative', 'INDUCTION-NO-INPROGRESS the daily job does not start it (it waits for the induction)');
insert into public.application_inductions(application_id, inducted_on, note, recorded_by_name) values ('b8000000-0000-0000-0000-000000000002', public.course_intake_today(), 'brief suite', 'Suite');
select is(public.qualification_start_due(pg_temp.v('q2')::uuid), 0, 'INDUCTION-SETUP-COMPLETE a signed induction not completed yet does not start it');
select set_config('induction.completing', 'on', true);
update public.application_inductions set completed_at = now(), completed_by_name = 'Suite' where application_id = 'b8000000-0000-0000-0000-000000000002';
select set_config('induction.completing', '', true);
select is(public.qualification_start_due(pg_temp.v('q2')::uuid), 1, 'INDUCTION-NO-INPROGRESS the completed induction starts it');
select lives_ok($$select public.qualification_daily()$$, 'DAILY the job runs again (no-show check)');
select is((select status || '|' || (select h.effective_on from public.intake_enrolment_status_history h where h.enrolment_id = e.id and h.to_status = 'active')::text
           from public.intake_enrolments e where e.id = pg_temp.v('q2')), 'active|' || (select coalesce(course_start_date, enrolled_on)::text from public.intake_enrolments where id = pg_temp.v('q2')),
  'DAILY it is In Progress from its commencement date');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q2') and kind = 'prisms_report' and status = 'open'), 1, 'NO-SHOW no attendance 7 days after the commencement date (released rule; the brief says by the commencement date): a PRISMS task');

-- ---------------------------------------------------------------- who sees what
select pg_temp.as_user('a8000000-0000-0000-0000-000000000011');
select ok(not (public.portal_qualifications('b8000000-0000-0000-0000-000000000001')::text ~* '"(note|status_?note|statusNote|history)"'), 'PORTAL the student sees no internal note or history');
select ok(pg_temp.probe($$select public.portal_qualifications('b8000000-0000-0000-0000-000000000002')$$) like 'refused:%' or public.portal_qualifications('b8000000-0000-0000-0000-000000000002') = '[]'::jsonb, 'PORTAL another student''s Qualification is not shown');
select ok(pg_temp.probe(format($$select public.qualification_set_status('%s', 'deferred', 'x', '', null, pg_temp.today() + 60)$$, pg_temp.v('q2'))) like 'refused:%', 'PORTAL a student cannot change a status');

-- ---------------------------------------------------------------- existing behaviour and the one-step CoE
select pg_temp.as_postgres();
-- PHASE4-REGISTERS (20261130060000): the markable roster comes from class_session_roll (In Progress students only); suspended and deferred
-- students of the cohort are listed apart under offRegister, greyed out, so the trainer sees why they are missing.
select ok(split_part(pg_get_functiondef('public.trainer_session_attendance(uuid)'::regprocedure), '''offRegister''', 1) !~ '''deferred'''
  and pg_get_functiondef('public.trainer_session_attendance(uuid)'::regprocedure) ~ 'class_session_roll'
  and pg_get_functiondef((select oid from pg_proc where proname = 'class_session_roll' and pronamespace = 'public'::regnamespace)) !~ '''deferred''', 'PAUSE the attendance roster lists In Progress students only');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select lives_ok($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000003', 'coe', 'E3333333', pg_temp.today(), 'coe.pdf', encode(convert_to(E'%PDF-1.4
1 0 obj<<>>endobj
trailer<<>>
%%EOF
', 'UTF8'), 'base64'), '', false)$$,
  'ONE STEP the Admin records the CoE');
select is((select status from public.enrollment_applications where id = 'b8000000-0000-0000-0000-000000000003'), 'awaiting_induction', 'ONE STEP recording the CoE makes the application Awaiting induction (AWAITING-INDUCTION 20261207220000)');
-- both lines are written at the same moment, so the order is what follows what (the screens order them the same way: src/lib/historyOrder.ts)
select is((select string_agg(h.previous_status || '>' || h.new_status || ':' || coalesce(h.action_key, ''), ' then ' order by h.created_at, s.sort)
   from public.enrollment_application_status_history h join public.application_statuses s on s.value = h.new_status where h.application_id = 'b8000000-0000-0000-0000-000000000003'),
  'offer_accepted>coe_issued:issue_coe then coe_issued>awaiting_induction:enrol', 'ONE STEP the history reads CoE / VoE issued, then Awaiting induction');
select is((select enrolled_on from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000003' limit 1), pg_temp.today() + 10, 'ONE STEP the enrolment date is the issue date, never before its intake starts (QB later starts in 10 days)');
select ok(exists (select 1 from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000003'), 'ONE STEP and creates its Qualification');
select ok(pg_temp.probe($$select public.change_application_status('b8000000-0000-0000-0000-000000000003', 'enrol', '{}')$$) like 'refused:%', 'ONE STEP "Mark as enrolled" cannot be chosen any more');
select is((select is_automatic from public.application_status_transitions where from_status = 'coe_issued' and action_key = 'enrol'), true, 'ONE STEP the enrol move is automatic (not in Take action)');
select is((select to_status from public.application_status_transitions where from_status = 'coe_issued' and action_key = 'enrol'), 'awaiting_induction', 'AWAITING the automatic move goes to Awaiting induction, not Enrolled');
-- COE-RECORDS-REGISTRATION (owner 2026-12-07): with no registration, Issue CoE / VoE records and verifies it from the number and the PDF.
select is((public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000004')->>'ready')::boolean, true, 'CHECK an accepted offer with no registration is ready to issue');
select is(public.issue_coe_voe_check('b8000000-0000-0000-0000-000000000004')->'registration'->>'state', 'none', 'CHECK and says no registration exists yet');
select ok(pg_temp.probe($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000004', 'coe', 'E4 4', pg_temp.today(), 'coe.pdf', encode(convert_to(E'%PDF-1.4
%%EOF
', 'UTF8'), 'base64'), '', false)$$) like 'refused:%6-20 letters%', 'REGISTRATION a number that cannot be the registration''s CoE number is refused');
select lives_ok($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000004', 'coe', 'e4444444', pg_temp.today(), 'coe4.pdf', encode(convert_to(E'%PDF-1.4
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
-- INDUCTION-NO-QUALIFICATION (2026-12-17): the VoE makes the Qualification in the same step (or is refused), so this student has full AVETMISS details
update public.enrollment_students set sex_code = 'F', birth_country_code = '7103', home_language_code = '1201', indigenous_status_code = '4', school_level_code = '12',
  school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
  details = details || jsonb_build_object('first_name', 'Zz', 'last_name', 'Five')
    || '{"dob": "2000-01-01", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
 where id = 'e8000000-0000-0000-0000-000000000015';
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
select ok(pg_temp.probe($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000005', 'coe', 'E5555555', pg_temp.today(), 'coe5.pdf', encode(convert_to(E'%PDF-1.4
1 0 obj<<>>endobj
trailer<<>>
%%EOF
', 'UTF8'), 'base64'), '', false)$$) like 'refused: A CoE is only for international students: this student is recorded as an Australian permanent resident%', 'DOMESTIC a CoE for a permanent resident is refused with the reason');
select is(pg_temp.probe($$select public.issue_coe_voe('b8000000-0000-0000-0000-000000000005', 'voe', 'V5555555', pg_temp.today(), 'voe5.pdf', encode(convert_to(E'%PDF-1.4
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
select throws_ok($$select public.application_record_induction('b8000000-0000-0000-0000-000000000004', public.course_intake_today() - 2, null)$$,
  '22023', 'Record induction is retired: the student becomes Active when their induction session is finished (Students › Induction).', 'INDUCTION-ONLY-PATH Record induction is retired');
select throws_ok($$select public.change_application_status('b8000000-0000-0000-0000-000000000004', 'set_active', '{}'::jsonb)$$,
  '22023', NULL, 'INDUCTION-ONLY-PATH no manual Awaiting induction -> Active (the transition is off)');
select pg_temp.as_postgres();
select throws_ok($$update public.application_status_transitions set is_active = true where from_status = 'awaiting_induction' and to_status = 'active'$$,
  '23514', NULL, 'INDUCTION-ONLY-PATH the Awaiting induction -> Active transition cannot be turned on again');
select throws_ok($$select set_config('application.manual_active', 'on', true); update public.enrollment_applications set status = 'active' where id = 'b8000000-0000-0000-0000-000000000004'$$,
  '22023', 'An application Awaiting induction becomes Active when the student''s induction session is finished (Students › Induction).',
  'INDUCTION-ONLY-PATH a direct manual move to Active is refused');
select throws_ok($$update public.enrollment_applications set status = 'completed' where id = 'b8000000-0000-0000-0000-000000000004'$$,
  '23514', 'An application becomes Completed by itself when its Qualification is Completed.', 'INDUCTION-ONLY-PATH a direct move to Completed is refused');
select set_config('application.manual_active', '', true);
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.induct('b8000000-0000-0000-0000-000000000004', public.course_intake_today() - 2, 'ZZ induction')->>'status', 'completed',
  'INDUCTION-COMPLETES finishing the induction makes the Enrollment Form Completed (was Active)');
select is((select e.status || '|' || (select h.effective_on from public.intake_enrolment_status_history h where h.enrolment_id = e.id and h.to_status = 'active')::text
           from public.intake_enrolments e where e.id = pg_temp.v('q4')), 'active|' || (select coalesce(course_start_date, enrolled_on)::text from public.intake_enrolments where id = pg_temp.v('q4')),
  'INDUCTION-NO-INPROGRESS the Qualification is In Progress, dated from its course start (never the induction date)');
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
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000006', 'coe', 'coe6.pdf', 8, repeat('6', 64), '\x255044462d312e34'::bytea, now(), 'E6666666', pg_temp.today());
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment) values ('b8000000-0000-0000-0000-000000000006', 'ABCDE12345', 'valid', 'test') on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'awaiting_induction' where id = 'b8000000-0000-0000-0000-000000000006';
select pg_temp.put('q6', (select id::text from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000006' and archived_at is null limit 1));
select is((select status from public.intake_enrolments where id = pg_temp.v('q6')), 'tentative', 'ONLINE fixture: Awaiting induction, the Qualification is Tentative');
-- the current form version, read here (the table has no grant to the signed-in roles; only the functions read it)
select pg_temp.put('tv', (select max(version)::text from public.induction_templates));
-- INDUCTION-SESSIONS (owner 2026-12-09, 20261209320000): the student signs only during an induction session a staff member started on
-- campus (a scanned QR token, or its code, gives that student a signing pass, checked again when they sign); signing no longer records
-- the induction: staff confirm attendance at the end of the session (witness), or a student signs on a staff device, witnessed.
select pg_temp.as_postgres();
insert into public.locations(id, name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('78000000-0000-0000-0000-000000000001', 'ZZ QB Campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZQB1');
insert into public.classrooms(id, name, capacity, location_id) values ('78000000-0000-0000-0000-000000000002', 'ZZ QB Room 1', 30, '78000000-0000-0000-0000-000000000001');
-- a second student Awaiting induction (#20), for Confirm all present and attending another session
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8000000-0000-0000-0000-000000000020', 'qb.student20@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.enrollment_students(id, agency_id, full_name, email, residency_status, sex_code, birth_country_code, home_language_code, indigenous_status_code,
  school_level_code, school_level_year, at_school_flag, labour_force_code, disability_flag, prior_education_flag, student_number, details) values
 ('e8000000-0000-0000-0000-000000000020', 'c8000000-0000-0000-0000-000000000001', 'Zz Tara Twenty', 'qb.student20@example.test', 'international', 'F', '7103', '1201', '4',
  '12', '2017', 'N', '01', 'N', 'N', 'ZZQB0020',
  '{"first_name": "Zz", "middle_name": "Tara", "last_name": "Twenty", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India", "ec_name": "Zz Parent", "ec_phone": "0412345678", "ec_relationship": "Parent"}');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d8000000-0000-0000-0000-000000000020', 'a8000000-0000-0000-0000-000000000020', 'Zz Tara Twenty', 'qb.student20@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d8000000-0000-0000-0000-000000000020', 'c8000000-0000-0000-0000-000000000001', 'student', 'e8000000-0000-0000-0000-000000000020');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b8000000-0000-0000-0000-000000000010', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000020', 'Zz Tara Twenty', 'qb.student20@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-QB-10');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values
 ('b8000000-0000-0000-0000-000000000010', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000002');
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000010', 'coe', 'coe10.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E1010101', pg_temp.today());
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment) values ('b8000000-0000-0000-0000-000000000010', 'ABCDE12345', 'valid', 'test') on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'awaiting_induction' where id = 'b8000000-0000-0000-0000-000000000010';
-- the session token / code of a window (read as the database owner: the secret never leaves the database)
create function pg_temp.tok(p_session uuid, p_back integer default 0) returns text language sql as $$
  select skyline_private.induction_session_token(s.id, s.secret, skyline_private.induction_window() - p_back) from public.induction_sessions s where s.id = p_session $$;
create function pg_temp.code(p_session uuid) returns text language sql as $$
  select skyline_private.induction_session_code(s.id, s.secret, skyline_private.induction_window()) from public.induction_sessions s where s.id = p_session $$;
-- a valid signing call for an application with a session pass (as the caller set before)
create function pg_temp.sign_with(p_app uuid, p_member text, p_session jsonb) returns jsonb language sql as $$
  select public.induction_submit(p_app, (select v::int from t where k = 'tv'), public.course_intake_today(),
    jsonb_build_object('topicsConfirmed', true, 'cctvAcknowledged', true, 'oshc', jsonb_build_object('provider', 'Bupa', 'policyNumber', 'P1', 'expiry', '2099-01-01', 'memberName', p_member)),
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'UTF8'), 'base64')),
    jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%oshc\n%%EOF\n', 'UTF8'), 'base64')), null, p_session) $$;
create function pg_temp.office_pdf() returns jsonb language sql as $$
  select jsonb_build_object('name', 'in-person.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%completed in person\n%%EOF\n', 'UTF8'), 'base64')) $$;

-- INDUCTION-WITNESS-ROLES (20261209340000): a CMS Admin or RTO Manager runs sessions without an HR staff profile (recorded with name and
-- role); a CMS Editor without a staff profile cannot; nobody in Switch view
select pg_temp.as_postgres();
update public.cms_users set role = 'Editor', rto_manager = false where id = 'qb-admin';
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok(pg_temp.probe($$select public.induction_session_start('78000000-0000-0000-0000-000000000001', null, now() + interval '2 hours')$$) like 'refused: Reviewer access required%',
  'WITNESS ROLES a CMS Editor without a staff profile cannot run a session');
select pg_temp.as_postgres();
update public.cms_users set rto_manager = true where id = 'qb-admin';
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select pg_temp.put('s0', public.induction_session_start('78000000-0000-0000-0000-000000000001', null, now() + interval '2 hours')->>'id');
select pg_temp.as_postgres();
select is((select started_by_name from public.induction_sessions where id = pg_temp.v('s0')), 'QB Admin (RTO Manager)', 'WITNESS ROLES an RTO Manager without a staff profile starts a session, recorded with the role');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.induction_session_end(pg_temp.v('s0'))->'session'->>'open', 'false', 'WITNESS ROLES ...and ends it');
select is(pg_temp.probe(format($$select public.induction_session_update('%s', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 'ZZ')$$, pg_temp.v('s0'))),
  'refused: Only an Admin can change an induction session.', 'INDUCTIONS-PAGE an RTO Manager who is not an Admin cannot move a session');
select pg_temp.as_postgres();
update public.cms_users set role = 'Admin' where id = 'qb-admin';
-- INDUCTIONS-PAGE (20261218280000): an Admin corrects an ended session's date and time with a reason, logged with who and why
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.induction_session_update('%s', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', ' ')$$, pg_temp.v('s0'))),
  'refused: Give the reason for the change.', 'INDUCTIONS-PAGE a reason is required');
-- INDUCTION-MOVE (20261221100000): a session's own date and time only before it starts (one student's date: Change date moves the student)
select is(pg_temp.probe(format($$select public.induction_session_update('%s', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 'ZZ')$$, pg_temp.v('s0'))),
  'refused: This session has already started: its date and time stay. To correct one student''s induction date, use Change date on that student.', 'INDUCTION-MOVE an ended session keeps its date and time');
select pg_temp.put('s0b', public.induction_session_start(null, null, now() + interval '26 hours', null, now() + interval '1 day', 'ZZ planned')->>'id');
select is(pg_temp.probe(format($$select public.induction_session_update('%s', now() + interval '2 days', now() + interval '2 days' - interval '1 hour', 'ZZ')$$, pg_temp.v('s0b'))),
  'refused: The end time must be after the start time.', 'INDUCTIONS-PAGE the end is after the start');
select lives_ok(format($$select public.induction_session_update('%s', date_trunc('minute', now()) + interval '3 days', date_trunc('minute', now()) + interval '3 days' + interval '2 hours', 'ZZ held on Monday')$$, pg_temp.v('s0b')),
  'INDUCTIONS-PAGE an Admin moves a session that has not started');
select pg_temp.as_postgres();
select is((select (ends_at - starts_at)::text || '|' || (ended_at is null)::text from public.induction_sessions where id = pg_temp.v('s0b')),
  '02:00:00|true', 'INDUCTIONS-PAGE the new date and time are stored');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (x->>'reason') || '|' || (coalesce(x->>'by', '') <> '')::text from jsonb_array_elements(public.induction_session_changes(pg_temp.v('s0b'))) x limit 1),
  'ZZ held on Monday|true', 'INDUCTIONS-PAGE the change is logged with who and why');
select is(public.induction_session_delete(pg_temp.v('s0b'))->>'deleted', pg_temp.v('s0b')::text, 'INDUCTION-MOVE an empty session is deleted by an Admin');
select pg_temp.as_postgres();
select is((select count(*)::int from public.induction_sessions where id = pg_temp.v('s0b')) || '|' || (select count(*)::int from public.portal_audit_log where action = 'induction_session_deleted' and target_id = pg_temp.v('s0b')::text),
  '0|1', 'INDUCTION-MOVE ...gone, and logged');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select pg_temp.as_postgres();
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (o->>'canRun') || '|' || (o->'me'->>'label') from (select public.induction_overview() o) x), 'true|QB Admin (Admin, RTO Manager)', 'WITNESS ROLES an Admin can run sessions; the page knows the witness name and role');
-- Switch view (the session cache admin_view_current reads, as for a switched session)
select set_config('request.jwt.claims', '{"sub": "a8000000-0000-0000-0000-000000000001", "role": "authenticated", "session_id": "qb-switch"}', true);
select set_config('skyline.view_switch', 'qb-switch|{"targetName": "Zz Someone", "adminName": "QB Admin"}', true);
select ok(pg_temp.probe($$select public.induction_session_start('78000000-0000-0000-0000-000000000001', null, now() + interval '2 hours')$$) like 'refused: Switch view: induction sessions are run from your own login%',
  'WITNESS ROLES nobody runs a session in Switch view');
select is((public.induction_overview()->>'canRun'), 'false', 'WITNESS ROLES ...and the page offers no Start in Switch view');
select set_config('request.jwt.claims', '', true);
select set_config('skyline.view_switch', '', true);
-- an active HR staff profile (the QB Admin's) also runs sessions; as an Admin the role recorded stays "Admin, RTO Manager"
select pg_temp.as_postgres();
insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) values ('78000000-0000-0000-0000-000000000009', 'a8000000-0000-0000-0000-000000000001', 'QB', 'Admin', 'qb.admin.staff@example.test', 'active');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok(pg_temp.probe($$select public.induction_session_start('78000000-0000-0000-0000-000000000001', null, now() - interval '1 minute')$$) like 'refused: Choose an end time%',
  'SESSIONS a session ends in the future');
-- INDUCTION-EXPECTED (20261215250000): the students ticked for the session are stored with it; only students Awaiting induction
select ok(pg_temp.probe($$select public.induction_session_start('78000000-0000-0000-0000-000000000001', null, now() + interval '2 hours', array['00000000-0000-0000-0000-0000000000ff']::uuid[])$$) like 'refused: Only students Awaiting induction can be ticked%',
  'EXPECTED a student who is not Awaiting induction cannot be ticked for a session');
select pg_temp.put('s1', public.induction_session_start('78000000-0000-0000-0000-000000000001', '78000000-0000-0000-0000-000000000002', now() + interval '2 hours',
  array['b8000000-0000-0000-0000-000000000006', 'b8000000-0000-0000-0000-000000000010']::uuid[])->>'id');
select is((select string_agg((x->>'applicationId') || ':' || (x->>'joined'), ',' order by x->>'applicationId') from jsonb_array_elements(public.induction_session_live(pg_temp.v('s1'))->'expected') x),
  'b8000000-0000-0000-0000-000000000006:false,b8000000-0000-0000-0000-000000000010:false', 'EXPECTED the ticked students come with the session, none joined yet');
select pg_temp.as_postgres();
select is((select count(*)::int from public.induction_session_expected where session_id = pg_temp.v('s1')), 2, 'EXPECTED stored in the database with the session (any computer, the classroom screen)');
-- INDUCTION-STUDENTS-TAB / INDUCTION-REMINDER (20261221210000): the Students tab lists the expected student with the session's date; Remind
-- sends one email through the hub template, records it in the history, warns (never blocks) within 24 hours; admins only
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (x->>'dateKind') || '|' || (x->>'sessionId' = pg_temp.v('s1')::text)::text || '|' || (x->>'joined') || '|' || coalesce(x->>'lastRemindedAt', 'never')
   from jsonb_array_elements(public.induction_awaiting_students()->'students') x where x->>'applicationId' = 'b8000000-0000-0000-0000-000000000006'),
  'session|true|false|never', 'INDUCTION-STUDENTS-TAB a student expected in a session is listed with the session date, not joined, never reminded');
select pg_temp.as_postgres();
update public.enrollment_students set email = 'zz.qb.remind@example.test' where id = (select student_id from public.enrollment_applications where id = 'b8000000-0000-0000-0000-000000000006');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (p->>'inSession') || '|' || (p->>'subject' like 'Reminder: your induction at %')::text || '|' || (p->>'body' like '%(Melbourne time)%')::text || '|' || (p->>'recent')
   from (select public.induction_reminder_preview('b8000000-0000-0000-0000-000000000006') p) x),
  'true|true|true|false', 'INDUCTION-REMINDER the preview is the hub template with the session''s Melbourne date and time');
select lives_ok($$select public.induction_reminder_send('b8000000-0000-0000-0000-000000000006')$$, 'INDUCTION-REMINDER Remind sends');
select pg_temp.as_postgres();
select is((select count(*)::int from public.comm_messages m join public.notification_deliveries d on d.hub_message_id = m.id where m.template_key = 'induction_reminder' and m.channel = 'email' and d.application_id = 'b8000000-0000-0000-0000-000000000006') || '|'
   || (select count(*)::int from public.notification_deliveries where application_id = 'b8000000-0000-0000-0000-000000000006' and hub_message_id is not null) || '|'
   || (select count(*)::int from public.enrollment_application_status_history where application_id = 'b8000000-0000-0000-0000-000000000006' and action_key = 'induction_reminder'),
  '1|1|1', 'INDUCTION-REMINDER exactly one email, in the hub and the delivery log, and one line in the student''s history');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((public.induction_reminder_preview('b8000000-0000-0000-0000-000000000006')->>'recent'), 'true', 'INDUCTION-REMINDER a reminder in the last 24 hours is flagged (the screen warns)');
select lives_ok($$select public.induction_reminder_send('b8000000-0000-0000-0000-000000000006')$$, 'INDUCTION-REMINDER ...but not blocked');
select pg_temp.as_postgres();
update public.cms_users set role = 'Editor' where id = 'qb-admin';
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.induction_reminder_send('b8000000-0000-0000-0000-000000000006')$$),
  'refused: Only administrators send messages from the Communication Hub.', 'INDUCTION-REMINDER only an Admin sends it');
select pg_temp.as_postgres();
update public.cms_users set role = 'Admin' where id = 'qb-admin';
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.induction_session_update('%s', now() + interval '1 day', now() + interval '1 day 2 hours', 'ZZ move')$$, pg_temp.v('s1'))),
  'refused: This session has already started: its date and time stay. To correct one student''s induction date, use Change date on that student.', 'INDUCTIONS-PAGE a running session is not moved');
select is(pg_temp.probe(format($$select public.induction_session_delete('%s')$$, pg_temp.v('s1'))), 'refused: Only a session with no students can be deleted.', 'INDUCTION-MOVE a session with students is not deleted');
select pg_temp.as_postgres();
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (x->>'open') || '|' || (x->>'token' ~ '^[0-9a-f]{24}$')::text || '|' || (x->>'code' ~ '^[A-HJ-NP-Z2-9]{6}$')::text from (select public.induction_session_token(pg_temp.v('s1')) x) y),
  'true|true|true', 'SESSIONS the screen gets a 24-character token and a 6-character code');
select ok(exists (select 1 from public.portal_audit_log where action = 'induction_session_started' and target_id = pg_temp.v('s1')::text), 'SESSIONS starting is in the audit log');

-- the student: can sign in principle, but not without a session
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
select is((select (f->>'canSign') || '|' || (f->>'domestic') || '|' || (f->>'initials') || '|' || (f->'details'->>'studentId') from (select public.induction_form('b8000000-0000-0000-0000-000000000006') f) x),
  'true|false|ZAS|ZZQB0006', 'ONLINE the student opens it: can sign, international, initials from the name, details from the record');
select ok(public.induction_mine() @> '[{"applicationId": "b8000000-0000-0000-0000-000000000006", "todo": true}]'::jsonb, 'ONLINE the portal home lists "Complete your induction"');
-- INDUCTION-SIGN-NOT-JOINED (owner 2026-12-17, 20261217290000; replaces "Inductions are completed on campus. Scan the QR code ..."): a student
-- on a running session's list signs without a code and is joined by it; not on the list, with a made-up pass or with no running session
-- signing is refused. Each try changes the list or the session first, signs as the student, and is taken back whole.
create function pg_temp.sign_try(p_setup text, p_session jsonb) returns text language plpgsql as $$
declare v text; begin
 begin
  perform set_config('role', 'postgres', true);
  if p_setup is not null then execute p_setup; end if;
  perform pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
  perform pg_temp.sign_with('b8000000-0000-0000-0000-000000000006', 'Zz Anna Six', p_session);
  perform set_config('role', 'postgres', true);
  select x.session_id = pg_temp.v('s1') and x.status = 'confirmed' and x.submission_id is not null into v from public.induction_session_students x where x.application_id = 'b8000000-0000-0000-0000-000000000006' order by x.last_scan_at desc nulls last limit 1;
  raise exception 'QBRIEF_SIGNED%', coalesce(v, 'nowhere');
 exception when others then return case when sqlerrm like 'QBRIEF_SIGNED%' then 'signed, in the session: ' || substr(sqlerrm, 14) else sqlstate || ': ' || sqlerrm end; end;
end $$;
select is(pg_temp.sign_try(null, null), 'signed, in the session: true', 'SESSIONS a student on the running session''s list signs without a code and is joined to it');
select is(pg_temp.sign_try('delete from public.induction_session_expected', null),
  '42501: You''re not on a running induction session. Your induction opens when staff start your session at college.', 'SESSIONS a student who is not on a running session cannot sign');
select is(pg_temp.sign_try('delete from public.induction_session_expected', ('{"sessionId": "' || (select v from t where k = 's1') || '", "pass": "made-up"}')::jsonb),
  '42501: You''re not on a running induction session. Your induction opens when staff start your session at college.', 'SESSIONS a made-up pass is refused');
select is(pg_temp.sign_try('update public.induction_sessions set ended_at = now()', null),
  '42501: Your induction session has ended. Ask staff to add you to a new one.', 'SESSIONS no running session: a student on the ended one''s list cannot sign');
select is(pg_temp.sign_try('update public.induction_sessions set ended_at = now()', ('{"sessionId": "' || (select v from t where k = 's1') || '", "pass": "made-up"}')::jsonb),
  '42501: Your induction session has ended. Ask staff to add you to a new one.', 'SESSIONS no running session: a made-up pass is refused too');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
-- tokens: expired (two windows back) and wrong ones refused, and each try logged
select pg_temp.as_postgres();
select pg_temp.put('old', pg_temp.tok(pg_temp.v('s1'), 2));
select pg_temp.put('now', pg_temp.tok(pg_temp.v('s1')));
select pg_temp.put('prev', pg_temp.tok(pg_temp.v('s1'), 1));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
select is(public.induction_session_join(pg_temp.v('s1'), (select v from t where k = 'old'))->>'ok', 'false', 'SESSIONS an expired token (two windows old) is refused');
select is(public.induction_session_join(pg_temp.v('s1'), 'ffffffffffffffffffffffff')->>'ok', 'false', 'SESSIONS a wrong token is refused');
select is(public.induction_session_join(null, null, 'ZZZZZZ')->>'ok', 'false', 'SESSIONS a wrong code is refused');
select pg_temp.as_postgres();
select is((select count(*)::int from public.induction_session_attempts where user_id = 'a8000000-0000-0000-0000-000000000016' and not ok), 3, 'SESSIONS each refused try is logged');
-- rate limit: 10 wrong / expired tries in 15 minutes, then even a valid token waits
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
select public.induction_session_join(pg_temp.v('s1'), 'ffffffffffffffffffffffff') from generate_series(1, 7);
select is((select (x->>'ok') || '|' || (x->>'rateLimited') from (select public.induction_session_join(pg_temp.v('s1'), (select v from t where k = 'now')) x) y), 'false|true',
  'SESSIONS after 10 wrong / expired tries even a valid token waits (rate limit)');
select pg_temp.as_postgres();
select ok(exists (select 1 from public.induction_session_attempts where user_id = 'a8000000-0000-0000-0000-000000000016' and reason = 'rate_limited'), 'SESSIONS the rate-limited try is logged');
delete from public.induction_session_attempts where user_id = 'a8000000-0000-0000-0000-000000000016';
-- the previous token is still accepted (30 seconds' grace); the student gets a pass
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
select pg_temp.put('j16', public.induction_session_join(pg_temp.v('s1'), (select v from t where k = 'prev'))::text);
select is((select (j->>'ok') || '|' || (j->>'applicationId') || '|' || coalesce(j->>'campus', '-') || '|' || (char_length(j->>'pass') = 36)::text from (select (select v from t where k = 'j16')::jsonb j) x),
  'true|b8000000-0000-0000-0000-000000000006|-|true', 'SESSIONS the previous token is accepted (grace): the student gets a signing pass for their application');
-- staff and other students cannot use it
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.induction_session_join(pg_temp.v('s1'), (select v from t where k = 'now'))->>'ok', 'false', 'SESSIONS staff cannot scan in for a student');
select ok(pg_temp.probe($$select pg_temp.sign_with('b8000000-0000-0000-0000-000000000006', 'Zz Anna Six', jsonb_build_object('sessionId', (select v from t where k = 's1'), 'pass', (select v from t where k = 'j16')::jsonb->>'pass'))$$)
  like 'refused: Only the student can sign%', 'SESSIONS staff cannot sign the student part, even with the student''s pass');
select ok(pg_temp.probe($$select public.induction_submit('b8000000-0000-0000-0000-000000000006', (select v::int from t where k = 'tv'), public.course_intake_today(), '{}'::jsonb, '', '{}'::jsonb, null, null, null, '{"witness": false}'::jsonb)$$)
  like 'refused: Only the student can sign%', 'SESSIONS staff on their device must witness it in person');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000011');
select ok(pg_temp.probe($$select pg_temp.sign_with('b8000000-0000-0000-0000-000000000006', 'Zz Anna Six', jsonb_build_object('sessionId', (select v from t where k = 's1'), 'pass', (select v from t where k = 'j16')::jsonb->>'pass'))$$)
  like 'refused: Only the student can sign%', 'SESSIONS another student cannot sign with this student''s pass');
select is(public.induction_session_join(pg_temp.v('s1'), (select v from t where k = 'now'))->>'ok', 'false', 'SESSIONS a student not Awaiting induction is refused');
select ok(pg_temp.probe($$select public.induction_form('b8000000-0000-0000-0000-000000000006')$$) like 'refused:%', 'ONLINE another student cannot open it');
-- the student signs with the pass (the checks of the form are as before)
select pg_temp.as_user('a8000000-0000-0000-0000-000000000016');
create function pg_temp.pass16() returns jsonb language sql as $$ select jsonb_build_object('sessionId', (select v from t where k = 's1'), 'pass', (select v from t where k = 'j16')::jsonb->>'pass') $$;
create function pg_temp.sign(p_media jsonb, p_oshc jsonb, p_card boolean default true) returns text language sql as $$
  select format($s$select public.induction_submit('b8000000-0000-0000-0000-000000000006', (select v::int from t where k = 'tv'), public.course_intake_today(), %L::jsonb,
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%%%EOF\n', 'UTF8'), 'base64')), %s, null, pg_temp.pass16())$s$,
    jsonb_build_object('topicsConfirmed', true, 'cctvAcknowledged', true) || coalesce(p_media, '{}'::jsonb) || coalesce(p_oshc, '{}'::jsonb),
    case when p_card then $c$jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%oshc\n%%EOF\n', 'UTF8'), 'base64'))$c$ else 'null' end);
$$;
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
select is((select (r->>'status') || '|' || (r->>'awaitingConfirmation') || '|' || (r->>'method') from (select public.induction_submit('b8000000-0000-0000-0000-000000000006', (select v::int from t where k = 'tv'), public.course_intake_today(),
    '{"topicsConfirmed": true, "cctvAcknowledged": true, "oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01", "memberName": "ZZ ANNA SIX", "coverType": "Single", "start": "2026-02-01"}}'::jsonb,
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'UTF8'), 'base64')), jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%oshc\n%%EOF\n', 'UTF8'), 'base64')),
    null, pg_temp.pass16()) r) x),
  'completed|false|session', 'SIGN-COMPLETES the student signs in the session: inducted at once, the Enrollment Form Completed, no staff confirmation');
-- INDUCTION-SIGN-COMPLETES (owner 2026-12-17): signed in the session = inducted
select is((select (m->0->>'waiting') || '|' || (m->0->>'done') || '|' || (m->0->>'todo') from (select public.induction_mine() m) x), 'false|true|false',
  'SIGN-COMPLETES the portal card shows the induction done (no "Please wait while staff confirm")');
select ok(pg_temp.probe(pg_temp.sign(null, '{"oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01", "memberName": "Zz Anna Six"}}')) like 'refused: Your induction is not open (your application is %', 'ONLINE it is signed once');
select pg_temp.as_postgres();
select is((select (select count(*) from public.application_inductions i where i.application_id = 'b8000000-0000-0000-0000-000000000006')::text || '|' || e.status || '|' || a.status
           from public.intake_enrolments e join public.enrollment_applications a on a.id = e.application_id where e.id = pg_temp.v('q6')),
  '1|active|completed', 'SIGN-COMPLETES the induction is recorded and the Qualification In Progress, in the same step as the signature');
select is((select oshc_member_name || '|' || oshc_cover_type || '|' || oshc_cover_start::text || '|' || method || '|' || (session_id = pg_temp.v('s1'))::text from public.application_induction_submissions where application_id = 'b8000000-0000-0000-0000-000000000006'),
  'ZZ ANNA SIX|Single|2026-02-01|session|true', 'OSHC member name, cover type and start date stored with the signed form (and its session)');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q6') and kind = 'oshc' and content is not null and student_visible), 1, 'OSHC the certificate is stored on the Qualification');
-- student #20 signs in the same session
select pg_temp.put('now', pg_temp.tok(pg_temp.v('s1')));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000020');
select pg_temp.put('j20', public.induction_session_join(pg_temp.v('s1'), (select v from t where k = 'now'))::text);
-- (#20 joins the same session but does not sign: noted as not present below, inducted in a later session)
-- the screen: live list, then End session and the review
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select string_agg(s->>'status', ',' order by s->>'name') from jsonb_array_elements(public.induction_session_live(pg_temp.v('s1'))->'students') s), 'confirmed,scanned',
  'SIGN-COMPLETES the live list: the student who signed is confirmed at once, the other has only joined');
select is((select string_agg(x->>'joined', ',') from jsonb_array_elements(public.induction_session_live(pg_temp.v('s1'))->'expected') x), 'true,true',
  'EXPECTED both ticked students have joined (no one left in "Not joined yet")');
select pg_temp.put('r1', public.induction_session_end(pg_temp.v('s1'))::text);
select is((select string_agg((x->>'name') || ':' || (x->>'origin'), ',' order by x->>'name') from jsonb_array_elements((select v from t where k = 'r1')::jsonb->'review') x),
  NULL, 'SIGN-COMPLETES End session: nobody is left to review (the student who signed is inducted)');
select is((public.induction_session_token(pg_temp.v('s1'))->>'open'), 'false', 'SESSIONS an ended session shows no QR any more');
-- Confirm all present: #16 ticked, #20 unticked
select ok(pg_temp.probe(format($$select public.induction_session_confirm('%s', 'b8000000-0000-0000-0000-000000000006', false, pg_temp.office_pdf())$$, pg_temp.v('s1'))) like 'refused: Tick that the student attended%',
  'SESSIONS confirming needs the in-person witness tick');
select ok(pg_temp.probe(format($$select public.induction_session_confirm('%s', 'b8000000-0000-0000-0000-000000000006', true, pg_temp.office_pdf())$$, pg_temp.v('s1'))) like 'refused: This induction is already recorded%',
  'SIGN-COMPLETES nothing left for staff to confirm: the signature recorded the induction');
select is(public.induction_session_absent(pg_temp.v('s1'), 'b8000000-0000-0000-0000-000000000010', null)->>'status', 'not_present', 'SESSIONS an unticked student is noted as not present');
select pg_temp.as_postgres();
select is((select i.method || '|' || (i.session_id = pg_temp.v('s1'))::text || '|' || (i.witness_user = 'a8000000-0000-0000-0000-000000000001')::text || '|' || i.witness_name || '|' || i.witness_role || '|' || coalesce(i.campus, '-') || '|' || coalesce(i.room, '-')
                  || '|' || (i.inducted_on = public.course_intake_today())::text || '|' || (i.note like 'Signed during the induction session%, witnessed by QB Admin (Admin, RTO Manager), %')::text
           from public.application_inductions i where i.application_id = 'b8000000-0000-0000-0000-000000000006'),
  'session|true|true|QB Admin|Admin, RTO Manager|-|-|true|true', 'SIGN-COMPLETES the induction is recorded: method session, the session, its lead as witness with their role, no campus / room (INDUCTION-NO-PLACE), date');
select is((select count(*)::int from public.application_inductions where application_id = 'b8000000-0000-0000-0000-000000000010'), 0, 'SIGN-COMPLETES a student who only joined is not inducted');
select is((select e.status || '|' || (select h.effective_on from public.intake_enrolment_status_history h where h.enrolment_id = e.id and h.to_status = 'active')::text
           from public.intake_enrolments e where e.id = pg_temp.v('q6')), 'active|' || (select coalesce(course_start_date, enrolled_on)::text from public.intake_enrolments where id = pg_temp.v('q6')),
  'INDUCTION-NO-INPROGRESS the Qualification is In Progress, dated from its course start (never the induction date)');
select is((select media_publications::text || '|' || media_events::text || '|' || initials || '|' || jsonb_array_length(topics)::text || '|' || (oshc_provider = 'Bupa')::text
           from public.application_induction_submissions where application_id = 'b8000000-0000-0000-0000-000000000006'),
  'false|false|ZAS|' || (select jsonb_array_length(content->'topics') from public.induction_templates order by version desc limit 1)::text || '|true',
  'ONLINE media consent stays No unless chosen; every topic recorded with the initials; OSHC stored');
select is((select string_agg(title, ' + ' order by created_at) from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q6') and kind = 'induction' and content is not null and student_visible),
  'Induction form (signed ' || to_char(public.course_intake_today(), 'DD Mon YYYY') || ')',
  'SIGN-COMPLETES the signed form is stored (no separate in-person copy)');
select ok(pg_temp.probe(format($$update public.intake_enrolment_documents set content = '\x25504446'::bytea where enrolment_id = '%s' and kind = 'induction'$$, pg_temp.v('q6'))) like 'refused: A stored induction form never changes%',
  'ONLINE the stored copy never changes');
select ok((select count(*) from public.portal_audit_log where application_id = 'b8000000-0000-0000-0000-000000000006' and action in ('induction_session_scan', 'induction_signed', 'induction_session_confirmed')) >= 3,
  'SESSIONS scan, signature and confirmation are in the audit log');
-- #20 sees the note and attends another session (scanning by code); they are confirmed there
select pg_temp.as_user('a8000000-0000-0000-0000-000000000020');
select ok((select m->0->>'notPresent' from (select public.induction_mine() m) x) like 'Not present at the induction session on %: attend another session.', 'SESSIONS the unticked student sees they must attend another session');
-- INDUCTION-INTERACTIVE (owner 2026-12-22): contact details and the ID photo on the form (#20 is not signed; #16 is)
select is(public.induction_contact_save('b8000000-0000-0000-0000-000000000010', '{"mobile": "+61412000920", "street": "2 New St", "suburb": "Carlton", "state": "vic", "postcode": "3053"}')->>'changed', '5',
  'INTERACTIVE the student changes their mobile and address');
select ok(pg_temp.probe($$select public.induction_contact_save('b8000000-0000-0000-0000-000000000010', '{"usi": "ZZZZZ99999"}')$$) like 'refused: That detail can only be corrected by SLIT staff%', 'INTERACTIVE a locked detail is refused');
select ok(pg_temp.probe($$select public.induction_contact_save('b8000000-0000-0000-0000-000000000006', '{"mobile": "+61412000921"}')$$) like 'refused: %', 'INTERACTIVE another student''s form is refused');
select ok(public.induction_photo_save('b8000000-0000-0000-0000-000000000010', jsonb_build_object('name', 'p.jpg', 'content', encode('\xffd8ffe000104a464946'::bytea, 'base64')), 'camera')->>'image' like 'data:image/jpeg;base64,%',
  'INTERACTIVE the confirmed photo is on the student profile');
select pg_temp.as_postgres();
select is((select phone || '|' || (details->>'au_street') || '|' || (details->>'au_state') from public.enrollment_students where id = 'e8000000-0000-0000-0000-000000000020'), '+61412000920|2 New St|VIC', 'INTERACTIVE the student record follows');
select is((select count(*)::int from public.student_profile_changes where student_id = 'e8000000-0000-0000-0000-000000000020' and changed_as = 'student' and field in ('mobile', 'au_street', 'au_suburb', 'au_zip'))
  + (select count(*)::int from public.portal_audit_log where application_id = 'b8000000-0000-0000-0000-000000000010' and action in ('induction_contact_updated', 'induction_photo_saved')), 6, 'INTERACTIVE each change and the photo are logged');
-- STUDENT-PROFILE-LOCK (owner 2026-12-22): from their own login a student changes only their Australian address, mobile, phone, alternative
-- email, preferred name and emergency contact; a save with any identity detail is refused whole. Staff correct them; agents are unchanged.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('a8000000-0000-0000-0000-0000000000a1', 'qb.agent@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d8000000-0000-0000-0000-0000000000a1', 'a8000000-0000-0000-0000-0000000000a1', 'Zz QB Agent', 'qb.agent@example.test');
insert into public.agents(id, business_id, profile_id, full_name, email) values ('f8000000-0000-0000-0000-0000000000a1', 'c8000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-0000000000a1', 'Zz QB Agent', 'qb.agent@example.test');
insert into public.enrollment_students(id, agency_id, agent_id, full_name, email) values ('e8000000-0000-0000-0000-0000000000a0', 'c8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-0000000000a1', 'Zz Brief Agentstudent', 'qb.agentstudent@example.test');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000020');
select is((select count(*)::int from unnest(array['title', 'first_name', 'middle_name', 'last_name', 'gender', 'dob', 'birth_city', 'birth_country', 'nationality', 'citizenship']) k
  where pg_temp.probe(format($$select public.student_profile_save('e8000000-0000-0000-0000-000000000020', jsonb_build_object(%L, %L))$$, k,
    case k when 'dob' then '2001-02-03' when 'gender' then 'Male' when 'title' then 'Mr' when 'birth_country' then 'India' when 'nationality' then 'India' when 'citizenship' then 'India' else 'Zz Changed' end))
    = 'refused: This detail can only be corrected by SLIT staff. Please contact student support.'), 10,
  'PROFILE-LOCK each identity detail (title, names, gender, date and place of birth, nationality, citizenship) is refused for the student');
select is(public.student_profile_save('e8000000-0000-0000-0000-000000000020', '{"preferred_name": "Zz Pref", "alternative_email": "qb.alt20@example.test", "mobile": "+61412000931", "phone": "+61412000934",
  "au_unit": "7", "ec_name": "Zz Contact", "ec_relationship": "Friend", "ec_phone": "+61412000932", "ec_email": "qb.ec20@example.test"}')->>'changed', '9', 'PROFILE-LOCK each allowed detail saves for the student');
select throws_ok($$select public.student_profile_save('e8000000-0000-0000-0000-000000000020', '{"preferred_name": "Zz Mixed", "last_name": "Zz Other"}')$$, '42501',
  'This detail can only be corrected by SLIT staff. Please contact student support.', 'PROFILE-LOCK a save with an identity detail is refused whole');
select pg_temp.as_postgres();
select is((select (details->>'preferred_name') || '|' || (details->>'ec_name') || '|' || coalesce(details->>'last_name', '-') from public.enrollment_students where id = 'e8000000-0000-0000-0000-000000000020'),
  'Zz Pref|Zz Contact|' || coalesce((select details->>'last_name' from public.enrollment_students where id = 'e8000000-0000-0000-0000-000000000020'), '-'), 'PROFILE-LOCK the allowed details are on the student record');
select is((select count(*) filter (where field in ('preferred_name', 'alternative_email', 'mobile', 'phone', 'au_unit', 'ec_name', 'ec_relationship', 'ec_phone', 'ec_email') and new_value in ('Zz Pref', 'qb.alt20@example.test', '+61412000931', '+61412000934', '7', 'Zz Contact', 'Friend', '+61412000932', 'qb.ec20@example.test'))::text
    || '|' || count(*) filter (where field in ('title', 'first_name', 'middle_name', 'last_name', 'gender', 'dob', 'birth_city', 'birth_country', 'nationality', 'citizenship') or new_value = 'Zz Mixed')::text
  from public.student_profile_changes where student_id = 'e8000000-0000-0000-0000-000000000020' and changed_as = 'student'), '9|0', 'PROFILE-LOCK each allowed change is logged; the refused saves changed and logged nothing');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.student_profile_save('e8000000-0000-0000-0000-0000000000a0', '{"first_name": "Zz Fixed", "last_name": "Zz Agentstudent", "dob": "2000-05-06"}')->>'changed', '3', 'PROFILE-LOCK SLIT staff still correct the name and date of birth');
select pg_temp.as_user('a8000000-0000-0000-0000-0000000000a1');
select is(public.student_profile_save('e8000000-0000-0000-0000-0000000000a0', '{"first_name": "Zz Agentfix", "dob": "2000-07-08", "mobile": "+61412000933"}')->>'changed', '3', 'PROFILE-LOCK the agent still changes the name, date of birth and contact (unchanged)');
select pg_temp.as_postgres();
select is((select string_agg(changed_as || ':' || field, ',' order by changed_as, field) from public.student_profile_changes where student_id = 'e8000000-0000-0000-0000-0000000000a0'),
  'agent:dob,agent:first_name,agent:mobile,staff:dob,staff:first_name,staff:last_name', 'PROFILE-LOCK staff and agent changes are logged with who made them');
select is((select (details->>'first_name') || '|' || (details->>'dob') from public.enrollment_students where id = 'e8000000-0000-0000-0000-0000000000a0'), 'Zz Agentfix|2000-07-08', 'PROFILE-LOCK the corrections are on the student record');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000020');
-- ADDRESS-UNIT-EVERYWHERE (owner 2026-12-30): the unit (line 2) is changed with the street from the profile, and documents to sign print it with the postcode
select is(public.student_profile_save('e8000000-0000-0000-0000-000000000020', '{"address_type": "Australian Address", "au_line2": "Unit 801", "au_street": "200 Spencer St", "au_suburb": "Melbourne", "au_state": "VIC", "au_zip": "3000"}') ? 'changed', true, 'ADDRESS-UNIT the student changes the unit with the street');
select pg_temp.as_postgres();
select is(hr.sign_subject('student', 'e8000000-0000-0000-0000-000000000020') -> 'values' ->> 'student.address', 'Unit 801, 200 Spencer St, Melbourne, VIC, 3000', 'ADDRESS-UNIT a document to sign keeps the unit and the postcode');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000020');
-- INDUCTION-COMPLETES (owner 2026-12-16): a student in no running session is told the induction has not started (no code asked, no failure counted)
select is((select (j->>'ok') || '|' || coalesce(j->>'notStarted', '-') || '|' || (j->>'error') from (select public.induction_session_join() j) x), 'false|true|Your induction hasn''t started yet.',
  'COMPLETES a student in no running session: "Your induction hasn''t started yet"');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok(pg_temp.probe($$select public.induction_session_start(null, null, now() + interval '40 hours', null, now() + interval '1 day', 'ZZ later')$$) like 'refused: A session lasts at most 12 hours%',
  'COMPLETES a planned session still lasts at most 12 hours from its start');
select pg_temp.put('s3', public.induction_session_start('78000000-0000-0000-0000-000000000001', null, now() + interval '1 hour', null, null, '  ZZ  QB Morning induction ')->>'id');
select is(public.induction_session_live(pg_temp.v('s3'))->'session'->>'name', 'ZZ QB Morning induction', 'COMPLETES the session keeps its name (spaces tidied)');
select is(public.induction_session_add(pg_temp.v('s3'), array['b8000000-0000-0000-0000-000000000010'::uuid])->>'added', '1', 'COMPLETES a student is added to the running session');
select is(public.induction_session_add(pg_temp.v('s3'), array['b8000000-0000-0000-0000-000000000010'::uuid])->>'added', '0', 'COMPLETES ...once (adding again changes nothing)');
select ok(pg_temp.probe(format($$select public.induction_session_add('%s', array['b8000000-0000-0000-0000-000000000006'::uuid])$$, pg_temp.v('s3'))) like 'refused: Only students Awaiting induction can be added%',
  'COMPLETES only students Awaiting induction can be added');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000020');
select is((select (j->>'ok') || '|' || (j->>'sessionId' = (select v from t where k = 's3'))::text || '|' || (j->>'alreadySigned') from (select public.induction_session_join() j) x), 'true|true|false',
  'COMPLETES the added student joins the running session without a code');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select pg_temp.as_postgres();
select pg_temp.put('c3', pg_temp.code(pg_temp.v('s3')));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000020');
select pg_temp.put('j20b', public.induction_session_join(null, null, lower((select v from t where k = 'c3')))::text);
select is((select (j->>'ok') || '|' || (j->>'alreadySigned') from (select (select v from t where k = 'j20b')::jsonb j) x), 'true|false', 'SESSIONS the code works too');
-- INDUCTION-SIGN-COMPLETES (owner 2026-12-17): signing in the running session inducts them at once (no Confirm)
select is(pg_temp.sign_with('b8000000-0000-0000-0000-000000000010', 'Zz Tara Twenty', jsonb_build_object('sessionId', (select v from t where k = 's3'), 'pass', (select v from t where k = 'j20b')::jsonb->>'pass'))->>'status',
  'completed', 'SIGN-COMPLETES signed during the session: the Enrollment Form is Completed at once');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select count(*)::int from jsonb_array_elements(public.induction_overview()->'awaiting') x where x->>'applicationId' = 'b8000000-0000-0000-0000-000000000010'), 0,
  'SIGN-COMPLETES nobody is left waiting for a confirmation on the Inductions page');
select pg_temp.as_postgres();
select is((select a.status || '|' || string_agg(e.status, ',') || '|' || (select count(*) from public.application_inductions i where i.application_id = a.id)::text
             || '|' || (select string_agg(y.status, ',') from public.induction_session_students y where y.application_id = a.id and y.session_id = pg_temp.v('s3'))
           from public.enrollment_applications a join public.intake_enrolments e on e.application_id = a.id and e.archived_at is null
          where a.id = 'b8000000-0000-0000-0000-000000000010' group by a.id, a.status), 'completed|active|1|confirmed',
  'COMPLETES signed + confirmed: Enrollment Form Completed, Qualification In Progress, induction recorded, the session row confirmed (one transaction)');
select is((select count(*)::int from public.qualification_consistency_problems() p where p.application_id = 'b8000000-0000-0000-0000-000000000010'), 0,
  'COMPLETES a Completed Enrollment Form with its Qualification In Progress is not reported out of step');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select coalesce(string_agg((x->>'name') || ':' || (x->>'origin'), ','), 'none') from jsonb_array_elements(public.induction_session_end(pg_temp.v('s3'))->'review') x), 'none',
  'COMPLETES a student confirmed during the session is not asked about again at End session');
select is((select jsonb_array_length(d->'applications')::text || '|' || (select string_agg(x->>'title', ' + ' order by x->>'title') from jsonb_array_elements(d->'inductions') x)
           from (select public.student_form_documents('e8000000-0000-0000-0000-000000000020') d) y),
  '1|Induction form (signed ' || to_char(public.course_intake_today(), 'DD Mon YYYY') || ')',
  'COMPLETES Student › Documents lists the submitted Enrollment Form and the signed induction form');
-- the Students list's "Assign to batch": a student whose current Qualification is in a live batch is never listed as needing one
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into public.cohort_groups(id, course_id, calendar, name, start_date) values ('78000000-0000-0000-0000-0000000000c1', 'course-qb-test', 'coe', 'ZZ QB group', public.course_intake_today());
insert into public.intake_batches(id, intake_id, code, name, course_id, group_id, cohort_type) values
 ('78000000-0000-0000-0000-0000000000b1', 'f8000000-0000-0000-0000-000000000002', 'ZZQBB1', 'ZZ QB batch', 'course-qb-test', '78000000-0000-0000-0000-0000000000c1', 'regular');
update public.intake_enrolments set home_cohort_id = '78000000-0000-0000-0000-0000000000b1' where application_id = 'b8000000-0000-0000-0000-000000000010' and archived_at is null;
set local session_replication_role = origin;
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.students_without_intake() w where w.student_id = 'e8000000-0000-0000-0000-000000000020'), 0,
  'COMPLETES a student with a batch is not offered Assign to batch');
-- staff: office use (a new revision), a withdrawal only of a consent given
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.induction_office_use_save('b8000000-0000-0000-0000-000000000006', 'QB Admin', public.course_intake_today(), null, null,
  jsonb_build_object('name', 'r2.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%revision 2\n%%EOF\n', 'UTF8'), 'base64')))->>'revision', '2', 'OFFICE USE saved as revision 2 (after the signed form)');
select is((select count(*)::int from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q6') and kind = 'induction'), 2, 'OFFICE USE a new stored copy; the earlier one kept');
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
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000007', 'coe', 'coe7.pdf', 8, repeat('7', 64), '\x255044462d312e34'::bytea, now(), 'E7777777', pg_temp.today()),
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000008', 'coe', 'coe8.pdf', 8, repeat('8', 64), '\x255044462d312e34'::bytea, now(), 'E8888888', pg_temp.today());
set local session_replication_role = origin;
-- (written with triggers off: the student follows their applications as the trigger would)
-- TEST-USI cases test USI-VERIFIED-PLACEMENT, which applies only while the setting "Placing a student needs a USI verified by the USI
-- Registry" is Yes (PLACEMENT-USI-SETTING 20261216180000 published it as No): switched on here, in this rolled-back transaction only.
set local session_replication_role = replica;
update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', 'true'::jsonb) from public.business_rules r
 where r.id = v.rule_id and r.identifier = 'lms.placement_needs_verified_usi' and v.state = 'published';
set local session_replication_role = origin;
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
-- INDUCTION-NO-QUALIFICATION (owner 2026-12-17): its CoE is issued, so the step that cannot make the Qualification is refused with the
-- reason (before: it went through with a Place student manually task)
select ok(pg_temp.probe($$update public.enrollment_applications set status = 'enrolled' where id = 'b8000000-0000-0000-0000-000000000008'$$)
  like 'refused: The CoE / VoE was not issued: the student''s Qualification in QB101 could not be made:%a USI verified with the USI Registry%',
  'TEST-USI ...the refusal (a USI verified with the USI Registry) stops the step, with the reason');
select is((select count(*)::int from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000008'), 0, 'TEST-USI a real student is not placed without a verified USI');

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
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000009', 'coe', 'coe9.pdf', 8, repeat('9', 64), '\x255044462d312e34'::bytea, now(), 'E9999999', pg_temp.today());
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
-- INDUCTION-NO-INPROGRESS (owner 2026-12-17): the student signs in a session; the Qualification start is refused here (placement problem),
-- so the induction fails with the reason and nothing is recorded (nothing half done, no task); once it is fixed, the student signs again.
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select pg_temp.put('s2', public.induction_session_start('78000000-0000-0000-0000-000000000001', '78000000-0000-0000-0000-000000000002', now() + interval '1 hour')->>'id');
select pg_temp.as_postgres();
select pg_temp.put('now', pg_temp.tok(pg_temp.v('s2')));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000019');
select pg_temp.put('j19', public.induction_session_join(pg_temp.v('s2'), (select v from t where k = 'now'))::text);
select ok(pg_temp.probe($$select pg_temp.sign_with('b8000000-0000-0000-0000-000000000009', 'Zz Nina Nine', jsonb_build_object('sessionId', (select v from t where k = 's2'), 'pass', (select v from t where k = 'j19')::jsonb->>'pass'))$$)
  like 'refused: Your induction could not be completed: your enrolment in QB101 could not start (Zz Nina Nine would have 40 h of classes%',
  'NO-INPROGRESS a Qualification that cannot start fails the signature, with the reason');
select pg_temp.as_postgres();
select is((select (select count(*) from public.application_inductions where application_id = 'b8000000-0000-0000-0000-000000000009')::text
             || '|' || (select count(*) from public.application_induction_submissions where application_id = 'b8000000-0000-0000-0000-000000000009')::text
             || '|' || e.status || '|' || a.status
             || '|' || (select count(*) from public.qualification_tasks where application_id = 'b8000000-0000-0000-0000-000000000009' and kind = 'induction_placement')::text
           from public.intake_enrolments e join public.enrollment_applications a on a.id = e.application_id where e.id = pg_temp.v('q9')),
  '0|0|tentative|awaiting_induction|0', 'NO-INPROGRESS nothing is half done: no induction, no signed form, the Qualification Tentative, the application Awaiting induction, no task');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select ok(pg_temp.probe($$select pg_temp.induct('b8000000-0000-0000-0000-000000000009', public.course_intake_today(), 'try')$$)
  like 'refused: The induction was not recorded: the Qualification in QB101 could not start: Zz Nina Nine would have 40 h of classes%',
  'NO-INPROGRESS Record induction is refused with the reason (staff wording)');
-- the placement is fixed: the student signs again in the session, still open
select pg_temp.as_postgres();
drop trigger zz_refuse_start on public.intake_enrolments;
select pg_temp.as_user('a8000000-0000-0000-0000-000000000019');
select is(pg_temp.sign_with('b8000000-0000-0000-0000-000000000009', 'Zz Nina Nine', jsonb_build_object('sessionId', (select v from t where k = 's2'), 'pass', (select v from t where k = 'j19')::jsonb->>'pass'))->>'status', 'completed', 'NO-INPROGRESS once the placement works the signature completes the induction');
select pg_temp.as_postgres();
select is((select e.status || '|' || a.status
             || '|' || exists (select 1 from public.batch_students bs where bs.enrolment_id = e.id and bs.archived_at is null)::text
             || '|' || ((select h.effective_on from public.intake_enrolment_status_history h where h.enrolment_id = e.id and h.to_status = 'active') = coalesce(e.course_start_date, e.enrolled_on))::text
           from public.intake_enrolments e join public.enrollment_applications a on a.id = e.application_id where e.id = pg_temp.v('q9')),
  'active|completed|false|true', 'NO-INPROGRESS In Progress in the same step, dated from the course start, the Enrollment Form Completed; INDUCTION-NO-AUTO-BATCH (owner 2026-12-18): no batch given (an Admin places the student)');
-- the session reaches its end time with nobody pressing End session
update public.induction_sessions set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' where id = pg_temp.v('s2');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000019');
select ok(pg_temp.probe($$select pg_temp.sign_with('b8000000-0000-0000-0000-000000000009', 'Zz Nina Nine', jsonb_build_object('sessionId', (select v from t where k = 's2'), 'pass', (select v from t where k = 'j19')::jsonb->>'pass'))$$) like 'refused:%', 'AUTO-CLOSE a closed session''s pass no longer signs');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((public.induction_session_token(pg_temp.v('s2'))->>'open'), 'false', 'AUTO-CLOSE the session is closed at its end time');
-- INDUCTION-SESSIONS: "Start induction on this device" (a student without a phone): the student fills and signs on the staff screen and
-- the staff member ticks that they witnessed it in person; recorded at once (method device, the staff member as witness).
select pg_temp.as_postgres();
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8000000-0000-0000-0000-000000000021', 'qb.student21@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.enrollment_students(id, agency_id, full_name, email, residency_status, sex_code, birth_country_code, home_language_code, indigenous_status_code,
  school_level_code, school_level_year, at_school_flag, labour_force_code, disability_flag, prior_education_flag, student_number, details) values
 ('e8000000-0000-0000-0000-000000000021', 'c8000000-0000-0000-0000-000000000001', 'Zz Dev TwentyOne', 'qb.student21@example.test', 'international', 'F', '7103', '1201', '4',
  '12', '2017', 'N', '01', 'N', 'N', 'ZZQB0021',
  '{"first_name": "Zz", "middle_name": "Dev", "last_name": "TwentyOne", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India", "ec_name": "Zz Parent", "ec_phone": "0412345678", "ec_relationship": "Parent"}');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d8000000-0000-0000-0000-000000000021', 'a8000000-0000-0000-0000-000000000021', 'Zz Dev TwentyOne', 'qb.student21@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d8000000-0000-0000-0000-000000000021', 'c8000000-0000-0000-0000-000000000001', 'student', 'e8000000-0000-0000-0000-000000000021');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b8000000-0000-0000-0000-000000000011', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000021', 'Zz Dev TwentyOne', 'qb.student21@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-QB-11');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values
 ('b8000000-0000-0000-0000-000000000011', 'course-qb-test', 'QB101', 'QB Test Course', 'f8000000-0000-0000-0000-000000000002');
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b8000000-0000-0000-0000-000000000011', 'coe', 'coe11.pdf', 8, repeat('b', 64), '\x255044462d312e34'::bytea, now(), 'E1111111', pg_temp.today());
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment) values ('b8000000-0000-0000-0000-000000000011', 'ABCDE12345', 'valid', 'test') on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'awaiting_induction' where id = 'b8000000-0000-0000-0000-000000000011';
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((public.induction_form('b8000000-0000-0000-0000-000000000011')->>'canDevice'), 'true', 'DEVICE staff with a staff profile can open the student''s induction on their device');
create function pg_temp.sign_device(p_witness boolean) returns jsonb language sql as $$
  select public.induction_submit('b8000000-0000-0000-0000-000000000011', (select v::int from t where k = 'tv'), public.course_intake_today(),
    '{"topicsConfirmed": true, "cctvAcknowledged": true, "oshc": {"provider": "Bupa", "policyNumber": "P11", "expiry": "2099-01-01", "memberName": "Zz Dev TwentyOne"}}'::jsonb,
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'UTF8'), 'base64')),
    jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\n%oshc\n%%EOF\n', 'UTF8'), 'base64')), null, null,
    jsonb_build_object('witness', p_witness, 'locationId', '78000000-0000-0000-0000-000000000001', 'roomId', '78000000-0000-0000-0000-000000000002')) $$;
select ok(pg_temp.probe('select pg_temp.sign_device(false)') like 'refused: Only the student can sign%', 'DEVICE without the in-person witness tick staff cannot sign it');
select is(pg_temp.sign_device(true)->>'status', 'completed', 'DEVICE witnessed in person on the staff device: recorded at once, the Enrollment Form Completed');
select pg_temp.as_postgres();
select is((select i.method || '|' || (i.witness_user = 'a8000000-0000-0000-0000-000000000001')::text || '|' || i.witness_role || '|' || coalesce(i.campus, '-') || '|' || s.method || '|' || (s.device_staff = 'a8000000-0000-0000-0000-000000000001')::text
           from public.application_inductions i join public.application_induction_submissions s on s.application_id = i.application_id
           where i.application_id = 'b8000000-0000-0000-0000-000000000011'), 'device|true|Admin, RTO Manager|-|device|true', 'DEVICE stored as signed on the staff device, witnessed by that staff member');
-- INDUCTION-DATES (owner 2026-12-16): an Admin corrects a date on the induction with a reason: checked, logged (old -> new, who), a new stored copy
select pg_temp.as_postgres();
select pg_temp.put('irev', (select revision::text from public.application_induction_submissions where application_id = 'b8000000-0000-0000-0000-000000000011'));
select pg_temp.put('idr', (select count(*)::text from public.intake_enrolment_documents d join public.intake_enrolments x on x.id = d.enrolment_id where x.application_id = 'b8000000-0000-0000-0000-000000000011' and d.kind = 'induction'));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (r->>'revision') || '|' || (select string_agg(x->>'field' || '=' || coalesce(x->>'value', '-'), ',') from jsonb_array_elements(r->'dates') x)
           from (select public.induction_date_edit('b8000000-0000-0000-0000-000000000011', 'oshc_expiry', date '2098-06-30', 'ZZ certificate shows 30 June 2098', pg_temp.office_pdf()) r) q),
  ((select v::int from t where k = 'irev') + 1)::text
    || '|inducted_on=' || public.course_intake_today() || ',signed_on=' || public.course_intake_today() || ',oshc_cover_start=-,oshc_expiry=2098-06-30',
  'INDUCTION-DATES an Admin changes the health insurance expiry: saved on the induction');
select pg_temp.as_postgres();
select is((select c.field || '|' || c.old_value || '>' || c.new_value || '|' || c.changed_by_name || '|' || c.reason from public.induction_date_changes c where c.application_id = 'b8000000-0000-0000-0000-000000000011')
    || '|' || ((select count(*) from public.intake_enrolment_documents d join public.intake_enrolments x on x.id = d.enrolment_id where x.application_id = 'b8000000-0000-0000-0000-000000000011' and d.kind = 'induction'
               and d.title like 'Induction form (dates corrected, revision %') = 1)::text
    || '|' || ((select count(*) from public.intake_enrolment_documents d join public.intake_enrolments x on x.id = d.enrolment_id where x.application_id = 'b8000000-0000-0000-0000-000000000011' and d.kind = 'induction') = (select v::int from t where k = 'idr') + 1)::text,
  'oshc_expiry|2099-01-01>2098-06-30|QB Admin|ZZ certificate shows 30 June 2098|true|true', 'INDUCTION-DATES logged old -> new with who and why; a new stored copy, the earlier ones kept');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.induction_date_edit('b8000000-0000-0000-0000-000000000011', 'inducted_on', %L, 'ZZ', pg_temp.office_pdf())$$, public.course_intake_today() + 1)),
  'refused: The induction date cannot be in the future.', 'INDUCTION-DATES the induction date cannot be in the future');
select is(pg_temp.probe(format($$select public.induction_date_edit('b8000000-0000-0000-0000-000000000011', 'inducted_on', %L, 'ZZ', pg_temp.office_pdf())$$, pg_temp.today() - 30)),
  'refused: The induction date cannot be before the CoE / VoE was issued (' || to_char(pg_temp.today(), 'DD/MM/YYYY') || ').', 'INDUCTION-DATES ...nor before the CoE / VoE issue date');
select is(pg_temp.probe($$select public.induction_date_edit('b8000000-0000-0000-0000-000000000011', 'oshc_cover_start', date '2099-01-01', 'ZZ', pg_temp.office_pdf())$$),
  'refused: The health insurance start must be before its expiry (30/06/2098).', 'INDUCTION-DATES the health insurance start must be before its expiry');
select is(pg_temp.probe($$select public.induction_date_edit('b8000000-0000-0000-0000-000000000011', 'oshc_expiry', date '2098-01-01', '', pg_temp.office_pdf())$$),
  'refused: Give the reason for the change.', 'INDUCTION-DATES a reason is required');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000021');
select is(pg_temp.probe($$select public.induction_date_edit('b8000000-0000-0000-0000-000000000011', 'oshc_expiry', date '2098-01-01', 'ZZ', pg_temp.office_pdf())$$),
  'refused: Only an Admin can change the induction dates.', 'INDUCTION-DATES the student (not an Admin) is refused');
select pg_temp.as_postgres();
-- APPLICATION-DATES (owner 2026-12-16): an Admin / RTO Manager corrects the application's dates with a reason: the order submitted <= offer
-- issued <= offer signed <= CoE / VoE issued <= induction, nothing in the future, backdating before the record was made; the stored copies that
-- print the date are replaced by the page's new copy and kept; the CoE / VoE date only to match PRISMS. Fixture: submitted 10 days ago, a template
-- letter issued 8 days ago and signed 5 days ago, a stored signed application form; CoE issued and induction today (above).
set local session_replication_role = replica;
update public.enrollment_applications set submitted_at = ((pg_temp.today() - 10) + time '10:00') at time zone 'Australia/Melbourne' where id = 'b8000000-0000-0000-0000-000000000011';
insert into public.enrollment_offer_letters(application_id, source, file_name, size_bytes, sha256, content, recipient_kind, issued_at, accepted_at, variable_values)
values ('b8000000-0000-0000-0000-000000000011', 'template', 'offer.pdf', 9, encode(sha256('\x255044462d312e340a'::bytea), 'hex'), '\x255044462d312e340a'::bytea, 'student',
        ((pg_temp.today() - 8) + time '09:00') at time zone 'Australia/Melbourne', ((pg_temp.today() - 5) + time '11:30') at time zone 'Australia/Melbourne',
        jsonb_build_object('offer.date', to_char(pg_temp.today() - 8, 'DD/MM/YYYY'), 'offer.expiry_date', to_char(pg_temp.today() + 20, 'DD/MM/YYYY'), 'student.first_name', 'Zz'));
insert into public.application_signed_copies(application_id, version, file_name, content)
values ('b8000000-0000-0000-0000-000000000011', 1, 'application.pdf', convert_to('%PDF-1.4 ZZ original signed application form ' || repeat('x', 80), 'UTF8'));
-- The CoE above was written with triggers off and a made-up registration; give it a real one (a later update checks the link).
insert into public.enrollment_registrations(id, application_id, state, coe_number, lodged_at, lodged_by, verified_at, verified_by) values ('98000000-0000-0000-0000-000000000011', 'b8000000-0000-0000-0000-000000000011', 'verified', 'E1111111', now(), 'a8000000-0000-0000-0000-000000000001', now(), 'a8000000-0000-0000-0000-000000000001') on conflict do nothing;
update public.enrollment_coe_documents set registration_id = (select id from public.enrollment_registrations where application_id = 'b8000000-0000-0000-0000-000000000011' limit 1) where application_id = 'b8000000-0000-0000-0000-000000000011';
set local session_replication_role = origin;
create function pg_temp.pdf(p text) returns text language sql as $$ select encode(convert_to('%PDF-1.4 ' || p || repeat(' ', 120), 'UTF8'), 'base64') $$;
create function pg_temp.adoc(p_doc text, p_base text, p_text text, p_values jsonb default null) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('document', p_doc, 'base', p_base, 'content', pg_temp.pdf(p_text), 'values', p_values)) $$;
select pg_temp.put('formsha', (select encode(sha256(content), 'hex') from public.application_signed_copies where application_id = 'b8000000-0000-0000-0000-000000000011'));
select pg_temp.put('lettersha', (select sha256 from public.enrollment_offer_letters where application_id = 'b8000000-0000-0000-0000-000000000011'));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select string_agg(x->>'field' || '=' || coalesce(x->>'value', '-') || ':' || jsonb_array_length(x->'documents'), ',') from jsonb_array_elements(public.application_dates_get('b8000000-0000-0000-0000-000000000011')->'dates') x
            where x->>'field' in ('submitted', 'offer_issued', 'offer_signed', 'coe_issued', 'induction')),
  'submitted=' || (pg_temp.today() - 10) || ':1,offer_issued=' || (pg_temp.today() - 8) || ':1,offer_signed=' || (pg_temp.today() - 5) || ':0,coe_issued=' || pg_temp.today() || ':0,induction=' || public.course_intake_today() || ':0',
  'APPLICATION-DATES the Dates section lists each date with the stored documents that print it');
select is((select r->'dates'->0->>'value' from (select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'submitted', pg_temp.today() - 400, 'paper_enrolment',
    'ZZ admitted on paper in 2025', null, jsonb_build_object('name', 'paper-form.pdf', 'content', pg_temp.pdf('ZZ paper form')),
    pg_temp.adoc('application_form', (select v from t where k = 'formsha'), 'ZZ form with the corrected date')) r) q),
  (pg_temp.today() - 400)::text, 'APPLICATION-DATES an Admin backdates the submitted date before the record was made (earlier paper enrolment)');
select pg_temp.as_postgres();
select is((select c.field || '|' || c.old_value || '>' || c.new_value || '|' || c.reason_kind || '|' || c.evidence_name || '|' || c.changed_by_name
           from public.application_date_changes c where c.application_id = 'b8000000-0000-0000-0000-000000000011'),
  'submitted|' || (pg_temp.today() - 10) || '>' || (pg_temp.today() - 400) || '|paper_enrolment|paper-form.pdf|QB Admin', 'APPLICATION-DATES logged old -> new with the reason, the evidence and who');
select is((select v.document || '|' || v.revision || '|' || (v.sha256 = (select v from t where k = 'formsha'))::text || '|'
             || (v.replaced_by_sha256 = (select encode(sha256(c.content), 'hex') from public.application_signed_copies c where c.application_id = v.application_id))::text || '|'
             || (convert_from(substring((select c.content from public.application_signed_copies c where c.application_id = v.application_id) from 1 for 40), 'UTF8') like '%PDF-1.4 ZZ form with the corrected date%')::text
           from public.application_document_versions v where v.application_id = 'b8000000-0000-0000-0000-000000000011'),
  'application_form|1|true|true|true', 'APPLICATION-DATES the new copy is the current copy; the original is kept unchanged and linked to it');
select is((select to_char((submitted_at at time zone 'Australia/Melbourne'), 'HH24:MI') from public.enrollment_applications where id = 'b8000000-0000-0000-0000-000000000011')
    || '|' || (select count(*) from public.intake_enrolment_documents d join public.intake_enrolments x on x.id = d.enrolment_id
               where x.application_id = 'b8000000-0000-0000-0000-000000000011' and d.kind = 'evidence' and not d.student_visible and d.file_name = 'paper-form.pdf')::text,
  '10:00|1', 'APPLICATION-DATES the time of day is kept; the evidence is in the student''s Documents (staff only)');
select throws_ok($$update public.application_date_changes set reason = 'x'$$, '42501', 'Date changes and earlier copies are kept as they were recorded.',
  'APPLICATION-DATES the log and the earlier copies cannot be changed');
select pg_temp.put('formsha2', (select encode(sha256(content), 'hex') from public.application_signed_copies where application_id = 'b8000000-0000-0000-0000-000000000011'));
select pg_temp.put('coe11', (select id::text from public.enrollment_coe_documents where application_id = 'b8000000-0000-0000-0000-000000000011'));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'submitted', pg_temp.today() - 7, 'correction', 'ZZ', null, null,
    pg_temp.adoc('application_form', (select v from t where k = 'formsha2'), 'ZZ'))$$),
  'refused: The submitted date cannot be after the offer was issued (' || to_char(pg_temp.today() - 8, 'DD/MM/YYYY') || ').', 'APPLICATION-DATES submitted cannot be after the offer was issued');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_issued', pg_temp.today() - 9, 'correction', 'ZZ')$$),
  'refused: Every document that prints this date must be made again with it (Offer letter).', 'APPLICATION-DATES a date printed on a stored document needs the new copy');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_issued', pg_temp.today() - 9, 'correction', 'ZZ', null, null,
    pg_temp.adoc('offer_letter', repeat('0', 64), 'ZZ'))$$),
  'refused: The offer letter changed while it was being made again. Open the dates again.', 'APPLICATION-DATES the new copy must replace the current copy');
select is((select r->'dates'->1->>'value' from (select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_issued', pg_temp.today() - 9, 'correction', 'ZZ issued a day earlier',
    null, null, pg_temp.adoc('offer_letter', (select v from t where k = 'lettersha'), 'ZZ letter dated a day earlier',
      jsonb_build_object('offer.date', to_char(pg_temp.today() - 9, 'DD/MM/YYYY'), 'offer.expiry_date', to_char(pg_temp.today() + 19, 'DD/MM/YYYY'), 'student.first_name', 'Changed'))) r) q),
  (pg_temp.today() - 9)::text, 'APPLICATION-DATES the offer issue date is corrected with the letter made again');
select pg_temp.as_postgres();
select is((select (l.variable_values->>'offer.date') || '|' || (l.variable_values->>'student.first_name') || '|' || (l.sha256 = encode(sha256(l.content), 'hex'))::text || '|'
             || (select count(*) from public.application_document_versions v where v.source_id = l.id and v.document = 'offer_letter' and v.content = '\x255044462d312e340a'::bytea)::text
           from public.enrollment_offer_letters l where l.application_id = 'b8000000-0000-0000-0000-000000000011'),
  to_char(pg_temp.today() - 9, 'DD/MM/YYYY') || '|Zz|true|1', 'APPLICATION-DATES the letter''s values change only in their dates; the issued letter is kept');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_signed', pg_temp.today() - 20, 'correction', 'ZZ')$$),
  'refused: The offer signing date cannot be before the offer was issued (' || to_char(pg_temp.today() - 9, 'DD/MM/YYYY') || ').', 'APPLICATION-DATES the offer is not signed before it was issued');
select is(pg_temp.probe(format($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'coe_issued', pg_temp.today() - 2, 'correction', 'ZZ', %L)$$,
    (select v from t where k = 'coe11'))),
  'refused: The CoE / VoE issue date can only be corrected to match PRISMS.', 'APPLICATION-DATES the CoE / VoE issue date only to match PRISMS');
select is(pg_temp.probe(format($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'coe_issued', pg_temp.today() - 6, 'match_prisms', 'ZZ', %L)$$,
    (select v from t where k = 'coe11'))),
  'refused: The CoE issue date cannot be before the offer was signed (' || to_char(pg_temp.today() - 5, 'DD/MM/YYYY') || ').', 'APPLICATION-DATES the CoE is not issued before the offer was signed');
select lives_ok(format($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'coe_issued', pg_temp.today() - 2, 'match_prisms', 'ZZ PRISMS shows two days earlier', %L)$$,
    (select v from t where k = 'coe11')),
  'APPLICATION-DATES the CoE issue date is corrected to match PRISMS (the PRISMS document stays as it is)');
select pg_temp.as_postgres();
select is((select issue_date from public.enrollment_coe_documents where application_id = 'b8000000-0000-0000-0000-000000000011'), pg_temp.today() - 2, 'APPLICATION-DATES the CoE issue date is saved');
select throws_ok($$update public.enrollment_coe_documents set issue_date = pg_temp.today() - 3 where application_id = 'b8000000-0000-0000-0000-000000000011'$$, '42501',
  'An issued CoE / VoE document is immutable', 'APPLICATION-DATES an issued CoE / VoE still cannot be changed any other way');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_signed', pg_temp.today() - 1, 'correction', 'ZZ')$$),
  'refused: The offer signing date cannot be after the CoE / VoE was issued (' || to_char(pg_temp.today() - 2, 'DD/MM/YYYY') || ').', 'APPLICATION-DATES the offer is not signed after the CoE / VoE was issued');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_signed', public.course_intake_today() + 1, 'correction', 'ZZ')$$),
  'refused: The offer signing date cannot be in the future.', 'APPLICATION-DATES no date in the future');
select is(pg_temp.probe(format($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'qualification_end', x.course_start_date, 'correction', 'ZZ', x.id)
    from public.intake_enrolments x where x.application_id = 'b8000000-0000-0000-0000-000000000011' and x.archived_at is null and x.course_start_date is not null limit 1$$)),
  'refused: The Qualification end must be after its start (' || (select to_char(course_start_date, 'DD/MM/YYYY') from public.intake_enrolments where application_id = 'b8000000-0000-0000-0000-000000000011'
    and archived_at is null and course_start_date is not null limit 1) || ').', 'APPLICATION-DATES the Qualification ends after it starts');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_signed', pg_temp.today() - 4, '', 'ZZ')$$),
  'refused: Choose the reason for the change.', 'APPLICATION-DATES a reason is required');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000021');
select is(pg_temp.probe($$select public.application_date_edit('b8000000-0000-0000-0000-000000000011', 'offer_signed', pg_temp.today() - 4, 'correction', 'ZZ')$$),
  'refused: Only an Admin or RTO Manager can change the application''s dates.', 'APPLICATION-DATES the student (not an Admin / RTO Manager) is refused');
select pg_temp.as_postgres();
-- INDUCTION-MOVE (owner 2026-12-21): Change date moves one student to a session on the new date; the session's own date stays.
-- Student 11: inducted today on a staff device (no session), CoE issued 2 days ago, offer signed 5 days ago, submitted 10 days ago.
select pg_temp.as_user('a8000000-0000-0000-0000-000000000021');
select is(pg_temp.probe($$select public.induction_student_move('b8000000-0000-0000-0000-000000000011', null, null, pg_temp.today() - 20, '10:00', '12:00', 'ZZ')$$),
  'refused: Only an Admin can change a student''s induction date.', 'INDUCTION-MOVE the student (not an Admin) is refused');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.induction_student_move('b8000000-0000-0000-0000-000000000011', null, null, public.course_intake_today() + 1, '10:00', '12:00', 'ZZ', true, pg_temp.office_pdf())$$),
  'refused: The student has completed the induction: it can only move to a date and time that has passed.', 'INDUCTION-MOVE a completed induction never moves to a future date');
select is(pg_temp.probe($$select public.induction_student_move('b8000000-0000-0000-0000-000000000011', null, null, pg_temp.today() - 20, '10:00', '12:00', '  ')$$),
  'refused: Give the reason for the change.', 'INDUCTION-MOVE a reason is required');
select ok(pg_temp.probe($$select public.induction_student_move('b8000000-0000-0000-0000-000000000011', null, null, pg_temp.today() - 20, '10:00', '12:00', 'ZZ held on paper')$$)
  like 'refused: The induction date ' || to_char(pg_temp.today() - 20, 'DD/MM/YYYY') || ' is before the % was % (%). Correct the application dates first, or save anyway with the reason.',
  'INDUCTION-MOVE a date before the application, offer signing and CoE is a warning the Admin must accept');
select pg_temp.put('mv1', (public.induction_student_move('b8000000-0000-0000-0000-000000000011', null, null, pg_temp.today() - 20, '10:00', '12:00', 'ZZ held on paper', true, pg_temp.office_pdf()))->'session'->>'id');
select pg_temp.as_postgres();
select is((select s.name || '|' || s.backdated || '|' || (s.ended_at = s.ends_at)::text || '|' || s.started_by_name || '|' || to_char(s.starts_at at time zone 'Australia/Melbourne', 'YYYY-MM-DD HH24:MI')
           from public.induction_sessions s where s.id = pg_temp.v('mv1')),
  to_char(pg_temp.today() - 20, 'FMDD Mon') || ' · Morning induction|true|true|QB Admin (Admin, RTO Manager)|' || to_char(pg_temp.today() - 20, 'YYYY-MM-DD') || ' 10:00',
  'INDUCTION-MOVE no session that day: one is made, named, Finished and marked backdated, created by the Admin');
select is((select i.inducted_on::text || '|' || (i.session_id = pg_temp.v('mv1'))::text || '|' || a.status from public.application_inductions i join public.enrollment_applications a on a.id = i.application_id
           where i.application_id = 'b8000000-0000-0000-0000-000000000011'),
  (pg_temp.today() - 20)::text || '|true|completed', 'INDUCTION-MOVE the completed induction moves with its date; the status stays');
select is((select c.field || '|' || c.new_value::text || '|' || c.reason from public.induction_date_changes c where c.application_id = 'b8000000-0000-0000-0000-000000000011' order by c.id desc limit 1)
    || '|' || (select count(*)::text from public.intake_enrolment_documents d join public.intake_enrolments x on x.id = d.enrolment_id
               where x.application_id = 'b8000000-0000-0000-0000-000000000011' and d.kind = 'induction' and d.title like 'Induction form (induction date %'),
  'inducted_on|' || (pg_temp.today() - 20)::text || '|ZZ held on paper|1', 'INDUCTION-MOVE the date change is logged and a new copy of the form stored');
select is((select (l.detail->>'created') || '|' || (l.detail->>'savedAnyway') || '|' || (jsonb_array_length(l.detail->'beforeDates') >= 2)::text from public.portal_audit_log l
           where l.action = 'induction_student_moved' and l.application_id = 'b8000000-0000-0000-0000-000000000011' order by l.created_at desc limit 1),
  'true|true|true', 'INDUCTION-MOVE the move is on the student''s history with the warning accepted');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (l->'session'->>'expectedCount') || '|' || (l->'session'->>'attended') || '|' || (l->'members'->0->>'state') || '|' || (l->>'canEdit') from (select public.induction_session_live(pg_temp.v('mv1')) l) x),
  '1|1|attended|true', 'INDUCTION-MOVE the student is Attended in the new session and counted');
-- into a session already on that date (the student's own day, an existing session); the old one empty, kept, then deleted
select pg_temp.as_postgres();
select pg_temp.put('s0day', (select (s.starts_at at time zone 'Australia/Melbourne')::date from public.induction_sessions s where s.id = pg_temp.v('s0'))::text);
select pg_temp.put('s0n', (select count(*)::text from public.induction_sessions s where (s.starts_at at time zone 'Australia/Melbourne')::date = (select (z.starts_at at time zone 'Australia/Melbourne')::date from public.induction_sessions z where z.id = pg_temp.v('s0'))));
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select jsonb_array_length(o->'onDay') || '|' || (o->'floors'->>'offerSigned') from (select public.induction_move_options('b8000000-0000-0000-0000-000000000011', (select v from t where k = 's0day')::date) o) x),
  (select v from t where k = 's0n')
    || '|' || (pg_temp.today() - 5)::text, 'INDUCTION-MOVE the options list the sessions on the chosen date and the offer signing date');
select is((select (r->>'created') || '|' || (r->>'fromEmpty') from (select public.induction_student_move('b8000000-0000-0000-0000-000000000011', pg_temp.v('mv1'), pg_temp.v('s0'), null, null, null, 'ZZ back to the real session', false, pg_temp.office_pdf()) r) x),
  'false|true', 'INDUCTION-MOVE into an existing session on that date; the old session is left empty');
select pg_temp.as_postgres();
select is((select i.inducted_on = (select v from t where k = 's0day')::date and i.session_id = pg_temp.v('s0')
           from public.application_inductions i where i.application_id = 'b8000000-0000-0000-0000-000000000011'), true, 'INDUCTION-MOVE ...with that session''s date');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select l->'session'->>'expectedCount' from (select public.induction_session_live(pg_temp.v('mv1')) l) x), '0', 'INDUCTION-MOVE the empty session is kept with No students');
select lives_ok(format($$select public.induction_session_delete('%s')$$, pg_temp.v('mv1')), 'INDUCTION-MOVE ...and can be deleted while empty');
-- a student who had not completed it: moved to a past date stays "Expected, did not join" (status unchanged); to a future date, Scheduled
select pg_temp.put('mv2', (public.induction_student_move('b8000000-0000-0000-0000-000000000003', null, null, pg_temp.today() - 3, '14:00', '15:30', 'ZZ came then', true))->'session'->>'id');
select is((select (l->'members'->0->>'state') || '|' || (l->'session'->>'name') from (select public.induction_session_live(pg_temp.v('mv2')) l) x),
  'did_not_join|' || to_char(pg_temp.today() - 3, 'FMDD Mon') || ' · Afternoon induction', 'INDUCTION-MOVE a student who had not completed it stays Expected, did not join');
select pg_temp.put('mv3', (public.induction_student_move('b8000000-0000-0000-0000-000000000003', pg_temp.v('mv2'), null, public.course_intake_today() + 2, '18:00', '20:00', 'ZZ rebooked'))->'session'->>'id');
select pg_temp.as_postgres();
select is((select s.backdated::text || '|' || (s.ended_at is null)::text || '|' || (s.starts_at > now())::text || '|' || a.status || '|'
           || (select count(*) from public.induction_session_expected e where e.application_id = a.id)::text
           from public.induction_sessions s, public.enrollment_applications a where s.id = pg_temp.v('mv3') and a.id = 'b8000000-0000-0000-0000-000000000003'),
  'false|true|true|awaiting_induction|1', 'INDUCTION-MOVE a future date makes a Scheduled session; the student is expected only there; the status stays');
-- 20270302310000: a session closed before it began is not offered and takes nobody
select pg_temp.put('mvc', gen_random_uuid()::text);
insert into public.induction_sessions(id, starts_at, ends_at, ended_at, started_by, started_by_name, name)
  select pg_temp.v('mvc'), s.starts_at, s.ends_at, now(), 'a8000000-0000-0000-0000-000000000001', 'QB Admin (Admin)', 'ZZ closed early' from public.induction_sessions s where s.id = pg_temp.v('mv3');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select string_agg(x->>'id', ',') from jsonb_array_elements(public.induction_move_options('b8000000-0000-0000-0000-000000000011', public.course_intake_today() + 2)->'onDay') x), pg_temp.v('mv3')::text,
  'INDUCTION-MOVE a session closed before it began is not offered; the open one at the same hour is');
select is(pg_temp.probe(format($$select public.induction_student_move('b8000000-0000-0000-0000-000000000003', '%s', '%s', null, null, null, 'ZZ')$$, pg_temp.v('mv3'), pg_temp.v('mvc'))),
  'refused: This induction session was closed before it started. Choose another session, or a new one.', 'INDUCTION-MOVE ...and a move into it is refused');
-- INDUCTION-SESSIONS-PAGE (20261221110000): LMS › Inductions reads the sessions a page at a time; search and the date range in the database
select pg_temp.as_postgres();
insert into public.induction_sessions(starts_at, ends_at, ended_at, started_by, started_by_name, name)
select now() - (n || ' days')::interval, now() - (n || ' days')::interval + interval '1 hour', now() - (n || ' days')::interval + interval '1 hour',
       'a8000000-0000-0000-0000-000000000001', 'QB Admin (Admin)', 'ZZ paging ' || n from generate_series(20, 21) n;
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select (select x->>'expectedCount' from jsonb_array_elements(p->'sessions') x where x->>'id' = pg_temp.v('mv3')::text) || '|'
           || (not exists (select 1 from jsonb_array_elements(p->'sessions') x where x->>'id' = pg_temp.v('mv2')::text))::text || '|' || (p->>'more')
           from (select public.induction_sessions_page('current') p) z),
  '1|true|false', 'INDUCTION-SESSIONS-PAGE today and later are listed in full with their counts; past sessions are not among them');
select is((select (a.p1->>'more') || '|' || jsonb_array_length(a.p1->'sessions')::text || '|' || ((a.p1->>'total')::int >= 2)::text || '|'
           || (b.p2->'sessions'->0->>'id' <> a.p1->'sessions'->0->>'id')::text || '|'
           || ((b.p2->'sessions'->0->>'startsAt')::timestamptz <= (a.p1->'sessions'->0->>'startsAt')::timestamptz)::text
           from (select public.induction_sessions_page('past', null, null, null, null, 1) p1) a,
           lateral (select public.induction_sessions_page('past', null, null, null,
             jsonb_build_object('startsAt', a.p1->'sessions'->0->>'startsAt', 'id', a.p1->'sessions'->0->>'id'), 1) p2) b),
  'true|1|true|true|true', 'INDUCTION-SESSIONS-PAGE past sessions come a page at a time, newest first; the next page starts after the last row');
select is((select count(*) filter (where x->>'day' <> (pg_temp.today() - 3)::text)::text || '|' || count(*) filter (where x->>'id' = pg_temp.v('mv2')::text)::text
           from jsonb_array_elements((public.induction_sessions_page('past', to_char(pg_temp.today() - 3, 'DD/MM/YYYY')))->'sessions') x),
  '0|1', 'INDUCTION-SESSIONS-PAGE search by date finds an older session, and only that day''s');
select is((select count(*)::text from jsonb_array_elements((public.induction_sessions_page('past', 'AFTERNOON induction', pg_temp.today() - 3, pg_temp.today() - 3))->'sessions') x
           where x->>'id' = pg_temp.v('mv2')::text),
  '1', 'INDUCTION-SESSIONS-PAGE the automatic name is searched, any case, within the date range');
select is((select jsonb_array_length(p->'sessions')::text || '|' || (p->>'total') from (select public.induction_sessions_page('past', 'zz-no-such-session') p) z),
  '0|0', 'INDUCTION-SESSIONS-PAGE nothing matching: an empty page');
select throws_ok($$select public.induction_sessions_page('later')$$, '22023', 'Choose current or past sessions.', 'INDUCTION-SESSIONS-PAGE ...only current or past');
select is((select (count(*) filter (where not (x->>'open')::boolean and not coalesce((x->>'planned')::boolean, false)) <= 10)::text || '|' || bool_and(not (x ? 'expectedCount'))::text
           from jsonb_array_elements(public.induction_overview()->'sessions') x),
  'true|true', 'INDUCTION-SESSIONS-PAGE Students › Induction lists at most the 10 latest past sessions');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000019');
select throws_ok($$select public.induction_sessions_page('past')$$, '42501', 'Reviewer access required', 'INDUCTION-SESSIONS-PAGE a student cannot read the sessions');
-- STUDENT START LOGS (20261209310000): the batch steps of a student's start log through lms_audit inside the system chain;
-- a student calling lms_audit directly is still refused
select pg_temp.as_user('a8000000-0000-0000-0000-000000000019');
select throws_ok($$select public.lms_audit('qb_probe', 'cohort', 'x')$$, '42501', 'Sign in to the CMS first.',
  'STUDENT START LOGS a student calling lms_audit directly is refused');
select set_config('qualification.system', 'on', true);
select lives_ok($$select public.lms_audit('qb_probe', 'cohort', 'x')$$,
  'STUDENT START LOGS inside the start (qualification.system on) the batch log row is written for the student''s session');
select set_config('qualification.system', '', true);
-- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): after a signed / submitted application or with a Qualification, students, agents and agency
-- admins cannot change identity details (applications and the profile); blanks, left-out values and the same value written another way keep
-- the record; a blank record value is filled once; a scanned document that differs is kept out and flagged; a sent-back application stays
-- correctable; staff correct; every change is logged once with who, role and the application.
create function pg_temp.claims(p uuid) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), true); end $$;
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8000000-0000-0000-0000-0000000000b1', 'qb.lock@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8000000-0000-0000-0000-0000000000b2', 'qb.agencyadmin@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('d8000000-0000-0000-0000-0000000000b1', 'a8000000-0000-0000-0000-0000000000b1', 'Zz Lock Student', 'qb.lock@example.test'),
 ('d8000000-0000-0000-0000-0000000000b2', 'a8000000-0000-0000-0000-0000000000b2', 'Zz QB Agency Admin', 'qb.agencyadmin@example.test');
insert into public.enrollment_students(id, agency_id, agent_id, full_name, email, date_of_birth, details) values
 ('e8000000-0000-0000-0000-0000000000b1', 'c8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-0000000000a1', 'Lena Lock', 'qb.lock@example.test', '2000-03-04',
  '{"title": "Ms", "first_name": "Lena", "last_name": "Lock", "gender": "Female", "dob": "2000-03-04", "birth_country": "India", "nationality": "India", "citizenship": "India", "place_of_birth": "Pune"}'),
 ('e8000000-0000-0000-0000-0000000000b3', 'c8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-0000000000a1', 'Una Open', 'qb.open@example.test', null, '{"first_name": "Una", "last_name": "Open"}'),
 ('e8000000-0000-0000-0000-0000000000b6', 'c8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-0000000000a1', 'Sam Back', 'qb.back@example.test', null, '{"first_name": "Sam", "last_name": "Back"}');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values
 ('d8000000-0000-0000-0000-0000000000b1', 'c8000000-0000-0000-0000-000000000001', 'student', 'e8000000-0000-0000-0000-0000000000b1'),
 ('d8000000-0000-0000-0000-0000000000b2', 'c8000000-0000-0000-0000-000000000001', 'agency_admin', null);
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference, submitted_at) values
 ('b8000000-0000-0000-0000-0000000000b1', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-0000000000b1', 'Lena Lock', 'qb.lock@example.test', 'submitted', '{"values": {}}', 'ZZ-QB-L1', now()),
 ('b8000000-0000-0000-0000-0000000000b2', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-0000000000b1', 'Lena Lock', 'qb.lock@example.test', 'draft', '{"values": {}}', 'ZZ-QB-L2', null),
 ('b8000000-0000-0000-0000-0000000000b3', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-0000000000b3', 'Una Open', 'qb.open@example.test', 'withdrawn', '{"values": {}}', 'ZZ-QB-U1', null),
 ('b8000000-0000-0000-0000-0000000000b4', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-0000000000b3', 'Una Open', 'qb.open@example.test', 'draft', '{"values": {}}', 'ZZ-QB-U2', null),
 ('b8000000-0000-0000-0000-0000000000b6', 'c8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-0000000000b6', 'Sam Back', 'qb.back@example.test', 'action_required', '{"values": {}}', 'ZZ-QB-S1', now());
insert into public.enrollment_application_documents(id, application_id, category, bucket_name, storage_path, filename, mime_type, file_size, is_current) values
 ('b8000000-0000-0000-0000-0000000000d1', 'b8000000-0000-0000-0000-0000000000b2', 'Passport', 'enrollment-documents', 'b8000000-0000-0000-0000-0000000000b2/validated-1.pdf', 'passport.pdf', 'application/pdf', 100, true);
set local session_replication_role = origin;
create function pg_temp.app_values(p_app uuid, p_values jsonb) returns void language sql as $$
  update public.enrollment_applications set data = jsonb_build_object('values', p_values) where id = p_app $$;
-- refused for the student, the agent and the agency admin; the record is unchanged
select pg_temp.claims('a8000000-0000-0000-0000-0000000000b1');
select throws_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b2', '{"first_name": "Lina"}')$$, '42501',
  'This detail can only be corrected by SLIT staff. Please contact student support.', 'IDENTITY-LOCK the student cannot change their name on a new application after a submitted one');
select pg_temp.claims('a8000000-0000-0000-0000-0000000000a1');
select throws_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b2', '{"dob": "2001-03-04"}')$$, '42501',
  'This detail can only be corrected by SLIT staff. Please contact student support.', 'IDENTITY-LOCK the agent cannot change the date of birth on it');
select pg_temp.claims('a8000000-0000-0000-0000-0000000000b2');
select throws_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b2', '{"nationality": "Nepal"}')$$, '42501',
  'This detail can only be corrected by SLIT staff. Please contact student support.', 'IDENTITY-LOCK the agency admin cannot change the nationality on it');
select pg_temp.claims('a8000000-0000-0000-0000-0000000000a1');
select throws_ok($$select public.student_profile_save('e8000000-0000-0000-0000-0000000000b1', '{"last_name": "Locke"}')$$, '42501',
  'This detail can only be corrected by SLIT staff. Please contact student support.', 'IDENTITY-LOCK the agent cannot change it on the profile either');
select is(public.student_profile_save('e8000000-0000-0000-0000-0000000000b1', '{"first_name": " lena ", "title": ""}')->>'changed', '0', 'IDENTITY-LOCK the agent''s profile save with the same name (other capitals) or a blank changes nothing');
-- the same values written another way, blanks and left-out details save and keep the record
select pg_temp.claims('a8000000-0000-0000-0000-0000000000b1');
select lives_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b2', '{"first_name": "  LENA ", "last_name": "lock", "dob": "2000-03-04", "nationality": "7103", "gender": "F", "place_of_birth": "", "mobile": "+61412000951"}')$$,
  'IDENTITY-LOCK other capitals and spaces, the same date, a country code, a sex code, a blank and left-out details save');
select pg_temp.as_postgres();
select is((select concat_ws('|', details->>'first_name', details->>'last_name', details->>'nationality', details->>'gender', details->>'place_of_birth', details->>'title', full_name, details->>'mobile')
  from public.enrollment_students where id = 'e8000000-0000-0000-0000-0000000000b1'), 'Lena|Lock|India|Female|Pune|Ms|Lena Lock|+61412000951', 'IDENTITY-LOCK the record keeps its identity values; the mobile is saved');
-- a blank record value is filled once (saved and logged), then locked
select pg_temp.claims('a8000000-0000-0000-0000-0000000000b1');
select lives_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b2', '{"middle_name": "Mae"}')$$, 'IDENTITY-LOCK a blank record value (middle name) is filled once');
select throws_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b2', '{"middle_name": "May"}')$$, '42501', null, 'IDENTITY-LOCK ...then it is locked like the rest');
-- a scanned passport that differs: saved, the record keeps its value, the review shows the conflict, staff get a flag
select pg_temp.claims(null);
select is(public.portal_apply_document_candidates('b8000000-0000-0000-0000-0000000000d1', '{"first_name": "LENNA", "last_name": "LOCK"}')->>'first_name', 'conflict', 'IDENTITY-LOCK a passport that differs is shown as a conflict');
select is((select (select details->>'first_name' from public.enrollment_students where id = 'e8000000-0000-0000-0000-0000000000b1') || '|' ||
  (select count(*) from public.student_identity_flags where student_id = 'e8000000-0000-0000-0000-0000000000b1' and field = 'first_name' and record_value = 'Lena' and document_value = 'LENNA' and document_id = 'b8000000-0000-0000-0000-0000000000d1')::text || '|' ||
  (select string_agg(state, ',') from public.enrollment_document_field_reviews where document_id = 'b8000000-0000-0000-0000-0000000000d1' and field_identifier = 'first_name')),
  'Lena|1|conflict', 'IDENTITY-LOCK ...the record keeps its name, the difference is flagged for staff and the review is a conflict');
-- not locked: a withdrawn application that was never signed (the agent changes the name and it is logged)
select pg_temp.claims('a8000000-0000-0000-0000-0000000000a1');
select lives_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b4', '{"first_name": "Uma"}')$$, 'IDENTITY-LOCK a withdrawn, never-signed application does not lock');
-- locked by a Qualification alone (no signed or submitted application)
select pg_temp.as_postgres();
select is((select public.student_identity_locked(id)::text || '|' || (select count(*) from public.enrollment_applications a where a.student_id = s.id and (a.submitted_at is not null or exists (select 1 from public.application_signatures g where g.application_id = a.id)))::text
  || '|' || (select count(*) > 0 from public.intake_enrolments e where e.student_id = s.id)::text from public.enrollment_students s where s.id = 'e8000000-0000-0000-0000-000000000020'), 'true|0|true', 'IDENTITY-LOCK a student with a Qualification and no signed application is locked');
select pg_temp.claims('a8000000-0000-0000-0000-000000000020');
select throws_ok($$update public.enrollment_students set details = details || '{"last_name": "Zz Other"}' where id = 'e8000000-0000-0000-0000-000000000020'$$, '42501', null,
  'IDENTITY-LOCK ...and cannot change their name');
-- a sent-back application stays correctable (the agent corrects the name; logged with the application)
select pg_temp.claims('a8000000-0000-0000-0000-0000000000a1');
select lives_ok($$select pg_temp.app_values('b8000000-0000-0000-0000-0000000000b6', '{"first_name": "Samuel"}')$$, 'IDENTITY-LOCK an application SLIT sent back stays correctable');
select is((public.identity_lock_state(null, 'b8000000-0000-0000-0000-0000000000b6')->>'locked') || '|' || (public.identity_lock_state(null, 'b8000000-0000-0000-0000-0000000000b2')->>'locked'), 'false|true',
  'IDENTITY-LOCK the screens are told: the sent-back application is open, the new one is locked');
-- SLIT staff correct the name; logged as staff
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is(public.student_profile_save('e8000000-0000-0000-0000-0000000000b1', '{"first_name": "Lenna"}')->>'changed', '1', 'IDENTITY-LOCK SLIT staff correct the name');
select pg_temp.as_postgres();
select is((select string_agg(c.changed_as || ':' || c.field || ':' || coalesce(c.new_value, '-') || ':' || coalesce(a.reference, '-'), ', ' order by c.changed_as, c.field, c.new_value)
  from public.student_profile_changes c left join public.enrollment_applications a on a.id = c.application_id
  where c.student_id in ('e8000000-0000-0000-0000-0000000000b1', 'e8000000-0000-0000-0000-0000000000b3', 'e8000000-0000-0000-0000-0000000000b6') and c.field in ('first_name', 'middle_name')),
  'agent:first_name:Samuel:ZZ-QB-S1, agent:first_name:Uma:ZZ-QB-U2, staff:first_name:Lenna:-, student:middle_name:Mae:ZZ-QB-L2', 'IDENTITY-LOCK every change is logged once with who and the application; refused and kept values are not');
select pg_temp.as_user('a8000000-0000-0000-0000-000000000001');
select is((select count(*) filter (where x->>'kind' = 'flag')::text || '|' || count(*) filter (where x->>'kind' = 'change' and x->>'who' = 'QB Admin')::text
  from jsonb_array_elements(public.student_change_log('e8000000-0000-0000-0000-0000000000b1')) x), '1|1', 'IDENTITY-LOCK SLIT staff see the change history and the flag');
select pg_temp.as_user('a8000000-0000-0000-0000-0000000000a1');
select throws_ok($$select public.student_change_log('e8000000-0000-0000-0000-0000000000b1')$$, '42501', null, 'IDENTITY-LOCK only SLIT staff see the change history');
select pg_temp.as_postgres();
select * from finish();
rollback;
