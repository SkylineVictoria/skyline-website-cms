-- MULTI-TENANT: what a web address shows before sign-in (its RTO, never another), the organisations one person belongs to, and the safe address check of the desktop app.
-- rules-register: MULTI-TENANT

-- A picture anyone may see: an https address, or a page file of the website. Anything else is left out.
create or replace function tenancy.public_picture(p text) returns text language sql immutable set search_path = '' as $$
  select case when p ~ '^(https://|/[^/\\])' and length(p) < 2000 then p else '' end $$;
revoke all on function tenancy.public_picture(text) from public, anon, authenticated;

create or replace function public.rto_profile() returns jsonb language plpgsql stable security definer set search_path = '' as $$
-- The one thing the website asks first. The RTO comes from the page's own address; a switched-off RTO answers only that, an unknown address nothing.
declare t public.tenants; s public.cms_settings; v_footer integer; v uuid := tenancy.ctx();
begin
  if v is null then
    if exists (select 1 from public.tenant_domains d join public.tenants x on x.id = d.tenant_id where d.hostname = tenancy.request_host() and d.verified_at is not null and x.status <> 'active') then
      return jsonb_build_object('inactive', true);
    end if;
    return null;
  end if;
  select * into t from public.tenants where id = v;
  select * into s from public.cms_settings where tenant_id = v order by id limit 1;
  select f.id into v_footer from public.cms_footer f where f.tenant_id = v order by f.id limit 1;
  return jsonb_build_object('id', t.id, 'founding', t.is_founding, 'name', t.name, 'short', t.short_name, 'prefix', t.number_prefix, 'emailDomain', t.email_domain, 'website', t.website,
    'mainHost', tenancy.main_host(t.id), 'legalName', coalesce(s.legal_name, ''), 'rto', coalesce(s.rto, ''), 'cricos', coalesce(s.cricos, ''), 'abn', coalesce(s.abn, ''), 'phone', coalesce(s.phone, ''),
    'email', coalesce(s.email, ''), 'admissionsEmail', coalesce(s.admissions_email, ''), 'address', coalesce(s.address, ''), 'state', coalesce(t.details->>'state', case when t.is_founding then 'VIC' end),
    'timezone', coalesce(nullif(s.timezone, ''), 'Australia/Melbourne'), 'logo', tenancy.public_picture(s.logo), 'favicon', tenancy.public_picture(s.favicon),
    'primary', s.primary_color, 'accent', s.accent_color, 'settingsId', s.id, 'footerId', v_footer);
end $$;

create or replace function public.rto_by_address(p_address text) returns jsonb language sql stable security definer set search_path = '' as $$
  -- For the desktop app's first start: only a checked address of an active RTO is answered, with what its website shows anyone.
  select jsonb_build_object('name', t.name, 'address', d.hostname, 'logo', tenancy.public_picture((select s.logo from public.cms_settings s where s.tenant_id = t.id order by s.id limit 1)))
    from public.tenant_domains d join public.tenants t on t.id = d.tenant_id
   where d.hostname = lower(btrim(p_address)) and d.verified_at is not null and t.status = 'active' $$;

create or replace function public.my_organisations() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'host', tenancy.main_host(t.id), 'here', t.id = tenancy.ctx(),
      'logo', tenancy.public_picture((select s.logo from public.cms_settings s where s.tenant_id = t.id order by s.id limit 1))) order by t.name), '[]'::jsonb)
    from public.tenants t
   where auth.uid() is not null and t.status = 'active' and tenancy.main_host(t.id) is not null and public.admin_view_current() is null and (
     exists (select 1 from public.tenant_memberships m where m.tenant_id = t.id and m.auth_user_id = auth.uid() and m.active)
     or exists (select 1 from public.portal_profiles p join public.agency_memberships m on m.user_id = p.id where p.auth_user_id = auth.uid() and p.status = 'Active' and m.tenant_id = t.id and m.status = 'Active')
     or exists (select 1 from hr.staff_profiles s where s.tenant_id = t.id and s.auth_user_id = auth.uid() and s.status = 'active')) $$;

revoke all on function public.rto_profile(), public.rto_by_address(text), public.my_organisations() from public, anon, authenticated;
grant execute on function public.rto_profile(), public.rto_by_address(text) to anon, authenticated, service_role, tenant_definer;
grant execute on function public.my_organisations() to authenticated, tenant_definer;
insert into tenancy.bypass_functions(function_name, reason) values
  ('public.rto_profile', 'What an address shows before sign-in: only its own RTO'), ('public.rto_by_address', 'The desktop app checks an address: name, address and logo only'), ('public.my_organisations', 'The person''s own memberships')
  on conflict do nothing;

-- Opening another organisation is written in the same sign-in log.
alter table public.account_password_events drop constraint account_password_events_event_check;
alter table public.account_password_events add constraint account_password_events_event_check check (event = any (array['changed', 'set', 'wrong', 'reset_asked', 'reset_sent', 'organisation_opened']));
CREATE OR REPLACE FUNCTION public.account_password_note(p_user uuid, p_event text, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 insert into public.account_password_events(auth_user_id, event, actor) values (p_user, p_event, coalesce(p_actor, p_user));
 if p_event <> 'organisation_opened' then delete from public.account_password_tickets t where t.auth_user_id = p_user; end if;
 if p_event <> 'wrong' then
  insert into public.cms_activity_log(id, "user", action, item, area, at) values ('pw-' || gen_random_uuid(), public.account_person_name(coalesce(p_actor, p_user)),
   case p_event when 'changed' then 'Changed their password' when 'set' then 'Chose a new password' when 'reset_asked' then 'Asked for a password reset link' when 'organisation_opened' then 'Opened another organisation' else 'Sent a password reset link' end,
   public.account_person_name(p_user), 'Password and sign-in', clock_timestamp());
 end if;
end $function$;
