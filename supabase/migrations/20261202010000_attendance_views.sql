-- ATTENDANCE-VIEWS (owner 2026-12-02: "fix attendance, make it proper so it aligns with the intake and its sub batches, and the trainer can
-- finish it with ease"; mock-up approved: "Build it"). Reads only; marking stays trainer_session_attendance / _save (one register per unit
-- batch and class day, everyone pre-filled Present on screen, Finish = final).
-- (1) attendance_board(course, side): LMS › Attendance follows the intake: the course's CoE or VoE intake side, its PreReq / Regular /
--     Catch-up batches and their unit batches (recent and coming ones, and any older one still to mark), each with its class days
--     finished / draft / to mark, and the queue at the top (past class days not finished, drafts, today's classes, students below the
--     attendance alert threshold).
-- (2) attendance_unit_batch(unit batch): one unit batch's header (unit, batch, side, trainer, room, students) and its class days with the
--     register state (one class per day: the day's first class opens the register).
-- (3) trainer_attendance_home(): the signed-in trainer's classes today and their earlier class days not finished (last 30 days), each with
--     its students and register state.
-- (4) student_my_attendance(): the signed-in student's attendance: overall counts from final registers, the alert threshold, the next class,
--     and each unit batch they are allocated to (PreReq first, in date order) with every class day and its mark.
begin;

-- The class days of a unit batch: one row per day (its first class), with the register state and whether anyone is on the roll.
create or replace function public.attendance_unit_days(p_unit_batch uuid)
returns table(session_id uuid, class_date date, start_time time, end_time time, room text, state text)
language sql stable security definer set search_path = public as $$
  select distinct on (s.session_date) s.id, s.session_date, s.start_time, s.end_time, r.name, coalesce(g.state, 'new')
    from public.class_sessions s
    left join public.classrooms r on r.id = s.room_id
    left join public.lms_attendance_register g on g.unit_batch_id = s.unit_batch_id and g.class_date = s.session_date
   where s.unit_batch_id = p_unit_batch and s.status <> 'cancelled'
   order by s.session_date, s.start_time, s.id;
$$;
revoke all on function public.attendance_unit_days(uuid) from public, anon, authenticated;

create or replace function public.attendance_unit_students(p_unit_batch uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(distinct a.enrolment_id)::integer from public.batch_allocations a
    join public.intake_enrolments e on e.id = a.enrolment_id and e.status in ('active', 'completed') and e.archived_at is null
   where a.batch_id = p_unit_batch and a.allocation_status in ('active', 'completed', 'suspended');
$$;
revoke all on function public.attendance_unit_students(uuid) from public, anon, authenticated;

create or replace function public.attendance_board(p_course text, p_side text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_cid text := public.course_resolve_id(p_course); v_side text := lower(coalesce(nullif(btrim(p_side), ''), 'coe'));
  v_today date := public.course_intake_today(); v_out jsonb;
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  if v_side not in ('coe', 'voe') then raise exception 'Choose CoE or VoE.' using errcode = '22023'; end if;
  if v_cid is null then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance by intake side, batch and unit batch; recent window 8 weeks back / 8 weeks ahead, fixed.
  with runs as (
    select u.id, b.id batch_id, b.cohort_type, b.name batch_name, cu.code, cu.name unit_name, u.start_date, u.end_date,
           public.attendance_unit_students(u.id) students
      from public.cohort_groups g
      join public.intake_batches b on b.group_id = g.id and b.archived_at is null
      join public.intake_batch_units u on u.batch_id = b.id and u.status <> 'cancelled'
      join public.cms_course_units cu on cu.id = u.unit_id
     where g.course_id = v_cid and g.archived_at is null and lower(g.calendar) = v_side),
  days as (select r.id, d.class_date, d.state from runs r cross join lateral public.attendance_unit_days(r.id) d),
  stats as (
    select r.*, count(d.class_date) classes,
           count(*) filter (where d.state = 'final') finished,
           count(*) filter (where d.state = 'draft') drafts,
           count(*) filter (where d.state <> 'final' and d.class_date <= v_today and r.students > 0) to_mark,
           count(*) filter (where d.state <> 'final' and d.class_date < v_today and r.students > 0) overdue,
           count(*) filter (where d.class_date = v_today) today,
           count(*) filter (where d.class_date = v_today and d.state = 'final') today_done
      from runs r left join days d on d.id = r.id group by r.id, r.batch_id, r.cohort_type, r.batch_name, r.code, r.unit_name, r.start_date, r.end_date, r.students),
  shown as (select * from stats s where s.to_mark > 0 or (s.end_date >= v_today - 56 and s.start_date <= v_today + 56)),
  enrolled as (
    select e.id from public.intake_enrolments e join public.course_intakes i on i.id = e.intake_id
     where i.course_id = v_cid and lower(coalesce(i.study_load, 'coe')) = v_side and e.status = 'active' and e.archived_at is null),
  rates as (
    select m.enrolment_id, count(*) filter (where m.status <> 'excused') counted, count(*) filter (where m.status in ('present', 'late')) attended
      from public.lms_attendance_marks m join public.lms_attendance_register g on g.id = m.register_id and g.state = 'final'
     where m.enrolment_id in (select id from enrolled) group by m.enrolment_id)
  select jsonb_build_object(
    'side', v_side,
    'queue', jsonb_build_object(
      'overdue', (select coalesce(sum(overdue), 0) from stats), 'drafts', (select coalesce(sum(drafts), 0) from stats where to_mark > 0),
      'today', (select coalesce(sum(today), 0) from stats where students > 0), 'todayDone', (select coalesce(sum(today_done), 0) from stats where students > 0),
      'atRisk', (select count(*) from rates where counted >= public.rule_int('lms.attendance_alert_min_marks', 3)
                   and attended * 100.0 / nullif(counted, 0) < public.rule_num('lms.attendance_alert_threshold', 80))),
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', x.batch_id, 'type', x.cohort_type, 'name', x.batch_name, 'runs', x.runs)
        order by case x.cohort_type when 'prerequisite' then 0 when 'regular' then 1 else 2 end, x.batch_name)
      from (select s.batch_id, s.cohort_type, s.batch_name, jsonb_agg(jsonb_build_object('id', s.id, 'unitCode', s.code, 'unitName', s.unit_name,
              'start', s.start_date, 'end', s.end_date, 'students', s.students, 'classes', s.classes, 'finished', s.finished, 'drafts', s.drafts,
              'toMark', s.to_mark, 'state', case when s.to_mark > 0 then 'to_mark' when s.start_date > v_today then 'upcoming'
                when s.end_date < v_today then 'done' else 'running' end) order by s.start_date desc, s.code) runs
            from shown s group by s.batch_id, s.cohort_type, s.batch_name) x), '[]'::jsonb)) into v_out;
  return v_out;
end $$;
revoke all on function public.attendance_board(text, text) from public, anon;
grant execute on function public.attendance_board(text, text) to authenticated;

create or replace function public.attendance_unit_batch(p_unit_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare u public.intake_batch_units; v_today date := public.course_intake_today(); v_students integer;
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  select * into u from public.intake_batch_units where id = p_unit_batch;
  if u.id is null then raise exception 'Unit batch not found.' using errcode = 'P0002'; end if;
  v_students := public.attendance_unit_students(u.id);
  return jsonb_build_object('id', u.id, 'start', u.start_date, 'end', u.end_date, 'students', v_students,
    'unitCode', (select c.code from public.cms_course_units c where c.id = u.unit_id), 'unitName', (select c.name from public.cms_course_units c where c.id = u.unit_id),
    'type', (select b.cohort_type from public.intake_batches b where b.id = u.batch_id), 'batchName', (select b.name from public.intake_batches b where b.id = u.batch_id),
    'side', (select lower(g.calendar) from public.intake_batches b join public.cohort_groups g on g.id = b.group_id where b.id = u.batch_id),
    'trainer', coalesce((select string_agg(distinct btrim(p.first_name || ' ' || p.last_name), ', ') from public.class_sessions s
        join hr.staff_profiles p on p.id = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id))
       where s.unit_batch_id = u.id and s.status <> 'cancelled'),
      (select btrim(p.first_name || ' ' || p.last_name) from hr.staff_profiles p where p.id = u.trainer_id)),
    'days', coalesce((select jsonb_agg(jsonb_build_object('sessionId', d.session_id, 'date', d.class_date, 'start', to_char(d.start_time, 'HH24:MI'),
        'end', to_char(d.end_time, 'HH24:MI'), 'room', d.room, 'state', d.state,
        'when', case when d.class_date > v_today then 'future' when d.class_date = v_today then 'today' else 'past' end) order by d.class_date)
      from public.attendance_unit_days(u.id) d), '[]'::jsonb));
end $$;
revoke all on function public.attendance_unit_batch(uuid) from public, anon;
grant execute on function public.attendance_unit_batch(uuid) to authenticated;

create or replace function public.trainer_attendance_home() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.course_intake_today(); v_me uuid := public.asm_trainer_profile();
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if v_me is null then return jsonb_build_object('today', '[]'::jsonb, 'due', '[]'::jsonb, 'trainer', false); end if;
  -- rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): the trainer's earlier class days not finished, last 30 days; fixed.
  return (with mine as (
    select distinct on (coalesce(s.unit_batch_id::text, s.id::text), s.session_date) s.id, s.session_date, s.start_time, s.end_time, s.unit_batch_id,
           u.code, u.name, r.name room
      from public.class_sessions s
      join public.cms_course_units u on u.id = s.unit_id
      left join public.classrooms r on r.id = s.room_id
     where s.session_date between v_today - 30 and v_today and s.status <> 'cancelled'
       and v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id))
     order by coalesce(s.unit_batch_id::text, s.id::text), s.session_date, s.start_time),
  rows as (
    select m.*, (select count(*) from public.class_session_roll(m.id)) students,
           coalesce((select g.state from public.lms_attendance_register g where g.unit_batch_id = m.unit_batch_id and g.class_date = m.session_date), 'new') state
      from mine m),
  js as (select r.*, jsonb_build_object('sessionId', r.id, 'date', r.session_date, 'start', to_char(r.start_time, 'HH24:MI'), 'end', to_char(r.end_time, 'HH24:MI'),
           'unitCode', r.code, 'unitName', r.name, 'room', r.room, 'students', r.students, 'state', r.state) j from rows r)
  select jsonb_build_object('trainer', true,
    'today', coalesce((select jsonb_agg(j order by start_time, code) from js where session_date = v_today), '[]'::jsonb),
    'due', coalesce((select jsonb_agg(j order by session_date, start_time) from js where session_date < v_today and state <> 'final' and students > 0), '[]'::jsonb)));
end $$;
revoke all on function public.trainer_attendance_home() from public, anon;
grant execute on function public.trainer_attendance_home() to authenticated;

create or replace function public.student_my_attendance() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); v_today date := public.course_intake_today();
begin
  if v_student is null then raise exception 'Student access required.' using errcode = '42501'; end if;
  return (with runs as (
    select distinct on (u.id) u.id, u.start_date, u.end_date, b.cohort_type, cu.code, cu.name, e.id enrolment_id, e.enrolled_on, a.released_at,
           a.allocation_status
      from public.intake_enrolments e
      join public.batch_allocations a on a.enrolment_id = e.id and a.allocation_status in ('active', 'completed', 'suspended', 'released')
      join public.intake_batch_units u on u.id = a.batch_id and u.status <> 'cancelled'
      join public.intake_batches b on b.id = u.batch_id
      join public.cms_course_units cu on cu.id = u.unit_id
     where e.student_id = v_student and e.status in ('active', 'completed', 'suspended', 'deferred') and e.archived_at is null
     order by u.id, a.allocation_status = 'active' desc),
  days as (
    select r.id run_id, d.session_id, d.class_date, d.start_time, d.end_time, d.room,
           (select m.status from public.lms_attendance_register g join public.lms_attendance_marks m on m.register_id = g.id and m.enrolment_id = r.enrolment_id
             where g.unit_batch_id = r.id and g.class_date = d.class_date and g.state = 'final') mark
      from runs r cross join lateral public.attendance_unit_days(r.id) d
     where d.class_date >= r.enrolled_on and (r.allocation_status <> 'released' or r.released_at::date > d.class_date)),
  per as (
    select r.*, count(d.mark) filter (where d.mark <> 'excused') counted, count(d.mark) filter (where d.mark in ('present', 'late')) attended,
           coalesce(jsonb_agg(jsonb_build_object('date', d.class_date, 'start', to_char(d.start_time, 'HH24:MI'), 'end', to_char(d.end_time, 'HH24:MI'),
             'room', d.room, 'mark', d.mark, 'when', case when d.class_date > v_today then 'future' when d.class_date = v_today then 'today' else 'past' end)
             order by d.class_date) filter (where d.class_date is not null), '[]'::jsonb) classes
      from runs r left join days d on d.run_id = r.id
     group by r.id, r.start_date, r.end_date, r.cohort_type, r.code, r.name, r.enrolment_id, r.enrolled_on, r.released_at, r.allocation_status)
  select jsonb_build_object(
    'threshold', public.rule_num('lms.attendance_alert_threshold', 80),
    'counts', (select jsonb_build_object('classes', count(mark), 'present', count(*) filter (where mark = 'present'), 'late', count(*) filter (where mark = 'late'),
        'absent', count(*) filter (where mark = 'absent'), 'excused', count(*) filter (where mark = 'excused')) from days),
    'next', (select jsonb_build_object('date', d.class_date, 'start', to_char(d.start_time, 'HH24:MI'), 'end', to_char(d.end_time, 'HH24:MI'), 'room', d.room,
        'unitCode', r.code, 'unitName', r.name) from days d join runs r on r.id = d.run_id where d.class_date >= v_today order by d.class_date, d.start_time limit 1),
    'units', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'type', p.cohort_type, 'unitCode', p.code, 'unitName', p.name, 'start', p.start_date, 'end', p.end_date,
        'counted', p.counted, 'attended', p.attended, 'classes', p.classes,
        'state', case when p.start_date > v_today then 'upcoming' when p.end_date < v_today then 'done' else 'now' end)
        order by p.cohort_type <> 'prerequisite', p.start_date, p.code) from per p
      where p.allocation_status <> 'released' or jsonb_array_length(p.classes) > 0), '[]'::jsonb)));
end $$;
revoke all on function public.student_my_attendance() from public, anon;
grant execute on function public.student_my_attendance() to authenticated;

commit;
