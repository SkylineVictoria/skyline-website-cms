-- ONE-PUNCH (owner 2026-12-24): while attendance is on there is one punch for staff, the new Attendance. Every attendance punch, however it comes (website,
-- phone, tray, sent late, a correction, a refused location), writes its pay punch (hr.time_events) in the same database step with the same server time; if
-- either fails, neither is saved. HR's pay corrections write back the same way. No pay rule, rate, total, export or approval function is changed here.
--   in -> punch_in, break_start (every attendance break) -> break_start, break_end -> break_end, out -> punch_out, void -> void. One to one: a break is
--   taken out of the pay hours once, as before.
--   hr.att_time_links    which attendance punch and pay punch are the same press
--   hr.att_settings.one_punch_since   when attendance was last switched on; nothing earlier is copied, closed or guessed
-- Employee view: the server no longer sends a person their own active / idle time, activity or screenshots; Admins and managers keep them; an Admin can
-- export one person's records for a period (logged).
-- rules-register: ONE-PUNCH
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table hr.att_time_links (
 att_event_id uuid primary key references hr.att_events(id) on delete cascade,
 time_event_id uuid not null unique references hr.time_events(id) on delete cascade
);
comment on table hr.att_time_links is 'ONE-PUNCH: the attendance punch and the pay punch of one press.';
alter table hr.att_time_links enable row level security;
revoke all on hr.att_time_links from public, anon, authenticated;
select public.admin_view_attach('hr.att_time_links');

alter table hr.att_settings add column one_punch_since timestamptz;
update hr.att_settings set one_punch_since = now() where id and attendance_on;
create or replace function hr.att_one_punch_since() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $fn$
begin
 if new.attendance_on is distinct from old.attendance_on then new.one_punch_since := case when new.attendance_on then clock_timestamp() end; end if;
 return new;
end $fn$;
create trigger att_one_punch_since before update of attendance_on on hr.att_settings for each row execute function hr.att_one_punch_since();

-- ------------------------------------------------------------------ attendance -> pay
create or replace function hr.att_to_pay() returns trigger
language plpgsql security definer set search_path = hr, pg_temp as $fn$
declare v_since timestamptz; o hr.time_events; v_in uuid; v_new uuid; v_at timestamptz := new.at;
begin
 if coalesce(current_setting('skyline.one_punch', true), '') = 'on' then return new; end if;
 if new.supersedes is not null then
  select t.* into o from hr.att_time_links l join hr.time_events t on t.id = l.time_event_id where l.att_event_id = new.supersedes;
  if o.id is null then return new; end if; -- a punch from before the one punch: it was never in the pay hours, so nothing is added to them
  if exists (select 1 from hr.time_events s where s.supersedes = o.id) then raise exception 'That time was already corrected. Open the day again.' using errcode = '22023'; end if;
  if hr.period_locked_for(new.profile_id, o.at) then raise exception 'That day is in a locked or exported pay period.' using errcode = '22023'; end if;
  if new.kind = 'void' then v_at := o.at; end if;
 else
  if new.kind <> 'in' then select e.id into v_in from hr.att_effective(new.day_id) e where e.kind = 'in' and e.at <= new.at order by e.at desc, e.recorded_at desc limit 1; end if;
  if v_in is not null then
   -- a break or punch out of a stretch that began before the one punch: its punch in is not in the pay hours, so this is not either
   if not exists (select 1 from hr.att_time_links l where l.att_event_id = v_in) then return new; end if;
   -- attendance was off in between and the old clock went on with this shift: its own punches count, not a second time from here
   if new.source <> 'correction' and exists (select 1 from hr.att_events i, hr.time_effective(new.profile_id, i.at) t where i.id = v_in and not exists (select 1 from hr.att_time_links l where l.time_event_id = t.id)) then return new; end if;
  else
   select s.one_punch_since into v_since from hr.att_settings s where s.id;
   if v_since is null or new.at < v_since then return new; end if;
  end if;
 end if;
 if (new.source = 'correction' or new.late) and hr.period_locked_for(new.profile_id, v_at) then raise exception 'That day is in a locked or exported pay period.' using errcode = '22023'; end if;
 perform set_config('skyline.one_punch', 'on', true);
 insert into hr.time_events(profile_id, kind, at, source, supersedes, reason, recorded_by, recorded_at)
  values (new.profile_id, case new.kind when 'in' then 'punch_in' when 'out' then 'punch_out' else new.kind end, v_at,
   case new.source when 'correction' then 'correction' when 'phone' then 'mobile' else 'web' end, o.id, case when new.source = 'correction' then coalesce(nullif(btrim(new.reason), ''), 'Attendance correction') else '' end,
   coalesce(new.recorded_by, (select p.auth_user_id from hr.staff_profiles p where p.id = new.profile_id), new.profile_id), new.recorded_at) returning id into v_new;
 perform set_config('skyline.one_punch', '', true);
 insert into hr.att_time_links(att_event_id, time_event_id) values (new.id, v_new);
 -- a punch sent late changes hours that may already be approved: approved again, as after a correction
 if new.late and new.source <> 'correction' then perform hr.reset_approval(new.profile_id, hr.local_date(v_at) - 1, hr.local_date(v_at) + 1); end if;
 return new;
end $fn$;
create trigger att_to_pay after insert on hr.att_events for each row execute function hr.att_to_pay();

-- ------------------------------------------------------------------ HR's pay corrections -> attendance
create or replace function hr.pay_to_att() returns trigger
language plpgsql security definer set search_path = hr, pg_temp as $fn$
declare v_since timestamptz; o hr.att_events; v_in uuid; v_day uuid; v_date date; p record; v_new uuid; v_kind text := case new.kind when 'punch_in' then 'in' when 'punch_out' then 'out' else new.kind end; v_break text;
begin
 if coalesce(current_setting('skyline.one_punch', true), '') = 'on' then return new; end if;
 if new.supersedes is not null then
  select e.* into o from hr.att_time_links l join hr.att_events e on e.id = l.att_event_id where l.time_event_id = new.supersedes;
  if o.id is null then return new; end if;
  v_day := o.day_id;
 elsif new.kind = 'punch_in' then
  select s.one_punch_since into v_since from hr.att_settings s where s.id;
  if v_since is null or new.at < v_since then return new; end if;
  v_date := (new.at at time zone hr.att_person_tz(new.profile_id))::date;
  select d.id into v_day from hr.att_days d where d.profile_id = new.profile_id and d.work_date = v_date;
  if v_day is null then
   select * into p from hr.att_person_on(new.profile_id, v_date);
   insert into hr.att_days(profile_id, work_date, division_id, department_id, rules) values (new.profile_id, v_date, p.division_id, p.department_id, hr.att_rules_for(new.profile_id, v_date)) returning id into v_day;
  end if;
 else
  select t.id into v_in from hr.time_effective(new.profile_id, null, new.at) t where t.kind = 'punch_in' order by t.at desc, t.recorded_at desc limit 1;
  select e.day_id into v_day from hr.att_time_links l join hr.att_events e on e.id = l.att_event_id where l.time_event_id = v_in;
  if v_day is null then return new; end if; -- a shift of the old clock only
 end if;
 if v_kind = 'break_start' then v_break := coalesce(o.break_key, 'other');
 elsif v_kind = 'break_end' then v_break := coalesce(o.break_key, (select e.break_key from hr.att_effective(v_day) e where e.kind = 'break_start' and e.at <= new.at order by e.at desc limit 1)); end if;
 perform set_config('skyline.one_punch', 'on', true);
 insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, place, place_division_id, distance_m, accuracy_m, supersedes, reason, recorded_by, recorded_at)
  values (new.profile_id, v_day, v_kind, v_break, new.at, 'correction', case when o.kind = v_kind and o.place <> 'pending' then o.place else 'not_checked' end,
   case when o.kind = v_kind then o.place_division_id end, case when o.kind = v_kind then o.distance_m end, case when o.kind = v_kind then o.accuracy_m end, o.id, new.reason, new.recorded_by, clock_timestamp()) returning id into v_new;
 perform set_config('skyline.one_punch', '', true);
 insert into hr.att_time_links(att_event_id, time_event_id) values (v_new, new.id);
 return new;
end $fn$;
create trigger pay_to_att after insert on hr.time_events for each row when (new.source = 'correction') execute function hr.pay_to_att();

-- ------------------------------------------------------------------ the old clock while attendance is on
-- The latest punch in of the old clock that has no punch out: never closed or guessed, shown to HR and to the person.
create or replace function hr.att_old_open(p_profile uuid) returns table(in_id uuid, in_at timestamptz, last_kind text, last_at timestamptz, next_in timestamptz)
language sql stable security definer set search_path = hr, pg_temp as $fn$
 with ins as (select e.id, e.at, lead(e.at) over (order by e.at, e.recorded_at) as next_at, exists (select 1 from hr.att_time_links l where l.time_event_id = e.id) as linked
   from hr.time_effective(p_profile) e where e.kind = 'punch_in')
 select i.id, i.at, z.kind, z.at, i.next_at from ins i
  cross join lateral (select e.kind, e.at from hr.time_effective(p_profile, i.at) e where i.next_at is null or e.at < i.next_at order by e.at desc, e.recorded_at desc limit 1) z
 where not i.linked and z.kind <> 'punch_out' and (select s.attendance_on from hr.att_settings s where s.id) order by i.at desc limit 1;
$fn$;
create or replace function hr.att_old_close(p_profile uuid, p_in uuid, p_at timestamptz, p_reason text) returns void
language plpgsql security definer set search_path = hr, pg_temp as $fn$
declare o record;
begin
 perform pg_advisory_xact_lock(hashtext('hr.time_events'), hashtext(p_profile::text));
 select * into o from hr.att_old_open(p_profile);
 if o.in_id is null or o.in_id <> p_in then raise exception 'That old punch was already corrected.' using errcode = '22023'; end if;
 if p_at is null or p_at > now() then raise exception 'A time cannot be in the future.' using errcode = '22023'; end if;
 if p_at <= o.last_at or p_at > o.in_at + interval '24 hours' or (o.next_in is not null and p_at >= o.next_in) then raise exception 'The punch out must be after the punch in, within 24 hours and before the next punch in.' using errcode = '22023'; end if;
 if hr.period_locked_for(p_profile, o.in_at) or hr.period_locked_for(p_profile, p_at) then raise exception 'That day is in a locked or exported pay period.' using errcode = '22023'; end if;
 if o.last_kind = 'break_start' then
  insert into hr.time_events(profile_id, kind, at, source, reason, recorded_by, recorded_at) values (p_profile, 'break_end', p_at, 'correction', p_reason, auth.uid(), clock_timestamp());
 end if;
 insert into hr.time_events(profile_id, kind, at, source, reason, recorded_by, recorded_at) values (p_profile, 'punch_out', p_at, 'correction', p_reason, auth.uid(), clock_timestamp());
end $fn$;
alter table hr.att_requests drop constraint att_requests_kind_check;
alter table hr.att_requests add constraint att_requests_kind_check check (kind in ('location', 'correction', 'old_punch'));

-- The person asks (a manager or Admin decides); a manager or Admin puts another person's time in at once, with a reason.
create or replace function public.hr_att_old_punch(p_profile uuid, p_in uuid, p_out timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := coalesce(p_profile, hr.me_profile()); o record; v_reason text := left(btrim(coalesce(p_reason, '')), 500); q hr.att_requests;
begin
 perform hr.att_must_see(v); perform hr.att_real_person();
 if char_length(v_reason) < 5 then raise exception 'Write the reason for the correction.' using errcode = '22023'; end if;
 select * into o from hr.att_old_open(v);
 if o.in_id is null or o.in_id is distinct from p_in then raise exception 'That old punch was already corrected.' using errcode = '22023'; end if;
 if p_out is null or p_out > now() then raise exception 'A time cannot be in the future.' using errcode = '22023'; end if;
 if p_out <= o.last_at or p_out > o.in_at + interval '24 hours' or (o.next_in is not null and p_out >= o.next_in) then raise exception 'The punch out must be after the punch in, within 24 hours and before the next punch in.' using errcode = '22023'; end if;
 if coalesce(hr.att_oversees(v), false) and v is distinct from hr.me_profile() then
  perform hr.att_old_close(v, p_in, p_out, v_reason);
  perform hr.att_note('old_punch_closed', v, jsonb_build_object('in', o.in_at, 'out', p_out, 'reason', v_reason));
  return jsonb_build_object('done', true);
 end if;
 if exists (select 1 from hr.att_requests x where x.profile_id = v and x.kind = 'old_punch' and x.status = 'pending') then raise exception 'Your request is already waiting for a decision.' using errcode = '22023'; end if;
 insert into hr.att_requests(profile_id, kind, work_date, changes, reason, created_by) values (v, 'old_punch', hr.local_date(o.in_at),
  jsonb_build_array(jsonb_build_object('action', 'add', 'kind', 'out', 'at', p_out, 'oldIn', o.in_at, 'oldId', o.in_id)), v_reason, auth.uid()) returning * into q;
 return jsonb_build_object('done', false, 'request', hr.att_request_json(q));
end $fn$;

-- ------------------------------------------------------------------ what the employee's own screens get
create or replace function hr.att_plain(j jsonb) returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $fn$ select j - 'activeMinutes' - 'idleMinutes' - 'activityPercent' $fn$;
create or replace function hr.att_must_oversee(p_profile uuid) returns void
language plpgsql stable security definer set search_path = hr, pg_temp as $fn$
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 if not coalesce(hr.att_oversees(p_profile), false) then raise exception 'Only an Admin or the person''s manager can open this. Ask HR for a copy of your own records.' using errcode = '42501'; end if;
end $fn$;

create or replace function public.hr_att_me() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.me_profile(); s hr.att_settings; n hr.att_notices; a record;
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 select * into s from hr.att_settings where id;
 if v is null then return jsonb_build_object('on', false, 'staff', false, 'downloadOn', s.download_on and hr.is_admin()); end if;
 select * into n from hr.att_notices order by version desc limit 1;
 select x.* into a from hr.att_person_on(v, (now() at time zone hr.att_person_tz(v))::date) x;
 -- devices: only what the desktop app needs to know that this computer is linked
 return hr.att_status(v) || jsonb_build_object('staff', true, 'agentOn', s.attendance_on and s.agent_on, 'downloadOn', s.download_on,
  'isManager', hr.att_is_manager(), 'isAdmin', hr.is_admin(), 'anywhere', coalesce(a.anywhere, false),
  'offices', coalesce((select jsonb_agg(d.name order by d.id <> a.division_id, d.name) from hr.att_divisions d where d.is_active and (d.id = a.division_id or d.id = any (a.allowed))), '[]'::jsonb),
  'oldPunch', (select jsonb_build_object('id', o.in_id, 'at', o.in_at, 'timeZone', hr.tz(), 'waiting', exists (select 1 from hr.att_requests q where q.profile_id = v and q.kind = 'old_punch' and q.status = 'pending')) from hr.att_old_open(v) o),
  'notice', jsonb_build_object('version', n.version, 'lines', n.lines, 'date', n.created_at, 'acceptedAt', (select x.accepted_at from hr.att_notice_acceptances x where x.profile_id = v and x.version = n.version),
    'earlier', (select jsonb_build_object('version', x.version, 'at', x.accepted_at) from hr.att_notice_acceptances x where x.profile_id = v and x.version < n.version order by x.version desc limit 1)),
  'devices', coalesce((select jsonb_agg(jsonb_build_object('hash', d.token_hash) order by d.last_seen_at desc nulls last) from hr.att_devices d where d.profile_id = v and d.cancelled_at is null), '[]'::jsonb),
  'waiting', (select count(*) from hr.att_requests q where q.status = 'pending' and q.profile_id <> v and hr.att_oversees(q.profile_id)));
end $fn$;

-- One change inside a function that stays as it is otherwise; the text must be there exactly once.
create function pg_temp.patch(f regprocedure, a text, b text) returns void language plpgsql as $fn$
declare d text := pg_get_functiondef(f); n integer := (length(d) - length(replace(d, a, ''))) / length(a);
begin
 if n <> 1 then raise exception 'ONE-PUNCH: % found % times in %', a, n, f; end if;
 execute replace(d, a, b);
end $fn$;

select pg_temp.patch('hr.att_status(uuid)', $a$'day', hr.att_day_json(v_day)$a$, $b$'day', hr.att_plain(hr.att_day_json(v_day))$b$);
select pg_temp.patch('hr.att_day_json(uuid)', $a$v_places := v_places || jsonb_build_object('kind', r.kind, 'at', r.at,$a$,
 $b$v_places := v_places || jsonb_build_object('kind', r.kind, 'at', r.at, 'request', (select q.status from hr.att_requests q where q.event_id = r.id order by q.created_at desc limit 1),$b$);
-- a day: the employee's own screen (no person named) gets no activity and no screenshots; Admins and managers do
select pg_temp.patch('public.hr_att_day(uuid,date)', $a$v_tz text; v_json jsonb;$a$, $b$v_tz text; v_json jsonb; v_full boolean := p_profile is not null and coalesce(hr.att_oversees(p_profile), false);$b$);
select pg_temp.patch('public.hr_att_day(uuid,date)', $a$v_json := hr.att_day_json(v_day);$a$, $b$v_json := case when v_full then hr.att_day_json(v_day) else hr.att_plain(hr.att_day_json(v_day)) end;$b$);
select pg_temp.patch('public.hr_att_day(uuid,date)', $a$'mine', coalesce($a$,
 $b$'plain', not v_full, 'oldPunch', (select jsonb_build_object('id', o.in_id, 'at', o.in_at, 'timeZone', hr.tz()) from hr.att_old_open(v_profile) o), 'mine', coalesce($b$);
select pg_temp.patch('public.hr_att_day(uuid,date)', $a$from hr.att_activity a where v_day is not null$a$, $b$from hr.att_activity a where v_full and v_day is not null$b$);
select pg_temp.patch('public.hr_att_day(uuid,date)', $a$from hr.att_shots x where v_day is not null$a$, $b$from hr.att_shots x where v_full and v_day is not null$b$);
select pg_temp.patch('public.hr_att_month(uuid,date)', $a$- 'segments' - 'places'$a$,
 $b$- 'segments' - case when p_profile is not null and coalesce(hr.att_oversees(p_profile), false) then '{}'::text[] else '{activeMinutes,idleMinutes,activityPercent}'::text[] end$b$);
select pg_temp.patch('public.hr_att_shots_open(uuid[])', $a$perform hr.att_must_see(r.profile_id);$a$, $b$perform hr.att_must_oversee(r.profile_id);$b$);
select pg_temp.patch('public.hr_att_shot_views(uuid,date)', $a$perform hr.att_must_see(p_profile);$a$, $b$perform hr.att_must_oversee(p_profile);$b$);

-- the Admin and manager table: where the first punch in and the last punch out were, and an old punch still open
select pg_temp.patch('hr.att_row_json(uuid,date,text)', $a$'flags', coalesce(j->'flags', '[]'::jsonb),$a$,
 $b$'flags', coalesce(j->'flags', '[]'::jsonb),
  'placeIn', (select x.p from jsonb_array_elements(coalesce(j->'places', '[]'::jsonb)) with ordinality x(p, n) where x.p->>'kind' = 'in' order by x.n limit 1),
  'placeOut', case when j->>'lastOut' is not null then (select x.p from jsonb_array_elements(coalesce(j->'places', '[]'::jsonb)) with ordinality x(p, n) where x.p->>'kind' = 'out' order by x.n desc limit 1) end,
  'oldPunch', case when v_is_today then (select o.in_at from hr.att_old_open(p_profile) o) end,$b$);

-- ------------------------------------------------------------------ the punch: outside the office where it is allowed waits for the manager; a late one never changes a locked pay period
select pg_temp.patch('hr.att_punch_do(uuid,text,text,text,double precision,double precision,double precision,uuid,integer,text,uuid)',
 $a$if v_late and v_last is not null and v_at < v_last then$a$, $b$if v_late and hr.period_locked_for(p_profile, v_at) then v_code := 'late'; v_refuse := 'That day is already in a locked pay period.';
 elsif v_late and v_last is not null and v_at < v_last then$b$);
select pg_temp.patch('hr.att_punch_do(uuid,text,text,text,double precision,double precision,double precision,uuid,integer,text,uuid)',
 $a$if v_place = 'pending' then$a$, $b$if v_place = 'outside' then
  v_reason := left('Punched ' || p_kind || ' outside the office, ' || pl.distance || ' m from ' || (select n.name from hr.att_divisions n where n.id = pl.division_id) || '.' || case when v_reason <> '' then ' ' || v_reason else '' end, 500);
 end if;
 if v_place in ('pending', 'outside') then$b$);
select pg_temp.patch('hr.att_request_json(hr.att_requests)', $a$'event', (select jsonb_build_object('kind', e.kind, 'at', e.at)$a$, $b$'event', (select jsonb_build_object('kind', e.kind, 'at', e.at, 'place', e.place, 'distance', e.distance_m)$b$);
-- corrections in time order, so a punch in is always there before what follows it
select pg_temp.patch('public.hr_att_decide(uuid,boolean,text)', $a$for c in select * from jsonb_array_elements(q.changes) loop$a$,
 $b$for c in select x.v from jsonb_array_elements(q.changes) with ordinality x(v, n) order by case x.v->>'action' when 'remove' then 0 when 'change' then 1 else 2 end, (x.v->>'at')::timestamptz, case x.v->>'kind' when 'break_end' then 0 else 1 end, x.n loop$b$);
select pg_temp.patch('public.hr_att_decide(uuid,boolean,text)', $a$elsif q.kind = 'correction' and p_approve then$a$, $b$elsif q.kind = 'old_punch' and p_approve then
  perform hr.att_old_close(q.profile_id, (q.changes->0->>'oldId')::uuid, (q.changes->0->>'at')::timestamptz, q.reason);
 elsif q.kind = 'correction' and p_approve then$b$);
select pg_temp.patch('public.hr_att_request_cancel(uuid)', $a$and kind = 'correction'$a$, $b$and kind in ('correction', 'old_punch')$b$);
select pg_temp.patch('public.hr_time_punch(text,text)', $a$if p_kind not in ('punch_in', 'break_start', 'break_end', 'punch_out') then$a$,
 $b$if (select s.attendance_on from hr.att_settings s where s.id) then raise exception 'Punch in from Attendance.' using errcode = '42501'; end if; -- rule-policy: technical one-punch 2026-12-24 owner (ONE-PUNCH): one punch while attendance is on; the switch is in Settings › Attendance
 if p_kind not in ('punch_in', 'break_start', 'break_end', 'punch_out') then$b$);

select pg_temp.patch('hr.att_config()', $a$to_jsonb(s) - 'id' - 'updated_by'$a$, $b$to_jsonb(s) - 'id' - 'updated_by' - 'one_punch_since'$b$);
select pg_temp.patch('public.hr_att_config_save(text,jsonb)', $a$k.key not in ('updated_at', 'updated_by')$a$, $b$k.key not in ('updated_at', 'updated_by', 'one_punch_since')$b$);

-- ------------------------------------------------------------------ the notice: staff no longer see their own screenshots on the website, so its words change (a new version, accepted again)
select pg_temp.patch('hr.att_notice_sync()', $a$'idleDays', s.idle_days);$a$, $b$'idleDays', s.idle_days, 'words', 2);$b$);
select pg_temp.patch('hr.att_notice_sync()', $a$'text', 'You, your manager, and Admin and HR. Every time someone opens a screenshot it is logged.'$a$,
 $b$'text', 'Your manager, and Admin and HR. It is not shown on your own screens; ask HR for a copy of yours at any time. Every time someone opens a screenshot it is logged.'$b$);
select hr.att_notice_sync();

-- ------------------------------------------------------------------ a person's own records on request: an Admin exports them for a period
create or replace function public.hr_att_export(p_profile uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_tz text; v_a timestamptz; v_b timestamptz; v_out jsonb;
begin
 perform hr.require_admin(); perform hr.att_real_person();
 if not exists (select 1 from hr.staff_profiles p where p.id = p_profile) then raise exception 'Person not found.' using errcode = 'P0002'; end if;
 if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 then raise exception 'Choose a period of up to 31 days.' using errcode = '22023'; end if;
 v_tz := hr.att_person_tz(p_profile); v_a := p_from::timestamp at time zone v_tz; v_b := (p_to + 1)::timestamp at time zone v_tz;
 v_out := jsonb_build_object('name', (select hr.staff_name(p) from hr.staff_profiles p where p.id = p_profile), 'from', p_from, 'to', p_to, 'timeZone', v_tz,
  'days', coalesce((select jsonb_agg(hr.att_day_json(d.id) order by d.work_date) from hr.att_days d where d.profile_id = p_profile and d.work_date between p_from and p_to), '[]'::jsonb),
  'activity', coalesce((select jsonb_agg(jsonb_build_object('kind', a.kind, 'from', a.started_at, 'to', a.ended_at) order by a.started_at) from hr.att_activity a where a.profile_id = p_profile and a.started_at >= v_a and a.started_at < v_b), '[]'::jsonb),
  'shots', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.taken_at, 'screen', x.screen) order by x.taken_at, x.screen) from hr.att_shots x where x.profile_id = p_profile and x.stored and x.taken_at >= v_a and x.taken_at < v_b), '[]'::jsonb));
 perform hr.att_note('data_exported', p_profile, jsonb_build_object('from', p_from, 'to', p_to, 'activity', jsonb_array_length(v_out->'activity'), 'screenshots', jsonb_array_length(v_out->'shots')));
 return v_out;
end $fn$;

do $$ declare f regprocedure; begin
 foreach f in array array['hr.att_one_punch_since()', 'hr.att_to_pay()', 'hr.pay_to_att()', 'hr.att_old_open(uuid)', 'hr.att_old_close(uuid,uuid,timestamptz,text)', 'hr.att_plain(jsonb)', 'hr.att_must_oversee(uuid)',
   'public.hr_att_old_punch(uuid,uuid,timestamptz,text)', 'public.hr_att_export(uuid,date,date)']::regprocedure[] loop
  execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
 grant execute on function public.hr_att_old_punch(uuid, uuid, timestamptz, text), public.hr_att_export(uuid, date, date) to authenticated;
end $$;
commit;
