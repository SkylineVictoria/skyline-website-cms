-- DOCUMENT-FOLDERS (owner 2026-12-25: "lets create first folder functionality"; "allow only upload, rename and delete goes with folder"):
-- Menu › Documents › Folders holds uploaded files (a logo, a policy PDF, a form). Admins upload files into a folder, rename them and delete
-- them; deleting a folder deletes its files. "give me table with version": a file keeps its versions (New version uploads the next one,
-- numbered by the server; earlier versions stay and can be downloaded); rename and delete apply to the file with all its versions. The files sit in the private bucket document-folder-files under <folder id>/; a deleted file
-- (one by one or with its folder) is queued in storage_cleanup_queue, whose kick removes it from storage at once (no polling job).
-- Who: Admins (the same people who keep the documents), within their own organisation.
-- rules-register: DOCUMENT-FOLDERS (fixedRules.ts)
-- Down: drop table public.document_folder_files; drop function public.document_folder_file_gone(); drop the four document_folder_files_*
--       policies on storage.objects; drop function public.document_folder_file_version(), public.document_folder_file_fixed(); delete the bucket document-folder-files once it is empty.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): a folder file is at most 20 MB and a PDF, an image, a Word or an Excel file; no configurable value.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('document-folder-files', 'document-folder-files', false, 20971520, array[
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.document_folder_files (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid not null references public.document_folders(id) on delete cascade,
  -- one file with its versions: rows of one file_group, version 1, 2, 3 ... (set by the server)
  file_group uuid not null default gen_random_uuid(),
  version integer not null default 1 check (version >= 1),
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): a file name is 1 to 200 characters; no configurable value.
  name text not null check (char_length(btrim(name)) between 1 and 200),
  storage_path text not null unique check (char_length(storage_path) between 3 and 400),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  mime_type text not null default '',
  uploaded_by uuid default auth.uid(),
  uploaded_at timestamptz not null default now(),
  -- rule-policy: security document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): a file is stored under its own folder; no configurable value.
  check (split_part(storage_path, '/', 1) = folder_id::text)
);
create index if not exists document_folder_files_folder on public.document_folder_files (folder_id);
create unique index if not exists document_folder_files_version on public.document_folder_files (file_group, version);
comment on table public.document_folder_files is 'DOCUMENT-FOLDERS: files Admins upload into a folder of Menu › Documents › Folders (bucket document-folder-files); deleted with their folder.';

alter table public.document_folder_files enable row level security;
revoke all on table public.document_folder_files from public, anon, authenticated;
grant select, insert, update, delete on table public.document_folder_files to authenticated;
grant all on table public.document_folder_files to service_role;

-- rule-policy: security document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): only Admins see, upload, rename and delete folder files; no configurable value.
drop policy if exists document_folder_files_admin on public.document_folder_files;
create policy document_folder_files_admin on public.document_folder_files for all to authenticated
  using (public.cms_is_admin() and public.tenant_scope(tenant_id)) with check (public.cms_is_admin() and public.tenant_scope(tenant_id));

-- A new version: the server numbers it (one more than the file's highest) and keeps it in the file's folder; a new file starts at 1.
-- rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): versions are numbered by the server and stay in their file's folder; no configurable value.
create or replace function public.document_folder_file_version() returns trigger
language plpgsql set search_path = '' as $fn$
declare v_folder uuid; v_top integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.file_group::text, 0));
  select max(f.version), (array_agg(f.folder_id))[1] into v_top, v_folder from public.document_folder_files f where f.file_group = new.file_group;
  if v_top is null then new.version := 1; return new; end if;
  if v_folder is distinct from new.folder_id then
    raise exception 'A new version goes into the same folder as the file.' using errcode = '23514';
  end if;
  new.version := v_top + 1;
  return new;
end $fn$;
drop trigger if exists document_folder_file_version on public.document_folder_files;
create trigger document_folder_file_version before insert on public.document_folder_files for each row execute function public.document_folder_file_version();

-- Rename changes the name only: the folder, the version and the stored file stay.
create or replace function public.document_folder_file_fixed() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  if new.folder_id is distinct from old.folder_id or new.file_group is distinct from old.file_group or new.version is distinct from old.version or new.storage_path is distinct from old.storage_path or new.tenant_id is distinct from old.tenant_id then
    raise exception 'Only the name of a folder file can be changed.' using errcode = '23514';
  end if;
  return new;
end $fn$;
drop trigger if exists document_folder_file_fixed on public.document_folder_files;
create trigger document_folder_file_fixed before update on public.document_folder_files for each row execute function public.document_folder_file_fixed();

-- A deleted file (alone or with its folder) is removed from storage straight away through the cleanup queue.
create or replace function public.document_folder_file_gone() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  insert into public.storage_cleanup_queue (bucket_name, storage_path, reason, requested_by)
  values ('document-folder-files', old.storage_path, 'document folder file deleted', auth.uid());
  return old;
end $fn$;
revoke all on function public.document_folder_file_gone() from public, anon, authenticated;
drop trigger if exists document_folder_file_gone on public.document_folder_files;
create trigger document_folder_file_gone after delete on public.document_folder_files for each row execute function public.document_folder_file_gone();

-- Storage: an Admin reads and writes only under a folder of their own organisation (the folder's row is visible to them).
-- rule-policy: security document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): folder files are read and written by Admins only, under a folder they can see; no configurable value.
drop policy if exists document_folder_files_read on storage.objects;
create policy document_folder_files_read on storage.objects for select to authenticated using (bucket_id = 'document-folder-files' and public.cms_is_admin()
  and exists (select 1 from public.document_folders f where f.id::text = (storage.foldername(objects.name))[1]));
drop policy if exists document_folder_files_add on storage.objects;
create policy document_folder_files_add on storage.objects for insert to authenticated with check (bucket_id = 'document-folder-files' and public.cms_is_admin()
  and exists (select 1 from public.document_folders f where f.id::text = (storage.foldername(objects.name))[1]));
-- rule-policy: security document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): only Admins delete folder files from storage, under a folder they can see; no configurable value.
drop policy if exists document_folder_files_remove on storage.objects;
create policy document_folder_files_remove on storage.objects for delete to authenticated using (bucket_id = 'document-folder-files' and public.cms_is_admin()
  and exists (select 1 from public.document_folders f where f.id::text = (storage.foldername(objects.name))[1]));

-- Switch view: writes made while viewing as someone else are logged, like every other table.
select public.admin_view_attach('public.document_folder_files');

commit;
