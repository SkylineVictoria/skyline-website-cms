-- PAYROLL-ADDRESS-TFN (owner 2026-12-29): "no employee without a tax file number".
-- 1. Business rule "A tax file number is required before somebody is added to payroll", on from now. Switched off, the old choices (applied for, not
--    given, under 18, pensioner) come back.
-- 2. While it is on: nobody is added to Xero without a number typed for that request, and no reason why there is none is saved or sent.
-- 3. Somebody who is in Xero already without a number is not changed and is still paid; "Tax file number missing" is a warning until it is typed.
-- 4. The Payroll page says what is missing for somebody who is not in Xero yet.
-- The number itself is still never in the database.
-- rules-register: PAYROLL-ADDRESS-TFN

-- rule-policy: technical payroll-address-tfn 2026-12-29 owner (PAYROLL-ADDRESS-TFN): registers the business rule hrms.tfn_required: no employee without a tax file number, on by default
select public.business_rule_add_setting('hrms.tfn_required', 'A tax file number is required before somebody is added to payroll', 'HRMS', 'staff_timesheets', 'payroll', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'On: somebody without a tax file number cannot be added to Xero and is not ready to be paid. People who are in Xero already are still paid, with a warning until the number is typed. Off: a reason can be chosen instead (applied for, not given, under 18, pensioner). Subcontractors are not asked.');

create function hr.tfn_required() returns boolean language sql stable security definer set search_path = hr, pg_temp as $$
  -- rule-policy: business hrms.tfn_required PAYROLL-ADDRESS-TFN (owner 2026-12-29): no employee without a tax file number, on by default
  select public.rule_bool('hrms.tfn_required', true) $$;
revoke all on function hr.tfn_required() from public, anon, authenticated, service_role;

-- Whatever writes it: no reason in place of a number while the rule is on. What was saved before stays as it is.
create function hr.employee_tax_guard() returns trigger language plpgsql security definer set search_path = hr, pg_temp as $$
begin
  if new.no_number_reason <> '' and (tg_op = 'INSERT' or new.no_number_reason is distinct from old.no_number_reason) and hr.tfn_required() then
    raise exception 'Tax file number needed.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function hr.employee_tax_guard() from public, anon, authenticated, service_role;
create trigger employee_tax_guard before insert or update on hr.employee_tax for each row execute function hr.employee_tax_guard();

CREATE OR REPLACE FUNCTION hr.xero_tax_here(p_profile uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): working holiday visas, as for the income type; the rules are in fixedRules.ts; no configurable value.
  select jsonb_build_object('whm', p.tax_residency = 'whm' or coalesce(p.visa_subclass, '') ~ '(^|\D)(417|462)(\D|$)', 'residency', case when p.tax_residency in ('resident', 'foreign') then p.tax_residency else '' end,
    'threshold', case when p.tax_residency = 'foreign' then 'no' else p.tax_free_threshold end, 'loan', p.study_loan, 'jobType', case when e.employment_type in ('full_time', 'part_time', 'casual') then e.employment_type else '' end,
    'numberRequired', hr.tfn_required(), 'tfnReason', coalesce(x.no_number_reason, ''), 'tfnGivenAt', coalesce(case when x.given_xero_employee_id = hr.xero_id(p.id) then x.number_given_at end::text, ''),
    'tfnGivenBy', coalesce(case when x.given_xero_employee_id = hr.xero_id(p.id) then (select u.name from public.cms_users u where u.auth_user_id = x.number_given_by limit 1) end, ''))
    from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id left join hr.employee_tax x on x.profile_id = p.id where p.id = p_profile $function$;

CREATE OR REPLACE FUNCTION hr.xero_missing_fields(h jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'hr', 'pg_catalog', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('field', t.field, 'label', t.label) order by t.n), '[]'::jsonb) from (values
    (1, 'firstName', 'First name', h->>'firstName' <> ''), (2, 'lastName', 'Last name', h->>'lastName' <> ''), (3, 'email', 'Email', h->>'email' <> ''), (4, 'phone', 'Phone', h->>'phone' <> ''),
    (5, 'dateOfBirth', 'Date of birth', h->>'dateOfBirth' <> ''),
    (6, 'address', 'Home address in Australia', btrim(h->'address'->>'line1') <> '' and btrim(h->'address'->>'suburb') <> '' and hr.xero_state(h->'address'->>'state') is not null
        and btrim(h->'address'->>'postcode') ~ '^\d{4}$' and lower(btrim(h->'address'->>'country')) in ('', 'australia', 'au')),
    (7, 'startDate', 'Start date', h->>'startDate' <> ''), (8, 'jobTitle', 'Job title', h->>'jobTitle' <> ''),
    -- rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the pay details Xero needs for a new employee; the rules are in fixedRules.ts; no configurable value.
    (9, 'payScheduleId', 'Pay schedule', h->>'payScheduleId' <> ''), (10, 'payBasis', 'Hourly or salary', h->'pay'->>'kind' <> ''), (11, 'rate', 'Pay rate', h->'pay'->>'amount' <> ''),
    (12, 'hoursWeek', 'Weekly hours', h->>'weeklyHours' <> ''),
    (13, 'accountName', case when char_length(h->'bank'->>'accountName') > 32 then 'Shorter bank account name (at most 32 characters)' else 'Bank account name' end, char_length(h->'bank'->>'accountName') between 1 and 32),
    (14, 'bsb', 'BSB', h->'bank'->>'bsb' <> ''), (15, 'accountNumber', 'Bank account number', h->'bank'->>'last3' <> ''),
    (16, 'taxResidency', 'Resident for tax', (h->'tax'->>'whm')::boolean or h->'tax'->>'residency' <> ''), (17, 'taxThreshold', 'Tax-free threshold', (h->'tax'->>'whm')::boolean or h->'tax'->>'threshold' <> ''),
    (18, 'studyLoan', 'Study or training loan', h->'tax'->>'loan' <> ''), (19, 'jobType', 'Job type', h->'tax'->>'jobType' <> ''),
    -- the number itself is never here: where it is required, only typing it for the request to Xero is enough
    (20, 'tfn', case when coalesce((h->'tax'->>'numberRequired')::boolean, false) then 'Tax file number' else 'Tax file number, or why there is none' end, not coalesce((h->'tax'->>'numberRequired')::boolean, false) and h->'tax'->>'tfnReason' <> '')) t(n, field, label, ok) where t.ok is not true $function$;

CREATE OR REPLACE FUNCTION hr.payroll_ready_of(h jsonb, x hr.xero_employees, p_compare jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'hr', 'pg_catalog', 'pg_temp'
AS $function$
  with c as (select r->>'field' f, r->>'here' here, r->>'there' there, r->>'state' state from jsonb_array_elements(coalesce(p_compare, '[]'::jsonb)) r),
  m(n, field, label, miss) as (
    -- nobody in Xero yet: everything a new employee needs
    select 1, 'match', 'Not in Xero yet', x.xero_employee_id is null
    union all select 1 + o.ordinality::int, o.value->>'field', o.value->>'label', x.xero_employee_id is null from jsonb_array_elements(hr.xero_missing_fields(h)) with ordinality o
    union all select 30, 'match', 'They have left in Xero. Match them again', x.status = 'TERMINATED'
    union all select 31, 'read', 'Not read from Xero yet', x.xero_employee_id is not null and (x.details is null or not x.details ? 'bank')
    union all select 32, 'payScheduleId', 'Pay schedule', x.xero_employee_id is not null and h->>'payScheduleId' = ''
    union all select 33, 'payBasis', 'Hourly or salary', x.xero_employee_id is not null and h->'pay'->>'kind' = ''
    union all select 34, 'calendar', 'Payroll calendar in Xero', x.xero_employee_id is not null and x.payroll_calendar_id = ''
    -- what Xero has counts, whoever entered it there
    union all select 35 + v.n, v.field, v.label || case when c.here <> '' then ' (not in Xero yet)' else '' end, c.there = '' and c.state <> 'unread'
      from (values (1, 'pay', 'Pay'), (2, 'bank', 'Bank account'), (3, 'tax', 'Tax details')) v(n, field, label) join c on c.f = v.field where x.details ? 'bank'
    union all select 39, 'tfn', case when c.here <> '' then 'Tax file number (not in Xero yet)' else 'Tax file number, or why there is none' end, c.there = '' and h->'tax'->>'tfnGivenAt' = '' and not coalesce((h->'tax'->>'numberRequired')::boolean, false) from c where c.f = 'tfn' and x.details ? 'bank'
    union all select 40, 'ordinaryRate', 'Ordinary pay item in Xero', x.details->>'ordinaryRateId' = ''),
  w(n, field, label, miss) as (
    select 1, 'super', case when h->'super'->>'text' = '' then 'Super is missing. The law requires it' else 'Super is not in Xero yet' end, case when x.xero_employee_id is null then h->'super'->>'text' = '' else coalesce(x.details ? 'super', false) and coalesce((x.details->'super'->>'lines')::int, 0) = 0 end
    union all select 2, 'changes', 'Not in Xero yet: ' || (select string_agg(r->>'label', ', ') from jsonb_array_elements(coalesce(p_compare, '[]'::jsonb)) r where r->>'state' = 'different' and (r->>'send')::boolean and r->>'field' in ('pay', 'bank', 'tax', 'super', 'extras')),
      exists (select 1 from jsonb_array_elements(coalesce(p_compare, '[]'::jsonb)) r where r->>'state' = 'different' and (r->>'send')::boolean and r->>'field' in ('pay', 'bank', 'tax', 'super', 'extras'))
    -- somebody who is in Xero already is still paid; the number is asked for until Xero has it
    union all select 3, 'tfn', 'Tax file number missing', coalesce((h->'tax'->>'numberRequired')::boolean, false) and x.xero_employee_id is not null and coalesce(x.details ? 'bank', false) and coalesce(x.details->'tax'->>'tfn', '') <> 'number'
      and (h->'tax'->>'tfnGivenAt' = '' or coalesce(x.details->'tax'->>'tfn', '') <> ''))
  select jsonb_build_object('ready', not exists (select 1 from m where miss), 'missing', coalesce((select jsonb_agg(jsonb_build_object('field', field, 'label', label) order by n) from m where miss), '[]'::jsonb),
    'warnings', coalesce((select jsonb_agg(jsonb_build_object('field', field, 'label', label) order by n) from w where miss), '[]'::jsonb)) $function$;

CREATE OR REPLACE FUNCTION hr.tax_problems(p_profile uuid, p jsonb, m text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
declare e jsonb := '{}'::jsonb; v_res text := coalesce(p->>'taxResidency', (select tax_residency from hr.staff_profiles where id = p_profile));
begin
  if p ? 'taxFileNumber' then raise exception 'The tax file number is never saved in Skyline.' using errcode = '22023'; end if;
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the answers of the tax office's own declaration; the rules are in fixedRules.ts; no configurable value.
  if 'taxResidency' = any(m) and p ? 'taxResidency' and coalesce(p->>'taxResidency', '') not in ('resident', 'foreign') then e := e || jsonb_build_object('taxResidency', 'Choose Australian resident or foreign resident.'); end if;
  if v_res = 'foreign' and p->>'taxThreshold' = 'yes' then e := e || jsonb_build_object('taxThreshold', 'A foreign resident cannot claim the tax-free threshold.');
  elsif 'taxThreshold' = any(m) and p ? 'taxThreshold' and v_res is distinct from 'foreign' and coalesce(p->>'taxThreshold', '') not in ('yes', 'no') then e := e || jsonb_build_object('taxThreshold', 'Say whether they claim the tax-free threshold.'); end if;
  if 'studyLoan' = any(m) and p ? 'studyLoan' and coalesce(p->>'studyLoan', '') not in ('yes', 'no') then e := e || jsonb_build_object('studyLoan', 'Say whether they have a study or training loan.'); end if;
  if 'jobType' = any(m) and p ? 'jobType' and coalesce(p->>'jobType', '') not in ('full_time', 'part_time', 'casual') then e := e || jsonb_build_object('jobType', 'Choose the job type.'); end if;
  if 'tfn' = any(m) and p ? 'tfn' and p->>'tfn' is distinct from 'number' and hr.tfn_required() then e := e || jsonb_build_object('tfn', 'Tax file number needed.');
  elsif 'tfn' = any(m) and p ? 'tfn' and coalesce(p->>'tfn', '') not in ('number', 'PENDING', 'NOTQUOTED', 'UNDER18', 'PENSIONER') then e := e || jsonb_build_object('tfn', 'Choose whether they gave a tax file number, or why there is none.'); end if;
  return e;
end $function$;

CREATE OR REPLACE FUNCTION hr.xero_bank_tax_compare(h jsonb, x jsonb)
 RETURNS TABLE(n integer, j jsonb)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'hr', 'pg_catalog', 'pg_temp'
AS $function$
  with t as (select h->'bank' a, x->'bank' b, h->'tax' c, x->'tax' d, hr.xero_tax_text(h->'tax') c_text, hr.xero_tax_text(x->'tax') d_text, coalesce((h->'tax'->>'whm')::boolean, false) whm,
      -- where the number is required, an old reason why there is none is never sent
      case when coalesce((h->'tax'->>'numberRequired')::boolean, false) and h->'tax'->>'tfnReason' is distinct from x->'tax'->>'tfn' then '' else h->'tax'->>'tfnReason' end reason),
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): what Skyline may change in Xero and what is left to payroll; the rules are in fixedRules.ts; no configurable value.
  s as (select t.*,
    case when b is null then 'unread' when (b->>'count')::int > 1 or (b->>'split')::boolean then 'payroll' when a->>'last3' = '' and b->>'count' = '0' then 'same' when a->>'last3' = '' then 'missing_here' when b->>'count' = '0' then 'missing_there'
      when (b->>'same')::boolean and b->>'at' = a->>'at' then 'same' else 'different' end bank,
    case when d is null then 'unread' when whm or d->>'residency' = 'whm' or d->>'scale' = 'WORKINGHOLIDAYMAKER' or d->>'jobType' = 'other' then 'payroll' when c_text = '' and d_text = '' then 'same' when c_text = '' then 'missing_here'
      when d_text = '' then 'missing_there' when c_text = d_text then 'same'
      when c->>'residency' <> d->>'residency' and not (d->>'scale' in ('', 'REGULAR', 'FOREIGN') or (d->>'scale' = 'HORTICULTURISTORSHEARER')) then 'payroll' else 'different' end tax,
    case when d is null then 'unread' when reason = '' and c->>'tfnGivenAt' = '' then case when d->>'tfn' = '' then 'same' else 'missing_here' end
      when d->>'tfn' = 'number' or (c->>'tfnGivenAt' <> '' and d->>'tfn' = '') then 'same' when c->>'tfnGivenAt' <> '' then 'different' when d->>'tfn' = '' then 'missing_there' when c->>'tfnReason' = d->>'tfn' then 'same' else 'different' end tfn from t)
  select 14, jsonb_build_object('field', 'bank', 'label', 'Bank account', 'here', case when a->>'last3' <> '' then 'Account ending ' || (a->>'last3') else '' end,
      'there', case when b is null or b->>'count' = '0' then '' when bank = 'payroll' then 'More than one bank account, or a fixed amount' else 'Account ending ' || (b->>'last3') end,
      'state', bank, 'fill', false, 'send', bank in ('missing_there', 'different'), 'note', case when bank = 'payroll' then 'Xero has more than one bank account or a fixed amount for them, so payroll changes it in Xero'
        when bank = 'different' and a->>'last3' = b->>'last3' then 'The last digits are the same, but the BSB, the account, the name or the statement text was changed here' else '' end) from s
  union all select 15, jsonb_build_object('field', 'tax', 'label', 'Tax details', 'here', c_text, 'there', d_text, 'state', tax, 'fill', false, 'send', tax in ('missing_there', 'different'),
      'note', case when tax <> 'payroll' then '' when whm or d->>'residency' = 'whm' or d->>'scale' = 'WORKINGHOLIDAYMAKER' then 'Payroll sets the tax of working holiday makers in Xero' when d->>'jobType' = 'other' then 'They are not an employee for tax in Xero, so payroll changes it there'
        else 'They have a special tax scale in Xero, so payroll changes it there' end) from s
  union all select 16, jsonb_build_object('field', 'tfn', 'label', 'Tax file number', 'here', case when c->>'tfnGivenAt' <> '' then 'Given to Xero' else hr.xero_tfn_text(c->>'tfnReason') end, 'there', coalesce(hr.xero_tfn_text(d->>'tfn'), ''),
      'state', tfn, 'fill', false, 'send', tfn = 'missing_there' or (tfn = 'different' and c->>'tfnReason' <> ''), 'note', case when tfn = 'different' and c->>'tfnReason' = '' then 'Type the number again under Tax details' else '' end) from s $function$;

CREATE OR REPLACE FUNCTION hr.xero_hours_json(p_period uuid, p_by uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
declare p hr.pay_periods; l hr.xero_link; v_cal jsonb; v_cal_id text; v_match jsonb; v_block text[] := '{}'; v_wait text; v_staff jsonb := '[]'::jsonb; r record; t hr.xero_timesheets; x hr.xero_employees; a hr.timesheet_approvals; st jsonb; v_lines jsonb;
  v_ord numeric; v_over numeric; v_hol numeric; v_all numeric; v_leave_h numeric; v_unpaid_h numeric; v_days jsonb; v_not jsonb; v_leave jsonb; v_time text; v_why text; v_state text; v_reason text; v_missing text; v_warn jsonb; v_person jsonb; v_over_total numeric := 0;
  v_ready integer := 0; v_left integer := 0; v_look text[] := '{}'; v_export hr.xero_exports; v_theirs text; v_self boolean; v_fix text; v_ended boolean; v_by uuid := coalesce(p_by, auth.uid()); v_me uuid; v_approved boolean;
begin
  select * into p from hr.pay_periods where id = p_period;
  if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
  select * into l from hr.xero_link where id;
  select s.id into v_me from hr.staff_profiles s where s.auth_user_id = v_by and s.status = 'active';
  select * into v_export from hr.xero_exports e where e.period_id = p.id order by e.exported_at desc limit 1;
  v_cal_id := hr.xero_calendar_of(p.schedule_id); v_ended := p.end_date < hr.local_date(now());
  select value into v_cal from jsonb_array_elements(l.calendars) where value->>'id' = v_cal_id;
  v_match := hr.xero_calendar_period(v_cal, p.start_date, p.end_date);
  for r in select sp.id, hr.staff_name(sp) name, sp.email, ep.pay_basis, hr.xero_id(sp.id) xero_id, sp.id in (select hr.xero_people()) in_xero, exists (select 1 from hr.employee_payroll q where q.profile_id = sp.id and q.demo_ok_at is not null) demo_ok
      from hr.period_employees(p.id) e(id) join hr.staff_profiles sp on sp.id = e.id left join hr.employee_pay ep on ep.profile_id = sp.id order by hr.staff_name(sp), sp.id loop
    st := hr.timesheet_state(p.id, r.id); v_approved := st->>'state' = 'approved'; v_self := coalesce(r.id = v_me, false); a := null;
    select * into a from hr.timesheet_approvals y where y.period_id = p.id and y.profile_id = r.id;
    select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'item', d.pay_item, 'hours', d.hours, 'leave', d.leave_type_code) order by d.day), '[]'::jsonb) into v_lines from hr.period_day_lines(p.id, r.id) d;
    select coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Ordinary'), 0), coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Overtime'), 0), coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' in ('Public Holiday', 'Optional Holiday')), 0) into v_ord, v_over, v_hol from jsonb_array_elements(v_lines) m;
    v_all := v_ord + v_over + v_hol;
    select coalesce(jsonb_agg(jsonb_build_object('date', q.d, 'ordinary', q.o, 'overtime', q.v, 'holiday', q.h) order by q.d), '[]'::jsonb) into v_days from (select m->>'date' d, coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Ordinary'), 0) o,
        coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Overtime'), 0) v, coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' in ('Public Holiday', 'Optional Holiday')), 0) h
      from jsonb_array_elements(v_lines) m where m->>'item' in ('Ordinary', 'Overtime', 'Public Holiday', 'Optional Holiday') group by 1) q;
    v_leave := case when r.in_xero then hr.xero_leave_rows(p.id, r.id) else '[]'::jsonb end;
    select coalesce(sum(q.hours) filter (where q.is_paid), 0), coalesce(sum(q.hours) filter (where not q.is_paid), 0) into v_leave_h, v_unpaid_h from hr.period_leave_days(p.id, r.id) q;
    -- every line that is not sent, with the reason
    select coalesce(jsonb_agg(jsonb_build_object('item', q.i, 'hours', q.h, 'reason', q.w) order by q.i), '[]'::jsonb) into v_not from (
      select m->>'item' i, sum((m->>'hours')::numeric) h, case when not r.in_xero then 'Not paid through Xero' when m->>'item' = 'Optional Holiday (unpaid)' then 'Nothing is paid for it' else 'Part of their salary' end w
        from jsonb_array_elements(v_lines) m where m->>'leave' is null and (not r.in_xero or m->>'item' = 'Optional Holiday (unpaid)' or r.pay_basis = 'salary') group by 1, 3
      union all select m->>'item', sum((m->>'hours')::numeric), 'Not paid through Xero' from jsonb_array_elements(v_lines) m where m->>'leave' is not null and not r.in_xero group by 1
      union all select y->>'type', (y->>'hours')::numeric, case when r.pay_basis = 'salary' then 'Unpaid leave without a Xero leave type: take it off their pay in Xero' else 'Unpaid leave: nothing is paid for it' end from jsonb_array_elements(v_leave) y where y->>'state' = 'not_sent') q;
    t := null; x := null; v_reason := null; v_why := null; v_missing := null; v_warn := '[]'::jsonb;
    select * into t from hr.xero_timesheets y where y.period_id = p.id and y.profile_id = r.id and y.tenant_id = l.tenant_id and (y.xero_employee_id = r.xero_id or y.status in ('sending', 'sent'));
    select * into x from hr.xero_employees y where y.xero_employee_id = r.xero_id;
    v_theirs := coalesce((select c->>'name' from jsonb_array_elements(l.calendars) c where c->>'id' = x.payroll_calendar_id), 'another calendar');
    -- the timesheet by itself
    if r.pay_basis = 'salary' then v_time := 'none'; v_why := 'Paid by salary, no timesheet needed';
    elsif t.status in ('sending', 'sent') and t.xero_employee_id is distinct from r.xero_id then v_time := 'check'; v_why := 'Sent to the Xero employee of an earlier match. Delete that timesheet in Xero first';
    elsif t.status in ('sent', 'in_xero') and t.hours is distinct from v_all then v_time := 'check'; v_why := 'Xero has ' || trim_scale(coalesce(t.hours, 0)) || ' hours, Skyline has ' || trim_scale(v_all) || '. Delete the timesheet in Xero to send the hours of Skyline';
    elsif t.status in ('sent', 'in_xero') and t.xero_status in ('APPROVED', 'PROCESSED') then v_time := 'approved'; v_why := 'Approved in Xero';
    elsif t.status in ('sent', 'in_xero') and t.xero_status = 'REJECTED' then v_time := 'check'; v_why := 'Rejected in Xero. Delete it there to send it again';
    elsif t.status in ('sent', 'in_xero') and t.error <> '' then v_time := 'failed'; v_why := t.error;
    elsif t.status in ('sent', 'in_xero') then v_time := 'draft'; v_why := 'A draft with the same hours is in Xero. It is approved, not sent again';
    elsif v_all = 0 then v_time := 'none'; v_why := 'No hours for a timesheet';
    elsif t.status = 'sending' then v_time := 'sending'; v_why := 'Being sent. Look again in two minutes';
    elsif t.status = 'failed' then v_time := 'failed'; v_why := coalesce(nullif(t.error, ''), 'Xero did not accept it');
    else v_time := 'ready'; end if;
    if r.in_xero then
      v_person := hr.xero_person_json(r.id); v_warn := v_person->'ready'->'warnings';
      select string_agg(q->>'label', ', ') into v_missing from jsonb_array_elements(v_person->'ready'->'missing') q;
    end if;
    -- the person: the first thing that needs somebody
    if p.status = 'exported' and r.in_xero and coalesce(v_export.via, 'csv') = 'csv' then v_state := 'none'; v_reason := 'This period was exported as a CSV';
    elsif p.status = 'exported' and r.in_xero and st->>'state' = 'look' then v_state := 'done'; v_reason := 'This period is finished';
    elsif st->>'state' = 'look' and (st->>'running')::boolean and not v_ended then v_state := 'running'; v_reason := 'The period is still running';
    elsif st->>'state' = 'look' then v_state := 'look'; v_reason := case when v_self then 'Your own hours need a look by another Admin' else 'Their hours need a look first' end;
    elsif not r.in_xero then v_state := 'outside'; v_reason := 'Not paid through Xero';
    elsif v_time = 'check' then v_state := 'check'; v_reason := v_why;
    elsif exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'check') then v_state := 'check'; select string_agg((y->>'type') || ': ' || (y->>'reason'), '. ') into v_reason from jsonb_array_elements(v_leave) y where y->>'state' = 'check';
    elsif v_time in ('none', 'approved') and v_all + v_leave_h = 0 and not exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' in ('ready', 'failed', 'sending', 'blocked')) and r.pay_basis is not null and r.pay_basis <> 'salary' then v_state := case when v_time = 'approved' then 'done' else 'none' end; v_reason := case when v_time = 'approved' then v_why else 'No hours in this period' end;
    elsif r.pay_basis is null then v_state := 'blocked'; v_reason := 'Set how they are paid (hourly or salary) first';
    elsif r.xero_id = '' then v_state := 'blocked'; v_reason := 'Not matched to a Xero employee' || case when v_missing like 'Not in Xero yet, %' then '. Missing: ' || substr(v_missing, 18) else '' end;
    elsif x.xero_employee_id is null or x.status = 'TERMINATED' then v_state := 'blocked'; v_reason := 'Their Xero employee has left or is gone. Match again';
    elsif v_time = 'sending' or exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'sending') then v_state := 'sending'; v_reason := 'Being sent. Look again in two minutes';
    elsif v_cal_id <> '' and x.payroll_calendar_id = '' then v_state := 'blocked'; v_reason := 'No payroll calendar in Xero. Open their payroll form and press Save';
    elsif v_cal_id <> '' and x.payroll_calendar_id <> v_cal_id then v_state := 'blocked'; v_reason := 'On ' || v_theirs || ' in Xero, not on ' || coalesce(btrim(v_cal->>'name'), 'the chosen calendar') || '. Change it on the employee in Xero';
    elsif x.details->>'ordinaryRateId' = '' then v_state := 'blocked'; v_reason := 'No ordinary pay item in Xero, so Xero refuses the hours. Open their payroll form and press Save';
    elsif x.details ? 'bank' and v_missing is not null then v_state := 'blocked'; v_reason := 'Not ready to be paid: ' || v_missing;
    elsif exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'blocked') then v_state := 'blocked'; select string_agg(distinct y->>'reason', '. ') into v_reason from jsonb_array_elements(v_leave) y where y->>'state' = 'blocked';
    elsif not v_approved and v_self then v_state := 'waiting'; v_reason := 'Your own hours wait for another Admin';
    elsif v_time = 'failed' then v_state := 'failed'; v_reason := v_why;
    elsif exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'failed') then v_state := 'failed'; select string_agg((y->>'type') || ': ' || (y->>'reason'), '. ') into v_reason from jsonb_array_elements(v_leave) y where y->>'state' = 'failed';
    elsif v_time in ('ready', 'draft') or exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'ready') then v_state := 'ready'; v_reason := case when v_time = 'draft' then v_why end;
    elsif not v_approved then v_state := 'ready'; v_reason := v_why;
    elsif v_time = 'none' and v_leave = '[]'::jsonb then v_state := 'none'; v_reason := v_why;
    else v_state := 'done'; v_reason := case when v_time = 'approved' then 'Approved in Xero' else 'Leave is in Xero' end; end if;
    -- where it is put right: their hours, their payroll form, or Payroll setup
    v_fix := case when v_state in ('look', 'running') then 'hours' when v_state <> 'blocked' or v_reason like 'On % in Xero, not on %' then null when v_reason like 'Their Xero employee has left%' or v_reason like '%leave type%' or v_reason like '%counted in days%' then 'setup' else 'payroll' end;
    if v_state = 'look' then v_look := v_look || r.name; end if;
    if v_state in ('ready', 'failed') then v_ready := v_ready + 1; end if;
    if v_state in ('ready', 'failed', 'waiting', 'look') and r.pay_basis = 'hourly' then v_over_total := v_over_total + v_over; end if;
    -- somebody who still has to be handled before the whole period is in Xero
    if v_state not in ('done', 'none', 'outside') then v_left := v_left + 1; end if;
    v_staff := v_staff || (jsonb_build_object('profileId', r.id, 'name', r.name, 'email', r.email, 'xeroEmployeeId', nullif(r.xero_id, ''), 'payBasis', r.pay_basis, 'state', v_state, 'reason', v_reason, 'fix', v_fix, 'self', v_self, 'approved', v_approved, 'approvedByYou', v_approved and a.decided_by is not null and a.decided_by = v_by,
      'hoursState', st->>'state', 'problems', st->'problems', 'problemDays', st->'problemDays', 'expectedHours', st->'expectedHours', 'reachedHours', st->'reachedHours', 'missingHours', st->'missingHours', 'ordinary', v_ord, 'overtime', v_over, 'holiday', v_hol, 'leaveHours', v_leave_h, 'unpaidLeaveHours', v_unpaid_h)
      || jsonb_build_object('days', v_days, 'leave', v_leave, 'notSent', v_not, 'warnings', v_warn, 'demoOk', r.demo_ok, 'time', jsonb_build_object('state', v_time, 'reason', v_why, 'timesheetId', nullif(t.timesheet_id, ''), 'xeroStatus', nullif(t.xero_status, ''), 'xeroHours', t.hours),
      'setup', case when not r.in_xero or x.xero_employee_id is null then null when x.details->>'ordinaryRateId' = '' then 'blank' when x.details is null or not x.details ? 'ordinaryRateId' or not x.details ? 'bank' then 'unread' when v_reason like 'Not ready to be paid: %' then 'blank' end));
  end loop;
  if exists (select 1 from hr.xero_pay_runs q where q.period_id = p.id and q.tenant_id = l.tenant_id and q.status = 'posted') then v_block := v_block || 'The pay run of this period is posted in Xero.'::text;
  elsif p.status = 'exported' and coalesce(v_export.via, 'csv') = 'csv' then v_block := v_block || ('This period was exported as a CSV' || coalesce(' on ' || to_char(v_export.exported_at at time zone hr.tz(), 'FMDD Mon YYYY'), '') || '. Sending it as well could pay people twice.');
  elsif p.status = 'exported' then v_block := v_block || 'Everything of this period is in Xero.'::text; end if;
  if l.tenant_id = '' then v_block := v_block || 'Finish Payroll setup first.'::text;
  elsif p.status <> 'exported' and v_block = '{}' then
    if l.earnings_rate_id = '' then v_block := v_block || 'Choose the pay item for ordinary hours in Payroll setup.'::text; end if;
    if v_over_total > 0 and l.overtime_rate_id = '' then v_block := v_block || ('There are ' || trim_scale(v_over_total) || ' overtime hours and no pay item for overtime is chosen. Choose it in Payroll setup.'); end if;
    if v_cal is null then v_block := v_block || 'Choose the payroll calendar of this pay schedule in Payroll setup.'::text;
    elsif v_match is null then v_block := v_block || ('The dates of ' || (v_cal->>'name') || ' could not be read from Xero.');
    elsif not (v_match->>'ok')::boolean then v_block := v_block || ('The dates do not match. Skyline: ' || hr.xero_range(p.start_date, p.end_date) || '. ' || btrim(v_cal->>'name') || ' in Xero: ' || hr.xero_range((v_match->>'from')::date, (v_match->>'to')::date) || '. Choose another calendar in Payroll setup, or create one there.'); end if;
  end if;
  if p.status = 'exported' then v_wait := null;
  elsif not v_ended then v_wait := 'This period ends on ' || to_char(p.end_date, 'FMDD Mon YYYY') || '. It can be sent from the next day.';
  elsif cardinality(v_look) > 0 then v_wait := case when cardinality(v_look) = 1 then v_look[1] || ' needs a look in step 1 first.' else cardinality(v_look) || ' people need a look in step 1 first: ' || array_to_string(v_look[1:5], ', ') || case when cardinality(v_look) > 5 then ' and ' || cardinality(v_look) - 5 || ' more' else '' end || '.' end; end if;
  return jsonb_build_object('period', hr.period_json(p) || jsonb_build_object('ended', v_ended), 'tenantId', nullif(l.tenant_id, ''), 'tenantName', nullif(l.tenant_name, ''), 'isDemo', coalesce(l.is_demo, false), 'calendar', case when v_cal is null then null else jsonb_build_object('id', v_cal_id, 'name', btrim(v_cal->>'name')) || coalesce(v_match, '{}'::jsonb) end,
    'earningsRateId', nullif(l.earnings_rate_id, ''), 'overtimeRateId', nullif(l.overtime_rate_id, ''), 'holidayRateId', coalesce(nullif(l.holiday_rate_id, ''), nullif(l.earnings_rate_id, '')), 'block', to_jsonb(v_block), 'wait', v_wait, 'staff', v_staff, 'ready', v_ready, 'left', v_left, 'remove', hr.xero_leave_remove(), 'payRun', hr.xero_pay_run_json(p.id, v_staff), 'leavers', hr.xero_leavers(), 'payChangePercent', public.rule_num('hrms.pay_change_warning_percent', 25),
    -- active staff without a pay schedule are in no pay period: they are named, so nobody is forgotten
    'noSchedule', coalesce((select jsonb_agg(jsonb_build_object('profileId', q.id, 'name', hr.staff_name(q)) order by hr.staff_name(q)) from hr.xero_people() i(id) join hr.staff_profiles q on q.id = i.id where not exists (select 1 from hr.employee_pay ep where ep.profile_id = q.id and ep.pay_schedule_id is not null)), '[]'::jsonb),
    'readAt', (select q.read_at from hr.xero_period_reads q where q.period_id = p.id and q.tenant_id = l.tenant_id));
end $function$;
