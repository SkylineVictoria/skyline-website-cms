-- COMPLIANCE-MODULE section 3 (owner 2026-12-23): Compliance › Calendar and the daily email.
-- One list of every compliance date Skyline already holds, built in the database so the screen and the email always agree:
--   policy reviews and approvals waiting (section 2), risk reviews and improvement due dates (governance register), the yearly
--   conflict of interest declarations (each January), course validation due (5 yearly), trainer currency, the AVETMISS / NAT
--   submission (28 February) and the Quality Indicator summary (30 June) from Annual reporting, and open complaint, appeal and CRICOS /
--   PRISMS cases with a decide-by date. Sources from later sections (auditor links, the validation plan, 30-day "did it work?" checks,
--   governance meeting actions) join this same list when those sections are built.
-- Daily email (system-tick task compliance-calendar, checked every tick, runs once a day from 7:00 Melbourne time): one email to the
--   chosen addresses listing only the items that BECAME overdue since the last run, each with its link; nothing new = no email.
--   Owners named on an item (a Skyline login) get one email for that item when it goes overdue. Weekly summary on Monday (optional).
--   The first run only notes what is already overdue (no email), so switching the email on never sends the backlog.
--   Settings are registered business rules (compliance.daily_email_on / _to, compliance.weekly_summary_on, compliance.due_soon_days),
--   changed from the Calendar's settings drawer or Settings & Policies › All rules. Email log: compliance_calendar_emails.
-- Nothing is deleted: runs, overdue notes and the email log are append-only. Emails go through the existing queue
--   (public.notification_deliveries, events ops_compliance_*), so testing mode holds them.
-- rules-register: COMPLIANCE-MODULE

-- ------------------------------------------------------------------------------------------------ settings (registered rules)
do $$ begin
  -- rule-policy: business compliance-due-soon 2026-12-23 owner (COMPLIANCE-MODULE): how many days before its date an item shows as due soon.
  perform public.business_rule_add_setting('compliance.due_soon_days', 'Days before a compliance date shows as due soon', 'Other', 'global', 'compliance', 'number',
    '30'::jsonb, '{"min": 1, "max": 120}'::jsonb,
    'Compliance shows a policy review, risk review, validation or other compliance date as "Due soon" this many days before it is due (default 30).');
  -- rule-policy: business compliance-daily-email 2026-12-23 owner (COMPLIANCE-MODULE): the daily overdue email is off until an admin turns it on.
  perform public.business_rule_add_setting('compliance.daily_email_on', 'Send the daily compliance overdue email', 'Other', 'global', 'compliance', 'boolean',
    'false'::jsonb, '{}'::jsonb,
    'At 7:00 Melbourne time each day, one email lists the compliance items that became overdue since the last email, each with its link. Nothing new means no email. Owners also get one email for each item of theirs that goes overdue.');
  -- rule-policy: business compliance-daily-email-to 2026-12-23 owner (COMPLIANCE-MODULE): who gets the daily and weekly compliance email.
  perform public.business_rule_add_setting('compliance.daily_email_to', 'Who gets the compliance emails', 'Other', 'global', 'compliance', 'text',
    '""'::jsonb, '{}'::jsonb,
    'Email addresses for the daily overdue email and the Monday summary, separated by commas (at most 10).');
  -- rule-policy: business compliance-weekly-summary 2026-12-23 owner (COMPLIANCE-MODULE): the optional Monday summary of overdue and due-soon items.
  perform public.business_rule_add_setting('compliance.weekly_summary_on', 'Send a Monday compliance summary', 'Other', 'global', 'compliance', 'boolean',
    'false'::jsonb, '{}'::jsonb,
    'Every Monday after 7:00 Melbourne time, one email lists every overdue compliance item and every item due soon.');
end $$;

create or replace function skyline_private.compliance_setting(p_id text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  begin v := public.rule_value(p_id, null); exception when others then v := null; end;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the defaults when a setting cannot be read; no configurable value.
  return coalesce(v, case p_id when 'compliance.due_soon_days' then '30'::jsonb when 'compliance.daily_email_to' then '""'::jsonb else 'false'::jsonb end);
end $$;
revoke all on function skyline_private.compliance_setting(text) from public, anon, authenticated;

-- compliance_access gains the due-soon days, so every Compliance screen uses the same setting.
create or replace function public.compliance_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('read', public.compliance_can_read(), 'edit', public.compliance_can_edit(), 'ceo', public.compliance_is_ceo(),
    'approve', coalesce(public.cms_is_admin(), false) or public.compliance_is_ceo(), 'switchView', public.admin_view_current() is not null,
    'admin', coalesce(public.cms_is_admin(), false),
    'dueSoonDays', (skyline_private.compliance_setting('compliance.due_soon_days') #>> '{}')::int);
$$;

-- When each course on scope is next due for validation (Standard 1.5: at least every 5 years). Never validated: due from the day the
-- course came into Skyline (its training.gov.au import), else 1 July 2025 (Outcome Standards 2025). The validation plan (section 6)
-- replaces this function with the risk-based date and the planned day.
create or replace function skyline_private.compliance_validation_rows()
returns table(course_id text, code text, name text, last date, risk text, due date, planned_on date)
language sql stable security definer set search_path = public as $$
  select c.id, c.code, c.name, lv.last, 'low'::text, coalesce((lv.last + interval '5 years')::date, c.tga_imported_at::date, date '2025-07-01'), null::date
  from public.cms_courses c
  left join lateral (select max(v.validated_on) as last from public.assessment_validations v where v.course_id = c.id) lv on true
  where c.archived_at is null and public.tenant_scope(c.tenant_id);
$$;
revoke all on function skyline_private.compliance_validation_rows() from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ the items
-- One row per dated item. key is stable per item and date (a new due date = a new key); state: overdue / due / upcoming / done.
-- rule-policy: regulatory compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the compliance dates Skyline already holds (AVETMISS / NAT 28 February and the Quality Indicator summary 30 June from Annual reporting; validation every 5 years; conflict declarations each January); source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
-- Items added by later sections (COMPLIANCE-MODULE section 8: governance meeting actions): none until a later migration replaces this.
create or replace function skyline_private.compliance_calendar_extra(p_today date)
returns table(key text, on_date date, title text, source text, area text, owner_user uuid, owner_name text, done boolean, link text, detail text)
language sql stable security definer set search_path = public, pg_temp as $$ select null::text, null::date, null::text, null::text, null::text, null::uuid, null::text, false, null::text, null::text where false $$;
revoke all on function skyline_private.compliance_calendar_extra(date) from public, anon, authenticated;

create or replace function skyline_private.compliance_calendar_build(p_today date, p_from date, p_to date)
returns table(key text, on_date date, title text, source text, area text, owner_user uuid, owner_name text, state text, link text, detail text)
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare
  v_soon int := (skyline_private.compliance_setting('compliance.due_soon_days') #>> '{}')::int;
  v_months int := coalesce((public.rule_value('hrms.trainer_currency_months', null) #>> '{}')::int, 12);
  y int;
begin
  return query
  with raw as (
    -- Policy reviews: approved date + review months of the current version.
    select 'policy-review:' || p.id || ':' || (v.approved_on + make_interval(months => p.review_months))::date as key,
      (v.approved_on + make_interval(months => p.review_months))::date as on_date, 'Review policy: ' || p.title as title, 'policy_review' as source,
      coalesce(p.area, 'qa4') as area, p.owner_user, p.owner_name, false as done,
      '/admin/compliance?tab=policies&open=policy:' || p.id as link, 'Version ' || v.version_no || ', approved ' || to_char(v.approved_on, 'FMDD Mon YYYY') as detail
    from public.compliance_policies p join public.compliance_policy_versions v on v.policy_id = p.id and v.state = 'current'
    where p.retired_at is null and public.tenant_scope(p.tenant_id)
    union all
    -- Policy approvals waiting: since the day it was sent.
    select 'policy-approval:' || v.id, coalesce(v.sent_at at time zone 'Australia/Melbourne', now() at time zone 'Australia/Melbourne')::date,
      'Approve policy: ' || p.title || ' (version ' || v.version_no || ')', 'policy_approval', coalesce(p.area, 'qa4'), null::uuid, 'CEO / Admin', false,
      '/admin/compliance?tab=policies&open=policy:' || p.id, 'Waiting for approval'
    from public.compliance_policies p join public.compliance_policy_versions v on v.policy_id = p.id and v.state = 'awaiting'
    where p.retired_at is null and public.tenant_scope(p.tenant_id)
    union all
    -- Risk reviews and improvement due dates (open items of the governance register).
    select case g.kind when 'risk' then 'risk-review:' else 'improvement:' end || g.id || ':' || coalesce(g.review_due_on, g.due_on),
      case g.kind when 'risk' then g.review_due_on else g.due_on end,
      case g.kind when 'risk' then 'Review risk: ' else 'Improvement due: ' end || g.title,
      case g.kind when 'risk' then 'risk_review' else 'improvement' end, 'qa4', null::uuid, g.owner_name, false,
      '/admin/compliance?tab=registers&reg=' || case g.kind when 'risk' then 'risks&open=risk:' else 'improvements&open=improvement:' end || g.id, null::text
    from public.governance_items g
    where g.status = 'open' and g.kind in ('risk', 'improvement') and public.tenant_scope(g.tenant_id)
      and case g.kind when 'risk' then g.review_due_on else g.due_on end is not null
    union all
    -- COMPLIANCE-MODULE section 5: the "did it work?" check, 30 days after an improvement is closed (owner = who closed it).
    select 'improvement-check:' || g.id || ':' || g.check_due_on, g.check_due_on, 'Did it work? ' || g.title, 'improvement_check', 'qa4', g.closed_by, g.owner_name,
      g.check_answer is not null, '/admin/compliance?tab=registers&reg=improvements&open=improvement:' || g.id, 'Answer Yes or No in the improvement'
    from public.governance_items g
    where g.kind = 'improvement' and g.status = 'closed' and g.check_due_on is not null and public.tenant_scope(g.tenant_id)
    union all
    -- COMPLIANCE-MODULE section 5: third-party reviews (active arrangements).
    select 'third-party-review:' || t.id || ':' || t.next_review_on, t.next_review_on, 'Review third party: ' || coalesce(a.name, t.name), 'third_party_review', 'qa4',
      null::uuid, t.monitor_name, false, '/admin/compliance?tab=registers&reg=third-parties&open=party:' || t.id,
      case when t.last_review_on is null then 'Not reviewed yet' else 'Last reviewed ' || to_char(t.last_review_on, 'FMDD Mon YYYY') end
    from public.compliance_third_parties t left join public.agencies a on a.id = t.agency_id
    where t.status = 'active' and public.tenant_scope(t.tenant_id)
    union all
    -- Open complaints, appeals and CRICOS / PRISMS cases with a decide-by date.
    select 'case:' || c.id || ':' || c.due_on, c.due_on,
      (case c.kind when 'complaint' then 'Decide complaint' when 'appeal' then 'Decide appeal' when 'transfer_release' then 'Decide transfer request'
        when 'intervention' then 'Intervention strategy' when 'provider_notice' then 'Provider notice' when 'data_breach' then 'Assess data breach'
        when 'privacy_request' then 'Answer privacy request' else 'Critical incident' end) || ': ' || left(c.summary, 80),
      'case', case when c.kind in ('complaint', 'appeal') then 'qa2' when c.kind in ('data_breach', 'privacy_request') then 'req' else 'cricos' end,
      c.created_by, null::text, false,
      case when c.kind in ('complaint', 'appeal') then '/admin/compliance?tab=registers&reg=complaints&open=case:' || c.id else '/admin/lms/compliance-registers?from=compliance&case=' || c.id end, null::text
    from public.compliance_cases c where c.status = 'open' and c.due_on is not null and public.tenant_scope(c.tenant_id)
    union all
    -- Course validation: when each course on scope is due (skyline_private.compliance_validation_rows: every 5 years here; section 6,
    -- the validation plan, replaces it with the risk-based date), shown on its planned day when that comes first.
    select 'validation:' || v.course_id || ':' || v.due, case when v.planned_on is not null and v.planned_on <= v.due then v.planned_on else v.due end,
      'Validate ' || coalesce(v.code || ' ', '') || coalesce(v.name, ''),
      'validation', 'qa1', null::uuid, 'Academic Manager', false, '/admin/compliance?tab=validation&open=course:' || v.course_id,
      concat_ws(' · ', initcap(v.risk) || ' risk', case when v.last is null then 'No validation recorded' else 'Last validated ' || to_char(v.last, 'FMDD Mon YYYY') end,
        case when v.planned_on is not null then 'Planned ' || to_char(v.planned_on, 'FMDD Mon YYYY') end)
    from skyline_private.compliance_validation_rows() v
    union all
    -- Trainer currency: the older of the last development and the last industry-currency activity + the currency months.
    -- A missing activity: due from the day the trainer's profile was made.
    select 'trainer-currency:' || p.id || ':' || coalesce((least(t.vet, t.ind) + make_interval(months => v_months))::date, (p.created_at at time zone 'Australia/Melbourne')::date),
      coalesce((least(t.vet, t.ind) + make_interval(months => v_months))::date, (p.created_at at time zone 'Australia/Melbourne')::date),
      'Trainer currency: ' || btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'trainer_currency', 'qa3', null::uuid, 'Academic Manager', false,
      '/admin/staff/employees/' || p.id,
      case when t.vet is null or t.ind is null then 'A development or industry-currency activity is missing' else 'Development ' || to_char(t.vet, 'FMDD Mon YYYY') || ', industry ' || to_char(t.ind, 'FMDD Mon YYYY') end
    from hr.staff_profiles p
    cross join lateral (select (select max(d.activity_on) from public.trainer_development d where d.profile_id = p.id and d.kind = 'vet_pd') as vet,
                               (select max(d.activity_on) from public.trainer_development d where d.profile_id = p.id and d.kind = 'industry_currency') as ind) t
    where p.status = 'active' and hr.staff_is_trainer(p.id)
    union all
    select x.key, x.on_date, x.title, x.source, x.area, x.owner_user, x.owner_name, x.done, x.link, x.detail from skyline_private.compliance_calendar_extra(p_today) x
  )
  select r.key, r.on_date, r.title, r.source, r.area, r.owner_user, r.owner_name,
    case when r.done then 'done' when r.on_date < p_today then 'overdue' when r.on_date <= p_today + v_soon then 'due' else 'upcoming' end,
    r.link, r.detail
  from raw r
  where r.on_date is not null and ((r.on_date between p_from and p_to) or (not r.done and r.on_date < p_today));

  -- Yearly items: conflict declarations (31 January), AVETMISS / NAT (28 February, last year's activity), Quality Indicators (30 June).
  for y in extract(year from p_from)::int .. extract(year from p_to)::int loop
    return query
    with yearly as (
      select 'conflicts:' || y as key, make_date(y, 1, 31) as on_date, 'Conflict of interest declarations for ' || y as title, 'conflicts' as source, 'qa4' as area,
        'CEO' as owner_name,
        not exists (select 1 from public.persons_in_control pc where pc.active and public.tenant_scope(pc.tenant_id)
                    and coalesce(pc.declared_on, date '1900-01-01') < make_date(y, 1, 1)
                    and not exists (select 1 from public.governance_items g where g.kind = 'conflict_of_interest' and public.tenant_scope(g.tenant_id)
                                    and lower(btrim(g.person_name)) = lower(btrim(pc.full_name)) and g.raised_on >= make_date(y, 1, 1))) as done,
        '/admin/compliance?tab=registers&reg=conflicts' as link, 'One declaration a year from each person in control' as detail
      union all
      select 'nat:' || (y - 1), make_date(y, 2, 28), 'Submit AVETMISS (NAT files) for ' || (y - 1), 'nat', 'req', 'RTO Manager',
        exists (select 1 from public.annual_report_inputs a where a.report = 'avetmiss' and a.report_year = y - 1 and a.lodged_on is not null and public.tenant_scope(a.tenant_id)),
        '/admin/lms/annual-reporting?from=compliance&year=' || (y - 1), 'NCVER, 1 January to 28 February'
      union all
      select 'qi:' || (y - 1), make_date(y, 6, 30), 'Quality Indicator summary for ' || (y - 1), 'qi', 'req', 'RTO Manager',
        exists (select 1 from public.annual_report_inputs a where a.report = 'qi' and a.report_year = y - 1 and a.lodged_on is not null and public.tenant_scope(a.tenant_id)),
        '/admin/lms/annual-reporting?from=compliance&year=' || (y - 1), 'ASQA webform, 1 January to 30 June'
    )
    select k.key, k.on_date, k.title, k.source, k.area, null::uuid, k.owner_name,
      case when k.done then 'done' when k.on_date < p_today then 'overdue' when k.on_date <= p_today + v_soon then 'due' else 'upcoming' end,
      k.link, k.detail
    from yearly k
    where (k.on_date between p_from and p_to) or (not k.done and k.on_date < p_today and k.on_date >= p_today - 400);
  end loop;
end $$;
revoke all on function skyline_private.compliance_calendar_build(date, date, date) from public, anon, authenticated;

-- The Calendar screen (Compliance readers): items from p_from to p_to plus everything still overdue, with the owner's name.
create or replace function public.compliance_calendar(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if not public.compliance_can_read() then raise exception 'Only Compliance staff can see the compliance calendar.' using errcode = '42501'; end if;
  -- rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the calendar shows at most about two years at a time; no configurable value.
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 800 then raise exception 'Choose a period of up to two years.' using errcode = '22023'; end if;
  return jsonb_build_object('today', v_today, 'me', auth.uid(),
    'items', coalesce((select jsonb_agg(jsonb_build_object('key', b.key, 'date', b.on_date, 'title', b.title, 'source', b.source, 'area', b.area,
      'ownerUser', b.owner_user, 'owner', coalesce(nullif(btrim(u.name), ''), b.owner_name), 'state', b.state, 'link', b.link, 'detail', b.detail) order by b.on_date, b.title)
      from skyline_private.compliance_calendar_build(v_today, p_from, p_to) b
      left join public.cms_users u on b.owner_user is not null and u.auth_user_id = b.owner_user), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------------------------------------ the email record
create table if not exists public.compliance_calendar_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  run_on date not null,
  kind text not null check (kind in ('daily', 'weekly')),
  newly_overdue int not null default 0,
  emails int not null default 0,
  result text not null default '' check (char_length(result) <= 300),
  created_at timestamptz not null default now()
);
create unique index if not exists compliance_calendar_runs_once on public.compliance_calendar_runs((coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)), run_on, kind);
comment on table public.compliance_calendar_runs is 'COMPLIANCE-MODULE: each daily / Monday run of the compliance email (at most one of each a day).';

create table if not exists public.compliance_calendar_overdue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  item_key text not null check (char_length(item_key) between 3 and 200),
  title text not null,
  noted_on date not null,
  run_id uuid references public.compliance_calendar_runs(id),
  emailed boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists compliance_calendar_overdue_key on public.compliance_calendar_overdue((coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)), item_key);
comment on table public.compliance_calendar_overdue is 'COMPLIANCE-MODULE: each compliance item the daily run found overdue, once (so an item is emailed only when it becomes overdue).';

create table if not exists public.compliance_calendar_emails (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  run_id uuid references public.compliance_calendar_runs(id),
  kind text not null check (kind in ('daily', 'weekly', 'owner')),
  recipient text not null check (char_length(recipient) between 3 and 254),
  item_count int not null check (item_count >= 1),
  items jsonb not null default '[]'::jsonb,
  delivery_id uuid references public.notification_deliveries(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists compliance_calendar_emails_when on public.compliance_calendar_emails(created_at desc);
comment on table public.compliance_calendar_emails is 'COMPLIANCE-MODULE: every compliance email queued (daily, Monday summary, owner), its items and its delivery.';

do $$ declare t text; begin
  foreach t in array array['compliance_calendar_runs', 'compliance_calendar_overdue', 'compliance_calendar_emails'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id))', t || '_read', t);
  end loop;
end $$;

-- rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the email record is never changed or deleted (only a run's counts are filled in when it finishes); no configurable value.
create or replace function skyline_private.compliance_calendar_keep() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'The compliance email record is kept: it cannot be deleted.' using errcode = '42501'; end if;
  -- Only a run's own counts and result are filled in once it has finished.
  if tg_table_name = 'compliance_calendar_runs' then
    if (new.run_on, new.kind, new.created_at) is not distinct from (old.run_on, old.kind, old.created_at) then return new; end if;
  end if;
  raise exception 'The compliance email record is kept: it cannot be changed.' using errcode = '42501';
end $$;
do $$ declare t text; begin
  foreach t in array array['compliance_calendar_runs', 'compliance_calendar_overdue', 'compliance_calendar_emails'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_keep', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function skyline_private.compliance_calendar_keep()', t || '_keep', t);
  end loop;
end $$;

-- ------------------------------------------------------------------------------------------------ the daily / Monday run
create or replace function skyline_private.compliance_calendar_mail(p_to text, p_event text, p_subject text, p_items jsonb, p_intro text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_body text;
begin
  -- A complaint, appeal or CRICOS case is named by its kind only: its summary can name a student and never leaves Skyline.
  -- rule-policy: security compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): an email names a case by its kind only, never its summary; no configurable value.
  select p_intro || E'\n\n' || string_agg(format('- %s (%s, %s)%s%s', case when i->>'key' like 'case:%' then split_part(i->>'title', ':', 1) else i->>'title' end, to_char((i->>'date')::date, 'FMDD Mon YYYY'),
      case i->>'state' when 'overdue' then 'overdue' when 'due' then 'due soon' else i->>'state' end,
      coalesce(E'\n  Owner: ' || nullif(i->>'owner', ''), ''), E'\n  ' || public.support_site_origin() || (i->>'link')), E'\n' order by i->>'date', i->>'title')
    || E'\n\nAll compliance dates: ' || public.support_site_origin() || '/admin/compliance?tab=calendar'
    || E'\n\nThis is an automated message from Skyline (Compliance › Calendar). Change who gets it in the calendar settings.'
    into v_body from jsonb_array_elements(p_items) i;
  insert into public.notification_deliveries(recipient_email, event, template_source, subject, body)
  values (p_to, p_event, 'default', left(p_subject, 200), v_body) returning id into v_id;
  return v_id;
end $$;
revoke all on function skyline_private.compliance_calendar_mail(text, text, text, jsonb, text) from public, anon, authenticated;

-- rule-policy: business compliance-daily-email 2026-12-23 owner (COMPLIANCE-MODULE): once a day from 7:00 Melbourne, only items newly overdue, nothing new = no email; owners one email per item; Monday summary optional.
create or replace function public.compliance_calendar_tick(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_local timestamp := p_now at time zone 'Australia/Melbourne';
  v_today date := v_local::date;
  v_first boolean; v_run uuid; v_new jsonb; v_n int := 0; v_mails int := 0; v_to text[]; a text; it jsonb; v_mail uuid; v_owner text;
  v_on boolean := coalesce((skyline_private.compliance_setting('compliance.daily_email_on') #>> '{}')::boolean, false);
  v_week boolean := coalesce((skyline_private.compliance_setting('compliance.weekly_summary_on') #>> '{}')::boolean, false);
  v_res jsonb := '{}'::jsonb; v_all jsonb;
begin
  if v_local::time < time '07:00' then return jsonb_build_object('waiting', 'before 7:00 Melbourne'); end if;
  -- rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): at most ten addresses, each a valid email; no configurable value.
  select coalesce(array_agg(distinct lower(btrim(x))) filter (where btrim(x) ~* '^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$'), '{}') into v_to
    from unnest(regexp_split_to_array(coalesce(skyline_private.compliance_setting('compliance.daily_email_to') #>> '{}', ''), '[,;\s]+')) x;
  v_to := v_to[1:10];

  if not exists (select 1 from public.compliance_calendar_runs r where r.run_on = v_today and r.kind = 'daily' and public.tenant_scope(r.tenant_id)) then
    v_first := not exists (select 1 from public.compliance_calendar_runs r where r.kind = 'daily' and public.tenant_scope(r.tenant_id));
    insert into public.compliance_calendar_runs(run_on, kind) values (v_today, 'daily') on conflict do nothing returning id into v_run;
    if v_run is null then return jsonb_build_object('busy', true); end if;
    with b as (select * from skyline_private.compliance_calendar_build(v_today, v_today, v_today) where state = 'overdue'),
    ins as (insert into public.compliance_calendar_overdue(item_key, title, noted_on, run_id, emailed)
            select b.key, b.title, v_today, v_run, not v_first and v_on from b on conflict do nothing returning item_key)
    select coalesce(jsonb_agg(jsonb_build_object('key', b.key, 'title', b.title, 'date', b.on_date, 'state', b.state, 'link', b.link, 'ownerUser', b.owner_user,
             'owner', coalesce(nullif(btrim(u.name), ''), b.owner_name))), '[]'::jsonb), count(*)
      into v_new, v_n
      from b join ins on ins.item_key = b.key left join public.cms_users u on b.owner_user is not null and u.auth_user_id = b.owner_user;
    if not v_first and v_on and v_n > 0 then
      foreach a in array v_to loop
        v_mail := skyline_private.compliance_calendar_mail(a, 'ops_compliance_overdue',
          format('Compliance: %s item%s became overdue (%s)', v_n, case when v_n = 1 then '' else 's' end, to_char(v_today, 'FMDD Mon YYYY')), v_new,
          'These compliance items became overdue since the last email:');
        insert into public.compliance_calendar_emails(run_id, kind, recipient, item_count, items, delivery_id) values (v_run, 'daily', a, v_n, v_new, v_mail);
        v_mails := v_mails + 1;
      end loop;
      -- Owners with a Skyline login: one email per item of theirs.
      for it in select * from jsonb_array_elements(v_new) loop
        select lower(btrim(u.email)) into v_owner from public.cms_users u where u.auth_user_id = nullif(it->>'ownerUser', '')::uuid and u.status = 'Active' and u.email like '%@%';
        if v_owner is not null then
          v_mail := skyline_private.compliance_calendar_mail(v_owner, 'ops_compliance_owner', 'Compliance item overdue: ' || case when it->>'key' like 'case:%' then split_part(it->>'title', ':', 1) else it->>'title' end, jsonb_build_array(it),
            'A compliance item you look after is now overdue:');
          insert into public.compliance_calendar_emails(run_id, kind, recipient, item_count, items, delivery_id) values (v_run, 'owner', v_owner, 1, jsonb_build_array(it), v_mail);
          v_mails := v_mails + 1;
        end if;
      end loop;
    end if;
    -- COMPLIANCE-MODULE section 5: on its day, the "did it work?" check is emailed to whoever closed the improvement (one email per check).
    if not v_first and v_on then
      for it in select jsonb_build_object('key', b.key, 'title', b.title, 'date', b.on_date, 'state', b.state, 'link', b.link, 'ownerUser', b.owner_user, 'owner', b.owner_name)
                  from skyline_private.compliance_calendar_build(v_today, v_today, v_today) b where b.source = 'improvement_check' and b.on_date = v_today and b.state <> 'done' loop
        select lower(btrim(u.email)) into v_owner from public.cms_users u where u.auth_user_id = nullif(it->>'ownerUser', '')::uuid and u.status = 'Active' and u.email like '%@%';
        if v_owner is not null then
          v_mail := skyline_private.compliance_calendar_mail(v_owner, 'ops_compliance_owner', it->>'title', jsonb_build_array(it),
            'An improvement you closed 30 days ago needs its check: did it work?');
          insert into public.compliance_calendar_emails(run_id, kind, recipient, item_count, items, delivery_id) values (v_run, 'owner', v_owner, 1, jsonb_build_array(it), v_mail);
          v_mails := v_mails + 1;
        end if;
      end loop;
    end if;
    update public.compliance_calendar_runs set newly_overdue = v_n, emails = v_mails,
      result = case when v_first then 'First run: what was already overdue was noted, no email' when not v_on then 'Email off' when v_n = 0 and v_mails = 0 then 'Nothing new, no email'
                    when cardinality(v_to) = 0 and v_mails = 0 then 'No address set' else v_mails || ' email(s) queued' end
     where id = v_run;
    v_res := v_res || jsonb_build_object('daily', jsonb_build_object('new', v_n, 'emails', v_mails, 'first', v_first));
  end if;

  if v_week and extract(isodow from v_today) = 1 and cardinality(v_to) > 0
     and not exists (select 1 from public.compliance_calendar_runs r where r.run_on = v_today and r.kind = 'weekly' and public.tenant_scope(r.tenant_id)) then
    insert into public.compliance_calendar_runs(run_on, kind) values (v_today, 'weekly') on conflict do nothing returning id into v_run;
    if v_run is not null then
      select coalesce(jsonb_agg(jsonb_build_object('key', b.key, 'title', b.title, 'date', b.on_date, 'state', b.state, 'link', b.link,
               'owner', coalesce(nullif(btrim(u.name), ''), b.owner_name))), '[]'::jsonb), count(*)
        into v_all, v_n
        from skyline_private.compliance_calendar_build(v_today, v_today, v_today + (skyline_private.compliance_setting('compliance.due_soon_days') #>> '{}')::int) b
        left join public.cms_users u on b.owner_user is not null and u.auth_user_id = b.owner_user
       where b.state in ('overdue', 'due');
      v_mails := 0;
      if v_n > 0 then
        foreach a in array v_to loop
          v_mail := skyline_private.compliance_calendar_mail(a, 'ops_compliance_weekly', format('Compliance this week: %s item%s overdue or due soon', v_n, case when v_n = 1 then '' else 's' end),
            v_all, 'Every compliance item that is overdue or due soon:');
          insert into public.compliance_calendar_emails(run_id, kind, recipient, item_count, items, delivery_id) values (v_run, 'weekly', a, v_n, v_all, v_mail);
          v_mails := v_mails + 1;
        end loop;
      end if;
      update public.compliance_calendar_runs set newly_overdue = v_n, emails = v_mails, result = case when v_n = 0 then 'Nothing overdue or due soon, no email' else v_mails || ' email(s) queued' end where id = v_run;
      v_res := v_res || jsonb_build_object('weekly', jsonb_build_object('items', v_n, 'emails', v_mails));
    end if;
  end if;
  return v_res;
end $$;
revoke all on function public.compliance_calendar_tick(timestamptz) from public, anon, authenticated;
grant execute on function public.compliance_calendar_tick(timestamptz) to service_role;

-- The settings drawer: the current settings and the email log (Compliance readers).
create or replace function public.compliance_calendar_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_can_read() then raise exception 'Only Compliance staff can see the calendar settings.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'dailyOn', skyline_private.compliance_setting('compliance.daily_email_on'), 'to', skyline_private.compliance_setting('compliance.daily_email_to'),
    'weeklyOn', skyline_private.compliance_setting('compliance.weekly_summary_on'), 'dueSoonDays', skyline_private.compliance_setting('compliance.due_soon_days'),
    'lastRun', (select jsonb_build_object('on', r.run_on, 'result', r.result) from public.compliance_calendar_runs r where r.kind = 'daily' and public.tenant_scope(r.tenant_id) order by r.run_on desc limit 1),
    -- rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): delivered state shown as Queued, Sent, Delivered, Held (testing mode) or Failed; no configurable value.
    'log', coalesce((select jsonb_agg(x order by x->>'at' desc) from (
      select jsonb_build_object('id', e.id, 'at', e.created_at, 'kind', e.kind, 'to', e.recipient, 'count', e.item_count,
        'items', (select jsonb_agg(i->>'title') from jsonb_array_elements(e.items) i),
        'state', case when d.id is null then 'unknown' when d.state = 'suppressed' and d.state_reason = 'testing_mode' then 'held' when d.state in ('pending', 'sending') then 'queued'
                      when d.state in ('sent', 'delivered') then d.state when d.state in ('bounced', 'complained', 'failed') then 'failed' else d.state end) as x
      from public.compliance_calendar_emails e left join public.notification_deliveries d on d.id = e.delivery_id
      where public.tenant_scope(e.tenant_id) order by e.created_at desc limit 100) s), '[]'::jsonb));
end $$;

revoke all on function public.compliance_calendar(date, date), public.compliance_calendar_settings() from public, anon, authenticated;
grant execute on function public.compliance_calendar(date, date), public.compliance_calendar_settings() to authenticated, service_role;

select public.admin_view_attach('public.compliance_calendar_runs');
select public.admin_view_attach('public.compliance_calendar_overdue');
select public.admin_view_attach('public.compliance_calendar_emails');

-- system_tick: one more task, checked every tick (runs once a day from 7:00 Melbourne time, all year).
do $$
declare d text := pg_get_functiondef('public.system_tick()'::regprocedure);
begin
  if position('compliance-calendar' in d) = 0 then
    if (select count(*) from regexp_matches(d, 'else ''unknown task'' end;', 'g')) <> 1 then raise exception 'COMPLIANCE-MODULE: system_tick anchor not found once'; end if;
    execute replace(d, 'else ''unknown task'' end;', 'when ''compliance-calendar'' then public.compliance_calendar_tick()::text' || chr(10) || '        else ''unknown task'' end;');
  end if;
end $$;
-- rule-policy: technical system-tick 2026-12-23 owner (COMPLIANCE-MODULE): checked every tick; sends nothing before 7:00 Melbourne or twice a day.
insert into public.system_tick_tasks(task, kind) values ('compliance-calendar', 'tick') on conflict (task) do nothing;
