-- STAFF-ATTENDANCE / SKYLINE-DESKTOP (owner 2026-12-24): staff attendance in Skyline, and the server side of the Skyline desktop app.
-- Attendance only: nothing here is read by pay schedules, timesheets, Xero or any other pay screen, and nothing here writes to them
-- (hr.time_events, the pay timesheet's punches, is untouched). Reused from HRMS: hr.staff_profiles, hr.employment.manager_id, approved
-- leave (hr.leave_requests), public holidays (hr.public_holidays), hr.settings.open_shift_flag_hours, the append-only punch pattern.
--   hr.att_settings      four switches (all off), screenshot interval, idle minutes, how long files are kept
--   hr.att_divisions / att_departments   offices and their departments
--   hr.att_rules         hours, breaks and location rule of a division, department or person, each from a date (never changed: a new row)
--   hr.att_people        a person's main division, department, other allowed divisions, "works from anywhere", each from a date
--   hr.att_days          one row per person and day, holding a copy of the rules that applied (so a later change never rewrites the day)
--   hr.att_events        punches, append only; a correction supersedes, the original stays
--   hr.att_requests      location requests and corrections, decided by the manager or an Admin
--   hr.att_devices / att_notices / att_notice_acceptances / att_activity / att_shots / att_shot_views / att_releases   the desktop app
--   hr.att_log           every settings change and decision
-- rules-register: STAFF-ATTENDANCE
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ------------------------------------------------------------------ tables
create table hr.att_settings (
 id boolean primary key default true check (id),
 attendance_on boolean not null default false,
 agent_on boolean not null default false,
 shots_on boolean not null default false,
 download_on boolean not null default false,
 shot_seconds integer not null default 300 check (shot_seconds in (300, 180, 60, 30)),
 idle_minutes integer not null default 5 check (idle_minutes between 1 and 60),
 shot_days integer not null default 30 check (shot_days between 1 and 365),
 idle_days integer not null default 90 check (idle_days between 1 and 730),
 updated_at timestamptz not null default now(),
 updated_by uuid
);
insert into hr.att_settings default values;

create table hr.att_divisions (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(btrim(name)) between 1 and 80),
 address text not null default '' check (char_length(address) <= 300),
 state text not null default 'VIC' check (state in ('VIC', 'NSW', 'ACT', 'QLD', 'SA', 'WA', 'TAS', 'NT')),
 is_active boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index att_divisions_name on hr.att_divisions(lower(btrim(name)));

create table hr.att_departments (
 id uuid primary key default gen_random_uuid(),
 division_id uuid not null references hr.att_divisions(id) on delete restrict,
 name text not null check (char_length(btrim(name)) between 1 and 80),
 manager_id uuid references hr.staff_profiles(id) on delete set null,
 is_active boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index att_departments_name on hr.att_departments(division_id, lower(btrim(name)));

create table hr.att_rules (
 id bigint generated always as identity primary key,
 scope text not null check (scope in ('division', 'department', 'person')),
 scope_id uuid not null,
 starts_on date not null,
 rules jsonb not null check (jsonb_typeof(rules) = 'object'),
 created_at timestamptz not null default clock_timestamp(),
 created_by uuid
);
create index att_rules_find on hr.att_rules(scope, scope_id, starts_on desc, id desc);

create table hr.att_people (
 id bigint generated always as identity primary key,
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 starts_on date not null,
 division_id uuid not null references hr.att_divisions(id) on delete restrict,
 department_id uuid references hr.att_departments(id) on delete restrict,
 allowed uuid[] not null default '{}',
 anywhere boolean not null default false,
 created_at timestamptz not null default clock_timestamp(),
 created_by uuid
);
create index att_people_find on hr.att_people(profile_id, starts_on desc, id desc);

create table hr.att_days (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 work_date date not null,
 division_id uuid not null references hr.att_divisions(id) on delete restrict,
 department_id uuid references hr.att_departments(id) on delete restrict,
 rules jsonb not null,
 created_at timestamptz not null default now(),
 unique (profile_id, work_date)
);

create table hr.att_devices (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
 name text not null default '' check (char_length(name) <= 120),
 os text not null default '' check (char_length(os) <= 80),
 app_version text not null default '' check (char_length(app_version) <= 40),
 recording boolean not null default false,
 linked_at timestamptz not null default now(),
 last_seen_at timestamptz,
 cancelled_at timestamptz,
 cancelled_by uuid,
 cancel_reason text not null default ''
);
create index att_devices_profile on hr.att_devices(profile_id, last_seen_at desc);

create table hr.att_events (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 day_id uuid not null references hr.att_days(id) on delete cascade,
 kind text not null check (kind in ('in', 'break_start', 'break_end', 'out', 'void')),
 break_key text check (break_key is null or char_length(break_key) between 1 and 40),
 at timestamptz not null,
 source text not null check (source in ('web', 'phone', 'desktop', 'correction')),
 place text not null default 'not_checked' check (place in ('inside', 'outside', 'anywhere', 'pending', 'not_checked')),
 place_division_id uuid references hr.att_divisions(id) on delete restrict,
 distance_m integer,
 accuracy_m integer,
 late boolean not null default false,
 client_id uuid,
 device_id uuid references hr.att_devices(id) on delete set null,
 supersedes uuid references hr.att_events(id) on delete cascade,
 reason text not null default '' check (char_length(reason) <= 500),
 recorded_by uuid,
 recorded_at timestamptz not null default clock_timestamp(),
 check (kind <> 'break_start' or break_key is not null),
 check (kind <> 'void' or supersedes is not null),
 check (supersedes is null or (source = 'correction' and supersedes <> id and char_length(btrim(reason)) > 0))
);
create index att_events_find on hr.att_events(profile_id, at, recorded_at);
create index att_events_day on hr.att_events(day_id, at, recorded_at);
create unique index att_events_once on hr.att_events(supersedes) where supersedes is not null;
create unique index att_events_client on hr.att_events(profile_id, client_id) where client_id is not null;

create table hr.att_requests (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 kind text not null check (kind in ('location', 'correction')),
 status text not null default 'pending' check (status in ('pending', 'approved', 'refused', 'cancelled')),
 work_date date not null,
 event_id uuid references hr.att_events(id) on delete cascade,
 changes jsonb not null default '[]'::jsonb,
 reason text not null check (char_length(btrim(reason)) between 5 and 500),
 created_by uuid,
 created_at timestamptz not null default now(),
 decided_by uuid,
 decided_at timestamptz,
 decision_note text not null default '' check (char_length(decision_note) <= 500)
);
create index att_requests_find on hr.att_requests(status, created_at desc);
create index att_requests_profile on hr.att_requests(profile_id, work_date);
create index att_requests_event on hr.att_requests(event_id) where event_id is not null;

create table hr.att_notices (
 version integer primary key,
 facts jsonb not null,
 lines jsonb not null,
 created_at timestamptz not null default now()
);
create table hr.att_notice_acceptances (
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 version integer not null references hr.att_notices(version) on delete restrict,
 accepted_at timestamptz not null default now(),
 primary key (profile_id, version)
);

create table hr.att_activity (
 id uuid primary key,
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 device_id uuid references hr.att_devices(id) on delete set null,
 kind text not null check (kind in ('active', 'idle')),
 started_at timestamptz not null,
 ended_at timestamptz not null,
 late boolean not null default false,
 check (ended_at >= started_at)
);
create index att_activity_find on hr.att_activity(profile_id, started_at);

create table hr.att_shots (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null,
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 device_id uuid references hr.att_devices(id) on delete set null,
 taken_at timestamptz not null,
 screen integer not null check (screen between 1 and 16),
 width integer not null default 0,
 height integer not null default 0,
 bytes integer not null default 0,
 path text not null unique,
 stored boolean not null default false,
 late boolean not null default false,
 unique (profile_id, group_id, screen)
);
create index att_shots_find on hr.att_shots(profile_id, taken_at);
create index att_shots_age on hr.att_shots(taken_at);

create table hr.att_shot_views (
 id bigint generated always as identity primary key,
 shot_id uuid not null,
 profile_id uuid not null,
 taken_at timestamptz not null,
 viewer uuid not null,
 viewer_name text not null default '',
 viewed_at timestamptz not null default now()
);
create index att_shot_views_find on hr.att_shot_views(profile_id, viewed_at desc);

create table hr.att_releases (
 id uuid primary key default gen_random_uuid(),
 version text not null unique check (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
 path text not null unique,
 filename text not null,
 bytes bigint not null default 0,
 sha256 text not null default '',
 signature text not null default '' check (char_length(signature) <= 2000),
 notes text not null default '' check (char_length(notes) <= 1000),
 ready boolean not null default false,
 is_current boolean not null default false,
 created_at timestamptz not null default now(),
 created_by uuid
);
create unique index att_releases_one_current on hr.att_releases(is_current) where is_current;

create table hr.att_log (
 id bigint generated always as identity primary key,
 actor uuid,
 profile_id uuid,
 action text not null,
 detail jsonb not null default '{}'::jsonb,
 at timestamptz not null default clock_timestamp()
);
create index att_log_find on hr.att_log(at desc);

do $$ declare t text; begin
 foreach t in array array['att_settings','att_divisions','att_departments','att_rules','att_people','att_days','att_devices','att_events','att_requests',
  'att_notices','att_notice_acceptances','att_activity','att_shots','att_shot_views','att_releases','att_log'] loop
  execute format('alter table hr.%I enable row level security', t);
  execute format('revoke all on hr.%I from public, anon, authenticated', t);
  perform public.admin_view_attach(format('hr.%I', t)::regclass);
 end loop;
end $$;

-- Punches, their log and the screenshot view log are never changed. A person's whole record may still go with the person (cascade).
create or replace function hr.att_append_only() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $fn$
begin
 if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
 -- the device of a punch may be cleared when the device row goes
 if tg_op = 'UPDATE' and tg_table_name = 'att_events' and (to_jsonb(new) - 'device_id') = (to_jsonb(old) - 'device_id') and to_jsonb(new)->>'device_id' is null then return new; end if;
 raise exception 'This record is never changed or deleted. Add a correction instead.' using errcode = '0A000';
end $fn$;
create trigger att_events_keep before update or delete on hr.att_events for each row execute function hr.att_append_only();
create trigger att_log_keep before update or delete on hr.att_log for each row execute function hr.att_append_only();
create trigger att_views_keep before update or delete on hr.att_shot_views for each row execute function hr.att_append_only();
create trigger att_rules_keep before update or delete on hr.att_rules for each row execute function hr.att_append_only();

-- ------------------------------------------------------------------ private files (no storage rule: only the Edge Functions open them)
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types) values
 ('staff-screenshots', 'staff-screenshots', false, 3145728, array['image/jpeg']),
 ('desktop-app', 'desktop-app', false, 157286400, array['application/octet-stream', 'application/x-msdownload', 'application/vnd.microsoft.portable-executable'])
on conflict (id) do nothing;

-- ------------------------------------------------------------------ small helpers
create or replace function hr.att_note(p_action text, p_profile uuid, p_detail jsonb) returns void
language sql security definer set search_path = hr, pg_temp as $fn$
 insert into hr.att_log(actor, profile_id, action, detail) values (auth.uid(), p_profile, p_action, coalesce(p_detail, '{}'::jsonb));
$fn$;

create or replace function hr.att_real_person() returns void
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
begin
 if public.admin_view_current() is not null then
  raise exception 'Switch view: attendance can only be changed by the person themselves. Go Back to admin.' using errcode = '42501';
 end if;
end $fn$;

create or replace function hr.att_uuid(p text) returns uuid language plpgsql immutable set search_path = pg_catalog, pg_temp as $fn$
begin return nullif(btrim(p), '')::uuid; exception when others then raise exception 'That choice is not valid.' using errcode = '22023'; end $fn$;

-- Metres between two map points.
create or replace function hr.att_metres(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) returns integer
language sql immutable set search_path = pg_catalog, pg_temp as $fn$
 select round(2 * 6371000 * asin(least(1, sqrt(power(sin(radians(b_lat - a_lat) / 2), 2) + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))))::integer;
$fn$;

-- The person's division, department and location settings on a date (the main division is the oldest active one until an Admin chooses).
create or replace function hr.att_person_on(p_profile uuid, p_date date) returns table(division_id uuid, department_id uuid, allowed uuid[], anywhere boolean)
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select coalesce(x.division_id, (select d.id from hr.att_divisions d where d.is_active order by d.created_at, d.id limit 1)), x.department_id, coalesce(x.allowed, '{}'), coalesce(x.anywhere, false)
 from (select 1) one left join lateral (select * from hr.att_people a where a.profile_id = p_profile and a.starts_on <= p_date order by a.starts_on desc, a.id desc limit 1) x on true;
$fn$;

create or replace function hr.att_scope_rules(p_scope text, p_id uuid, p_date date) returns jsonb
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select coalesce((select r.rules from hr.att_rules r where r.scope = p_scope and r.scope_id = p_id and r.starts_on <= p_date order by r.starts_on desc, r.id desc limit 1), '{}'::jsonb);
$fn$;

-- The rules of a day: the division's, then what the department changes, then what the person changes.
create or replace function hr.att_rules_for(p_profile uuid, p_date date) returns jsonb
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select hr.att_scope_rules('division', p.division_id, p_date) || hr.att_scope_rules('department', p.department_id, p_date) || hr.att_scope_rules('person', p_profile, p_date)
 from hr.att_person_on(p_profile, p_date) p;
$fn$;

create or replace function hr.att_tz(p_division uuid) returns text
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select coalesce((select r.rules->>'timeZone' from hr.att_rules r where r.scope = 'division' and r.scope_id = p_division and r.starts_on <= (now() at time zone 'Australia/Melbourne')::date
  order by r.starts_on desc, r.id desc limit 1), hr.tz());
$fn$;
create or replace function hr.att_person_tz(p_profile uuid) returns text
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select hr.att_tz((select p.division_id from hr.att_person_on(p_profile, (now() at time zone 'Australia/Melbourne')::date) p));
$fn$;

-- Admin, the person's manager (hr.employment), or the manager of the department they are in.
create or replace function hr.att_oversees(p_profile uuid) returns boolean
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select hr.is_admin() or (hr.me_profile() is not null and hr.me_profile() <> p_profile and (hr.manages(p_profile) or exists (
  select 1 from hr.att_person_on(p_profile, (now() at time zone 'Australia/Melbourne')::date) x join hr.att_departments d on d.id = x.department_id
  where d.manager_id = hr.me_profile() and d.is_active)));
$fn$;
create or replace function hr.att_is_manager() returns boolean
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select hr.me_profile() is not null and (exists (select 1 from hr.employment e where e.manager_id = hr.me_profile())
  or exists (select 1 from hr.att_departments d where d.manager_id = hr.me_profile() and d.is_active));
$fn$;
create or replace function hr.att_must_see(p_profile uuid) returns void
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 if p_profile is null or not (coalesce(hr.me_profile() = p_profile, false) or coalesce(hr.att_oversees(p_profile), false)) then
  raise exception 'You can only see your own attendance and your team''s.' using errcode = '42501';
 end if;
end $fn$;

-- ------------------------------------------------------------------ punches that count, state and the day
create or replace function hr.att_effective(p_day uuid) returns setof hr.att_events
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select e.* from hr.att_events e where e.day_id = p_day and e.kind <> 'void' and not exists (select 1 from hr.att_events s where s.supersedes = e.id)
 order by e.at, case e.kind when 'break_end' then 0 else 1 end, e.recorded_at, e.id;
$fn$;

-- out / in / break now. A day left open longer than the HR setting (14 hours) is "missing": it stays flagged and a new day may start.
create or replace function hr.att_state(p_profile uuid, p_at timestamptz default clock_timestamp()) returns table(state text, day_id uuid, since timestamptz, break_key text, missing_day uuid)
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
declare e hr.att_events; v_in timestamptz;
begin
 select x.* into e from hr.att_events x where x.profile_id = p_profile and x.kind <> 'void' and x.at <= p_at
   and not exists (select 1 from hr.att_events s where s.supersedes = x.id)
  order by x.at desc, case x.kind when 'break_end' then 0 else 1 end desc, x.recorded_at desc limit 1;
 if e.id is null or e.kind = 'out' then state := 'out'; since := e.at; day_id := e.day_id; return next; return; end if;
 select max(x.at) into v_in from hr.att_effective(e.day_id) x where x.kind = 'in' and x.at <= p_at;
 if p_at - coalesce(v_in, e.at) > make_interval(hours => coalesce((select s.open_shift_flag_hours from hr.settings s where s.id), 14)) then
  state := 'out'; missing_day := e.day_id; return next; return;
 end if;
 state := case when e.kind = 'break_start' then 'break' else 'in' end; day_id := e.day_id; since := e.at; break_key := case when e.kind = 'break_start' then e.break_key end;
 return next;
end $fn$;

create or replace function hr.att_sequence_ok(p_day uuid) returns boolean
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
declare r record; s text := 'out'; v_last timestamptz;
begin
 for r in select * from hr.att_effective(p_day) loop
  if not ((s = 'out' and r.kind = 'in') or (s = 'in' and r.kind in ('break_start', 'out')) or (s = 'break' and r.kind = 'break_end')) then return false; end if;
  if v_last is not null and r.at < v_last then return false; end if;
  s := case r.kind when 'in' then 'in' when 'break_end' then 'in' when 'break_start' then 'break' else 'out' end; v_last := r.at;
 end loop;
 return true;
end $fn$;

-- Minutes [a, b) of activity of one kind inside a working stretch.
create or replace function hr.att_day_json(p_day uuid) returns jsonb
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
declare v_now timestamptz := clock_timestamp(); d hr.att_days; r record; v_tz text; v_segments jsonb := '[]'; v_from timestamptz; v_state text := 'out'; v_break text; v_first timestamptz; v_last timestamptz;
 v_net numeric := 0; v_breaks numeric := 0; v_active numeric := 0; v_idle numeric := 0; v_end timestamptz; v_missing boolean := false; v_open boolean := false; v_open_in timestamptz;
 b jsonb; v_over integer; v_start timestamptz; v_late boolean := false; v_act numeric; v_idl numeric; v_places jsonb := '[]'; v_pending boolean; v_flag text[] := '{}'; v_has boolean;
begin
 select * into d from hr.att_days where id = p_day;
 if d.id is null then return null; end if;
 v_tz := coalesce(d.rules->>'timeZone', hr.tz());
 for r in select * from hr.att_effective(p_day) union all
   select null, d.profile_id, d.id, 'now', null, v_now, 'web', 'not_checked', null, null, null, false, null, null, null, '', null, v_now loop
  if r.kind = 'now' then
   exit when v_state = 'out';
   if v_now - v_open_in > make_interval(hours => coalesce((select s.open_shift_flag_hours from hr.settings s where s.id), 14)) then
    -- never guessed: the time after the last known punch is not counted
    v_missing := true;
    v_segments := v_segments || jsonb_build_object('kind', 'unknown', 'from', v_from, 'to', null, 'minutes', null);
    exit;
   end if;
   v_open := true;
  end if;
  if v_state in ('in', 'break') and r.at >= v_from then
   if v_state = 'in' then
    v_net := v_net + extract(epoch from r.at - v_from);
    select coalesce(sum(extract(epoch from least(a.ended_at, r.at) - greatest(a.started_at, v_from))) filter (where a.kind = 'active'), 0),
           coalesce(sum(extract(epoch from least(a.ended_at, r.at) - greatest(a.started_at, v_from))) filter (where a.kind = 'idle'), 0) into v_act, v_idl
      from hr.att_activity a where a.profile_id = d.profile_id and a.started_at < r.at and a.ended_at > v_from;
    v_active := v_active + v_act; v_idle := v_idle + v_idl;
    v_segments := v_segments || jsonb_build_object('kind', 'work', 'from', v_from, 'to', r.at, 'open', r.kind = 'now', 'minutes', floor(extract(epoch from r.at - v_from) / 60));
   else
    select x into b from jsonb_array_elements(coalesce(d.rules->'breaks', '[]'::jsonb)) x where x->>'key' = v_break limit 1;
    v_breaks := v_breaks + extract(epoch from r.at - v_from);
    v_over := greatest(0, floor(extract(epoch from r.at - v_from) / 60)::integer - coalesce((b->>'minutes')::integer, 0));
    v_segments := v_segments || jsonb_build_object('kind', 'break', 'name', coalesce(b->>'name', 'Break'), 'breakKey', v_break, 'from', v_from, 'to', r.at, 'open', r.kind = 'now',
      'minutes', floor(extract(epoch from r.at - v_from) / 60), 'allowed', (b->>'minutes')::integer, 'overBy', case when b is null then 0 else v_over end);
   end if;
  end if;
  exit when r.kind = 'now';
  if r.kind = 'in' then v_first := coalesce(v_first, r.at); v_open_in := r.at; v_last := null; end if;
  if r.kind = 'out' then v_last := r.at; end if;
  if r.kind in ('in', 'out') then
   select exists (select 1 from hr.att_requests q where q.event_id = r.id and q.status = 'pending') into v_pending;
   v_places := v_places || jsonb_build_object('kind', r.kind, 'at', r.at, 'distance', r.distance_m, 'accuracy', r.accuracy_m, 'division', (select n.name from hr.att_divisions n where n.id = r.place_division_id),
     'place', case when r.place <> 'pending' then r.place else (select case q.status when 'approved' then 'approved' when 'refused' then 'refused' else 'pending' end from hr.att_requests q where q.event_id = r.id order by q.created_at desc limit 1) end);
   if r.place = 'outside' then v_flag := array_append(v_flag, 'outside'); end if;
   if v_pending then v_flag := array_append(v_flag, 'location_waiting'); end if;
  end if;
  if r.late then v_flag := array_append(v_flag, 'sent_late'); end if;
  if r.source = 'correction' then v_flag := array_append(v_flag, 'corrected'); end if;
  v_state := case r.kind when 'in' then 'in' when 'break_end' then 'in' when 'break_start' then 'break' else 'out' end;
  v_break := case when r.kind = 'break_start' then r.break_key end; v_from := r.at;
 end loop;
 v_start := ((d.work_date::text || ' ' || coalesce(d.rules->>'start', '09:00'))::timestamp at time zone v_tz);
 if v_first is not null and coalesce(d.rules->'workDays', '[]'::jsonb) @> to_jsonb(extract(isodow from d.work_date)::integer)
   and v_first >= v_start + make_interval(mins => coalesce((d.rules->>'lateMinutes')::integer, 0) + 1) then v_late := true; v_flag := array_append(v_flag, 'late'); end if;
 if v_missing then v_flag := array_append(v_flag, 'missing_out'); end if;
 v_has := exists (select 1 from hr.att_activity a where a.profile_id = d.profile_id and a.started_at < coalesce(v_last, v_now) and a.ended_at > v_first);
 return jsonb_build_object('dayId', d.id, 'date', d.work_date, 'timeZone', v_tz, 'divisionId', d.division_id, 'departmentId', d.department_id,
  'division', (select n.name from hr.att_divisions n where n.id = d.division_id), 'department', (select n.name from hr.att_departments n where n.id = d.department_id),
  'start', d.rules->>'start', 'finish', d.rules->>'finish', 'firstIn', v_first, 'lastOut', v_last, 'open', v_open, 'missing', v_missing, 'late', v_late,
  'lateBy', case when v_late then floor(extract(epoch from v_first - v_start) / 60)::integer end,
  'netMinutes', floor(v_net / 60)::integer, 'breakMinutes', floor(v_breaks / 60)::integer,
  'activeMinutes', case when v_has then floor(v_active / 60)::integer end, 'idleMinutes', case when v_has then floor(v_idle / 60)::integer end,
  'activityPercent', case when v_has and v_net >= 60 then least(100, round(100 * v_active / v_net))::integer end,
  'segments', v_segments, 'places', v_places, 'flags', to_jsonb(array(select distinct f from unnest(v_flag) f order by f)));
end $fn$;

-- Was the person working (punched in, not on a break) at this moment? Screenshots and activity are only taken then.
create or replace function hr.att_working_at(p_profile uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = hr, pg_temp as $fn$ select s.state = 'in' from hr.att_state(p_profile, p_at) s; $fn$;

-- ------------------------------------------------------------------ the recording notice
create or replace function hr.att_notice_sync() returns integer
language plpgsql security definer set search_path = hr, pg_temp as $fn$
declare s hr.att_settings; v_facts jsonb; v_last hr.att_notices; v_every text; v_version integer;
begin
 select * into s from hr.att_settings where id;
 v_facts := jsonb_build_object('shotSeconds', s.shot_seconds, 'idleMinutes', s.idle_minutes, 'shotDays', s.shot_days, 'idleDays', s.idle_days);
 select * into v_last from hr.att_notices order by version desc limit 1;
 if v_last.version is not null and v_last.facts = v_facts then return v_last.version; end if;
 v_every := case s.shot_seconds when 300 then '5 minutes' when 180 then '3 minutes' when 60 then 'minute' else '30 seconds' end;
 v_version := coalesce(v_last.version, 0) + 1;
 insert into hr.att_notices(version, facts, lines) values (v_version, v_facts, jsonb_build_array(
  jsonb_build_object('title', 'When', 'text', 'Only on the computer where you use the Skyline app, and only while you are punched in. Recording stops on every break and when you punch out. A red dot and the word Recording show in the tray while it runs.'),
  jsonb_build_object('title', 'Screenshots', 'text', 'A picture of all your screens every ' || v_every || ' while you are working. None while you are idle. The Skyline window itself appears black, so student records are not in the pictures. Anything else on your screens is.'),
  jsonb_build_object('title', 'Active and idle time', 'text', 'Whether the mouse or keyboard was used, and idle after ' || s.idle_minutes || ' minute' || case when s.idle_minutes = 1 then '' else 's' end || ' without either. Never which keys you press, what you type or which programs you use.'),
  jsonb_build_object('title', 'Your location', 'text', 'Checked when you punch in and when you punch out only. Skyline keeps how far you were from the office, not where you were.'),
  jsonb_build_object('title', 'Who sees it', 'text', 'You, your manager, and Admin and HR. Every time someone opens a screenshot it is logged.'),
  jsonb_build_object('title', 'How long it is kept', 'text', 'Screenshots ' || s.shot_days || ' days, active and idle time ' || s.idle_days || ' days, then deleted. Everything is stored in Sydney, Australia. Your punch times are kept as your attendance record.'),
  jsonb_build_object('title', 'Your choice', 'text', 'If you do not accept, the app records nothing and you can still punch in and out on the website.')));
 return v_version;
end $fn$;
select hr.att_notice_sync();

create or replace function hr.att_accepted(p_profile uuid) returns boolean
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select exists (select 1 from hr.att_notice_acceptances a where a.profile_id = p_profile and a.version = (select max(version) from hr.att_notices));
$fn$;

-- ------------------------------------------------------------------ status: the same answer for the website, a phone and the tray
create or replace function hr.att_status(p_profile uuid) returns jsonb
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
declare s hr.att_settings; st record; v_tz text := hr.att_person_tz(p_profile); v_today date; v_day uuid; v_rules jsonb; v_breaks jsonb;
begin
 select * into s from hr.att_settings where id;
 if not s.attendance_on then return jsonb_build_object('on', false, 'serverNow', now()); end if;
 select * into st from hr.att_state(p_profile);
 v_today := (now() at time zone v_tz)::date;
 -- an open day (also one that began before midnight), else today's
 v_day := case when st.state <> 'out' then st.day_id else (select d.id from hr.att_days d where d.profile_id = p_profile and d.work_date = v_today) end;
 v_rules := coalesce((select d.rules from hr.att_days d where d.id = v_day), hr.att_rules_for(p_profile, v_today));
 select coalesce(jsonb_agg(jsonb_build_object('key', b->>'key', 'name', b->>'name', 'start', b->>'start', 'minutes', (b->>'minutes')::integer, 'times', (b->>'times')::integer,
   'used', (select count(*) from hr.att_effective(v_day) e where e.kind = 'break_start' and e.break_key = b->>'key')) order by b->>'start', n), '[]'::jsonb) into v_breaks
  from jsonb_array_elements(coalesce(v_rules->'breaks', '[]'::jsonb)) with ordinality x(b, n) where coalesce((b->>'on')::boolean, true);
 return jsonb_build_object('on', true, 'profileId', p_profile, 'name', (select hr.staff_name(p) from hr.staff_profiles p where p.id = p_profile),
  'state', st.state, 'since', st.since, 'breakKey', st.break_key, 'breaks', v_breaks, 'timeZone', v_tz, 'today', v_today,
  'division', (select d.name from hr.att_divisions d where d.id = (select x.division_id from hr.att_person_on(p_profile, v_today) x)),
  'day', hr.att_day_json(v_day),
  'missing', coalesce((select jsonb_agg(d.work_date order by d.work_date desc) from hr.att_days d where d.profile_id = p_profile and d.work_date >= v_today - 31
     and d.id is distinct from case when st.state <> 'out' then st.day_id end
     and (select e.kind from hr.att_effective(d.id) e order by e.at desc, e.recorded_at desc limit 1) is distinct from 'out'
     and exists (select 1 from hr.att_effective(d.id))), '[]'::jsonb),
  'serverNow', now());
end $fn$;

-- ------------------------------------------------------------------ location
-- place: inside / outside / anywhere / unknown / blocked, the office it was measured from and the distance. The point itself is never stored.
create or replace function hr.att_place(p_profile uuid, p_date date, p_lat double precision, p_lng double precision, p_accuracy double precision)
returns table(place text, division_id uuid, distance integer, message text)
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
declare p record; v_best record; v_rules jsonb;
begin
 select * into p from hr.att_person_on(p_profile, p_date);
 if p.anywhere then place := 'anywhere'; return next; return; end if;
 if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
  place := 'unknown'; message := 'Your device did not give a location.'; return next; return;
 end if;
 select x.id, x.name, x.ru, hr.att_metres(p_lat, p_lng, (x.ru->>'lat')::double precision, (x.ru->>'lng')::double precision) as m into v_best
  from (select d.id, d.name, hr.att_scope_rules('division', d.id, p_date) ru from hr.att_divisions d where d.is_active and (d.id = p.division_id or d.id = any (p.allowed))) x
  where x.ru ? 'lat' order by 4 limit 1;
 if v_best.id is null then place := 'unknown'; message := 'Your office is not set up yet. Ask an Admin.'; return next; return; end if;
 division_id := v_best.id; distance := v_best.m; v_rules := v_best.ru;
 if coalesce(p_accuracy, 1e9) > (v_rules->>'radius')::double precision then
  place := 'unknown'; message := 'Your device''s location is only accurate to ' || case when p_accuracy is null then 'an unknown distance' else round(p_accuracy)::text || ' m' end || '. ' || v_best.name || ' needs ' || (v_rules->>'radius') || ' m or better.'; return next; return;
 end if;
 if v_best.m <= (v_rules->>'radius')::integer then place := 'inside'; return next; return; end if;
 if v_rules->>'outside' = 'flag' then place := 'outside'; return next; return; end if;
 place := 'blocked'; message := 'You are ' || v_best.m || ' m from ' || v_best.name || '. You can punch in and out within ' || (v_rules->>'radius') || ' m of the office.'; return next;
end $fn$;

-- ------------------------------------------------------------------ the punch
-- Every punch of every surface goes through here. p_age: seconds ago the desktop app took it while offline (0 = now); the server's clock
-- sets the time. A punch that cannot be taken is answered with refused + message (nothing saved); one sent late that no longer fits goes
-- to the manager as a correction request, so it is never lost and never guessed.
create or replace function hr.att_punch_do(p_profile uuid, p_kind text, p_break text, p_source text, p_lat double precision, p_lng double precision, p_accuracy double precision,
  p_client uuid, p_age integer, p_reason text, p_device uuid) returns jsonb
language plpgsql security definer set search_path = hr, pg_temp as $fn$
declare s hr.att_settings; st record; pl record; v_at timestamptz; v_late boolean := coalesce(p_age, 0) > 60; v_tz text; v_date date; d hr.att_days; b jsonb; v_used integer; v_event uuid; v_refuse text; v_code text;
 v_reason text := left(btrim(coalesce(p_reason, '')), 500); v_place text := 'not_checked'; v_last timestamptz; p record;
begin
 select * into s from hr.att_settings where id;
 if not s.attendance_on then raise exception 'Attendance is not switched on.' using errcode = '42501'; end if;
 if p_kind not in ('in', 'out', 'break_start', 'break_end') then raise exception 'Unknown punch.' using errcode = '22023'; end if;
 if coalesce(p_age, 0) not between 0 and 86400 then raise exception 'This punch is too old to send. Ask for a correction instead.' using errcode = '22023'; end if;
 if not exists (select 1 from hr.staff_profiles x where x.id = p_profile and x.status = 'active') then raise exception 'Only an active employee can do this.' using errcode = '42501'; end if;
 select null::uuid as division_id, null::integer as distance into pl;
 perform pg_advisory_xact_lock(hashtextextended('att:' || p_profile, 0));
 if p_client is not null and exists (select 1 from hr.att_events e where e.profile_id = p_profile and e.client_id = p_client) then return hr.att_status(p_profile) || jsonb_build_object('repeated', true); end if;
 v_at := clock_timestamp() - make_interval(secs => coalesce(p_age, 0));
 v_tz := hr.att_person_tz(p_profile);
 select * into st from hr.att_state(p_profile, v_at + interval '1 second');
 select max(e.at) into v_last from hr.att_events e where e.profile_id = p_profile and e.kind <> 'void' and not exists (select 1 from hr.att_events x where x.supersedes = e.id);
 if v_late and v_last is not null and v_at < v_last then v_code := 'late'; v_refuse := 'A later punch is already recorded.';
 elsif p_kind = 'in' and st.state <> 'out' then v_code := 'state'; v_refuse := 'You are already punched in.';
 elsif p_kind = 'out' and st.state = 'out' then v_code := 'state'; v_refuse := case when st.missing_day is not null then 'Your last punch out is missing. Ask for a correction for that day.' else 'You are not punched in.' end;
 elsif p_kind = 'break_start' and st.state = 'break' then v_code := 'state'; v_refuse := 'You are already on a break.';
 elsif p_kind = 'break_start' and st.state = 'out' then v_code := 'state'; v_refuse := 'Punch in first.';
 elsif p_kind = 'break_end' and st.state <> 'break' then v_code := 'state'; v_refuse := 'You are not on a break.'; end if;

 if v_refuse is null and p_kind <> 'in' then select * into d from hr.att_days x where x.id = st.day_id; end if;
 if v_refuse is null and p_kind = 'break_start' then
  select x into b from jsonb_array_elements(coalesce(d.rules->'breaks', '[]'::jsonb)) x where x->>'key' = p_break and coalesce((x->>'on')::boolean, true) limit 1;
  if b is null then v_code := 'break'; v_refuse := 'That break is not available today.';
  else
   select count(*) into v_used from hr.att_effective(d.id) e where e.kind = 'break_start' and e.break_key = p_break;
   if v_used >= (b->>'times')::integer then v_code := 'break'; v_refuse := 'You have taken ' || (b->>'name') || ' ' || case (b->>'times')::integer when 1 then 'once' else (b->>'times') || ' times' end || ' today, which is the most allowed.'; end if;
  end if;
 end if;
 if v_refuse is null and p_kind in ('in', 'out') then
  v_date := (v_at at time zone v_tz)::date;
  select * into pl from hr.att_place(p_profile, v_date, p_lat, p_lng, p_accuracy);
  v_place := pl.place;
  if v_place = 'blocked' then v_code := 'outside'; v_refuse := pl.message;
  elsif v_place = 'unknown' then
   if char_length(v_reason) >= 5 then v_place := 'pending'; else v_code := 'location'; v_refuse := pl.message || ' Turn on location and try again, or send a request with a reason to your manager.'; end if;
  end if;
 end if;
 if v_refuse is not null then
  if v_late then
   v_date := (v_at at time zone v_tz)::date;
   insert into hr.att_requests(profile_id, kind, work_date, changes, reason, created_by) values (p_profile, 'correction', v_date,
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('action', 'add', 'kind', p_kind, 'breakKey', p_break, 'at', v_at))), 'Punched in the desktop app without a connection and sent late. ' || v_refuse, null);
   return hr.att_status(p_profile) || jsonb_build_object('refused', 'request', 'message', 'This punch was sent late and did not fit. Your manager has been asked to check it.');
  end if;
  return hr.att_status(p_profile) || jsonb_build_object('refused', v_code, 'message', v_refuse);
 end if;

 if p_kind = 'in' then
  select * into d from hr.att_days x where x.profile_id = p_profile and x.work_date = v_date;
  if d.id is null then
   select * into p from hr.att_person_on(p_profile, v_date);
   insert into hr.att_days(profile_id, work_date, division_id, department_id, rules) values (p_profile, v_date, p.division_id, p.department_id, hr.att_rules_for(p_profile, v_date)) returning * into d;
  end if;
 end if;
 -- punching out on a break ends the break at that moment
 if p_kind = 'out' and st.state = 'break' then
  insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, late, device_id, recorded_by) values (p_profile, d.id, 'break_end', st.break_key, v_at, p_source, v_late, p_device, auth.uid());
 end if;
 insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, place, place_division_id, distance_m, accuracy_m, late, client_id, device_id, recorded_by)
  values (p_profile, d.id, p_kind, case p_kind when 'break_start' then p_break when 'break_end' then st.break_key end, v_at, p_source, v_place, pl.division_id, pl.distance,
   case when p_kind in ('in', 'out') and p_accuracy < 1e6 then round(p_accuracy)::integer end, v_late, p_client, p_device, auth.uid()) returning id into v_event;
 if v_place = 'pending' then
  insert into hr.att_requests(profile_id, kind, work_date, event_id, reason, created_by) values (p_profile, 'location', d.work_date, v_event, v_reason, auth.uid());
 end if;
 -- recording stops with the punch: a stretch of activity never runs past it
 if p_kind in ('out', 'break_start') then update hr.att_activity a set ended_at = greatest(a.started_at, v_at) where a.profile_id = p_profile and a.ended_at > v_at; end if;
 return hr.att_status(p_profile);
end $fn$;

-- ------------------------------------------------------------------ staff functions
create or replace function public.hr_att_me() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.me_profile(); s hr.att_settings; n hr.att_notices;
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 select * into s from hr.att_settings where id;
 if v is null then return jsonb_build_object('on', false, 'staff', false, 'downloadOn', s.download_on and hr.is_admin()); end if;
 select * into n from hr.att_notices order by version desc limit 1;
 return hr.att_status(v) || jsonb_build_object('staff', true, 'agentOn', s.attendance_on and s.agent_on, 'shotsOn', s.attendance_on and s.agent_on and s.shots_on, 'downloadOn', s.download_on,
  'isManager', hr.att_is_manager(), 'isAdmin', hr.is_admin(),
  'notice', jsonb_build_object('version', n.version, 'lines', n.lines, 'date', n.created_at, 'acceptedAt', (select a.accepted_at from hr.att_notice_acceptances a where a.profile_id = v and a.version = n.version)),
  'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'hash', d.token_hash, 'name', d.name, 'version', d.app_version, 'lastSeenAt', d.last_seen_at, 'recording', d.recording and d.last_seen_at > now() - interval '90 seconds') order by d.last_seen_at desc nulls last)
    from hr.att_devices d where d.profile_id = v and d.cancelled_at is null), '[]'::jsonb),
  'waiting', (select count(*) from hr.att_requests q where q.status = 'pending' and q.profile_id <> v and hr.att_oversees(q.profile_id)));
end $fn$;

create or replace function public.hr_att_punch(p_kind text, p_break text default null, p_lat double precision default null, p_lng double precision default null, p_accuracy double precision default null,
  p_reason text default null, p_client uuid default null, p_phone boolean default false) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.require_me();
begin
 perform hr.att_real_person();
 return hr.att_punch_do(v, p_kind, p_break, case when p_phone then 'phone' else 'web' end, p_lat, p_lng, p_accuracy, p_client, 0, p_reason, null);
end $fn$;

create or replace function public.hr_att_notice_accept(p_version integer) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.require_me();
begin
 perform hr.att_real_person();
 if p_version is distinct from (select max(version) from hr.att_notices) then raise exception 'The notice has changed. Read the new one first.' using errcode = '22023'; end if;
 insert into hr.att_notice_acceptances(profile_id, version) values (v, p_version) on conflict do nothing;
 return public.hr_att_me();
end $fn$;

-- The desktop app makes its own secret and keeps it in Windows; the signed-in website hands over only its SHA-256 fingerprint.
create or replace function public.hr_att_device_link(p_hash text, p_name text, p_os text, p_version text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.require_me(); s hr.att_settings; d hr.att_devices;
begin
 perform hr.att_real_person();
 select * into s from hr.att_settings where id;
 if not (s.attendance_on and s.agent_on) then raise exception 'The desktop agent is not switched on.' using errcode = '42501'; end if;
 if coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'This computer could not be linked.' using errcode = '22023'; end if;
 if not hr.att_accepted(v) then raise exception 'Read and accept what is recorded first.' using errcode = '42501'; end if;
 select * into d from hr.att_devices where token_hash = p_hash for update;
 if d.id is not null and d.cancelled_at is not null then return jsonb_build_object('linked', false, 'reason', 'cancelled'); end if;
 if d.id is not null and d.profile_id <> v then
  -- another person signed in on this computer: the first link ends, the app makes a new secret and is linked again
  update hr.att_devices set cancelled_at = now(), cancelled_by = auth.uid(), recording = false, cancel_reason = 'Another person signed in on this computer' where id = d.id;
  perform hr.att_note('device_changed_person', d.profile_id, jsonb_build_object('device', d.name));
  return jsonb_build_object('linked', false, 'reason', 'changed');
 end if;
 if d.id is null then
  if (select count(*) from hr.att_devices x where x.profile_id = v and x.linked_at > now() - interval '1 day') >= 20 then raise exception 'Too many computers linked today. Try again tomorrow.' using errcode = '22023'; end if;
  insert into hr.att_devices(profile_id, token_hash, name, os, app_version) values (v, p_hash, left(coalesce(p_name, ''), 120), left(coalesce(p_os, ''), 80), left(coalesce(p_version, ''), 40)) returning * into d;
  perform hr.att_note('device_linked', v, jsonb_build_object('device', d.name));
 end if;
 return jsonb_build_object('linked', true, 'deviceId', d.id);
end $fn$;

-- One day in full: the timeline, activity, screenshots (no addresses: opening one goes through attendance-files) and the original times.
create or replace function public.hr_att_day(p_profile uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_profile uuid := coalesce(p_profile, hr.me_profile()); v_day uuid; v_from timestamptz; v_to timestamptz; v_tz text; v_json jsonb;
begin
 perform hr.att_must_see(v_profile);
 select d.id into v_day from hr.att_days d where d.profile_id = v_profile and d.work_date = p_date;
 v_json := hr.att_day_json(v_day);
 v_tz := coalesce(v_json->>'timeZone', hr.att_person_tz(v_profile));
 select min(e.at), max(e.at) into v_from, v_to from hr.att_events e where e.day_id = v_day;
 if coalesce((v_json->>'open')::boolean, false) then v_to := now(); end if;
 v_from := coalesce(v_from, p_date::timestamp at time zone v_tz); v_to := greatest(coalesce(v_to, v_from), v_from);
 return jsonb_build_object('profileId', v_profile, 'name', (select hr.staff_name(p) from hr.staff_profiles p where p.id = v_profile), 'date', p_date, 'timeZone', v_tz, 'day', v_json,
  'mine', coalesce(v_profile = hr.me_profile(), false), 'canDecide', coalesce(hr.att_oversees(v_profile), false) and v_profile is distinct from hr.me_profile(),
  'leave', (select t.name from hr.leave_requests l join hr.leave_types t on t.id = l.leave_type_id where l.profile_id = v_profile and l.status = 'approved' and p_date between l.start_date and l.end_date limit 1),
  'breaks', coalesce((select d.rules->'breaks' from hr.att_days d where d.id = v_day), hr.att_rules_for(v_profile, p_date)->'breaks', '[]'::jsonb),
  'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'breakKey', e.break_key, 'at', e.at, 'source', e.source, 'late', e.late, 'reason', e.reason, 'recordedAt', e.recorded_at,
      'replaces', e.supersedes, 'counts', e.kind <> 'void' and not exists (select 1 from hr.att_events x where x.supersedes = e.id)) order by e.at, e.recorded_at) from hr.att_events e where e.day_id = v_day), '[]'::jsonb),
  'activity', coalesce((select jsonb_agg(jsonb_build_object('kind', a.kind, 'from', greatest(a.started_at, v_from), 'to', least(a.ended_at, v_to)) order by a.started_at)
      from hr.att_activity a where v_day is not null and a.profile_id = v_profile and a.started_at < v_to and a.ended_at > v_from), '[]'::jsonb),
  'shots', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'group', x.group_id, 'at', x.taken_at, 'screen', x.screen, 'late', x.late) order by x.taken_at, x.screen)
      from hr.att_shots x where v_day is not null and x.profile_id = v_profile and x.stored and x.taken_at between v_from and v_to), '[]'::jsonb),
  'requests', coalesce((select jsonb_agg(hr.att_request_json(q) order by q.created_at desc) from hr.att_requests q where q.profile_id = v_profile and q.work_date = p_date), '[]'::jsonb));
end $fn$;

create or replace function hr.att_request_json(q hr.att_requests) returns jsonb
language sql stable security definer set search_path = public, hr, pg_temp as $fn$
 select jsonb_build_object('id', q.id, 'profileId', q.profile_id, 'name', (select hr.staff_name(p) from hr.staff_profiles p where p.id = q.profile_id), 'kind', q.kind, 'status', q.status, 'date', q.work_date,
  'timeZone', coalesce((select d.rules->>'timeZone' from hr.att_days d where d.profile_id = q.profile_id and d.work_date = q.work_date), hr.att_person_tz(q.profile_id)),
  'event', (select jsonb_build_object('kind', e.kind, 'at', e.at) from hr.att_events e where e.id = q.event_id),
  'changes', (select coalesce(jsonb_agg(c || jsonb_build_object('was', (select e.at from hr.att_events e where e.id::text = c->>'eventId'), 'wasKind', (select e.kind from hr.att_events e where e.id::text = c->>'eventId'))), '[]'::jsonb) from jsonb_array_elements(q.changes) c),
  'reason', q.reason, 'createdAt', q.created_at, 'decidedAt', q.decided_at, 'note', q.decision_note,
  'decidedBy', coalesce((select u.name from public.cms_users u where u.auth_user_id = q.decided_by limit 1), (select hr.staff_name(p) from hr.staff_profiles p where p.auth_user_id = q.decided_by limit 1)));
$fn$;

create or replace function public.hr_att_month(p_profile uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_profile uuid := coalesce(p_profile, hr.me_profile()); v_from date := date_trunc('month', p_month)::date; v_state text; v_tz text;
begin
 perform hr.att_must_see(v_profile);
 v_tz := hr.att_person_tz(v_profile);
 select d.state into v_state from hr.att_divisions d where d.id = (select x.division_id from hr.att_person_on(v_profile, v_from) x);
 return jsonb_build_object('profileId', v_profile, 'name', (select hr.staff_name(p) from hr.staff_profiles p where p.id = v_profile), 'month', v_from, 'timeZone', v_tz, 'days', (
  select jsonb_agg(jsonb_build_object('date', g.d, 'day', hr.att_day_json((select x.id from hr.att_days x where x.profile_id = v_profile and x.work_date = g.d)) - 'segments' - 'places',
    'leave', (select t.name from hr.leave_requests l join hr.leave_types t on t.id = l.leave_type_id where l.profile_id = v_profile and l.status = 'approved' and g.d between l.start_date and l.end_date limit 1),
    'holiday', (select h.name from hr.public_holidays h where h.holiday_date = g.d and h.state = coalesce(v_state, 'VIC') and h.status = 'confirmed' and not h.is_optional limit 1)) order by g.d)
  from (select v_from + n as d from generate_series(0, (v_from + interval '1 month')::date - v_from - 1) n) g));
end $fn$;

-- ------------------------------------------------------------------ requests: location and corrections
create or replace function public.hr_att_correction(p_profile uuid, p_date date, p_changes jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_profile uuid := coalesce(p_profile, hr.me_profile()); c jsonb; v_out jsonb := '[]'; v_at timestamptz; q hr.att_requests; v_kind text; v_event uuid; v_tz text;
begin
 perform hr.att_must_see(v_profile); perform hr.att_real_person();
 if not (select attendance_on from hr.att_settings where id) then raise exception 'Attendance is not switched on.' using errcode = '42501'; end if;
 if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Write the reason for the correction.' using errcode = '22023'; end if;
 v_tz := hr.att_person_tz(v_profile);
 if p_date > (now() at time zone v_tz)::date then raise exception 'Choose today or an earlier day.' using errcode = '22023'; end if;
 if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 30 then raise exception 'Change at least one time.' using errcode = '22023'; end if;
 for c in select * from jsonb_array_elements(p_changes) loop
  v_kind := c->>'kind'; v_event := hr.att_uuid(c->>'eventId');
  if c->>'action' not in ('add', 'change', 'remove') then raise exception 'Unknown change.' using errcode = '22023'; end if;
  if c->>'action' <> 'add' and not exists (select 1 from hr.att_events e join hr.att_days d on d.id = e.day_id where e.id = v_event and e.profile_id = v_profile and d.work_date = p_date
     and e.kind <> 'void' and not exists (select 1 from hr.att_events x where x.supersedes = e.id)) then raise exception 'That time was already corrected. Open the day again.' using errcode = '22023'; end if;
  if c->>'action' <> 'remove' then
   v_at := (c->>'at')::timestamptz;
   if v_at is null or v_at > now() then raise exception 'A time cannot be in the future.' using errcode = '22023'; end if;
   if v_at < (p_date::timestamp at time zone v_tz) - interval '1 hour' or v_at > (p_date::timestamp at time zone v_tz) + interval '40 hours' then raise exception 'That time is not on this day.' using errcode = '22023'; end if;
  end if;
  if c->>'action' = 'add' and (v_kind is null or v_kind not in ('in', 'out', 'break_start', 'break_end') or (v_kind = 'break_start' and coalesce(c->>'breakKey', '') = '')) then raise exception 'Unknown change.' using errcode = '22023'; end if;
  v_out := v_out || jsonb_strip_nulls(jsonb_build_object('action', c->>'action', 'eventId', v_event, 'kind', v_kind, 'breakKey', left(c->>'breakKey', 40), 'at', v_at));
  v_at := null;
 end loop;
 if exists (select 1 from hr.att_requests x where x.profile_id = v_profile and x.work_date = p_date and x.kind = 'correction' and x.status = 'pending' and x.created_by is not null) then raise exception 'A correction for this day is already waiting for a decision.' using errcode = '22023'; end if;
 insert into hr.att_requests(profile_id, kind, work_date, changes, reason, created_by) values (v_profile, 'correction', p_date, v_out, left(btrim(p_reason), 500), auth.uid()) returning * into q;
 return hr.att_request_json(q);
end $fn$;

create or replace function public.hr_att_request_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.require_me(); q hr.att_requests;
begin
 perform hr.att_real_person();
 update hr.att_requests set status = 'cancelled', decided_at = now(), decided_by = auth.uid() where id = p_id and profile_id = v and status = 'pending' and kind = 'correction' returning * into q;
 if q.id is null then raise exception 'This request can no longer be cancelled.' using errcode = '22023'; end if;
 return hr.att_request_json(q);
end $fn$;

create or replace function public.hr_att_requests(p_status text default 'pending') returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(hr.att_request_json(q) || jsonb_build_object('mine', coalesce(q.profile_id = hr.me_profile(), false)) order by q.created_at desc) from (
  select * from hr.att_requests x where (p_status = 'all' or x.status = p_status) and (coalesce(x.profile_id = hr.me_profile(), false) or coalesce(hr.att_oversees(x.profile_id), false)) order by x.created_at desc limit 200) q), '[]'::jsonb);
end $fn$;

create or replace function public.hr_att_decide(p_id uuid, p_approve boolean, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare q hr.att_requests; c jsonb; e hr.att_events; d hr.att_days; p record; v_next timestamptz;
begin
 perform hr.att_real_person();
 select * into q from hr.att_requests where id = p_id for update;
 if q.id is null then raise exception 'Request not found.' using errcode = 'P0002'; end if;
 if coalesce(hr.me_profile() = q.profile_id, false) then raise exception 'You cannot approve your own request.' using errcode = '42501'; end if;
 if not coalesce(hr.att_oversees(q.profile_id), false) then raise exception 'Only the person''s manager or an Admin can decide this.' using errcode = '42501'; end if;
 if q.status <> 'pending' then raise exception 'This request was already decided.' using errcode = '22023'; end if;
 if not p_approve and char_length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'Write why you refuse it.' using errcode = '22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('att:' || q.profile_id, 0));
 if q.kind = 'location' and not p_approve then
  select * into e from hr.att_events where id = q.event_id;
  -- a refused punch in does not count, nor what follows it up to the next punch in; a refused punch out stays (they did stop) and is marked
  if e.kind = 'in' and not exists (select 1 from hr.att_events x where x.supersedes = e.id) then
   select min(x.at) into v_next from hr.att_effective(e.day_id) x where x.kind = 'in' and x.at > e.at;
   insert into hr.att_events(profile_id, day_id, kind, at, source, supersedes, reason, recorded_by)
    select x.profile_id, x.day_id, 'void', x.at, 'correction', x.id, 'Location request refused: ' || left(btrim(p_note), 400), auth.uid() from hr.att_effective(e.day_id) x where x.at >= e.at and (v_next is null or x.at < v_next);
  end if;
 elsif q.kind = 'correction' and p_approve then
  select * into d from hr.att_days where profile_id = q.profile_id and work_date = q.work_date;
  if d.id is null then
   select * into p from hr.att_person_on(q.profile_id, q.work_date);
   insert into hr.att_days(profile_id, work_date, division_id, department_id, rules) values (q.profile_id, q.work_date, p.division_id, p.department_id, hr.att_rules_for(q.profile_id, q.work_date)) returning * into d;
  end if;
  for c in select * from jsonb_array_elements(q.changes) loop
   if c->>'action' = 'add' then
    insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, reason, recorded_by) values (q.profile_id, d.id, c->>'kind', c->>'breakKey', (c->>'at')::timestamptz, 'correction', q.reason, auth.uid());
   else
    select * into e from hr.att_events x where x.id = (c->>'eventId')::uuid and not exists (select 1 from hr.att_events y where y.supersedes = x.id);
    if e.id is null then raise exception 'One of these times was already corrected. Refuse this request and ask for a new one.' using errcode = '22023'; end if;
    insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, place, place_division_id, distance_m, accuracy_m, supersedes, reason, recorded_by)
     values (q.profile_id, d.id, case when c->>'action' = 'remove' then 'void' else e.kind end, case when c->>'action' = 'remove' then null else e.break_key end, coalesce((c->>'at')::timestamptz, e.at), 'correction',
      case when e.place = 'pending' then 'not_checked' else e.place end, e.place_division_id, e.distance_m, e.accuracy_m, e.id, q.reason, auth.uid());
   end if;
  end loop;
  if not hr.att_sequence_ok(d.id) then raise exception 'These times are not in order (punch in, breaks, punch out). Refuse it with a note, and ask for a new request.' using errcode = '22023'; end if;
 end if;
 update hr.att_requests set status = case when p_approve then 'approved' else 'refused' end, decided_by = auth.uid(), decided_at = now(), decision_note = left(btrim(coalesce(p_note, '')), 500) where id = q.id returning * into q;
 perform hr.att_note('request_' || q.status, q.profile_id, jsonb_build_object('request', q.id, 'kind', q.kind, 'date', q.work_date, 'note', q.decision_note));
 return hr.att_request_json(q);
end $fn$;

-- ------------------------------------------------------------------ the Attendance screen
create or replace function public.hr_att_board(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_rows jsonb; v_admin boolean := hr.is_admin();
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 if not (coalesce(v_admin, false) or hr.att_is_manager()) then raise exception 'Only an Admin or a manager can open this.' using errcode = '42501'; end if;
 with people as (
  select p.id, hr.staff_name(p) as name, p.auth_user_id, z.tz, coalesce(p_date, (now() at time zone z.tz)::date) as d, coalesce(p_date, (now() at time zone z.tz)::date) = (now() at time zone z.tz)::date as is_today
  from hr.staff_profiles p cross join lateral (select hr.att_person_tz(p.id) tz) z
  where coalesce(hr.att_oversees(p.id), false) and (p.status = 'active' or exists (select 1 from hr.att_days x where x.profile_id = p.id and x.work_date = p_date))
 ), full_rows as (
  select pe.*, st.state, st.break_key, st.day_id as open_day, st.missing_day, hr.att_day_json(coalesce(case when pe.is_today and st.state <> 'out' then st.day_id end, dy.id)) as j, a.division_id, a.department_id,
   hr.att_rules_for(pe.id, pe.d) as ru,
   (select t.name from hr.leave_requests l join hr.leave_types t on t.id = l.leave_type_id where l.profile_id = pe.id and l.status = 'approved' and pe.d between l.start_date and l.end_date limit 1) as leave,
   (select h.name from hr.public_holidays h join hr.att_divisions v on v.id = a.division_id where h.holiday_date = pe.d and h.state = v.state and h.status = 'confirmed' and not h.is_optional limit 1) as holiday,
   (select max(v.last_seen_at) from hr.att_devices v where v.profile_id = pe.id and v.cancelled_at is null) as seen,
   (select v.recording from hr.att_devices v where v.profile_id = pe.id and v.cancelled_at is null order by v.last_seen_at desc nulls last limit 1) as recording,
   (select x.kind = 'idle' and x.ended_at > now() - interval '3 minutes' from hr.att_activity x where x.profile_id = pe.id order by x.ended_at desc limit 1) as idle,
   (select i.photo_path from public.digital_ids i where i.kind = 'staff' and i.profile_id = pe.id and i.photo_path is not null limit 1) as photo,
   (select count(*) from hr.att_requests q where q.profile_id = pe.id and q.status = 'pending') as waiting
  from people pe cross join lateral hr.att_state(pe.id) st cross join lateral hr.att_person_on(pe.id, pe.d) a
   left join hr.att_days dy on dy.profile_id = pe.id and dy.work_date = pe.d
 )
 select jsonb_agg(jsonb_build_object('profileId', f.id, 'name', f.name, 'photo', case when v_admin then f.photo end, 'date', f.d, 'timeZone', coalesce(f.j->>'timeZone', f.tz),
   'divisionId', coalesce(f.j->>'divisionId', f.division_id::text), 'division', (select n.name from hr.att_divisions n where n.id = coalesce((f.j->>'divisionId')::uuid, f.division_id)),
   'departmentId', case when f.j is null then f.department_id::text else f.j->>'departmentId' end, 'department', case when f.j is null then (select n.name from hr.att_departments n where n.id = f.department_id) else f.j->>'department' end,
   'status', case
     when coalesce((f.j->>'missing')::boolean, false) or (f.is_today and f.missing_day is not null and f.j is null) then 'missing'
     when f.is_today and f.state = 'break' then 'break'
     when f.is_today and f.state = 'in' and coalesce(f.idle, false) then 'idle'
     when f.is_today and f.state = 'in' then 'in'
     when f.j->>'firstIn' is not null then 'out'
     when f.leave is not null then 'leave'
     when f.holiday is not null then 'holiday'
     when not (coalesce(f.ru->'workDays', '[]'::jsonb) @> to_jsonb(extract(isodow from f.d)::integer)) then 'off'
     when f.is_today and now() < ((f.d::text || ' ' || coalesce(f.ru->>'start', '09:00'))::timestamp at time zone f.tz) + make_interval(mins => coalesce((f.ru->>'lateMinutes')::integer, 0) + 1) then 'not_in'
     when f.is_today then 'late' else 'absent' end,
   'breakName', case when f.is_today and f.state = 'break' then (select b->>'name' from hr.att_days x, jsonb_array_elements(x.rules->'breaks') b where x.id = f.open_day and b->>'key' = f.break_key limit 1) end,
   'missingDate', (select x.work_date from hr.att_days x where x.id = f.missing_day), 'leave', f.leave, 'holiday', f.holiday,
   'firstIn', f.j->'firstIn', 'lastOut', f.j->'lastOut', 'lateBy', f.j->'lateBy', 'netMinutes', f.j->'netMinutes', 'breakMinutes', f.j->'breakMinutes', 'activityPercent', f.j->'activityPercent',
   'breaks', (select coalesce(jsonb_agg(jsonb_build_object('name', s->>'name', 'minutes', s->'minutes', 'overBy', s->'overBy')), '[]'::jsonb) from jsonb_array_elements(coalesce(f.j->'segments', '[]'::jsonb)) s where s->>'kind' = 'break'),
   'flags', coalesce(f.j->'flags', '[]'::jsonb), 'waiting', f.waiting, 'hasApp', f.seen is not null, 'online', coalesce(f.seen > now() - interval '90 seconds', false), 'recording', coalesce(f.recording and f.seen > now() - interval '90 seconds', false), 'lastSeenAt', f.seen)
  order by f.name) into v_rows from full_rows f;
 return jsonb_build_object('rows', coalesce(v_rows, '[]'::jsonb), 'on', (select attendance_on from hr.att_settings where id), 'isAdmin', coalesce(v_admin, false), 'serverNow', now(),
  'waiting', (select count(*) from hr.att_requests q where q.status = 'pending' and q.profile_id is distinct from hr.me_profile() and coalesce(hr.att_oversees(q.profile_id), false)));
end $fn$;

-- ------------------------------------------------------------------ settings (Admin)
-- Checks a set of rules and gives it back tidy. A division holds all of them; a department or person only what it changes.
create or replace function hr.att_rules_clean(p_scope text, r jsonb) returns jsonb
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
declare o jsonb := '{}'; b jsonb; v_breaks jsonb := '[]'; v_key text; v_keys text[] := '{}'; k text; n numeric;
begin
 foreach k in array array['start', 'finish'] loop
  if r->>k is not null then
   if r->>k !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Enter the % time as hours and minutes.', k using errcode = '22023'; end if;
   o := o || jsonb_build_object(k, r->>k);
  end if;
 end loop;
 if (r->>'start' is null) <> (r->>'finish' is null) then raise exception 'Enter both a start and a finish time.' using errcode = '22023'; end if;
 if r->>'start' is not null and r->>'finish' <= r->>'start' then raise exception 'The finish time must be after the start time.' using errcode = '22023'; end if;
 if jsonb_typeof(r->'workDays') = 'array' then
  if exists (select 1 from jsonb_array_elements_text(r->'workDays') x where x !~ '^[1-7]$') then raise exception 'Choose the work days.' using errcode = '22023'; end if;
  if jsonb_array_length(r->'workDays') = 0 then raise exception 'Choose at least one work day.' using errcode = '22023'; end if;
  o := o || jsonb_build_object('workDays', (select jsonb_agg(distinct x::integer order by x::integer) from jsonb_array_elements_text(r->'workDays') x));
 end if;
 if r->>'lateMinutes' is not null then
  if r->>'lateMinutes' !~ '^[0-9]{1,3}$' or (r->>'lateMinutes')::integer > 240 then raise exception 'Minutes before late must be 0 to 240.' using errcode = '22023'; end if;
  o := o || jsonb_build_object('lateMinutes', (r->>'lateMinutes')::integer);
 end if;
 if jsonb_typeof(r->'breaks') = 'array' then
  if jsonb_array_length(r->'breaks') > 12 then raise exception 'A division can have up to 12 breaks.' using errcode = '22023'; end if;
  for b in select * from jsonb_array_elements(r->'breaks') loop
   if char_length(btrim(coalesce(b->>'name', ''))) not between 1 and 40 then raise exception 'Every break needs a name.' using errcode = '22023'; end if;
   if coalesce(b->>'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Enter the usual start time of %.', b->>'name' using errcode = '22023'; end if;
   if coalesce(b->>'minutes', '') !~ '^[0-9]{1,3}$' or (b->>'minutes')::integer not between 1 and 240 then raise exception 'The length of % must be 1 to 240 minutes.', b->>'name' using errcode = '22023'; end if;
   if coalesce(b->>'times', '') !~ '^[0-9]{1,2}$' or (b->>'times')::integer not between 1 and 10 then raise exception '% can be taken 1 to 10 times a day.', b->>'name' using errcode = '22023'; end if;
   v_key := coalesce(nullif(substring(b->>'key' from '^[a-z0-9-]{1,40}$'), ''), left(gen_random_uuid()::text, 8));
   if v_key = any (v_keys) then raise exception 'Two breaks are the same. Remove one.' using errcode = '22023'; end if;
   v_keys := v_keys || v_key;
   v_breaks := v_breaks || jsonb_build_object('key', v_key, 'name', btrim(b->>'name'), 'start', b->>'start', 'minutes', (b->>'minutes')::integer, 'times', (b->>'times')::integer, 'on', coalesce((b->>'on')::boolean, true));
  end loop;
  if (select count(distinct lower(x->>'name')) from jsonb_array_elements(v_breaks) x) <> jsonb_array_length(v_breaks) then raise exception 'Two breaks have the same name.' using errcode = '22023'; end if;
  o := o || jsonb_build_object('breaks', v_breaks);
 end if;
 if p_scope <> 'division' then return o; end if;
 if not (o ? 'start' and o ? 'workDays' and o ? 'lateMinutes' and o ? 'breaks') then raise exception 'A division needs its hours, work days, minutes before late and breaks.' using errcode = '22023'; end if;
 if not exists (select 1 from pg_timezone_names z where z.name = r->>'timeZone' and z.name like 'Australia/%') then raise exception 'Choose an Australian time zone.' using errcode = '22023'; end if;
 if coalesce(r->>'lat', '') !~ '^-?[0-9]{1,2}(\.[0-9]+)?$' or coalesce(r->>'lng', '') !~ '^-?[0-9]{1,3}(\.[0-9]+)?$' or (r->>'lat')::numeric not between -90 and 90 or (r->>'lng')::numeric not between -180 and 180 then
  raise exception 'Enter the map point: latitude and longitude, for example -37.8130 and 144.9560.' using errcode = '22023'; end if;
 if coalesce(r->>'radius', '') !~ '^[0-9]{1,5}$' or (r->>'radius')::integer not between 20 and 20000 then raise exception 'The radius must be 20 to 20000 metres.' using errcode = '22023'; end if;
 if coalesce(r->>'outside', '') not in ('block', 'flag') then raise exception 'Choose what happens outside the radius.' using errcode = '22023'; end if;
 return o || jsonb_build_object('timeZone', r->>'timeZone', 'lat', (r->>'lat')::numeric, 'lng', (r->>'lng')::numeric, 'radius', (r->>'radius')::integer, 'outside', r->>'outside');
end $fn$;

create or replace function hr.att_next(p_scope text, p_id uuid, p_date date) returns jsonb
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select jsonb_build_object('startsOn', r.starts_on, 'rules', r.rules) from hr.att_rules r where r.scope = p_scope and r.scope_id = p_id and r.starts_on > p_date order by r.starts_on, r.id desc limit 1;
$fn$;

create or replace function hr.att_config() returns jsonb
language sql stable security definer set search_path = public, hr, pg_temp as $fn$
 select jsonb_build_object(
  'settings', (select to_jsonb(s) - 'id' - 'updated_by' from hr.att_settings s where s.id),
  'notice', (select jsonb_build_object('version', n.version, 'lines', n.lines, 'date', n.created_at, 'accepted', (select count(*) from hr.att_notice_acceptances a join hr.staff_profiles p on p.id = a.profile_id and p.status = 'active' where a.version = n.version)) from hr.att_notices n order by n.version desc limit 1),
  'divisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'address', d.address, 'state', d.state, 'active', d.is_active, 'today', (now() at time zone hr.att_tz(d.id))::date,
     'rules', hr.att_scope_rules('division', d.id, (now() at time zone hr.att_tz(d.id))::date), 'next', hr.att_next('division', d.id, (now() at time zone hr.att_tz(d.id))::date),
     'holidays', (select count(*) from hr.public_holidays h where h.state = d.state and h.status = 'confirmed' and h.holiday_date >= current_date)) order by d.created_at, d.name) from hr.att_divisions d), '[]'::jsonb),
  'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'divisionId', d.division_id, 'name', d.name, 'managerId', d.manager_id, 'manager', (select hr.staff_name(p) from hr.staff_profiles p where p.id = d.manager_id), 'active', d.is_active,
     'rules', hr.att_scope_rules('department', d.id, (now() at time zone hr.att_tz(d.division_id))::date), 'next', hr.att_next('department', d.id, (now() at time zone hr.att_tz(d.division_id))::date)) order by d.name) from hr.att_departments d), '[]'::jsonb),
  'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', hr.staff_name(p), 'manager', (select hr.staff_name(m) from hr.employment e join hr.staff_profiles m on m.id = e.manager_id where e.profile_id = p.id limit 1),
     'divisionId', a.division_id, 'departmentId', a.department_id, 'allowed', to_jsonb(a.allowed), 'anywhere', a.anywhere, 'accepted', hr.att_accepted(p.id),
     'rules', hr.att_scope_rules('person', p.id, t.d), 'next', hr.att_next('person', p.id, t.d),
     'nextPlace', (select jsonb_build_object('startsOn', x.starts_on, 'divisionId', x.division_id, 'departmentId', x.department_id, 'allowed', to_jsonb(x.allowed), 'anywhere', x.anywhere) from hr.att_people x where x.profile_id = p.id and x.starts_on > t.d order by x.starts_on, x.id desc limit 1)) order by hr.staff_name(p))
     from hr.staff_profiles p cross join lateral (select (now() at time zone hr.att_person_tz(p.id))::date d) t cross join lateral hr.att_person_on(p.id, t.d) a where p.status = 'active'), '[]'::jsonb),
  'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'person', (select hr.staff_name(p) from hr.staff_profiles p where p.id = d.profile_id), 'name', d.name, 'os', d.os, 'version', d.app_version, 'linkedAt', d.linked_at, 'lastSeenAt', d.last_seen_at,
     'online', coalesce(d.last_seen_at > now() - interval '90 seconds', false), 'cancelledAt', d.cancelled_at, 'why', d.cancel_reason, 'byAdmin', d.cancel_reason = 'Cancelled by an Admin') order by d.cancelled_at nulls first, d.last_seen_at desc nulls last) from (select * from hr.att_devices order by linked_at desc limit 200) d), '[]'::jsonb),
  'releases', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'filename', r.filename, 'bytes', r.bytes, 'sha256', r.sha256, 'signed', r.signature <> '', 'notes', r.notes, 'ready', r.ready, 'current', r.is_current, 'at', r.created_at) order by r.created_at desc) from hr.att_releases r where r.ready), '[]'::jsonb),
  'storage', jsonb_build_object('files', (select count(*) from hr.att_shots where stored), 'bytes', (select coalesce(sum(bytes), 0) from hr.att_shots where stored), 'average', (select round(avg(bytes)) from hr.att_shots where stored)),
  'log', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'action', l.action, 'detail', l.detail, 'person', (select hr.staff_name(p) from hr.staff_profiles p where p.id = l.profile_id),
     'by', coalesce((select u.name from public.cms_users u where u.auth_user_id = l.actor limit 1), (select hr.staff_name(p) from hr.staff_profiles p where p.auth_user_id = l.actor limit 1), 'Skyline')) order by l.id desc) from (select * from hr.att_log order by id desc limit 100) l), '[]'::jsonb));
$fn$;

create or replace function public.hr_att_config_get() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
begin perform hr.require_admin(); return hr.att_config(); end $fn$;

create or replace function public.hr_att_config_save(p_action text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_id uuid := hr.att_uuid(p->>'id'); v_old jsonb; v_new jsonb; v_from date := nullif(p->>'startsOn', '')::date; v_div hr.att_divisions; v_dep hr.att_departments; v_scope text; v_today date; v_allowed uuid[]; v_dev hr.att_devices; v_rel hr.att_releases;
begin
 perform hr.require_admin(); perform hr.att_real_person();
 if p_action = 'settings' then
  select to_jsonb(s) into v_old from hr.att_settings s where s.id for update;
  update hr.att_settings set attendance_on = coalesce((p->>'attendance_on')::boolean, attendance_on), agent_on = coalesce((p->>'agent_on')::boolean, agent_on), shots_on = coalesce((p->>'shots_on')::boolean, shots_on),
   download_on = coalesce((p->>'download_on')::boolean, download_on), shot_seconds = coalesce((p->>'shot_seconds')::integer, shot_seconds), idle_minutes = coalesce((p->>'idle_minutes')::integer, idle_minutes),
   shot_days = coalesce((p->>'shot_days')::integer, shot_days), idle_days = coalesce((p->>'idle_days')::integer, idle_days), updated_at = now(), updated_by = auth.uid() where id returning to_jsonb(att_settings) into v_new;
  if (v_new->>'agent_on')::boolean and not (v_new->>'attendance_on')::boolean then raise exception 'Switch on attendance first.' using errcode = '22023'; end if;
  if (v_new->>'shots_on')::boolean and not (v_new->>'agent_on')::boolean then raise exception 'Switch on the desktop agent first.' using errcode = '22023'; end if;
  perform hr.att_notice_sync();
  perform hr.att_note('settings', null, jsonb_build_object('changed', (select coalesce(jsonb_object_agg(k.key, jsonb_build_object('from', v_old->k.key, 'to', k.value)), '{}'::jsonb) from jsonb_each(v_new) k where k.key not in ('updated_at', 'updated_by') and k.value is distinct from v_old->k.key)));
 elsif p_action = 'division' then
  if v_id is null then
   insert into hr.att_divisions(name, address, state) values (btrim(coalesce(p->>'name', '')), btrim(coalesce(p->>'address', '')), coalesce(nullif(p->>'state', ''), 'VIC')) returning * into v_div;
  else
   select to_jsonb(d) into v_old from hr.att_divisions d where d.id = v_id for update;
   if v_old is null then raise exception 'Division not found.' using errcode = 'P0002'; end if;
   if not coalesce((p->>'active')::boolean, true) then
    if (select count(*) from hr.att_divisions where is_active and id <> v_id) = 0 then raise exception 'At least one division must stay active.' using errcode = '22023'; end if;
    if exists (select 1 from hr.staff_profiles s cross join lateral hr.att_person_on(s.id, current_date) a where s.status = 'active' and a.division_id = v_id and exists (select 1 from hr.att_people x where x.profile_id = s.id)) then raise exception 'Staff still have this as their main division. Move them first.' using errcode = '22023'; end if;
   end if;
   update hr.att_divisions set name = btrim(coalesce(p->>'name', name)), address = btrim(coalesce(p->>'address', address)), state = coalesce(nullif(p->>'state', ''), state), is_active = coalesce((p->>'active')::boolean, is_active), updated_at = now() where id = v_id returning * into v_div;
  end if;
  perform hr.att_note('division', null, jsonb_build_object('name', v_div.name, 'from', v_old - 'id' - 'created_at' - 'updated_at', 'to', to_jsonb(v_div) - 'id' - 'created_at' - 'updated_at'));
  if p ? 'rules' then perform public.hr_att_config_save('rules', jsonb_build_object('scope', 'division', 'id', v_div.id, 'startsOn', p->>'startsOn', 'rules', p->'rules')); end if;
 elsif p_action = 'department' then
  if hr.att_uuid(p->>'managerId') is not null and not exists (select 1 from hr.staff_profiles s where s.id = hr.att_uuid(p->>'managerId') and s.status = 'active') then raise exception 'Choose an active staff member as manager.' using errcode = '22023'; end if;
  if v_id is null then
   insert into hr.att_departments(division_id, name, manager_id) values (hr.att_uuid(p->>'divisionId'), btrim(coalesce(p->>'name', '')), hr.att_uuid(p->>'managerId')) returning * into v_dep;
  else
   select to_jsonb(d) into v_old from hr.att_departments d where d.id = v_id for update;
   update hr.att_departments set name = btrim(coalesce(p->>'name', name)), manager_id = hr.att_uuid(p->>'managerId'), is_active = coalesce((p->>'active')::boolean, is_active), updated_at = now() where id = v_id returning * into v_dep;
   if v_dep.id is null then raise exception 'Department not found.' using errcode = 'P0002'; end if;
  end if;
  perform hr.att_note('department', null, jsonb_build_object('name', v_dep.name, 'from', v_old - 'id' - 'created_at' - 'updated_at', 'to', to_jsonb(v_dep) - 'id' - 'created_at' - 'updated_at'));
 elsif p_action = 'rules' then
  v_scope := p->>'scope';
  v_today := (now() at time zone case v_scope when 'division' then hr.att_tz(v_id) when 'department' then hr.att_tz((select division_id from hr.att_departments where id = v_id)) when 'person' then hr.att_person_tz(v_id) else hr.tz() end)::date;
  if not (case v_scope when 'division' then exists (select 1 from hr.att_divisions where id = v_id) when 'department' then exists (select 1 from hr.att_departments where id = v_id) when 'person' then exists (select 1 from hr.staff_profiles where id = v_id) else false end) then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if v_from is null or v_from < v_today then raise exception 'Choose today or a later date. Past days are never changed.' using errcode = '22023'; end if;
  v_new := hr.att_rules_clean(v_scope, coalesce(p->'rules', '{}'::jsonb));
  v_old := hr.att_scope_rules(v_scope, v_id, v_from);
  insert into hr.att_rules(scope, scope_id, starts_on, rules, created_by) values (v_scope, v_id, v_from, v_new, auth.uid());
  perform hr.att_note('rules', case when v_scope = 'person' then v_id end, jsonb_build_object('scope', v_scope, 'name', case v_scope when 'division' then (select name from hr.att_divisions where id = v_id) when 'department' then (select name from hr.att_departments where id = v_id) end, 'startsOn', v_from, 'from', v_old, 'to', v_new));
 elsif p_action = 'person' then
  v_today := (now() at time zone hr.att_person_tz(v_id))::date;
  if v_from is null or v_from < v_today then raise exception 'Choose today or a later date. Past days are never changed.' using errcode = '22023'; end if;
  if not exists (select 1 from hr.staff_profiles where id = v_id) then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if not exists (select 1 from hr.att_divisions where id = hr.att_uuid(p->>'divisionId') and is_active) then raise exception 'Choose an active division.' using errcode = '22023'; end if;
  if hr.att_uuid(p->>'departmentId') is not null and not exists (select 1 from hr.att_departments where id = hr.att_uuid(p->>'departmentId') and division_id = hr.att_uuid(p->>'divisionId') and is_active) then raise exception 'Choose a department of that division.' using errcode = '22023'; end if;
  select coalesce(array_agg(x::uuid), '{}') into v_allowed from jsonb_array_elements_text(coalesce(p->'allowed', '[]'::jsonb)) x where x::uuid <> hr.att_uuid(p->>'divisionId') and exists (select 1 from hr.att_divisions d where d.id = x::uuid);
  select to_jsonb(a) into v_old from hr.att_person_on(v_id, v_from) a;
  insert into hr.att_people(profile_id, starts_on, division_id, department_id, allowed, anywhere, created_by) values (v_id, v_from, hr.att_uuid(p->>'divisionId'), hr.att_uuid(p->>'departmentId'), v_allowed, coalesce((p->>'anywhere')::boolean, false), auth.uid());
  perform hr.att_note('person', v_id, jsonb_build_object('startsOn', v_from, 'from', v_old, 'to', (select to_jsonb(a) from hr.att_person_on(v_id, v_from) a)));
 elsif p_action = 'device_cancel' then
  update hr.att_devices set cancelled_at = now(), cancelled_by = auth.uid(), recording = false, cancel_reason = 'Cancelled by an Admin' where id = v_id and cancelled_at is null returning * into v_dev;
  if v_dev.id is null then raise exception 'This computer is already cancelled.' using errcode = '22023'; end if;
  perform hr.att_note('device_cancelled', v_dev.profile_id, jsonb_build_object('device', v_dev.name));
 elsif p_action = 'device_allow' then
  update hr.att_devices set cancelled_at = null, cancelled_by = null, cancel_reason = '' where id = v_id and cancelled_at is not null and cancel_reason = 'Cancelled by an Admin' returning * into v_dev;
  if v_dev.id is null then raise exception 'This computer cannot be allowed again. The person signs in on it instead.' using errcode = '22023'; end if;
  perform hr.att_note('device_allowed', v_dev.profile_id, jsonb_build_object('device', v_dev.name));
 elsif p_action = 'release_current' then
  select * into v_rel from hr.att_releases where id = v_id and ready;
  if v_rel.id is null then raise exception 'Version not found.' using errcode = 'P0002'; end if;
  update hr.att_releases set is_current = false where is_current and id <> v_id;
  update hr.att_releases set is_current = true where id = v_id;
  perform hr.att_note('release_current', null, jsonb_build_object('version', v_rel.version));
 else raise exception 'Unknown action.' using errcode = '22023'; end if;
 return hr.att_config();
exception when unique_violation then raise exception 'That name is already used.' using errcode = '23505';
 when check_violation then raise exception 'One of the values is not allowed. Check the name and the numbers.' using errcode = '22023';
end $fn$;

-- ------------------------------------------------------------------ files: opened by the attendance-files function with the caller's own sign-in
create or replace function public.hr_att_shots_open(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare r record; v_name text; v_out jsonb := '[]';
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 if coalesce(cardinality(p_ids), 0) not between 1 and 16 then raise exception 'Choose a screenshot.' using errcode = '22023'; end if;
 v_name := coalesce((select u.name from public.cms_users u where u.auth_user_id = auth.uid() limit 1), (select hr.staff_name(p) from hr.staff_profiles p where p.auth_user_id = auth.uid() limit 1), '');
 for r in select * from hr.att_shots s where s.id = any (p_ids) and s.stored order by s.taken_at, s.screen loop
  perform hr.att_must_see(r.profile_id);
  insert into hr.att_shot_views(shot_id, profile_id, taken_at, viewer, viewer_name) values (r.id, r.profile_id, r.taken_at, auth.uid(), v_name);
  v_out := v_out || jsonb_build_object('id', r.id, 'path', r.path);
 end loop;
 if jsonb_array_length(v_out) = 0 then raise exception 'This screenshot has been deleted.' using errcode = 'P0002'; end if;
 return v_out;
end $fn$;
create or replace function public.hr_att_shot_views(p_profile uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
begin
 perform hr.att_must_see(p_profile);
 return coalesce((select jsonb_agg(x order by x->>'at' desc) from (select jsonb_build_object('by', v.viewer_name, 'at', max(v.viewed_at), 'pictures', count(distinct v.shot_id)) x from hr.att_shot_views v
  where v.profile_id = p_profile and (v.taken_at at time zone hr.att_person_tz(p_profile))::date = p_date group by v.viewer_name, date_trunc('hour', v.viewed_at)) y), '[]'::jsonb);
end $fn$;

create or replace function public.hr_att_release_info() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare r hr.att_releases;
begin
 if auth.uid() is null or not (hr.me_profile() is not null or coalesce(hr.is_admin(), false)) then raise exception 'Staff only.' using errcode = '42501'; end if;
 if not (select download_on from hr.att_settings where id) and not coalesce(hr.is_admin(), false) then return jsonb_build_object('on', false); end if;
 select * into r from hr.att_releases where is_current and ready;
 return jsonb_build_object('on', (select download_on from hr.att_settings where id), 'notice', (select n.lines from hr.att_notices n order by n.version desc limit 1),
  'release', case when r.id is not null then jsonb_build_object('version', r.version, 'date', r.created_at, 'bytes', r.bytes, 'sha256', r.sha256, 'notes', r.notes, 'filename', r.filename) end);
end $fn$;
-- the address of the current installer, for a signed-in staff member; every download is logged
create or replace function public.hr_att_release_open() returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare r hr.att_releases;
begin
 if auth.uid() is null or not (hr.me_profile() is not null or coalesce(hr.is_admin(), false)) then raise exception 'Staff only.' using errcode = '42501'; end if;
 if not (select download_on from hr.att_settings where id) then raise exception 'The desktop app is not available yet.' using errcode = '42501'; end if;
 select * into r from hr.att_releases where is_current and ready;
 if r.id is null then raise exception 'The desktop app is not available yet.' using errcode = 'P0002'; end if;
 perform hr.att_note('app_downloaded', hr.me_profile(), jsonb_build_object('version', r.version));
 return jsonb_build_object('path', r.path, 'filename', r.filename);
end $fn$;
create or replace function public.hr_att_release_start(p_version text, p_filename text, p_notes text, p_signature text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare r hr.att_releases;
begin
 perform hr.require_admin(); perform hr.att_real_person();
 if coalesce(p_version, '') !~ '^[0-9]+\.[0-9]+\.[0-9]+$' then raise exception 'Enter the version like 1.0.0.' using errcode = '22023'; end if;
 if coalesce(p_filename, '') !~* '\.exe$' then raise exception 'Choose the Windows installer (.exe).' using errcode = '22023'; end if;
 if exists (select 1 from hr.att_releases where version = p_version and ready) then raise exception 'Version % is already uploaded.', p_version using errcode = '22023'; end if;
 delete from hr.att_releases where version = p_version and not ready;
 insert into hr.att_releases(version, path, filename, notes, signature, created_by) values (p_version, 'windows/' || gen_random_uuid() || '.exe', 'Skyline_' || p_version || '_setup.exe', left(btrim(coalesce(p_notes, '')), 1000), left(btrim(coalesce(p_signature, '')), 2000), auth.uid()) returning * into r;
 return jsonb_build_object('id', r.id, 'path', r.path);
end $fn$;

-- ------------------------------------------------------------------ functions for the Edge Functions only (service role)
create or replace function public.hr_att_release_finish(p_id uuid, p_bytes bigint, p_sha text, p_path text) returns void
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare r hr.att_releases;
begin
 update hr.att_releases set bytes = p_bytes, sha256 = p_sha, ready = true where id = p_id and path = p_path and not ready returning * into r;
 if r.id is null then raise exception 'Version not found.' using errcode = 'P0002'; end if;
 update hr.att_releases set is_current = false where is_current; update hr.att_releases set is_current = true where id = p_id;
 insert into hr.att_log(actor, action, detail) values (r.created_by, 'release_added', jsonb_build_object('version', r.version, 'sha256', p_sha, 'signed', r.signature <> ''));
end $fn$;

-- Everything the desktop app may do. The employee always comes from the device's own token, never from what the app says.
create or replace function public.hr_att_agent(p_hash text, p_action text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare d hr.att_devices; s hr.att_settings; v_ok boolean; v_status jsonb; v_from timestamptz; v_to timestamptz; v_cut timestamptz; v_late boolean; v_at timestamptz; v_id uuid; x jsonb; n integer := 0; r hr.att_releases; v_client uuid;
begin
 select * into d from hr.att_devices where token_hash = p_hash;
 if d.id is null then return jsonb_build_object('error', 'not_linked'); end if;
 if d.cancelled_at is not null then return jsonb_build_object('error', 'cancelled', 'reason', d.cancel_reason); end if;
 if not exists (select 1 from hr.staff_profiles q where q.id = d.profile_id and q.status = 'active') then return jsonb_build_object('error', 'cancelled', 'reason', 'This staff account is not active.'); end if;
 select * into s from hr.att_settings where id;
 v_ok := s.attendance_on and s.agent_on and hr.att_accepted(d.profile_id);
 if p_action = 'sync' then
  update hr.att_devices set last_seen_at = now(), recording = v_ok and coalesce((p->>'recording')::boolean, false), app_version = left(coalesce(p->>'version', app_version), 40) where id = d.id;
  v_status := hr.att_status(d.profile_id);
  return v_status || jsonb_build_object('agent', v_ok, 'record', v_ok and v_status->>'state' = 'in', 'shots', v_ok and s.shots_on, 'shotSeconds', s.shot_seconds, 'idleSeconds', s.idle_minutes * 60,
   'why', case when not s.attendance_on then 'Attendance is off' when not s.agent_on then 'The desktop agent is off' when not hr.att_accepted(d.profile_id) then 'Open Skyline and accept what is recorded' end);
 elsif p_action = 'punch' then
  if not v_ok then return jsonb_build_object('refused', 'off', 'message', 'Punch on the Skyline website. The desktop agent is not ready on this computer.'); end if;
  v_client := hr.att_uuid(p->>'id');
  if v_client is null then raise exception 'Unknown punch.' using errcode = '22023'; end if;
  return hr.att_punch_do(d.profile_id, p->>'kind', p->>'breakKey', 'desktop', (p->>'lat')::double precision, (p->>'lng')::double precision, (p->>'accuracy')::double precision, v_client, coalesce((p->>'age')::integer, 0), p->>'reason', d.id);
 elsif p_action = 'activity' then
  if not v_ok then return jsonb_build_object('saved', 0); end if;
  for x in select * from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) limit 500 loop
   v_from := now() - make_interval(secs => least(greatest((x->>'startAge')::double precision, 0), 86400 * 3)); v_to := least(now(), greatest(v_from, now() - make_interval(secs => greatest((x->>'endAge')::double precision, 0))));
   v_id := hr.att_uuid(x->>'id');
   continue when v_id is null or x->>'kind' not in ('active', 'idle') or not hr.att_working_at(d.profile_id, v_from + interval '1 second');
   -- cut at the next break or punch out
   select min(e.at) into v_cut from hr.att_events e where e.profile_id = d.profile_id and e.kind in ('break_start', 'out') and e.at > v_from and not exists (select 1 from hr.att_events y where y.supersedes = e.id);
   v_to := least(v_to, coalesce(v_cut, v_to)); v_late := coalesce((x->>'endAge')::double precision, 0) > 180;
   -- two computers at once: only the part not already covered
   select greatest(v_from, coalesce(max(a.ended_at), v_from)) into v_from from hr.att_activity a where a.profile_id = d.profile_id and a.id <> v_id and a.started_at <= v_from and a.ended_at > v_from;
   continue when v_to <= v_from and not exists (select 1 from hr.att_activity a where a.id = v_id);
   insert into hr.att_activity(id, profile_id, device_id, kind, started_at, ended_at, late) values (v_id, d.profile_id, d.id, x->>'kind', v_from, greatest(v_from, v_to), v_late)
    on conflict (id) do update set ended_at = greatest(hr.att_activity.ended_at, excluded.ended_at) where hr.att_activity.profile_id = d.profile_id and hr.att_activity.kind = excluded.kind;
   n := n + 1;
  end loop;
  return jsonb_build_object('saved', n);
 elsif p_action = 'shot' then
  if not (v_ok and s.shots_on) then return jsonb_build_object('skip', 'off'); end if;
  if coalesce((p->>'age')::double precision, 0) not between 0 and 86400 * 3 then return jsonb_build_object('skip', 'old'); end if;
  v_at := now() - make_interval(secs => coalesce((p->>'age')::double precision, 0));
  if not coalesce(hr.att_working_at(d.profile_id, v_at), false) then return jsonb_build_object('skip', 'not_working'); end if;
  v_client := hr.att_uuid(p->>'group');
  if exists (select 1 from hr.att_shots z where z.profile_id = d.profile_id and z.group_id <> v_client and z.device_id = d.id and z.taken_at between v_at - make_interval(secs => s.shot_seconds * 0.5) and v_at + make_interval(secs => s.shot_seconds * 0.5)) then return jsonb_build_object('skip', 'too_soon'); end if;
  v_at := coalesce((select min(z.taken_at) from hr.att_shots z where z.profile_id = d.profile_id and z.group_id = v_client), v_at);
  insert into hr.att_shots(group_id, profile_id, device_id, taken_at, screen, width, height, bytes, path, late)
   values (v_client, d.profile_id, d.id, v_at, (p->>'screen')::integer, coalesce((p->>'width')::integer, 0), coalesce((p->>'height')::integer, 0), coalesce((p->>'bytes')::integer, 0),
    d.profile_id || '/' || to_char(v_at at time zone 'UTC', 'YYYY-MM-DD') || '/' || gen_random_uuid() || '.jpg', coalesce((p->>'age')::double precision, 0) > 120)
   on conflict (profile_id, group_id, screen) do update set bytes = excluded.bytes where not hr.att_shots.stored returning id into v_id;
  if v_id is null then return jsonb_build_object('skip', 'have_it'); end if;
  return (select jsonb_build_object('id', z.id, 'path', z.path) from hr.att_shots z where z.id = v_id);
 elsif p_action = 'shot_stored' then
  update hr.att_shots set stored = true where id = hr.att_uuid(p->>'id') and profile_id = d.profile_id;
  return jsonb_build_object('ok', found);
 elsif p_action = 'update' then
  select * into r from hr.att_releases where is_current and ready and signature <> '';
  if r.id is null or not s.download_on then return jsonb_build_object('update', null); end if;
  return jsonb_build_object('update', jsonb_build_object('version', r.version, 'path', r.path, 'signature', r.signature, 'notes', r.notes, 'date', r.created_at));
 end if;
 raise exception 'Unknown action.' using errcode = '22023';
end $fn$;

-- Clearing old files: the list to delete, then the rows once the files are gone. Activity goes straight away.
create or replace function public.hr_att_purge(p_done uuid[] default null) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare s hr.att_settings; v_act integer;
begin
 select * into s from hr.att_settings where id;
 if p_done is not null then delete from hr.att_shots where id = any (p_done) and taken_at < now() - make_interval(days => s.shot_days); end if;
 delete from hr.att_activity where ended_at < now() - make_interval(days => s.idle_days); get diagnostics v_act = row_count;
 delete from hr.att_releases where not ready and created_at < now() - interval '1 day';
 return jsonb_build_object('activity', v_act, 'shots', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'path', x.path)) from (select id, path from hr.att_shots where taken_at < now() - make_interval(days => s.shot_days) order by taken_at limit 500) x), '[]'::jsonb));
end $fn$;
create or replace function public.hr_att_purge_dispatch() returns text
language plpgsql security definer set search_path = public, hr, vault, net, pg_temp as $fn$
declare v_key text; v_url text; s hr.att_settings; v_act integer;
begin
 select * into s from hr.att_settings where id;
 delete from hr.att_activity where ended_at < now() - make_interval(days => s.idle_days); get diagnostics v_act = row_count;
 if not exists (select 1 from hr.att_shots where taken_at < now() - make_interval(days => s.shot_days)) then return 'activity ' || v_act; end if;
 select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key' limit 1;
 select decrypted_secret into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url' limit 1;
 if nullif(v_key, '') is null or coalesce(v_url, '') !~ '^https?://[^/]+/functions/v1/staff-admin$' then raise exception 'Old screenshots are waiting but the clean-up address is not set.'; end if;
 perform public.cron_http_post('attendance-purge', url := regexp_replace(v_url, 'staff-admin$', 'attendance-files'), headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key), body := '{"action":"purge"}'::jsonb, timeout_milliseconds := 55000);
 return 'activity ' || v_act || ', screenshots sent for deletion';
end $fn$;

do $$
declare d text := pg_get_functiondef('public.system_tick()'::regprocedure);
begin
 if position('attendance-purge' in d) = 0 then
  if (select count(*) from regexp_matches(d, 'else ''unknown task'' end;', 'g')) <> 1 then raise exception 'STAFF-ATTENDANCE: system_tick anchor not found once'; end if;
  execute replace(d, 'else ''unknown task'' end;', 'when ''attendance-purge'' then public.hr_att_purge_dispatch()::text' || chr(10) || '        else ''unknown task'' end;');
 end if;
end $$;
insert into public.system_tick_tasks(task, kind, at_time) values ('attendance-purge', 'hourly', '00:35') on conflict (task) do nothing;

-- ------------------------------------------------------------------ who may call what
do $$ declare f record; begin
 for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'hr' and p.proname ~ '^att_') or (n.nspname = 'public' and p.proname ~ '^hr_att_') loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then
   execute format('grant execute on function %s to %s', f.sig, case when f.proname in ('hr_att_agent', 'hr_att_purge', 'hr_att_release_finish') then 'service_role' when f.proname = 'hr_att_purge_dispatch' then 'postgres' else 'authenticated' end);
  end if;
 end loop;
end $$;

-- a change made in Switch view is logged, as for every table
select public.admin_view_attach('hr.att_settings');
select public.admin_view_attach('hr.att_divisions');
select public.admin_view_attach('hr.att_departments');
select public.admin_view_attach('hr.att_rules');
select public.admin_view_attach('hr.att_people');
select public.admin_view_attach('hr.att_days');
select public.admin_view_attach('hr.att_devices');
select public.admin_view_attach('hr.att_events');
select public.admin_view_attach('hr.att_requests');
select public.admin_view_attach('hr.att_notices');
select public.admin_view_attach('hr.att_notice_acceptances');
select public.admin_view_attach('hr.att_activity');
select public.admin_view_attach('hr.att_shots');
select public.admin_view_attach('hr.att_shot_views');
select public.admin_view_attach('hr.att_releases');
select public.admin_view_attach('hr.att_log');

do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['attendance-agent', 'attendance-files']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;

-- ------------------------------------------------------------------ the first division: Melbourne
insert into hr.att_divisions(name, address, state) values ('Melbourne', 'Level 8, 310 King Street, Melbourne VIC 3000', 'VIC');
insert into hr.att_rules(scope, scope_id, starts_on, rules) select 'division', id, date '2026-12-01', hr.att_rules_clean('division', '{"timeZone":"Australia/Melbourne","lat":-37.8128,"lng":144.9545,"radius":150,"outside":"block","start":"09:00","finish":"17:00","workDays":[1,2,3,4,5],"lateMinutes":10,
 "breaks":[{"key":"tea","name":"Tea","start":"10:30","minutes":15,"times":1,"on":true},{"key":"lunch","name":"Lunch","start":"12:30","minutes":30,"times":1,"on":true}]}'::jsonb) from hr.att_divisions where name = 'Melbourne';
commit;
