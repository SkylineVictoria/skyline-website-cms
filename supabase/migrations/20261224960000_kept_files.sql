-- KEEP-REPLACED-FILES (owner 2026-12-24: "finish remaining": versioning, no file is lost): when a new file replaces an earlier one
-- (a staff offer or letter, a candidate's resume or cover letter, an onboarding document, a document sent through a guest upload
-- link, an aXcelerate portfolio file imported again, a document taken off a draft application), the earlier file stays in storage
-- and is listed here. The list is append-only;
-- only the server functions add to it; an Admin reads it.
-- rules-register: KEEP-REPLACED-FILES

create table public.kept_files (
  id bigint generated always as identity primary key,
  bucket text not null check (bucket in ('staff-documents', 'enrollment-documents', 'axcelerate-documents')), -- rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
  path text not null check (length(path) between 3 and 1024),
  source text not null check (source in ('staff_offer', 'staff_offer_letter', 'candidate_file', 'onboarding_document', 'guest_upload', 'axcelerate_import', 'draft_document_removed')),
  ref_id text check (ref_id is null or length(ref_id) <= 200),
  reason text not null default 'replaced' check (reason in ('replaced', 'imported again', 'removed from a draft')), -- rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
  kept_at timestamptz not null default now(),
  unique (bucket, path)
);
comment on table public.kept_files is 'KEEP-REPLACED-FILES: earlier files that a new upload replaced, kept in storage (append-only).';
create index kept_files_ref_idx on public.kept_files (ref_id, kept_at desc);
alter table public.kept_files enable row level security;
revoke all on public.kept_files from anon, authenticated;
select public.admin_view_attach('public.kept_files');

create or replace function skyline_private.kept_files_keep() returns trigger
language plpgsql set search_path = pg_catalog, public as $f$
begin
  raise exception 'The list of kept files cannot be changed or removed.' using errcode = '23514'; -- rule-policy: technical keep-replaced-files 2026-12-24 owner (KEEP-REPLACED-FILES): append-only list; no configurable value.
end $f$;
revoke all on function skyline_private.kept_files_keep() from public, anon, authenticated;
create trigger kept_files_keep before update or delete on public.kept_files for each row execute function skyline_private.kept_files_keep();

-- Server functions only (service role): records an earlier file as kept. The same file twice is recorded once.
create or replace function public.kept_file_add(p_bucket text, p_path text, p_source text, p_ref text default null, p_reason text default 'replaced') -- rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
returns boolean language sql security definer set search_path = pg_catalog, public as $f$
  insert into public.kept_files (bucket, path, source, ref_id, reason) values (p_bucket, p_path, p_source, p_ref, coalesce(p_reason, 'replaced'))
  on conflict (bucket, path) do nothing
  returning true
$f$;
revoke all on function public.kept_file_add(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kept_file_add(text, text, text, text, text) to service_role;

-- Admins: the kept files of one record (a staff profile, a candidate application, an enrolment application or a student), newest first.
create or replace function public.kept_files_for(p_ref text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $f$
begin
  if not public.cms_is_admin() then raise exception 'Only an administrator can see replaced files.' using errcode = '42501'; end if; -- rule-policy: technical keep-replaced-files 2026-12-24 owner (KEEP-REPLACED-FILES): Admin-only list; no configurable value.
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'bucket', k.bucket, 'path', k.path, 'source', k.source, 'reason', k.reason, 'keptAt', k.kept_at) order by k.kept_at desc)
    from public.kept_files k where k.ref_id = p_ref), '[]'::jsonb);
end $f$;
revoke all on function public.kept_files_for(text) from public, anon, authenticated;
grant execute on function public.kept_files_for(text) to authenticated;
