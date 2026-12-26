-- STUDIO-DEFAULT (owner 2026-12-26: "Allow me to select default" -> "Document Studio only"): an Admin picks one default component per kind
-- (logo, header, footer, colours, font, letterhead, ...). The default is what Document Studio fills in by itself (the one-click letterhead,
-- new templates, the AI designers). It changes nothing outside Document Studio: the website logo and documents already made stay as they are.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

alter table public.studio_items add column if not exists is_default boolean not null default false;
comment on column public.studio_items.is_default is 'STUDIO-DEFAULT: the default component of its kind in Document Studio (at most one per kind and organisation).';
-- rule-policy: technical studio-default 2026-12-26 owner (STUDIO-DEFAULT): at most one default per kind and organisation; no configurable value.
create unique index if not exists studio_items_one_default on public.studio_items (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), kind) where is_default;

-- A retired component is never the default.
-- rule-policy: technical studio-default 2026-12-26 owner (STUDIO-DEFAULT): retiring a component removes it as the default; no configurable value.
create or replace function public.studio_default_retired() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  if new.status = 'retired' then new.is_default := false; end if;
  return new;
end $fn$;
drop trigger if exists studio_default_retired on public.studio_items;
create trigger studio_default_retired before update of status on public.studio_items for each row execute function public.studio_default_retired();

-- Make a component the default of its kind (or stop it being the default). Admins only, as the rest of Document Studio.
create or replace function public.studio_make_default(p_item uuid, p_on boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  it public.studio_items;
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  select * into it from public.studio_items where id = p_item for update;
  if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The component was not found.' using errcode = 'P0002'; end if;
  if p_on then
    -- rule-policy: technical studio-default 2026-12-26 owner (STUDIO-DEFAULT): only an active, published component can be the default; no configurable value.
    if it.status <> 'active' then raise exception 'A retired component cannot be the default: bring it back first.' using errcode = '23514'; end if;
    if not exists (select 1 from public.studio_versions v where v.item_id = it.id and v.state = 'published') then
      raise exception 'Publish it first: only a published component can be the default.' using errcode = '23514';
    end if;
    update public.studio_items set is_default = false
     where is_default and kind = it.kind and id <> it.id and tenant_id is not distinct from it.tenant_id;
    update public.studio_items set is_default = true where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'make_default', '');
  elsif it.is_default then
    update public.studio_items set is_default = false where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, note) values (it.tenant_id, it.id, 'unset_default', '');
  end if;
  return jsonb_build_object('ok', true, 'default', p_on);
end $fn$;
revoke all on function public.studio_make_default(uuid, boolean) from public, anon;
grant execute on function public.studio_make_default(uuid, boolean) to authenticated, service_role;

-- rules-register: STUDIO-DEFAULT (fixedRules.ts)
