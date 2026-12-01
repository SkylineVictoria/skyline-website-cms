-- COHORT-TRAINER (owner, 2026-11-30: "bring trainer from the daily calendar"): a regular cohort inherits the master calendar, the
-- weekly class times and the daily timetable. Its classes already took the week's trainer and room; now each unit row (and the cohort)
-- takes them too: the trainer / room teaching most of that unit's classes, unless a trainer was given. Existing cohorts' unit rows
-- without a trainer or room take them from their classes the same way (planning rows only; nothing about students changes).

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
   -- The unit takes the trainer and room of its classes from the week (the one teaching most of them), unless one was given.
   update public.intake_batch_units ub set
     trainer_id = coalesce(p_trainer, (select s.trainer_id from public.class_sessions s where s.unit_batch_id = v_ub and s.trainer_id is not null group by s.trainer_id order by count(*) desc, s.trainer_id limit 1)),
     classroom_id = coalesce((select s.room_id from public.class_sessions s where s.unit_batch_id = v_ub and s.room_id is not null group by s.room_id order by count(*) desc, s.room_id limit 1), ub.classroom_id)
    where ub.id = v_ub;
  end if;
  update public.intake_batch_units set sessions = v_n where id = v_ub;
  v_total := v_total + 1;
 end loop;
 update public.intake_batches set default_trainer_id = coalesce(p_trainer, (select s.trainer_id from public.class_sessions s where s.batch_id = v_cohort and s.trainer_id is not null group by s.trainer_id order by count(*) desc, s.trainer_id limit 1)) where id = v_cohort;
 if v_reason is not null then perform public.lms_audit('room_clash_override', 'cohort', v_cohort::text, v_reason, null, v_plan->'roomClashes'); end if;
 perform public.lms_audit('cohort_created', 'cohort', v_cohort::text, null, null, jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'slot', p_slot, 'week', v_week, 'units', v_total));
 return jsonb_build_object('cohortId', v_cohort, 'code', v_code, 'units', v_total, 'missingUnits', v_plan->'missingUnits', 'week', v_week);
end $$;

-- Existing cohorts: units without a trainer / room take them from their classes.
update public.intake_batch_units ub set
  trainer_id = coalesce(ub.trainer_id, (select s.trainer_id from public.class_sessions s where s.unit_batch_id = ub.id and s.status <> 'cancelled' and s.trainer_id is not null group by s.trainer_id order by count(*) desc, s.trainer_id limit 1)),
  classroom_id = coalesce(ub.classroom_id, (select s.room_id from public.class_sessions s where s.unit_batch_id = ub.id and s.status <> 'cancelled' and s.room_id is not null group by s.room_id order by count(*) desc, s.room_id limit 1))
where (ub.trainer_id is null or ub.classroom_id is null) and ub.status <> 'cancelled'
  and exists (select 1 from public.class_sessions s where s.unit_batch_id = ub.id and s.status <> 'cancelled');
update public.intake_batches b set default_trainer_id = (select s.trainer_id from public.class_sessions s where s.batch_id = b.id and s.status <> 'cancelled' and s.trainer_id is not null group by s.trainer_id order by count(*) desc, s.trainer_id limit 1)
where b.default_trainer_id is null and b.archived_at is null and exists (select 1 from public.class_sessions s where s.batch_id = b.id and s.trainer_id is not null);
