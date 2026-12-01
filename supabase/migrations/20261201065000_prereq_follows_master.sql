-- PREREQ-FOLLOWS-MASTER (owner, 2026-12-01: "for the Master CoE PreReq calendar we must take the start date from the intake start date and
-- the end date as the intake end date; the cycles adjusted to the master calendar's CoE cycles, and the same for VoE; these batches match the
-- start and end dates of the master calendar").
-- A PreReq master calendar is no longer given its own start date and cycles: each cycle of the CoE (VoE) master calendar starts a run of the
-- prerequisite units on that cycle's first day (the first one is the intake's start), so the PreReq calendar spans the master calendar from
-- its start to its end. Staff set only the week of classes. prereq_master_rows_auto lays it out; prereq_calendar and prereq_batch_fill use it.

alter table public.course_prereq_calendars drop constraint if exists course_prereq_calendars_start_date_check;
alter table public.course_prereq_calendars drop constraint if exists course_prereq_calendars_cycles_check;
alter table public.course_prereq_calendars add constraint course_prereq_calendars_cycles_check check (cycles between 1 and 1000);

create or replace function public.master_last_end(p_course text, p_calendar text) returns date
language sql stable security definer set search_path = public as $$
 select case p_calendar when 'coe' then (select max(end_date) from public.course_coe_units where course_id = p_course)
                        when 'voe' then (select max(end_date) from public.course_voe_units where course_id = p_course) end
$$;
revoke all on function public.master_last_end(text, text) from public, anon;
grant execute on function public.master_last_end(text, text) to authenticated;

create or replace function public.prereq_master_rows_auto(p_course text, p_calendar text)
returns table(cycle integer, sort integer, unit_id text, code text, name text, hours numeric, weeks numeric, start_date date, end_date date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_rows jsonb; v_rate numeric; m record; l record;
begin
 v_rate := case when p_calendar = 'voe' then public.rule_num('lms.voe_weekly_study_hours', 40) else 20 end;
 select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id,
   'weeks', round(greatest(0.5, ceil(coalesce(u.slit_hours, u.nominal_hours, p.weeks * v_rate) / v_rate * 2) / 2), 1)) order by p.sort, p.code), '[]'::jsonb)
 into v_rows from public.course_prereq_units(p_course) p join public.cms_course_units u on u.id = p.unit_id;
 if jsonb_array_length(v_rows) = 0 then return; end if;
 for m in select x.cycle as k, min(x.start_date) as s from (
    select c.cycle, c.start_date from public.course_coe_units c where p_calendar = 'coe' and c.course_id = p_course
    union all
    select v.cycle, v.start_date from public.course_voe_units v where p_calendar = 'voe' and v.course_id = p_course) x
   group by x.cycle order by x.cycle loop
  for l in select * from public.course_master_layout(p_course, m.s, v_rows) loop
   cycle := m.k; sort := l.sort; unit_id := l.unit_id; weeks := l.weeks; start_date := l.start_date; end_date := l.end_date;
   select u.code, u.name, coalesce(u.slit_hours, u.nominal_hours) into code, name, hours from public.cms_course_units u where u.id = l.unit_id;
   return next;
  end loop;
 end loop;
end $$;
revoke all on function public.prereq_master_rows_auto(text, text) from public, anon;
grant execute on function public.prereq_master_rows_auto(text, text) to authenticated;

create or replace function public.prereq_master_rows_auto_json(p_course text, p_calendar text) returns jsonb
language sql stable security definer set search_path = public as $$
 select coalesce(jsonb_agg(jsonb_build_object('cycle', r.cycle, 'unitId', r.unit_id, 'code', r.code, 'name', r.name, 'hours', r.hours, 'weeks', r.weeks,
   'startDate', r.start_date, 'endDate', r.end_date) order by r.cycle, r.sort), '[]'::jsonb)
 from public.prereq_master_rows_auto(p_course, p_calendar) r;
$$;
revoke all on function public.prereq_master_rows_auto_json(text, text) from public, anon;
grant execute on function public.prereq_master_rows_auto_json(text, text) to authenticated;

do $p$
declare d text; a text := 'public.prereq_master_rows(g.course_id, g.calendar, c.start_date, c.cycles)';
begin
 d := pg_get_functiondef('public.prereq_batch_fill(uuid, date)'::regprocedure);
 if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'prereq_batch_fill: anchor not found once'; end if;
 execute replace(d, a, 'public.prereq_master_rows_auto(g.course_id, g.calendar)');
end $p$;

create or replace function public.prereq_calendar(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_course text := p_data->>'courseId'; v_cal text := lower(coalesce(p_data->>'calendar', '')); c public.course_prereq_calendars; k text;
  v_start date; v_cycles integer; v_week jsonb; w jsonb; v_out jsonb := '{}'::jsonb; v_pb uuid; v_fill jsonb; g public.cohort_groups; v_intake uuid; v_code text; v_ccode text;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
 if p_action not in ('get', 'preview', 'save') then raise exception 'Unknown action' using errcode = '22023'; end if;
 if v_course is null or not exists (select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
 if p_action in ('get', 'preview') then
  foreach k in array array['coe', 'voe'] loop
   c := null;
   select * into c from public.course_prereq_calendars where course_id = v_course and calendar = k;
   v_out := v_out || jsonb_build_object(k, jsonb_build_object('saved', c.course_id is not null, 'week', coalesce(c.week, '[]'::jsonb),
     'startDate', public.master_first_start(v_course, k), 'endDate', public.master_last_end(v_course, k),
     'cycles', (select count(distinct r.cycle) from public.prereq_master_rows_auto(v_course, k) r),
     'rows', public.prereq_master_rows_auto_json(v_course, k)));
  end loop;
  return v_out || jsonb_build_object('canEdit', public.batch_admin(),
   'units', (select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id, 'code', p.code, 'name', p.name) order by p.sort, p.code), '[]'::jsonb) from public.course_prereq_units(v_course) p));
 end if;
 if v_cal not in ('coe', 'voe') then raise exception 'Choose CoE or VoE.' using errcode = '22023'; end if;
 if not exists (select 1 from public.course_prereq_units(v_course)) then raise exception 'This course has no prerequisite units, so it has no PreReq master calendar.' using errcode = '22023'; end if;
 v_start := public.master_first_start(v_course, v_cal);
 if v_start is null then raise exception 'Save the % master calendar first: the PreReq calendar follows its cycles.', upper(v_cal) using errcode = '22023'; end if;
 v_cycles := greatest(1, (select count(distinct r.cycle) from public.prereq_master_rows_auto(v_course, v_cal) r)::integer);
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
 -- The calendar's intake gets its Prerequisite batch when it has none.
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
 select b.id into v_pb from public.intake_batches b join public.cohort_groups x on x.id = b.group_id
 where x.course_id = v_course and x.calendar = v_cal and x.archived_at is null and b.cohort_type = 'prerequisite' and b.archived_at is null
   and not exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled') limit 1;
 if v_pb is not null then v_fill := public.prereq_batch_fill(v_pb, null); end if;
 perform public.lms_audit('prereq_calendar_saved', 'course', v_course, null, null, jsonb_build_object('calendar', v_cal, 'start', v_start, 'cycles', v_cycles, 'classes', jsonb_array_length(v_week), 'batch', v_pb, 'fill', v_fill));
 return jsonb_build_object('saved', true, 'calendar', v_cal, 'startDate', v_start, 'endDate', public.master_last_end(v_course, v_cal), 'cycles', v_cycles, 'week', v_week,
   'rows', public.prereq_master_rows_auto_json(v_course, v_cal), 'batchFilled', v_fill);
end $$;
revoke all on function public.prereq_calendar(text, jsonb) from public, anon;
grant execute on function public.prereq_calendar(text, jsonb) to authenticated;
