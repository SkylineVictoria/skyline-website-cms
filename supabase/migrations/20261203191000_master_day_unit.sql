-- MASTER-DAY-UNIT (owner, 2026-12-03: "allow me to edit each day with a popup on the VoE calendar like CoE"). On the VoE master calendar two
-- units can share a day, so a changed day's sessions keep the unit they belong to (unitId, a unit of the course, or none). master_week is the
-- same as in 20261203180000 otherwise.
-- rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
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
        if nullif(s->>'unitId', '') is not null and not exists (select 1 from public.cms_course_units cu where cu.id = s->>'unitId' and cu.course_id = v_course) then
          raise exception 'That unit is not on this course.' using errcode = '22023';
        end if;
        if nullif(s->>'start', '') is null or nullif(s->>'end', '') is null or (s->>'end')::time <= (s->>'start')::time then
          raise exception 'The end time must be after the start time (%).', dk using errcode = '23514';
        end if;
      end loop;
      insert into public.course_master_day_classes(course_id, calendar, class_date, sessions)
      select v_course, v_cal, dk::date, coalesce(jsonb_agg(jsonb_build_object('kind', x->>'kind', 'start', x->>'start', 'end', x->>'end',
        'roomId', nullif(x->>'roomId', ''), 'trainerId', nullif(x->>'trainerId', ''), 'unitId', nullif(x->>'unitId', '')) order by x->>'start'), '[]'::jsonb)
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
