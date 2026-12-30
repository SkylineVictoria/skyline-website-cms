-- MULTI-TENANT phase 2 (people): the RTO Manager permission was one tick on the person. Somebody who works at two organisations now has it at each one separately: the tick on the
-- person stays the one of the organisation that added them (so nothing changes for the first organisation), any other organisation keeps its own on the membership.
-- The first administrator of a new organisation is its RTO Manager; without one nobody could import a qualification there.
alter table public.tenant_memberships add column if not exists rto_manager boolean not null default false;
comment on column public.tenant_memberships.rto_manager is 'RTO Manager at this organisation, for a person another organisation added (their own organisation''s is cms_users.rto_manager).';

create or replace function tenancy.manager_here(p_home uuid, p_auth uuid, p_flag boolean) returns boolean language sql stable security definer set search_path = '' as $$
  select case when p_home = tenancy.ctx() or (p_home is null and tenancy.is_founding()) then coalesce(p_flag, false)
    else coalesce((select m.rto_manager and m.active from public.tenant_memberships m where m.tenant_id = tenancy.ctx() and m.auth_user_id = p_auth), false) end $$;
revoke all on function tenancy.manager_here(uuid, uuid, boolean) from public, anon;
grant execute on function tenancy.manager_here(uuid, uuid, boolean) to authenticated, service_role, tenant_definer, tenant_service;

-- the organisation that added a person never changes, and a tick given anywhere else is kept there
do $$
begin
  if tenancy.rewrite(array['tenancy.person_link'], $q$(coalesce\(new\.home_tenant_id, c\); end if;)$q$, $q$\1
  if tg_op = 'UPDATE' and old.home_tenant_id is not null then new.home_tenant_id := old.home_tenant_id; end if;
  if tg_op = 'UPDATE' and tg_table_name = 'cms_users' and c is not null and old.home_tenant_id is distinct from c and not (old.home_tenant_id is null and tenancy.is_founding())
     and (to_jsonb(new) -> 'rto_manager') is distinct from (to_jsonb(old) -> 'rto_manager') then
    update public.tenant_memberships set rto_manager = coalesce((to_jsonb(new) ->> 'rto_manager')::boolean, false) where auth_user_id = old.auth_user_id and tenant_id = c;
    new := jsonb_populate_record(new, jsonb_build_object('rto_manager', to_jsonb(old) -> 'rto_manager'));
  end if;$q$) <> 1
  or tenancy.rewrite(array['public.cms_is_rto_manager'], 'and rto_manager\)', 'and tenancy.manager_here(home_tenant_id, auth_user_id, rto_manager))') <> 1
  or tenancy.rewrite(array['public.rto_tga_import_save'], 'and rto_manager\M', 'and tenancy.manager_here(home_tenant_id, auth_user_id, rto_manager)') <> 1
  or tenancy.rewrite(array['public.finance_role_admin'], '''rtoManager'', u\.rto_manager', '''rtoManager'', tenancy.manager_here(u.home_tenant_id, u.auth_user_id, u.rto_manager)') <> 1
  or tenancy.rewrite(array['public.finance_role_emails'], 'and u\.rto_manager\)', 'and tenancy.manager_here(u.home_tenant_id, u.auth_user_id, u.rto_manager))') <> 1
  or tenancy.rewrite(array['public.parallel_batch_auto_notify'], 'or u\.rto_manager\)', 'or tenancy.manager_here(u.home_tenant_id, u.auth_user_id, u.rto_manager))') <> 1
  or tenancy.rewrite(array['hr.people_rows'], 'coalesce\(c\.rto_manager, false\)', 'tenancy.manager_here(c.home_tenant_id, c.auth_user_id, c.rto_manager)', 'g') <> 1
  or tenancy.rewrite(array['public.rto_admin'], '''rtoManager'', u\.rto_manager', '''rtoManager'', tenancy.manager_here(u.home_tenant_id, u.auth_user_id, u.rto_manager)') <> 1
  or tenancy.rewrite(array['public.rto_admin'], 'from public\.cms_users where rto_manager and status', 'from public.cms_users where tenancy.manager_here(home_tenant_id, auth_user_id, rto_manager) and status') <> 1
  then raise exception 'A function was not as expected'; end if;
end $$;

-- the first administrator of an organisation
create or replace function tenancy.first_manager() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.active and new.role = 'tenant_admin' and not exists (select 1 from public.tenants t where t.id = new.tenant_id and t.is_founding)
     and not exists (select 1 from public.tenant_memberships m join public.cms_users u on u.auth_user_id = m.auth_user_id
       where m.tenant_id = new.tenant_id and m.active and case when u.home_tenant_id = m.tenant_id then u.rto_manager else m.rto_manager end) then
    update public.tenant_memberships set rto_manager = true where tenant_id = new.tenant_id and auth_user_id = new.auth_user_id;
    update public.cms_users set rto_manager = true where auth_user_id = new.auth_user_id and home_tenant_id = new.tenant_id and not rto_manager;
  end if;
  return null;
end $$;
revoke all on function tenancy.first_manager() from public, anon, authenticated;
drop trigger if exists zz_first_manager on public.tenant_memberships;
create trigger zz_first_manager after insert or update of active, role on public.tenant_memberships for each row execute function tenancy.first_manager();

-- organisations that already have an administrator (none but the first one outside the test database)
do $$ declare r record; begin
  for r in select distinct on (m.tenant_id) m.tenant_id, m.auth_user_id from public.tenant_memberships m join public.tenants t on t.id = m.tenant_id join public.cms_users u on u.auth_user_id = m.auth_user_id
    where not t.is_founding and m.active and m.role = 'tenant_admin' order by m.tenant_id, (u.home_tenant_id = m.tenant_id) desc loop
    update public.tenant_memberships set active = active where tenant_id = r.tenant_id and auth_user_id = r.auth_user_id;
  end loop; end $$;
