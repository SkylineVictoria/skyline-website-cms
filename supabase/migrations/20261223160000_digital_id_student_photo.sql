-- DIGITAL-ID-FIX (owner 2026-12-23: "Allow me to generate whole thing from here. drawer open and fix problem"): an admin adds or replaces a
-- student's ID photo from the ID cards drawer, after induction too. The photo is kept like the induction photo (a document of each open
-- Qualification, kind 'photo'), so every screen that shows the student photo shows it. Logged in the ID history (photo_added) and the audit log.
-- rules-register: DIGITAL-ID-FIX

-- rule-policy: security digital-id-fix 2026-12-23 owner (DIGITAL-ID-FIX): only an admin adds a student's ID photo here, never in Switch view; no configurable value.
create or replace function public.digital_id_student_photo_save(p_student uuid, p_photo jsonb, p_source text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
-- rule-policy: security digital-id-fix 2026-12-23 owner (DIGITAL-ID-FIX): admin only, never in Switch view; no configurable value.
declare s public.enrollment_students; b bytea; v_sha text; v_file text; e record; n integer := 0; d public.digital_ids;
begin
  if auth.uid() is null or not coalesce(public.cms_is_admin(), false) then
    raise exception 'Only an admin can add a student''s ID photo.' using errcode = '42501';
  end if;
  if public.admin_view_current() is not null then
    raise exception 'Switch view is read-only here. Go Back to admin to add the photo.' using errcode = '42501';
  end if;
  select * into s from public.enrollment_students where id = p_student;
  if s.id is null then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  if p_source is null or p_source not in ('camera', 'upload') then raise exception 'Take the photo again.' using errcode = '22023'; end if;
  -- rule-policy: technical digital-id-fix 2026-12-23 owner (DIGITAL-ID-FIX): a JPEG or PNG of 10 MB at most, like the induction photo; no configurable value.
  b := skyline_private.induction_file(p_photo, 'The photo', array['png', 'jpeg'], 10485760);
  if b is null then raise exception 'Take the photo again.' using errcode = '22023'; end if;
  v_sha := encode(sha256(b), 'hex');
  v_file := 'student-id-photo-' || to_char(now() at time zone 'Australia/Melbourne', 'YYYYMMDD-HH24MISS') || case when skyline_private.induction_mime(b) = 'image/png' then '.png' else '.jpg' end;
  -- rule-policy: technical digital-id-fix 2026-12-23 owner (DIGITAL-ID-FIX): kept on each open Qualification, as at induction; no configurable value.
  for e in select y.id from public.intake_enrolments y where y.student_id = s.id and y.status in ('tentative', 'active') and y.archived_at is null loop
    n := n + 1;
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
    values (e.id, 'photo', 'Photo for the student ID card', v_file, skyline_private.induction_mime(b), octet_length(b), v_sha, b, true, auth.uid());
  end loop;
  if n = 0 then
    raise exception 'This student has no Qualification in progress, so the photo cannot be kept yet. Open the student record first.' using errcode = '22023';
  end if;
  d := skyline_private.digital_id_ensure('student', s.id, auth.uid());
  insert into public.digital_id_events(digital_id, action, actor) values (d.id, 'photo_added', auth.uid());
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, tenant_id, detail)
  values (auth.uid(), 'Admin', 'slit_admin', 'digital_id_student_photo_saved', 'student', s.id::text, s.tenant_id,
          jsonb_build_object('student', s.id, 'sha256', v_sha, 'source', p_source, 'bytes', octet_length(b)));
  return skyline_private.digital_id_state('student', s.id);
end $$;

revoke all on function public.digital_id_student_photo_save(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.digital_id_student_photo_save(uuid, jsonb, text) to authenticated, service_role;
