-- XERO-BANK-TAX (owner 2026-12-28): the bank and tax details payroll needs are taken when an employee is added, saved, and sent to Xero. rules-register: XERO-BANK-TAX
--  * Bank details stay encrypted; they gain a statement text (default "SLIT Pay"). Their audit entries show the numbers masked.
--  * Tax answers (resident, tax-free threshold, study or training loan) are the existing columns of hr.staff_profiles; a foreign resident never claims the threshold.
--  * The tax file number is NEVER stored: hr.employee_tax keeps only that Xero has it (who, when, for which Xero employee), or why there is none.
--  * Of the bank account in Xero only the last 3 digits are kept, and whether it is the one saved here. Several accounts or a fixed amount: payroll changes it.
--  * hr.xero_missing_fields, hr.xero_compare and hr_admin_xero_ready_save know the new details; the onboarding link asks the three tax answers again (super stays with HR).
-- Down: run the function bodies of 20261228190000, 20261112110000 and 20261222* again, drop hr.employee_tax, the new functions, the check and hr.employee_bank.statement_text.

create function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), E'\r', '');
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'XERO-BANK-TAX: % is not as expected (%)', p_fn, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------- what is kept
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): Xero's own limit for the statement text; the rules are in fixedRules.ts; no configurable value.
alter table hr.employee_bank add column statement_text text check (char_length(statement_text) between 1 and 18);
comment on column hr.employee_bank.statement_text is 'What the person sees on their bank statement when they are paid. Null: not chosen, "SLIT Pay" for somebody new in Xero, and what Xero has for the others.';
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the tax office's own rule; the rules are in fixedRules.ts; no configurable value.
alter table hr.staff_profiles add constraint staff_profiles_foreign_threshold_check check (not (tax_residency = 'foreign' and tax_free_threshold = 'yes'));

create table hr.employee_tax (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): Xero's own reasons for having no tax file number; no configurable value.
  no_number_reason text not null default '' check (no_number_reason in ('', 'PENDING', 'NOTQUOTED', 'UNDER18', 'PENSIONER')),
  given_xero_employee_id text check (char_length(given_xero_employee_id) between 1 and 80),
  number_given_at timestamptz,
  number_given_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check ((number_given_at is null) = (given_xero_employee_id is null)),
  check (no_number_reason = '' or number_given_at is null)
);
comment on table hr.employee_tax is 'The tax file number is never stored in Skyline. Kept here: that it was given to Xero (who, when, for which Xero employee), or why there is none. HR admins only, through functions.';
alter table hr.employee_tax enable row level security;
revoke all on hr.employee_tax from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.employee_tax');
comment on column hr.xero_employees.details is 'Only for a matched person: name, email, phone, date of birth, address, start date, job title, ordinary pay item, employment type, income type, the ordinary pay, the tax answers, whether Xero has a tax file number, and the last 3 digits of the bank account. HR admins only. Never the tax file number, a full bank account or super.';

-- ---------------------------------------------------------------- the bank details
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): numbers are always shown masked in the history; the rules are in fixedRules.ts; no configurable value.
create function hr.bank_masked(p_profile uuid) returns text language sql stable security definer set search_path to '' as $$
  select 'BSB ' || left(hr.bank_decrypt(b.bsb_enc), 2) || '••••, account ending ' || right(hr.bank_decrypt(b.account_number_enc), 3) from hr.employee_bank b where b.profile_id = p_profile $$;

create or replace function hr.bank_store(p_profile uuid, p_bank jsonb, p_actor uuid) returns void language plpgsql security definer set search_path to '' as $function$
declare v_name text := hr.v_trim(p_bank->>'accountName'); v_bsb text := regexp_replace(coalesce(p_bank->>'bsb', ''), '[\s-]', '', 'g');
 v_acc text := regexp_replace(coalesce(p_bank->>'accountNumber', ''), '[\s-]', '', 'g'); v_bank text := left(hr.v_trim(p_bank->>'bankName'), 100);
 v_problem text := hr.v_bank_problem(p_bank->>'accountName', p_bank->>'bsb', p_bank->>'accountNumber'); v_text text := nullif(hr.v_trim(p_bank->>'statementText'), ''); v_old text := hr.bank_masked(p_profile);
begin
 if v_problem <> '' then raise exception '%', v_problem using errcode = '22023'; end if;
 -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): Xero's own limit for the statement text; no configurable value.
 if char_length(v_text) > 18 or hr.v_has_control(v_text) then raise exception 'The statement text must be 18 characters or fewer.' using errcode = '22023'; end if;
 insert into hr.employee_bank (profile_id, account_name_enc, bsb_enc, account_number_enc, bank_name, statement_text, updated_at, updated_by)
 values (p_profile, hr.bank_encrypt(v_name), hr.bank_encrypt(v_bsb), hr.bank_encrypt(v_acc), v_bank, v_text, now(), p_actor)
 on conflict (profile_id) do update set account_name_enc = excluded.account_name_enc, bsb_enc = excluded.bsb_enc,
  account_number_enc = excluded.account_number_enc, bank_name = excluded.bank_name, updated_at = now(), updated_by = excluded.updated_by,
  statement_text = case when p_bank ? 'statementText' then excluded.statement_text else hr.employee_bank.statement_text end;
 delete from hr.staff_section_checks where profile_id = p_profile and section = 'bank';
 perform hr.audit_log(p_profile, 'bank_saved', jsonb_build_object('from', coalesce(v_old, 'blank'), 'to', hr.bank_masked(p_profile)));
end $function$;
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the statement text SLIT chose as the start value; it can be changed per person; no configurable value.
select pg_temp.patch('hr.bank_view(uuid, boolean)', '''bankName'', b.bank_name,', '''bankName'', b.bank_name, ''statementText'', coalesce(b.statement_text, ''SLIT Pay''),');

-- For screens: masked, last 3 digits. For the Xero function only: in full.
create function hr.xero_bank_here(p_profile uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce((select jsonb_build_object('accountName', hr.bank_decrypt(b.account_name_enc), 'bsb', left(hr.bank_decrypt(b.bsb_enc), 2) || '••••', 'last3', right(hr.bank_decrypt(b.account_number_enc), 3),
    'statementText', coalesce(b.statement_text, 'SLIT Pay'), 'at', extract(epoch from b.updated_at)::text) from hr.employee_bank b where b.profile_id = p_profile),
    '{"accountName":"","bsb":"","last3":"","statementText":"SLIT Pay","at":""}'::jsonb) $$;
create function hr.xero_bank_full(p_profile uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('accountName', hr.bank_decrypt(b.account_name_enc), 'bsb', hr.bank_decrypt(b.bsb_enc), 'accountNumber', hr.bank_decrypt(b.account_number_enc), 'statementText', coalesce(b.statement_text, '')) from hr.employee_bank b where b.profile_id = p_profile $$;

-- ---------------------------------------------------------------- the tax details
-- `whm`: on a working holiday visa, whose tax payroll sets in Xero; Skyline sends no guess.
create function hr.xero_tax_here(p_profile uuid) returns jsonb language sql stable security definer set search_path to 'hr', 'pg_temp' as $$
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): working holiday visas, as for the income type; the rules are in fixedRules.ts; no configurable value.
  select jsonb_build_object('whm', p.tax_residency = 'whm' or coalesce(p.visa_subclass, '') ~ '(^|\D)(417|462)(\D|$)', 'residency', case when p.tax_residency in ('resident', 'foreign') then p.tax_residency else '' end,
    'threshold', case when p.tax_residency = 'foreign' then 'no' else p.tax_free_threshold end, 'loan', p.study_loan, 'jobType', case when e.employment_type in ('full_time', 'part_time', 'casual') then e.employment_type else '' end,
    'tfnReason', coalesce(x.no_number_reason, ''), 'tfnGivenAt', coalesce(case when x.given_xero_employee_id = hr.xero_id(p.id) then x.number_given_at end::text, ''),
    'tfnGivenBy', coalesce(case when x.given_xero_employee_id = hr.xero_id(p.id) then (select u.name from public.cms_users u where u.auth_user_id = x.number_given_by limit 1) end, ''))
    from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id left join hr.employee_tax x on x.profile_id = p.id where p.id = p_profile $$;

-- An error per field. `m`: the fields that are asked for.
create function hr.tax_problems(p_profile uuid, p jsonb, m text[]) returns jsonb language plpgsql stable security definer set search_path to 'hr', 'pg_temp' as $$
declare e jsonb := '{}'::jsonb; v_res text := coalesce(p->>'taxResidency', (select tax_residency from hr.staff_profiles where id = p_profile));
begin
  if p ? 'taxFileNumber' then raise exception 'The tax file number is never saved in Skyline.' using errcode = '22023'; end if;
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the answers of the tax office's own declaration; the rules are in fixedRules.ts; no configurable value.
  if 'taxResidency' = any(m) and p ? 'taxResidency' and coalesce(p->>'taxResidency', '') not in ('resident', 'foreign') then e := e || jsonb_build_object('taxResidency', 'Choose Australian resident or foreign resident.'); end if;
  if v_res = 'foreign' and p->>'taxThreshold' = 'yes' then e := e || jsonb_build_object('taxThreshold', 'A foreign resident cannot claim the tax-free threshold.');
  elsif 'taxThreshold' = any(m) and p ? 'taxThreshold' and v_res is distinct from 'foreign' and coalesce(p->>'taxThreshold', '') not in ('yes', 'no') then e := e || jsonb_build_object('taxThreshold', 'Say whether they claim the tax-free threshold.'); end if;
  if 'studyLoan' = any(m) and p ? 'studyLoan' and coalesce(p->>'studyLoan', '') not in ('yes', 'no') then e := e || jsonb_build_object('studyLoan', 'Say whether they have a study or training loan.'); end if;
  if 'jobType' = any(m) and p ? 'jobType' and coalesce(p->>'jobType', '') not in ('full_time', 'part_time', 'casual') then e := e || jsonb_build_object('jobType', 'Choose the job type.'); end if;
  if 'tfn' = any(m) and p ? 'tfn' and coalesce(p->>'tfn', '') not in ('number', 'PENDING', 'NOTQUOTED', 'UNDER18', 'PENSIONER') then e := e || jsonb_build_object('tfn', 'Choose whether they gave a tax file number, or why there is none.'); end if;
  return e;
end $$;
-- Saves what was asked for; answers which details changed.
create function hr.tax_store(p_profile uuid, p jsonb, m text[]) returns text[] language plpgsql security definer set search_path to 'hr', 'public', 'pg_temp' as $$
declare s hr.staff_profiles; v_res text; v_thr text; v_loan text; v_done text[] := '{}'; v_job text; v_reason text := p->>'tfn'; v_old text;
begin
  select * into s from hr.staff_profiles where id = p_profile for update;
  v_res := case when 'taxResidency' = any(m) and p ? 'taxResidency' then p->>'taxResidency' else s.tax_residency end;
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): a foreign resident has no answer about the threshold; the rules are in fixedRules.ts; no configurable value.
  v_thr := case when v_res = 'foreign' then '' when 'taxThreshold' = any(m) and p ? 'taxThreshold' then p->>'taxThreshold' else s.tax_free_threshold end;
  v_loan := case when 'studyLoan' = any(m) and p ? 'studyLoan' then p->>'studyLoan' else s.study_loan end;
  if v_res <> s.tax_residency then v_done := v_done || 'Resident for tax'::text; end if;
  if v_thr <> s.tax_free_threshold then v_done := v_done || 'Tax-free threshold'::text; end if;
  if v_loan <> s.study_loan then v_done := v_done || 'Study or training loan'::text; end if;
  if cardinality(v_done) > 0 then
    update hr.staff_profiles set tax_residency = v_res, tax_free_threshold = v_thr, study_loan = v_loan where id = p_profile;
    delete from hr.staff_section_checks where profile_id = p_profile and section = 'tax';
  end if;
  if 'jobType' = any(m) and p ? 'jobType' then
    insert into hr.employment(profile_id, employment_type) values (p_profile, p->>'jobType') on conflict (profile_id) do update set employment_type = excluded.employment_type where hr.employment.employment_type is null returning employment_type into v_job;
    if v_job is not null then v_done := v_done || 'Job type'::text; end if;
  end if;
  if 'tfn' = any(m) and v_reason in ('PENDING', 'NOTQUOTED', 'UNDER18', 'PENSIONER') then
    select no_number_reason into v_old from hr.employee_tax where profile_id = p_profile;
    insert into hr.employee_tax(profile_id, no_number_reason, updated_by) values (p_profile, v_reason, auth.uid())
      on conflict (profile_id) do update set no_number_reason = excluded.no_number_reason, given_xero_employee_id = null, number_given_at = null, number_given_by = null, updated_at = now(), updated_by = excluded.updated_by;
    if v_old is distinct from v_reason then v_done := v_done || 'Why there is no tax file number'::text; end if;
  end if;
  return v_done;
end $$;
-- Xero took the tax file number: only that is kept.
create function hr.tfn_given(p_profile uuid, p_xero_id text, p_by uuid) returns void language plpgsql security definer set search_path to 'hr', 'pg_temp' as $$
begin
  insert into hr.employee_tax(profile_id, given_xero_employee_id, number_given_at, number_given_by, updated_by) values (p_profile, left(p_xero_id, 80), now(), p_by, p_by)
    on conflict (profile_id) do update set no_number_reason = '', given_xero_employee_id = excluded.given_xero_employee_id, number_given_at = now(), number_given_by = excluded.number_given_by, updated_at = now(), updated_by = excluded.updated_by;
  perform hr.audit_log(p_profile, 'xero_tfn_given', '{}'::jsonb);
end $$;

-- The Tax details card. {errors: {field: message}} saves nothing.
create function public.hr_admin_tax_save(p_profile uuid, p jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare h jsonb; m text[]; e jsonb; v_done text[]; a jsonb;
begin
  perform hr.require_admin();
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Enter the details.' using errcode = '22023'; end if;
  perform 1 from hr.staff_profiles where id = p_profile for update;
  if not found or p_profile not in (select hr.xero_people()) then raise exception 'Only active staff who are paid through payroll have tax details here.' using errcode = '23514'; end if;
  h := hr.xero_tax_here(p_profile);
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): which tax details are required; the rules are in fixedRules.ts; no configurable value.
  m := array['studyLoan'] || case when (h->>'whm')::boolean then '{}'::text[] else array['taxResidency', 'taxThreshold'] end || case when h->>'jobType' = '' then array['jobType'] else '{}'::text[] end || case when coalesce(p->>'tfn', '') <> '' then array['tfn'] else '{}'::text[] end;
  a := jsonb_build_object('studyLoan', '', 'taxResidency', '', 'taxThreshold', '', 'jobType', '') || p;
  e := hr.tax_problems(p_profile, a, m);
  if e <> '{}'::jsonb then return jsonb_build_object('saved', false, 'errors', e); end if;
  v_done := hr.tax_store(p_profile, a, m);
  if cardinality(v_done) > 0 then perform hr.audit_log(p_profile, 'tax_details_saved', jsonb_build_object('fields', to_jsonb(v_done))); end if;
  return jsonb_build_object('saved', true, 'xero', hr.xero_staff_json(p_profile));
end $$;

-- ---------------------------------------------------------------- Skyline's side, and what is still missing
select pg_temp.patch('hr.xero_here(uuid)', '''payScheduleId'', coalesce(ep.pay_schedule_id::text, ''''),', '''bank'', hr.xero_bank_here(p.id), ''tax'', hr.xero_tax_here(p.id), ''payScheduleId'', coalesce(ep.pay_schedule_id::text, ''''),');
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): bank and tax are needed before somebody is added to Xero; 32 characters is Xero's own limit for an account name; the rules are in fixedRules.ts; no configurable value.
select pg_temp.patch('hr.xero_missing_fields(jsonb)', '(12, ''hoursWeek'', ''Weekly hours'', h->>''weeklyHours'' <> ''''))', '(12, ''hoursWeek'', ''Weekly hours'', h->>''weeklyHours'' <> ''''),
    (13, ''accountName'', case when char_length(h->''bank''->>''accountName'') > 32 then ''Shorter bank account name (at most 32 characters)'' else ''Bank account name'' end, char_length(h->''bank''->>''accountName'') between 1 and 32),
    (14, ''bsb'', ''BSB'', h->''bank''->>''bsb'' <> ''''), (15, ''accountNumber'', ''Bank account number'', h->''bank''->>''last3'' <> ''''),
    (16, ''taxResidency'', ''Resident for tax'', (h->''tax''->>''whm'')::boolean or h->''tax''->>''residency'' <> ''''), (17, ''taxThreshold'', ''Tax-free threshold'', (h->''tax''->>''whm'')::boolean or h->''tax''->>''threshold'' <> ''''),
    (18, ''studyLoan'', ''Study or training loan'', h->''tax''->>''loan'' <> ''''), (19, ''jobType'', ''Job type'', h->''tax''->>''jobType'' <> ''''),
    (20, ''tfn'', ''Tax file number, or why there is none'', h->''tax''->>''tfnReason'' <> ''''))');

-- ---------------------------------------------------------------- Xero's side: what is kept of it, and the comparison
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): only listed answers and the last 3 digits are kept of what Xero says; the rules are in fixedRules.ts; no configurable value.
create function hr.xero_bank_tax_clean(d jsonb) returns jsonb language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select case when jsonb_typeof(d->'bank') = 'object' then jsonb_build_object('bank', jsonb_build_object('count', case when d->'bank'->>'count' ~ '^\d{1,2}$' then (d->'bank'->>'count')::int else 0 end, 'split', coalesce(d->'bank'->'split' = 'true'::jsonb, false),
      'last3', right(regexp_replace(coalesce(d->'bank'->>'number', case when d->'bank'->>'last3' ~ '^\d{1,3}$' then d->'bank'->>'last3' end, ''), '\D', '', 'g'), 3),
      'same', coalesce(d->'bank'->'same' = 'true'::jsonb, false), 'at', case when d->'bank'->>'at' ~ '^\d{1,12}(\.\d{1,6})?$' then d->'bank'->>'at' else '' end)) else '{}'::jsonb end
    || case when jsonb_typeof(d->'tax') = 'object' then jsonb_build_object('tax', jsonb_build_object('residency', case when d->'tax'->>'residency' in ('resident', 'foreign', 'whm') then d->'tax'->>'residency' else '' end,
      'threshold', case when d->'tax'->>'threshold' in ('yes', 'no') then d->'tax'->>'threshold' else '' end, 'loan', case when d->'tax'->>'loan' in ('yes', 'no') then d->'tax'->>'loan' else '' end,
      'jobType', case when d->'tax'->>'jobType' in ('full_time', 'part_time', 'casual', 'other') then d->'tax'->>'jobType' else '' end,
      'scale', case when d->'tax'->>'scale' in ('REGULAR', 'FOREIGN', 'ACTORSARTISTSENTERTAINERS', 'HORTICULTURISTORSHEARER', 'SENIORORPENSIONER', 'WORKINGHOLIDAYMAKER') then d->'tax'->>'scale' else '' end,
      'tfn', case when d->'tax'->>'tfn' in ('number', 'PENDING', 'NOTQUOTED', 'UNDER18', 'PENSIONER') then d->'tax'->>'tfn' else '' end)) else '{}'::jsonb end $$;
select pg_temp.patch('hr.xero_details_clean(jsonb)', '''hoursWeek'', case when d->''pay''->>''kind'' = ''salary'' and d->''pay''->>''hoursWeek'' ~ ''^\d{1,3}(\.\d{1,6})?$'' then trim_scale(round((d->''pay''->>''hoursWeek'')::numeric, 2))::text else '''' end)) else ''{}''::jsonb end',
  '''hoursWeek'', case when d->''pay''->>''kind'' = ''salary'' and d->''pay''->>''hoursWeek'' ~ ''^\d{1,3}(\.\d{1,6})?$'' then trim_scale(round((d->''pay''->>''hoursWeek'')::numeric, 2))::text else '''' end)) else ''{}''::jsonb end || hr.xero_bank_tax_clean(d)');
-- The same, with whether Xero's account is the one saved here. It is compared while it passes through; the number itself is dropped.
create function hr.xero_details_keep(p_profile uuid, d jsonb) returns jsonb language plpgsql stable security definer set search_path to 'hr', 'pg_temp' as $$
declare v jsonb := hr.xero_details_clean(d); f jsonb;
begin
  if not (v ? 'bank') or not (d->'bank' ? 'number') then return v; end if;
  f := hr.xero_bank_full(p_profile);
  return jsonb_set(v, '{bank}', v->'bank' || jsonb_build_object('at', hr.xero_bank_here(p_profile)->>'at', 'same', coalesce((v->'bank'->>'count') = '1' and f->>'bsb' = regexp_replace(d->'bank'->>'bsb', '\D', '', 'g')
    and ltrim(f->>'accountNumber', '0') = ltrim(regexp_replace(d->'bank'->>'number', '\D', '', 'g'), '0'), false)));
end $$;

create function hr.xero_tax_text(p jsonb) returns text language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select case when coalesce(p->>'residency', '') = '' or coalesce(p->>'loan', '') = '' or coalesce(p->>'jobType', '') = '' or coalesce(p->>'threshold', '') = '' then '' else
    concat_ws(', ', case p->>'residency' when 'resident' then 'Australian resident' when 'foreign' then 'Foreign resident' else 'Working holiday maker' end, case p->>'threshold' when 'yes' then 'claims the tax-free threshold' else 'no tax-free threshold' end,
      case p->>'loan' when 'yes' then 'has a study or training loan' else 'no study or training loan' end, case p->>'jobType' when 'full_time' then 'full time' when 'part_time' then 'part time' when 'casual' then 'casual' else 'not an employee' end) end $$;
create function hr.xero_tfn_text(p text) returns text language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
  select case p when 'number' then 'In Xero' when 'PENDING' then 'Applied for' when 'NOTQUOTED' then 'Not given' when 'UNDER18' then 'Under 18' when 'PENSIONER' then 'Pensioner' else '' end $$;
-- Bank, tax and tax file number, in the shape of the other compared details. Xero's values are never taken.
create function hr.xero_bank_tax_compare(h jsonb, x jsonb) returns table(n integer, j jsonb) language sql immutable set search_path to 'hr', 'pg_catalog', 'pg_temp' as $$
  with t as (select h->'bank' a, x->'bank' b, h->'tax' c, x->'tax' d, hr.xero_tax_text(h->'tax') c_text, hr.xero_tax_text(x->'tax') d_text, coalesce((h->'tax'->>'whm')::boolean, false) whm),
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): what Skyline may change in Xero and what is left to payroll; the rules are in fixedRules.ts; no configurable value.
  s as (select t.*,
    case when b is null then 'unread' when (b->>'count')::int > 1 or (b->>'split')::boolean then 'payroll' when a->>'last3' = '' and b->>'count' = '0' then 'same' when a->>'last3' = '' then 'missing_here' when b->>'count' = '0' then 'missing_there'
      when (b->>'same')::boolean and b->>'at' = a->>'at' then 'same' else 'different' end bank,
    case when d is null then 'unread' when whm or d->>'residency' = 'whm' or d->>'scale' = 'WORKINGHOLIDAYMAKER' or d->>'jobType' = 'other' then 'payroll' when c_text = '' and d_text = '' then 'same' when c_text = '' then 'missing_here'
      when d_text = '' then 'missing_there' when c_text = d_text then 'same'
      when c->>'residency' <> d->>'residency' and not (d->>'scale' in ('', 'REGULAR', 'FOREIGN') or (d->>'scale' = 'HORTICULTURISTORSHEARER')) then 'payroll' else 'different' end tax,
    case when d is null then 'unread' when c->>'tfnReason' = '' and c->>'tfnGivenAt' = '' then case when d->>'tfn' = '' then 'same' else 'missing_here' end
      when d->>'tfn' = 'number' or (c->>'tfnGivenAt' <> '' and d->>'tfn' = '') then 'same' when c->>'tfnGivenAt' <> '' then 'different' when d->>'tfn' = '' then 'missing_there' when c->>'tfnReason' = d->>'tfn' then 'same' else 'different' end tfn from t)
  select 14, jsonb_build_object('field', 'bank', 'label', 'Bank account', 'here', case when a->>'last3' <> '' then 'Account ending ' || (a->>'last3') else '' end,
      'there', case when b is null or b->>'count' = '0' then '' when bank = 'payroll' then 'More than one bank account, or a fixed amount' else 'Account ending ' || (b->>'last3') end,
      'state', bank, 'fill', false, 'send', bank in ('missing_there', 'different'), 'note', case when bank = 'payroll' then 'Xero has more than one bank account or a fixed amount for them, so payroll changes it in Xero'
        when bank = 'different' and a->>'last3' = b->>'last3' then 'The last digits are the same, but the BSB, the account, the name or the statement text was changed here' else '' end) from s
  union all select 15, jsonb_build_object('field', 'tax', 'label', 'Tax details', 'here', c_text, 'there', d_text, 'state', tax, 'fill', false, 'send', tax in ('missing_there', 'different'),
      'note', case when tax <> 'payroll' then '' when whm or d->>'residency' = 'whm' or d->>'scale' = 'WORKINGHOLIDAYMAKER' then 'Payroll sets the tax of working holiday makers in Xero' when d->>'jobType' = 'other' then 'They are not an employee for tax in Xero, so payroll changes it there'
        else 'They have a special tax scale in Xero, so payroll changes it there' end) from s
  union all select 16, jsonb_build_object('field', 'tfn', 'label', 'Tax file number', 'here', case when c->>'tfnGivenAt' <> '' then 'Given to Xero' else hr.xero_tfn_text(c->>'tfnReason') end, 'there', coalesce(hr.xero_tfn_text(d->>'tfn'), ''),
      'state', tfn, 'fill', false, 'send', tfn = 'missing_there' or (tfn = 'different' and c->>'tfnReason' <> ''), 'note', case when tfn = 'different' and c->>'tfnReason' = '' then 'Type the number again under Tax details' else '' end) from s $$;
select pg_temp.patch('hr.xero_compare(jsonb, jsonb)', 'union all select 13, jsonb_build_object(''field'', ''pay'', ''label'', ''Pay'') || hr.xero_pay_compare(h, x))', 'union all select 13, jsonb_build_object(''field'', ''pay'', ''label'', ''Pay'') || hr.xero_pay_compare(h, x)
    union all select b.n, b.j from hr.xero_bank_tax_compare(h, x) b)');

-- A tax file number that Xero did not take was not kept here, so it stays on the list until it is typed again.
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): "Not updated in Xero yet" stays until Xero has it; the rules are in fixedRules.ts; no configurable value.
select pg_temp.patch('hr.xero_person_json(uuid)', 'if u.profile_id is not null and exists (select 1 from jsonb_array_elements(v_compare) c where c->>''field'' = any(u.fields) and c->>''state'' in (''different'', ''missing_there'')) then',
  'if u.profile_id is not null and (exists (select 1 from jsonb_array_elements(v_compare) c where c->>''field'' = any(u.fields) and c->>''state'' in (''different'', ''missing_there''))
        or (''tfn'' = any(u.fields) and h->''tax''->>''tfnReason'' = '''' and coalesce(x.details->''tax''->>''tfn'', '''') = '''')) then
      v_status := case when v_status = ''matched'' then ''different'' else v_status end;');

-- ---------------------------------------------------------------- the Xero function's own steps
select pg_temp.patch('public.hr_xero_details_store(jsonb)', 'set details = hr.xero_details_clean(e->''details'')', 'set details = hr.xero_details_keep((select k.profile_id from hr.xero_employee_links k where k.xero_employee_id = x.xero_employee_id), e->''details'')');
-- the bank account in full, for the request to Xero only
select pg_temp.patch('public.hr_xero_update_claim(uuid, text, text[], uuid)', 'return jsonb_build_object(''outcome'', ''send'', ''attempt'', u.tries);', 'return jsonb_build_object(''outcome'', ''send'', ''attempt'', u.tries) || case when ''bank'' = any(p_fields) then jsonb_build_object(''bank'', hr.xero_bank_full(p_profile)) else ''{}''::jsonb end;');
-- a reason never holds a long number, whatever Xero answered (dates stay)
select pg_temp.patch('public.hr_xero_update_failed(uuid, text, text[], text, uuid)', 'left(coalesce(p_reason, ''''), 600)', 'left(regexp_replace(coalesce(p_reason, ''''), ''\y(\d{4}-\d{2}-\d{2})\y|\d(?:[ .-]?\d){5,}'', ''\1'', ''g''), 600)');

create function pg_temp.with_tfn(p_fn regprocedure, p_args text, p_old text[], p_new text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), E'\r', ''); i integer;
begin
  for i in 1..cardinality(p_old) loop
    if (length(d) - length(replace(d, p_old[i], ''))) / length(p_old[i]) <> 1 then raise exception 'XERO-BANK-TAX: % is not as expected (%)', p_fn, left(p_old[i], 80); end if;
    d := replace(d, p_old[i], p_new[i]);
  end loop;
  if strpos(d, p_args || ')') = 0 then raise exception 'XERO-BANK-TAX: % has other arguments', p_fn; end if;
  execute format('drop function %s', p_fn);
  execute replace(d, p_args || ')', p_args || ', p_tfn boolean default false)');
end $$;
-- p_tfn: a tax file number was typed for this request (never the number itself)
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the database only learns that a number was typed; the rules are in fixedRules.ts; no configurable value.
select pg_temp.with_tfn('public.hr_xero_add_claim(uuid, text, uuid)', 'p_profile uuid, p_tenant text, p_by uuid',
  array['j := hr.xero_person_json(p_profile);', '''payrollCalendarId'', l.payroll_calendar_id);'],
  array['j := hr.xero_person_json(p_profile);' || E'\n' || '  if p_tfn then j := j || jsonb_build_object(''missing'', (select coalesce(jsonb_agg(f->>''label''), ''[]''::jsonb) from jsonb_array_elements(j->''missingFields'') f where f->>''field'' <> ''tfn'')); end if;',
    '''payrollCalendarId'', l.payroll_calendar_id, ''bank'', hr.xero_bank_full(p_profile));']);
select pg_temp.with_tfn('public.hr_xero_add_finish(uuid, text, text, jsonb, uuid)', 'p_profile uuid, p_tenant text, p_xero_id text, p_details jsonb, p_by uuid',
  array['hr.xero_details_clean(p_details)', 'jsonb_build_object(''organisation'', l.tenant_name));'], array['hr.xero_details_keep(p_profile, p_details)', 'jsonb_build_object(''organisation'', l.tenant_name));' || E'\n' || '  if p_tfn then perform hr.tfn_given(p_profile, p_xero_id, p_by); end if;']);
select pg_temp.with_tfn('public.hr_xero_update_finish(uuid, text[], jsonb, uuid)', 'p_profile uuid, p_fields text[], p_details jsonb, p_by uuid',
  array['hr.xero_details_clean(p_details)', 'jsonb_build_object(''fields'', to_jsonb(p_fields)));'], array['hr.xero_details_keep(p_profile, p_details)', 'jsonb_build_object(''fields'', to_jsonb(p_fields)));' || E'\n' || '  if p_tfn then perform hr.tfn_given(p_profile, hr.xero_id(p_profile), p_by); end if;']);

-- ---------------------------------------------------------------- everything Xero still needs, saved in one go: now with bank and tax
create function hr.xero_ready_problems(p_profile uuid, p jsonb, m text[]) returns jsonb language plpgsql stable security definer set search_path to 'hr', 'pg_temp' as $$
declare e jsonb := hr.tax_problems(p_profile, p, m); v_name text := hr.v_trim(p->>'accountName');
begin
  -- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): Xero's own limits for bank details; the rules are in fixedRules.ts; no configurable value.
  if 'accountName' = any(m) and p ? 'accountName' then
    if v_name = '' then e := e || jsonb_build_object('accountName', 'Enter the account name.'); elsif char_length(v_name) > 32 or hr.v_has_control(v_name) then e := e || jsonb_build_object('accountName', 'The account name must be 32 characters or fewer for Xero.'); end if;
  end if;
  if 'bsb' = any(m) and p ? 'bsb' and hr.v_bank_problem('x', p->>'bsb', '12345') <> '' then e := e || jsonb_build_object('bsb', hr.v_bank_problem('x', p->>'bsb', '12345')); end if;
  if 'accountNumber' = any(m) and p ? 'accountNumber' and hr.v_bank_problem('x', '062000', p->>'accountNumber') <> '' then e := e || jsonb_build_object('accountNumber', hr.v_bank_problem('x', '062000', p->>'accountNumber')); end if;
  if 'accountNumber' = any(m) and (char_length(hr.v_trim(p->>'statementText')) > 18 or hr.v_has_control(coalesce(p->>'statementText', ''))) then e := e || jsonb_build_object('statementText', 'The statement text must be 18 characters or fewer.'); end if;
  return e;
end $$;
create function hr.xero_ready_store(p_profile uuid, p jsonb, m text[]) returns void language plpgsql security definer set search_path to 'hr', 'pg_temp' as $$
begin
  if 'accountNumber' = any(m) then if p ? 'accountName' and p ? 'bsb' and p ? 'accountNumber' then perform hr.bank_store(p_profile, p, auth.uid()); end if;
  elsif 'accountName' = any(m) and p ? 'accountName' then perform hr.bank_store(p_profile, (hr.xero_bank_full(p_profile) - 'statementText') || jsonb_build_object('accountName', p->>'accountName', 'bankName', (select bank_name from hr.employee_bank where profile_id = p_profile)), auth.uid()); end if;
  perform hr.tax_store(p_profile, p, m);
end $$;
select pg_temp.patch('public.hr_admin_xero_ready_save(uuid, jsonb)', 'if e <> ''{}''::jsonb then return jsonb_build_object(''saved'', false, ''errors'', e); end if;', 'e := e || hr.xero_ready_problems(p_profile, p, m);' || E'\n' || '  if e <> ''{}''::jsonb then return jsonb_build_object(''saved'', false, ''errors'', e); end if;' || E'\n' || '  perform hr.xero_ready_store(p_profile, p, m);');
select pg_temp.patch('public.hr_admin_xero_ready_save(uuid, jsonb)', 'filter (where p ? (f->>''field''))', 'filter (where p ? (f->>''field'') and not (f->>''field'' = ''tfn'' and coalesce(p->>''tfn'', '''') in ('''', ''number'')))');

-- ---------------------------------------------------------------- the onboarding link asks the three tax answers; super stays with HR
-- rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the tax office's own rule, and the answers needed to submit; who already submitted is not asked again; the rules are in fixedRules.ts; no configurable value.
select pg_temp.patch('hr.v_staff_problem(jsonb, text[], boolean, date)', 'elsif v not in (''yes'', ''no'') then m := ''Answer yes or no for the tax-free threshold.''; end if;', 'elsif v not in (''yes'', ''no'') then m := ''Answer yes or no for the tax-free threshold.'';' || E'\n' || '   elsif v = ''yes'' and hr.v_trim(p->>''tax_residency'') = ''foreign'' then m := ''A foreign resident cannot claim the tax-free threshold.''; end if;');
select pg_temp.patch('public.hr_svc_onboarding_save(text, jsonb)', 'tax_free_threshold = hr.v_trim(d->>''tax_free_threshold'')', 'tax_free_threshold = case when hr.v_trim(d->>''tax_residency'') = ''foreign'' then '''' else hr.v_trim(d->>''tax_free_threshold'') end');
select pg_temp.patch('public.hr_svc_onboarding_submit(text)', '''visa_subclass'',''visa_conditions''], true);', '''visa_subclass'',''visa_conditions'',''tax_residency'',''tax_free_threshold'',''study_loan''], true);');
select pg_temp.patch('hr.staff_anonymise(uuid)', 'delete from hr.employee_bank where profile_id = p_profile;', 'delete from hr.employee_bank where profile_id = p_profile;' || E'\n' || ' delete from hr.employee_tax where profile_id = p_profile;');

-- ---------------------------------------------------------------- who may call what
do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.prokind = 'f' and ((p.pronamespace = 'hr'::regnamespace and p.proname in ('bank_masked', 'xero_bank_here', 'xero_bank_full', 'xero_tax_here', 'tax_problems', 'tax_store', 'tfn_given', 'xero_bank_tax_clean', 'xero_details_keep', 'xero_tax_text', 'xero_tfn_text', 'xero_bank_tax_compare', 'xero_ready_problems', 'xero_ready_store'))
      or (p.pronamespace = 'public'::regnamespace and p.proname in ('hr_admin_tax_save', 'hr_xero_add_claim', 'hr_xero_add_finish', 'hr_xero_update_finish'))) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $grants$;
-- signed-in HR admins (it checks it itself)
grant execute on function public.hr_admin_tax_save(uuid, jsonb) to authenticated, service_role;
-- the Xero function only
grant execute on function public.hr_xero_add_claim(uuid, text, uuid, boolean), public.hr_xero_add_finish(uuid, text, text, jsonb, uuid, boolean), public.hr_xero_update_finish(uuid, text[], jsonb, uuid, boolean) to service_role;
drop function pg_temp.patch(regprocedure, text, text);
drop function pg_temp.with_tfn(regprocedure, text, text[], text[]);
