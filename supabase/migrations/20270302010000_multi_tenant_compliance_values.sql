-- MULTI-TENANT: the compliance values of 2026-12-31 for several RTOs. The regulator's part of a value (its name, default, legal limit, source and what
-- uses it) is one shared list; the number an RTO works with, whether it checked it, whether it removed it and which of its policies depend on it are
-- the RTO's own. The counts of the overview, the calendar and the due dates read the RTO in hand, as every function does.
-- rules-register: MULTI-TENANT

-- 1. The links obey the same ownership rules as every table (nothing changes where the earlier migrations already did this).
select tenancy.attach('public.compliance_setting_policies');
select tenancy.protect('public.compliance_setting_policies');
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.compliance_setting_policies'::regclass and contype = 'f' and confrelid = 'public.compliance_settings'::regclass) then
    alter table public.compliance_setting_policies add constraint compliance_setting_policies_setting_key_fkey
      foreign key (tenant_id, setting_key) references public.compliance_settings(tenant_id, key) on delete cascade;
  end if;
end $$;

-- 2. The regulator's part, once for all RTOs.
create table if not exists public.compliance_value_defaults (
  key text primary key, label text not null, area text not null, value_type text not null, unit text, help text,
  default_value jsonb not null, limit_kind text, limit_value numeric, source text, source_url text, used_by text,
  updated_at timestamptz not null default now(),
  check ((limit_kind is null and limit_value is null) or (limit_kind in ('max', 'min') and limit_value is not null and value_type in ('integer', 'number')))
);
comment on table public.compliance_value_defaults is 'MULTI-TENANT: the regulator''s default, legal limit and source of each compliance value, the same for every RTO. Changed only by a migration of the platform; a change reaches every RTO and asks each to check the value again.';
insert into tenancy.tables(table_name, kind, reason) values ('public.compliance_value_defaults', 'shared', 'The regulator''s defaults and legal limits, the same for every RTO') on conflict (table_name) do nothing;
select tenancy.protect('public.compliance_value_defaults');
select public.admin_view_attach('public.compliance_value_defaults');
revoke all on table public.compliance_value_defaults from public, anon, authenticated, service_role, tenant_service;
grant select on table public.compliance_value_defaults to service_role;

insert into public.compliance_value_defaults(key, label, area, value_type, unit, help, default_value, limit_kind, limit_value, source, source_url, used_by)
select s.key, s.label, s.area, s.value_type, s.unit, s.help, coalesce(s.default_value, s.value), s.limit_kind, s.limit_value, s.source, s.source_url, s.used_by
  from public.compliance_settings s join public.tenants t on t.id = s.tenant_id where t.is_founding
on conflict (key) do nothing;

-- A new RTO starts with every value at the regulator's default, still to be checked by a person there.
create or replace function tenancy.compliance_defaults_sync() returns void language plpgsql set search_path = '' as $$
begin
  delete from tenancy.defaults where table_name = 'public.compliance_settings';
  insert into tenancy.defaults(sort, table_name, row)
  select (select coalesce(max(x.sort), 0) from tenancy.defaults x) + row_number() over (order by d.key), 'public.compliance_settings',
         (to_jsonb(d) - 'updated_at') || jsonb_build_object('value', d.default_value, 'needs_verification', true)
    from public.compliance_value_defaults d;
end $$;
revoke all on function tenancy.compliance_defaults_sync() from public, anon, authenticated, service_role, tenant_service;

-- Every RTO has every value of the shared list, with the shared part exactly as it is there.
create or replace function tenancy.compliance_values_fill() returns integer language plpgsql set search_path = '' as $$
declare n integer; m integer;
begin
  insert into public.compliance_settings(tenant_id, key, label, area, value_type, value, default_value, unit, help, needs_verification, limit_kind, limit_value, source, source_url, used_by)
  select t.id, d.key, d.label, d.area, d.value_type, d.default_value, d.default_value, d.unit, d.help, true, d.limit_kind, d.limit_value, d.source, d.source_url, d.used_by
    from public.tenants t cross join public.compliance_value_defaults d
   where not exists (select 1 from public.compliance_settings s where s.tenant_id = t.id and s.key = d.key);
  get diagnostics n = row_count;
  update public.compliance_settings s set label = d.label, area = d.area, unit = d.unit, help = d.help, default_value = d.default_value, limit_kind = d.limit_kind,
      limit_value = d.limit_value, source = d.source, source_url = d.source_url, used_by = d.used_by,
      -- a changed default or limit must be looked at by a person of the RTO; its own number is never changed for it
      needs_verification = s.needs_verification or (s.default_value, s.limit_kind, s.limit_value) is distinct from (d.default_value, d.limit_kind, d.limit_value)
    from public.compliance_value_defaults d where d.key = s.key
     and (s.label, s.area, s.unit, s.help, s.default_value, s.limit_kind, s.limit_value, s.source, s.source_url, s.used_by)
         is distinct from (d.label, d.area, d.unit, d.help, d.default_value, d.limit_kind, d.limit_value, d.source, d.source_url, d.used_by);
  get diagnostics m = row_count;
  return n + m;
end $$;
revoke all on function tenancy.compliance_values_fill() from public, anon, authenticated, service_role, tenant_service;

-- An RTO's row cannot say something else about the law than the shared list does.
create or replace function tenancy.compliance_value_shared() returns trigger language plpgsql security definer set search_path = '' as $$
declare d public.compliance_value_defaults;
begin
  select * into d from public.compliance_value_defaults where key = new.key;
  if not found then raise exception 'Add this compliance value to the shared list (compliance_value_defaults) first; every organisation then has it.' using errcode = '23503'; end if;
  if (new.value_type, new.default_value, new.limit_kind, new.limit_value, new.source, new.source_url) is distinct from (d.value_type, d.default_value, d.limit_kind, d.limit_value, d.source, d.source_url) then
    raise exception 'The regulator''s default, limit and source are the same for every organisation and are changed in the shared list only.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function tenancy.compliance_value_shared() from public, anon, authenticated, service_role, tenant_service;
drop trigger if exists a0001_shared_value on public.compliance_settings;
create trigger a0001_shared_value before insert or update on public.compliance_settings for each row execute function tenancy.compliance_value_shared();

create or replace function tenancy.compliance_defaults_changed() returns trigger language plpgsql set search_path = '' as $$
begin perform tenancy.compliance_values_fill(); perform tenancy.compliance_defaults_sync(); return null; end $$;
revoke all on function tenancy.compliance_defaults_changed() from public, anon, authenticated, service_role, tenant_service;
drop trigger if exists zz_every_rto on public.compliance_value_defaults;
create trigger zz_every_rto after insert or update on public.compliance_value_defaults for each statement execute function tenancy.compliance_defaults_changed();
select tenancy.compliance_values_fill(), tenancy.compliance_defaults_sync();

-- 3. The first links of the RTOs that already have policies with these names, as SLIT's were made. Each RTO's Admin changes its own.
insert into public.compliance_setting_policies(tenant_id, setting_key, policy_id)
select p.tenant_id, v.key, p.id from (values
  ('complaints.start_working_days', '%complai%appeal%'), ('cricos.appeal_window_working_days', '%complai%appeal%'),
  ('cricos.appeal_window_working_days', '%deferment%suspension%'), ('cricos.prisms_report_days', '%deferment%suspension%'), ('cricos.prisms_report_days_over_18', '%deferment%suspension%'),
  ('privacy.request_days', 'privacy policy%'), ('privacy.breach_assessment_days', 'privacy policy%'),
  ('cricos.transfer_release_working_days', '%transfer between providers%'), ('cricos.critical_incident_working_days', '%critical incident%'),
  ('cricos.attendance_warning_percent', '%course progress%'), ('cricos.attendance_at_risk_percent', '%course progress%'), ('cricos.progress_nyc_percent', '%course progress%')
) v(key, pattern)
join public.compliance_policies p on lower(p.title) like v.pattern and p.retired_at is null
join public.tenants t on t.id = p.tenant_id and not t.is_founding
join public.compliance_settings s on s.tenant_id = p.tenant_id and s.key = v.key
where not exists (select 1 from public.compliance_setting_policies x where x.tenant_id = p.tenant_id)
on conflict do nothing;

-- 4. The functions of the compliance values run under row security like every other one, in the RTO's own time zone.
select tenancy.rewrite(array['public.compliance_check_facts','public.compliance_cases_times','public.qualification_status_after','public.qualification_daily','public.finance_refund_provider_default_deadline',
    'skyline_private.compliance_calendar_extra','skyline_private.compliance_calendar_build'], 'at\s+time\s+zone\s+''Australia/Melbourne''', 'at time zone tenancy.zone()');
select tenancy.hand_over();
notify pgrst, 'reload schema';
