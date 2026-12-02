-- BATCH-ACTIVE-BY-STUDENTS (owner 2026-12-02: "make a batch active only when some student comes in; till then its status is inactive";
-- chosen: "hide its classes"). A unit batch (PreReq run, Regular unit run, Catch-up unit) is Active while a student is allocated to it
-- (allocation active, suspended or completed) and Inactive otherwise; it turns Active by itself when the first student is assigned and back
-- to Inactive when all leave. Nothing is stored: the status follows the allocations. An Inactive unit batch keeps its classes (room and
-- trainer stay booked for it), but they are hidden from the trainer's views (My classes / timetable, Trainer workspace, attendance) and from
-- LMS › Attendance until a student joins. A class that is not part of a unit batch is shown as before. The manual "On hold" of a batch
-- (BATCH-ON-HOLD) is unchanged.
--   * unit_batch_has_students(unit batch), batch_activity(batches): the status and student counts (batch_activity for the batch pages).
--   * my_class_schedule (trainer side), my_prereq_classes (trainer side), trainer_workspace (classes), trainer_attendance_home: Inactive
--     unit batches' classes are left out.
--   * attendance_board lists Active unit batches only and counts the Inactive ones still running or to come; lms_batches_overview carries active.
begin;

create or replace function public.unit_batch_has_students(p_unit_batch uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_unit_batch is null or exists (select 1 from public.batch_allocations a
    join public.intake_enrolments e on e.id = a.enrolment_id and e.archived_at is null
   where a.batch_id = p_unit_batch and a.allocation_status in ('active', 'suspended', 'completed'));
$$;
revoke all on function public.unit_batch_has_students(uuid) from public, anon;
grant execute on function public.unit_batch_has_students(uuid) to authenticated;

-- Per batch: its students (members and students allocated to its unit batches) and how many of its unit batches are Active.
create or replace function public.batch_activity(p_batches uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(b.id, jsonb_build_object(
      'students', (select count(distinct x.enrolment_id) from (
          select s.enrolment_id from public.batch_students s where s.batch_id = b.id and s.archived_at is null and (s.left_on is null or s.left_on >= public.course_intake_today())
          union select a.enrolment_id from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
            where u.batch_id = b.id and a.allocation_status in ('active', 'suspended')) x),
      'runs', (select count(*) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
      'activeRuns', (select count(*) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'
                      and exists (select 1 from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended', 'completed')))))
    from public.intake_batches b where b.id = any(p_batches)), '{}'::jsonb);
end $$;
revoke all on function public.batch_activity(uuid[]) from public, anon;
grant execute on function public.batch_activity(uuid[]) to authenticated;

create function pg_temp.bas_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception '% anchor found % times: %', p_fn, n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical batch-active-by-students 2026-12-02 owner (BATCH-ACTIVE-BY-STUDENTS): an Inactive unit batch's classes are hidden from trainers; fixed.
 d := pg_get_functiondef('public.my_class_schedule(date,date)'::regprocedure);
 d := pg_temp.bas_patch('my_class_schedule', d, 'else v_staff = any(public.session_trainer_ids(cs.trainer_id, ci.id, cs.unit_id)) end)',
   'else v_staff = any(public.session_trainer_ids(cs.trainer_id, ci.id, cs.unit_id)) and public.unit_batch_has_students(cs.unit_batch_id) end)');
 execute d;

 d := pg_get_functiondef('public.my_prereq_classes(date,date)'::regprocedure);
 d := pg_temp.bas_patch('my_prereq_classes', d, '(v_staff is not null and s.trainer_id = v_staff)',
   '(v_staff is not null and s.trainer_id = v_staff and coalesce(cardinality(s.student_ids), 0) > 0)');
 execute d;

 d := pg_get_functiondef('public.trainer_workspace(uuid)'::regprocedure);
 d := pg_temp.bas_patch('trainer_workspace', d, 'where v_staff is not null and cs.trainer_id = v_staff and cs.status = ''scheduled'' and cs.session_date between v_today and v_today + 14), ''[]''),',
   'where v_staff is not null and cs.trainer_id = v_staff and cs.status = ''scheduled'' and cs.session_date between v_today and v_today + 14 and public.unit_batch_has_students(cs.unit_batch_id)), ''[]''),');
 d := pg_temp.bas_patch('trainer_workspace', d, 'cs.trainer_id = p.id and cs.status = ''scheduled'' and cs.session_date between v_today and v_today + 14))',
   'cs.trainer_id = p.id and cs.status = ''scheduled'' and cs.session_date between v_today and v_today + 14 and public.unit_batch_has_students(cs.unit_batch_id)))');
 execute d;

 d := pg_get_functiondef('public.trainer_attendance_home()'::regprocedure);
 d := pg_temp.bas_patch('trainer_attendance_home', d, 'and v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id))',
   'and v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id)) and public.unit_batch_has_students(s.unit_batch_id)');
 execute d;

 d := pg_get_functiondef('public.attendance_board(text,text)'::regprocedure);
 d := pg_temp.bas_patch('attendance_board', d, 'shown as (select * from stats s where s.to_mark > 0 or (s.end_date >= v_today - 56 and s.start_date <= v_today + 56)),',
   'shown as (select * from stats s where s.students > 0 and (s.to_mark > 0 or (s.end_date >= v_today - 56 and s.start_date <= v_today + 56))),');
 d := pg_temp.bas_patch('attendance_board', d, '''side'', v_side,',
   '''side'', v_side, ''inactive'', (select count(*) from stats where students = 0 and end_date >= v_today),');
 execute d;

 d := pg_get_functiondef('public.lms_batches_overview(text)'::regprocedure);
 d := pg_temp.bas_patch('lms_batches_overview', d, '''cohort'', (select ib.name from public.intake_batches ib where ib.id = b.batch_id))',
   '''cohort'', (select ib.name from public.intake_batches ib where ib.id = b.batch_id), ''active'', public.unit_batch_has_students(b.id))');
 execute d;
end $patch$;

commit;
