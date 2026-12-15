-- AXCELERATE-STALE-ARCHIVE (owner 2026-12-15: "Start the stale aXcelerate links cleanup", chose "Remove links, keep copy"; replaces the
-- 5 Dec "leave them for now"): the aXcelerate links whose Skyline record no longer exists (axcelerate_stale_links, AVM-AX-001) move to
-- public.axcelerate_links_archive with everything they carried (the aXcelerate data in raw, the run, the import dates) and leave the live
-- links. Imports behave as before: a link never decided whether a record comes back (the importer matches records by their own data and
-- re-creates what is missing; only the skip list, axcelerate_skipped, keeps a record out), so nothing changes for the next import.
-- No Skyline record is touched; a stale link has no conflicts (checked: 0) and no student is involved (no student link is stale).
-- Undo (one link or all): insert into public.axcelerate_links(<the link columns>) select <the same> from public.axcelerate_links_archive
-- where ...; then delete those archive rows.

create table if not exists public.axcelerate_links_archive (
  id uuid primary key,
  connection_id uuid,
  entity text not null,
  axcelerate_id text not null,
  target_table text,
  target_id text,
  raw jsonb,
  first_imported_at timestamptz,
  last_imported_at timestamptz,
  last_run_id uuid,
  edited_in_skyline_at timestamptz,
  archived_at timestamptz not null default now(),
  archived_reason text not null
);
comment on table public.axcelerate_links_archive is 'AXCELERATE-STALE-ARCHIVE: aXcelerate links taken out of axcelerate_links because their Skyline record no longer existed, kept whole so any can be put back.';
alter table public.axcelerate_links_archive enable row level security;
revoke all on public.axcelerate_links_archive from public, anon, authenticated;
-- rule-policy: technical axcelerate-stale-archive 2026-12-15 owner (AXCELERATE-STALE-ARCHIVE): integration records only; no configurable value.
select public.admin_view_attach('public.axcelerate_links_archive'::regclass);

-- moves every stale link (or those of one kind) to the archive; returns how many moved. Run by the database only (no browser access).
create or replace function public.axcelerate_stale_links_archive(p_reason text, p_entity text default null)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n integer;
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason the links are archived.' using errcode = '22023'; end if;
  with stale as (
    select l.* from public.axcelerate_links l
     where (p_entity is null or l.entity = p_entity) and not public.axcelerate_link_target_exists(l.target_table, l.target_id)
     for update
  ), moved as (
    insert into public.axcelerate_links_archive(id, connection_id, entity, axcelerate_id, target_table, target_id, raw, first_imported_at, last_imported_at,
                                                last_run_id, edited_in_skyline_at, archived_reason)
    select s.id, s.connection_id, s.entity, s.axcelerate_id, s.target_table, s.target_id, s.raw, s.first_imported_at, s.last_imported_at,
           s.last_run_id, s.edited_in_skyline_at, btrim(p_reason) from stale s
    on conflict (id) do nothing
    returning id
  )
  delete from public.axcelerate_links l where l.id in (select id from moved);
  get diagnostics n = row_count;
  return n;
end $function$;
revoke all on function public.axcelerate_stale_links_archive(text, text) from public, anon, authenticated;

-- the clean-up itself.
select public.axcelerate_stale_links_archive('AXCELERATE-STALE-ARCHIVE 2026-12-15: Skyline record no longer exists (owner chose "Remove links, keep copy")');
