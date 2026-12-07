-- NAT-TEST-EXCLUDE + ENROL-LINKS-APPLICATION + USI-VERIFIED-PLACEMENT + QUALIFICATION-CANCEL-OUTCOMES + QUALIFICATION-NO-REOPEN
-- + RECORD-INDUCTION + PAYMENT-PLANS write log (owner, 2026-12-07: "fix all of it in one release").
-- 1. NAT files leave out TEST enrolments, by explicit flags only: the enrolment's application is TEST, or (no application linked) the
--    student is TEST. New flag enrollment_students.is_test: set from the student's applications (all TEST), or by an Admin / RTO Manager
--    with a reason (student_set_test, audit-logged), refused while the student has a real application. A client with both TEST and real
--    applications keeps the real enrolments and is flagged by avetmiss_nat_problems.
-- 2. Enrol in batch (intake_enrol_student) stores the open application for the course on the Qualification; two are refused.
--    SK00000225's Qualification b948594a is linked to its application 4564251f.
-- 3. A student who came through a Skyline application is placed only with a USI the Registry verified (application_usi status valid);
--    aXcelerate students and direct enrolments keep "a USI is recorded". Every placement path inserts through
--    intake_enrolments_avetmiss_required, so Issue CoE, Re-add to intake, Enrol in batch and rto-auto-place follow the same rule.
-- 4. Issue CoE / VoE checks the USI (and a Cancelled Qualification in the way) before Issue, and refuses on Issue.
-- 5. Cancelling a Qualification withdraws (40) every unit without a final result on the cancel date; results are kept; "0" is no
--    longer written (a new "0" is refused).
-- 6. A placement or CoE never reactivates a Cancelled Qualification.
-- 7. Record induction: a Qualification stays Tentative while its application is Awaiting induction; application_record_induction
--    (date, who, note) starts it on the later of the induction date and its start date, and the application then becomes Active.
-- 8. The five PAYMENT-PLANS tables get the Switch view write log (avetmiss_no_junk).
-- Down: restore the functions from 20261207220000 / 20261207120000 / 20261202380000 and earlier; drop application_inductions,
-- the new functions and triggers, and enrollment_students.is_test.

-- 0. Student TEST flag -------------------------------------------------------------------------------------------------------------
alter table public.enrollment_students add column if not exists is_test boolean not null default false;
comment on column public.enrollment_students.is_test is
  'TEST student (NAT-TEST-EXCLUDE): set from the student''s applications (all TEST) or by an Admin / RTO Manager with a reason; never with a real application.';

create or replace function public.enrollment_students_test_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_reason text := nullif(btrim(coalesce(current_setting('student.test_reason', true), '')), '');
  v_sync boolean := coalesce(current_setting('student.test_sync', true), '') = 'on';
begin
  if tg_op = 'UPDATE' and new.is_test is not distinct from old.is_test then return new; end if;
  if tg_op = 'INSERT' and not coalesce(new.is_test, false) then return new; end if;
  -- rule-policy: technical nat-test-exclude 2026-12-07 owner (NAT-TEST-EXCLUDE): only an Admin / RTO Manager sets the TEST flag, with a reason, never with a real application; no configurable value.
  if not v_sync then
    if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then
      raise exception 'Only an Admin or RTO Manager can change whether a student is TEST.' using errcode = '42501';
    end if;
    if v_reason is null then raise exception 'Give the reason for changing the TEST flag.' using errcode = '23514'; end if;
  end if;
  if new.is_test and exists (select 1 from public.enrollment_applications a where a.student_id = new.id and not a.is_test) then
    raise exception 'This student has a real (not TEST) application, so they cannot be marked TEST.' using errcode = '23514';
  end if;
  insert into public.lms_audit_log(actor, action, entity, entity_id, reason, before, after)
  values (auth.uid(), 'student_test_flag', 'student', new.id::text,
          coalesce(v_reason, case when v_sync then 'From the student''s applications' end),
          case when tg_op = 'UPDATE' then jsonb_build_object('is_test', old.is_test) end, jsonb_build_object('is_test', new.is_test));
  return new;
end $$;
drop trigger if exists enrollment_students_test_guard on public.enrollment_students;
create trigger enrollment_students_test_guard before insert or update of is_test on public.enrollment_students
  for each row execute function public.enrollment_students_test_guard();

-- the student follows their applications: TEST when every application is TEST (no applications: unchanged)
create or replace function public.student_test_sync(p_student uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v boolean;
begin
  if p_student is null or not exists (select 1 from public.enrollment_applications a where a.student_id = p_student) then return; end if;
  select bool_and(coalesce(a.is_test, false)) into v from public.enrollment_applications a where a.student_id = p_student;
  if exists (select 1 from public.enrollment_students s where s.id = p_student and s.is_test is distinct from v) then
    perform set_config('student.test_sync', 'on', true);
    update public.enrollment_students set is_test = v where id = p_student;
    perform set_config('student.test_sync', '', true);
  end if;
end $$;
revoke all on function public.student_test_sync(uuid) from public, anon, authenticated;

create or replace function public.enrollment_applications_student_test() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.student_test_sync(new.student_id);
  if tg_op = 'UPDATE' and old.student_id is distinct from new.student_id then perform public.student_test_sync(old.student_id); end if;
  return null;
end $$;
drop trigger if exists enrollment_applications_student_test on public.enrollment_applications;
create trigger enrollment_applications_student_test after insert or update of is_test, student_id on public.enrollment_applications
  for each row execute function public.enrollment_applications_student_test();

-- Admin / RTO Manager: mark or clear a student as TEST (with a reason; logged by the guard)
create or replace function public.student_set_test(p_student uuid, p_is_test boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from public.enrollment_students where id = p_student) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  perform set_config('student.test_reason', left(coalesce(p_reason, ''), 500), true);
  update public.enrollment_students set is_test = coalesce(p_is_test, false) where id = p_student;
  perform set_config('student.test_reason', '', true);
  return jsonb_build_object('studentId', p_student, 'isTest', (select is_test from public.enrollment_students where id = p_student));
end $$;
revoke all on function public.student_set_test(uuid, boolean, text) from public, anon;
grant execute on function public.student_set_test(uuid, boolean, text) to authenticated;

-- is this NAT row TEST? the enrolment's own application decides; without one, the student's flag
create or replace function public.avetmiss_nat_is_test(p_student uuid, p_enrolment uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  -- rule-policy: technical nat-test-exclude 2026-12-07 owner (NAT-TEST-EXCLUDE): explicit flags only (application is_test, else student is_test), never names or e-mail; no configurable value.
  select coalesce((select a.is_test from public.intake_enrolments e join public.enrollment_applications a on a.id = e.application_id
                    where e.id = p_enrolment),
                  (select s.is_test from public.enrollment_students s where s.id = p_student), false);
$$;
revoke all on function public.avetmiss_nat_is_test(uuid, uuid) from public, anon;

-- students whose applications are all TEST (on hosted: SK00000225 only)
select set_config('student.test_sync', 'on', false);
update public.enrollment_students s set is_test = true
 where not s.is_test and exists (select 1 from public.enrollment_applications a where a.student_id = s.id)
   and not exists (select 1 from public.enrollment_applications a where a.student_id = s.id and not a.is_test);
select set_config('student.test_sync', '', false);

-- USI rule helpers --------------------------------------------------------------------------------------------------------------
create or replace function public.student_usi_needs_verified(p_student uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): a student from a Skyline application (not aXcelerate, not a direct enrolment) needs a verified USI; no configurable value.
  select not exists (select 1 from public.axcelerate_links l where l.target_table = 'public.enrollment_students' and l.target_id = p_student::text)
     and exists (select 1 from public.enrollment_applications a where a.student_id = p_student
                  and coalesce(a.source, '') not in ('axcelerate', 'direct enrolment'));
$$;
create or replace function public.student_usi_verified(p_student uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  -- the Registry answered Valid for one of the student's applications, for the USI the student record holds (when it holds one)
  select exists (select 1 from public.application_usi u join public.enrollment_applications a on a.id = u.application_id
                   join public.enrollment_students s on s.id = a.student_id
                  where a.student_id = p_student and u.status = 'valid' and nullif(btrim(u.usi), '') is not null
                    and (nullif(btrim(s.details->>'usi_number'), '') is null or upper(btrim(s.details->>'usi_number')) = upper(btrim(u.usi))));
$$;
revoke all on function public.student_usi_needs_verified(uuid) from public, anon;
revoke all on function public.student_usi_verified(uuid) from public, anon;
grant execute on function public.student_usi_needs_verified(uuid) to authenticated;
grant execute on function public.student_usi_verified(uuid) to authenticated;

-- a Cancelled Qualification of the application's course that a placement would have to reopen (null: none)
create or replace function public.application_cancelled_qualification(p_application uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  -- rule-policy: technical qualification-no-reopen 2026-12-07 owner (QUALIFICATION-NO-REOPEN): Issue CoE never reopens a Cancelled Qualification; no configurable value.
  select 'This student''s ' || coalesce(c.course_code, c.course_id) || ' Qualification was Cancelled: Issue CoE does not reopen it. An Admin can undo the cancellation on the Qualification first.'
    from public.enrollment_applications a
    join public.enrollment_application_courses c on c.application_id = a.id
    join public.intake_enrolments e on e.student_id = a.student_id and e.course_id = c.course_id and e.status = 'withdrawn' and e.archived_at is null
   where a.id = p_application
     and not exists (select 1 from public.intake_enrolments x where x.student_id = a.student_id and x.course_id = c.course_id
                      and x.status in ('tentative', 'active', 'deferred', 'suspended', 'completed') and x.archived_at is null)
   order by c.created_at limit 1;
$$;
revoke all on function public.application_cancelled_qualification(uuid) from public, anon;

-- "0" (not reported) is no longer written
create or replace function public.lms_unit_students_no_zero() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  -- rule-policy: technical qualification-cancel-outcomes 2026-12-07 owner (QUALIFICATION-CANCEL-OUTCOMES): never write outcome "0"; a cancelled unit is 40; no configurable value.
  if new.outcome_code = '0' and (tg_op = 'INSERT' or old.outcome_code is distinct from '0') then
    raise exception 'Outcome "0" (not reported) is not used: a unit of a Cancelled Qualification is withdrawn (40) on the cancel date.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists lms_unit_students_no_zero on public.lms_unit_students;
create trigger lms_unit_students_no_zero before insert or update of outcome_code on public.lms_unit_students
  for each row execute function public.lms_unit_students_no_zero();

-- Record induction ----------------------------------------------------------------------------------------------------------------
create table if not exists public.application_inductions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  inducted_on date not null,
  note text check (note is null or char_length(note) <= 500),
  recorded_by uuid,
  recorded_by_name text,
  recorded_at timestamptz not null default now(),
  tenant_id uuid
);
create unique index if not exists application_inductions_application_key on public.application_inductions(application_id);
alter table public.application_inductions enable row level security;
revoke all on public.application_inductions from anon, authenticated;
grant select on public.application_inductions to authenticated;
drop policy if exists application_inductions_staff_read on public.application_inductions;
create policy application_inductions_staff_read on public.application_inductions for select to authenticated using (public.portal_is_slit_admin());
select public.admin_view_attach('public.application_inductions');

create or replace function public.qualification_waits_induction(p_application uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Awaiting induction holds the Qualification until the induction is recorded; no configurable value.
  select p_application is not null
     and exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status = 'awaiting_induction')
     and not exists (select 1 from public.application_inductions i where i.application_id = p_application);
$$;
create or replace function public.qualification_start_on(p_enrolment uuid) returns date
language sql stable security definer set search_path to 'public' as $$
  -- the later of the course start (else the enrolment day) and the recorded induction date
  select greatest(coalesce(e.course_start_date, e.enrolled_on),
                  coalesce((select i.inducted_on from public.application_inductions i where i.application_id = e.application_id),
                           coalesce(e.course_start_date, e.enrolled_on)))
    from public.intake_enrolments e where e.id = p_enrolment;
$$;
revoke all on function public.qualification_waits_induction(uuid) from public, anon;
revoke all on function public.qualification_start_on(uuid) from public, anon;
grant execute on function public.qualification_waits_induction(uuid) to authenticated;
grant execute on function public.qualification_start_on(uuid) to authenticated;

create or replace function public.application_record_induction(p_application uuid, p_inducted_on date, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; v_today date := public.course_intake_today(); r record;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then
    raise exception 'Reviewer access required' using errcode = '42501';
  end if;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if p_inducted_on is null then raise exception 'Enter the induction date.' using errcode = '22023'; end if;
  if p_inducted_on > v_today then raise exception 'The induction date cannot be in the future.' using errcode = '22023'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = '22023'; end if;
  if not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null) then
    raise exception 'This application has no Qualification yet: place the student first (the "Place student manually" task, or Re-add to intake on the student page).' using errcode = '22023';
  end if;
  insert into public.application_inductions(application_id, inducted_on, note, recorded_by, recorded_by_name, tenant_id)
  values (a.id, p_inducted_on, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), public.qualification_actor_name(), a.tenant_id)
  on conflict (application_id) do update set inducted_on = excluded.inducted_on, note = excluded.note, recorded_by = excluded.recorded_by,
    recorded_by_name = excluded.recorded_by_name, recorded_at = now();
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), coalesce(auth.jwt()->>'email', 'Authorized reviewer'), 'slit_admin', 'induction_recorded', 'application', a.id::text, a.id,
          jsonb_build_object('inductedOn', p_inducted_on, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  -- start each Tentative Qualification whose start (the later of the induction date and its start date) has come
  for r in select e.id, public.qualification_start_on(e.id) s from public.intake_enrolments e
            where e.application_id = a.id and e.status = 'tentative' and e.archived_at is null loop
    if r.s <= v_today then
      perform set_config('qualification.system', 'on', true);
      perform set_config('qualification.reason', 'Induction recorded', true);
      perform set_config('qualification.effective_on', r.s::text, true);
      update public.intake_enrolments set status = 'active' where id = r.id;
      perform set_config('qualification.effective_on', '', true);
      perform set_config('qualification.reason', '', true);
      perform set_config('qualification.system', '', true);
    end if;
  end loop;
  -- a Qualification already In Progress moves the application to Active now
  perform public.qualification_sync_application(a.id);
  select * into a from public.enrollment_applications where id = a.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status),
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'startsOn', public.qualification_start_on(e.id)) order by e.enrolled_on)
                                  from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null), '[]'::jsonb));
end $$;
revoke all on function public.application_record_induction(uuid, date, text) from public, anon;
grant execute on function public.application_record_induction(uuid, date, text) to authenticated;

-- PAYMENT-PLANS tables: the Switch view write log (avetmiss_no_junk) -------------------------------------------------------------
do $pp$
declare t text;
begin
  foreach t in array array['public.payment_plan_templates', 'public.student_payment_plans', 'public.payment_plan_instalments',
                           'public.payment_plan_notices', 'public.payment_plan_audit'] loop
    if to_regclass(t) is not null then perform public.admin_view_attach(t::regclass); end if;
  end loop;
end $pp$;

-- 1. avetmiss_nat_build: TEST enrolments are not reported (NAT-TEST-EXCLUDE).
CREATE OR REPLACE FUNCTION public.avetmiss_nat_build(p_from date DEFAULT (date_trunc('year'::text, (CURRENT_DATE)::timestamp with time zone))::date, p_to date DEFAULT ((date_trunc('year'::text, (CURRENT_DATE)::timestamp with time zone) + '1 year -1 days'::interval))::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_toid text; v jsonb := '{}'::jsonb;
begin
  select avetmiss_toid into v_toid from cms_settings limit 1;

  -- Training activity of the period: a unit enrolment that overlaps it (actual dates first, else planned).
  create temp table if not exists _nat_act on commit drop as select * from lms_unit_students where false;
  truncate _nat_act;
  insert into _nat_act select * from lms_unit_students u
   where coalesce(u.actual_start_date, u.assigned_start_date) <= p_to
     and coalesce(u.actual_end_date, u.assigned_end_date, p_to) >= p_from
     and coalesce(u.outcome_code, '') not in ('0', '42') -- UNIT-STATUS-CODES: not reported
     -- rule-policy: technical nat-test-exclude 2026-12-07 owner (NAT-TEST-EXCLUDE): TEST enrolments (explicit flags only) are never reported; no configurable value.
     and not public.avetmiss_nat_is_test(u.student_id, u.qualification_id);

  v := v || jsonb_build_object('NAT00010', coalesce((select jsonb_agg(jsonb_build_object(
      'toid', s.avetmiss_toid, 'name', s.avetmiss_legal_name, 'org_type', s.avetmiss_org_type_code,
      'address1', s.avetmiss_address_line1, 'address2', s.avetmiss_address_line2, 'suburb', s.avetmiss_suburb,
      'postcode', s.avetmiss_postcode, 'state', s.avetmiss_state_code, 'contact_name', s.avetmiss_contact_name,
      'phone', s.avetmiss_contact_phone, 'email', s.avetmiss_contact_email)) from (select * from cms_settings limit 1) s), '[]'));

  v := v || jsonb_build_object('NAT00020', coalesce((select jsonb_agg(jsonb_build_object(
      'key', l.id, 'toid', v_toid, 'location_id', l.avetmiss_location_id, 'name', l.name, 'suburb', l.suburb,
      'postcode', l.postcode, 'state', l.state_code, 'country', l.country_code) order by l.avetmiss_location_id)
    from locations l where l.id in (select location_id from _nat_act) or l.is_active), '[]'));

  v := v || jsonb_build_object('NAT00030', coalesce((select jsonb_agg(jsonb_build_object(
      'key', c.id, 'program_id', c.code, 'name', c.name, 'level', c.avetmiss_level_code, 'recognition', c.avetmiss_recognition_code,
      'foe', c.tga_field_of_education_code, 'anzsco', c.tga_anzsco_code, 'vet_flag', 'Y',
      'nominal_hours', (select sum(coalesce(u.avetmiss_nominal_hours, u.nominal_hours)) from cms_course_units u
                         where u.course_id = c.id and u.is_active and u.archived_at is null)) order by c.code)
    from cms_courses c where c.id in (select course_id from _nat_act)
       or c.id in (select course_id from course_completions where revoked_at is null and issued_at::date between p_from and p_to
                      and not public.avetmiss_nat_is_test(student_id, enrolment_id))), '[]'));

  v := v || jsonb_build_object('NAT00060', coalesce((select jsonb_agg(jsonb_build_object(
      'key', u.id, 'subject_flag', 'C', 'subject_id', u.code, 'name', u.name, 'foe', u.field_of_education_code,
      'vet_flag', case u.vet_flag when true then 'Y' when false then 'N' end,
      'nominal_hours', coalesce(u.avetmiss_nominal_hours, u.nominal_hours)) order by u.code)
    from (select distinct on (u.code) u.* from cms_course_units u where u.id in (select unit_id from _nat_act) order by u.code, u.id) u), '[]'));

  v := v || jsonb_build_object('NAT00080', coalesce((select jsonb_agg(jsonb_build_object(
      'key', s.id, 'client_id', s.student_number, 'name', s.full_name, 'sex', s.sex_code, 'dob', s.date_of_birth,
      'school_level', s.school_level_code, 'school_year', s.school_level_year, 'indigenous', s.indigenous_status_code,
      'home_language', s.home_language_code, 'labour_force', s.labour_force_code, 'birth_country', s.birth_country_code,
      'disability_flag', s.disability_flag, 'prior_education_flag', s.prior_education_flag, 'at_school_flag', s.at_school_flag,
      'missing', to_jsonb(avetmiss_student_missing(s.id))) order by s.student_number)
    from enrollment_students s where s.id in (select student_id from _nat_act)
       or s.id in (select student_id from course_completions where revoked_at is null and issued_at::date between p_from and p_to
                      and not public.avetmiss_nat_is_test(student_id, enrolment_id))), '[]'));

  v := v || jsonb_build_object('NAT00085', coalesce((select jsonb_agg(jsonb_build_object(
      'client_id', s.student_number, 'email', s.email, 'phone', s.phone))
    from enrollment_students s where s.id in (select student_id from _nat_act)), '[]'));

  v := v || jsonb_build_object('NAT00090', coalesce((select jsonb_agg(jsonb_build_object(
      'client_id', s.student_number, 'disability_type', d.disability_type_code))
    from student_disabilities d join enrollment_students s on s.id = d.student_id where s.id in (select student_id from _nat_act)), '[]'));

  v := v || jsonb_build_object('NAT00100', coalesce((select jsonb_agg(jsonb_build_object(
      'client_id', s.student_number, 'prior_education', p.prior_education_code, 'recognition', p.recognition_code))
    from student_prior_education p join enrollment_students s on s.id = p.student_id where s.id in (select student_id from _nat_act)), '[]'));

  v := v || jsonb_build_object('NAT00120', coalesce((select jsonb_agg(jsonb_build_object(
      'toid', v_toid, 'location_id', l.avetmiss_location_id, 'client_id', s.student_number, 'subject_id', cu.code,
      'program_id', c.code, 'start', coalesce(a.actual_start_date, a.assigned_start_date),
      'end', coalesce(a.actual_end_date, a.assigned_end_date), 'actual_end', a.actual_end_date,
      'delivery_mode', coalesce(a.delivery_mode_identifier, c.delivery_mode_identifier),
      'predominant_delivery_mode', coalesce(a.predominant_delivery_mode, c.predominant_delivery_mode),
      'outcome', coalesce(a.outcome_code, case when coalesce(a.actual_start_date, a.assigned_start_date) > current_date then '85' else '70' end),
      'funding', coalesce(a.funding_source_code, e.funding_source_code), 'study_reason', e.study_reason_code,
      -- Commencing program identifier: 3 = started the program this collection year, 4 = continuing from an earlier year.
      'commencing', case when e.course_start_date is null then null when e.course_start_date >= p_from then '3' else '4' end))
    from _nat_act a
    join enrollment_students s on s.id = a.student_id
    join cms_course_units cu on cu.id = a.unit_id
    join cms_courses c on c.id = coalesce(a.course_id, cu.course_id)
    left join locations l on l.id = a.location_id
    left join lateral (select * from intake_enrolments ie where ie.intake_id = a.intake_id and ie.student_id = a.student_id
                        order by ie.archived_at nulls first, ie.enrolled_on desc nulls last limit 1) e on true), '[]'));

  v := v || jsonb_build_object('NAT00130', coalesce((select jsonb_agg(jsonb_build_object(
      'toid', v_toid, 'program_id', cc.course_code, 'client_id', s.student_number,
      'year', extract(year from cc.issued_at)::int, 'issued', 'Y'))
    from course_completions cc join enrollment_students s on s.id = cc.student_id
   where cc.revoked_at is null and cc.kind = 'certificate' and cc.issued_at::date between p_from and p_to
     and not public.avetmiss_nat_is_test(cc.student_id, cc.enrolment_id)), '[]')
    -- avetmiss-reports-nat00130: Qualifications completed in the period without a certificate issued by its end.
    || coalesce((select jsonb_agg(jsonb_build_object(
      'toid', v_toid, 'program_id', c.code, 'client_id', s.student_number,
      'year', extract(year from e.actual_completion_date)::int,
      'issued', case when e.award_issued_date is not null and e.award_issued_date <= p_to then 'Y' else 'N' end))
    from intake_enrolments e join enrollment_students s on s.id = e.student_id join cms_courses c on c.id = e.course_id
    -- rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): NAT00130 lists completed Qualifications; fixed, no configurable value.
   where e.status = 'completed' and e.actual_completion_date between p_from and p_to
     and not public.avetmiss_nat_is_test(e.student_id, e.id)
     and not exists (select 1 from course_completions cc2 where cc2.enrolment_id = e.id and cc2.revoked_at is null
                       and cc2.kind = 'certificate' and cc2.issued_at::date <= p_to)), '[]'));
  return v;
end $function$;

-- 2. avetmiss_nat_problems: a client with both TEST and real applications is flagged.
CREATE OR REPLACE FUNCTION public.avetmiss_nat_problems(p_nat jsonb)
 RETURNS TABLE(nat text, record_key text, problem text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare r jsonb; k text;
  locs text[] := array(select jsonb_array_elements(coalesce(p_nat->'NAT00020', '[]'))->>'location_id');
  progs text[] := array(select jsonb_array_elements(coalesce(p_nat->'NAT00030', '[]'))->>'program_id');
  subs text[] := array(select jsonb_array_elements(coalesce(p_nat->'NAT00060', '[]'))->>'subject_id');
  clients text[] := array(select jsonb_array_elements(coalesce(p_nat->'NAT00080', '[]'))->>'client_id');
  final_codes text[] := array['20', '30', '40', '41', '51', '52', '60', '61', '81', '82'];
begin
  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00010', '[]')) loop
    k := coalesce(r->>'toid', '?');
    if nullif(btrim(coalesce(r->>'toid', '')), '') is null then nat := 'NAT00010'; record_key := k; problem := 'training organisation identifier missing'; return next; end if;
    if nullif(btrim(coalesce(r->>'name', '')), '') is null then nat := 'NAT00010'; record_key := k; problem := 'training organisation name missing'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'org_type' and code = r->>'org_type') then nat := 'NAT00010'; record_key := k; problem := 'organisation type identifier missing or not a code'; return next; end if;
    if nullif(btrim(coalesce(r->>'address1', '')), '') is null or nullif(btrim(coalesce(r->>'suburb', '')), '') is null then nat := 'NAT00010'; record_key := k; problem := 'address or suburb missing'; return next; end if;
    if coalesce(r->>'postcode', '') !~ '^[0-9]{4}$' then nat := 'NAT00010'; record_key := k; problem := 'postcode must be 4 digits'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'state' and code = r->>'state') then nat := 'NAT00010'; record_key := k; problem := 'state identifier missing or not a code'; return next; end if;
    if nullif(btrim(coalesce(r->>'contact_name', '')), '') is null then nat := 'NAT00010'; record_key := k; problem := 'contact name missing'; return next; end if;
  end loop;
  if jsonb_array_length(coalesce(p_nat->'NAT00010', '[]')) <> 1 then nat := 'NAT00010'; record_key := '-'; problem := 'exactly one training organisation record is required'; return next; end if;

  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00020', '[]')) loop
    k := coalesce(r->>'location_id', r->>'name', '?'); nat := 'NAT00020'; record_key := k;
    if nullif(btrim(coalesce(r->>'location_id', '')), '') is null or length(r->>'location_id') > 10 then problem := 'delivery location identifier missing or over 10 characters'; return next; end if;
    if nullif(btrim(coalesce(r->>'suburb', '')), '') is null then problem := 'suburb missing'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'country' and code = r->>'country') then problem := 'country identifier missing or not a code'; return next; end if;
    if r->>'country' = '1101' and coalesce(r->>'postcode', '') !~ '^[0-9]{4}$' then problem := 'postcode must be 4 digits'; return next; end if;
    if r->>'country' = '1101' and not exists (select 1 from avetmiss_codes where code_set = 'state' and code = r->>'state') then problem := 'state identifier missing or not a code'; return next; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00030', '[]')) loop
    nat := 'NAT00030'; record_key := coalesce(r->>'program_id', '?');
    if nullif(btrim(coalesce(r->>'program_id', '')), '') is null then problem := 'program identifier missing'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'program_level' and code = r->>'level') then problem := 'program level of education identifier missing'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'program_recognition' and code = r->>'recognition') then problem := 'program recognition identifier missing'; return next; end if;
    if coalesce(r->>'foe', '') !~ '^[0-9]{4}$' then problem := 'program field of education identifier must be 4 digits'; return next; end if;
    if coalesce(r->>'anzsco', '') !~ '^[0-9]{6}$' then problem := 'ANZSCO identifier must be 6 digits'; return next; end if;
    if coalesce((r->>'nominal_hours')::numeric, 0) <= 0 then problem := 'nominal hours missing'; return next; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00060', '[]')) loop
    nat := 'NAT00060'; record_key := coalesce(r->>'subject_id', '?');
    if coalesce(r->>'foe', '') !~ '^[0-9]{6}$' then problem := 'subject field of education identifier must be 6 digits'; return next; end if;
    if coalesce(r->>'vet_flag', '') not in ('Y', 'N') then problem := 'VET flag missing'; return next; end if;
    if coalesce((r->>'nominal_hours')::numeric, 0) <= 0 then problem := 'nominal hours missing'; return next; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00080', '[]')) loop
    nat := 'NAT00080'; record_key := coalesce(r->>'client_id', r->>'name', '?');
    if nullif(btrim(coalesce(r->>'client_id', '')), '') is null or length(r->>'client_id') > 10 then problem := 'client identifier missing or over 10 characters'; return next; end if;
    for k in select jsonb_array_elements_text(coalesce(r->'missing', '[]')) loop problem := k || ' missing'; return next; end loop;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00085', '[]')) loop
    if not (r->>'client_id' = any(clients)) then nat := 'NAT00085'; record_key := coalesce(r->>'client_id', '?'); problem := 'client not in NAT00080'; return next; end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00090', '[]')) loop
    nat := 'NAT00090'; record_key := coalesce(r->>'client_id', '?');
    if not (r->>'client_id' = any(clients)) then problem := 'client not in NAT00080'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'disability_type' and code = r->>'disability_type') then problem := 'disability type not a code'; return next; end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00100', '[]')) loop
    nat := 'NAT00100'; record_key := coalesce(r->>'client_id', '?');
    if not (r->>'client_id' = any(clients)) then problem := 'client not in NAT00080'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'prior_education' and code = r->>'prior_education') then problem := 'prior educational achievement not a code'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'prior_education_recognition' and code = r->>'recognition') then problem := 'prior educational achievement recognition not a code'; return next; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00120', '[]')) loop
    nat := 'NAT00120'; record_key := coalesce(r->>'client_id', '?') || ' / ' || coalesce(r->>'subject_id', '?');
    if not (coalesce(r->>'location_id', '') = any(locs)) then problem := 'delivery location not in NAT00020'; return next; end if;
    if not (coalesce(r->>'client_id', '') = any(clients)) then problem := 'client not in NAT00080'; return next; end if;
    if not (coalesce(r->>'subject_id', '') = any(subs)) then problem := 'subject not in NAT00060'; return next; end if;
    if not (coalesce(r->>'program_id', '') = any(progs)) then problem := 'program not in NAT00030'; return next; end if;
    if r->>'start' is null or r->>'end' is null then problem := 'activity start or end date missing'; return next;
    elsif (r->>'start')::date > (r->>'end')::date then problem := 'activity start date after end date'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'outcome' and code = r->>'outcome') then problem := 'outcome identifier not a code'; return next; end if;
    if r->>'outcome' = any(final_codes) and (r->>'actual_end' is null or (r->>'actual_end')::date > public.course_intake_today()) then problem := 'final outcome ' || (r->>'outcome') || ' needs its actual end date (not in the future)'; return next; end if;
    if r->>'outcome' = '85' and (r->>'start') is not null and (r->>'start')::date <= current_date then problem := 'outcome 85 (not yet started) but the activity has started'; return next; end if;
    if coalesce(r->>'delivery_mode', '') !~ '^[YN]{3}$' then problem := 'delivery mode identifier must be three Y/N flags'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'predominant_delivery_mode' and code = r->>'predominant_delivery_mode') then problem := 'predominant delivery mode missing'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'funding_source' and code = r->>'funding') then problem := 'funding source missing'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'study_reason' and code = r->>'study_reason') then problem := 'study reason missing'; return next; end if;
    if not exists (select 1 from avetmiss_codes where code_set = 'commencing' and code = r->>'commencing') then problem := 'commencing program identifier missing (course start date)'; return next; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_nat->'NAT00130', '[]')) loop
    nat := 'NAT00130'; record_key := coalesce(r->>'client_id', '?') || ' / ' || coalesce(r->>'program_id', '?');
    if not (coalesce(r->>'program_id', '') = any(progs)) then problem := 'program not in NAT00030'; return next; end if;
    if not (coalesce(r->>'client_id', '') = any(clients)) then problem := 'client not in NAT00080'; return next; end if;
  end loop;
  -- rule-policy: technical nat-test-exclude 2026-12-07 owner (NAT-TEST-EXCLUDE): a client with TEST and real applications is flagged, not dropped; no configurable value.
  for k in select s.student_number from enrollment_students s
            where exists (select 1 from enrollment_applications a where a.student_id = s.id and a.is_test)
              and exists (select 1 from enrollment_applications a where a.student_id = s.id and not a.is_test)
              and (s.student_number = any(clients) or exists (select 1 from lms_unit_students u where u.student_id = s.id))
            order by 1 loop
    nat := 'NAT00080'; record_key := coalesce(k, '?');
    problem := 'client has both TEST and real applications: only the enrolments of the real applications are reported; check them'; return next;
  end loop;
  return;
end $function$;

-- 3. intake_enrol_student: the Qualification stores the application it comes from (ENROL-LINKS-APPLICATION).
CREATE OR REPLACE FUNCTION public.intake_enrol_student(p_group uuid, p_student uuid, p_regular_from date DEFAULT NULL::date, p_prereq_from date DEFAULT NULL::date, p_study_reason text DEFAULT NULL::text, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare g public.cohort_groups; r public.intake_batches; e public.intake_enrolments; v_res jsonb; v_cal text; v_reason text; v_made boolean := false; v_axq jsonb; v_app uuid; v_napp integer;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): enrol and place in one step; application rule as rto_admin 'enrol'.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
 if r.id is null then raise exception 'This intake has no Regular batch yet.' using errcode = 'P0002'; end if;
 -- PARALLEL-BATCHES: the first Regular batch (the intake's, then its parallel ones) with a free seat
 declare v_seat uuid;
 begin
  if p_regular_batch is not null then
   select x.id into v_seat from public.intake_batches x where x.id = p_regular_batch and (x.id = r.id or x.parallel_of = r.id) and x.archived_at is null;
   if v_seat is null then raise exception 'The chosen Regular batch is not a Regular batch of this intake.' using errcode = '22023'; end if;
   if not coalesce((select x.is_active from public.intake_batches x where x.id = v_seat), true) then
    raise exception 'The chosen Regular batch is disabled: set it Active first, or pick another batch.' using errcode = '22023';
   end if;
   if public.batch_allowed(v_seat) is not null and public.batch_filled(v_seat) >= public.batch_allowed(v_seat) then
    raise exception 'The chosen Regular batch is full (% of % seats taken): pick another batch or give it more seats.', public.batch_filled(v_seat), public.batch_allowed(v_seat) using errcode = '23514';
   end if;
  else
   v_seat := public.batch_with_seat(r.id);
  end if;
  if v_seat is null then
   raise exception 'Every Regular batch of this intake is full (% of % seats taken in %). Add a Regular batch with + Batch, or give the batch more seats.',
    public.batch_filled(r.id), public.batch_allowed(r.id), coalesce(r.name, r.code) using errcode = '23514';
  end if;
  if v_seat <> r.id then select * into r from public.intake_batches where id = v_seat; end if;
 end;

 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 if not public.rto_student_on_course(p_student, g.course_id) and not coalesce(public.cms_is_rto_manager(), false) then
  raise exception 'This student has no application for this course. Add the application first (an RTO Manager can enrol directly).' using errcode = '22023';
 end if;
 -- rule-policy: technical enrol-links-application 2026-12-07 owner (ENROL-LINKS-APPLICATION): the open application for this course is stored on the Qualification; two are refused; no configurable value.
 select count(*), (array_agg(a.id order by a.created_at desc))[1] into v_napp, v_app from public.enrollment_applications a
  where a.student_id = p_student and not coalesce((select s.is_final from public.application_statuses s where s.value = a.status), false)
    and exists (select 1 from public.enrollment_application_courses ac where ac.application_id = a.id and ac.course_id = g.course_id);
 if v_napp > 1 then
  raise exception 'This student has % open applications for this course: withdraw the extra one, or use Re-add to intake on the student page to choose the application.', v_napp using errcode = '22023';
 end if;
 if exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id join public.cohort_groups q on q.id = b.group_id and q.archived_at is null
            where x.student_id = p_student and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null) then
  raise exception 'This student is already in an intake.' using errcode = '23505';
 end if;
 -- REGULAR-AFTER-PREREQ: the Regular units start once the chosen PreReq run (all its units) has finished
 if p_regular_from is not null and p_prereq_from is not null and p_regular_from <= coalesce((select max(u.end_date) from public.intake_batch_units u
      join public.intake_batches pb on pb.id = u.batch_id
     where pb.group_id = g.id and pb.cohort_type = 'prerequisite' and pb.archived_at is null and u.status <> 'cancelled'
       and coalesce(u.cycle::text, u.start_date::text) = (select coalesce(u2.cycle::text, u2.start_date::text) from public.intake_batch_units u2
             where u2.batch_id = pb.id and u2.start_date = p_prereq_from and u2.status <> 'cancelled' limit 1)), p_prereq_from) then
  raise exception 'The Regular batch starts once the PreReq batch has finished: choose a Regular start after the PreReq end.' using errcode = '22023';
 end if;
 v_cal := lower(coalesce(g.calendar, 'coe'));
 select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
   and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
 if e.id is not null and lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) <> v_cal then
  raise exception 'This student studies on the % calendar: enrol them from the % side of this intake.',
   upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')), upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) using errcode = '23514';
 end if;
 -- STUDY-REASON-AT-ASSIGN: the study reason chosen on the card (an AVETMISS code from the list) is saved as the student's main study reason
 -- (student_apply_details, as the application form saves it); the enrolment takes it from there (intake_enrolments_avetmiss_required).
 if nullif(btrim(coalesce(p_study_reason, '')), '') is not null then
  v_reason := public.avetmiss_code('study_reason', p_study_reason);
  if v_reason is null then raise exception 'Choose the study reason from the list.' using errcode = '23514'; end if;
  perform public.student_apply_details(p_student, jsonb_build_object('study_reason', v_reason), null);
 end if;
 perform set_config('rto.carry_over_planning', 'on', true); -- the system places this student (batch_enrolments_auto_only), as cohort_add_member does
 if e.id is null then
  perform public.rto_admin('enrol', jsonb_build_object('intakeId', r.intake_id,
    'students', jsonb_build_array(jsonb_build_object('id', p_student, 'type', case when v_cal = 'voe' then 'VoE' else 'CoE' end))));
  select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
    and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
  if e.id is null then raise exception 'The enrolment was not made.' using errcode = 'P0002'; end if;
  v_made := true;
  -- the scheduler placed the new enrolment by itself when it was made: the intake places it instead, from the chosen starts
  update public.batch_allocations set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: placed from the intake'
   where enrolment_id = e.id and allocation_status = 'active';
  update public.scheduling_exceptions set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Placed from the intake'
   where enrolment_id = e.id and status = 'open' and auth.uid() is not null;
 end if;
 if p_prereq_batch is not null then
  if not exists (select 1 from public.intake_batches x join public.intake_batches s on s.group_id = g.id and s.cohort_type = 'prerequisite' and s.archived_at is null
                  where x.id = p_prereq_batch and (x.id = s.id or x.parallel_of = s.id) and x.archived_at is null) then
   raise exception 'The chosen PreReq batch is not a PreReq batch of this intake.' using errcode = '22023';
  end if;
  if not coalesce((select x.is_active from public.intake_batches x where x.id = p_prereq_batch), true) then
   raise exception 'The chosen PreReq batch is disabled: set it Active first, or pick another batch.' using errcode = '22023';
  end if;
  if public.batch_allowed(p_prereq_batch) is not null and public.batch_filled(p_prereq_batch) >= public.batch_allowed(p_prereq_batch) then
   raise exception 'The chosen PreReq batch is full (% of % seats taken): pick another batch or give it more seats.', public.batch_filled(p_prereq_batch), public.batch_allowed(p_prereq_batch) using errcode = '23514';
  end if;
 end if;
 if v_app is not null and e.application_id is null then
  update public.intake_enrolments set application_id = v_app where id = e.id;
  e.application_id := v_app;
 end if;
 perform set_config('lms.join_prereq_batch', coalesce(p_prereq_batch::text, ''), true);
 perform set_config('lms.join_regular_from', coalesce(p_regular_from::text, ''), true);
 perform set_config('lms.join_prereq_from', coalesce(p_prereq_from::text, ''), true);
 v_res := public.cohort_add_member(r.id, e.id, 'home', null, 'Enrolled from the intake');
 perform set_config('lms.join_regular_from', '', true);
 perform set_config('lms.join_prereq_from', '', true);
 perform set_config('lms.join_prereq_batch', '', true);
 -- AXCELERATE-START-SOURCE (20261205190000): aXcelerate's start date for a student In Progress there (after the placement), and its link
 if v_made then
  v_axq := public.axcelerate_qualification_for(p_student, g.course_id);
  if v_axq is not null then
   if public.axcelerate_apply_start(e.id, (v_axq->>'start')::date, v_axq->>'ax', auth.uid()) then
    v_res := v_res || jsonb_build_object('axcelerateStart', v_axq->>'start');
   end if;
   -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
   update public.axcelerate_links x set target_table = 'public.intake_enrolments', target_id = e.id::text
    where x.id = (v_axq->>'linkId')::uuid and not exists (select 1 from public.intake_enrolments y where y.id::text = x.target_id);
  end if;
 end if;
 if e.application_id is not null then perform public.qualification_sync_application(e.application_id); end if;
 return v_res || jsonb_build_object('enrolmentId', e.id, 'cohortId', r.id, 'calendar', v_cal, 'applicationId', e.application_id);
end $function$;

-- 4. intake_enrolments_avetmiss_required: a verified USI for a student from a Skyline application (USI-VERIFIED-PLACEMENT).
CREATE OR REPLACE FUNCTION public.intake_enrolments_avetmiss_required()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_missing text[]; i record;
begin
  if new.study_reason_code is null then
    select avetmiss_code('study_reason', s.details->>'study_reason') into new.study_reason_code
      from enrollment_students s where s.id = new.student_id;
  end if;
  if new.study_reason_code is null then
    select avetmiss_code('study_reason', a.data #>> '{values,study_reason}') into new.study_reason_code
      from enrollment_applications a
     where a.student_id = new.student_id and nullif(btrim(a.data #>> '{values,study_reason}'), '') is not null
     order by a.updated_at desc nulls last, a.created_at desc limit 1;
  end if;
  -- Funding source: international (onshore) or domestic full fee-for-service, from residency
  if new.funding_source_code is null then
    select case when s.residency_status = 'international' then '31'
                when s.residency_status is not null then '20' end
      into new.funding_source_code from enrollment_students s where s.id = new.student_id;
  end if;
  if new.course_start_date is null or new.course_end_date is null then
    select start_date, end_date into i from course_intakes where id = new.intake_id;
    new.course_start_date := coalesce(new.course_start_date, i.start_date);
    new.course_end_date := coalesce(new.course_end_date, i.end_date);
  end if;

  v_missing := avetmiss_student_missing(new.student_id);
  -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): a student from a Skyline application is placed only with a Registry-verified USI; aXcelerate students keep "a USI is recorded"; no configurable value.
  if not ('USI' = any(coalesce(v_missing, '{}'::text[]))) and public.student_usi_needs_verified(new.student_id)
     and not public.student_usi_verified(new.student_id) then
    v_missing := array_append(v_missing, 'a USI verified with the USI Registry (verify it in the application''s USI panel)');
  end if;
  if new.study_reason_code is null then v_missing := array_append(v_missing, 'study reason'); end if;
  if new.funding_source_code is null then v_missing := array_append(v_missing, 'funding source (residency status)'); end if;
  if new.course_start_date is null then v_missing := array_append(v_missing, 'course start date'); end if;
  if array_length(v_missing, 1) > 0 then
    raise exception 'This student cannot be enrolled yet. AVETMISS details missing: %.', array_to_string(v_missing, ', ')
      using errcode = 'check_violation';
  end if;
  return new;
end $function$;

-- 5. issue_coe_voe_check / issue_coe_voe: verified USI and no Cancelled Qualification before the CoE goes out.
CREATE OR REPLACE FUNCTION public.issue_coe_voe_check(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; reg public.enrollment_registrations; v_items jsonb := '[]'::jsonb; v_deposit boolean; v_res text; v_usi_ok boolean; v_cancelled text;
begin
 select * into a from public.enrollment_applications where id = p_application;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 v_items := v_items || jsonb_build_object('key', 'status', 'ok', a.status = 'offer_accepted', 'label', 'The offer is accepted',
   'detail', case when a.status = 'offer_accepted' then 'Offer accepted' else 'The application is ' || public.portal_status_label(a.status) end);
 v_items := v_items || jsonb_build_object('key', 'student', 'ok', public.application_student_active(a.id), 'label', 'The student is active',
   'detail', case when public.application_student_active(a.id) then 'Active' else 'This student is disabled, so their applications are locked' end);
 v_deposit := public.rule_json('admissions.registration_coe_voe_issue_prerequisites', '["Offer accepted","Verified registration","Uploaded PDF"]'::jsonb) ? 'Initial deposit paid'
   and coalesce((select o.deposit_paid_at is null and coalesce(o.payment_amount_cents, 0) > 0 from public.enrollment_offer_letters o
                  where o.application_id = a.id and o.accepted_at is not null order by o.accepted_at desc limit 1), false);
 v_items := v_items || jsonb_build_object('key', 'deposit', 'ok', not v_deposit, 'label', 'The initial deposit is paid',
   'detail', case when v_deposit then 'The initial deposit must be paid before the CoE / VoE is issued (Offer letter › payment)' else 'Paid or not required' end);
 v_items := v_items || jsonb_build_object('key', 'issued', 'ok', not exists (select 1 from public.enrollment_coe_documents c where c.application_id = a.id and c.superseded_at is null and c.issued_at is not null),
   'label', 'No CoE / VoE issued yet', 'detail', 'A CoE / VoE already issued for this application cannot be issued again');
 -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): the placement after the CoE needs a verified USI, so it is checked before Issue; no configurable value.
 v_usi_ok := not public.student_usi_needs_verified(a.student_id) or public.student_usi_verified(a.student_id);
 v_items := v_items || jsonb_build_object('key', 'usi', 'ok', v_usi_ok, 'label', 'The USI is verified', 'link', 'usi',
   'detail', case when v_usi_ok then 'Verified with the USI Registry, or not needed' else 'Verify the student''s USI with the USI Registry first (USI panel): the student is placed in the intake only with a verified USI' end);
 v_cancelled := public.application_cancelled_qualification(a.id);
 v_items := v_items || jsonb_build_object('key', 'cancelled', 'ok', v_cancelled is null, 'label', 'No Cancelled Qualification in the way',
   'detail', coalesce(v_cancelled, 'None'));
 select * into reg from public.enrollment_registrations where application_id = a.id and state <> 'cancelled' order by (state = 'verified') desc, created_at desc limit 1;
 select s.residency_status into v_res from public.enrollment_students s where s.id = a.student_id;
 return jsonb_build_object('ready', not exists (select 1 from jsonb_array_elements(v_items) x where not (x->>'ok')::boolean), 'items', v_items,
   'registration', case when reg.id is null then jsonb_build_object('state', 'none') else jsonb_build_object('id', reg.id, 'state', reg.state, 'coeNumber', reg.coe_number) end,
   'numberPattern', case when reg.state = 'verified' then null else '^[A-Z0-9-]{6,20}$' end,
   -- COE-DOMESTIC-GUARD: a domestic student (citizen / NZ / PR) gets a VoE only; the drawer offers VoE and says why.
   'domestic', coalesce(v_res in ('australian_citizen', 'nz_citizen', 'permanent_resident'), false),
   'residencyNote', case v_res when 'australian_citizen' then 'an Australian citizen' when 'nz_citizen' then 'a New Zealand citizen' when 'permanent_resident' then 'an Australian permanent resident' end,
   'registrationNote', case when reg.state = 'verified' then 'Registration verified (CoE ' || coalesce(reg.coe_number, '') || ').'
     else 'The registration is recorded and verified when you issue: the CoE / VoE number and the uploaded PDF are its evidence (Registrations lists it).' end);
end $function$;

CREATE OR REPLACE FUNCTION public.issue_coe_voe(p_application uuid, p_kind text, p_number text, p_issue_date date, p_file_name text, p_content text, p_note text DEFAULT ''::text, p_notify boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; reg public.enrollment_registrations; v_out jsonb; v_hist uuid; v_coe text := upper(btrim(coalesce(p_number, '')));
  v_recorded boolean := false; v_reg uuid;
begin
 select * into a from public.enrollment_applications where id = p_application;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 if not exists (select 1 from public.application_status_transitions t where t.from_status = a.status and t.kind = 'coe' and t.is_active and t.allowed_roles && public.application_caller_roles()) then
  raise exception 'Issue CoE / VoE is not available while the application is %', public.portal_status_label(a.status) using errcode = '22023';
 end if;
 -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): the CoE goes out only when the placement after it can succeed; no configurable value.
 if public.student_usi_needs_verified(a.student_id) and not public.student_usi_verified(a.student_id) then
  raise exception 'Verify the student''s USI with the USI Registry first (USI panel): the student is placed in the intake only with a verified USI' using errcode = '23514';
 end if;
 if public.application_cancelled_qualification(a.id) is not null then
  raise exception '%', public.application_cancelled_qualification(a.id) using errcode = '23514';
 end if;
 if v_coe = '' or char_length(v_coe) > 40 then raise exception 'Enter the CoE / VoE number' using errcode = '22023'; end if;
 if p_issue_date is null or p_issue_date > current_date + 1 then raise exception 'Enter the issue date (today or earlier)' using errcode = '22023'; end if;
 select * into reg from public.enrollment_registrations where application_id = a.id and state = 'verified' order by created_at desc limit 1;
 if not found then
  -- rule-policy: technical coe-records-registration 2026-12-07 owner (COE-RECORDS-REGISTRATION): Issue CoE / VoE records the verified registration from the number and the PDF; no configurable value.
  if v_coe !~ '^[A-Z0-9-]{6,20}$' then
   raise exception 'The CoE / VoE number must be 6-20 letters, digits or hyphens (it is recorded as the registration''s CoE number)' using errcode = '22023';
  end if;
  select r.id into v_reg from public.enrollment_registrations r where r.application_id = a.id and r.state in ('draft', 'lodged') order by r.created_at desc limit 1;
  if v_reg is null then v_reg := public.portal_registration_create(a.id, 'Recorded by Issue CoE / VoE'); end if;
  if (select r.state from public.enrollment_registrations r where r.id = v_reg) = 'draft' then
   perform public.portal_registration_transition(v_reg, 'lodged', null, 'Lodged with Issue CoE / VoE');
  end if;
  perform public.portal_registration_add_evidence(v_reg, 'coe_document', left(case when p_kind = 'voe' then 'VoE ' else 'CoE ' end || v_coe || ' issued '
    || to_char(p_issue_date, 'DD/MM/YYYY') || ': the PDF ' || btrim(coalesce(p_file_name, '')) || ' was uploaded with Issue CoE / VoE', 500), null);
  perform public.portal_registration_transition(v_reg, 'verified', v_coe, 'Verified with Issue CoE / VoE');
  select * into reg from public.enrollment_registrations where id = v_reg;
  v_recorded := true;
 end if;
 perform public.portal_coe_document_upload(reg.id, p_kind, p_file_name, p_content);
 update public.enrollment_coe_documents set document_number = btrim(p_number), issue_date = p_issue_date
  where application_id = a.id and registration_id = reg.id and superseded_at is null and issued_at is null;
 perform set_config('portal.status_notify', case when p_notify then 'on' else 'off' end, true);
 perform set_config('qualification.enrolment_date', p_issue_date::text, true);
 v_out := public.portal_coe_voe_issue(a.id, left(concat_ws(' — ', upper(p_kind) || ' ' || btrim(p_number) || ' issued ' || to_char(p_issue_date, 'DD/MM/YYYY'), nullif(btrim(coalesce(p_note, '')), '')), 300));
 perform set_config('portal.status_notify', '', true);
 perform set_config('qualification.enrolment_date', '', true);
 select h.id into v_hist from public.enrollment_application_status_history h where h.application_id = a.id and h.new_status = 'coe_issued' order by h.created_at desc limit 1;
 update public.enrollment_application_status_history set action_key = 'issue_coe', payload = jsonb_build_object('kind', p_kind, 'number', btrim(p_number), 'issue_date', p_issue_date, 'document', v_out->>'documentId')
  where id = v_hist;
 return v_out || jsonb_build_object('registration', reg.id, 'registrationRecorded', v_recorded);
end $function$;

-- 6. qualification_status_guard: a placement or CoE never reopens a Cancelled Qualification (QUALIFICATION-NO-REOPEN).
CREATE OR REPLACE FUNCTION public.qualification_status_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_new text := nullif(current_setting('qualification.new_status', true), '');
  v_system boolean := public.rto_auto_placing() or coalesce(current_setting('rto.carry_over_planning', true), '') = 'on'
    or coalesce(current_setting('qualification.system', true), '') = 'on';
  v_undo boolean := coalesce(current_setting('qualification.undo', true), '') = 'on';
  v_eff date := coalesce(nullif(current_setting('qualification.effective_on', true), '')::date, public.course_intake_today());
  v_missing integer;
begin
  -- rule-policy: technical qualification-new-status The enrol-from-application path creates the Qualification as tentative.
  if v_new is not null and public.rto_auto_placing() and (tg_op = 'INSERT' or new.status = 'active') then new.status := v_new; end if;
  if tg_op = 'INSERT' then
    -- rule-policy: technical qualification-first-status A Qualification starts as Tentative or In Progress.
    if new.status not in ('tentative', 'active') and not v_system then
      raise exception 'A Qualification starts as Tentative or In Progress, not %.', public.qualification_label(new.status) using errcode = '23514';
    end if;
    new.status_reason := nullif(btrim(coalesce(nullif(current_setting('qualification.reason', true), ''), new.status_reason, '')), '');
    new.status_changed_at := now();
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  -- rule-policy: technical qualification-no-reopen 2026-12-07 owner (QUALIFICATION-NO-REOPEN): Issue CoE / a placement never reactivates a Cancelled Qualification; only an Admin's undo does; no configurable value.
  if old.status = 'withdrawn' and new.status in ('active', 'tentative') and not v_undo and public.rto_auto_placing() then
    raise exception 'This student''s Qualification in this intake was Cancelled: a placement or CoE never reopens it (an Admin can undo the cancellation on the Qualification).'
      using errcode = '23514';
  end if;
  if not public.qualification_move_allowed(old.status, new.status) then
    -- Undo (Admin, with a reason), the placement path bringing a student back, and carry-over planning are the only other ways.
    if not (v_undo or (public.rto_auto_placing() and new.status in ('active', 'tentative'))
            or coalesce(current_setting('rto.carry_over_planning', true), '') = 'on') then
      raise exception 'A Qualification cannot move from % to %.', public.qualification_label(old.status), public.qualification_label(new.status)
        using errcode = '23514';
    end if;
  end if;
  -- rule-policy: technical qualification-resume-date Deferred and Suspended need the day the student is expected back.
  if new.status in ('deferred', 'suspended') then
    if new.resume_date is null then
      raise exception 'Enter the resume date: a % Qualification needs the day the student is expected back.', public.qualification_label(new.status) using errcode = '23514';
    end if;
  else
    new.resume_date := null;
  end if;
  -- rule-policy: technical qualification-complete-units Completed needs a result for every unit of the intake.
  if new.status = 'completed' then
    select count(*) filter (where not u.has_result) into v_missing from public.qualification_units(new.id) u;
    if v_missing is null or v_missing > 0 or not exists (select 1 from public.qualification_units(new.id)) then
      raise exception 'A Qualification is Completed only when every unit has a result (% without one).', coalesce(v_missing, 0) using errcode = '23514';
    end if;
  end if;
  -- System moves (placement, archive, application withdrawn) record the day they happen as the withdrawal date.
  if new.status = 'withdrawn' and new.withdrawn_on is null and (v_system or v_undo or coalesce(current_setting('qualification.effective_on', true), '') <> '') then
    new.withdrawn_on := v_eff;
  end if;
  new.status_reason := nullif(btrim(coalesce(nullif(current_setting('qualification.reason', true), ''), case when new.status_reason is distinct from old.status_reason then new.status_reason end, '')), '');
-- rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
   new.status_note := nullif(btrim(coalesce(nullif(current_setting('qualification.note', true), ''), case when new.status_note is distinct from old.status_note then new.status_note end, '')), '');
  -- QUALIFICATION-BRIEF: the actual completion date follows the final status
  -- rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  new.actual_completion_date := case when new.status = 'completed' then v_eff when new.status = 'withdrawn' then coalesce(new.withdrawn_on, v_eff) end;
  new.status_changed_at := now();
  return new;
end $function$;

-- 7. intake_enrolments_withdrawal / unit_status_target: unfinished units -> 40 on the cancel date, results kept, never "0" (QUALIFICATION-CANCEL-OUTCOMES).
CREATE OR REPLACE FUNCTION public.intake_enrolments_withdrawal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u record;
begin
  if tg_when = 'BEFORE' then
    if new.status = 'withdrawn' and new.withdrawn_on is null then
      raise exception 'Enter the date the student withdrew. AVETMISS reports every unfinished unit as withdrawn on that date.'
        using errcode = 'check_violation';
    end if;
    if new.status is distinct from 'withdrawn' then new.withdrawn_on := null; end if;
    return new;
  end if;
  -- AFTER: every unit without a final result is withdrawn (40) on the cancel date; finished results (20 / 30 / 51 / 60 ...) are kept.
  -- rule-policy: technical qualification-cancel-outcomes 2026-12-07 owner (QUALIFICATION-CANCEL-OUTCOMES): unfinished units get 40 with the cancel date, never "0"; no configurable value.
  if new.status = 'withdrawn' then
    for u in select x.unit_id from lms_unit_students x
              where x.intake_id = new.intake_id and x.student_id = new.student_id
                and (x.outcome_code is null or x.outcome_code in ('70','85')) loop
      begin
        update lms_unit_students x
           set outcome_code = '40',
               actual_end_date = new.withdrawn_on,
               actual_start_date = least(coalesce(x.actual_start_date, x.assigned_start_date, new.withdrawn_on), new.withdrawn_on),
               outcome_recorded_at = now(),
               outcome_recorded_by = auth.uid()
         where x.intake_id = new.intake_id and x.student_id = new.student_id and x.unit_id = u.unit_id;
      exception when check_violation or not_null_violation then
        null; -- an AVETMISS check refused this unit (e.g. no delivery location): left as it was, shown on the AVETMISS units report
      end;
    end loop;
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.unit_status_target(p_student uuid, p_unit text, p_intake uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.lms_unit_students; e public.intake_enrolments; v_today date := public.course_intake_today(); v_first date; v_start date; v_end date;
begin
  select * into r from public.lms_unit_students where student_id = p_student and unit_id = p_unit and intake_id = p_intake;
  if r.student_id is null or r.outcome_manual then return null; end if;
  -- rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): only an empty status, 70 or 85 moves; results are never rewritten.
  if coalesce(r.outcome_code, '') not in ('', '70', '85') then return null; end if;
  select * into e from public.intake_enrolments x where x.student_id = p_student and x.course_id = r.course_id and x.archived_at is null
   order by (x.intake_id = r.intake_id) desc nulls last, x.status_changed_at desc nulls last limit 1;
  if e.id is null then return null; end if;
  select min(x.session_date) into v_first from public.delivery_sessions(p_student, p_unit) x where x.delivered and not x.paused;
  v_start := coalesce(r.actual_start_date, v_first, r.assigned_start_date);
  if e.status = 'withdrawn' then
    -- rule-policy: technical qualification-cancel-outcomes 2026-12-07 owner (QUALIFICATION-CANCEL-OUTCOMES): a Cancelled Qualification's unfinished unit is 40 on the cancel date, never "0"; no configurable value.
    v_end := least(coalesce(e.withdrawn_on, v_today), v_today);
    return jsonb_build_object('code', '40', 'start', least(v_start, v_end), 'end', v_end);
  elsif e.status = 'completed' then
    return null;
  elsif e.status in ('deferred', 'suspended') then
    return jsonb_build_object('code', case when v_first is not null then '70' else '85' end, 'start', case when v_first is not null then v_start end);
  end if;
  if v_first is not null or coalesce(r.actual_start_date, r.assigned_start_date) <= v_today then
    return jsonb_build_object('code', '70', 'start', v_start);
  end if;
  return jsonb_build_object('code', '85');
end $function$;

-- 8. Record induction (RECORD-INDUCTION): Tentative until the induction is recorded; then it starts on the later date.
CREATE OR REPLACE FUNCTION public.qualification_start_due(p_enrolment uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; n integer := 0; v_from date;
begin
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Tentative while the application waits for its induction; then the later of the induction date and the start date; no configurable value.
  for r in select e.id, public.qualification_start_on(e.id) s from public.intake_enrolments e
            where e.status = 'tentative' and (p_enrolment is null or e.id = p_enrolment)
              and not public.qualification_waits_induction(e.application_id)
              and public.qualification_start_on(e.id) <= public.course_intake_today() loop
    v_from := nullif(current_setting('qualification.effective_on', true), '');
    perform set_config('qualification.system', 'on', true);
    perform set_config('qualification.reason', 'Course started', true);
    perform set_config('qualification.effective_on', coalesce(r.s, public.course_intake_today())::text, true);
    update public.intake_enrolments set status = 'active' where id = r.id;
    perform set_config('qualification.effective_on', coalesce(v_from::text, ''), true);
    perform set_config('qualification.reason', '', true);
    perform set_config('qualification.system', '', true);
    n := n + 1;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_status_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_eff date := coalesce(nullif(current_setting('qualification.effective_on', true), '')::date, public.course_intake_today());
  v_ev uuid := nullif(current_setting('qualification.evidence', true), '')::uuid;
  v_quiet boolean := coalesce(current_setting('qualification.quiet', true), '') = 'on';
  v_app public.enrollment_applications; v_other_live integer; v_other_open integer;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, note, evidence_document_id, effective_on, changed_by, changed_by_name)
  values (new.id, case when tg_op = 'UPDATE' then old.status end, new.status, new.status_reason, new.status_note, v_ev,
    case when new.status = 'withdrawn' then coalesce(new.withdrawn_on, v_eff) else v_eff end, auth.uid(), public.qualification_actor_name());
  -- rule-policy: regulatory qualification-prisms-14-days A CoE student who defers, is suspended or cancelled is reported in PRISMS within 14 days (ESOS Act 2000 s19 / National Code 2018 Standard 9, https://www.legislation.gov.au/C2004A00757/latest/text)
  if tg_op = 'UPDATE' and not v_quiet and new.enrolment_type = 'CoE' and new.status in ('deferred', 'suspended', 'withdrawn') then
    perform public.qualification_open_task('prisms_report', new.status, new.id, new.application_id, new.student_id,
      'Report in PRISMS within 14 days', 'Qualification ' || public.qualification_label(new.status) || coalesce(': ' || new.status_reason, '') || '.',
      v_eff + 14);
  end if;
  if tg_op = 'UPDATE' and not v_quiet and new.status = 'withdrawn' then
    perform public.qualification_open_task('refund_check', 'withdrawn', new.id, new.application_id, new.student_id,
      'Check for a refund', 'Qualification Cancelled' || coalesce(': ' || new.status_reason, '') || '. Check the fees paid and any refund owed.', v_eff + 14);
  end if;
  if new.application_id is null or v_quiet then return null; end if;
  select * into v_app from public.enrollment_applications where id = new.application_id;
  if v_app.id is null then return null; end if;
  select count(*) filter (where e.status in ('tentative', 'active', 'deferred', 'suspended')),
         count(*) filter (where e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    into v_other_live, v_other_open
    from public.intake_enrolments e where e.application_id = v_app.id and e.id <> new.id;
  -- rule-policy: technical application-follows-qualification The application follows its Qualification: started -> Active, finished -> Completed, all cancelled -> Withdrawn, undone -> back.
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): an application Awaiting induction becomes Active only once its induction is recorded; no configurable value.
  if new.status = 'active' and v_app.status in ('enrolled', 'awaiting_induction') and not public.qualification_waits_induction(v_app.id) then
    perform public.qualification_move_application(v_app.id, 'active', 'Qualification In Progress');
  elsif new.status = 'completed' and v_other_live = 0 and v_app.status in ('enrolled', 'awaiting_induction', 'active') then
    perform public.qualification_move_application(v_app.id, 'completed', 'Qualification Completed');
  elsif new.status = 'withdrawn' and v_other_live = 0 and v_app.status not in ('withdrawn', 'rejected', 'completed') then
    if v_other_open > 0 then
      perform public.qualification_move_application(v_app.id, 'completed', 'Qualification cancelled; the other Qualification is Completed');
    else
      perform public.qualification_move_application(v_app.id, 'withdrawn', 'Qualification cancelled');
    end if;
  elsif tg_op = 'UPDATE' and old.status in ('withdrawn', 'completed') and new.status in ('tentative', 'active', 'deferred', 'suspended')
        and v_app.status in ('withdrawn', 'rejected', 'completed') then
    perform public.qualification_move_application(v_app.id, case when new.status = 'tentative' then 'awaiting_induction' else 'active' end,
      'Qualification ' || public.qualification_label(old.status) || ' undone');
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_sync_application(p_application uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): an application Awaiting induction becomes Active only once its induction is recorded; no configurable value.
  if exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status in ('enrolled', 'awaiting_induction'))
     and not public.qualification_waits_induction(p_application)
     -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): only a running Qualification makes the application Active; no configurable value.
     and exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.status in ('active', 'deferred', 'suspended')) then
    perform public.qualification_move_application(p_application, 'active', 'Qualification In Progress');
  end if;
end $function$;

-- 9. SK00000225 (ZZ TEST application 4564251f): its Qualification b948594a, made by Enrol in batch before this fix, names its application.
-- rule-policy: technical enrol-links-application 2026-12-07 owner (ENROL-LINKS-APPLICATION): one-off link of a test Qualification to its application; no configurable value.
update public.intake_enrolments set application_id = '4564251f-1074-42a7-b5d0-65187f1be3f1'
 where id = 'b948594a-4aa3-4482-81a5-68e69a90fc9e' and application_id is null
   and exists (select 1 from public.enrollment_applications a where a.id = '4564251f-1074-42a7-b5d0-65187f1be3f1');

-- 10. Hosted test data (owner 2026-12-07: everything on live is test data): unit results written as "0" by the old cancel are
-- withdrawn (40) on their Qualification's cancel date, the same as a cancel now does; one log row per student with the count.
do $$
declare r record; v_n integer; v_total integer := 0;
begin
  for r in select x.student_id, x.intake_id, e.id as enrolment_id, coalesce(e.withdrawn_on, current_date) as cancel_on
             from public.lms_unit_students x join public.intake_enrolments e on e.intake_id = x.intake_id and e.student_id = x.student_id
            -- rule-policy: technical qualification-cancel-outcomes 2026-12-07 owner (QUALIFICATION-CANCEL-OUTCOMES): one-off clean-up of "0" results; no configurable value.
            where x.outcome_code = '0' group by x.student_id, x.intake_id, e.id, e.withdrawn_on loop
    update public.lms_unit_students x
       set outcome_code = '40', actual_end_date = r.cancel_on,
           actual_start_date = least(coalesce(x.actual_start_date, x.assigned_start_date, r.cancel_on), r.cancel_on),
           outcome_recorded_at = now()
     -- rule-policy: technical qualification-cancel-outcomes 2026-12-07 owner (QUALIFICATION-CANCEL-OUTCOMES): one-off clean-up of "0" results; no configurable value.
     where x.intake_id = r.intake_id and x.student_id = r.student_id and x.outcome_code = '0';
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
    insert into public.lms_audit_log(actor, action, entity, entity_id, reason, before, after)
    values (null, 'unit_outcome_zero_cleared', 'student', r.student_id::text,
            'Owner 2026-12-07: hosted test data; outcome "0" is never reported, cancelled units are 40 on the cancel date',
            jsonb_build_object('outcome', '0', 'units', v_n, 'qualification', r.enrolment_id),
            jsonb_build_object('outcome', '40', 'units', v_n, 'end', r.cancel_on));
  end loop;
  raise notice 'unit results "0" -> 40: %', v_total;
end $$;

-- 11. SK00000225: USI B237478788 was typed by hand, never verified, and could belong to a real person: cleared and logged.
do $$
declare v_id uuid;
begin
  -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): one-off removal of an unverified test USI; no configurable value.
  update public.enrollment_students s set details = s.details - 'usi_number'
   where s.student_number = 'SK00000225' and upper(btrim(s.details->>'usi_number')) = 'B237478788'
  returning s.id into v_id;
  if v_id is not null then
    insert into public.lms_audit_log(actor, action, entity, entity_id, reason, before, after)
    values (null, 'student_usi_cleared', 'student', v_id::text,
            'Owner 2026-12-07: unverified USI typed by hand on a TEST student, could belong to a real person; a test-environment USI comes from the USI service once it has a test mode',
            jsonb_build_object('usi_number', 'B237478788'), jsonb_build_object('usi_number', null));
  end if;
end $$;
