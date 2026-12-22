-- SHAREPOINT-BACKUP (owner 2026-12-22, PRISMS-SECURITY part 3): a daily copy of every uploaded document and every document stored in the
-- database to a private SLIT SharePoint site (Microsoft 365, Sites.Selected), driven by the existing system-tick (task document-backup).
-- Only new or changed files are copied; each copy is checked by size and SHA-256 (read back from SharePoint); a backup is never deleted or
-- overwritten (a changed original becomes a new file; a deleted original leaves its backup). Order: (1) identity, visa and application
-- documents, (2) CoE, offer letters, signed forms, induction, (3) staff and signing documents, (4) finance and support files, (5) assessment
-- evidence and marked copies, (6) aXcelerate imports, (7) course files and templates (8: anything new not listed yet). Folder and file names
-- use the student number or the record ID, never names, passport or visa numbers; document_backup_items is the list that maps each file
-- back to its record. Off by default, and in "samples" mode (only the sample bucket document-backup-samples is copied) until the owner
-- approves copying real documents: switching to "all" needs the tenant's data location confirmed as Australia.
-- rules-register: SHAREPOINT-BACKUP

-- 1. Settings (one row), items (the mapping list), runs, restores / downloads.
create table if not exists public.document_backup_settings (
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): samples only until the owner approves real documents.
  mode text not null default 'samples' check (mode in ('samples', 'all')),
  site_url text,
  site_id text,
  drive_id text,
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  location_confirmed boolean not null default false,
  location_note text,
  location_confirmed_by text,
  location_confirmed_at timestamptz,
  run_requested_at timestamptz,
  last_alert_at timestamptz,
  updated_by text,
  updated_at timestamptz not null default now()
);
comment on table public.document_backup_settings is 'SHAREPOINT-BACKUP: on / off, samples or all documents, the SharePoint site, the data-location confirmation.';
insert into public.document_backup_settings(id) values (1) on conflict (id) do nothing;

create table if not exists public.document_backup_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null check (trigger in ('daily', 'manual', 'resume')),
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  status text not null default 'running' check (status in ('running', 'ok', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  finished_at timestamptz,
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  discovered integer not null default 0,
  copied integer not null default 0,
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  failed integer not null default 0,
  bytes bigint not null default 0,
  error text,
  requested_by text
);
-- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
comment on table public.document_backup_runs is 'SHAREPOINT-BACKUP: one row per backup run (daily, Back up now, or resuming an interrupted run).';

create table if not exists public.document_backup_items (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('storage', 'database')),
  source_key text not null,
  version text not null,
  bucket text,
  object_path text,
  table_name text,
  column_name text,
  row_key jsonb,
  group_no integer not null,
  group_slug text not null,
  record_type text not null,
  record_id text,
  student_number text,
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  extension text not null default 'bin',
  content_type text,
  size bigint,
  sha256 text,
  target_path text not null,
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  status text not null default 'pending' check (status in ('pending', 'copying', 'copied', 'failed')),
  attempts integer not null default 0,
  next_try_at timestamptz not null default now(),
  claimed_at timestamptz,
  last_error text,
  upload_url text,
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  upload_offset bigint not null default 0,
  drive_item_id text,
  run_id uuid references public.document_backup_runs(id),
  discovered_at timestamptz not null default now(),
  copied_at timestamptz,
  verified_at timestamptz,
  source_deleted_at timestamptz,
  unique (source_key, version)
);
comment on table public.document_backup_items is 'SHAREPOINT-BACKUP: the list that maps every backup file (target_path, named by student number / record ID and this row''s id) back to its record and source. Never deleted.';
-- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
create index if not exists document_backup_items_queue on public.document_backup_items(status, group_no, discovered_at) where status <> 'copied';
create index if not exists document_backup_items_record on public.document_backup_items(record_id);

create table if not exists public.document_backup_restores (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.document_backup_items(id),
  kind text not null check (kind in ('restore', 'download')),
  reason text not null,
  result text not null,
  by_user uuid,
  by_name text,
  created_at timestamptz not null default now()
);
comment on table public.document_backup_restores is 'SHAREPOINT-BACKUP: every restore and backup-copy download, who, why, result.';

do $$
declare t text;
begin
  foreach t in array array['document_backup_settings', 'document_backup_runs', 'document_backup_items', 'document_backup_restores'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    perform public.admin_view_attach(format('public.%I', t)::regclass);
  end loop;
end $$;

-- The private bucket for sample files (samples mode) and the lab's stand-in for SharePoint (EF_DOCUMENT_BACKUP_TARGET=mock, lab only).
insert into storage.buckets(id, name, public) values ('document-backup-samples', 'document-backup-samples', false), ('document-backup-mock', 'document-backup-mock', false)
  on conflict (id) do nothing;

-- 2. Where a file belongs: group (backup order), record type, the record and its student number.
-- rule-policy: security sharepoint-backup-order 2026-12-22 owner (SHAREPOINT-BACKUP): the owner's backup order; 8 = a source not listed yet (still copied).
create or replace function public.document_backup_group(p_source text) returns table(group_no integer, group_slug text)
language sql immutable set search_path = '' as $$
  select g, case g when 1 then '1-identity-application' when 2 then '2-coe-offers-signed-induction' when 3 then '3-staff-signing' when 4 then '4-finance-support'
    when 5 then '5-assessments' when 6 then '6-axcelerate' when 7 then '7-course-files-templates' else '8-other' end
  from (select case
    -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    when p_source in ('enrollment-documents', 'student-documents', 'public.application_document_versions', 'public.application_date_changes') then 1
    when p_source in ('public.enrollment_coe_documents', 'public.enrollment_offer_letters', 'public.application_signed_copies', 'public.intake_enrolment_documents', 'public.application_induction_submissions') then 2
    when p_source in ('staff-documents', 'staff-signed-documents', 'signing-documents', 'leave-evidence', 'business-documents', 'public.agency_onboarding', 'public.agency_onboarding_revisions', 'public.agency_onboarding_referees', 'public.agency_onboarding_attachments') then 3
    when p_source in ('finance-evidence', 'acm-documents', 'support-attachments') then 4
    when p_source in ('assessment-evidence', 'assessment-output') then 5
    when p_source in ('axcelerate-documents') then 6
    when p_source in ('assessment-templates', 'lms-bulk-resources', 'unit-content', 'template-assets', 'cms-media', 'tenant-cms', 'tenant-public-media') then 7
    else 8 end as g) x
$$;

-- The student number of a record id (an application, an enrolment or a student), else null.
create or replace function public.document_backup_student_number(p_record text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v uuid; n text;
begin
  if p_record is null or p_record !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
  v := p_record::uuid;
  select s.student_number into n from public.enrollment_students s where s.id = v;
  if n is null then select s.student_number into n from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where a.id = v; end if;
  if n is null then select s.student_number into n from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id where e.id = v; end if;
  return nullif(btrim(n), '');
end $$;

-- A safe folder / file part: letters, digits, dash only.
create or replace function public.document_backup_safe(p text) returns text language sql immutable set search_path = '' as $$
  select nullif(left(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9-]+', '-', 'g'), 60), '')
$$;

-- 3. Discovery: new or changed sources become pending items; deleted originals are marked (their backups stay).
create or replace function public.document_backup_discover() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.document_backup_settings; v_new integer := 0; v_n integer; v_gone integer;
begin
  select * into s from public.document_backup_settings where id = 1;
  -- Storage: every bucket except the stand-in target; samples mode: only the sample bucket.
  with src as (
    select o.bucket_id, o.name, coalesce(o.metadata ->> 'eTag', o.updated_at::text, o.created_at::text) as ver, (o.metadata ->> 'size')::bigint as size,
      o.metadata ->> 'mimetype' as mime, substring(o.name from '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}') as rec,
      lower(coalesce(substring(o.name from '\.([A-Za-z0-9]{1,5})$'), 'bin')) as ext,
      case when o.bucket_id = 'document-backup-samples' then coalesce(substring(o.name from '^g([1-8])/')::int, 7) end as sample_group
    from storage.objects o
    where o.bucket_id <> 'document-backup-mock' and right(o.name, 1) <> '/' and o.name not like '%.emptyFolderPlaceholder'
      and (s.mode = 'all' or o.bucket_id = 'document-backup-samples')
  ), ins as (
    insert into public.document_backup_items(source, source_key, version, bucket, object_path, group_no, group_slug, record_type, record_id, student_number, extension, content_type, size, target_path)
    select 'storage', 'storage:' || src.bucket_id || '/' || src.name, src.ver, src.bucket_id, src.name,
      coalesce(src.sample_group, g.group_no), case when src.sample_group is not null then src.sample_group || '-samples' else g.group_slug end,
      src.bucket_id, src.rec, public.document_backup_student_number(src.rec), src.ext, src.mime, src.size, ''
    from src cross join lateral public.document_backup_group(src.bucket_id) g
    on conflict (source_key, version) do nothing returning 1)
  select count(*) into v_n from ins;
  v_new := v_new + v_n;
  update public.document_backup_items i set source_deleted_at = now()
   where i.source = 'storage' and i.source_deleted_at is null
     and not exists (select 1 from storage.objects o where o.bucket_id = i.bucket and o.name = i.object_path);
  get diagnostics v_gone = row_count;

  -- Documents stored in the database (only in "all" mode).
  if s.mode = 'all' then
    with src as (
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      select 'public.enrollment_coe_documents' t, 'content' c, jsonb_build_object('id', x.id) k, x.application_id::text rec, x.file_name fname, x.content b from public.enrollment_coe_documents x
      union all select 'public.enrollment_offer_letters', 'content', jsonb_build_object('id', x.id), x.application_id::text, x.file_name, x.content from public.enrollment_offer_letters x
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      union all select 'public.enrollment_offer_letters', 'signed_content', jsonb_build_object('id', x.id), x.application_id::text, 'signed.pdf', x.signed_content from public.enrollment_offer_letters x
      union all select 'public.enrollment_offer_letters', 'certificate_content', jsonb_build_object('id', x.id), x.application_id::text, 'certificate.pdf', x.certificate_content from public.enrollment_offer_letters x
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      union all select 'public.enrollment_offer_letters', 'payment_copy_content', jsonb_build_object('id', x.id), x.application_id::text, 'payment.pdf', x.payment_copy_content from public.enrollment_offer_letters x
      union all select 'public.application_signed_copies', 'content', jsonb_build_object('application_id', x.application_id, 'version', x.version), x.application_id::text, x.file_name, x.content from public.application_signed_copies x
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      union all select 'public.intake_enrolment_documents', 'content', jsonb_build_object('id', x.id), x.enrolment_id::text, x.file_name, x.content from public.intake_enrolment_documents x
      union all select 'public.application_induction_submissions', 'signature_png', jsonb_build_object('id', x.id), x.application_id::text, 'signature.png', x.signature_png from public.application_induction_submissions x
      union all select 'public.application_document_versions', 'content', jsonb_build_object('id', x.id), x.application_id::text, null, x.content from public.application_document_versions x
      union all select 'public.application_date_changes', 'evidence_content', jsonb_build_object('id', x.id), x.application_id::text, null, x.evidence_content from public.application_date_changes x
      union all select 'public.agency_onboarding', 'form_content', jsonb_build_object('id', x.id), x.id::text, 'form.pdf', x.form_content from public.agency_onboarding x
      union all select 'public.agency_onboarding', 'agreement_content', jsonb_build_object('id', x.id), x.id::text, 'agreement.pdf', x.agreement_content from public.agency_onboarding x
      union all select 'public.agency_onboarding', 'certificate_content', jsonb_build_object('id', x.id), x.id::text, 'certificate.pdf', x.certificate_content from public.agency_onboarding x
      union all select 'public.agency_onboarding', 'application_certificate_content', jsonb_build_object('id', x.id), x.id::text, 'certificate.pdf', x.application_certificate_content from public.agency_onboarding x
      union all select 'public.agency_onboarding_revisions', 'content', jsonb_build_object('id', x.id), x.onboarding_id::text, 'revision.pdf', x.content from public.agency_onboarding_revisions x
      union all select 'public.agency_onboarding_referees', 'form_content', jsonb_build_object('id', x.id), x.onboarding_id::text, x.file_name, x.form_content from public.agency_onboarding_referees x
      union all select 'public.agency_onboarding_referees', 'certificate_content', jsonb_build_object('id', x.id), x.onboarding_id::text, 'certificate.pdf', x.certificate_content from public.agency_onboarding_referees x
      union all select 'public.agency_onboarding_attachments', 'content', jsonb_build_object('request_id', x.request_id, 'kind', x.kind), x.request_id::text, x.file_name, x.content from public.agency_onboarding_attachments x
    ), ins as (
      insert into public.document_backup_items(source, source_key, version, table_name, column_name, row_key, group_no, group_slug, record_type, record_id, student_number, extension, size, sha256, target_path)
      select 'database', 'database:' || src.t || '.' || src.c || ':' || src.k::text, encode(pg_catalog.sha256(src.b), 'hex'), src.t, src.c, src.k, g.group_no, g.group_slug,
        replace(src.t, 'public.', ''), src.rec, public.document_backup_student_number(src.rec),
        lower(coalesce(substring(src.fname from '\.([A-Za-z0-9]{1,5})$'), case when src.c = 'signature_png' then 'png' else 'pdf' end)),
        octet_length(src.b), encode(pg_catalog.sha256(src.b), 'hex'), ''
      from src cross join lateral public.document_backup_group(src.t) g
      where src.b is not null and octet_length(src.b) > 0
      on conflict (source_key, version) do nothing returning 1)
    select count(*) into v_n from ins;
    v_new := v_new + v_n;
  end if;

  -- rule-policy: security sharepoint-backup-names 2026-12-22 owner (SHAREPOINT-BACKUP): folder = group / record type / student number or record ID; file = this item's ID; never names.
  update public.document_backup_items i set target_path = i.group_slug || '/' || coalesce(public.document_backup_safe(i.record_type), 'record') || '/'
      || coalesce(public.document_backup_safe(i.student_number), public.document_backup_safe(i.record_id), 'no-record') || '/' || i.id::text || '.' || coalesce(public.document_backup_safe(i.extension), 'bin')
   where i.target_path = '';
  return jsonb_build_object('new', v_new, 'originalsGone', v_gone);
end $$;

-- 4. The worker's calls (service role only).
create or replace function public.document_backup_run_start(p_trigger text, p_by text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.document_backup_runs; d jsonb;
begin
  if not pg_try_advisory_xact_lock(9342, 20261222) then return jsonb_build_object('busy', true); end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  select * into r from public.document_backup_runs where status = 'running' and heartbeat_at > now() - interval '10 minutes' order by started_at desc limit 1;
  if found then return jsonb_build_object('busy', true, 'runId', r.id); end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  update public.document_backup_runs set status = 'partial', finished_at = coalesce(finished_at, now()), error = coalesce(error, 'Interrupted; the next run carries on.') where status = 'running';
  insert into public.document_backup_runs(trigger, requested_by) values (coalesce(p_trigger, 'daily'), p_by) returning * into r;
  d := public.document_backup_discover();
  update public.document_backup_runs set discovered = coalesce((d ->> 'new')::int, 0) where id = r.id;
  update public.document_backup_settings set run_requested_at = null where id = 1;
  return jsonb_build_object('busy', false, 'runId', r.id, 'discovered', d);
end $$;

-- rule-policy: security sharepoint-backup-retry 2026-12-22 owner (SHAREPOINT-BACKUP): a failed copy is retried up to 5 times, later each time; a copy stuck 30 minutes is taken up again.
create or replace function public.document_backup_claim(p_run uuid, p_limit integer default 5) returns setof public.document_backup_items
language plpgsql security definer set search_path = '' as $$
begin
  update public.document_backup_runs set heartbeat_at = now() where id = p_run;
  return query
  with c as (
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  update public.document_backup_items i set status = 'copying', claimed_at = now(), attempts = i.attempts + 1, run_id = p_run
   where i.id in (
     select x.id from public.document_backup_items x
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      where (x.status = 'pending' or (x.status = 'failed' and x.attempts < 5 and x.next_try_at <= now()) or (x.status = 'copying' and x.claimed_at < now() - interval '30 minutes'))
        and not (x.source = 'storage' and x.source_deleted_at is not null and x.status = 'pending')
      order by x.group_no, x.discovered_at, x.id limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked)
  returning i.*)
  select * from c order by c.group_no, c.discovered_at, c.id;
end $$;

-- A database document's bytes (base64) for one item, only for the listed tables and columns.
create or replace function public.document_backup_db_content(p_item uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare i public.document_backup_items; v bytea; v_where text;
begin
  select * into i from public.document_backup_items where id = p_item and source = 'database';
  if not found then return null; end if;
  if (select g.group_no from public.document_backup_group(i.table_name) g) = 8 or i.column_name !~ '^[a-z_]+$' or i.table_name !~ '^public\.[a-z_]+$' then
    raise exception 'Not a backed-up document column.' using errcode = '22023';
  end if;
  select string_agg(format('%I::text = %L', k, i.row_key ->> k), ' and ') into v_where from jsonb_object_keys(i.row_key) k;
  execute format('select %I from %s where %s', i.column_name, i.table_name, v_where) into v;
  if v is null or encode(pg_catalog.sha256(v), 'hex') <> i.version then return null; end if;  -- changed since: the newer version has its own item
  return encode(v, 'base64');
end $$;

create or replace function public.document_backup_record(p_item uuid, p_result jsonb) returns void
language plpgsql security definer set search_path = '' as $$
-- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
declare v_status text := p_result ->> 'status';
begin
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  if v_status = 'progress' then
    update public.document_backup_items set upload_url = p_result ->> 'uploadUrl', upload_offset = coalesce((p_result ->> 'uploadOffset')::bigint, 0), claimed_at = now() where id = p_item;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  elsif v_status = 'copied' then
    update public.document_backup_items i set status = 'copied', copied_at = now(), verified_at = now(), last_error = null, upload_url = null, upload_offset = 0,
      sha256 = p_result ->> 'sha256', size = (p_result ->> 'size')::bigint, drive_item_id = p_result ->> 'driveItemId'
     where i.id = p_item and (i.sha256 is null or i.sha256 = p_result ->> 'sha256');
    if not found then
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      update public.document_backup_items set status = 'failed', last_error = 'The copy''s SHA-256 differs from the original.', next_try_at = now() + interval '1 hour' where id = p_item;
    end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  elsif v_status = 'gone' then
    update public.document_backup_items set status = 'failed', attempts = 5, last_error = 'The original was changed or deleted before it was copied (a newer version has its own item).', source_deleted_at = coalesce(source_deleted_at, now()) where id = p_item;
  else
    -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    update public.document_backup_items set status = 'failed', last_error = left(coalesce(p_result ->> 'error', 'Copy failed.'), 300),
      next_try_at = now() + make_interval(mins => 15 * power(2, least(attempts, 5))::int) where id = p_item;
  end if;
end $$;

create or replace function public.document_backup_run_finish(p_run uuid, p_error text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_copied int; v_failed int; v_bytes bigint; v_left int; v_status text;
begin
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  select count(*) filter (where status = 'copied'), count(*) filter (where status = 'failed'), coalesce(sum(size) filter (where status = 'copied'), 0)
    into v_copied, v_failed, v_bytes from public.document_backup_items where run_id = p_run;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  select count(*) into v_left from public.document_backup_items where status in ('pending', 'copying') or (status = 'failed' and attempts < 5);
  v_status := case when p_error is not null then 'failed' when v_left > 0 then 'partial' when v_failed > 0 then 'partial' else 'ok' end;
  update public.document_backup_runs set status = v_status, finished_at = now(), heartbeat_at = now(), copied = v_copied, failed = v_failed, bytes = v_bytes, error = p_error where id = p_run;
  return jsonb_build_object('status', v_status, 'copied', v_copied, 'failed', v_failed, 'left', v_left);
end $$;

create or replace function public.document_backup_item(p_item uuid) returns public.document_backup_items
language sql stable security definer set search_path = '' as $$ select * from public.document_backup_items where id = p_item $$;

create or replace function public.document_backup_log(p_item uuid, p_kind text, p_reason text, p_result text, p_by uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.document_backup_restores(item_id, kind, reason, result, by_user, by_name)
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  values (p_item, p_kind, p_reason, left(p_result, 300), p_by, (select c.name from public.cms_users c where c.auth_user_id = p_by limit 1))
$$;

create or replace function public.document_backup_site_save(p_site_id text, p_drive_id text) returns void
language sql security definer set search_path = '' as $$
  update public.document_backup_settings set site_id = p_site_id, drive_id = p_drive_id, updated_at = now() where id = 1
$$;

do $$
declare f text;
begin
  foreach f in array array['public.document_backup_discover()', 'public.document_backup_run_start(text, text)', 'public.document_backup_claim(uuid, integer)',
    'public.document_backup_db_content(uuid)', 'public.document_backup_record(uuid, jsonb)', 'public.document_backup_run_finish(uuid, text)', 'public.document_backup_item(uuid)',
    'public.document_backup_log(uuid, text, text, text, uuid)', 'public.document_backup_site_save(text, text)', 'public.document_backup_student_number(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- 5. The system-tick task: starts the worker when a run is due (daily from 02:00 Melbourne, Back up now, or an unfinished run) and
-- emails the SLIT admins when a run failed or none succeeded in 24 hours (at most once a day). Nothing happens while the backup is off.
create or replace function public.document_backup_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.document_backup_settings; v_key text; v_url text; v_due text; v_last_ok timestamptz; v_last public.document_backup_runs; v_to text; v_problem text;
begin
  select * into s from public.document_backup_settings where id = 1;
  if not s.enabled then return jsonb_build_object('off', true); end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  select max(finished_at) into v_last_ok from public.document_backup_runs where status = 'ok';
  select * into v_last from public.document_backup_runs where status <> 'running' order by started_at desc limit 1;
  -- rule-policy: security sharepoint-backup-alert 2026-12-22 owner (SHAREPOINT-BACKUP): admins are emailed when a run fails or none succeeds in 24 hours, at most once a day.
  v_problem := case when v_last.status = 'failed' then 'The last backup run failed: ' || coalesce(left(v_last.error, 200), 'no detail')
    when coalesce(v_last_ok, s.updated_at) < now() - interval '24 hours' then 'No backup run has finished without problems in the last 24 hours.' end;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  if v_problem is not null and (s.last_alert_at is null or s.last_alert_at < now() - interval '24 hours') then
    select string_agg(distinct c.email, ',') into v_to from public.cms_users c where c.status = 'Active' and c.role = 'Admin' and c.email is not null;
    if v_to is not null then
      insert into public.notification_deliveries(recipient_email, event, template_source, subject, body)
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      select btrim(e), 'ops_document_backup', 'default', 'Document backup needs attention',
        v_problem || E'\n\nSettings › Backups shows the last runs, the files that failed and Back up now.\n\nThis is an automated message from the Skyline CMS (at most one a day).'
      from unnest(string_to_array(v_to, ',')) e;
      update public.document_backup_settings set last_alert_at = now() where id = 1;
    end if;
  end if;
  v_due := case
    when s.run_requested_at is not null then 'manual'
    -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    when exists (select 1 from public.document_backup_items where status = 'pending' or (status = 'failed' and attempts < 5 and next_try_at <= now()) or (status = 'copying' and claimed_at < now() - interval '30 minutes')) then 'resume'
    -- rule-policy: security sharepoint-backup-daily 2026-12-22 owner (SHAREPOINT-BACKUP): one daily run from 02:00 Melbourne time.
    when (now() at time zone 'Australia/Melbourne')::time >= time '02:00' and not exists (select 1 from public.document_backup_runs r where r.trigger = 'daily'
      and (r.started_at at time zone 'Australia/Melbourne')::date = (now() at time zone 'Australia/Melbourne')::date) then 'daily' end;
  if v_due is null then return jsonb_build_object('due', false); end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  if exists (select 1 from public.document_backup_runs where status = 'running' and heartbeat_at > now() - interval '10 minutes') then return jsonb_build_object('due', v_due, 'busy', true); end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key' limit 1;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  select regexp_replace(decrypted_secret, '/staff-admin$', '/document-backup') into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url' limit 1;
  if nullif(v_key, '') is null or nullif(v_url, '') is null or v_url !~ '^https?://[^/]+/functions/v1/document-backup$' then return jsonb_build_object('due', v_due, 'error', 'no function address'); end if;
  perform public.cron_http_post('document-backup', url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('action', 'run', 'trigger', v_due), timeout_milliseconds := 150000);
  return jsonb_build_object('due', v_due, 'started', true);
end $$;
revoke all on function public.document_backup_tick() from public, anon, authenticated;

-- system_tick: one more task (patched in place on the current body).
do $$
declare d text := pg_get_functiondef('public.system_tick()'::regprocedure);
begin
  if position('document-backup' in d) = 0 then
    if (select count(*) from regexp_matches(d, 'else ''unknown task'' end;', 'g')) <> 1 then raise exception 'SHAREPOINT-BACKUP: system_tick anchor not found once'; end if;
    execute replace(d, 'else ''unknown task'' end;', 'when ''document-backup'' then public.document_backup_tick()::text' || chr(10) || '        else ''unknown task'' end;');
  end if;
end $$;
-- rule-policy: technical system-tick 2026-12-22 owner (SHAREPOINT-BACKUP): checked every tick; does nothing while the backup is off.
insert into public.system_tick_tasks(task, kind) values ('document-backup', 'tick') on conflict (task) do nothing;

-- 6. Admin screens: overview, Back up now, settings, the mapping list.
create or replace function public.document_backup_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.document_backup_settings;
begin
  if not public.cms_is_admin() then raise exception 'Only a SLIT admin can see the backups.' using errcode = '42501'; end if;
  select * into s from public.document_backup_settings where id = 1;
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', s.enabled, 'mode', s.mode, 'siteUrl', s.site_url, 'siteConnected', s.site_id is not null, 'locationConfirmed', s.location_confirmed,
      'locationNote', s.location_note, 'locationConfirmedBy', s.location_confirmed_by, 'locationConfirmedAt', s.location_confirmed_at, 'runRequestedAt', s.run_requested_at, 'updatedBy', s.updated_by, 'updatedAt', s.updated_at),
    'lastRun', (select to_jsonb(r) - 'requested_by' from public.document_backup_runs r order by r.started_at desc limit 1),
    -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    'lastOk', (select max(finished_at) from public.document_backup_runs where status = 'ok'),
    'runs', coalesce((select jsonb_agg(to_jsonb(r) - 'requested_by' order by r.started_at desc) from (select * from public.document_backup_runs order by started_at desc limit 10) r), '[]'::jsonb),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('group', g.group_slug, 'copied', g.copied, 'waiting', g.waiting, 'failed', g.failed, 'bytes', g.bytes) order by g.group_slug)
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      from (select group_slug, count(*) filter (where status = 'copied') copied, count(*) filter (where status in ('pending', 'copying')) waiting,
        count(*) filter (where status = 'failed') failed, coalesce(sum(size) filter (where status = 'copied'), 0) bytes from public.document_backup_items group by group_slug) g), '[]'::jsonb),
    'failures', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'targetPath', i.target_path, 'error', i.last_error, 'attempts', i.attempts) order by i.group_no, i.discovered_at)
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      from (select * from public.document_backup_items where status = 'failed' order by group_no, discovered_at limit 50) i), '[]'::jsonb),
    'restores', coalesce((select jsonb_agg(jsonb_build_object('at', r.created_at, 'kind', r.kind, 'by', r.by_name, 'reason', r.reason, 'result', r.result, 'targetPath', i.target_path) order by r.created_at desc)
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      from (select * from public.document_backup_restores order by created_at desc limit 20) r join public.document_backup_items i on i.id = r.item_id), '[]'::jsonb));
end $$;
grant execute on function public.document_backup_overview() to authenticated;

create or replace function public.document_backup_request_run() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.cms_is_admin() then raise exception 'Only a SLIT admin can start a backup.' using errcode = '42501'; end if;
  if not (select enabled from public.document_backup_settings where id = 1) then raise exception 'The backup is off. Switch it on first.' using errcode = '22023'; end if;
  update public.document_backup_settings set run_requested_at = now() where id = 1;
  perform public.document_backup_tick();
end $$;
grant execute on function public.document_backup_request_run() to authenticated;

-- rule-policy: security sharepoint-backup-approval 2026-12-22 owner (SHAREPOINT-BACKUP): real documents are copied only after the data location is confirmed as Australia (and with the owner's approval).
create or replace function public.document_backup_configure(p_changes jsonb, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.document_backup_settings; v_name text;
begin
  if not public.cms_is_admin() then raise exception 'Only a SLIT admin can change the backup.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason for the change (at least 5 characters).' using errcode = '22023'; end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  select c.name into v_name from public.cms_users c where c.auth_user_id = auth.uid() limit 1;
  select * into s from public.document_backup_settings where id = 1 for update;
  if p_changes ? 'siteUrl' then
    if nullif(btrim(p_changes ->> 'siteUrl'), '') is not null and (p_changes ->> 'siteUrl') !~ '^https://[a-z0-9-]+\.sharepoint\.com/sites/[A-Za-z0-9_-]+/?$' then
      raise exception 'Give the site address as https://<tenant>.sharepoint.com/sites/<site>.' using errcode = '22023';
    end if;
    s.site_url := nullif(btrim(p_changes ->> 'siteUrl'), ''); s.site_id := null; s.drive_id := null;
  end if;
  if p_changes ? 'locationConfirmed' then
    s.location_confirmed := coalesce((p_changes ->> 'locationConfirmed')::boolean, false);
    s.location_note := case when s.location_confirmed then left(btrim(p_reason), 300) end;
    s.location_confirmed_by := case when s.location_confirmed then v_name end;
    s.location_confirmed_at := case when s.location_confirmed then now() end;
  end if;
  if p_changes ? 'mode' then
    if p_changes ->> 'mode' not in ('samples', 'all') then raise exception 'Unknown mode.' using errcode = '22023'; end if;
    if p_changes ->> 'mode' = 'all' and not s.location_confirmed then
      raise exception 'Confirm first that the Microsoft 365 data location is Australia.' using errcode = '23514';
    end if;
    s.mode := p_changes ->> 'mode';
  end if;
  if p_changes ? 'enabled' then
    if (p_changes ->> 'enabled')::boolean and s.site_url is null then raise exception 'Give the SharePoint site address first.' using errcode = '22023'; end if;
    s.enabled := coalesce((p_changes ->> 'enabled')::boolean, false);
  end if;
  if s.mode = 'all' and not s.location_confirmed then s.mode := 'samples'; end if;
  update public.document_backup_settings set enabled = s.enabled, mode = s.mode, site_url = s.site_url, site_id = s.site_id, drive_id = s.drive_id,
    location_confirmed = s.location_confirmed, location_note = s.location_note, location_confirmed_by = s.location_confirmed_by, location_confirmed_at = s.location_confirmed_at,
    updated_by = v_name, updated_at = now() where id = 1;
  perform public.lms_audit('document_backup_configure', 'document_backup_settings', '1', btrim(p_reason), null, p_changes);
end $$;
grant execute on function public.document_backup_configure(jsonb, text) to authenticated;

-- The mapping list (backup file -> record), for the admin page's download.
-- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
create or replace function public.document_backup_map(p_after timestamptz default null, p_limit integer default 1000) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.cms_is_admin() then raise exception 'Only a SLIT admin can see the backups.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'targetPath', i.target_path, 'status', i.status, 'source', i.source,
      'from', coalesce(i.bucket || '/' || i.object_path, i.table_name || '.' || i.column_name || ' ' || i.row_key::text), 'recordType', i.record_type, 'recordId', i.record_id,
      'studentNumber', i.student_number, 'size', i.size, 'sha256', i.sha256, 'discoveredAt', i.discovered_at, 'copiedAt', i.copied_at, 'originalGoneAt', i.source_deleted_at) order by i.discovered_at, i.id)
    -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    from (select * from public.document_backup_items where p_after is null or discovered_at > p_after order by discovered_at, id limit greatest(1, least(coalesce(p_limit, 1000), 5000))) i), '[]'::jsonb);
end $$;
grant execute on function public.document_backup_map(timestamptz, integer) to authenticated;

-- 7. Full restore (disaster recovery): the latest backed-up version of every storage file whose original is gone, in backup order.
-- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
create or replace function public.document_backup_missing(p_group integer default null, p_limit integer default 50) returns setof public.document_backup_items
language sql stable security definer set search_path = '' as $$
  select x.* from (
    select distinct on (i.source_key) i.* from public.document_backup_items i
     -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
     where i.source = 'storage' and i.status = 'copied' order by i.source_key, i.discovered_at desc) x
  where x.source_deleted_at is not null and (p_group is null or x.group_no = p_group)
    and not exists (select 1 from storage.objects o where o.bucket_id = x.bucket and o.name = x.object_path)
  order by x.group_no, x.discovered_at limit greatest(1, least(coalesce(p_limit, 50), 200))
$$;
revoke all on function public.document_backup_missing(integer, integer) from public, anon, authenticated;
grant execute on function public.document_backup_missing(integer, integer) to service_role;

-- 8. The new Edge Function document-backup joins the Edge Function allowlist (browser error reports and the daily health check).
do $do$
declare names text[] := public.edge_function_names();
begin
  if not ('document-backup' = any(names)) then
    names := array(select x from unnest(names || array['document-backup']) x order by x);
    execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
  end if;
end $do$;
