-- LMS-DASHBOARD (owner 2026-12-01: "build a dashboard in the Learning Management System; it shows what needs to be taken care of in
-- priority; we can't miss any problem"; mockup approved: "fantastic, implement it"). lms_dashboard() returns, in one call, every LMS
-- check with its count, up to five examples and where it is fixed, most urgent first, plus today's classes. Changes no data; staff only.
-- Not STABLE: avetmiss_full_audit builds a temporary table, which a read-only (STABLE) call refuses.
-- Admins and RTO Managers get every check; other staff (trainers) only their own classes and attendance.
-- Levels: urgent = blocks students or reporting; soon = needs doing soon; info = for information.
begin;

create or replace function public.lms_dashboard()
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare
  v_tz text := public.institution_tz();
  v_today date := (now() at time zone public.institution_tz())::date;
  v_now time := (now() at time zone public.institution_tz())::time;
  v_admin boolean := coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
  v_staff uuid := (select p.id from hr.staff_profiles p where p.auth_user_id = auth.uid() limit 1);
  t jsonb := '{}'::jsonb;  -- admin_today (admins only)
  items jsonb := '[]'::jsonb;
  v_n integer; v_s jsonb;
begin
  -- rule-policy: technical lms-dashboard 2026-12-01 owner (LMS-DASHBOARD): the dashboard's checks, levels and look-ahead windows are fixed reporting views; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  if v_admin then t := public.admin_today(); end if;

  -- ---------------------------------------------------------------- urgent
  if v_admin then
    -- Course setup not finished (the wizard, or its intakes not created yet).
    select count(*), coalesce(jsonb_agg(x.c->'line') filter (where x.n <= 5), '[]') into v_n, v_s from (
      select jsonb_build_object('line', l.code || ' · ' || coalesce((public.course_setup_gaps(l.course_id))[1], 'create its intakes (Cohort / Intake)'), 'id', l.course_id) c,
             row_number() over (order by l.code) n
      from public.course_setup_list() l where not l.finished) x;
    if v_n > 0 then items := items || jsonb_build_object('key', 'setup', 'level', 'urgent', 'count', v_n, 'title', 'Course setup not finished',
      'detail', 'Students can''t be placed until it is done.', 'sample', v_s, 'action', 'Continue setup',
      'to', case when v_n = 1 then '/admin/lms/courses?course=' || (select l.course_id from public.course_setup_list() l where not l.finished limit 1) || '&setup=1' else '/admin/lms/cohorts' end); end if;

    -- Students not in an intake.
    select count(*), coalesce(jsonb_agg(to_jsonb(coalesce(w.full_name, 'Name not read yet') || ' · ' || case w.reason when 'not_placed' then 'enrolled' || coalesce(' in ' || w.course_code, '') || ', not placed' else 'not enrolled' end)) filter (where w.n <= 5), '[]')
      into v_n, v_s from (select s.*, row_number() over (order by s.full_name) n from public.students_without_intake() s) w;
    if v_n > 0 then items := items || jsonb_build_object('key', 'noIntake', 'level', 'urgent', 'count', v_n, 'title', 'Students not in an intake',
      'detail', 'Not enrolled in a course yet, or enrolled but not placed.', 'sample', v_s, 'action', 'Assign', 'to', '/admin/students'); end if;
  end if;

  -- Classes held with no attendance (last 7 days, classes that have students); a trainer sees their own.
  select count(*), coalesce(jsonb_agg(to_jsonb(a.line)) filter (where a.n <= 5), '[]') into v_n, v_s from (
    select to_char(cs.session_date, 'Dy DD Mon') || ' · ' || to_char(cs.start_time, 'HH24:MI') || ' · ' || coalesce(u.code, 'class') || coalesce(' · ' || rm.name, '')
             || coalesce(' · ' || nullif(btrim(concat_ws(' ', sp.first_name, sp.last_name)), ''), '') line,
           row_number() over (order by cs.session_date desc, cs.start_time) n
    from public.class_sessions cs
    left join public.cms_course_units u on u.id = cs.unit_id
    left join public.classrooms rm on rm.id = cs.room_id
    left join hr.staff_profiles sp on sp.id = cs.trainer_id
    where cs.status = 'scheduled'
      and cs.session_date between v_today - 7 and v_today and (cs.session_date < v_today or cs.end_time <= v_now)
      and (v_admin or (v_staff is not null and cs.trainer_id = v_staff))
      and (exists (select 1 from public.batch_students b where b.batch_id = cs.batch_id and b.archived_at is null and (b.joined_on is null or b.joined_on <= cs.session_date) and (b.left_on is null or b.left_on >= cs.session_date))
           or exists (select 1 from public.batch_allocations ba where ba.batch_id = cs.unit_batch_id and ba.allocation_status in ('active', 'completed')))
      and not exists (select 1 from public.lms_attendance_register r where r.class_date = cs.session_date and r.state = 'final'
                      and (r.unit_batch_id = cs.unit_batch_id or r.batch_id = cs.batch_id))) a;
  if v_n > 0 then items := items || jsonb_build_object('key', 'attendance', 'level', 'urgent', 'count', v_n, 'title', 'Classes held with no attendance',
    'detail', 'Last 7 days. The trainer marks it, or you do.', 'sample', v_s, 'action', 'Mark attendance', 'to', '/admin/lms/attendance'); end if;

  if v_admin then
    -- Course not synced from training.gov.au (no AVETMISS level / field of education / ANZSCO): it can't go live or be reported.
    select count(*), coalesce(jsonb_agg(to_jsonb(c.code) order by c.code), '[]') into v_n, v_s from public.cms_courses c
     where exists (select 1 from public.cms_course_units x where x.course_id = c.id)
       and (c.tga_url is null or c.avetmiss_level_code is null or nullif(btrim(c.tga_field_of_education_code), '') is null);
    if v_n > 0 then items := items || jsonb_build_object('key', 'tga', 'level', 'urgent', 'count', v_n, 'title', 'Course not synced from training.gov.au',
      'detail', 'No AVETMISS level, field of education or ANZSCO: it can''t go live or be reported. Continue setup fetches it.', 'sample', v_s, 'action', 'Sync', 'to', '/admin/lms/courses'); end if;

    -- AVETMISS critical problems (NCVER reporting fails until fixed).
    select count(*), coalesce(jsonb_agg(to_jsonb(f.table_name || ': ' || f.message)) filter (where f.n <= 5), '[]') into v_n, v_s from (
      select a.*, row_number() over (order by a.table_name) n from public.avetmiss_full_audit() a where a.severity = 'critical') f;
    if v_n > 0 then items := items || jsonb_build_object('key', 'avetmiss', 'level', 'urgent', 'count', v_n, 'title', 'AVETMISS critical problems',
      'detail', 'NCVER reporting will fail until fixed.', 'sample', v_s, 'action', 'Fix', 'to', '/admin/institution'); end if;

    -- Units the scheduler couldn't place (open scheduling exceptions).
    select count(*), coalesce(jsonb_agg(to_jsonb(x.line)) filter (where x.n <= 5), '[]') into v_n, v_s from (
      select coalesce(s.full_name, 'Student') || ' · ' || coalesce(u.code, x.unit_id, 'unit') || ' · ' || replace(x.kind, '_', ' ') line, row_number() over (order by x.created_at) n
      from public.scheduling_exceptions x left join public.intake_enrolments e on e.id = x.enrolment_id
      left join public.enrollment_students s on s.id = e.student_id left join public.cms_course_units u on u.id = x.unit_id
      where x.status = 'open') x;
    if v_n > 0 then items := items || jsonb_build_object('key', 'unplaced', 'level', 'urgent', 'count', v_n, 'title', 'Units the scheduler couldn''t place',
      'detail', 'No batch with a free seat at a time that fits, or a catch-up is needed.', 'sample', v_s, 'action', 'Resolve', 'to', '/admin/lms/enrolments'); end if;

    -- Trainer or room double-booked (next 28 days).
    select count(*), coalesce(jsonb_agg(to_jsonb(d.line)) filter (where d.n <= 5), '[]') into v_n, v_s from (
      select distinct on (a.id) to_char(a.session_date, 'Dy DD Mon') || ' ' || to_char(greatest(a.start_time, b.start_time), 'HH24:MI') || ' · '
               || case when a.trainer_id is not null and a.trainer_id = b.trainer_id then 'trainer ' || coalesce(nullif(btrim(concat_ws(' ', sp.first_name, sp.last_name)), ''), 'booked twice') else 'room ' || coalesce(rm.name, 'booked twice') end line,
             row_number() over (order by a.session_date, a.start_time) n
      from public.class_sessions a join public.class_sessions b on b.session_date = a.session_date and b.id > a.id and b.status = 'scheduled'
        and a.start_time < b.end_time and b.start_time < a.end_time
        and ((a.trainer_id is not null and a.trainer_id = b.trainer_id) or (a.room_id is not null and a.room_id = b.room_id))
        and coalesce(b.joined_session_id, b.id) <> a.id and coalesce(a.joined_session_id, a.id) <> b.id
      left join hr.staff_profiles sp on sp.id = a.trainer_id left join public.classrooms rm on rm.id = a.room_id
      where a.status = 'scheduled' and a.session_date between v_today and v_today + 28) d;
    if v_n > 0 then items := items || jsonb_build_object('key', 'clash', 'level', 'urgent', 'count', v_n, 'title', 'Trainer or room double-booked',
      'detail', 'Two classes at the same time in the next 4 weeks.', 'sample', v_s, 'action', 'Fix timetable', 'to', '/admin/lms/timetable'); end if;

    -- Classes on a public holiday (next 90 days) the course does not teach on.
    select count(*), coalesce(jsonb_agg(to_jsonb(h.line)) filter (where h.n <= 5), '[]') into v_n, v_s from (
      select to_char(cs.session_date, 'Dy DD Mon') || ' · ' || ph.name || ' · ' || coalesce(c.code, 'class') line, row_number() over (order by cs.session_date) n
      from public.class_sessions cs join hr.public_holidays ph on ph.holiday_date = cs.session_date and not coalesce(ph.is_optional, false)
        and coalesce(ph.status, 'active') not in ('removed', 'deleted', 'inactive') and coalesce(upper(ph.state), 'VIC') in ('VIC', 'NATIONAL', 'AU', 'ALL')
      join public.course_intakes ci on ci.id = cs.intake_id join public.cms_courses c on c.id = ci.course_id
      where cs.status = 'scheduled' and cs.session_date between v_today and v_today + 90
        and not exists (select 1 from public.course_holiday_teaching x where x.course_id = ci.course_id and x.holiday_date = cs.session_date)) h;
    if v_n > 0 then items := items || jsonb_build_object('key', 'holiday', 'level', 'urgent', 'count', v_n, 'title', 'Classes on a public holiday',
      'detail', 'In the next 90 days. Reschedule them, or mark the day as taught for the course.', 'sample', v_s, 'action', 'Reschedule', 'to', '/admin/lms/timetable'); end if;

    -- Students below the attendance threshold (CoE: ESOS course progress), from admin_today.
    v_n := coalesce((t->'lowAttendance'->>'count')::int, 0);
    if v_n > 0 then items := items || jsonb_build_object('key', 'lowAttendance', 'level', 'urgent', 'count', v_n, 'title', 'Students below the attendance threshold',
      'detail', 'Below ' || public.rule_num('lms.attendance_alert_threshold', 80) || '% of marked classes. CoE students must stay above it.',
      'sample', coalesce((select jsonb_agg(to_jsonb(i->>'title' || ' · ' || (i->>'detail'))) from jsonb_array_elements(t->'lowAttendance'->'items') i), '[]'), 'action', 'Review', 'to', '/admin/lms/attendance'); end if;

    -- Scheduled jobs or Edge Functions failing, from admin_today.
    v_n := coalesce((t->'scheduledJobs'->>'count')::int, 0);
    if v_n > 0 then items := items || jsonb_build_object('key', 'jobs', 'level', 'urgent', 'count', v_n, 'title', 'Scheduled jobs or Edge Functions failing',
      'detail', 'Class generation, reminders or notifications may not run.',
      'sample', coalesce((select jsonb_agg(to_jsonb(i->>'title' || ' · ' || coalesce(i->>'detail', ''))) from jsonb_array_elements(t->'scheduledJobs'->'items') i), '[]'), 'action', 'Open', 'to', '/admin'); end if;

    -- ---------------------------------------------------------------- soon
    v_n := coalesce((t->'marking'->>'count')::int, 0);
    if v_n > 0 then items := items || jsonb_build_object('key', 'marking', 'level', 'soon', 'count', v_n, 'title', 'Submissions waiting to be marked',
      'detail', 'Oldest first.', 'sample', coalesce((select jsonb_agg(to_jsonb(i->>'title' || ' · ' || (i->>'detail'))) from jsonb_array_elements(t->'marking'->'items') i), '[]'),
      'action', 'Mark', 'to', '/admin/lms/assessments'); end if;

    select count(*), coalesce(jsonb_agg(to_jsonb(o.line)) filter (where o.n <= 5), '[]') into v_n, v_s from (
      select coalesce(s.full_name, 'Student') || ' · ' || coalesce(u.code, x.unit_id, 'unit') line, row_number() over (order by x.created_at) n
      from public.asm_office_use x left join public.enrollment_students s on s.id = x.student_id left join public.cms_course_units u on u.id = x.unit_id
      where x.status <> 'done') o;
    if v_n > 0 then items := items || jsonb_build_object('key', 'officeUse', 'level', 'soon', 'count', v_n, 'title', 'Results waiting for office use',
      'detail', 'Checked before the final result is released.', 'sample', v_s, 'action', 'Open', 'to', '/admin/lms/assessments'); end if;

    -- Intakes running out of scheduled classes within 8 weeks.
    select count(*), coalesce(jsonb_agg(to_jsonb(r.line)) filter (where r.n <= 5), '[]') into v_n, v_s from (
      select g.name || ' · classes end ' || to_char(m.last_day, 'DD Mon YYYY') line, row_number() over (order by m.last_day) n
      from public.cohort_groups g
      join lateral (select max(cs.session_date) last_day from public.class_sessions cs join public.intake_batches b on b.id = cs.batch_id
                    where b.group_id = g.id and b.archived_at is null and cs.status = 'scheduled') m on true
      where g.archived_at is null and not coalesce(g.imported, false) and m.last_day is not null and m.last_day < v_today + 56) r;
    if v_n > 0 then items := items || jsonb_build_object('key', 'runningOut', 'level', 'soon', 'count', v_n, 'title', 'Intakes running out of scheduled classes',
      'detail', 'Classes end within 8 weeks: add the next cycles.', 'sample', v_s, 'action', 'Keep running', 'to', '/admin/lms/cohorts'); end if;

    -- Classes in the next 14 days with no trainer or no room.
    select count(*), coalesce(jsonb_agg(to_jsonb(r.line)) filter (where r.n <= 5), '[]') into v_n, v_s from (
      select to_char(cs.session_date, 'Dy DD Mon') || ' ' || to_char(cs.start_time, 'HH24:MI') || ' · ' || coalesce(u.code, 'class') || ' · no '
               || concat_ws(' and ', case when cs.trainer_id is null then 'trainer' end, case when cs.room_id is null and coalesce(cs.delivery, '') not ilike '%online%' then 'room' end) line,
             row_number() over (order by cs.session_date, cs.start_time) n
      from public.class_sessions cs left join public.cms_course_units u on u.id = cs.unit_id
      where cs.status = 'scheduled' and cs.session_date between v_today and v_today + 14
        and (cs.trainer_id is null or (cs.room_id is null and coalesce(cs.delivery, '') not ilike '%online%'))) r;
    if v_n > 0 then items := items || jsonb_build_object('key', 'noTrainerRoom', 'level', 'soon', 'count', v_n, 'title', 'Classes with no trainer or no room',
      'detail', 'In the next 14 days.', 'sample', v_s, 'action', 'Fix timetable', 'to', '/admin/lms/timetable'); end if;

    -- Students on a break whose return date has passed.
    select count(*), coalesce(jsonb_agg(to_jsonb(r.line)) filter (where r.n <= 5), '[]') into v_n, v_s from (
      select coalesce(s.full_name, 'Student') || ' · due back ' || to_char(sb.approved_end_date, 'DD Mon') line, row_number() over (order by sb.approved_end_date) n
      from public.student_breaks sb join public.intake_enrolments e on e.id = sb.enrolment_id join public.enrollment_students s on s.id = e.student_id
      where sb.approval_status = 'approved' and sb.actual_return_date is null and sb.approved_end_date < v_today
        and e.status in ('deferred', 'suspended', 'active')) r;
    if v_n > 0 then items := items || jsonb_build_object('key', 'breaks', 'level', 'soon', 'count', v_n, 'title', 'Students past their return date',
      'detail', 'Their approved break has ended: record the return, or extend it.', 'sample', v_s, 'action', 'Open', 'to', '/admin/lms/enrolments'); end if;

    -- Empty catch-up batches.
    select count(*), coalesce(jsonb_agg(to_jsonb(b.name)) filter (where b.n <= 5), '[]') into v_n, v_s from (
      select x.name, row_number() over (order by x.created_at) n from public.intake_batches x
      where x.cohort_type = 'catch_up' and x.archived_at is null and coalesce(x.is_active, true)
        and not exists (select 1 from public.batch_students s where s.batch_id = x.id and s.archived_at is null)) b;
    if v_n > 0 then items := items || jsonb_build_object('key', 'emptyCatchUp', 'level', 'soon', 'count', v_n, 'title', 'Catch-up batches with no students',
      'detail', 'Add their units and students, or remove them.', 'sample', v_s, 'action', 'Open', 'to', '/admin/lms/cohorts'); end if;

    -- ---------------------------------------------------------------- info
    v_n := coalesce((t->'certificatesReady'->>'count')::int, 0);
    if v_n > 0 then items := items || jsonb_build_object('key', 'certificates', 'level', 'info', 'count', v_n, 'title', 'Ready for a certificate',
      'detail', 'All units achieved.', 'sample', coalesce((select jsonb_agg(to_jsonb(i->>'title')) from jsonb_array_elements(t->'certificatesReady'->'items') i), '[]'),
      'action', 'Issue', 'to', '/admin/lms/completion'); end if;
  end if;

  return jsonb_build_object(
    'generatedAt', now(), 'admin', v_admin, 'items', items,
    'today', coalesce((select jsonb_agg(jsonb_build_object(
        'start', to_char(cs.start_time, 'HH24:MI'), 'end', to_char(cs.end_time, 'HH24:MI'), 'unit', coalesce(u.code, ''), 'unitName', coalesce(u.name, ''),
        'course', coalesce(c.code, ''), 'load', case when b.cohort_type = 'prerequisite' then 'PreReq' when lower(coalesce(ci.study_load, '')) = 'voe' then 'VoE' else 'CoE' end,
        'trainer', nullif(btrim(concat_ws(' ', sp.first_name, sp.last_name)), ''), 'room', rm.name,
        'students', (select count(*) from public.batch_students s where s.batch_id = cs.batch_id and s.archived_at is null and (s.left_on is null or s.left_on >= v_today)),
        'attendance', exists (select 1 from public.lms_attendance_register r where r.class_date = cs.session_date and r.state = 'final' and (r.unit_batch_id = cs.unit_batch_id or r.batch_id = cs.batch_id)))
        order by cs.start_time, c.code)
      from public.class_sessions cs
      left join public.intake_batches b on b.id = cs.batch_id
      left join public.course_intakes ci on ci.id = cs.intake_id left join public.cms_courses c on c.id = ci.course_id
      left join public.cms_course_units u on u.id = cs.unit_id left join public.classrooms rm on rm.id = cs.room_id
      left join hr.staff_profiles sp on sp.id = cs.trainer_id
      where cs.session_date = v_today and cs.status = 'scheduled' and (v_admin or (v_staff is not null and cs.trainer_id = v_staff))), '[]'),
    'summary', jsonb_build_object(
      'courses', (select count(*) from public.cms_courses c where exists (select 1 from public.cms_course_units x where x.course_id = c.id)),
      'liveCourses', (select count(*) from public.cms_courses c where c.is_active and c.status = 'Published'
                       and exists (select 1 from public.cms_course_units x where x.course_id = c.id))),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code) order by c.code) from public.cms_courses c
                          where exists (select 1 from public.cms_course_units x where x.course_id = c.id)), '[]'));
end $function$;
revoke all on function public.lms_dashboard() from public, anon;
grant execute on function public.lms_dashboard() to authenticated;

commit;
