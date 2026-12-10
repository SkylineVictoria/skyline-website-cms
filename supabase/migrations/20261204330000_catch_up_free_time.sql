-- CATCH-UP-FREE-TIME (owner, 2026-12-04, on a Return wizard where every week up to late 2027 already had 20 h booked: "we need to plan all
-- missed units and their hours, so show only dates available that are not clashing with the student's current weekly schedule and give
-- them vacation or long weekends or once all units are over, but make it simple so the Admin doesn't get stuck").
-- catch_up_week_create still takes one week of classes (days, times, rooms, trainers), but lays it out only in the student's free time:
--  * a class is left out on a day the student has another class at that time (their other unit runs), or its trainer or room is busy;
--  * for a CoE student a class is left out in a week where it would take them over lms.coe_weekly_study_hours (20) h (coe_student_week_hours
--    plus the catch-up classes already laid out that week), so full weeks are skipped and the catch-up lands in holidays, term breaks, days
--    off and after the last unit;
--  * it looks up to two years ahead (was one), and says how many classes it left out ('skipped').
-- cohort_group_unit_add makes only those classes when rto.catch_up_slots (set by catch_up_week_create, transaction-local) lists them;
-- every other caller leaves it unset and is unchanged. The COE-WEEK-CAP triggers still check every class.
-- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most, catch-up included; no value of its own.
begin;

create or replace function public.catch_up_week_create(p_group uuid, p_enrolment uuid, p_units text[], p_start date, p_week jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; e public.intake_enrolments; v_unit text; v_need jsonb; v_hours numeric; v_got numeric; v_cursor date; v_day date;
  v_first date; v_last date; v_plan jsonb := '[]'::jsonb; v_earliest date; v_n integer; v_batch uuid; v_name text; x jsonb; w jsonb; v_total numeric := 0;
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most, catch-up included; no value of its own.
  v_coe boolean; v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20); v_week jsonb := '{}'::jsonb; v_mon text; v_h numeric; v_slots jsonb := '[]'::jsonb; v_skipped integer := 0;
begin
 perform set_config('rto.catch_up_for', 'on', true); -- CATCH-UP-DEFERRED-ONLY: a per-student catch-up path
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can assign catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 if e.status in ('deferred', 'suspended') then raise exception 'The student is %: return them first (Start return), then make the catch-up batch.', e.status using errcode = '22023'; end if;
 if coalesce(cardinality(p_units), 0) = 0 then raise exception 'Choose the units to catch up.' using errcode = '22023'; end if;
 if p_start is null or p_start < current_date then raise exception 'Choose a start date from today on.' using errcode = '22023'; end if;
 if jsonb_typeof(p_week) is distinct from 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class in the week.' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce(nullif(w->>'weekday', '')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if nullif(w->>'start', '') is null or nullif(w->>'end', '') is null or (w->>'end')::time <= (w->>'start')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(nullif(w->>'type', ''), 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'A class is theory, practical or assessment.' using errcode = '22023'; end if;
  if nullif(w->>'roomId', '') is null or nullif(w->>'trainerId', '') is null then raise exception 'Each class needs a room and a trainer.' using errcode = '22023'; end if;
 end loop;
 if exists (select 1 from jsonb_array_elements(p_week) with ordinality a(x, i) join jsonb_array_elements(p_week) with ordinality o(y, k) on o.k > a.i
   where (a.x->>'weekday') = (o.y->>'weekday') and (a.x->>'start')::time < (o.y->>'end')::time and (o.y->>'start')::time < (a.x->>'end')::time) then
  raise exception 'Two classes overlap on the same day.' using errcode = '22023';
 end if;
 -- CATCH-UP-FREE-TIME: each unit, back to back, until its hours are taught, in the student's free time only: a class of the week is
 -- left out on a day the student has another class at that time or its trainer / room is busy, and for a CoE student in a week where
 -- it would take them over lms.coe_weekly_study_hours (20) h. Full weeks are skipped, so the catch-up lands in holidays, term breaks,
 -- days off and after the last unit, without the Admin picking dates.
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most, catch-up included; no value of its own.
 v_coe := e.enrolment_type = 'CoE';
 create temp table if not exists catch_up_week_planned (day date, st time, et time, room uuid, trainer uuid) on commit drop;
 delete from catch_up_week_planned;
 v_cursor := p_start;
 foreach v_unit in array p_units loop
  v_need := public.catch_up_need(e.id, v_unit);
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  v_hours := (v_need->>'hours')::numeric;
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  if coalesce(v_hours, 0) <= 0 then raise exception '% has no hours to make up: set the unit''s hours (Courses › Units).', v_need->>'code' using errcode = '22023'; end if;
  if public.student_unit_satisfied(e.student_id, e.course_id, v_unit) then raise exception '% is already competent or recognised for this student.', v_need->>'code' using errcode = '22023'; end if;
  v_earliest := greatest(coalesce(v_earliest, (v_need->>'earliest')::date), (v_need->>'earliest')::date);
  v_got := 0; v_first := null; v_last := null; v_day := v_cursor;
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  while v_got < v_hours and v_day <= v_cursor + 730 loop
   if not exists (select 1 from public.academic_breaks h where v_day between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id)) then
    for w in select value from jsonb_array_elements(p_week) where (value->>'weekday')::integer = extract(isodow from v_day)::integer order by (value->>'start')::time loop
     exit when v_got >= v_hours;
     v_h := extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600.0;
     -- the student's own classes (not the units being caught up), the trainer and the room
     -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
     if exists (select 1 from public.class_sessions s where s.session_date = v_day and s.status <> 'cancelled' and s.start_time < (w->>'end')::time and (w->>'start')::time < s.end_time
          -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
          and (s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> all (p_units))
               or s.trainer_id = (w->>'trainerId')::uuid or s.room_id = (w->>'roomId')::uuid)) then
      v_skipped := v_skipped + 1; continue;
     end if;
     -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most, catch-up included; no value of its own.
     if v_coe then
      v_mon := date_trunc('week', v_day)::date::text;
      if not v_week ? v_mon then v_week := v_week || jsonb_build_object(v_mon, public.coe_student_week_hours(e.student_id, v_mon::date)); end if;
      if (v_week->>v_mon)::numeric + v_h > v_cap + 0.001 then v_skipped := v_skipped + 1; continue; end if;
      v_week := v_week || jsonb_build_object(v_mon, (v_week->>v_mon)::numeric + v_h);
     end if;
     insert into catch_up_week_planned values (v_day, (w->>'start')::time, (w->>'end')::time, (w->>'roomId')::uuid, (w->>'trainerId')::uuid);
     v_slots := v_slots || to_jsonb(to_char(v_day, 'YYYY-MM-DD') || ' ' || to_char((w->>'start')::time, 'HH24:MI'));
     v_first := coalesce(v_first, v_day); v_last := v_day;
     v_got := v_got + v_h;
    end loop;
   end if;
   v_day := v_day + 1;
  end loop;
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  if v_got < v_hours then raise exception 'The student''s free time in this week does not give % its % hours within two years: add classes on other days or times.', v_need->>'code', v_hours using errcode = '22023'; end if;
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  v_plan := v_plan || jsonb_build_object('unitId', v_unit, 'code', v_need->>'code', 'start', v_first, 'end', v_last, 'hours', v_hours);
  v_total := v_total + v_hours;
  v_cursor := v_last + 1;
 end loop;
 if p_start < v_earliest then raise exception 'The catch-up can start on % at the earliest (the student is back then).', to_char(v_earliest, 'DD Mon YYYY') using errcode = '22023'; end if;
 -- the classes it will make: the student, trainers and rooms must be free
 -- (catch_up_week_planned holds the classes laid out above, in the student's free time)
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 select count(*) into v_n from catch_up_week_planned q join public.class_sessions s on s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  where s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> all (p_units));
 if v_n > 0 then raise exception 'The student has other classes at those times on % day(s): change the week.', v_n using errcode = '23514'; end if;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 select count(*) into v_n from catch_up_week_planned q join public.class_sessions s on s.trainer_id = q.trainer and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A trainer is already teaching at those times on % day(s): choose another trainer or time.', v_n using errcode = '23514'; end if;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 select count(*) into v_n from catch_up_week_planned q join public.class_sessions s on s.room_id = q.room and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A room is already booked at those times on % day(s): choose another room or time.', v_n using errcode = '23514'; end if;
 -- one catch-up batch for them, the student in each unit
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 v_name := left(coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || '_Catchup_'
   || coalesce((select string_agg(cu.code, '+' order by array_position(p_units, cu.id)) from public.cms_course_units cu where cu.id = any (p_units)), 'units'), 120);
 v_batch := (public.catch_up_batch_create(g.id, v_name)->>'batchId')::uuid;
 for x in select value from jsonb_array_elements(v_plan) loop
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  perform set_config('rto.catch_up_hours', x->>'hours', true);
  perform set_config('rto.catch_up_slots', v_slots::text, true); -- CATCH-UP-FREE-TIME: only the classes laid out above are made
  perform public.catch_up_batch_unit_add(v_batch, x->>'unitId', (x->>'start')::date, (x->>'end')::date, p_week);
  perform set_config('rto.catch_up_slots', '', true);
  perform public.catch_up_assign(g.id, e.id, x->>'unitId', null, null, null);
 end loop;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 perform public.lms_audit('catch_up_week_created', 'enrolment', e.id::text, null, null, jsonb_build_object('group', g.id, 'batch', v_batch, 'units', v_plan, 'week', p_week));
 return jsonb_build_object('batchId', v_batch, 'name', (select name from public.intake_batches where id = v_batch), 'units', v_plan,
   -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
   'start', (v_plan->0->>'start'), 'end', (v_plan->(jsonb_array_length(v_plan) - 1)->>'end'), 'hours', v_total, 'skipped', v_skipped,
   -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
   'classes', (select count(*) from public.class_sessions s where s.batch_id = v_batch and s.status <> 'cancelled'));
end $function$;

create or replace function public.cohort_group_unit_add(p_group uuid, p_type text, p_unit text, p_start date, p_end date, p_week jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
declare g public.cohort_groups; b public.intake_batches; v_unit public.cms_course_units; w jsonb; v_first jsonb; v_ub uuid; v_n integer := 0; v_k integer; v_cu_hours numeric; v_cu_end date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohorts.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 if p_type not in ('prerequisite', 'catch_up') then raise exception 'Units are added to the Prerequisite or the Catch-up batch.' using errcode = '22023'; end if;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 select * into b from public.intake_batches where group_id = g.id and cohort_type = p_type and archived_at is null and (p_type <> 'catch_up' or nullif(current_setting('rto.catch_up_batch', true), '') is null or id::text = current_setting('rto.catch_up_batch', true)) order by created_at desc limit 1 for update; -- CATCH-UP-MANY
 if b.id is null then raise exception 'This cohort has no % batch.', replace(p_type, '_', '-') using errcode = 'P0002'; end if;
 select * into v_unit from public.cms_course_units where id = p_unit and course_id = g.course_id and archived_at is null;
 if v_unit.id is null then raise exception 'Choose a unit of this course.' using errcode = '22023'; end if;
 -- A prerequisite batch teaches a prerequisite unit: one that another unit of the course needs first (owner, 2026-11-30; as batch_onfly_create).
 if p_type = 'prerequisite' and not exists (select 1 from public.unit_prerequisite_links l where l.prerequisite_unit_id = p_unit) then
  raise exception '% is not a prerequisite of any unit of this course. A prerequisite batch is for a prerequisite unit.', v_unit.code using errcode = '23514';
 end if;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 if exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.unit_id = p_unit and u.status <> 'cancelled') then
  raise exception '% is already in this batch.', v_unit.code using errcode = '22023';
 end if;
 -- CATCH-UP-END-FROM-HOURS: a catch-up unit's end follows from its hours (the student's need, else the unit's hours)
 -- CATCH-UP-FREE-TIME: with rto.catch_up_slots the classes are the ones catch_up_week_create laid out in the student's free time (full weeks
 -- and busy times skipped), so the end is its last class, not the end of the week repeated without gaps
 if p_type = 'catch_up' and current_setting('rto.catch_up_check', true) = 'on' and p_start is not null and jsonb_typeof(p_week) = 'array' and jsonb_array_length(p_week) > 0
    and nullif(current_setting('rto.catch_up_slots', true), '') is null then
  -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
  v_cu_hours := coalesce(nullif(current_setting('rto.catch_up_hours', true), '')::numeric, coalesce(nullif(v_unit.slit_hours, 0), nullif(v_unit.nominal_hours, 0)));
  -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
  if coalesce(v_cu_hours, 0) <= 0 then raise exception '% has no hours: set the unit''s hours (Courses › Units).', v_unit.code using errcode = '22023'; end if;
  v_cu_end := public.catch_up_end_for(g.course_id, p_start, p_week, v_cu_hours);
  -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
  if v_cu_end is null then raise exception 'These sessions don''t teach %''s % hours within a year: add sessions.', v_unit.code, round(v_cu_hours, 1) using errcode = '22023'; end if;
  if p_end is not null and p_end <> v_cu_end then
   -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
   raise exception 'The end date follows from %''s % hours: it is %, not a date you choose.', v_unit.code, round(v_cu_hours, 1), to_char(v_cu_end, 'DD Mon YYYY') using errcode = '23514';
  end if;
  p_end := v_cu_end;
 end if;
 if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose the start date and an end date on or after it.' using errcode = '22023'; end if;
 if p_start < current_date then raise exception 'The start date can''t be in the past.' using errcode = '22023'; end if;
 if p_end > p_start + 366 then raise exception 'A unit runs for a year at most.' using errcode = '22023'; end if;
 if jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class (day and times).' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce((w->>'weekday')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if (w->>'start') is null or (w->>'end') is null or (w->>'end')::time <= (w->>'start')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(w->>'type', 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'Class type must be theory, practical or assessment.' using errcode = '22023'; end if;
 end loop;
 v_first := p_week->0;
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort)
  -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
  values (b.id, p_unit, case p_type when 'prerequisite' then 'prerequisite' else 'catchup' end, g.course_id, p_start, p_end, b.capacity,
   nullif(v_first->>'trainerId', '')::uuid, nullif(v_first->>'roomId', '')::uuid, left(coalesce(b.name, b.code) || ' · ' || v_unit.code, 120),
   (select coalesce(max(sort), 0) + 1 from public.intake_batch_units where batch_id = b.id))
  returning id into v_ub;
 for w in select value from jsonb_array_elements(p_week) loop
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
   -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
   select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), p_unit, 'scheduled', nullif(w->>'roomId', '')::uuid, nullif(w->>'trainerId', '')::uuid, b.id, v_ub, b.intake_id
   from generate_series(p_start, p_end, interval '1 day') d
   where extract(isodow from d)::integer = (w->>'weekday')::integer
    and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id))
    -- CATCH-UP-FREE-TIME: catch_up_week_create makes only the classes it laid out in the student's free time
    and (nullif(current_setting('rto.catch_up_slots', true), '') is null
         or current_setting('rto.catch_up_slots', true)::jsonb ? (to_char(d, 'YYYY-MM-DD') || ' ' || to_char((w->>'start')::time, 'HH24:MI')));
  get diagnostics v_k = row_count;
  v_n := v_n + v_k;
 end loop;
 -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
 if v_n = 0 then raise exception 'No class falls on those days between % and % (term breaks are skipped).', to_char(p_start, 'DD Mon YYYY'), to_char(p_end, 'DD Mon YYYY') using errcode = '22023'; end if;
 update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
 update public.intake_batches set start_date = least(coalesce(start_date, p_start), p_start), end_date = greatest(coalesce(end_date, p_end), p_end),
   -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
   room_id = coalesce(room_id, nullif(v_first->>'roomId', '')::uuid), default_trainer_id = coalesce(default_trainer_id, nullif(v_first->>'trainerId', '')::uuid),
   -- rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; no value of its own.
   status = case when least(coalesce(start_date, p_start), p_start) <= current_date then 'running' else 'planned' end
  where id = b.id;
 perform public.lms_audit('cohort_group_unit_added', 'cohort', b.id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'unit', p_unit, 'start', p_start, 'end', p_end, 'classes', v_n));
 return jsonb_build_object('cohortId', b.id, 'unitBatchId', v_ub, 'unit', v_unit.code, 'classes', v_n);
end $function$;

commit;
