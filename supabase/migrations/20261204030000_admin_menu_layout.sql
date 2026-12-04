-- MENU-EDITOR (owner, 2026-12-04: "can u allow me to move menu items drag and drop from one place to other including edit name also in case
-- admin want to change"). One stored sidebar layout for everyone: which group each link sits in, the order of links and groups, and their
-- names. The layout only arranges and renames links a person can already open (the sidebar still filters by access first); it never adds
-- a link or a page. Admins save it (Edit menu in the sidebar); "Back to the standard menu" deletes it.
-- rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): the admin's stored arrangement and names of the sidebar; no configurable value.
begin;

create table if not exists public.admin_menu_layout (
  id integer primary key default 1 check (id = 1),
  layout jsonb not null check (jsonb_typeof(layout) = 'object' and pg_column_size(layout) < 65536),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.admin_menu_layout is 'MENU-EDITOR: the one sidebar layout (groups, order, names) Admins arranged; empty = the standard menu.';
alter table public.admin_menu_layout enable row level security;
revoke all on public.admin_menu_layout from public, anon, authenticated;
grant select on public.admin_menu_layout to authenticated;
drop policy if exists admin_menu_layout_read on public.admin_menu_layout;
create policy admin_menu_layout_read on public.admin_menu_layout for select to authenticated using (coalesce(public.cms_is_staff(), false));
select public.admin_view_attach('public.admin_menu_layout');

-- Save (or with null, remove) the layout. Shape: {"groups": [{"id": text, "label": text, "items": [text, ...]}, ...], "labels": {id: text}}.
create or replace function public.admin_menu_layout_save(p_layout jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g jsonb; v_ids text[] := '{}'; v_id text;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change the menu.' using errcode = '42501'; end if;
  if p_layout is null then
    delete from public.admin_menu_layout where id = 1;
    return null;
  end if;
  if jsonb_typeof(p_layout) <> 'object' or jsonb_typeof(p_layout->'groups') is distinct from 'array'
     or jsonb_typeof(coalesce(p_layout->'labels', '{}'::jsonb)) <> 'object' then
    raise exception 'The menu layout is not valid.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_layout->'groups') > 40 then raise exception 'At most 40 menu groups.' using errcode = '22023'; end if;
  for g in select value from jsonb_array_elements(p_layout->'groups') loop
    if jsonb_typeof(g) <> 'object' or coalesce(g->>'id', '') = '' or jsonb_typeof(coalesce(g->'items', '[]'::jsonb)) <> 'array'
       or length(coalesce(g->>'label', '')) > 60 then
      raise exception 'The menu layout is not valid.' using errcode = '22023';
    end if;
    for v_id in select value from jsonb_array_elements_text(coalesce(g->'items', '[]'::jsonb)) loop
      if v_id = any(v_ids) then raise exception 'A menu item is placed twice.' using errcode = '22023'; end if;
      v_ids := v_ids || v_id;
    end loop;
  end loop;
  if exists (select 1 from jsonb_each(coalesce(p_layout->'labels', '{}'::jsonb)) l where jsonb_typeof(l.value) <> 'string' or length(l.value #>> '{}') > 60) then
    raise exception 'Menu names are at most 60 characters.' using errcode = '22023';
  end if;
  insert into public.admin_menu_layout(id, layout, updated_at, updated_by) values (1, p_layout, now(), auth.uid())
  on conflict (id) do update set layout = excluded.layout, updated_at = now(), updated_by = auth.uid();
  return p_layout;
end $$;
revoke all on function public.admin_menu_layout_save(jsonb) from public, anon;
grant execute on function public.admin_menu_layout_save(jsonb) to authenticated;

commit;
