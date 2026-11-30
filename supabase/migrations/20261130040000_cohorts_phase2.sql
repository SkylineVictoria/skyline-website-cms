-- LMS-RESTRUCTURE PHASE 2 (owner build prompt section 7.2; owner 2026-11-30: "for each course we have a CoE master calendar and a VoE master calendar").
-- Cohorts = intake_batches (extended in place). A regular cohort takes its units and dates from the course's CoE or VoE master calendar, starting at a
-- chosen date: each unit of the course once, at its first master start on or after that date, in date order. A weekly class time (timetable_slots)
-- gives the class days, times and room; class sessions are generated on those days inside each unit's dates, skipping holidays (course or all-course,
-- campus or all-campus). The cohort hangs off the course's ongoing CoE / VoE intake (course_bridge_intake) so existing session, clash and AVETMISS
-- triggers keep working. Every student has at most one home cohort (intake_enrolments.home_cohort_id); add-on / guest members join one unit.
-- A student with a home cohort is placed by the cohort, not by the automatic scheduler. Additive: nothing renamed or dropped (two indexes rebuilt).

alter table public.intake_batches
 add column if not exists course_id text references public.cms_courses(id) on delete restrict,
 add column if not exists cohort_type text not null default 'regular' check (cohort_type in ('regular', 'prerequisite', 'catch_up')),
 add column if not exists calendar text check (calendar is null or calendar in ('coe', 'voe')),
 add column if not exists slot_id uuid references public.timetable_slots(id) on delete set null,
 add column if not exists location_id uuid references public.locations(id) on delete set null,
 add column if not exists status text not null default 'planned' check (status in ('planned', 'running', 'completed', 'closed'));
update public.intake_batches b set course_id = ci.course_id, calendar = case when ci.study_load in ('coe', 'voe') then ci.study_load end,
  status = case when b.end_date is not null and b.end_date < current_date then 'completed' when b.start_date is not null and b.start_date <= current_date then 'running' else 'planned' end
 from public.course_intakes ci where ci.id = b.intake_id and b.course_id is null;

alter table public.intake_batch_units
 add column if not exists sessions integer check (sessions is null or sessions between 0 and 1000),
 add column if not exists manual_override boolean not null default false;

alter table public.batch_students
 add column if not exists role text not null default 'home' check (role in ('home', 'add_on', 'guest')),
 add column if not exists joined_on date,
 add column if not exists left_on date;
update public.batch_students set joined_on = coalesce(joined_on, assigned_at::date), left_on = coalesce(left_on, archived_at::date);

alter table public.intake_enrolments add column if not exists home_cohort_id uuid references public.intake_batches(id) on delete set null;
update public.intake_enrolments e set home_cohort_id = s.batch_id
 from (select distinct on (enrolment_id) enrolment_id, batch_id from public.batch_students where archived_at is null and unit_id is null order by enrolment_id, assigned_at desc) s
 where s.enrolment_id = e.id and e.home_cohort_id is null;

-- Several cohorts may run the same master start (in different rooms or times); one batch per master start per cohort, and one cohort-less batch.
drop index if exists public.intake_batch_units_coe_occurrence;
drop index if exists public.intake_batch_units_voe_occurrence;
create unique index intake_batch_units_coe_occurrence on public.intake_batch_units (coe_schedule_id, coalesce(batch_id, '00000000-0000-0000-0000-000000000000'::uuid))
 where coe_schedule_id is not null and status <> 'cancelled';
create unique index intake_batch_units_voe_occurrence on public.intake_batch_units (voe_schedule_id, coalesce(batch_id, '00000000-0000-0000-0000-000000000000'::uuid))
 where voe_schedule_id is not null and status <> 'cancelled';

-- The class days of a unit between two dates on a weekly class time, without holidays.
create function public.cohort_class_days(p_course text, p_slot uuid, p_start date, p_end date) returns setof date
language sql stable security definer set search_path = public as $$
 select d::date from public.timetable_slots s, generate_series(p_start, p_end, interval '1 day') d
 where s.id = p_slot and extract(isodow from d)::smallint = any(s.days_of_week)
  and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date
    and (h.course_id is null or h.course_id = p_course) and (h.location_id is null or s.location_id is null or h.location_id = s.location_id))
 order by 1;
$$;
revoke all on function public.cohort_class_days(text, uuid, date, date) from public, anon, authenticated;

-- The plan of a new regular cohort (read-only preview): units and dates from the master calendar, class days, warnings and room clashes.
create function public.cohort_plan(p_course text, p_calendar text, p_start date, p_slot uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_units jsonb; v_missing jsonb; v_clashes jsonb; v_warn jsonb; s public.timetable_slots;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can plan cohorts.' using errcode = '42501'; end if;
 if p_calendar not in ('coe', 'voe') then raise exception 'Choose the CoE or the VoE master calendar.' using errcode = '22023'; end if;
 if p_start is null then raise exception 'Choose the start date.' using errcode = '22023'; end if;
 select * into s from public.timetable_slots where id = p_slot;
 with occ as (
  select id, unit_id, start_date, end_date, cycle from public.course_coe_units where p_calendar = 'coe' and course_id = p_course and start_date >= p_start
  union all select id, unit_id, start_date, end_date, cycle from public.course_voe_units where p_calendar = 'voe' and course_id = p_course and start_date >= p_start),
 first_occ as (select distinct on (o.unit_id) o.* from occ o order by o.unit_id, o.start_date),
 plan as (select f.*, u.code, u.name, u.default_sessions,
   (select count(*) from public.cohort_class_days(p_course, p_slot, f.start_date, f.end_date)) as class_days
  from first_occ f join public.cms_course_units u on u.id = f.unit_id where u.archived_at is null)
 select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id, 'code', p.code, 'name', p.name, 'occurrenceId', p.id, 'cycle', p.cycle, 'start', p.start_date, 'end', p.end_date,
   'classDays', case when p_slot is null then null else p.class_days end, 'defaultSessions', p.default_sessions,
   'prerequisites', coalesce((select jsonb_agg(r.code) from public.unit_prerequisite_links l join public.cms_course_units r on r.id = l.prerequisite_unit_id where l.unit_id = p.unit_id), '[]'::jsonb),
   'holidays', coalesce((select jsonb_agg(jsonb_build_object('label', h.label, 'start', h.start_date, 'end', h.end_date)) from public.academic_breaks h
      where h.start_date <= p.end_date and h.end_date >= p.start_date and (h.course_id is null or h.course_id = p_course)), '[]'::jsonb)) order by p.start_date, p.code), '[]'::jsonb)
 into v_units from plan p;
 select coalesce(jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code)), '[]'::jsonb) into v_missing from public.cms_course_units u
  where u.course_id = p_course and u.archived_at is null and not exists (select 1 from jsonb_array_elements(v_units) x where x->>'unitId' = u.id);
 -- a unit planned before one of its prerequisites
 select coalesce(jsonb_agg(distinct (a->>'code') || ' starts before its prerequisite ' || (b->>'code')), '[]'::jsonb) into v_warn
  from jsonb_array_elements(v_units) a, jsonb_array_elements(v_units) b
  where (a->'prerequisites') ? (b->>'code') and (a->>'start')::date <= (b->>'end')::date;
 -- room already booked on a class day at the slot's time
 if s.id is not null and s.room_id is not null then
  select coalesce(jsonb_agg(distinct jsonb_build_object('date', c.session_date, 'unit', (select code from public.cms_course_units where id = c.unit_id))), '[]'::jsonb) into v_clashes
  from jsonb_array_elements(v_units) x
  cross join lateral public.cohort_class_days(p_course, p_slot, (x->>'start')::date, (x->>'end')::date) d
  join public.class_sessions c on c.session_date = d and c.room_id = s.room_id and c.status <> 'cancelled' and c.start_time < s.end_time and s.start_time < c.end_time;
 end if;
 return jsonb_build_object('units', v_units, 'missingUnits', v_missing, 'warnings', v_warn, 'roomClashes', coalesce(v_clashes, '[]'::jsonb),
  'start', (select min((x->>'start')::date) from jsonb_array_elements(v_units) x), 'end', (select max((x->>'end')::date) from jsonb_array_elements(v_units) x),
  'slot', case when s.id is null then null else jsonb_build_object('name', s.name, 'days', s.days_of_week, 'start', s.start_time, 'end', s.end_time) end);
end $$;
revoke all on function public.cohort_plan(text, text, date, uuid) from public, anon;
grant execute on function public.cohort_plan(text, text, date, uuid) to authenticated;

-- Create a regular cohort from its plan, in one transaction: the cohort, one batch per unit linked to its master start, and the class sessions.
-- Room clashes block the create unless an override reason is given (written to the audit log).
create function public.cohort_create(p_course text, p_calendar text, p_start date, p_slot uuid, p_name text, p_capacity integer default null,
  p_trainer uuid default null, p_override_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_plan jsonb; v_intake uuid; v_cohort uuid; v_code text; s public.timetable_slots; u jsonb; v_ub uuid; v_n integer; v_total integer := 0; v_reason text := nullif(btrim(coalesce(p_override_reason, '')), '');
begin
 v_plan := public.cohort_plan(p_course, p_calendar, p_start, p_slot);
 if jsonb_array_length(v_plan->'units') = 0 then raise exception 'The % master calendar has no unit starts on or after this date.', upper(p_calendar) using errcode = '22023'; end if;
 if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception 'Give the cohort a name.' using errcode = '22023'; end if;
 if p_capacity is not null and (p_capacity < 1 or p_capacity > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 select * into s from public.timetable_slots where id = p_slot;
 if p_slot is not null and s.id is null then raise exception 'Class time not found.' using errcode = 'P0002'; end if;
 if jsonb_array_length(v_plan->'roomClashes') > 0 and v_reason is null then
  raise exception 'The room is already booked on % class day(s). Choose another class time or give a reason to go ahead.', jsonb_array_length(v_plan->'roomClashes') using errcode = '23P01';
 end if;
 v_intake := public.course_bridge_intake(p_course, p_calendar);
 select 'C' || (count(*) + 1) into v_code from public.intake_batches where intake_id = v_intake;
 while exists (select 1 from public.intake_batches where intake_id = v_intake and code = v_code) loop v_code := v_code || 'b'; end loop;
 insert into public.intake_batches(intake_id, code, name, room_id, capacity, default_trainer_id, course_id, cohort_type, calendar, slot_id, location_id, start_date, end_date, status, updated_by)
  values (v_intake, v_code, btrim(p_name), s.room_id, p_capacity, p_trainer, p_course, 'regular', p_calendar, p_slot, s.location_id,
   (v_plan->>'start')::date, (v_plan->>'end')::date, case when (v_plan->>'start')::date <= current_date then 'running' else 'planned' end, auth.uid())
  returning id into v_cohort;
 for u in select * from jsonb_array_elements(v_plan->'units') loop
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, coe_schedule_id, voe_schedule_id, sort)
   values (v_cohort, u->>'unitId', 'regular', p_course, (u->>'start')::date, (u->>'end')::date, p_capacity, p_trainer, s.room_id, btrim(p_name) || ' · ' || (u->>'code'),
    case when p_calendar = 'coe' then (u->>'occurrenceId')::uuid end, case when p_calendar = 'voe' then (u->>'occurrenceId')::uuid end, v_total + 1)
   returning id into v_ub;
  v_n := 0;
  if s.id is not null then
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
    select d, s.start_time, s.end_time, 'theory', u->>'unitId', 'scheduled', s.room_id, p_trainer, v_cohort, v_ub
    from public.cohort_class_days(p_course, p_slot, (u->>'start')::date, (u->>'end')::date) d;
   get diagnostics v_n = row_count;
  end if;
  update public.intake_batch_units set sessions = v_n where id = v_ub;
  v_total := v_total + 1;
 end loop;
 if v_reason is not null then perform public.lms_audit('room_clash_override', 'cohort', v_cohort::text, v_reason, null, v_plan->'roomClashes'); end if;
 perform public.lms_audit('cohort_created', 'cohort', v_cohort::text, null, null, jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'slot', p_slot, 'units', v_total));
 return jsonb_build_object('cohortId', v_cohort, 'code', v_code, 'units', v_total, 'missingUnits', v_plan->'missingUnits');
end $$;
revoke all on function public.cohort_create(text, text, date, uuid, text, integer, uuid, text) from public, anon;
grant execute on function public.cohort_create(text, text, date, uuid, text, integer, uuid, text) to authenticated;

-- Add a student to a cohort. Home: the student's one home cohort (moved from an earlier home cohort); they get a place in every unit of the cohort that
-- has not finished and that they have not completed. Add-on / guest: one unit only. Only enrolments in the cohort's course. All or nothing.
create function public.cohort_add_member(p_cohort uuid, p_enrolment uuid, p_role text default 'home', p_unit text default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.intake_batches; e public.intake_enrolments; ub record; v_n integer := 0; v_old uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohort members.' using errcode = '42501'; end if;
 select * into c from public.intake_batches where id = p_cohort;
 if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if e.course_id is distinct from c.course_id then raise exception 'Only students enrolled in this course can join this cohort.' using errcode = '23514'; end if;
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
end $$;
revoke all on function public.cohort_add_member(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.cohort_add_member(uuid, uuid, text, text, text) to authenticated;

-- Take a student out of a cohort: membership archived, places in the cohort's units that have not finished released.
create function public.cohort_remove_member(p_cohort uuid, p_enrolment uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohort members.' using errcode = '42501'; end if;
 update public.batch_students set archived_at = now(), archive_reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Removed from the cohort'), left_on = current_date
  where batch_id = p_cohort and enrolment_id = p_enrolment and archived_at is null;
 if not found then raise exception 'The student is not in this cohort.' using errcode = 'P0002'; end if;
 update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Left the cohort'
  where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended')
   and exists (select 1 from public.intake_batch_units b where b.id = a.batch_id and b.batch_id = p_cohort and b.end_date >= current_date);
 get diagnostics v_n = row_count;
 update public.intake_enrolments set home_cohort_id = null where id = p_enrolment and home_cohort_id = p_cohort;
 perform public.lms_audit('cohort_member_removed', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'released', v_n));
 return jsonb_build_object('released', v_n);
end $$;
revoke all on function public.cohort_remove_member(uuid, uuid, text) from public, anon;
grant execute on function public.cohort_remove_member(uuid, uuid, text) to authenticated;

-- Cohort cards: every cohort with its current unit, seats and class time.
create function public.cohorts_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', c.id, 'code', c.code, 'name', coalesce(c.name, c.code), 'type', c.cohort_type, 'calendar', c.calendar, 'status', c.status,
   'courseId', c.course_id, 'courseCode', co.code, 'courseName', co.name, 'start', c.start_date, 'end', c.end_date, 'capacity', c.capacity,
   'members', (select count(*) from public.batch_students m where m.batch_id = c.id and m.archived_at is null and m.role = 'home'),
   'units', (select count(*) from public.intake_batch_units b where b.batch_id = c.id and b.status <> 'cancelled'),
   'currentUnit', (select jsonb_build_object('index', x.rn, 'code', x.code) from (select b.start_date, b.end_date, u.code, row_number() over (order by b.start_date) rn
       from public.intake_batch_units b join public.cms_course_units u on u.id = b.unit_id where b.batch_id = c.id and b.status <> 'cancelled') x
     where current_date between x.start_date and x.end_date limit 1),
   'slot', (select jsonb_build_object('name', s.name, 'days', s.days_of_week, 'start', s.start_time, 'end', s.end_time) from public.timetable_slots s where s.id = c.slot_id))
   order by c.start_date desc nulls last, c.code)
  from public.intake_batches c left join public.cms_courses co on co.id = c.course_id where c.archived_at is null), '[]'::jsonb);
end $$;
revoke all on function public.cohorts_overview() from public, anon;
grant execute on function public.cohorts_overview() to authenticated;

-- One cohort: units plan and students (unit dots, tags).
create function public.cohort_detail(p_cohort uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.intake_batches;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select * into c from public.intake_batches where id = p_cohort;
 if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object(
  'units', coalesce((select jsonb_agg(jsonb_build_object('batchId', b.id, 'unitId', b.unit_id, 'code', u.code, 'name', u.name, 'start', b.start_date, 'end', b.end_date,
     'sessions', coalesce(b.sessions, (select count(*) from public.class_sessions s where s.unit_batch_id = b.id and s.status <> 'cancelled')),
     'status', b.status, 'trainer', (select btrim(p.first_name || ' ' || p.last_name) from hr.staff_profiles p where p.id = b.trainer_id),
     'current', current_date between b.start_date and b.end_date, 'done', b.end_date < current_date,
     'fromMaster', b.coe_schedule_id is not null or b.voe_schedule_id is not null,
     'prerequisites', coalesce((select jsonb_agg(r.code) from public.unit_prerequisite_links l join public.cms_course_units r on r.id = l.prerequisite_unit_id where l.unit_id = b.unit_id), '[]'::jsonb),
     'holidays', coalesce((select jsonb_agg(h.label) from public.academic_breaks h where h.start_date <= b.end_date and h.end_date >= b.start_date and (h.course_id is null or h.course_id = c.course_id)), '[]'::jsonb))
     order by b.start_date, u.code)
   from public.intake_batch_units b join public.cms_course_units u on u.id = b.unit_id where b.batch_id = c.id and b.status <> 'cancelled'), '[]'::jsonb),
  'students', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'name', st.full_name, 'role', m.role, 'unitId', m.unit_id, 'joined', m.joined_on,
     'status', e.status, 'onBreak', exists (select 1 from public.student_breaks sb where sb.enrolment_id = e.id and sb.approval_status = 'approved' and current_date between sb.approved_start_date and coalesce(sb.actual_return_date, sb.approved_end_date)),
     'units', coalesce((select jsonb_object_agg(b.unit_id, coalesce(su.internal_status, case when a.id is not null then 'scheduled' else 'not_scheduled' end))
        from public.intake_batch_units b left join public.student_units su on su.enrolment_id = e.id and su.unit_id = b.unit_id
        left join public.batch_allocations a on a.enrolment_id = e.id and a.batch_id = b.id and a.allocation_status in ('active', 'suspended', 'completed')
        where b.batch_id = c.id and b.status <> 'cancelled'), '{}'::jsonb)) order by m.role, st.full_name)
   from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.enrollment_students st on st.id = e.student_id
   where m.batch_id = c.id and m.archived_at is null), '[]'::jsonb),
  'candidates', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'name', st.full_name, 'homeCohort', (select coalesce(h.name, h.code) from public.intake_batches h where h.id = e.home_cohort_id)) order by st.full_name)
   from public.intake_enrolments e join public.enrollment_students st on st.id = e.student_id
   where e.course_id = c.course_id and e.status in ('tentative', 'active') and not exists (select 1 from public.batch_students m where m.batch_id = c.id and m.enrolment_id = e.id and m.archived_at is null)), '[]'::jsonb));
end $$;
revoke all on function public.cohort_detail(uuid) from public, anon;
grant execute on function public.cohort_detail(uuid) to authenticated;

-- A student with a home cohort is placed by the cohort (and by staff), not by the automatic scheduler.
do $$
declare d text; a text := 'if not found or e.status not in (''tentative'', ''active'') then return jsonb_build_object(''skipped'', ''enrolment is not active''); end if;';
begin
 d := pg_get_functiondef('public.scheduling_run_internal(uuid, text)'::regprocedure);
 if position(a in d) = 0 then raise exception 'scheduler anchor not found'; end if;
 execute replace(d, a, a || ' if e.home_cohort_id is not null then return jsonb_build_object(''skipped'', ''the student follows a home cohort''); end if;');
end $$;
