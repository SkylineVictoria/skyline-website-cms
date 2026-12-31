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
-- The attendance tests know one office, "Melbourne", with the first RTO's hours, breaks and place.
begin; set local session_replication_role = replica;
insert into hr.att_divisions(id, tenant_id, name, state, address, is_active) select gen_random_uuid(), t.id, 'Melbourne', 'VIC', '', true from public.tenants t
  where t.slug = :'slug' and not t.is_founding and not exists (select 1 from hr.att_divisions d where d.tenant_id = t.id and d.name = 'Melbourne');
insert into hr.att_rules(tenant_id, scope, scope_id, starts_on, rules, id) overriding system value
  select t.id, 'division', d.id, date '2026-12-01', x.rules, nextval(pg_get_serial_sequence('hr.att_rules', 'id')) from public.tenants t join hr.att_divisions d on d.tenant_id = t.id and d.name = 'Melbourne',
    lateral (select r.rules || '{"outside": "block"}' as rules from hr.att_rules r join public.tenants f on f.id = r.tenant_id and f.is_founding where r.scope = 'division' order by r.id limit 1) x
  where t.slug = :'slug' and not t.is_founding and not exists (select 1 from hr.att_rules r where r.scope_id = d.id);
commit;
begin; set local session_replication_role = replica;
update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', x.definition -> 'value')
  from public.business_rules r, public.business_rules o, public.tenants f, public.business_rule_versions x
  where r.id = v.rule_id and r.tenant_id = (select id from public.tenants where slug = :'slug') and f.is_founding and f.id <> r.tenant_id and o.tenant_id = f.id and o.identifier = r.identifier
    and x.rule_id = o.id and x.state = 'published' and x.version = (select max(y.version) from public.business_rule_versions y where y.rule_id = o.id and y.state = 'published')
    and r.identifier in ('hrms.applicant_document_checklist', 'admissions.application_required_documents', 'students.auto_placement_application_states', 'security.portal_mfa_optional', 'admissions.document_uploads_per_hour');
commit;
select d.hostname, t.slug from public.tenant_domains d join public.tenants t on t.id = d.tenant_id where d.hostname = '127.0.0.1';
