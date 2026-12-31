-- Lab only (never on a hosted project): makes a second RTO and gives it the lab's own address, so the browser tests run as that RTO.
-- psql -v slug=harbour -v name='Harbour College' -v short=Harbour -v prefix=HBR -v state=NSW -f lab-rto.sql ; -v slug=slit puts the address back.
select set_config('lab.slug', :'slug', false), set_config('lab.name', :'name', false), set_config('lab.short', :'short', false), set_config('lab.prefix', :'prefix', false), set_config('lab.state', :'state', false);
do $$ declare t uuid; s text := current_setting('lab.slug'); begin
  if not exists (select 1 from public.tenant_domains where hostname = '127.0.0.1') then raise exception 'This is not a lab: 127.0.0.1 is not an address here.'; end if;
  select id into t from public.tenants where slug = s;
  if t is null then
    insert into public.tenants(slug, name, short_name, number_prefix, email_domain, status, setup_state, details)
      values (s, current_setting('lab.name'), current_setting('lab.short'), current_setting('lab.prefix'), s || '.invalid', 'inactive', 'new', jsonb_build_object('state', current_setting('lab.state'))) returning id into t;
    perform tenancy.provision(t); perform tenancy.work_in(t); set constraints public.studio_item_has_version immediate; set constraints public.studio_item_has_version deferred; perform tenancy.work_in(null); update public.tenants set status = 'active' where id = t;
  end if;
  update public.tenant_domains set tenant_id = t where hostname in ('127.0.0.1', 'localhost');
end $$;
select d.hostname, t.slug from public.tenant_domains d join public.tenants t on t.id = d.tenant_id where d.hostname = '127.0.0.1';
