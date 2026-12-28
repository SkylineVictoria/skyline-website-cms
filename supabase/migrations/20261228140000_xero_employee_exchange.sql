-- XERO-EMPLOYEE-EXCHANGE (owner 2026-12-28): two-way employee exchange with Xero Payroll AU and sending approved hours as draft timesheets.
--  * One source of truth for "which Xero employee is this person": hr.xero_employee_links (hr.xero_id). hr.employee_pay.xero_employee_id was a second
--    copy that the email match never wrote; its values move into the links and nothing reads or writes the column any more.
--  * Another Xero organisation: its matches, pay items, calendar and leave type matches are cleared, the change is shown until an admin has seen it,
--    and the send history keeps the name of its organisation.
--  * Matching: only the exact same email, one to one; the same name is a suggestion; two staff with one name are always matched by hand.
--  * hr.xero_compare: what is missing here, missing there or different, per matched person. hr_xero_fill takes chosen values from Xero.
--  * hr.xero_employee_adds: one add at a time per person (double click, two admins, an answer from Xero that was not saved here).
--  * hr_xero_hours(period): the same lines as the CSV (hr.xero_period_lines), hourly staff only, locked periods only; hr.xero_timesheets holds what was sent.
-- No tax file number, bank or super detail is read, stored or sent. rules-register: XERO-EMPLOYEE-EXCHANGE
-- Down: restore the function bodies of 20261110130000 / 20261110150000 / 20261206120000 / 20261206140000, drop the new functions, tables and columns.

-- ---------------------------------------------------------------- tables
alter table hr.xero_link
  add column overtime_rate_id text not null default '' check (char_length(overtime_rate_id) <= 80),
  add column is_demo boolean,
  add column can_add boolean,
  add column organisations jsonb not null default '[]'::jsonb check (jsonb_typeof(organisations) = 'array'),
  add column org_change jsonb;
comment on column hr.xero_link.can_add is 'Whether the Xero sign-in in use allows adding and changing employees (payroll.employees). Null: not read yet.';
comment on column hr.xero_link.org_change is 'The last change of Xero organisation and what was cleared, until an admin has seen it.';

alter table hr.xero_employees
  add column details jsonb check (details is null or jsonb_typeof(details) = 'object'),
  add column details_at timestamptz;
comment on column hr.xero_employees.details is 'Only for a matched person: name, email, phone, date of birth, address, start date, job title. Never tax, bank or super.';

alter table hr.xero_pushes
  add column tenant_id text not null default '' check (char_length(tenant_id) <= 80),
  add column tenant_name text not null default '' check (char_length(tenant_name) <= 200),
  add column period_id uuid references hr.pay_periods(id) on delete restrict;
update hr.xero_pushes x set tenant_id = l.tenant_id, tenant_name = l.tenant_name from hr.xero_link l where l.id;
create index xero_pushes_period_idx on hr.xero_pushes(period_id);

alter table hr.xero_exports
  add column via text not null default 'csv' check (via in ('csv', 'xero')),
  add column tenant_name text not null default '' check (char_length(tenant_name) <= 200);
update hr.xero_exports x set tenant_name = l.tenant_name from hr.xero_link l where l.id;

alter table hr.xero_employee_links drop constraint xero_employee_links_matched_by_check;
alter table hr.xero_employee_links add constraint xero_employee_links_matched_by_check check (matched_by in ('manual', 'email', 'pay_record', 'added'));

create table hr.xero_employee_adds (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  tenant_id text not null check (char_length(tenant_id) between 1 and 80),
  sent_email text not null check (char_length(sent_email) between 1 and 320),
  claimed_at timestamptz not null default now(),
  claimed_by uuid
);
comment on table hr.xero_employee_adds is 'A person being added to Xero right now. Kept when Xero''s answer was not saved, so the next read of Xero finds the employee instead of a second one being made.';
create table hr.xero_timesheets (
  period_id uuid not null references hr.pay_periods(id) on delete restrict,
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  tenant_id text not null check (char_length(tenant_id) between 1 and 80),
  is_demo boolean not null default false,
  xero_employee_id text not null check (char_length(xero_employee_id) between 1 and 80),
  status text not null check (status in ('sending', 'sent', 'in_xero', 'failed')),
  timesheet_id text not null default '' check (char_length(timesheet_id) <= 80),
  xero_status text not null default '' check (char_length(xero_status) <= 40),
  hours numeric(8, 2),
  error text not null default '' check (char_length(error) <= 600),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (period_id, profile_id, tenant_id)
);
create index xero_timesheets_profile_idx on hr.xero_timesheets(profile_id);
comment on table hr.xero_timesheets is 'Where each person''s timesheet of a pay period stands in Xero: being sent, sent by us, found in Xero, or refused.';
alter table hr.xero_employee_adds enable row level security;
alter table hr.xero_timesheets enable row level security;
revoke all on hr.xero_employee_adds, hr.xero_timesheets from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.xero_employee_adds');
select public.admin_view_attach('hr.xero_timesheets');

-- ---------------------------------------------------------------- one source of truth for the match
insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by, updated_by)
  select ep.profile_id, btrim(ep.xero_employee_id), 'pay_record', ep.updated_by from hr.employee_pay ep where btrim(ep.xero_employee_id) <> '' order by ep.updated_at
  on conflict do nothing;
update hr.employee_pay set xero_employee_id = '' where xero_employee_id <> '';
comment on column hr.employee_pay.xero_employee_id is 'Not used since 2026-12-28 (always blank): the match is in hr.xero_employee_links, read with hr.xero_id().';

create function hr.xero_id(p_profile uuid) returns text language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select coalesce((select k.xero_employee_id from hr.xero_employee_links k where k.profile_id = p_profile), '') $$;

-- Who can be in Xero Payroll: active in HR, and not a subcontractor (they are paid by invoice and are not in the HRMS).
create function hr.xero_people() returns setof uuid language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select p.id from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id
   where p.status = 'active' and e.employment_type is distinct from 'contract' $$;

create function hr.xero_name_key(p_first text, p_last text) returns text language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select btrim(regexp_replace(lower(coalesce(p_first, '') || ' ' || coalesce(p_last, '')), '\s+', ' ', 'g')) $$;

create function hr.xero_phone(p text) returns text language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  select coalesce(hr.phone_e164(p), case when d ~ '^[2-478]\d{8}$' then '+61' || d when d ~ '^61[2-478]\d{8}$' then '+' || d end)
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') d) x $$;

create function hr.xero_state(p text) returns text language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select case regexp_replace(upper(btrim(coalesce(p, ''))), '\s+', ' ', 'g')
    when 'ACT' then 'ACT' when 'AUSTRALIAN CAPITAL TERRITORY' then 'ACT' when 'NSW' then 'NSW' when 'NEW SOUTH WALES' then 'NSW'
    when 'NT' then 'NT' when 'NORTHERN TERRITORY' then 'NT' when 'QLD' then 'QLD' when 'QUEENSLAND' then 'QLD' when 'SA' then 'SA' when 'SOUTH AUSTRALIA' then 'SA'
    when 'TAS' then 'TAS' when 'TASMANIA' then 'TAS' when 'VIC' then 'VIC' when 'VICTORIA' then 'VIC' when 'WA' then 'WA' when 'WESTERN AUSTRALIA' then 'WA' end $$;

create function hr.xero_address_text(a jsonb) returns text language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  select nullif(concat_ws(', ', nullif(btrim(a->>'line1'), ''), nullif(btrim(a->>'line2'), ''),
    nullif(btrim(concat_ws(' ', nullif(btrim(a->>'suburb'), ''), nullif(coalesce(hr.xero_state(a->>'state'), btrim(a->>'state')), ''), nullif(btrim(a->>'postcode'), ''))), '')), '') $$;

-- A person's details as Skyline has them, in the shape used for Xero.
create function hr.xero_here(p_profile uuid) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select jsonb_build_object('firstName', btrim(p.first_name), 'middleNames', btrim(p.middle_name), 'lastName', btrim(p.last_name), 'email', coalesce(p.email, ''),
    'phone', coalesce(p.phone_e164, ''), 'dateOfBirth', coalesce(p.date_of_birth::text, ''), 'startDate', coalesce(e.joining_date::text, ''), 'jobTitle', btrim(coalesce(e.job_title, '')),
    'address', jsonb_build_object('line1', p.address_street, 'line2', p.address_line2, 'suburb', p.address_suburb, 'state', coalesce(hr.xero_state(p.address_state), p.address_state), 'postcode', p.address_postcode, 'country', p.address_country))
    from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id where p.id = p_profile $$;

-- What is still needed before a person can be added to Xero.
create function hr.xero_missing(h jsonb) returns text[] language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  select coalesce(array_agg(t.label order by t.n), '{}') from (values
    (1, 'First name', h->>'firstName' <> ''), (2, 'Last name', h->>'lastName' <> ''), (3, 'Email', h->>'email' <> ''), (4, 'Phone', h->>'phone' <> ''),
    (5, 'Date of birth', h->>'dateOfBirth' <> ''),
    (6, 'Home address in Australia', btrim(h->'address'->>'line1') <> '' and btrim(h->'address'->>'suburb') <> '' and hr.xero_state(h->'address'->>'state') is not null
        and btrim(h->'address'->>'postcode') ~ '^\d{4}$' and lower(btrim(h->'address'->>'country')) in ('', 'australia', 'au')),
    (7, 'Start date', h->>'startDate' <> ''), (8, 'Job title', h->>'jobTitle' <> '')) t(n, label, ok) where t.ok is not true $$;

-- Field by field: same, missing_here, missing_there or different.
create function hr.xero_compare(h jsonb, x jsonb) returns jsonb language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  with f(n, field, label, a, b, same) as (values
    (1, 'firstName', 'First name', h->>'firstName', btrim(x->>'firstName'), lower(h->>'firstName') = lower(btrim(x->>'firstName'))),
    (2, 'middleNames', 'Middle names', h->>'middleNames', btrim(x->>'middleNames'), lower(h->>'middleNames') = lower(btrim(x->>'middleNames'))),
    (3, 'lastName', 'Last name', h->>'lastName', btrim(x->>'lastName'), lower(h->>'lastName') = lower(btrim(x->>'lastName'))),
    (4, 'email', 'Email', h->>'email', lower(btrim(x->>'email')), h->>'email' = lower(btrim(x->>'email'))),
    (5, 'phone', 'Phone', h->>'phone', coalesce(hr.xero_phone(x->>'phone'), btrim(x->>'phone')), h->>'phone' = hr.xero_phone(x->>'phone')),
    (6, 'dateOfBirth', 'Date of birth', h->>'dateOfBirth', x->>'dateOfBirth', h->>'dateOfBirth' = x->>'dateOfBirth'),
    (7, 'address', 'Address', hr.xero_address_text(h->'address'), hr.xero_address_text(x->'address'), lower(hr.xero_address_text(h->'address')) = lower(hr.xero_address_text(x->'address'))),
    (8, 'startDate', 'Start date', h->>'startDate', x->>'startDate', h->>'startDate' = x->>'startDate'),
    (9, 'jobTitle', 'Job title', h->>'jobTitle', btrim(x->>'jobTitle'), lower(h->>'jobTitle') = lower(btrim(x->>'jobTitle'))))
  select coalesce(jsonb_agg(jsonb_build_object('field', field, 'label', label, 'here', coalesce(a, ''), 'there', coalesce(b, ''),
      'state', case when coalesce(a, '') = '' and coalesce(b, '') = '' then 'same' when coalesce(a, '') = '' then 'missing_here' when coalesce(b, '') = '' then 'missing_there' when same then 'same' else 'different' end,
      'fill', field in ('dateOfBirth', 'phone', 'address', 'startDate', 'jobTitle')) order by n), '[]'::jsonb)
    from f where x is not null and h is not null $$;

-- One person with one status: matched / different / gone / terminated, or suggested / choose / missing / add when there is no match yet.
create function hr.xero_person_json(p_profile uuid) returns jsonb language plpgsql stable security definer set search_path to 'hr', 'pg_temp' as $$
declare p hr.staff_profiles; k hr.xero_employee_links; x hr.xero_employees; h jsonb := hr.xero_here(p_profile); v_compare jsonb := '[]'::jsonb; v_status text; v_twin boolean; v_missing text[];
  v_cand jsonb := '[]'::jsonb; v_email integer := 0; v_name integer := 0; v_read boolean;
begin
  select * into p from hr.staff_profiles where id = p_profile;
  select * into k from hr.xero_employee_links where profile_id = p_profile;
  v_read := exists (select 1 from hr.xero_link l where l.id and l.synced_at is not null);
  v_missing := hr.xero_missing(h);
  v_twin := (select count(*) from hr.staff_profiles o where o.status = 'active' and hr.xero_name_key(o.first_name, o.last_name) = hr.xero_name_key(p.first_name, p.last_name)) > 1;
  if k.profile_id is not null then
    select * into x from hr.xero_employees where xero_employee_id = k.xero_employee_id;
    v_compare := hr.xero_compare(h, x.details);
    v_status := case when not v_read then 'matched' when x.xero_employee_id is null then 'gone' when x.status = 'TERMINATED' then 'terminated'
      when exists (select 1 from jsonb_array_elements(v_compare) c where c->>'state' in ('different', 'missing_there')) then 'different' else 'matched' end;
  else
    select coalesce(jsonb_agg(jsonb_build_object('id', e.xero_employee_id, 'name', btrim(e.first_name || ' ' || e.last_name), 'email', e.email, 'by', case when e.email <> '' and e.email = p.email then 'email' else 'name' end)
        order by (e.email <> '' and e.email = p.email) desc, e.first_name, e.last_name), '[]'::jsonb),
      count(*) filter (where e.email <> '' and e.email = p.email), count(*) filter (where not (e.email <> '' and e.email is not distinct from p.email))
      into v_cand, v_email, v_name
      from hr.xero_employees e where e.status <> 'TERMINATED' and not exists (select 1 from hr.xero_employee_links o where o.xero_employee_id = e.xero_employee_id)
       and ((e.email <> '' and e.email = p.email) or hr.xero_name_key(e.first_name, e.last_name) = hr.xero_name_key(p.first_name, p.last_name));
    v_status := case when v_email + v_name = 0 then case when cardinality(v_missing) > 0 then 'missing' else 'add' end
      when v_twin or v_email > 1 or (v_email = 0 and v_name > 1) then 'choose' else 'suggested' end;
  end if;
  return jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p), 'email', p.email, 'staffNumber', p.staff_number, 'xeroEmployeeId', k.xero_employee_id, 'matchedBy', k.matched_by,
    'xeroName', nullif(btrim(concat_ws(' ', x.first_name, x.last_name)), ''), 'status', v_status, 'twin', v_twin, 'candidates', v_cand, 'missing', to_jsonb(v_missing), 'compare', v_compare, 'detailsAt', x.details_at,
    'fill', (select count(*) from jsonb_array_elements(v_compare) c where (c->>'fill')::boolean and c->>'state' = 'missing_here'),
    'adding', exists (select 1 from hr.xero_employee_adds a where a.profile_id = p.id), 'details', case when k.profile_id is null then h end);
end $$;

create or replace function public.hr_xero_state() returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare l hr.xero_link;
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  select * into l from hr.xero_link where id;
  return jsonb_build_object(
    'connection', (select jsonb_build_object('id', c.id, 'status', c.status, 'updatedAt', c.updated_at) from public.integration_connections c where c.connector_id = 'xero' order by c.created_at limit 1),
    'tenantId', nullif(l.tenant_id, ''), 'tenantName', nullif(l.tenant_name, ''), 'earningsRateId', nullif(l.earnings_rate_id, ''), 'overtimeRateId', nullif(l.overtime_rate_id, ''),
    'payrollCalendarId', nullif(l.payroll_calendar_id, ''), 'rates', l.rates, 'calendars', l.calendars, 'syncedAt', l.synced_at, 'isDemo', coalesce(l.is_demo, false), 'canAdd', l.can_add,
    'organisations', l.organisations, 'orgChange', l.org_change,
    -- somebody who left Xero is not offered for a match
    'employees', coalesce((select jsonb_agg(jsonb_build_object('id', e.xero_employee_id, 'name', btrim(e.first_name || ' ' || e.last_name), 'email', e.email, 'status', e.status)
       order by e.first_name, e.last_name) from hr.xero_employees e where e.status <> 'TERMINATED' or exists (select 1 from hr.xero_employee_links k where k.xero_employee_id = e.xero_employee_id)), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(hr.xero_person_json(p.id) order by p.first_name, p.last_name, p.staff_number) from hr.xero_people() i(id) join hr.staff_profiles p on p.id = i.id), '[]'::jsonb),
    'leaveTypes', l.leave_types,
    'skylineLeaveTypes', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'xeroLeaveTypeId', t.xero_leave_type_id) order by t.sort_order, t.name)
       from hr.leave_types t where t.is_active), '[]'::jsonb),
    'pushes', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'from', x.period_start, 'to', x.period_end, 'status', x.status, 'tenantName', x.tenant_name,
        'timesheets', jsonb_array_length(x.lines), 'result', x.result, 'at', x.created_at) order by x.created_at desc)
       from (select * from hr.xero_pushes order by created_at desc limit 10) x), '[]'::jsonb));
end $function$;

create or replace function public.hr_xero_map(p_profile uuid, p_xero_employee_id text) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v text := nullif(btrim(coalesce(p_xero_employee_id, '')), ''); x hr.xero_employees; v_old text;
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  perform 1 from hr.staff_profiles where id = p_profile for update;
  if not found then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  if v is not null and p_profile not in (select hr.xero_people()) then raise exception 'Only active staff who are paid through payroll are matched to Xero.' using errcode = '23514'; end if;
  select * into x from hr.xero_employees where xero_employee_id = v;
  if v is not null and x.xero_employee_id is null then
    raise exception 'That Xero employee is not in the list. Read from Xero first.' using errcode = '23514';
  end if;
  if x.status = 'TERMINATED' then raise exception 'That employee has left in Xero. Choose somebody who still works there.' using errcode = '23514'; end if;
  if v is not null and exists (select 1 from hr.xero_employee_links where xero_employee_id = v and profile_id <> p_profile) then
    raise exception 'That Xero employee is already matched to another staff member.' using errcode = '23505';
  end if;
  select xero_employee_id into v_old from hr.xero_employee_links where profile_id = p_profile;
  if v is null then delete from hr.xero_employee_links where profile_id = p_profile;
  else insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by, updated_by) values (p_profile, v, 'manual', auth.uid())
         on conflict (profile_id) do update set xero_employee_id = excluded.xero_employee_id, matched_by = 'manual', updated_by = auth.uid(), updated_at = now();
  end if;
  update hr.xero_employees set details = null, details_at = null where xero_employee_id = v_old and v_old is distinct from v;
  if v_old is distinct from v then perform hr.audit_log(p_profile, case when v is null then 'xero_match_removed' else 'xero_matched' end, '{}'::jsonb); end if;
  return public.hr_xero_state();
end $function$;

create or replace function public.hr_xero_settings_save(p_settings jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare l hr.xero_link; v_rate text := btrim(coalesce(p_settings->>'earningsRateId', '')); v_cal text := btrim(coalesce(p_settings->>'payrollCalendarId', '')); v_over text := btrim(coalesce(p_settings->>'overtimeRateId', ''));
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  select * into l from hr.xero_link where id for update;
  if not p_settings ? 'earningsRateId' then v_rate := l.earnings_rate_id; end if;
  if not p_settings ? 'overtimeRateId' then v_over := l.overtime_rate_id; end if;
  if not p_settings ? 'payrollCalendarId' then v_cal := l.payroll_calendar_id; end if;
  if v_rate <> '' and not exists (select 1 from jsonb_array_elements(l.rates) r where r->>'id' = v_rate) or v_over <> '' and not exists (select 1 from jsonb_array_elements(l.rates) r where r->>'id' = v_over) then
    raise exception 'Pick a pay item from the list read from Xero.' using errcode = '23514';
  end if;
  if v_over <> '' and v_over = v_rate then raise exception 'Ordinary hours and overtime need two different pay items.' using errcode = '23514'; end if;
  if v_cal <> '' and not exists (select 1 from jsonb_array_elements(l.calendars) c where c->>'id' = v_cal) then
    raise exception 'Pick a payroll calendar from the list read from Xero.' using errcode = '23514';
  end if;
  update hr.xero_link set earnings_rate_id = v_rate, overtime_rate_id = v_over, payroll_calendar_id = v_cal, updated_at = now(), updated_by = auth.uid() where id;
  return public.hr_xero_state();
end $function$;

create function public.hr_xero_change_seen() returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  update hr.xero_link set org_change = null, updated_at = now(), updated_by = auth.uid() where id;
  return public.hr_xero_state();
end $$;

-- ---------------------------------------------------------------- what was read from Xero
create or replace function public.hr_xero_sync_store(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare l hr.xero_link; v_matched int := 0; v_recovered int := 0; v_tenant text := left(coalesce(p->>'tenantId', ''), 80); v_name text := left(coalesce(p->>'tenantName', ''), 200); v_changed boolean := false; r record;
begin
  select * into l from hr.xero_link where id for update;
  if v_tenant = '' then raise exception 'The Xero organisation is missing.' using errcode = '22023'; end if;
  if l.tenant_id <> '' and l.tenant_id <> v_tenant then
    v_changed := true;
    update hr.xero_link set org_change = jsonb_build_object('from', l.tenant_name, 'to', v_name, 'at', now(), 'staff', (select count(*) from hr.xero_employee_links), 'leaveTypes', (select count(*) from hr.leave_types where xero_leave_type_id is not null),
        'payItems', (l.earnings_rate_id <> '')::int + (l.overtime_rate_id <> '')::int, 'calendar', l.payroll_calendar_id <> ''),
      earnings_rate_id = '', overtime_rate_id = '', payroll_calendar_id = '', rates = '[]'::jsonb, calendars = '[]'::jsonb, leave_types = '[]'::jsonb, is_demo = null, can_add = null where id;
    delete from hr.xero_employee_links where true;
    delete from hr.xero_employee_adds where true;
    delete from hr.xero_employees where true;
    update hr.leave_types set xero_leave_type_id = null where xero_leave_type_id is not null;
  end if;
  update hr.xero_link set tenant_id = v_tenant, tenant_name = v_name, rates = case when jsonb_typeof(p->'rates') = 'array' then p->'rates' else rates end,
    calendars = case when jsonb_typeof(p->'calendars') = 'array' then p->'calendars' else calendars end, organisations = case when jsonb_typeof(p->'organisations') = 'array' then p->'organisations' else organisations end,
    is_demo = case when p ? 'isDemo' then coalesce((p->>'isDemo')::boolean, false) else is_demo end, can_add = case when p ? 'canAdd' then (p->>'canAdd')::boolean else can_add end, synced_at = case when p ? 'employees' then now() else synced_at end, updated_at = now() where id;
  -- a pay item or calendar that is no longer in Xero is not used any more
  update hr.xero_link x set earnings_rate_id = case when exists (select 1 from jsonb_array_elements(x.rates) e where e->>'id' = x.earnings_rate_id) then x.earnings_rate_id else '' end,
    overtime_rate_id = case when exists (select 1 from jsonb_array_elements(x.rates) e where e->>'id' = x.overtime_rate_id) then x.overtime_rate_id else '' end,
    payroll_calendar_id = case when exists (select 1 from jsonb_array_elements(x.calendars) e where e->>'id' = x.payroll_calendar_id) then x.payroll_calendar_id else '' end where x.id;

  if jsonb_typeof(p->'employees') = 'array' then
    delete from hr.xero_employees x where not exists (select 1 from jsonb_array_elements(p->'employees') e where e->>'id' = x.xero_employee_id);
    insert into hr.xero_employees(xero_employee_id, first_name, last_name, email, status, payroll_calendar_id, synced_at)
      select distinct on (e->>'id') left(e->>'id', 80), left(coalesce(e->>'firstName', ''), 200), left(coalesce(e->>'lastName', ''), 200), left(lower(btrim(coalesce(e->>'email', ''))), 320),
             left(upper(coalesce(e->>'status', '')), 40), left(coalesce(e->>'payrollCalendarId', ''), 80), now()
        from jsonb_array_elements(p->'employees') e where coalesce(e->>'id', '') <> ''
      on conflict (xero_employee_id) do update set first_name = excluded.first_name, last_name = excluded.last_name, email = excluded.email, status = excluded.status, payroll_calendar_id = excluded.payroll_calendar_id, synced_at = now();
    -- somebody we added whose answer was not saved here: found again by the email that was sent
    for r in select a.*, (select min(x.xero_employee_id) from hr.xero_employees x where x.email = a.sent_email and x.status <> 'TERMINATED'
        and not exists (select 1 from hr.xero_employee_links o where o.xero_employee_id = x.xero_employee_id)) found from hr.xero_employee_adds a loop
      if r.found is not null and not exists (select 1 from hr.xero_employee_links k where k.profile_id = r.profile_id) then
        insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by, updated_by) values (r.profile_id, r.found, 'added', r.claimed_by);
        v_recovered := v_recovered + 1;
        delete from hr.xero_employee_adds where profile_id = r.profile_id;
      elsif r.claimed_at < now() - interval '2 minutes' then delete from hr.xero_employee_adds where profile_id = r.profile_id;
      end if;
    end loop;
    -- the exact same email, one person on each side, and nobody else here with the same name
    with s as (select p2.id, lower(p2.email) email from hr.xero_people() i(id) join hr.staff_profiles p2 on p2.id = i.id where coalesce(p2.email, '') <> ''
        and not exists (select 1 from hr.xero_employee_links k where k.profile_id = p2.id)
        and not exists (select 1 from hr.staff_profiles o where o.id <> p2.id and o.status = 'active' and hr.xero_name_key(o.first_name, o.last_name) = hr.xero_name_key(p2.first_name, p2.last_name))),
      x as (select e.email, min(e.xero_employee_id) id from hr.xero_employees e where e.email <> '' and e.status <> 'TERMINATED' group by e.email having count(*) = 1),
      m as (select min(s.id::text)::uuid profile_id, x.id from s join x on x.email = s.email group by x.id having count(*) = 1)
    insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by) select m.profile_id, m.id, 'email' from m
      where not exists (select 1 from hr.xero_employee_links o where o.xero_employee_id = m.id) on conflict do nothing;
    get diagnostics v_matched = row_count;
    update hr.xero_employees x set details = null, details_at = null where details is not null and not exists (select 1 from hr.xero_employee_links k where k.xero_employee_id = x.xero_employee_id);
  end if;

  if p ? 'leaveTypes' then
    update hr.xero_link set leave_types = coalesce((select jsonb_agg(jsonb_build_object('id', left(x->>'id', 80), 'name', left(coalesce(x->>'name', ''), 200),
        'isPaid', coalesce((x->>'isPaid')::boolean, true), 'units', left(coalesce(x->>'units', ''), 40)))
      from jsonb_array_elements(p->'leaveTypes') x where coalesce(x->>'id', '') <> ''), '[]'::jsonb) where id;
    -- leave types not matched yet take the Xero leave type of the same name
    update hr.leave_types t set xero_leave_type_id = x->>'id'
      from hr.xero_link k cross join lateral jsonb_array_elements(k.leave_types) x
     where k.id and t.xero_leave_type_id is null and lower(btrim(x->>'name')) = lower(btrim(t.name))
       and not exists (select 1 from hr.leave_types o where o.xero_leave_type_id = x->>'id');
  end if;
  return jsonb_build_object('employees', (select count(*) from hr.xero_employees where status <> 'TERMINATED'), 'matchedByEmail', v_matched, 'recovered', v_recovered, 'organisationChanged', v_changed,
    -- the matched people whose details are read next, the longest unread first
    'readDetails', coalesce((select jsonb_agg(q.xero_employee_id) from (select x.xero_employee_id from hr.xero_employee_links k join hr.xero_employees x on x.xero_employee_id = k.xero_employee_id where x.status <> 'TERMINATED' order by x.details_at nulls first limit 40) q), '[]'::jsonb));
end $function$;

create function hr.xero_details_clean(d jsonb) returns jsonb language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select jsonb_build_object('firstName', left(coalesce(d->>'firstName', ''), 200), 'middleNames', left(coalesce(d->>'middleNames', ''), 200), 'lastName', left(coalesce(d->>'lastName', ''), 200),
    'email', left(coalesce(d->>'email', ''), 320), 'phone', left(coalesce(d->>'phone', ''), 60), 'dateOfBirth', case when d->>'dateOfBirth' ~ '^\d{4}-\d{2}-\d{2}$' then d->>'dateOfBirth' else '' end,
    'startDate', case when d->>'startDate' ~ '^\d{4}-\d{2}-\d{2}$' then d->>'startDate' else '' end, 'jobTitle', left(coalesce(d->>'jobTitle', ''), 150),
    'address', jsonb_build_object('line1', left(coalesce(d->'address'->>'line1', ''), 200), 'line2', left(coalesce(d->'address'->>'line2', ''), 200), 'suburb', left(coalesce(d->'address'->>'suburb', ''), 100),
      'state', left(coalesce(d->'address'->>'state', ''), 100), 'postcode', left(coalesce(d->'address'->>'postcode', ''), 20))) $$;

create function public.hr_xero_details_store(p jsonb) returns integer language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare v integer;
begin
  update hr.xero_employees x set details = hr.xero_details_clean(e->'details'), details_at = now(), status = coalesce(nullif(upper(left(e->>'status', 40)), ''), x.status),
      payroll_calendar_id = coalesce(left(e->>'payrollCalendarId', 80), x.payroll_calendar_id)
    from jsonb_array_elements(p) e where x.xero_employee_id = e->>'id' and jsonb_typeof(e->'details') = 'object' and exists (select 1 from hr.xero_employee_links k where k.xero_employee_id = x.xero_employee_id);
  get diagnostics v = row_count;
  return v;
end $$;

create function public.hr_xero_access_store(p_can_add boolean) returns void language sql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
  update hr.xero_link set can_add = p_can_add, updated_at = now() where id $$;

-- ---------------------------------------------------------------- Xero to Skyline: only what the admin ticked
create function public.hr_xero_fill(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare r jsonb; f jsonb; c jsonb; p hr.staff_profiles; e hr.employment; x jsonb; v_profile uuid; v_field text; v_done text[]; v_left jsonb; v_results jsonb := '[]'::jsonb; v_phone text; v_a jsonb;
begin
  perform hr.require_admin();
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Tick what to take from Xero.' using errcode = '22023'; end if;
  if jsonb_array_length(p_rows) > 200 then raise exception 'Choose up to 200 people at a time.' using errcode = '22023'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    v_profile := (r->>'profileId')::uuid; v_done := '{}'; v_left := '[]'::jsonb;
    if v_profile not in (select hr.xero_people()) then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
    select * into p from hr.staff_profiles where id = v_profile for update;
    insert into hr.employment(profile_id) values (v_profile) on conflict (profile_id) do nothing;
    select * into e from hr.employment where profile_id = v_profile for update;
    select y.details into x from hr.xero_employee_links k join hr.xero_employees y on y.xero_employee_id = k.xero_employee_id where k.profile_id = v_profile and y.status <> 'TERMINATED';
    if x is null then v_left := v_left || jsonb_build_object('label', 'Everything', 'reason', 'Not matched, or not read from Xero yet.'); end if;
    for f in select value from jsonb_array_elements(case when x is null or jsonb_typeof(r->'fields') is distinct from 'array' then '[]'::jsonb else r->'fields' end) loop
      v_field := f->>'field';
      select value into c from jsonb_array_elements(hr.xero_compare(hr.xero_here(v_profile), x)) where value->>'field' = v_field and (value->>'fill')::boolean;
      if c is null then raise exception 'That detail is not taken from Xero.' using errcode = '22023'; end if;
      continue when c->>'state' = 'same' or c->>'there' = '';
      -- never silently: a value that is here is replaced only when the admin chose Xero's, and saw the value that is here now
      if c->>'state' <> 'missing_here' and not (coalesce((f->>'replace')::boolean, false) and f->>'here' is not distinct from c->>'here') then
        v_left := v_left || jsonb_build_object('label', c->>'label', 'reason', 'Skyline has another value. Choose which one to keep.'); continue;
      end if;
      begin
        if v_field = 'dateOfBirth' then update hr.staff_profiles set date_of_birth = (x->>'dateOfBirth')::date where id = v_profile;
        elsif v_field = 'startDate' then update hr.employment set joining_date = (x->>'startDate')::date where profile_id = v_profile;
        elsif v_field = 'jobTitle' then update hr.employment set job_title = btrim(x->>'jobTitle') where profile_id = v_profile;
        elsif v_field = 'phone' then
          v_phone := hr.xero_phone(x->>'phone');
          if v_phone is null or hr.v_phone_problem(v_phone, 'missing') <> '' then raise exception 'It is not a complete phone number in Xero.' using errcode = '22023'; end if;
          if exists (select 1 from hr.staff_profiles o where o.id <> v_profile and o.phone_e164 = v_phone) then raise exception 'Another staff record already uses this number.' using errcode = '22023'; end if;
          update hr.staff_profiles set phone_e164 = v_phone where id = v_profile;
        elsif v_field = 'address' then
          v_a := x->'address';
          update hr.staff_profiles set address_street = btrim(v_a->>'line1'), address_line2 = btrim(v_a->>'line2'), address_suburb = btrim(v_a->>'suburb'),
            address_state = coalesce(hr.xero_state(v_a->>'state'), btrim(v_a->>'state')), address_postcode = btrim(v_a->>'postcode'), address_country = 'Australia' where id = v_profile;
        end if;
        v_done := v_done || (c->>'label');
      exception when check_violation or invalid_parameter_value or datetime_field_overflow then v_left := v_left || jsonb_build_object('label', c->>'label', 'reason', sqlerrm);
      end;
    end loop;
    if cardinality(v_done) > 0 then perform hr.audit_log(v_profile, 'xero_details_filled', jsonb_build_object('fields', to_jsonb(v_done))); end if;
    v_results := v_results || jsonb_build_object('profileId', v_profile, 'name', hr.staff_name(p), 'filled', to_jsonb(v_done), 'left', v_left);
  end loop;
  return jsonb_build_object('results', v_results, 'state', public.hr_xero_state());
end $$;

-- ---------------------------------------------------------------- Skyline to Xero: one add at a time per person
create function public.hr_xero_add_claim(p_profile uuid, p_tenant text, p_by uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare l hr.xero_link; j jsonb; a hr.xero_employee_adds; v_base jsonb;
begin
  perform 1 from hr.staff_profiles where id = p_profile for update;
  if not found or p_profile not in (select hr.xero_people()) then return jsonb_build_object('profileId', p_profile, 'name', '', 'outcome', 'refused', 'reason', 'Only active staff who are paid through payroll are added to Xero.'); end if;
  select * into l from hr.xero_link where id;
  j := hr.xero_person_json(p_profile);
  v_base := jsonb_build_object('profileId', p_profile, 'name', j->>'name');
  if l.tenant_id is distinct from p_tenant then return v_base || jsonb_build_object('outcome', 'refused', 'reason', 'The Xero organisation has changed. Read from Xero first.'); end if;
  if j->>'xeroEmployeeId' is not null then return v_base || jsonb_build_object('outcome', 'matched', 'reason', 'Already in Xero and matched.'); end if;
  if j->>'status' in ('suggested', 'choose') then return v_base || jsonb_build_object('outcome', 'exists', 'candidates', j->'candidates', 'reason', case when j->'candidates'->0->>'by' = 'email' then 'An employee with this email is already in Xero.' else 'An employee with this name is already in Xero.' end); end if;
  if jsonb_array_length(j->'missing') > 0 then return v_base || jsonb_build_object('outcome', 'missing', 'missing', j->'missing', 'reason', 'Details missing: ' || (select string_agg(m, ', ') from jsonb_array_elements_text(j->'missing') m) || '.'); end if;
  if l.payroll_calendar_id = '' then return v_base || jsonb_build_object('outcome', 'refused', 'reason', 'Choose the payroll calendar first.'); end if;
  select * into a from hr.xero_employee_adds where profile_id = p_profile for update;
  if a.profile_id is not null then return v_base || jsonb_build_object('outcome', 'busy', 'reason', 'This person is being added already. Read from Xero in two minutes to see the result.'); end if;
  insert into hr.xero_employee_adds(profile_id, tenant_id, sent_email, claimed_by) values (p_profile, p_tenant, lower(j->>'email'), p_by);
  return v_base || jsonb_build_object('outcome', 'send', 'details', hr.xero_here(p_profile), 'payrollCalendarId', l.payroll_calendar_id);
end $$;

-- p_xero_id null: Xero refused, so nothing was made and the person can be tried again.
create function public.hr_xero_add_finish(p_profile uuid, p_tenant text, p_xero_id text, p_details jsonb, p_by uuid) returns boolean language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare a hr.xero_employee_adds; l hr.xero_link; h jsonb := hr.xero_here(p_profile);
begin
  select * into l from hr.xero_link where id;
  select * into a from hr.xero_employee_adds where profile_id = p_profile for update;
  if p_xero_id is null then delete from hr.xero_employee_adds where profile_id = p_profile; return true; end if;
  if l.tenant_id is distinct from p_tenant then return false; end if;
  insert into hr.xero_employees(xero_employee_id, first_name, last_name, email, status, payroll_calendar_id, details, details_at)
    values (left(p_xero_id, 80), h->>'firstName', h->>'lastName', lower(h->>'email'), 'ACTIVE', l.payroll_calendar_id, hr.xero_details_clean(p_details), now())
    on conflict (xero_employee_id) do update set details = excluded.details, details_at = now();
  insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by, updated_by) values (p_profile, left(p_xero_id, 80), 'added', p_by)
    on conflict (profile_id) do update set xero_employee_id = excluded.xero_employee_id, matched_by = 'added', updated_by = p_by, updated_at = now();
  delete from hr.xero_employee_adds where profile_id = p_profile;
  perform set_config('hr.actor', coalesce(p_by::text, ''), true); perform set_config('hr.actor_kind', 'admin', true);
  perform hr.audit_log(p_profile, 'xero_employee_added', jsonb_build_object('organisation', l.tenant_name));
  return true;
end $$;

create function public.hr_xero_update_context(p_profile uuid) returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $$
begin
  if p_profile not in (select hr.xero_people()) then return null; end if;
  return hr.xero_person_json(p_profile) || jsonb_build_object('details', hr.xero_here(p_profile), 'stored', (select x.details from hr.xero_employees x where x.xero_employee_id = hr.xero_id(p_profile)));
end $$;

create function public.hr_xero_update_finish(p_profile uuid, p_fields text[], p_details jsonb, p_by uuid) returns void language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
begin
  update hr.xero_employees set details = hr.xero_details_clean(p_details), details_at = now(), first_name = coalesce(nullif(p_details->>'firstName', ''), first_name), last_name = coalesce(nullif(p_details->>'lastName', ''), last_name),
    email = coalesce(nullif(lower(p_details->>'email'), ''), email) where xero_employee_id = hr.xero_id(p_profile);
  perform set_config('hr.actor', coalesce(p_by::text, ''), true); perform set_config('hr.actor_kind', 'admin', true);
  perform hr.audit_log(p_profile, 'xero_employee_updated', jsonb_build_object('fields', to_jsonb(p_fields)));
end $$;

-- ---------------------------------------------------------------- approved hours
create function hr.xero_period_people(p_period uuid) returns setof uuid language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select e.id from hr.period_employees(p_period) e(id) where e.id in (select hr.xero_people()) $$;

-- The one calculation behind the CSV and the timesheets.
create function hr.xero_period_lines(p_period uuid) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select coalesce(jsonb_agg(jsonb_build_object('profileId', e.id, 'xeroEmployeeId', hr.xero_id(e.id), 'employeeName', hr.staff_name(sp), 'date', d.day, 'payItem', d.pay_item, 'hours', d.hours, 'leaveTypeCode', d.leave_type_code)
      order by hr.staff_name(sp), d.day, d.pay_item), '[]'::jsonb)
    from hr.xero_period_people(p_period) e(id) join hr.staff_profiles sp on sp.id = e.id cross join lateral hr.period_day_lines(p_period, e.id) d $$;

-- The period of a Xero payroll calendar nearest to ours. Its StartDate is the start of the upcoming period; the type gives the length.
create function hr.xero_calendar_period(p_cal jsonb, p_from date, p_to date) returns jsonb language plpgsql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
declare d date := nullif(p_cal->>'startDate', '')::date; t text := p_cal->>'type'; n integer; f date; e date; v_from date; v_to date; k integer; m integer;
begin
  if d is null then return null; end if;
  n := case t when 'WEEKLY' then 7 when 'FORTNIGHTLY' then 14 when 'FOURWEEKLY' then 28 end;
  if n is not null then
    v_from := d + (round((p_from - d)::numeric / n)::integer * n); v_to := v_from + n - 1;
  elsif t in ('MONTHLY', 'QUARTERLY') then
    m := case t when 'MONTHLY' then 1 else 3 end;
    for k in select g from generate_series(-1, 1) g loop
      f := (d + make_interval(months => (floor(((extract(year from p_from) - extract(year from d)) * 12 + extract(month from p_from) - extract(month from d)) / m)::integer + k) * m))::date;
      e := (f + make_interval(months => m))::date - 1;
      if v_from is null or abs(f - p_from) < abs(v_from - p_from) then v_from := f; v_to := e; end if;
    end loop;
  elsif t = 'TWICEMONTHLY' then
    if extract(day from p_from) between 9 and 23 then v_from := date_trunc('month', p_from)::date + 15; v_to := (date_trunc('month', p_from) + interval '1 month')::date - 1;
    else v_from := (case when extract(day from p_from) > 23 then date_trunc('month', p_from) + interval '1 month' else date_trunc('month', p_from) end)::date; v_to := v_from + 14; end if;
  else return null; end if;
  return jsonb_build_object('from', v_from, 'to', v_to, 'ok', v_from = p_from and v_to = p_to);
end $$;

create function hr.xero_range(p_from date, p_to date) returns text language sql stable set search_path to 'pg_catalog', 'pg_temp' as $$ select to_char(p_from, 'FMDD Mon YYYY') || ' to ' || to_char(p_to, 'FMDD Mon YYYY') $$;

drop function public.hr_xero_hours(date, date);
create function hr.xero_hours_json(p_period uuid) returns jsonb language plpgsql stable security definer set search_path to 'hr', 'pg_temp' as $$
declare p hr.pay_periods; l hr.xero_link; v_lines jsonb; v_cal jsonb; v_match jsonb; v_block text[] := '{}'; v_staff jsonb := '[]'::jsonb; r record; t hr.xero_timesheets; x hr.xero_employees; v_mine jsonb; v_ord numeric; v_over numeric; v_days jsonb; v_other jsonb;
  v_state text; v_reason text; v_over_total numeric := 0; v_open boolean := false; v_ready integer := 0; v_left integer := 0; v_export hr.xero_exports; v_theirs text;
begin
  select * into p from hr.pay_periods where id = p_period;
  if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
  select * into l from hr.xero_link where id;
  select value into v_cal from jsonb_array_elements(l.calendars) where value->>'id' = l.payroll_calendar_id;
  v_match := hr.xero_calendar_period(v_cal, p.start_date, p.end_date);
  -- hours are shown and sent only once the period is locked: until then they can still change
  v_lines := case when p.status = 'open' then '[]'::jsonb else hr.xero_period_lines(p.id) end;
  for r in select sp.id, hr.staff_name(sp) name, ep.pay_basis, hr.xero_id(sp.id) xero_id, exists (select 1 from hr.timesheet_approvals a where a.period_id = p.id and a.profile_id = sp.id and a.status = 'approved') approved
      from hr.xero_period_people(p.id) e(id) join hr.staff_profiles sp on sp.id = e.id left join hr.employee_pay ep on ep.profile_id = sp.id order by hr.staff_name(sp), sp.id loop
    select coalesce(jsonb_agg(value), '[]'::jsonb) into v_mine from jsonb_array_elements(v_lines) where value->>'profileId' = r.id::text;
    select coalesce(sum((m->>'hours')::numeric) filter (where m->>'payItem' = 'Ordinary'), 0), coalesce(sum((m->>'hours')::numeric) filter (where m->>'payItem' = 'Overtime'), 0) into v_ord, v_over from jsonb_array_elements(v_mine) m;
    select coalesce(jsonb_agg(jsonb_build_object('date', q.d, 'ordinary', q.o, 'overtime', q.v) order by q.d), '[]'::jsonb) into v_days from (select m->>'date' d, coalesce(sum((m->>'hours')::numeric) filter (where m->>'payItem' = 'Ordinary'), 0) o,
        coalesce(sum((m->>'hours')::numeric) filter (where m->>'payItem' = 'Overtime'), 0) v from jsonb_array_elements(v_mine) m where m->>'payItem' in ('Ordinary', 'Overtime') group by 1) q;
    select coalesce(jsonb_agg(jsonb_build_object('date', m->>'date', 'item', m->>'payItem', 'hours', (m->>'hours')::numeric) order by m->>'date'), '[]'::jsonb) into v_other from jsonb_array_elements(v_mine) m where m->>'payItem' not in ('Ordinary', 'Overtime');
    t := null; x := null; v_reason := null;
    select * into t from hr.xero_timesheets y where y.period_id = p.id and y.profile_id = r.id and y.tenant_id = l.tenant_id;
    select * into x from hr.xero_employees y where y.xero_employee_id = r.xero_id;
    v_theirs := coalesce((select c->>'name' from jsonb_array_elements(l.calendars) c where c->>'id' = x.payroll_calendar_id), 'another calendar');
    if r.pay_basis = 'salary' then v_state := 'salary'; v_reason := 'Paid by salary in Xero, no timesheet sent';
    elsif r.pay_basis is null then v_state := 'blocked'; v_reason := 'Set how they are paid (hourly or salary) first';
    elsif p.status = 'open' then v_state := 'blocked'; v_reason := 'The period is still open';
    elsif not r.approved then v_state := 'blocked'; v_reason := 'Hours not approved';
    elsif t.status in ('sent', 'in_xero') and t.hours is distinct from v_ord + v_over then v_state := 'check'; v_reason := 'Xero has ' || coalesce(t.hours, 0) || ' hours, Skyline has ' || (v_ord + v_over) || '. Not sent again';
    elsif t.status = 'sent' then v_state := 'sent'; v_reason := 'Sent to Xero as a draft';
    elsif t.status = 'in_xero' then v_state := 'in_xero'; v_reason := 'Already in Xero with the same hours. Not sent again';
    elsif v_ord + v_over = 0 then v_state := 'none'; v_reason := 'No worked hours in this period';
    elsif r.xero_id = '' then v_state := 'blocked'; v_reason := 'Not matched to a Xero employee';
    elsif x.xero_employee_id is null or x.status = 'TERMINATED' then v_state := 'blocked'; v_reason := 'Their Xero employee has left or is gone. Match again';
    elsif t.status = 'sending' then v_state := 'sending'; v_reason := 'Being sent. Check again in two minutes';
    elsif l.payroll_calendar_id <> '' and x.payroll_calendar_id = '' then v_state := 'blocked'; v_reason := 'No payroll calendar in Xero. Set it on the employee in Xero';
    elsif l.payroll_calendar_id <> '' and x.payroll_calendar_id <> l.payroll_calendar_id then v_state := 'blocked'; v_reason := 'On ' || v_theirs || ' in Xero, not on ' || coalesce(v_cal->>'name', 'the chosen calendar');
    elsif t.status = 'failed' then v_state := 'failed'; v_reason := coalesce(nullif(t.error, ''), 'Xero did not accept it');
    else v_state := 'ready'; end if;
    if v_state in ('ready', 'failed') then v_ready := v_ready + 1; v_over_total := v_over_total + v_over; end if;
    -- somebody who still has to be handled before the whole period is in Xero
    if v_state in ('ready', 'failed', 'sending', 'blocked', 'check') then v_left := v_left + 1; end if;
    v_staff := v_staff || jsonb_build_object('profileId', r.id, 'name', r.name, 'xeroEmployeeId', nullif(r.xero_id, ''), 'payBasis', r.pay_basis, 'state', v_state, 'reason', v_reason, 'ordinary', v_ord, 'overtime', v_over, 'days', v_days, 'other', v_other);
  end loop;
  select * into v_export from hr.xero_exports e where e.period_id = p.id order by e.exported_at desc limit 1;
  if p.status = 'open' then v_block := v_block || 'Lock this period in Approve hours first. Only approved hours of a locked period go to Xero.'::text;
  elsif p.status = 'exported' and coalesce(v_export.via, 'csv') = 'csv' then v_block := v_block || ('This period was exported as a CSV' || coalesce(' on ' || to_char(v_export.exported_at at time zone hr.tz(), 'FMDD Mon YYYY'), '') || '. Sending it as well could pay people twice.');
  elsif p.status = 'exported' then v_block := v_block || 'Every timesheet of this period is in Xero.'::text; end if;
  if l.tenant_id = '' then v_block := v_block || 'Read from Xero first.'::text;
  elsif p.status <> 'exported' then
    if l.earnings_rate_id = '' then v_block := v_block || 'Choose the pay item for ordinary hours.'::text; end if;
    if v_over_total > 0 and l.overtime_rate_id = '' then v_block := v_block || ('There are ' || v_over_total || ' overtime hours and no pay item for overtime is chosen. Choose it first.'); end if;
    if v_cal is null then v_block := v_block || 'Choose the payroll calendar.'::text;
    elsif v_match is null then v_block := v_block || ('The dates of ' || (v_cal->>'name') || ' could not be read from Xero.');
    elsif not (v_match->>'ok')::boolean then v_block := v_block || ('The dates do not match. Skyline: ' || hr.xero_range(p.start_date, p.end_date) || '. ' || btrim(v_cal->>'name') || ' in Xero: ' || hr.xero_range((v_match->>'from')::date, (v_match->>'to')::date) || '. Make them the same before sending.'); end if;
  end if;
  return jsonb_build_object('period', hr.period_json(p), 'tenantId', nullif(l.tenant_id, ''), 'tenantName', nullif(l.tenant_name, ''), 'isDemo', coalesce(l.is_demo, false), 'calendar', case when v_cal is null then null else jsonb_build_object('name', btrim(v_cal->>'name')) || coalesce(v_match, '{}'::jsonb) end,
    'earningsRateId', nullif(l.earnings_rate_id, ''), 'overtimeRateId', nullif(l.overtime_rate_id, ''), 'block', to_jsonb(v_block), 'staff', v_staff, 'ready', v_ready, 'left', v_left);
end $$;

create function public.hr_xero_hours(p_period uuid) returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  return hr.xero_hours_json(p_period);
end $$;

-- What Xero already has for these dates: [{xeroEmployeeId, timesheetId, status, hours}]. Rows of ours that are gone from Xero can be sent again.
create function public.hr_xero_timesheets_seen(p_period uuid, p_tenant text, p_found jsonb) returns void language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare l hr.xero_link; p hr.pay_periods;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  select * into l from hr.xero_link where id;
  if p.id is null or p.status = 'exported' or l.tenant_id is distinct from p_tenant then return; end if;
  insert into hr.xero_timesheets as t (period_id, profile_id, tenant_id, is_demo, xero_employee_id, status, timesheet_id, xero_status, hours)
    select p.id, k.profile_id, p_tenant, coalesce(l.is_demo, false), k.xero_employee_id, 'in_xero', left(min(f->>'timesheetId'), 80), left(min(f->>'status'), 40), sum((f->>'hours')::numeric)
      from jsonb_array_elements(p_found) f join hr.xero_employee_links k on k.xero_employee_id = f->>'xeroEmployeeId' join hr.employee_pay ep on ep.profile_id = k.profile_id and ep.pay_basis = 'hourly'
      where k.profile_id in (select hr.xero_period_people(p.id)) group by k.profile_id, k.xero_employee_id
    on conflict (period_id, profile_id, tenant_id) do update set status = case when t.status in ('sending', 'sent') then 'sent' else 'in_xero' end, timesheet_id = excluded.timesheet_id, xero_status = excluded.xero_status, hours = excluded.hours, error = '', updated_at = now();
  update hr.xero_timesheets t set status = 'failed', error = case when t.status = 'sending' then 'Xero did not confirm it. Send it again.' else 'It was deleted in Xero. It can be sent again.' end, timesheet_id = '', hours = null, updated_at = now()
    where t.period_id = p.id and t.tenant_id = p_tenant and t.status in ('sending', 'sent', 'in_xero') and t.updated_at < now() - interval '2 minutes'
      and not exists (select 1 from jsonb_array_elements(p_found) f where f->>'xeroEmployeeId' = t.xero_employee_id);
end $$;

-- Takes the people who can be sent now; a second click or a second admin finds them taken.
create function public.hr_xero_timesheets_claim(p_period uuid, p_profiles uuid[], p_tenant text, p_by uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare j jsonb; v_take jsonb;
begin
  perform 1 from hr.pay_periods where id = p_period for update;
  j := hr.xero_hours_json(p_period);
  if j->>'tenantId' is distinct from p_tenant then return jsonb_build_object('error', 'The Xero organisation has changed. Read from Xero first.'); end if;
  if jsonb_array_length(j->'block') > 0 then return jsonb_build_object('error', (select string_agg(b, ' ') from jsonb_array_elements_text(j->'block') b)); end if;
  select coalesce(jsonb_agg(s), '[]'::jsonb) into v_take from (select s from jsonb_array_elements(j->'staff') s where s->>'state' in ('ready', 'failed') and (p_profiles is null or (s->>'profileId')::uuid = any(p_profiles)) limit 40) q;
  insert into hr.xero_timesheets(period_id, profile_id, tenant_id, is_demo, xero_employee_id, status, hours, updated_by)
    select p_period, (s->>'profileId')::uuid, p_tenant, (j->>'isDemo')::boolean, s->>'xeroEmployeeId', 'sending', (s->>'ordinary')::numeric + (s->>'overtime')::numeric, p_by from jsonb_array_elements(v_take) s
    on conflict (period_id, profile_id, tenant_id) do update set status = 'sending', is_demo = excluded.is_demo, xero_employee_id = excluded.xero_employee_id, hours = excluded.hours, timesheet_id = '', xero_status = '', error = '', updated_at = now(), updated_by = excluded.updated_by;
  return (j - 'staff') || jsonb_build_object('take', v_take);
end $$;

create function hr.xero_export_make(p_period uuid, p_by uuid, p_via text) returns hr.xero_exports language plpgsql security definer set search_path to 'hr', 'pg_temp' as $$
declare v_lines jsonb := hr.xero_period_lines(p_period); x hr.xero_exports;
begin
  insert into hr.xero_exports(period_id, exported_by, employee_count, line_count, lines, csv, via, tenant_name)
    values (p_period, p_by, (select count(*) from hr.xero_period_people(p_period)), jsonb_array_length(v_lines), v_lines, hr.xero_csv(v_lines), p_via, (select l.tenant_name from hr.xero_link l where l.id)) returning * into x;
  update hr.pay_periods set status = 'exported', exported_at = now() where id = p_period;
  return x;
end $$;

-- What Xero answered, person by person: [{profileId, status: sent | failed | unknown, timesheetId, error, timesheet}]. The period becomes final only when
-- everybody who gets a timesheet is in Xero; a demo company never makes it final.
create function public.hr_xero_timesheets_done(p_period uuid, p_tenant text, p_results jsonb, p_by uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare p hr.pay_periods; l hr.xero_link; j jsonb; v_sent integer; v_failed integer; v_final boolean := false;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  select * into l from hr.xero_link where id;
  update hr.xero_timesheets t set status = r->>'status', timesheet_id = left(coalesce(r->>'timesheetId', ''), 80), xero_status = case when r->>'status' = 'sent' then 'DRAFT' else '' end, error = left(coalesce(r->>'error', ''), 600),
      hours = case when r->>'status' = 'sent' then t.hours end, updated_at = now(), updated_by = p_by
    from jsonb_array_elements(p_results) r where t.period_id = p.id and t.tenant_id = p_tenant and t.profile_id = (r->>'profileId')::uuid and t.status = 'sending' and r->>'status' in ('sent', 'failed');
  select count(*) filter (where r->>'status' = 'sent'), count(*) filter (where r->>'status' <> 'sent') into v_sent, v_failed from jsonb_array_elements(p_results) r;
  insert into hr.xero_pushes(period_start, period_end, period_id, status, hours_source, lines, result, created_by, tenant_id, tenant_name)
    values (p.start_date, p.end_date, p.id, case when v_failed = 0 then 'sent' when v_sent = 0 then 'failed' else 'partial' end, 'approved_hours',
      coalesce((select jsonb_agg(r->'timesheet') from jsonb_array_elements(p_results) r where r->>'status' = 'sent' and r ? 'timesheet'), '[]'::jsonb),
      jsonb_build_object('people', coalesce((select jsonb_agg(jsonb_build_object('profileId', r->>'profileId', 'status', r->>'status', 'timesheetId', r->>'timesheetId', 'error', r->>'error')) from jsonb_array_elements(p_results) r), '[]'::jsonb)), p_by, p_tenant,
      case when l.tenant_id = p_tenant then l.tenant_name else '' end);
  if l.tenant_id = p_tenant then
    j := hr.xero_hours_json(p.id);
    if p.status = 'locked' and not coalesce(l.is_demo, false) and (j->>'left')::integer = 0 and v_sent > 0 then perform hr.xero_export_make(p.id, p_by, 'xero'); v_final := true; end if;
  end if;
  return jsonb_build_object('sent', v_sent, 'failed', v_failed, 'final', v_final, 'hours', hr.xero_hours_json(p.id));
end $$;

-- ---------------------------------------------------------------- the CSV on the same lines and the same state
create or replace function public.hr_admin_xero_export(p_period uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare p hr.pay_periods; v_missing text;
begin
 perform hr.require_admin();
 select * into p from hr.pay_periods where id = p_period for update;
 if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
 if p.status = 'exported' then raise exception 'This period was already exported.' using errcode = '22023'; end if;
 if p.status <> 'locked' then raise exception 'Lock the period before exporting it.' using errcode = '22023'; end if;
 if hr.xero_period_sent(p.id) > 0 then raise exception 'Some timesheets of this period are already in Xero. Send the rest to Xero instead of exporting a CSV, so nobody is paid twice.' using errcode = '22023'; end if;
 if not exists (select 1 from hr.xero_period_people(p.id)) then raise exception 'No employee is on this pay schedule.' using errcode = '22023'; end if;
 select string_agg(hr.staff_name(sp), ', ' order by hr.staff_name(sp)) into v_missing from hr.xero_period_people(p.id) e(profile_id) join hr.staff_profiles sp on sp.id = e.profile_id
  where not exists (select 1 from hr.timesheet_approvals a where a.period_id = p.id and a.profile_id = e.profile_id and a.status = 'approved');
 if v_missing is not null then raise exception 'Not yet approved: %.', v_missing using errcode = '22023'; end if;
 select string_agg(hr.staff_name(sp), ', ' order by hr.staff_name(sp)) into v_missing from hr.xero_period_people(p.id) e(profile_id) join hr.staff_profiles sp on sp.id = e.profile_id where hr.xero_id(e.profile_id) = '';
 if v_missing is not null then raise exception 'Missing Xero employee id: %.', v_missing using errcode = '22023'; end if;
 return hr.xero_export_json(hr.xero_export_make(p.id, auth.uid(), 'csv'), true);
end $function$;

-- How many people of the period are in Xero (or on their way) in the organisation connected now; a demo company does not count.
create function hr.xero_period_sent(p_period uuid) returns integer language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select count(*)::integer from hr.xero_timesheets t join hr.xero_link l on l.id and l.tenant_id = t.tenant_id where t.period_id = p_period and t.status in ('sending', 'sent', 'in_xero') and not t.is_demo $$;

create or replace function public.hr_admin_xero_readiness(p_period uuid) returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare p hr.pay_periods;
begin
 perform hr.require_admin();
 select * into p from hr.pay_periods where id = p_period;
 if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object('period', hr.period_json(p), 'inXero', hr.xero_period_sent(p.id),
  'employees', coalesce((select jsonb_agg(jsonb_build_object('profileId', e.profile_id, 'name', hr.staff_name(sp), 'xeroEmployeeId', hr.xero_id(e.profile_id),
    'approved', exists (select 1 from hr.timesheet_approvals a where a.period_id = p.id and a.profile_id = e.profile_id and a.status = 'approved')) order by hr.staff_name(sp))
    from hr.xero_period_people(p.id) e(profile_id) join hr.staff_profiles sp on sp.id = e.profile_id), '[]'::jsonb),
  'exports', coalesce((select jsonb_agg(hr.xero_export_json(x, false) order by x.exported_at desc) from hr.xero_exports x where x.period_id = p.id), '[]'::jsonb));
end $function$;

create or replace function hr.xero_export_json(x hr.xero_exports, p_with_lines boolean) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $function$
 select jsonb_build_object('id', x.id, 'periodId', x.period_id, 'exportedAt', x.exported_at, 'employeeCount', x.employee_count, 'lineCount', x.line_count, 'via', x.via, 'tenantName', nullif(x.tenant_name, ''),
  'exportedByName', (select u.name from public.cms_users u where u.auth_user_id = x.exported_by),
  'period', (select hr.period_json(p) from hr.pay_periods p where p.id = x.period_id))
  || case when p_with_lines then jsonb_build_object('lines', x.lines, 'csv', x.csv) else '{}'::jsonb end;
$function$;

create or replace function hr.period_in_use(p_period uuid) returns boolean language sql stable security definer set search_path to 'hr', 'pg_temp' as $function$
 select exists (select 1 from hr.timesheet_approvals a where a.period_id = p_period)
  or exists (select 1 from hr.leave_ledger l where l.period_id = p_period)
  or exists (select 1 from hr.xero_timesheets t where t.period_id = p_period)
  or exists (select 1 from hr.xero_exports x where x.period_id = p_period);
$function$;

-- ---------------------------------------------------------------- the other readers and writers of the match
create or replace function hr.employee_pay_json(p_profile uuid) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $function$
 select jsonb_build_object('profileId', p_profile, 'payScheduleId', ep.pay_schedule_id, 'payScheduleName', (select s.name from hr.pay_schedules s where s.id = ep.pay_schedule_id),
  'payBasis', ep.pay_basis, 'rate', ep.rate, 'ordinaryHoursWeek', ep.ordinary_hours_week, 'usualWorkDays', to_jsonb(ep.usual_work_days), 'award', ep.award,
  'xeroEmployeeId', hr.xero_id(p_profile), 'xeroEmployeeName', (select nullif(btrim(e.first_name || ' ' || e.last_name), '') from hr.xero_employees e where e.xero_employee_id = hr.xero_id(p_profile)), 'updatedAt', ep.updated_at,
  'effectiveOrdinaryHoursWeek', hr.employee_ordinary_hours_week(p_profile), 'effectiveUsualWorkDays', to_jsonb(hr.employee_work_days(p_profile)),
  'dailyHours', hr.employee_daily_hours(p_profile))
 from (select 1) x left join hr.employee_pay ep on ep.profile_id = p_profile;
$function$;

create function hr.xero_id_save(p_profile uuid, p_xero_id text) returns void language plpgsql security definer set search_path to 'hr', 'pg_temp' as $$
declare v text := left(btrim(coalesce(p_xero_id, '')), 80);
begin
 if v = hr.xero_id(p_profile) then return; end if;
 if v = '' then delete from hr.xero_employee_links where profile_id = p_profile; return; end if;
 if exists (select 1 from hr.xero_employees) and not exists (select 1 from hr.xero_employees where xero_employee_id = v and status <> 'TERMINATED') then
  raise exception 'That Xero employee is not in the list. Match the person on HR, Xero export.' using errcode = '23514'; end if;
 if exists (select 1 from hr.xero_employee_links where xero_employee_id = v and profile_id <> p_profile) then raise exception 'That Xero employee is already matched to another staff member.' using errcode = '23505'; end if;
 insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by, updated_by) values (p_profile, v, 'pay_record', auth.uid())
  on conflict (profile_id) do update set xero_employee_id = excluded.xero_employee_id, matched_by = 'pay_record', updated_by = auth.uid(), updated_at = now();
end $$;

do $patch$
declare v text; v_new text; v_n integer;
  procedure_missing constant text := 'XERO-EMPLOYEE-EXCHANGE: a function is not as expected: %';
begin
  -- pay details: the match is saved in the links, and only when the caller sent it
  v := replace(pg_get_functiondef('public.hr_admin_employee_pay_save(uuid, jsonb)'::regprocedure), E'\r', '');
  v_new := replace(v, 'award, xero_employee_id, updated_by)', 'award, updated_by)');
  v_new := replace(v_new, 'left(btrim(coalesce(p_pay->>''award'', '''')), 150), left(btrim(coalesce(p_pay->>''xeroEmployeeId'', '''')), 80), auth.uid())', 'left(btrim(coalesce(p_pay->>''award'', '''')), 150), auth.uid())');
  v_new := replace(v_new, E'\n  xero_employee_id = excluded.xero_employee_id, updated_by = excluded.updated_by;', E' updated_by = excluded.updated_by;\n if p_pay ? ''xeroEmployeeId'' then perform hr.xero_id_save(p_profile, p_pay->>''xeroEmployeeId''); end if;');
  if v_new ~ 'xero_employee_id' or v_new !~ 'hr\.xero_id_save' or v_new !~ 'award, updated_by\)' then raise exception '%', format(procedure_missing, 'hr_admin_employee_pay_save'); end if;
  execute v_new;
  v := replace(pg_get_functiondef('public.hr_admin_onboarding_pay_save(uuid, jsonb)'::regprocedure), E'\r', '');
  v_new := replace(v, ', ''xeroEmployeeId'', coalesce(p_details->>''xeroEmployeeId'', ''''))', ') || case when coalesce(p_details->>''xeroEmployeeId'', '''') <> '''' then jsonb_build_object(''xeroEmployeeId'', p_details->>''xeroEmployeeId'') else ''{}''::jsonb end');
  if v_new = v then raise exception '%', format(procedure_missing, 'hr_admin_onboarding_pay_save'); end if;
  execute v_new;
  v := replace(pg_get_functiondef('hr.period_summary(uuid, uuid)'::regprocedure), E'\r', '');
  v_new := replace(v, 'coalesce(ep.xero_employee_id, '''')', 'hr.xero_id(p_profile)');
  if v_new = v then raise exception '%', format(procedure_missing, 'period_summary'); end if;
  execute v_new;
  -- a period with timesheets in Xero is not unlocked: its hours would change behind payroll's back
  v := replace(pg_get_functiondef('public.hr_admin_period_set_status(uuid, text)'::regprocedure), E'\r', '');
  v_new := replace(v, E' elsif p_status = ''open'' and p.status = ''locked'' then\n', E' elsif p_status = ''open'' and p.status = ''locked'' then\n  if hr.xero_period_sent(p.id) > 0 then raise exception ''Timesheets of this period are already in Xero. Delete them in Xero, press Check Xero on Xero export, then unlock.'' using errcode = ''22023''; end if;\n');
  if v_new = v then raise exception '%', format(procedure_missing, 'hr_admin_period_set_status'); end if;
  execute v_new;
  -- its screen has no "refresh" any more
  v := replace(pg_get_functiondef('public.hr_xero_leave_map(uuid, text)'::regprocedure), E'\r', '');
  v_new := replace(v, 'Refresh from Xero first', 'Read from Xero first');
  if v_new = v then raise exception '%', format(procedure_missing, 'hr_xero_leave_map'); end if;
  execute v_new;
  select count(*) into v_n from pg_proc p where p.pronamespace in ('hr'::regnamespace, 'public'::regnamespace) and p.prokind = 'f' and p.prosrc ~ 'ep\.xero_employee_id' ;
  if v_n > 0 then raise exception 'XERO-EMPLOYEE-EXCHANGE: % function(s) still read the pay record''s Xero id', v_n; end if;
end $patch$;

drop function public.hr_xero_push_record(jsonb);
create or replace function public.hr_xero_push_context() returns jsonb language sql stable security definer set search_path to 'public', 'hr' as $function$
  select jsonb_build_object('tenantId', nullif(l.tenant_id, ''), 'tenantName', nullif(l.tenant_name, ''), 'isDemo', l.is_demo, 'canAdd', l.can_add) from hr.xero_link l where l.id;
$function$;

-- ---------------------------------------------------------------- who may call what
do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.prokind = 'f' and ((p.pronamespace = 'hr'::regnamespace and p.proname like 'xero\_%') or (p.pronamespace = 'public'::regnamespace and p.proname like 'hr\_xero\_%')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $grants$;
-- signed-in HR admins (each checks hr.is_admin itself)
grant execute on function public.hr_xero_state(), public.hr_xero_map(uuid, text), public.hr_xero_settings_save(jsonb), public.hr_xero_leave_map(uuid, text), public.hr_xero_change_seen(), public.hr_xero_fill(jsonb), public.hr_xero_hours(uuid) to authenticated, service_role;
-- the Xero function only
grant execute on function public.hr_xero_push_context(), public.hr_xero_sync_store(jsonb), public.hr_xero_details_store(jsonb), public.hr_xero_access_store(boolean), public.hr_xero_add_claim(uuid, text, uuid),
  public.hr_xero_add_finish(uuid, text, text, jsonb, uuid), public.hr_xero_update_context(uuid), public.hr_xero_update_finish(uuid, text[], jsonb, uuid), public.hr_xero_timesheets_seen(uuid, text, jsonb),
  public.hr_xero_timesheets_claim(uuid, uuid[], text, uuid), public.hr_xero_timesheets_done(uuid, text, jsonb, uuid) to service_role;

-- the wording of the connection on Integrations
update public.integration_definitions set description = 'Reads staff, pay items and payroll calendars from Xero Payroll. Sends staff details and approved hours when an Admin chooses to. The payroll CSV export stays available.' where id = 'xero';
