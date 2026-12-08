-- STUDENT-NAME-CORRECT + TEST-USI-PLACEMENT (owner 2026-12-08).
-- 1. "Correct student name" (Admin / RTO Manager, never in Switch view) on submitted and enrolled records: first, middle and family
--    name, or one single name, with a reason. public.student_name_correct updates the student record (details first / middle / last
--    name, full_name), which is where every application of the student keeps its name answers (application_route_student_fields
--    moves them there; the application's own answers are not written, so a signed application stays as signed), and logs old -> new
--    (portal_audit_log student_name_corrected). The screen then runs USI Verify. Documents already issued (offer letter, CoE) are not
--    touched. public.student_name_current reads the name for the form.
-- 2. TEST students (enrollment_students.is_test) are placed without a USI the Registry verified, while the USI test environment is not
--    configured: avetmiss_student_missing no longer lists "USI" for them, student_usi_needs_verified is false for them (Issue CoE check
--    and Issue), and every such placement is logged ("TEST student, USI test environment not configured", portal_audit_log
--    usi_test_exempt). Real students keep the verified-USI rule unchanged.
-- AVETMISS (register AVM-NAME-CORRECT, AVM-USI-TEST): the corrected name is the NAT00080 / NAT00085 name (student details; with the USI
-- name of USI-REGISTRY-NAME when the USI was verified with one). TEST students are in no NAT file, so a TEST placement without a USI
-- reports nothing.
begin;

-- 1. Read the name for the form.
create or replace function public.student_name_current(p_student uuid, p_application uuid default null) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $f$
-- rule-policy: technical student-name-correct STUDENT-NAME-CORRECT (owner 2026-12-08): Admin / RTO Manager correct a student's name with a reason; no configurable value.
declare v_student uuid := p_student; s public.enrollment_students;
begin
 if not (public.cms_is_admin() or public.cms_is_rto_manager()) then raise exception 'Only an Admin or RTO Manager can correct a student''s name.' using errcode = '42501'; end if;
 if v_student is null then select student_id into v_student from public.enrollment_applications where id = p_application; end if;
 select * into s from public.enrollment_students where id = v_student;
 if not found then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object('studentId', s.id, 'studentNumber', s.student_number, 'fullName', s.full_name,
  'firstName', coalesce(s.details ->> 'first_name', ''), 'middleName', coalesce(s.details ->> 'middle_name', ''), 'familyName', coalesce(s.details ->> 'last_name', ''));
end $f$;
revoke all on function public.student_name_current(uuid, uuid) from public, anon;
grant execute on function public.student_name_current(uuid, uuid) to authenticated;

-- 2. Correct it.
create or replace function public.student_name_correct(p_student uuid, p_application uuid, p_first text, p_middle text, p_family text, p_single text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $f$
-- rule-policy: technical student-name-correct STUDENT-NAME-CORRECT (owner 2026-12-08): Admin / RTO Manager correct a student's name with a reason; name characters and lengths only; no configurable value.
declare v_student uuid := p_student; s public.enrollment_students; a public.enrollment_applications;
 v_first text := btrim(regexp_replace(coalesce(p_first, ''), '\s+', ' ', 'g'));
 v_middle text := btrim(regexp_replace(coalesce(p_middle, ''), '\s+', ' ', 'g'));
 v_family text := btrim(regexp_replace(coalesce(p_family, ''), '\s+', ' ', 'g'));
 v_single text := btrim(regexp_replace(coalesce(p_single, ''), '\s+', ' ', 'g'));
 v_reason text := btrim(coalesce(p_reason, '')); v_full text; v_old jsonb; v_new jsonb; v_apps uuid[] := '{}';
 v_verify uuid; v_usi text;
begin
 if not (public.cms_is_admin() or public.cms_is_rto_manager()) then raise exception 'Only an Admin or RTO Manager can correct a student''s name.' using errcode = '42501'; end if;
 if public.admin_view_current() is not null then raise exception 'Switch view: a student''s name cannot be corrected while you are signed in as another person. Go Back to admin.' using errcode = '42501'; end if;
 if v_student is null then select student_id into v_student from public.enrollment_applications where id = p_application; end if;
 select * into s from public.enrollment_students where id = v_student for update;
 if not found then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 if p_application is not null and not exists (select 1 from public.enrollment_applications where id = p_application and student_id = s.id) then
  raise exception 'That application is not this student''s.' using errcode = '22023';
 end if;
 if v_reason = '' then raise exception 'Give the reason for the correction.' using errcode = '23514'; end if;
 if char_length(v_reason) > 500 then raise exception 'Keep the reason under 500 characters.' using errcode = '23514'; end if;
 if v_single <> '' then
  if v_first <> '' or v_middle <> '' or v_family <> '' then raise exception 'Enter a first and family name, or only a single name.' using errcode = '23514'; end if;
  v_first := ''; v_middle := ''; v_family := v_single;
 elsif v_first = '' or v_family = '' then
  raise exception 'Enter the first name and the family name (or a single name for a student with only one name).' using errcode = '23514';
 end if;
 if (v_first <> '' and v_first !~ '^[[:alpha:]][[:alpha:] ''.-]*$') or (v_middle <> '' and v_middle !~ '^[[:alpha:]][[:alpha:] ''.-]*$')
    or v_family !~ '^[[:alpha:]][[:alpha:] ''.-]*$' then
  raise exception 'Names can have letters, spaces, hyphens, apostrophes and full stops only.' using errcode = '23514';
 end if;
 if char_length(v_first) > 60 or char_length(v_middle) > 100 or char_length(v_family) > 60 then
  raise exception 'A name is too long (first and family name up to 60 characters, middle names up to 100).' using errcode = '23514';
 end if;
 v_full := concat_ws(' ', nullif(v_first, ''), nullif(v_middle, ''), v_family);
 v_old := jsonb_build_object('firstName', coalesce(s.details ->> 'first_name', ''), 'middleName', coalesce(s.details ->> 'middle_name', ''),
  'familyName', coalesce(s.details ->> 'last_name', ''), 'fullName', coalesce(s.full_name, ''));
 v_new := jsonb_build_object('firstName', v_first, 'middleName', v_middle, 'familyName', v_family, 'fullName', v_full);
 if v_old = v_new then raise exception 'The name is already this: nothing to correct.' using errcode = '22023'; end if;

 update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', v_first, 'middle_name', v_middle, 'last_name', v_family),
  full_name = v_full where id = s.id;
 -- The student's applications read their name answers from this record.
 select coalesce(array_agg(x.id order by x.created_at), '{}') into v_apps from public.enrollment_applications x where x.student_id = s.id;

 -- The application to verify the USI on: this one, else the student's latest with a USI.
 select x.id, coalesce(nullif(btrim(u.usi), ''), nullif(upper(btrim(s.details ->> 'usi_number')), '')) into v_verify, v_usi
   from public.enrollment_applications x left join public.application_usi u on u.application_id = x.id
  where x.student_id = s.id and (p_application is null or x.id = p_application)
  order by (u.usi is not null) desc, u.verified_at desc nulls last, x.updated_at desc nulls last limit 1;
 select * into a from public.enrollment_applications where id = coalesce(p_application, v_verify);
 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (auth.uid(), public.usi_actor_name(), 'staff', 'student_name_corrected', 'student', s.id::text, a.id, coalesce(a.agency_id, s.agency_id), a.tenant_id,
  jsonb_build_object('reason', v_reason, 'old', v_old, 'new', v_new, 'studentNumber', s.student_number, 'applications', to_jsonb(v_apps)));
 return jsonb_build_object('studentId', s.id, 'fullName', v_full, 'verifyApplicationId', v_verify, 'usi', v_usi, 'applications', to_jsonb(v_apps));
end $f$;
revoke all on function public.student_name_correct(uuid, uuid, text, text, text, text, text) from public, anon;
grant execute on function public.student_name_correct(uuid, uuid, text, text, text, text, text) to authenticated;

-- 4. TEST-USI-PLACEMENT: no verified USI needed for a TEST student (as 20261207240000 otherwise).
CREATE OR REPLACE FUNCTION public.student_usi_needs_verified(p_student uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): a student from a Skyline application (not aXcelerate, not a direct enrolment) needs a verified USI; no configurable value.
  select not exists (select 1 from public.axcelerate_links l where l.target_table = 'public.enrollment_students' and l.target_id = p_student::text)
     and exists (select 1 from public.enrollment_applications a where a.student_id = p_student
                  and coalesce(a.source, '') not in ('axcelerate', 'direct enrolment'))
     -- rule-policy: technical test-usi-placement TEST-USI-PLACEMENT (owner 2026-12-08): a TEST student is placed without a Registry-verified USI while the USI test environment is not configured; no configurable value.
     and not coalesce((select s.is_test from public.enrollment_students s where s.id = p_student), false);
$function$;

-- 5. avetmiss_student_missing: no "USI" for a TEST student (as 20261126124153 otherwise).
CREATE OR REPLACE FUNCTION public.avetmiss_student_missing(p_student uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s enrollment_students; d jsonb; m text[] := '{}'; v_overseas boolean; v_dob date;
begin
  select * into s from enrollment_students where id = p_student;
  if not found then return array['student record']; end if;
  d := coalesce(s.details, '{}'::jsonb);
  v_overseas := d->>'address_type' = 'Overseas Address'
    or (nullif(btrim(d->>'au_country'), '') is not null and lower(btrim(d->>'au_country')) not in ('australia', 'au'));
  begin v_dob := coalesce(s.date_of_birth, nullif(btrim(d->>'dob'), '')::date); exception when others then v_dob := null; end;

  if nullif(btrim(d->>'first_name'), '') is null and nullif(btrim(d->>'last_name'), '') is null then m := array_append(m, 'name'); end if;
  if v_dob is null then m := array_append(m, 'date of birth');
  elsif v_dob > current_date - interval '10 years' or v_dob < current_date - interval '100 years' then m := array_append(m, 'valid date of birth (age 10-100)'); end if;
  if s.sex_code is null then m := array_append(m, 'gender'); end if;
  if s.birth_country_code is null then m := array_append(m, 'country of birth');
  elsif s.birth_country_code <> '@@@@' and not exists (select 1 from avetmiss_codes where code_set = 'country' and code = s.birth_country_code) then m := array_append(m, 'valid country of birth'); end if;
  if s.home_language_code is null then m := array_append(m, 'language spoken at home');
  elsif s.home_language_code <> '@@@@' and not exists (select 1 from avetmiss_codes where code_set = 'language' and code = s.home_language_code) then m := array_append(m, 'valid language spoken at home'); end if;
  if s.home_language_code not in ('1201', '@@@@') and s.english_proficiency_code is null then m := array_append(m, 'English proficiency'); end if;
  if s.indigenous_status_code is null then m := array_append(m, 'Aboriginal or Torres Strait Islander status'); end if;
  if s.school_level_code is null then m := array_append(m, 'highest school level completed');
  elsif s.school_level_code not in ('02', '@@') and s.school_level_year is null then m := array_append(m, 'year highest school level completed'); end if;
  if s.school_level_year ~ '^[0-9]{4}$' and v_dob is not null
     and (s.school_level_year::int < extract(year from v_dob) + 5 or s.school_level_year::int > extract(year from current_date)) then
    m := array_append(m, 'valid year school completed'); end if;
  if s.at_school_flag is null then m := array_append(m, 'still at secondary school'); end if;
  if s.labour_force_code is null then m := array_append(m, 'employment status'); end if;
  if s.disability_flag is null then m := array_append(m, 'disability (yes/no)'); end if;
  if s.disability_flag = 'Y' and not exists (select 1 from student_disabilities x where x.student_id = s.id) then m := array_append(m, 'disability type'); end if;
  if s.prior_education_flag is null then m := array_append(m, 'prior education (yes/no)'); end if;
  if s.prior_education_flag = 'Y' and not exists (select 1 from student_prior_education x where x.student_id = s.id) then m := array_append(m, 'prior qualifications'); end if;
  -- USI: a consent-only row is not a USI. TEST-USI-PLACEMENT: not asked of a TEST student (in no NAT file).
  -- rule-policy: technical test-usi-placement TEST-USI-PLACEMENT (owner 2026-12-08): a TEST student needs no USI while the USI test environment is not configured; no configurable value.
  if not s.is_test and nullif(btrim(d->>'usi_number'), '') is null
     and not exists (select 1 from application_usi u join enrollment_applications a on a.id = u.application_id
                     where a.student_id = s.id and nullif(btrim(u.usi), '') is not null) then
    m := array_append(m, 'USI'); end if;
  if v_overseas then
    if nullif(btrim(coalesce(d->>'ov_street', d->>'au_street')), '') is null then m := array_append(m, 'street address'); end if;
    if nullif(btrim(coalesce(d->>'ov_suburb', d->>'au_suburb')), '') is null then m := array_append(m, 'suburb / town'); end if;
  else
    if nullif(btrim(d->>'au_street'), '') is null then m := array_append(m, 'street address'); end if;
    if nullif(btrim(d->>'au_suburb'), '') is null then m := array_append(m, 'residential suburb'); end if;
    if coalesce(btrim(d->>'au_zip'), '') !~ '^[0-9]{4}$' then m := array_append(m, 'residential postcode'); end if;
    if avetmiss_code('state', d->>'au_state') is null then m := array_append(m, 'residential state'); end if;
  end if;
  return m;
end $function$;

-- 6. intake_enrolments_avetmiss_required: as 20261207240000, plus the log of a TEST placement without a verified USI.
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
  -- TEST-USI-PLACEMENT (owner 2026-12-08): a TEST student placed without a Registry-verified USI is logged.
  -- rule-policy: technical test-usi-placement TEST-USI-PLACEMENT (owner 2026-12-08): the placement of a TEST student without a verified USI is logged; no configurable value.
  if coalesce((select s.is_test from enrollment_students s where s.id = new.student_id), false) and not public.student_usi_verified(new.student_id) then
    insert into portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
    values (auth.uid(), coalesce(public.usi_actor_name(), 'System'), 'system', 'usi_test_exempt', 'student', new.student_id::text, new.application_id,
      jsonb_build_object('note', 'TEST student, USI test environment not configured', 'intakeId', new.intake_id, 'courseId', new.course_id));
  end if;
  return new;
end $function$;

-- 7. issue_coe_voe_check: as 20261207220000, saying why a TEST student's USI item passes.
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
   'detail', case when v_usi_ok and coalesce((select s.is_test from public.enrollment_students s where s.id = a.student_id), false) and not public.student_usi_verified(a.student_id)
     then 'TEST student, USI test environment not configured: placed without a verified USI (logged)'
     when v_usi_ok then 'Verified with the USI Registry, or not needed' else 'Verify the student''s USI with the USI Registry first (USI panel): the student is placed in the intake only with a verified USI' end);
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

commit;
