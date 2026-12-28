-- STUDIO-UNIQUE-VERSIONS (owner 2026-12-28: "lets make this column as unique key in db plz and relation as foreign key so this thing
-- doesnt happen over and over"; answers: unique per kind, renumber the existing ones, retired ones from 1000).
--   1. Every version carries its item's kind; (item_id, kind) is a foreign key to studio_items (id, kind), so a version always matches
--      its item's kind.
--   2. A published version number is unique per organisation and kind (unique key): two logos can never both be 1.0.0.0.
--      An item's own change and a new item take the next free first digit of their kind; the second and third digits stay with the
--      item whose first digit it is, so they cannot clash.
--   3. A retired item keeps its history and gets one more version, its final content, numbered from 1000.0.0.0 (1000, 1001, ...);
--      bringing it back gives it the next free ordinary number.
--   4. Existing versions are renumbered once, per organisation and kind, oldest item first: active items from 1, retired items from
--      1000; minor and patch digits are kept. Drafts move with their item.
-- Down: drop index studio_versions_number_per_kind; drop the foreign key studio_versions_item_kind and the trigger
-- studio_version_kind; drop column studio_versions.kind; restore studio_next_number and the retire / reactivate blocks of
-- public.studio from 20261226220000 (the renumbering is not undone).
-- rules-register: STUDIO-UNIQUE-VERSIONS (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- 1. the kind on every version, kept in step with its item by a foreign key
alter table public.studio_items drop constraint if exists studio_items_id_kind;
alter table public.studio_items add constraint studio_items_id_kind unique (id, kind);
alter table public.studio_versions add column if not exists kind text;
update public.studio_versions v set kind = i.kind from public.studio_items i where i.id = v.item_id and v.kind is distinct from i.kind;
alter table public.studio_versions alter column kind set not null;
alter table public.studio_versions drop constraint if exists studio_versions_item_kind;
alter table public.studio_versions add constraint studio_versions_item_kind foreign key (item_id, kind) references public.studio_items (id, kind) on update cascade;
comment on column public.studio_versions.kind is 'STUDIO-UNIQUE-VERSIONS: the kind of the item (foreign key with item_id); published numbers are unique per organisation and kind.';

create or replace function public.studio_version_kind() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  select i.kind into new.kind from public.studio_items i where i.id = new.item_id;
  return new;
end $fn$;
revoke all on function public.studio_version_kind() from public, anon, authenticated, service_role;
drop trigger if exists studio_version_kind on public.studio_versions;
create trigger studio_version_kind before insert on public.studio_versions for each row execute function public.studio_version_kind();

-- 4. renumber once (versions are otherwise never changed, so the guard is off for this step only)
alter table public.studio_versions disable trigger studio_version_guard;
create temp table studio_renumber as
with firsts as (
  select i.id, i.tenant_id, i.kind, i.status, min(v.created_at) as first_at
    from public.studio_items i join public.studio_versions v on v.item_id = i.id and v.state = 'published'
   group by i.id
), majors as (
  select distinct f.id, f.tenant_id, f.kind, f.status, f.first_at, v.major
    from firsts f join public.studio_versions v on v.item_id = f.id and v.state = 'published'
)
select m.id, m.major as old_major,
       -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
       (case when m.status = 'retired' then 999 else 0 end
         -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
         + row_number() over (partition by m.tenant_id, m.kind, (m.status = 'retired') order by m.first_at, m.id, m.major))::integer as new_major
  from majors m;
create temp table studio_renumber_span as
  select id, max(old_major) as max_old, max(new_major) as max_new from studio_renumber group by id;
-- in two steps through numbers no version has (+100000), so no two versions of an item ever share a number on the way
update public.studio_versions v
   -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
   set major = 100000 + coalesce((select r.new_major from studio_renumber r where r.id = v.item_id and r.old_major = v.major), s.max_new + (v.major - s.max_old))
  from studio_renumber_span s
 where s.id = v.item_id and v.major > 0;
update public.studio_versions set major = major - 100000 where major >= 100000;
alter table public.studio_versions enable trigger studio_version_guard;
drop table studio_renumber_span;
drop table studio_renumber;

-- 2. the unique key
drop index if exists public.studio_versions_number_per_kind;
create unique index studio_versions_number_per_kind on public.studio_versions (tenant_id, kind, major, minor, patch) nulls not distinct
  where state = 'published';

-- the next free first digit of a kind (ordinary numbers below 1000, retired ones from 1000)
-- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
create or replace function public.studio_free_major(p_tenant uuid, p_kind text, p_retired boolean default false) returns integer
language sql stable security definer set search_path = '' as $fn$
  select case when p_retired then greatest(coalesce(max(v.major) filter (where v.major >= 1000), 999), 999) + 1
              else coalesce(max(v.major) filter (where v.major < 1000), 0) + 1 end
    from public.studio_versions v
   where v.tenant_id is not distinct from p_tenant and v.kind = p_kind and v.state = 'published';
$fn$;
revoke all on function public.studio_free_major(uuid, text, boolean) from public, anon, authenticated, service_role;

-- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): a first digit is never shared within a kind; no configurable value.
create or replace function public.studio_next_number(p_item uuid, p_class text, p_publish boolean, out o_major integer, out o_minor integer, out o_patch integer, out o_revision integer)
language plpgsql security definer set search_path = '' as $fn$
declare b record; k record;
begin
  select i.tenant_id, i.kind into k from public.studio_items i where i.id = p_item;
  -- one number at a time per kind, then per item
  perform pg_advisory_xact_lock(hashtextextended('studio-kind:' || coalesce(k.tenant_id::text, '') || ':' || k.kind, 0));
  perform pg_advisory_xact_lock(hashtextextended('studio:' || p_item::text, 0));
  -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
  select v.major, v.minor, v.patch into b from public.studio_versions v where v.item_id = p_item and v.state = 'published' and v.major < 1000
   order by v.major desc, v.minor desc, v.patch desc limit 1;
  -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
  if not found and not p_publish then o_major := 0; o_minor := 1; o_patch := 0;
  -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
  elsif not found or p_class = 'major' then o_major := public.studio_free_major(k.tenant_id, k.kind); o_minor := 0; o_patch := 0;
  -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
  elsif p_class = 'patch' then o_major := b.major; o_minor := b.minor; o_patch := b.patch + 1;
  -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
  else o_major := b.major; o_minor := b.minor + 1; o_patch := 0;
  end if;
  if p_publish then o_revision := 0;
  else
    select coalesce(max(v.revision), 0) + 1 into o_revision from public.studio_versions v
     where v.item_id = p_item and v.major = o_major and v.minor = o_minor and v.patch = o_patch;
  end if;
end $fn$;
revoke all on function public.studio_next_number(uuid, text, boolean) from public, anon, authenticated, service_role;

-- a final version of an item at a given first digit (retire: from 1000; bring back: the next free ordinary one)
create or replace function public.studio_final_version(p_item uuid, p_retired boolean, p_note text, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
declare it public.studio_items; lv public.studio_versions;
begin
  select * into it from public.studio_items where id = p_item;
  select * into lv from public.studio_versions where id = public.studio_latest_published(p_item);
  if lv.id is null or (p_retired and lv.major >= 1000) or (not p_retired and lv.major < 1000) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-kind:' || coalesce(it.tenant_id::text, '') || ':' || it.kind, 0));
  begin
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by)
    values (it.id, it.tenant_id, public.studio_free_major(it.tenant_id, it.kind, p_retired), 0, 0, 0, 'published', lv.content,
            left(case when p_retired then 'Retired' else 'Brought back' end || case when coalesce(p_note, '') <> '' then ': ' || p_note else '' end, 2000),
            'major', lv.id, now(), coalesce(p_note, ''), p_actor, now(), p_actor);
  exception when check_violation then null;  -- a document whose compliance review is open keeps its number
  end;
end $fn$;
revoke all on function public.studio_final_version(uuid, boolean, text, uuid) from public, anon, authenticated, service_role;

-- 3. retire and bring back call it (text replace of the two blocks of public.studio)
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.studio(text, jsonb)'::regprocedure);
  if position('STUDIO-UNIQUE-VERSIONS' in d) = 0 then
    if position($q$insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'retire', v_note);$q$ in d) = 0
       or position($q$insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'reactivate', v_note);$q$ in d) = 0 then
      raise exception 'studio did not have the expected text';
    end if;
    d := replace(d, $q$insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'retire', v_note);$q$,
      $q$perform public.studio_final_version(it.id, true, v_note, me); /* STUDIO-UNIQUE-VERSIONS */
    insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'retire', v_note);$q$);
    d := replace(d, $q$insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'reactivate', v_note);$q$,
      $q$perform public.studio_final_version(it.id, false, v_note, me);
    insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'reactivate', v_note);$q$);
    execute d;
  end if;
end $do$;

-- 5. STUDIO-DELETE (owner 2026-12-28 "allow to delete"): a retired item that nothing uses can be deleted. It disappears from Document
-- Studio; its versions, history and issued copies are kept (they are never removed), so what was sent stays explainable.
alter table public.studio_items drop constraint if exists studio_items_status_check;
alter table public.studio_items add constraint studio_items_status_check check (status in ('active', 'retired', 'deleted'));  -- rule-policy: technical studio-delete 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): a deleted item is hidden, never removed; no configurable value.
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.studio(text, jsonb)'::regprocedure);
  if position('STUDIO-DELETE' in d) = 0 then
    if position($q$  if p_action = 'reactivate' then$q$ in d) = 0 then raise exception 'studio did not have the expected text'; end if;
    d := replace(d, $q$  if p_action = 'reactivate' then$q$, $q$  if p_action = 'delete' then  /* STUDIO-DELETE */
    -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
    if it.status <> 'retired' then raise exception 'Retire it first: only a retired item can be deleted.' using errcode = '23514'; end if;
    if exists (select 1 from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
                -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
                where l.child_item_id = it.id and pi.id <> it.id and pi.status <> 'deleted') then
      raise exception 'Another item still uses it: see Used by.' using errcode = '23514';
    end if;
    -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
    if exists (select 1 from public.studio_defaults d where d.item_id = it.id) then raise exception 'It is still a default: pick another default first.' using errcode = '23514'; end if;
    if exists (select 1 from public.studio_connections c where c.item_id = it.id) then raise exception 'A document workflow still uses it.' using errcode = '23514'; end if;
    -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
    update public.studio_items set status = 'deleted', checked_out_by = null, checked_out_at = null, working_from = null, working_content = null where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'delete', coalesce(nullif(v_note, ''), 'Deleted'));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'reactivate' then
    -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
    if it.status = 'deleted' then raise exception 'A deleted item cannot be brought back.' using errcode = '23514'; end if;$q$);
    execute d;
  end if;
end $do$;

-- 6. STUDIO-UNIQUE-NAMES (owner 2026-12-28 "name must be unique"): two items of the same kind cannot have the same name (spaces and
-- capitals ignored); a deleted item's name is free again.
create or replace function public.studio_item_name_check() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
  if new.status <> 'deleted' and exists (select 1 from public.studio_items o where o.id <> new.id and o.tenant_id is not distinct from new.tenant_id
       -- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
       and o.kind = new.kind and o.status <> 'deleted' and lower(btrim(o.name)) = lower(btrim(new.name))) then
    raise exception 'There is already one called "%": pick another name.', btrim(new.name) using errcode = '23514';
  end if;
  return new;
end $fn$;
revoke all on function public.studio_item_name_check() from public, anon, authenticated, service_role;
drop trigger if exists studio_item_name_check on public.studio_items;
create trigger studio_item_name_check before insert or update of name, status, kind on public.studio_items for each row execute function public.studio_item_name_check();
drop index if exists public.studio_items_name_per_kind;
-- rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
create unique index studio_items_name_per_kind on public.studio_items (tenant_id, kind, lower(btrim(name))) nulls not distinct where status <> 'deleted';
