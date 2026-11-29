-- PHASE 4b (continuous enrolment): read models for the four-column Master Timetable, Batches and Enrolments screens. Read-only.
-- lms_batches_overview now also returns the master occurrence and the trainer name of each batch.
create or replace function public.lms_batches_overview(p_course text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', b.id, 'unitId', b.unit_id, 'unitCode', u.code, 'unitName', u.name, 'type', b.batch_type, 'name', b.name, 'start', b.start_date, 'end', b.end_date,
   'status', b.status, 'capacity', b.capacity,
   'allocated', (select count(*) from public.batch_allocations a where a.batch_id = b.id and a.allocation_status in ('active', 'suspended')),
   'master', case when b.coe_schedule_id is not null then 'coe' when b.voe_schedule_id is not null then 'voe' end,
   'occurrenceId', coalesce(b.coe_schedule_id, b.voe_schedule_id),
   'deviations', (select count(*) from public.batch_delivery_deviations d where d.batch_id = b.id),
   'trainer', (select btrim(sp.first_name || ' ' || sp.last_name) from hr.staff_profiles sp where sp.id = b.trainer_id),
   'cohort', (select ib.name from public.intake_batches ib where ib.id = b.batch_id)) order by b.start_date, u.code)
  from public.intake_batch_units b join public.cms_course_units u on u.id = b.unit_id where b.course_id = p_course), '[]'::jsonb);
end $$;

-- The master timetable of a course: every occurrence of the CoE or VoE calendar with the regular batch generated from it (if any).
create function public.lms_master_overview(p_course text, p_calendar text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 if p_calendar not in ('coe', 'voe') then raise exception 'The calendar must be coe or voe.' using errcode = '22023'; end if;
 return coalesce((
  select jsonb_agg(jsonb_build_object('id', m.id, 'cycle', m.cycle, 'unitId', m.unit_id, 'code', u.code, 'name', u.name, 'start', m.start_date, 'end', m.end_date,
    'batchId', b.id, 'batchStatus', b.status, 'capacity', b.capacity,
    'allocated', (select count(*) from public.batch_allocations a where a.batch_id = b.id and a.allocation_status in ('active', 'suspended'))) order by m.start_date, u.code)
  from (select id, cycle, unit_id, start_date, end_date from public.course_coe_units where p_calendar = 'coe' and course_id = p_course
        union all select id, cycle, unit_id, start_date, end_date from public.course_voe_units where p_calendar = 'voe' and course_id = p_course) m
  join public.cms_course_units u on u.id = m.unit_id
  left join public.intake_batch_units b on b.status <> 'cancelled' and (b.coe_schedule_id = m.id or b.voe_schedule_id = m.id)), '[]'::jsonb);
end $$;
revoke all on function public.lms_master_overview(text, text) from public, anon;
grant execute on function public.lms_master_overview(text, text) to authenticated;

-- One batch: its students, trainer, sessions and changes from the master timetable.
create function public.lms_batch_detail(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.intake_batch_units;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select * into b from public.intake_batch_units where id = p_batch;
 if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object(
  'trainer', (select btrim(sp.first_name || ' ' || sp.last_name) from hr.staff_profiles sp where sp.id = b.trainer_id),
  'students', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', en.id, 'name', s.full_name, 'allocation', a.allocation_status, 'outcome', su.outcome_code, 'unitStatus', su.internal_status) order by s.full_name)
    from public.batch_allocations a join public.intake_enrolments en on en.id = a.enrolment_id join public.enrollment_students s on s.id = en.student_id
    left join public.student_units su on su.enrolment_id = en.id and su.unit_id = a.unit_id where a.batch_id = b.id and a.allocation_status in ('active', 'suspended', 'completed')), '[]'::jsonb),
  'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'date', x.session_date, 'start', x.start_time, 'end', x.end_time, 'status', x.status, 'room', cr.name) order by x.session_date, x.start_time)
    from public.class_sessions x left join public.classrooms cr on cr.id = x.room_id
    where x.unit_batch_id = b.id or (b.batch_id is not null and x.batch_id = b.batch_id and x.unit_id = b.unit_id)), '[]'::jsonb),
  'deviations', coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'plannedStart', d.planned_start, 'plannedEnd', d.planned_end, 'actualStart', d.actual_start, 'actualEnd', d.actual_end, 'at', d.recorded_at) order by d.recorded_at)
    from public.batch_delivery_deviations d where d.batch_id = b.id), '[]'::jsonb));
end $$;
revoke all on function public.lms_batch_detail(uuid) from public, anon;
grant execute on function public.lms_batch_detail(uuid) to authenticated;

-- A student's personal calendar: the sessions of every batch they are allocated to.
create function public.lms_enrolment_calendar(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'date', x.session_date, 'start', x.start_time, 'end', x.end_time, 'unit', u.code, 'batchType', b.batch_type, 'status', x.status) order by x.session_date, x.start_time)
  from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id join public.cms_course_units u on u.id = a.unit_id
  join public.class_sessions x on x.unit_batch_id = b.id or (b.batch_id is not null and x.batch_id = b.batch_id and x.unit_id = b.unit_id)
  where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended')), '[]'::jsonb);
end $$;
revoke all on function public.lms_enrolment_calendar(uuid) from public, anon;
grant execute on function public.lms_enrolment_calendar(uuid) to authenticated;
