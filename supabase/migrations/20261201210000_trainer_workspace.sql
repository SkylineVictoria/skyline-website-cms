-- TRAINER-WORKSPACE (owner 2026-12-01: "a trainer workspace under LMS; it should display all views for trainers, like student qualification and
-- what the trainer needs to do"). trainer_workspace(trainer) returns one trainer's work in one call: their classes in the next 14 days,
-- classes held in the last 14 days with students and no final attendance, submissions waiting to be marked in the units and intakes they
-- teach, and their students with each unit they teach them and its result. Changes no data. Staff only: an Admin or RTO Manager may open
-- any trainer (and gets the list of trainers); anyone else only their own.
begin;

create or replace function public.trainer_workspace(p_staff uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare
  v_today date := (now() at time zone public.institution_tz())::date;
  v_now time := (now() at time zone public.institution_tz())::time;
  v_admin boolean := coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
  v_me uuid := (select p.id from hr.staff_profiles p where p.auth_user_id = auth.uid() limit 1);
  v_staff uuid;
begin
  -- rule-policy: technical trainer-workspace 2026-12-01 owner (TRAINER-WORKSPACE): a trainer's own work, look-ahead and look-back windows fixed; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  v_staff := case when v_admin then coalesce(p_staff, v_me) else v_me end;
  if p_staff is not null and not v_admin and p_staff is distinct from v_me then
    raise exception 'You can open only your own workspace.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'admin', v_admin,
    'staffId', v_staff,
    'name', (select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '') from hr.staff_profiles p where p.id = v_staff),
    -- Admins pick a trainer: everyone who teaches a class, and active staff.
    'trainers', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
        'classes', (select count(*) from public.class_sessions cs where cs.trainer_id = p.id and cs.status = 'scheduled' and cs.session_date between v_today and v_today + 14))
        order by p.first_name, p.last_name)
      from hr.staff_profiles p where p.status = 'active' or exists (select 1 from public.class_sessions cs where cs.trainer_id = p.id)), '[]') else '[]'::jsonb end,
    'classes', coalesce((select jsonb_agg(jsonb_build_object('date', cs.session_date, 'start', to_char(cs.start_time, 'HH24:MI'), 'end', to_char(cs.end_time, 'HH24:MI'),
        'unit', coalesce(u.code, ''), 'unitName', coalesce(u.name, ''), 'course', coalesce(c.code, ''), 'room', rm.name,
        'load', case when b.cohort_type = 'prerequisite' then 'PreReq' when lower(coalesce(ci.study_load, '')) = 'voe' then 'VoE' else 'CoE' end,
        'students', (select count(*) from public.batch_students s where s.batch_id = cs.batch_id and s.archived_at is null and (s.left_on is null or s.left_on >= cs.session_date)))
        order by cs.session_date, cs.start_time)
      from public.class_sessions cs left join public.intake_batches b on b.id = cs.batch_id
      left join public.course_intakes ci on ci.id = cs.intake_id left join public.cms_courses c on c.id = ci.course_id
      left join public.cms_course_units u on u.id = cs.unit_id left join public.classrooms rm on rm.id = cs.room_id
      where v_staff is not null and cs.trainer_id = v_staff and cs.status = 'scheduled' and cs.session_date between v_today and v_today + 14), '[]'),
    'attendanceDue', coalesce((select jsonb_agg(jsonb_build_object('date', cs.session_date, 'start', to_char(cs.start_time, 'HH24:MI'), 'unit', coalesce(u.code, ''), 'course', coalesce(c.code, ''), 'room', rm.name)
        order by cs.session_date desc, cs.start_time)
      from public.class_sessions cs left join public.course_intakes ci on ci.id = cs.intake_id left join public.cms_courses c on c.id = ci.course_id
      left join public.cms_course_units u on u.id = cs.unit_id left join public.classrooms rm on rm.id = cs.room_id
      where v_staff is not null and cs.trainer_id = v_staff and cs.status = 'scheduled'
        and cs.session_date between v_today - 14 and v_today and (cs.session_date < v_today or cs.end_time <= v_now)
        and exists (select 1 from public.batch_students s where s.batch_id = cs.batch_id and s.archived_at is null and (s.joined_on is null or s.joined_on <= cs.session_date) and (s.left_on is null or s.left_on >= cs.session_date))
        and not exists (select 1 from public.lms_attendance_register r where r.class_date = cs.session_date and r.state = 'final' and (r.unit_batch_id = cs.unit_batch_id or r.batch_id = cs.batch_id))), '[]'),
    -- Submissions in the units and intakes this trainer teaches (classes in the last 120 days or ahead).
    'marking', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'student', s.full_name, 'assessment', x.title, 'attempt', t.attempt_no, 'submitted', t.submitted_at, 'state', t.state)
        order by t.submitted_at)
      from public.asm_attempts t join public.asm_assignments g on g.id = t.assignment_id join public.asm_assessments x on x.id = g.assessment_id
      join public.enrollment_students s on s.id = t.student_id
      where v_staff is not null and t.state in ('submitted', 'marking')
        and exists (select 1 from public.class_sessions cs where cs.trainer_id = v_staff and cs.session_date >= v_today - 120
                    and ((g.unit_batch_id is not null and cs.unit_batch_id = g.unit_batch_id) or (g.unit_batch_id is null and cs.intake_id = g.intake_id)))), '[]'),
    -- Students: each unit this trainer teaches them, its dates and result.
    'students', coalesce((select jsonb_agg(jsonb_build_object('studentId', st.id, 'name', st.full_name, 'course', st.course, 'units', st.units) order by st.full_name)
      from (select s.id, s.full_name, max(c.code) course,
                   jsonb_agg(distinct jsonb_build_object('code', u.code, 'name', u.name,
                     'outcome', (select l.outcome_code from public.lms_unit_students l where l.student_id = s.id and l.unit_id = cs.unit_id order by l.actual_end_date desc nulls first limit 1),
                     'achieved', public.student_unit_satisfied(s.id, e.course_id, cs.unit_id))) units
            from public.class_sessions cs
            join public.batch_students bs on bs.batch_id = cs.batch_id and bs.archived_at is null
            join public.intake_enrolments e on e.id = bs.enrolment_id and e.status in ('tentative', 'active', 'deferred', 'suspended')
            join public.enrollment_students s on s.id = e.student_id
            left join public.cms_courses c on c.id = e.course_id left join public.cms_course_units u on u.id = cs.unit_id
            where v_staff is not null and cs.trainer_id = v_staff and cs.status = 'scheduled' and cs.unit_id is not null
              and cs.session_date between v_today - 120 and v_today + 60
            group by s.id, s.full_name) st), '[]'));
end $function$;
revoke all on function public.trainer_workspace(uuid) from public, anon;
grant execute on function public.trainer_workspace(uuid) to authenticated;

commit;
