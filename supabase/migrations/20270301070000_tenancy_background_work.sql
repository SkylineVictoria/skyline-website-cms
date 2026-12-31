-- MULTI-TENANT: background work goes through the RTOs one at a time, delete and sign-in functions check whose record it is, an RTO's own holidays,
-- lists that an RTO may change are its own, and shared official lists are kept by the platform.
-- rules-register: MULTI-TENANT

create or replace function tenancy.is_founding() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tenants t where t.id = tenancy.ctx() and t.is_founding) $$;
create or replace function tenancy.official_on() returns boolean language sql stable set search_path = '' as $$ select coalesce(current_setting('app.official', true), '') = 'on' $$;
/** The folders an RTO's own files are kept in. SLIT's files from before the RTOs were separated stay under "default". */
create or replace function tenancy.own_folders() returns text[] language sql stable security definer set search_path = '' as $$
  select case when tenancy.ctx() is null then '{}'::text[] else array[tenancy.ctx()::text] || case when tenancy.is_founding() then array['default'] else '{}'::text[] end end $$;
/** Marks a call to one of our own functions with the RTO it is for. */
create or replace function tenancy.headers(p jsonb) returns jsonb language sql stable set search_path = '' as $$
  select case when tenancy.ctx() is null then p else p || jsonb_build_object('x-skyline-tenant', tenancy.ctx()) end $$;
create or replace function tenancy.tick_on() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from cron.job where jobname = 'system-tick' and active) $$;

-- For the few functions that work outside row security: the record must belong to the RTO in hand.
create or replace function tenancy.must_own(p_table text, p_id text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_id is null then return; end if;
  if tenancy.ctx() is null then raise exception 'No organisation is chosen' using errcode = '42501'; end if;
  if tenancy.owner_of(p_table, 'id', p_id) is distinct from tenancy.ctx() then raise exception 'Not found.' using errcode = 'P0002'; end if;
end $$;
create or replace function tenancy.must_own_rows(p_table regclass, p_col text, p_vals text[]) returns void language plpgsql stable security definer set search_path = '' as $$
declare r tenancy.tables; v_bad boolean;
begin
  if tenancy.ctx() is null then raise exception 'No organisation is chosen' using errcode = '42501'; end if;
  select t.* into r from tenancy.tables t join pg_catalog.pg_class c on c.oid = p_table join pg_catalog.pg_namespace n on n.oid = c.relnamespace and t.table_name = n.nspname || '.' || c.relname;
  if r.kind = 'owned' then
    execute format('select exists (select 1 from %s where %I::text = any($1) and %I is distinct from $2)', p_table, p_col, r.owner_column) into v_bad using p_vals, tenancy.ctx();
    if v_bad then raise exception 'That record belongs to another organisation' using errcode = '42501'; end if;
  end if;
end $$;
/** Whether a login is used at another RTO, or by the platform. Such a login is never deleted or reset from here. */
create or replace function tenancy.used_elsewhere(p_auth uuid, p_profile uuid default null) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tenant_memberships m where m.auth_user_id = p_auth and m.tenant_id is distinct from tenancy.ctx())
      or exists (select 1 from public.platform_admins a where a.auth_user_id = p_auth)
      or exists (select 1 from hr.staff_profiles s where s.auth_user_id = p_auth and s.tenant_id is distinct from tenancy.ctx())
      or exists (select 1 from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id where (p.auth_user_id = p_auth or p.id = p_profile) and m.tenant_id is distinct from tenancy.ctx())
      or exists (select 1 from public.enrollment_students s join public.student_profiles p on p.id = s.student_profile_id where p.auth_user_id = p_auth and s.tenant_id is distinct from tenancy.ctx()) $$;
create or replace function tenancy.known_here(p_auth uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tenant_memberships m where m.auth_user_id = p_auth and m.tenant_id = tenancy.ctx())
      or exists (select 1 from hr.staff_profiles s where s.auth_user_id = p_auth and s.tenant_id = tenancy.ctx())
      or exists (select 1 from public.portal_profiles p where p.auth_user_id = p_auth and (p.home_tenant_id = tenancy.ctx() or exists (select 1 from public.agency_memberships m where m.user_id = p.id and m.tenant_id = tenancy.ctx())))
      or exists (select 1 from public.enrollment_students s join public.student_profiles p on p.id = s.student_profile_id where p.auth_user_id = p_auth and s.tenant_id = tenancy.ctx()) $$;
revoke all on function tenancy.must_own(text, text), tenancy.must_own_rows(regclass, text, text[]), tenancy.used_elsewhere(uuid, uuid), tenancy.known_here(uuid), tenancy.tick_on() from public, anon, authenticated;
grant execute on function tenancy.must_own(text, text), tenancy.must_own_rows(regclass, text, text[]), tenancy.used_elsewhere(uuid, uuid), tenancy.known_here(uuid), tenancy.tick_on(), tenancy.headers(jsonb) to tenant_definer;

do $$ declare x text[]; d text; n text; f record; begin
  foreach x slice 1 in array array[
    ['hr.staff_anonymise', $q$perform tenancy.must_own('hr.staff_profiles', p_profile::text);$q$],
    ['public.admin_business_delete', $q$perform tenancy.must_own('public.agencies', p_business::text);$q$],
    ['public.admin_purge_rows', $q$perform tenancy.must_own_rows(p_table, p_col::text, p_vals);$q$],
    ['public.admin_student_delete_all', $q$perform tenancy.must_own('public.enrollment_students', p_student::text);$q$],
    ['public.application_purge_linked', $q$perform tenancy.must_own('public.enrollment_applications', p_application::text);$q$],
    ['public.hard_delete_run', $q$perform tenancy.must_own(case p_kind when 'student' then 'public.enrollment_students' else 'public.cms_courses' end, p_root);$q$],
    ['public.hr_admin_staff_delete', $q$perform tenancy.must_own('hr.staff_profiles', p_id::text);$q$],
    ['public.rto_course_delete_all', $q$perform tenancy.must_own('public.cms_courses', p_course_id);$q$],
    ['public.integration_credential_write', $q$perform tenancy.must_own('public.integration_connections', p_connection::text);$q$],
    ['public.integration_refresh_finish', $q$perform tenancy.must_own('public.integration_connections', p_connection::text);$q$],
    ['public.staff_mfa_reset', $q$if p_auth_user is not null and not tenancy.known_here(p_auth_user) then raise exception 'That person has no login in this system.' using errcode = '22023'; end if;
  if tenancy.used_elsewhere(p_auth_user) then raise exception 'That person also signs in at another organisation. Ask the platform team to reset their two-step sign-in.' using errcode = '42501'; end if;$q$],
    ['public.business_rule_cron_daily_sync', $q$if not tenancy.is_founding() then return; end if; -- the shared timer follows the first RTO$q$]] loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname || '.' || p.proname = x[1];
    if d ~ 'tenancy\.(must_own|known_here|is_founding)' then continue; end if;
    n := regexp_replace(d, '((?:\n|;\s*)begin\M)', '\1' || E'\n  ' || replace(x[2], '\', '\\'), 'i');
    if n = d then raise exception 'No start found in %', x[1]; end if;
    execute n;
  end loop;
end $$;
select tenancy.rewrite(array['public.admin_student_delete_all'], $q$(into v_profiles, v_auth from jsonb_array_elements\(v_logins\) x where \(x->>'delete'\)::boolean)$q$, $q$\1 and not tenancy.used_elsewhere((x->>'authUserId')::uuid, (x->>'profileId')::uuid)$q$),
  tenancy.rewrite(array['public.admin_business_delete'], $q$(create temp table _b_users[^;]*?p\.auth_user_id is not null)$q$, $q$\1 and not tenancy.used_elsewhere(p.auth_user_id, p.id)$q$),
  tenancy.rewrite(array['public.hr_admin_staff_delete'], $q$(if p\.auth_user_id is not null)(\s+and not exists)$q$, $q$\1 and not tenancy.used_elsewhere(p.auth_user_id)\2$q$),
  tenancy.rewrite(array['hr.staff_anonymise'], $q$(and not exists \(select 1 from public\.cms_users c where c\.auth_user_id = v_login\))$q$, $q$\1 and not tenancy.used_elsewhere(v_login)$q$),
  tenancy.rewrite(array['public.certificate_signing_key_add'], $q$where kind = p_kind and retired_at is null$q$, $q$where kind = p_kind and retired_at is null and tenant_id = tenancy.ctx()$q$),
  tenancy.rewrite(array['public.certificate_signing_key_add'], $q$'certificate_signing_key:' \|\| p_kind$q$, $q$'certificate_signing_key:' || p_kind || tenancy.ctx()$q$);

-- The scheduler is read through one small function, so these obey row security like every other function.
do $$ declare n text[] := array['public.notification_dispatch_now','public.notification_gate_state','public.queue_kick','public.storage_cleanup_kick','public.hr_admin_holiday_sync_status',
  'skyline_private.social_dispatch','skyline_private.social_insights_tick','skyline_private.social_reviews_tick']; begin
  perform tenancy.rewrite(n, $q$exists\s*\(select 1 from cron\.job (?:j )?where (?:j\.)?jobname = 'system-tick' and (?:j\.)?active\)$q$, 'tenancy.tick_on()');
  perform tenancy.rewrite(n, $q$select active into v_job from cron\.job where jobname = 'system-tick' order by jobid limit 1$q$, 'v_job := tenancy.tick_on()');
  perform tenancy.rewrite(n, '\mvault\.decrypted_secrets\M', 'tenancy.vault_secrets');
  if exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname || '.' || p.proname = any(n) and p.prosrc ~ 'cron\.job\M|\mvault\.') then raise exception 'A scheduler read is left'; end if;
  delete from tenancy.bypass_functions where function_name = any(n);
end $$;

-- 2. Queue starts name their RTO, and one RTO's busy worker does not hold up another's.
select tenancy.rewrite(array['public.cron_http_post'], 'headers := headers', 'headers := tenancy.headers(headers)'),
  tenancy.rewrite(array['public.board_cleanup_tick','public.lms_bulk_dispatch','skyline_private.social_dispatch','skyline_private.social_insights_tick','skyline_private.social_reviews_tick'],
    $q$headers\s*=>\s*(jsonb_build_object\('Authorization', ?'Bearer ' ?\|\| ?(?:v_key|credential), ?'Content-Type', ?'application/json'\))$q$, 'headers => tenancy.headers(\1)');
select tenancy.rewrite(array_agg(distinct s.nspname || '.' || p.proname), 'pg_try_advisory_xact_lock\((\d+), (\d+)\)', $q$pg_try_advisory_xact_lock(\1, hashtext(\2 || coalesce(tenancy.ctx()::text, '')))$q$)
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public','hr','skyline_private') and p.prosrc ~ 'pg_try_advisory_xact_lock\(\d+, \d+\)' and p.prosrc ~ 'cron_http_post|http_post' and p.proname <> 'system_tick';

create or replace function public.system_tick() returns jsonb language plpgsql security definer set search_path = 'pg_catalog', 'public', 'pg_temp' as $function$
declare t public.system_tick_tasks; r record; v_due timestamptz; v_ran text[] := '{}'; v_failed text[] := '{}'; v_res text; v_bad text; v_call text; v_out text;
begin
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): one tick at a time; no configurable value.
  if not pg_try_advisory_xact_lock(9342, 20261215) then return null; end if;
  for t in select * from public.system_tick_tasks where enabled order by task loop
    v_due := public.system_tick_last_due(t);
    continue when t.kind <> 'tick' and t.last_run_at is not null and t.last_run_at >= v_due;
    v_res := ''; v_bad := null;
    v_call := case t.task
      -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
      when 'class-delivery-auto' then 'public.class_delivery_auto_run()'
      when 'cron-http-health' then 'public.cron_http_health_check()'
      when 'integration-token-refresh' then 'public.integration_refresh_dispatch()'
      when 'unit-status-auto' then 'public.unit_status_auto_run()'
      when 'cron-history-purge' then 'public.cron_history_purge()'
      when 'prereq-runs-later' then 'public.prereq_sync_queue_run()'
      when 'hr-holiday-sync' then 'public.hr_holiday_sync_dispatch()'
      when 'staff-last-day' then 'public.staff_last_day_tick()' -- rule-policy: technical hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): no configurable value
      when 'regulatory-watch' then 'public.regulatory_watch_dispatch()' end;
    if v_call is null then v_res := 'unknown task'; end if;
    -- One RTO after another; what fails at one does not stop the others. The two checks of the system itself run once.
    for r in select x.id, x.short_name from public.tenants x where v_call is not null and x.status = 'active' and (x.is_founding or t.task not in ('cron-http-health', 'cron-history-purge')) order by x.is_founding desc, x.created_at loop
      begin
        perform tenancy.set_ctx(r.id);
        execute 'select ' || v_call || '::text' into v_out; v_res := left(concat_ws('; ', nullif(v_res, ''), r.short_name || ': ' || coalesce(v_out, 'nothing to do')), 500);
      exception when others then v_bad := left(concat_ws('; ', v_bad, r.short_name || ': ' || sqlerrm), 500); end;
    end loop;
    perform tenancy.set_ctx(null);
    update public.system_tick_tasks set last_run_at = now(), last_ok = v_bad is null, last_result = left(coalesce(v_bad, v_res), 500), updated_at = now() where task = t.task;
    if v_bad is null then v_ran := v_ran || t.task; else v_failed := v_failed || (t.task || ': ' || left(v_bad, 120)); end if;
  end loop;
  return jsonb_build_object('ran', to_jsonb(v_ran), 'failed', to_jsonb(v_failed));
end $function$;

-- 3. Lists an RTO works on become its own. Existing rows go to the first RTO.
create or replace function tenancy.make_owned(p_table text, p_reason text, p_uniques text[] default '{}') returns integer language plpgsql set search_path = '' as $$
declare n integer; u text; v_first uuid;
begin
  select id into v_first from public.tenants where is_founding;
  execute format('alter table %s add column if not exists tenant_id uuid', p_table);
  set local session_replication_role = replica;
  execute format('update %s set tenant_id = $1 where tenant_id is null', p_table) using v_first; get diagnostics n = row_count;
  set local session_replication_role = origin;
  update tenancy.tables set kind = 'owned', owner_column = 'tenant_id', parent_table = null, parent_column = null, parent_key = null, reason = p_reason where table_name = p_table;
  if not found then raise exception 'Not in the list: %', p_table; end if;
  perform tenancy.attach(p_table);
  foreach u in array p_uniques loop perform tenancy.unique_per_rto(p_table, u); end loop;
  perform tenancy.protect(p_table);
  return n;
end $$;
revoke all on function tenancy.make_owned(text, text, text[]) from public, anon, authenticated, service_role;
select tenancy.make_owned('hr.holiday_sync_runs', 'The holiday updates an RTO started'),
  tenancy.make_owned('public.notification_dispatch_state', 'The last start of an RTO''s mail worker', '{notification_dispatch_state_pkey}'),
  tenancy.make_owned('public.support_mail_dispatch_state', 'The last start of an RTO''s support mail worker', '{support_mail_dispatch_state_pkey}'),
  tenancy.make_owned('public.storage_cleanup_queue', 'Files of an RTO waiting to be removed'),
  tenancy.make_owned('public.staff_mfa_resets', 'Resets an RTO''s admin made'),
  tenancy.make_owned('public.public_assistant_generation_slots', 'An RTO''s own share of the website assistant', '{public_assistant_generation_slots_pkey}'),
  tenancy.make_owned('public.public_assistant_generation_budgets', 'An RTO''s own share of the website assistant', '{public_assistant_generation_budgets_pkey}'),
  tenancy.make_owned('public.public_assistant_rate_limits', 'An RTO''s own share of the website assistant', '{public_assistant_rate_limits_pkey}'),
  tenancy.make_owned('public.letter_variables', 'Names an RTO can put in its letters, with its own examples', '{letter_variables_pkey}'),
  tenancy.make_owned('public.studio_data_sources', 'Names an RTO can put in its documents, with its own examples', '{studio_data_sources_pkey}'),
  tenancy.make_owned('public.acm_regulatory_rules', 'Commission rules as each RTO has checked them', '{acm_regulatory_rules_rule_code_version_key}');
select tenancy.rewrite_conflict('public.notification_dispatch_state', 'id', 'tenant_id, id'), tenancy.rewrite_conflict('public.support_mail_dispatch_state', 'id', 'tenant_id, id'),
  tenancy.rewrite_conflict('public.public_assistant_generation_budgets', 'period_start', 'tenant_id, period_start'), tenancy.rewrite_conflict('public.public_assistant_rate_limits', 'bucket', 'tenant_id, bucket'),
  tenancy.rewrite_conflict('public.studio_data_sources', 'key', 'tenant_id, key');
update tenancy.tables set kind = 'child', parent_table = 'public.agencies', parent_column = 'agency_id', parent_key = 'id', reason = 'Belongs to an agency record' where table_name in ('public.omara_agent_businesses','public.omara_discovery_runs');
select tenancy.attach(t), tenancy.protect(t) from unnest(array['public.omara_agent_businesses','public.omara_discovery_runs']) t;
update tenancy.tables set kind = 'system', reason = 'Answers of the mail provider, read by server work only' where table_name = 'public.notification_provider_events';

-- Official lists are the same for everybody: only the first RTO's administrators (as today) and the platform change them.
create or replace function tenancy.may_edit_shared() returns boolean language sql stable security definer set search_path = '' as $$
  select tenancy.ctx() is null or tenancy.is_founding() or exists (select 1 from public.platform_admins a where a.auth_user_id = (select auth.uid()) and a.active) $$;
do $$ declare t text; begin
  foreach t in array array['public.avetmiss_codes','public.avetmiss_code_aliases','public.admin_menu_items','public.business_rule_field_registry','public.compliance_rules','public.acm_report_catalog'] loop
    execute format('drop policy if exists tenant_shared_add on %1$s; drop policy if exists tenant_shared_change on %1$s; drop policy if exists tenant_shared_remove on %1$s', t);
    execute format('create policy tenant_shared_add on %s as restrictive for insert to anon, authenticated, tenant_definer, tenant_service with check ((select tenancy.may_edit_shared()))', t);
    execute format('create policy tenant_shared_change on %s as restrictive for update to anon, authenticated, tenant_definer, tenant_service using ((select tenancy.may_edit_shared())) with check ((select tenancy.may_edit_shared()))', t);
    execute format('create policy tenant_shared_remove on %s as restrictive for delete to anon, authenticated, tenant_definer, tenant_service using ((select tenancy.may_edit_shared()))', t);
  end loop;
end $$;

-- 4. Public holidays: the official list is shared and written only by the update from the official source. An RTO that changes or removes a day
-- gets its own copy, and the official one no longer shows for that RTO.
create table if not exists hr.holiday_hidden (tenant_id uuid not null references public.tenants(id), holiday_id uuid not null references hr.public_holidays(id) on delete cascade, hidden_at timestamptz not null default now(), primary key (tenant_id, holiday_id));
comment on table hr.holiday_hidden is 'Official holidays an RTO has replaced or removed for itself.';
insert into tenancy.tables(table_name, kind, owner_column, reason) values ('hr.holiday_hidden', 'owned', 'tenant_id', 'An RTO''s own choice about an official holiday') on conflict (table_name) do nothing;
select tenancy.attach('hr.holiday_hidden'), tenancy.protect('hr.holiday_hidden'), public.admin_view_attach('hr.holiday_hidden');
revoke all on hr.holiday_hidden from public, anon, authenticated; grant all on hr.holiday_hidden to service_role, tenant_service, tenant_definer;

create or replace function tenancy.new_owner() returns uuid language sql stable set search_path = '' as $$ select case when tenancy.official_on() then null else tenancy.ctx() end $$;
alter table hr.public_holidays alter column tenant_id set default tenancy.new_owner();
alter table hr.public_holidays drop constraint if exists public_holidays_state_holiday_date_name_key;
alter table hr.public_holidays add constraint public_holidays_state_holiday_date_name_key unique nulls not distinct (tenant_id, state, holiday_date, name);
select tenancy.rewrite_conflict('hr.public_holidays', 'state, holiday_date, name', 'tenant_id, state, holiday_date, name');
drop policy if exists tenant_isolation on hr.public_holidays;
create policy tenant_isolation on hr.public_holidays as restrictive for select to anon, authenticated, tenant_definer, tenant_service using (
  tenant_id = (select tenancy.ctx()) or (tenant_id is null and (tenancy.official_on() or not exists (select 1 from hr.holiday_hidden h where h.holiday_id = public_holidays.id and h.tenant_id = (select tenancy.ctx())))));
create policy tenant_isolation_add on hr.public_holidays as restrictive for insert to anon, authenticated, tenant_definer, tenant_service with check (tenant_id = (select tenancy.ctx()) or (tenant_id is null and tenancy.official_on()));
create policy tenant_isolation_change on hr.public_holidays as restrictive for update to anon, authenticated, tenant_definer, tenant_service using (tenant_id = (select tenancy.ctx()) or (tenant_id is null and tenancy.official_on()))
  with check (tenant_id = (select tenancy.ctx()) or (tenant_id is null and tenancy.official_on()));
create policy tenant_isolation_remove on hr.public_holidays as restrictive for delete to anon, authenticated, tenant_definer, tenant_service using (tenant_id = (select tenancy.ctx()));

create or replace function hr.holiday_hide() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.tenant_id is not null then
    insert into hr.holiday_hidden(tenant_id, holiday_id) select new.tenant_id, o.id from hr.public_holidays o
      where o.tenant_id is null and o.state = new.state and o.holiday_date = new.holiday_date and o.name = new.name on conflict do nothing;
  else
    -- a day an RTO entered itself stays the one it sees
    insert into hr.holiday_hidden(tenant_id, holiday_id) select distinct o.tenant_id, new.id from hr.public_holidays o
      where o.tenant_id is not null and o.state = new.state and o.holiday_date = new.holiday_date and not o.is_optional on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function hr.holiday_hide() from public, anon, authenticated;
insert into tenancy.bypass_functions values ('hr.holiday_hide', 'an official day is compared with every RTO''s own days') on conflict (function_name) do nothing;
drop trigger if exists holiday_hide on hr.public_holidays;
create trigger holiday_hide after insert on hr.public_holidays for each row execute function hr.holiday_hide();
create or replace function hr.holiday_own_copy(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare h hr.public_holidays; v uuid;
begin
  select * into h from hr.public_holidays where id = p_id;
  if h.id is null or h.tenant_id is not null then return p_id; end if;
  insert into hr.public_holidays(holiday_date, name, is_optional, state, status, note, source, updated_by, tenant_id)
    values (h.holiday_date, h.name, h.is_optional, h.state, h.status, h.note, 'manual', auth.uid(), tenancy.ctx()) returning id into v;
  update hr.optional_holiday_requests set holiday_id = v where holiday_id = p_id;
  return v;
end $$;
revoke all on function hr.holiday_own_copy(uuid) from public, anon, authenticated;
select tenancy.rewrite(array['public.hr_admin_holiday_save','public.hr_admin_holiday_delete'], 'perform hr\.require_admin\(\);', 'perform hr.require_admin(); p_id := hr.holiday_own_copy(p_id);'),
  tenancy.rewrite(array['public.hr_holiday_sync_finish'], 'perform hr\.require_sync_caller\(\);', $q$perform hr.require_sync_caller(); perform set_config('app.official', 'on', true);$q$),
  tenancy.rewrite(array['public.hr_holiday_sync_finish'], '\mp\.state = v_state\M', 'p.tenant_id is null and p.state = v_state');
do $$ declare d text; begin
  select prosrc into d from pg_proc where proname = 'hr_holiday_sync_finish';
  if d !~ 'app\.official' or (select count(*) from regexp_matches(d, 'p\.tenant_id is null and p\.state = v_state', 'g')) <> 3 then raise exception 'The holiday update was not changed as expected'; end if;
end $$;
revoke execute on function public.hr_holiday_sync_finish(bigint, jsonb) from public, anon, authenticated; -- the function that read the official source finishes the update, not a browser
grant execute on function public.hr_holiday_sync_finish(bigint, jsonb) to service_role, tenant_service;

-- 5. Document Studio folders, and the one view that did not follow row security.
alter policy studio_assets_read on storage.objects using (bucket_id = 'studio-assets' and public.cms_is_admin() and (storage.foldername(name))[1] = any ((select tenancy.own_folders())::text[]));
alter policy studio_issued_file_read on storage.objects using (bucket_id = 'studio-issued' and public.cms_is_admin() and (storage.foldername(name))[1] = any ((select tenancy.own_folders())::text[]));
alter view public.asm_attempt_outputs_all set (security_invoker = true);

-- 6. The new lists in the starting settings of the next RTO, with neutral examples.
do $$ declare n integer; begin
  if exists (select 1 from tenancy.defaults where table_name = 'public.letter_variables') then return; end if;
  select max(sort) into n from tenancy.defaults;
  insert into tenancy.defaults select n + row_number() over (order by sort, key), 'public.letter_variables',
    (regexp_replace(replace((to_jsonb(v) - 'tenant_id' || jsonb_build_object('sample', case when source_kind = 'institute' and source_ref <> 'other_fees' then '' when key like '%signatory_name' then 'Sample Signatory' else sample end))::text, 'SL-2026', '⟦prefix⟧-2026'), '\mSLIT(?=-|0)', '⟦prefix⟧', 'g'))::jsonb from public.letter_variables v;
  select max(sort) into n from tenancy.defaults;
  insert into tenancy.defaults select n + row_number() over (order by key), 'public.studio_data_sources',
    (regexp_replace((to_jsonb(v) - 'tenant_id' || jsonb_build_object('sample', case key when 'institute.name' then '⟦name⟧' when 'organisation.name' then '⟦name⟧' when 'institute.legal_name' then '⟦name⟧' when 'organisation.legal_name' then '⟦name⟧'
      when 'institute.short_name' then '⟦short⟧' when 'institute.rto' then '⟦rto⟧' when 'organisation.rto_code' then '⟦rto⟧' when 'institute.phone' then '⟦phone⟧' when 'institute.address' then '⟦address⟧' when 'organisation.address' then '⟦address⟧'
      when 'institute.admissions_email' then '⟦email⟧' when 'institute.contact_line' then '⟦phone⟧  |  ⟦email⟧' when 'institute.cricos' then '⟦cricos⟧' when 'completion.signatory_name' then 'Sample Signatory' when 'institute.registration_line' then 'RTO ⟦rto⟧  |  CRICOS ⟦cricos⟧' else sample end))::text, '\mSLIT(?=-|0)', '⟦prefix⟧', 'g'))::jsonb from public.studio_data_sources v;
  select max(sort) into n from tenancy.defaults;
  insert into tenancy.defaults select n + row_number() over (order by rule_code), 'public.acm_regulatory_rules',
    replace(replace((to_jsonb(v) - 'tenant_id' || '{"verification_status":"unverified","evidence":null,"verified_at":null,"verified_by":null,"verified_by_name":null}'::jsonb)::text, v.id::text, '⟦id:' || v.id || '⟧'), 'SLIT', '⟦short⟧')::jsonb
    from public.acm_regulatory_rules v where verification_status <> 'retired';
  select max(sort) into n from tenancy.defaults;
  insert into tenancy.defaults select n + row_number() over (order by slot), 'public.public_assistant_generation_slots', jsonb_build_object('slot', slot, 'updated_at', now()) from public.public_assistant_generation_slots;
end $$;
update tenancy.defaults set row = replace(replace(row::text, 'course with Skyline', 'course with ⟦short⟧'), 'https://skyline-website-cms.vercel.app', '⟦website⟧')::jsonb where row::text ~ 'course with Skyline|skyline-website-cms';
do $$ begin
  if exists (select 1 from tenancy.defaults where row::text ~* '\mslit\M|skyline inst|skyline-w|slit\.edu|45989|04114B|9125 1661|20643760721|King Street|indopacific|Hardik') then
    raise exception 'A starting setting still names the first RTO: %', (select string_agg(table_name || ' ' || coalesce(row ->> 'key', row ->> 'id', ''), ', ') from tenancy.defaults where row::text ~* '\mslit\M|skyline inst|skyline-w|slit\.edu|45989|04114B|9125 1661|20643760721|King Street|indopacific|Hardik'); end if;
end $$;
select tenancy.rewrite(array['tenancy.provision'], $q$(update public\.tenants set setup_state = 'ready')$q$, $q$update public.letter_variables v set sample = coalesce(to_jsonb(s) ->> v.source_ref, '') from public.cms_settings s
    where s.tenant_id = p_tenant and v.tenant_id = p_tenant and v.source_kind = 'institute' and v.source_ref <> 'other_fees' and v.sample = '';
  \1$q$);
select tenancy.hand_over();
grant execute on all functions in schema public, hr, skyline_private, integration_private, lms_allocation_private to tenant_definer;
grant all on hr.holiday_hidden to tenant_definer;
notify pgrst, 'reload schema';
