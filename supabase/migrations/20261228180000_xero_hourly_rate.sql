-- XERO-HOURLY-RATE (owner 2026-12-28: "why not his rate updated when added must be there too"): an hourly rate was typed twice, in Skyline and in the Xero pay template.
--  * hr.xero_here gives the hourly rate of hourly paid staff (when the chosen ordinary pay item takes a rate per hour). Salaries stay with payroll.
--  * What Xero has is kept only as set or blank, never the amount. A blank is offered under Update in Xero; a rate that is there is never changed or called different.
-- rules-register: XERO-HOURLY-RATE
-- Down: run the three function bodies of 20261228170000_xero_employment_details.sql again.
do $patch$
declare d text; o text; n text;
begin
  d := pg_get_functiondef('hr.xero_here(uuid)'::regprocedure);
  o := '''employmentType'', ''EMPLOYEE'',';
  -- rule-policy: technical xero-hourly-rate 2026-12-28 owner (XERO-HOURLY-RATE): fills a blank hourly rate in Xero; the rule is in fixedRules.ts; no configurable value.
  n := '''hourlyRate'', coalesce((select to_char(ep.rate, ''FM999999990.00'') from hr.employee_pay ep where ep.profile_id = p.id and ep.pay_basis = ''hourly'' and ep.rate > 0 and exists (select 1 from jsonb_array_elements(l.rates) r where r->>''id'' = l.earnings_rate_id and r->>''rateType'' = ''RATEPERUNIT'')), ''''), ' || o;
  if strpos(d, o) = 0 then raise exception 'XERO-HOURLY-RATE: hr.xero_here is not as expected'; end if;
  execute replace(d, o, n);

  d := pg_get_functiondef('hr.xero_details_clean(jsonb)'::regprocedure);
  o := 'jsonb_build_object(''incomeType'', left(coalesce(d->>''incomeType'', ''''), 40)) else ''{}''::jsonb end';
  -- rule-policy: technical xero-hourly-rate 2026-12-28 owner (XERO-HOURLY-RATE): fills a blank hourly rate in Xero; the rule is in fixedRules.ts; no configurable value.
  n := o || ' || case when d ? ''payRate'' then jsonb_build_object(''payRate'', case when coalesce(d->>''payRate'', '''') = '''' then '''' else ''set'' end) else ''{}''::jsonb end';
  if strpos(d, o) = 0 then raise exception 'XERO-HOURLY-RATE: hr.xero_details_clean is not as expected'; end if;
  execute replace(d, o, n);

  d := pg_get_functiondef('hr.xero_compare(jsonb, jsonb)'::regprocedure);
  o := 'then ''Salary and wages'' end, '''', false))';
  -- rule-policy: technical xero-hourly-rate 2026-12-28 owner (XERO-HOURLY-RATE): fills a blank hourly rate in Xero; the rule is in fixedRules.ts; no configurable value.
  n := 'then ''Salary and wages'' end, '''', false), (13, ''payRate'', ''Hourly rate'', case when x->>''payRate'' = '''' and h->>''hourlyRate'' <> '''' and coalesce(x->>''employmentType'', '''') <> ''CONTRACTOR'' then ''$'' || (h->>''hourlyRate'') || '' an hour'' end, '''', false))';
  if strpos(d, o) = 0 then raise exception 'XERO-HOURLY-RATE: hr.xero_compare is not as expected'; end if;
  execute replace(d, o, n);
end $patch$;
comment on column hr.xero_employees.details is 'Only for a matched person: name, email, phone, date of birth, address, start date, job title, ordinary pay item, employment type, income type, and whether a pay rate is set (never the amount). Never tax file number, bank or super.';
