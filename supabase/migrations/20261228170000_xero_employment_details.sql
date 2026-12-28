-- XERO-EMPLOYMENT-DETAILS (owner 2026-12-28: "when we are adding isn't it added", "shouldn't it do the same when syncing"): Xero refuses a timesheet when the employee has no
-- ordinary earnings rate, and Skyline never sent one.
--  * Add to Xero also sends the ordinary pay item chosen on Xero export, "Employee", and the income type "Salary and wages". On a working holiday visa (417 / 462) the income
--    type is left to payroll: Xero needs the country as well, and the tax is another one.
--  * Read from Xero keeps those three for matched people. What is blank in Xero is offered under Update in Xero; what payroll chose there is never called different.
--  * Send hours says so before sending when somebody has no ordinary pay item in Xero.
--  * hr.xero_timesheets.attempts: a new try after a refusal, or after the draft was deleted in Xero, is a new request for Xero, not the old answer again.
-- Still no tax file number, tax declaration, bank or super detail. rules-register: XERO-EMPLOYMENT-DETAILS
-- Down: restore the function bodies of 20261228140000_xero_employee_exchange.sql and drop hr.xero_timesheets.attempts.

-- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
alter table hr.xero_timesheets add column attempts integer not null default 0 check (attempts >= 0);
comment on column hr.xero_timesheets.attempts is 'How many earlier tries Xero refused, or were deleted there. Part of the request key.';
comment on column hr.xero_employees.details is 'Only for a matched person: name, email, phone, date of birth, address, start date, job title, ordinary pay item, employment type, income type. Never tax file number, bank or super.';

create or replace function hr.xero_details_clean(d jsonb) returns jsonb language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select jsonb_build_object('firstName', left(coalesce(d->>'firstName', ''), 200), 'middleNames', left(coalesce(d->>'middleNames', ''), 200), 'lastName', left(coalesce(d->>'lastName', ''), 200),
    'email', left(coalesce(d->>'email', ''), 320), 'phone', left(coalesce(d->>'phone', ''), 60), 'dateOfBirth', case when d->>'dateOfBirth' ~ '^\d{4}-\d{2}-\d{2}$' then d->>'dateOfBirth' else '' end,
    'startDate', case when d->>'startDate' ~ '^\d{4}-\d{2}-\d{2}$' then d->>'startDate' else '' end, 'jobTitle', left(coalesce(d->>'jobTitle', ''), 150),
    'address', jsonb_build_object('line1', left(coalesce(d->'address'->>'line1', ''), 200), 'line2', left(coalesce(d->'address'->>'line2', ''), 200), 'suburb', left(coalesce(d->'address'->>'suburb', ''), 100),
      'state', left(coalesce(d->'address'->>'state', ''), 100), 'postcode', left(coalesce(d->'address'->>'postcode', ''), 20)))
    -- only when Xero was asked for them: left out means not read yet, '' means blank in Xero
    || case when d ? 'ordinaryRateId' then jsonb_build_object('ordinaryRateId', left(coalesce(d->>'ordinaryRateId', ''), 80)) else '{}'::jsonb end
    || case when d ? 'employmentType' then jsonb_build_object('employmentType', left(coalesce(d->>'employmentType', ''), 40)) else '{}'::jsonb end
    || case when d ? 'incomeType' then jsonb_build_object('incomeType', left(coalesce(d->>'incomeType', ''), 40)) else '{}'::jsonb end $$;

-- A person's details as Skyline has them, in the shape used for Xero.
create or replace function hr.xero_here(p_profile uuid) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  select jsonb_build_object('firstName', btrim(p.first_name), 'middleNames', btrim(p.middle_name), 'lastName', btrim(p.last_name), 'email', coalesce(p.email, ''),
    'phone', coalesce(p.phone_e164, ''), 'dateOfBirth', coalesce(p.date_of_birth::text, ''), 'startDate', coalesce(e.joining_date::text, ''), 'jobTitle', btrim(coalesce(e.job_title, '')),
    'address', jsonb_build_object('line1', p.address_street, 'line2', p.address_line2, 'suburb', p.address_suburb, 'state', coalesce(hr.xero_state(p.address_state), p.address_state), 'postcode', p.address_postcode, 'country', p.address_country),
    -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
    'ordinaryRateId', coalesce(l.earnings_rate_id, ''), 'ordinaryRateName', coalesce((select btrim(r->>'name') from jsonb_array_elements(l.rates) r where r->>'id' = l.earnings_rate_id and l.earnings_rate_id <> '' limit 1), ''),
    -- only employees are in the HRMS; subcontractors are never sent (hr.xero_people)
    'employmentType', 'EMPLOYEE',
    'incomeType', case when coalesce(p.visa_subclass, '') ~ '(^|\D)(417|462)(\D|$)' then '' else 'SALARYANDWAGES' end)
    from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id left join hr.xero_link l on l.id where p.id = p_profile $$;

-- Field by field: same, missing_here, missing_there or different. The pay item, employment type and income type are payroll's: only a blank in Xero is offered, never a difference.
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
    (12, 'incomeType', 'Income type', case when x->>'incomeType' = '' and h->>'incomeType' = 'SALARYANDWAGES' and coalesce(x->>'employmentType', '') <> 'CONTRACTOR' then 'Salary and wages' end, '', false))
  select coalesce(jsonb_agg(jsonb_build_object('field', field, 'label', label, 'here', coalesce(a, ''), 'there', coalesce(b, ''),
      'state', case when coalesce(a, '') = '' and coalesce(b, '') = '' then 'same' when coalesce(a, '') = '' then 'missing_here' when coalesce(b, '') = '' then 'missing_there' when same then 'same' else 'different' end,
      'fill', field in ('dateOfBirth', 'phone', 'address', 'startDate', 'jobTitle')) order by n), '[]'::jsonb)
    from f where x is not null and h is not null $$;

-- The three longer functions change in one or two places each; the rest of their text stays as it is.
do $patch$
declare d text;
  procedure_missing constant text := 'XERO-EMPLOYMENT-DETAILS: the text to change was not found in ';
begin
  d := pg_get_functiondef('public.hr_xero_add_claim(uuid, text, uuid)'::regprocedure);
  if strpos(d, 'select * into a from hr.xero_employee_adds where profile_id = p_profile for update;') = 0 then raise exception '%', procedure_missing || 'hr_xero_add_claim'; end if;
  d := replace(d, 'select * into a from hr.xero_employee_adds where profile_id = p_profile for update;',
    -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
    'if l.earnings_rate_id = '''' then return v_base || jsonb_build_object(''outcome'', ''refused'', ''reason'', ''Choose the pay item for ordinary hours first.''); end if; select * into a from hr.xero_employee_adds where profile_id = p_profile for update;');
  execute d;

  -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
  d := pg_get_functiondef('hr.xero_hours_json(uuid)'::regprocedure);
  if strpos(d, 'elsif t.status = ''failed'' then v_state := ''failed'';') = 0 or strpos(d, '''days'', v_days, ''other'', v_other)') = 0 then raise exception '%', procedure_missing || 'xero_hours_json'; end if;
  -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
  d := replace(d, 'elsif t.status = ''failed'' then v_state := ''failed'';',
    'elsif x.details->>''ordinaryRateId'' = '''' then v_state := ''blocked''; v_reason := ''No ordinary pay item in Xero, so Xero refuses the hours. Press Update in Xero on their row above''; elsif t.status = ''failed'' then v_state := ''failed'';');
  -- setup: blank in Xero when last read, or never read; Check Xero reads these people again
  -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
  d := replace(d, '''days'', v_days, ''other'', v_other)',
    '''days'', v_days, ''other'', v_other, ''setup'', case when x.xero_employee_id is null or v_ord + v_over = 0 or r.pay_basis is distinct from ''hourly'' then null when x.details is null or not x.details ? ''ordinaryRateId'' then ''unread'' when x.details->>''ordinaryRateId'' = '''' then ''blank'' end)');
  execute d;

  d := pg_get_functiondef('public.hr_xero_timesheets_claim(uuid, uuid[], text, uuid)'::regprocedure);
  -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
  if strpos(d, 'do update set status = ''sending'',') = 0 or strpos(d, 'return (j - ''staff'') || jsonb_build_object(''take'', v_take);') = 0 then raise exception '%', procedure_missing || 'hr_xero_timesheets_claim'; end if;
  d := replace(d, 'do update set status = ''sending'',',
    -- rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
    'do update set status = ''sending'', attempts = hr.xero_timesheets.attempts + case when hr.xero_timesheets.error = ''Xero did not confirm it. Send it again.'' then 0 else 1 end,');
  d := replace(d, 'return (j - ''staff'') || jsonb_build_object(''take'', v_take);',
    'select coalesce(jsonb_agg(s || jsonb_build_object(''attempt'', t.attempts)), ''[]''::jsonb) into v_take from jsonb_array_elements(v_take) s join hr.xero_timesheets t on t.period_id = p_period and t.tenant_id = p_tenant and t.profile_id = (s->>''profileId'')::uuid; return (j - ''staff'') || jsonb_build_object(''take'', v_take);');
  execute d;
end $patch$;
