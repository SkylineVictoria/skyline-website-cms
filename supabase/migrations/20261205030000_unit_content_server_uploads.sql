-- UPLOAD-PATHS (owner, 2026-12-04: "Add from documents and LMS Results still write straight to unit storage without server checks.
-- Route them through unit-content-upload, so there's no unchecked path left"). Every screen now stores unit files through the
-- unit-content-upload Edge Function: the unit uploader, Add from documents (mode "file") and LMS > Results outcome evidence (mode
-- "evidence"). The function checks the caller (unit_learning_file_limit: Admin or RTO Manager, the same rule as this policy), the
-- size (min(25, lms.bulk_max_mib) MiB and the unit's own limit), the type by content and ZIP safety, then stores the file with the
-- service role. The browser insert policy is therefore removed, so nobody can put a file in the bucket around those checks. Reading
-- (staff and students), deleting (Admin / RTO Manager) and the bucket's own size / type limits are unchanged.
-- Rollback: create policy unit_content_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'unit-content'
--   and public.unit_content_can_edit() and public.unit_content_unit_exists(split_part(name, '/', 1)));
drop policy if exists unit_content_files_insert on storage.objects;
