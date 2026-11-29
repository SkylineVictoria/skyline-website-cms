-- CONTINUOUS-ENROLMENT 6 F2 (owner 2026-11-29: "yes"). LMS › Attendance and LMS › Results pick a course and a unit batch instead of an intake.
--   * lms_unit_batch_classes(batch): the batch's classes (date, times, status, room) with their register state (CMS staff).
--   * trainer_session_attendance_save: CMS staff may mark a class from LMS › Attendance, as they could with lms_attendance before (the
--     trainer and RTO Managers as before; a final register still needs an RTO Manager to change).
--   * avetmiss_unit_results_batch(batch): the AVETMISS unit results (lms_unit_students) of the students allocated to the batch, for its unit
--     and course, in the shape of avetmiss_unit_results (Admins and RTO Managers); saving stays avetmiss_unit_results_save.
--   * rto_intake_json carries studyLoad and ongoing (Create timetable picks VoE / CoE, the course's ongoing intake of that load).
begin;

create or replace function public.lms_unit_batch_classes(p_unit_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'date', s.session_date, 'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
      -- rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): LMS screens by unit batch; fixed, no configurable value.
      'status', s.status, 'room', (select r.name from public.classrooms r where r.id = s.room_id),
      'register', (select g.state from public.lms_attendance_register g where g.unit_batch_id = s.unit_batch_id and g.class_date = s.session_date))
      order by s.session_date, s.start_time)
    from public.class_sessions s where s.unit_batch_id = p_unit_batch), '[]'::jsonb);
end $$;
revoke all on function public.lms_unit_batch_classes(uuid) from public, anon;
grant execute on function public.lms_unit_batch_classes(uuid) to authenticated;

create or replace function public.avetmiss_unit_results_batch(p_unit_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b public.intake_batch_units;
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then
      -- rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): LMS screens by unit batch; fixed, no configurable value.
    raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  select * into b from public.intake_batch_units where id = p_unit_batch;
  if b.id is null then raise exception 'Batch not found' using errcode = 'P0002'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('intakeId', l.intake_id, 'unitId', l.unit_id, 'studentId', l.student_id, 'name', s.full_name, 'email', s.email,
      'studentNumber', s.student_number, 'assignedStart', l.assigned_start_date, 'assignedEnd', l.assigned_end_date,
      'actualStart', l.actual_start_date, 'actualEnd', l.actual_end_date, 'outcome', l.outcome_code,
      'deliveryMode', l.predominant_delivery_mode, 'deliveryIdentifier', l.delivery_mode_identifier, 'locationId', l.location_id,
      'locationIsAuto', coalesce(l.location_is_auto, false),
      'evidenceNote', l.outcome_evidence_note, 'evidencePath', l.outcome_evidence_path, 'recordedAt', l.outcome_recorded_at,
      -- rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): LMS screens by unit batch; fixed, no configurable value.
      'recordedBy', (select u.name from public.cms_users u where u.auth_user_id = l.outcome_recorded_by limit 1))
      order by lower(s.full_name))
    from public.lms_unit_students l join public.enrollment_students s on s.id = l.student_id
    -- rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): results of the students allocated to the unit batch; fixed, no configurable value.
    where l.unit_id = b.unit_id and (b.course_id is null or l.course_id = b.course_id)
      and exists (select 1 from public.batch_allocations ba join public.intake_enrolments e on e.id = ba.enrolment_id
      -- rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): LMS screens by unit batch; fixed, no configurable value.
                   where ba.batch_id = b.id and e.student_id = l.student_id and ba.allocation_status not in ('cancelled'))), '[]'::jsonb);
end $$;
revoke all on function public.avetmiss_unit_results_batch(uuid) from public, anon;
grant execute on function public.avetmiss_unit_results_batch(uuid) to authenticated;

-- Anchored patches (each anchor must be found exactly as often as stated, or nothing is applied).
do $$
declare r record; d text; cur text := '';
begin
  for r in select * from (values
    -- rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): CMS staff mark attendance from LMS › Attendance as before; fixed, no configurable value.
    (0, 'public.rto_intake_json(course_intakes)', '  ''capacity'', i.capacity, ''status'', i.status,', '  ''capacity'', i.capacity, ''status'', i.status, ''studyLoad'', i.study_load, ''ongoing'', coalesce(i.ongoing, false),', 1),
    (1, 'public.trainer_session_attendance_save(uuid,jsonb,text)', 'if not (public.lms_session_trainer(p_session) or coalesce(public.cms_is_rto_manager(), false)) then raise exception ''Only the trainer of this class can mark it'' using errcode = ''42501''; end if;', 'if not (public.lms_session_trainer(p_session) or coalesce(public.cms_is_rto_manager(), false) or coalesce(public.cms_is_staff(), false)) then raise exception ''Only the trainer of this class can mark it'' using errcode = ''42501''; end if;', 1)) v(ord, fn, a, b, n) order by fn, ord loop
    if r.fn <> cur then
      if cur <> '' then execute d; end if;
      cur := r.fn; d := pg_get_functiondef(r.fn::regprocedure);
    end if;
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception '%: anchor % not found % time(s)', r.fn, left(r.a, 60), r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $$;

commit;
