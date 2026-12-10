-- MY-LEARNING-UNITS-FROM-QUALIFICATION (owner, 2026-12-04: "Learning material should display all units vertically and the student can see
-- the uploaded PDF for that unit"). student_my_learning listed only the intake's units (intake_units); under continuous enrolment a student's
-- units are their Qualification's units (student_units) and the intake can list none, so My learning showed "No units have been set up".
--  * the units of each Qualification = the intake's units (as before, with their dates and order) plus the Qualification's own units not
--    in the intake (student_units, withdrawn units left out), dated by the student's latest unit allocation when there is one.
-- Same as 20261204260000 (student_enrolled_unit_ids) for the unit list; everything else is unchanged. Nothing reportable changes; nothing is written.
-- rule-policy: technical my-learning-units-from-qualification 2026-12-04 owner (MY-LEARNING-UNITS-FROM-QUALIFICATION): the same enrolment statuses as before, units read from the Qualification too; no configurable value.
begin;

create or replace function public.student_my_learning() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  -- rule-policy: technical my-learning-units-from-qualification 2026-12-04 owner (MY-LEARNING-UNITS-FROM-QUALIFICATION): unchanged from the previous definition; no configurable value.
  if v_student is null then raise exception 'Student access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enrolmentId', e.id, 'status', e.status, 'batchName', public.intake_group_name(ci.id), 'courseName', coalesce(nullif(c.name, ''), c.code),
        'courseCode', c.code, 'intakeStart', ci.start_date, 'intakeEnd', ci.end_date,
        'attendance', (
          -- rule-policy: technical my-learning-units-from-qualification 2026-12-04 owner (MY-LEARNING-UNITS-FROM-QUALIFICATION): unchanged from the previous definition; no configurable value.
          select jsonb_build_object('classes', count(*), 'present', count(*) filter (where m.status = 'present'),
            'late', count(*) filter (where m.status = 'late'), 'absent', count(*) filter (where m.status = 'absent'),
            -- rule-policy: technical my-learning-units-from-qualification 2026-12-04 owner (MY-LEARNING-UNITS-FROM-QUALIFICATION): unchanged from the previous definition; no configurable value.
            'excused', count(*) filter (where m.status = 'excused'))
          from public.lms_attendance_marks m join public.lms_attendance_register r on r.id = m.register_id and r.state = 'final'
          where m.enrolment_id = e.id),
        'units', coalesce((
          select jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code, 'name', u.name, 'startDate', x.start_date, 'endDate', x.end_date,
            'items', coalesce((
              select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'title', t.title, 'body', t.body, 'url', t.url,
                'path', t.storage_path, 'fileName', t.file_name, 'mimeType', t.mime_type, 'sizeBytes', t.size_bytes) order by t.sort, t.created_at)
              from public.unit_contents t where t.unit_id = u.id and t.visible_to_students), '[]'::jsonb))
            order by x.sort nulls last, x.start_date nulls last, u.sort)
          from (
            select iu.unit_id, iu.start_date, iu.end_date, iu.sort
            from public.intake_units iu where iu.intake_id = ci.id
            union all
            select su.unit_id, a.started_on, a.ended_on, null
            from public.student_units su
            left join lateral (select t.started_on, t.ended_on from public.student_unit_attempts t
              -- rule-policy: technical my-learning-units-from-qualification 2026-12-04 owner (MY-LEARNING-UNITS-FROM-QUALIFICATION): unchanged from the previous definition; no configurable value.
              where t.student_unit_id = su.id order by t.attempt_no desc limit 1) a on true
            -- rule-policy: technical my-learning-units-from-qualification 2026-12-04 owner (MY-LEARNING-UNITS-FROM-QUALIFICATION): withdrawn units left out; no configurable value.
            where su.enrolment_id = e.id and su.internal_status <> 'withdrawn'
              and not exists (select 1 from public.intake_units i2 where i2.intake_id = ci.id and i2.unit_id = su.unit_id)
          ) x join public.cms_course_units u on u.id = x.unit_id), '[]'::jsonb))
        order by ci.start_date desc)
      from public.intake_enrolments e
      join public.course_intakes ci on ci.id = e.intake_id
      join public.cms_courses c on c.id = ci.course_id
      -- rule-policy: technical my-learning-units-from-qualification 2026-12-04 owner (MY-LEARNING-UNITS-FROM-QUALIFICATION): enrolment statuses unchanged; no configurable value.
      where e.student_id = v_student and e.status in ('active', 'deferred', 'suspended', 'completed')), '[]'::jsonb));
end;
$$;

commit;
