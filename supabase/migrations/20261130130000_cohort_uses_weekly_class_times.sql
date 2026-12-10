-- COHORT-WEEK (owner, 2026-11-30: "cant u connect Weekly calendar also so user dont need to insert it").
-- A new regular cohort takes its classes from the week booked under Setup › Weekly class times for the course and CoE / VoE
-- (intake_class_times of the course's open CoE / VoE intake), instead of a weekly class time picked by hand.
-- cohort_week(course, calendar): that week. cohort_week_days(...): its class days in a date range, term breaks skipped.
-- cohort_plan / cohort_create: with no slot given they use that week (class days, room clashes, dated classes); a slot given
-- still works as before.

create or replace function public.cohort_week_intake(p_course text, p_calendar text)
returns uuid language sql stable security definer set search_path = public as $$
 select ci.id from public.course_intakes ci
 where ci.course_id = p_course and lower(coalesce(ci.study_load, 'coe')) = p_calendar and ci.status <> 'closed' and ci.archived_at is null
 order by exists (select 1 from public.intake_class_times t where t.intake_id = ci.id) desc, ci.ongoing desc nulls last, ci.created_at, ci.id
 limit 1;
$$;
revoke all on function public.cohort_week_intake(text, text) from public, anon;
grant execute on function public.cohort_week_intake(text, text) to authenticated;

create or replace function public.cohort_week(p_course text, p_calendar text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_intake uuid;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 v_intake := public.cohort_week_intake(p_course, p_calendar);
 return jsonb_build_object('intakeId', v_intake,
  'times', coalesce((select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'start', t.start_time, 'end', t.end_time, 'type', t.session_type,
     'room', r.name, 'trainer', nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '')) order by t.weekday, t.start_time, t.sort)
   from public.intake_class_times t left join public.classrooms r on r.id = t.room_id left join hr.staff_profiles s on s.id = t.trainer_id
   where t.intake_id = v_intake), '[]'::jsonb));
end $$;
revoke all on function public.cohort_week(text, text) from public, anon;
grant execute on function public.cohort_week(text, text) to authenticated;

create or replace function public.cohort_week_days(p_course text, p_calendar text, p_start date, p_end date)
returns table(day date, start_time time, end_time time, session_type text, room_id uuid, trainer_id uuid)
language sql stable security definer set search_path = public as $$
 select d::date, t.start_time, t.end_time, t.session_type, t.room_id, t.trainer_id
 from public.intake_class_times t, generate_series(p_start, p_end, interval '1 day') d
 where t.intake_id = public.cohort_week_intake(p_course, p_calendar) and extract(isodow from d)::integer = t.weekday
  and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = p_course))
 order by 1, 2;
$$;
revoke all on function public.cohort_week_days(text, text, date, date) from public, anon;
grant execute on function public.cohort_week_days(text, text, date, date) to authenticated;

create or replace function public.cohort_plan(p_course text, p_calendar text, p_start date, p_slot uuid DEFAULT NULL::uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_units jsonb; v_missing jsonb; v_clashes jsonb; v_warn jsonb; s public.timetable_slots; v_week boolean;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can plan cohorts.' using errcode = '42501'; end if;
 if p_calendar not in ('coe', 'voe') then raise exception 'Choose the CoE or the VoE master calendar.' using errcode = '22023'; end if;
 if p_start is null then raise exception 'Choose the start date.' using errcode = '22023'; end if;
 select * into s from public.timetable_slots where id = p_slot;
 v_week := p_slot is null and exists (select 1 from public.intake_class_times t where t.intake_id = public.cohort_week_intake(p_course, p_calendar));
 with occ as (
  select id, unit_id, start_date, end_date, cycle from public.course_coe_units where p_calendar = 'coe' and course_id = p_course and start_date >= p_start
  union all select id, unit_id, start_date, end_date, cycle from public.course_voe_units where p_calendar = 'voe' and course_id = p_course and start_date >= p_start),
 first_occ as (select distinct on (o.unit_id) o.* from occ o order by o.unit_id, o.start_date),
 plan as (select f.*, u.code, u.name, u.default_sessions,
   case when v_week then (select count(distinct w.day) from public.cohort_week_days(p_course, p_calendar, f.start_date, f.end_date) w)
        else (select count(*) from public.cohort_class_days(p_course, p_slot, f.start_date, f.end_date)) end as class_days
  from first_occ f join public.cms_course_units u on u.id = f.unit_id where u.archived_at is null)
 select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id, 'code', p.code, 'name', p.name, 'occurrenceId', p.id, 'cycle', p.cycle, 'start', p.start_date, 'end', p.end_date,
   'classDays', case when p_slot is null and not v_week then null else p.class_days end, 'defaultSessions', p.default_sessions,
   'prerequisites', coalesce((select jsonb_agg(r.code) from public.unit_prerequisite_links l join public.cms_course_units r on r.id = l.prerequisite_unit_id where l.unit_id = p.unit_id), '[]'::jsonb),
   'holidays', coalesce((select jsonb_agg(jsonb_build_object('label', h.label, 'start', h.start_date, 'end', h.end_date)) from public.academic_breaks h
      where h.start_date <= p.end_date and h.end_date >= p.start_date and (h.course_id is null or h.course_id = p_course)), '[]'::jsonb)) order by p.start_date, p.code), '[]'::jsonb)
 into v_units from plan p;
 select coalesce(jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code)), '[]'::jsonb) into v_missing from public.cms_course_units u
  where u.course_id = p_course and u.archived_at is null and not exists (select 1 from jsonb_array_elements(v_units) x where x->>'unitId' = u.id);
 select coalesce(jsonb_agg(distinct (a->>'code') || ' starts before its prerequisite ' || (b->>'code')), '[]'::jsonb) into v_warn
  from jsonb_array_elements(v_units) a, jsonb_array_elements(v_units) b
  where (a->'prerequisites') ? (b->>'code') and (a->>'start')::date <= (b->>'end')::date;
 if s.id is not null and s.room_id is not null then
  select coalesce(jsonb_agg(distinct jsonb_build_object('date', c.session_date, 'unit', (select code from public.cms_course_units where id = c.unit_id))), '[]'::jsonb) into v_clashes
  from jsonb_array_elements(v_units) x
  cross join lateral public.cohort_class_days(p_course, p_slot, (x->>'start')::date, (x->>'end')::date) d
  join public.class_sessions c on c.session_date = d and c.room_id = s.room_id and c.status <> 'cancelled' and c.start_time < s.end_time and s.start_time < c.end_time;
 elsif v_week then
  -- The course's own CoE / VoE intake's classes are not a clash: the new cohort shares its week on purpose only when rooms allow.
  select coalesce(jsonb_agg(distinct jsonb_build_object('date', c.session_date, 'unit', (select code from public.cms_course_units where id = c.unit_id))), '[]'::jsonb) into v_clashes
  from jsonb_array_elements(v_units) x
  cross join lateral public.cohort_week_days(p_course, p_calendar, (x->>'start')::date, (x->>'end')::date) w
  join public.class_sessions c on c.session_date = w.day and c.room_id = w.room_id and c.status <> 'cancelled' and c.start_time < w.end_time and w.start_time < c.end_time
  where w.room_id is not null;
 end if;
 return jsonb_build_object('units', v_units, 'missingUnits', v_missing, 'warnings', v_warn, 'roomClashes', coalesce(v_clashes, '[]'::jsonb),
  'start', (select min((x->>'start')::date) from jsonb_array_elements(v_units) x), 'end', (select max((x->>'end')::date) from jsonb_array_elements(v_units) x),
  'slot', case when s.id is null then null else jsonb_build_object('name', s.name, 'days', s.days_of_week, 'start', s.start_time, 'end', s.end_time) end,
  'week', v_week);
end $$;

create or replace function public.cohort_create(p_course text, p_calendar text, p_start date, p_slot uuid, p_name text, p_capacity integer DEFAULT NULL::integer, p_trainer uuid DEFAULT NULL::uuid, p_override_reason text DEFAULT NULL::text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_plan jsonb; v_intake uuid; v_cohort uuid; v_code text; s public.timetable_slots; u jsonb; v_ub uuid; v_n integer; v_total integer := 0; v_reason text := nullif(btrim(coalesce(p_override_reason, '')), '');
 v_week boolean; v_room uuid;
begin
 v_plan := public.cohort_plan(p_course, p_calendar, p_start, p_slot);
 if jsonb_array_length(v_plan->'units') = 0 then raise exception 'The % master calendar has no unit starts on or after this date.', upper(p_calendar) using errcode = '22023'; end if;
 if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception 'Give the cohort a name.' using errcode = '22023'; end if;
 if p_capacity is not null and (p_capacity < 1 or p_capacity > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 select * into s from public.timetable_slots where id = p_slot;
 if p_slot is not null and s.id is null then raise exception 'Class time not found.' using errcode = 'P0002'; end if;
 if jsonb_array_length(v_plan->'roomClashes') > 0 and v_reason is null then
  raise exception 'The room is already booked on % class day(s). Change the week under Weekly class times or give a reason to go ahead.', jsonb_array_length(v_plan->'roomClashes') using errcode = '23P01';
 end if;
 v_week := coalesce((v_plan->>'week')::boolean, false);
 v_room := coalesce(s.room_id, case when v_week then (select t.room_id from public.intake_class_times t where t.intake_id = public.cohort_week_intake(p_course, p_calendar) and t.room_id is not null order by t.sort limit 1) end);
 v_intake := public.course_bridge_intake(p_course, p_calendar);
 select 'C' || (count(*) + 1) into v_code from public.intake_batches where intake_id = v_intake;
 while exists (select 1 from public.intake_batches where intake_id = v_intake and code = v_code) loop v_code := v_code || 'b'; end loop;
 insert into public.intake_batches(intake_id, code, name, room_id, capacity, default_trainer_id, course_id, cohort_type, calendar, slot_id, location_id, start_date, end_date, status, updated_by)
  values (v_intake, v_code, btrim(p_name), v_room, p_capacity, p_trainer, p_course, 'regular', p_calendar, p_slot, s.location_id,
   (v_plan->>'start')::date, (v_plan->>'end')::date, case when (v_plan->>'start')::date <= current_date then 'running' else 'planned' end, auth.uid())
  returning id into v_cohort;
 for u in select * from jsonb_array_elements(v_plan->'units') loop
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, coe_schedule_id, voe_schedule_id, sort)
   values (v_cohort, u->>'unitId', 'regular', p_course, (u->>'start')::date, (u->>'end')::date, p_capacity, p_trainer, v_room, btrim(p_name) || ' · ' || (u->>'code'),
    case when p_calendar = 'coe' then (u->>'occurrenceId')::uuid end, case when p_calendar = 'voe' then (u->>'occurrenceId')::uuid end, v_total + 1)
   returning id into v_ub;
  v_n := 0;
  if s.id is not null then
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
    select d, s.start_time, s.end_time, 'theory', u->>'unitId', 'scheduled', s.room_id, p_trainer, v_cohort, v_ub
    from public.cohort_class_days(p_course, p_slot, (u->>'start')::date, (u->>'end')::date) d;
   get diagnostics v_n = row_count;
  elsif v_week then
   -- The week booked under Weekly class times: each class on each of its days (term breaks skipped), its type, room and trainer.
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
    select w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), u->>'unitId', 'scheduled', w.room_id, coalesce(p_trainer, w.trainer_id), v_cohort, v_ub
    from public.cohort_week_days(p_course, p_calendar, (u->>'start')::date, (u->>'end')::date) w;
   get diagnostics v_n = row_count;
  end if;
  update public.intake_batch_units set sessions = v_n where id = v_ub;
  v_total := v_total + 1;
 end loop;
 if v_reason is not null then perform public.lms_audit('room_clash_override', 'cohort', v_cohort::text, v_reason, null, v_plan->'roomClashes'); end if;
 perform public.lms_audit('cohort_created', 'cohort', v_cohort::text, null, null, jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'slot', p_slot, 'week', v_week, 'units', v_total));
 return jsonb_build_object('cohortId', v_cohort, 'code', v_code, 'units', v_total, 'missingUnits', v_plan->'missingUnits', 'week', v_week);
end $$;
