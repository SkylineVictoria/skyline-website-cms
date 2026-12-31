-- MULTI-TENANT: what an Edge Function needs to know about the RTO of a request, each RTO's own service settings, and the RTO's own web address in links.
-- rules-register: MULTI-TENANT

alter table public.tenant_domains add column if not exists is_primary boolean not null default false;
comment on column public.tenant_domains.is_primary is 'The address used in the RTO''s emails and links.';
create unique index if not exists tenant_domains_one_primary on public.tenant_domains(tenant_id) where is_primary;
update public.tenant_domains set is_primary = true where hostname = 'skyline-website-cms.vercel.app' and tenant_id = (select id from public.tenants where is_founding);

create or replace function tenancy.main_host(p_tenant uuid) returns text language sql stable security definer set search_path = '' as $$
  select d.hostname from public.tenant_domains d where d.tenant_id = p_tenant and d.verified_at is not null order by d.is_primary desc, d.hostname limit 1 $$;
revoke all on function tenancy.main_host(uuid) from public, anon, authenticated; grant execute on function tenancy.main_host(uuid) to tenant_definer, tenant_service, service_role;
-- Links made in the database use the RTO's own address. With no RTO in hand the answer is an address that cannot work, never SLIT's.
create or replace function public.main_site_host() returns text language sql stable security definer set search_path = '' as $$ select coalesce(tenancy.main_host(tenancy.ctx()), 'address-not-set.invalid') $$;

-- Service settings of an RTO other than the first (the first one's are kept on the server, as before). Values are in the vault; only server work reads them.
create table if not exists integration_private.rto_settings (
  tenant_id uuid not null references public.tenants(id), name text not null check (name ~ '^(EF|OPENAI)_[A-Z0-9_]{3,60}$'), vault_id uuid not null, updated_at timestamptz not null default now(), updated_by uuid,
  primary key (tenant_id, name));
comment on table integration_private.rto_settings is 'Which service settings an RTO has saved; the values are in the vault.';
insert into tenancy.tables(table_name, kind, owner_column, reason) values ('integration_private.rto_settings', 'owned', 'tenant_id', 'An RTO''s own service settings') on conflict (table_name) do nothing;
select tenancy.attach('integration_private.rto_settings'), tenancy.protect('integration_private.rto_settings');
revoke all on integration_private.rto_settings from public, anon, authenticated;

create or replace function tenancy.setting_names() returns table (name text, service text, label text, secret boolean) language sql immutable set search_path = '' as $$ values
  ('EF_POSTMARK_SERVER_TOKEN','email','Postmark server token',true), ('EF_HR_EMAIL_FROM','email','Sender, e.g. College <noreply@college.edu.au>',false), ('EF_HR_ADMIN_NOTIFY_TO','email','Address for notices to the office',false),
  ('EF_CLICKSEND_USERNAME','sms','ClickSend user name',false), ('EF_CLICKSEND_API_KEY','sms','ClickSend API key',true), ('EF_CLICKSEND_SENDER_ID','sms','Sender name or number',false),
  ('EF_MICROSOFT365_TENANT_ID','microsoft365','Microsoft tenant ID',false), ('EF_MICROSOFT365_CLIENT_ID','microsoft365','App ID',false), ('EF_MICROSOFT365_CLIENT_SECRET','microsoft365','App secret',true),
  ('EF_MICROSOFT365_STUDENT_DOMAIN','microsoft365','Student email domain',false), ('EF_MICROSOFT365_STAFF_DOMAIN','microsoft365','Staff email domain',false), ('EF_MICROSOFT365_STUDENT_SKU','microsoft365','Student licence',false),
  ('EF_MICROSOFT365_STAFF_SKU','microsoft365','Staff licence',false), ('EF_MICROSOFT365_USAGE_LOCATION','microsoft365','Usage location',false), ('EF_MICROSOFT365_WELCOME_SENDER','microsoft365','Mailbox that sends the welcome email',false),
  ('EF_MICROSOFT365_GROUPS_STUDENT','microsoft365','Groups for students',false), ('EF_MICROSOFT365_GROUPS_STAFF','microsoft365','Groups for staff',false),
  ('EF_SHAREPOINT_BACKUP_TENANT_ID','backup','Microsoft tenant ID',false), ('EF_SHAREPOINT_BACKUP_CLIENT_ID','backup','App ID',false), ('EF_SHAREPOINT_BACKUP_CLIENT_SECRET','backup','App secret',true), ('EF_SHAREPOINT_BACKUP_SITE_ID','backup','Site ID',false),
  ('EF_USI_ORG_CODE','usi','Organisation code',false), ('EF_USI_ENVIRONMENT','usi','Environment (test or production)',false), ('EF_USI_KEYSTORE_XML','usi','Machine credential file',true), ('EF_USI_CREDENTIAL_ID','usi','Credential ID',false),
  ('EF_USI_CREDENTIAL_PASSWORD','usi','Credential password',true), ('EF_USI_STS_URL','usi','Sign-in address',false), ('EF_USI_SERVICE_URL','usi','Service address',false),
  ('OPENAI_API_KEY','reading','OpenAI API key',true), ('OPENAI_DOCUMENT_MODEL','reading','OpenAI model for documents',false), ('EF_DOCUMENT_EXTRACTION_PROVIDER','reading','Document reader (openai or azure)',false),
  ('EF_AZURE_DOCUMENT_ENDPOINT','reading','Azure address',false), ('EF_AZURE_DOCUMENT_API_KEY','reading','Azure key',true), ('EF_AZURE_DOCUMENT_MODEL','reading','Azure model',false),
  ('EF_GOOGLE_MAPS_KEY','maps','Google Maps key',true), ('EF_ADDRESS_SEARCH_GEOSCAPE_KEY','maps','Geoscape key',true) $$;

create or replace function public.rto_service_settings() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.cms_is_admin() then raise exception 'Only an Admin can see the service settings.' using errcode = '42501'; end if;
  return jsonb_build_object('keptOnServer', tenancy.is_founding(), 'settings', (select jsonb_agg(jsonb_build_object('name', n.name, 'service', n.service, 'label', n.label, 'secret', n.secret, 'saved', s.name is not null, 'updatedAt', s.updated_at))
    from tenancy.setting_names() n left join integration_private.rto_settings s on s.name = n.name));
end $$;
create or replace function public.rto_service_setting_save(p_name text, p_value text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid; t uuid := tenancy.ctx(); v_value text := btrim(coalesce(p_value, ''));
begin
  if not public.cms_is_admin() or t is null then raise exception 'Only an Admin can change the service settings.' using errcode = '42501'; end if;
  if (select is_founding from public.tenants where id = t) then raise exception 'These settings are kept on the server for this organisation.' using errcode = '42501'; end if;
  if not exists (select 1 from tenancy.setting_names() n where n.name = p_name) then raise exception 'Unknown setting.' using errcode = '22023'; end if;
  if length(v_value) > 20000 then raise exception 'That value is too long.' using errcode = '22023'; end if;
  select vault_id into v from integration_private.rto_settings where tenant_id = t and name = p_name for update;
  if v_value = '' then
    delete from integration_private.rto_settings where tenant_id = t and name = p_name; delete from vault.secrets where id = v;
  elsif v is null then
    insert into integration_private.rto_settings(tenant_id, name, vault_id, updated_by) values (t, p_name, vault.create_secret(v_value, 'rto:' || t || ':' || p_name), auth.uid());
  else
    perform vault.update_secret(v, v_value); update integration_private.rto_settings set updated_at = now(), updated_by = auth.uid() where tenant_id = t and name = p_name;
  end if;
  insert into public.tenant_access_audit(tenant_id, actor, action, target, details) values (t, auth.uid(), 'service_setting', null, jsonb_build_object('name', p_name, 'saved', v_value <> ''));
  return jsonb_build_object('name', p_name, 'saved', v_value <> '');
end $$;
revoke all on function public.rto_service_settings(), public.rto_service_setting_save(text, text) from public, anon; grant execute on function public.rto_service_settings(), public.rto_service_setting_save(text, text) to authenticated;

-- One question an Edge Function asks at the start: which active RTO is this, by id, by web address, or by something only that RTO has.
create or replace function public.tenant_open(p_kind text, p_value text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.tenants; v uuid;
begin
  if coalesce(p_value, '') = '' and p_kind <> 'founding' then return null; end if;
  begin
    case p_kind
      when 'id' then v := p_value::uuid;
      when 'host' then select d.tenant_id into v from public.tenant_domains d where d.hostname = lower(btrim(p_value)) and d.verified_at is not null;
      when 'device' then select s.tenant_id into v from hr.att_devices d join hr.staff_profiles s on s.id = d.profile_id where d.token_hash = p_value;
      when 'connection' then select c.tenant_id into v from public.integration_connections c where c.id = p_value::uuid;
      when 'founding' then select x.id into v from public.tenants x where x.is_founding;
      else return null; end case;
  exception when invalid_text_representation then return null; end;
  select * into t from public.tenants where id = v;
  if t.id is null then return null; end if;
  if t.status <> 'active' then return jsonb_build_object('id', t.id, 'inactive', true, 'hosts', '[]'::jsonb, 'env', '{}'::jsonb); end if;
  return jsonb_build_object('id', t.id, 'founding', t.is_founding, 'name', t.name, 'short', t.short_name, 'prefix', t.number_prefix, 'emailDomain', t.email_domain, 'website', t.website, 'mainHost', tenancy.main_host(t.id),
    'hosts', (select coalesce(jsonb_agg(d.hostname), '[]'::jsonb) from public.tenant_domains d where d.tenant_id = t.id and d.verified_at is not null),
    'env', case when t.is_founding then '{}'::jsonb else (select coalesce(jsonb_object_agg(s.name, x.decrypted_secret), '{}'::jsonb) from integration_private.rto_settings s join vault.decrypted_secrets x on x.id = s.vault_id where s.tenant_id = t.id) end);
end $$;
/* Which RTOs own these social accounts (a message from Meta can be about several pages). */
create or replace function public.tenant_social_owners(p_external text[]) returns table (external_id text, tenant_id uuid) language sql stable security definer set search_path = '' as $$
  select a.external_id, a.tenant_id from public.social_accounts a join public.tenants t on t.id = a.tenant_id and t.status = 'active' where a.external_id = any(p_external) $$;
revoke all on function public.tenant_open(text, text), public.tenant_social_owners(text[]) from public, anon, authenticated; grant execute on function public.tenant_open(text, text), public.tenant_social_owners(text[]) to service_role;
-- Sign-in accounts are shared by the RTOs. What server work of one RTO may do to them is asked here (rto-auth-mail.ts).
create or replace function public.tenant_login_elsewhere(p_tenant uuid, p_user uuid, p_email text) returns boolean language plpgsql security definer set search_path = '' as $$
declare v uuid := p_user;
begin
  if v is null and coalesce(p_email, '') <> '' then select u.id into v from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1; end if;
  if v is null then return false; end if;
  perform tenancy.set_ctx(p_tenant);
  return tenancy.used_elsewhere(v);
end $$;
create or replace function public.tenant_logins_shown(p_tenant uuid, p_users uuid[]) returns uuid[] language plpgsql security definer set search_path = '' as $$
begin
  perform tenancy.set_ctx(p_tenant);
  return array(select u from unnest(p_users) u where tenancy.known_here(u) or (tenancy.is_founding() and not tenancy.used_elsewhere(u)));
end $$;
revoke all on function public.tenant_login_elsewhere(uuid, uuid, text), public.tenant_logins_shown(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.tenant_login_elsewhere(uuid, uuid, text), public.tenant_logins_shown(uuid, uuid[]) to service_role;

-- Switch view: each RTO has its own test people, so one test login never belongs to two RTOs. SLIT keeps its addresses.
create or replace function public.admin_view_email(p_kind text) returns text language sql stable security definer set search_path = '' as $$
  select 'view-' || p_kind || coalesce((select '-' || t.slug from public.tenants t where t.id = tenancy.ctx() and not t.is_founding), '') || '@blackhole.postmarkapp.com' where p_kind in ('student', 'agent', 'staff') $$;

-- "Only accounts of our own domain on the direct business": the domain is the RTO's own.
create or replace function tenancy.own_mail_pattern() returns text language sql stable security definer set search_path = '' as $$
  select '@' || regexp_replace(coalesce((select nullif(t.email_domain, '') from public.tenants t where t.id = tenancy.ctx()), 'invalid'), '([.+*?^$()\[\]{}|\\-])', '\\\1', 'g') || '$' $$;
revoke all on function tenancy.own_mail_pattern() from public; grant execute on function tenancy.own_mail_pattern() to tenant_definer, tenant_service, authenticated, service_role;
select tenancy.rewrite(array['public.admin_agent_rows','public.admin_agent_activate','public.portal_invitation_create'], $p$'@slit\\\.edu\\\.au\$'$p$, 'tenancy.own_mail_pattern()');
insert into tenancy.bypass_functions values ('public.tenant_login_elsewhere', 'asks about sign-ins at every RTO'), ('public.tenant_logins_shown', 'asks about sign-ins at every RTO'), ('public.admin_view_email', 'the RTO''s own test people'), ('public.tenant_open', 'finds the RTO of a request for server code'), ('public.tenant_social_owners', 'finds the RTOs of social accounts for server code'),
  ('public.rto_service_setting_save', 'writes the vault'), ('public.main_site_host', 'the RTO''s own web address') on conflict (function_name) do nothing;
select tenancy.hand_over();
notify pgrst, 'reload schema';
