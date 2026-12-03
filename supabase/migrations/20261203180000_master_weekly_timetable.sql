-- MASTER-WEEKLY-TIMETABLE (owner, 2026-12-03: "a weekly calendar inheriting Master CoE, Master VoE, Master CoE PreReq and Master VoE
-- PreReq: if a unit has 96 h it makes a daily timetable starting and ending at the same time"; "hours must always match the master";
-- "merge the master unit table and the weekly table as one").
-- Each master calendar of a course keeps one weekly timetable: the class days, one start and one end time used on every class day, a room
-- and a trainer. A unit may have its own (unit_id set), e.g. practical days. The screen lays every unit's classes out from its start date until
-- its hours are reached (term breaks and public holidays skipped, the last class cut short so the total is exactly the unit's hours) and the
-- unit's end date follows. Nothing else reads this table yet: batches keep their own booked week.
-- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): the four master calendars and the shape of a weekly timetable; no configurable value.

create table if not exists public.course_master_weeks (
  id uuid primary key default gen_random_uuid(),
  course_id text not null references public.cms_courses(id) on delete cascade,
  -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): the four master calendars of a course.
  calendar text not null check (calendar in ('coe', 'voe', 'coe_prereq', 'voe_prereq')),
  unit_id text references public.cms_course_units(id) on delete cascade,
  -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): ISO weekdays, 1 = Monday to 7 = Sunday.
  weekdays smallint[] not null check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),
  start_time time not null,
  end_time time not null,
  room_id uuid references public.classrooms(id) on delete set null,
  trainer_id uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint course_master_weeks_times check (end_time > start_time)
);
create unique index if not exists course_master_weeks_one on public.course_master_weeks (course_id, calendar, coalesce(unit_id, ''));
-- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
comment on table public.course_master_weeks is 'MASTER-WEEKLY-TIMETABLE: the weekly timetable of a course''s master calendar (unit_id null) and a unit''s own one.';

alter table public.course_master_weeks enable row level security;
drop policy if exists course_master_weeks_read on public.course_master_weeks;
create policy course_master_weeks_read on public.course_master_weeks for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke insert, update, delete on public.course_master_weeks from anon, authenticated;
grant select on public.course_master_weeks to authenticated;

-- MASTER-DAY-CLASSES (owner, 2026-12-03: "click a day: kind, room, start, end and trainer in a popup, with copy to every Monday / Tuesday ...").
-- One date of a master calendar with its own sessions in place of the weekly timetable; an empty list is a day without a class.
-- rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
create table if not exists public.course_master_day_classes (
  course_id text not null references public.cms_courses(id) on delete cascade,
  calendar text not null check (calendar in ('coe', 'voe', 'coe_prereq', 'voe_prereq')),
  class_date date not null,
  -- rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
  sessions jsonb not null default '[]'::jsonb check (jsonb_typeof(sessions) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (course_id, calendar, class_date)
);
comment on table public.course_master_day_classes is 'MASTER-DAY-CLASSES: a date of a master calendar with its own sessions [{kind, start, end, roomId, trainerId}] (empty = no class).';
alter table public.course_master_day_classes enable row level security;
drop policy if exists course_master_day_classes_read on public.course_master_day_classes;
create policy course_master_day_classes_read on public.course_master_day_classes for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke insert, update, delete on public.course_master_day_classes from anon, authenticated;
grant select on public.course_master_day_classes to authenticated;

-- master_week('get', {courseId, calendar}) -> {canEdit, week: {...} | null, units: [{unitId, ...}]}
-- master_week('save', {courseId, calendar, week: {weekdays, start, end, roomId, trainerId}, units: [{unitId, weekdays, start, end, roomId, trainerId}]})
-- Save replaces the calendar's timetable and every unit's own one (a unit left out uses the weekly timetable). RTO Manager only.
create or replace function public.master_week(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_course text := nullif(btrim(coalesce(p_data->>'courseId', '')), '');
  v_cal text := coalesce(p_data->>'calendar', '');
  w jsonb; u jsonb; s jsonb; dk text;
  v_days smallint[];
begin
  if v_course is null or not exists (select 1 from public.cms_courses c where c.id = v_course) then
    raise exception 'Pick a course.' using errcode = '22023';
  end if;
  if v_cal not in ('coe', 'voe', 'coe_prereq', 'voe_prereq') then raise exception 'Unknown master calendar.' using errcode = '22023'; end if;
  if p_action = 'get' then
    -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff permission required' using errcode = '42501'; end if;
  elsif p_action = 'save' then
    -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'RTO Manager permission required' using errcode = '42501'; end if;
    delete from public.course_master_weeks m where m.course_id = v_course and m.calendar = v_cal;
    for w in select x from (select p_data->'week' as x union all select y from jsonb_array_elements(coalesce(p_data->'units', '[]'::jsonb)) y) z where x is not null and jsonb_typeof(x) = 'object' loop
      -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
      v_days := array(select distinct (d #>> '{}')::smallint from jsonb_array_elements(coalesce(w->'weekdays', '[]'::jsonb)) d order by 1);
      -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
      if cardinality(v_days) = 0 then raise exception 'Pick at least one class day.' using errcode = '23514'; end if;
      if nullif(w->>'start', '') is null or nullif(w->>'end', '') is null or (w->>'end')::time <= (w->>'start')::time then
        raise exception 'The end time must be after the start time.' using errcode = '23514';
      end if;
      if w ? 'unitId' and not exists (select 1 from public.cms_course_units cu where cu.id = w->>'unitId' and cu.course_id = v_course) then
        raise exception 'That unit is not on this course.' using errcode = '22023';
      end if;
      insert into public.course_master_weeks(course_id, calendar, unit_id, weekdays, start_time, end_time, room_id, trainer_id)
      -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
      values (v_course, v_cal, nullif(w->>'unitId', ''), v_days, (w->>'start')::time, (w->>'end')::time,
        nullif(w->>'roomId', '')::uuid, nullif(w->>'trainerId', '')::uuid);
    end loop;
    -- rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
    -- days: {"2026-11-02": [{kind, start, end, roomId, trainerId}, ...]} replaces every changed day of this calendar
    delete from public.course_master_day_classes m where m.course_id = v_course and m.calendar = v_cal;
    -- rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
    for dk, w in select key, value from jsonb_each(case when jsonb_typeof(p_data->'days') = 'object' then p_data->'days' else '{}'::jsonb end) loop
      if jsonb_typeof(w) <> 'array' or dk !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'A changed day is not valid.' using errcode = '22023'; end if;
      for s in select value from jsonb_array_elements(w) loop
        if coalesce(s->>'kind', '') not in ('theory', 'practical', 'assessment') then raise exception 'Pick the kind of class.' using errcode = '23514'; end if;
        if nullif(s->>'start', '') is null or nullif(s->>'end', '') is null or (s->>'end')::time <= (s->>'start')::time then
          raise exception 'The end time must be after the start time (%).', dk using errcode = '23514';
        end if;
      end loop;
      insert into public.course_master_day_classes(course_id, calendar, class_date, sessions)
      select v_course, v_cal, dk::date, coalesce(jsonb_agg(jsonb_build_object('kind', x->>'kind', 'start', x->>'start', 'end', x->>'end',
        'roomId', nullif(x->>'roomId', ''), 'trainerId', nullif(x->>'trainerId', '')) order by x->>'start'), '[]'::jsonb)
      from jsonb_array_elements(w) x;
    end loop;
  else
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  select jsonb_build_object(
    'canEdit', coalesce(public.cms_is_rto_manager(), false),
    -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    'week', (select jsonb_build_object('weekdays', to_jsonb(m.weekdays), 'start', to_char(m.start_time, 'HH24:MI'), 'end', to_char(m.end_time, 'HH24:MI'),
       -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
       'roomId', m.room_id, 'trainerId', m.trainer_id) from public.course_master_weeks m where m.course_id = v_course and m.calendar = v_cal and m.unit_id is null),
    -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', m.unit_id, 'weekdays', to_jsonb(m.weekdays), 'start', to_char(m.start_time, 'HH24:MI'),
       'end', to_char(m.end_time, 'HH24:MI'), 'roomId', m.room_id, 'trainerId', m.trainer_id) order by m.unit_id)
       -- rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
       from public.course_master_weeks m where m.course_id = v_course and m.calendar = v_cal and m.unit_id is not null), '[]'::jsonb),
    -- rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
    'days', coalesce((select jsonb_object_agg(to_char(m.class_date, 'YYYY-MM-DD'), m.sessions) from public.course_master_day_classes m
       where m.course_id = v_course and m.calendar = v_cal), '{}'::jsonb))
  into u;
  return u;
end $$;
revoke all on function public.master_week(text, jsonb) from public, anon;
grant execute on function public.master_week(text, jsonb) to authenticated;
