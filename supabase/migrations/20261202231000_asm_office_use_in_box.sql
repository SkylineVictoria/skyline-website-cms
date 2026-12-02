-- OFFICE-USE-IN-BOX (owner, 2026-12-02): "Office use must be stamped into each workbook's own office-use box, never added as an extra
-- page." Auto-placement finds the workbook's office-use rows ("Office Use Only", "Administrative use only", "Entered onto Student
-- Management", "Initial", "Updated") and places four fields on each: Initial tick, initials, Updated tick, office-use date. The admin
-- confirms or adjusts them in the assessment's setup; only when nothing is found the office-use page is the fallback. The result,
-- attempt list and "completed by" stay in the database (asm_office_use, asm_office_use_changes) and the audit log, not on a page.
-- "Stored official copies are immutable: don't overwrite them": a new office-use copy is a new, logged reissue beside the old one.
--
-- (1) asm_office_layouts: the office-use fields of a version (page fractions, top-left), found / confirmed, outside the frozen template
--     (a published version's template never changes; its office-use placement may be confirmed or adjusted later).
-- (2) asm_office_layout(version) to staff; asm_office_layout_save(version, fields, found, confirm) Admin / RTO Manager, audited.
-- (3) asm_attempt_output_reissues (append-only) + asm_pdf_output_reissue(attempt, path, sha, reason): a new office-use copy, its own
--     file (named by its SHA-256), revision 2, 3, ...; the earlier copies stay. asm_attempt_outputs_all lists both.
-- (4) asm_pdf_attempt returns officeLayout and lists every stored copy (reissues too, newest office-use copy first as the official one).
-- Anchors are single lines (no line ends inside), so CRLF and LF function bodies match the same way.
begin;

-- ---------------------------------------------------------------- (1)
create table if not exists public.asm_office_layouts (
  version_id uuid primary key references public.asm_versions(id) on delete cascade,
  tenant_id uuid,
  fields jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array'),
  found boolean not null default false,
  source text not null default 'auto' check (source in ('auto', 'admin')),
  scanned_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.asm_office_layouts enable row level security;
revoke all on public.asm_office_layouts from public, anon, authenticated;
comment on table public.asm_office_layouts is 'OFFICE-USE-IN-BOX: the office-use fields of a workbook version (Initial / Updated ticks, initials, date), auto-placed and confirmed by an Admin.'; -- rule-policy: technical office-use-in-box OFFICE-USE-IN-BOX (owner 2026-12-02): office use stamped into the workbook's own box; no configurable value.

-- ---------------------------------------------------------------- (2)
create or replace function public.asm_office_layout(p_version uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when coalesce(public.cms_is_staff(), false) then
    (select jsonb_build_object('versionId', l.version_id, 'fields', l.fields, 'found', l.found, 'source', l.source, 'scannedAt', l.scanned_at,
       'confirmedAt', l.confirmed_at, 'confirmedBy', (select u.name from public.cms_users u where u.auth_user_id = l.confirmed_by limit 1))
       from public.asm_office_layouts l where l.version_id = p_version) end;
$$;
revoke all on function public.asm_office_layout(uuid) from public, anon;
grant execute on function public.asm_office_layout(uuid) to authenticated;

create or replace function public.asm_office_layout_save(p_version uuid, p_fields jsonb, p_found boolean, p_confirm boolean default false, p_source text default 'auto')
returns jsonb language plpgsql security definer set search_path = public as $$
declare f jsonb; v public.asm_versions;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager places the office-use fields.' using errcode = '42501'; end if;
  select * into v from public.asm_versions where id = p_version and public.tenant_scope(tenant_id);
  if v.id is null then raise exception 'Version not found' using errcode = 'P0002'; end if;
  if jsonb_typeof(coalesce(p_fields, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_fields, '[]'::jsonb)) > 80 then raise exception 'Office-use fields must be a list (at most 80).' using errcode = '22023'; end if; -- rule-policy: technical office-use-in-box OFFICE-USE-IN-BOX (owner 2026-12-02): a sanity bound on placed fields; no configurable value.
  for f in select * from jsonb_array_elements(coalesce(p_fields, '[]'::jsonb)) loop
    if coalesce(f->>'key', '') not in ('initial_tick', 'updated_tick', 'initials', 'date') then raise exception 'Unknown office-use field.' using errcode = '22023'; end if;
    if coalesce((f->>'page')::numeric, 0) < 1 or (f->>'x')::numeric not between 0 and 1 or (f->>'y')::numeric not between 0 and 1
       or (f->>'w')::numeric not between 0 and 1 or (f->>'h')::numeric not between 0 and 1 then
      raise exception 'An office-use field is off the page.' using errcode = '22023'; end if;
  end loop;
  insert into public.asm_office_layouts(version_id, tenant_id, fields, found, source, scanned_at, confirmed_at, confirmed_by, updated_at, updated_by)
  values (p_version, v.tenant_id, coalesce(p_fields, '[]'::jsonb), coalesce(p_found, false), case when p_source = 'admin' then 'admin' else 'auto' end,
          now(), case when p_confirm then now() end, case when p_confirm then auth.uid() end, now(), auth.uid())
  on conflict (version_id) do update set fields = excluded.fields, found = excluded.found, source = excluded.source,
    scanned_at = case when excluded.source = 'auto' then now() else public.asm_office_layouts.scanned_at end,
    confirmed_at = case when p_confirm then now() else null end, confirmed_by = case when p_confirm then auth.uid() else null end,
    updated_at = now(), updated_by = auth.uid();
  perform public.asm_log('admin', case when p_confirm then 'office_layout_confirm' else 'office_layout_save' end, 'version', p_version::text,
    jsonb_build_object('fields', jsonb_array_length(coalesce(p_fields, '[]'::jsonb)), 'found', p_found, 'source', p_source,
      'pages', (select coalesce(jsonb_agg(distinct (x->>'page')::int), '[]'::jsonb) from jsonb_array_elements(coalesce(p_fields, '[]'::jsonb)) x)), v.tenant_id);
  return public.asm_office_layout(p_version);
end $$;
revoke all on function public.asm_office_layout_save(uuid, jsonb, boolean, boolean, text) from public, anon;
grant execute on function public.asm_office_layout_save(uuid, jsonb, boolean, boolean, text) to authenticated;

-- ---------------------------------------------------------------- (3)
create table if not exists public.asm_attempt_output_reissues (
  id bigint generated always as identity primary key,
  attempt_id uuid not null references public.asm_attempts(id),
  tenant_id uuid,
  kind text not null check (kind = 'office_use'),
  revision integer not null check (revision >= 2),
  path text not null unique,
  pdf_sha256 text not null check (pdf_sha256 ~ '^[a-f0-9]{64}$'),
  snapshot_hash text not null check (snapshot_hash ~ '^[a-f0-9]{64}$'),
  replaces_sha256 text not null check (replaces_sha256 ~ '^[a-f0-9]{64}$'),
  reason text not null check (char_length(btrim(reason)) >= 3),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (attempt_id, kind, revision)
);
alter table public.asm_attempt_output_reissues enable row level security;
revoke all on public.asm_attempt_output_reissues from public, anon, authenticated;
comment on table public.asm_attempt_output_reissues is 'OFFICE-USE-IN-BOX: a later office-use copy of a final attempt (its own file); earlier copies are never overwritten.'; -- rule-policy: technical office-use-in-box OFFICE-USE-IN-BOX (owner 2026-12-02): stored copies are immutable; no configurable value.
drop trigger if exists asm_attempt_output_reissues_append_only on public.asm_attempt_output_reissues;
create trigger asm_attempt_output_reissues_append_only before update or delete on public.asm_attempt_output_reissues
  for each row execute function public.asm_refuse_change();

create or replace view public.asm_attempt_outputs_all as
  select o.attempt_id, o.kind, o.path, o.pdf_sha256, o.snapshot_hash, o.marking_hash, o.acknowledgement_hash, o.created_at, 1 as revision from public.asm_attempt_outputs o
  union all
  select r.attempt_id, r.kind, r.path, r.pdf_sha256, r.snapshot_hash, '' as marking_hash, '' as acknowledgement_hash, r.created_at, r.revision from public.asm_attempt_output_reissues r;
revoke all on public.asm_attempt_outputs_all from public, anon, authenticated;

create or replace function public.asm_pdf_output_reissue(p_attempt uuid, p_path text, p_sha256 text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.asm_attempts; v_prev text; v_rev integer; r public.asm_attempt_output_reissues; v_snap text;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager makes a new office-use copy.' using errcode = '42501'; end if;
  select * into t from public.asm_attempts where id = p_attempt and public.tenant_scope(tenant_id);
  if t.id is null or t.state <> 'final' then raise exception 'Only a final attempt has an office-use copy.' using errcode = '22023'; end if;
  if public.asm_office_use_pdf(p_attempt) is null then raise exception 'Office use is not done for this result.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason (at least 3 characters).' using errcode = '23514'; end if;
  select o.pdf_sha256 into v_prev from public.asm_attempt_outputs_all o where o.attempt_id = p_attempt and o.kind = 'office_use' order by o.revision desc limit 1;
  if v_prev is null then raise exception 'Store the first office-use copy first.' using errcode = '22023'; end if;
  if coalesce(p_sha256, '') !~ '^[a-f0-9]{64}$' or p_path <> p_attempt::text || '/office_use-' || p_sha256 || '.pdf' then raise exception 'The file name must be its SHA-256' using errcode = '22023'; end if;
  if exists (select 1 from public.asm_attempt_outputs_all o where o.attempt_id = p_attempt and o.pdf_sha256 = p_sha256) then raise exception 'This copy is already stored.' using errcode = '23505'; end if;
  if not exists (select 1 from storage.objects x where x.bucket_id = 'assessment-output' and x.name = p_path) then raise exception 'Upload the PDF first' using errcode = 'P0002'; end if;
  select coalesce(max(revision), 1) + 1 into v_rev from public.asm_attempt_output_reissues where attempt_id = p_attempt and kind = 'office_use';
  select s.hash into v_snap from public.asm_attempt_snapshots s where s.attempt_id = p_attempt;
  insert into public.asm_attempt_output_reissues(attempt_id, tenant_id, kind, revision, path, pdf_sha256, snapshot_hash, replaces_sha256, reason, created_by)
  values (p_attempt, t.tenant_id, 'office_use', v_rev, p_path, p_sha256, v_snap, v_prev, btrim(p_reason), auth.uid()) returning * into r;
  perform public.asm_log('admin', 'office_use_pdf_reissue', 'attempt', p_attempt::text,
    jsonb_build_object('revision', v_rev, 'pdfSha256', p_sha256, 'replacesSha256', v_prev, 'reason', btrim(p_reason)), t.tenant_id);
  return jsonb_build_object('kind', r.kind, 'revision', r.revision, 'path', r.path, 'pdfSha256', r.pdf_sha256, 'replacesSha256', r.replaces_sha256, 'createdAt', r.created_at);
end $$;
revoke all on function public.asm_pdf_output_reissue(uuid, text, text, text) from public, anon;
grant execute on function public.asm_pdf_output_reissue(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------- (4) the attempt bundle
create function pg_temp.patch_once(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> 1 then raise exception '%: anchor found % times: %', p_fn, n, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

select pg_temp.patch_once('public.asm_pdf_attempt(uuid)'::regprocedure,
  $a$'template', v.template, 'officeUse', public.asm_office_use_pdf(t.id),$a$,
  $b$'template', v.template, 'officeUse', public.asm_office_use_pdf(t.id), 'officeLayout', (select jsonb_build_object('versionId', l.version_id, 'fields', l.fields, 'found', l.found, 'source', l.source, 'confirmedAt', l.confirmed_at) from public.asm_office_layouts l where l.version_id = v.id), -- OFFICE-USE-IN-BOX: the placement travels with the bundle, to whoever may read it (the student's own copy too), so every render stamps the same boxes$b$);
select pg_temp.patch_once('public.asm_pdf_attempt(uuid)'::regprocedure,
  $a$from public.asm_attempt_outputs o where o.attempt_id = a.id order by case o.kind when 'acknowledged' then 0 when 'office_use' then 1 else 2 end limit 1),$a$,
  $b$from public.asm_attempt_outputs_all o where o.attempt_id = a.id order by case o.kind when 'office_use' then 0 when 'acknowledged' then 1 else 2 end, o.revision desc limit 1), -- OFFICE-USE-IN-BOX: the newest office-use copy is the official one$b$);
select pg_temp.patch_once('public.asm_pdf_attempt(uuid)'::regprocedure,
  $a$'acknowledgementHash', o.acknowledgement_hash, 'createdAt', o.created_at) order by o.created_at)$a$,
  $b$'acknowledgementHash', o.acknowledgement_hash, 'createdAt', o.created_at, 'revision', o.revision) order by o.created_at)$b$);
select pg_temp.patch_once('public.asm_pdf_attempt(uuid)'::regprocedure,
  $a$from public.asm_attempt_outputs o where o.attempt_id = a.id), '[]'::jsonb))$a$,
  $b$from public.asm_attempt_outputs_all o where o.attempt_id = a.id), '[]'::jsonb))$b$);

-- VIEW-AS-GUARD: the new tables log writes made in Switch view with the real admin, like every table of public and hr
select public.admin_view_attach('public.asm_office_layouts'::regclass);
select public.admin_view_attach('public.asm_attempt_output_reissues'::regclass);

commit;
