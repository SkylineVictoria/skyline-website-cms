-- MULTI-TENANT isolation: one restrictive policy per table, the older tenant helpers brought to one rule, and every security-definer function
-- handed to a role that row security applies to. A function that forgets the RTO then sees only the RTO of the request.
-- rules-register: MULTI-TENANT

-- 1. People and agencies are shared; an RTO sees those linked to it.
alter table public.cms_users add column if not exists home_tenant_id uuid references public.tenants(id);
update public.cms_users set home_tenant_id = (select id from public.tenants where is_founding) where home_tenant_id is null;
alter table public.portal_profiles add column if not exists home_tenant_id uuid references public.tenants(id);
update public.portal_profiles set home_tenant_id = (select id from public.tenants where is_founding) where home_tenant_id is null;
create index if not exists portal_profiles_home_idx on public.portal_profiles(home_tenant_id);
create index if not exists agency_tenants_tenant_idx on public.agency_tenants(tenant_id, agency_id);
create index if not exists tenant_memberships_user_idx on public.tenant_memberships(auth_user_id);

do $$ declare k record; begin
  for k in select conname from pg_constraint where conrelid = 'public.agency_tenants'::regclass and contype = 'f' and confrelid = 'public.agencies'::regclass loop
    execute format('alter table public.agency_tenants alter constraint %I deferrable initially deferred', k.conname);
  end loop;
end $$;

create or replace view tenancy.my_agencies as select agency_id from public.agency_tenants where tenant_id = (select tenancy.ctx());
create or replace view tenancy.my_people as select auth_user_id, active from public.tenant_memberships where tenant_id = (select tenancy.ctx());
create or replace view tenancy.auth_users as select * from auth.users;
create or replace view tenancy.auth_sessions as select * from auth.sessions;
create or replace view tenancy.auth_identities as select * from auth.identities;
create or replace view tenancy.auth_mfa_factors as select * from auth.mfa_factors;
create or replace view tenancy.auth_mfa_amr_claims as select * from auth.mfa_amr_claims;
create or replace view tenancy.vault_secrets as select * from vault.decrypted_secrets;
revoke all on tenancy.auth_users, tenancy.auth_sessions, tenancy.auth_identities, tenancy.auth_mfa_factors, tenancy.auth_mfa_amr_claims, tenancy.vault_secrets from public, anon, authenticated, service_role, tenant_service;
grant select on tenancy.auth_users, tenancy.auth_sessions, tenancy.auth_identities, tenancy.auth_mfa_factors, tenancy.auth_mfa_amr_claims, tenancy.vault_secrets to tenant_definer;

create or replace function tenancy.agency_here(p uuid) returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin return exists (select 1 from public.agency_tenants a where a.agency_id = p and a.tenant_id = tenancy.ctx()); end $$;
create or replace function tenancy.agency_link() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tenancy.ctx() is not null then
    insert into public.agency_tenants(agency_id, tenant_id, active) values (new.id, tenancy.ctx(), true) on conflict (agency_id, tenant_id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists a0000_tenant on public.agencies;
create trigger a0000_tenant before insert on public.agencies for each row execute function tenancy.agency_link();

-- A login is seen by an RTO it works for. Somebody whose access there is off no longer finds their own login, so every role check says no at once.
create or replace function tenancy.person_link() returns trigger language plpgsql security definer set search_path = '' as $$
declare c uuid := tenancy.ctx();
begin
  if tg_op = 'INSERT' then new.home_tenant_id := coalesce(new.home_tenant_id, c); end if;
  if tg_op = 'UPDATE' and tg_table_name = 'cms_users' and c is not null and exists (
     select 1 from public.tenant_memberships m where m.auth_user_id = old.auth_user_id and m.tenant_id <> c) then
    if (to_jsonb(new) ->> 'role') is distinct from (to_jsonb(old) ->> 'role') or new.email is distinct from old.email then
      raise exception 'This person also works for another organisation. Ask the platform team to change their role or email.' using errcode = '42501';
    end if;
    if (to_jsonb(new) ->> 'status') is distinct from (to_jsonb(old) ->> 'status') then
      update public.tenant_memberships set active = (to_jsonb(new) ->> 'status') = 'Active' where auth_user_id = old.auth_user_id and tenant_id = c;
      new := jsonb_populate_record(new, jsonb_build_object('status', to_jsonb(old) ->> 'status'));
    end if;
  end if;
  return new;
end $$;
create or replace function tenancy.person_member() returns trigger language plpgsql security definer set search_path = '' as $$
declare c uuid := coalesce(tenancy.ctx(), new.home_tenant_id);
begin
  if new.auth_user_id is null or c is null then return null; end if;
  insert into public.tenant_memberships(tenant_id, auth_user_id, role, active)
  values (c, new.auth_user_id, case new.role when 'Admin' then 'tenant_admin' when 'Editor' then 'editor' else 'viewer' end, new.status = 'Active')
  on conflict (tenant_id, auth_user_id) do update set role = excluded.role, active = case when tg_op = 'UPDATE' and old.status = new.status then tenant_memberships.active else excluded.active end;
  return null;
end $$;
drop trigger if exists a0000_tenant on public.cms_users;
create trigger a0000_tenant before insert or update on public.cms_users for each row execute function tenancy.person_link();
drop trigger if exists zz_tenant_member on public.cms_users;
create trigger zz_tenant_member after insert or update of auth_user_id, role, status on public.cms_users for each row execute function tenancy.person_member();
drop trigger if exists a0000_tenant on public.portal_profiles;
create trigger a0000_tenant before insert on public.portal_profiles for each row execute function tenancy.person_link();
update public.tenant_memberships m set role = 'viewer' from public.cms_users u where u.auth_user_id = m.auth_user_id and u.role not in ('Admin','Editor') and m.role = 'staff';

-- 2. The policies, written from the registry. Run again for a new table: select tenancy.protect('public.new_table').
create or replace function tenancy.view_name(p_table text) returns text language sql immutable set search_path = '' as $$ select 'tenancy.' || quote_ident('of_' || replace(p_table, '.', '_')) $$;
create or replace function tenancy.protect(p_table text) returns void language plpgsql set search_path = '' as $$
declare r tenancy.tables; v_if text; v_key text; v_roles text := 'anon, authenticated, tenant_definer, tenant_service';
begin
  select * into strict r from tenancy.tables where table_name = p_table;
  execute format('alter table %s enable row level security', p_table);
  execute format('drop policy if exists tenant_server on %s', p_table);
  execute format('create policy tenant_server on %s for all to tenant_definer, tenant_service using (true) with check (true)', p_table);
  execute format('drop policy if exists tenant_isolation on %s', p_table);
  if r.kind = 'child' then
    if to_regclass(tenancy.view_name(r.parent_table)) is null then
      execute format('create view %s as select %I as k from %s', tenancy.view_name(r.parent_table), r.parent_key, r.parent_table);
      execute format('grant select on %s to anon, authenticated, service_role, tenant_service', tenancy.view_name(r.parent_table));
      execute format('alter view %s owner to tenant_definer', tenancy.view_name(r.parent_table));
    end if;
    v_if := format('exists (select 1 from %s p where p.k = %s.%I)', tenancy.view_name(r.parent_table), replace(split_part(p_table, '.', 2), '"', ''), r.parent_column);
  elsif r.kind = 'owned' then v_if := format('%I = (select tenancy.ctx())', r.owner_column);
  elsif r.kind = 'mixed' then v_if := format('(%1$I is null or %1$I = (select tenancy.ctx()))', r.owner_column);
  elsif p_table = 'public.agencies' then v_if := 'id in (select agency_id from tenancy.my_agencies) or tenancy.agency_here(id)';
  elsif p_table in ('public.agents','public.agency_branches') then
    v_key := case p_table when 'public.agents' then 'business_id' else 'agency_id' end;
    v_if := format('%1$I in (select agency_id from tenancy.my_agencies) or tenancy.agency_here(%1$I)', v_key);
  elsif p_table = 'public.cms_users' then
    v_if := 'exists (select 1 from tenancy.my_people p where p.auth_user_id = cms_users.auth_user_id and (p.active or cms_users.auth_user_id is distinct from (select auth.uid())))'
      || ' or (home_tenant_id = (select tenancy.ctx()) and not exists (select 1 from tenancy.my_people p where p.auth_user_id = cms_users.auth_user_id))';
  elsif p_table = 'public.portal_profiles' then
    v_if := 'auth_user_id = (select auth.uid()) or home_tenant_id = (select tenancy.ctx()) or exists (select 1 from tenancy.my_logins l where l.user_id = portal_profiles.id)';
  end if;
  if v_if is not null then
    execute format('create policy tenant_isolation on %s as restrictive for all to %s using (%s) with check (%s)', p_table, v_roles, v_if, v_if);
  end if;
end $$;
revoke all on function tenancy.protect(text) from public, anon, authenticated, service_role;
create or replace view tenancy.my_logins as
  select m.user_id from public.agency_memberships m where m.tenant_id = (select tenancy.ctx())
  union all select m.user_id from public.agency_memberships m join public.agency_tenants a on a.agency_id = m.agency_id where m.tenant_id is null and a.tenant_id = (select tenancy.ctx());
grant select on tenancy.my_agencies, tenancy.my_people, tenancy.my_logins to anon, authenticated, service_role, tenant_service;
alter view tenancy.my_agencies owner to tenant_definer; alter view tenancy.my_people owner to tenant_definer; alter view tenancy.my_logins owner to tenant_definer;
do $$ declare t text; begin
  for t in select table_name from tenancy.tables order by case kind when 'owned' then 1 when 'mixed' then 1 when 'child' then 2 else 3 end, 1 loop perform tenancy.protect(t); end loop;
end $$;
drop policy if exists tenant_server on storage.objects;
create policy tenant_server on storage.objects for all to tenant_definer using (true) with check (true);
drop policy if exists tenant_server on storage.buckets;
create policy tenant_server on storage.buckets for select to tenant_definer using (true);

-- 3. One rule for the older helpers: the RTO of the request, whatever row or argument they are asked about.
create or replace function public.tenant_current() returns uuid language sql stable security definer set search_path = 'public' as $$ select tenancy.ctx() $$;
create or replace function public.tenant_request_domain() returns text language sql stable set search_path = 'public' as $$
  -- Every RTO now runs the full system. The older, reduced "tenant website" branches that a value here switched on are no longer used;
  -- the address itself is tenancy.request_host().
  select null::text
$$;
create or replace function public.tenant_scope(p_tenant uuid) returns boolean language sql stable security definer set search_path = 'public' as $$ select tenancy.here(p_tenant) $$;
create or replace function public.tenant_scope_write(p_tenant uuid) returns boolean language sql stable security definer set search_path = 'public' as $$ select tenancy.here(p_tenant) $$;
create or replace function public.portal_is_slit_admin() returns boolean language sql stable security definer set search_path = 'public' as $$ select public.cms_is_admin() and tenancy.here(null) $$;

-- 4. Code written for "no tenant" now means "the RTO in hand".
create or replace function tenancy.rewrite(p_names text[], p_pattern text, p_to text, p_flags text default 'gi') returns integer language plpgsql set search_path = '' as $$
declare f record; d text; n text; c integer := 0; cut integer;
begin
  for f in select p.oid from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace
            where (p_names is null and s.nspname in ('public','hr','skyline_private','integration_private','lms_allocation_private') or s.nspname || '.' || p.proname = any(p_names))
              and p.prokind = 'f' and p.prolang in (select oid from pg_catalog.pg_language where lanname in ('sql','plpgsql'))
              and not exists (select 1 from pg_catalog.pg_depend x where x.objid = p.oid and x.deptype = 'e') and p.prosrc ~* p_pattern loop
    d := pg_catalog.pg_get_functiondef(f.oid); cut := position('AS $' in d);
    n := left(d, cut - 1) || regexp_replace(substr(d, cut), p_pattern, p_to, p_flags);
    if n <> d then execute n; c := c + 1; end if;
  end loop;
  return c;
end $$;
revoke all on function tenancy.rewrite(text[], text, text, text) from public, anon, authenticated, service_role;

do $$ declare n text[] := array[
  'integration_private.access','lms_allocation_private.intake_students','public.activate_australian_course','public.agent_claim_student_applications','public.axcelerate_draft_application',
  'public.axcelerate_import_course','public.business_rules_admin','public.certificate_trust_public','public.cms_guard_carousel_settings','public.cms_integration_can_manage','public.cms_validate_form_target',
  'public.cms_validate_public_settings','public.integration_comm_fields','public.integration_eligible_users','public.integration_google_maps_check_record','public.integration_permission_set',
  'public.integration_search_check_record','public.invite_sms_settings','public.letter_other_fees_save','public.notification_delivery_submission','public.notification_domain_admin','public.notification_enqueue_deliveries',
  'public.notification_event_settings','public.notification_event_settings_state','public.notification_resolve_sender','public.notification_sender_admin','public.portal_can_access_application',
  'public.portal_claim_document_extraction_job','public.portal_course_options','public.portal_draft_revision','public.portal_finish_document_extraction_job','public.portal_notification_cc','public.portal_save_draft_v2',
  'public.portal_scoped_applications','public.portal_validate_submission','public.portal_verify_agent_institution','public.public_assistant_commit_index','public.sms_receipt_key_rotate','public.tenant_pin_workflow_version',
  'public.tenant_storage_boundary','skyline_private.handoff_notify','skyline_private.induction_link','skyline_private.notification_one_submit_email','public.notification_sender_allowed'];
begin
  perform tenancy.rewrite(n, '((?:\m\w+\.)?\m(?:p_)?tenant(?:_id)?)\s+is\s+not\s+null', 'not tenancy.here(\1)');
  perform tenancy.rewrite(n, '((?:\m\w+\.)?\m(?:p_)?tenant(?:_id)?)\s+is\s+null', 'tenancy.here(\1)');
  perform tenancy.rewrite(array['public.cms_public_revision'], $q$scope_key='legacy'$q$, 'scope_key=t::text');
  perform tenancy.rewrite(array['public.cms_admin_snapshot'], 'if t is null then select coalesce', 'if public.cms_is_admin() then select coalesce');
  perform tenancy.rewrite(array['public.portal_course_options'], ' and not exists \(select 1 from public\.tenants\)', '');
end $$;

-- The same for the policies.
do $$ declare p record; q text; c text; begin
  for p in select * from pg_policies where schemaname in ('public','storage','hr') and policyname not in ('tenant_isolation','tenant_server')
             and (coalesce(qual,'') || coalesce(with_check,'')) ~ 'tenant_id IS (NOT )?NULL' loop
    q := regexp_replace(regexp_replace(p.qual, '((\w+\.)?tenant_id) IS NOT NULL', 'NOT tenancy.here(\1)', 'g'), '((\w+\.)?tenant_id) IS NULL', 'tenancy.here(\1)', 'g');
    c := regexp_replace(regexp_replace(p.with_check, '((\w+\.)?tenant_id) IS NOT NULL', 'NOT tenancy.here(\1)', 'g'), '((\w+\.)?tenant_id) IS NULL', 'tenancy.here(\1)', 'g');
    execute format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename) || coalesce(' using (' || q || ')', '') || coalesce(' with check (' || c || ')', '');
  end loop;
end $$;

-- 5. "on conflict" names the RTO where the unique rule now does.
create or replace function tenancy.rewrite_conflict(p_table text, p_from text, p_to text) returns integer language plpgsql set search_path = '' as $$
declare f record; d text; pos integer; q integer; m text; c integer := 0; v_from integer; hit boolean; nxt integer;
begin
  for f in select p.oid from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace
            where s.nspname in ('public','hr','skyline_private') and p.prokind = 'f' and p.prosrc ~* ('insert into ' || replace(p_table, '.', '\.') || '\M') and p.prosrc ~* 'on conflict' loop
    d := pg_catalog.pg_get_functiondef(f.oid); v_from := 1; hit := false;
    loop
      pos := position('insert into ' || p_table in lower(substr(d, v_from))); exit when pos = 0;
      pos := v_from + pos - 1; v_from := pos + 12;
      q := position('on conflict' in lower(substr(d, v_from))); exit when q = 0;
      nxt := position('insert into ' in lower(substr(d, v_from)));
      continue when nxt > 0 and nxt < q;
      m := substring(substr(d, v_from + q - 1) from '^on conflict\s*\(\s*' || p_from || '\s*\)');
      if m is null then m := substring(substr(d, v_from + q - 1) from '^ON CONFLICT\s*\(\s*' || p_from || '\s*\)'); end if;
      continue when m is null;
      d := left(d, v_from + q - 2) || 'on conflict (' || p_to || ')' || substr(d, v_from + q - 1 + length(m)); hit := true;
    end loop;
    if hit then execute d; c := c + 1; end if;
  end loop;
  if c = 0 then raise exception 'No "on conflict (%)" on %', p_from, p_table; end if;
  return c;
end $$;
revoke all on function tenancy.rewrite_conflict(text, text, text) from public, anon, authenticated, service_role;
select tenancy.rewrite_conflict('hr.sign_templates', 'system_key', 'tenant_id, system_key'), tenancy.rewrite_conflict('hr.optional_holiday_rules', 'year', 'tenant_id, year'),
  tenancy.rewrite_conflict('public.admin_menu_layout', 'id', 'tenant_id, id'), tenancy.rewrite_conflict('public.admin_view_accounts', 'kind', 'tenant_id, kind'),
  tenancy.rewrite_conflict('public.comms_testing_mode', 'id', 'tenant_id, id'), tenancy.rewrite_conflict('public.notification_legacy_event_settings', 'event', 'tenant_id, event'),
  tenancy.rewrite_conflict('public.agency_memberships', 'user_id', 'user_id, tenant_id'), tenancy.rewrite_conflict('public.agency_onboarding_blank_cache', 'cache_key', 'tenant_id, cache_key'),
  tenancy.rewrite_conflict('public.acm_outbox', 'dedupe_key', 'tenant_id, dedupe_key'), tenancy.rewrite_conflict('public.axcelerate_class_sides', 'axcelerate_id', 'tenant_id, axcelerate_id'),
  tenancy.rewrite_conflict('public.business_rules', 'scope_key, identifier', 'tenant_id, scope_key, identifier'), tenancy.rewrite_conflict('public.class_reschedule_rules', 'coalesce\(course_id, ''''\)', 'tenant_id, coalesce(course_id, '''')'),
  tenancy.rewrite_conflict('public.document_backup_items', 'source_key, version', 'tenant_id, source_key, version'), tenancy.rewrite_conflict('public.axcelerate_import_choices', 'user_id', 'tenant_id, user_id'),
  tenancy.rewrite_conflict('public.compliance_rule_events', 'dedup_key', 'tenant_id, dedup_key');

-- 6. Security-definer functions run as tenant_definer. The few that must stay with the database owner (they delete sign-ins, switch triggers off,
-- write the vault, read the scheduler, or run inside the sign-in service) are listed with the reason; the isolation check compares this list.
create table if not exists tenancy.bypass_functions (function_name text primary key, reason text not null);
alter table tenancy.bypass_functions enable row level security;
insert into tenancy.bypass_functions values
 ('hr.staff_anonymise','deletes a sign-in'),('public.admin_student_delete_all','deletes sign-ins'),('public.hr_admin_staff_delete','deletes a sign-in, triggers off'),
 ('public.staff_mfa_reset','removes a second sign-in step'),('skyline_private.auth_login_remove','deletes a sign-in'),('public.admin_business_delete','deletes sign-ins, triggers off'),
 ('public.admin_purge_rows','triggers off'),('public.rto_course_delete_all','triggers off'),('public.application_purge_linked','switches triggers'),('public.hard_delete_run','switches triggers'),
 ('public.certificate_signing_key_add','writes the vault'),('public.integration_credential_write','writes the vault'),('public.integration_refresh_finish','writes the vault'),
 ('public.business_rule_cron_daily_sync','scheduler'),('public.cron_history_purge','scheduler'),('public.queue_kick','scheduler'),('public.storage_cleanup_kick','scheduler'),
 ('public.notification_dispatch_now','scheduler'),('public.notification_gate_state','scheduler'),('public.hr_admin_holiday_sync_status','scheduler'),
 ('skyline_private.social_dispatch','scheduler'),('skyline_private.social_insights_tick','scheduler'),('skyline_private.social_reviews_tick','scheduler'),
 ('public.system_tick','scheduler, goes through the RTOs one by one'),('public.portal_profile_email_follow_auth','runs in the sign-in service'),('public.account_password_guard','runs in the sign-in service')
on conflict (function_name) do nothing;
do $$ begin
  perform tenancy.rewrite(null, '\mauth\.(users|sessions|identities|mfa_factors|mfa_amr_claims)\M', 'tenancy.auth_\1');
  perform tenancy.rewrite(null, '\mvault\.decrypted_secrets\M', 'tenancy.vault_secrets');
  -- the listed ones write the real tables
  perform tenancy.rewrite((select array_agg(function_name) from tenancy.bypass_functions), '\mtenancy\.auth_(users|sessions|identities|mfa_factors|mfa_amr_claims)\M', 'auth.\1');
end $$;
create or replace function tenancy.hand_over() returns integer language plpgsql set search_path = '' as $$
declare f record; n integer := 0;
begin
  for f in select p.oid::regprocedure::text sig from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace
            where s.nspname in ('public','hr','skyline_private','integration_private','lms_allocation_private') and p.prosecdef and p.prokind in ('f','p')
              and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres' and not exists (select 1 from pg_catalog.pg_depend x where x.objid = p.oid and x.deptype = 'e')
              and not exists (select 1 from tenancy.bypass_functions b where b.function_name = s.nspname || '.' || p.proname) loop
    execute 'alter routine ' || f.sig || ' owner to tenant_definer'; n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function tenancy.hand_over() from public, anon, authenticated, service_role;
grant execute on all functions in schema public, hr, skyline_private, integration_private, lms_allocation_private to tenant_definer;
grant all on all tables in schema public, hr, skyline_private, integration_private, lms_allocation_private, tenancy to tenant_definer;
revoke all on tenancy.tables, tenancy.bypass_functions, tenancy.backfill_log from anon, authenticated, service_role, tenant_service;
select tenancy.hand_over() as handed_over;
alter role authenticator set pgrst.db_pre_request = 'tenancy.pre_request';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
