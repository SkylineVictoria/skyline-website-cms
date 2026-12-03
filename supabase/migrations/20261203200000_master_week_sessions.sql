-- WEEKLY-HOURS (owner, 2026-12-03: "CoE is weekly 20 hrs and VoE max 40 hrs weekly, not daily: remove daily hours for all weekly calendars;
-- add Weekly CoE, VoE, CoE PreReq and VoE PreReq calendars under Calendars"). A master calendar's weekly timetable (and a unit's own) may be
-- a set of sessions, each day with its own times, kind, room and trainer (course_master_weeks.sessions), instead of one start and end on
-- every class day. Only the week's total counts: a VoE / VoE PreReq week above lms.voe_weekly_study_hours (40) is refused; no hours a day
-- are checked. weekdays, start_time and end_time stay filled (the days, the earliest start, the latest end) for existing readers.
-- master_week is the same as in 20261203191000 otherwise.
-- rule-policy: technical weekly-hours 2026-12-03 owner (WEEKLY-HOURS): the weekly timetable as sessions, checked on the week's total only; no configurable value.
alter table public.course_master_weeks add column if not exists sessions jsonb not null default '[]'::jsonb;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'course_master_weeks_sessions_array') then
    alter table public.course_master_weeks add constraint course_master_weeks_sessions_array check (jsonb_typeof(sessions) = 'array');
  end if;
end $c$;
comment on column public.course_master_weeks.sessions is 'WEEKLY-HOURS: the week''s sessions [{weekday, start, end, type, roomId, trainerId}]; empty = one start / end on every class day.';

create or replace function public.master_week(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_course text := nullif(btrim(coalesce(p_data->>'courseId', '')), '');
  v_cal text := coalesce(p_data->>'calendar', '');
  w jsonb; u jsonb; s jsonb; dk text;
  v_days smallint[];
  v_s jsonb; v_total numeric; v_cap numeric;
begin
  if v_course is null or not exists (select 1 from public.cms_courses c where c.id = v_course) then
    raise exception 'Pick a course.' using errcode = '22023';
  end if;
  if v_cal not in ('coe', 'voe', 'coe_prereq', 'voe_prereq') then raise exception 'Unknown master calendar.' using errcode = '22023'; end if;
  if p_action = 'get' then
    if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff permission required' using errcode = '42501'; end if;
  elsif p_action = 'save' then
    if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'RTO Manager permission required' using errcode = '42501'; end if;
    delete from public.course_master_weeks m where m.course_id = v_course and m.calendar = v_cal;
    for w in select x from (select p_data->'week' as x union all select y from jsonb_array_elements(coalesce(p_data->'units', '[]'::jsonb)) y) z where x is not null and jsonb_typeof(x) = 'object' loop
      -- WEEKLY-HOURS: a week given as sessions (each day its own times): each one checked, the days, start and end follow from them.
      if jsonb_typeof(w->'sessions') = 'array' and jsonb_array_length(w->'sessions') > 0 then
        for v_s in select value from jsonb_array_elements(w->'sessions') loop
          if coalesce(v_s->>'weekday', '') !~ '^[1-7]$' then raise exception 'Each session needs a day.' using errcode = '23514'; end if;
          if coalesce(v_s->>'type', '') not in ('theory', 'practical', 'assessment') then raise exception 'Pick the kind of class.' using errcode = '23514'; end if;
          if coalesce(v_s->>'start', '') !~ '^\d{2}:\d{2}$' or coalesce(v_s->>'end', '') !~ '^\d{2}:\d{2}$' or (v_s->>'end')::time <= (v_s->>'start')::time then
            raise exception 'Each session''s end time must be after its start time.' using errcode = '23514';
          end if;
          if nullif(v_s->>'roomId', '') is not null and nullif(v_s->>'roomId', '') !~* '^[0-9a-f-]{36}$' then raise exception 'A session''s room is not valid.' using errcode = '22023'; end if;
          if nullif(v_s->>'trainerId', '') is not null and nullif(v_s->>'trainerId', '') !~* '^[0-9a-f-]{36}$' then raise exception 'A session''s trainer is not valid.' using errcode = '22023'; end if;
        end loop;
        if exists (select 1 from jsonb_array_elements(w->'sessions') with ordinality a(v, i), jsonb_array_elements(w->'sessions') with ordinality b(v, j)
          where a.i < b.j and a.v->>'weekday' = b.v->>'weekday' and (a.v->>'start')::time < (b.v->>'end')::time and (b.v->>'start')::time < (a.v->>'end')::time) then
          raise exception 'Two sessions overlap on the same day.' using errcode = '23514';
        end if;
        select sum(extract(epoch from ((s2->>'end')::time - (s2->>'start')::time)) / 3600) into v_total from jsonb_array_elements(w->'sessions') s2;
        -- rule-policy: technical weekly-hours 2026-12-03 owner (WEEKLY-HOURS): a VoE week has lms.voe_weekly_study_hours at most (40); hours a day are not limited. No value of its own.
        v_cap := public.rule_num('lms.voe_weekly_study_hours', 40);
        if v_cal in ('voe', 'voe_prereq') and v_total > v_cap + 0.001 then
          raise exception 'A VoE week has % hours at most: these sessions give % h.', trim_scale(v_cap), trim_scale(round(v_total, 2)) using errcode = '23514';
        end if;
        w := w || jsonb_build_object('weekdays', (select jsonb_agg(distinct (s3->>'weekday')::int) from jsonb_array_elements(w->'sessions') s3),
          'start', (select min(s3->>'start') from jsonb_array_elements(w->'sessions') s3), 'end', (select max(s3->>'end') from jsonb_array_elements(w->'sessions') s3),
          'roomId', coalesce(nullif(w->>'roomId', ''), (select s3->>'roomId' from jsonb_array_elements(w->'sessions') s3 where nullif(s3->>'roomId', '') is not null limit 1)),
          'trainerId', coalesce(nullif(w->>'trainerId', ''), (select s3->>'trainerId' from jsonb_array_elements(w->'sessions') s3 where nullif(s3->>'trainerId', '') is not null limit 1)));
      end if;
      v_days := array(select distinct (d #>> '{}')::smallint from jsonb_array_elements(coalesce(w->'weekdays', '[]'::jsonb)) d order by 1);
      if cardinality(v_days) = 0 then raise exception 'Pick at least one class day.' using errcode = '23514'; end if;
      if nullif(w->>'start', '') is null or nullif(w->>'end', '') is null or (w->>'end')::time <= (w->>'start')::time then
        raise exception 'The end time must be after the start time.' using errcode = '23514';
      end if;
      if w ? 'unitId' and not exists (select 1 from public.cms_course_units cu where cu.id = w->>'unitId' and cu.course_id = v_course) then
        raise exception 'That unit is not on this course.' using errcode = '22023';
      end if;
      insert into public.course_master_weeks(course_id, calendar, unit_id, weekdays, start_time, end_time, room_id, trainer_id, sessions)
      values (v_course, v_cal, nullif(w->>'unitId', ''), v_days, (w->>'start')::time, (w->>'end')::time,
        nullif(w->>'roomId', '')::uuid, nullif(w->>'trainerId', '')::uuid,
        case when jsonb_typeof(w->'sessions') = 'array' then (select coalesce(jsonb_agg(jsonb_build_object('weekday', (s4->>'weekday')::int, 'start', s4->>'start', 'end', s4->>'end',
          'type', s4->>'type', 'roomId', nullif(s4->>'roomId', ''), 'trainerId', nullif(s4->>'trainerId', '')) order by (s4->>'weekday')::int, s4->>'start'), '[]'::jsonb)
          from jsonb_array_elements(w->'sessions') s4) else '[]'::jsonb end);
    end loop;
    -- days: {"2026-11-02": [{kind, start, end, roomId, trainerId}, ...]} replaces every changed day of this calendar
    delete from public.course_master_day_classes m where m.course_id = v_course and m.calendar = v_cal;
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
    'week', (select jsonb_build_object('weekdays', to_jsonb(m.weekdays), 'start', to_char(m.start_time, 'HH24:MI'), 'end', to_char(m.end_time, 'HH24:MI'),
       'roomId', m.room_id, 'trainerId', m.trainer_id, 'sessions', m.sessions) from public.course_master_weeks m where m.course_id = v_course and m.calendar = v_cal and m.unit_id is null),
    'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', m.unit_id, 'weekdays', to_jsonb(m.weekdays), 'start', to_char(m.start_time, 'HH24:MI'),
       'end', to_char(m.end_time, 'HH24:MI'), 'roomId', m.room_id, 'trainerId', m.trainer_id, 'sessions', m.sessions) order by m.unit_id)
       from public.course_master_weeks m where m.course_id = v_course and m.calendar = v_cal and m.unit_id is not null), '[]'::jsonb),
    'days', coalesce((select jsonb_object_agg(to_char(m.class_date, 'YYYY-MM-DD'), m.sessions) from public.course_master_day_classes m
       where m.course_id = v_course and m.calendar = v_cal), '{}'::jsonb))
  into u;
  return u;
end $$;
revoke all on function public.master_week(text, jsonb) from public, anon;
grant execute on function public.master_week(text, jsonb) to authenticated;
