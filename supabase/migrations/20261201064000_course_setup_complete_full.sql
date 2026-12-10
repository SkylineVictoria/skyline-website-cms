-- COURSE-SETUP-FULL (owner, 2026-12-01: "the master calendars for CoE and VoE prereq didn't come, and this course became active; we can't do this").
-- (1) course_prereq_units read only unit_prerequisite_links (empty), so CPC30326 showed no prerequisite units. A unit's prerequisites are
--     what the master calendar uses: rto_unit_requires (Training.gov prerequisites and prerequisite_ids), plus unit_prerequisite_links.
--     The PreReq units are the units another unit of the course needs first that need no other unit themselves (CPC30326: CPCCWHS2001;
--     CPCCCA3007, needed by CPCCCA3009, itself needs CPCCWHS2001, so it stays in the main calendar order).
-- (2) course_setup_complete (when a course goes live after its classes are made, and the wizard's finish) now needs the whole setup: units,
--     the CoE and VoE master calendars, the CoE and VoE batch weeks booked (not a wizard draft), the course's CoE and VoE intakes, and
--     when the course has prerequisite units its CoE and VoE PreReq master calendars.
-- (3) prereq_calendar save adds the Prerequisite batch to the calendar's intake when it has none (an intake made while the course showed
--     no prerequisite units) and fills it.
-- (4) An active course that is not set up by this rule, with no enrolments and no applications, goes back to Draft (CPC30326).

create or replace function public.course_prereq_units(p_course text) returns table(unit_id text, code text, name text, weeks integer, sort integer)
language sql stable security definer set search_path = public as $$
 with units as (
  select u.* from public.cms_course_units u where u.course_id = p_course and u.archived_at is null and coalesce(u.is_active, true)
 ), needs as (
  select n.id as unit_id, r.id as needs_id from units n cross join lateral public.rto_unit_requires(n.id) r(id)
  union
  select l.unit_id, l.prerequisite_unit_id from public.unit_prerequisite_links l join units n on n.id = l.unit_id join units q on q.id = l.prerequisite_unit_id
 )
 select u.id, u.code, u.name, greatest(1, ceil(coalesce(u.duration_weeks, u.default_weeks, 1)))::integer, coalesce(u.sort, 9999)
 from units u
 where exists (select 1 from needs x where x.needs_id = u.id and x.unit_id <> u.id)
   and not exists (select 1 from needs x join units q on q.id = x.needs_id where x.unit_id = u.id and x.needs_id <> u.id)
 order by coalesce(u.sort, 9999), u.code;
$$;

create or replace function public.course_setup_complete(p_course text) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active)
     and exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
     and exists (select 1 from public.course_voe_units v where v.course_id = p_course)
     and (select count(*) from (values ('coe'), ('voe')) k(cal)
          where exists (select 1 from public.course_intakes i where i.id = public.cohort_week_intake(p_course, k.cal)
                          and coalesce(i.status, 'open') not in ('closed', 'draft') and not coalesce(i.wizard_pending, false)
                          and exists (select 1 from public.intake_class_times t where t.intake_id = i.id))
            and exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = k.cal and g.archived_at is null)) = 2
     and (not exists (select 1 from public.course_prereq_units(p_course))
          or (select count(*) from public.course_prereq_calendars pc where pc.course_id = p_course) = 2);
$$;

create or replace function public.prereq_calendar(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_course text := p_data->>'courseId'; v_cal text := lower(coalesce(p_data->>'calendar', '')); c public.course_prereq_calendars; k text;
  v_start date; v_cycles integer; v_week jsonb; w jsonb; v_out jsonb := '{}'::jsonb; v_pb uuid; v_fill jsonb; g public.cohort_groups; v_intake uuid; v_code text; v_ccode text;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
 if p_action not in ('get', 'preview', 'save') then raise exception 'Unknown action' using errcode = '22023'; end if;
 if v_course is null or not exists (select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
 if p_action = 'get' then
  foreach k in array array['coe', 'voe'] loop
   c := null;
   select * into c from public.course_prereq_calendars where course_id = v_course and calendar = k;
   v_out := v_out || jsonb_build_object(k, case when c.course_id is null then jsonb_build_object('saved', false)
     else jsonb_build_object('saved', true, 'startDate', c.start_date, 'cycles', c.cycles, 'week', c.week, 'rows', public.prereq_master_rows_json(v_course, k, c.start_date, c.cycles)) end);
  end loop;
  return v_out || jsonb_build_object('canEdit', public.batch_admin(),
   'units', (select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id, 'code', p.code, 'name', p.name) order by p.sort, p.code), '[]'::jsonb) from public.course_prereq_units(v_course) p));
 end if;
 if v_cal not in ('coe', 'voe') then raise exception 'Choose CoE or VoE.' using errcode = '22023'; end if;
 if not exists (select 1 from public.course_prereq_units(v_course)) then raise exception 'This course has no prerequisite units, so it has no PreReq master calendar.' using errcode = '22023'; end if;
 v_start := nullif(p_data->>'startDate', '')::date;
 v_cycles := coalesce(nullif(p_data->>'cycles', '')::integer, case v_cal when 'voe' then 20 else 10 end);
 if v_start is null then raise exception 'Pick the % PreReq start date.', upper(v_cal) using errcode = '22023'; end if;
 if extract(isodow from v_start) <> 1 then raise exception 'The % PreReq master calendar starts on a Monday.', upper(v_cal) using errcode = '22023'; end if;
 if v_cycles < 1 or v_cycles > 60 then raise exception 'Choose between 1 and 60 cycles.' using errcode = '22023'; end if;
 if p_action = 'preview' then
  return jsonb_build_object('rows', public.prereq_master_rows_json(v_course, v_cal, v_start, v_cycles));
 end if;
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can save a PreReq master calendar.' using errcode = '42501'; end if;
 v_week := coalesce(p_data->'week', '[]'::jsonb);
 if jsonb_typeof(v_week) <> 'array' or jsonb_array_length(v_week) = 0 then raise exception 'Add at least one class to the % PreReq week.', upper(v_cal) using errcode = '22023'; end if;
 if jsonb_array_length(v_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(v_week) loop
  if coalesce((w->>'weekday')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if (w->>'start') is null or (w->>'end') is null or (w->>'end')::time <= (w->>'start')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(w->>'type', 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'Class type must be theory, practical or assessment.' using errcode = '22023'; end if;
  if nullif(w->>'roomId', '') is null or nullif(w->>'trainerId', '') is null then raise exception 'Each class needs a room and a trainer.' using errcode = '22023'; end if;
 end loop;
 if v_cal = 'voe' and (select sum(extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600) from jsonb_array_elements(v_week) x) > public.rule_num('lms.voe_weekly_study_hours', 40) then
  raise exception 'The VoE PreReq week has more than % hours.', public.rule_num('lms.voe_weekly_study_hours', 40) using errcode = '22023';
 end if;
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week, updated_at, updated_by)
  values (v_course, v_cal, v_start, v_cycles, v_week, now(), auth.uid())
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week, updated_at = now(), updated_by = auth.uid();
 -- COURSE-SETUP-FULL: the calendar's intake gets its Prerequisite batch when it has none.
 select * into g from public.cohort_groups x where x.course_id = v_course and x.calendar = v_cal and x.archived_at is null limit 1;
 if g.id is not null and not exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null) then
  select b.intake_id into v_intake from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null limit 1;
  select code into v_ccode from public.cms_courses where id = v_course;
  if v_intake is not null then
   v_code := 'P' || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = 'prerequisite') + 1);
   while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
   insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id)
    values (v_intake, v_code, public.intake_batch_label(v_ccode, v_cal, 'prerequisite'), g.capacity, v_course, 'prerequisite', v_cal, 'planned', auth.uid(), g.id);
  end if;
 end if;
 -- An intake's Prerequisite batch that has no units yet follows it from now on.
 select b.id into v_pb from public.intake_batches b join public.cohort_groups x on x.id = b.group_id
 where x.course_id = v_course and x.calendar = v_cal and x.archived_at is null and b.cohort_type = 'prerequisite' and b.archived_at is null
   and not exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled') limit 1;
 if v_pb is not null then v_fill := public.prereq_batch_fill(v_pb, null); end if;
 perform public.lms_audit('prereq_calendar_saved', 'course', v_course, null, null, jsonb_build_object('calendar', v_cal, 'start', v_start, 'cycles', v_cycles, 'classes', jsonb_array_length(v_week), 'batch', v_pb, 'fill', v_fill));
 return jsonb_build_object('saved', true, 'calendar', v_cal, 'startDate', v_start, 'cycles', v_cycles, 'week', v_week,
   'rows', public.prereq_master_rows_json(v_course, v_cal, v_start, v_cycles), 'batchFilled', v_fill);
end $$;
revoke all on function public.prereq_calendar(text, jsonb) from public, anon;
grant execute on function public.prereq_calendar(text, jsonb) to authenticated;

-- (4) Courses made live before their setup was finished, not yet in use, go back to Draft.
update public.cms_courses c set is_active = false, status = 'Draft'
where c.is_active and not public.course_setup_complete(c.id)
  and exists (select 1 from public.course_coe_timetables m where m.course_id = c.id)
  and not exists (select 1 from public.course_intakes i join public.intake_enrolments e on e.intake_id = i.id where i.course_id = c.id)
  and not exists (select 1 from public.enrollment_applications a join public.course_intakes i on a.intake = i.id::text where i.course_id = c.id);
