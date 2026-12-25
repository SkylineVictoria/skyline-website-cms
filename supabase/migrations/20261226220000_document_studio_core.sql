-- DOCUMENT-STUDIO stage 1 (owner 2026-12-25: "Universal Document Studio"; "lets start and finish current one is mess so this is only way"):
-- the versioning engine and the component library of Menu › Document Studio. Additive only: no existing table, template, flow or
-- document is changed. Later stages add templates (local variables), generation, workflow connections and the move of existing documents.
--
-- * Every component (logo, image, signature, brand colours, font, header, footer, letterhead, page layout, body, policy, clause,
--   declaration, signature block, form component, email component) has a stable id (studio_items) and versions (studio_versions).
-- * Versions are Major.Minor.Patch.Revision, four integers allocated by the server under a lock with a unique constraint:
--   first draft 0.1.0.1, more check-ins 0.1.0.2 …, first publication 1.0.0.0; after a.b.c.0 a patch release drafts a.b.(c+1).1 …
--   and publishes a.b.(c+1).0, a minor one a.(b+1).0.x, a major one (a+1).0.0.x. Lifecycle state is stored apart from the number.
-- * Every version row is immutable (content and number); only its lifecycle state moves forward. Versions are never deleted.
--   Editing happens in a working copy held by whoever checked the item out; check-in writes a new draft revision.
-- * Publication needs review: submit → approve (publishes a new x.y.z.0 row with the reviewed content, effective now or later) or reject.
-- * A version may link other components by exact version ({item, version}); links are recorded for Where used, only published
--   versions can be linked, and a link that would make a loop is refused. An independent copy records where it came from.
-- * Admins only, within their own organisation (tenant); all writes go through public.studio(action, args).
-- rules-register: DOCUMENT-STUDIO (fixedRules.ts)
-- Down: drop function public.studio(text, jsonb) and the studio_* helper functions; drop tables public.studio_events, public.studio_links,
--       public.studio_versions, public.studio_items; drop the studio_assets_* policies; delete the bucket studio-assets once empty.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the kinds of Document Studio items; no configurable value.
create table if not exists public.studio_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  kind text not null check (kind in ('logo', 'image', 'signature', 'brand_colour', 'font', 'header', 'footer', 'letterhead', 'page_layout',
    'body', 'policy', 'clause', 'declaration', 'signature_block', 'form_component', 'email_component',
    'document_template', 'form_template', 'email_template')),
  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a name is 2 to 120 characters; no configurable value.
  name text not null check (char_length(btrim(name)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  status text not null default 'active' check (status in ('active', 'retired')),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  copied_from_version uuid,
  -- the open release (after the last publication): which part of the number it raises
  release_class text check (release_class in ('major', 'minor', 'patch')),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  -- check-out: who holds the working copy, since when, from which version
  checked_out_by uuid,
  checked_out_at timestamptz,
  working_from uuid,
  working_content jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check ((checked_out_by is null) = (working_content is null))
);
create index if not exists studio_items_kind on public.studio_items (tenant_id, kind, status);
comment on table public.studio_items is 'DOCUMENT-STUDIO: a Document Studio component or template (stable id); its content lives only in studio_versions.';

create table if not exists public.studio_versions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.studio_items(id),
  tenant_id uuid,
  major integer not null check (major >= 0),
  minor integer not null check (minor >= 0),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  patch integer not null check (patch >= 0),
  revision integer not null check (revision >= 0),
  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): lifecycle of a version, stored apart from its number; no configurable value.
  state text not null check (state in ('draft', 'in_review', 'approved', 'rejected', 'published')),
  content jsonb not null,
  change_note text not null default '' check (char_length(change_note) <= 2000),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  release_class text check (release_class in ('initial', 'major', 'minor', 'patch')),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  based_on uuid references public.studio_versions(id),
  effective_from timestamptz,
  review_note text not null default '' check (char_length(review_note) <= 2000),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default clock_timestamp(),
  unique (item_id, major, minor, patch, revision),
  -- a published version is x.y.z.0 and has an effective date; a draft revision is x.y.z.n with n >= 1
  check ((state = 'published') = (revision = 0)),
  check (state <> 'published' or effective_from is not null)
);
create index if not exists studio_versions_item on public.studio_versions (item_id, major desc, minor desc, patch desc, revision desc);
comment on table public.studio_versions is 'DOCUMENT-STUDIO: immutable versions (Major.Minor.Patch.Revision) of a Document Studio item; never updated in content, never deleted.';  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.

create table if not exists public.studio_links (
  parent_version_id uuid not null references public.studio_versions(id),
  role text not null check (char_length(role) between 1 and 60),
  position integer not null default 0,  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  child_item_id uuid not null references public.studio_items(id),
  child_version_id uuid not null references public.studio_versions(id),
  primary key (parent_version_id, role, position)
);
create index if not exists studio_links_child on public.studio_links (child_item_id);
comment on table public.studio_links is 'DOCUMENT-STUDIO: which exact component version a version links (Where used); written by the server only.';

create table if not exists public.studio_events (
  id bigserial primary key,
  tenant_id uuid,
  item_id uuid not null references public.studio_items(id),
  version_id uuid references public.studio_versions(id),
  action text not null,
  note text not null default '',
  detail jsonb not null default '{}'::jsonb,  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  actor uuid default auth.uid(),
  at timestamptz not null default clock_timestamp()
);
create index if not exists studio_events_item on public.studio_events (item_id, at desc);
comment on table public.studio_events is 'DOCUMENT-STUDIO: audit history of Document Studio items (append only).';

alter table public.studio_items enable row level security;
alter table public.studio_versions enable row level security;
alter table public.studio_links enable row level security;
alter table public.studio_events enable row level security;
revoke all on table public.studio_items, public.studio_versions, public.studio_links, public.studio_events from public, anon, authenticated;
grant select on table public.studio_items, public.studio_versions, public.studio_links, public.studio_events to authenticated;
grant all on table public.studio_items, public.studio_versions, public.studio_links, public.studio_events to service_role;
grant usage, select on sequence public.studio_events_id_seq to service_role;

-- rule-policy: security document-studio 2026-12-25 owner (DOCUMENT-STUDIO): only Admins read Document Studio, within their own organisation; no configurable value.
drop policy if exists studio_items_read on public.studio_items;
create policy studio_items_read on public.studio_items for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists studio_versions_read on public.studio_versions;
create policy studio_versions_read on public.studio_versions for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists studio_links_read on public.studio_links;
create policy studio_links_read on public.studio_links for select to authenticated
  using (public.cms_is_admin() and exists (select 1 from public.studio_versions v where v.id = parent_version_id and public.tenant_scope(v.tenant_id)));
drop policy if exists studio_events_read on public.studio_events;
create policy studio_events_read on public.studio_events for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));

-- Versions: content, number, item and authorship never change; the state only moves forward; nothing is deleted.
-- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): versions are immutable and kept for ever; no configurable value.
create or replace function public.studio_version_guard() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'Document Studio versions are kept for ever.' using errcode = '23514'; end if;
  if new.content is distinct from old.content or new.item_id is distinct from old.item_id or new.major <> old.major or new.minor <> old.minor
     or new.patch <> old.patch or new.revision <> old.revision or new.created_by is distinct from old.created_by or new.created_at <> old.created_at
     or new.change_note <> old.change_note or new.based_on is distinct from old.based_on or new.tenant_id is distinct from old.tenant_id then
    raise exception 'A Document Studio version cannot be changed; check out and check in a new one.' using errcode = '23514';
  end if;
  if new.state is distinct from old.state and not (
       (old.state = 'draft' and new.state = 'in_review') or (old.state = 'in_review' and new.state in ('approved', 'rejected'))) then  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    raise exception 'A version cannot go from % to %.', old.state, new.state using errcode = '23514';
  end if;
  if old.state = 'published' and new.effective_from is distinct from old.effective_from then
    raise exception 'A published version keeps its effective date.' using errcode = '23514';
  end if;
  return new;
end $fn$;
drop trigger if exists studio_version_guard on public.studio_versions;
create trigger studio_version_guard before update or delete on public.studio_versions for each row execute function public.studio_version_guard();

create or replace function public.studio_append_only() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  raise exception 'This Document Studio record is kept as it is.' using errcode = '23514';
end $fn$;
drop trigger if exists studio_links_fixed on public.studio_links;
create trigger studio_links_fixed before update or delete on public.studio_links for each row execute function public.studio_append_only();
drop trigger if exists studio_events_fixed on public.studio_events;
create trigger studio_events_fixed before update or delete on public.studio_events for each row execute function public.studio_append_only();
create or replace function public.studio_item_kept() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'A Document Studio item is retired, never deleted.' using errcode = '23514'; end if;
  if new.kind <> old.kind or new.tenant_id is distinct from old.tenant_id or new.created_at <> old.created_at or new.copied_from_version is distinct from old.copied_from_version then
    raise exception 'The kind and origin of a Document Studio item never change.' using errcode = '23514';
  end if;
  return new;
end $fn$;
drop trigger if exists studio_item_kept on public.studio_items;
create trigger studio_item_kept before update or delete on public.studio_items for each row execute function public.studio_item_kept();

-- An item never exists without a version (checked when the transaction commits).
-- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): every item is versioned from creation; no configurable value.
create or replace function public.studio_item_has_version() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  if not exists (select 1 from public.studio_versions v where v.item_id = new.id) then
    raise exception 'A Document Studio item is made with its first version.' using errcode = '23514';
  end if;
  return null;
end $fn$;
drop trigger if exists studio_item_has_version on public.studio_items;
create constraint trigger studio_item_has_version after insert on public.studio_items deferrable initially deferred
  for each row execute function public.studio_item_has_version();

-- The components a content links: letterhead slots and a generic "parts" list, each {item, version}.
create or replace function public.studio_refs(p_kind text, p_content jsonb)
returns table (role text, pos integer, item uuid, version uuid)
language sql immutable set search_path = '' as $fn$
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'header', 'footer', 'colours', 'font', 'layout']) as s(role)
   where p_kind = 'letterhead' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select coalesce(p.value ->> 'role', 'part'), (p.ordinality - 1)::integer, (p.value ->> 'item')::uuid, (p.value ->> 'version')::uuid
    from jsonb_array_elements(case when jsonb_typeof(p_content -> 'parts') = 'array' then p_content -> 'parts' else '[]'::jsonb end) with ordinality p(value, ordinality);
$fn$;

-- What each kind's content must hold. Refused content says what is wrong (23514).
-- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the content each component kind must hold; no configurable value.
create or replace function public.studio_content_check(p_kind text, p_content jsonb, p_tenant uuid) returns void
language plpgsql stable security definer set search_path = '' as $fn$
declare r record; v_child record; v_html text; v_kind text;
begin
  if jsonb_typeof(p_content) is distinct from 'object' then raise exception 'The content is missing.' using errcode = '23514'; end if;
  if p_kind in ('header', 'footer', 'body', 'policy', 'clause', 'declaration', 'signature_block', 'form_component', 'email_component') then  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    v_html := p_content ->> 'html';
    if coalesce(btrim(regexp_replace(coalesce(v_html, ''), '<[^>]*>', '', 'g')), '') = '' and coalesce(v_html, '') !~* '<img' then
      raise exception 'Write the content first.' using errcode = '23514';
    end if;
    if char_length(v_html) > 500000 then raise exception 'The content is too long.' using errcode = '23514'; end if;
  elsif p_kind in ('logo', 'image', 'signature') then
    if jsonb_typeof(p_content -> 'file') is distinct from 'object' then raise exception 'Upload the picture first.' using errcode = '23514'; end if;
    -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a picture is PNG, JPG or WebP up to 5 MB; no configurable value.
    if coalesce(p_content #>> '{file,mime}', '') not in ('image/png', 'image/jpeg', 'image/webp') then raise exception 'A picture is PNG, JPG or WebP.' using errcode = '23514'; end if;
    if coalesce((p_content #>> '{file,size}')::bigint, 0) not between 1 and 5242880 then raise exception 'A picture is at most 5 MB.' using errcode = '23514'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'studio-assets' and o.name = p_content #>> '{file,path}') then
      raise exception 'The uploaded picture was not found. Please upload it again.' using errcode = '23514';
    end if;
  elsif p_kind = 'brand_colour' then
    if jsonb_typeof(p_content -> 'colours') is distinct from 'array' or jsonb_array_length(p_content -> 'colours') not between 1 and 20 then
      raise exception 'Add 1 to 20 colours.' using errcode = '23514';
    end if;
    if exists (select 1 from jsonb_array_elements(p_content -> 'colours') c where coalesce(c ->> 'hex', '') !~ '^#[0-9a-fA-F]{6}$' or char_length(btrim(coalesce(c ->> 'name', ''))) not between 1 and 40) then
      raise exception 'Each colour has a name and a value like #1A2B3C.' using errcode = '23514';
    end if;
  elsif p_kind = 'font' then
    if char_length(btrim(coalesce(p_content ->> 'family', ''))) not between 1 and 80 then raise exception 'Give the font name.' using errcode = '23514'; end if;
  elsif p_kind in ('page_layout', 'letterhead') then
    -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): page size A4, Letter or Legal, portrait or landscape, margins 0 to 100 mm; no configurable value.
    if coalesce(p_content #>> '{page,size}', '') not in ('A4', 'Letter', 'Legal') then raise exception 'Pick the page size.' using errcode = '23514'; end if;
    if coalesce(p_content #>> '{page,orientation}', '') not in ('portrait', 'landscape') then raise exception 'Pick the orientation.' using errcode = '23514'; end if;
    if exists (select 1 from unnest(array['top', 'right', 'bottom', 'left']) m(side)
               where coalesce(p_content #>> array['page', 'margins', m.side], '') !~ '^\d{1,3}(\.\d+)?$' or (p_content #>> array['page', 'margins', m.side])::numeric > 100) then
      raise exception 'Margins are 0 to 100 mm.' using errcode = '23514';
    end if;
    if p_kind = 'letterhead' and (jsonb_typeof(p_content -> 'header') is distinct from 'object' and jsonb_typeof(p_content -> 'footer') is distinct from 'object' and jsonb_typeof(p_content -> 'logo') is distinct from 'object') then
      raise exception 'A letterhead needs at least a logo, a header or a footer.' using errcode = '23514';
    end if;
  else
    raise exception 'Document, form and email templates come in the next stage of Document Studio.' using errcode = '23514';  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  end if;
  -- Linked components: an existing, published version of the right kind, in the same organisation.
  for r in select * from public.studio_refs(p_kind, p_content) loop
    if r.item is null or r.version is null then raise exception 'A linked component is missing its version.' using errcode = '23514'; end if;
    select i.kind, i.tenant_id, v.state, v.item_id into v_child from public.studio_versions v join public.studio_items i on i.id = v.item_id where v.id = r.version;
    if not found or v_child.item_id <> r.item or v_child.tenant_id is distinct from p_tenant then raise exception 'A linked component was not found.' using errcode = '23514'; end if;
    if v_child.state <> 'published' then raise exception 'Only a published version can be linked.' using errcode = '23514'; end if;
    v_kind := case r.role when 'logo' then 'logo' when 'header' then 'header' when 'footer' then 'footer' when 'colours' then 'brand_colour' when 'font' then 'font' when 'layout' then 'page_layout' else null end;
    if p_kind = 'letterhead' and v_kind is not null and v_child.kind <> v_kind then raise exception 'The % of a letterhead must be a % component.', r.role, replace(v_kind, '_', ' ') using errcode = '23514'; end if;
  end loop;
end $fn$;
revoke all on function public.studio_content_check(text, jsonb, uuid) from public, anon, authenticated;

-- Links of a new version are recorded; a link that would make a loop is refused.
create or replace function public.studio_version_links() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare v_kind text; r record;
begin
  select kind into v_kind from public.studio_items where id = new.item_id;
  for r in select * from public.studio_refs(v_kind, new.content) loop
    if r.item = new.item_id or exists (
      with recursive down(item) as (
        select r.item
        union
        select l.child_item_id from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join down d on d.item = pv.item_id)
      select 1 from down where item = new.item_id) then
      raise exception 'A component cannot link one that already uses it.' using errcode = '23514';
    end if;
    insert into public.studio_links (parent_version_id, role, position, child_item_id, child_version_id) values (new.id, r.role, r.pos, r.item, r.version);
  end loop;
  return null;
end $fn$;
drop trigger if exists studio_version_links on public.studio_versions;
create trigger studio_version_links after insert on public.studio_versions for each row execute function public.studio_version_links();

-- The next number: drafts of the open release count up their revision; a publication is x.y.z.0.
-- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): four-part version numbers are allocated by the server; no configurable value.
create or replace function public.studio_next_number(p_item uuid, p_class text, p_publish boolean, out o_major integer, out o_minor integer, out o_patch integer, out o_revision integer)
language plpgsql security definer set search_path = '' as $fn$
declare b record;
begin
  perform pg_advisory_xact_lock(hashtextextended('studio:' || p_item::text, 0));
  select v.major, v.minor, v.patch into b from public.studio_versions v where v.item_id = p_item and v.state = 'published'  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
   order by v.major desc, v.minor desc, v.patch desc limit 1;
  if not found then
    if p_publish then o_major := 1; o_minor := 0; o_patch := 0; else o_major := 0; o_minor := 1; o_patch := 0; end if;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  elsif p_class = 'major' then o_major := b.major + 1; o_minor := 0; o_patch := 0;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  elsif p_class = 'patch' then o_major := b.major; o_minor := b.minor; o_patch := b.patch + 1;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  else o_major := b.major; o_minor := b.minor + 1; o_patch := 0;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  end if;
  if p_publish then o_revision := 0;
  else
    select coalesce(max(v.revision), 0) + 1 into o_revision from public.studio_versions v
     where v.item_id = p_item and v.major = o_major and v.minor = o_minor and v.patch = o_patch;
  end if;
end $fn$;
revoke all on function public.studio_next_number(uuid, text, boolean) from public, anon, authenticated;

-- The one way to change Document Studio. Admins only, within their organisation.
-- rule-policy: security document-studio 2026-12-25 owner (DOCUMENT-STUDIO): only Admins change Document Studio, through the server; no configurable value.
create or replace function public.studio(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid();
  t uuid := public.tenant_current();
  it public.studio_items;
  v public.studio_versions;
  src public.studio_versions;
  n record;
  v_id uuid;
  v_content jsonb;
  v_class text;
  v_note text := left(btrim(coalesce(p_args ->> 'note', '')), 2000);
  v_when timestamptz;
  v_users jsonb;
begin
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;

  if p_action = 'upload_prefix' then
    return jsonb_build_object('prefix', coalesce(t::text, 'default'));  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  end if;

  if p_action in ('create', 'copy') then
    if p_action = 'copy' then
      select * into src from public.studio_versions where id = (p_args ->> 'version')::uuid;
      if not found or not public.tenant_scope(src.tenant_id) then raise exception 'The version to copy was not found.' using errcode = 'P0002'; end if;
      v_content := src.content;
      select * into it from public.studio_items where id = src.item_id;
      insert into public.studio_items (kind, name, description, copied_from_version, tenant_id)
      values (it.kind, coalesce(nullif(btrim(p_args ->> 'name'), ''), it.name || ' (copy)'), coalesce(p_args ->> 'description', it.description), src.id, t)
      returning * into it;
    else
      v_content := p_args -> 'content';
      insert into public.studio_items (kind, name, description, tenant_id)
      values (p_args ->> 'kind', btrim(coalesce(p_args ->> 'name', '')), coalesce(p_args ->> 'description', ''), t) returning * into it;
    end if;
    perform public.studio_content_check(it.kind, v_content, it.tenant_id);
    select * into n from public.studio_next_number(it.id, 'initial', false);
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on)
    values (it.id, it.tenant_id, n.o_major, n.o_minor, n.o_patch, n.o_revision, 'draft', v_content,
            case when p_action = 'copy' then 'Copied from ' || (select i2.name from public.studio_items i2 where i2.id = src.item_id) else coalesce(nullif(v_note, ''), 'First draft') end,
            'initial', src.id) returning * into v;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note) values (it.tenant_id, it.id, v.id, p_action, v.change_note);
    return jsonb_build_object('item', it.id, 'version', v.id);
  end if;

  if p_action = 'where_used' then
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid;
    if not found or not public.tenant_scope(it.tenant_id) then raise exception 'This item was not found.' using errcode = 'P0002'; end if;
    return coalesce((
      with recursive up(item_id, version_id, child_version_id, depth) as (
        select pv.item_id, pv.id, l.child_version_id, 1 from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id where l.child_item_id = it.id
        union
        select pv.item_id, pv.id, l.child_version_id, u.depth + 1 from up u join public.studio_links l on l.child_item_id = u.item_id join public.studio_versions pv on pv.id = l.parent_version_id where u.depth < 10)
      select jsonb_agg(jsonb_build_object('item', u.item_id, 'name', i.name, 'kind', i.kind, 'version', u.version_id,
               'number', format('%s.%s.%s.%s', pv.major, pv.minor, pv.patch, pv.revision), 'state', pv.state, 'depth', u.depth,
               'uses', format('%s.%s.%s.%s', cv.major, cv.minor, cv.patch, cv.revision)) order by u.depth, i.name, pv.major desc, pv.minor desc, pv.patch desc, pv.revision desc)
        from (select distinct item_id, version_id, child_version_id, min(depth) over (partition by version_id) as depth from up) u
        join public.studio_items i on i.id = u.item_id join public.studio_versions pv on pv.id = u.version_id join public.studio_versions cv on cv.id = u.child_version_id), '[]'::jsonb);
  end if;

  if p_action = 'people' then
    select coalesce(jsonb_object_agg(c.auth_user_id::text, c.name), '{}'::jsonb) into v_users from public.cms_users c where c.auth_user_id is not null;
    return v_users;
  end if;

  -- every other action works on one item (or one version of it)
  if p_args ? 'version' and not (p_args ? 'item') then
    select * into v from public.studio_versions where id = (p_args ->> 'version')::uuid;
    if not found then raise exception 'This version was not found.' using errcode = 'P0002'; end if;
    select * into it from public.studio_items where id = v.item_id for update;
  else
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid for update;
  end if;
  if not found or not public.tenant_scope(it.tenant_id) then raise exception 'This item was not found.' using errcode = 'P0002'; end if;

  if p_action = 'checkout' then
    if it.status <> 'active' then raise exception 'A retired item cannot be edited.' using errcode = '23514'; end if;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    if it.checked_out_by is not null then
      raise exception 'Already checked out by %.', coalesce((select c.name from public.cms_users c where c.auth_user_id = it.checked_out_by limit 1), 'someone else') using errcode = '55P03';  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    end if;
    if exists (select 1 from public.studio_versions x where x.item_id = it.id and x.state = 'in_review') then
      raise exception 'A version is waiting for review: approve or reject it first.' using errcode = '23514';  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    end if;
    if p_args ? 'from' then
      select * into src from public.studio_versions where id = (p_args ->> 'from')::uuid and item_id = it.id;
      if not found then raise exception 'The version to start from was not found.' using errcode = 'P0002'; end if;
    else
      select * into src from public.studio_versions where item_id = it.id order by created_at desc, major desc, minor desc, patch desc, revision desc limit 1;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    end if;
    -- a new release after the last publication raises the part asked for (minor unless said)
    v_class := it.release_class;
    -- an open release = a draft (or rejected) revision numbered above the last publication
    if exists (select 1 from public.studio_versions x where x.item_id = it.id and x.state = 'published')
       and not exists (select 1 from public.studio_versions x where x.item_id = it.id and x.state in ('draft', 'rejected')
                         and (x.major, x.minor, x.patch) > (select y.major, y.minor, y.patch from public.studio_versions y where y.item_id = it.id and y.state = 'published'  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
                                                              order by y.major desc, y.minor desc, y.patch desc limit 1)) then
      v_class := coalesce(nullif(p_args ->> 'class', ''), 'minor');  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    elsif p_args ->> 'class' in ('major', 'minor', 'patch') then v_class := p_args ->> 'class';  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    end if;
    if v_class is not null and v_class not in ('major', 'minor', 'patch') then raise exception 'Pick major, minor or patch.' using errcode = '23514'; end if;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    update public.studio_items set checked_out_by = me, checked_out_at = now(), working_from = src.id, working_content = src.content, release_class = v_class where id = it.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, src.id, case when p_args ? 'from' then 'restore_started' else 'checkout' end, v_note, jsonb_build_object('class', v_class));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'save' then
    if it.checked_out_by is distinct from me then raise exception 'Check the item out before editing it.' using errcode = '55P03'; end if;
    if jsonb_typeof(p_args -> 'content') is distinct from 'object' then raise exception 'The content is missing.' using errcode = '23514'; end if;
    update public.studio_items set working_content = p_args -> 'content', name = coalesce(nullif(btrim(p_args ->> 'name'), ''), name),
      description = coalesce(p_args ->> 'description', description) where id = it.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'checkin' then
    if it.checked_out_by is distinct from me then raise exception 'Only the person who checked it out can check it in.' using errcode = '55P03'; end if;
    -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a check-in says what changed; no configurable value.
    if char_length(v_note) < 3 then raise exception 'Say what changed (at least 3 characters).' using errcode = '23514'; end if;
    v_content := coalesce(p_args -> 'content', it.working_content);
    perform public.studio_content_check(it.kind, v_content, it.tenant_id);
    v_class := coalesce(it.release_class, 'initial');
    select * into n from public.studio_next_number(it.id, v_class, false);
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on)
    values (it.id, it.tenant_id, n.o_major, n.o_minor, n.o_patch, n.o_revision, 'draft', v_content, v_note, v_class, it.working_from) returning * into v;
    update public.studio_items set checked_out_by = null, checked_out_at = null, working_from = null, working_content = null where id = it.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note) values (it.tenant_id, it.id, v.id, 'checkin', v_note);
    return jsonb_build_object('version', v.id, 'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision));
  end if;

  if p_action = 'release' then
    if it.checked_out_by is null then return jsonb_build_object('ok', true); end if;
    if it.checked_out_by is distinct from me and char_length(v_note) < 3 then
      raise exception 'Say why you are taking back someone else''s check-out.' using errcode = '23514';
    end if;
    update public.studio_items set checked_out_by = null, checked_out_at = null, working_from = null, working_content = null where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, note, detail) values (it.tenant_id, it.id, 'release', v_note, jsonb_build_object('held_by', it.checked_out_by));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'submit' then
    if it.checked_out_by is not null then raise exception 'Check it in before sending it for review.' using errcode = '23514'; end if;
    select * into v from public.studio_versions where item_id = it.id order by created_at desc, major desc, minor desc, patch desc, revision desc limit 1;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    if v.state <> 'draft' then raise exception 'Check in a new draft first: the latest version is %.', replace(v.state, '_', ' ') using errcode = '23514'; end if;
    update public.studio_versions set state = 'in_review' where id = v.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note) values (it.tenant_id, it.id, v.id, 'submit', v_note);
    return jsonb_build_object('ok', true);
  end if;

  if p_action in ('approve', 'reject') then  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    if v.id is null then select * into v from public.studio_versions where item_id = it.id and state = 'in_review' limit 1; end if;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    if v.id is null or v.state <> 'in_review' then raise exception 'There is no version waiting for review.' using errcode = '23514'; end if;
    if p_action = 'reject' then
      if char_length(v_note) < 3 then raise exception 'Say why it is rejected.' using errcode = '23514'; end if;
      update public.studio_versions set state = 'rejected', review_note = v_note, reviewed_by = me, reviewed_at = now() where id = v.id;
      insert into public.studio_events (tenant_id, item_id, version_id, action, note) values (it.tenant_id, it.id, v.id, 'reject', v_note);
      return jsonb_build_object('ok', true);
    end if;
    -- the reviewer may change the proposed classification before publishing
    v_class := coalesce(nullif(p_args ->> 'class', ''), it.release_class, 'minor');  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    if v_class not in ('major', 'minor', 'patch') then raise exception 'Pick major, minor or patch.' using errcode = '23514'; end if;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a version takes effect now or on a later date, never in the past; no configurable value.
    v_when := greatest(coalesce((p_args ->> 'effective_from')::timestamptz, now()), now());
    perform public.studio_content_check(it.kind, v.content, it.tenant_id);
    update public.studio_versions set state = 'approved', review_note = v_note, reviewed_by = me, reviewed_at = now() where id = v.id;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    select * into n from public.studio_next_number(it.id, v_class, true);
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by)
    values (it.id, it.tenant_id, n.o_major, n.o_minor, n.o_patch, 0, 'published', v.content, v.change_note,
            case when exists (select 1 from public.studio_versions x where x.item_id = it.id and x.state = 'published') then v_class else 'initial' end,
            v.id, v_when, v_note, me, now(), v.created_by) returning * into src;
    update public.studio_items set release_class = null where id = it.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, src.id, 'publish', v_note,
      jsonb_build_object('from', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision), 'effective_from', v_when));
    return jsonb_build_object('version', src.id, 'number', format('%s.%s.%s.%s', src.major, src.minor, src.patch, src.revision));
  end if;

  if p_action = 'rename' then
    update public.studio_items set name = btrim(coalesce(p_args ->> 'name', '')), description = coalesce(p_args ->> 'description', description) where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, note, detail) values (it.tenant_id, it.id, 'rename', '', jsonb_build_object('from', it.name, 'to', p_args ->> 'name'));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'retire' then
    -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): an item still linked by an active item's latest published version cannot be retired; no configurable value.
    if exists (select 1 from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
               where l.child_item_id = it.id and pi.status = 'active' and pv.state = 'published'
                 and not exists (select 1 from public.studio_versions nv where nv.item_id = pv.item_id and nv.state = 'published'
                                   and (nv.major, nv.minor, nv.patch) > (pv.major, pv.minor, pv.patch))) then
      raise exception 'Still used by a published component: see Where used.' using errcode = '23514';
    end if;
    if char_length(v_note) < 3 then raise exception 'Say why it is retired.' using errcode = '23514'; end if;
    update public.studio_items set status = 'retired', checked_out_by = null, checked_out_at = null, working_from = null, working_content = null where id = it.id;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'retire', v_note);
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'reactivate' then
    update public.studio_items set status = 'active' where id = it.id;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
    insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'reactivate', v_note);
    return jsonb_build_object('ok', true);
  end if;

  raise exception 'Unknown Document Studio action %.', p_action using errcode = '22023';
end $fn$;
revoke all on function public.studio(text, jsonb) from public, anon;
grant execute on function public.studio(text, jsonb) to authenticated;

-- Pictures (logos, images, signatures): private bucket, Admins only, under their organisation's folder; files are never replaced.
-- rule-policy: security document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio pictures are read and added by Admins only, in their organisation's folder, and never replaced or deleted; no configurable value.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-assets', 'studio-assets', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
drop policy if exists studio_assets_read on storage.objects;
create policy studio_assets_read on storage.objects for select to authenticated using (bucket_id = 'studio-assets' and public.cms_is_admin()  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  and (storage.foldername(objects.name))[1] = coalesce(public.tenant_current()::text, 'default'));  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
drop policy if exists studio_assets_add on storage.objects;
create policy studio_assets_add on storage.objects for insert to authenticated with check (bucket_id = 'studio-assets' and public.cms_is_admin()  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.
  and (storage.foldername(objects.name))[1] = coalesce(public.tenant_current()::text, 'default'));  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio engine (versioning, links, access), see fixedRules DOCUMENT-STUDIO; no configurable value.

select public.admin_view_attach('public.studio_items');

commit;
