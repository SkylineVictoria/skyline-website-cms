-- XERO-LINK (owner, 2026-12-06): "use the external connection for Xero and be able to export hours; don't decide yet which hours go
-- to Xero, we will add where the hours come from later". This adds the Xero Payroll AU link around the existing OAuth connection
-- (Integrations > Connections > Xero, integration_connections connector 'xero'):
--  * hr.xero_link: the organisation (tenant), the pay item (earnings rate) and the payroll calendar used for worked hours, and the
--    lists last read from Xero; hr.xero_employees: Xero's employees as last read; staff are matched through hr.employee_pay.xero_employee_id.
--  * public.hr_xero_hours(from, to): THE HOURS SOURCE, deliberately empty for now (source null, no rows). When the owner decides which
--    hours go to Xero, only this function changes; the Edge Function xero-push sends whatever it returns as DRAFT timesheets.
--  * hr.xero_pushes: every send, with its lines and Xero's answer.
-- No AVETMISS data. Writes from Xero come only through service-role functions called by xero-push.
begin;

-- (1) tables
create table if not exists hr.xero_link (
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  id boolean primary key default true check (id),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  tenant_id text not null default '' check (char_length(tenant_id) <= 80),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  tenant_name text not null default '' check (char_length(tenant_name) <= 200),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  earnings_rate_id text not null default '' check (char_length(earnings_rate_id) <= 80),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  payroll_calendar_id text not null default '' check (char_length(payroll_calendar_id) <= 80),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  rates jsonb not null default '[]'::jsonb check (jsonb_typeof(rates) = 'array'),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  calendars jsonb not null default '[]'::jsonb check (jsonb_typeof(calendars) = 'array'),
  synced_at timestamptz, updated_at timestamptz not null default now(), updated_by uuid
);
alter table hr.xero_link enable row level security;
revoke all on hr.xero_link from public, anon, authenticated;
select public.admin_view_attach('hr.xero_link');

create table if not exists hr.xero_employees (
  xero_employee_id text primary key check (char_length(xero_employee_id) between 1 and 80),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  first_name text not null default '', last_name text not null default '', email text not null default '',
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero's own employee status, copied as read; no configurable value.
  status text not null default '' check (char_length(status) <= 40),
  payroll_calendar_id text not null default '',
  synced_at timestamptz not null default now()
);
alter table hr.xero_employees enable row level security;
revoke all on hr.xero_employees from public, anon, authenticated;
select public.admin_view_attach('hr.xero_employees');

create table if not exists hr.xero_pushes (
  id uuid primary key default gen_random_uuid(),
  period_start date not null, period_end date not null, check (period_end >= period_start),
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): a send to Xero either worked, partly worked or failed; no configurable value.
  status text not null check (status in ('sent', 'partial', 'failed')),
  hours_source text, lines jsonb not null default '[]'::jsonb, result jsonb not null default '{}'::jsonb,
  created_by uuid, created_at timestamptz not null default now()
);
alter table hr.xero_pushes enable row level security;
revoke all on hr.xero_pushes from public, anon, authenticated;
select public.admin_view_attach('hr.xero_pushes');
-- staff <-> Xero employee (every active staff member, with or without an employment record; hr.employee_pay.xero_employee_id
-- is kept in step where that row exists, for the CSV export)
create table if not exists hr.xero_employee_links (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  xero_employee_id text not null unique check (char_length(xero_employee_id) between 1 and 80),
  -- rule-policy: technical hr.xero_employee_links.matched_by 2026-12-06 owner (XERO-LINK): how a match was made (manual, e-mail, pay record); a fixed label, no configurable value.
  matched_by text not null default 'manual' check (matched_by in ('manual', 'email', 'pay_record')),
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table hr.xero_employee_links enable row level security;
revoke all on hr.xero_employee_links from public, anon, authenticated;
select public.admin_view_attach('hr.xero_employee_links');
insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by)
  select distinct on (ep.xero_employee_id) ep.profile_id, ep.xero_employee_id, 'pay_record' from hr.employee_pay ep where ep.xero_employee_id <> ''
  order by ep.xero_employee_id, ep.updated_at desc on conflict do nothing;
insert into hr.xero_link(id) values (true) on conflict do nothing;

-- (2) the hours source (to be defined by the owner): returns who and which day-hours go to Xero for a period
create or replace function public.hr_xero_hours(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
begin
  -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): only HR admin (or the xero-push service) reads hours for Xero; no configurable value.
  if coalesce(auth.role(), '') <> 'service_role' and not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'Choose a period of up to two months.' using errcode = '22023'; end if;
  -- Not decided yet (owner 2026-12-06). Shape when it is: rows = [{ profileId, xeroEmployeeId, name, days: [{ date, hours }] }].
  return jsonb_build_object('from', p_from, 'to', p_to, 'source', null, 'sourceLabel', 'Not set yet', 'rows', '[]'::jsonb);
end $fn$;
revoke all on function public.hr_xero_hours(date, date) from public, anon;
grant execute on function public.hr_xero_hours(date, date) to authenticated, service_role;

-- (3) what the Xero panel shows (HR admin)
create or replace function public.hr_xero_state() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare l hr.xero_link;
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  select * into l from hr.xero_link where id;
  return jsonb_build_object(
    -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    'connection', (select jsonb_build_object('id', c.id, 'status', c.status, 'updatedAt', c.updated_at) from public.integration_connections c where c.connector_id = 'xero' order by c.created_at limit 1),
    'tenantName', nullif(l.tenant_name, ''), 'earningsRateId', nullif(l.earnings_rate_id, ''), 'payrollCalendarId', nullif(l.payroll_calendar_id, ''),
    'rates', l.rates, 'calendars', l.calendars, 'syncedAt', l.synced_at,
    'employees', coalesce((select jsonb_agg(jsonb_build_object('id', e.xero_employee_id, 'name', btrim(e.first_name || ' ' || e.last_name), 'email', e.email, 'status', e.status)
       order by e.first_name, e.last_name) from hr.xero_employees e), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p), 'email', p.email, 'xeroEmployeeId', k.xero_employee_id)
       order by p.first_name, p.last_name) from hr.staff_profiles p left join hr.xero_employee_links k on k.profile_id = p.id
       -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): only active staff are matched to Xero employees; no configurable value.
       where p.status = 'active'), '[]'::jsonb),
    'pushes', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'from', x.period_start, 'to', x.period_end, 'status', x.status, 'source', x.hours_source,
        'timesheets', jsonb_array_length(x.lines), 'result', x.result, 'at', x.created_at) order by x.created_at desc)
       -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
       from (select * from hr.xero_pushes order by created_at desc limit 10) x), '[]'::jsonb));
end $fn$;
revoke all on function public.hr_xero_state() from public, anon;
grant execute on function public.hr_xero_state() to authenticated;

-- (4) match a staff member to a Xero employee ('' or null clears it)
create or replace function public.hr_xero_map(p_profile uuid, p_xero_employee_id text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v text := nullif(btrim(coalesce(p_xero_employee_id, '')), '');
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  if not exists (select 1 from hr.staff_profiles where id = p_profile) then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  if v is not null and not exists (select 1 from hr.xero_employees where xero_employee_id = v) then
    raise exception 'That Xero employee is not in the list. Refresh from Xero first.' using errcode = '23514';
  end if;
  if v is not null and exists (select 1 from hr.xero_employee_links where xero_employee_id = v and profile_id <> p_profile) then
    raise exception 'That Xero employee is already matched to another staff member.' using errcode = '23505';
  end if;
  if v is null then delete from hr.xero_employee_links where profile_id = p_profile;
  else insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by, updated_by) values (p_profile, v, 'manual', auth.uid())
         on conflict (profile_id) do update set xero_employee_id = excluded.xero_employee_id, matched_by = 'manual', updated_by = auth.uid(), updated_at = now();
  end if;
  update hr.employee_pay set xero_employee_id = coalesce(v, ''), updated_at = now(), updated_by = auth.uid() where profile_id = p_profile;
  return public.hr_xero_state();
end $fn$;
revoke all on function public.hr_xero_map(uuid, text) from public, anon;
grant execute on function public.hr_xero_map(uuid, text) to authenticated;

-- (5) the pay item and payroll calendar used for worked hours (must be in the lists read from Xero)
create or replace function public.hr_xero_settings_save(p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare l hr.xero_link; v_rate text := nullif(btrim(coalesce(p_settings->>'earningsRateId', '')), ''); v_cal text := nullif(btrim(coalesce(p_settings->>'payrollCalendarId', '')), '');
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  select * into l from hr.xero_link where id for update;
  if v_rate is not null and not exists (select 1 from jsonb_array_elements(l.rates) r where r->>'id' = v_rate) then
    raise exception 'Pick a pay item from the list read from Xero.' using errcode = '23514';
  end if;
  if v_cal is not null and not exists (select 1 from jsonb_array_elements(l.calendars) c where c->>'id' = v_cal) then
    raise exception 'Pick a payroll calendar from the list read from Xero.' using errcode = '23514';
  end if;
  update hr.xero_link set earnings_rate_id = coalesce(v_rate, ''), payroll_calendar_id = coalesce(v_cal, ''), updated_at = now(), updated_by = auth.uid() where id;
  return public.hr_xero_state();
end $fn$;
revoke all on function public.hr_xero_settings_save(jsonb) from public, anon;
grant execute on function public.hr_xero_settings_save(jsonb) to authenticated;

-- (6) service only (xero-push): store what was read from Xero; unmatched active staff are matched by the same e-mail
create or replace function public.hr_xero_sync_store(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_matched int := 0;
begin
  update hr.xero_link set tenant_id = left(coalesce(p->>'tenantId', ''), 80), tenant_name = left(coalesce(p->>'tenantName', ''), 200),
    rates = coalesce(p->'rates', '[]'::jsonb), calendars = coalesce(p->'calendars', '[]'::jsonb), synced_at = now(), updated_at = now() where id;
  delete from hr.xero_employees;
  insert into hr.xero_employees(xero_employee_id, first_name, last_name, email, status, payroll_calendar_id)
    select left(e->>'id', 80), left(coalesce(e->>'firstName', ''), 200), left(coalesce(e->>'lastName', ''), 200), left(lower(coalesce(e->>'email', '')), 320),
           -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
           left(coalesce(e->>'status', ''), 40), left(coalesce(e->>'payrollCalendarId', ''), 80)
      from jsonb_array_elements(coalesce(p->'employees', '[]'::jsonb)) e where coalesce(e->>'id', '') <> ''
    on conflict (xero_employee_id) do nothing;
  with m as (
    select distinct on (x.xero_employee_id) p2.id profile_id, x.xero_employee_id from hr.staff_profiles p2
      join hr.xero_employees x on x.email <> '' and x.email = lower(p2.email)
     -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): only unmatched active staff are matched automatically, by the same e-mail; no configurable value.
     where p2.status = 'active' and not exists (select 1 from hr.xero_employee_links k where k.profile_id = p2.id)
       and not exists (select 1 from hr.xero_employee_links o where o.xero_employee_id = x.xero_employee_id)
     order by x.xero_employee_id, p2.created_at)
  insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by) select profile_id, xero_employee_id, 'email' from m on conflict do nothing;
  get diagnostics v_matched = row_count;
  return jsonb_build_object('employees', (select count(*) from hr.xero_employees), 'matchedByEmail', v_matched);
end $fn$;
revoke all on function public.hr_xero_sync_store(jsonb) from public, anon, authenticated;
grant execute on function public.hr_xero_sync_store(jsonb) to service_role;

-- (7) service only (xero-push): the settings it needs to send, and the record of a send
create or replace function public.hr_xero_push_context() returns jsonb
language sql stable security definer set search_path = public, hr as $$
  select jsonb_build_object('tenantId', nullif(l.tenant_id, ''), 'earningsRateId', nullif(l.earnings_rate_id, ''), 'payrollCalendarId', nullif(l.payroll_calendar_id, ''),
    'calendars', l.calendars) from hr.xero_link l where l.id;
$$;
revoke all on function public.hr_xero_push_context() from public, anon, authenticated;
grant execute on function public.hr_xero_push_context() to service_role;

create or replace function public.hr_xero_push_record(p jsonb) returns uuid
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid;
begin
  insert into hr.xero_pushes(period_start, period_end, status, hours_source, lines, result, created_by)
    -- rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
    values ((p->>'from')::date, (p->>'to')::date, p->>'status', p->>'source', coalesce(p->'lines', '[]'::jsonb), coalesce(p->'result', '{}'::jsonb), nullif(p->>'by', '')::uuid)
    returning id into v;
  return v;
end $fn$;
revoke all on function public.hr_xero_push_record(jsonb) from public, anon, authenticated;
grant execute on function public.hr_xero_push_record(jsonb) to service_role;

commit;
