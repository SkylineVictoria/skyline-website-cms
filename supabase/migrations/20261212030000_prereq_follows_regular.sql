-- PREREQ-FOLLOWS-REGULAR (owner 2026-12-12: "coe pre req and coe weekly prereq must follow coe weekly calender and voe master calender").
-- The Weekly CoE PreReq timetable and the CoE PreReq calendar's week are the Weekly CoE timetable (days, times and class type; no room or
-- trainer); the VoE PreReq ones are the Weekly VoE timetable. The PreReq calendar's dates already follow the CoE / VoE master calendar
-- (master_first_start and its cycles). Enforced here for every path:
--   * saving a Regular weekly timetable (course_master_weeks, calendar coe / voe, the course's own row) writes both PreReq weeks;
--   * a PreReq weekly timetable or PreReq calendar week written any other way is given the Regular week instead;
--   * existing courses are brought in line once (below), which also saves the PreReq calendar a finished wizard left unsaved
--     (AUR30620: the wizard skipped it because it had read "no prerequisite units" before the units were added).

-- The Regular week of a course's calendar as a PreReq week (sessions; no room or trainer).
create or replace function public.prereq_week_of(p_course text, p_cal text) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select coalesce((select jsonb_agg(jsonb_build_object('weekday', x.weekday, 'start', x.st, 'end', x.en, 'type', x.typ, 'roomId', null, 'trainerId', null)
                          order by x.weekday, x.st)
    from (select (s->>'weekday')::integer weekday, left(s->>'start', 5) st, left(s->>'end', 5) en, coalesce(nullif(s->>'type', ''), 'theory') typ
            from public.course_master_weeks w cross join lateral jsonb_array_elements(w.sessions) s
           where w.course_id = p_course and w.calendar = p_cal and w.unit_id is null and jsonb_typeof(w.sessions) = 'array'
             and jsonb_array_length(w.sessions) > 0
          union all
          select d::integer, to_char(w.start_time, 'HH24:MI'), to_char(w.end_time, 'HH24:MI'), 'theory'
            from public.course_master_weeks w cross join lateral unnest(w.weekdays) d
           where w.course_id = p_course and w.calendar = p_cal and w.unit_id is null
             and (jsonb_typeof(w.sessions) <> 'array' or jsonb_array_length(w.sessions) = 0)) x
   where x.st is not null and x.en is not null and x.en > x.st), '[]'::jsonb);
$$;
-- rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
comment on function public.prereq_week_of(text, text) is 'PREREQ-FOLLOWS-REGULAR: the Regular weekly timetable of a course calendar as the PreReq week (days, times, type; no room or trainer).';

-- Writes the PreReq weekly timetable and the PreReq calendar week of one side from its Regular week. True when the PreReq calendar is saved.
create or replace function public.prereq_follow_regular(p_course text, p_cal text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
 v_week jsonb; v_start date; v_cycles integer; r public.course_master_weeks%rowtype;
begin
 if p_cal not in ('coe', 'voe') or p_course is null then return false; end if;
 if not exists (select 1 from public.course_prereq_units(p_course)) then return false; end if;
 v_week := public.prereq_week_of(p_course, p_cal);
 if jsonb_array_length(v_week) = 0 then return false; end if;
 select * into r from public.course_master_weeks w where w.course_id = p_course and w.calendar = p_cal and w.unit_id is null;
 insert into public.course_master_weeks(course_id, calendar, unit_id, weekdays, start_time, end_time, sessions, room_id, trainer_id, updated_at, updated_by)
 values (p_course, p_cal || '_prereq', null, r.weekdays, r.start_time, r.end_time, v_week, null, null, now(), auth.uid())
 on conflict (course_id, calendar, (coalesce(unit_id, ''))) do update
   set weekdays = excluded.weekdays, start_time = excluded.start_time, end_time = excluded.end_time, sessions = excluded.sessions,
       room_id = null, trainer_id = null, updated_at = now(), updated_by = excluded.updated_by
   where (course_master_weeks.weekdays, course_master_weeks.start_time, course_master_weeks.end_time, course_master_weeks.sessions)
         is distinct from (excluded.weekdays, excluded.start_time, excluded.end_time, excluded.sessions)
      or course_master_weeks.room_id is not null or course_master_weeks.trainer_id is not null;
 v_start := coalesce((select pc.start_date from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = p_cal),
                     public.master_first_start(p_course, p_cal));
-- rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
 if v_start is null then return false; end if; -- no master calendar yet: saved with it (the master calendar save writes the weeks again)
 v_cycles := greatest(1, (select count(distinct x.cycle) from public.prereq_master_rows_auto(p_course, p_cal) x)::integer);
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week, updated_at, updated_by)
 values (p_course, p_cal, v_start, v_cycles, v_week, now(), auth.uid())
 on conflict (course_id, calendar) do update set week = excluded.week, updated_at = now(), updated_by = excluded.updated_by
   where course_prereq_calendars.week is distinct from excluded.week;
 return true;
end $$;
comment on function public.prereq_follow_regular(text, text) is 'PREREQ-FOLLOWS-REGULAR: the PreReq weekly timetable and PreReq calendar week of one side (coe / voe) written from its Regular week.';

-- A Regular weekly timetable saved: both PreReq weeks of that side follow it.
create or replace function public.course_master_weeks_prereq_follow() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
 perform public.prereq_follow_regular(new.course_id, new.calendar);
 return null;
end $$;
drop trigger if exists zz_prereq_follows_regular on public.course_master_weeks;
create trigger zz_prereq_follows_regular after insert or update on public.course_master_weeks
-- rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
 for each row when (new.calendar in ('coe', 'voe') and new.unit_id is null) execute function public.course_master_weeks_prereq_follow();

-- A PreReq weekly timetable written any other way: it is the Regular week (course with PreReq units and its Regular week set).
create or replace function public.course_master_weeks_prereq_is_regular() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
-- rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
declare v_cal text := replace(new.calendar, '_prereq', ''); v_week jsonb; r public.course_master_weeks%rowtype;
begin
 if not exists (select 1 from public.course_prereq_units(new.course_id)) then return new; end if; -- no PreReq units: no PreReq week to follow
 v_week := public.prereq_week_of(new.course_id, v_cal);
 if jsonb_array_length(v_week) = 0 then return new; end if;
 select * into r from public.course_master_weeks w where w.course_id = new.course_id and w.calendar = v_cal and w.unit_id is null;
 new.weekdays := r.weekdays; new.start_time := r.start_time; new.end_time := r.end_time; new.sessions := v_week;
 new.room_id := null; new.trainer_id := null;
 return new;
end $$;
drop trigger if exists a_prereq_week_is_regular on public.course_master_weeks;
create trigger a_prereq_week_is_regular before insert or update on public.course_master_weeks
-- rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
 for each row when (new.calendar in ('coe_prereq', 'voe_prereq') and new.unit_id is null) execute function public.course_master_weeks_prereq_is_regular();

-- A PreReq calendar week written any other way (prereq_calendar save): it is the Regular week (course with PreReq units and its Regular week set).
create or replace function public.course_prereq_calendars_week_is_regular() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_week jsonb;
begin
 if not exists (select 1 from public.course_prereq_units(new.course_id)) then return new; end if; -- no PreReq units: no PreReq week to follow
 v_week := public.prereq_week_of(new.course_id, new.calendar);
 if jsonb_array_length(v_week) > 0 then new.week := v_week; end if;
 return new;
end $$;
drop trigger if exists a_prereq_calendar_week_is_regular on public.course_prereq_calendars;
create trigger a_prereq_calendar_week_is_regular before insert or update of week on public.course_prereq_calendars
 for each row execute function public.course_prereq_calendars_week_is_regular();

revoke all on function public.prereq_follow_regular(text, text) from public, anon, authenticated;
revoke all on function public.prereq_week_of(text, text) from public, anon;
grant execute on function public.prereq_week_of(text, text) to authenticated;

-- Existing courses: every course with prerequisite units and a Regular weekly timetable gets PreReq weeks that follow it.
do $fix$
declare c record; n integer := 0;
begin
 for c in select w.course_id, w.calendar from public.course_master_weeks w
           where w.calendar in ('coe', 'voe') and w.unit_id is null order by 1, 2 loop
  if public.prereq_follow_regular(c.course_id, c.calendar) then n := n + 1; end if;
 end loop;
 raise notice 'PREREQ-FOLLOWS-REGULAR: % PreReq calendar(s) follow their Regular week', n;
end $fix$;
