-- CERT-OFFICIAL-COPY (owner 2026-12-22: "Push and build remaining things"): when a Certificate / Statement of Attainment is issued, its PDF
-- (default certificate template, verification code and QR) is stored as the official copy in the private bucket "certificates", named by
-- its SHA-256 (<document id>/<sha256>.pdf), and logged in public.course_completion_files. Copies are never changed or deleted: a new copy
-- (after a design or signatory change) is a new file and a new row, the old ones kept. Staff and the student it belongs to can download
-- it; the public only sees the verification page. Not AVETMISS data (the record it prints is the AVETMISS-guarded completion).
-- rules-register: CERT-OFFICIAL-COPY
insert into storage.buckets (id, name, public) values ('certificates', 'certificates', false) on conflict (id) do nothing;

create table if not exists public.course_completion_files (
  id uuid primary key default gen_random_uuid(),
  completion_id uuid not null references public.course_completions(id) on delete restrict,
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): a copy is named by its SHA-256 (64 hex characters); no configurable value.
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  path text not null unique,
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): a PDF of at most 20 MB; no configurable value.
  bytes integer not null check (bytes between 1 and 20000000),
  template_id uuid references public.cms_certificate_templates(id) on delete set null,
  template_name text,
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): why a later copy was made (the first copy needs none); no configurable value.
  reason text check (reason is null or char_length(btrim(reason)) between 3 and 300),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists course_completion_files_completion on public.course_completion_files (completion_id, created_at desc);
-- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): display / design data; no configurable value.
comment on table public.course_completion_files is 'CERT-OFFICIAL-COPY: stored official PDF copies of issued certificates / statements (bucket certificates, SHA-256 names); never changed or deleted.';

-- Never changed or deleted (the stored official copies are immutable).
create or replace function public.course_completion_files_immutable() returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $function$
begin
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): an official copy is kept as it is; a new copy is a new row; no configurable value.
  raise exception 'An official certificate copy cannot be changed or deleted; make a new copy instead.' using errcode = '42501';
end;
$function$;
drop trigger if exists course_completion_files_immutable on public.course_completion_files;
create trigger course_completion_files_immutable before update or delete on public.course_completion_files for each row execute function public.course_completion_files_immutable();
drop trigger if exists zzz_admin_view_write on public.course_completion_files;
create trigger zzz_admin_view_write after insert or update or delete on public.course_completion_files for each row execute function public.admin_view_write_log();

alter table public.course_completion_files enable row level security;
drop policy if exists course_completion_files_read on public.course_completion_files;
create policy course_completion_files_read on public.course_completion_files for select to authenticated using (
  public.cms_is_staff() or exists (select 1 from public.course_completions c where c.id = completion_id and c.student_id = public.portal_student_id()));
revoke all on public.course_completion_files from anon;
revoke insert, update, delete on public.course_completion_files from authenticated;
grant select on public.course_completion_files to authenticated;

-- Who may store an official copy: an Admin or an RTO Manager (the people who issue certificates).
create or replace function public.certificate_copy_writer() returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): Admins and RTO Managers store official copies; no configurable value.
  select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
$function$;
revoke all on function public.certificate_copy_writer() from public, anon;
grant execute on function public.certificate_copy_writer() to authenticated, service_role;

-- The bucket: uploads only as <document id>/<sha256>.pdf by an Admin / RTO Manager, never overwritten or removed; read by staff and the student.
drop policy if exists certificates_insert on storage.objects;
create policy certificates_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'certificates' and public.certificate_copy_writer() and name ~ '^[0-9a-f-]{36}/[0-9a-f]{64}\.pdf$');
drop policy if exists certificates_read on storage.objects;
create policy certificates_read on storage.objects for select to authenticated using (
  bucket_id = 'certificates' and (public.cms_is_staff() or exists (select 1 from public.course_completions c
    where c.id::text = split_part(name, '/', 1) and c.student_id = public.portal_student_id())));

-- Records a copy that was just uploaded. The first copy of a document needs no reason; later ones do. A revoked document gets no new copy.
-- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): part of the rule recorded in fixedRules.ts; no configurable value.
create or replace function public.course_completion_file_record(p_completion uuid, p_sha256 text, p_bytes integer, p_template uuid default null, p_reason text default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare c public.course_completions; v_path text := p_completion::text || '/' || lower(coalesce(p_sha256, '')) || '.pdf'; f public.course_completion_files;
begin
  if not public.certificate_copy_writer() then
    raise exception 'Only an Admin or an RTO Manager can store the official certificate copy.' using errcode = '42501';
  end if;
  select * into c from public.course_completions where id = p_completion;
  if not found then raise exception 'That certificate no longer exists.' using errcode = 'P0002'; end if;
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): a revoked certificate gets no new official copy; no configurable value.
  if c.revoked_at is not null then raise exception 'This document was revoked: no new copy can be made.' using errcode = '23514'; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'certificates' and o.name = v_path) then
    raise exception 'The PDF was not uploaded; try again.' using errcode = 'P0002';
  end if;
  select * into f from public.course_completion_files where path = v_path;
  if found then return to_jsonb(f); end if;  -- the same file recorded twice: nothing new
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): a later copy needs a reason (3-300 characters); no configurable value.
  if exists (select 1 from public.course_completion_files where completion_id = p_completion) and length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Say why a new official copy is made (for example "new signatory").' using errcode = '23514';
  end if;
  insert into public.course_completion_files (completion_id, sha256, path, bytes, template_id, template_name, reason)
  values (p_completion, lower(p_sha256), v_path, p_bytes, p_template, (select name from public.cms_certificate_templates where id = p_template), nullif(btrim(coalesce(p_reason, '')), ''))
  returning * into f;
  return to_jsonb(f);
end;
$function$;
revoke all on function public.course_completion_file_record(uuid, text, integer, uuid, text) from public, anon;
grant execute on function public.course_completion_file_record(uuid, text, integer, uuid, text) to authenticated, service_role;
