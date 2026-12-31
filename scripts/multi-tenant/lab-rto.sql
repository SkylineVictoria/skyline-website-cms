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
-- A new RTO starts with the rule values of the live site; the browser tests expect the lab's own (the ones the migrations set for the first RTO).
-- A new RTO starts in testing mode (nothing leaves); the lab's mail goes to a mock, as for the first RTO.
update public.comms_testing_mode set enabled = false where tenant_id = (select id from public.tenants where slug = :'slug');
begin; set local session_replication_role = replica;
update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', x.definition -> 'value')
  from public.business_rules r, public.business_rules o, public.tenants f, public.business_rule_versions x
  where r.id = v.rule_id and r.tenant_id = (select id from public.tenants where slug = :'slug') and f.is_founding and f.id <> r.tenant_id and o.tenant_id = f.id and o.identifier = r.identifier
    and x.rule_id = o.id and x.state = 'published' and x.version = (select max(y.version) from public.business_rule_versions y where y.rule_id = o.id and y.state = 'published')
    and r.identifier in ('hrms.applicant_document_checklist', 'admissions.application_required_documents', 'students.auto_placement_application_states', 'security.portal_mfa_optional', 'admissions.document_uploads_per_hour');
commit;
select d.hostname, t.slug from public.tenant_domains d join public.tenants t on t.id = d.tenant_id where d.hostname = '127.0.0.1';
