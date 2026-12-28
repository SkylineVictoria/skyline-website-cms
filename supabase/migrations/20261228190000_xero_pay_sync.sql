-- XERO-PAY-SYNC (owner 2026-12-28: "pay changed in Skyline goes to Xero, the pay shown is the one in Xero, and every new employee can go to Xero with all their details asked for on the spot").
--  * Read from Xero keeps the amount and type of the ordinary earnings line (hourly rate, or annual salary with its weekly hours). HR admins only. This replaces "never the amount" of XERO-HOURLY-RATE.
--  * Pay is one compared detail like the others: same, different, blank, or "payroll" when Xero has several ordinary lines or a kind Skyline does not know. Hourly to salary is left to payroll.
--  * hr.xero_pending_updates: one update per person at a time, and "Not updated in Xero yet" with the reason until Xero has it. No amounts.
--  * The start date of an active employee can be changed, with a reason and a warning when hours are already recorded before it.
--  * The details Xero still needs are saved in one go with an error per field (hr_admin_xero_ready_save).
--  * A match by hand to somebody with another name and email needs a confirmation; what was seen in Xero under a match that was removed no longer counts.
-- Still no tax file number, tax declaration, bank or super detail. rules-register: XERO-PAY-SYNC
-- Down: drop hr.xero_pending_updates and the new functions, and run the function bodies of 20261228140000, 20261228170000 and 20261228180000 again.

-- ---------------------------------------------------------------- updates on their way, or refused
create table hr.xero_pending_updates (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  tenant_id text not null check (char_length(tenant_id) between 1 and 80),
  xero_employee_id text not null check (char_length(xero_employee_id) between 1 and 80),
  fields text[] not null check (cardinality(fields) between 1 and 20),
  status text not null check (status in ('sending', 'failed')),
  reason text not null default '' check (char_length(reason) <= 600),
  tries integer not null default 0 check (tries >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table hr.xero_pending_updates is 'Details of a matched person that an Admin sent to Xero and Xero does not have yet: being sent, or refused with the reason. Never an amount. The row goes when Xero has them.';
alter table hr.xero_pending_updates enable row level security;
revoke all on hr.xero_pending_updates from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.xero_pending_updates');
comment on column hr.xero_employees.details is 'Only for a matched person: name, email, phone, date of birth, address, start date, job title, ordinary pay item, employment type, income type, and the ordinary pay (hourly rate, or annual salary with weekly hours). HR admins only. Never tax file number, bank or super.';

-- ---------------------------------------------------------------- pay in one shape on both sides: {kind: hourly | salary | several | other | '', amount: "50.00", hoursWeek: "38"}
create function hr.xero_pay_text(p jsonb) returns text language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select case when p->>'kind' = 'several' then 'More than one ordinary pay line' when p->>'kind' = 'other' then 'Set by payroll in Xero'
    when coalesce(p->>'amount', '') !~ '^\d+(\.\d+)?$' then ''
    when p->>'kind' = 'hourly' then 'Hourly $' || to_char((p->>'amount')::numeric, 'FM999,999,990.00')
    when p->>'kind' = 'salary' then 'Salary $' || to_char((p->>'amount')::numeric, 'FM999,999,990.00') || ' a year' || case when coalesce(p->>'hoursWeek', '') ~ '^\d+(\.\d+)?$' then ', ' || trim_scale((p->>'hoursWeek')::numeric) || ' hours a week' else '' end
    else '' end $$;

create or replace function hr.xero_details_clean(d jsonb) returns jsonb language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select jsonb_build_object('firstName', left(coalesce(d->>'firstName', ''), 200), 'middleNames', left(coalesce(d->>'middleNames', ''), 200), 'lastName', left(coalesce(d->>'lastName', ''), 200),
    'email', left(coalesce(d->>'email', ''), 320), 'phone', left(coalesce(d->>'phone', ''), 60), 'dateOfBirth', case when d->>'dateOfBirth' ~ '^\d{4}-\d{2}-\d{2}$' then d->>'dateOfBirth' else '' end,
    'startDate', case when d->>'startDate' ~ '^\d{4}-\d{2}-\d{2}$' then d->>'startDate' else '' end, 'jobTitle', left(coalesce(d->>'jobTitle', ''), 150),
    'address', jsonb_build_object('line1', left(coalesce(d->'address'->>'line1', ''), 200), 'line2', left(coalesce(d->'address'->>'line2', ''), 200), 'suburb', left(coalesce(d->'address'->>'suburb', ''), 100),
      'state', left(coalesce(d->'address'->>'state', ''), 100), 'postcode', left(coalesce(d->'address'->>'postcode', ''), 20)))
    -- only when Xero was asked for them: left out means not read yet, '' means blank in Xero
    || case when d ? 'ordinaryRateId' then jsonb_build_object('ordinaryRateId', left(coalesce(d->>'ordinaryRateId', ''), 80)) else '{}'::jsonb end
    || case when d ? 'employmentType' then jsonb_build_object('employmentType', left(coalesce(d->>'employmentType', ''), 40)) else '{}'::jsonb end
    || case when d ? 'incomeType' then jsonb_build_object('incomeType', left(coalesce(d->>'incomeType', ''), 40)) else '{}'::jsonb end
    -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the shape of the pay read from Xero; the rules are in fixedRules.ts; no configurable value.
    || case when jsonb_typeof(d->'pay') = 'object' then jsonb_build_object('pay', jsonb_build_object('kind', case when d->'pay'->>'kind' in ('hourly', 'salary', 'several', 'other') then d->'pay'->>'kind' else '' end,
        'amount', case when d->'pay'->>'kind' in ('hourly', 'salary') and d->'pay'->>'amount' ~ '^\d{1,10}(\.\d{1,6})?$' then round((d->'pay'->>'amount')::numeric, 2)::text else '' end,
        'hoursWeek', case when d->'pay'->>'kind' = 'salary' and d->'pay'->>'hoursWeek' ~ '^\d{1,3}(\.\d{1,6})?$' then trim_scale(round((d->'pay'->>'hoursWeek')::numeric, 2))::text else '' end)) else '{}'::jsonb end $$;

-- A person's details as Skyline has them, in the shape used for Xero.
create or replace function hr.xero_here(p_profile uuid) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select jsonb_build_object('firstName', btrim(p.first_name), 'middleNames', btrim(p.middle_name), 'lastName', btrim(p.last_name), 'email', coalesce(p.email, ''),
    'phone', coalesce(p.phone_e164, ''), 'dateOfBirth', coalesce(p.date_of_birth::text, ''), 'startDate', coalesce(e.joining_date::text, ''), 'jobTitle', btrim(coalesce(e.job_title, '')),
    'address', jsonb_build_object('line1', p.address_street, 'line2', p.address_line2, 'suburb', p.address_suburb, 'state', coalesce(hr.xero_state(p.address_state), p.address_state), 'postcode', p.address_postcode, 'country', p.address_country),
    -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
    'ordinaryRateId', coalesce(l.earnings_rate_id, ''), 'ordinaryRateName', coalesce((select btrim(r->>'name') from jsonb_array_elements(l.rates) r where r->>'id' = l.earnings_rate_id and l.earnings_rate_id <> '' limit 1), ''),
    -- only employees are in the HRMS; subcontractors are never sent (hr.xero_people)
    'employmentType', 'EMPLOYEE',
    'incomeType', case when coalesce(p.visa_subclass, '') ~ '(^|\D)(417|462)(\D|$)' then '' else 'SALARYANDWAGES' end,
    -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): pay in the shape used for Xero; the rules are in fixedRules.ts; no configurable value.
    'payScheduleId', coalesce(ep.pay_schedule_id::text, ''), 'weeklyHours', coalesce(trim_scale(ep.ordinary_hours_week)::text, ''),
    'pay', jsonb_build_object('kind', coalesce(ep.pay_basis, ''), 'amount', case when ep.pay_basis is not null and ep.rate > 0 then ep.rate::text else '' end,
      'hoursWeek', case when ep.pay_basis = 'salary' then trim_scale(hr.employee_ordinary_hours_week(p.id))::text else '' end,
      -- the chosen ordinary pay item takes an amount of its own
      'payable', exists (select 1 from jsonb_array_elements(l.rates) r where r->>'id' = l.earnings_rate_id and r->>'rateType' = 'RATEPERUNIT')))
    from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id left join hr.employee_pay ep on ep.profile_id = p.id left join hr.xero_link l on l.id where p.id = p_profile $$;

-- What is still needed before a person can be added to Xero, field by field.
create function hr.xero_missing_fields(h jsonb) returns jsonb language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  select coalesce(jsonb_agg(jsonb_build_object('field', t.field, 'label', t.label) order by t.n), '[]'::jsonb) from (values
    (1, 'firstName', 'First name', h->>'firstName' <> ''), (2, 'lastName', 'Last name', h->>'lastName' <> ''), (3, 'email', 'Email', h->>'email' <> ''), (4, 'phone', 'Phone', h->>'phone' <> ''),
    (5, 'dateOfBirth', 'Date of birth', h->>'dateOfBirth' <> ''),
    (6, 'address', 'Home address in Australia', btrim(h->'address'->>'line1') <> '' and btrim(h->'address'->>'suburb') <> '' and hr.xero_state(h->'address'->>'state') is not null
        and btrim(h->'address'->>'postcode') ~ '^\d{4}$' and lower(btrim(h->'address'->>'country')) in ('', 'australia', 'au')),
    (7, 'startDate', 'Start date', h->>'startDate' <> ''), (8, 'jobTitle', 'Job title', h->>'jobTitle' <> ''),
    -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the pay details Xero needs for a new employee; the rules are in fixedRules.ts; no configurable value.
    (9, 'payScheduleId', 'Pay schedule', h->>'payScheduleId' <> ''), (10, 'payBasis', 'Hourly or salary', h->'pay'->>'kind' <> ''), (11, 'rate', 'Pay rate', h->'pay'->>'amount' <> ''),
    (12, 'hoursWeek', 'Weekly hours', h->>'weeklyHours' <> '')) t(n, field, label, ok) where t.ok is not true $$;
create or replace function hr.xero_missing(h jsonb) returns text[] language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  select coalesce(array_agg(m.value->>'label' order by m.ordinality), '{}') from jsonb_array_elements(hr.xero_missing_fields(h)) with ordinality m $$;

-- Pay compared: the state, whether Update in Xero can send it, whether Xero's can be taken, and why not.
create function hr.xero_pay_compare(h jsonb, x jsonb) returns jsonb language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): which pay Skyline may change in Xero; the rules are in fixedRules.ts; no configurable value.
  with t as (select h->'pay' a, x->'pay' b, hr.xero_pay_text(h->'pay') here, hr.xero_pay_text(x->'pay') there, coalesce(x->>'employmentType', '') = 'CONTRACTOR' contractor, coalesce((h->'pay'->>'payable')::boolean, false) payable),
    s as (select t.*, case when b is null then 'unread' when b->>'kind' in ('several', 'other') then 'payroll' when here = '' and there = '' then 'same' when here = '' then 'missing_here'
        when there = '' then case when payable and not contractor then 'missing_there' else 'payroll' end
        when a->>'kind' = b->>'kind' and (a->>'amount')::numeric = (b->>'amount')::numeric and (a->>'kind' = 'hourly' or b->>'hoursWeek' = '' or (a->>'hoursWeek')::numeric = (b->>'hoursWeek')::numeric) then 'same'
        else 'different' end state from t)
  select jsonb_build_object('here', here, 'there', coalesce(there, ''), 'state', state, 'send', state = 'missing_there' or (state = 'different' and a->>'kind' = b->>'kind'),
    'fill', state = 'missing_here' or (state = 'different' and a->>'kind' = b->>'kind'),
    'note', case when state = 'different' and a->>'kind' <> b->>'kind' then 'Moving somebody between hourly and salary is done by payroll in Xero'
      when b->>'kind' = 'several' then 'Xero has more than one ordinary pay line, so payroll changes the pay in Xero' when b->>'kind' = 'other' then 'Xero works this pay out in a way Skyline does not change, so payroll changes it in Xero'
      when state = 'payroll' and contractor then 'They are a contractor in Xero, so payroll enters the pay there'
      when state = 'payroll' then 'The chosen ordinary pay item has no rate of its own, so payroll enters the pay in Xero' else '' end) from s $$;

-- Field by field: same, missing_here, missing_there or different ("payroll": only payroll can change it). The pay item, employment type and income type are payroll's: only a blank in Xero is offered, never a difference.
create or replace function hr.xero_compare(h jsonb, x jsonb) returns jsonb language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  with f(n, field, label, a, b, same) as (values
    (1, 'firstName', 'First name', h->>'firstName', btrim(x->>'firstName'), lower(h->>'firstName') = lower(btrim(x->>'firstName'))),
    (2, 'middleNames', 'Middle names', h->>'middleNames', btrim(x->>'middleNames'), lower(h->>'middleNames') = lower(btrim(x->>'middleNames'))),
    (3, 'lastName', 'Last name', h->>'lastName', btrim(x->>'lastName'), lower(h->>'lastName') = lower(btrim(x->>'lastName'))),
    (4, 'email', 'Email', h->>'email', lower(btrim(x->>'email')), h->>'email' = lower(btrim(x->>'email'))),
    (5, 'phone', 'Phone', h->>'phone', coalesce(hr.xero_phone(x->>'phone'), btrim(x->>'phone')), h->>'phone' = hr.xero_phone(x->>'phone')),
    (6, 'dateOfBirth', 'Date of birth', h->>'dateOfBirth', x->>'dateOfBirth', h->>'dateOfBirth' = x->>'dateOfBirth'),
    (7, 'address', 'Address', hr.xero_address_text(h->'address'), hr.xero_address_text(x->'address'), lower(hr.xero_address_text(h->'address')) = lower(hr.xero_address_text(x->'address'))),
    (8, 'startDate', 'Start date', h->>'startDate', x->>'startDate', h->>'startDate' = x->>'startDate'),
    (9, 'jobTitle', 'Job title', h->>'jobTitle', btrim(x->>'jobTitle'), lower(h->>'jobTitle') = lower(btrim(x->>'jobTitle'))),
    (10, 'ordinaryRate', 'Ordinary pay item', case when x->>'ordinaryRateId' = '' then h->>'ordinaryRateName' end, '', false),
    (11, 'employmentType', 'Employment type', case when x->>'employmentType' = '' and h->>'employmentType' = 'EMPLOYEE' then 'Employee' end, '', false),
    (12, 'incomeType', 'Income type', case when x->>'incomeType' = '' and h->>'incomeType' = 'SALARYANDWAGES' and coalesce(x->>'employmentType', '') <> 'CONTRACTOR' then 'Salary and wages' end, '', false)),
  g as (select n, jsonb_build_object('field', field, 'label', label, 'here', coalesce(a, ''), 'there', coalesce(b, ''),
      'state', case when coalesce(a, '') = '' and coalesce(b, '') = '' then 'same' when coalesce(a, '') = '' then 'missing_here' when coalesce(b, '') = '' then 'missing_there' when same then 'same' else 'different' end,
      -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): which details can be taken or sent; the rules are in fixedRules.ts; no configurable value.
      'fill', field in ('dateOfBirth', 'phone', 'address', 'startDate', 'jobTitle'), 'send', true, 'note', '') j from f
    union all select 13, jsonb_build_object('field', 'pay', 'label', 'Pay') || hr.xero_pay_compare(h, x))
  select coalesce(jsonb_agg(j order by n), '[]'::jsonb) from g where x is not null and h is not null $$;

-- One person with one status, now with what is still being sent to Xero and which fields are missing.
create or replace function hr.xero_person_json(p_profile uuid) returns jsonb language plpgsql stable security definer set search_path to 'hr', 'pg_temp' as $$
declare p hr.staff_profiles; k hr.xero_employee_links; x hr.xero_employees; h jsonb := hr.xero_here(p_profile); v_compare jsonb := '[]'::jsonb; v_status text; v_twin boolean; v_missing text[];
  v_cand jsonb := '[]'::jsonb; v_email integer := 0; v_name integer := 0; v_read boolean; u hr.xero_pending_updates; v_pending jsonb;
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
    -- an update that Xero has not taken yet; it no longer counts once both sides are the same
    -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): "Not updated in Xero yet" stays until Xero has it; two minutes is how long an answer may take; the rules are in fixedRules.ts.
    select * into u from hr.xero_pending_updates where profile_id = p_profile and xero_employee_id = k.xero_employee_id;
    if u.profile_id is not null and exists (select 1 from jsonb_array_elements(v_compare) c where c->>'field' = any(u.fields) and c->>'state' in ('different', 'missing_there')) then
      v_pending := jsonb_build_object('fields', to_jsonb(u.fields), 'sending', u.status = 'sending' and u.updated_at > now() - interval '2 minutes', 'at', u.updated_at,
        'reason', case when u.status = 'sending' then 'Xero did not say whether it worked.' else u.reason end);
    end if;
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
    'xeroName', nullif(btrim(concat_ws(' ', x.first_name, x.last_name)), ''), 'status', v_status, 'twin', v_twin, 'candidates', v_cand, 'missing', to_jsonb(v_missing), 'missingFields', hr.xero_missing_fields(h), 'compare', v_compare, 'detailsAt', x.details_at,
    'fill', (select count(*) from jsonb_array_elements(v_compare) c where (c->>'fill')::boolean and c->>'state' = 'missing_here'), 'pending', v_pending,
    'adding', exists (select 1 from hr.xero_employee_adds a where a.profile_id = p.id), 'details', case when k.profile_id is null then h end);
end $$;

-- One person and what is chosen on Xero export, for the drawers on their own page. Admins only: the callers check it.
create function hr.xero_staff_json(p_profile uuid) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select jsonb_build_object('connected', l.tenant_id <> '' and l.synced_at is not null and exists (select 1 from public.integration_connections c where c.connector_id = 'xero' and c.status = 'connected'),
    'canAdd', l.can_add, 'isDemo', coalesce(l.is_demo, false), 'tenantName', nullif(l.tenant_name, ''), 'inPayroll', i.yes,
    'calendarName', (select btrim(c->>'name') from jsonb_array_elements(l.calendars) c where c->>'id' = l.payroll_calendar_id limit 1), 'hasOrdinaryItem', l.earnings_rate_id <> '',
    'person', case when i.yes then hr.xero_person_json(p_profile) end, 'here', case when i.yes then hr.xero_here(p_profile) end,
    'pay', (select x.details->'pay' from hr.xero_employees x where x.xero_employee_id = hr.xero_id(p_profile)),
    'defaultHoursWeek', hr.employee_ordinary_hours_week(p_profile))
    from hr.xero_link l cross join (select p_profile in (select hr.xero_people()) yes) i where l.id $$;
create function public.hr_admin_staff_xero(p_profile uuid) returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $$
begin
  perform hr.require_admin();
  if not exists (select 1 from hr.staff_profiles where id = p_profile) then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  return hr.xero_staff_json(p_profile);
end $$;

-- ---------------------------------------------------------------- what was read from Xero
create or replace function public.hr_xero_details_store(p jsonb) returns integer language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare v integer;
begin
  update hr.xero_employees x set details = hr.xero_details_clean(e->'details'), details_at = now(), status = coalesce(nullif(upper(left(e->>'status', 40)), ''), x.status),
      payroll_calendar_id = coalesce(left(e->>'payrollCalendarId', 80), x.payroll_calendar_id)
    from jsonb_array_elements(p) e where x.xero_employee_id = e->>'id' and jsonb_typeof(e->'details') = 'object' and exists (select 1 from hr.xero_employee_links k where k.xero_employee_id = x.xero_employee_id);
  get diagnostics v = row_count;
  -- an update that Xero turned out to have, or of an earlier match, is over
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): "Not updated in Xero yet" stays until Xero has it; the rules are in fixedRules.ts; no configurable value.
  delete from hr.xero_pending_updates u where u.status = 'failed' and u.xero_employee_id in (select e->>'id' from jsonb_array_elements(p) e) and hr.xero_person_json(u.profile_id)->'pending' = 'null'::jsonb;
  return v;
end $$;

-- ---------------------------------------------------------------- Skyline to Xero: one update at a time per person
create function public.hr_xero_update_claim(p_profile uuid, p_tenant text, p_fields text[], p_by uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare u hr.xero_pending_updates; v_id text; l hr.xero_link;
begin
  perform 1 from hr.staff_profiles where id = p_profile for update;
  if not found or p_profile not in (select hr.xero_people()) then return jsonb_build_object('outcome', 'refused', 'reason', 'Only active staff who are paid through payroll are updated in Xero.'); end if;
  v_id := hr.xero_id(p_profile);
  select * into l from hr.xero_link where id;
  if v_id = '' then return jsonb_build_object('outcome', 'refused', 'reason', 'Match this person to a Xero employee first.'); end if;
  if l.tenant_id is distinct from p_tenant then return jsonb_build_object('outcome', 'refused', 'reason', 'The Xero organisation has changed. Read from Xero first.'); end if;
  select * into u from hr.xero_pending_updates where profile_id = p_profile for update;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): a double click sends once; two minutes is how long an answer may take; the rules are in fixedRules.ts.
  if u.status = 'sending' and u.updated_at > now() - interval '2 minutes' then return jsonb_build_object('outcome', 'busy', 'reason', 'This person is being updated already. Look again in two minutes.'); end if;
  insert into hr.xero_pending_updates(profile_id, tenant_id, xero_employee_id, fields, status, updated_by) values (p_profile, p_tenant, v_id, p_fields, 'sending', p_by)
    on conflict (profile_id) do update set tenant_id = excluded.tenant_id, xero_employee_id = excluded.xero_employee_id, fields = excluded.fields, status = 'sending', reason = '', updated_at = now(), updated_by = excluded.updated_by,
      tries = case when hr.xero_pending_updates.xero_employee_id = excluded.xero_employee_id then hr.xero_pending_updates.tries + 1 else 0 end
    returning * into u;
  return jsonb_build_object('outcome', 'send', 'attempt', u.tries);
end $$;
-- Xero does not have it, with the reason. The details stay saved in Skyline.
create function public.hr_xero_update_failed(p_profile uuid, p_tenant text, p_fields text[], p_reason text, p_by uuid) returns void language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare v_id text := hr.xero_id(p_profile);
begin
  if v_id = '' or cardinality(p_fields) = 0 or coalesce(p_tenant, '') = '' then return; end if;
  insert into hr.xero_pending_updates(profile_id, tenant_id, xero_employee_id, fields, status, reason, updated_by) values (p_profile, p_tenant, v_id, p_fields, 'failed', left(coalesce(p_reason, ''), 600), p_by)
    on conflict (profile_id) do update set tenant_id = excluded.tenant_id, xero_employee_id = excluded.xero_employee_id, fields = excluded.fields, status = 'failed', reason = excluded.reason, updated_at = now(), updated_by = excluded.updated_by;
end $$;

create or replace function public.hr_xero_update_finish(p_profile uuid, p_fields text[], p_details jsonb, p_by uuid) returns void language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare v_old text; v_new text;
begin
  select hr.xero_pay_text(x.details->'pay') into v_old from hr.xero_employees x where x.xero_employee_id = hr.xero_id(p_profile);
  update hr.xero_employees set details = hr.xero_details_clean(p_details), details_at = now(), first_name = coalesce(nullif(p_details->>'firstName', ''), first_name), last_name = coalesce(nullif(p_details->>'lastName', ''), last_name),
    email = coalesce(nullif(lower(p_details->>'email'), ''), email) where xero_employee_id = hr.xero_id(p_profile) returning hr.xero_pay_text(details->'pay') into v_new;
  delete from hr.xero_pending_updates where profile_id = p_profile;
  if cardinality(p_fields) = 0 then return; end if;
  perform set_config('hr.actor', coalesce(p_by::text, ''), true); perform set_config('hr.actor_kind', 'admin', true);
  perform hr.audit_log(p_profile, 'xero_employee_updated', jsonb_build_object('fields', to_jsonb(p_fields)));
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): who changed the pay in Xero, from what to what, in the HR audit log only; the rules are in fixedRules.ts; no configurable value.
  if 'pay' = any(p_fields) then perform hr.audit_log(p_profile, 'xero_pay_updated', jsonb_build_object('from', coalesce(nullif(v_old, ''), 'blank'), 'to', v_new)); end if;
end $$;

-- ---------------------------------------------------------------- Xero to Skyline: only what the admin ticked, now with the pay
do $patch$
declare d text; o text; n text;
begin
  d := replace(pg_get_functiondef('public.hr_xero_fill(jsonb)'::regprocedure), E'\r', '');
  o := '      begin' || E'\n' || '        if v_field = ''dateOfBirth'' then';
  if strpos(d, o) = 0 then raise exception 'XERO-PAY-SYNC: hr_xero_fill is not as expected'; end if;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): Xero's pay is taken only as the admin saw it, and logged; the rules are in fixedRules.ts; no configurable value.
  n := '      if f ? ''there'' and f->>''there'' is distinct from c->>''there'' then v_left := v_left || jsonb_build_object(''label'', c->>''label'', ''reason'', ''It changed in Xero since you looked. Look again.''); continue; end if;' || E'\n'
    || '      begin' || E'\n'
    || '        if v_field = ''pay'' then insert into hr.employee_pay(profile_id, pay_basis, rate, ordinary_hours_week, updated_by) values (v_profile, x->''pay''->>''kind'', (x->''pay''->>''amount'')::numeric, nullif(x->''pay''->>''hoursWeek'', '''')::numeric, auth.uid())'
    || ' on conflict (profile_id) do update set pay_basis = excluded.pay_basis, rate = excluded.rate, ordinary_hours_week = coalesce(excluded.ordinary_hours_week, hr.employee_pay.ordinary_hours_week), updated_by = auth.uid();' || E'\n'
    || '          perform hr.audit_log(v_profile, ''xero_pay_taken'', jsonb_build_object(''from'', coalesce(nullif(c->>''here'', ''''), ''blank''), ''to'', c->>''there''));' || E'\n'
    || '        elsif v_field = ''dateOfBirth'' then';
  execute replace(d, o, n);

  -- hours seen under a match that was removed since are not this person's any more
  d := replace(pg_get_functiondef('hr.xero_hours_json(uuid)'::regprocedure), E'\r', '');
  o := 'where y.period_id = p.id and y.profile_id = r.id and y.tenant_id = l.tenant_id;';
  if strpos(d, o) = 0 then raise exception 'XERO-PAY-SYNC: xero_hours_json is not as expected'; end if;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): timesheets of an earlier match; the rules are in fixedRules.ts; no configurable value.
  d := replace(d, o, 'where y.period_id = p.id and y.profile_id = r.id and y.tenant_id = l.tenant_id and (y.xero_employee_id = r.xero_id or y.status in (''sending'', ''sent''));');
  o := 'elsif t.status in (''sent'', ''in_xero'') and t.hours is distinct from v_ord + v_over then';
  if strpos(d, o) = 0 then raise exception 'XERO-PAY-SYNC: xero_hours_json is not as expected (2)'; end if;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): timesheets of an earlier match; the rules are in fixedRules.ts; no configurable value.
  d := replace(d, o, 'elsif t.status in (''sending'', ''sent'') and t.xero_employee_id is distinct from r.xero_id then v_state := ''check''; v_reason := ''Sent to the Xero employee of an earlier match. Delete that timesheet in Xero, then press Check Xero''; ' || o);
  execute d;
end $patch$;

create or replace function hr.xero_period_sent(p_period uuid) returns integer language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): what was only seen under an earlier match does not keep a period locked; the rules are in fixedRules.ts; no configurable value.
  select count(*)::integer from hr.xero_timesheets t join hr.xero_link l on l.id and l.tenant_id = t.tenant_id where t.period_id = p_period and not t.is_demo
    and (t.status in ('sending', 'sent') or (t.status = 'in_xero' and t.xero_employee_id = hr.xero_id(t.profile_id))) $$;

create or replace function public.hr_xero_timesheets_seen(p_period uuid, p_tenant text, p_found jsonb) returns void language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare l hr.xero_link; p hr.pay_periods;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  select * into l from hr.xero_link where id;
  if p.id is null or p.status = 'exported' or l.tenant_id is distinct from p_tenant then return; end if;
  insert into hr.xero_timesheets as t (period_id, profile_id, tenant_id, is_demo, xero_employee_id, status, timesheet_id, xero_status, hours)
    select p.id, k.profile_id, p_tenant, coalesce(l.is_demo, false), k.xero_employee_id, 'in_xero', left(min(f->>'timesheetId'), 80), left(min(f->>'status'), 40), sum((f->>'hours')::numeric)
      from jsonb_array_elements(p_found) f join hr.xero_employee_links k on k.xero_employee_id = f->>'xeroEmployeeId' join hr.employee_pay ep on ep.profile_id = k.profile_id and ep.pay_basis = 'hourly'
      where k.profile_id in (select hr.xero_period_people(p.id)) group by k.profile_id, k.xero_employee_id
    on conflict (period_id, profile_id, tenant_id) do update set status = case when t.status in ('sending', 'sent') then 'sent' else 'in_xero' end, xero_employee_id = excluded.xero_employee_id, timesheet_id = excluded.timesheet_id, xero_status = excluded.xero_status, hours = excluded.hours, error = '', updated_at = now()
      -- one that we sent under an earlier match stays as it is until it is deleted in Xero
      -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): timesheets of an earlier match; the rules are in fixedRules.ts; no configurable value.
      where t.xero_employee_id = excluded.xero_employee_id or t.status not in ('sending', 'sent');
  update hr.xero_timesheets t set status = 'failed', error = case when t.status = 'sending' then 'Xero did not confirm it. Send it again.' else 'It was deleted in Xero. It can be sent again.' end, timesheet_id = '', hours = null, updated_at = now()
    where t.period_id = p.id and t.tenant_id = p_tenant and t.status in ('sending', 'sent', 'in_xero') and t.updated_at < now() - interval '2 minutes'
      and not exists (select 1 from jsonb_array_elements(p_found) f where f->>'xeroEmployeeId' = t.xero_employee_id);
end $$;

-- ---------------------------------------------------------------- matching by hand
drop function public.hr_xero_map(uuid, text);
create function public.hr_xero_map(p_profile uuid, p_xero_employee_id text, p_confirmed boolean default false) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v text := nullif(btrim(coalesce(p_xero_employee_id, '')), ''); x hr.xero_employees; v_old text; p hr.staff_profiles;
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  select * into p from hr.staff_profiles where id = p_profile for update;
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
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): somebody with another name and email is matched only after a confirmation; the rules are in fixedRules.ts; no configurable value.
  if v is not null and v is distinct from v_old and not coalesce(p_confirmed, false) and hr.xero_name_key(x.first_name, x.last_name) <> hr.xero_name_key(p.first_name, p.last_name) and (x.email = '' or x.email is distinct from lower(p.email)) then
    raise exception 'The name and the email are both different. Skyline: % (%). Xero: % (%). Confirm that this is the same person.', hr.staff_name(p), coalesce(p.email, 'no email'), btrim(x.first_name || ' ' || x.last_name), coalesce(nullif(x.email, ''), 'no email') using errcode = '23514';
  end if;
  if v is null then delete from hr.xero_employee_links where profile_id = p_profile;
  else insert into hr.xero_employee_links(profile_id, xero_employee_id, matched_by, updated_by) values (p_profile, v, 'manual', auth.uid())
         on conflict (profile_id) do update set xero_employee_id = excluded.xero_employee_id, matched_by = 'manual', updated_by = auth.uid(), updated_at = now();
  end if;
  update hr.xero_employees set details = null, details_at = null where xero_employee_id = v_old and v_old is distinct from v;
  if v_old is distinct from v then
    -- what was only seen in Xero for the old match says nothing about this person
    delete from hr.xero_timesheets t using hr.pay_periods q where t.profile_id = p_profile and t.xero_employee_id = v_old and t.status = 'in_xero' and q.id = t.period_id and q.status <> 'exported';
    delete from hr.xero_pending_updates where profile_id = p_profile;
    perform hr.audit_log(p_profile, case when v is null then 'xero_match_removed' else 'xero_matched' end, '{}'::jsonb);
  end if;
  return public.hr_xero_state();
end $function$;

-- ---------------------------------------------------------------- the pay setup says what Xero has
do $patch$
declare d text; o text;
begin
  d := replace(pg_get_functiondef('public.hr_admin_employee_pay(uuid)'::regprocedure), E'\r', '');
  o := 'return hr.employee_pay_json(p_profile) || jsonb_build_object(''schedules'',';
  if strpos(d, o) = 0 then raise exception 'XERO-PAY-SYNC: hr_admin_employee_pay is not as expected'; end if;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the pay in Xero for HR admins only; the rules are in fixedRules.ts; no configurable value.
  execute replace(d, o, 'return hr.employee_pay_json(p_profile) || jsonb_build_object(''xero'', hr.xero_staff_json(p_profile), ''schedules'',');
  d := replace(pg_get_functiondef('public.hr_admin_employee_pay_save(uuid, jsonb)'::regprocedure), E'\r', '');
  o := 'return hr.employee_pay_json(p_profile);';
  if strpos(d, o) = 0 then raise exception 'XERO-PAY-SYNC: hr_admin_employee_pay_save is not as expected'; end if;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the pay in Xero for HR admins only; the rules are in fixedRules.ts; no configurable value.
  execute replace(d, o, 'return hr.employee_pay_json(p_profile) || jsonb_build_object(''xero'', hr.xero_staff_json(p_profile));');
end $patch$;

-- ---------------------------------------------------------------- the start date of somebody who already works here
create function public.hr_admin_start_date_save(p_profile uuid, p_date date, p_reason text, p_confirm boolean default false) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare p hr.staff_profiles; v_old date; v_first date; v_period record; v_warn text;
begin
  perform hr.require_admin();
  select * into p from hr.staff_profiles where id = p_profile for update;
  if not found then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): changing a start date; the furthest future date is the existing setting for start dates; the rules are in fixedRules.ts.
  if p.status <> 'active' then raise exception 'Only the start date of active staff is changed here. While somebody is being onboarded it is set with the pay details.' using errcode = '23514'; end if;
  if p_date is null then raise exception 'Enter the start date.' using errcode = '22023'; end if;
  if p_date < date '1950-01-01' or p_date <= p.date_of_birth then raise exception 'Enter a real start date.' using errcode = '22023'; end if;
  if p_date > current_date + hr.staff_pay_start_days('futureDays') then raise exception 'The start date can be at most % days ahead.', hr.staff_pay_start_days('futureDays') using errcode = '22023'; end if;
  select e.joining_date into v_old from hr.employment e where e.profile_id = p.id for update;
  if v_old = p_date then raise exception 'That is already the start date.' using errcode = '22023'; end if;
  perform hr.need_reason(p_reason);
  -- hours before the new start date: said once, then the admin decides
  select min(hr.local_date(t.at)) into v_first from hr.time_events t where t.profile_id = p.id and t.kind = 'punch_in' and not exists (select 1 from hr.time_events v where v.supersedes = t.id);
  select q.start_date, q.end_date into v_period from hr.timesheet_approvals a join hr.pay_periods q on q.id = a.period_id where a.profile_id = p.id and a.status = 'approved' and q.end_date < p_date order by q.start_date limit 1;
  v_warn := concat_ws(' ', case when v_first < p_date then 'Hours are already recorded from ' || to_char(v_first, 'FMDD Mon YYYY') || ', before this start date.' end,
    case when v_period.start_date is not null then 'Hours are already approved for ' || hr.xero_range(v_period.start_date, v_period.end_date) || ', before this start date.' end);
  if v_warn <> '' and not coalesce(p_confirm, false) then return jsonb_build_object('saved', false, 'warning', v_warn); end if;
  insert into hr.employment(profile_id, joining_date) values (p.id, p_date) on conflict (profile_id) do update set joining_date = excluded.joining_date;
  perform hr.audit_log(p.id, 'start_date_changed', jsonb_build_object('from', v_old, 'to', p_date, 'reason', left(btrim(p_reason), 500)));
  return jsonb_build_object('saved', true, 'from', v_old, 'startDate', p_date, 'xero', hr.xero_staff_json(p.id));
end $$;

-- ---------------------------------------------------------------- everything Xero still needs, saved in Skyline in one go
-- Only details that are still missing are written. {errors: {field: message}} saves nothing.
create function public.hr_admin_xero_ready_save(p_profile uuid, p jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare s hr.staff_profiles; m text[]; e jsonb := '{}'::jsonb; v_phone text; v_dob date; v_start date; a jsonb := p->'address'; v_basis text; v_rate numeric; v_hours numeric; v_title text := btrim(coalesce(p->>'jobTitle', '')); v_raw text; v_done text[];
  v_schedule uuid; v_cap numeric := public.rule_num('hrms.staff_weekly_hours_cap', 80);
begin
  perform hr.require_admin();
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Enter the details.' using errcode = '22023'; end if;
  select * into s from hr.staff_profiles where id = p_profile for update;
  if not found or p_profile not in (select hr.xero_people()) then raise exception 'Only active staff who are paid through payroll are added to Xero.' using errcode = '23514'; end if;
  insert into hr.employment(profile_id) values (p_profile) on conflict (profile_id) do nothing;
  select coalesce(array_agg(f->>'field'), '{}'), coalesce(array_agg(f->>'label') filter (where p ? (f->>'field')), '{}') into m, v_done from jsonb_array_elements(hr.xero_missing_fields(hr.xero_here(p_profile))) f;
  -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the checks of the details asked for before adding somebody to Xero; age, pay limits, weekly hours and start dates are the existing settings; the rules are in fixedRules.ts.
  if 'phone' = any(m) and p ? 'phone' then
    v_phone := hr.xero_phone(p->>'phone');
    if btrim(coalesce(p->>'phone', '')) = '' then e := e || jsonb_build_object('phone', 'Enter their phone number.');
    elsif v_phone is null or hr.v_phone_problem(v_phone, 'x') <> '' then e := e || jsonb_build_object('phone', 'Enter a 10-digit Australian number starting with 0, e.g. 0412 345 678.');
    elsif exists (select 1 from hr.staff_profiles o where o.id <> p_profile and o.phone_e164 = v_phone) then e := e || jsonb_build_object('phone', 'Another staff record already uses this number.'); end if;
  end if;
  if 'dateOfBirth' = any(m) and p ? 'dateOfBirth' then
    v_raw := btrim(coalesce(p->>'dateOfBirth', '')); select o_date into v_dob from hr.v_dob_parse(v_raw, hr.local_date(now()));
    if v_dob is null then e := e || jsonb_build_object('dateOfBirth', case when v_raw = '' then 'Enter their date of birth.' else 'Enter a real date of birth. They must be between ' || public.rule_int('hrms.staff_minimum_age', 14) || ' and 100 years old.' end); end if;
  end if;
  if 'address' = any(m) and p ? 'address' then
    if btrim(coalesce(a->>'line1', '')) = '' or char_length(a->>'line1') > 200 then e := e || jsonb_build_object('line1', 'Enter the street address.'); end if;
    if char_length(coalesce(a->>'line2', '')) > 200 then e := e || jsonb_build_object('line2', 'Address line 2 must be 200 characters or fewer.'); end if;
    if btrim(coalesce(a->>'suburb', '')) = '' or char_length(a->>'suburb') > 100 then e := e || jsonb_build_object('suburb', 'Enter the suburb.'); end if;
    if hr.xero_state(a->>'state') is null then e := e || jsonb_build_object('state', 'Choose the state or territory.'); end if;
    if btrim(coalesce(a->>'postcode', '')) !~ '^\d{4}$' then e := e || jsonb_build_object('postcode', 'Enter the 4-digit postcode.'); end if;
  end if;
  if 'startDate' = any(m) and p ? 'startDate' then
    begin v_start := case when p->>'startDate' ~ '^\d{4}-\d{2}-\d{2}$' then (p->>'startDate')::date end; exception when others then v_start := null; end;
    if v_start is null then e := e || jsonb_build_object('startDate', 'Enter the start date.');
    elsif v_start < date '1950-01-01' or v_start <= coalesce(v_dob, s.date_of_birth) then e := e || jsonb_build_object('startDate', 'Enter a real start date.');
    elsif v_start > current_date + hr.staff_pay_start_days('futureDays') then e := e || jsonb_build_object('startDate', 'The start date can be at most ' || hr.staff_pay_start_days('futureDays') || ' days ahead.'); end if;
  end if;
  if 'jobTitle' = any(m) and p ? 'jobTitle' and (v_title = '' or char_length(v_title) > 150) then e := e || jsonb_build_object('jobTitle', 'Enter the job title.'); end if;
  if 'payScheduleId' = any(m) and p ? 'payScheduleId' then
    select q.id into v_schedule from hr.pay_schedules q where q.id::text = p->>'payScheduleId' and q.is_active;
    if v_schedule is null then e := e || jsonb_build_object('payScheduleId', 'Choose the pay schedule.'); end if;
  end if;
  select ep.pay_basis into v_basis from hr.employee_pay ep where ep.profile_id = p_profile;
  if 'payBasis' = any(m) and p ? 'payBasis' then
    v_basis := p->>'payBasis';
    if v_basis is null or v_basis not in ('hourly', 'salary') then e := e || jsonb_build_object('payBasis', 'Choose hourly or salary.'); end if;
  end if;
  if 'rate' = any(m) and p ? 'rate' then
    v_raw := btrim(coalesce(p->>'rate', ''));
    if v_raw !~ '^\d{1,9}(\.\d{1,2})?$' or v_raw::numeric <= 0 then e := e || jsonb_build_object('rate', case when v_basis = 'salary' then 'Enter the annual salary, for example 85000.' else 'Enter the hourly rate, for example 38.50.' end);
    else
      v_rate := v_raw::numeric;
      if v_basis = 'hourly' and v_rate > hr.staff_pay_bound('maximumHourly') then e := e || jsonb_build_object('rate', 'That hourly rate looks too high. Check hourly or salary.');
      elsif v_basis = 'salary' and v_rate < hr.staff_pay_bound('minimumAnnual') then e := e || jsonb_build_object('rate', 'That annual salary looks too low. Check hourly or salary.'); end if;
    end if;
  end if;
  if 'hoursWeek' = any(m) and p ? 'hoursWeek' then
    v_raw := btrim(coalesce(p->>'hoursWeek', ''));
    if v_raw !~ '^\d{1,2}(\.\d{1,2})?$' or v_raw::numeric <= 0 or v_raw::numeric > v_cap then e := e || jsonb_build_object('hoursWeek', 'Enter the weekly hours, more than 0 and at most ' || trim_scale(v_cap) || '.'); else v_hours := v_raw::numeric; end if;
  end if;
  if e <> '{}'::jsonb then return jsonb_build_object('saved', false, 'errors', e); end if;

  update hr.staff_profiles set phone_e164 = coalesce(v_phone, phone_e164), date_of_birth = coalesce(v_dob, date_of_birth) where id = p_profile and (v_phone is not null or v_dob is not null);
  if 'address' = any(m) and p ? 'address' then
    update hr.staff_profiles set address_street = btrim(a->>'line1'), address_line2 = btrim(coalesce(a->>'line2', '')), address_suburb = btrim(a->>'suburb'), address_state = hr.xero_state(a->>'state'), address_postcode = btrim(a->>'postcode'), address_country = 'Australia' where id = p_profile;
  end if;
  if v_start is not null or ('jobTitle' = any(m) and v_title <> '') then
    update hr.employment set joining_date = coalesce(v_start, joining_date), job_title = case when 'jobTitle' = any(m) and v_title <> '' then v_title else job_title end where profile_id = p_profile;
  end if;
  if v_schedule is not null or ('payBasis' = any(m) and p ? 'payBasis') or v_rate is not null or v_hours is not null then
    insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week, updated_by) values (p_profile, v_schedule, v_basis, v_rate, v_hours, auth.uid())
      on conflict (profile_id) do update set pay_schedule_id = coalesce(excluded.pay_schedule_id, hr.employee_pay.pay_schedule_id), pay_basis = coalesce(excluded.pay_basis, hr.employee_pay.pay_basis), rate = coalesce(excluded.rate, hr.employee_pay.rate),
        ordinary_hours_week = coalesce(excluded.ordinary_hours_week, hr.employee_pay.ordinary_hours_week), updated_by = excluded.updated_by;
  end if;
  if cardinality(v_done) > 0 then perform hr.audit_log(p_profile, 'details_completed', jsonb_build_object('fields', to_jsonb(v_done))); end if;
  return jsonb_build_object('saved', true, 'xero', hr.xero_staff_json(p_profile));
end $$;

-- the Xero function needs to know which pay items are ordinary pay
create or replace function public.hr_xero_push_context() returns jsonb language sql stable security definer set search_path to 'public', 'hr' as $function$
  select jsonb_build_object('tenantId', nullif(l.tenant_id, ''), 'tenantName', nullif(l.tenant_name, ''), 'isDemo', l.is_demo, 'canAdd', l.can_add,
    -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): Xero's name for ordinary pay items; no configurable value.
    'ordinaryRateIds', coalesce((select jsonb_agg(r->>'id') from jsonb_array_elements(l.rates) r where r->>'type' = 'ORDINARYTIMEEARNINGS' or r->>'id' = l.earnings_rate_id), '[]'::jsonb)) from hr.xero_link l where l.id;
$function$;

-- ---------------------------------------------------------------- who may call what
do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.prokind = 'f' and ((p.pronamespace = 'hr'::regnamespace and p.proname in ('xero_pay_text', 'xero_missing_fields', 'xero_pay_compare', 'xero_staff_json'))
      or (p.pronamespace = 'public'::regnamespace and p.proname in ('hr_xero_map', 'hr_admin_staff_xero', 'hr_admin_start_date_save', 'hr_admin_xero_ready_save', 'hr_xero_update_claim', 'hr_xero_update_failed'))) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $grants$;
-- signed-in HR admins (each checks it itself)
grant execute on function public.hr_xero_map(uuid, text, boolean), public.hr_admin_staff_xero(uuid), public.hr_admin_start_date_save(uuid, date, text, boolean), public.hr_admin_xero_ready_save(uuid, jsonb) to authenticated, service_role;
-- the Xero function only
grant execute on function public.hr_xero_update_claim(uuid, text, text[], uuid), public.hr_xero_update_failed(uuid, text, text[], text, uuid) to service_role;
