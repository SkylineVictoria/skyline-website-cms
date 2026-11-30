-- STUDENT-PROFILE-PORTAL (owner 2026-11-29: "have the student see the new changes also on his workspace"). The student sees, under
-- Student Portal › My profile, the same profile as staff (photo, section cards, AVETMISS warning), read-only:
--   * public.student_my_profile(): for the signed-in student only (public.portal_student_id()): their student id, their photo's place and
--     the aXcelerate fields that are the student's own details (overseas address, residency, USI verified). Staff-only aXcelerate fields
--     (lead source, division, comment, notes, ids) are never returned.
--   * public.student_my_photo_path() and storage policy axcelerate_documents_student_photo: a student may read their own photo file in the
--     private bucket axcelerate-documents and nothing else there (their imported documents stay staff only).
--   * public.student_profile_save(student, values) (STUDENT-PROFILE-EDIT, owner 2026-11-29: "student related info let admin, agent and
--     student edit"): SLIT staff, the student's agent, their agency admin and the student themselves save the student's own details
--     (personal, contact, address, emergency contact) straight away. Only those keys are taken (not the sign-in email, not the visa,
--     language, study or work answers, which stay with the application, read-only); the AVETMISS answer check (avetmiss_field_errors) and
--     the student table's AVETMISS triggers refuse a bad value (23514). Each changed answer is kept in public.student_profile_changes
--     (who, as what, old and new value, when), staff read.
-- The student's own enrollment_students row is already readable (policy enrollment_students_self_read). The save goes through student_apply_details, as the application form's.
begin;

create or replace function public.student_my_photo_path()
returns text language sql stable security definer set search_path = public as $$
  select p.photo_path from public.student_external_profiles p where p.student_id = public.portal_student_id();
$$;
revoke all on function public.student_my_photo_path() from public, anon;
grant execute on function public.student_my_photo_path() to authenticated;

create or replace function public.student_my_profile()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); p public.student_external_profiles;
begin
  if v_student is null then return null; end if;
  select * into p from public.student_external_profiles where student_id = v_student;
  -- rule-policy: technical student-profile-portal 2026-11-29 owner (STUDENT-PROFILE-PORTAL): the student sees only their own details from aXcelerate; fixed, no configurable value.
  return jsonb_build_object('student_id', v_student, 'photo_path', p.photo_path,
    'profile', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(coalesce(p.profile, '{}'::jsonb)) e(k, v)
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): who may edit the student's own details and which; fixed, no configurable value.
                 where k = any (array['SADDRESS1', 'SCITY', 'SSTATE', 'SPOSTCODE', 'SCOUNTRY', 'FKRESIDENCYSTATUSNAME', 'USI_VERIFIED'])));
end $$;
revoke all on function public.student_my_profile() from public, anon;
grant execute on function public.student_my_profile() to authenticated;

drop policy if exists axcelerate_documents_student_photo on storage.objects;
create policy axcelerate_documents_student_photo on storage.objects for select to authenticated
  using (bucket_id = 'axcelerate-documents' and name = public.student_my_photo_path());

create table if not exists public.student_profile_changes (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  field text not null,
  old_value text,
  new_value text,
  changed_by uuid,
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): who may edit the student's own details; fixed, no configurable value.
  changed_as text not null check (changed_as in ('staff', 'agent', 'agency_admin', 'student')),
  changed_at timestamptz not null default now()
);
create index if not exists student_profile_changes_student on public.student_profile_changes(student_id, changed_at desc);
alter table public.student_profile_changes enable row level security;
drop policy if exists student_profile_changes_staff_read on public.student_profile_changes;
create policy student_profile_changes_staff_read on public.student_profile_changes for select to authenticated using (public.cms_is_staff());
revoke all on public.student_profile_changes from anon;
grant select on public.student_profile_changes to authenticated;

create or replace function public.student_profile_save(p_student uuid, p_values jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): who may edit the student's own details and which; fixed, no configurable value.
declare s public.enrollment_students; v_as text; k text; v jsonb; v_clean jsonb := '{}'::jsonb; v_errors jsonb; v_old jsonb; n integer := 0;
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): the student's own details only; the application's answers stay read-only.
  v_keys text[] := array['title', 'first_name', 'middle_name', 'last_name', 'preferred_name', 'gender', 'dob', 'birth_city', 'birth_country',
    'nationality', 'citizenship', 'alternative_email', 'mobile', 'phone', 'address_type', 'au_building', 'au_unit', 'au_street', 'au_suburb',
    'au_state', 'au_zip', 'ec_name', 'ec_relationship', 'ec_phone', 'ec_email'];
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
end $$;
revoke all on function public.student_profile_save(uuid, jsonb) from public, anon;
grant execute on function public.student_profile_save(uuid, jsonb) to authenticated;

commit;
