-- PASSPORT-NAME-ONLY (owner 2026-12-18: "remove reading firstname plz just get firstname from passport and validate visa and english
-- against passport dont validate passport against name"): a passport upload is no longer checked against a name; the upload check reads
-- its first given name and stores it with the upload's receipt, so visa and English uploads straight after compare with it (before the
-- passport is read in full). Academic and other uploads are not compared with a name (Edge: _shared/document-ownership.ts).

alter table hr.document_category_receipts add column if not exists passport_first_name text
  check (passport_first_name is null or length(passport_first_name) between 1 and 100);
comment on column hr.document_category_receipts.passport_first_name is 'PASSPORT-NAME-ONLY: the first given name a passport upload read at upload (Passport receipts only). Not AVETMISS.';

-- The upload check's receipt, with the first name a passport upload read (the four-argument form stays for callers deployed before).
create or replace function public.record_passport_matched_document(p_bucket text, p_path text, p_category text, p_passport_id uuid, p_first_name text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_bucket is null or p_bucket not in ('enrollment-documents', 'staff-documents')
     or hr.requires_document_category_check(p_category) is distinct from true
     or (p_category <> 'Passport' and p_passport_id is null) then
    return false;
  end if;
  insert into hr.document_category_receipts (object_id, category, object_version, passport_document_id, passport_first_name)
  select o.id, p_category, o.version, p_passport_id,
         case when p_category = 'Passport' then left(nullif(btrim(coalesce(p_first_name, '')), ''), 100) end
  from storage.objects o where o.bucket_id = p_bucket and o.name = p_path
  on conflict (object_id, category) do update
  set object_version = excluded.object_version, passport_document_id = excluded.passport_document_id,
      passport_first_name = excluded.passport_first_name;
  return found;
end;
$$;
revoke all on function public.record_passport_matched_document(text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.record_passport_matched_document(text, text, text, uuid, text) to service_role;

-- current_upload_passport as on hosted, plus the passport's own read first name (after the confirmed / extracted name).
create or replace function public.current_upload_passport(p_bucket text, p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare reference jsonb;
begin
  -- rule-policy: technical passport-name-text 2026-12-17 owner (PASSPORT-NAME-TEXT): the name compared is the passport first name as stored (confirmed, else read, else the person's record); no configurable value.
  if p_bucket = 'enrollment-documents' then
    select jsonb_build_object('id', d.id, 'storage_path', d.storage_path, 'mime_type', d.mime_type, 'filename', d.filename,
      'firstName', coalesce(nullif(btrim(d.metadata #>> '{extraction,confirmed,first_name}'), ''), nullif(btrim(d.metadata #>> '{extraction,extracted,first_name}'), ''),
        -- rule-policy: technical passport-name-text 2026-12-17 owner (PASSPORT-NAME-TEXT): until the passport is read, the student's recorded first name; no configurable value.
        -- PASSPORT-NAME-ONLY (owner 2026-12-18): then the first name the passport upload itself read (stored with its receipt).
        (select nullif(btrim(r.passport_first_name), '') from hr.document_category_receipts r join storage.objects o on o.id = r.object_id
          where o.bucket_id = d.bucket_name and o.name = d.storage_path and r.category = 'Passport'),
        (select nullif(btrim(s.details ->> 'first_name'), '') from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where a.id = p_owner)))
    into reference from public.enrollment_application_documents d
    where d.id in (select public.application_document_ids(p_owner)) and d.is_current and d.category = 'Passport' and d.bucket_name = p_bucket
    order by d.created_at desc, d.id desc limit 1;
  -- rule-policy: technical passport-name-text 2026-12-17 owner (PASSPORT-NAME-TEXT): the name compared is the passport first name as stored (confirmed, else read, else the person's record); no configurable value.
  elsif p_bucket = 'staff-documents' then
    select jsonb_build_object('id', d.id, 'storage_path', d.storage_path, 'mime_type', d.mime_type, 'filename', d.filename,
      'firstName', coalesce(nullif(btrim(d.extracted ->> 'first_name'), ''),
        (select nullif(btrim(r.passport_first_name), '') from hr.document_category_receipts r join storage.objects o on o.id = r.object_id
          where o.bucket_id = d.bucket_name and o.name = d.storage_path and r.category = 'Passport'),
        (select nullif(btrim(p.first_name), '') from hr.staff_profiles p where p.id = p_owner)))
    into reference from hr.staff_documents d
    where d.profile_id = p_owner and d.is_current and d.category = 'Passport' and d.bucket_name = p_bucket
    order by d.created_at desc, d.id desc limit 1;
  end if;
  return reference;
end;
$function$;
