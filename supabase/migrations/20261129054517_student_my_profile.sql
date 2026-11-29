-- STUDENT-PROFILE-PORTAL (owner 2026-11-29: "have the student see the new changes also on his workspace"). The student sees, under
-- Student Portal › My profile, the same profile as staff (photo, section cards, AVETMISS warning), read-only:
--   * public.student_my_profile(): for the signed-in student only (public.portal_student_id()): their student id, their photo's place and
--     the aXcelerate fields that are the student's own details (overseas address, residency, USI verified). Staff-only aXcelerate fields
--     (lead source, division, comment, notes, ids) are never returned.
--   * public.student_my_photo_path() and storage policy axcelerate_documents_student_photo: a student may read their own photo file in the
--     private bucket axcelerate-documents and nothing else there (their imported documents stay staff only).
-- The student's own enrollment_students row is already readable (policy enrollment_students_self_read). Nothing is written.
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
                 where k = any (array['SADDRESS1', 'SCITY', 'SSTATE', 'SPOSTCODE', 'SCOUNTRY', 'FKRESIDENCYSTATUSNAME', 'USI_VERIFIED'])));
end $$;
revoke all on function public.student_my_profile() from public, anon;
grant execute on function public.student_my_profile() to authenticated;

drop policy if exists axcelerate_documents_student_photo on storage.objects;
create policy axcelerate_documents_student_photo on storage.objects for select to authenticated
  using (bucket_id = 'axcelerate-documents' and name = public.student_my_photo_path());

commit;
