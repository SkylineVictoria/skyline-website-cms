-- MULTI-TENANT: one sign-in keeps one role at every organisation (owner's decision; docs/multi-tenant/DECISIONS.md rows 5 and 50). Users › Add already
-- refuses another role; the invitation and the membership function did not, and somebody added as an Editor who is an Admin elsewhere was an Admin here too.
-- The membership table itself now refuses it, whatever the way in. A role changed by the platform team is changed at every organisation of the person.
-- rules-register: MULTI-TENANT (fixedRules.ts: one email keeps one role)
create or replace function tenancy.level_of(p_role text) returns text language sql immutable set search_path = '' as $f$
  select case p_role when 'Admin' then 'tenant_admin' when 'Editor' then 'editor' else 'viewer' end $f$;
revoke all on function tenancy.level_of(text) from public, anon, authenticated;

create or replace function tenancy.one_role() returns trigger language plpgsql security definer set search_path = '' as $f$
declare r text;
begin
  if not new.active then return new; end if;
  select c.role into r from public.cms_users c where c.auth_user_id = new.auth_user_id limit 1;
  if r in ('Admin', 'Editor') and new.role <> tenancy.level_of(r) then
    raise exception 'This person already signs in to Skyline as %. One email keeps one role everywhere, so add them as %.', case r when 'Admin' then 'an Admin' else 'an Editor' end, case r when 'Admin' then 'an Admin' else 'an Editor' end
      using errcode = '23514';
  end if;
  return new;
end $f$;
revoke all on function tenancy.one_role() from public, anon, authenticated;
drop trigger if exists aa_one_role on public.tenant_memberships;
create trigger aa_one_role before insert or update of role, active, auth_user_id on public.tenant_memberships for each row execute function tenancy.one_role();

-- the role follows the person: the other organisations' memberships take the new role too (their access stays on or off as it was)
create or replace function tenancy.person_member() returns trigger language plpgsql security definer set search_path = '' as $f$
declare c uuid := coalesce(tenancy.ctx(), new.home_tenant_id);
begin
  if new.auth_user_id is null then return null; end if;
  if tg_op = 'UPDATE' and new.role is distinct from old.role then
    update public.tenant_memberships m set role = tenancy.level_of(new.role) where m.auth_user_id = new.auth_user_id and m.tenant_id is distinct from c and m.role <> tenancy.level_of(new.role);
  end if;
  if c is null then return null; end if;
  insert into public.tenant_memberships(tenant_id, auth_user_id, role, active)
  values (c, new.auth_user_id, tenancy.level_of(new.role), new.status = 'Active')
  on conflict (tenant_id, auth_user_id) do update set role = excluded.role, active = case when tg_op = 'UPDATE' and old.status = new.status then tenant_memberships.active else excluded.active end;
  return null;
end $f$;

-- an invitation says it at once, before the email goes out (asked over all organisations; answers yes or no only, and only to the system)
create or replace function tenancy.other_role(p_email text, p_role text) returns boolean language sql stable security definer set search_path = '' as $f$
  select exists (select 1 from public.cms_users c where lower(c.email) = lower(p_email) and c.auth_user_id is not null and c.role in ('Admin', 'Editor') and tenancy.level_of(c.role) <> p_role) $f$;
revoke all on function tenancy.other_role(text, text) from public, anon, authenticated;
grant execute on function tenancy.other_role(text, text) to tenant_definer;

do $m$
declare d text := pg_get_functiondef('public.tenant_grant_membership(uuid,text,text,boolean)'::regprocedure); a text := '  if coalesce(p_active, true) then'; b text;
begin
  d := replace(d, E'\r', '');
  if position('One email keeps one role' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'tenant_grant_membership: anchor not found once'; end if;
  b := E'  if coalesce(p_active, true) and tenancy.other_role(v_email, p_role) then\n'
    || E'    raise exception ''This person already signs in to Skyline with another role. One email keeps one role everywhere, so invite them with that role.'' using errcode = ''23514'';\n  end if;\n';
  execute replace(d, a, b || a);
end $m$;
