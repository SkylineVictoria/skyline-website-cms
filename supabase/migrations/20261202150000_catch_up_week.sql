-- CATCH-UP-WEEK (owner, 2026-12-02: "a Monday to Friday view so the admin can pick hours from Monday to Friday; all the variables open for the
-- catch-up"). A student's catch-up batch (one unit or several) runs on a whole week of classes, each day with its own times, kind, room and
-- trainer, instead of one weekly class. The units run back to back from the start date, each until its hours are taught (term breaks skipped);
-- the student, trainers and rooms are checked for clashes; the batch is named "<student>_Catchup_<unit codes>" (unique) and the student is
-- assigned to each unit. No new columns; nothing reportable changes.
create or replace function public.catch_up_week_create(p_group uuid, p_enrolment uuid, p_units text[], p_start date, p_week jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; v_unit text; v_need jsonb; v_hours numeric; v_got numeric; v_cursor date; v_day date;
  v_first date; v_last date; v_plan jsonb := '[]'::jsonb; v_earliest date; v_n integer; v_batch uuid; v_name text; x jsonb; w jsonb; v_total numeric := 0;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can assign catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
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
 -- each unit, back to back, until its hours are taught
 v_cursor := p_start;
 foreach v_unit in array p_units loop
  v_need := public.catch_up_need(e.id, v_unit);
  v_hours := (v_need->>'hours')::numeric;
  if coalesce(v_hours, 0) <= 0 then raise exception '% has no hours to make up: set the unit''s hours (Courses › Units).', v_need->>'code' using errcode = '22023'; end if;
  if public.student_unit_satisfied(e.student_id, e.course_id, v_unit) then raise exception '% is already competent or recognised for this student.', v_need->>'code' using errcode = '22023'; end if;
  v_earliest := greatest(coalesce(v_earliest, (v_need->>'earliest')::date), (v_need->>'earliest')::date);
  v_got := 0; v_first := null; v_last := null; v_day := v_cursor;
  while v_got < v_hours and v_day <= v_cursor + 366 loop
   if not exists (select 1 from public.academic_breaks h where v_day between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id)) then
    for w in select value from jsonb_array_elements(p_week) where (value->>'weekday')::integer = extract(isodow from v_day)::integer order by (value->>'start')::time loop
     exit when v_got >= v_hours;
     v_first := coalesce(v_first, v_day); v_last := v_day;
     v_got := v_got + extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600.0;
    end loop;
   end if;
   v_day := v_day + 1;
  end loop;
  if v_got < v_hours then raise exception 'The week does not give % its % hours within a year: add classes.', v_need->>'code', v_hours using errcode = '22023'; end if;
  v_plan := v_plan || jsonb_build_object('unitId', v_unit, 'code', v_need->>'code', 'start', v_first, 'end', v_last, 'hours', v_hours);
  v_total := v_total + v_hours;
  v_cursor := v_last + 1;
 end loop;
 if p_start < v_earliest then raise exception 'The catch-up can start on % at the earliest (the student is back then).', to_char(v_earliest, 'DD Mon YYYY') using errcode = '22023'; end if;
 -- the classes it will make: the student, trainers and rooms must be free
 create temp table if not exists catch_up_week_planned (day date, st time, et time, room uuid, trainer uuid) on commit drop;
 delete from catch_up_week_planned;
 insert into catch_up_week_planned
 select d::date, (w2->>'start')::time, (w2->>'end')::time, (w2->>'roomId')::uuid, (w2->>'trainerId')::uuid
 from jsonb_array_elements(v_plan) p, jsonb_array_elements(p_week) w2, generate_series((p->>'start')::date, (p->>'end')::date, interval '1 day') d
 where extract(isodow from d)::integer = (w2->>'weekday')::integer
   and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id));
 select count(*) into v_n from catch_up_week_planned q join public.class_sessions s on s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time
  where s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> all (p_units));
 if v_n > 0 then raise exception 'The student has other classes at those times on % day(s): change the week.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_week_planned q join public.class_sessions s on s.trainer_id = q.trainer and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A trainer is already teaching at those times on % day(s): choose another trainer or time.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_week_planned q join public.class_sessions s on s.room_id = q.room and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A room is already booked at those times on % day(s): choose another room or time.', v_n using errcode = '23514'; end if;
 -- one catch-up batch for them, the student in each unit
 v_name := left(coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || '_Catchup_'
   || coalesce((select string_agg(cu.code, '+' order by array_position(p_units, cu.id)) from public.cms_course_units cu where cu.id = any (p_units)), 'units'), 120);
 v_batch := (public.catch_up_batch_create(g.id, v_name)->>'batchId')::uuid;
 for x in select value from jsonb_array_elements(v_plan) loop
  perform public.catch_up_batch_unit_add(v_batch, x->>'unitId', (x->>'start')::date, (x->>'end')::date, p_week);
  perform public.catch_up_assign(g.id, e.id, x->>'unitId', null, null, null);
 end loop;
 perform public.lms_audit('catch_up_week_created', 'enrolment', e.id::text, null, null, jsonb_build_object('group', g.id, 'batch', v_batch, 'units', v_plan, 'week', p_week));
 return jsonb_build_object('batchId', v_batch, 'name', (select name from public.intake_batches where id = v_batch), 'units', v_plan,
   'start', (v_plan->0->>'start'), 'end', (v_plan->(jsonb_array_length(v_plan) - 1)->>'end'), 'hours', v_total,
   'classes', (select count(*) from public.class_sessions s where s.batch_id = v_batch and s.status <> 'cancelled'));
end $$;
revoke all on function public.catch_up_week_create(uuid, uuid, text[], date, jsonb) from public, anon;
grant execute on function public.catch_up_week_create(uuid, uuid, text[], date, jsonb) to authenticated;
