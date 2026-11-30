-- LMS-RESTRUCTURE PHASE 4 (owner build prompt 7.4): Timetable & attendance on class_sessions.
-- Already in place and kept: registers per class session (lms_attendance_register / _marks), new registers pre-filled Present on screen, trainers see only
-- their own classes (my_class_schedule, lms_session_trainer), "Can't run" reschedules instead of cancelling.
-- (1) enrolment_paused_on(enrolment, date): the enrolment's status history puts it on Suspended or Deferred on that day.
-- (2) class_session_roll: also leaves out a student for the days of a pause (a returner is not on the registers of the classes they missed while paused).
-- (3) trainer_session_attendance: each student carries their place in the cohort (home, add-on, guest), and the register lists the cohort's students
--     who are off it that day (suspended or deferred), so the trainer sees them greyed out instead of wondering where they went.

create function public.enrolment_paused_on(p_enrolment uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
 select coalesce((select h.to_status in ('suspended', 'deferred') from public.intake_enrolment_status_history h
   where h.enrolment_id = p_enrolment and h.effective_on <= p_date order by h.effective_on desc, h.changed_at desc limit 1), false);
$$;
revoke all on function public.enrolment_paused_on(uuid, date) from public, anon;
grant execute on function public.enrolment_paused_on(uuid, date) to authenticated;

create or replace function public.class_session_roll(p_session uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct e.id from public.class_sessions cs
    join public.batch_allocations ba on ba.batch_id = cs.unit_batch_id
     -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a unit batch class's roll is the batch's allocated students; fixed, no configurable value.
     and (ba.allocation_status in ('active', 'completed') or (ba.allocation_status in ('released', 'cancelled') and ba.released_at::date > cs.session_date))
    join public.intake_enrolments e on e.id = ba.enrolment_id and e.status = 'active' and e.enrolled_on <= cs.session_date
   where cs.id = p_session and cs.unit_batch_id is not null and not public.enrolment_paused_on(e.id, cs.session_date)
  union
  select e.id from public.class_sessions cs
    join public.intake_enrolments e on e.intake_id = cs.intake_id and e.status = 'active' and e.enrolled_on <= cs.session_date
   where cs.id = p_session and cs.unit_batch_id is null and not public.enrolment_paused_on(e.id, cs.session_date);
$$;

create or replace function public.trainer_session_attendance(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cs public.class_sessions; v_iu uuid; v_reg public.lms_attendance_register; v_cohort uuid;
begin
  select * into cs from public.class_sessions where id = p_session;
  if cs.id is null then raise exception 'Class not found' using errcode = 'P0002'; end if;
  if not (public.lms_session_trainer(p_session) or coalesce(public.cms_is_staff(), false)) then raise exception 'Only the trainer of this class can mark it' using errcode = '42501'; end if;
  select iu.id into v_iu from public.intake_units iu where iu.intake_id = cs.intake_id and iu.unit_id = cs.unit_id limit 1;
  if cs.unit_batch_id is not null then
    select * into v_reg from public.lms_attendance_register where unit_batch_id = cs.unit_batch_id and class_date = cs.session_date;
    select b.batch_id into v_cohort from public.intake_batch_units b where b.id = cs.unit_batch_id;
  else
    if v_iu is null then raise exception 'This class has no unit, so attendance cannot be marked' using errcode = '22023'; end if;
    select * into v_reg from public.lms_attendance_register where batch_id = cs.batch_id and intake_unit_id = v_iu and class_date = cs.session_date;
  end if;
  return jsonb_build_object('sessionId', cs.id, 'date', cs.session_date, 'start', to_char(cs.start_time, 'HH24:MI'), 'end', to_char(cs.end_time, 'HH24:MI'),
    'state', coalesce(v_reg.state, 'new'), 'canChangeFinal', coalesce(public.cms_is_rto_manager(), false), 'unitBatchId', cs.unit_batch_id,
    'students', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'name', s.full_name,
        'role', (select m.role from public.batch_students m where m.enrolment_id = e.id and m.batch_id = v_cohort and m.archived_at is null
                 order by m.role = 'home' desc limit 1),
        'status', (select m.status from public.lms_attendance_marks m where m.register_id = v_reg.id and m.enrolment_id = e.id)) order by s.full_name)
      from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
      where e.id in (select public.class_session_roll(cs.id))), '[]'::jsonb),
    'offRegister', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'name', s.full_name,
        'reason', public.qualification_label(case when e.status = 'active' then (select h.to_status from public.intake_enrolment_status_history h where h.enrolment_id = e.id and h.effective_on <= cs.session_date
          order by h.effective_on desc, h.changed_at desc limit 1) else e.status end)) order by s.full_name)
      from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
      where cs.unit_batch_id is not null and e.archived_at is null and e.status in ('active', 'suspended', 'deferred')
        and exists (select 1 from public.batch_allocations ba where ba.batch_id = cs.unit_batch_id and ba.enrolment_id = e.id and ba.allocation_status in ('active', 'suspended', 'completed'))
        and (e.status <> 'active' or public.enrolment_paused_on(e.id, cs.session_date))), '[]'::jsonb));
end $$;
