-- CONTINUOUS-ENROLMENT 6 F3 (owner 2026-11-29: "yes"). Student › Enrol in course (was Re-add to intake) and Application › Activate list the
-- same start dates as the application form (6.1): for a course's ongoing intake (one per study load) the master timetable's unit starts of
-- that load in the coming 12 months (course_master_starts, the first day of a cycle marked); for any other intake its own unit starts, as
-- before. Each option also says whether it is the course's ongoing intake, so the screens show "course · VoE / CoE" without intake names.
-- Placing the student is unchanged (rto_readd_to_intake / rto_activate_in_intake).
begin;

create or replace function public.rto_readd_options(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.course_intake_today();
begin
  if not (coalesce(public.cms_is_rto_manager(), false) or coalesce(public.cms_is_admin(), false)) then
    raise exception 'Only an Admin or an RTO Manager can re-add a student to an intake.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'applications', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'reference', a.reference, 'status', a.status,
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
        'courseCode', (select c.course_code from public.enrollment_application_courses c join public.cms_courses co on co.id = c.course_id
                       where c.application_id = a.id order by c.created_at limit 1)) order by a.created_at desc)
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
      from public.enrollment_applications a where a.student_id = p_student and a.status not in ('draft', 'withdrawn', 'rejected')), '[]'::jsonb),
    'intakes', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', public.intake_group_name(i.id), 'courseCode', co.code,
        'courseName', co.name, 'startDate', i.start_date, 'endDate', i.end_date, 'load', coalesce(i.study_load, 'coe'), 'ongoing', coalesce(i.ongoing, false),
        'joinDates', case when i.ongoing and exists (select 1 from public.course_master_starts(i.id)) then coalesce((
          -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): the start dates of the coming 12 months from the master timetable, as the application form; fixed, no configurable value.
          select jsonb_agg(jsonb_build_object('date', m.start_date, 'firstDay', m.first_day, 'unitCode', cu.code, 'unitName', cu.name) order by m.start_date)
          from public.course_master_starts(i.id) m left join public.cms_course_units cu on cu.id = m.unit_id
          where m.start_date >= v_today and m.start_date <= v_today + interval '12 months'), '[]'::jsonb)
        else coalesce((
          select jsonb_agg(jsonb_build_object('date', s.d, 'firstDay', s.d = i.start_date, 'unitCode', cu.code, 'unitName', cu.name) order by s.d)
          from (select distinct z.d from (select i.start_date d union all select u.start_date from public.intake_units u where u.intake_id = i.id) z
                 where z.d is not null and z.d >= v_today and (i.end_date is null or z.d <= i.end_date)) s
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
          left join lateral (select u.unit_id from public.intake_units u where u.intake_id = i.id and u.start_date = s.d order by u.sort, u.id limit 1) fu on true
          left join public.cms_course_units cu on cu.id = fu.unit_id), '[]'::jsonb) end) order by co.code, i.ongoing desc, i.study_load desc, i.start_date)
      from public.course_intakes i join public.cms_courses co on co.id = i.course_id
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
      where i.status in ('open', 'full') and (i.end_date is null or i.end_date >= v_today)), '[]'::jsonb));
end $$;

commit;
