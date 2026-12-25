-- QR-TO-COMPUTER (owner 2026-12-24): a punch in from anywhere (office QR, phone, website, tray) starts the person's own computer counting by itself, and the
-- attendance table says when the computer was not started in time. The punch, the pay hours and the late mark are not touched by anything here.
--   hr.att_computer_starts       one row per punch in: how many minutes the person had, whether a computer was linked, and since when it was on
--   hr.att_settings.start_minutes   Settings › Attendance, "Time to start the computer" (5, 0 to 30); kept with each punch, so a change never alters past days
--   hr.att_devices.autostart     on / off / blocked by Windows, as the app says
-- Activity is cut to the punches by the server's times: a stretch that began a moment before the punch in keeps its part after it.
-- rules-register: QR-TO-COMPUTER
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): an Admin sets it in Settings › Attendance, "Time to start the computer"; the rule is on All rules.
alter table hr.att_settings add column start_minutes integer not null default 5 check (start_minutes between 0 and 30);
-- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): what the app reports; no configurable value.
alter table hr.att_devices add column autostart text check (autostart in ('on', 'off', 'blocked'));

create table hr.att_computer_starts (
 event_id uuid primary key references hr.att_events(id) on delete cascade,
 profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
 punched_at timestamptz not null,
 -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the setting on the day of the punch, copied from Settings › Attendance.
 allowed_minutes integer not null check (allowed_minutes between 0 and 30),
 linked boolean not null,
 started_at timestamptz check (started_at >= punched_at),
 device_id uuid references hr.att_devices(id) on delete set null
);
create index att_computer_starts_find on hr.att_computer_starts(profile_id, punched_at desc);
comment on table hr.att_computer_starts is 'QR-TO-COMPUTER: for each punch in, whether and when the person''s computer was on. It never changes a punch, pay or a late mark.';
alter table hr.att_computer_starts enable row level security;
revoke all on hr.att_computer_starts from public, anon, authenticated;
select public.admin_view_attach('hr.att_computer_starts');

create function hr.att_computer_wait() returns trigger
language plpgsql security definer set search_path = hr, pg_temp as $fn$
declare s hr.att_settings;
begin
 if new.supersedes is not null then
  -- a corrected time: the computer is still judged by the moment of the real punch
  insert into hr.att_computer_starts(event_id, profile_id, punched_at, allowed_minutes, linked, started_at, device_id)
   select new.id, c.profile_id, c.punched_at, c.allowed_minutes, c.linked, c.started_at, c.device_id from hr.att_computer_starts c where c.event_id = new.supersedes;
  return new;
 end if;
 if new.source = 'correction' then return new; end if;
 select * into s from hr.att_settings where id;
 if not (s.attendance_on and s.agent_on) then return new; end if;
 insert into hr.att_computer_starts(event_id, profile_id, punched_at, allowed_minutes, linked, started_at, device_id)
  -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  values (new.id, new.profile_id, new.at, s.start_minutes, exists (select 1 from hr.att_devices d where d.profile_id = new.profile_id and d.cancelled_at is null),
   -- punched in the tray: the computer is on
   case when new.source = 'desktop' then new.at end, new.device_id);
 return new;
end $fn$;
create trigger att_computer_wait after insert on hr.att_events for each row when (new.kind = 'in') execute function hr.att_computer_wait();

-- The parts of a period in which the person was working (punched in, not on a break), from the punches that count.
create function hr.att_work_spans(p_profile uuid, p_from timestamptz, p_to timestamptz) returns table(event_id uuid, started timestamptz, ended timestamptz)
language sql stable security definer set search_path = hr, pg_temp as $fn$
 with e as (select x.id, x.kind, x.at, lead(x.at) over w as next_at, max(x.at) filter (where x.kind = 'in') over (w rows between unbounded preceding and current row) as in_at
  -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  from hr.att_events x where x.profile_id = p_profile and x.kind <> 'void' and x.at <= p_to and x.at > p_from - interval '3 days' and not exists (select 1 from hr.att_events s where s.supersedes = x.id)
  window w as (order by x.at, case x.kind when 'break_end' then 0 else 1 end, x.recorded_at)),
 -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
 z as (select e.id, greatest(e.at, p_from) as a, least(coalesce(e.next_at, p_to), p_to, coalesce(e.in_at, e.at) + make_interval(hours => coalesce((select s.open_shift_flag_hours from hr.settings s where s.id), 14))) as b from e where e.kind in ('in', 'break_end'))
 select z.id, z.a, z.b from z where z.b > z.a order by z.a;
$fn$;

-- One day: was the computer started in time after each punch in. starting = still within the minutes given; gaps = from the punch in until the computer
-- was on (or the punch out, or now), without breaks. Nothing for a day from before this, and never a gap without a linked computer.
create function hr.att_computer_json(p_day uuid) returns jsonb
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
declare r record; v_now timestamptz := clock_timestamp(); v_out timestamptz; v_a timestamptz; v_b timestamptz; v_open boolean; v_m integer; v_total integer := 0; v_gaps jsonb := '[]'; v_starting timestamptz; v_linked boolean;
 -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
 v_hours integer := coalesce((select s.open_shift_flag_hours from hr.settings s where s.id), 14);
begin
 for r in select e.id, e.at, c.* from hr.att_effective(p_day) e join hr.att_computer_starts c on c.event_id = e.id where e.kind = 'in' order by e.at loop
  v_linked := coalesce(v_linked, false) or r.linked;
  continue when not r.linked;
  select min(o.at) into v_out from hr.att_effective(p_day) o where o.kind = 'out' and o.at >= r.at;
  -- no punch out for too long: nothing is guessed
  continue when v_out is null and r.started_at is null and v_now - r.at > make_interval(hours => v_hours);
  v_open := v_out is null and r.started_at is null;
  v_a := greatest(r.at, r.punched_at); v_b := least(coalesce(r.started_at, v_now), coalesce(v_out, v_now));
  if coalesce(r.started_at, v_out, v_now) - r.punched_at <= make_interval(mins => r.allowed_minutes) then
   if v_open then v_starting := r.punched_at + make_interval(mins => r.allowed_minutes); end if;
   continue;
  end if;
  select floor(coalesce(sum(extract(epoch from w.ended - w.started)), 0) / 60)::integer into v_m from hr.att_work_spans(r.profile_id, v_a, v_b) w;
  continue when v_m < 1;
  v_total := v_total + v_m;
  -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  v_gaps := v_gaps || jsonb_build_object('from', v_a, 'to', case when not v_open then v_b end, 'minutes', v_m, 'open', v_open);
 end loop;
 if v_linked is null then return null; end if;
 return jsonb_build_object('linked', v_linked, 'startingUntil', v_starting, 'minutes', v_total, 'gaps', v_gaps);
end $fn$;

-- ------------------------------------------------------------------ this computer belongs to the person signed in on it
create or replace function public.hr_att_device_link(p_hash text, p_name text, p_os text, p_version text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.require_me(); s hr.att_settings; d hr.att_devices;
begin
 perform hr.att_real_person();
 select * into s from hr.att_settings where id;
 -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
 if not (s.attendance_on and s.agent_on) then raise exception 'The desktop agent is not switched on.' using errcode = '42501'; end if;
 if coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'This computer could not be linked.' using errcode = '22023'; end if;
 select * into d from hr.att_devices where token_hash = p_hash for update;
 if d.id is not null and d.cancelled_at is not null then return jsonb_build_object('linked', false, 'reason', 'cancelled'); end if;
 if d.id is not null and d.profile_id <> v then
  -- another person signed in on this computer: the first link ends at once, before they have accepted the notice too, so nothing they do is the first person's
  update hr.att_devices set cancelled_at = now(), cancelled_by = auth.uid(), recording = false, cancel_reason = 'Another person signed in on this computer' where id = d.id;
  perform hr.att_note('device_changed_person', d.profile_id, jsonb_build_object('device', d.name));
  return jsonb_build_object('linked', false, 'reason', 'changed');
 end if;
 if not hr.att_accepted(v) then raise exception 'Read and accept what is recorded first.' using errcode = '42501'; end if;
 if d.id is null then
  if (select count(*) from hr.att_devices x where x.profile_id = v and x.linked_at > now() - interval '1 day') >= 20 then raise exception 'Too many computers linked today. Try again tomorrow.' using errcode = '22023'; end if;
  insert into hr.att_devices(profile_id, token_hash, name, os, app_version) values (v, p_hash, left(coalesce(p_name, ''), 120), left(coalesce(p_os, ''), 80), left(coalesce(p_version, ''), 40)) returning * into d;
  perform hr.att_note('device_linked', v, jsonb_build_object('device', d.name));
 end if;
 return jsonb_build_object('linked', true, 'deviceId', d.id);
end $fn$;

-- ------------------------------------------------------------------ the desktop app
-- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
create or replace function public.hr_att_agent(p_hash text, p_action text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
-- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
declare d hr.att_devices; s hr.att_settings; v_ok boolean; v_status jsonb; v_from timestamptz; v_to timestamptz; v_late boolean; v_at timestamptz; v_id uuid; x jsonb; n integer := 0; r hr.att_releases; v_client uuid; v_ready timestamptz; v_in hr.att_events; v_piece uuid; v_spans integer; sp record;
begin
 select * into d from hr.att_devices where token_hash = p_hash;
 if d.id is null then return jsonb_build_object('error', 'not_linked'); end if;
 if d.cancelled_at is not null then return jsonb_build_object('error', 'cancelled', 'reason', d.cancel_reason); end if;
 -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
 if not exists (select 1 from hr.staff_profiles q where q.id = d.profile_id and q.status = 'active') then return jsonb_build_object('error', 'cancelled', 'reason', 'This staff account is not active.'); end if;
 select * into s from hr.att_settings where id;
 v_ok := s.attendance_on and s.agent_on and hr.att_accepted(d.profile_id);
 if p_action = 'sync' then
  update hr.att_devices set last_seen_at = now(), recording = v_ok and coalesce((p->>'recording')::boolean, false), app_version = left(coalesce(p->>'version', app_version), 40),
   autostart = case when p->>'autostart' in ('on', 'off', 'blocked') then p->>'autostart' else autostart end where id = d.id;
  -- since when this computer has been on without a pause: said by the app from 1.0.2 on; an older app was on at its last call
  v_ready := case when jsonb_typeof(p->'readyAge') = 'number' then now() - make_interval(secs => least(greatest((p->>'readyAge')::double precision, 0), 86400 * 3))
   when d.last_seen_at > now() - interval '90 seconds' then d.last_seen_at else now() end;
  update hr.att_computer_starts c set started_at = greatest(c.punched_at, v_ready), device_id = d.id
   -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
   where c.profile_id = d.profile_id and c.punched_at > now() - interval '3 days' and c.linked and (c.started_at is null or c.started_at > greatest(c.punched_at, v_ready))
    and not exists (select 1 from hr.att_events e where e.profile_id = c.profile_id and e.kind = 'out' and e.at > c.punched_at and e.at <= v_ready and not exists (select 1 from hr.att_events y where y.supersedes = e.id));
  v_status := hr.att_status(d.profile_id);
  -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  if v_status->>'state' in ('in', 'break') then select e.* into v_in from hr.att_effective((v_status->'day'->>'dayId')::uuid) e where e.kind = 'in' and e.at <= now() order by e.at desc, e.recorded_at desc limit 1; end if;
  -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  return v_status || jsonb_build_object('sinceAge', extract(epoch from now() - (v_status->>'since')::timestamptz),
   -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
   'punchedText', 'Punched in ' || to_char(v_in.at at time zone (v_status->>'timeZone'), 'FMHH12:MI am') || case v_in.source when 'qr' then ', by QR' when 'phone' then ', on the phone' when 'desktop' then ', in the tray' when 'correction' then ', by a correction' else ', on the website' end,
   -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
   'agent', v_ok, 'record', v_ok and v_status->>'state' = 'in', 'shots', v_ok and s.shots_on, 'shotSeconds', s.shot_seconds, 'idleSeconds', s.idle_minutes * 60,
   -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
   'why', case when not s.attendance_on then 'Attendance is off' when not s.agent_on then 'The desktop agent is off' when not hr.att_accepted(d.profile_id) then 'Open Skyline and accept what is recorded' end);
 elsif p_action = 'punch' then
  if not v_ok then return jsonb_build_object('refused', 'off', 'message', 'Punch on the Skyline website. The desktop agent is not ready on this computer.'); end if;
  v_client := hr.att_uuid(p->>'id');
  if v_client is null then raise exception 'Unknown punch.' using errcode = '22023'; end if;
  return hr.att_punch_do(d.profile_id, p->>'kind', p->>'breakKey', 'desktop', (p->>'lat')::double precision, (p->>'lng')::double precision, (p->>'accuracy')::double precision, v_client, coalesce((p->>'age')::integer, 0), p->>'reason', d.id);
 elsif p_action = 'activity' then
  if not v_ok then return jsonb_build_object('saved', 0); end if;
  -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  for x in select * from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) limit 500 loop
   v_from := now() - make_interval(secs => least(greatest((x->>'startAge')::double precision, 0), 86400 * 3)); v_to := least(now(), greatest(v_from, now() - make_interval(secs => greatest((x->>'endAge')::double precision, 0))));
   v_id := hr.att_uuid(x->>'id');
   continue when v_id is null or x->>'kind' not in ('active', 'idle');
   v_late := coalesce((x->>'endAge')::double precision, 0) > 180; v_spans := 0;
   -- only the parts inside the punches count, by the server's times: before a punch in, on a break and after a punch out nothing is kept
   for sp in select * from hr.att_work_spans(d.profile_id, v_from, v_to) loop
    v_spans := v_spans + 1; v_from := sp.started; v_to := sp.ended;
    v_piece := case when v_spans = 1 then v_id else md5(v_id::text || sp.event_id::text)::uuid end;
    -- two computers at once: only the part not already covered
    select greatest(v_from, coalesce(max(a.ended_at), v_from)) into v_from from hr.att_activity a where a.profile_id = d.profile_id and a.id <> v_piece and a.started_at <= v_from and a.ended_at > v_from;
    continue when v_to <= v_from and not exists (select 1 from hr.att_activity a where a.id = v_piece);
    insert into hr.att_activity(id, profile_id, device_id, kind, started_at, ended_at, late) values (v_piece, d.profile_id, d.id, x->>'kind', v_from, greatest(v_from, v_to), v_late)
     on conflict (id) do update set ended_at = greatest(hr.att_activity.ended_at, excluded.ended_at) where hr.att_activity.profile_id = d.profile_id and hr.att_activity.kind = excluded.kind;
   end loop;
   continue when v_spans = 0;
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

-- One change inside a function that stays as it is otherwise; the text must be there exactly once.
create function pg_temp.patch(f regprocedure, a text, b text) returns void language plpgsql as $fn$
declare d text := pg_get_functiondef(f); n integer := (length(d) - length(replace(d, a, ''))) / length(a);
begin
 if n <> 1 then raise exception 'QR-TO-COMPUTER: % found % times in %', a, n, f; end if;
 execute replace(d, a, b);
end $fn$;

-- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
select pg_temp.patch('hr.att_row_json(uuid,date,text)', $a$'hasApp', dv.seen is not null,$a$,
 $b$'computer', hr.att_computer_json(d.id), 'autoStart', case when v_is_today then (select x.autostart from hr.att_devices x where x.profile_id = p_profile and x.cancelled_at is null order by x.last_seen_at desc nulls last limit 1) end,
  'hasApp', case when v_is_today then exists (select 1 from hr.att_devices x where x.profile_id = p_profile and x.cancelled_at is null) else false end,$b$);
-- Admins and managers only, as with activity
select pg_temp.patch('public.hr_att_day(uuid,date)', $a$'plain', not v_full,$a$, $b$'plain', not v_full, 'computer', case when v_full then hr.att_computer_json(v_day) end,$b$);
select pg_temp.patch('hr.att_config()', $a$'version', d.app_version,$a$, $b$'version', d.app_version, 'autoStart', d.autostart,$b$);
-- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
select pg_temp.patch('public.hr_att_config_save(text,jsonb)', $a$idle_days = coalesce((p->>'idle_days')::integer, idle_days),$a$,
 $b$idle_days = coalesce((p->>'idle_days')::integer, idle_days), start_minutes = coalesce((p->>'start_minutes')::integer, start_minutes),$b$);

-- ------------------------------------------------------------------ the notice: it starts with Windows and with a punch in from any device (a new version, accepted again)
select pg_temp.patch('hr.att_notice_sync()', $a$'words', 2$a$, $b$'words', 3$b$);
select pg_temp.patch('hr.att_notice_sync()', $a$and only while you are punched in. Recording$a$,
 $b$and only while you are punched in. The app starts with Windows and begins recording by itself when you punch in on any device, such as with the office QR code or on your phone, and Skyline notes when the app was started. Recording$b$);
select hr.att_notice_sync();

do $$ declare f regprocedure; begin
 foreach f in array array['hr.att_computer_wait()', 'hr.att_work_spans(uuid,timestamptz,timestamptz)', 'hr.att_computer_json(uuid)']::regprocedure[] loop
  execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
commit;
