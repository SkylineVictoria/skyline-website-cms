-- COHORT-DELETE (owner, 2026-11-30: "allow me to delete batch plz and it seems clutter fix plz").
-- cohort_delete(p_cohort): an RTO Manager or admin removes a cohort (intake_batches row) that nobody uses yet. It is archived
-- (archived_at), not deleted, so its history stays; it is refused while it has students, booked classes or attendance.
-- cohorts_overview: a cohort made for a CoE / VoE intake (course_id and calendar empty on the batch) shows the intake's
-- course and CoE / VoE, the intake's name and dates, and whether it can be removed.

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
  raise exception 'Students are in this cohort. Move or remove them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')) then
  raise exception 'Students are enrolled in this cohort. Move them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.class_sessions s where s.batch_id = b.id and s.status <> 'cancelled') then
  raise exception 'This cohort has booked classes. Clear its week first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id) then
  raise exception 'This cohort has attendance recorded, so it is kept.' using errcode = '23503';
 end if;
 update public.intake_batches set archived_at = now() where id = b.id;
 return jsonb_build_object('ok', true, 'id', b.id);
end $$;
revoke all on function public.cohort_delete(uuid) from public, anon;
grant execute on function public.cohort_delete(uuid) to authenticated;

create or replace function public.cohorts_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', c.id, 'code', c.code, 'name', coalesce(c.name, c.code), 'type', c.cohort_type, 'calendar', coalesce(c.calendar, ci.study_load), 'status', c.status,
   'courseId', co.id, 'courseCode', co.code, 'courseName', co.name, 'intakeName', ci.name,
   'start', coalesce(c.start_date, ci.start_date), 'end', coalesce(c.end_date, ci.end_date), 'capacity', c.capacity,
   'members', (select count(*) from public.batch_students m where m.batch_id = c.id and m.archived_at is null and m.role = 'home'),
   'units', (select count(*) from public.intake_batch_units b where b.batch_id = c.id and b.status <> 'cancelled'),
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
