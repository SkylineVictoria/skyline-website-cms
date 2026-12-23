-- COMPLIANCE-RULES (owner 2026-12-23: "staff cannot move a record into a wrong state. Rules are kept in one place, Compliance > Rules,
-- and all of Skyline must obey them"). The framework: five rules, each with signed versions (mode Warn or Block, and a number where the
-- rule has one), change requests that only the CEO signs (the person who asks cannot sign), an unchangeable log of every block, warning
-- and override, and one-time overrides (an Admin, one record and one action, a written reason). Each rule's own check (what is missing
-- and where to fix it) is in the following migrations; this file holds what they share.
--   compliance_rules            the five rules (fixed text: what it stops, the law, what staff need first, who it starts for)
--   compliance_rule_versions    every version of every rule, with the date it applies from (never changed: an auditor sees any day)
--   compliance_rule_requests    "Ask the CEO to approve": old and new value, the asker, then signed or sent back by the CEO
--   compliance_rule_events      every block, warning and override (never changed or deleted)
--   compliance_rule_overrides   an Admin's override for one record and one action, used once
-- All five start on Warn. Nothing moves to Block by itself. Existing blocks in Skyline stay as they are.
-- rules-register: COMPLIANCE-RULES
-- view-guard: every table

-- ------------------------------------------------------------------------------------------------ tables
create table if not exists public.compliance_rules (
  id text primary key check (id in ('coe', 'agent_active', 'trainer_class', 'visa_change', 'policy_publish')),
  sort smallint not null,
  name text not null,
  stops text not null,
  law text not null,
  needs text[] not null default '{}',
  starts_for text not null,
  override_by text not null,
  is_law boolean not null default true,
  value_label text,
  value_setting text,
  value_link text,
  never_blocks text not null default ''
);
comment on table public.compliance_rules is 'COMPLIANCE-RULES: the five compliance rules (fixed wording; their mode and number are in compliance_rule_versions).';

create table if not exists public.compliance_rule_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  rule_id text not null references public.compliance_rules(id),
  from_mode text not null check (from_mode in ('warn', 'block')),
  to_mode text not null check (to_mode in ('warn', 'block')),
  reason text not null check (char_length(btrim(reason)) between 10 and 1000),
  asked_by uuid not null,
  asker_name text not null,
  asked_at timestamptz not null default now(),
  state text not null default 'waiting' check (state in ('waiting', 'signed', 'sent_back')),
  decided_by uuid,
  decider_name text,
  decided_at timestamptz,
  note text,
  signature_png text check (signature_png is null or (length(signature_png) between 100 and 400000 and signature_png ~ '^[A-Za-z0-9+/]+=*$')),
  client_key uuid
);
create unique index if not exists compliance_rule_requests_one_waiting on public.compliance_rule_requests (coalesce(tenant_id::text, ''), rule_id) where state = 'waiting';
create unique index if not exists compliance_rule_requests_key on public.compliance_rule_requests (asked_by, client_key) where client_key is not null;

create table if not exists public.compliance_rule_versions (
  id bigint generated always as identity primary key,
  tenant_id uuid default public.tenant_current(),
  rule_id text not null references public.compliance_rules(id),
  version_no integer not null check (version_no >= 1),
  mode text not null check (mode in ('warn', 'block')),
  valid_from timestamptz not null default now(),
  request_id uuid references public.compliance_rule_requests(id),
  approved_by uuid,
  approver_name text,
  signature_png text check (signature_png is null or (length(signature_png) between 100 and 400000 and signature_png ~ '^[A-Za-z0-9+/]+=*$')),
  note text
);
create unique index if not exists compliance_rule_versions_no on public.compliance_rule_versions (coalesce(tenant_id::text, ''), rule_id, version_no);

create table if not exists public.compliance_rule_events (
  id bigint generated always as identity primary key,
  tenant_id uuid default public.tenant_current(),
  at timestamptz not null default now(),
  rule_id text not null references public.compliance_rules(id),
  rule_version integer,
  mode text not null check (mode in ('warn', 'block')),
  action text not null,
  record_kind text not null,
  record_id text not null,
  record_label text,
  by_user uuid,
  by_name text,
  result text not null check (result in ('blocked', 'warned', 'overridden')),
  missing jsonb not null default '[]',
  reason text,
  dedup_key text unique
);
create index if not exists compliance_rule_events_at on public.compliance_rule_events (rule_id, at desc);

create table if not exists public.compliance_rule_overrides (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  rule_id text not null references public.compliance_rules(id),
  record_id text not null,
  action text not null,
  reason text not null check (char_length(btrim(reason)) >= 10),
  by_user uuid not null,
  by_name text not null,
  at timestamptz not null default now(),
  used_at timestamptz,
  event_id bigint references public.compliance_rule_events(id)
);
create unique index if not exists compliance_rule_overrides_open on public.compliance_rule_overrides (coalesce(tenant_id::text, ''), rule_id, record_id, action) where used_at is null;

select public.admin_view_attach('public.compliance_rules');
select public.admin_view_attach('public.compliance_rule_requests');
select public.admin_view_attach('public.compliance_rule_versions');
select public.admin_view_attach('public.compliance_rule_events');
select public.admin_view_attach('public.compliance_rule_overrides');

do $rls$ declare t text; begin
  foreach t in array array['compliance_rules', 'compliance_rule_requests', 'compliance_rule_versions', 'compliance_rule_events', 'compliance_rule_overrides'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop; end $rls$;
-- read through the functions below only (no direct table access)

-- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): rule versions and the log are never changed or deleted; a request changes once (waiting to signed or sent back); an override is used once; no configurable value.
create or replace function skyline_private.compliance_rules_keep() returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'compliance_rule_requests' then
    if old.state = 'waiting' and new.state <> 'waiting' and new.rule_id = old.rule_id and new.to_mode = old.to_mode and new.asked_by = old.asked_by then return new; end if;
  elsif tg_op = 'UPDATE' and tg_table_name = 'compliance_rule_overrides' then
    if old.used_at is null and new.used_at is not null and new.rule_id = old.rule_id and new.record_id = old.record_id and new.action = old.action and new.reason = old.reason then return new; end if;
  end if;
  raise exception 'Compliance rule history cannot be changed or deleted.' using errcode = '42501';
end $$;
revoke all on function skyline_private.compliance_rules_keep() from public, anon, authenticated;
do $keep$ declare t text; begin
  foreach t in array array['compliance_rule_requests', 'compliance_rule_versions', 'compliance_rule_events', 'compliance_rule_overrides'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_keep', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function skyline_private.compliance_rules_keep()', t || '_keep', t);
  end loop; end $keep$;

-- ------------------------------------------------------------------------------------------------ the five rules (all start on Warn)
insert into public.compliance_rules(id, sort, name, stops, law, needs, starts_for, override_by, is_law, value_label, value_setting, value_link, never_blocks) values
 ('coe', 1, 'Move to CoE', 'An application moving to CoE without the student''s health cover and contact details.',
  'Student visa holders must keep adequate health cover (OSHC) for their stay, and the provider must keep each overseas student''s current address, mobile, email and emergency contact (ESOS Act and National Code).',
  array['OSHC start date', 'OSHC end date', 'OSHC policy file', 'Emergency contact', 'Address', 'Mobile', 'Email'],
  'Applications moved to CoE from the day the rule starts.', 'An Admin, for one application, with a written reason.', true, null, null, null,
  'Never blocks saving the application, editing details, or anything after the CoE.'),
 ('agent_active', 2, 'Make an agent active', 'An agent becoming active, or taking new students, without a signed agreement in force and a checked ABN.',
  'The provider must have a written agreement with each education agent and check the agent''s details (ESOS Act and National Code).',
  array['Signed agreement', 'Agreement end date', 'Checked ABN'],
  'Agents made active, and new students from agents, from the day the rule starts. When an agreement ends the agent is paused: no new students. Current students, the login and earned commission are not affected.',
  'An Admin, for one agent, with a written reason.', true, null, null, null,
  'Never affects an agent''s current students, their login or earned commission.'),
 ('trainer_class', 3, 'Give a trainer a class', 'A trainer being given a class without current training activity, industry activity and their qualification on file.',
  'Trainers and assessors must hold the required qualifications and keep their industry skills and training knowledge current (Standards for RTOs).',
  array['Training activity within the set months', 'Industry activity within the set months', 'Qualification on file'],
  'New class assignments from the day the rule starts. Classes already given stay.', 'An Admin, for one class, with a written reason.', true,
  'Activity must be within (months)', 'hrms.trainer_currency_months', '/admin/business-rules', 'Never removes a class already given; never blocks taking attendance or marking.'),
 ('visa_change', 4, 'Finish a deferral, suspension or cancellation', 'A deferral, suspension or cancellation being marked finished without the PRISMS report and the student''s letter.',
  'A deferral, suspension or cancellation of an overseas student''s enrolment must be reported in PRISMS within 14 days, and the student told in writing (ESOS Act).',
  array['PRISMS report date', 'PRISMS proof', 'Student letter'],
  'Changes started from the day the rule starts. Older ones are on the To fix list.', 'An Admin, for one change, with a written reason.', true,
  'Report in PRISMS within (days, at most 14 by law)', 'cricos.prisms_report_days', '/admin/lms/setup-compliance', 'Never blocks saving, starting or reporting the change; the change stays Not finished until all is there.'),
 ('policy_publish', 5, 'Put a policy on the website', 'A policy going on the public website without its file, signed approval and next review date.',
  'Policies shown to students must be the approved, current version, reviewed on time (Standards for RTOs).',
  array['Policy file', 'Approval with signature', 'Next review date'],
  'Policies put on the website from the day the rule starts.', 'An Admin, for one policy, with a written reason.', true, null, null, null,
  'Never takes down a policy already on the website.')
on conflict (id) do update set sort = excluded.sort, name = excluded.name, stops = excluded.stops, law = excluded.law, needs = excluded.needs, starts_for = excluded.starts_for,
  override_by = excluded.override_by, is_law = excluded.is_law, value_label = excluded.value_label, value_setting = excluded.value_setting,
  value_link = excluded.value_link, never_blocks = excluded.never_blocks;

-- version 1 of each rule: Warn (no signature: it is how the rules start)
insert into public.compliance_rule_versions(tenant_id, rule_id, version_no, mode, note)
select null, r.id, 1, 'warn', 'Starts on Warn (release).' from public.compliance_rules r
where not exists (select 1 from public.compliance_rule_versions v where v.rule_id = r.id and v.tenant_id is null);

-- ------------------------------------------------------------------------------------------------ shared helpers
create or replace function skyline_private.crule_me() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select u.name from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'System');
$$;
revoke all on function skyline_private.crule_me() from public, anon, authenticated;

-- The version in force at a moment: the latest that started by then, for this organisation, else the shared one.
create or replace function skyline_private.crule_version(p_rule text, p_at timestamptz default now()) returns public.compliance_rule_versions
language sql stable security definer set search_path = public as $$
  select v.* from public.compliance_rule_versions v where v.rule_id = p_rule and v.valid_from <= p_at
    and (v.tenant_id is not distinct from public.tenant_current() or v.tenant_id is null)
  order by (v.tenant_id is not null) desc, v.valid_from desc, v.version_no desc limit 1;
$$;
revoke all on function skyline_private.crule_version(text, timestamptz) from public, anon, authenticated;

-- The day the rule started (its first version): actions on records begun before it are on the To fix list instead.
create or replace function skyline_private.crule_started(p_rule text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select min(v.valid_from) from public.compliance_rule_versions v where v.rule_id = p_rule;
$$;
revoke all on function skyline_private.crule_started(text) from public, anon, authenticated;

-- Each item the rule needs for one record: [{id, label, ok, detail, fix: {kind, ...}}]; [] = the rule does not apply to it.
-- Each rule's own part is filled in by 20261224710000_compliance_rules_checks.sql.
create or replace function skyline_private.crule_items(p_rule text, p_record text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin raise exception 'This compliance rule has no check yet.' using errcode = 'P0001'; end $$;
revoke all on function skyline_private.crule_items(text, text) from public, anon, authenticated;

create or replace function skyline_private.crule_label(p_rule text, p_record text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$ begin return p_record; end $$;
revoke all on function skyline_private.crule_label(text, text) from public, anon, authenticated;

create or replace function skyline_private.crule_missing(p_items jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(x order by ord), '[]'::jsonb) from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality e(x, ord) where not coalesce((x->>'ok')::boolean, false);
$$;

create or replace function skyline_private.crule_record_kind(p_rule text) returns text language sql immutable as $$
  select case p_rule when 'coe' then 'Application' when 'agent_active' then 'Agent' when 'trainer_class' then 'Class' when 'visa_change' then 'Enrolment change' else 'Policy' end;
$$;

/**
 * THE GATE. Every action a rule covers calls this in its own transaction (from a trigger on the record, so screens, imports, functions
 * and direct calls all pass through it). All there: nothing happens. Warn: the action goes on, a warning is logged (once a day per
 * person, record and action). Block: an unused Admin override for this record and action lets it through once (logged); otherwise the
 * action is refused with what is missing. Two staff at the same time on the same record wait for each other. A check that fails
 * stops the action with a clear message (nothing is saved, nothing guessed).
 */
create or replace function skyline_private.compliance_rule_gate(p_rule text, p_record text, p_action text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_rule_versions; v_missing jsonb; o public.compliance_rule_overrides; v_event bigint; v_labels text;
begin
  perform pg_advisory_xact_lock(hashtextextended('crule:' || p_rule || ':' || p_record, 0));
  begin
    v_missing := skyline_private.crule_missing(skyline_private.crule_items(p_rule, p_record));
  exception when others then
    -- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): a check that fails stops the action with a clear message; nothing is guessed or saved; no configurable value.
    raise exception 'The compliance check "%" could not run, so nothing was saved. Try again or tell an Admin. (%)', coalesce((select name from public.compliance_rules where id = p_rule), p_rule), sqlerrm using errcode = 'P0001';
  end;
  if jsonb_array_length(v_missing) = 0 then return jsonb_build_object('allowed', true, 'result', 'ok'); end if;
  v := skyline_private.crule_version(p_rule);
  if v.id is null then raise exception 'The compliance rule "%" has no version, so nothing was saved.', p_rule using errcode = 'P0001'; end if;
  if v.mode = 'warn' then
    insert into public.compliance_rule_events(rule_id, rule_version, mode, action, record_kind, record_id, record_label, by_user, by_name, result, missing, dedup_key)
    values (p_rule, v.version_no, 'warn', p_action, skyline_private.crule_record_kind(p_rule), p_record, skyline_private.crule_label(p_rule, p_record), auth.uid(), skyline_private.crule_me(),
      'warned', v_missing, 'warned:' || p_rule || ':' || p_record || ':' || p_action || ':' || coalesce(auth.uid()::text, 'system') || ':' || (now() at time zone 'Australia/Melbourne')::date)
    on conflict (dedup_key) do nothing;
    return jsonb_build_object('allowed', true, 'result', 'warned', 'missing', v_missing);
  end if;
  select * into o from public.compliance_rule_overrides where rule_id = p_rule and record_id = p_record and action = p_action and used_at is null
    and tenant_id is not distinct from public.tenant_current() for update;
  if o.id is not null then
    insert into public.compliance_rule_events(rule_id, rule_version, mode, action, record_kind, record_id, record_label, by_user, by_name, result, missing, reason)
    values (p_rule, v.version_no, 'block', p_action, skyline_private.crule_record_kind(p_rule), p_record, skyline_private.crule_label(p_rule, p_record), o.by_user, o.by_name, 'overridden', v_missing, o.reason)
    returning id into v_event;
    update public.compliance_rule_overrides set used_at = now(), event_id = v_event where id = o.id;
    return jsonb_build_object('allowed', true, 'result', 'overridden', 'missing', v_missing);
  end if;
  select string_agg(x->>'label', ', ' order by ord) into v_labels from jsonb_array_elements(v_missing) with ordinality e(x, ord);
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): in Block mode the action is refused until everything the rule needs is there (or an Admin overrides it once); no configurable value.
  raise exception 'Blocked by the compliance rule "%". Missing: %.', (select name from public.compliance_rules where id = p_rule), v_labels
    using errcode = 'P0001', hint = 'compliance_rule:' || p_rule;
end $$;
revoke all on function skyline_private.compliance_rule_gate(text, text, text) from public, anon, authenticated;

-- What a screen shows before the action: the same items the gate checks.
create or replace function skyline_private.crule_screen(p_rule text, p_record text, p_action text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.compliance_rule_versions; v_items jsonb; v_missing jsonb; v_over boolean; v_old boolean := false;
begin
  v := skyline_private.crule_version(p_rule);
  -- a deferral, suspension or cancellation started before the rule began is on the To fix list: finishing it is not stopped
  if p_rule = 'visa_change' then
    begin v_old := coalesce((select t.created_at < skyline_private.crule_started('visa_change') from public.qualification_tasks t where t.id = p_record::uuid), false);
    exception when others then v_old := false; end;
  end if;
  begin
    v_items := coalesce(skyline_private.crule_items(p_rule, p_record), '[]'::jsonb);
  exception when others then
    return jsonb_build_object('rule', p_rule, 'error', 'The compliance check could not run. Try again or tell an Admin.');
  end;
  v_missing := skyline_private.crule_missing(v_items);
  v_over := exists (select 1 from public.compliance_rule_overrides o where o.rule_id = p_rule and o.record_id = p_record and o.action = p_action
    and o.used_at is null and o.tenant_id is not distinct from public.tenant_current());
  return jsonb_build_object('rule', p_rule, 'record', p_record, 'action', p_action, 'name', (select name from public.compliance_rules where id = p_rule),
    'mode', v.mode, 'version', v.version_no, 'items', v_items, 'missing', v_missing,
    'allowed', jsonb_array_length(v_missing) = 0 or v.mode = 'warn' or v_over or v_old, 'blocked', jsonb_array_length(v_missing) > 0 and v.mode = 'block' and not v_over and not v_old,
    'overridden', v_over, 'old', v_old, 'canOverride', coalesce(public.cms_is_admin(), false) and public.admin_view_current() is null,
    'switchView', public.admin_view_current() is not null);
end $$;
revoke all on function skyline_private.crule_screen(text, text, text) from public, anon, authenticated;

create or replace function public.compliance_rule_check(p_rule text, p_record text, p_action text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): only SLIT staff see a rule's check; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Only SLIT staff can see this check.' using errcode = '42501'; end if;
  if not exists (select 1 from public.compliance_rules where id = p_rule) then raise exception 'Unknown compliance rule.' using errcode = '22023'; end if;
  return skyline_private.crule_screen(p_rule, p_record, p_action);
end $$;

-- An Admin's override: one record, one action, a written reason (10 letters or more); used by the next try of that action only.
create or replace function public.compliance_rule_override(p_rule text, p_record text, p_action text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare o public.compliance_rule_overrides;
begin
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): only an Admin overrides a compliance rule, with a written reason of 10 letters or more, never in Switch view; no configurable value.
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can override a compliance rule.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Write the reason (10 letters or more).' using errcode = '22023'; end if;
  if not exists (select 1 from public.compliance_rules where id = p_rule) or coalesce(p_record, '') = '' or coalesce(p_action, '') = '' then
    raise exception 'Choose the record and the action.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('crule:' || p_rule || ':' || p_record, 0));
  select * into o from public.compliance_rule_overrides where rule_id = p_rule and record_id = p_record and action = p_action and used_at is null
    and tenant_id is not distinct from public.tenant_current();
  if o.id is null then
    insert into public.compliance_rule_overrides(rule_id, record_id, action, reason, by_user, by_name)
    values (p_rule, p_record, p_action, btrim(p_reason), auth.uid(), skyline_private.crule_me()) returning * into o;
  end if;
  return jsonb_build_object('id', o.id, 'reason', o.reason, 'by', o.by_name);
end $$;

-- ------------------------------------------------------------------------------------------------ Compliance › Rules
create or replace function skyline_private.crule_guard_read() returns void language plpgsql stable security definer set search_path = public as $$
begin
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): Admins, RTO Managers and the CEO see Compliance › Rules; no configurable value.
  if not (public.compliance_can_read() or coalesce(public.cms_is_admin(), false)) then raise exception 'Only an Admin, RTO Manager or the CEO can see compliance rules.' using errcode = '42501'; end if;
end $$;
revoke all on function skyline_private.crule_guard_read() from public, anon, authenticated;

-- Old records the rule would stop now: [{id, label, missing, link}] (filled in per rule; they keep working).
create or replace function skyline_private.crule_to_fix(p_rule text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$ begin return '[]'::jsonb; end $$;
revoke all on function skyline_private.crule_to_fix(text) from public, anon, authenticated;

-- The rule's number, read from where it lives (Business rules or Compliance settings); never stored twice.
create or replace function skyline_private.crule_value(p_rule text) returns integer
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.compliance_rules;
begin
  select * into r from public.compliance_rules where id = p_rule;
  if r.value_setting is null then return null; end if;
  if r.value_setting = 'cricos.prisms_report_days' then
    return coalesce((select (value #>> '{}')::int from public.compliance_settings where key = r.value_setting), 14);
  end if;
  return coalesce((public.rule_value(r.value_setting, null) #>> '{}')::int, 12);
end $$;
revoke all on function skyline_private.crule_value(text) from public, anon, authenticated;

create or replace function public.compliance_rules_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_month timestamptz := date_trunc('month', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne';
begin
  perform skyline_private.crule_guard_read();
  return jsonb_build_object(
    'access', jsonb_build_object('ask', public.compliance_can_edit() and public.admin_view_current() is null, 'ceo', public.compliance_is_ceo() and public.admin_view_current() is null,
      'admin', coalesce(public.cms_is_admin(), false), 'switchView', public.admin_view_current() is not null),
    'rules', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'stops', r.stops, 'law', r.law, 'needs', r.needs, 'startsFor', r.starts_for,
      'overrideBy', r.override_by, 'isLaw', r.is_law, 'valueLabel', r.value_label, 'value', skyline_private.crule_value(r.id), 'valueLink', r.value_link, 'neverBlocks', r.never_blocks,
      'mode', (skyline_private.crule_version(r.id)).mode, 'version', (skyline_private.crule_version(r.id)).version_no, 'startedAt', skyline_private.crule_started(r.id),
      'stoppedThisMonth', (select count(*) from public.compliance_rule_events e where e.rule_id = r.id and e.at >= v_month and public.tenant_scope(e.tenant_id) and e.result in ('blocked', 'warned')),
      'overriddenThisMonth', (select count(*) from public.compliance_rule_events e where e.rule_id = r.id and e.at >= v_month and public.tenant_scope(e.tenant_id) and e.result = 'overridden'),
      'toFix', jsonb_array_length(skyline_private.crule_to_fix(r.id)),
      'waiting', (select jsonb_build_object('id', q.id, 'toMode', q.to_mode, 'by', q.asker_name, 'at', q.asked_at) from public.compliance_rule_requests q
                  where q.rule_id = r.id and q.state = 'waiting' and public.tenant_scope(q.tenant_id) limit 1)
    ) order by r.sort) from public.compliance_rules r), '[]'::jsonb),
    'waitingCount', (select count(*) from public.compliance_rule_requests q where q.state = 'waiting' and public.tenant_scope(q.tenant_id)));
end $$;

create or replace function public.compliance_rule_detail(p_rule text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.crule_guard_read();
  if not exists (select 1 from public.compliance_rules where id = p_rule) then raise exception 'Unknown compliance rule.' using errcode = '22023'; end if;
  return jsonb_build_object(
    'versions', coalesce((select jsonb_agg(jsonb_build_object('no', v.version_no, 'mode', v.mode, 'from', v.valid_from, 'by', v.approver_name, 'note', v.note, 'signed', v.signature_png is not null)
      order by v.valid_from desc, v.version_no desc) from public.compliance_rule_versions v where v.rule_id = p_rule and (v.tenant_id is null or public.tenant_scope(v.tenant_id))), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'fromMode', q.from_mode, 'toMode', q.to_mode, 'reason', q.reason, 'by', q.asker_name, 'at', q.asked_at,
      'state', q.state, 'decidedBy', q.decider_name, 'decidedAt', q.decided_at, 'note', q.note) order by q.asked_at desc)
      from public.compliance_rule_requests q where q.rule_id = p_rule and public.tenant_scope(q.tenant_id)), '[]'::jsonb),
    'toFix', skyline_private.crule_to_fix(p_rule));
end $$;

-- "Ask the CEO to approve": an Admin or RTO Manager asks for one rule's mode to change; the old version stays until the CEO signs.
create or replace function public.compliance_rule_ask(p_rule text, p_to_mode text, p_reason text, p_key uuid default null) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.compliance_rule_versions; v_id uuid;
begin
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): only an Admin or RTO Manager asks for a rule change, one waiting change per rule, never in Switch view; no configurable value.
  if not public.compliance_can_edit() and not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin or RTO Manager can ask for a rule change.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if p_key is not null then select id into v_id from public.compliance_rule_requests where asked_by = auth.uid() and client_key = p_key; if v_id is not null then return v_id; end if; end if;
  if not exists (select 1 from public.compliance_rules where id = p_rule) then raise exception 'Unknown compliance rule.' using errcode = '22023'; end if;
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): a rule based on law has no Off: it is Warn or Block; no configurable value.
  if p_to_mode is null or p_to_mode not in ('warn', 'block') then raise exception 'A rule based on law cannot be turned off: choose Warn or Block.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Write why (10 letters or more).' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('crule-ask:' || p_rule, 0));
  v := skyline_private.crule_version(p_rule);
  if v.mode = p_to_mode then raise exception 'The rule is already on %.', initcap(p_to_mode) using errcode = '22023'; end if;
  if exists (select 1 from public.compliance_rule_requests where rule_id = p_rule and state = 'waiting' and tenant_id is not distinct from public.tenant_current()) then
    raise exception 'This rule already has a change waiting for the CEO.' using errcode = '22023'; end if;
  insert into public.compliance_rule_requests(rule_id, from_mode, to_mode, reason, asked_by, asker_name, client_key)
  values (p_rule, v.mode, p_to_mode, btrim(p_reason), auth.uid(), skyline_private.crule_me(), p_key) returning id into v_id;
  return v_id;
end $$;

create or replace function public.compliance_rule_requests_waiting() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.crule_guard_read();
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'rule', q.rule_id, 'name', r.name, 'fromMode', q.from_mode, 'toMode', q.to_mode, 'reason', q.reason,
    'by', q.asker_name, 'at', q.asked_at, 'mine', q.asked_by = auth.uid(), 'toFix', jsonb_array_length(skyline_private.crule_to_fix(q.rule_id))) order by q.asked_at)
    from public.compliance_rule_requests q join public.compliance_rules r on r.id = q.rule_id where q.state = 'waiting' and public.tenant_scope(q.tenant_id)), '[]'::jsonb);
end $$;

-- The CEO signs (a new version starts now) or sends it back with a note. The person who asked cannot sign.
create or replace function public.compliance_rule_decide(p_request uuid, p_approve boolean, p_signature text default null, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare q public.compliance_rule_requests; v public.compliance_rule_versions; v_png text; v_no int;
begin
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): only the CEO signs or sends back a rule change, never the person who asked, never in Switch view; no configurable value.
  if not public.compliance_is_ceo() then raise exception 'Only the CEO can approve or send back a rule change.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into q from public.compliance_rule_requests where id = p_request and public.tenant_scope(tenant_id) for update;
  if q.id is null or q.state <> 'waiting' then raise exception 'This change is no longer waiting.' using errcode = '22023'; end if;
  if not p_approve then
    if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write why it is sent back.' using errcode = '22023'; end if;
    update public.compliance_rule_requests set state = 'sent_back', decided_by = auth.uid(), decider_name = skyline_private.crule_me(), decided_at = now(), note = btrim(p_note) where id = q.id;
    return jsonb_build_object('state', 'sent_back');
  end if;
  if q.asked_by = auth.uid() then raise exception 'You asked for this change, so someone else must sign it.' using errcode = '42501'; end if;
  v_png := coalesce(nullif(p_signature, ''), (select signature_png from public.asm_saved_signatures where user_id = auth.uid()));
  if v_png is null then raise exception 'Sign to approve: draw your signature or save one in My signature.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('crule-ask:' || q.rule_id, 0));
  v := skyline_private.crule_version(q.rule_id);
  if v.mode is distinct from q.from_mode then raise exception 'The rule changed since this was asked; ask again.' using errcode = '22023'; end if;
  select coalesce(max(version_no), 0) + 1 into v_no from public.compliance_rule_versions where rule_id = q.rule_id and tenant_id is not distinct from q.tenant_id;
  insert into public.compliance_rule_versions(tenant_id, rule_id, version_no, mode, request_id, approved_by, approver_name, signature_png, note)
  values (q.tenant_id, q.rule_id, v_no, q.to_mode, q.id, auth.uid(), skyline_private.crule_me(), v_png, nullif(btrim(coalesce(p_note, '')), ''));
  update public.compliance_rule_requests set state = 'signed', decided_by = auth.uid(), decider_name = skyline_private.crule_me(), decided_at = now(),
    signature_png = v_png, note = nullif(btrim(coalesce(p_note, '')), '') where id = q.id;
  return jsonb_build_object('state', 'signed', 'version', v_no, 'mode', q.to_mode);
end $$;

-- Blocks and overrides (the log): newest first, with filters.
create or replace function public.compliance_rule_events_list(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_q text := nullif(btrim(coalesce(p->>'q', '')), '');
begin
  perform skyline_private.crule_guard_read();
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'rule', e.rule_id, 'ruleName', r.name, 'mode', e.mode, 'action', e.action, 'kind', e.record_kind,
      'record', e.record_id, 'label', e.record_label, 'by', e.by_name, 'result', e.result, 'missing', e.missing, 'reason', e.reason) order by e.at desc)
    from (select * from public.compliance_rule_events e where public.tenant_scope(e.tenant_id)
      and (nullif(p->>'rule', '') is null or e.rule_id = p->>'rule') and (nullif(p->>'result', '') is null or e.result = p->>'result')
      and (v_q is null or e.record_label ilike '%' || v_q || '%' or e.by_name ilike '%' || v_q || '%' or e.reason ilike '%' || v_q || '%')
      order by e.at desc limit 500) e join public.compliance_rules r on r.id = e.rule_id), '[]'::jsonb);
end $$;

revoke all on function public.compliance_rule_check(text, text, text), public.compliance_rule_override(text, text, text, text), public.compliance_rules_list(),
  public.compliance_rule_detail(text), public.compliance_rule_ask(text, text, text, uuid), public.compliance_rule_requests_waiting(),
  public.compliance_rule_decide(uuid, boolean, text, text), public.compliance_rule_events_list(jsonb) from public, anon;
grant execute on function public.compliance_rule_check(text, text, text), public.compliance_rule_override(text, text, text, text), public.compliance_rules_list(),
  public.compliance_rule_detail(text), public.compliance_rule_ask(text, text, text, uuid), public.compliance_rule_requests_waiting(),
  public.compliance_rule_decide(uuid, boolean, text, text), public.compliance_rule_events_list(jsonb) to authenticated, service_role;
