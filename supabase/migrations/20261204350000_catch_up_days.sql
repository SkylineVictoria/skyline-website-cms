-- CATCH-UP-DAYS (owner, 2026-12-04: "one simple view which says missed units and allow me to click each unit and schedule his missed hrs
-- same daywise ... give me full calendar view with days where to schedule ... make sure you are not exceeding 20 hrs for CoE"):
-- the Return wizard's catch-up step books each missed class on a day the Admin clicks on a month calendar. catch_up_days_create makes the
-- student's catch-up batch from exactly those days: each item {unitId, date, start, end, roomId, trainerId}. It checks what the calendar
-- shows (each unit's missed hours booked in full, no day before the return / the student's earliest, no term break, no two catch-up classes
-- at once, the student, trainer and room free, a CoE week at most lms.coe_weekly_study_hours (20) h with the student's own classes) and then
-- builds the batch the same way catch_up_week_create does (rto.catch_up_slots: only the booked days become classes).
-- rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): catch-up booked day by day; CoE week cap from lms.coe_weekly_study_hours; no value of its own.
begin;

create or replace function public.catch_up_days_create(p_group uuid, p_enrolment uuid, p_days jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; v_units text[]; v_unit text; v_need jsonb; v_hours numeric; v_got numeric; v_n integer;
  v_batch uuid; v_name text; v_week jsonb; v_slots jsonb; v_first date; v_last date; v_plan jsonb := '[]'::jsonb; v_total numeric := 0; d record; w record;
  -- rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): a CoE week is lms.coe_weekly_study_hours (20) h at most, catch-up included; no value of its own.
  v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20);
begin
 perform set_config('rto.catch_up_for', 'on', true); -- CATCH-UP-DEFERRED-ONLY: a per-student catch-up path
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can assign catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 if e.status in ('deferred', 'suspended') then raise exception 'The student is %: return them first (Start return), then make the catch-up batch.', e.status using errcode = '22023'; end if;
 if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) = 0 then raise exception 'Book at least one catch-up day.' using errcode = '22023'; end if;
 if jsonb_array_length(p_days) > 400 then raise exception 'At most 400 catch-up classes.' using errcode = '22023'; end if;
 create temp table if not exists catch_up_days_planned (unit text, day date, st time, et time, room uuid, trainer uuid) on commit drop;
 delete from catch_up_days_planned;
 begin
  insert into catch_up_days_planned
   select x->>'unitId', (x->>'date')::date, (x->>'start')::time, (x->>'end')::time, nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid
   from jsonb_array_elements(p_days) x;
 exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
  raise exception 'Each catch-up day needs a date, start and end time, a room and a trainer.' using errcode = '22023';
 end;
 if exists (select 1 from catch_up_days_planned where unit is null or day is null or st is null or et is null or et <= st or room is null or trainer is null) then
  raise exception 'Each catch-up day needs a unit, a date, an end time after its start, a room and a trainer.' using errcode = '22023';
 end if;
 if exists (select 1 from catch_up_days_planned where day < current_date) then raise exception 'Catch-up days can''t be in the past.' using errcode = '22023'; end if;
 select array_agg(unit order by f) into v_units from (select unit, min(day + st) f from catch_up_days_planned group by unit) u;
 -- two catch-up classes at once
 if exists (select 1 from catch_up_days_planned a join catch_up_days_planned b on a.ctid < b.ctid and a.day = b.day and a.st < b.et and b.st < a.et) then
  raise exception 'Two catch-up classes are booked at the same time.' using errcode = '22023';
 end if;
 select count(*) into v_n from catch_up_days_planned q where exists (select 1 from public.academic_breaks h where q.day between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id));
 if v_n > 0 then raise exception '% catch-up day(s) fall in a term break or holiday.', v_n using errcode = '22023'; end if;
 -- each unit: its missed hours in full, not before the student's earliest day
 foreach v_unit in array v_units loop
  v_need := public.catch_up_need(e.id, v_unit);
  v_hours := (v_need->>'hours')::numeric;
  if coalesce(v_hours, 0) <= 0 then raise exception '% has no hours to make up: set the unit''s hours (Courses › Units).', v_need->>'code' using errcode = '22023'; end if;
  if public.student_unit_satisfied(e.student_id, e.course_id, v_unit) then raise exception '% is already competent or recognised for this student.', v_need->>'code' using errcode = '22023'; end if;
  select sum(extract(epoch from et - st) / 3600.0), min(day), max(day) into v_got, v_first, v_last from catch_up_days_planned where unit = v_unit;
  if abs(v_got - v_hours) > 0.01 then raise exception '% needs % hours of catch-up: % are booked.', v_need->>'code', round(v_hours, 1), round(v_got, 1) using errcode = '22023'; end if;
  if v_first < (v_need->>'earliest')::date then raise exception '% can be caught up from % at the earliest (the student is back then).', v_need->>'code', to_char((v_need->>'earliest')::date, 'DD Mon YYYY') using errcode = '22023'; end if;
  v_plan := v_plan || jsonb_build_object('unitId', v_unit, 'code', v_need->>'code', 'start', v_first, 'end', v_last, 'hours', v_hours);
  v_total := v_total + v_hours;
 end loop;
 -- the student, trainers and rooms free
 select count(*) into v_n from catch_up_days_planned q join public.class_sessions s on s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time
  where s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> all (v_units));
 if v_n > 0 then raise exception 'The student has other classes at those times on % day(s): pick other days.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_days_planned q join public.class_sessions s on s.trainer_id = q.trainer and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A trainer is already teaching at those times on % day(s): pick other days.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_days_planned q join public.class_sessions s on s.room_id = q.room and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A room is already booked at those times on % day(s): pick other days.', v_n using errcode = '23514'; end if;
 -- a CoE week: the student's own hours plus the catch-up, at most the cap
 if e.enrolment_type = 'CoE' then
  for w in select date_trunc('week', day)::date mon, sum(extract(epoch from et - st) / 3600.0) h from catch_up_days_planned group by 1 order by 1 loop
   if public.coe_student_week_hours(e.student_id, w.mon) + w.h > v_cap + 0.001 then
    raise exception 'The week of % would have % hours for this CoE student: at most % (catch-up included).', to_char(w.mon, 'DD Mon YYYY'),
      round(public.coe_student_week_hours(e.student_id, w.mon) + w.h, 1), round(v_cap, 1) using errcode = '23514';
   end if;
  end loop;
 end if;
 -- one catch-up batch, the student in each unit; only the booked days become classes
 v_name := left(coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || '_Catchup_'
   || coalesce((select string_agg(cu.code, '+' order by array_position(v_units, cu.id)) from public.cms_course_units cu where cu.id = any (v_units)), 'units'), 120);
 v_batch := (public.catch_up_batch_create(g.id, v_name)->>'batchId')::uuid;
 foreach v_unit in array v_units loop
  select jsonb_agg(to_jsonb(to_char(day, 'YYYY-MM-DD') || ' ' || to_char(st, 'HH24:MI'))) into v_slots from catch_up_days_planned where unit = v_unit;
  -- a week of the unit's distinct day / time pairs (room and trainer of its first day; each day's own are set below)
  select jsonb_agg(jsonb_build_object('weekday', wd, 'start', to_char(st, 'HH24:MI'), 'end', to_char(et, 'HH24:MI'), 'type', 'theory', 'roomId', room, 'trainerId', trainer) order by wd, st)
   into v_week from (select distinct on (extract(isodow from day), st) extract(isodow from day)::integer wd, st, et, room, trainer
     from catch_up_days_planned where unit = v_unit order by extract(isodow from day), st, day) k;
  if exists (select 1 from catch_up_days_planned a join catch_up_days_planned b on a.unit = v_unit and b.unit = v_unit and extract(isodow from a.day) = extract(isodow from b.day) and a.st = b.st and a.et <> b.et) then
   raise exception 'Classes of a unit that start at the same time on the same weekday must end at the same time.' using errcode = '22023';
  end if;
  select min(day), max(day) into v_first, v_last from catch_up_days_planned where unit = v_unit;
  perform set_config('rto.catch_up_hours', (select (sum(extract(epoch from et - st) / 3600.0))::text from catch_up_days_planned where unit = v_unit), true);
  perform set_config('rto.catch_up_slots', v_slots::text, true);
  perform public.catch_up_batch_unit_add(v_batch, v_unit, v_first, v_last, v_week);
  perform set_config('rto.catch_up_slots', '', true);
  for d in select * from catch_up_days_planned where unit = v_unit loop
   update public.class_sessions s set room_id = d.room, trainer_id = d.trainer
    where s.batch_id = v_batch and s.unit_id = v_unit and s.session_date = d.day and s.start_time = d.st and (s.room_id is distinct from d.room or s.trainer_id is distinct from d.trainer);
  end loop;
  perform public.catch_up_assign(g.id, e.id, v_unit, null, null, null);
 end loop;
 select count(*) into v_n from public.class_sessions s where s.batch_id = v_batch and s.status <> 'cancelled';
 if v_n <> jsonb_array_length(p_days) then raise exception 'Only % of the % catch-up days could be made into classes.', v_n, jsonb_array_length(p_days) using errcode = '23514'; end if;
 perform public.lms_audit('catch_up_days_created', 'enrolment', e.id::text, null, null, jsonb_build_object('group', g.id, 'batch', v_batch, 'units', v_plan, 'days', p_days));
 return jsonb_build_object('batchId', v_batch, 'name', (select name from public.intake_batches where id = v_batch), 'units', v_plan,
   'start', (select min(day) from catch_up_days_planned), 'end', (select max(day) from catch_up_days_planned), 'hours', v_total, 'classes', v_n);
end $$;
revoke all on function public.catch_up_days_create(uuid, uuid, jsonb) from public, anon;
grant execute on function public.catch_up_days_create(uuid, uuid, jsonb) to authenticated;

commit;
