-- LMS-RESTRUCTURE PHASE 3 (owner build prompt section 7.3): the Enrolments workspace and the six-workspace menu with live counts and a trainer view.
-- Read-only functions; the enrolment actions keep using the existing Qualification functions (qualification_get / _set_status / _undo).
-- (1) lms_me(): who is signed in (Admin, RTO Manager, trainer, staff profile).
-- (2) lms_menu_counts(): the badges: alerts (open scheduling exceptions, overdue open enrolment tasks, cohort units starting in the next 14 days with no
--     trainer), pending enrolments (tentative), classes today, attempts to mark. A trainer who is not an Admin or RTO Manager sees their own classes and
--     attempts only.
-- (3) enrolments_workspace(): every enrolment with student, course, home cohort, agent, USI and problem counts (filters run in the browser).
-- (4) enrolment_workspace_extra(enrolment): units with their batch and cohort, cohort memberships, open scheduling exceptions.

create function public.lms_me() returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('admin', coalesce(public.cms_is_admin(), false), 'rtoManager', coalesce(public.cms_is_rto_manager(), false), 'staff', coalesce(public.cms_is_staff(), false),
  'staffProfileId', public.asm_trainer_profile(),
  'trainer', coalesce((select public.asm_has_trainer_role(public.asm_trainer_profile())), false));
$$;
revoke all on function public.lms_me() from public, anon;
grant execute on function public.lms_me() to authenticated;

create function public.lms_menu_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_manager boolean := public.batch_admin(); v_profile uuid := public.asm_trainer_profile(); v_today date := public.course_intake_today();
begin
 if not coalesce(public.cms_is_staff(), false) and v_profile is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'alerts', case when v_manager then
     (select count(*) from public.scheduling_exceptions where status = 'open')
   + (select count(*) from public.qualification_tasks where status = 'open' and due_on < v_today)
   + (select count(*) from public.intake_batch_units b where b.batch_id is not null and b.trainer_id is null and b.status in ('planned', 'open') and b.start_date between v_today and v_today + 14)
   else 0 end,
  'pendingEnrolments', case when v_manager then (select count(*) from public.intake_enrolments where status = 'tentative' and archived_at is null) else 0 end,
  'classesToday', (select count(*) from public.class_sessions s where s.session_date = v_today and s.status <> 'cancelled' and (v_manager or s.trainer_id = v_profile)),
  'toMark', (select count(*) from public.asm_attempts a where a.submitted_at is not null and a.finalised_at is null and a.voided_at is null
     and (a.returned_at is null or a.returned_at < a.submitted_at) and (v_manager or public.asm_trainer_on_attempt(a.id))));
end $$;
revoke all on function public.lms_menu_counts() from public, anon;
grant execute on function public.lms_menu_counts() to authenticated;

create function public.enrolments_workspace() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', e.id, 'status', e.status, 'label', public.qualification_label(e.status), 'type', e.enrolment_type,
   'studentId', s.id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'email', s.email, 'usi', nullif(btrim(s.details->>'usi_number'), ''),
   'courseId', e.course_id, 'courseCode', c.code, 'courseName', c.name,
   'homeCohortId', e.home_cohort_id, 'homeCohort', (select coalesce(h.name, h.code) from public.intake_batches h where h.id = e.home_cohort_id),
   'startDate', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'expectedEnd', coalesce(e.expected_end_date, e.course_end_date),
   'agentId', a.assigned_agent_id, 'agentName', (select g.full_name from public.agents g where g.id = a.assigned_agent_id),
   'applicationId', e.application_id, 'applicationReference', a.reference,
   'openTasks', (select count(*) from public.qualification_tasks t where t.enrolment_id = e.id and t.status = 'open'),
   'problems', (select count(*) from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'),
   'unitsDone', (select count(*) from public.student_units su where su.enrolment_id = e.id and su.internal_status in ('completed', 'recognised')),
   'unitsTotal', (select count(*) from public.cms_course_units u where u.course_id = e.course_id and u.archived_at is null))
   order by s.full_name, e.id)
  from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id left join public.cms_courses c on c.id = e.course_id
  left join public.enrollment_applications a on a.id = e.application_id
  where e.archived_at is null), '[]'::jsonb);
end $$;
revoke all on function public.enrolments_workspace() from public, anon;
grant execute on function public.enrolments_workspace() to authenticated;

create function public.enrolment_workspace_extra(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object(
  'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code, 'name', u.name, 'status', coalesce(su.internal_status, 'not_scheduled'),
     'outcome', su.outcome_code, 'attempts', coalesce(su.attempts_used, 0), 'batchId', bb.id, 'batchStart', bb.start_date, 'batchEnd', bb.end_date, 'batchType', bb.batch_type,
     'cohort', bb.cohort) order by coalesce(u.sort, 9999), u.code)
   from public.cms_course_units u
   left join public.student_units su on su.enrolment_id = e.id and su.unit_id = u.id
   left join lateral (select b.id, b.start_date, b.end_date, b.batch_type, (select coalesce(h.name, h.code) from public.intake_batches h where h.id = b.batch_id) as cohort
     from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
     where a.enrolment_id = e.id and a.unit_id = u.id and a.allocation_status in ('active', 'suspended', 'completed') order by a.allocated_at desc limit 1) bb on true
   where u.course_id = e.course_id and u.archived_at is null), '[]'::jsonb),
  'cohorts', coalesce((select jsonb_agg(jsonb_build_object('cohortId', m.batch_id, 'name', coalesce(h.name, h.code), 'role', m.role, 'unit', (select code from public.cms_course_units where id = m.unit_id),
     'joined', m.joined_on, 'left', m.left_on, 'current', m.archived_at is null) order by m.archived_at is null desc, m.joined_on desc)
   from public.batch_students m join public.intake_batches h on h.id = m.batch_id where m.enrolment_id = e.id), '[]'::jsonb),
  'homeCohortId', e.home_cohort_id,
  'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'unit', x.detail->>'unit', 'createdAt', x.created_at) order by x.created_at)
   from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'), '[]'::jsonb));
end $$;
revoke all on function public.enrolment_workspace_extra(uuid) from public, anon;
grant execute on function public.enrolment_workspace_extra(uuid) to authenticated;
