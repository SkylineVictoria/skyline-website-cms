-- PREREQ-MASTER-CALENDARS (owner, 2026-12-01: "we are including prereq units: remove them from here, we will just create the CoE and VoE
-- master calendars without prereqs and also their batches. On the last screen, if the course has prereqs, create a CoE PreReq master calendar
-- and a VoE PreReq master calendar, attach them to the Prerequisite batches and create these batches' daily schedule like the CoE and VoE
-- batches"; chosen: laid out like the main calendars; existing calendars change only when saved again).
-- (1) The CoE master calendar leaves the course's prerequisite units (course_prereq_units: units another unit of the course needs first) out:
--     not offered on a new calendar, dropped from a saved one when it is saved again, not "missing", and a unit needing one of them is not
--     refused for coming first (the PreReq calendar runs them). The VoE calendar follows the CoE master's units, so it leaves them out too.
-- (2) course_prereq_calendars: per course, a CoE PreReq and a VoE PreReq master calendar: Monday start date, cycles, and the week of classes
--     (day, kind, start, end, room, trainer). prereq_master_rows lays the prerequisite units out back to back like the master calendar
--     (course_master_layout: term-break days not counted), each for its SLIT hours / 20 (CoE) or / lms.voe_weekly_study_hours (VoE) weeks,
--     cycle after cycle.
-- (3) prereq_calendar(get | preview | save): the wizard's PreReq step; save also fills an intake's Prerequisite batch that has no units yet.
-- (4) prereq_batch_fill(batch, until): an intake's Prerequisite batch follows its calendar's PreReq master: each unit run (cycle) up to 18 months
--     ahead with its classes on the PreReq week (term breaks skipped); a run already there is kept. intake_onboard calls it for a new intake;
--     intake_roll_forward calls it instead of repeating the old Prerequisite batch when a PreReq master exists.

create table public.course_prereq_calendars (
  course_id text not null references public.cms_courses(id) on delete cascade,
  calendar text not null check (calendar in ('coe', 'voe')),
  start_date date not null check (extract(isodow from start_date) = 1),
  cycles integer not null check (cycles between 1 and 60),
  week jsonb not null default '[]'::jsonb check (jsonb_typeof(week) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (course_id, calendar)
);
comment on table public.course_prereq_calendars is 'CoE / VoE PreReq master calendar of a course: start, cycles and the week of classes of its Prerequisite batches.';
alter table public.course_prereq_calendars enable row level security;
create policy course_prereq_calendars_staff_read on public.course_prereq_calendars for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke all on public.course_prereq_calendars from anon;

create or replace function public.prereq_master_rows(p_course text, p_calendar text, p_start date, p_cycles integer)
returns table(cycle integer, sort integer, unit_id text, code text, name text, hours numeric, weeks numeric, start_date date, end_date date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_rows jsonb; v_from date := p_start; k integer; l record; v_rate numeric; v_end date;
begin
 v_rate := case when p_calendar = 'voe' then public.rule_num('lms.voe_weekly_study_hours', 40) else 20 end;
 select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id,
   'weeks', round(greatest(0.5, ceil(coalesce(u.slit_hours, u.nominal_hours, p.weeks * v_rate) / v_rate * 2) / 2), 1)) order by p.sort, p.code), '[]'::jsonb)
 into v_rows from public.course_prereq_units(p_course) p join public.cms_course_units u on u.id = p.unit_id;
 if p_start is null or jsonb_array_length(v_rows) = 0 then return; end if;
 for k in 1 .. greatest(1, least(coalesce(p_cycles, 1), 60)) loop
  v_end := null;
  for l in select * from public.course_master_layout(p_course, v_from, v_rows) loop
   cycle := k; sort := l.sort; unit_id := l.unit_id; weeks := l.weeks; start_date := l.start_date; end_date := l.end_date;
   select u.code, u.name, coalesce(u.slit_hours, u.nominal_hours) into code, name, hours from public.cms_course_units u where u.id = l.unit_id;
   return next;
   v_end := l.end_date;
  end loop;
  v_from := v_end + 1;
 end loop;
end $$;
revoke all on function public.prereq_master_rows(text, text, date, integer) from public, anon;
grant execute on function public.prereq_master_rows(text, text, date, integer) to authenticated;

create or replace function public.prereq_batch_fill(p_batch uuid, p_until date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; g public.cohort_groups; c public.course_prereq_calendars; r record; w jsonb; v_first jsonb; v_ub uuid;
  v_n integer; v_k integer; v_units integer := 0; v_classes integer := 0; v_until date := coalesce(p_until, (current_date + interval '18 months')::date);
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null or b.cohort_type <> 'prerequisite' then raise exception 'Prerequisite batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = b.group_id and archived_at is null;
 if g.id is null then raise exception 'This Prerequisite batch is not in an intake.' using errcode = '22023'; end if;
 select * into c from public.course_prereq_calendars where course_id = g.course_id and calendar = g.calendar;
 if c.course_id is null then return jsonb_build_object('calendar', false, 'units', 0, 'classes', 0); end if;
 v_first := c.week->0;
 for r in select * from public.prereq_master_rows(g.course_id, g.calendar, c.start_date, c.cycles) x where x.start_date <= v_until order by x.cycle, x.sort loop
  continue when exists (select 1 from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = r.unit_id and x.cycle = r.cycle);
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
   values (b.id, r.unit_id, 'prerequisite', g.course_id, r.start_date, r.end_date, b.capacity, nullif(v_first->>'trainerId', '')::uuid, nullif(v_first->>'roomId', '')::uuid,
    left(coalesce(b.name, b.code) || ' · ' || coalesce(r.code, '') || ' · cycle ' || r.cycle, 120),
    (select coalesce(max(x.sort), 0) + 1 from public.intake_batch_units x where x.batch_id = b.id), r.cycle)
   returning id into v_ub;
  v_n := 0;
  for w in select value from jsonb_array_elements(c.week) loop
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
    select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), r.unit_id, 'scheduled', nullif(w->>'roomId', '')::uuid,
      nullif(w->>'trainerId', '')::uuid, b.id, v_ub, b.intake_id
    from generate_series(r.start_date, r.end_date, interval '1 day') d
    where extract(isodow from d)::integer = (w->>'weekday')::integer
     and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id));
   get diagnostics v_k = row_count;
   v_n := v_n + v_k;
  end loop;
  update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
  v_units := v_units + 1; v_classes := v_classes + v_n;
 end loop;
 if v_units > 0 then
  update public.intake_batches x set
    start_date = (select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
    end_date = (select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
    room_id = coalesce(x.room_id, nullif(v_first->>'roomId', '')::uuid), default_trainer_id = coalesce(x.default_trainer_id, nullif(v_first->>'trainerId', '')::uuid),
    status = case when (select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled') <= current_date then 'running' else x.status end
   where x.id = b.id;
 end if;
 return jsonb_build_object('calendar', true, 'units', v_units, 'classes', v_classes);
end $$;
revoke all on function public.prereq_batch_fill(uuid, date) from public, anon, authenticated;

create or replace function public.prereq_master_rows_json(p_course text, p_calendar text, p_start date, p_cycles integer) returns jsonb
language sql stable security definer set search_path = public as $$
 select coalesce(jsonb_agg(jsonb_build_object('cycle', r.cycle, 'unitId', r.unit_id, 'code', r.code, 'name', r.name, 'hours', r.hours, 'weeks', r.weeks,
   'startDate', r.start_date, 'endDate', r.end_date) order by r.cycle, r.sort), '[]'::jsonb)
 from public.prereq_master_rows(p_course, p_calendar, p_start, p_cycles) r;
$$;
revoke all on function public.prereq_master_rows_json(text, text, date, integer) from public, anon;
grant execute on function public.prereq_master_rows_json(text, text, date, integer) to authenticated;

create or replace function public.prereq_calendar(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_course text := p_data->>'courseId'; v_cal text := lower(coalesce(p_data->>'calendar', '')); c public.course_prereq_calendars; k text;
  v_start date; v_cycles integer; v_week jsonb; w jsonb; v_out jsonb := '{}'::jsonb; v_pb uuid; v_fill jsonb;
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
 -- An intake's Prerequisite batch that has no units yet follows it from now on.
 select b.id into v_pb from public.intake_batches b join public.cohort_groups g on g.id = b.group_id
 where g.course_id = v_course and g.calendar = v_cal and g.archived_at is null and b.cohort_type = 'prerequisite' and b.archived_at is null
   and not exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled') limit 1;
 if v_pb is not null then v_fill := public.prereq_batch_fill(v_pb, null); end if;
 perform public.lms_audit('prereq_calendar_saved', 'course', v_course, null, null, jsonb_build_object('calendar', v_cal, 'start', v_start, 'cycles', v_cycles, 'classes', jsonb_array_length(v_week), 'batch', v_pb, 'fill', v_fill));
 return jsonb_build_object('saved', true, 'calendar', v_cal, 'startDate', v_start, 'cycles', v_cycles, 'week', v_week,
   'rows', public.prereq_master_rows_json(v_course, v_cal, v_start, v_cycles), 'batchFilled', v_fill);
end $$;
revoke all on function public.prereq_calendar(text, jsonb) from public, anon;
grant execute on function public.prereq_calendar(text, jsonb) to authenticated;

-- intake_onboard: a new intake's Prerequisite batch follows the PreReq master of its calendar.
create or replace function public.intake_onboard(p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_code text; cal text; v_start date; v_week uuid; r jsonb; v_out jsonb := '[]'::jsonb; v_skip jsonb := '[]'::jsonb; b uuid; v_removed integer; v_fill jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create intakes.' using errcode = '42501'; end if;
 select code into v_code from public.cms_courses where id = p_course;
 if v_code is null then raise exception 'Course not found.' using errcode = '22023'; end if;
 foreach cal in array array['coe', 'voe'] loop
  if exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = cal and g.archived_at is null) then
   v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'has an intake'); continue;
  end if;
  v_start := public.master_first_start(p_course, cal);
  if v_start is null then v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'no master calendar'); continue; end if;
  v_week := public.cohort_week_intake(p_course, cal);
  if v_week is null or not exists (select 1 from public.intake_class_times t where t.intake_id = v_week) then
   v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'no weekly class times'); continue;
  end if;
  -- The setup's booking batches (outside any intake) on this week make way for the intake's Regular batch when nobody is in them.
  v_removed := 0;
  for b in select x.id from public.intake_batches x where x.intake_id = v_week and x.group_id is null and x.archived_at is null
    and not exists (select 1 from public.batch_students s where s.batch_id = x.id and s.archived_at is null)
    and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = x.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended'))
    and not exists (select 1 from public.lms_attendance_register a where a.batch_id = x.id) loop
   perform set_config('lms.master_sync', 'on', true);
   perform public.cohort_delete(b); v_removed := v_removed + 1;
  end loop;
  r := public.cohort_group_create(p_course, cal, v_start, v_code || ' ' || upper(cal) || ' intake', null, null);
  -- The empty default batch ("Batch 1", no classes) made with the intake's own course intake is not one of its batches: removed.
  for b in select x.id from public.intake_batches x where x.intake_id = (select y.intake_id from public.intake_batches y where y.id = (r->>'regularId')::uuid)
    and x.group_id is null and x.archived_at is null
    and not exists (select 1 from public.class_sessions s where s.batch_id = x.id)
    and not exists (select 1 from public.batch_students s where s.batch_id = x.id and s.archived_at is null)
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended')) loop
   perform public.cohort_delete(b);
  end loop;
  -- PREREQ-MASTER-CALENDARS: the Prerequisite batch follows the calendar's PreReq master (when the course has one).
  v_fill := null;
  if (r->>'prerequisiteId') is not null and exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = cal) then
   v_fill := public.prereq_batch_fill((r->>'prerequisiteId')::uuid, null);
  end if;
  v_out := v_out || jsonb_build_array(r || jsonb_build_object('calendar', cal, 'setupBatchesRemoved', v_removed, 'prerequisite', v_fill));
 end loop;
 return jsonb_build_object('created', v_out, 'skipped', v_skip);
end $$;
revoke all on function public.intake_onboard(text) from public, anon;
grant execute on function public.intake_onboard(text) to authenticated;

-- intake_roll_forward: with a PreReq master, the Prerequisite batch follows it (instead of repeating its first run each cycle).
do $p$
declare d text; n integer;
  a1 text := 'pp record; v_prows integer := 0;';
  a2 text := '  if pb.id is not null and exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id';
  a3 text := E' if pb.id is not null then\n';
begin
 d := pg_get_functiondef('public.intake_roll_forward(uuid, date)'::regprocedure);
 foreach n in array array[1, 2, 3] loop
  if (length(d) - length(replace(d, (array[a1, a2, a3])[n], ''))) / length((array[a1, a2, a3])[n]) <> 1 then
   raise exception 'intake_roll_forward: anchor % not found once', n;
  end if;
 end loop;
 d := replace(d, a1, 'pp record; v_prows integer := 0; v_pfill jsonb;');
 d := replace(d, a2, '  if pb.id is not null and not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar)'
   || E'\n     and exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id');
 d := replace(d, a3, E' -- PREREQ-MASTER-CALENDARS: the Prerequisite batch follows the PreReq master of its calendar\n'
   || E' if pb.id is not null and exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar) then\n'
   || E'  v_pfill := public.prereq_batch_fill(pb.id, v_until);\n'
   || E'  v_prows := v_prows + coalesce((v_pfill->>''units'')::integer, 0); v_classes := v_classes + coalesce((v_pfill->>''classes'')::integer, 0);\n'
   || E' end if;\n' || a3);
 execute d;
end $p$;

-- rto_master_timetable: the CoE master calendar leaves the prerequisite units out (they run on the PreReq master calendars).
do $p$
declare d text; n integer; a text[] := array[
  'select m.unit_id, m.weeks, m.sort as ord from public.course_coe_units m join public.cms_course_units u on u.id = m.unit_id and u.is_active',
  'from public.course_master_default_order(v_course) o',
  'select 3, ''Missing from the timetable: '' || u.code from public.cms_course_units u where u.course_id = v_course and u.is_active',
  '  where not exists (select 1 from jsonb_array_elements(v_rows) with ordinality b(x, n)'];
  want integer[] := array[1, 2, 1, 1];
begin
 d := pg_get_functiondef('public.rto_master_timetable(text, jsonb)'::regprocedure);
 for n in 1 .. 4 loop
  if (length(d) - length(replace(d, a[n], ''))) / length(a[n]) <> want[n] then raise exception 'rto_master_timetable: anchor % not found % time(s)', n, want[n]; end if;
 end loop;
 d := replace(d, a[1], a[1] || ' and not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = m.unit_id)');
 d := replace(d, a[2], 'from (select o0.* from public.course_master_default_order(v_course) o0 where not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = o0.unit_id)) o');
 d := replace(d, a[3], a[3] || ' and not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = u.id)');
 d := replace(d, a[4], '  where not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = q.id'
   || ' and not exists (select 1 from jsonb_array_elements(v_rows) c where c->>''unitId'' = q.id))'
   || E'\n   and not exists (select 1 from jsonb_array_elements(v_rows) with ordinality b(x, n)');
 execute d;
end $p$;
