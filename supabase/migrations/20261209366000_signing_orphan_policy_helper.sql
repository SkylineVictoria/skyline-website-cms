-- STORAGE-DELETE-HOTFIX (owner 2026-12-09): every signed-in delete on storage.objects failed with "permission denied for table
-- sign_requests" since 20261209364000_staff_delete_login_and_signed_files. Its policy signing_documents_admin_delete_orphans (to
-- authenticated) read hr.sign_requests directly; Postgres checks the privileges of every table a policy reads when the statement
-- starts, for any bucket, and authenticated has no select on hr.sign_requests. Students, agents and staff could not delete any file
-- (draft uploads, assessment evidence, unit content).
-- Fix: the policy asks a security-definer helper that returns only the boolean it needs: true when the caller is a CMS Admin and no
-- sign request uses the path (original, signed, current or certificate). Non-admins always get false, so the helper reveals nothing.
-- Also: a delete under row security only reaches rows a SELECT policy shows, and signing-documents had none, so the Admin cleanup in
-- Staff › Delete (adminDeleteStaff removes the deleted person's signing files) removed nothing without an error. A read policy now shows
-- an Admin the orphaned signing files only (the same helper); files a sign request uses stay unreadable to the browser.
-- Lesson (all sessions): a storage policy must not read a table signed-in users cannot read; use a security-definer helper.
begin;

create or replace function public.signing_document_admin_orphan(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  -- rule-policy: security storage-delete-hotfix 2026-12-09 owner (STORAGE-DELETE-HOTFIX): only a CMS Admin deletes a signing file, and only one no sign request uses.
  select coalesce(public.cms_is_admin(), false)
     and not exists (select 1 from hr.sign_requests r where p_name in (r.original_path, r.signed_path, r.current_path, r.certificate_path));
$$;
revoke all on function public.signing_document_admin_orphan(text) from public, anon;
grant execute on function public.signing_document_admin_orphan(text) to authenticated;

drop policy if exists signing_documents_admin_delete_orphans on storage.objects;
create policy signing_documents_admin_delete_orphans on storage.objects for delete to authenticated
  using (bucket_id = 'signing-documents' and public.signing_document_admin_orphan(name));

drop policy if exists signing_documents_admin_read_orphans on storage.objects;
create policy signing_documents_admin_read_orphans on storage.objects for select to authenticated
  using (bucket_id = 'signing-documents' and public.signing_document_admin_orphan(name));

commit;
