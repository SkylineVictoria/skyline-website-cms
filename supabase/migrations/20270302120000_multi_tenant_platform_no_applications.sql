-- MULTI-TENANT: a platform administrator's account does not open an RTO's applications (decision 15). The tables already refused it;
-- the rules that name the admissions roles (RTO admin and staff) no longer count the platform role either, so the files follow suit.
-- What the platform area does itself (setting up an RTO, its addresses, members and settings) is unchanged.
-- rules-register: MULTI-TENANT
create or replace function public.tenant_has_role(p_tenant uuid, p_roles text[] default array['tenant_admin'::text,'editor'::text,'staff'::text,'viewer'::text]) returns boolean
language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
begin
  -- rule-policy: technical platform-no-applications 2026-12-31 owner (MULTI-TENANT): the admissions roles are the RTO's own people; no configurable value.
  return exists(select 1 from public.tenants where id = p_tenant and status = 'active') and
  ((not (p_roles @> array['tenant_admin','staff'] and p_roles <@ array['tenant_admin','staff']) and public.tenant_is_platform_admin()) or exists(
    select 1 from public.tenant_memberships m
    where m.tenant_id = p_tenant and m.auth_user_id = auth.uid() and m.active and
      case when public.tenant_roles_permission(p_roles) is null then m.role = any (p_roles)
           else m.role = 'tenant_admin' or public.tenant_role_permission(p_tenant, m.role, public.tenant_roles_permission(p_roles)) end));
end
$function$;
