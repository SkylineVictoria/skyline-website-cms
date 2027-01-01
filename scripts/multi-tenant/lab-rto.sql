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
-- The browser tests prepare their records as this role: row security holds it to the RTO, and in the lab it may write every table.
do $r$ begin if not exists (select 1 from pg_roles where rolname = 'lab_rto') then create role lab_rto nologin inherit in role tenant_definer; grant lab_rto to postgres; end if; end $r$;
grant all on all tables in schema public, hr, skyline_private, integration_private, lms_allocation_private to lab_rto; grant usage, select on all sequences in schema public, hr, skyline_private, integration_private, lms_allocation_private to lab_rto;
grant usage on schema public, hr, skyline_private, integration_private, lms_allocation_private, tenancy, auth, extensions to lab_rto; grant select on auth.users to lab_rto;
grant execute on all functions in schema public, hr, skyline_private, integration_private, lms_allocation_private, tenancy to lab_rto;
-- One place to work: a job form needs it.
insert into hr.locations(tenant_id, name) select t.id, 'E2E Campus' from public.tenants t where t.slug = :'slug' and not t.is_founding and not exists (select 1 from hr.locations l where l.tenant_id = t.id);
-- Its documents print its own details (made up).
select set_config('app.tenant_id', id::text, false) from public.tenants where slug = :'slug' \g /dev/null
update public.cms_settings c set legal_name = t.name || ' Pty Ltd', abn = '11 111 111 111', rto = '99909', cricos = '09999Z', phone = '02 5550 1200', email = 'info@' || t.email_domain,
  website = 'https://' || t.email_domain, address = '12 Wharf Road, Newcastle NSW 2300' from public.tenants t where t.id = c.tenant_id and t.slug = :'slug' and not t.is_founding;
-- One time zone everywhere: its settings say what its rule says, as the live system keeps them.
update public.cms_settings c set timezone = public.institution_tz_raw() where c.tenant_id = current_setting('app.tenant_id')::uuid and c.timezone is distinct from public.institution_tz_raw();
update hr.settings s set timezone = public.institution_tz_raw() where s.tenant_id = current_setting('app.tenant_id')::uuid and s.timezone is distinct from public.institution_tz_raw();
select set_config('app.tenant_id', '', false) \g /dev/null
-- Its emails go out from its own address, as an RTO sets it in Communications.
insert into public.notification_sender_domains(tenant_id, domain, note) select t.id, t.email_domain, 'Lab' from public.tenants t
  where t.slug = :'slug' and not t.is_founding and not exists (select 1 from public.notification_sender_domains d where d.tenant_id = t.id);
insert into public.notification_sender_settings(tenant_id, from_email, from_name) select t.id, 'noreply@' || t.email_domain, t.name from public.tenants t
  where t.slug = :'slug' and not t.is_founding and not exists (select 1 from public.notification_sender_settings s where s.tenant_id = t.id);
-- The lab holds Victoria's public holidays only, and the HR tests look for them.
update hr.settings set state = 'VIC' where tenant_id = (select id from public.tenants where slug = :'slug');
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
