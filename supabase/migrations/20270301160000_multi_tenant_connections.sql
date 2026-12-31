-- MULTI-TENANT phase 5 (owner 2026-12-31): the outside accounts of an organisation. An account (a Stripe account, a Microsoft 365 organisation) is written here only after the
-- provider itself confirmed it to the server, and belongs to one organisation only: a signed message about the account finds its organisation here, never from a value typed in.
create table if not exists integration_private.verified_accounts (
  provider text not null check (provider in ('stripe', 'microsoft365')),
  account text not null check (account ~ '^[A-Za-z0-9_-]{8,80}$'),
  tenant_id uuid not null references public.tenants(id),
  confirmed boolean not null default false,
  created_by uuid, created_at timestamptz not null default now(), confirmed_at timestamptz,
  primary key (provider, account)
);
comment on table integration_private.verified_accounts is 'Outside accounts confirmed by the provider; one organisation each. confirmed = the last step of the connection is done.';
create unique index if not exists verified_accounts_one on integration_private.verified_accounts(tenant_id, provider);
alter table integration_private.verified_accounts enable row level security;
revoke all on integration_private.verified_accounts from public, anon, authenticated;
insert into tenancy.tables(table_name, kind, owner_column, reason) values ('integration_private.verified_accounts', 'owned', 'tenant_id', 'An RTO''s own outside accounts') on conflict (table_name) do nothing;
select tenancy.attach('integration_private.verified_accounts'), tenancy.protect('integration_private.verified_accounts');
select public.admin_view_attach('integration_private.verified_accounts');

-- Server code only: the account the provider named after the sign-in. Another organisation's account is refused.
create or replace function public.integration_account_set(p_provider text, p_account text, p_confirmed boolean, p_actor uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t uuid := tenancy.ctx(); v uuid;
begin
  if t is null then raise exception 'No organisation' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('verified_account:' || p_provider || ':' || p_account, 0));
  select tenant_id into v from integration_private.verified_accounts where provider = p_provider and account = p_account;
  if v is not null and v <> t then raise exception 'That account is already connected to another organisation.' using errcode = '23505'; end if;
  delete from integration_private.verified_accounts where tenant_id = t and provider = p_provider and account <> p_account;
  insert into integration_private.verified_accounts(provider, account, tenant_id, confirmed, created_by, confirmed_at)
    values (p_provider, p_account, t, coalesce(p_confirmed, false), p_actor, case when p_confirmed then now() end)
    on conflict (provider, account) do update set confirmed = excluded.confirmed or integration_private.verified_accounts.confirmed, confirmed_at = coalesce(integration_private.verified_accounts.confirmed_at, excluded.confirmed_at);
  insert into public.tenant_access_audit(tenant_id, actor, action, target, details) values (t, p_actor, 'outside_account', null, jsonb_build_object('provider', p_provider, 'confirmed', p_confirmed, 'ends', right(p_account, 4)));
end $$;
create or replace function public.integration_account_mine(p_provider text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('account', a.account, 'confirmed', a.confirmed, 'at', a.confirmed_at) from integration_private.verified_accounts a where a.provider = p_provider and a.tenant_id = tenancy.ctx() $$;
create or replace function public.integration_account_drop(p_provider text, p_actor uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from integration_private.verified_accounts where provider = p_provider and tenant_id = tenancy.ctx();
  if found then insert into public.tenant_access_audit(tenant_id, actor, action, target, details) values (tenancy.ctx(), p_actor, 'outside_account', null, jsonb_build_object('provider', p_provider, 'removed', true)); end if;
end $$;
revoke all on function public.integration_account_set(text, text, boolean, uuid), public.integration_account_mine(text), public.integration_account_drop(text, uuid) from public, anon, authenticated;
grant execute on function public.integration_account_set(text, text, boolean, uuid), public.integration_account_mine(text), public.integration_account_drop(text, uuid) to service_role;
insert into tenancy.bypass_functions(function_name, reason) values ('public.integration_account_set', 'sees whether another organisation has the account'), ('public.integration_account_mine', 'server code only, the organisation in hand'), ('public.integration_account_drop', 'server code only, the organisation in hand') on conflict do nothing;

do $$
begin
  -- a signed Stripe message about an account finds the organisation by the confirmed account
  if tenancy.rewrite(array['public.tenant_open'], 'when ''founding'' then select x\.id', 'when ''stripe_account'' then select a.tenant_id into v from integration_private.verified_accounts a where a.provider = ''stripe'' and a.account = p_value and a.confirmed;
      when ''founding'' then select x.id') <> 1
   -- and server code learns the Microsoft organisation that gave its consent
   or tenancy.rewrite(array['public.tenant_open'], '''cricos'', \(select', '''microsoft'', (select a.account from integration_private.verified_accounts a where a.provider = ''microsoft365'' and a.tenant_id = t.id and a.confirmed), ''cricos'', (select') <> 1
   -- an address an Admin types may only be the provider''s own
   or tenancy.rewrite(array['public.rto_service_setting_save'], 'if length\(v_value\) > 20000 then', 'if v_value <> '''' and p_name in (''EF_USI_STS_URL'', ''EF_USI_SERVICE_URL'') and v_value !~* ''^https://([a-z0-9-]+\.)+gov\.au(/|$)'' then raise exception ''Enter the address the USI registry gave you (https, ending in gov.au).'' using errcode = ''22023''; end if;
  if v_value <> '''' and p_name = ''EF_AZURE_DOCUMENT_ENDPOINT'' and v_value !~* ''^https://[a-z0-9-]+\.(cognitiveservices\.azure\.com|api\.cognitive\.microsoft\.com)/?$'' then raise exception ''Enter the address shown in Azure (https://… .cognitiveservices.azure.com).'' using errcode = ''22023''; end if;
  if v_value <> '''' and p_name = ''EF_USI_ENVIRONMENT'' and v_value not in (''test'', ''production'') then raise exception ''Enter test or production.'' using errcode = ''22023''; end if;
  if v_value <> '''' and p_name = ''EF_DOCUMENT_EXTRACTION_PROVIDER'' and v_value not in (''openai'', ''azure'') then raise exception ''Enter openai or azure.'' using errcode = ''22023''; end if;
  if length(v_value) > 20000 then') <> 1 then
    raise exception 'A function was not found as expected';
  end if;
end $$;
