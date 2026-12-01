-- PREREQ-BATCH-AUTO (owner, 2026-11-30: "pre req batch should be there only for a course that has prereqs; the course is already selected;
-- allow the start date to change, the end date picked automatically, the name made by the system; if the course has more than one
-- prerequisite unit select them all and allow only the start date to change").
-- (1) course_prereq_units(course): the course's prerequisite units (units another unit of the course needs first), in course order, with their
--     length in weeks (duration_weeks, else default_weeks, else 1 week).
-- (2) prereq_batch_plan(course, start): every prerequisite unit back to back from the start date, each for its weeks; the batch's end date and name.
-- (3) prereq_batch_create(course, start, week, capacity, group): one Prerequisite batch with all of them (a cohort's own Prerequisite batch when
--     group is given, else a new batch on the course's intake as batch_onfly_create does), dated classes on the weekly classes given, term breaks
--     skipped; refused for a course without prerequisite units or a batch that already has units.
-- (4) cohort_group_create makes a cohort's Prerequisite batch only when the course has prerequisite units.

create function public.course_prereq_units(p_course text) returns table(unit_id text, code text, name text, weeks integer, sort integer)
language sql stable security definer set search_path = public as $$
 select u.id, u.code, u.name, greatest(1, ceil(coalesce(u.duration_weeks, u.default_weeks, 1)))::integer, coalesce(u.sort, 9999)
 from public.cms_course_units u
 where u.course_id = p_course and u.archived_at is null
   and exists (select 1 from public.unit_prerequisite_links l join public.cms_course_units n on n.id = l.unit_id and n.course_id = p_course and n.archived_at is null
               where l.prerequisite_unit_id = u.id)
 order by coalesce(u.sort, 9999), u.code;
$$;
revoke all on function public.course_prereq_units(text) from public, anon;
grant execute on function public.course_prereq_units(text) to authenticated;

create function public.prereq_batch_plan(p_course text, p_start date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_cursor date := p_start; r record; v_units jsonb := '[]'::jsonb; v_code text;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only.' using errcode = '42501'; end if;
 select code into v_code from public.cms_courses where id = p_course;
 if v_code is null then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 for r in select * from public.course_prereq_units(p_course) loop
  v_units := v_units || jsonb_build_object('unitId', r.unit_id, 'code', r.code, 'name', r.name, 'weeks', r.weeks, 'start', v_cursor, 'end', v_cursor + r.weeks * 7 - 1);
  v_cursor := v_cursor + r.weeks * 7;
 end loop;
 return jsonb_build_object('units', v_units, 'start', p_start, 'end', case when jsonb_array_length(v_units) > 0 then v_cursor - 1 end,
   'name', left(v_code || ' prerequisites ' || to_char(p_start, 'FMDD Mon YYYY'), 120));
end $$;
revoke all on function public.prereq_batch_plan(text, date) from public, anon;
grant execute on function public.prereq_batch_plan(text, date) to authenticated;

create function public.prereq_batch_create(p_course text, p_start date, p_week jsonb, p_capacity integer default null, p_group uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_plan jsonb; u jsonb; w jsonb; v_first jsonb; b public.intake_batches; v_intake uuid; v_code text; v_ub uuid; v_n integer := 0; v_k integer; v_total integer := 0;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create a batch.' using errcode = '42501'; end if;
 if p_start is null or p_start < current_date then raise exception 'Choose a start date from today on.' using errcode = '22023'; end if;
 if p_capacity is not null and (p_capacity < 1 or p_capacity > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 v_plan := public.prereq_batch_plan(p_course, p_start);
 if jsonb_array_length(v_plan->'units') = 0 then raise exception 'This course has no prerequisite units, so it has no prerequisite batch.' using errcode = '23514'; end if;
 if jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class (day and times).' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce((w->>'weekday')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if (w->>'start') is null or (w->>'end') is null or (w->>'end')::time <= (w->>'start')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(w->>'type', 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'Class type must be theory, practical or assessment.' using errcode = '22023'; end if;
 end loop;
 v_first := p_week->0;
 if p_group is not null then
  select * into b from public.intake_batches where group_id = p_group and cohort_type = 'prerequisite' and archived_at is null for update;
  if b.id is null then raise exception 'This cohort has no prerequisite batch.' using errcode = 'P0002'; end if;
  if b.course_id is distinct from p_course then raise exception 'This cohort is for another course.' using errcode = '22023'; end if;
  if exists (select 1 from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled') then
   raise exception 'This prerequisite batch already has its units.' using errcode = '22023';
  end if;
 else
  select ci.id into v_intake from public.course_intakes ci where ci.course_id = p_course and ci.status <> 'closed' and ci.archived_at is null order by ci.ongoing desc nulls last, ci.created_at limit 1;
  if v_intake is null then v_intake := public.course_bridge_intake(p_course, 'coe'); end if;
  v_code := 'P' || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = 'prerequisite') + 1);
  while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, status, updated_by)
   values (v_intake, v_code, v_plan->>'name', p_capacity, p_course, 'prerequisite', 'planned', auth.uid()) returning * into b;
 end if;
 for u in select value from jsonb_array_elements(v_plan->'units') loop
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort)
   values (b.id, u->>'unitId', 'prerequisite', p_course, (u->>'start')::date, (u->>'end')::date, coalesce(p_capacity, b.capacity),
    nullif(v_first->>'trainerId', '')::uuid, nullif(v_first->>'roomId', '')::uuid, left(coalesce(b.name, b.code) || ' · ' || (u->>'code'), 120), v_total + 1)
   returning id into v_ub;
  v_n := 0;
  for w in select value from jsonb_array_elements(p_week) loop
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
    select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), u->>'unitId', 'scheduled', nullif(w->>'roomId', '')::uuid, nullif(w->>'trainerId', '')::uuid, b.id, v_ub, b.intake_id
    from generate_series((u->>'start')::date, (u->>'end')::date, interval '1 day') d
    where extract(isodow from d)::integer = (w->>'weekday')::integer
     and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = p_course));
   get diagnostics v_k = row_count;
   v_n := v_n + v_k;
  end loop;
  update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
  v_total := v_total + 1;
 end loop;
 update public.intake_batches set start_date = p_start, end_date = (v_plan->>'end')::date,
   room_id = coalesce(room_id, nullif(v_first->>'roomId', '')::uuid), default_trainer_id = coalesce(default_trainer_id, nullif(v_first->>'trainerId', '')::uuid),
   capacity = coalesce(p_capacity, capacity), status = case when p_start <= current_date then 'running' else 'planned' end
  where id = b.id;
 perform public.lms_audit('prereq_batch_created', 'cohort', b.id::text, null, null, jsonb_build_object('course', p_course, 'group', p_group, 'start', p_start, 'end', v_plan->'end', 'units', v_total));
 return jsonb_build_object('cohortId', b.id, 'name', coalesce(b.name, v_plan->>'name'), 'units', v_total, 'start', p_start, 'end', v_plan->'end',
   'classes', (select count(*) from public.class_sessions s where s.batch_id = b.id));
end $$;
revoke all on function public.prereq_batch_create(text, date, jsonb, integer, uuid) from public, anon;
grant execute on function public.prereq_batch_create(text, date, jsonb, integer, uuid) to authenticated;

-- (4) a cohort gets its Prerequisite batch only when the course has prerequisite units
create or replace function public.cohort_group_create(p_course text, p_calendar text, p_start date, p_name text, p_capacity integer default null,
  p_override_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_plan jsonb; v_group uuid; v_name text := nullif(btrim(coalesce(p_name, '')), ''); r jsonb; v_regular uuid; v_intake uuid; v_code text;
  v_prereq uuid; v_catch uuid; v_id uuid; t text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create cohorts.' using errcode = '42501'; end if;
 if v_name is null then raise exception 'Give the cohort a name.' using errcode = '22023'; end if;
 if p_start is null or p_start < current_date then raise exception 'Choose a start date from today on.' using errcode = '22023'; end if;
 v_plan := public.cohort_plan(p_course, p_calendar, p_start, null);
 -- The cohort and its Regular batch start the same day: a unit start of the master calendar.
 if (v_plan->>'start')::date is distinct from p_start then
  raise exception 'Pick a start date from the % master calendar: the next unit start on or after % is %.', upper(p_calendar), to_char(p_start, 'DD Mon YYYY'),
   coalesce(to_char((v_plan->>'start')::date, 'DD Mon YYYY'), 'none') using errcode = '22023';
 end if;
 insert into public.cohort_groups(course_id, calendar, name, start_date, capacity) values (p_course, p_calendar, left(v_name, 120), p_start, p_capacity) returning id into v_group;
 r := public.cohort_create(p_course, p_calendar, p_start, null, left(v_name, 120), p_capacity, null, p_override_reason);
 v_regular := (r->>'cohortId')::uuid;
 update public.intake_batches set group_id = v_group where id = v_regular returning intake_id into v_intake;
 foreach t in array array['prerequisite', 'catch_up'] loop
  -- PREREQ-BATCH-AUTO: no Prerequisite batch for a course without prerequisite units
  if t = 'prerequisite' and not exists (select 1 from public.course_prereq_units(p_course)) then continue; end if;
  v_code := case t when 'prerequisite' then 'P' else 'K' end || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = t) + 1);
  while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id)
   values (v_intake, v_code, left(v_name || case t when 'prerequisite' then ' · Prerequisite' else ' · Catch-up' end, 120), p_capacity, p_course, t, p_calendar, 'planned', auth.uid(), v_group)
   returning id into v_id;
  if t = 'prerequisite' then v_prereq := v_id; else v_catch := v_id; end if;
 end loop;
 perform public.lms_audit('cohort_group_created', 'cohort_group', v_group::text, null, null,
   jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'regular', v_regular, 'prerequisite', v_prereq, 'catchUp', v_catch));
 return jsonb_build_object('groupId', v_group, 'regularId', v_regular, 'prerequisiteId', v_prereq, 'catchUpId', v_catch, 'units', (r->>'units')::integer, 'start', p_start);
end $$;
