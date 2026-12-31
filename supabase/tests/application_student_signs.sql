begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- APPLICATION-STUDENT-SIGNS (20261125190517): agent fills, only the student (and, under 18, a parent / guardian) signs and submits.
-- Synthetic fixtures, rolled back. Run: node scripts/lab/staff-lab.mjs sql
select plan(465);

-- Invitation settings as published on hosted (the lab has none); everything else reads the real rules.
alter function public.business_rule_evaluate(text, text, jsonb) rename to business_rule_evaluate_t0;
create function public.business_rule_evaluate(p_scope_key text, p_identifier text, p_context jsonb) returns jsonb
language sql stable security definer set search_path to '' as $$
  select case p_identifier when 'admissions.application_invite_hours' then '168'::jsonb
    when 'admissions.application_invite_resend_limit' then '3'::jsonb
    when 'admissions.application_invite_sender' then '"admissions@example.test"'::jsonb
    when 'admissions.application_invite_template' then '{"subject":"x"}'::jsonb
    else public.business_rule_evaluate_t0(p_scope_key, p_identifier, p_context) end;
$$;
-- Field completeness is tested elsewhere; here only who may sign.
create temp table orig_validate as select pg_get_functiondef('public.portal_validate_submission(uuid)'::regprocedure) def;
create or replace function public.portal_validate_submission(p_application_id uuid) returns void language sql as $$ select $$;

-- Fixtures: an operational agency, its agent and admin, staff, two students (adult / under 18) with portal accounts.
insert into public.agencies(id, name, code) values ('a5100000-0000-0000-0000-000000000001', 'Signs Agency', 'SIGNS-A');
insert into public.business_documents(business_id, kind, file_name, storage_path)
  values ('a5100000-0000-0000-0000-000000000001', 'agent_agreement', 'a.pdf', 'fixtures/signs/agreement.pdf');
insert into auth.users(id, email, email_confirmed_at, encrypted_password) values
 ('b5100000-0000-0000-0000-000000000001', 'agent.signs@example.test', now(), 'x'),
 ('b5100000-0000-0000-0000-000000000002', 'adult.signs@example.test', now(), 'x'),
 ('b5100000-0000-0000-0000-000000000003', 'minor.signs@example.test', now(), 'x'),
 ('b5100000-0000-0000-0000-000000000004', 'staff.signs@example.test', now(), 'x'),
 ('b5100000-0000-0000-0000-000000000005', 'nopass.signs@example.test', now(), null),
 ('b5100000-0000-0000-0000-000000000006', 'aadmin.signs@example.test', now(), 'x');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('c5100000-0000-0000-0000-000000000001', 'b5100000-0000-0000-0000-000000000001', 'Agent Signs', 'agent.signs@example.test'),
 ('c5100000-0000-0000-0000-000000000006', 'b5100000-0000-0000-0000-000000000006', 'Agency Admin Signs', 'aadmin.signs@example.test');
insert into public.agency_memberships(user_id, agency_id, role) values
 ('c5100000-0000-0000-0000-000000000001', 'a5100000-0000-0000-0000-000000000001', 'agent'),
 ('c5100000-0000-0000-0000-000000000006', 'a5100000-0000-0000-0000-000000000001', 'agency_admin');
insert into public.cms_users(id, name, email, role, status, auth_user_id)
  values ('signs-staff', 'Staff Signs', 'staff.signs@example.test', 'Admin', 'Active', 'b5100000-0000-0000-0000-000000000004');
insert into public.enrollment_students(id, agency_id, full_name, email, status) values
 ('d5100000-0000-0000-0000-000000000002', 'a5100000-0000-0000-0000-000000000001', 'Adult Signs', 'adult.signs@example.test', 'Active'),
 ('d5100000-0000-0000-0000-000000000003', 'a5100000-0000-0000-0000-000000000001', 'Minor Signs', 'minor.signs@example.test', 'Active'),
 ('d5100000-0000-0000-0000-000000000005', 'a5100000-0000-0000-0000-000000000001', 'No Password', 'nopass.signs@example.test', 'Active');
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, data) values
 ('e5100000-0000-0000-0000-000000000002', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000002', 'draft', '{"values":{"first_name":"Adult","last_name":"Signs","dob":"1999-04-02","agent_agency":"Signs Agency","preferred_intake":"Feb 2027","mobile":"0400000000","usi_number":"BNGH7C75FN"}}'),
 ('e5100000-0000-0000-0000-000000000003', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000003', 'draft', format('{"values":{"first_name":"Minor","dob":"%s","mobile":"+61412000003"}}', (current_date - interval '16 years')::date)::jsonb),
 ('e5100000-0000-0000-0000-000000000005', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000005', 'draft', '{"values":{"dob":"1990-01-01","mobile":"+61412000005"}}');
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
select pg_temp.avetmiss_ready(id) from public.enrollment_applications where id::text like 'e5100000-%';
update public.enrollment_applications set student_email = s.email from public.enrollment_students s where s.id = enrollment_applications.student_id
  and enrollment_applications.id::text like 'e5100000%';

create function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p::text, true), set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true);
$$;
-- Runs a call as the signed-in person, reads p_check as the database, and takes both back: "allowed: <answer>" or "refused <code>: <message>".
create function pg_temp.undone(p_sql text, p_check text) returns text language plpgsql as $$
declare v text; begin
 begin execute p_sql; perform set_config('role', 'postgres', true); execute p_check into v; raise exception 'UNDONE%', coalesce(v, 'nothing recorded');
 exception when others then return case when sqlerrm like 'UNDONE%' then 'allowed: ' || substr(sqlerrm, 7) else 'refused ' || sqlstate || ': ' || sqlerrm end; end;
end $$;
create function pg_temp.tok(n int) returns text language sql as $$ select rpad('Tok' || n, 43, 'x') $$;
create function pg_temp.hash(t text) returns text language sql as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
create function pg_temp.decl() returns jsonb language sql security definer as $$
  select jsonb_object_agg(key, hash) from public.application_declaration_texts where active $$;
-- APPLICATION-DRAWN-SIGNATURE (20261126233517): the student's drawn signature (a PNG) goes with the declarations.
create function pg_temp.sig() returns text language sql immutable as $$ select 'data:image/png;base64,' || repeat('iVBORw0KGgo', 30) $$;
create function pg_temp.dv(app uuid) returns bigint language sql security definer as $$ select draft_version from public.enrollment_applications where id = app $$;
create function pg_temp.hstate(app uuid) returns text language sql security definer as $$ select state from skyline_private.application_handoffs where application_id = app $$;
create function pg_temp.inv(app uuid) returns uuid language sql security definer as $$
  select id from skyline_private.student_application_invites where application_id = app order by created_at desc, id desc limit 1 $$;
create function pg_temp.status(app uuid) returns text language sql security definer as $$ select status from public.enrollment_applications where id = app $$;
create function pg_temp.events(app uuid) returns text language sql security definer as $$
  select string_agg(event, ',' order by created_at, id) from skyline_private.application_handoff_events where application_id = app $$;
create function pg_temp.mails(app uuid) returns text language sql security definer as $$
  select string_agg(event, ',' order by created_at, id) from public.notification_deliveries where application_id = app and event like 'handoff%' $$;

-- 1. Declarations are served with their hashes.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select is(jsonb_array_length(public.portal_application_declarations()), 3, 'three declarations (ESOS, NCVER privacy + declaration, USI)');
reset role;
select is((select hash from public.application_declaration_texts where key = 'usi_permission' and active),
  encode(sha256(convert_to((select body from public.application_declaration_texts where key = 'usi_permission' and active), 'UTF8')), 'hex'), 'text hash is the SHA-256 of the body');

-- 2. Agent, agency admin and staff cannot consent / submit.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-agent', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '42501', null, 'agent submit refused');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-agent2', '{"confirmed":true,"authorised":true,"method":"electronic","declarationVersion":"1.0"}')$$,
  '42501', null, 'agent-ticked electronic consent refused');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000006');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-aa', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '42501', null, 'agency admin submit refused');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-staff', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '42501', null, 'staff submit refused');
reset role;

-- 3. Agent sends to the student (invite begin + delivered); then view-only for the agent.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000002', pg_temp.hash(pg_temp.tok(1)))$$, 'agent sends to student');
reset role;
select ok(public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000002'), true), 'invite delivered');
select is(pg_temp.hstate('e5100000-0000-0000-0000-000000000002'), 'with_student', 'handoff with the student');
-- AWAITING-STUDENT-SIGNATURE-STATUS (owner 2026-12-21): sending it to the student sets the status by itself, with a history line and no email.
select is(pg_temp.status('e5100000-0000-0000-0000-000000000002'), 'awaiting_student_signature', 'AWAITING-STUDENT-SIGNATURE-STATUS sent to the student: Draft – Awaiting Student Signature');
select ok(exists (select 1 from public.enrollment_application_status_history where application_id = 'e5100000-0000-0000-0000-000000000002' and previous_status = 'draft' and new_status = 'awaiting_student_signature'), 'AWAITING-STUDENT-SIGNATURE-STATUS the move is in the history');
select is((select count(*)::int from public.admission_event_outbox where application_id = 'e5100000-0000-0000-0000-000000000002' and event = 'application_status_changed'), 0, 'AWAITING-STUDENT-SIGNATURE-STATUS no status email');
select ok((select sent_snapshot->'values'->>'agent_agency' = 'Signs Agency' from skyline_private.application_handoffs where application_id = 'e5100000-0000-0000-0000-000000000002'), 'snapshot taken when sent');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"mobile":"0411111111"}}')$$,
  'agent edits while the student has it (ONE-PAGE-EDIT-ALL, 20261127020517)');
select ok(public.portal_can_edit_application('e5100000-0000-0000-0000-000000000002'), 'portal_can_edit_application true for the agent while the student has it');
reset role;

-- 4. Student: a link alone is not enough (no password / Google), then accept with a password.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000005', pg_temp.hash(pg_temp.tok(5)))$$, 'agent sends the no-password student');
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000005'), true);
select pg_temp.as_user('b5100000-0000-0000-0000-000000000005');
reset role;
select is(public.portal_wizard_invite_lookup(pg_temp.hash(pg_temp.tok(5)))->>'account', 'new', 'lookup: first-time email opens as a guest');
select is(public.portal_wizard_invite_lookup(pg_temp.hash(pg_temp.tok(1)))->>'account', 'new', 'lookup: a password the student never created does not mean sign-in');
select is(public.portal_wizard_invite_lookup(pg_temp.hash(pg_temp.tok(98)))->>'valid', 'false', 'lookup: unknown link invalid');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000005');
select is(public.portal_wizard_invite_accept(pg_temp.tok(5)), 'e5100000-0000-0000-0000-000000000005'::uuid, 'first-time student opens the application without a password');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000005', pg_temp.dv('e5100000-0000-0000-0000-000000000005'), 'k-nopass', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '42501', 'Create your password before signing, so you can sign in to your SLIT account later', 'signing needs the password first');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select is(public.portal_wizard_invite_accept(pg_temp.tok(1)), 'e5100000-0000-0000-0000-000000000002'::uuid, 'student accepts with a password');
select throws_ok($$select public.portal_wizard_invite_accept(pg_temp.tok(99))$$, '42501', null, 'unknown link refused');
reset role;
select ok(pg_temp.events('e5100000-0000-0000-0000-000000000002') = 'sent,email_confirmed,accepted', 'timeline: sent, email confirmed by the link, accepted');
-- ONE-SUBMIT-EMAIL: opening the invitation is in the portal and the history only (a never-sent row), not an email.
select ok(exists (select 1 from public.notification_deliveries where application_id = 'e5100000-0000-0000-0000-000000000002' and event = 'handoff_accepted')
  and not exists (select 1 from public.notification_deliveries where application_id = 'e5100000-0000-0000-0000-000000000002' and event = 'handoff_accepted' and (state <> 'suppressed' or state_reason is distinct from 'in_portal_only')),
  'the student opening the invitation is not emailed');

-- 5. Student edits allowed fields; view-only fields refused.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select lives_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"mobile":"0422222222","agent_agency":"Signs Agency"}}')$$,
  'student edits contact (unchanged agency allowed)');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"preferred_intake":"Jul 2027"}}')$$,
  '42501', null, 'WIZARD-INTAKE-FIELD the student cannot change the intake on a form the agent sent (Request a change)');
-- APPLICATION-EMAIL-PREFILL (owner 2026-12-02, hotfix): an empty Email field is not an email change; the form shows the sign-in email
select lives_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"email":"","mobile":"0422222222"}}')$$,
  'HOTFIX a save with an empty email is accepted (not an email change)');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"email":"someone.else@example.test"}}')$$,
  '42501', 'Use Finish Application to correct the student sign-in email', 'HOTFIX a different email is still refused');
reset role;
update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || '{"email": ""}'::jsonb
 where id = (select student_id from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002');
select is(public.application_data('e5100000-0000-0000-0000-000000000002')#>>'{values,email}',
  (select s.email from public.enrollment_students s join public.enrollment_applications a on a.student_id = s.id where a.id = 'e5100000-0000-0000-0000-000000000002'),
  'HOTFIX the form shows the sign-in email when the student details hold none');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"agent_agency":"Other"}}')$$,
  '42501', null, 'student cannot change the agency');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"courses":[{"courseId":"X","variant":""}]}')$$,
  null, null, 'a course that does not exist is still refused (the student picks only offered courses)');

-- 6. Request a change: student read-only, agent edits and sends again.
select lives_ok($$select public.portal_application_request_change('e5100000-0000-0000-0000-000000000002', 'Please change my intake to July')$$, 'student requests a change');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"mobile":"0433333333"}}')$$,
  '42501', null, 'student read-only while waiting for the agent');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"preferred_intake":"Jul 2027"}}')$$,
  'agent edits after the change request');
select lives_ok($$select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000002', pg_temp.hash(pg_temp.tok(2)))$$, 'agent sends again');
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000002'), true);
select is(pg_temp.hstate('e5100000-0000-0000-0000-000000000002'), 'with_student', 'with the student again');
select ok(pg_temp.mails('e5100000-0000-0000-0000-000000000002') like '%handoff_change_requested%handoff_change_applied%', 'agent told of the request, student of the change');

-- 7. Take back, then send again.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select throws_ok($$select public.portal_application_take_back('e5100000-0000-0000-0000-000000000002')$$, '42501', null, 'student cannot take back');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_application_take_back('e5100000-0000-0000-0000-000000000002')$$, 'agent takes it back');
select is(pg_temp.status('e5100000-0000-0000-0000-000000000002'), 'draft', 'AWAITING-STUDENT-SIGNATURE-STATUS Take back: Draft again');
select ok(public.portal_can_edit_application('e5100000-0000-0000-0000-000000000002'), 'agent can edit again');
reset role;
select is((select state from skyline_private.student_application_invites where id = pg_temp.inv('e5100000-0000-0000-0000-000000000002')), 'revoked', 'invite revoked on take back');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select throws_ok($$select public.portal_wizard_invite_accept(pg_temp.tok(2))$$, '42501', null, 'revoked link refused');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"mobile":"0444444444"}}')$$,
  '42501', null, 'student read-only after take back');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000002', pg_temp.hash(pg_temp.tok(3)));
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000002'), true);
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
-- APPLICATION-INVITE-NO-LIMIT (owner 2026-12-06): no daily limit on sending the application; a 4th send the same day goes.
select lives_ok($$select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000002', pg_temp.hash(pg_temp.tok(4)))$$, 'no daily resend limit (4th send goes)');
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000002'), false);

-- 8. Adult student signs and submits; the agent sees the diff.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select public.portal_wizard_invite_accept(pg_temp.tok(3));
select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"mobile":"0455555555"}}');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-adult0', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '42501', 'Create your password before signing, so you can sign in to your SLIT account later', 'a hidden password does not count: create it at signing');
select ok(public.portal_my_signing_password_needed('e5100000-0000-0000-0000-000000000002'), 'sign step asks for the password');
select ok(public.portal_my_password_created(), 'password created at the sign step is recorded');
select ok(not public.portal_my_signing_password_needed('e5100000-0000-0000-0000-000000000002'), 'then no longer asked');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-adult', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl() - 'usi_permission'))$$,
  '22023', null, 'every declaration must be ticked');
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-adult', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl() || '{"esos_written_agreement":"00"}'))$$,
  '22023', null, 'a declaration with another text refused');
select lives_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), 'k-adult', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  'student signs and submits');
reset role;
select is(pg_temp.status('e5100000-0000-0000-0000-000000000002'), 'submitted', 'adult: submitted at once');
-- USI-AUTO-SUBMIT (owner 2026-12-01): the first submit queues one automatic USI check (never verified before)
select is((select status || '/' || usi || '/' || (reverify_next_at is not null)::text from public.application_usi where application_id = 'e5100000-0000-0000-0000-000000000002'), 'stale/BNGH7C75FN/true', 'USI the first submit queues one automatic check of the USI');
select ok(skyline_private.student_account_established('b5100000-0000-0000-0000-000000000002', 'd5100000-0000-0000-0000-000000000002'), 'after a submission the next link asks to sign in');
select is((select count(*)::int from public.enrollment_application_consents where application_id = 'e5100000-0000-0000-0000-000000000002'
  and signer_role = 'student' and signer_user_id = 'b5100000-0000-0000-0000-000000000002' and text_hash ~ '^[a-f0-9]{64}$'), 3, 'three consent rows with signer and text hash');
-- ONE-SUBMIT-EMAIL: accept -> sign -> submit sends exactly one email per recipient, "Signed and submitted: <student> (<ref>)".
select is((select count(*)::int from (select lower(btrim(recipient_email)) from public.notification_deliveries
    where application_id = 'e5100000-0000-0000-0000-000000000002' and event in ('handoff_accepted', 'handoff_signed', 'handoff_submitted', 'application_submitted')
      and coalesce(state_reason, '') not in ('in_portal_only', 'sent_with_submission', 'duplicate_in_submission')
    group by 1 having count(*) <> 1) x), 0, 'sign and submit: one email per recipient');
select ok((select count(*) >= 2 and bool_and(subject like 'Signed and submitted: % (' || (select reference from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002') || ')')
    from public.notification_deliveries where application_id = 'e5100000-0000-0000-0000-000000000002' and event in ('handoff_submitted', 'application_submitted')
      and coalesce(state_reason, '') <> 'duplicate_in_submission'),
  'the agent and the student each get the one "Signed and submitted" email');
select ok(exists (select 1 from public.notification_deliveries where application_id = 'e5100000-0000-0000-0000-000000000002' and event = 'handoff_signed' and state_reason = 'sent_with_submission')
  and exists (select 1 from public.notification_deliveries where application_id = 'e5100000-0000-0000-0000-000000000002' and event = 'handoff_submitted' and state_reason = 'duplicate_in_submission'),
  'signed and the agent''s second copy are kept as never-sent rows');
-- SIGNED-PDF-TO-STUDENT (owner 2026-12-18): the student is one of the recipients, and every "Signed and submitted" email is sent as
-- application_submitted, the event that carries the signed application PDF.
select ok(exists (select 1 from public.notification_deliveries d join public.enrollment_applications a on a.id = d.application_id
    where d.application_id = 'e5100000-0000-0000-0000-000000000002' and d.event = 'application_submitted' and d.recipient_user is null
      and lower(btrim(d.recipient_email)) = lower(btrim(a.student_email)) and coalesce(d.state_reason, '') <> 'duplicate_in_submission'),
  'SIGNED-PDF-TO-STUDENT the student gets the signed application email on submission');
select is((select count(*)::int from public.notification_deliveries where application_id = 'e5100000-0000-0000-0000-000000000002' and event = 'handoff_submitted'
    and coalesce(state_reason, '') <> 'duplicate_in_submission'), 0, 'SIGNED-PDF-TO-STUDENT each one email carries the signed PDF (sent as application_submitted)');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select ok((select public.portal_application_handoff_diff('e5100000-0000-0000-0000-000000000002')->'changes') @> '[{"field":"mobile","after":"0455555555","by":"student"}]',
  'agent sees the student''s change');
select throws_ok($$select public.portal_application_take_back('e5100000-0000-0000-0000-000000000002')$$, '22023', null, 'no take back after submit');
reset role;

-- 9. Under 18: student signs, waits for the guardian, guardian verifies and signs, then submitted.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000003', pg_temp.hash(pg_temp.tok(6)));
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000003'), true);
select pg_temp.as_user('b5100000-0000-0000-0000-000000000003');
select public.portal_wizard_invite_accept(pg_temp.tok(6));
select public.portal_my_password_created();
select is(public.portal_submit_v2('e5100000-0000-0000-0000-000000000003', pg_temp.dv('e5100000-0000-0000-0000-000000000003'), 'k-minor', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))->>'state',
  'waiting_guardian', 'under 18: waits for the guardian');
select throws_ok($$select public.portal_guardian_request_begin('e5100000-0000-0000-0000-000000000003', 'Pat Parent', 'Mother', 'minor.signs@example.test', '+61400000000', pg_temp.hash(pg_temp.tok(7)))$$,
  '22023', null, 'guardian needs their own email');
select lives_ok($$select public.portal_guardian_request_begin('e5100000-0000-0000-0000-000000000003', 'Pat Parent', 'Mother', 'pat.parent@example.test', '+61400000000', pg_temp.hash(pg_temp.tok(7)))$$,
  'student names the guardian');
reset role;
select is(pg_temp.status('e5100000-0000-0000-0000-000000000003'), 'awaiting_student_signature', 'not submitted without the guardian (still Draft – Awaiting Student Signature)');
select ok(public.portal_guardian_request_delivered((select id from skyline_private.application_guardian_requests where application_id = 'e5100000-0000-0000-0000-000000000003'), true), 'guardian email delivered');
select throws_ok($$select public.portal_guardian_sign(pg_temp.hash(pg_temp.tok(7)), pg_temp.decl(), '1.2.3.4', 'ua')$$, '42501', null, 'guardian must enter the code first');
-- STUDIO-FORMS-REST: the policies of the application's own form version, once the code is confirmed
create temp table rest_pol as select skyline_private.application_form_policies('e5100000-0000-0000-0000-000000000003') p;
create or replace function skyline_private.application_form_policies(p_application uuid) returns jsonb language sql stable as $f$ select jsonb_build_array(jsonb_build_object('name', 'ZZ refund', 'number', '1.0.0.0', 'html', '<p>ZZ ' || p_application || '</p>')) $f$;
select is(public.portal_guardian_open(pg_temp.hash(pg_temp.tok(7))) -> 'policies', '[]'::jsonb, 'guardian: no policies before the code');
select public.portal_guardian_code_issue(pg_temp.hash(pg_temp.tok(7)), '123456');
select is(public.portal_guardian_code_verify(pg_temp.hash(pg_temp.tok(7)), '000000')->>'ok', 'false', 'wrong code refused');
select is(public.portal_guardian_code_verify(pg_temp.hash(pg_temp.tok(7)), '123456')->>'ok', 'true', 'right code verifies');
select is(public.portal_guardian_open(pg_temp.hash(pg_temp.tok(7))) #>> '{policies,0,html}', '<p>ZZ e5100000-0000-0000-0000-000000000003</p>', 'guardian: reads the policies of this application');
select is(jsonb_typeof((select p from rest_pol)), 'array', 'guardian: they come from the application''s own form version');
select lives_ok($$select public.portal_guardian_sign(pg_temp.hash(pg_temp.tok(7)), pg_temp.decl(), '1.2.3.4', 'ua')$$, 'guardian signs');
select is(pg_temp.status('e5100000-0000-0000-0000-000000000003'), 'submitted', 'submitted once both signed');
select is((select count(*)::int from public.enrollment_application_consents where application_id = 'e5100000-0000-0000-0000-000000000003'
  and signer_role = 'guardian' and guardian_email = 'pat.parent@example.test' and ip = '1.2.3.4'), 3, 'guardian consent recorded');
select throws_ok($$select public.portal_guardian_open(pg_temp.hash(pg_temp.tok(7)))$$, '42501', null, 'used guardian link refused');

-- 10. Expired links fail cleanly; resubmission is the student's too.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000005', pg_temp.hash(pg_temp.tok(8)));
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000005'), true);
update skyline_private.student_application_invites set expires_at = now() - interval '1 minute' where id = pg_temp.inv('e5100000-0000-0000-0000-000000000005');
update auth.users set encrypted_password = 'x' where id = 'b5100000-0000-0000-0000-000000000005';
select pg_temp.as_user('b5100000-0000-0000-0000-000000000005');
select throws_ok($$select public.portal_wizard_invite_accept(pg_temp.tok(8))$$, '42501', 'This invitation is invalid, expired, or no longer available', 'expired link refused');
reset role;
update skyline_private.application_guardian_requests set state = 'sent', expires_at = now() - interval '1 minute' where application_id = 'e5100000-0000-0000-0000-000000000003';
update skyline_private.application_handoffs set state = 'waiting_guardian' where application_id = 'e5100000-0000-0000-0000-000000000003';
select throws_ok($$select public.portal_guardian_open(pg_temp.hash(pg_temp.tok(7)))$$, '42501', null, 'expired guardian link refused');
update public.enrollment_applications set status = 'action_required' where id = 'e5100000-0000-0000-0000-000000000002';
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.portal_application_resubmit('e5100000-0000-0000-0000-000000000002', 'fixed', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '42501', null, 'agent resubmit refused');
reset role;

-- 11. Invite by text (20261126130517): settings only when ClickSend is connected, the student's mobile, outcome on the timeline.
reset role;
select is(public.invite_sms_settings(), null, 'no ClickSend connection: no text settings');
select ok((public.invite_sms_target('student', pg_temp.inv('e5100000-0000-0000-0000-000000000002'))->>'mobile') <> '', 'the student mobile is found');
select lives_ok($$select public.invite_sms_record('e5100000-0000-0000-0000-000000000002', 'student', 'sent', '', '+61400000555')$$, 'text outcome recorded');
select ok((select detail->>'endsWith' = '555' and detail::text not like '%61400%' from skyline_private.application_handoff_events where application_id = 'e5100000-0000-0000-0000-000000000002' and event = 'sms_sent' limit 1), 'only the last three digits are kept');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.invite_sms_settings()$$, '42501', null, 'agents cannot read the ClickSend account');
reset role;

-- 12. Two links (20261126150517): the text link proves the mobile; the email is confirmed with a code before signing.
reset role;
insert into auth.users(id, email, email_confirmed_at, encrypted_password) values ('b5100000-0000-0000-0000-000000000007', 'textlink.signs@example.test', now(), 'x');
insert into public.enrollment_students(id, agency_id, full_name, email, status) values
 ('d5100000-0000-0000-0000-000000000007', 'a5100000-0000-0000-0000-000000000001', 'Text Link', 'textlink.signs@example.test', 'Active');
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, student_email, data) values
 ('e5100000-0000-0000-0000-000000000007', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000007', 'draft', 'textlink.signs@example.test', '{"values":{"dob":"1995-01-01","mobile":"0412345678"}}');
select pg_temp.avetmiss_ready('e5100000-0000-0000-0000-000000000007');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-000000000007', pg_temp.hash(pg_temp.tok(11)));
reset role;
select ok(public.invite_set_sms_token(pg_temp.inv('e5100000-0000-0000-0000-000000000007'), pg_temp.hash(pg_temp.tok(12))), 'the text gets its own link');
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-000000000007'), true);
select is(public.portal_wizard_invite_lookup(pg_temp.hash(pg_temp.tok(12)))->>'via', 'sms', 'lookup knows the text link');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000007');
select is(public.portal_wizard_invite_accept(pg_temp.tok(12)), 'e5100000-0000-0000-0000-000000000007'::uuid, 'opened from the text link');
select is(public.contact_pending_mine()->>'kind', 'email', 'the email still has to be confirmed');
select public.portal_my_password_created();
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000007', pg_temp.dv('e5100000-0000-0000-0000-000000000007'), 'k-text', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '42501', 'Confirm your email with the code we send you before signing', 'no signature before the email code');
reset role;
select public.contact_code_issue('b5100000-0000-0000-0000-000000000007', '654321');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000007');
select is(public.contact_code_verify('111111', 'e5100000-0000-0000-0000-000000000007')->>'ok', 'false', 'wrong email code refused');
select is(public.contact_code_verify('654321', 'e5100000-0000-0000-0000-000000000007')->>'ok', 'true', 'email confirmed with the code');
select lives_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-000000000007', pg_temp.dv('e5100000-0000-0000-0000-000000000007'), 'k-text', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  'then the student signs and submits');
reset role;
select ok(pg_temp.events('e5100000-0000-0000-0000-000000000007') like '%mobile_confirmed%email_confirmed%', 'both confirmations on the timeline');

-- 13. CONTACT-VERIFY everyone: employee / CMS / signing links use the same method (generic link aliases, proofs and codes).
select ok(public.link_alias_add('staff', 'f5100000-0000-0000-0000-000000000001', pg_temp.hash(pg_temp.tok(21)), pg_temp.hash(pg_temp.tok(22)),
  'Staff.Person@example.test', '+61412345678', now() + interval '7 days'), 'an employee link gets a text alias');
select is(public.link_opened(pg_temp.hash(pg_temp.tok(22)))->>'via', 'sms', 'the text alias is recognised');
select is(public.link_opened(pg_temp.hash(pg_temp.tok(22)))->>'base', pg_temp.hash(pg_temp.tok(21)), 'the text alias opens the emailed link''s record');
select ok(public.link_email_pending('staff', 'f5100000-0000-0000-0000-000000000001'), 'opened from the text: the email waits for a code');
select is(public.link_code_issue('staff', 'f5100000-0000-0000-0000-000000000001', '246810')->>'to', 'staff.person@example.test', 'the code goes to the email');
select throws_ok($$select public.link_code_issue('staff', 'f5100000-0000-0000-0000-000000000001', '135791')$$, '22023',
  'A code was just sent. Wait a minute before asking for another', 'one code a minute');
select is(public.link_code_verify('staff', 'f5100000-0000-0000-0000-000000000001', '000000')->>'ok', 'false', 'a wrong code is refused');
select is(public.link_code_verify('staff', 'f5100000-0000-0000-0000-000000000001', '246810')->>'ok', 'true', 'the right code confirms the email');
select ok(not public.link_email_pending('staff', 'f5100000-0000-0000-0000-000000000001'), 'nothing left to confirm');
select public.link_alias_add('cms', 'f5100000-0000-0000-0000-000000000002', null, pg_temp.hash(pg_temp.tok(23)), 'cms.person@example.test', '+61412345679', now() + interval '7 days');
select public.link_opened(pg_temp.hash(pg_temp.tok(23)));
select ok(public.link_alias_use(pg_temp.hash(pg_temp.tok(23))) and public.link_alias_use(pg_temp.hash(pg_temp.tok(23))) is null, 'a CMS text link is used once');

-- 14. STUDENT-WITHDRAW: the student withdraws their own submitted application (with a reason); nobody else does it this way.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.portal_student_withdraw('e5100000-0000-0000-0000-000000000007', 'Changed my mind')$$, '42501',
  'Only the student can withdraw their own application', 'the agent cannot withdraw as the student');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000007');
select throws_ok($$select public.portal_student_withdraw('e5100000-0000-0000-0000-000000000007', 'no')$$, '22023',
  'Tell us briefly why you are withdrawing (at least 5 characters)', 'a reason is needed');
select is(public.portal_student_withdraw('e5100000-0000-0000-0000-000000000007', 'Studying elsewhere')->>'status', 'withdrawn', 'the student withdraws');
reset role;
select is((select status from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000007'), 'withdrawn', 'the application is withdrawn');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000007');
select throws_ok($$select public.portal_student_withdraw('e5100000-0000-0000-0000-000000000007', 'Studying elsewhere')$$, '22023', null, 'not twice');
reset role;
-- WITHDRAW-BEFORE-ACCEPT (owner 2026-12-18): once the offer is accepted nobody withdraws (the student, the agency, staff); before that the
-- agency or the student may, SLIT staff may not (phase4 suite).
set local session_replication_role = replica; update public.enrollment_applications set status = 'offer_accepted' where id = 'e5100000-0000-0000-0000-000000000007'; set local session_replication_role = origin;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000007');
select throws_ok($$select public.portal_student_withdraw('e5100000-0000-0000-0000-000000000007', 'Studying elsewhere')$$, '22023', null, 'WITHDRAW-BEFORE-ACCEPT the student cannot withdraw once the offer is accepted');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', 'b5100000-0000-0000-0000-000000000001', 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', 'b5100000-0000-0000-0000-000000000001', true);
select throws_ok($$update public.enrollment_applications set status = 'withdrawn' where id = 'e5100000-0000-0000-0000-000000000007'$$, '23514', null, 'WITHDRAW-BEFORE-ACCEPT the database refuses a withdrawal after acceptance, even for the agency');
set local session_replication_role = replica; update public.enrollment_applications set status = 'offer_issued' where id = 'e5100000-0000-0000-0000-000000000007'; set local session_replication_role = origin;
select lives_ok($$update public.enrollment_applications set status = 'withdrawn' where id = 'e5100000-0000-0000-0000-000000000007'$$, 'WITHDRAW-BEFORE-ACCEPT the agency may withdraw before the offer is accepted');
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- SUBMITTED-NEEDS-SIGNATURE (20261127180517): only a student-signed application becomes Submitted, whoever asks.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
-- STATUS-OVERRIDES (20261128012517): Under review is legacy and no longer a target.
select throws_ok($$select public.portal_set_application_status('e5100000-0000-0000-0000-000000000002', 'under_review', 'Checking')$$, null, null, 'staff can no longer move the signed application to Under review (legacy)');
select ok((select status from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002') <> 'under_review', 'the refused move changes nothing (the application never reaches Under review)');
select lives_ok($$select public.portal_set_application_status('e5100000-0000-0000-0000-000000000002', 'action_required', 'Please fix the passport')$$, 'staff send it back for a correction');
select throws_ok($$select public.portal_set_application_status('e5100000-0000-0000-0000-000000000002', 'submitted', 'Set by staff')$$, '42501',
  'Only the student can submit this application, by signing it (under 18: with their parent or guardian). Send it to the student to sign.', 'a SLIT admin cannot Set to Submitted after a correction: the student signs again');
reset role;
-- fixture only: a never-signed application moved on (withdrawn) without the guards
set local session_replication_role = replica; update public.enrollment_applications set status = 'withdrawn' where id = 'e5100000-0000-0000-0000-000000000005'; set local session_replication_role = origin;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.portal_set_application_status('e5100000-0000-0000-0000-000000000005', 'submitted', 'Set by staff')$$, '42501', null, 'an application the student never signed cannot be Set to Submitted');
reset role;
insert into public.enrollment_applications(id, agency_id, status, data) values ('e5100000-0000-0000-0000-0000000000a9', 'a5100000-0000-0000-0000-000000000001', 'draft', '{}');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.portal_set_application_status('e5100000-0000-0000-0000-0000000000a9', 'awaiting_student_signature', 'by hand')$$, '22023', null, 'AWAITING-STUDENT-SIGNATURE-STATUS staff cannot set it by hand');
reset role;
select throws_ok($$update public.enrollment_applications set status = 'submitted' where id = 'e5100000-0000-0000-0000-0000000000a9'$$, '42501', null, 'no writer (not even the database owner) makes an unsigned draft Submitted');

-- SIGNED-APPLICATION (20261128015517): once signed nobody changes the application (SLIT admins included); the student record still changes.
reset role;
set local session_replication_role = replica; update public.enrollment_applications set status = 'submitted' where id = 'e5100000-0000-0000-0000-000000000002'; set local session_replication_role = origin;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"mobile":"0411000000"}}')$$, '42501', null, 'the agent cannot change a Submitted application');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.portal_save_draft_v2('e5100000-0000-0000-0000-000000000002', pg_temp.dv('e5100000-0000-0000-0000-000000000002'), '{"values":{"mobile":"0499999999"}}')$$, '42501',
  'This application is signed, so it cannot be changed. To correct it, send it back with Action required: the student corrects it and signs again.', 'a SLIT admin cannot change a signed application either');
reset role;
select throws_ok($$update public.enrollment_applications set data = jsonb_set(data, '{values,preferred_intake}', '"Jan 2030"') where id = 'e5100000-0000-0000-0000-000000000002'$$, '42501', null,
  'no writer (not even the database owner) changes a signed application''s answers');
-- Personal answers live on the student record (STUDENT-DETAILS-ON-STUDENT): a write of one goes there, the student's data, and is allowed.
update public.enrollment_applications set data = jsonb_set(data, '{values,mobile}', '"0400000001"') where id = 'e5100000-0000-0000-0000-000000000002';
select is((select s.details->>'mobile' || '|' || coalesce(a.data->'values'->>'mobile', '-') from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id
  where a.id = 'e5100000-0000-0000-0000-000000000002'), '0400000001|-', 'a personal detail is the student''s data: it changes on the student record, not on the signed application');
select lives_ok($$update public.enrollment_students set details = coalesce(details, '{}') || '{"mobile_note": "changed after signing"}' where id = (select student_id from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002')$$,
  'the student record still changes');
select lives_ok($$update public.enrollment_applications set status = 'under_review' where id = 'e5100000-0000-0000-0000-000000000002'$$, 'status moves still work');
-- What the Review & signature card shows: the stored declaration wording, no signing certificate details.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select ok(jsonb_typeof(public.application_signed_copy('e5100000-0000-0000-0000-000000000002')->'declarations') = 'array', 'SLIT admins read the signed copy');
select ok(not ((public.application_signed_copy('e5100000-0000-0000-0000-000000000002') - 'submission')::text ~ '"(ip|userAgent|user_agent|hash|textHash|text_hash)":')
  and not coalesce(public.application_signed_copy('e5100000-0000-0000-0000-000000000002') -> 'submission' -> 'snapshot' -> 'submission' ?| array['actor', 'consentIds', 'ip', 'userAgent'], false),
  'no IP, user agent or hash in the signed copy');
select ok(coalesce((select bool_and(d->>'body' is not null and length(d->>'body') > 20) from jsonb_array_elements(public.application_signed_copy('e5100000-0000-0000-0000-000000000002')->'declarations') d), false),
  'each declaration comes with the wording the student agreed to');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select ok(jsonb_typeof(public.application_signed_copy('e5100000-0000-0000-0000-000000000002')->'declarations') = 'array', 'the agent reads it too');
reset role;
-- STUDENT-AGENT-CHANGE (20261127190517): the student picks another active agent of their own agency
insert into public.agents(id, business_id, full_name, email, status) values
  ('a6100000-0000-0000-0000-000000000001', 'a5100000-0000-0000-0000-000000000001', 'First Agent', 'first.agent@blackhole.postmarkapp.com', 'Active'),
  ('a6100000-0000-0000-0000-000000000002', 'a5100000-0000-0000-0000-000000000001', 'Second Agent', 'second.agent@blackhole.postmarkapp.com', 'Active');
update public.enrollment_students set agent_id = 'a6100000-0000-0000-0000-000000000001' where id = (select student_id from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select lives_ok($$select public.portal_student_change_agent('a6100000-0000-0000-0000-000000000002')$$, 'the student changes to another agent of their agency');
reset role;
select is((select agent_id from public.enrollment_students where id = (select student_id from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002')), 'a6100000-0000-0000-0000-000000000002'::uuid, 'the student record names the new agent');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select throws_ok($$select public.portal_student_change_agent(gen_random_uuid())$$, '22023', null, 'an agent outside the agency is refused');
reset role;

-- SIGNED-APPLICATION (20261128015517): the student gets the submission confirmation too; the email worker stores the signed copy once
-- (lease-checked, PDFs only); the student, the agent and staff open it; the worker reads what was signed with no certificate details.
reset role;
select ok(exists (select 1 from public.notification_deliveries d join public.enrollment_applications a on a.id = d.application_id
  where d.application_id = 'e5100000-0000-0000-0000-000000000002' and d.event = 'application_submitted' and lower(d.recipient_email) = lower(a.student_email)),
  'the student gets the submission confirmation');
update public.notification_deliveries set state = 'sending', lease_token = 'f5100000-0000-0000-0000-0000000000aa', lease_expires_at = now() + interval '5 minutes'
 where id = (select d.id from public.notification_deliveries d join public.enrollment_applications a on a.id = d.application_id
   where d.application_id = 'e5100000-0000-0000-0000-000000000002' and d.event = 'application_submitted' and lower(d.recipient_email) = lower(a.student_email) limit 1);
select is((public.notification_delivery_submission((select id from public.notification_deliveries where lease_token = 'f5100000-0000-0000-0000-0000000000aa'), 'f5100000-0000-0000-0000-0000000000aa')->>'storeCopy'), 'true',
  'the first send is told to store the portal copy');
select ok(jsonb_array_length(public.notification_delivery_submission((select id from public.notification_deliveries where lease_token = 'f5100000-0000-0000-0000-0000000000aa'), 'f5100000-0000-0000-0000-0000000000aa')->'signed'->'declarations') >= 1
  and not ((public.notification_delivery_submission((select id from public.notification_deliveries where lease_token = 'f5100000-0000-0000-0000-0000000000aa'), 'f5100000-0000-0000-0000-0000000000aa')->'signed')::text ~ '"(ip|userAgent|user_agent|hash|text_hash)":'),
  'the worker gets what was signed, with no signing certificate details');
select throws_ok($$select public.notification_store_signed_copy((select id from public.notification_deliveries where lease_token = 'f5100000-0000-0000-0000-0000000000aa'), 'f5100000-0000-0000-0000-0000000000aa', encode(convert_to(repeat('not a pdf ', 20), 'UTF8'), 'base64'))$$,
  '22023', null, 'only a PDF is stored');
select ok(public.notification_store_signed_copy((select id from public.notification_deliveries where lease_token = 'f5100000-0000-0000-0000-0000000000aa'), 'f5100000-0000-0000-0000-0000000000aa', encode(convert_to('%PDF-1.4' || repeat(' signed', 30), 'UTF8'), 'base64')), 'the worker stores the signed copy');
select ok(not public.notification_store_signed_copy((select id from public.notification_deliveries where lease_token = 'f5100000-0000-0000-0000-0000000000aa'), gen_random_uuid(), encode(convert_to('%PDF-1.4' || repeat(' other', 30), 'UTF8'), 'base64')), 'not without the delivery''s lease');
select is((select count(*)::int from public.application_signed_copies where application_id = 'e5100000-0000-0000-0000-000000000002'), 1, 'one copy per submission');
select is((public.notification_delivery_submission((select id from public.notification_deliveries where lease_token = 'f5100000-0000-0000-0000-0000000000aa'), 'f5100000-0000-0000-0000-0000000000aa')->>'storeCopy'), 'false', 'later sends do not store it again');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is(left(convert_from(decode(public.application_signed_copy_file('e5100000-0000-0000-0000-000000000002')->>'content', 'base64'), 'UTF8'), 5), '%PDF-', 'the agent opens the stored signed copy');
select ok(public.application_signed_copy('e5100000-0000-0000-0000-000000000002')->'storedCopy' is not null, 'the card knows it is kept in the portal');
reset role;
-- APPLICATION-FORM-TEMPLATES (20261128016517): the default Application form is recorded for each submission; one default; staff choose it.
reset role;
select ok(exists (select 1 from hr.sign_templates where category = 'application_form' and is_default and deleted_at is null), 'a default Application form exists');
select ok(exists (select 1 from public.application_form_used u where u.application_id = 'e5100000-0000-0000-0000-000000000002' and u.body_html like '%{{application.answers}}%'),
  'each submission keeps a copy of the form it prints from');
select throws_ok($$insert into hr.sign_templates(name, title, body_html, kind, audience, category, created_by, is_default, roles) values ('Second default', 'X', '<p>x</p>', 'text', 'student', 'application_form', gen_random_uuid(), true, '[]')$$,
  '23505', null, 'only one Application form is the default');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.application_form_template_set_default((select id from hr.sign_templates where category = 'application_form' and is_default limit 1))$$, null, null, 'an agent cannot choose the default form');
select ok(public.application_signed_copy('e5100000-0000-0000-0000-000000000002')->'formTemplate'->>'name' is not null, 'the signed copy names the form it prints from');
reset role;
-- LETTERHEAD-DESIGNER (20261128019517): only administrators apply a letterhead; it goes where they choose, as new template versions.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.letterhead_apply('{"name":"X","style":"modern","html":{"app_header":"<p>H</p>","app_footer":"<p>F</p>"}}', array['application_form'])$$, null, null, 'an agent cannot apply a letterhead');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.letterhead_apply('{"name":"X","style":"modern","html":{"app_header":"<p>H</p><script>x</script>","app_footer":"<p>F</p>"}}', array['application_form'])$$, null, null, 'unsafe HTML is refused');
select throws_ok($$select public.letterhead_apply('{"name":"X","style":"modern","html":{}}', array['application_form'])$$, '22023', null, 'a target without its letterhead is refused');
select lives_ok($$select public.letterhead_apply('{"name":"Modern test","style":"modern","designer":"built-in","spec":{},"html":{
  "app_header":"<p>APP HEADER</p>","app_header_later":"<p>APP LATER</p>","app_footer":"<p>APP FOOTER RTO CRICOS</p>",
  "loo_header":"<p>LOO HEADER</p>","loo_header_later":"<p>LOO LATER</p>","loo_footer":"<p>{{document.title}} | {{document.version}} | LOO FOOTER</p>",
  "preset_header":"<p>PRESET HEADER</p>","preset_footer":"<p>PRESET FOOTER</p>","workbook_header":"<p>WORKBOOK</p>"}}',
  array['application_form','letter_of_offer','document_templates','workbooks'])$$, 'an administrator applies a letterhead everywhere');
reset role;
select is((select header_html || '|' || header_later_html || '|' || footer_html from hr.sign_templates where category = 'application_form' and is_default and deleted_at is null),
  '<p>APP HEADER</p>|<p>APP LATER</p>|<p>APP FOOTER RTO CRICOS</p>', 'the default Application form has the letterhead (header, later-page header, footer)');
select ok((select count(*) from hr.sign_template_versions v join hr.sign_templates t on t.id = v.template_id where t.category = 'application_form' and t.is_default and v.snapshot->>'header_html' = '<p>APP HEADER</p>') = 1,
  'as a new version (earlier ones kept)');
select is((select html from hr.sign_template_parts where kind = 'header' and name = 'SLIT house letterhead' and deleted_at is null), '<p>PRESET HEADER</p>', 'the document template presets have it');
select is(public.letter_standard_header(), '<p>LOO HEADER</p>', 'a new Letter of Offer starts with it');
select is(public.letter_standard_footer('MY TITLE', 'Version 9'), '<p>MY TITLE | Version 9 | LOO FOOTER</p>', 'with the letter''s own title and version in the footer');
select is((select count(*)::int from public.brand_letterheads where active), 1, 'one active letterhead');
insert into public.enrollment_application_versions(application_id, version, snapshot) values ('e5100000-0000-0000-0000-000000000002', 98, '{}');
select is((select header_later_html from public.application_form_used where application_id = 'e5100000-0000-0000-0000-000000000002' and version = 98), '<p>APP LATER</p>',
  'a new submission keeps the later-page header with the form');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is(public.brand_letterhead_active()->>'workbookHeader', '<p>WORKBOOK</p>', 'workbook added pages get the strip when workbooks were chosen');
reset role;
-- LETTERHEAD-ON-DOCUMENTS (20261128020517): "Put on letterhead" on any written template; it follows the chosen letterhead.
insert into hr.sign_templates(id, name, title, kind, audience, category, body_html, header_html, footer_html, created_by)
  values ('f5100000-0000-0000-0000-0000000000aa', 'ZZ consent', 'ZZ consent', 'text', 'any', 'consent_form', '<p>Body</p>', '<p>OWN HEADER</p>', '<p>OWN FOOTER</p>', 'b5100000-0000-0000-0000-000000000004');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.sign_template_use_letterhead('f5100000-0000-0000-0000-0000000000aa', true)$$, null, null, 'an agent cannot put a template on the letterhead');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$select public.sign_template_use_letterhead('f5100000-0000-0000-0000-0000000000aa', true)$$, 'an administrator ticks Put on letterhead');
reset role;
select is((select header_html || '|' || footer_html || '|' || version from hr.sign_templates where id = 'f5100000-0000-0000-0000-0000000000aa'), '<p>PRESET HEADER</p>|<p>PRESET FOOTER</p>|2',
  'the template takes the letterhead, as a new version');
update hr.sign_templates set header_html = '<p>TYPED OVER</p>' where id = 'f5100000-0000-0000-0000-0000000000aa';
select is((select header_html from hr.sign_templates where id = 'f5100000-0000-0000-0000-0000000000aa'), '<p>PRESET HEADER</p>', 'while ticked, a save keeps the letterhead');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.letterhead_apply('{"name":"X","style":"modern","html":{"app_header":"<p>H</p>","app_footer":"<p>F</p>"}}', array['application_form'])$$, '22023', null, 'a design without the document letterhead is refused');
select lives_ok($$select public.letterhead_apply('{"name":"Classic two","style":"classic","designer":"ai","spec":{},"html":{"preset_header":"<p>NEW HEADER</p>","preset_header_later":"<p>NEW LATER</p>","preset_footer":"<p>NEW FOOTER</p>"}}', array['workbooks'])$$,
  'another letterhead is applied');
reset role;
select is((select header_html || '|' || header_later_html || '|' || footer_html || '|' || version from hr.sign_templates where id = 'f5100000-0000-0000-0000-0000000000aa'), '<p>NEW HEADER</p>|<p>NEW LATER</p>|<p>NEW FOOTER</p>|3',
  'the ticked template follows the new letterhead as a new version');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$select public.sign_template_use_letterhead('f5100000-0000-0000-0000-0000000000aa', false)$$, 'unticking');
reset role;
update hr.sign_templates set header_html = '<p>MY OWN AGAIN</p>' where id = 'f5100000-0000-0000-0000-0000000000aa';
select is((select header_html from hr.sign_templates where id = 'f5100000-0000-0000-0000-0000000000aa'), '<p>MY OWN AGAIN</p>', 'unticked, the header is the template''s own again');
-- STUDENT-PHONE-OPTIONAL (20261128021517): adding a student needs no mobile (APPLICATION-PHONE-REQUIRED below: the submission needs a mobile or phone).
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$select public.portal_student_save(null, 'a6100000-0000-0000-0000-000000000001', 'ZZ No Phone', 'zz.nophone.one@example.test', '')$$, 'a student is added without a mobile');
select lives_ok($$select public.portal_student_save(null, 'a6100000-0000-0000-0000-000000000001', 'ZZ No Phone Two', 'zz.nophone.two@example.test', null)$$, 'a second one too (no duplicate on an empty mobile)');
select throws_ok($$select public.portal_student_save(null, 'a6100000-0000-0000-0000-000000000001', 'ZZ No Email', '', '')$$, '22023', 'Enter the student''s email', 'the email is still required');
reset role;
select is((select count(*)::int from public.enrollment_students where email like 'zz.nophone.%' and phone is null and not (details ? 'mobile')), 2, 'stored with no mobile');
-- DIRECT-STUDENT-ADD (20261210060000): an Admin adds a direct student (no agent) to SLIT's direct-students business and starts the application.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$select public.portal_student_save(null, null, 'ZZ Direct', 'zz.direct.one@example.test', '', null, '', '', 'ZZ', 'Direct')$$, 'DIRECT an Admin adds a student with no agent');
select lives_ok($$select public.portal_create_student_application('zz-direct-key-1', (select id from public.enrollment_students where email = 'zz.direct.one@example.test'))$$,
  'DIRECT and starts their application (no agent)');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000006');
select throws_ok($$select public.portal_student_save(null, null, 'ZZ Direct Two', 'zz.direct.two@example.test', '')$$, '42501', 'Choose the agent who looks after the student',
  'DIRECT an agency admin still chooses an agent');
reset role;
select is((select (a.is_direct)::text || '|' || (s.agent_id is null)::text || '|' || (e.assigned_agent_id is null)::text || '|' || (e.agency_id = a.id)::text
  from public.enrollment_students s join public.agencies a on a.id = s.agency_id join public.enrollment_applications e on e.student_id = s.id where s.email = 'zz.direct.one@example.test'),
  'true|true|true|true', 'DIRECT the student and the application belong to the direct-students business, with no agent');
select ok((select prosrc like '%application_mobile_required'', false)%' from pg_proc where proname = 'wizard_application_progress'), 'progress: the mobile counts only when the rule is published as required');
-- APPLICATION-PHONE-REQUIRED (owner 2026-12-10): no Send to student and no signed submit / resubmit without a mobile or phone number for
-- the student (mobile first: answer / student "mobile", then "phone", then the student record's phone column).
insert into auth.users(id, email, email_confirmed_at, encrypted_password) values ('b5100000-0000-0000-0000-0000000000f1', 'phone.signs@example.test', now(), 'x');
insert into public.enrollment_students(id, agency_id, full_name, email, status) values
 ('d5100000-0000-0000-0000-0000000000f1', 'a5100000-0000-0000-0000-000000000001', 'Phone Signs', 'phone.signs@example.test', 'Active');
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, student_email, data) values
 ('e5100000-0000-0000-0000-0000000000f1', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-0000000000f1', 'draft', 'phone.signs@example.test', '{"values":{"first_name":"Phone","last_name":"Signs","dob":"1996-03-03"}}');
select pg_temp.avetmiss_ready('e5100000-0000-0000-0000-0000000000f1');
select is(public.application_phone('e5100000-0000-0000-0000-0000000000f1'), null, 'PHONE-REQUIRED no number: application_phone is null');
select ok((select position('public.application_phone(a.id) is null' in def) > 0 from pg_temp.orig_validate), 'PHONE-REQUIRED the Submit check (portal_validate_submission) refuses an application without a number');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-0000000000f1', pg_temp.hash(pg_temp.tok(41)))$$, '22023',
  'Add the student''s mobile (or phone) number on Personal details before sending the application to the student', 'PHONE-REQUIRED Send to student refused without a number');
reset role;
update public.enrollment_students set details = details || '{"mobile":"+61412000041"}' where id = 'd5100000-0000-0000-0000-0000000000f1';
select is(public.application_phone('e5100000-0000-0000-0000-0000000000f1'), '+61412000041', 'PHONE-REQUIRED a mobile is found');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-0000000000f1', pg_temp.hash(pg_temp.tok(41)))$$, 'PHONE-REQUIRED Send to student with a mobile');
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-0000000000f1'), true);
-- The number removed while the student has it: a resend still goes (the student adds it), signing does not.
update public.enrollment_students set details = details - 'mobile' where id = 'd5100000-0000-0000-0000-0000000000f1';
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_wizard_invite_begin('e5100000-0000-0000-0000-0000000000f1', pg_temp.hash(pg_temp.tok(42)))$$, 'PHONE-REQUIRED a resend while the student has it is not stopped');
reset role;
select public.portal_wizard_invite_delivered(pg_temp.inv('e5100000-0000-0000-0000-0000000000f1'), true);
select pg_temp.as_user('b5100000-0000-0000-0000-0000000000f1');
select is(public.portal_wizard_invite_accept(pg_temp.tok(42)), 'e5100000-0000-0000-0000-0000000000f1'::uuid, 'PHONE-REQUIRED student opens it');
select public.portal_my_password_created();
select throws_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-0000000000f1', pg_temp.dv('e5100000-0000-0000-0000-0000000000f1'), 'k-phone0', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  '22023', 'Add your mobile (or phone) number on Personal details before signing: mobile', 'PHONE-REQUIRED submit without a number refused');
reset role;
select is(pg_temp.status('e5100000-0000-0000-0000-0000000000f1'), 'awaiting_student_signature', 'PHONE-REQUIRED still a draft (with the student)');
-- Phone only: a landline on the student record (no mobile anywhere).
update public.enrollment_students set phone = '+61391251661' where id = 'd5100000-0000-0000-0000-0000000000f1';
select is(public.application_phone('e5100000-0000-0000-0000-0000000000f1'), '+61391251661', 'PHONE-REQUIRED a phone (no mobile) is found');
select is((select (v->'values'->'student.mobile'->>'raw') from (select public.application_letter_values('e5100000-0000-0000-0000-0000000000f1') v) x), '+61391251661',
  'PHONE-REQUIRED offer letter {{student.mobile}} falls back to the phone');
select pg_temp.as_user('b5100000-0000-0000-0000-0000000000f1');
select lives_ok($$select public.portal_submit_v2('e5100000-0000-0000-0000-0000000000f1', pg_temp.dv('e5100000-0000-0000-0000-0000000000f1'), 'k-phone1', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$,
  'PHONE-REQUIRED submit with a phone only');
reset role;
select is(pg_temp.status('e5100000-0000-0000-0000-0000000000f1'), 'submitted', 'PHONE-REQUIRED submitted with a phone only');
select is(public.application_phone('e5100000-0000-0000-0000-000000000002'), '0400000001', 'PHONE-REQUIRED the adult (section 8) submitted with a mobile');
-- USI-ADMIN-ONLY (owner 2026-12-01): manual Verify / Locate / Create for an Admin or RTO Manager only. Switch view: USI-SWITCH-VIEW (owner
-- 2026-12-11, "don't use separate logic", 20261211190000) replaced its Switch view block: it works as for the person viewed, and every
-- call and change keeps the admin's name. The bulk check stays outside Switch view.
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.usi_access('e5100000-0000-0000-0000-000000000002', 'verify')$$, '42501', null, 'USI an agent cannot verify a signed application (USI-WIZARD-LOCATE: only one they can edit)');
select ok(not coalesce((public.usi_state('e5100000-0000-0000-0000-000000000002')->>'canVerify')::boolean, false), 'USI the agent''s panel on a signed application has no Verify');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select ok(public.usi_staff_can_use(), 'USI an Admin outside Switch view may use the USI service');
select ok(exists (select 1 from public.usi_bulk_candidates(25) c where c.application_id = 'e5100000-0000-0000-0000-000000000002' and c.usi = 'BNGH7C75FN'), 'USI bulk verify lists the submitted application with an unverified USI');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select * from public.usi_bulk_candidates(25)$$, '42501', null, 'USI an agent cannot list or bulk verify');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
reset role;
insert into public.admin_view_events(admin_auth_user, admin_name, kind, target_auth_user, target_name, target_type) values ('b5100000-0000-0000-0000-000000000006', 'Other Admin', 'staff', 'b5100000-0000-0000-0000-000000000004', 'Staff Signs', 'staff');
insert into auth.sessions(id, user_id, created_at, updated_at) values ('5e510000-0000-4000-8000-000000000001', 'b5100000-0000-0000-0000-000000000004', now(), now());
select set_config('request.jwt.claim.sub', 'b5100000-0000-0000-0000-000000000004', true), set_config('request.jwt.claims', '{"sub": "b5100000-0000-0000-0000-000000000004", "role": "authenticated", "session_id": "5e510000-0000-4000-8000-000000000001"}', true), set_config('role', 'authenticated', true);
select is(pg_temp.undone($$select public.usi_access('e5100000-0000-0000-0000-000000000002', 'verify')$$, $$select actor_name from public.usi_calls where application_id = 'e5100000-0000-0000-0000-000000000002' order by id desc limit 1$$),
 'allowed: Staff Signs (Switch view by Other Admin)', 'USI-SWITCH-VIEW a check in Switch view works as for the person viewed and keeps the admin''s name');
select ok(not public.usi_staff_can_use(), 'USI-SWITCH-VIEW the bulk check is not offered in Switch view');
select throws_ok($$select * from public.usi_bulk_candidates(25)$$, '42501', 'Only an Admin or an RTO Manager can check USIs (never in Switch view).', 'USI-SWITCH-VIEW the bulk check is refused in Switch view');
reset role;
-- USI-WIZARD-LOCATE (owner 2026-12-08): the student and the agent Locate / Verify their own application from the wizard; Create stays staff;
-- a found USI waits for "Yes, use this USI" (masked for the agent) and is used only with the student's permission.
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000c1', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000002', 'draft', true, '{"values":{"first_name":"Adult","last_name":"Signs","dob":"1999-04-02","place_of_birth":"Pune"}}');
create temp table usi_t(k text primary key, v bigint);
grant all on usi_t to authenticated;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is(public.usi_access('e5100000-0000-0000-0000-0000000000c1', 'verify')->>'role', 'agent', 'USI-WIZARD-LOCATE an agent verifies their own draft');
select throws_ok($$select public.usi_access('e5100000-0000-0000-0000-0000000000c1', 'locate')$$, 'US403', null, 'USI-WIZARD-LOCATE no search before the student''s permission');
select throws_ok($$select public.usi_access('e5100000-0000-0000-0000-0000000000c1', 'create')$$, '42501', 'Only SLIT staff can create a USI', 'USI-WIZARD-LOCATE Create stays SLIT staff only');
select ok((public.usi_consent_set('e5100000-0000-0000-0000-0000000000c1', true)->>'canLocate')::boolean, 'USI-WIZARD-LOCATE with the permission ticked the agent may search');
insert into usi_t values ('agent_locate', (public.usi_access('e5100000-0000-0000-0000-0000000000c1', 'locate')->>'callId')::bigint);
reset role;
select is(public.usi_record((select v from usi_t where k = 'agent_locate'), '{"outcome":"exact","usi":"BP6LKB3C7X","environment":"test","locateResult":"Exact"}')->>'pending', 'true', 'USI-WIZARD-LOCATE a USI found for the agent waits for Yes');
select is((select coalesce(usi, '-') || '/' || coalesce(located_usi, '-') from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c1'), '-/BP6LKB3C7X', 'USI-WIZARD-LOCATE not on the application until confirmed');
select ok((select coalesce(details->>'usi_number', '') <> 'BP6LKB3C7X' from public.enrollment_students where id = 'd5100000-0000-0000-0000-000000000002'), 'USI-WIZARD-LOCATE nor in the student''s details');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is(public.usi_state('e5100000-0000-0000-0000-0000000000c1')->>'locatedUsi', repeat(chr(8226), 6) || '3C7X', 'USI-WIZARD-LOCATE the agent sees the found USI masked');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select is(public.usi_state('e5100000-0000-0000-0000-0000000000c1')->>'locatedUsi', 'BP6LKB3C7X', 'USI-WIZARD-LOCATE the student sees it in full');
select lives_ok($$select public.usi_consent_set('e5100000-0000-0000-0000-0000000000c1', false)$$, 'USI-WIZARD-LOCATE the student withdraws the permission');
-- USI-CONSENT-DEFAULT (owner 2026-12-08): unticking stops any search, so the found USI waiting for Yes is dropped too.
select is(public.usi_state('e5100000-0000-0000-0000-0000000000c1')->>'locatedUsi', null, 'USI-CONSENT-DEFAULT unticking drops the found USI waiting for Yes');
select throws_ok($$select public.usi_locate_confirm('e5100000-0000-0000-0000-0000000000c1', true)$$, '22023', 'There is no found USI waiting. Search again.', 'USI-CONSENT-DEFAULT Yes then has nothing to use');
select lives_ok($$select public.usi_consent_set('e5100000-0000-0000-0000-0000000000c1', true)$$, 'USI-WIZARD-LOCATE the permission is given again');
reset role;
-- fixture: found again by a new search (Locate is limited to 3 per application and day; this suite's other searches use them)
update public.application_usi set located_usi = 'BP6LKB3C7X' where application_id = 'e5100000-0000-0000-0000-0000000000c1';
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select is(public.usi_locate_confirm('e5100000-0000-0000-0000-0000000000c1', true)->>'usi', 'BP6LKB3C7X', 'USI-WIZARD-LOCATE Yes returns the USI for the field');
select throws_ok($$select public.usi_locate_confirm('e5100000-0000-0000-0000-0000000000c1', true)$$, '22023', null, 'USI-WIZARD-LOCATE nothing is waiting after Yes');
insert into usi_t values ('student_locate', (public.usi_access('e5100000-0000-0000-0000-0000000000c1', 'locate')->>'callId')::bigint);
reset role;
select is((select coalesce(usi, '-') || '/' || coalesce(located_usi, '-') from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c1'), 'BP6LKB3C7X/-', 'USI-WIZARD-LOCATE after Yes it is the application''s USI');
select is(public.usi_record((select v from usi_t where k = 'student_locate'), '{"outcome":"exact","usi":"BNGH7C75FN","environment":"test","locateResult":"Exact"}')->>'pending', 'true', 'USI-WIZARD-LOCATE a USI found for the student waits too');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select ok(public.usi_locate_confirm('e5100000-0000-0000-0000-0000000000c1', false)->>'usi' is null, 'USI-WIZARD-LOCATE No discards it');
reset role;
select is((select coalesce(usi, '-') || '/' || coalesce(located_usi, '-') from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c1'), 'BP6LKB3C7X/-', 'USI-WIZARD-LOCATE No leaves the USI as it was');
select is((select count(*)::int from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000c1' and action in ('usi_locate_confirmed', 'usi_locate_declined')), 2, 'USI-WIZARD-LOCATE Yes and No are in the audit log');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
insert into usi_t values ('staff_locate', (public.usi_access('e5100000-0000-0000-0000-0000000000c1', 'locate')->>'callId')::bigint);
reset role;
select is(public.usi_record((select v from usi_t where k = 'staff_locate'), '{"outcome":"exact","usi":"QFJEGFSBC4","environment":"test","locateResult":"Exact","pending":true}')->>'pending', 'true', 'USI-WIZARD-LOCATE staff searching from the wizard also get Is this yours?');
select is((select located_usi from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c1'), 'QFJEGFSBC4', 'USI-WIZARD-LOCATE staff see it in full');
select set_config('request.jwt.claim.sub', 'b5100000-0000-0000-0000-000000000004', true), set_config('request.jwt.claims', '{"sub": "b5100000-0000-0000-0000-000000000004", "role": "authenticated", "session_id": "5e510000-0000-4000-8000-000000000001"}', true), set_config('role', 'authenticated', true);
select is(pg_temp.undone($$select public.usi_locate_confirm('e5100000-0000-0000-0000-0000000000c1', true)$$, $$select u.usi || '|' || (select string_agg(l.actor_name, ',') from public.portal_audit_log l where l.application_id = u.application_id and l.action = 'usi_locate_confirmed' and l.actor_name like '%Switch view%') from public.application_usi u where u.application_id = 'e5100000-0000-0000-0000-0000000000c1'$$),
 'allowed: QFJEGFSBC4|Staff Signs (Switch view by Other Admin)', 'USI-SWITCH-VIEW Yes, use this USI works in Switch view and keeps the admin''s name');
reset role;
-- USI-MISMATCH-DETAIL (owner 2026-12-08, 20261208200000): each check keeps the values sent and the per-field results; "Details changed"
-- compares with the values sent. public.usi_sent_values gives what usiVerifySent gives (scripts/test-document-extraction.ts, same answers).
select is(public.usi_sent_values('{"first_name":"José Maria","middle_name":"Ann","last_name":"O’Brien-Smith","dob":"2001-03-12"}'),
  '{"firstName":"Jose Maria","familyName":"O''Brien-Smith","dateOfBirth":"2001-03-12"}'::jsonb, 'MISMATCH-DETAIL sent values: accents dropped, curly apostrophe, no middle name');
select is(public.usi_sent_values('{"first_name":"  purva ","last_name":"Patel","dob":"12/3/2001"}'), '{"firstName":"purva","familyName":"Patel","dateOfBirth":"2001-03-12"}'::jsonb,
  'MISMATCH-DETAIL sent values: trimmed, a day / month / year date');
select is(public.usi_sent_values('{"first_name":"","last_name":"Testsinglename","dob":"1985-01-01"}'), '{"singleName":"Testsinglename","dateOfBirth":"1985-01-01"}'::jsonb,
  'MISMATCH-DETAIL sent values: one name is a single name');
select is(public.usi_sent_values('{"first_name":"-Jo`e-","last_name":"D''Souza  Jr.","dob":"1990-12-31T00:00:00"}'), '{"firstName":"Jo''e","familyName":"D''Souza Jr","dateOfBirth":"1990-12-31"}'::jsonb,
  'MISMATCH-DETAIL sent values: leading / trailing marks dropped, spaces collapsed');
select is(public.usi_sent_values('{"first_name":"Anna","last_name":"X","dob":"1999-02-30"}') ? 'dateOfBirth', false, 'MISMATCH-DETAIL sent values: no impossible date');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
insert into usi_t values ('student_verify', (public.usi_access('e5100000-0000-0000-0000-0000000000c1', 'verify')->>'callId')::bigint);
reset role;
select throws_ok($$select public.usi_record((select v from usi_t where k = 'student_verify'), '{"outcome":"mismatch","usi":"BP6LKB3C7X","environment":"test","matches":{"familyName":"Maybe"}}')$$,
  '22023', 'Unexpected USI check details', 'MISMATCH-DETAIL only Match / NoMatch per field is stored');
select throws_ok($$select public.usi_record((select v from usi_t where k = 'student_verify'), '{"outcome":"mismatch","usi":"BP6LKB3C7X","environment":"test","sent":{"email":"x@y.z"}}')$$,
  '22023', 'Unexpected USI check details', 'MISMATCH-DETAIL only the fields Verify sends are stored as sent');
select is(public.usi_record((select v from usi_t where k = 'student_verify'), '{"outcome":"mismatch","usi":"BP6LKB3C7X","environment":"test","usiStatus":"Valid",
  "matches":{"firstName":"Match","familyName":"NoMatch","singleName":null,"dateOfBirth":"Match"},"sent":{"firstName":"Adult","familyName":"Signs","dateOfBirth":"1999-04-02"}}')->>'outcome',
  'mismatch', 'MISMATCH-DETAIL a mismatch is recorded');
select is((select c.usi || '|' || c.environment || '|' || c.outcome || '|' || c.usi_status || '|' || (c.sent ->> 'familyName') || '|' || (c.matches ->> 'familyName') || '|' || c.actor_role
  from public.usi_calls c where c.id = (select v from usi_t where k = 'student_verify')), 'BP6LKB3C7X|test|mismatch|Valid|Signs|NoMatch|student',
  'MISMATCH-DETAIL the check keeps the USI, environment, outcome, values sent, per-field results and who');
select is((select detail -> 'sent' ->> 'firstName' || '|' || (detail -> 'matches' ->> 'familyName') || '|' || (detail ->> 'usi')
  from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000c1' and action = 'usi_verify' order by created_at desc limit 1), 'Adult|NoMatch|BP6LKB3C7X',
  'MISMATCH-DETAIL the audit entry has them too');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is((select (s -> 'sent' ->> 'familyName') || '|' || (s ->> 'status') || '|' || (s ->> 'detailsChanged') from (select public.usi_state('e5100000-0000-0000-0000-0000000000c1') s) x),
  'Signs|mismatch|false', 'MISMATCH-DETAIL the agent sees the values sent with the result (our own data)');
reset role;
-- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): the fixture writes below that change a signed student's name run without a login (a system
-- correction); the claims left from the step before are put back after them. The assertions are unchanged.
create function pg_temp.as_system(p_on boolean) returns void language plpgsql as $f$
begin
  if p_on then
    perform set_config('zz.saved_claims', coalesce(current_setting('request.jwt.claims', true), ''), true), set_config('zz.saved_sub', coalesce(current_setting('request.jwt.claim.sub', true), ''), true);
    perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
  else
    perform set_config('request.jwt.claims', current_setting('zz.saved_claims', true), true), set_config('request.jwt.claim.sub', current_setting('zz.saved_sub', true), true);
  end if;
end $f$;
select pg_temp.as_system(true);
update public.enrollment_applications set data = jsonb_set(data, '{values,last_name}', '"Sign"') where id = 'e5100000-0000-0000-0000-0000000000c1';
select pg_temp.as_system(false);
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select is(public.usi_state('e5100000-0000-0000-0000-0000000000c1') ->> 'detailsChanged', 'true', 'MISMATCH-DETAIL a corrected family name shows as changed since the check');
reset role;
select pg_temp.as_system(true);
update public.enrollment_applications set data = jsonb_set(data, '{values,last_name}', '" Signs "') where id = 'e5100000-0000-0000-0000-0000000000c1';
select pg_temp.as_system(false);
select is(public.usi_state('e5100000-0000-0000-0000-0000000000c1') ->> 'detailsChanged', 'false', 'MISMATCH-DETAIL spaces around a name are not a change (the values sent are compared)');
select ok(public.usi_details_changed(jsonb_populate_record(null::public.application_usi, jsonb_build_object('person_hash', public.usi_person_hash('{"first_name":"Adult","last_name":"Signs","dob":"1999-04-02"}'))),
  '{"first_name":"Adult","last_name":"Other","dob":"1999-04-02"}'), 'MISMATCH-DETAIL a check from before the values were kept still compares its hash');
-- USI-CONSENT-DEFAULT (owner 2026-12-08, 20261208210000): the wizard ticks the permission by default (recorded who / when, default in the
-- audit); an untick made on purpose stays (a default tick does not override it); a search unticked while it ran keeps nothing; the
-- student's declaration at submission carries the wizard's permission sentence (new version, the old one kept for earlier signatures).
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000c2', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000002', 'draft', true, '{"values":{"first_name":"Adult","last_name":"Signs","dob":"1999-04-02","place_of_birth":"Pune"}}');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select ok(public.usi_consent_set('e5100000-0000-0000-0000-0000000000c2', true, false, true)->>'consentAt' is not null, 'USI-CONSENT-DEFAULT the default tick is recorded (who / when, as a tick)');
select ok(public.usi_consent_set('e5100000-0000-0000-0000-0000000000c2', false)->>'consentWithdrawnAt' is not null, 'USI-CONSENT-DEFAULT unticking is recorded');
select ok(public.usi_consent_set('e5100000-0000-0000-0000-0000000000c2', true, false, true)->>'consentAt' is null, 'USI-CONSENT-DEFAULT a default tick does not override an untick made on purpose');
select ok(public.usi_consent_set('e5100000-0000-0000-0000-0000000000c2', true)->>'consentWithdrawnAt' is null, 'USI-CONSENT-DEFAULT ticking again by hand clears the untick');
insert into usi_t values ('agent_withdrawn', (public.usi_access('e5100000-0000-0000-0000-0000000000c2', 'locate')->>'callId')::bigint);
select lives_ok($$select public.usi_consent_set('e5100000-0000-0000-0000-0000000000c2', false)$$, 'USI-CONSENT-DEFAULT unticked while the search runs');
reset role;
select is(public.usi_record((select v from usi_t where k = 'agent_withdrawn'), '{"outcome":"exact","usi":"BNGH7C75FN","environment":"test","locateResult":"Exact"}')->>'withdrawn', 'true',
  'USI-CONSENT-DEFAULT the search answers after the untick: reported as withdrawn');
select is((select coalesce(usi, '-') || '/' || coalesce(located_usi, '-') from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c2'), '-/-', 'USI-CONSENT-DEFAULT ...and nothing found is kept');
select is((select count(*) filter (where action = 'usi_consent_given' and detail ->> 'default' = 'true') || '/' || count(*) filter (where action = 'usi_consent_given')
  || '/' || count(*) filter (where action = 'usi_consent_withdrawn') from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000c2'), '1/2/2',
  'USI-CONSENT-DEFAULT the audit log says which tick was the default');
select is((select detail ->> 'permissionWithdrawn' from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000c2' and action = 'usi_locate'), 'true', 'USI-CONSENT-DEFAULT the search entry says the permission was withdrawn');
select is((select version || '|' || (body like '%I permit Skyline Institute of Technology to find or create my USI with the USI Registry using the details in this application.')::text
  from public.application_declaration_texts where key = 'usi_permission' and active), '2026-12-08|true', 'USI-CONSENT-DEFAULT the student''s USI declaration carries the wizard''s permission sentence');
select is((select active::text from public.application_declaration_texts where key = 'usi_permission' and version = '2026-11-25'), 'false', 'USI-CONSENT-DEFAULT the earlier text is kept (inactive) for earlier signatures');
-- USI-REGISTRY-NAME (owner 2026-12-08, 20261208220000): Find's Registry message and the name in it are kept with the check; "Use this
-- name for the USI" / "Name as on your USI account" are the name Verify and Find use (usi_check_values), never the passport name;
-- Create keeps the application's name.
select pg_temp.as_system(true);
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000c3', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000002', 'draft', true, '{"values":{"first_name":"Adult","middle_name":"Kim","last_name":"Signs","dob":"1999-04-02","place_of_birth":"Pune"}}');
select pg_temp.as_system(false);
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.usi_consent_set('e5100000-0000-0000-0000-0000000000c3', true)$$, 'REGISTRY-NAME permission given');
insert into usi_t values ('reg_locate', (public.usi_access('e5100000-0000-0000-0000-0000000000c3', 'locate')->>'callId')::bigint);
insert into usi_t values ('reg_verify', (public.usi_access('e5100000-0000-0000-0000-0000000000c3', 'verify')->>'callId')::bigint);
reset role;
select throws_ok($$select public.usi_record((select v from usi_t where k = 'reg_verify'), '{"outcome":"error","environment":"test","registryName":{"firstName":"Reiel","dateOfBirth":"1999-04-02"}}')$$,
  '22023', 'Unexpected USI Registry name', 'REGISTRY-NAME only a name is stored as the Registry''s name');
select is(public.usi_record((select v from usi_t where k = 'reg_locate'), '{"outcome":"exact","usi":"HEY5DBYZHX","environment":"test","locateResult":"Exact",
  "contactMessage":"The USI is HEY5DBYZHX for Reiel Draz. This USI account is currently Activated.","registryName":{"firstName":"Reiel","familyName":"Draz"}}')->>'pending', 'true',
  'REGISTRY-NAME an Exact result with the Registry''s message');
select is((select contact_message || '|' || (registry_name ->> 'familyName') from public.usi_calls where id = (select v from usi_t where k = 'reg_locate')),
  'The USI is HEY5DBYZHX for Reiel Draz. This USI account is currently Activated.|Draz', 'REGISTRY-NAME the raw message and the parsed name are kept with the check');
select is((select registry_usi || '|' || (registry_name ->> 'firstName') || '|' || (registry_message like 'The USI is HEY5DBYZHX%')::text from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c3'),
  'HEY5DBYZHX|Reiel|true', 'REGISTRY-NAME ...and on the application''s USI record with the USI they name');
select is((select detail -> 'registryName' ->> 'familyName' from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000c3' and action = 'usi_locate'), 'Draz',
  'REGISTRY-NAME the audit entry has the Registry''s name');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is((select (s -> 'registryName' ->> 'firstName') || '|' || (s ->> 'registryMessage' like '%' || chr(8226) || 'YZHX%')::text || '|' || (s ->> 'registryMessage' like '%HEY5DBYZHX%')::text
  from (select public.usi_state('e5100000-0000-0000-0000-0000000000c3') s) x), 'Reiel|true|false', 'REGISTRY-NAME the agent sees the name, the USI in the message masked while it waits for Yes');
select throws_ok($$select public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', 'Someone', 'Else', null, 'registry')$$, '22023', 'That is not the name the USI Registry gave for this USI.',
  'REGISTRY-NAME a Registry name must be the Registry''s');
select throws_ok($$select public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', 'Reiel', null, null)$$, '23514', null, 'REGISTRY-NAME first name without family name refused');
select throws_ok($$select public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', 'Reiel', 'Draz', 'Reiel')$$, '23514', null, 'REGISTRY-NAME first + family or one name, not both');
select is(public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', 'Reiel', 'Draz', null, 'registry') -> 'usiName' ->> 'source', 'registry', 'REGISTRY-NAME Use this name for the USI');
select is((select public.usi_access('e5100000-0000-0000-0000-0000000000c3', 'verify') -> 'values' ->> 'first_name'), 'Reiel', 'REGISTRY-NAME Verify sends the USI name');
reset role;
select is((select public.usi_check_values('e5100000-0000-0000-0000-0000000000c3') ->> 'last_name') || '|' || (public.usi_check_values('e5100000-0000-0000-0000-0000000000c3') ->> 'middle_name')
  || '|' || (public.usi_values('e5100000-0000-0000-0000-0000000000c3') ->> 'first_name'), 'Draz||Adult', 'REGISTRY-NAME Verify / Find use it (no middle name); Create keeps the application''s name');
select is((select details ->> 'first_name' || ' ' || (details ->> 'middle_name') || ' ' || (details ->> 'last_name') from public.enrollment_students where id = 'd5100000-0000-0000-0000-000000000002'), 'Adult Kim Signs',
  'REGISTRY-NAME the passport name on the application (the student''s details) is not changed');
select is(public.usi_record((select max(id) from public.usi_calls where application_id = 'e5100000-0000-0000-0000-0000000000c3' and op = 'verify' and finished_at is null),
  '{"outcome":"valid","usi":"HEY5DBYZHX","environment":"test","usiStatus":"Valid","matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},
  "sent":{"firstName":"Reiel","familyName":"Draz","dateOfBirth":"1999-04-02"}}')->>'outcome', 'valid', 'REGISTRY-NAME verified with the Registry''s name');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is((select (s ->> 'status') || '|' || (s ->> 'detailsChanged') from (select public.usi_state('e5100000-0000-0000-0000-0000000000c3') s) x), 'valid|false', 'REGISTRY-NAME not changed against the name used');
select is(public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', null, null, ' Testsinglename ') -> 'usiName' ->> 'singleName', 'Testsinglename', 'REGISTRY-NAME one name only (typed)');
select is(public.usi_state('e5100000-0000-0000-0000-0000000000c3') ->> 'detailsChanged', 'true', 'REGISTRY-NAME a changed USI name shows as changed since the check');
reset role;
select is((select public.usi_check_values('e5100000-0000-0000-0000-0000000000c3') ->> 'first_name') || '|' || (public.usi_check_values('e5100000-0000-0000-0000-0000000000c3') ->> 'last_name'), '|Testsinglename',
  'REGISTRY-NAME a single name is sent without a first name');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select ok(public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', '', '', '') -> 'usiName' = 'null'::jsonb, 'REGISTRY-NAME cleared: the application''s name again');
select lives_ok($$select public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', 'Reiel', 'Draz', null, 'registry')$$, 'REGISTRY-NAME the Registry''s name again');
reset role;
select is((select count(*) filter (where action = 'usi_name_set' and detail ->> 'source' = 'registry') || '/' || count(*) filter (where action = 'usi_name_set')
  || '/' || count(*) filter (where action = 'usi_name_cleared') from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000c3'), '2/3/1',
  'REGISTRY-NAME every change of the USI name is in the audit log');
select pg_temp.as_system(true);
update public.enrollment_students set details = details || '{"first_name":"Adulto"}' where id = 'd5100000-0000-0000-0000-000000000002';
select pg_temp.as_system(false);
select is((select status from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c3'), 'valid', 'REGISTRY-NAME a passport name change does not make a check with the USI name stale');
select set_config('request.jwt.claim.sub', 'b5100000-0000-0000-0000-000000000004', true), set_config('request.jwt.claims', '{"sub": "b5100000-0000-0000-0000-000000000004", "role": "authenticated", "session_id": "5e510000-0000-4000-8000-000000000001"}', true), set_config('role', 'authenticated', true);
select is(pg_temp.undone($$select public.usi_name_set('e5100000-0000-0000-0000-0000000000c3', 'A', 'B', null)$$, $$select usi_first_name || ' ' || usi_family_name || '|' || usi_name_by_name || '|' || (select string_agg(l.actor_name, ',') from public.portal_audit_log l where l.application_id = u.application_id and l.action = 'usi_name_set' and l.actor_name like '%Switch view%') from public.application_usi u where u.application_id = 'e5100000-0000-0000-0000-0000000000c3'$$),
 'allowed: A B|Staff Signs (Switch view by Other Admin)|Staff Signs (Switch view by Other Admin)', 'USI-SWITCH-VIEW the name on the USI account changes in Switch view and keeps the admin''s name');
reset role;
-- STUDENT-NAME-CORRECT (owner 2026-12-08, 20261208230000): Admin / RTO Manager correct the name of a submitted (signed) student with a
-- reason; the student record (where the applications keep their name answers) changes, the signed application itself is not written,
-- the change is logged old -> new, and a check verified with the old name becomes stale (re-verified).
insert into public.enrollment_students(id, agency_id, full_name, email, status, details) values
 ('d5100000-0000-0000-0000-000000000009', 'a5100000-0000-0000-0000-000000000001', 'Hima Giri Zzpatel', 'namefix.signs@example.test', 'Active',
  '{"first_name":"Hima Giri","middle_name":"","last_name":"Zzpatel","dob":"1995-03-13","usi_number":"BNGH7C75FN"}');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000c9', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-000000000009', 'submitted', true, '{"values":{"preferred_intake":"Feb 2027"}}');
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment, verified_at, person_hash) values
 ('e5100000-0000-0000-0000-0000000000c9', 'BNGH7C75FN', 'valid', 'test', now(), public.usi_person_hash('{"first_name":"Hima Giri","last_name":"Zzpatel","dob":"1995-03-13"}'));
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null, 'Hima', 'Giri', 'Zzpatel', null, 'USI')$$, '42501', null, 'NAME-CORRECT an agent cannot correct a name');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is(public.student_name_current('d5100000-0000-0000-0000-000000000009') ->> 'firstName', 'Hima Giri', 'NAME-CORRECT the form opens with the current name');
select throws_ok($$select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null, 'Hima', 'Giri', 'Zzpatel', null, ' ')$$, '23514', 'Give the reason for the correction.', 'NAME-CORRECT a reason is required');
select throws_ok($$select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null, 'Hima', null, null, null, 'USI')$$, '23514', null, 'NAME-CORRECT first and family name, or a single name');
select throws_ok($$select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null, 'Hima', null, 'Zzpatel', 'Hima', 'USI')$$, '23514', null, 'NAME-CORRECT not both a single name and first / family');
select throws_ok($$select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null, 'Hima1', null, 'Zzpatel', null, 'USI')$$, '23514', null, 'NAME-CORRECT letters, spaces, hyphens, apostrophes and full stops only');
select is((select r ->> 'fullName' || '|' || (r ->> 'verifyApplicationId') || '|' || (r ->> 'usi') from (select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null,
  ' Hima ', 'Giri', 'Zzpatel', null, 'The USI Registry checks only the first given name') r) x),
  'Hima Giri Zzpatel|e5100000-0000-0000-0000-0000000000c9|BNGH7C75FN', 'NAME-CORRECT corrected on a submitted application; says which application to verify');
select throws_ok($$select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null, 'Hima', 'Giri', 'Zzpatel', null, 'again')$$, '22023', null, 'NAME-CORRECT nothing to correct when unchanged');
reset role;
select is((select (details ->> 'first_name') || '|' || (details ->> 'middle_name') || '|' || (details ->> 'last_name') || '|' || full_name from public.enrollment_students where id = 'd5100000-0000-0000-0000-000000000009'),
  'Hima|Giri|Zzpatel|Hima Giri Zzpatel', 'NAME-CORRECT the student record has the corrected name');
select is((select (data -> 'values')::text || '|' || status from public.enrollment_applications where id = 'e5100000-0000-0000-0000-0000000000c9'),
  '{"preferred_intake": "Feb 2027"}|submitted', 'NAME-CORRECT the signed application itself is not written; its status stays');
select is((select (detail -> 'old' ->> 'firstName') || '|' || (detail -> 'old' ->> 'middleName') || ' -> ' || (detail -> 'new' ->> 'firstName') || '|' || (detail -> 'new' ->> 'middleName')
  || '|' || (detail ->> 'reason') from public.portal_audit_log where action = 'student_name_corrected' and target_id = 'd5100000-0000-0000-0000-000000000009'),
  'Hima Giri| -> Hima|Giri|The USI Registry checks only the first given name', 'NAME-CORRECT logged old -> new with the reason');
select is((select status from public.application_usi where application_id = 'e5100000-0000-0000-0000-0000000000c9'), 'stale', 'NAME-CORRECT the check verified with the old name is stale (verified again)');
select set_config('request.jwt.claim.sub', 'b5100000-0000-0000-0000-000000000004', true), set_config('request.jwt.claims', '{"sub": "b5100000-0000-0000-0000-000000000004", "role": "authenticated", "session_id": "5e510000-0000-4000-8000-000000000001"}', true), set_config('role', 'authenticated', true);
select throws_ok($$select public.student_name_correct('d5100000-0000-0000-0000-000000000009', null, 'Hima', null, 'Zzpatel', null, 'USI')$$, '42501', null, 'NAME-CORRECT refused in Switch view');
reset role;
-- USI-NAME-RETRY (owner 2026-12-08, 20261208240000): a Verify retried with the student's own name parts keeps every attempt; a Match with a
-- changed name is kept (from / to, same words) and the wizard (draft) or the staff panel (submitted, through Correct student name) updates
-- the name, with Undo; the check covers both names; NAT00080 has the name the USI was verified with.
insert into public.enrollment_students(id, agency_id, full_name, email, status, details) values
 ('d5100000-0000-0000-0000-00000000000a', 'a5100000-0000-0000-0000-000000000001', 'Rima Giri Zzshah', 'retry.signs@example.test', 'Active',
  '{"first_name":"Rima Giri","middle_name":"","last_name":"Zzshah","dob":"1995-03-13","usi_number":"BNGH7C75FN"}'),
 ('d5100000-0000-0000-0000-00000000000b', 'a5100000-0000-0000-0000-000000000001', 'Zzmehta Tara', 'swap.signs@example.test', 'Active',
  '{"first_name":"Zzmehta","middle_name":"","last_name":"Tara","dob":"1994-02-11","usi_number":"HEY5DBYZHX"}');
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000ca', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-00000000000a', 'draft', true, '{"values":{"preferred_intake":"Feb 2027"}}');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000cb', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-00000000000b', 'submitted', true, '{"values":{"preferred_intake":"Feb 2027"}}');
set local session_replication_role = origin;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
insert into usi_t values ('retry_bad', (public.usi_access('e5100000-0000-0000-0000-0000000000ca', 'verify')->>'callId')::bigint);
insert into usi_t values ('retry_other', (public.usi_access('e5100000-0000-0000-0000-0000000000ca', 'verify')->>'callId')::bigint);
insert into usi_t values ('retry_ok', (public.usi_access('e5100000-0000-0000-0000-0000000000ca', 'verify')->>'callId')::bigint);
reset role;
select throws_ok($$select public.usi_record((select v from usi_t where k = 'retry_bad'), '{"outcome":"valid","usi":"BNGH7C75FN","environment":"test","usiStatus":"Valid",
  "attempts":[{"pattern":"guess","sent":{"firstName":"Rima","familyName":"Zzshah","dateOfBirth":"1995-03-13"}}]}')$$, '22023', 'Unexpected USI check attempts', 'NAME-RETRY only the known retry patterns are stored');
select throws_ok($$select public.usi_record((select v from usi_t where k = 'retry_bad'), '{"outcome":"valid","usi":"BNGH7C75FN","environment":"test","usiStatus":"Valid",
  "nameMatch":{"pattern":"first_word","from":{"firstName":"Rima Giri","middleName":"","familyName":"Zzshah"},"to":{"firstName":"Rina","middleName":"Giri","familyName":"Zzshah"}}}')$$,
  '22023', 'Unexpected USI check attempts', 'NAME-RETRY a changed name must be made of the student''s own words');
select is(public.usi_record((select v from usi_t where k = 'retry_other'), '{"outcome":"valid","usi":"BNGH7C75FN","environment":"test","usiStatus":"Valid",
  "matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"sent":{"firstName":"Giri","familyName":"Zzshah","dateOfBirth":"1995-03-13"},
  "nameMatch":{"pattern":"first_word","from":{"firstName":"Giri Rima","middleName":"","familyName":"Zzshah"},"to":{"firstName":"Giri","middleName":"Rima","familyName":"Zzshah"}}}') ->> 'nameMatch',
  'false', 'NAME-RETRY a name change from another name than the student''s is not kept');
select is(public.usi_record((select v from usi_t where k = 'retry_ok'), '{"outcome":"valid","usi":"BNGH7C75FN","environment":"test","usiStatus":"Valid",
  "matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"sent":{"firstName":"Rima","familyName":"Zzshah","dateOfBirth":"1995-03-13"},
  "attempts":[{"pattern":"as_entered","sent":{"firstName":"Rima Giri","familyName":"Zzshah","dateOfBirth":"1995-03-13"},"matches":{"firstName":"NoMatch","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"usiStatus":"Valid"},
   {"pattern":"first_word","sent":{"firstName":"Rima","familyName":"Zzshah","dateOfBirth":"1995-03-13"},"matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"usiStatus":"Valid"}],
  "nameMatch":{"pattern":"first_word","from":{"firstName":"Rima Giri","middleName":"","familyName":"Zzshah"},"to":{"firstName":"Rima","middleName":"Giri","familyName":"Zzshah"}}}') ->> 'nameMatch',
  'true', 'NAME-RETRY a Match with the first word of the first name is kept');
select is((select jsonb_array_length(attempts) || '|' || (name_match ->> 'pattern') || '|' || (attempts -> 0 -> 'matches' ->> 'firstName') from public.usi_calls where id = (select v from usi_t where k = 'retry_ok')),
  '2|first_word|NoMatch', 'NAME-RETRY every attempt (values sent, per-field result) is kept with the check');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is((select (s ->> 'status') || '|' || (s ->> 'detailsChanged') || '|' || (s -> 'nameMatch' -> 'to' ->> 'firstName') || '|' || (s -> 'nameMatch' ->> 'applied') || '|' || (s ->> 'canApplyName')
  || '|' || jsonb_array_length(s -> 'attempts') from (select public.usi_state('e5100000-0000-0000-0000-0000000000ca') s) x), 'valid|false|Rima|false|true|2',
  'NAME-RETRY Verified before the name is updated (the check covers the name as entered)');
select is((select (s -> 'nameMatch' ->> 'applied') || '|' || (s ->> 'status') || '|' || (s ->> 'detailsChanged') from (select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000ca') s) x),
  'true|valid|false', 'NAME-RETRY the agent''s draft: name updated, still Verified');
select lives_ok($$select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000ca')$$, 'NAME-RETRY applying again changes nothing');
reset role;
select is((select (details ->> 'first_name') || '|' || (details ->> 'middle_name') || '|' || (details ->> 'last_name') || '|' || full_name from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000a'),
  'Rima|Giri|Zzshah|Rima Giri Zzshah', 'NAME-RETRY first name = first word, the rest moved to Middle name');
-- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): the name from the USI Registry result is a system change, logged once
select is((select string_agg(changed_as || ':' || field || ':' || coalesce(new_value, '-'), ',' order by field) from public.student_profile_changes
  where student_id = 'd5100000-0000-0000-0000-00000000000a' and changed_as = 'system' and field in ('first_name', 'middle_name', 'last_name')), 'system:first_name:Rima,system:middle_name:Giri',
  'IDENTITY-LOCK the USI Registry name update is logged once, as system');
select is((select count(*) || '|' || max(detail -> 'old' ->> 'firstName') || ' -> ' || max(detail -> 'new' ->> 'firstName') || '|' || max(jsonb_array_length(detail -> 'attempts'))
  || '|' || max(detail -> 'sent' ->> 'firstName') || '|' || max(detail ->> 'via') from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000ca' and action = 'usi_name_matched'),
  '1|Rima Giri -> Rima|2|Rima|draft', 'NAME-RETRY logged once: old -> new, the attempts and the values sent');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is((select (s -> 'nameMatch' ->> 'applied') || '|' || (s ->> 'status') || '|' || (s ->> 'detailsChanged') from (select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000ca', true) s) x),
  'false|valid|false', 'NAME-RETRY Undo: the name as entered again, still Verified');
reset role;
select is((select (details ->> 'first_name') || '|' || (details ->> 'middle_name') from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000a')
  || '|' || (select count(*) from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000ca' and action = 'usi_name_match_undone'), 'Rima Giri||1', 'NAME-RETRY Undo puts the name back and is logged');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
insert into usi_t values ('swap_staff', (public.usi_access('e5100000-0000-0000-0000-0000000000cb', 'verify')->>'callId')::bigint);
reset role;
select is(public.usi_record((select v from usi_t where k = 'swap_staff'), '{"outcome":"valid","usi":"HEY5DBYZHX","environment":"test","usiStatus":"Valid",
  "matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"sent":{"firstName":"Tara","familyName":"Zzmehta","dateOfBirth":"1994-02-11"},
  "attempts":[{"pattern":"as_entered","sent":{"firstName":"Zzmehta","familyName":"Tara","dateOfBirth":"1994-02-11"},"matches":{"firstName":"NoMatch","familyName":"NoMatch","singleName":null,"dateOfBirth":"Match"},"usiStatus":"Valid"},
   {"pattern":"swapped","sent":{"firstName":"Tara","familyName":"Zzmehta","dateOfBirth":"1994-02-11"},"matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"usiStatus":"Valid"}],
  "nameMatch":{"pattern":"swapped","from":{"firstName":"Zzmehta","middleName":"","familyName":"Tara"},"to":{"firstName":"Tara","middleName":"","familyName":"Zzmehta"}}}') ->> 'nameMatch',
  'true', 'NAME-RETRY swapped names matched (submitted application)');
select is((select (x -> 'clients' -> n ->> 'given') || '|' || (x -> 'clients' -> n ->> 'family') from (select n, public.avetmiss_nat_extra('2026-01-01', '2026-12-31',
  jsonb_build_object('NAT00080', jsonb_build_array(jsonb_build_object('client_id', n)))) x from (select student_number n from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000b') q) y), 'Tara|Zzmehta',
  'NAME-RETRY NAT00080 has the name the USI was verified with');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000cb')$$, '42501', null, 'NAME-RETRY an agent cannot update a submitted application''s name');
select set_config('request.jwt.claim.sub', 'b5100000-0000-0000-0000-000000000004', true), set_config('request.jwt.claims', '{"sub": "b5100000-0000-0000-0000-000000000004", "role": "authenticated", "session_id": "5e510000-0000-4000-8000-000000000001"}', true), set_config('role', 'authenticated', true);
select throws_ok($$select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000cb')$$, '42501', null, 'NAME-RETRY refused in Switch view');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is((select (s -> 'nameMatch' ->> 'applied') || '|' || (s -> 'nameMatch' ->> 'via') || '|' || (s ->> 'status') from (select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000cb') s) x),
  'true|student_name_correct|valid', 'NAME-RETRY staff update a submitted application''s name through Correct student name');
reset role;
select is((select (details ->> 'first_name') || '|' || (details ->> 'last_name') from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000b')
  || '|' || (select detail ->> 'reason' from public.portal_audit_log where action = 'student_name_corrected' and target_id = 'd5100000-0000-0000-0000-00000000000b'),
  'Tara|Zzmehta|USI Registry match (first and family name swapped)', 'NAME-RETRY the student record has the matched name, logged as a name correction with the reason');
reset role;
-- USI-NAME-AUTO (owner 2026-12-08, 20261208260000): a Verify through the "Name as on the USI account" boxes that matches with a name other
-- than the application's keeps it as a name change (usi_name): first / family name = the verified ones, the other given names to Middle
-- name; applied and undone like a retry's (draft directly, submitted through Correct student name), logged; NAT00080 has the verified name.
select is(public.usi_extra_given('{"firstName":"HIMANI GIRISHKUMAR","middleName":"","familyName":"Patel"}', 'HIMANI', 'Patel'), 'GIRISHKUMAR',
  'NAME-AUTO the given-name words not in the verified name move to Middle name');
select ok(not public.usi_name_match_ok('{"pattern":"usi_name","from":{"firstName":"Anvi","middleName":"","familyName":"Zzdesai"},"to":{"firstName":"Anvi","middleName":"Kiran","familyName":"Zzdesai"}}'),
  'NAME-AUTO a middle name only from the application''s own words');
insert into public.enrollment_students(id, agency_id, full_name, email, status, details) values
 ('d5100000-0000-0000-0000-00000000000c', 'a5100000-0000-0000-0000-000000000001', 'ANVI KIRAN Zzdesai', 'boxes.signs@example.test', 'Active',
  '{"first_name":"ANVI KIRAN","middle_name":"","last_name":"Zzdesai","dob":"1993-05-05","usi_number":"J9QK2V4MXT"}'),
 ('d5100000-0000-0000-0000-00000000000d', 'a5100000-0000-0000-0000-000000000001', 'Meera Devi Zzrao', 'boxes2.signs@example.test', 'Active',
  '{"first_name":"Meera Devi","middle_name":"","last_name":"Zzrao","dob":"1992-07-07","usi_number":"K7RW3B5NPD"}');
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000cc', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-00000000000c', 'draft', true, '{"values":{"preferred_intake":"Feb 2027"}}');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, is_test, data) values
 ('e5100000-0000-0000-0000-0000000000cd', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
  'd5100000-0000-0000-0000-00000000000d', 'submitted', true, '{"values":{"preferred_intake":"Feb 2027"}}');
set local session_replication_role = origin;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select public.usi_name_set('e5100000-0000-0000-0000-0000000000cc', 'anvi kiran', 'zzdesai', null, 'typed');
insert into usi_t values ('boxes_same', (public.usi_access('e5100000-0000-0000-0000-0000000000cc', 'verify')->>'callId')::bigint);
reset role;
select is(public.usi_record((select v from usi_t where k = 'boxes_same'), '{"outcome":"valid","usi":"J9QK2V4MXT","environment":"test","usiStatus":"Valid",
  "matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"sent":{"firstName":"anvi kiran","familyName":"zzdesai","dateOfBirth":"1993-05-05"}}') ->> 'nameMatch',
  'false', 'NAME-AUTO the boxes with the application''s own name (other case only): no name change');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select public.usi_name_set('e5100000-0000-0000-0000-0000000000cc', 'ANVI', 'Zzdesai', null, 'typed');
insert into usi_t values ('boxes_ok', (public.usi_access('e5100000-0000-0000-0000-0000000000cc', 'verify')->>'callId')::bigint);
reset role;
select is(public.usi_record((select v from usi_t where k = 'boxes_ok'), '{"outcome":"valid","usi":"J9QK2V4MXT","environment":"test","usiStatus":"Valid",
  "matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"sent":{"firstName":"ANVI","familyName":"Zzdesai","dateOfBirth":"1993-05-05"}}') ->> 'nameMatch',
  'true', 'NAME-AUTO a Match through the boxes with another name is kept');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select is((select (s -> 'nameMatch' ->> 'pattern') || '|' || (s -> 'nameMatch' -> 'to' ->> 'firstName') || '|' || (s -> 'nameMatch' -> 'to' ->> 'middleName') || '|' || (s -> 'nameMatch' -> 'to' ->> 'familyName')
  || '|' || (s -> 'nameMatch' ->> 'applied') || '|' || (s ->> 'canApplyName') from (select public.usi_state('e5100000-0000-0000-0000-0000000000cc') s) x),
  'usi_name|ANVI|KIRAN|Zzdesai|false|true', 'NAME-AUTO first / family = the verified name, KIRAN to Middle name, ready to apply');
select is((select (s -> 'nameMatch' ->> 'applied') || '|' || (s ->> 'status') || '|' || (s ->> 'detailsChanged') from (select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000cc') s) x),
  'true|valid|false', 'NAME-AUTO the draft''s name updated, still Verified');
reset role;
select is((select (details ->> 'first_name') || '|' || (details ->> 'middle_name') || '|' || (details ->> 'last_name') from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000c'),
  'ANVI|KIRAN|Zzdesai', 'NAME-AUTO the extra given name is kept as Middle name');
select is((select count(*) || '|' || max(detail -> 'old' ->> 'firstName') || ' -> ' || max(detail -> 'new' ->> 'firstName') || '|' || max(detail ->> 'pattern')
  from public.portal_audit_log where application_id = 'e5100000-0000-0000-0000-0000000000cc' and action = 'usi_name_matched'),
  '1|ANVI KIRAN -> ANVI|usi_name', 'NAME-AUTO logged: old -> new');
select is((select (x -> 'clients' -> n ->> 'given') || '|' || (x -> 'clients' -> n ->> 'family') from (select n, public.avetmiss_nat_extra('2026-01-01', '2026-12-31',
  jsonb_build_object('NAT00080', jsonb_build_array(jsonb_build_object('client_id', n)))) x from (select student_number n from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000c') q) y), 'ANVI KIRAN|Zzdesai',
  'NAME-AUTO NAT00080 has the USI-verified name with the middle name');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000cc', true);
select is((select (s -> 'nameMatch' ->> 'applied') || '|' || (s ->> 'status') from (select public.usi_state('e5100000-0000-0000-0000-0000000000cc') s) x)
  || '|' || (select (details ->> 'first_name') || '|' || (details ->> 'middle_name') from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000c'),
  'false|valid|ANVI KIRAN|', 'NAME-AUTO Undo: the name as entered again, still Verified');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select public.usi_name_set('e5100000-0000-0000-0000-0000000000cd', 'Meera', 'Zzrao-Iyer', null, 'typed');
insert into usi_t values ('boxes_staff', (public.usi_access('e5100000-0000-0000-0000-0000000000cd', 'verify')->>'callId')::bigint);
reset role;
select is(public.usi_record((select v from usi_t where k = 'boxes_staff'), '{"outcome":"valid","usi":"K7RW3B5NPD","environment":"test","usiStatus":"Valid",
  "matches":{"firstName":"Match","familyName":"Match","singleName":null,"dateOfBirth":"Match"},"sent":{"firstName":"Meera","familyName":"Zzrao-Iyer","dateOfBirth":"1992-07-07"}}') ->> 'nameMatch',
  'true', 'NAME-AUTO a submitted application verified through the boxes with another family name');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is((select (s -> 'nameMatch' ->> 'applied') || '|' || (s -> 'nameMatch' ->> 'via') || '|' || (s ->> 'status') from (select public.usi_name_match_apply('e5100000-0000-0000-0000-0000000000cd') s) x),
  'true|student_name_correct|valid', 'NAME-AUTO staff update it through Correct student name, still Verified');
reset role;
select is((select (details ->> 'first_name') || '|' || (details ->> 'middle_name') || '|' || (details ->> 'last_name') from public.enrollment_students where id = 'd5100000-0000-0000-0000-00000000000d')
  || '|' || (select detail ->> 'reason' from public.portal_audit_log where action = 'student_name_corrected' and target_id = 'd5100000-0000-0000-0000-00000000000d'),
  'Meera|Devi|Zzrao-Iyer|USI Registry match (the name on the USI account)', 'NAME-AUTO first / family name verified, Devi kept as Middle name, logged as a name correction');
-- AGREE-ALL-TICKS (owner 2026-12-14, 20261214140000): each declaration is its own consent row with when and how it was ticked
reset role;
create temp table tick_ids as select skyline_private.record_declarations('e5100000-0000-0000-0000-000000000002',
    pg_temp.decl() || jsonb_build_object('__ticks', jsonb_build_object(
      'esos_written_agreement', jsonb_build_object('at', clock_timestamp() - interval '2 minutes', 'via', 'agree_all'),
      'ncver_privacy_declaration', jsonb_build_object('at', clock_timestamp() - interval '2 minutes', 'via', 'agree_all'),
      'usi_permission', jsonb_build_object('at', clock_timestamp() + interval '1 day', 'via', 'staff'))),
    'student', 'b5100000-0000-0000-0000-000000000002', 'Adult Signs', null, null) ids;
select is((select string_agg(c.declaration_key || ':' || coalesce(c.tick_method, '-') || ':' || (c.ticked_at is not null)::text || ':' || c.signer_role, ',' order by c.declaration_key)
  from public.enrollment_application_consents c where c.id in (select (x #>> '{}')::uuid from tick_ids, jsonb_array_elements(tick_ids.ids) x)),
  'esos_written_agreement:agree_all:true:student,ncver_privacy_declaration:agree_all:true:student,usi_permission:-:false:student',
  'AGREE-ALL-TICKS each declaration its own row, by the student, with its time and agree_all; a future time or unknown method is not kept');
select throws_ok($$insert into public.enrollment_application_consents(application_id, method, declaration_key, signer_role, tick_method)
  values ('e5100000-0000-0000-0000-000000000002', 'electronic', 'usi_permission', 'student', 'staff')$$, '23514', null, 'AGREE-ALL-TICKS only individual / agree_all is stored');
-- AGENCY-RESUBMIT (owner 2026-12-18): an Action required goes back to Submitted only when the student resubmits from their own portal
-- (the agent's call is refused above): one history row, one email.
update public.enrollment_applications set status = 'action_required' where id = 'e5100000-0000-0000-0000-000000000002';
-- The suite runs in one transaction: the first submission's emails are dated an hour back, as they would be in real life.
update public.notification_deliveries set created_at = created_at - interval '1 hour' where application_id = 'e5100000-0000-0000-0000-000000000002';
create temp table resubmit_mail as select id from public.notification_deliveries where application_id = 'e5100000-0000-0000-0000-000000000002';
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select lives_ok($$select public.portal_application_resubmit('e5100000-0000-0000-0000-000000000002', 'fixed', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$, 'AGENCY-RESUBMIT the student resubmits');
reset role;
select is((select status from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002'), 'submitted', 'AGENCY-RESUBMIT back to Submitted');
select is((select count(*)::int from public.enrollment_application_status_history where application_id = 'e5100000-0000-0000-0000-000000000002' and previous_status = 'action_required' and new_status = 'submitted' and action_key = 'resubmit' and actor_role = 'student'), 1, 'AGENCY-RESUBMIT one history row, by the student');
select is((select count(*)::int from (select lower(btrim(recipient_email)) from public.notification_deliveries
    where application_id = 'e5100000-0000-0000-0000-000000000002' and id not in (select id from resubmit_mail) and coalesce(state_reason, '') not in ('in_portal_only', 'sent_with_submission', 'duplicate_in_submission')
    group by 1 having count(*) <> 1) x), 0, 'AGENCY-RESUBMIT one email per recipient for the resubmission (signed / submitted copies are suppressed)');
select ok(exists (select 1 from public.notification_deliveries d join public.enrollment_applications a on a.id = d.application_id
    where d.application_id = 'e5100000-0000-0000-0000-000000000002' and d.id not in (select id from resubmit_mail) and d.event = 'application_submitted' and d.recipient_user is null
      and lower(btrim(d.recipient_email)) = lower(btrim(a.student_email)) and coalesce(d.state_reason, '') <> 'duplicate_in_submission'),
  'SIGNED-PDF-TO-STUDENT the student gets the signed application email (with the PDF) on resubmission too');
-- AGENT-EDIT-RESIGN (owner 2026-12-19): after the student signed, the agent reopens a Submitted application to edit and re-sign
-- (Action required, "Reopened to edit and re-sign"); the student's resubmission signs it again. Not for the student, not after Submitted.
reset role;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select throws_ok($$select public.portal_application_edit_resign('e5100000-0000-0000-0000-000000000002', '')$$, '42501', null, 'AGENT-EDIT-RESIGN the student cannot reopen it');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_application_edit_resign('e5100000-0000-0000-0000-000000000002', 'Course start date changes')$$, 'AGENT-EDIT-RESIGN the agent reopens a Submitted application');
reset role;
select is((select a.status || '|' || h.action_key || '|' || h.reason from public.enrollment_applications a
    join public.enrollment_application_status_history h on h.application_id = a.id and h.new_status = 'action_required' and h.action_key = 'edit_resign'
   where a.id = 'e5100000-0000-0000-0000-000000000002'),
  'action_required|edit_resign|Reopened to edit and re-sign', 'AGENT-EDIT-RESIGN Action required, logged as Edit and re-sign');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select public.portal_application_edit_resign('e5100000-0000-0000-0000-000000000002', '')$$, '22023', null, 'AGENT-EDIT-RESIGN only while Submitted');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select lives_ok($$select public.portal_application_resubmit('e5100000-0000-0000-0000-000000000002', 'signed again', jsonb_build_object('signature', pg_temp.sig(), 'declarations', pg_temp.decl()))$$, 'AGENT-EDIT-RESIGN the student signs again');
reset role;
select is((select status from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002'), 'submitted', 'AGENT-EDIT-RESIGN back to Submitted after the new signature');
-- DYNAMIC-DOCUMENTS (20261225150000): a new version of the enrolment form adds, removes and changes questions; a started application keeps its own.
reset role;
create temp table dd as select id, version, form from hr.sign_templates where category = 'application_form' and is_default and deleted_at is null;
grant all on dd to authenticated;
-- a signed application as it is before any new version: its whole record, documents, signatures and history
create function pg_temp.signed_app() returns text language sql security definer as $$ select md5(concat_ws('|', (select to_jsonb(a)::text from public.enrollment_applications a where id = 'e5100000-0000-0000-0000-000000000002'),
  (select string_agg(to_jsonb(d)::text, ',' order by to_jsonb(d)::text) from public.application_document_versions d where d.application_id = 'e5100000-0000-0000-0000-000000000002'),
  (select string_agg(to_jsonb(d)::text, ',' order by to_jsonb(d)::text) from public.application_signatures d where d.application_id = 'e5100000-0000-0000-0000-000000000002'),
  (select string_agg(to_jsonb(d)::text, ',' order by to_jsonb(d)::text) from public.application_signed_copies d where d.application_id = 'e5100000-0000-0000-0000-000000000002'),
  (select string_agg(to_jsonb(d)::text, ',' order by to_jsonb(d)::text) from public.enrollment_application_versions d where d.application_id = 'e5100000-0000-0000-0000-000000000002'))) $$;
create temp table signed0 as select pg_temp.signed_app() h;
select ok(exists (select 1 from public.application_signatures where application_id = 'e5100000-0000-0000-0000-000000000002') and exists (select 1 from public.enrollment_application_versions where application_id = 'e5100000-0000-0000-0000-000000000002'), 'DYNAMIC-DOCUMENTS the application compared before and after is signed');
create function pg_temp.fv() returns integer language sql security definer as $$ select version from hr.sign_templates where id = (select id from dd) $$;
create function pg_temp.lbl() returns text language sql security definer as $$ select version_major || '.' || version_minor from hr.sign_templates where id = (select id from dd) $$;
create function pg_temp.save(p jsonb, v integer default null) returns jsonb language sql as $$ select public.document_form_save((select id from dd), coalesce(v, pg_temp.fv()), p, '{"file":"made-up.pdf","sha256":"ab","changes":["Added: x"]}') $$;
create function pg_temp.f(k text, l text, t text, r boolean, b text, o jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('key', k, 'label', l, 'type', t, 'required', r, 'by', b, 'step', 'study') || o $$;
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, data) values
 ('e5200000-0000-0000-0000-000000000001', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'd5100000-0000-0000-0000-000000000005', 'draft', '{"values":{"first_name":"Old"},"form":{"fields":{"added":[]}}}');
select ok((select data->'form'->'fields' = 'null' and (data->'form'->>'version')::int = pg_temp.fv() from public.enrollment_applications where id = 'e5200000-0000-0000-0000-000000000001'), 'DYNAMIC-DOCUMENTS a new application is pinned to the version in use, whatever was sent');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select pg_temp.save('{"added":[]}')$$, '42501', null, 'DYNAMIC-DOCUMENTS only an Admin publishes');
select throws_ok($$select public.document_form_state((select id from dd))$$, '42501', null, 'DYNAMIC-DOCUMENTS only an Admin reads the form');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is((pg_temp.save('{"removed":[],"changed":{},"added":[]}')->>'unchanged')::boolean, true, 'DYNAMIC-DOCUMENTS the same form makes no version');
select throws_ok($$select pg_temp.save('{"removed":["passport_number"],"names":{"passport_number":"Passport Number"}}')$$, '23514', '"Passport Number" cannot be removed: the CoE, the USI and government reporting need it.', 'DYNAMIC-DOCUMENTS a protected question stays, with the reason');
select throws_ok($$select pg_temp.save('{"changed":{"dob":{"required":false}}}')$$, '23514', null, 'DYNAMIC-DOCUMENTS a protected question is not made optional');
select throws_ok($$select pg_temp.save('{"changed":{"middle_name":{"required":true}}}')$$, '22023', null, 'DYNAMIC-DOCUMENTS a question the form cannot demand is not made required');
select throws_ok($$select pg_temp.save(jsonb_build_object('added', jsonb_build_array(pg_temp.f('x_fee', 'Fee', 'number', false, 'staff', '{"link":"tuition_fee"}'))))$$, '22023', null, 'DYNAMIC-DOCUMENTS never linked to money');
select throws_ok($$select pg_temp.save(jsonb_build_object('added', jsonb_build_array(pg_temp.f('first_name', 'Name', 'text', false, 'student'))))$$, '22023', null, 'DYNAMIC-DOCUMENTS a new question never takes the name of one of Skyline''s');
create temp table dd1 as select pg_temp.lbl() l;
select lives_ok($$select pg_temp.save(jsonb_build_object('added', jsonb_build_array(pg_temp.f('x_laptop', 'Own laptop?', 'yes_no', false, 'student'))))$$, 'DYNAMIC-DOCUMENTS 16 to 17: an optional question');
select is(pg_temp.lbl(), (select (split_part(l, '.', 1)::int + 1) || '.0' from dd1), 'DYNAMIC-DOCUMENTS a new field is a major version');
select lives_ok($$select pg_temp.save(jsonb_build_object('added', jsonb_build_array(pg_temp.f('x_laptop', 'Do you have a laptop?', 'yes_no', false, 'student'))))$$, 'DYNAMIC-DOCUMENTS new wording');
select is(pg_temp.lbl(), (select (split_part(l, '.', 1)::int + 1) || '.1' from dd1), 'DYNAMIC-DOCUMENTS wording is a minor version');
select throws_ok($$select pg_temp.save('{"added":[]}', pg_temp.fv() - 1)$$, '40001', null, 'DYNAMIC-DOCUMENTS the second editor is told, nothing is overwritten');
reset role;
select ok((select form_note->>'file' = 'made-up.pdf' and form_note->'changes' = '["Added: x"]' and form_note ? 'at' from hr.sign_templates where id = (select id from dd))
  and (select v.created_by = 'b5100000-0000-0000-0000-000000000004' and v.snapshot->'form'->'added'->0->>'key' = 'x_laptop' from hr.sign_template_versions v where v.template_id = (select id from dd) and v.version = pg_temp.fv()), 'DYNAMIC-DOCUMENTS the version records who, the file and the confirmed changes');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$select pg_temp.save(jsonb_build_object('removed', '["hear_about"]'::jsonb, 'added', jsonb_build_array(pg_temp.f('x_laptop', 'Do you have a laptop?', 'yes_no', true, 'student'), pg_temp.f('x_model', 'Which one?', 'text', true, 'student', '{"showIf":{"field":"x_laptop","equals":["Yes"]}}'),
  pg_temp.f('x_nick', 'Preferred name', 'text', false, 'student', '{"link":"preferred_name"}'), pg_temp.f('x_agent', 'Agent note', 'choice', true, 'agent', '{"choices":["A","B"]}'), pg_temp.f('x_slit', 'SLIT check', 'yes_no', true, 'staff'))))$$, 'DYNAMIC-DOCUMENTS required, conditional, agent and SLIT questions; one removed');
reset role;
select is((select data->'form'->'fields' from public.enrollment_applications where id = 'e5200000-0000-0000-0000-000000000001'), 'null'::jsonb, 'DYNAMIC-DOCUMENTS a started application keeps its version');
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, created_by, student_id, status, data) values
 ('e5200000-0000-0000-0000-000000000002', 'a5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001', 'd5100000-0000-0000-0000-000000000005', 'draft', '{"values":{"first_name":"New"}}');
create function pg_temp.prob(v jsonb) returns text language sql security definer as $$ select skyline_private.application_form_problem('e5200000-0000-0000-0000-000000000002', v) $$;
select is(pg_temp.prob('{}'), 'Answer "Do you have a laptop?": x_laptop', 'DYNAMIC-DOCUMENTS a required answer blocks submit on the server');
select is(pg_temp.prob('{"x_laptop":"Yes"}'), 'Answer "Which one?": x_model', 'DYNAMIC-DOCUMENTS a question shown by an answer is asked');
select is(pg_temp.prob('{"x_laptop":"No"}'), 'Answer "Agent note": x_agent', 'DYNAMIC-DOCUMENTS a question not shown is not asked');
select is(pg_temp.prob('{"x_laptop":"No","x_agent":"C"}'), 'Choose one of the answers for "Agent note": x_agent', 'DYNAMIC-DOCUMENTS only the listed choices');
select is(pg_temp.prob('{"x_laptop":"No","x_agent":"A"}'), '', 'DYNAMIC-DOCUMENTS all answered (SLIT''s own question does not hold the student)');
select ok((select def like '%application_form_problem%' and def like '%application_required_schema%' from orig_validate), 'DYNAMIC-DOCUMENTS submit checks the application''s own version');
select ok(not (skyline_private.application_required_schema('e5200000-0000-0000-0000-000000000002')::text like '%hear_about%') and skyline_private.application_required_schema('e5200000-0000-0000-0000-000000000001')::text like '%hear_about%', 'DYNAMIC-DOCUMENTS a removed question is asked on old applications only');
select is(skyline_private.application_required_schema('e5200000-0000-0000-0000-000000000001'), public.portal_required_schema(), 'DYNAMIC-DOCUMENTS Skyline''s form as it is: the same required questions');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select lives_ok($$select public.portal_save_draft_v2('e5200000-0000-0000-0000-000000000002', pg_temp.dv('e5200000-0000-0000-0000-000000000002'), '{"values":{"x_laptop":"No","x_nick":"Nic","x_agent":"A"}}')$$, 'DYNAMIC-DOCUMENTS the agent saves the answers');
select throws_ok($$select public.portal_save_draft_v2('e5200000-0000-0000-0000-000000000002', pg_temp.dv('e5200000-0000-0000-0000-000000000002'), '{"values":{},"form":{"fields":null}}')$$, '22023', null, 'DYNAMIC-DOCUMENTS a save never changes the version');
select throws_ok($$select public.application_staff_answers_save('e5200000-0000-0000-0000-000000000002', '{"x_slit":"Yes"}')$$, '42501', null, 'DYNAMIC-DOCUMENTS the agent cannot answer for SLIT');
select throws_ok($$select public.application_form_move('e5200000-0000-0000-0000-000000000001')$$, '42501', null, 'DYNAMIC-DOCUMENTS the agent cannot move an application');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000002');
select throws_ok($$select public.application_form_info('e5200000-0000-0000-0000-000000000002')$$, '42501', null, 'DYNAMIC-DOCUMENTS another student sees nothing of it');
select is((select count(*)::int from public.enrollment_applications where id = 'e5200000-0000-0000-0000-000000000002'), 0, 'DYNAMIC-DOCUMENTS another student cannot read the answers');
reset role;
select ok((select data->'values'->>'x_laptop' = 'No' and jsonb_array_length(data->'form'->'fields'->'added') = 5 from public.enrollment_applications where id = 'e5200000-0000-0000-0000-000000000002')
  and not exists (select 1 from public.enrollment_students s where s.details::text like '%x_laptop%'), 'DYNAMIC-DOCUMENTS the answers stay on the application and the version cannot be changed by a save');
select throws_ok($$update public.enrollment_applications set status = 'approved' where id = 'e5200000-0000-0000-0000-000000000002'$$, null, null, 'DYNAMIC-DOCUMENTS not approved before SLIT answers its question');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is(public.application_staff_answers_save('e5200000-0000-0000-0000-000000000002', '{"x_slit":"Yes","x_laptop":"Yes"}'), '{"x_slit":"Yes"}'::jsonb, 'DYNAMIC-DOCUMENTS SLIT answers only its own questions');
select ok((public.application_form_info('e5200000-0000-0000-0000-000000000001')->>'canMove')::boolean, 'DYNAMIC-DOCUMENTS an unsigned application can move');
reset role;
create temp table moved0 as select data->'values' v from public.enrollment_applications where id = 'e5200000-0000-0000-0000-000000000001';
select is(skyline_private.application_form_problem('e5200000-0000-0000-0000-000000000001', '{}'), '', 'DYNAMIC-DOCUMENTS before the move no new question is asked');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is((public.application_form_move('e5200000-0000-0000-0000-000000000001')->>'behind')::boolean, false, 'DYNAMIC-DOCUMENTS moved to the version in use');
reset role;
select is((select data->'values' from public.enrollment_applications where id = 'e5200000-0000-0000-0000-000000000001'), (select v from moved0), 'DYNAMIC-DOCUMENTS the move keeps every answer already given');
select is(skyline_private.application_form_problem('e5200000-0000-0000-0000-000000000001', '{"x_laptop":"No"}'), 'Answer "Agent note": x_agent', 'DYNAMIC-DOCUMENTS after the move only the missing answers are asked');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.application_form_move('e5100000-0000-0000-0000-000000000002')$$, '23514', null, 'DYNAMIC-DOCUMENTS a signed application never moves');
select lives_ok($$select public.signing_admin('template_restore', (select id from dd), jsonb_build_object('version', (select version from dd), 'expected_version', pg_temp.fv()))$$, 'DYNAMIC-DOCUMENTS an old version is brought back');
reset role;
select ok((select form is null and version > (select version from dd) and form_note->>'restoredFrom' = (select version::text from dd) from hr.sign_templates where id = (select id from dd)), 'DYNAMIC-DOCUMENTS restore: the form comes back with it, as a new version');
select ok((select jsonb_array_length(data->'form'->'fields'->'added') = 5 from public.enrollment_applications where id = 'e5200000-0000-0000-0000-000000000002'), 'DYNAMIC-DOCUMENTS a restore changes nothing already started');
-- a restore of an older version that lacks something Skyline needs is refused and names it; nothing changes
select is(pg_temp.signed_app(), (select h from signed0), 'DYNAMIC-DOCUMENTS a signed application is the same after new versions and a restore');
create temp table rb as select pg_temp.fv() v;
grant all on rb to authenticated;
set local session_replication_role = replica;
update hr.sign_template_versions set snapshot = jsonb_set(snapshot, '{form}', '{"removed":["passport_number"],"changed":{},"added":[]}') where template_id = (select id from dd) and version = (select v - 1 from rb);
update hr.sign_template_versions set snapshot = jsonb_set(jsonb_set(jsonb_set(snapshot, '{form}', 'null'), '{body_html}', '"<p>Made-up wording</p>"'), '{body}', '"Made-up wording"') where template_id = (select id from dd) and version = (select v - 2 from rb);
set local session_replication_role = origin;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.signing_admin('template_restore', (select id from dd), jsonb_build_object('version', (select v - 1 from rb), 'expected_version', pg_temp.fv()))$$, '23514', '"passport number" cannot be removed: the CoE, the USI and government reporting need it.', 'DYNAMIC-DOCUMENTS a restore without a protected question is refused and names it');
select throws_like($$select public.signing_admin('template_restore', (select id from dd), jsonb_build_object('version', (select v - 2 from rb), 'expected_version', pg_temp.fv()))$$, 'This version cannot be brought back: it has no %', 'DYNAMIC-DOCUMENTS a restore whose wording lacks a needed detail is refused and names it');
select is(pg_temp.fv(), (select v from rb), 'DYNAMIC-DOCUMENTS a refused restore makes no version');
reset role;
-- ENROLMENT-FORM-LOOK (20261226120000): version 1.0 comes back whole after a rebuild, although the rebuild gave the form a signer role it never had.
set local session_replication_role = replica;
update hr.sign_template_versions set snapshot = snapshot || '{"use_letterhead":false}' where template_id = (select id from dd) and version = (select version from dd); -- as on hosted: not on the shared letterhead
set local session_replication_role = origin;
create temp table lk as select (select v.version from hr.sign_template_versions v where v.template_id = (select id from dd) and v.version = (select version from dd)) v, (select v.snapshot from hr.sign_template_versions v where v.template_id = (select id from dd) and v.version = (select version from dd)) s;
grant all on lk to authenticated;
update hr.sign_templates set use_letterhead = false where id = (select id from dd);
update hr.sign_templates set roles = '[{"key":"signer1","label":"Signer","order":1,"required":true}]', header_html = '<p>Rebuilt header {{institute.name}}</p>', header_later_html = '<p>Rebuilt later header</p>',
  footer_html = '<p>Version 1.1 | Student Initial</p>', body_html = regexp_replace(body_html, ' style="[^"]*"', '', 'g'), version = version + 1 where id = (select id from dd);
insert into hr.sign_template_versions(template_id, version, snapshot, created_by) select id, version, to_jsonb(t), created_by from hr.sign_templates t where id = (select id from dd) on conflict do nothing;
create temp table lkv as select pg_temp.fv() v; grant all on lkv to authenticated;
-- an application started on the rebuilt version
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, status, student_name, student_email, data) select 'e5200000-0000-0000-0000-0000000000f1', agency_id, student_id, 'draft', 'ZZ Look', 'zz.look@example.test',
  jsonb_build_object('values', jsonb_build_object('hear_about', 'Agent'), 'form', jsonb_build_object('template', (select id from dd), 'version', (select v from lkv), 'label', '1.1')) from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002';
set local session_replication_role = origin;
select alike(skyline_private.application_form_parts('e5200000-0000-0000-0000-0000000000f1')->>'footer_html', '%Student Initial%', 'ENROLMENT-FORM-LOOK an application prints the version it was started on');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$select public.signing_admin('template_restore', (select id from dd), jsonb_build_object('version', (select v from lk), 'expected_version', pg_temp.fv()))$$, 'ENROLMENT-FORM-LOOK version 1.0 without a signer role can be brought back');
reset role;
select ok((select t.body_html is not distinct from l.s->>'body_html' and t.header_html is not distinct from l.s->>'header_html' and t.footer_html is not distinct from l.s->>'footer_html' and t.header_later_html is not distinct from l.s->>'header_later_html'
  and t.use_letterhead = coalesce((l.s->>'use_letterhead')::boolean, false) from hr.sign_templates t, lk l where t.id = (select id from dd)), 'ENROLMENT-FORM-LOOK the wording, the headers, the footer and the letterhead switch all come back');
select ok((select t.version = (select v from lkv) + 1 and exists (select 1 from hr.sign_template_versions v where v.template_id = t.id and v.version = (select v from lkv))
  and (select v.snapshot->>'footer_html' is not distinct from t.footer_html from hr.sign_template_versions v where v.template_id = t.id and v.version = t.version) from hr.sign_templates t where t.id = (select id from dd)), 'ENROLMENT-FORM-LOOK it is a new version; the rebuilt one is kept');
select alike(skyline_private.application_form_parts('e5200000-0000-0000-0000-0000000000f1')->>'footer_html', '%Student Initial%', 'ENROLMENT-FORM-LOOK a restore does not change the print of a started application');
create temp table lkd as select data - 'form' d from public.enrollment_applications where id = 'e5200000-0000-0000-0000-0000000000f1';
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$select public.application_form_move('e5200000-0000-0000-0000-0000000000f1')$$, 'ENROLMENT-FORM-LOOK an unsigned application moves to the version brought back');
reset role;
select ok((select data @> (select d from lkd) and status = 'draft' from public.enrollment_applications where id = 'e5200000-0000-0000-0000-0000000000f1'), 'ENROLMENT-FORM-LOOK its answers and its step are kept');
select is(skyline_private.application_form_parts('e5200000-0000-0000-0000-0000000000f1')->>'footer_html', (select s->>'footer_html' from lk), 'ENROLMENT-FORM-LOOK it now prints version 1.0');
select is(pg_temp.signed_app(), (select h from signed0), 'ENROLMENT-FORM-LOOK a signed application is not touched');
select ok('{{application.signatures}}' = any (hr.sign_template_needs(t)) and '{{application.declarations}}' = any (hr.sign_template_needs(t)) and not exists (select 1 from unnest(hr.sign_template_needs(t)) n where n like 'signer role %'), 'ENROLMENT-FORM-LOOK its signatures and declarations are still needed') from hr.sign_templates t where t.id = (select id from dd);
-- LETTER-CLEANUP (20261226130000): an application without a recorded form version prints the one of its time.
set local session_replication_role = replica;
update hr.sign_template_versions set created_at = now() - interval '30 days' where template_id = (select id from dd) and version = (select v from lk);
update hr.sign_template_versions set created_at = now() - interval '1 day' where template_id = (select id from dd) and version = (select v from lkv);
insert into public.enrollment_applications(id, agency_id, student_id, status, student_name, student_email, data, created_at) select 'e5200000-0000-0000-0000-0000000000f2', agency_id, student_id, 'completed', 'ZZ Old', 'zz.old@example.test', '{"values":{"hear_about":"Agent"}}', now() - interval '20 days'
  from public.enrollment_applications where id = 'e5100000-0000-0000-0000-000000000002';
set local session_replication_role = origin;
select is((skyline_private.application_form_parts('e5200000-0000-0000-0000-0000000000f2')->>'body_html'), (select s->>'body_html' from lk), 'LETTER-CLEANUP an old application without a record prints the form in use when it started');
insert into public.application_form_used(application_id, version, template_id, template_version, template_name, title, body_html) select 'e5200000-0000-0000-0000-0000000000f2', 0, (select id from dd), v, 'ZZ', 'ZZ', '<p>x</p>' from lkv;
select is((skyline_private.application_form_parts('e5200000-0000-0000-0000-0000000000f2')->>'version')::integer, (select v from lkv), 'LETTER-CLEANUP a recorded version is the one printed');
-- LETTER-CLEANUP: an earlier version of every kind of document can be brought back; a protected detail that is missing is named.
create temp table rk(cat text, kind text, v1 text, v2 text, miss text); grant all on rk to authenticated;
insert into rk
 select c, 'text', '<p>{{letter.student_name}} {{letter.request_details}} {{letter.attendance_percent}} {{letter.address}} {{letter.break_start}} {{letter.break_end}} {{letter.units_record}}</p>', '<p>{{letter.student_name}} {{letter.request_details}} {{letter.attendance_percent}} {{letter.address}} {{letter.break_start}} {{letter.break_end}} {{letter.units_record}} {{letter.signatory_signature|h36}} {{letter.course_code}}</p>', '{{letter.student_name}}'
   from unnest(array['attendance_letter', 'bank_address_letter', 'enrolment_letter', 'holiday_letter', 'leave_letter', 'other_letter', 'transcript_letter']) c
 union all values ('completion_letter', 'text', '<p>{{completion.student_name}} {{completion.completion_date}}</p>', '<p>{{completion.student_name}} {{completion.completion_date}} {{completion.signatory_signature|h36}}</p>', '{{completion.student_name}}'),
  ('scholarship_letter', 'text', '<p>{{student.full_name}} {{scholarship.amount}}</p>', '<p>{{student.full_name}} {{scholarship.amount}} {{scholarship.schedule}}</p>', '{{scholarship.amount}}'),
  ('student_offer_letter', 'text', '<p>{{student.full_name}} {{course.code_and_name}} {{course.start_date}} {{fees.total}} {{fees.tuition}} {{fees.deposit}}</p>', '<p>{{student.full_name}} {{course.code_and_name}} {{course.start_date}} {{fees.total}} {{fees.tuition}} {{fees.deposit}} {{fees.scholarship_amount}} {{offer.late_fee}}</p>', '{{fees.total}}'),
  ('offer_letter', 'text', '<p>{{employee_full_name}} {{job_title}} {{pay_rate}} {{start_date}}</p>', '<p>{{employee_full_name}} {{job_title}} {{pay_rate}} {{start_date}} {{employee_address}}</p>', '{{employee_full_name}}'),
  ('agency_agreement', 'text', '<p>{{agency.name}} {{extension.until}}</p>', '<p>{{agency.name}} {{extension.until}} {{agency.admin_email}}</p>', '{{extension.until}}'),
  ('offer_email', 'email', '<p>{{first_name}} {{signing_link}}</p>', '<p>{{first_name}} {{signing_link}} {{link_expiry}}</p>', '{{signing_link}}'),
  ('other', 'pdf', null, null, 'a signature field for signer1');
create function pg_temp.restore_kind(r rk) returns text language plpgsql security definer as $$
declare v_id uuid := gen_random_uuid(); v_f jsonb := '[{"type":"signature","role":"signer1","page":1,"x":0.1,"y":0.1,"w":0.3,"h":0.05,"required":true,"label":"Sign"}]'; o text; n int;
begin
  insert into hr.sign_templates(id, name, title, created_by, kind, category, body, body_html, fields, source_path, source_hash, source_pages, status, roles, subject, header_html, footer_html)
  values (v_id, 'ZZ restore ' || r.cat, 'ZZ', 'b5100000-0000-0000-0000-000000000004', r.kind, r.cat, case when r.kind = 'text' then 'x' when r.kind = 'email' then 'x' end, r.v1, case when r.kind = 'pdf' then v_f else '[]' end, case when r.kind = 'pdf' then 'templates/' || v_id || '/zz.pdf' end, case when r.kind = 'pdf' then repeat('d', 64) end, case when r.kind = 'pdf' then 1 end,
    'active', '[{"key":"signer1","label":"Signer","order":1,"required":true}]', case when r.kind = 'email' then 'ZZ' end, case when r.kind = 'text' and r.cat <> 'offer_letter' then '<p>first header</p>' end, case when r.kind = 'text' and r.cat <> 'offer_letter' then '<p>first footer</p>' end);
  -- the first version was never stored: saving the next one stores it
  update hr.sign_templates set body_html = r.v2, header_html = case when header_html is not null then '<p>second header</p>' end, footer_html = case when footer_html is not null then '<p>second footer | Page {{page.number}}</p>' end, title = 'ZZ 2', version = 2 where id = v_id;
  insert into hr.sign_template_versions(template_id, version, snapshot) select id, version, to_jsonb(t) from hr.sign_templates t where id = v_id;
  perform public.signing_admin('template_restore', v_id, '{"version":1,"expected_version":2}');
  select concat_ws('/', version, status, title = 'ZZ', body_html is not distinct from r.v1, coalesce(header_html, '<p>first header</p>') = '<p>first header</p>', coalesce(footer_html, '<p>first footer</p>') = '<p>first footer</p>') into o from hr.sign_templates where id = v_id;
  -- a version without the protected detail
  update hr.sign_template_versions set snapshot = case when r.kind = 'pdf' then jsonb_set(snapshot, '{fields}', '[]') else jsonb_set(snapshot, '{body_html}', to_jsonb(replace(r.v1, r.miss, 'nobody'))) end where template_id = v_id and version = 2;
  begin perform public.signing_admin('template_restore', v_id, '{"version":2,"expected_version":3}'); o := o || ' NOT REFUSED';
  exception when check_violation then o := o || case when position(r.miss in sqlerrm) > 0 and sqlerrm like 'This version cannot be brought back%' then ' named' else ' ' || sqlerrm end; end;
  select count(*) into n from hr.sign_templates where id = v_id and version = 3 and title = 'ZZ';
  return o || case when n = 1 then ' unchanged' else ' CHANGED' end;
end $$;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select is(pg_temp.restore_kind(r), '3/active/t/t/t/t named unchanged', 'LETTER-CLEANUP restore: ' || r.cat) from rk r;
reset role;
select ok(hr.document_restore_reason('text', 'consent_form', 'signer role signer1') <> '' and hr.document_restore_reason('text', 'attendance_letter', 'signer role signer1') = '', 'LETTER-CLEANUP a signer is protected only on a document that is signed');
-- saving in the editor keeps its own rule, also right after a restore
create temp table rs as select id from hr.sign_templates where name = 'ZZ restore attendance_letter';
select throws_like($$update hr.sign_templates set body_html = '<p>{{letter.student_name}}</p>', version = version + 1 where id = (select id from rs)$$, 'This document is in use: the new version leaves out %', 'LETTER-CLEANUP saving without a detail is still refused after a restore');
update hr.sign_templates set footer_html = '<p>Page {{page.number}} of {{page.total}} {{institute.phone}}</p>', version = version + 1 where id = (select id from rs);
select is((select version_minor from hr.sign_templates where id = (select id from rs)) > 0, true, 'LETTER-CLEANUP a change of letterhead details is a minor version');
select is(hr.document_detail_reason('[Total Pages]') || hr.document_detail_reason('[Page Number]'), '', 'LETTER-CLEANUP page numbers written the older way are page numbers, not an amount (MULTI-TENANT)');
-- a version with a detail Skyline cannot fill is refused, not archived
set local session_replication_role = replica;
insert into hr.sign_template_versions(template_id, version, snapshot) select t.id, 99, to_jsonb(t) || jsonb_build_object('body_html', replace(t.body_html, '</p>', ' {{student.shoe_size}}</p>')) from hr.sign_templates t where name = 'ZZ restore student_offer_letter';
set local session_replication_role = origin;
create temp table ro as select id from hr.sign_templates where name = 'ZZ restore student_offer_letter'; grant all on ro, rs to authenticated;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_like($$select public.signing_admin('template_restore', (select id from ro), '{"version":99}')$$, 'This version cannot be brought back: Skyline cannot fill %shoe_size%', 'LETTER-CLEANUP a version Skyline cannot fill is refused and names the detail');
reset role;
select is((select status from hr.sign_templates where id = (select id from ro)), 'active', 'LETTER-CLEANUP the letter in use stays in use');
-- PRINTED-VERSION (20261226140000): the version a document prints is a detail, filled with the version it is made from.
select is(hr.document_version_detail('<p>LETTER  |  Version 1.1  |  Page {{page.number}}</p>'), '<p>LETTER  |  Version {{document.version}}  |  Page {{page.number}}</p>', 'PRINTED-VERSION a typed number becomes the detail, nothing else changes');
select is(hr.document_version_detail('A · Version Oct 2024 · B'), 'A · Version {{document.version}} · B', 'PRINTED-VERSION a typed month and year too');
select is(hr.document_version_detail('<b>Version</b> <i>JAN 2026</i>'), '<b>Version</b> <i>{{document.version}}</i>', 'PRINTED-VERSION also across formatting');
select is(hr.document_version_detail('Act 2000 (or most recent version of this Act), agreement (version {{agreement.version}}), RTO 45989 | CRICOS 04114B | ABN 20 643 760 721'), 'Act 2000 (or most recent version of this Act), agreement (version {{agreement.version}}), RTO 45989 | CRICOS 04114B | ABN 20 643 760 721', 'PRINTED-VERSION other words and numbers stay');
select is(public.letter_template_unmapped('{{document.version}}'), '{}'::text[], 'PRINTED-VERSION letters know the detail');
select ok(public.letter_standard_footer('T') like '%T  |  Version {{document.version}}  |%', 'PRINTED-VERSION the standard footer prints the detail');
create temp table pv(cat text, body text); grant all on pv to authenticated;
insert into pv values ('student_offer_letter', '<p>{{student.full_name}} {{course.code_and_name}} {{course.start_date}} {{fees.total}} {{fees.tuition}} {{fees.deposit}}</p>'), ('application_form', '<p>{{application.answers}} {{application.declarations}} {{application.signatures}}</p>');
create temp table pw(cat text, step text, id uuid, l text, foot text, st text); grant all on pw to authenticated;
create function pg_temp.pv_run(c text, b text) returns void language plpgsql security definer as $$
declare v_id uuid; r record; d jsonb;
begin
  d := jsonb_build_object('name', 'ZZ printed ' || c, 'title', 'ZZ', 'kind', 'text', 'category', c, 'audience', 'student', 'body_html', b, 'body', 'x', 'header_html', '<p>head</p>', 'footer_html', '<p>ZZ  |  Version 1.0  |  Page {{page.number}}</p>',
    'signing_mode', 'sequential', 'expiry_days', 30, 'reminder_days', 0, 'roles', '[{"key":"signer1","label":"Signer","order":1,"required":true}]'::jsonb, 'fields', '[]'::jsonb);
  v_id := (public.signing_admin('template_save', null, d)->>'id')::uuid;
  d := d || jsonb_build_object('footer_html', hr.document_version_detail(d->>'footer_html'));
  perform public.signing_admin('template_save', v_id, d); insert into pw select c, 'detail', v_id, version_major || '.' || version_minor, (hr.document_printed(t)).footer_html, status from hr.sign_templates t where id = v_id;
  perform public.signing_admin('template_save', v_id, d || jsonb_build_object('header_html', '<p>new head</p>')); insert into pw select c, 'new version', v_id, version_major || '.' || version_minor, (hr.document_printed(t)).footer_html, status from hr.sign_templates t where id = v_id;
  perform public.signing_admin('template_restore', v_id, '{"version":1}'); insert into pw select c, 'restored', v_id, version_major || '.' || version_minor, (hr.document_printed(t)).footer_html, status from hr.sign_templates t where id = v_id;
  insert into pw select c, 'stored ' || version, v_id, version_major || '.' || version_minor, hr.document_printed(snapshot)->>'footer_html', '' from hr.sign_template_versions where template_id = v_id;
end $$;
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select lives_ok($$ select pg_temp.pv_run(cat, body) from pv $$, 'PRINTED-VERSION save, save again, restore');
select is((select string_agg(l || '=' || foot, ' ' order by l) from pw where cat = c and step in ('detail', 'new version', 'restored')),
  '1.1=<p>ZZ  |  Version 1.1  |  Page {{page.number}}</p> 1.2=<p>ZZ  |  Version 1.2  |  Page {{page.number}}</p> 1.3=<p>ZZ  |  Version 1.3  |  Page {{page.number}}</p>', 'PRINTED-VERSION each version prints its own number, always a minor step: ' || c) from unnest(array['student_offer_letter', 'application_form']) c;
select is((select string_agg(foot, '' order by step) from pw where cat = c and step like 'stored%'),
  '<p>ZZ  |  Version 1.0  |  Page {{page.number}}</p><p>ZZ  |  Version 1.1  |  Page {{page.number}}</p><p>ZZ  |  Version 1.2  |  Page {{page.number}}</p><p>ZZ  |  Version 1.3  |  Page {{page.number}}</p>', 'PRINTED-VERSION made from an older version prints that version: ' || c) from unnest(array['student_offer_letter', 'application_form']) c;
select is((select x->>'footerHtml' from jsonb_array_elements(public.letter_templates()) x where x->>'id' = (select id::text from pw where cat = 'student_offer_letter' limit 1)), '<p>ZZ  |  Version 1.3  |  Page {{page.number}}</p>', 'PRINTED-VERSION the offer letter staff send prints it');
reset role;
select is((select footer_html from hr.sign_templates where id = (select id from pw where cat = 'student_offer_letter' limit 1)), '<p>ZZ  |  Version {{document.version}}  |  Page {{page.number}}</p>', 'PRINTED-VERSION a restored version keeps the detail, not its old typed number');
select is(hr.sign_template_details(t), hr.sign_template_details(u), 'PRINTED-VERSION adding or removing it changes no details'), is(hr.sign_template_needs(t), hr.sign_template_needs(u), 'PRINTED-VERSION nor what a version needs')
  from (select (jsonb_populate_record(x, '{"footer_html":"<p>{{document.version}}</p>"}')).* from hr.sign_templates x where id = (select id from pw limit 1)) t, (select (jsonb_populate_record(x, '{"footer_html":"<p>-</p>"}')).* from hr.sign_templates x where id = (select id from pw limit 1)) u;
-- the enrolment form: an application prints the version it was started with, before and after a newer version
set local session_replication_role = replica;
update hr.sign_templates set footer_html = '<p>Version {{document.version}}</p>', use_letterhead = false where id = (select id from dd);
update hr.sign_template_versions set snapshot = snapshot || '{"footer_html":"<p>Version {{document.version}}</p>","use_letterhead":false}' where template_id = (select id from dd);
create temp table pf as select a.id, v.version, v.version_major || '.' || v.version_minor l from public.enrollment_applications a, hr.sign_template_versions v where a.id = 'e5200000-0000-0000-0000-0000000000f2' and v.template_id = (select id from dd) and v.version in ((select v from lk), (select version from hr.sign_templates where id = (select id from dd)));
set local session_replication_role = origin;
create function pg_temp.form_foot(n integer) returns text language plpgsql as $$ begin
  update public.application_form_used set template_version = n where application_id = 'e5200000-0000-0000-0000-0000000000f2'; return skyline_private.application_form_parts('e5200000-0000-0000-0000-0000000000f2')->>'footer_html'; end $$;
select is(pg_temp.form_foot(version), '<p>Version ' || l || '</p>', 'PRINTED-VERSION an application prints the form version it was made from: ' || l) from pf order by version;
-- an uploaded PDF is left as it is
select is((hr.document_printed(t)).title, 'V {{document.version}}', 'PRINTED-VERSION an uploaded PDF is not touched') from (select (jsonb_populate_record(null::hr.sign_templates, '{"kind":"pdf","title":"V {{document.version}}","version":3}')).*) t;
-- DYNAMIC-DOCUMENTS release 3 (20261226100000): the agent application form, the agreement and the referee form on the same engine.
reset role;
delete from hr.sign_templates where system_key in ('agent_application_form', 'agent_agreement', 'agent_referee_check_form');
insert into hr.sign_templates(id, name, title, created_by, kind, category, system_key, source_path, source_hash, source_pages, fields, body_html) values
 ('e6100000-0000-0000-0000-000000000001', 'ZZ Agent form', 'Agent form', 'b5100000-0000-0000-0000-000000000004', 'pdf', 'other', 'agent_application_form', 'templates/e6100000-0000-0000-0000-000000000001/zz.pdf', repeat('a', 64), 2, '[]', null),
 ('e6100000-0000-0000-0000-000000000002', 'ZZ Agreement', 'Agreement', 'b5100000-0000-0000-0000-000000000004', 'pdf', 'agency_agreement', 'agent_agreement', 'templates/e6100000-0000-0000-0000-000000000002/zz.pdf', repeat('b', 64), 13, '[]', null),
 ('e6100000-0000-0000-0000-000000000003', 'ZZ Referee', 'Referee', 'b5100000-0000-0000-0000-000000000004', 'pdf', 'other', 'agent_referee_check_form', 'templates/e6100000-0000-0000-0000-000000000003/zz.pdf', repeat('c', 64), 1, '[]', null);
insert into hr.sign_template_versions(template_id, version, snapshot, created_by, version_major, version_minor) select id, version, to_jsonb(t), created_by, 1, 0 from hr.sign_templates t where id::text like 'e6100000%' on conflict do nothing;
create function pg_temp.tv(n integer) returns integer language sql security definer as $$ select version from hr.sign_templates where id = ('e6100000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.asave(n integer, p jsonb) returns jsonb language sql as $$ select public.document_form_save(('e6100000-0000-0000-0000-00000000000' || n)::uuid, pg_temp.tv(n), p, '{"changes":["x"]}') $$;
create function pg_temp.af(k text, l text, t text, r boolean, b text default 'agent', o jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('key', k, 'label', l, 'type', t, 'required', r, 'by', b, 'step', 'agency') || o $$;
insert into public.agents(id, business_id, full_name, email, status) values ('e6200000-0000-0000-0000-000000000001', 'a5100000-0000-0000-0000-000000000001', 'Zz Contact', 'zz.contact@example.test', 'Active');
insert into hr.sign_requests(id, title, recipient_name, recipient_email, original_path, original_hash, state, created_by, reference, subject_type, subject_id)
 select ('e6300000-0000-0000-0000-00000000000' || n)::uuid, 'ZZ', 'Zz Contact', 'zz.contact@example.test', 'e6300000-0000-0000-0000-00000000000' || n || '/original.pdf', repeat('d', 64), case n when 2 then 'draft' else 'sent' end, 'b5100000-0000-0000-0000-000000000004', 'ZZ-DD-' || n, 'agent', 'e6200000-0000-0000-0000-000000000001' from generate_series(1, 2) n;
insert into hr.sign_recipients(id, request_id, name, email, state) select ('e6400000-0000-0000-0000-00000000000' || n)::uuid, ('e6300000-0000-0000-0000-00000000000' || n)::uuid, 'Zz Contact', 'zz.contact@example.test', case n when 2 then 'pending' else 'sent' end from generate_series(1, 2) n;
insert into public.agency_onboarding(id, agency_id, agent_id, form_pages, stage, combined, application_request_id, request_id, sent_values)
 values ('e6500000-0000-0000-0000-000000000001', 'a5100000-0000-0000-0000-000000000001', 'e6200000-0000-0000-0000-000000000001', 2, 'application_sent', true, 'e6300000-0000-0000-0000-000000000001', 'e6300000-0000-0000-0000-000000000001', '{"agent_abn":"1"}');
insert into public.agency_onboarding_drafts(request_id, recipient_id, draft) values ('e6300000-0000-0000-0000-000000000001', 'e6400000-0000-0000-0000-000000000001', '{"answers":{"staff_count":"7"}}');
select ok((select documents ?& array['agent_application_form', 'agent_agreement', 'agent_referee_check_form'] from public.agency_onboarding where id = 'e6500000-0000-0000-0000-000000000001'), 'DYNAMIC-DOCUMENTS agents: an onboarding remembers the versions it was sent with');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select pg_temp.asave(1, '{"added":[]}')$$, '42501', null, 'DYNAMIC-DOCUMENTS agents: only an Admin publishes');
select throws_ok($$select public.agency_onboarding_move_get('e6500000-0000-0000-0000-000000000001')$$, '42501', null, 'DYNAMIC-DOCUMENTS agents: an agent cannot move an application');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select pg_temp.asave(1, '{"removed":["agent_abn"],"names":{"agent_abn":"ABN"}}')$$, '23514', '"ABN" cannot be removed: the agreement, the register check and commission need it.', 'DYNAMIC-DOCUMENTS agents: a protected question stays, with the reason');
select throws_ok($$select pg_temp.asave(2, '{"removed":["agent_territory"]}')$$, '23514', null, 'DYNAMIC-DOCUMENTS agents: the agreement keeps its own fields');
select throws_ok($$select pg_temp.asave(3, jsonb_build_object('added', jsonb_build_array(pg_temp.af('x_a', 'A', 'text', true, 'staff'))))$$, '22023', null, 'DYNAMIC-DOCUMENTS agents: only the referee fills in the referee form');
select throws_ok($$select pg_temp.asave(2, jsonb_build_object('added', jsonb_build_array(pg_temp.af('x_a', 'A', 'file', true))))$$, '22023', null, 'DYNAMIC-DOCUMENTS agents: a file is asked on the application form only');
select throws_ok($$select pg_temp.asave(1, jsonb_build_object('added', jsonb_build_array(pg_temp.af('x_a', 'A', 'text', true, 'student'))))$$, '22023', null, 'DYNAMIC-DOCUMENTS agents: a student never fills in an agent form');
select lives_ok($$select pg_temp.asave(1, jsonb_build_object('removed', '["agent_fax"]'::jsonb, 'changed', '{"agent_website":{"label":"Web address"}}'::jsonb,
  'printed', jsonb_build_object('source', repeat('a', 64), 'spots', '[{"name":"agent_fax","page":1,"x":0.5,"y":0.4,"w":0.1,"h":0.01,"color":"#c0c0c0"},{"name":"agent_abn","page":1,"x":0.5,"y":0.4,"w":0.1,"h":0.01,"color":"#c0c0c0"}]'::jsonb),
  'added', jsonb_build_array(pg_temp.af('x_insured', 'Insured?', 'yes_no', true), pg_temp.af('x_policy', 'Policy number', 'number', true, 'agent', '{"showIf":{"field":"x_insured","equals":["Yes"]}}'), pg_temp.af('x_region', 'Region', 'choice', true, 'staff', '{"choices":["A","B"]}'))))$$, 'DYNAMIC-DOCUMENTS agents: added, removed and renamed questions');
reset role;
select is((select jsonb_array_length(form->'printed'->'spots') from hr.sign_templates where id = 'e6100000-0000-0000-0000-000000000001'), 1, 'DYNAMIC-DOCUMENTS agents: only the words of a changed question are ever covered');
select ok((select (x->>'version')::int < pg_temp.tv(1) and x->'form' = 'null' from jsonb_array_elements(skyline_private.agency_onboarding_documents_of('e6500000-0000-0000-0000-000000000001')) x where x->>'systemKey' = 'agent_application_form')
  and (select jsonb_array_length(x->'form'->'added') = 3 from jsonb_array_elements(skyline_private.agency_onboarding_documents_of(null)) x where x->>'systemKey' = 'agent_application_form'), 'DYNAMIC-DOCUMENTS agents: one already sent keeps its version, a new one takes the current');
-- the answers are checked at the signature
update hr.sign_requests set form = (select form from hr.sign_templates where id = 'e6100000-0000-0000-0000-000000000001') where id = 'e6300000-0000-0000-0000-000000000002';
insert into hr.sign_fields(id, request_id, recipient_id, type, page, x, y, w, h, required, label, key) select ('e6600000-0000-0000-0000-00000000000' || n)::uuid, 'e6300000-0000-0000-0000-000000000002', 'e6400000-0000-0000-0000-000000000002', 'text', 3, 0.1, 0.1, 0.1, 0.1, false, k, k from unnest(array['x_insured', 'x_policy']) with ordinality u(k, n);
create function pg_temp.ap(a text, b text) returns text language sql as $$ select hr.sign_added_problem('e6300000-0000-0000-0000-000000000002', 'e6400000-0000-0000-0000-000000000002', jsonb_build_object('e6600000-0000-0000-0000-000000000001', a, 'e6600000-0000-0000-0000-000000000002', b)) $$;
select ok(pg_temp.ap('', '') like '%Insured?%', 'DYNAMIC-DOCUMENTS agents: a required answer blocks the signature on the server');
select ok(pg_temp.ap('Yes', '') like '%Policy number%' and pg_temp.ap('Yes', 'abc') like '%Policy number%', 'DYNAMIC-DOCUMENTS agents: a question shown by an answer is asked and checked');
select is(pg_temp.ap('No', '') || pg_temp.ap('Yes', '12'), '', 'DYNAMIC-DOCUMENTS agents: complete answers pass');
select throws_ok($$insert into hr.sign_fields(request_id, recipient_id, type, page, x, y, w, h, label, key, value) values ('e6300000-0000-0000-0000-000000000002', 'e6400000-0000-0000-0000-000000000002', 'text', 1, 0.1, 0.1, 0.1, 0.1, 'a', 'agent_abn', repeat('x', 501))$$, '23514', null, 'DYNAMIC-DOCUMENTS agents: Skyline''s own answers keep their length');
-- moving an unsigned one
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select ok((select (v->>'behind')::boolean and (v->>'canMove')::boolean and v->'draft'->'answers'->>'staff_count' = '7' from (select public.agency_onboarding_move_get('e6500000-0000-0000-0000-000000000001') v) q), 'DYNAMIC-DOCUMENTS agents: an unsigned application can move');
select lives_ok($$select public.agency_onboarding_move('e6500000-0000-0000-0000-000000000001', 'e6300000-0000-0000-0000-000000000002', '{"form_pages":3,"values":{"agent_abn":"1","staff_count":"7"}}')$$, 'DYNAMIC-DOCUMENTS agents: it moves to the current versions');
reset role;
select ok((select application_request_id = 'e6300000-0000-0000-0000-000000000002' and stage = 'application_sent' and status = 'sent' and form_pages = 3 and (documents->>'agent_application_form')::int = pg_temp.tv(1) from public.agency_onboarding where id = 'e6500000-0000-0000-0000-000000000001')
  and (select state = 'void' and token_hash is null from hr.sign_requests where id = 'e6300000-0000-0000-0000-000000000001') and (select draft->'answers'->>'staff_count' = '7' from public.agency_onboarding_drafts where request_id = 'e6300000-0000-0000-0000-000000000002'), 'DYNAMIC-DOCUMENTS agents: the answers go with it, the old link stops, the onboarding stays open');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select public.agency_onboarding_move('e6500000-0000-0000-0000-000000000001', 'e6300000-0000-0000-0000-000000000002', '{}')$$, null, null, 'DYNAMIC-DOCUMENTS agents: one on the current version does not move');
-- DYNAMIC-DOCUMENTS release 4 (20261226110000): written documents ask staff for a value Skyline does not have.
reset role;
insert into hr.sign_templates(id, name, title, created_by, kind, category, audience, body, body_html) values
 ('e7100000-0000-0000-0000-000000000001', 'ZZ Contract', 'Contract', 'b5100000-0000-0000-0000-000000000004', 'text', 'other', 'any', 'Dear {{full_name}}', '<p>Dear {{full_name}},</p><p>Yours sincerely</p>'),
 ('e7100000-0000-0000-0000-000000000002', 'ZZ Staff offer', 'Offer', 'b5100000-0000-0000-0000-000000000004', 'text', 'offer_letter', 'employee', 'x', '<p>Dear {{first_name}}, your desk is {{x_desk_number}}.</p>');
insert into hr.sign_template_versions(template_id, version, snapshot, created_by, version_major, version_minor) select id, version, to_jsonb(t), created_by, 1, 0 from hr.sign_templates t where id::text like 'e7100000%' on conflict do nothing;
create function pg_temp.lsave(p jsonb, h text) returns jsonb language sql as $$ select public.document_form_save('e7100000-0000-0000-0000-000000000001', (public.document_form_state('e7100000-0000-0000-0000-000000000001')->>'version')::int, p, '{"changes":["x"]}', jsonb_build_object('html', h, 'text', 'x')) $$;
create function pg_temp.lq(k text, l text, t text, o jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('added', jsonb_build_array(jsonb_build_object('key', k, 'label', l, 'type', t, 'required', false, 'by', 'staff', 'step', 'after 1') || o)) $$;
select is((select form->'added'->0->>'label' from hr.sign_templates where id = 'e7100000-0000-0000-0000-000000000002'), 'Desk number', 'DYNAMIC-DOCUMENTS letters: a value written as a question in the wording gets its question');
select throws_ok($$update hr.sign_templates set body_html = '<p>{{x_desk_number}}</p>' where category = 'scholarship_letter'$$, '23514', null, 'DYNAMIC-DOCUMENTS letters: a letter Skyline makes by itself asks nothing');
select is(hr.template_problem('offer_letter', 'x', '<p>{{x_desk_number}}</p>'), null, 'DYNAMIC-DOCUMENTS letters: a staff offer may ask a question');
select ok(hr.template_problem('rejection', 'x', '<p>{{x_desk_number}}</p>') is not null, 'DYNAMIC-DOCUMENTS letters: an email never asks one');
select is(public.letter_template_unmapped('<p>{{x_desk_number}} {{desk}}</p>')::text like '%x_desk_number%', false, 'DYNAMIC-DOCUMENTS letters: a question is not an unknown value');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000001');
select throws_ok($$select pg_temp.lsave(pg_temp.lq('x_bay', 'Bay', 'number'), '<p>{{x_bay}}</p>')$$, '42501', null, 'DYNAMIC-DOCUMENTS letters: only an Admin publishes');
select pg_temp.as_user('b5100000-0000-0000-0000-000000000004');
select throws_ok($$select pg_temp.lsave(pg_temp.lq('x_bay', 'Bay', 'file'), '<p>{{x_bay}}</p>')$$, '22023', null, 'DYNAMIC-DOCUMENTS letters: no file or signature is asked of staff');
select throws_ok($$select pg_temp.lsave(pg_temp.lq('x_bay', 'Bay', 'number', '{"by":"student"}'), '<p>{{x_bay}}</p>')$$, '22023', null, 'DYNAMIC-DOCUMENTS letters: only staff answer');
select throws_ok($$select pg_temp.lsave(pg_temp.lq('x_bay', 'Bay', 'number'), '<p>Dear {{full_name}},</p>')$$, '22023', null, 'DYNAMIC-DOCUMENTS letters: a question must stand in the wording');
select throws_ok($$select pg_temp.lsave('{"removed":["{{full_name}}"]}', '<p>x</p>')$$, '23514', null, 'DYNAMIC-DOCUMENTS letters: what Skyline fills is not removed here');
select is(pg_temp.lsave(pg_temp.lq('x_bay', 'Bay', 'number'), '<p>Dear {{full_name}},</p><p><strong>Bay:</strong> {{x_bay}}</p><p>Yours sincerely</p>')->>'label', '2.0', 'DYNAMIC-DOCUMENTS letters: a new question is a major version, wording and question together');
select is(pg_temp.lsave(pg_temp.lq('x_bay', 'Bay', 'number'), '<p>Dear {{full_name}},</p><p>{{x_bay}}</p>')->>'unchanged', 'true', 'DYNAMIC-DOCUMENTS letters: the same questions make no version');
select ok((select t->'form'->'added'->0->>'required' = 'true' and t->>'body_html' like '%{{x_bay}}%' from jsonb_array_elements(public.signing_admin('list')->'templates') t where t->>'id' = 'e7100000-0000-0000-0000-000000000001'), 'DYNAMIC-DOCUMENTS letters: a letter''s question must always be answered');
reset role;
select is(hr.letter_answers((select form from hr.sign_templates where id = 'e7100000-0000-0000-0000-000000000001'), '{}')->>'labels', '["Bay"]', 'DYNAMIC-DOCUMENTS letters: an open question is named');
select throws_ok($$select hr.letter_answers((select form from hr.sign_templates where id = 'e7100000-0000-0000-0000-000000000001'), '{"x_bay":"abc"}')$$, '22023', null, 'DYNAMIC-DOCUMENTS letters: a wrong answer is refused');
select is(hr.letter_answers('{"added":[{"key":"x_day","label":"Day","type":"date","required":true}]}', '{"x_day":"2027-02-15"}')->'values'->'x_day'->>'value', '15/02/2027', 'DYNAMIC-DOCUMENTS letters: a date prints the Australian way');
update hr.sign_templates set body_html = '<p>Dear {{full_name}},</p>', body = 'x' where id = 'e7100000-0000-0000-0000-000000000001';
select is((select form from hr.sign_templates where id = 'e7100000-0000-0000-0000-000000000001'), null, 'DYNAMIC-DOCUMENTS letters: a question taken out of the wording is asked no more');
reset role;
select * from finish();
rollback;
