-- MULTI-TENANT (owner 2026-12-31): somebody who left one organisation can be invited by another: their login works again there, and their place at the
-- first one stays switched off (before, they were told they were added but could not get in). A change to a person's account never makes them a member
-- of an organisation by itself; joining is its own step.
-- // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): who belongs to which organisation; fixed safety rules.
CREATE OR REPLACE FUNCTION tenancy.person_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := tenancy.ctx();
begin
  if tg_op = 'INSERT' then new.home_tenant_id := coalesce(new.home_tenant_id, c); end if;
  if tg_op = 'UPDATE' and old.home_tenant_id is not null and coalesce(current_setting('tenancy.move_home', true), '') <> 'on' then new.home_tenant_id := old.home_tenant_id; end if;
  if tg_op = 'UPDATE' and tg_table_name = 'cms_users' and c is not null and old.home_tenant_id is distinct from c and not (old.home_tenant_id is null and tenancy.is_founding())
     and (to_jsonb(new) -> 'rto_manager') is distinct from (to_jsonb(old) -> 'rto_manager') then
    update public.tenant_memberships set rto_manager = coalesce((to_jsonb(new) ->> 'rto_manager')::boolean, false) where auth_user_id = old.auth_user_id and tenant_id = c;
    new := jsonb_populate_record(new, jsonb_build_object('rto_manager', to_jsonb(old) -> 'rto_manager'));
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'cms_users' and c is not null and exists (
     select 1 from public.tenant_memberships m where m.auth_user_id = old.auth_user_id and m.tenant_id <> c) then
    if (to_jsonb(new) ->> 'role') is distinct from (to_jsonb(old) ->> 'role') or new.email is distinct from old.email then
      raise exception 'This person also works for another organisation. Ask the platform team to change their role or email.' using errcode = '42501';
    end if;
    if (to_jsonb(new) ->> 'status') is distinct from (to_jsonb(old) ->> 'status') and coalesce(current_setting('tenancy.rejoin', true), '') <> 'on' then
      update public.tenant_memberships set active = (to_jsonb(new) ->> 'status') = 'Active' where auth_user_id = old.auth_user_id and tenant_id = c;
      new := jsonb_populate_record(new, jsonb_build_object('status', to_jsonb(old) ->> 'status'));
    end if;
  end if;
  return new;
end $function$;
CREATE OR REPLACE FUNCTION tenancy.person_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := coalesce(tenancy.ctx(), new.home_tenant_id);
begin
  if new.auth_user_id is null then return null; end if;
  if tg_op = 'UPDATE' and new.role is distinct from old.role then
    update public.tenant_memberships m set role = tenancy.level_of(new.role) where m.auth_user_id = new.auth_user_id and m.tenant_id is distinct from c and m.role <> tenancy.level_of(new.role);
  end if;
  if c is null then return null; end if;
  -- a change to somebody's account never makes them a member somewhere new: joining is its own step (staff_join_here, an invitation)
  if tg_op = 'UPDATE' and exists (select 1 from public.tenant_memberships m where m.auth_user_id = new.auth_user_id)
     and not exists (select 1 from public.tenant_memberships m where m.auth_user_id = new.auth_user_id and m.tenant_id = c) then return null; end if;
  insert into public.tenant_memberships(tenant_id, auth_user_id, role, active)
  values (c, new.auth_user_id, tenancy.level_of(new.role), new.status = 'Active')
  on conflict (tenant_id, auth_user_id) do update set role = excluded.role, active = case when tg_op = 'UPDATE' and old.status = new.status then tenant_memberships.active else excluded.active end;
  return null;
end $function$;
CREATE OR REPLACE FUNCTION public.staff_join_here(p_email text, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := tenancy.ctx(); u public.cms_users;
begin
  if v is null then raise exception 'No organisation' using errcode = '42501'; end if;
  select c.* into u from public.cms_users c where lower(c.email) = lower(btrim(p_email)) and c.auth_user_id is not null limit 1;
  if u.id is null or not exists (select 1 from public.tenant_memberships m where m.auth_user_id = u.auth_user_id and m.tenant_id <> v) then return jsonb_build_object('found', false); end if;
  if u.role <> p_role then return jsonb_build_object('found', true, 'error', format('This person already signs in to Skyline as %s. One email keeps one role everywhere, so add them as %s.', case u.role when 'Admin' then 'an Admin' else 'an Editor' end, case u.role when 'Admin' then 'an Admin' else 'an Editor' end)); end if;
  insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values (v, u.auth_user_id, case u.role when 'Admin' then 'tenant_admin' when 'Editor' then 'editor' else 'viewer' end, true)
    on conflict (tenant_id, auth_user_id) do update set active = true, role = excluded.role;
  -- Somebody who left their last organisation: the login works again, here only; their place at the other one stays switched off.
  if u.status <> 'Active' then
    perform set_config('tenancy.rejoin', 'on', true);
    update public.cms_users set status = 'Active' where id = u.id;
    perform set_config('tenancy.rejoin', '', true);
  end if;
  perform tenancy.platform_note(v, 'member_joined', jsonb_build_object('email', u.email, 'role', u.role));
  return jsonb_build_object('found', true, 'id', u.id, 'authUserId', u.auth_user_id);
end $function$;
select tenancy.hand_over();
