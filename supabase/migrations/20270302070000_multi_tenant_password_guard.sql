-- MULTI-TENANT: a new password is refused for an inactive login and in Switch view, also when it goes straight to the sign-in service. That service
-- names no organisation, so the three questions behind the rule (is every login of this person off, is a Switch view open, is this a viewing test
-- login) are asked over all organisations. They answer yes or no only, and nobody can call them but the system itself.
-- rules-register: none the rule itself is unchanged (a login that is off, or a Switch view, cannot change a password)
insert into tenancy.bypass_functions(function_name, reason) values
 ('public.account_inactive', 'the sign-in service names no organisation; answers yes or no about one person, callable by the system only'),
 ('public.account_switch_open', 'the sign-in service names no organisation; answers yes or no about one person, callable by the system only'),
 ('public.account_is_view_test', 'the sign-in service names no organisation; answers yes or no about one person, callable by the system only')
on conflict (function_name) do nothing;
alter function public.account_inactive(uuid) owner to postgres;
alter function public.account_switch_open(uuid) owner to postgres;
alter function public.account_is_view_test(uuid) owner to postgres;
revoke all on function public.account_inactive(uuid), public.account_switch_open(uuid), public.account_is_view_test(uuid) from public, anon, authenticated, service_role;
grant execute on function public.account_inactive(uuid), public.account_switch_open(uuid), public.account_is_view_test(uuid) to tenant_definer;
-- The viewing test logins of every organisation count, not only those of the organisation being asked about (their addresses: public.admin_view_email).
create or replace function public.account_is_view_test(p_user uuid) returns boolean language sql stable security definer set search_path = '' as $f$
 select exists (select 1 from tenancy.auth_users u cross join (values ('student'), ('agent'), ('staff')) k(kind) cross join public.tenants t
  where u.id = p_user and lower(u.email) = lower('view-' || k.kind || case when t.is_founding then '' else '-' || t.slug end || '@blackhole.postmarkapp.com'));
$f$;
