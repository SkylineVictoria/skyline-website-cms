-- CATCH-UP-CONSOLIDATE (owner, 2026-12-01: "a catch-up batch can be created from the qualification too; for missed classes allow staying in the
-- Regular batch, or create a catch-up batch consolidating all the missed classes in one catch-up batch").
-- (1) catch_up_place (one unit) makes a Catch-up batch of its own in the student's intake for that unit (catch_up_batch_create), instead of adding
--     the unit to the newest Catch-up batch; joining a Catch-up batch that already runs the unit stays possible (join_existing).
-- (2) catch_up_consolidate(group, enrolment, units, start, weekday, from, to, room, trainer): ONE new Catch-up batch in the intake for all the
--     chosen units: each unit gets exactly the hours it needs (the hours missed, else the unit's hours) on the one weekly class, the units back to
--     back from the start (term breaks skipped); the student, the trainer and the room must be free on every date; then the student is placed in
--     each unit (catch_up_assign). The units not chosen stay where they are (in the Regular batch). An enrolment that is deferred or suspended
--     is placed when it returns (the Return wizard calls this right after the return).

-- (1)
do $$
declare d text; a text;
begin
  d := pg_get_functiondef('public.catch_up_place(uuid, uuid, text, date, integer, time, time, uuid, uuid, boolean)'::regprocedure);
  a := E' if v_existing is not null then\n  if not coalesce(p_join_existing, false) then\n   raise exception ''The Catch-up batch already runs %: choose "Join the existing catch-up class".'', v_code using errcode = ''22023'';\n  end if;\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'catch_up_place: join anchor not found once'; end if;
  d := replace(d, a, E' if v_existing is not null and coalesce(p_join_existing, false) then -- CATCH-UP-CONSOLIDATE: else a batch of its own\n');
  if d !~ E' r := public\\.catch_up_assign\\(g\\.id, e\\.id, p_unit, v_dates\\[1\\], v_dates\\[cardinality\\(v_dates\\)\\],' then
    raise exception 'catch_up_place: assign anchor not found';
  end if;
  d := regexp_replace(d, E' r := public\\.catch_up_assign\\(g\\.id, e\\.id, p_unit, v_dates\\[1\\], v_dates\\[cardinality\\(v_dates\\)\\],',
    E' -- CATCH-UP-CONSOLIDATE: a Catch-up batch of its own in the intake for this student''s unit\n'
    || E' perform public.catch_up_batch_unit_add((public.catch_up_batch_create(g.id, left(''Catch-up · '' || v_code || '' · '' || coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), ''student''), 120))->>''batchId'')::uuid,\n'
    || E'   p_unit, v_dates[1], v_dates[cardinality(v_dates)],');
  -- the unit is now in the new batch: the student joins it
  if d !~ E'''roomId'', p_room, ''trainerId'', p_trainer\\)\\)\\);' then raise exception 'catch_up_place: week anchor not found'; end if;
  d := regexp_replace(d, E'''roomId'', p_room, ''trainerId'', p_trainer\\)\\)\\);',
    E'''roomId'', p_room, ''trainerId'', p_trainer)));\n r := public.catch_up_assign(g.id, e.id, p_unit, null, null, null);');
  execute d;
end $$;

-- (2)
create function public.catch_up_consolidate(p_group uuid, p_enrolment uuid, p_units text[], p_start date, p_weekday integer, p_from time, p_to time,
  p_room uuid, p_trainer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; v_unit text; v_need jsonb; v_hours numeric; v_total numeric := 0; v_cursor date; v_dates date[];
  v_all date[] := '{}'; v_plan jsonb := '[]'::jsonb; v_n integer; v_batch uuid; v_name text; x jsonb; v_week jsonb; v_earliest date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can assign catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 if e.status in ('deferred', 'suspended') then raise exception 'The student is %: return them first (Start return), then make the catch-up batch.', e.status using errcode = '22023'; end if;
 if coalesce(cardinality(p_units), 0) = 0 then raise exception 'Choose the units to catch up.' using errcode = '22023'; end if;
 if coalesce(p_weekday, 0) not between 1 and 7 or p_from is null or p_to is null or p_to <= p_from then raise exception 'Choose a weekly class from the list.' using errcode = '22023'; end if;
 if p_room is null or p_trainer is null then raise exception 'Choose the room and the trainer.' using errcode = '22023'; end if;
 v_cursor := p_start;
 -- each unit, back to back, for exactly its hours
 foreach v_unit in array p_units loop
  v_need := public.catch_up_need(e.id, v_unit);
  v_hours := (v_need->>'hours')::numeric;
  if coalesce(v_hours, 0) <= 0 then raise exception '% has no hours to make up: set the unit''s hours (Setup › Units).', v_need->>'code' using errcode = '22023'; end if;
  v_earliest := greatest(coalesce(v_earliest, (v_need->>'earliest')::date), (v_need->>'earliest')::date);
  if public.student_unit_satisfied(e.student_id, e.course_id, v_unit) then raise exception '% is already competent or recognised for this student.', v_need->>'code' using errcode = '22023'; end if;
  v_dates := public.catch_up_dates(g.course_id, v_cursor, p_weekday, p_from, p_to, v_hours);
  if cardinality(v_dates) = 0 then raise exception 'No class falls on that day for % within a year.', v_need->>'code' using errcode = '22023'; end if;
  v_plan := v_plan || jsonb_build_object('unitId', v_unit, 'code', v_need->>'code', 'start', v_dates[1], 'end', v_dates[cardinality(v_dates)],
    'classes', cardinality(v_dates), 'hours', cardinality(v_dates) * public.session_hours(p_from, p_to), 'needed', v_hours);
  v_all := v_all || v_dates; v_total := v_total + v_hours;
  v_cursor := v_dates[cardinality(v_dates)] + 1;
 end loop;
 if p_start is null or p_start < v_earliest then
  raise exception 'The catch-up can start on % at the earliest (the student is back then).', to_char(v_earliest, 'DD Mon YYYY') using errcode = '22023';
 end if;
 select count(*) into v_n from public.class_sessions s where s.session_date = any (v_all) and s.status <> 'cancelled' and s.start_time < p_to and p_from < s.end_time
   and s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> all (p_units));
 if v_n > 0 then raise exception 'The student has other classes at that time on % day(s): choose another weekly class.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from public.class_sessions s where s.trainer_id = p_trainer and s.session_date = any (v_all) and s.status <> 'cancelled' and s.start_time < p_to and p_from < s.end_time;
 if v_n > 0 then raise exception 'The trainer is already teaching at that time on % day(s): choose another trainer.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from public.class_sessions s where s.room_id = p_room and s.session_date = any (v_all) and s.status <> 'cancelled' and s.start_time < p_to and p_from < s.end_time;
 if v_n > 0 then raise exception 'The room is already booked at that time on % day(s): choose another room.', v_n using errcode = '23514'; end if;
 -- one Catch-up batch in the intake for all of them
 v_name := left('Catch-up · ' || coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || ' · '
   || cardinality(p_units) || ' unit' || case when cardinality(p_units) = 1 then '' else 's' end, 120);
 v_batch := (public.catch_up_batch_create(g.id, v_name)->>'batchId')::uuid;
 v_week := jsonb_build_array(jsonb_build_object('weekday', p_weekday, 'start', to_char(p_from, 'HH24:MI'), 'end', to_char(p_to, 'HH24:MI'), 'type', 'theory',
   'roomId', p_room, 'trainerId', p_trainer));
 for x in select value from jsonb_array_elements(v_plan) loop
  perform public.catch_up_batch_unit_add(v_batch, x->>'unitId', (x->>'start')::date, (x->>'end')::date, v_week);
  perform public.catch_up_assign(g.id, e.id, x->>'unitId', null, null, null);
 end loop;
 perform public.lms_audit('catch_up_consolidated', 'enrolment', e.id::text, null, null, jsonb_build_object('group', g.id, 'batch', v_batch, 'units', v_plan));
 return jsonb_build_object('batchId', v_batch, 'name', v_name, 'units', v_plan, 'start', v_all[1], 'end', v_all[cardinality(v_all)],
   'classes', cardinality(v_all), 'hours', cardinality(v_all) * public.session_hours(p_from, p_to), 'needed', v_total);
end $$;
revoke all on function public.catch_up_consolidate(uuid, uuid, text[], date, integer, time, time, uuid, uuid) from public, anon;
grant execute on function public.catch_up_consolidate(uuid, uuid, text[], date, integer, time, time, uuid, uuid) to authenticated;
