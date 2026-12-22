-- CERT-STORAGE-READ (owner 2026-12-22: "fix the certificates storage rule on hosted now, using the owner-rights helper you proposed"):
-- the certificates rules (20261222320000) read public.course_completions, which signed-in users may not read, so every signed-in read
-- of storage.objects (any bucket) and of course_completion_files failed with "permission denied for table course_completions".
-- Both rules now ask an owner-rights helper whether the signed-in student owns the certificate; nothing else changes.
-- Tests: supabase/tests/phase2_storage_policy.sql (no storage or table access rule reads a table signed-in users cannot read;
-- a student opens their own certificate copy and not another student's).
-- rules-register: none same rule as CERT-OFFICIAL-COPY, read through a helper
begin;

-- rule-policy: security cert-storage-read 2026-12-22 owner (CERT-STORAGE-READ): a certificate copy is read by staff and the certificate's student only; no configurable value.
create or replace function public.certificate_student_owns(p_completion text) returns boolean
 language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  select coalesce(exists (select 1 from public.course_completions c
    where c.id::text = p_completion and c.student_id = public.portal_student_id()), false);
$function$;
revoke all on function public.certificate_student_owns(text) from public, anon;
grant execute on function public.certificate_student_owns(text) to authenticated, service_role;

drop policy if exists course_completion_files_read on public.course_completion_files;
create policy course_completion_files_read on public.course_completion_files for select to authenticated using (
  coalesce(public.cms_is_staff(), false) or public.certificate_student_owns(completion_id::text));

drop policy if exists certificates_read on storage.objects;
create policy certificates_read on storage.objects for select to authenticated using (
  bucket_id = 'certificates' and (coalesce(public.cms_is_staff(), false) or public.certificate_student_owns(split_part(name, '/', 1))));

commit;
