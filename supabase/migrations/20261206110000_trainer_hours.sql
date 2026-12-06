-- TRAINER-HOURS (owner, 2026-12-06): "count trainers' hours delivered and days worked; staff only punch in and out; days worked from
-- the punches, hours from the batches they took". Read-only summaries for HRMS (Admin / Payroll, managers for their team) and the
-- trainer's own figures, plus one admin action to add a missed punch (in + out together, with a reason, through the punch log).
-- Days worked = local days with a punch-in shift (hr.shifts). Hours = class hours delivered (public.class_delivered) in the batches
-- the person trains (public.session_trainer_ids_b). Leave days = approved leave weekdays. No new table.
begin;

-- (1) every class of every trainer in a date range (one row per trainer and class)
create or replace function hr.trainer_sessions(p_from date, p_to date)
returns table(profile_id uuid, session_id uuid, session_date date, start_time time, end_time time, hours numeric,
  unit_code text, unit_name text, batch_id uuid, batch text, state text)
language sql stable security definer set search_path = public, hr as $$
  select t.pid, s.id, s.session_date, s.start_time, s.end_time, public.session_hours(s.start_time, s.end_time),
         cu.code, cu.name, s.batch_id, coalesce(b.name, b.code),
         -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): only delivered classes count as hours; waiting / upcoming are shown, not counted; no configurable value.
         case when s.needs_reschedule then 'waiting' when public.class_delivered(s.id, s.session_date) then 'delivered' else 'upcoming' end
    from public.class_sessions s
    cross join lateral unnest(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id)) t(pid)
    left join public.cms_course_units cu on cu.id = s.unit_id
    left join public.intake_batches b on b.id = s.batch_id
   -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): a cancelled (replaced) class never counts; no configurable value.
   where s.status <> 'cancelled' and s.session_date between p_from and p_to and t.pid is not null;
$$;
revoke all on function hr.trainer_sessions(date, date) from public, anon, authenticated;

-- (2) approved leave weekdays of a person in a range
create or replace function hr.leave_days(p_profile uuid, p_from date, p_to date) returns setof date
language sql stable security definer set search_path = hr, public as $$
  select distinct d::date from hr.leave_requests r
   cross join lateral generate_series(greatest(r.start_date, p_from), least(r.end_date, p_to), interval '1 day') d
   -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): only approved leave on weekdays is shown as leave; no configurable value.
   where r.profile_id = p_profile and r.status = 'approved' and r.start_date <= p_to and r.end_date >= p_from and extract(isodow from d) < 6;
$$;
revoke all on function hr.leave_days(uuid, date, date) from public, anon, authenticated;

-- (3) one person's figures for a range (summary row)
-- the caller fills _th_all once (hr.trainer_hours_fill) so a list reads the classes one time
create or replace function hr.trainer_hours_fill(p_from date, p_to date) returns void
language plpgsql security definer set search_path = public, hr as $$
begin
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  create temp table if not exists _th_all on commit drop as select * from hr.trainer_sessions(p_from, p_to) limit 0;
  truncate _th_all; insert into _th_all select * from hr.trainer_sessions(p_from, p_to);
end $$;
revoke all on function hr.trainer_hours_fill(date, date) from public, anon, authenticated;

create or replace function hr.trainer_hours_row(p_profile uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare v_today date := hr.local_date(now()); v_flags jsonb;
begin
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  create temp table if not exists _th_s on commit drop as select * from hr.shifts(p_profile, p_from, p_to) limit 0;
  truncate _th_s; insert into _th_s select * from hr.shifts(p_profile, p_from, p_to);
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  create temp table if not exists _th_c on commit drop as select * from _th_all limit 0;
  truncate _th_c; insert into _th_c select * from _th_all x where x.profile_id = p_profile;
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days needing a check (no punch out, class with no punch); no configurable value.
  v_flags := coalesce((select jsonb_agg(f order by f->>'date') from (
      select jsonb_build_object('date', s.work_date, 'kind', 'no_punch_out') f from _th_s s where s.is_open and s.work_date < v_today
      union all
      select distinct jsonb_build_object('date', c.session_date, 'kind', 'class_no_punch') from _th_c c
       where c.state = 'delivered' and not exists (select 1 from _th_s s where s.work_date = c.session_date)) q), '[]'::jsonb);
  return jsonb_build_object('profileId', p_profile,
    'name', (select hr.staff_name(p) from hr.staff_profiles p where p.id = p_profile),
    'daysWorked', (select count(distinct work_date) from _th_s),
    'punchedMinutes', (select coalesce(sum(worked_minutes), 0) from _th_s where not is_open),
    -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
    'classHours', (select coalesce(sum(hours), 0) from _th_c where state = 'delivered'),
    'classesDelivered', (select count(*) from _th_c where state = 'delivered'),
    'classesPending', (select count(*) from _th_c where state <> 'delivered'),
    'leaveDays', (select count(*) from hr.leave_days(p_profile, p_from, p_to)),
    'batches', coalesce((select jsonb_agg(jsonb_build_object('batchId', b.batch_id, 'batch', b.batch, 'hours', b.hours, 'classes', b.n) order by b.batch)
       -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
       from (select batch_id, coalesce(batch, 'No batch') batch, sum(hours) hours, count(*) n from _th_c where state = 'delivered' group by 1, 2) b), '[]'::jsonb),
    'flags', v_flags);
end $$;
revoke all on function hr.trainer_hours_row(uuid, date, date) from public, anon, authenticated;

create or replace function hr.trainer_hours_range(p_from date, p_to date) returns void
language plpgsql immutable as $$
begin
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): a summary covers up to three months; no configurable value.
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 93 then raise exception 'Choose a range of up to three months.' using errcode = '22023'; end if;
end $$;
revoke all on function hr.trainer_hours_range(date, date) from public, anon, authenticated;

-- (4) HRMS > Trainer hours: every trainer / staff member with classes or punches in the range (HR admin: all; a manager: their team)
create or replace function public.hr_trainer_hours(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin boolean := hr.is_admin(); v_rows jsonb;
begin
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform hr.trainer_hours_range(p_from, p_to);
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): HR admin sees everyone, a manager only their own team; no configurable value.
  if not v_admin and not exists (select 1 from hr.employment e where e.manager_id = hr.me_profile()) then
    raise exception 'Only HR or a manager can see trainer hours.' using errcode = '42501';
  end if;
  perform hr.trainer_hours_fill(p_from, p_to);
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  select coalesce(jsonb_agg(hr.trainer_hours_row(p.id, p_from, p_to) order by p.first_name, p.last_name), '[]'::jsonb) into v_rows
    from hr.staff_profiles p
   where (v_admin or hr.manages(p.id))
     and (exists (select 1 from _th_all x where x.profile_id = p.id)
          or exists (select 1 from hr.time_events e where e.profile_id = p.id
                      and e.at >= hr.local_midnight(p_from) and e.at < hr.local_midnight(p_to + 1)));
  return jsonb_build_object('from', p_from, 'to', p_to, 'timezone', hr.tz(), 'rows', v_rows);
end $fn$;
revoke all on function public.hr_trainer_hours(date, date) from public, anon;
grant execute on function public.hr_trainer_hours(date, date) to authenticated;

-- (5) one trainer, day by day: punches next to classes, hours by batch and unit
create or replace function public.hr_trainer_hours_detail(p_profile uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_row jsonb; v_tz text := hr.tz();
begin
  perform hr.require_oversight(p_profile);
  perform hr.trainer_hours_range(p_from, p_to);
  perform hr.trainer_hours_fill(p_from, p_to);
  v_row := hr.trainer_hours_row(p_profile, p_from, p_to);
  return v_row || jsonb_build_object('from', p_from, 'to', p_to, 'timezone', v_tz,
    'units', coalesce((select jsonb_agg(jsonb_build_object('batch', u.batch, 'unit', u.unit_code, 'unitName', u.unit_name,
        'delivered', u.d, 'hours', u.h, 'pending', u.p) order by u.batch, u.unit_code)
      from (select coalesce(batch, 'No batch') batch, unit_code, unit_name, count(*) filter (where state = 'delivered') d,
                   -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
                   coalesce(sum(hours) filter (where state = 'delivered'), 0) h, count(*) filter (where state <> 'delivered') p
              from _th_c group by 1, 2, 3) u), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('date', d.dd,
        'shifts', coalesce((select jsonb_agg(jsonb_build_object('in', to_char(s.started_at at time zone v_tz, 'HH24:MI'),
            'out', case when s.ended_at is null then null else to_char(s.ended_at at time zone v_tz, 'HH24:MI') end,
            -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
            'minutes', s.worked_minutes, 'open', s.is_open) order by s.started_at) from _th_s s where s.work_date = d.dd), '[]'::jsonb),
        'classes', coalesce((select jsonb_agg(jsonb_build_object('id', c.session_id, 'start', to_char(c.start_time, 'HH24:MI'), 'end', to_char(c.end_time, 'HH24:MI'),
            -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
            'hours', c.hours, 'unit', c.unit_code, 'batch', c.batch, 'state', c.state) order by c.start_time) from _th_c c where c.session_date = d.dd), '[]'::jsonb),
        'leave', exists (select 1 from hr.leave_days(p_profile, d.dd, d.dd))) order by d.dd)
      -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
      from (select work_date as dd from _th_s union select session_date from _th_c union select x from hr.leave_days(p_profile, p_from, p_to) x) d), '[]'::jsonb));
end $fn$;
revoke all on function public.hr_trainer_hours_detail(uuid, date, date) from public, anon;
grant execute on function public.hr_trainer_hours_detail(uuid, date, date) to authenticated;

-- (6) the signed-in staff member's own figures (Staff Portal punch page)
create or replace function public.hr_my_hours(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_me uuid := hr.require_me();
begin
  perform hr.trainer_hours_range(p_from, p_to);
  perform hr.trainer_hours_fill(p_from, p_to);
  return hr.trainer_hours_row(v_me, p_from, p_to) || jsonb_build_object('from', p_from, 'to', p_to);
end $fn$;
revoke all on function public.hr_my_hours(date, date) from public, anon;
grant execute on function public.hr_my_hours(date, date) to authenticated;

-- (7) HR / manager adds a missed shift (punch in + out) or a missed punch out, with a reason, as corrections in the punch log
create or replace function public.hr_admin_add_shift(p_profile uuid, p_date date, p_in time, p_out time, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 500); v_in timestamptz; v_out timestamptz; v_open record;
begin
  perform hr.require_decider(p_profile);
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  if v_reason = '' then raise exception 'A reason is required.' using errcode = '22023'; end if;
  if p_date is null or p_out is null then raise exception 'Give the day and the punch-out time.' using errcode = '22023'; end if;
  v_out := (p_date + p_out) at time zone hr.tz();
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): a punch cannot be in the future; no configurable value.
  if v_out > now() + interval '5 minutes' then raise exception 'A punch cannot be in the future.' using errcode = '22023'; end if;
  if hr.period_locked_for(p_profile, v_out) then raise exception 'That day is in a locked or exported pay period.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('hr.time_events'), hashtext(p_profile::text));
  if p_in is null then
    -- only a punch out: the day must have an open shift
    select * into v_open from hr.shifts(p_profile, p_date, p_date) s where s.is_open limit 1;
    if not found then raise exception 'That day has no open shift. Give the punch-in time too.' using errcode = '22023'; end if;
    if v_out <= v_open.started_at then raise exception 'The punch out must be after the punch in.' using errcode = '22023'; end if;
  else
    v_in := (p_date + p_in) at time zone hr.tz();
    if v_out <= v_in then raise exception 'The punch out must be after the punch in.' using errcode = '22023'; end if;
    insert into hr.time_events(profile_id, kind, at, source, reason, recorded_by) values (p_profile, 'punch_in', v_in, 'correction', v_reason, auth.uid());
  end if;
  insert into hr.time_events(profile_id, kind, at, source, reason, recorded_by) values (p_profile, 'punch_out', v_out, 'correction', v_reason, auth.uid());
  -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
  if not hr.time_sequence_valid(p_profile, coalesce(v_in, v_out) - interval '2 days', v_out + interval '2 days') then
    raise exception 'Those times overlap other punches on that day. Check the punches first.' using errcode = '22023';
  end if;
  return public.hr_trainer_hours_detail(p_profile, p_date, p_date);
end $fn$;
revoke all on function public.hr_admin_add_shift(uuid, date, time, time, text) from public, anon;
grant execute on function public.hr_admin_add_shift(uuid, date, time, time, text) to authenticated;

-- (8) admin sidebar: Staff > Trainer hours (same permission as the other Staff rows)
do $menu$
declare v_item public.admin_menu_items;
begin
 -- rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
 select * into v_item from public.admin_menu_items where id = 'staff_timesheets';
 alter table public.admin_menu_items disable trigger protect_admin_menu;
 insert into public.admin_menu_items(id, parent_id, label, route, icon_key, sort_order, is_enabled, permission_key, permission_scope, is_system) values
  ('staff_trainer_hours', 'staff', 'Trainer hours', '/admin/staff/trainer-hours', 'time', 35, true, coalesce(v_item.permission_key, 'cms.admin'), coalesce(v_item.permission_scope, 'current'), true)
 on conflict (id) do update set parent_id = 'staff', label = excluded.label, route = excluded.route, icon_key = excluded.icon_key, sort_order = excluded.sort_order, is_enabled = true;
 alter table public.admin_menu_items enable trigger protect_admin_menu;
end $menu$;

commit;
