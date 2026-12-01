-- ONFLY-BATCHES (owner, 2026-11-30): three kinds of batch. Regular follows the master calendar and the weekly / daily timetable
-- (cohort_create). Prerequisite and Catch-up batches are made on the fly and follow no master calendar: one unit, their own dates and
-- their own week (days, times, type, room, trainer).
-- batch_onfly_create: makes such a batch (intake_batches row of that type, its unit row, its dated classes; term breaks skipped).
-- cohort_delete: a Prerequisite / Catch-up batch with classes can be removed too while nobody is in it and no attendance was taken
-- (its unused classes are removed with it; classes are never cancelled). cohorts_overview: the unit of a single-unit batch, and every member of it.

create or replace function public.batch_onfly_create(p_course text, p_type text, p_unit text, p_start date, p_end date, p_week jsonb,
  p_capacity integer default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_intake uuid; v_batch uuid; v_ub uuid; v_code text; v_unit public.cms_course_units; w jsonb; v_n integer := 0; v_k integer; v_first jsonb;
 v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create a batch.' using errcode = '42501'; end if;
 if p_type not in ('prerequisite', 'catch_up') then raise exception 'Choose Prerequisite or Catch-up.' using errcode = '22023'; end if;
 select * into v_unit from public.cms_course_units where id = p_unit and course_id = p_course and archived_at is null;
 if v_unit.id is null then raise exception 'Choose a unit of this course.' using errcode = '22023'; end if;
 if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose the start date and an end date on or after it.' using errcode = '22023'; end if;
 if p_end > p_start + 366 then raise exception 'A batch runs for a year at most.' using errcode = '22023'; end if;
 if p_capacity is not null and (p_capacity < 1 or p_capacity > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 if jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class (day and times).' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce((w->>'weekday')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if (w->>'start') is null or (w->>'end') is null or (w->>'end')::time <= (w->>'start')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(w->>'type', 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'Class type must be theory, practical or assessment.' using errcode = '22023'; end if;
 end loop;
 v_first := p_week->0;
 -- The batch sits under the course's open intake (any), else the course's ongoing CoE intake; it follows no master calendar.
 select ci.id into v_intake from public.course_intakes ci where ci.course_id = p_course and ci.status <> 'closed' and ci.archived_at is null order by ci.ongoing desc nulls last, ci.created_at limit 1;
 if v_intake is null then v_intake := public.course_bridge_intake(p_course, 'coe'); end if;
 v_code := case p_type when 'prerequisite' then 'P' else 'K' end || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = p_type) + 1);
 while exists (select 1 from public.intake_batches where intake_id = v_intake and code = v_code) loop v_code := v_code || 'b'; end loop;
 v_name := coalesce(v_name, v_unit.code || case p_type when 'prerequisite' then ' prerequisite ' else ' catch-up ' end || to_char(p_start, 'DD Mon YYYY'));
 insert into public.intake_batches(intake_id, code, name, room_id, capacity, default_trainer_id, course_id, cohort_type, calendar, start_date, end_date, status, updated_by)
  values (v_intake, v_code, left(v_name, 120), nullif(v_first->>'roomId', '')::uuid, p_capacity, nullif(v_first->>'trainerId', '')::uuid, p_course, p_type, null,
   p_start, p_end, case when p_start <= current_date then 'running' else 'planned' end, auth.uid())
  returning id into v_batch;
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort)
  values (v_batch, p_unit, case p_type when 'prerequisite' then 'prerequisite' else 'catchup' end, p_course, p_start, p_end, p_capacity,
   nullif(v_first->>'trainerId', '')::uuid, nullif(v_first->>'roomId', '')::uuid, left(v_name, 120), 1)
  returning id into v_ub;
 for w in select value from jsonb_array_elements(p_week) loop
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
   select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), p_unit, 'scheduled', nullif(w->>'roomId', '')::uuid, nullif(w->>'trainerId', '')::uuid, v_batch, v_ub, v_intake
   from generate_series(p_start, p_end, interval '1 day') d
   where extract(isodow from d)::integer = (w->>'weekday')::integer
    and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = p_course));
  get diagnostics v_k = row_count;
  v_n := v_n + v_k;
 end loop;
 update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
 perform public.lms_audit('batch_created', 'cohort', v_batch::text, null, null, jsonb_build_object('course', p_course, 'type', p_type, 'unit', p_unit, 'start', p_start, 'end', p_end, 'classes', v_n));
 return jsonb_build_object('cohortId', v_batch, 'code', v_code, 'name', v_name, 'classes', v_n);
end $$;
revoke all on function public.batch_onfly_create(text, text, text, date, date, jsonb, integer, text) from public, anon;
grant execute on function public.batch_onfly_create(text, text, text, date, date, jsonb, integer, text) to authenticated;

create or replace function public.cohort_delete(p_cohort uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.intake_batches%rowtype;
begin
 if not (coalesce(public.cms_is_rto_manager(), false) or coalesce(public.cms_is_admin(), false)) then
  raise exception 'Only an RTO Manager can remove a cohort.' using errcode = '42501';
 end if;
 select * into b from public.intake_batches where id = p_cohort and archived_at is null for update;
 if b.id is null then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null) then
  raise exception 'Students are in this batch. Move or remove them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')) then
  raise exception 'Students are enrolled in this cohort. Move them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and a.allocation_status in ('active', 'suspended')) then
  raise exception 'Students are placed in this batch. Move them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id) then
  raise exception 'This batch has attendance recorded, so it is kept.' using errcode = '23503';
 end if;
 if b.cohort_type = 'regular' and exists (select 1 from public.class_sessions s where s.batch_id = b.id and s.status <> 'cancelled') then
  raise exception 'This cohort has booked classes. Clear its week first.' using errcode = '23503';
 end if;
 -- A Prerequisite / Catch-up batch nobody is in: its classes were never used (no students, no attendance), so they go with it.
 delete from public.class_sessions where batch_id = b.id and b.cohort_type <> 'regular';
 update public.intake_batch_units set status = 'cancelled' where batch_id = b.id and b.cohort_type <> 'regular';
 update public.intake_batches set archived_at = now() where id = b.id;
 return jsonb_build_object('ok', true, 'id', b.id);
end $$;

create or replace function public.cohorts_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', c.id, 'code', c.code, 'name', coalesce(c.name, c.code), 'type', c.cohort_type, 'calendar', case when c.cohort_type = 'regular' then coalesce(c.calendar, ci.study_load) end, 'status', c.status,
   'courseId', co.id, 'courseCode', co.code, 'courseName', co.name, 'intakeName', ci.name,
   'start', coalesce(c.start_date, ci.start_date), 'end', coalesce(c.end_date, ci.end_date), 'capacity', c.capacity,
   'members', (select count(*) from public.batch_students m where m.batch_id = c.id and m.archived_at is null and (m.role = 'home' or c.cohort_type <> 'regular'))
     + case when c.cohort_type <> 'regular' then (select count(*) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = c.id and a.allocation_status in ('active', 'suspended')) else 0 end,
   'units', (select count(*) from public.intake_batch_units b where b.batch_id = c.id and b.status <> 'cancelled'),
   'unitCode', case when c.cohort_type <> 'regular' then (select u.code from public.intake_batch_units b join public.cms_course_units u on u.id = b.unit_id where b.batch_id = c.id order by b.sort limit 1) end,
   'classes', (select count(*) from public.class_sessions s where s.batch_id = c.id and s.status <> 'cancelled'),
   'currentUnit', (select jsonb_build_object('index', x.rn, 'code', x.code) from (select b.start_date, b.end_date, u.code, row_number() over (order by b.start_date) rn
       from public.intake_batch_units b join public.cms_course_units u on u.id = b.unit_id where b.batch_id = c.id and b.status <> 'cancelled') x
     where current_date between x.start_date and x.end_date limit 1),
   'slot', (select jsonb_build_object('name', s.name, 'days', s.days_of_week, 'start', s.start_time, 'end', s.end_time) from public.timetable_slots s where s.id = c.slot_id))
   order by co.code nulls last, coalesce(c.calendar, ci.study_load), coalesce(c.start_date, ci.start_date) desc nulls last, c.code)
  from public.intake_batches c
  left join public.course_intakes ci on ci.id = c.intake_id
  left join public.cms_courses co on co.id = coalesce(c.course_id, ci.course_id)
  where c.archived_at is null), '[]'::jsonb);
end $$;
