-- STUDIO-RELATIONS (owner 2026-12-26: "Complete Relationship-Driven Document Studio"): the relationship engine of Document Studio.
--   * Brand kits and language profiles (two new kinds of component).
--   * How a link follows its component: inherit the default, follow the selected item, or pin one version (kept on every link).
--   * The Default Registry: the default component of each kind for the organisation, a department or a document type (most specific wins).
--   * Change sets: when a component gets a new version, or a default changes, every document that follows it gets a new version too,
--     all approved together or not at all. Pinned links are left alone. Published versions never change; issued documents keep theirs.
-- Additive only. Down: drop function public.studio_rel, public.studio_plan, public.studio_default_item, public.studio_ref_path,
-- public.studio_latest_published; drop tables studio_change_set_items, studio_change_sets, studio_default_log, studio_defaults;
-- restore public.studio_refs / studio_version_links / studio_content_check from 20261226250000.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- ------------------------------------------------------------------ kinds, department and document type
alter table public.studio_items drop constraint if exists studio_items_kind_check;
-- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): the kinds of Document Studio items, now with brand kits and language profiles; no configurable value.
alter table public.studio_items add constraint studio_items_kind_check check (kind in ('logo', 'image', 'signature', 'brand_colour', 'font', 'header', 'footer', 'letterhead', 'page_layout',
  'body', 'policy', 'clause', 'declaration', 'signature_block', 'form_component', 'email_component',
  'document_template', 'form_template', 'email_template', 'brand_kit', 'language_profile'));
-- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): a department or document type name is up to 80 characters; no configurable value.
alter table public.studio_items add column if not exists department text not null default '' check (char_length(department) <= 80);
alter table public.studio_items add column if not exists doc_type text not null default '' check (char_length(doc_type) <= 80);
comment on column public.studio_items.department is 'STUDIO-RELATIONS: the department this item belongs to (picks its department defaults); empty = the whole organisation.';
comment on column public.studio_items.doc_type is 'STUDIO-RELATIONS: the document type (e.g. Letter of Offer) this item is (picks its document-type defaults).';

-- ------------------------------------------------------------------ links: where a link sits in the content, and how it follows
create or replace function public.studio_ref_path(p_kind text, p_role text, p_pos integer) returns text[]
language sql immutable set search_path = '' as $fn$
  select case
    when p_pos >= 1000 then array['parts', (p_pos - 1000)::text]
    when p_kind in ('letterhead', 'brand_kit') then array[p_role]
    when p_role = 'letterhead' then array['letterhead']
    when p_role like 'override\_%' then array['overrides', substr(p_role, 10)]
    else array['blocks', p_pos::text, 'part'] end;
$fn$;

create or replace function public.studio_refs(p_kind text, p_content jsonb)
returns table (role text, pos integer, item uuid, version uuid)
language sql immutable set search_path = '' as $fn$
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'header', 'footer', 'colours', 'font', 'layout']) as s(role)
   where p_kind = 'letterhead' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'colours', 'font', 'header', 'footer', 'letterhead', 'language']) as s(role)
   where p_kind = 'brand_kit' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select 'letterhead', 0, (p_content #>> '{letterhead,item}')::uuid, (p_content #>> '{letterhead,version}')::uuid
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'letterhead') = 'object'
  union all
  select 'override_' || s.role, 0, (p_content #>> array['overrides', s.role, 'item'])::uuid, (p_content #>> array['overrides', s.role, 'version'])::uuid
    from unnest(array['logo', 'header', 'footer', 'header_later']) as s(role)
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content #> array['overrides', s.role]) = 'object'
     and (p_content #> array['overrides', s.role]) ? 'item'
  union all
  select coalesce(b.value ->> 'role', 'part'), (b.ordinality - 1)::integer, (b.value #>> '{part,item}')::uuid, (b.value #>> '{part,version}')::uuid
    from jsonb_array_elements(case when p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'blocks') = 'array' then p_content -> 'blocks' else '[]'::jsonb end) with ordinality b(value, ordinality)
   where b.value ->> 'type' = 'part'
  union all
  select coalesce(p.value ->> 'role', 'part'), 1000 + (p.ordinality - 1)::integer, (p.value ->> 'item')::uuid, (p.value ->> 'version')::uuid
    from jsonb_array_elements(case when jsonb_typeof(p_content -> 'parts') = 'array' then p_content -> 'parts' else '[]'::jsonb end) with ordinality p(value, ordinality);
$fn$;

-- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): a link inherits the default, follows its item, or pins one version; a link saved before this follows its item; no configurable value.
alter table public.studio_links add column if not exists mode text not null default 'follow' check (mode in ('inherit', 'follow', 'pin'));
comment on column public.studio_links.mode is 'STUDIO-RELATIONS: inherit = follows the default of its kind; follow = follows new versions of the linked item; pin = stays on this version.';

create or replace function public.studio_version_links() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare v_kind text; r record; v_mode text;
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
    v_mode := coalesce(new.content #>> (public.studio_ref_path(v_kind, r.role, r.pos) || 'mode'::text), 'follow');
    if v_mode not in ('inherit', 'follow', 'pin') then raise exception 'A link inherits the default, follows its item or pins a version.' using errcode = '23514'; end if;
    insert into public.studio_links (parent_version_id, role, position, child_item_id, child_version_id, mode) values (new.id, r.role, r.pos, r.item, r.version, v_mode);
  end loop;
  return null;
end $fn$;

-- The content check learns the two new kinds (everything else as before).
do $do$
declare d text; old text := $q$elsif p_kind = 'font' then$q$;
begin
  d := pg_get_functiondef('public.studio_content_check(text, jsonb, uuid)'::regprocedure);
  if position('brand_kit' in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_content_check did not have the expected text'; end if;
    d := replace(d, old, $q$elsif p_kind = 'brand_kit' then
    -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): a brand kit groups published parts, each of its own kind; no configurable value.
    if not exists (select 1 from public.studio_refs(p_kind, p_content)) then raise exception 'A brand kit needs at least a logo, colours or a font.' using errcode = '23514'; end if;
    if exists (select 1 from public.studio_refs(p_kind, p_content) x join public.studio_items xi on xi.id = x.item
               where xi.kind <> case x.role when 'colours' then 'brand_colour' when 'language' then 'language_profile' else x.role end) then
      raise exception 'Each part of a brand kit must be of its own kind (a logo in Logo, a header in Header, and so on).' using errcode = '23514';
    end if;
  elsif p_kind = 'language_profile' then
    -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): what a language profile holds (language, tone, date and money formats, preferred words); no configurable value.
    if coalesce(p_content ->> 'language', '') !~ '^[a-z]{2}(-[A-Z]{2})?$' then raise exception 'Pick the language, e.g. en-AU.' using errcode = '23514'; end if;
    if char_length(coalesce(p_content ->> 'tone', '')) not between 3 and 300 then raise exception 'Describe the writing tone (3 to 300 characters).' using errcode = '23514'; end if;
    if coalesce(p_content ->> 'date_format', '') not in ('d MMMM yyyy', 'dd/MM/yyyy', 'MMMM d, yyyy', 'yyyy-MM-dd') then raise exception 'Pick the date format.' using errcode = '23514'; end if;
    if coalesce(p_content ->> 'currency', '') !~ '^[A-Z]{3}$' then raise exception 'Pick the currency, e.g. AUD.' using errcode = '23514'; end if;
    if jsonb_typeof(coalesce(p_content -> 'terms', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_content -> 'terms', '[]'::jsonb)) > 100
       or exists (select 1 from jsonb_array_elements(coalesce(p_content -> 'terms', '[]'::jsonb)) t where char_length(btrim(coalesce(t ->> 'use', ''))) not between 1 and 80 or char_length(coalesce(t ->> 'avoid', '')) > 80) then
      raise exception 'Preferred words: up to 100, each with the word to use (and the one to avoid).' using errcode = '23514';
    end if;
  elsif p_kind = 'font' then$q$);
    execute d;
  end if;
end $do$;

-- The version in use of an item: its highest published version.
create or replace function public.studio_latest_published(p_item uuid) returns uuid
language sql stable security definer set search_path = '' as $fn$
  select v.id from public.studio_versions v where v.item_id = p_item and v.state = 'published' order by v.major desc, v.minor desc, v.patch desc limit 1;
$fn$;
revoke all on function public.studio_latest_published(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ the Default Registry
create table if not exists public.studio_defaults (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): defaults are set for the organisation, a department or a document type; no configurable value.
  level text not null check (level in ('organisation', 'department', 'document_type')),
  scope text not null default '' check (char_length(scope) <= 80),
  slot text not null,
  item_id uuid not null references public.studio_items(id),
  set_by uuid default auth.uid(),
  set_at timestamptz not null default clock_timestamp(),
  check ((level = 'organisation') = (scope = ''))
);
create unique index if not exists studio_defaults_one on public.studio_defaults (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), level, scope, slot);
comment on table public.studio_defaults is 'STUDIO-RELATIONS: the default component of each kind per organisation / department / document type (written by public.studio_rel only).';
create table if not exists public.studio_default_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  level text not null, scope text not null default '', slot text not null,
  item_id uuid references public.studio_items(id),
  change_set uuid,
  actor uuid default auth.uid(),
  at timestamptz not null default clock_timestamp()
);
comment on table public.studio_default_log is 'STUDIO-RELATIONS: every change of a default, kept for ever (append only).';
drop trigger if exists studio_default_log_fixed on public.studio_default_log;
create trigger studio_default_log_fixed before update or delete on public.studio_default_log for each row execute function public.studio_append_only();

-- The default of a kind for an item: its document type first, then its department, then the organisation.
-- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): the most specific default wins (document type, then department, then organisation); no configurable value.
create or replace function public.studio_default_item(p_slot text, p_department text, p_doc_type text, p_tenant uuid) returns uuid
language sql stable security definer set search_path = '' as $fn$
  select d.item_id from public.studio_defaults d join public.studio_items i on i.id = d.item_id and i.status = 'active'
   where d.tenant_id is not distinct from p_tenant and d.slot = p_slot
     and ((d.level = 'document_type' and d.scope = p_doc_type and p_doc_type <> '') or (d.level = 'department' and d.scope = p_department and p_department <> '') or d.level = 'organisation')
   order by case d.level when 'document_type' then 1 when 'department' then 2 else 3 end limit 1;
$fn$;
revoke all on function public.studio_default_item(text, text, text, uuid) from public, anon, authenticated;

-- A retired component is no longer a default.
create or replace function public.studio_default_retired() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  if new.status = 'retired' and old.status <> 'retired' then
    insert into public.studio_default_log (tenant_id, level, scope, slot, item_id) select d.tenant_id, d.level, d.scope, d.slot, null from public.studio_defaults d where d.item_id = new.id;
    delete from public.studio_defaults where item_id = new.id;
  end if;
  return new;
end $fn$;
drop trigger if exists studio_default_retired on public.studio_items;
create trigger studio_default_retired after update of status on public.studio_items for each row execute function public.studio_default_retired();

-- ------------------------------------------------------------------ change sets
create table if not exists public.studio_change_sets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  -- what started it: a new version of a component, or a change of a default
  root_item uuid not null references public.studio_items(id),
  root_version uuid references public.studio_versions(id),
  new_default jsonb,
  state text not null default 'open' check (state in ('open', 'published', 'cancelled')),
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default clock_timestamp(),
  closed_by uuid, closed_at timestamptz
);
create table if not exists public.studio_change_set_items (
  set_id uuid not null references public.studio_change_sets(id),
  item_id uuid not null references public.studio_items(id),
  from_version uuid not null references public.studio_versions(id),
  to_version uuid references public.studio_versions(id),
  depth integer not null,
  primary key (set_id, item_id)
);
comment on table public.studio_change_sets is 'STUDIO-RELATIONS: one change (a new component version or a new default) with every document that follows it; approved together or not at all.';

revoke all on table public.studio_defaults, public.studio_default_log, public.studio_change_sets, public.studio_change_set_items from public, anon, authenticated;
grant select on table public.studio_defaults, public.studio_default_log, public.studio_change_sets, public.studio_change_set_items to authenticated;
grant all on table public.studio_defaults, public.studio_default_log, public.studio_change_sets, public.studio_change_set_items to service_role;
alter table public.studio_defaults enable row level security;
alter table public.studio_default_log enable row level security;
alter table public.studio_change_sets enable row level security;
alter table public.studio_change_set_items enable row level security;
drop policy if exists studio_defaults_read on public.studio_defaults;
create policy studio_defaults_read on public.studio_defaults for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists studio_default_log_read on public.studio_default_log;
create policy studio_default_log_read on public.studio_default_log for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists studio_change_sets_read on public.studio_change_sets;
create policy studio_change_sets_read on public.studio_change_sets for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists studio_change_set_items_read on public.studio_change_set_items;
create policy studio_change_set_items_read on public.studio_change_set_items for select to authenticated
  using (exists (select 1 from public.studio_change_sets s where s.id = set_id and public.cms_is_admin() and public.tenant_scope(s.tenant_id)));

-- Switch view: writes to these tables are logged like every other table.
select public.admin_view_attach('public.studio_defaults');
select public.admin_view_attach('public.studio_default_log');
select public.admin_view_attach('public.studio_change_sets');
select public.admin_view_attach('public.studio_change_set_items');

do $$
begin
  -- rule-policy: business studio-relations 2026-12-26 owner (STUDIO-RELATIONS): whether connected documents may be updated and approved together.
  perform public.business_rule_add_setting('studio.change_set_batch_approval', 'Approve connected documents together', 'Documents & Signatures', 'documents/studio', 'studio', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, an Admin can approve one change (a new logo, policy or default) together with every document that follows it: all get a new version at once, or none do. When off, each document is updated and approved by itself.');
end $$;

-- The plan of a change: every active item whose version in use follows the changed component (or the changed default), and everything
-- that follows those, deepest last. Pinned links are not followed. p_default = {level, scope, slot, item} for a change of default.
create or replace function public.studio_plan(p_root uuid, p_default jsonb, p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  frontier uuid[]; nxt uuid[]; depths jsonb := '{}'::jsonb; d integer := 0; k text; out jsonb := '[]'::jsonb; pinned jsonb;
  it public.studio_items; cur public.studio_versions; b record; blocked text; v_slot text := p_default ->> 'slot';
begin
  if p_default is null then
    select coalesce(array_agg(distinct pv.item_id), '{}') into frontier
      from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
     where l.child_item_id = p_root and l.mode <> 'pin' and pi.status = 'active' and pi.tenant_id is not distinct from p_tenant
       and pv.id = public.studio_latest_published(pv.item_id) and l.child_version_id is distinct from public.studio_latest_published(p_root);
  else
    -- items that inherit the default of this kind and would now resolve to the new item
    select coalesce(array_agg(distinct pv.item_id), '{}') into frontier
      from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
      join public.studio_items ci on ci.id = l.child_item_id
     where l.mode = 'inherit' and ci.kind = v_slot and pi.status = 'active' and pi.tenant_id is not distinct from p_tenant
       and pv.id = public.studio_latest_published(pv.item_id) and l.child_item_id <> p_root
       and case p_default ->> 'level'
             when 'document_type' then pi.doc_type = p_default ->> 'scope'
             when 'department' then pi.department = p_default ->> 'scope' and not exists (select 1 from public.studio_defaults x where x.tenant_id is not distinct from p_tenant and x.slot = v_slot and x.level = 'document_type' and x.scope = pi.doc_type and pi.doc_type <> '')
             else not exists (select 1 from public.studio_defaults x where x.tenant_id is not distinct from p_tenant and x.slot = v_slot
                               and ((x.level = 'document_type' and x.scope = pi.doc_type and pi.doc_type <> '') or (x.level = 'department' and x.scope = pi.department and pi.department <> ''))) end;
  end if;
  -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): a change is followed up to 12 links deep; no configurable value.
  while coalesce(array_length(frontier, 1), 0) > 0 and d < 12 loop
    d := d + 1;
    select depths || coalesce(jsonb_object_agg(f::text, d), '{}'::jsonb) into depths from unnest(frontier) f;
    select coalesce(array_agg(distinct pv.item_id), '{}') into nxt
      from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
     where l.child_item_id = any(frontier) and l.mode <> 'pin' and pi.status = 'active' and pv.id = public.studio_latest_published(pv.item_id);
    frontier := nxt;
  end loop;
  for k, d in select e.key, e.value::integer from jsonb_each_text(depths) e order by e.value::integer, e.key loop
    select * into it from public.studio_items where id = k::uuid;
    select * into cur from public.studio_versions where id = public.studio_latest_published(it.id);
    blocked := case
      when it.checked_out_by is not null then 'It is checked out: check it in or release it first.'
      when exists (select 1 from public.studio_versions x where x.item_id = it.id and x.state in ('draft', 'in_review') and x.created_at > cur.created_at
                     and not exists (select 1 from public.studio_versions p where p.based_on = x.id)) then 'It has a draft or a version waiting for approval: finish or reject that first.'
      else null end;
    out := out || jsonb_build_object('item', it.id, 'name', it.name, 'kind', it.kind, 'depth', d, 'from', cur.id,
      'from_number', format('%s.%s.%s.%s', cur.major, cur.minor, cur.patch, cur.revision), 'to_number', format('%s.%s.%s.0', cur.major, cur.minor, cur.patch + 1),
      'blocked', blocked,
      'automations', coalesce((select jsonb_agg(c.workflow) from public.studio_connections c where c.item_id = it.id and c.active and c.policy = 'latest'), '[]'::jsonb));
  end loop;
  -- pinned exceptions: links that stay on their version
  select coalesce(jsonb_agg(distinct jsonb_build_object('item', pi.id, 'name', pi.name, 'kind', pi.kind)), '[]'::jsonb) into pinned
    from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
   where l.mode = 'pin' and pi.status = 'active' and pv.id = public.studio_latest_published(pv.item_id) and pi.tenant_id is not distinct from p_tenant
     and (l.child_item_id = p_root or depths ? l.child_item_id::text) and not depths ? pi.id::text;
  return jsonb_build_object('items', out, 'pinned', pinned);
end $fn$;
revoke all on function public.studio_plan(uuid, jsonb, uuid) from public, anon, authenticated;

-- Relationships, defaults and change sets (Admins, as the rest of Document Studio).
create or replace function public.studio_rel(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid();
  t uuid := public.tenant_current();
  it public.studio_items; root public.studio_items; cs public.studio_change_sets;
  cur public.studio_versions; nv public.studio_versions; dv public.studio_versions;
  v_plan jsonb; v_default jsonb; r record; x record; n record;
  v_content jsonb; v_path text[]; v_mode text; v_target uuid; v_new uuid; v_changed boolean;
  v_note text := left(btrim(coalesce(p_args ->> 'note', '')), 2000);
  v_class text := coalesce(nullif(p_args ->> 'class', ''), 'patch');
  v_level text; v_scope text; v_slot text; v_made jsonb := '[]'::jsonb; v_follow jsonb := '[]'::jsonb;
begin
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;

  if p_action = 'defaults' then
    return coalesce((select jsonb_agg(jsonb_build_object('level', d.level, 'scope', d.scope, 'slot', d.slot, 'item', d.item_id, 'name', i.name,
        'version', public.studio_latest_published(i.id), 'set_at', d.set_at) order by d.slot, d.level, d.scope)
      from public.studio_defaults d join public.studio_items i on i.id = d.item_id where public.tenant_scope(d.tenant_id)), '[]'::jsonb);
  end if;

  -- components with a newer approved version than the one their users have
  if p_action = 'attention' then
    return coalesce((select jsonb_agg(jsonb_build_object('item', q.id, 'name', q.name, 'kind', q.kind, 'updates', q.n) order by q.n desc, q.name) from (
      select ci.id, ci.name, ci.kind, count(distinct pv.item_id) as n
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
        join public.studio_items ci on ci.id = l.child_item_id
       where l.mode <> 'pin' and pi.status = 'active' and ci.status = 'active' and public.tenant_scope(pi.tenant_id)
         and pv.id = public.studio_latest_published(pi.id) and l.child_version_id is distinct from public.studio_latest_published(ci.id)
       group by ci.id, ci.name, ci.kind) q), '[]'::jsonb);
  end if;

  if p_action in ('relations', 'set_scope', 'impact', 'prepare', 'set_default') and p_args ? 'item' then
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid;
    if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The component was not found.' using errcode = 'P0002'; end if;
  end if;

  if p_action = 'set_scope' then
    update public.studio_items set department = left(btrim(coalesce(p_args ->> 'department', department)), 80), doc_type = left(btrim(coalesce(p_args ->> 'doc_type', doc_type)), 80) where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, detail) values (it.tenant_id, it.id, 'set_scope', jsonb_build_object('department', p_args ->> 'department', 'doc_type', p_args ->> 'doc_type'));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'relations' then
    select * into cur from public.studio_versions where id = coalesce(public.studio_latest_published(it.id),
      (select v.id from public.studio_versions v where v.item_id = it.id order by v.created_at desc limit 1));
    return jsonb_build_object(
      'uses', coalesce((select jsonb_agg(jsonb_build_object('role', l.role, 'mode', l.mode, 'item', ci.id, 'name', ci.name, 'kind', ci.kind,
          'number', format('%s.%s.%s.%s', cv.major, cv.minor, cv.patch, cv.revision),
          'latest', (select format('%s.%s.%s.%s', lv.major, lv.minor, lv.patch, lv.revision) from public.studio_versions lv where lv.id = public.studio_latest_published(ci.id)),
          'update', l.mode <> 'pin' and public.studio_latest_published(ci.id) is distinct from l.child_version_id,
          'default_item', case when l.mode = 'inherit' then public.studio_default_item(ci.kind, it.department, it.doc_type, it.tenant_id) end) order by l.position, l.role)
        from public.studio_links l join public.studio_items ci on ci.id = l.child_item_id join public.studio_versions cv on cv.id = l.child_version_id
       where l.parent_version_id = cur.id), '[]'::jsonb),
      'used_by', coalesce((select jsonb_agg(distinct jsonb_build_object('item', pi.id, 'name', pi.name, 'kind', pi.kind, 'mode', l.mode,
          'number', format('%s.%s.%s.%s', pv.major, pv.minor, pv.patch, pv.revision), 'current', l.child_version_id = public.studio_latest_published(it.id)))
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
       where l.child_item_id = it.id and pi.status = 'active' and pv.id = public.studio_latest_published(pi.id)), '[]'::jsonb),
      'default_for', coalesce((select jsonb_agg(jsonb_build_object('level', d.level, 'scope', d.scope)) from public.studio_defaults d where d.item_id = it.id), '[]'::jsonb),
      'automations', coalesce((select jsonb_agg(jsonb_build_object('workflow', c.workflow, 'policy', c.policy)) from public.studio_connections c where c.item_id = it.id and c.active), '[]'::jsonb),
      'department', it.department, 'doc_type', it.doc_type,
      'impact', public.studio_plan(it.id, null, it.tenant_id));
  end if;

  -- a change of default: {level, scope, item}; the slot is the item's kind
  if p_action in ('impact', 'prepare', 'set_default') and p_args ? 'level' then
    v_level := p_args ->> 'level'; v_scope := left(btrim(coalesce(p_args ->> 'scope', '')), 80); v_slot := it.kind;
    if v_level not in ('organisation', 'department', 'document_type') then raise exception 'Pick where the default applies.' using errcode = '23514'; end if;
    if (v_level = 'organisation') <> (v_scope = '') then raise exception 'Name the department or the document type.' using errcode = '23514'; end if;
    -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): only an active, published component can be a default; no configurable value.
    if it.status <> 'active' then raise exception 'A retired component cannot be the default: bring it back first.' using errcode = '23514'; end if;
    if public.studio_latest_published(it.id) is null then raise exception 'Publish it first: only a published component can be the default.' using errcode = '23514'; end if;
    v_default := jsonb_build_object('level', v_level, 'scope', v_scope, 'slot', v_slot, 'item', it.id);
  end if;

  if p_action = 'impact' then return public.studio_plan(it.id, v_default, it.tenant_id); end if;

  if p_action = 'unset_default' then
    v_level := p_args ->> 'level'; v_scope := coalesce(p_args ->> 'scope', '');
    for r in delete from public.studio_defaults d where public.tenant_scope(d.tenant_id) and d.level = v_level and d.scope = v_scope and d.slot = p_args ->> 'slot' returning * loop
      insert into public.studio_default_log (tenant_id, level, scope, slot, item_id) values (r.tenant_id, r.level, r.scope, r.slot, null);
      insert into public.studio_events (tenant_id, item_id, action, detail) values (r.tenant_id, r.item_id, 'unset_default', jsonb_build_object('level', r.level, 'scope', r.scope));
    end loop;
    return jsonb_build_object('ok', true);
  end if;

  if p_action in ('prepare', 'set_default') then
    v_plan := public.studio_plan(it.id, v_default, it.tenant_id);
    if v_default is null and jsonb_array_length(v_plan -> 'items') = 0 then raise exception 'Nothing follows this component, or everything is already up to date.' using errcode = '23514'; end if;
    update public.studio_change_sets set state = 'cancelled', closed_by = me, closed_at = now()
     where state = 'open' and root_item = it.id and tenant_id is not distinct from it.tenant_id and new_default is not distinct from v_default;
    insert into public.studio_change_sets (tenant_id, root_item, root_version, new_default, note)
    values (it.tenant_id, it.id, public.studio_latest_published(it.id), v_default, v_note) returning * into cs;
    insert into public.studio_change_set_items (set_id, item_id, from_version, depth)
    select cs.id, (e ->> 'item')::uuid, (e ->> 'from')::uuid, (e ->> 'depth')::integer from jsonb_array_elements(v_plan -> 'items') e;
    -- a default nothing inherits yet is simply set
    if not (p_action = 'set_default' and jsonb_array_length(v_plan -> 'items') = 0) then
      return jsonb_build_object('set', cs.id, 'plan', v_plan);
    end if;
    p_args := jsonb_build_object('set', cs.id);
    p_action := 'approve';
  end if;

  if p_action in ('approve', 'cancel') then
    select * into cs from public.studio_change_sets where id = (p_args ->> 'set')::uuid for update;
    if not found or not public.tenant_scope(cs.tenant_id) then raise exception 'The change was not found.' using errcode = 'P0002'; end if;
    if cs.state <> 'open' then raise exception 'This change is already %.', cs.state using errcode = '23514'; end if;
    if p_action = 'cancel' then
      update public.studio_change_sets set state = 'cancelled', closed_by = me, closed_at = now() where id = cs.id;
      return jsonb_build_object('ok', true);
    end if;
    select * into root from public.studio_items where id = cs.root_item;
    if exists (select 1 from public.studio_change_set_items where set_id = cs.id) and not public.rule_bool('studio.change_set_batch_approval', true) then
      raise exception 'Approving connected documents together is switched off (Business rules): update and approve each document by itself.' using errcode = '23514';
    end if;
    -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): a change is approved only as it was reviewed; if anything moved since, it is prepared again; no configurable value.
    if cs.root_version is distinct from public.studio_latest_published(root.id) then raise exception 'The component changed since this was prepared: prepare the change again.' using errcode = '23514'; end if;
    if v_class not in ('major', 'minor', 'patch') then raise exception 'Pick major, minor or patch.' using errcode = '23514'; end if;
    if cs.new_default is not null then
      insert into public.studio_defaults (tenant_id, level, scope, slot, item_id, set_by)
      values (cs.tenant_id, cs.new_default ->> 'level', cs.new_default ->> 'scope', cs.new_default ->> 'slot', root.id, me)
      on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), level, scope, slot) do update set item_id = excluded.item_id, set_by = me, set_at = clock_timestamp();
      insert into public.studio_default_log (tenant_id, level, scope, slot, item_id, change_set) values (cs.tenant_id, cs.new_default ->> 'level', cs.new_default ->> 'scope', cs.new_default ->> 'slot', root.id, cs.id);
      insert into public.studio_events (tenant_id, item_id, action, detail) values (cs.tenant_id, root.id, 'make_default', cs.new_default - 'item');
    end if;
    -- every item, nearest first: its links move to the versions now in use; one new published version each. Any failure undoes it all.
    for r in select ci.*, i.kind, i.name, i.tenant_id as i_tenant, i.department, i.doc_type, i.checked_out_by from public.studio_change_set_items ci join public.studio_items i on i.id = ci.item_id where ci.set_id = cs.id order by ci.depth, ci.item_id loop
      select * into cur from public.studio_versions where id = public.studio_latest_published(r.item_id);
      if cur.id is distinct from r.from_version then raise exception '"%" changed since this was prepared: prepare the change again.', r.name using errcode = '23514'; end if;
      if r.checked_out_by is not null then raise exception '"%" is checked out: check it in or release it first. Nothing was changed.', r.name using errcode = '55P03'; end if;
      if exists (select 1 from public.studio_versions q where q.item_id = r.item_id and q.state in ('draft', 'in_review') and q.created_at > cur.created_at
                   and not exists (select 1 from public.studio_versions p where p.based_on = q.id)) then
        raise exception '"%" has a draft or a version waiting for approval: finish or reject that first. Nothing was changed.', r.name using errcode = '23514';
      end if;
      v_content := cur.content; v_changed := false;
      for x in select f.*, ci.kind as child_kind from public.studio_refs(r.kind, cur.content) f join public.studio_items ci on ci.id = f.item loop
        v_path := public.studio_ref_path(r.kind, x.role, x.pos);
        v_mode := coalesce(cur.content #>> (v_path || 'mode'::text), 'follow');
        continue when v_mode = 'pin';
        v_target := x.item;
        if v_mode = 'inherit' then v_target := coalesce(public.studio_default_item(x.child_kind, r.department, r.doc_type, r.i_tenant), x.item); end if;
        v_new := public.studio_latest_published(v_target);
        if v_new is not null and (v_target <> x.item or v_new <> x.version) then
          v_content := jsonb_set(jsonb_set(v_content, v_path || 'item'::text, to_jsonb(v_target)), v_path || 'version'::text, to_jsonb(v_new));
          v_changed := true;
        end if;
      end loop;
      continue when not v_changed;
      perform public.studio_content_check(r.kind, v_content, r.i_tenant);
      select * into n from public.studio_next_number(r.item_id, v_class, false);
      insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on)
      values (r.item_id, r.i_tenant, n.o_major, n.o_minor, n.o_patch, n.o_revision, 'draft', v_content,
              left(format('Updated with %s%s', root.name, case when v_note <> '' then ': ' || v_note else '' end), 2000), v_class, cur.id) returning * into dv;
      update public.studio_versions set state = 'in_review' where id = dv.id;
      update public.studio_versions set state = 'approved', review_note = v_note, reviewed_by = me, reviewed_at = now() where id = dv.id;
      select * into n from public.studio_next_number(r.item_id, v_class, true);
      insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by)
      values (r.item_id, r.i_tenant, n.o_major, n.o_minor, n.o_patch, 0, 'published', v_content, dv.change_note, v_class, dv.id, now(), v_note, me, now(), me) returning * into nv;
      update public.studio_change_set_items set to_version = nv.id where set_id = cs.id and item_id = r.item_id;
      insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (r.i_tenant, r.item_id, nv.id, 'publish', v_note,
        jsonb_build_object('change_set', cs.id, 'root', root.id, 'from', format('%s.%s.%s.%s', cur.major, cur.minor, cur.patch, cur.revision)));
      v_made := v_made || jsonb_build_object('item', r.item_id, 'name', r.name, 'version', nv.id, 'number', format('%s.%s.%s.%s', nv.major, nv.minor, nv.patch, nv.revision));
      if exists (select 1 from public.studio_connections c where c.item_id = r.item_id and c.active and c.policy = 'latest') then v_follow := v_follow || to_jsonb(r.item_id); end if;
    end loop;
    update public.studio_change_sets set state = 'published', closed_by = me, closed_at = now() where id = cs.id;
    return jsonb_build_object('ok', true, 'set', cs.id, 'made', v_made, 'follow', v_follow);
  end if;

  raise exception 'Unknown action.' using errcode = '22023';
end $fn$;
revoke all on function public.studio_rel(text, jsonb) from public, anon;
grant execute on function public.studio_rel(text, jsonb) to authenticated, service_role;
