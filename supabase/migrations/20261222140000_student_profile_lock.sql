-- STUDENT-PROFILE-LOCK (owner 2026-12-22): "the induction form locks these details, but student_profile_save still accepts them from a
-- student's own login". student_profile_save now refuses a student's save that includes title, first / middle / last name, gender, date
-- of birth, city or country of birth, nationality or citizenship (the whole save; nothing is partly saved), with "This detail can only be
-- corrected by SLIT staff. Please contact student support." The Australian address, mobile, phone, alternative email, preferred name and
-- emergency contact stay editable and logged in student_profile_changes as before. Staff, agents and agency admins: unchanged.
-- The function body is hosted's (pg_get_functiondef, 2026-12-22) with only the locked list and its check added.
-- AVETMISS: no column added or changed; the locked answers feed NAT00080 (name, sex, date of birth, country of birth) and are now changed
-- only by staff after the student's own entry on the application. rules-register: STUDENT-PROFILE-LOCK

CREATE OR REPLACE FUNCTION public.student_profile_save(p_student uuid, p_values jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): who may edit the student's own details and which; fixed, no configurable value.
declare s public.enrollment_students; v_as text; k text; v jsonb; v_clean jsonb := '{}'::jsonb; v_errors jsonb; v_old jsonb; n integer := 0;
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): the student's own details only; the application's answers stay read-only.
  v_keys text[] := array['title', 'first_name', 'middle_name', 'last_name', 'preferred_name', 'gender', 'dob', 'birth_city', 'birth_country',
    'nationality', 'citizenship', 'alternative_email', 'mobile', 'phone', 'address_type', 'au_building', 'au_unit', 'au_street', 'au_suburb',
    'au_state', 'au_zip', 'ec_name', 'ec_relationship', 'ec_phone', 'ec_email'];
  -- rule-policy: technical student-profile-lock 2026-12-22 owner (STUDENT-PROFILE-LOCK): identity details a student may not change themselves; fixed, no configurable value.
  v_locked text[] := array['title', 'first_name', 'middle_name', 'last_name', 'gender', 'dob', 'birth_city', 'birth_country', 'nationality', 'citizenship'];
begin
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): who may edit the student's own details and which; fixed, no configurable value.
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into s from public.enrollment_students where id = p_student;
  if not found then raise exception 'Student not found' using errcode = 'P0002'; end if;
  v_as := case
    when public.cms_is_staff() or public.portal_is_slit_admin() then 'staff'
    when p_student = public.portal_student_id() then 'student'
    when exists (select 1 from public.agents g where g.id = s.agent_id and g.profile_id = public.portal_profile_id()) then 'agent'
    when s.agency_id = public.portal_agency_id() and public.portal_is_agency_admin() then 'agency_admin' end;
  if v_as is null then raise exception 'You cannot change this student''s details' using errcode = '42501'; end if;
  if jsonb_typeof(p_values) is distinct from 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  -- STUDENT-PROFILE-LOCK (owner 2026-12-22): from their own login a student changes only their Australian address, mobile, phone,
  -- alternative email, preferred name and emergency contact. A save that includes any identity detail is refused whole (nothing is
  -- saved); SLIT staff correct those (logged below). Agents and agency admins are unchanged.
  -- rule-policy: technical student-profile-lock 2026-12-22 owner (STUDENT-PROFILE-LOCK): identity details a student may not change themselves; fixed, no configurable value.
  if v_as = 'student' and exists (select 1 from jsonb_object_keys(p_values) as j(field) where j.field = any (v_locked)) then
    raise exception 'This detail can only be corrected by SLIT staff. Please contact student support.' using errcode = '42501';
  end if;
  for k, v in select * from jsonb_each(p_values) loop
    if not (k = any (v_keys)) then raise exception 'The answer "%" is not part of the student''s own details', k using errcode = '22023'; end if;
    if jsonb_typeof(v) not in ('string', 'null') or char_length(coalesce(v #>> '{}', '')) > 200 then
      raise exception 'The answer "%" is too long or not text', k using errcode = '22023';
    end if;
    v_clean := v_clean || jsonb_build_object(k, btrim(coalesce(v #>> '{}', '')));
  end loop;
  if v_clean ? 'first_name' and v_clean->>'first_name' = '' and coalesce(v_clean->>'last_name', s.details->>'last_name', '') = '' then
    raise exception 'Enter the student''s name' using errcode = '23514';
  end if;
  if coalesce(v_clean->>'dob', '') <> '' and public.student_safe_date(v_clean->>'dob') is null then
    raise exception 'Enter the date of birth as a date' using errcode = '23514';
  end if;
  v_errors := public.avetmiss_field_errors(v_clean);
  if v_errors <> '{}'::jsonb then
    raise exception '%', (select string_agg(value #>> '{}', ' ') from jsonb_each(v_errors)) using errcode = '23514', detail = v_errors::text;
  end if;
  v_old := coalesce(s.details, '{}'::jsonb);
  for k in select jsonb_object_keys(v_clean) loop
    if coalesce(v_old->>k, '') is distinct from v_clean->>k then
      insert into public.student_profile_changes(student_id, field, old_value, new_value, changed_by, changed_as)
      values (p_student, k, v_old->>k, v_clean->>k, auth.uid(), v_as);
      n := n + 1;
    end if;
  end loop;
  if n > 0 then perform public.student_apply_details(p_student, v_clean, null); end if;
  return jsonb_build_object('changed', n);
end $function$;

revoke all on function public.student_profile_save(uuid, jsonb) from public, anon;
grant execute on function public.student_profile_save(uuid, jsonb) to authenticated;
