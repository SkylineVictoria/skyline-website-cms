-- PASSPORT-NAME-TEXT (owner 2026-12-17): the upload check no longer sends the passport file to the document reader. Since
-- ACADEMIC-BUNDLES (f54faf24) the reader saw the passport next to every upload and listed it among the upload's contents, so every
-- academic / English upload of a student with a passport was refused ("This file also contains a passport").
-- The name comparison now uses the passport's first given name as text: the value staff or the wizard confirmed, else the value read
-- from the passport, else (passport not read yet) the first name on the student's / staff member's record.
-- current_upload_passport keeps its signature and keys and adds firstName. Body from hosted (20261127150517 student_documents).
-- rules-register: PASSPORT-NAME-TEXT
create or replace function public.current_upload_passport(p_bucket text, p_owner uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare reference jsonb;
begin
  -- rule-policy: technical passport-name-text 2026-12-17 owner (PASSPORT-NAME-TEXT): the name compared is the passport first name as stored (confirmed, else read, else the person's record); no configurable value.
  if p_bucket = 'enrollment-documents' then
    select jsonb_build_object('id', d.id, 'storage_path', d.storage_path, 'mime_type', d.mime_type, 'filename', d.filename,
      'firstName', coalesce(nullif(btrim(d.metadata #>> '{extraction,confirmed,first_name}'), ''), nullif(btrim(d.metadata #>> '{extraction,extracted,first_name}'), ''),
        -- rule-policy: technical passport-name-text 2026-12-17 owner (PASSPORT-NAME-TEXT): until the passport is read, the student's recorded first name; no configurable value.
        (select nullif(btrim(s.details ->> 'first_name'), '') from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where a.id = p_owner)))
    into reference from public.enrollment_application_documents d
    where d.id in (select public.application_document_ids(p_owner)) and d.is_current and d.category = 'Passport' and d.bucket_name = p_bucket
    order by d.created_at desc, d.id desc limit 1;
  -- rule-policy: technical passport-name-text 2026-12-17 owner (PASSPORT-NAME-TEXT): the name compared is the passport first name as stored (confirmed, else read, else the person's record); no configurable value.
  elsif p_bucket = 'staff-documents' then
    select jsonb_build_object('id', d.id, 'storage_path', d.storage_path, 'mime_type', d.mime_type, 'filename', d.filename,
      'firstName', coalesce(nullif(btrim(d.extracted ->> 'first_name'), ''), (select nullif(btrim(p.first_name), '') from hr.staff_profiles p where p.id = p_owner)))
    into reference from hr.staff_documents d
    where d.profile_id = p_owner and d.is_current and d.category = 'Passport' and d.bucket_name = p_bucket
    order by d.created_at desc, d.id desc limit 1;
  end if;
  return reference;
end;
$function$;
