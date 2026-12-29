-- PAYROLL-ONE-PLACE stage 1 (owner 2026-12-29): one payroll form per employee, saved in Skyline first and then sent to Xero. rules-register: PAYROLL-ONE-PLACE
--  * hr.employee_payroll: whether somebody is paid through Xero, their Xero super fund, the bank details of a self-managed fund (encrypted), and which super line in Xero Skyline made.
--  * hr.employee_pay_extras: regular allowances, deductions and reimbursements, each with the line Skyline added in Xero. Lines payroll made are never changed.
--  * The super answers stay where they are (hr.staff_profiles.super_*). The tax file number is still never stored.
--  * hr_admin_payroll reads everything the form shows, hr_admin_payroll_save saves all of it or nothing; with p_preview it answers what would change in Xero and saves nothing.
--  * hr.payroll_ready: "Ready to be paid", or exactly what is missing. Missing super is a warning.
-- Down: run the function bodies of 20261228190000, 20261228230000 and 20261229010000 again, drop the two tables, the new functions and the new columns of hr.xero_link.

create function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), E'\r', '');
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'PAYROLL-ONE-PLACE: % is not as expected (%)', p_fn, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------- what is kept
alter table hr.xero_link add column super_funds jsonb not null default '[]'::jsonb check (jsonb_typeof(super_funds) = 'array'),
  add column deduction_types jsonb not null default '[]'::jsonb check (jsonb_typeof(deduction_types) = 'array'),
  add column reimbursement_types jsonb not null default '[]'::jsonb check (jsonb_typeof(reimbursement_types) = 'array'),
  add column default_super_fund_id text not null default '' check (char_length(default_super_fund_id) <= 80),
  add column access text[];
comment on column hr.xero_link.access is 'What the Xero sign-in allows (Xero''s own names). Null: not known yet.';

create table hr.employee_payroll (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  in_xero boolean not null default true,
  xero_super_fund_id text not null default '' check (char_length(xero_super_fund_id) <= 80),
  fund_bsb_enc bytea, fund_account_enc bytea,
  fund_account_name text not null default '' check (char_length(fund_account_name) <= 100),
  -- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): the shape of an electronic service address; no configurable value.
  fund_service_address text not null default '' check (fund_service_address ~ '^[A-Za-z0-9._-]{0,40}$'),
  -- the super guarantee line in Xero that Skyline made, and for which Xero employee
  line_xero_employee_id text not null default '' check (char_length(line_xero_employee_id) <= 80),
  line_membership_id text not null default '' check (char_length(line_membership_id) <= 80),
  updated_at timestamptz not null default now(), updated_by uuid,
  constraint employee_payroll_fund_bank check ((fund_bsb_enc is null) = (fund_account_enc is null)));
comment on table hr.employee_payroll is 'How somebody is paid: through Xero payroll or not, their super fund in Xero, and which super line there Skyline made. Read and written only by the hr_ functions.';

create table hr.employee_pay_extras (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  kind text not null check (kind in ('allowance', 'deduction', 'reimbursement')),
  xero_item_id text not null check (char_length(xero_item_id) between 1 and 80),
  item_name text not null default '' check (char_length(item_name) <= 200),
  amount numeric(10,2) not null check (amount > 0),
  -- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): Xero's own limit for the description; no configurable value.
  description text not null default '' check (char_length(description) <= 50),
  -- the line Skyline added in Xero, and for which Xero employee; '' = not added by Skyline
  line_xero_employee_id text not null default '' check (char_length(line_xero_employee_id) <= 80),
  -- taken off here and still in Xero: goes when Xero has taken it off too
  removed boolean not null default false,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (profile_id, kind, xero_item_id));
comment on table hr.employee_pay_extras is 'Regular allowances, deductions and reimbursements, from Xero''s own pay items. Only lines with line_xero_employee_id were added by Skyline and may be changed by it.';

alter table hr.employee_payroll enable row level security;
alter table hr.employee_pay_extras enable row level security;
revoke all on hr.employee_payroll, hr.employee_pay_extras from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.employee_payroll');
select public.admin_view_attach('hr.employee_pay_extras');

-- ---------------------------------------------------------------- who is paid through payroll
create function hr.payroll_people() returns setof uuid language sql stable security definer set search_path = hr, pg_temp as $$
  select p.id from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id
   where p.status = 'active' and e.employment_type is distinct from 'contract' $$;
-- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): "Paid through Xero payroll" is on unless an Admin switches it off; the rules are in fixedRules.ts; no configurable value.
create or replace function hr.xero_people() returns setof uuid language sql stable security definer set search_path = hr, pg_temp as $$
  select i.id from hr.payroll_people() i(id) where not exists (select 1 from hr.employee_payroll q where q.profile_id = i.id and not q.in_xero) $$;

-- ---------------------------------------------------------------- super and extras: here, in Xero, and compared
-- the fund in Xero that Skyline's answer means: the one chosen, else the one with the same USI, else the only one with the same ABN
create function hr.xero_fund_find(p_funds jsonb, p_id text, p_usi text, p_abn text, p_smsf boolean) returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce((select f from jsonb_array_elements(p_funds) f where p_id <> '' and f->>'id' = p_id limit 1),
    (select f from jsonb_array_elements(p_funds) f where not p_smsf and p_usi <> '' and upper(f->>'usi') = upper(p_usi) limit 1),
    (select min(f::text)::jsonb from jsonb_array_elements(p_funds) f where p_abn <> '' and f->>'abn' = p_abn and (p_smsf = (f->>'type' = 'SMSF')) and (p_smsf or p_usi = '') having count(*) = 1)) $$;

create function hr.xero_super_here(p_profile uuid) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  with t as (select p.super_choice choice, btrim(p.super_member_number) member, p.super_fund_name name, p.super_fund_abn abn, p.super_usi usi, q.*, l.default_super_fund_id std,
      case p.super_choice when 'default' then hr.xero_fund_find(l.super_funds, l.default_super_fund_id, '', '', false) when 'own' then hr.xero_fund_find(l.super_funds, coalesce(q.xero_super_fund_id, ''), p.super_usi, p.super_fund_abn, false)
        when 'smsf' then hr.xero_fund_find(l.super_funds, coalesce(q.xero_super_fund_id, ''), '', p.super_fund_abn, true) end fund
      from hr.staff_profiles p left join hr.employee_payroll q on q.profile_id = p.id left join hr.xero_link l on l.id where p.id = p_profile),
  s as (select t.*, case when choice = 'default' then coalesce(btrim(fund->>'name'), '') when choice = 'own' then coalesce(nullif(btrim(name), ''), btrim(fund->>'name'), '') when choice = 'smsf' then btrim(name) else '' end fund_name,
      -- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): what each kind of fund needs; the rules are in fixedRules.ts; no configurable value.
      case choice when '' then array['fund'] when 'default' then case when fund is null then array['fund'] else '{}'::text[] end
        when 'own' then case when fund is null and (usi = '' or name = '') then array['fund'] else '{}'::text[] end
        else array_remove(array[case when btrim(name) = '' then 'fundName' end, case when abn = '' then 'fundAbn' end, case when fund_bsb_enc is null then 'fundBsb' end, case when fund_account_enc is null then 'fundAccount' end,
          case when coalesce(fund_account_name, '') = '' then 'fundAccountName' end, case when coalesce(fund_service_address, '') = '' then 'fundServiceAddress' end], null) end || case when member = '' then array['member'] else '{}'::text[] end missing from t)
  select jsonb_build_object('choice', choice, 'fundId', coalesce(fund->>'id', ''), 'fundName', fund_name, 'fundAbn', case when choice = 'smsf' then abn else coalesce(nullif(fund->>'abn', ''), abn, '') end, 'usi', case when choice = 'smsf' then '' else coalesce(nullif(fund->>'usi', ''), usi, '') end,
      'member', member, 'accountName', coalesce(fund_account_name, ''), 'serviceAddress', coalesce(fund_service_address, ''), 'bsb', case when fund_bsb_enc is not null then left(hr.bank_decrypt(fund_bsb_enc), 2) || '••••' else '' end,
      'last3', case when fund_account_enc is not null then right(hr.bank_decrypt(fund_account_enc), 3) else '' end, 'missing', to_jsonb(missing), 'text', case when cardinality(missing) = 0 then fund_name || ', member ' || member else '' end,
      'lineId', case when coalesce(line_xero_employee_id, '') <> '' and line_xero_employee_id = hr.xero_id(p_profile) then line_membership_id else '' end) from s $$;

create function hr.xero_extras_here(p_profile uuid) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.xero_item_id, 'name', coalesce(nullif(o.name, ''), x.item_name), 'amount', x.amount::text, 'description', x.description, 'removed', x.removed,
      'mine', x.line_xero_employee_id <> '' and x.line_xero_employee_id = hr.xero_id(p_profile), 'gone', o.name is null) order by x.kind, x.item_name, x.id), '[]'::jsonb)
    from hr.employee_pay_extras x left join hr.xero_link l on l.id
      left join lateral (select btrim(i->>'name') name from jsonb_array_elements(case x.kind when 'allowance' then l.rates when 'deduction' then l.deduction_types else l.reimbursement_types end) i where i->>'id' = x.xero_item_id limit 1) o on true
   where x.profile_id = p_profile $$;

create function hr.xero_extra_text(p_name text, p_kind text, p_amount text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select btrim(p_name) || ' ' || case when p_kind = 'deduction' then '-' else '' end || '$' || to_char(p_amount::numeric, 'FM999,999,990.00') $$;

create function hr.xero_super_extras_clean(d jsonb) returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when d ? 'calendarId' then jsonb_build_object('calendarId', left(coalesce(d->>'calendarId', ''), 80)) else '{}'::jsonb end
    || case when jsonb_typeof(d->'super') = 'object' then jsonb_build_object('super', jsonb_build_object(
        'memberships', coalesce((select jsonb_agg(jsonb_build_object('id', left(m->>'id', 80), 'fundId', left(m->>'fundId', 80), 'fundName', left(coalesce(m->>'fundName', ''), 200), 'number', left(btrim(coalesce(m->>'number', '')), 60)))
           from (select m from jsonb_array_elements(case when jsonb_typeof(d->'super'->'memberships') = 'array' then d->'super'->'memberships' else '[]'::jsonb end) m limit 20) q), '[]'::jsonb),
        'lines', case when d->'super'->>'lines' ~ '^\d{1,2}$' then (d->'super'->>'lines')::int else 0 end, 'lineId', left(coalesce(d->'super'->>'lineId', ''), 80))) else '{}'::jsonb end
    || case when jsonb_typeof(d->'extras') = 'array' then jsonb_build_object('extras', coalesce((select jsonb_agg(jsonb_build_object('kind', x->>'kind', 'id', left(x->>'id', 80), 'amount', case when x->>'amount' ~ '^\d{1,10}(\.\d{1,6})?$' then round((x->>'amount')::numeric, 2)::text else '' end,
          'count', case when x->>'count' ~ '^\d{1,2}$' then (x->>'count')::int else 1 end)) from jsonb_array_elements(d->'extras') x where x->>'kind' in ('allowance', 'deduction', 'reimbursement') and coalesce(x->>'id', '') <> ''), '[]'::jsonb),
        'otherExtras', case when d->>'otherExtras' ~ '^\d{1,3}$' then (d->>'otherExtras')::int else 0 end) else '{}'::jsonb end $$;

-- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): which super and extra lines Skyline may change in Xero, and what is left to payroll; the rules are in fixedRules.ts; no configurable value.
create function hr.xero_super_extras_compare(h jsonb, x jsonb) returns table(n integer, j jsonb) language sql immutable set search_path = hr, pg_catalog, pg_temp as $$
  with t as (select h->'super' a, x->'super' b, coalesce(h->'super'->>'text', '') here, coalesce(h->'super'->>'lineId', '') mine,
      (select m from jsonb_array_elements(x->'super'->'memberships') m where m->>'id' = x->'super'->>'lineId' limit 1) lined,
      jsonb_array_length(coalesce(x->'super'->'memberships', '[]'::jsonb)) count, coalesce((x->'super'->>'lines')::int, 0) lines, x->'super'->'memberships'->0 first),
  s as (select t.*, case when b is null or lines > 1 then '' when lines = 1 then coalesce(nullif(lined->>'fundName', ''), 'A super fund') || ', member ' || coalesce(lined->>'number', '')
        when count = 1 then coalesce(nullif(first->>'fundName', ''), 'A super fund') || ', member ' || coalesce(first->>'number', '') || ', no super guarantee line' when count > 1 then count || ' super funds, no super guarantee line' else '' end there from t),
  r as (select s.*, case when b is null then 'unread' when lines > 1 then 'payroll' when here = '' and there = '' then 'same' when here = '' then 'missing_here' when there = '' then 'missing_there'
        when lines = 1 and a->>'fundId' <> '' and lined->>'fundId' = a->>'fundId' and lower(btrim(lined->>'number')) = lower(a->>'member') then 'same' when lines = 1 and (mine = '' or mine <> lined->>'id') then 'payroll' else 'different' end state from s),
  e as (select i, l, coalesce((i->>'removed')::boolean, false) removed, coalesce((i->>'mine')::boolean, false) mine, coalesce((i->>'gone')::boolean, false) gone, coalesce((l->>'count')::int, 0) c,
        coalesce(l->>'amount' <> '' and (l->>'amount')::numeric = (i->>'amount')::numeric, false) same
      from jsonb_array_elements(coalesce(h->'extras', '[]'::jsonb)) i left join lateral (select l from jsonb_array_elements(coalesce(x->'extras', '[]'::jsonb)) l where l->>'kind' = i->>'kind' and l->>'id' = i->>'id' limit 1) q on true),
  g as (select x->'extras' is null unread, count(*) filter (where (removed and mine and c = 1) or (not removed and not gone and (c = 0 or (c = 1 and not same and mine)))) todo,
      string_agg(i->>'name', ' and ' order by i->>'name') filter (where not removed and (c > 1 or (c = 1 and not same and not mine))) own, string_agg(i->>'name', ' and ' order by i->>'name') filter (where not removed and gone) lost,
      coalesce(string_agg(hr.xero_extra_text(i->>'name', i->>'kind', i->>'amount'), ', ' order by i->>'kind', i->>'name', i->>'id') filter (where not removed), '') here,
      coalesce(string_agg(case when c > 1 then (i->>'name') || ' (' || c || ' lines)' when l->>'amount' = '' then i->>'name' else hr.xero_extra_text(i->>'name', i->>'kind', l->>'amount') end, ', ' order by i->>'kind', i->>'name', i->>'id') filter (where c > 0 and (not removed or mine)), '') there from e)
  select 19, jsonb_build_object('field', 'calendar', 'label', 'Payroll calendar', 'here', case when x->>'calendarId' = '' then coalesce(h->>'calendarName', '') else '' end, 'there', '', 'fill', false, 'send', true, 'note', '',
      'state', case when x->>'calendarId' = '' and coalesce(h->>'calendarName', '') <> '' then 'missing_there' else 'same' end)
  union all select 17, jsonb_build_object('field', 'super', 'label', 'Super', 'here', here, 'there', case when lines > 1 then 'More than one super guarantee line' else there end, 'state', state, 'fill', false, 'send', state in ('missing_there', 'different'),
      'note', case when state = 'payroll' and lines > 1 then 'Xero has more than one super guarantee line for them, so payroll changes their super in Xero' when state = 'payroll' then 'Payroll made their super guarantee line in Xero, so payroll changes the fund there' else '' end) from r
  union all select 18, jsonb_build_object('field', 'extras', 'label', 'Regular extras', 'here', here, 'there', there, 'fill', false, 'send', not unread and todo > 0,
      'state', case when unread then 'unread' when todo > 0 then case when there = '' then 'missing_there' else 'different' end when own is not null or lost is not null then 'payroll' else 'same' end,
      'note', concat_ws('. ', case when not unread and own is not null then 'Payroll already has ' || own || ' in Xero, so it is changed there' end, case when lost is not null then lost || ' is no longer a pay item in Xero. Choose another one' end)) from g $$;

-- the matched person's extras only, and the fund names, are added to what the function read
create function hr.xero_details_named(p_profile uuid, v jsonb) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select v || case when v ? 'super' then jsonb_build_object('super', v->'super' || jsonb_build_object('memberships', coalesce((select jsonb_agg(m || jsonb_build_object('fundName', coalesce((select btrim(f->>'name') from jsonb_array_elements(l.super_funds) f where f->>'id' = m->>'fundId' limit 1), nullif(m->>'fundName', ''), '')))
        from jsonb_array_elements(v->'super'->'memberships') m), '[]'::jsonb))) else '{}'::jsonb end
    || case when v ? 'extras' then (select jsonb_build_object('extras', coalesce(jsonb_agg(x) filter (where k.id is not null), '[]'::jsonb), 'otherExtras', coalesce((v->>'otherExtras')::int, 0) + count(*) filter (where x is not null and k.id is null))
        from (select 1) one left join jsonb_array_elements(v->'extras') x on true left join hr.employee_pay_extras k on k.profile_id = p_profile and k.kind = x->>'kind' and k.xero_item_id = x->>'id') else '{}'::jsonb end
    from hr.xero_link l where l.id $$;

select pg_temp.patch('hr.xero_details_clean(jsonb)', '|| hr.xero_bank_tax_clean(d)', '|| hr.xero_bank_tax_clean(d) || hr.xero_super_extras_clean(d)');
select pg_temp.patch('hr.xero_details_keep(uuid, jsonb)', 'declare v jsonb := hr.xero_details_clean(d);', 'declare v jsonb := coalesce(hr.xero_details_named(p_profile, hr.xero_details_clean(d)), hr.xero_details_clean(d));');
select pg_temp.patch('hr.xero_compare(jsonb, jsonb)', 'union all select b.n, b.j from hr.xero_bank_tax_compare(h, x) b)', 'union all select b.n, b.j from hr.xero_bank_tax_compare(h, x) b union all select c.n, c.j from hr.xero_super_extras_compare(h, x) c)');
select pg_temp.patch('hr.xero_here(uuid)', '''bank'', hr.xero_bank_here(p.id),', '''super'', hr.xero_super_here(p.id), ''extras'', hr.xero_extras_here(p.id), ''calendarId'', coalesce(l.payroll_calendar_id, ''''),
    ''calendarName'', coalesce((select btrim(c->>''name'') from jsonb_array_elements(l.calendars) c where c->>''id'' = l.payroll_calendar_id and l.payroll_calendar_id <> '''' limit 1), ''''), ''bank'', hr.xero_bank_here(p.id),');

-- ---------------------------------------------------------------- ready to be paid
-- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): what blocks sending somebody's hours and what is only a warning; the rules are in fixedRules.ts; no configurable value.
create function hr.payroll_ready_of(h jsonb, x hr.xero_employees, p_compare jsonb) returns jsonb language sql stable set search_path = hr, pg_catalog, pg_temp as $$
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
    union all select 39, 'tfn', case when c.here <> '' then 'Tax file number (not in Xero yet)' else 'Tax file number, or why there is none' end, c.there = '' and h->'tax'->>'tfnGivenAt' = '' from c where c.f = 'tfn' and x.details ? 'bank'
    union all select 40, 'ordinaryRate', 'Ordinary pay item in Xero', x.details->>'ordinaryRateId' = ''),
  w(n, field, label, miss) as (
    select 1, 'super', case when h->'super'->>'text' = '' then 'Super is missing. The law requires it' else 'Super is not in Xero yet' end, case when x.xero_employee_id is null then h->'super'->>'text' = '' else coalesce(x.details ? 'super', false) and coalesce((x.details->'super'->>'lines')::int, 0) = 0 end
    union all select 2, 'changes', 'Not in Xero yet: ' || (select string_agg(r->>'label', ', ') from jsonb_array_elements(coalesce(p_compare, '[]'::jsonb)) r where r->>'state' = 'different' and (r->>'send')::boolean and r->>'field' in ('pay', 'bank', 'tax', 'super', 'extras')),
      exists (select 1 from jsonb_array_elements(coalesce(p_compare, '[]'::jsonb)) r where r->>'state' = 'different' and (r->>'send')::boolean and r->>'field' in ('pay', 'bank', 'tax', 'super', 'extras')))
  select jsonb_build_object('ready', not exists (select 1 from m where miss), 'missing', coalesce((select jsonb_agg(jsonb_build_object('field', field, 'label', label) order by n) from m where miss), '[]'::jsonb),
    'warnings', coalesce((select jsonb_agg(jsonb_build_object('field', field, 'label', label) order by n) from w where miss), '[]'::jsonb)) $$;

select pg_temp.patch('hr.xero_person_json(uuid)', '''fill'', (select count(*)', '''ready'', hr.payroll_ready_of(h, x, v_compare), ''fill'', (select count(*)');
-- hours of somebody who cannot be paid yet are not sent
select pg_temp.patch('hr.xero_hours_json(uuid)', '    if v_state in (''ready'', ''failed'') then v_ready := v_ready + 1;', '    if v_state in (''ready'', ''failed'') and x.details ? ''bank'' then
      select string_agg(q->>''label'', '', '') into v_theirs from jsonb_array_elements(hr.xero_person_json(r.id)->''ready''->''missing'') q;
      if v_theirs is not null then v_state := ''blocked''; v_reason := ''Not ready to be paid: '' || v_theirs; end if;
    end if;
    if v_state in (''ready'', ''failed'') then v_ready := v_ready + 1;');
select pg_temp.patch('hr.xero_hours_json(uuid)', 'when x.details is null or not x.details ? ''ordinaryRateId'' then ''unread'' when x.details->>''ordinaryRateId'' = '''' then ''blank'' end)', 'when x.details is null or not x.details ? ''ordinaryRateId'' then ''unread'' when x.details->>''ordinaryRateId'' = '''' or v_reason like ''Not ready to be paid: %'' then ''blank'' when not x.details ? ''bank'' then ''unread'' end)');
select pg_temp.patch('hr.xero_hours_json(uuid)', 'Press Update in Xero on their row above', 'Open their payroll form and press Save');

-- ---------------------------------------------------------------- the lists read from Xero
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', 'leave_types = ''[]''::jsonb, is_demo = null, can_add = null where id;', 'leave_types = ''[]''::jsonb, super_funds = ''[]''::jsonb, deduction_types = ''[]''::jsonb, reimbursement_types = ''[]''::jsonb, default_super_fund_id = '''', access = null, is_demo = null, can_add = null where id;
    -- Xero''s own ids mean nothing in another organisation; the fund is found again by its USI or ABN
    update hr.employee_payroll set xero_super_fund_id = '''', line_xero_employee_id = '''', line_membership_id = '''' where xero_super_fund_id <> '''' or line_xero_employee_id <> '''';
    delete from hr.employee_pay_extras where true;');
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', '    is_demo = case when p ? ''isDemo''', '    super_funds = case when jsonb_typeof(p->''superFunds'') = ''array'' then p->''superFunds'' else super_funds end, deduction_types = case when jsonb_typeof(p->''deductionTypes'') = ''array'' then p->''deductionTypes'' else deduction_types end,
    reimbursement_types = case when jsonb_typeof(p->''reimbursementTypes'') = ''array'' then p->''reimbursementTypes'' else reimbursement_types end, access = case when jsonb_typeof(p->''access'') = ''array'' then array(select left(a, 80) from jsonb_array_elements_text(p->''access'') a limit 40) else access end,
    is_demo = case when p ? ''isDemo''');
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', 'where e->>''id'' = x.payroll_calendar_id) then x.payroll_calendar_id else '''' end where x.id;', 'where e->>''id'' = x.payroll_calendar_id) then x.payroll_calendar_id else '''' end,
    default_super_fund_id = case when exists (select 1 from jsonb_array_elements(x.super_funds) e where e->>''id'' = x.default_super_fund_id) then x.default_super_fund_id else '''' end where x.id;');
select pg_temp.patch('public.hr_xero_settings_save(jsonb)', '  update hr.xero_link set earnings_rate_id = v_rate,', '  if p_settings ? ''defaultSuperFundId'' then
    if btrim(coalesce(p_settings->>''defaultSuperFundId'', '''')) <> '''' and not exists (select 1 from jsonb_array_elements(l.super_funds) f where f->>''id'' = btrim(p_settings->>''defaultSuperFundId'')) then raise exception ''Pick a super fund from the list read from Xero.'' using errcode = ''23514''; end if;
    update hr.xero_link set default_super_fund_id = btrim(coalesce(p_settings->>''defaultSuperFundId'', '''')) where id;
  end if;
  update hr.xero_link set earnings_rate_id = v_rate,');
select pg_temp.patch('public.hr_xero_state()', '''organisations'', l.organisations,', '''organisations'', l.organisations, ''superFunds'', l.super_funds, ''defaultSuperFundId'', nullif(l.default_super_fund_id, ''''), ''access'', to_jsonb(l.access),
    ''notInXero'', coalesce((select jsonb_agg(jsonb_build_object(''profileId'', p.id, ''name'', hr.staff_name(p)) order by p.first_name, p.last_name) from hr.payroll_people() i(id) join hr.staff_profiles p on p.id = i.id where p.id not in (select hr.xero_people())), ''[]''::jsonb),');
select pg_temp.patch('hr.xero_staff_json(uuid)', '''hasOrdinaryItem'', l.earnings_rate_id <> '''',', '''hasOrdinaryItem'', l.earnings_rate_id <> '''', ''access'', to_jsonb(l.access),');

-- what the Xero function needs for super and extras; full account numbers only here, for that function
create function public.hr_xero_super_context(p_profile uuid) returns jsonb language sql stable security definer set search_path = public, hr, pg_temp as $$
  select hr.xero_super_here(p.id) || jsonb_build_object('chosenId', case p.super_choice when 'default' then l.default_super_fund_id else coalesce(q.xero_super_fund_id, '') end,
      'fundBsb', case when q.fund_bsb_enc is not null then hr.bank_decrypt(q.fund_bsb_enc) else '' end, 'fundAccount', case when q.fund_account_enc is not null then hr.bank_decrypt(q.fund_account_enc) else '' end, 'extras', hr.xero_extras_here(p.id))
    from hr.staff_profiles p left join hr.employee_payroll q on q.profile_id = p.id left join hr.xero_link l on l.id where p.id = p_profile $$;

-- what the Xero function did: the fund it found or added, the super line and the extras it made
create function public.hr_xero_lines_store(p_profile uuid, p jsonb) returns void language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare v_id text := hr.xero_id(p_profile); f jsonb := p->'fund';
begin
  if v_id = '' then return; end if;
  insert into hr.employee_payroll(profile_id) values (p_profile) on conflict (profile_id) do nothing;
  if jsonb_typeof(f) = 'object' and coalesce(f->>'id', '') <> '' then
    update hr.xero_link set super_funds = super_funds || jsonb_build_array(f) where id and not exists (select 1 from jsonb_array_elements(super_funds) o where o->>'id' = f->>'id');
    update hr.employee_payroll set xero_super_fund_id = left(f->>'id', 80), updated_at = now() where profile_id = p_profile and (select super_choice from hr.staff_profiles where id = p_profile) in ('own', 'smsf');
  end if;
  if coalesce(p->>'membershipId', '') <> '' then update hr.employee_payroll set line_xero_employee_id = v_id, line_membership_id = left(p->>'membershipId', 80), updated_at = now() where profile_id = p_profile; end if;
  if jsonb_typeof(p->'made') = 'array' then
    update hr.employee_pay_extras x set line_xero_employee_id = v_id from jsonb_array_elements(p->'made') m where x.profile_id = p_profile and x.kind = m->>'kind' and x.xero_item_id = m->>'id' and not x.removed;
  end if;
  if jsonb_typeof(p->'gone') = 'array' then
    delete from hr.employee_pay_extras x using jsonb_array_elements(p->'gone') m where x.profile_id = p_profile and x.kind = m->>'kind' and x.xero_item_id = m->>'id' and x.removed;
  end if;
end $$;

-- ---------------------------------------------------------------- the form
create function hr.payroll_json(p_profile uuid) returns jsonb language sql stable security definer set search_path = hr, public, pg_temp as $$
  select jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p), 'email', p.email, 'active', p.status = 'active', 'contractor', e.employment_type is not distinct from 'contract', 'inXero', coalesce(q.in_xero, true),
    'here', hr.xero_here(p.id), 'pay', hr.employee_pay_json(p.id), 'bankName', coalesce((select b.bank_name from hr.employee_bank b where b.profile_id = p.id), ''),
    'schedules', coalesce((select jsonb_agg(hr.schedule_json(s) order by s.name) from hr.pay_schedules s where s.is_active), '[]'::jsonb), 'xero', hr.xero_staff_json(p.id), 'inXeroNow', (select x.details from hr.xero_employees x where x.xero_employee_id = hr.xero_id(p.id)),
    'choices', (select jsonb_build_object('funds', l.super_funds, 'defaultFundId', l.default_super_fund_id,
        -- only fixed amounts: an allowance paid by the hour or by the unit depends on the hours, and is entered by payroll
        'allowances', coalesce((select jsonb_agg(jsonb_build_object('id', r->>'id', 'name', r->>'name') order by r->>'name') from jsonb_array_elements(l.rates) r where r->>'type' = 'ALLOWANCE' and r->>'rateType' = 'FIXEDAMOUNT'), '[]'::jsonb),
        'deductions', l.deduction_types, 'reimbursements', l.reimbursement_types) from hr.xero_link l where l.id))
    from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id left join hr.employee_payroll q on q.profile_id = p.id where p.id = p_profile $$;

create function public.hr_admin_payroll(p_profile uuid) returns jsonb language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
begin
  perform hr.require_admin();
  if not exists (select 1 from hr.staff_profiles where id = p_profile) then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  return hr.payroll_json(p_profile);
end $$;

-- contact, address and pay: the errors by field, and what is written. A key that is left out is not touched.
create function hr.payroll_apply_person(p_profile uuid, p jsonb) returns jsonb language plpgsql security definer set search_path = hr, public, pg_temp as $$
declare s hr.staff_profiles; g hr.employment; w hr.employee_pay; e jsonb := '{}'::jsonb; v_done text[] := '{}'; v_phone text; v_dob date; a jsonb := p->'address'; v text; r jsonb; v_basis text; v_days smallint[]; v_schedule uuid; v_cap numeric := public.rule_num('hrms.staff_weekly_hours_cap', 80); v_pay boolean := false; v_title text;
begin
  select * into s from hr.staff_profiles where id = p_profile for update;
  insert into hr.employment(profile_id) values (p_profile) on conflict (profile_id) do nothing;
  select * into g from hr.employment where profile_id = p_profile for update;
  select * into w from hr.employee_pay where profile_id = p_profile;
  -- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): the checks of the payroll form; age, pay limits, weekly hours and start dates are the existing settings; the rules are in fixedRules.ts.
  if p ? 'phone' then
    v := btrim(coalesce(p->>'phone', '')); v_phone := hr.xero_phone(v);
    if v = '' then if s.phone_e164 is not null then e := e || jsonb_build_object('phone', 'Enter their phone number.'); end if;
    elsif v_phone is null or hr.v_phone_problem(v_phone, 'x') <> '' then e := e || jsonb_build_object('phone', 'Enter a 10-digit Australian number starting with 0, e.g. 0412 345 678.');
    elsif exists (select 1 from hr.staff_profiles o where o.id <> p_profile and o.phone_e164 = v_phone) then e := e || jsonb_build_object('phone', 'Another staff record already uses this number.');
    elsif v_phone is distinct from s.phone_e164 then update hr.staff_profiles set phone_e164 = v_phone where id = p_profile; v_done := v_done || 'Phone'::text; end if;
  end if;
  if p ? 'dateOfBirth' then
    v := btrim(coalesce(p->>'dateOfBirth', '')); select o_date into v_dob from hr.v_dob_parse(v, hr.local_date(now()));
    if v = '' then if s.date_of_birth is not null then e := e || jsonb_build_object('dateOfBirth', 'Enter their date of birth.'); end if;
    elsif v_dob is null then e := e || jsonb_build_object('dateOfBirth', 'Enter a real date of birth. They must be between ' || public.rule_int('hrms.staff_minimum_age', 14) || ' and 100 years old.');
    elsif v_dob is distinct from s.date_of_birth then update hr.staff_profiles set date_of_birth = v_dob where id = p_profile; v_done := v_done || 'Date of birth'::text; end if;
  end if;
  if jsonb_typeof(a) = 'object' and (btrim(concat(a->>'line1', a->>'line2', a->>'suburb', a->>'state', a->>'postcode')) <> '' or s.address_street <> '') then
    if btrim(coalesce(a->>'line1', '')) = '' or char_length(a->>'line1') > 200 then e := e || jsonb_build_object('line1', 'Enter the street address.'); end if;
    if char_length(coalesce(a->>'line2', '')) > 200 then e := e || jsonb_build_object('line2', 'Address line 2 must be 200 characters or fewer.'); end if;
    if btrim(coalesce(a->>'suburb', '')) = '' or char_length(a->>'suburb') > 100 then e := e || jsonb_build_object('suburb', 'Enter the suburb.'); end if;
    if hr.xero_state(a->>'state') is null then e := e || jsonb_build_object('state', 'Choose the state or territory.'); end if;
    if btrim(coalesce(a->>'postcode', '')) !~ '^\d{4}$' then e := e || jsonb_build_object('postcode', 'Enter the 4-digit postcode.'); end if;
    if not e ?| array['line1', 'line2', 'suburb', 'state', 'postcode'] and (s.address_street, s.address_line2, s.address_suburb, coalesce(hr.xero_state(s.address_state), s.address_state), s.address_postcode) is distinct from (btrim(a->>'line1'), btrim(coalesce(a->>'line2', '')), btrim(a->>'suburb'), hr.xero_state(a->>'state'), btrim(a->>'postcode')) then
      update hr.staff_profiles set address_street = btrim(a->>'line1'), address_line2 = btrim(coalesce(a->>'line2', '')), address_suburb = btrim(a->>'suburb'), address_state = hr.xero_state(a->>'state'), address_postcode = btrim(a->>'postcode'), address_country = 'Australia' where id = p_profile;
      v_done := v_done || 'Address'::text;
    end if;
  end if;
  if p ? 'jobTitle' then
    v_title := btrim(coalesce(p->>'jobTitle', ''));
    if char_length(v_title) > 150 or (v_title = '' and btrim(coalesce(g.job_title, '')) <> '') then e := e || jsonb_build_object('jobTitle', 'Enter the job title, at most 150 characters.');
    elsif v_title <> btrim(coalesce(g.job_title, '')) then update hr.employment set job_title = v_title where profile_id = p_profile; v_done := v_done || 'Job title'::text; end if;
  end if;
  if p ? 'startDate' and coalesce(p->>'startDate', '') is distinct from coalesce(g.joining_date::text, '') and s.status = 'active' then
    begin
      if g.joining_date is null and (p->>'startDate') ~ '^\d{4}-\d{2}-\d{2}$' then
        if (p->>'startDate')::date < date '1950-01-01' or (p->>'startDate')::date <= coalesce(v_dob, s.date_of_birth) then raise exception 'Enter a real start date.' using errcode = '22023'; end if;
        if (p->>'startDate')::date > current_date + hr.staff_pay_start_days('futureDays') then raise exception 'The start date can be at most % days ahead.', hr.staff_pay_start_days('futureDays') using errcode = '22023'; end if;
        update hr.employment set joining_date = (p->>'startDate')::date where profile_id = p_profile; v_done := v_done || 'Start date'::text;
      elsif coalesce(p->>'startDate', '') = '' and g.joining_date is null then null;
      else
        r := public.hr_admin_start_date_save(p_profile, nullif(p->>'startDate', '')::date, coalesce(p->>'startReason', ''), coalesce((p->>'startConfirm')::boolean, false));
        if r ? 'warning' then e := e || jsonb_build_object('startWarning', r->>'warning'); end if;
      end if;
    exception when invalid_parameter_value then e := e || case when sqlerrm like 'Write a reason%' then jsonb_build_object('startReason', sqlerrm) else jsonb_build_object('startDate', sqlerrm) end;
      when invalid_datetime_format or datetime_field_overflow then e := e || jsonb_build_object('startDate', 'Enter a real start date.');
    end;
  end if;
  -- pay
  v_schedule := w.pay_schedule_id; v_basis := w.pay_basis; v_days := w.usual_work_days;
  if p ? 'payScheduleId' and coalesce(p->>'payScheduleId', '') is distinct from coalesce(w.pay_schedule_id::text, '') then
    select q.id into v_schedule from hr.pay_schedules q where q.id::text = p->>'payScheduleId' and q.is_active;
    if v_schedule is null then e := e || jsonb_build_object('payScheduleId', 'Choose the pay schedule.'); else v_pay := true; v_done := v_done || 'Pay schedule'::text; end if;
  end if;
  if p ? 'payBasis' and coalesce(p->>'payBasis', '') is distinct from coalesce(w.pay_basis, '') then
    v_basis := p->>'payBasis'; if v_basis is null or v_basis not in ('hourly', 'salary') then e := e || jsonb_build_object('payBasis', 'Choose hourly or salary.'); v_basis := w.pay_basis; else v_pay := true; end if;
  end if;
  if p ? 'rate' then
    v := btrim(coalesce(p->>'rate', ''));
    if v = '' then if coalesce(w.rate, 0) > 0 then e := e || jsonb_build_object('rate', 'Enter the pay rate.'); end if;
    elsif v !~ '^\d{1,9}(\.\d{1,2})?$' or v::numeric <= 0 then e := e || jsonb_build_object('rate', case when v_basis = 'salary' then 'Enter the annual salary, for example 85000.' else 'Enter the hourly rate, for example 38.50.' end);
    elsif v::numeric is distinct from w.rate or v_basis is distinct from w.pay_basis then
      if v_basis is null then e := e || jsonb_build_object('payBasis', 'Choose hourly or salary.');
      elsif v_basis = 'hourly' and v::numeric > hr.staff_pay_bound('maximumHourly') then e := e || jsonb_build_object('rate', 'That hourly rate looks too high. Check hourly or salary.');
      elsif v_basis = 'salary' and v::numeric < hr.staff_pay_bound('minimumAnnual') then e := e || jsonb_build_object('rate', 'That annual salary looks too low. Check hourly or salary.');
      else w.rate := v::numeric; v_pay := true; v_done := v_done || 'Pay'::text; end if;
    end if;
  elsif v_basis is distinct from w.pay_basis and coalesce(w.rate, 0) > 0 then e := e || jsonb_build_object('rate', 'Enter the pay rate again: hourly and salary are different amounts.'); end if;
  if p ? 'hoursWeek' then
    v := btrim(coalesce(p->>'hoursWeek', ''));
    if v = '' then if w.ordinary_hours_week is not null then e := e || jsonb_build_object('hoursWeek', 'Enter the weekly hours.'); end if;
    elsif v !~ '^\d{1,2}(\.\d{1,2})?$' or v::numeric <= 0 or v::numeric > v_cap then e := e || jsonb_build_object('hoursWeek', 'Enter the weekly hours, more than 0 and at most ' || trim_scale(v_cap) || '.');
    elsif v::numeric is distinct from w.ordinary_hours_week then w.ordinary_hours_week := v::numeric; v_pay := true; v_done := v_done || 'Weekly hours'::text; end if;
  end if;
  if jsonb_typeof(p->'usualWorkDays') = 'array' then
    select array_agg(distinct x::smallint order by x::smallint) into v_days from jsonb_array_elements_text(p->'usualWorkDays') x where x ~ '^[1-7]$';
    if v_days is distinct from w.usual_work_days then v_pay := true; v_done := v_done || 'Usual work days'::text; end if;
  end if;
  if p ? 'award' and left(btrim(coalesce(p->>'award', '')), 150) <> coalesce(w.award, '') then w.award := left(btrim(coalesce(p->>'award', '')), 150); v_pay := true; v_done := v_done || 'Award'::text; end if;
  if v_pay then
    insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week, usual_work_days, award, updated_by) values (p_profile, v_schedule, v_basis, w.rate, w.ordinary_hours_week, v_days, coalesce(w.award, ''), auth.uid())
      on conflict (profile_id) do update set pay_schedule_id = excluded.pay_schedule_id, pay_basis = excluded.pay_basis, rate = excluded.rate, ordinary_hours_week = excluded.ordinary_hours_week, usual_work_days = excluded.usual_work_days, award = excluded.award, updated_by = excluded.updated_by;
  end if;
  return jsonb_build_object('errors', e, 'done', to_jsonb(v_done));
end $$;

-- super and extras
create function hr.payroll_apply_super(p_profile uuid, p jsonb) returns jsonb language plpgsql security definer set search_path = hr, public, pg_temp as $$
declare u jsonb := p->'super'; e jsonb := '{}'::jsonb; v_done text[] := '{}'; l hr.xero_link; s hr.staff_profiles; f jsonb; v_choice text := coalesce(p->'super'->>'choice', ''); v_before jsonb := hr.xero_super_here(p_profile); v_member text := btrim(coalesce(p->'super'->>'member', ''));
  v_name text := btrim(coalesce(p->'super'->>'fundName', '')); v_abn text := regexp_replace(coalesce(p->'super'->>'fundAbn', ''), '\s', '', 'g'); v_usi text := upper(regexp_replace(coalesce(p->'super'->>'usi', ''), '\s', '', 'g')); v_bsb text := regexp_replace(coalesce(p->'super'->>'bsb', ''), '[\s-]', '', 'g');
  v_acc text := regexp_replace(coalesce(p->'super'->>'accountNumber', ''), '[\s-]', '', 'g'); v_holder text := btrim(coalesce(p->'super'->>'accountName', '')); v_esa text := btrim(coalesce(p->'super'->>'serviceAddress', '')); v_fund text := btrim(coalesce(p->'super'->>'fundId', ''));
  x jsonb; k integer := 0; o record; v_item text; v_seen text[] := '{}'; v_amount text; v_list jsonb; v_changed boolean := false; v_keep boolean;
begin
  select * into l from hr.xero_link where id;
  select * into s from hr.staff_profiles where id = p_profile;
  -- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): the checks of the super details; what is left blank stays on the list of what is needed; the rules are in fixedRules.ts; no configurable value.
  if jsonb_typeof(u) = 'object' then
    if v_choice not in ('', 'default', 'own', 'smsf') then e := e || jsonb_build_object('superChoice', 'Choose how their super is paid.'); end if;
    if char_length(v_member) > 30 or hr.v_has_control(v_member) then e := e || jsonb_build_object('superMember', 'The member number must be 30 characters or fewer.'); end if;
    if v_choice = 'default' and l.default_super_fund_id = '' then e := e || jsonb_build_object('superChoice', 'Choose the organisation''s default fund in Payroll setup first.'); end if;
    if v_choice = 'own' then
      select value into f from jsonb_array_elements(l.super_funds) where value->>'id' = v_fund and v_fund <> '';
      if f is not null then v_name := left(btrim(f->>'name'), 100); v_abn := case when f->>'abn' ~ '^\d{11}$' then f->>'abn' else '' end; v_usi := case when upper(f->>'usi') ~ '^[A-Z0-9]{1,20}$' then upper(f->>'usi') else '' end;
      elsif v_fund <> '' then e := e || jsonb_build_object('superFund', 'That fund is no longer in Xero. Choose it again.');
      elsif v_name || v_usi <> '' and (v_usi !~ '^[A-Z0-9]{1,20}$' or v_name = '' or char_length(v_name) > 100 or (v_abn <> '' and hr.v_abn_problem(v_abn) <> '')) then e := e || jsonb_build_object('superFund', 'Pick the fund from the list, or find it by its USI or ABN.'); end if;
    elsif v_choice = 'smsf' then
      v_usi := ''; v_fund := case when v_abn = s.super_fund_abn and s.super_choice = 'smsf' then coalesce((select xero_super_fund_id from hr.employee_payroll where profile_id = p_profile), '') else '' end;
      if char_length(v_name) > 100 or hr.v_has_control(v_name) then e := e || jsonb_build_object('superFundName', 'The fund''s name must be 100 characters or fewer.'); end if;
      if v_abn <> '' and hr.v_abn_problem(v_abn) <> '' then e := e || jsonb_build_object('superFundAbn', hr.v_abn_problem(v_abn)); end if;
      if v_bsb <> '' and hr.v_bank_problem('x', v_bsb, '12345') <> '' then e := e || jsonb_build_object('superBsb', hr.v_bank_problem('x', v_bsb, '12345')); end if;
      if v_acc <> '' and hr.v_bank_problem('x', '062000', v_acc) <> '' then e := e || jsonb_build_object('superAccount', hr.v_bank_problem('x', '062000', v_acc)); end if;
      if (v_bsb = '') <> (v_acc = '') then e := e || jsonb_build_object(case when v_bsb = '' then 'superBsb' else 'superAccount' end, 'Enter the BSB and the account number together.'); end if;
      if char_length(v_holder) > 100 or hr.v_has_control(v_holder) then e := e || jsonb_build_object('superAccountName', 'The account name must be 100 characters or fewer.'); end if;
      if v_esa !~ '^[A-Za-z0-9._-]{0,40}$' then e := e || jsonb_build_object('superServiceAddress', 'An electronic service address has letters and numbers only, no spaces and no @. Their fund''s administrator gives it.'); end if;
    end if;
    if e = '{}'::jsonb then
      if v_choice in ('', 'default') then v_name := ''; v_abn := ''; v_usi := ''; v_fund := ''; end if;
      if v_choice = '' then v_member := ''; end if;
      update hr.staff_profiles set super_choice = v_choice, super_fund_name = v_name, super_fund_abn = v_abn, super_usi = v_usi, super_member_number = v_member where id = p_profile;
      insert into hr.employee_payroll(profile_id, xero_super_fund_id, fund_bsb_enc, fund_account_enc, fund_account_name, fund_service_address, updated_by)
        values (p_profile, v_fund, case when v_choice = 'smsf' and v_bsb <> '' then hr.bank_encrypt(v_bsb) end, case when v_choice = 'smsf' and v_acc <> '' then hr.bank_encrypt(v_acc) end, case when v_choice = 'smsf' then v_holder else '' end, case when v_choice = 'smsf' then v_esa else '' end, auth.uid())
        on conflict (profile_id) do update set xero_super_fund_id = excluded.xero_super_fund_id, fund_account_name = excluded.fund_account_name, fund_service_address = excluded.fund_service_address, updated_at = now(), updated_by = excluded.updated_by,
          -- a blank account keeps the one that is saved, as long as it is still a self-managed fund
          fund_bsb_enc = case when v_choice = 'smsf' then coalesce(excluded.fund_bsb_enc, hr.employee_payroll.fund_bsb_enc) end, fund_account_enc = case when v_choice = 'smsf' then coalesce(excluded.fund_account_enc, hr.employee_payroll.fund_account_enc) end;
      if hr.xero_super_here(p_profile) - 'lineId' is distinct from v_before - 'lineId' or v_acc <> '' then v_done := v_done || 'Super'::text; delete from hr.staff_section_checks where profile_id = p_profile and section = 'tax'; end if;
    end if;
  end if;
  if jsonb_typeof(p->'extras') = 'array' then
    if jsonb_array_length(p->'extras') > 20 then e := e || jsonb_build_object('extras', 'Choose up to 20 regular extras.');
    else
      for x in select value from jsonb_array_elements(p->'extras') loop
        v_list := case x->>'kind' when 'allowance' then coalesce((select jsonb_agg(r) from jsonb_array_elements(l.rates) r where r->>'type' = 'ALLOWANCE' and r->>'rateType' = 'FIXEDAMOUNT'), '[]'::jsonb) when 'deduction' then l.deduction_types when 'reimbursement' then l.reimbursement_types else '[]'::jsonb end;
        v_item := (select btrim(i->>'name') from jsonb_array_elements(v_list) i where i->>'id' = x->>'id' limit 1); v_amount := btrim(coalesce(x->>'amount', ''));
        select * into o from hr.employee_pay_extras q where q.profile_id = p_profile and q.kind = x->>'kind' and q.xero_item_id = x->>'id';
        v_keep := o.id is not null and not o.removed and o.amount::text = v_amount;
        if v_item is null and not v_keep then e := e || jsonb_build_object('extra' || k, 'Choose it from Xero''s pay items.');
        elsif (x->>'kind') || (x->>'id') = any(v_seen) then e := e || jsonb_build_object('extra' || k, 'It is on the list twice. Put the amounts together.');
        elsif v_amount !~ '^\d{1,6}(\.\d{1,2})?$' or v_amount::numeric <= 0 then e := e || jsonb_build_object('extra' || k, 'Enter the amount for each pay, more than 0.');
        elsif char_length(coalesce(x->>'description', '')) > 50 or hr.v_has_control(coalesce(x->>'description', '')) then e := e || jsonb_build_object('extra' || k, 'The description must be 50 characters or fewer.');
        else
          v_seen := v_seen || ((x->>'kind') || (x->>'id'));
          if o.id is null or o.removed or o.amount <> v_amount::numeric or o.description <> btrim(coalesce(x->>'description', '')) then v_changed := true;
            insert into hr.employee_pay_extras(profile_id, kind, xero_item_id, item_name, amount, description, updated_by) values (p_profile, x->>'kind', x->>'id', left(coalesce(v_item, ''), 200), v_amount::numeric, btrim(coalesce(x->>'description', '')), auth.uid())
              on conflict (profile_id, kind, xero_item_id) do update set item_name = coalesce(nullif(excluded.item_name, ''), hr.employee_pay_extras.item_name), amount = excluded.amount, description = excluded.description, removed = false, updated_at = now(), updated_by = excluded.updated_by;
          end if;
        end if;
        k := k + 1;
      end loop;
      if not exists (select 1 from jsonb_object_keys(e) q where q like 'extra%') then
        for o in select * from hr.employee_pay_extras q where q.profile_id = p_profile and not q.removed and not (q.kind || q.xero_item_id = any(v_seen)) loop
          v_changed := true;
          -- a line Skyline added stays on the list until Xero has taken it off
          if o.line_xero_employee_id <> '' and o.line_xero_employee_id = hr.xero_id(p_profile) then update hr.employee_pay_extras set removed = true, updated_at = now(), updated_by = auth.uid() where id = o.id; else delete from hr.employee_pay_extras where id = o.id; end if;
        end loop;
      end if;
      if v_changed then v_done := v_done || 'Regular extras'::text; end if;
    end if;
  end if;
  return jsonb_build_object('errors', e, 'done', to_jsonb(v_done));
end $$;

create function public.hr_admin_payroll_save(p_profile uuid, p jsonb, p_preview boolean default false) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare e jsonb := '{}'::jsonb; v_done text[] := '{}'; r jsonb; v_xero jsonb; v_all jsonb; m text[]; b jsonb := p->'bank'; v_tax text[]; v_contractor boolean;
begin
  perform hr.require_admin();
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Enter the details.' using errcode = '22023'; end if;
  if p ? 'taxFileNumber' or p->'tax' ? 'taxFileNumber' then raise exception 'The tax file number is never saved in Skyline.' using errcode = '22023'; end if;
  perform 1 from hr.staff_profiles where id = p_profile for update;
  if not found then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  select coalesce(e2.employment_type = 'contract', false) into v_contractor from (select 1) one left join hr.employment e2 on e2.profile_id = p_profile;
  -- a look ahead asks no reason and no second question
  if coalesce(p_preview, false) then p := p || '{"startConfirm": true, "startReason": "Only looking"}'::jsonb; end if;
  -- everything or nothing: an error, a question or a look ahead undoes all of it
  begin
    r := hr.payroll_apply_person(p_profile, p); e := e || (r->'errors'); v_done := v_done || array(select jsonb_array_elements_text(r->'done'));
    if jsonb_typeof(b) = 'object' then
      m := array['accountName', 'bsb', 'accountNumber'];
      if btrim(coalesce(b->>'bsb', '')) = '' and btrim(coalesce(b->>'accountNumber', '')) = '' and exists (select 1 from hr.employee_bank where profile_id = p_profile) then
        -- the account stays; the name on it or the statement text changes
        b := hr.xero_bank_full(p_profile) || jsonb_build_object('bankName', (select bank_name from hr.employee_bank where profile_id = p_profile)) || (b - 'bsb' - 'accountNumber');
      end if;
      r := hr.xero_ready_problems(p_profile, b, m) - array['taxResidency', 'taxThreshold', 'studyLoan', 'jobType', 'tfn'];
      if r = '{}'::jsonb then perform hr.bank_store(p_profile, b, auth.uid()); v_done := v_done || 'Bank account'::text; else e := e || r; end if;
    end if;
    if jsonb_typeof(p->'tax') = 'object' and not v_contractor then
      select coalesce(array_agg(k), '{}') into m from jsonb_object_keys(p->'tax') k where coalesce(p->'tax'->>k, '') <> '' and k in ('taxResidency', 'taxThreshold', 'studyLoan', 'jobType', 'tfn');
      r := hr.tax_problems(p_profile, p->'tax', m);
      if r = '{}'::jsonb then v_tax := hr.tax_store(p_profile, p->'tax', m); if cardinality(v_tax) > 0 then perform hr.audit_log(p_profile, 'tax_details_saved', jsonb_build_object('fields', to_jsonb(v_tax))); end if; else e := e || r; end if;
    end if;
    if p ? 'inXero' and not v_contractor and coalesce((select q.in_xero from hr.employee_payroll q where q.profile_id = p_profile), true) is distinct from coalesce((p->>'inXero')::boolean, true) then
      insert into hr.employee_payroll(profile_id, in_xero, updated_by) values (p_profile, coalesce((p->>'inXero')::boolean, true), auth.uid()) on conflict (profile_id) do update set in_xero = excluded.in_xero, updated_at = now(), updated_by = excluded.updated_by;
      perform hr.audit_log(p_profile, case when coalesce((p->>'inXero')::boolean, true) then 'xero_payroll_on' else 'xero_payroll_off' end, '{}'::jsonb);
    end if;
    if not v_contractor then r := hr.payroll_apply_super(p_profile, p); e := e || (r->'errors'); v_done := v_done || array(select jsonb_array_elements_text(r->'done')); end if;
    v_xero := hr.xero_staff_json(p_profile);
    if cardinality(v_done) > 0 then perform hr.audit_log(p_profile, 'payroll_saved', jsonb_build_object('fields', to_jsonb(v_done))); end if;
    if coalesce(p_preview, false) or e <> '{}'::jsonb then raise exception 'undo' using errcode = 'PX001'; end if;
  exception when sqlstate 'PX001' then null;
  end;
  if coalesce(p_preview, false) then return jsonb_build_object('saved', false, 'preview', true, 'errors', e - 'startWarning', 'xero', v_xero); end if;
  if e - 'startWarning' <> '{}'::jsonb then return jsonb_build_object('saved', false, 'errors', e - 'startWarning'); end if;
  if e ? 'startWarning' then return jsonb_build_object('saved', false, 'warning', e->>'startWarning'); end if;
  return jsonb_build_object('saved', true, 'changed', to_jsonb(v_done), 'payroll', hr.payroll_json(p_profile));
end $$;

-- an update of extras that Xero took: what it says is what counts from now on
select pg_temp.patch('hr.staff_anonymise(uuid)', ' delete from hr.employee_tax where profile_id = p_profile;', ' delete from hr.employee_tax where profile_id = p_profile;' || E'\n' || ' delete from hr.employee_payroll where profile_id = p_profile;' || E'\n' || ' delete from hr.employee_pay_extras where profile_id = p_profile;');

-- ---------------------------------------------------------------- who may call what
do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.prokind = 'f' and ((p.pronamespace = 'hr'::regnamespace and p.proname in ('payroll_people', 'xero_people', 'xero_fund_find', 'xero_super_here', 'xero_extras_here', 'xero_extra_text', 'xero_super_extras_clean', 'xero_super_extras_compare', 'xero_details_named', 'payroll_ready_of', 'payroll_json', 'payroll_apply_person', 'payroll_apply_super'))
      or (p.pronamespace = 'public'::regnamespace and p.proname in ('hr_xero_super_context', 'hr_xero_lines_store', 'hr_admin_payroll', 'hr_admin_payroll_save'))) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $grants$;
-- signed-in HR admins (each checks it itself)
grant execute on function public.hr_admin_payroll(uuid), public.hr_admin_payroll_save(uuid, jsonb, boolean) to authenticated, service_role;
-- the Xero function only
grant execute on function public.hr_xero_super_context(uuid), public.hr_xero_lines_store(uuid, jsonb) to service_role;
drop function pg_temp.patch(regprocedure, text, text);
