-- COHORT-MEMBERS (owner, 2026-11-30): a cohort made by the course setup has no course of its own (course_id empty); students of its
-- intake's course can now join it (cohort_add_member). cohorts_overview counts every student in a cohort: members added by hand and
-- students the scheduling engine placed in its units, so a cohort with placed students no longer shows 0 students.
-- A home cohort must be on the student's own calendar (CoE or VoE). batch_onfly_create: a prerequisite batch takes only a unit that
-- is a prerequisite of another unit (unit_prerequisite_links).

CREATE OR REPLACE FUNCTION public.cohort_add_member(p_cohort uuid, p_enrolment uuid, p_role text DEFAULT 'home'::text, p_unit text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.intake_batches; e public.intake_enrolments; ub record; v_n integer := 0; v_old uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohort members.' using errcode = '42501'; end if;
 select * into c from public.intake_batches where id = p_cohort;
 if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 -- A cohort made by the course setup (no course of its own) belongs to its intake's course.
 if e.course_id is distinct from coalesce(c.course_id, (select ci.course_id from public.course_intakes ci where ci.id = c.intake_id)) then raise exception 'Only students enrolled in this course can join this cohort.' using errcode = '23514'; end if;
 -- A home cohort follows the CoE or VoE master calendar: it must be the one the student studies on (owner, 2026-11-30).
 if p_role = 'home' and c.cohort_type = 'regular' and lower(coalesce(c.calendar, (select ci.study_load from public.course_intakes ci where ci.id = c.intake_id), 'coe'))
    is distinct from lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) then
  raise exception 'This student studies on the % calendar: choose a % cohort as the home cohort.',
   upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')), upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) using errcode = '23514';
 end if;
 if p_role not in ('home', 'add_on', 'guest') then raise exception 'The role must be home, add-on or guest.' using errcode = '22023'; end if;
 if p_role <> 'home' and p_unit is null then raise exception 'Choose the one unit an add-on or guest student joins.' using errcode = '22023'; end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 if p_role = 'home' then
  v_old := e.home_cohort_id;
  if v_old = p_cohort then raise exception 'This is already the student''s home cohort.' using errcode = '22023'; end if;
  if v_old is not null then
   update public.batch_students set archived_at = now(), archive_reason = 'Moved to another home cohort', left_on = current_date where enrolment_id = p_enrolment and batch_id = v_old and archived_at is null;
  end if;
  update public.intake_enrolments set home_cohort_id = p_cohort where id = p_enrolment;
 end if;
 insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, p_cohort, case when p_role = 'home' then null else p_unit end, p_role, current_date);
 for ub in select b.id from public.intake_batch_units b where b.batch_id = p_cohort and b.status in ('planned', 'open') and b.end_date >= current_date
   and (p_role = 'home' or b.unit_id = p_unit)
   and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
   and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.batch_id = b.id and a.allocation_status in ('active', 'suspended'))
   order by b.start_date loop
  perform public.batch_move_student(p_enrolment, ub.id, coalesce(nullif(btrim(coalesce(p_reason, '')), ''), case p_role when 'home' then 'Home cohort' else 'Joins one unit of this cohort' end), false);
  v_n := v_n + 1;
 end loop;
 perform public.lms_audit('cohort_member_added', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'role', p_role, 'unit', p_unit, 'places', v_n));
 return jsonb_build_object('places', v_n, 'movedFrom', v_old);
end $function$;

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
 -- A prerequisite batch teaches a prerequisite unit: one that another unit of the course needs first (owner, 2026-11-30).
 if p_type = 'prerequisite' and not exists (select 1 from public.unit_prerequisite_links l where l.prerequisite_unit_id = p_unit) then
  raise exception '% is not a prerequisite of any unit of this course. A prerequisite batch is for a prerequisite unit.', v_unit.code using errcode = '23514';
 end if;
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

create or replace function public.cohorts_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', c.id, 'code', c.code, 'name', coalesce(c.name, c.code), 'type', c.cohort_type, 'calendar', case when c.cohort_type = 'regular' then coalesce(c.calendar, ci.study_load) end, 'status', c.status,
   'courseId', co.id, 'courseCode', co.code, 'courseName', co.name, 'intakeName', ci.name,
   'start', coalesce(c.start_date, ci.start_date), 'end', coalesce(c.end_date, ci.end_date), 'capacity', c.capacity,
   -- Every student in it: members added by hand and students the scheduling engine placed in its units (each once).
   'members', (select count(distinct x.enrolment_id) from (
       select m.enrolment_id from public.batch_students m where m.batch_id = c.id and m.archived_at is null
       union select a.enrolment_id from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = c.id and a.allocation_status in ('active', 'suspended')) x),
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
