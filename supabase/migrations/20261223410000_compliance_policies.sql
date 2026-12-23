-- COMPLIANCE-MODULE section 2 (owner 2026-12-23: "yes follow spec, go ahead build section 2"): Compliance › Policies.
-- A register of SLIT's policies, each with versions: Draft -> Awaiting approval -> Current -> Superseded; a policy is retired with a
-- reason, never deleted. Approving needs the approver's signature (their saved signature from the signing module, or one drawn there)
-- and is logged. The public link /policies/<slug> always serves the current version; a retired policy shows "no longer in use" with
-- its replacement. Files: private bucket compliance-policies (PDF / DOCX, 10 MB), path <policy id>/<version id>/<file>; once approved, the
-- approver's screen copies the file to the public bucket compliance-policies-public under the same path (only a current version's own
-- file can be placed there; signed-out visitors cannot read private files because of other storage rules, so the website reads this copy).
-- Seed: a Draft entry (title + address only) for every policy the website lists today and the privacy policy page; no content is written.
-- Who: Admins and RTO Managers keep the register; Admins and the CEO approve; the CEO reads everything (compliance_can_read/edit).
-- rules-register: COMPLIANCE-MODULE

-- ------------------------------------------------------------------------------------------------ tables
create table if not exists public.compliance_policies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  title text not null check (char_length(btrim(title)) between 3 and 200),
  -- rule-policy: regulatory compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a policy sits under one quality area of the Outcome Standards 2025, CRICOS or the other laws (https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  area text check (area is null or area in ('qa1', 'qa2', 'qa3', 'qa4', 'cricos', 'req')),
  owner_user uuid,
  owner_name text check (owner_name is null or char_length(btrim(owner_name)) between 2 and 120),
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a policy is reviewed every 1 to 60 months, 12 unless set; no configurable value.
  review_months smallint not null default 12 check (review_months between 1 and 60),
  website_url text check (website_url is null or (char_length(website_url) <= 500 and website_url ~ '^(/|https://)')),
  source_document_id text,
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): source standards come from a fixed list; no configurable value.
  standards text[] not null default '{}' check (standards <@ array['qa1', 'qa2', 'qa3', 'qa4', 'nc1', 'nc2', 'nc3', 'nc4', 'nc5', 'nc6', 'nc7', 'nc8', 'nc9', 'nc10', 'nc11', 'cr2025', 'esos', 'privacy']::text[]),
  retired_at timestamptz,
  retired_by uuid,
  retired_reason text check (retired_reason is null or char_length(btrim(retired_reason)) between 3 and 1000),
  replaced_by uuid references public.compliance_policies(id),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists compliance_policies_source on public.compliance_policies(source_document_id) where source_document_id is not null;

create table if not exists public.compliance_policy_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  policy_id uuid not null references public.compliance_policies(id),
  version_no integer not null check (version_no >= 1),
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a version is a draft, waits for approval, is current, or is superseded; no configurable value.
  state text not null default 'draft' check (state in ('draft', 'awaiting', 'current', 'superseded')),
  file_path text check (file_path is null or char_length(file_path) <= 300),
  file_name text check (file_name is null or char_length(file_name) <= 200),
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a policy file is a PDF or Word file of at most 10 MB; no configurable value.
  file_mime text check (file_mime is null or file_mime in ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  file_size bigint check (file_size is null or file_size between 1 and 10485760),
  change_summary text check (change_summary is null or char_length(change_summary) <= 2000),
  sent_by uuid, sent_at timestamptz,
  returned_note text check (returned_note is null or char_length(returned_note) <= 1000),
  approved_by uuid, approver_name text, approved_at timestamptz, approved_on date,
  signature_png text check (signature_png is null or (length(signature_png) between 100 and 400000 and signature_png ~ '^[A-Za-z0-9+/]+=*$')),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (policy_id, version_no)
);
create unique index if not exists compliance_policy_versions_current on public.compliance_policy_versions(policy_id) where state = 'current';
create unique index if not exists compliance_policy_versions_open on public.compliance_policy_versions(policy_id) where state in ('draft', 'awaiting');

create table if not exists public.compliance_policy_events (
  id bigint generated always as identity primary key,
  tenant_id uuid default public.tenant_current(),
  policy_id uuid not null references public.compliance_policies(id),
  version_id uuid references public.compliance_policy_versions(id),
  action text not null check (action in ('created', 'details', 'file', 'sent', 'returned', 'approved', 'superseded', 'review_started', 'retired', 'seeded')),
  note text check (note is null or char_length(note) <= 2000),
  by_user uuid, by_name text,
  at timestamptz not null default now()
);
create index if not exists compliance_policy_events_idx on public.compliance_policy_events(policy_id, at desc);

comment on table public.compliance_policies is 'COMPLIANCE-MODULE: SLIT policy register (retired, never deleted).';
comment on table public.compliance_policy_versions is 'COMPLIANCE-MODULE: versions of each policy (draft, awaiting approval, current, superseded).';
comment on table public.compliance_policy_events is 'COMPLIANCE-MODULE: history of each policy (append-only).';

-- ------------------------------------------------------------------------------------------------ access: read for Compliance staff, writes only through the functions
alter table public.compliance_policies enable row level security;
alter table public.compliance_policy_versions enable row level security;
alter table public.compliance_policy_events enable row level security;
revoke all on table public.compliance_policies, public.compliance_policy_versions, public.compliance_policy_events from public, anon, authenticated;
grant select on table public.compliance_policies, public.compliance_policy_versions, public.compliance_policy_events to authenticated;
-- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): Admins, RTO Managers and the CEO read the policy register; nobody else; no configurable value.
drop policy if exists compliance_policies_read on public.compliance_policies;
create policy compliance_policies_read on public.compliance_policies for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));
drop policy if exists compliance_policy_versions_read on public.compliance_policy_versions;
create policy compliance_policy_versions_read on public.compliance_policy_versions for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));
drop policy if exists compliance_policy_events_read on public.compliance_policy_events;
create policy compliance_policy_events_read on public.compliance_policy_events for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));

-- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): policies, versions and their history are never deleted, and history never changes; no configurable value.
create or replace function skyline_private.compliance_policy_keep() returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'DELETE' or tg_table_name = 'compliance_policy_events' then
    raise exception 'Policies and their history are kept: retire a policy instead.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function skyline_private.compliance_policy_keep() from public, anon, authenticated;
drop trigger if exists compliance_policies_keep on public.compliance_policies;
create trigger compliance_policies_keep before delete on public.compliance_policies for each row execute function skyline_private.compliance_policy_keep();
drop trigger if exists compliance_policy_versions_keep on public.compliance_policy_versions;
create trigger compliance_policy_versions_keep before delete on public.compliance_policy_versions for each row execute function skyline_private.compliance_policy_keep();
drop trigger if exists compliance_policy_events_keep on public.compliance_policy_events;
create trigger compliance_policy_events_keep before update or delete on public.compliance_policy_events for each row execute function skyline_private.compliance_policy_keep();

-- ------------------------------------------------------------------------------------------------ helpers
create or replace function skyline_private.compliance_me() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Staff');
$$;
revoke all on function skyline_private.compliance_me() from public, anon, authenticated;

create or replace function skyline_private.compliance_edit_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  -- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): only an Admin or RTO Manager changes the policy register, never in Switch view; no configurable value.
  if not public.compliance_can_edit() then raise exception 'Only an Admin or RTO Manager can change policies.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
end $$;
revoke all on function skyline_private.compliance_edit_guard() from public, anon, authenticated;

create or replace function skyline_private.compliance_policy_log(p_policy uuid, p_version uuid, p_action text, p_note text default null) returns void
language sql volatile security definer set search_path = public as $$
  insert into public.compliance_policy_events(policy_id, version_id, action, note, by_user, by_name) values (p_policy, p_version, p_action, p_note, auth.uid(), skyline_private.compliance_me());
$$;
revoke all on function skyline_private.compliance_policy_log(uuid, uuid, text, text) from public, anon, authenticated;

create or replace function skyline_private.compliance_slug(p_title text) returns text language plpgsql volatile security definer set search_path = public as $$
declare base text := trim(both '-' from left(regexp_replace(lower(coalesce(p_title, '')), '[^a-z0-9]+', '-', 'g'), 70)); s text; n int := 1;
begin
  if char_length(base) < 2 then base := 'policy'; end if;
  s := base;
  while exists (select 1 from public.compliance_policies where slug = s) loop n := n + 1; s := base || '-' || n; end loop;
  return s;
end $$;
revoke all on function skyline_private.compliance_slug(text) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ add / change a policy
-- p: {id?, title, area, ownerUser, ownerName, reviewMonths, websiteUrl, standards[], changeSummary}. New: policy + Draft version 1.
create or replace function public.compliance_policy_save(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; r public.compliance_policies; v_ver uuid; v_std text[];
begin
  perform skyline_private.compliance_edit_guard();
  select coalesce(array_agg(x), '{}') into v_std from jsonb_array_elements_text(coalesce(p->'standards', '[]'::jsonb)) x;
  if char_length(btrim(coalesce(p->>'title', ''))) < 3 then raise exception 'Give the policy a title.' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.compliance_policies(slug, title, area, owner_user, owner_name, review_months, website_url, standards, created_by)
    values (skyline_private.compliance_slug(p->>'title'), btrim(p->>'title'), nullif(p->>'area', ''), nullif(p->>'ownerUser', '')::uuid, nullif(btrim(coalesce(p->>'ownerName', '')), ''),
      coalesce(nullif(p->>'reviewMonths', '')::smallint, 12), nullif(btrim(coalesce(p->>'websiteUrl', '')), ''), v_std, auth.uid())
    returning * into r;
    insert into public.compliance_policy_versions(policy_id, version_no, change_summary, created_by) values (r.id, 1, nullif(btrim(coalesce(p->>'changeSummary', '')), ''), auth.uid()) returning id into v_ver;
    perform skyline_private.compliance_policy_log(r.id, v_ver, 'created');
    return r.id;
  end if;
  select * into r from public.compliance_policies where id = v_id for update;
  if r.id is null then raise exception 'Policy not found.' using errcode = 'P0002'; end if;
  if r.retired_at is not null then raise exception 'A retired policy cannot be changed.' using errcode = '22023'; end if;
  update public.compliance_policies set title = btrim(p->>'title'), area = nullif(p->>'area', ''), owner_user = nullif(p->>'ownerUser', '')::uuid,
    owner_name = nullif(btrim(coalesce(p->>'ownerName', '')), ''), review_months = coalesce(nullif(p->>'reviewMonths', '')::smallint, 12),
    website_url = nullif(btrim(coalesce(p->>'websiteUrl', '')), ''), standards = v_std, updated_at = now() where id = v_id;
  perform skyline_private.compliance_policy_log(v_id, null, 'details');
  return v_id;
end $$;

-- The open draft's file and summary. The file must already be in the bucket under <policy>/<version>/.
create or replace function public.compliance_policy_draft_set(p_version uuid, p_file_path text, p_change_summary text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_policy_versions; o record;
begin
  perform skyline_private.compliance_edit_guard();
  select * into v from public.compliance_policy_versions where id = p_version for update;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): only a draft's file and summary can change; no configurable value.
  if v.id is null or v.state <> 'draft' then raise exception 'Only a draft can be changed.' using errcode = '22023'; end if;
  if p_file_path is not null and p_file_path is distinct from v.file_path then
    if split_part(p_file_path, '/', 1) <> v.policy_id::text or split_part(p_file_path, '/', 2) <> v.id::text then raise exception 'That file belongs to another policy.' using errcode = '22023'; end if;
    select name, metadata into o from storage.objects where bucket_id = 'compliance-policies' and name = p_file_path;
    if o.name is null then raise exception 'Upload the file first.' using errcode = '22023'; end if;
    update public.compliance_policy_versions set file_path = p_file_path, file_name = regexp_replace(p_file_path, '^.*/', ''),
      file_mime = o.metadata->>'mimetype', file_size = (o.metadata->>'size')::bigint where id = v.id;
    perform skyline_private.compliance_policy_log(v.policy_id, v.id, 'file', regexp_replace(p_file_path, '^.*/', ''));
  end if;
  update public.compliance_policy_versions set change_summary = nullif(btrim(coalesce(p_change_summary, '')), '') where id = v.id;
end $$;

-- ------------------------------------------------------------------------------------------------ approval
create or replace function public.compliance_policy_send(p_version uuid) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_policy_versions; pol public.compliance_policies;
begin
  perform skyline_private.compliance_edit_guard();
  select * into v from public.compliance_policy_versions where id = p_version for update;
  if v.id is null or v.state <> 'draft' then raise exception 'Only a draft can be sent for approval.' using errcode = '22023'; end if;
  select * into pol from public.compliance_policies where id = v.policy_id;
  if pol.retired_at is not null then raise exception 'A retired policy cannot be sent for approval.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a policy goes for approval only with its file, quality area, owner and what changed; no configurable value.
  if v.file_path is null then raise exception 'Add the policy file first.' using errcode = '22023'; end if;
  if pol.area is null or pol.owner_name is null then raise exception 'Choose the quality area and the owner first.' using errcode = '22023'; end if;
  if v.change_summary is null then raise exception 'Write what changed in this version first.' using errcode = '22023'; end if;
  update public.compliance_policy_versions set state = 'awaiting', sent_by = auth.uid(), sent_at = now(), returned_note = null where id = v.id;
  perform skyline_private.compliance_policy_log(v.policy_id, v.id, 'sent');
end $$;

create or replace function skyline_private.compliance_approve_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  -- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): only an Admin or the CEO approves or returns a policy, never in Switch view; no configurable value.
  if not (coalesce(public.cms_is_admin(), false) or public.compliance_is_ceo()) then raise exception 'Only an Admin or the CEO can approve policies.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
end $$;
revoke all on function skyline_private.compliance_approve_guard() from public, anon, authenticated;

create or replace function public.compliance_policy_return(p_version uuid, p_note text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_policy_versions;
begin
  perform skyline_private.compliance_approve_guard();
  select * into v from public.compliance_policy_versions where id = p_version for update;
  if v.id is null or v.state <> 'awaiting' then raise exception 'Only a policy awaiting approval can be returned.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a returned policy carries a note of what to change; no configurable value.
  if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write what needs to change.' using errcode = '22023'; end if;
  update public.compliance_policy_versions set state = 'draft', returned_note = btrim(p_note) where id = v.id;
  perform skyline_private.compliance_policy_log(v.policy_id, v.id, 'returned', btrim(p_note));
end $$;

-- p_signature: a drawn signature (PNG base64); null = the approver's saved signature (asm_saved_signatures).
create or replace function public.compliance_policy_approve(p_version uuid, p_signature text default null) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_policy_versions; v_png text; v_old uuid; v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  perform skyline_private.compliance_approve_guard();
  select * into v from public.compliance_policy_versions where id = p_version for update;
  if v.id is null or v.state <> 'awaiting' then raise exception 'Only a policy awaiting approval can be approved.' using errcode = '22023'; end if;
  v_png := coalesce(nullif(p_signature, ''), (select signature_png from public.asm_saved_signatures where user_id = auth.uid()));
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): approving a policy needs the approver's signature; no configurable value.
  if v_png is null then raise exception 'Sign to approve: draw your signature or save one in My signature.' using errcode = '22023'; end if;
  select id into v_old from public.compliance_policy_versions where policy_id = v.policy_id and state = 'current' for update;
  if v_old is not null then
    update public.compliance_policy_versions set state = 'superseded' where id = v_old;
    perform skyline_private.compliance_policy_log(v.policy_id, v_old, 'superseded');
  end if;
  update public.compliance_policy_versions set state = 'current', approved_by = auth.uid(), approver_name = skyline_private.compliance_me(), approved_at = now(),
    approved_on = v_today, signature_png = v_png where id = v.id;
  perform skyline_private.compliance_policy_log(v.policy_id, v.id, 'approved');
  return jsonb_build_object('approvedOn', v_today, 'superseded', v_old);
end $$;

create or replace function public.compliance_policy_start_review(p_policy uuid) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare cur public.compliance_policy_versions; v_new uuid;
begin
  perform skyline_private.compliance_edit_guard();
  perform 1 from public.compliance_policies where id = p_policy and retired_at is null for update;
  if not found then raise exception 'A retired policy cannot be reviewed.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a review starts from the current version, one open draft at a time; no configurable value.
  if exists (select 1 from public.compliance_policy_versions where policy_id = p_policy and state in ('draft', 'awaiting')) then raise exception 'This policy already has a draft.' using errcode = '22023'; end if;
  select * into cur from public.compliance_policy_versions where policy_id = p_policy and state = 'current';
  if cur.id is null then raise exception 'Only a current policy can be reviewed.' using errcode = '22023'; end if;
  insert into public.compliance_policy_versions(policy_id, version_no, created_by)
  values (p_policy, (select max(version_no) + 1 from public.compliance_policy_versions where policy_id = p_policy), auth.uid()) returning id into v_new;
  perform skyline_private.compliance_policy_log(p_policy, v_new, 'review_started');
  return v_new;
end $$;

create or replace function public.compliance_policy_retire(p_policy uuid, p_reason text, p_replaced_by uuid default null) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.compliance_edit_guard();
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a policy is retired with a reason, never deleted; no configurable value.
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why the policy is retired.' using errcode = '22023'; end if;
  if p_replaced_by = p_policy then raise exception 'A policy cannot replace itself.' using errcode = '22023'; end if;
  if p_replaced_by is not null and not exists (select 1 from public.compliance_policies where id = p_replaced_by and retired_at is null) then
    raise exception 'The replacement must be a policy that is in use.' using errcode = '22023'; end if;
  update public.compliance_policies set retired_at = now(), retired_by = auth.uid(), retired_reason = btrim(p_reason), replaced_by = p_replaced_by, updated_at = now()
  where id = p_policy and retired_at is null;
  if not found then raise exception 'This policy is already retired.' using errcode = '22023'; end if;
  perform skyline_private.compliance_policy_log(p_policy, null, 'retired', btrim(p_reason));
end $$;

-- ------------------------------------------------------------------------------------------------ facts for the compliance check
-- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a current policy is due for review its review period after approval, due soon 30 days before; no configurable value.
create or replace function public.compliance_policy_facts() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v jsonb;
begin
  if not public.compliance_can_read() then raise exception 'Only Compliance staff can see this.' using errcode = '42501'; end if;
  with cur as (
    select p.id, (v.approved_on + make_interval(months => p.review_months))::date as due
    from public.compliance_policies p join public.compliance_policy_versions v on v.policy_id = p.id and v.state = 'current' where p.retired_at is null
  ), links as (
    select p.id from public.compliance_policies p left join public.cms_documents d on d.id = p.source_document_id
    where p.source_document_id is not null and (
      (p.retired_at is null and (d.id is null or d.status <> 'Published' or coalesce(d.url, '') = '' or d.url ilike '%under-maintenance%'))
      or (p.retired_at is not null and p.replaced_by is null and d.status = 'Published'))
    union
    select v.policy_id from public.compliance_policy_versions v join public.compliance_policies p on p.id = v.policy_id
    where v.state = 'current' and p.retired_at is null and not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-policies-public' and o.name = v.file_path)
  )
  select jsonb_build_object(
    'total', (select count(*) from public.compliance_policies where retired_at is null),
    'current', (select count(*) from cur),
    'overdue', (select count(*) from cur where due < v_today),
    'dueSoon', (select count(*) from cur where due between v_today and v_today + 30),
    'noCurrent', (select count(*) from public.compliance_policies p where retired_at is null and not exists (select 1 from public.compliance_policy_versions v where v.policy_id = p.id and v.state = 'current')),
    'linkProblems', (select count(*) from links)) into v;
  return v;
end $$;

-- ------------------------------------------------------------------------------------------------ the public link
-- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the public policy link serves only the current version; a retired policy says it is no longer in use; no configurable value.
create or replace function public.compliance_policy_public(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when p.id is null then jsonb_build_object('found', false)
    when p.retired_at is not null then jsonb_build_object('found', true, 'title', p.title, 'state', 'retired',
      'replacement', (select jsonb_build_object('title', r.title, 'slug', r.slug) from public.compliance_policies r where r.id = p.replaced_by and r.retired_at is null))
    when v.id is null then jsonb_build_object('found', true, 'title', p.title, 'state', 'none')
    when not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-policies-public' and o.name = v.file_path) then jsonb_build_object('found', true, 'title', p.title, 'state', 'none')
    else jsonb_build_object('found', true, 'title', p.title, 'state', 'current', 'version', v.version_no, 'approvedOn', v.approved_on, 'path', v.file_path, 'fileName', v.file_name, 'mime', v.file_mime)
  end
  from (select 1) one
  left join public.compliance_policies p on p.slug = lower(btrim(coalesce(p_slug, '')))
  left join public.compliance_policy_versions v on v.policy_id = p.id and v.state = 'current';
$$;
-- The website's policy list: policies that are current (link to /policies/<slug>) or retired (link shows "no longer in use"), by website document.
create or replace function public.compliance_policy_links() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('documentId', p.source_document_id, 'slug', p.slug, 'retired', p.retired_at is not null)), '[]'::jsonb)
  from public.compliance_policies p
  where p.source_document_id is not null
    and (p.retired_at is not null or exists (select 1 from public.compliance_policy_versions v where v.policy_id = p.id and v.state = 'current'));
$$;
-- The current versions whose website copy is missing (Compliance staff): shown in the policy drawer with "Put on the website".
create or replace function public.compliance_policy_unpublished() returns text[]
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_can_read() then raise exception 'Only Compliance staff can see this.' using errcode = '42501'; end if;
  return coalesce((select array_agg(v.policy_id::text) from public.compliance_policy_versions v join public.compliance_policies p on p.id = v.policy_id
    where v.state = 'current' and p.retired_at is null and v.file_path is not null
      and not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-policies-public' and o.name = v.file_path)), '{}');
end $$;

-- ------------------------------------------------------------------------------------------------ files
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-policies', 'compliance-policies', false, 10485760, array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
-- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): policy files are added by an Admin or RTO Manager into a draft's folder, read by Compliance staff, and by anyone only for a current version; never replaced or deleted; no configurable value.
drop policy if exists compliance_policies_insert on storage.objects;
create policy compliance_policies_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'compliance-policies' and public.compliance_can_edit() and public.admin_view_current() is null and array_length(storage.foldername(name), 1) = 2
  and exists (select 1 from public.compliance_policy_versions v where v.policy_id::text = (storage.foldername(name))[1] and v.id::text = (storage.foldername(name))[2] and v.state = 'draft'));
drop policy if exists compliance_policies_staff_read on storage.objects;
create policy compliance_policies_staff_read on storage.objects for select to authenticated using (bucket_id = 'compliance-policies' and public.compliance_can_read());
-- The website copy: a public bucket (read by link, no listing); only Compliance staff who may approve or edit place a current version's own file there; never replaced or deleted.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-policies-public', 'compliance-policies-public', true, 10485760, array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = true, file_size_limit = 10485760, allowed_mime_types = array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
-- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): only the current version's own file goes on the website; no configurable value.
drop policy if exists compliance_policies_public_insert on storage.objects;
create policy compliance_policies_public_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'compliance-policies-public' and (public.compliance_can_edit() or coalesce(public.cms_is_admin(), false) or public.compliance_is_ceo()) and public.admin_view_current() is null
  and exists (select 1 from public.compliance_policy_versions v join public.compliance_policies p on p.id = v.policy_id where v.file_path = name and v.state = 'current' and p.retired_at is null));
drop policy if exists compliance_policies_public_staff_read on storage.objects;
create policy compliance_policies_public_staff_read on storage.objects for select to authenticated using (bucket_id = 'compliance-policies-public' and public.compliance_can_read());

revoke all on function public.compliance_policy_save(jsonb), public.compliance_policy_draft_set(uuid, text, text), public.compliance_policy_send(uuid),
  public.compliance_policy_return(uuid, text), public.compliance_policy_approve(uuid, text), public.compliance_policy_start_review(uuid),
  public.compliance_policy_retire(uuid, text, uuid), public.compliance_policy_facts(), public.compliance_policy_public(text), public.compliance_policy_links(),
  public.compliance_policy_unpublished() from public, anon, authenticated;
grant execute on function public.compliance_policy_save(jsonb), public.compliance_policy_draft_set(uuid, text, text), public.compliance_policy_send(uuid),
  public.compliance_policy_return(uuid, text), public.compliance_policy_approve(uuid, text), public.compliance_policy_start_review(uuid),
  public.compliance_policy_retire(uuid, text, uuid), public.compliance_policy_facts(), public.compliance_policy_unpublished() to authenticated, service_role;
grant execute on function public.compliance_policy_public(text), public.compliance_policy_links() to anon, authenticated, service_role;

select public.admin_view_attach('public.compliance_policies');
select public.admin_view_attach('public.compliance_policy_versions');
select public.admin_view_attach('public.compliance_policy_events');

-- ------------------------------------------------------------------------------------------------ seed: what the website links today (title + address only)
-- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the register starts with a draft for each policy the website lists, title and address only; no configurable value.
create or replace function skyline_private.compliance_policy_seed() returns integer language plpgsql volatile security definer set search_path = public as $$
declare d record; v_id uuid; v_ver uuid; n int := 0;
begin
  for d in select id, name, url from public.cms_documents where category = 'Policies' and status = 'Published' order by display_order nulls last, name loop
    if exists (select 1 from public.compliance_policies where source_document_id = d.id) then continue; end if;
    insert into public.compliance_policies(slug, title, website_url, source_document_id)
    values (skyline_private.compliance_slug(d.name), left(btrim(d.name), 200), case when d.url ~ '^(/|https://)' then left(d.url, 500) end, d.id) returning id into v_id;
    insert into public.compliance_policy_versions(policy_id, version_no) values (v_id, 1) returning id into v_ver;
    insert into public.compliance_policy_events(policy_id, version_id, action, note, by_name) values (v_id, v_ver, 'seeded', 'Listed on the website', 'Skyline');
    n := n + 1;
  end loop;
  if not exists (select 1 from public.compliance_policies where website_url = '/privacy-policy') then
    insert into public.compliance_policies(slug, title, area, website_url, standards) values (skyline_private.compliance_slug('Privacy Policy'), 'Privacy Policy', 'req', '/privacy-policy', array['privacy']) returning id into v_id;
    insert into public.compliance_policy_versions(policy_id, version_no) values (v_id, 1) returning id into v_ver;
    insert into public.compliance_policy_events(policy_id, version_id, action, note, by_name) values (v_id, v_ver, 'seeded', 'Listed on the website', 'Skyline');
    n := n + 1;
  end if;
  return n;
end $$;
revoke all on function skyline_private.compliance_policy_seed() from public, anon, authenticated;
select skyline_private.compliance_policy_seed();
