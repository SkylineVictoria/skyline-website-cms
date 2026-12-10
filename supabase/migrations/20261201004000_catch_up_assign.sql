-- CATCH-UP-ASSIGN (owner, 2026-12-01: "allow her to use the catch-up batch for it and assign it there": the imported student's units that the
-- Imported intake cannot run, BSBFIN801 and BSBINS603, go to the intake's Catch-up batch).
-- (1) cohort_catch_up_needed(group): the intake's home students and the units they still need that have no place: an open scheduling problem
--     (no batch / catch-up / prerequisite batch), not competent or recognised, no live placement; with the Catch-up batch's own row for the unit
--     when it already runs it.
-- (2) catch_up_assign(group, enrolment, unit, start, end, week): the unit into the intake's Catch-up batch (its own dates and weekly classes,
--     cohort_group_unit_add, when the batch does not run it yet), the student into it (add-on member and placement), the unit's open scheduling
--     problems resolved, and the catch-up recorded (enrolment_catch_ups: "On catch-up" until the unit is competent). One transaction.

create function public.cohort_catch_up_needed(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open cohorts.' using errcode = '42501'; end if;
 select id into k from public.intake_batches where group_id = p_group and cohort_type = 'catch_up' and archived_at is null;
 return coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'unitId', cu.id, 'code', cu.code, 'name', cu.name,
     'kind', (select x.kind from public.scheduling_exceptions x where x.enrolment_id = e.id and x.unit_id = cu.id and x.status = 'open' order by x.created_at limit 1),
     'catchUpRow', (select u.id from public.intake_batch_units u where u.batch_id = k and u.unit_id = cu.id and u.status <> 'cancelled' limit 1),
     'catchUpStart', (select u.start_date from public.intake_batch_units u where u.batch_id = k and u.unit_id = cu.id and u.status <> 'cancelled' limit 1),
     'catchUpEnd', (select u.end_date from public.intake_batch_units u where u.batch_id = k and u.unit_id = cu.id and u.status <> 'cancelled' limit 1))
     order by s.full_name, coalesce(cu.sort, 9999))
   from public.intake_enrolments e
   join public.intake_batches h on h.id = e.home_cohort_id and h.group_id = p_group
   join public.enrollment_students s on s.id = e.student_id
   join public.cms_course_units cu on cu.course_id = e.course_id and cu.archived_at is null
   where e.archived_at is null and e.status in ('tentative', 'active')
     and exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = e.id and x.unit_id = cu.id and x.status = 'open'
                 and x.kind in ('no_regular_batch', 'no_catchup_batch', 'no_prerequisite_batch'))
     and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
     and not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status = 'active')), '[]'::jsonb);
end $$;
revoke all on function public.cohort_catch_up_needed(uuid) from public, anon;
grant execute on function public.cohort_catch_up_needed(uuid) to authenticated;

create function public.catch_up_assign(p_group uuid, p_enrolment uuid, p_unit text, p_start date default null, p_end date default null, p_week jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; k public.intake_batches; v_row uuid; v_code text; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can assign catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 select code into v_code from public.cms_course_units where id = p_unit and course_id = g.course_id and archived_at is null;
 if v_code is null then raise exception 'That unit is not a unit of this course.' using errcode = '22023'; end if;
 if public.student_unit_satisfied(e.student_id, e.course_id, p_unit) then raise exception '% is already competent or recognised for this student.', v_code using errcode = '22023'; end if;
 select * into k from public.intake_batches where group_id = g.id and cohort_type = 'catch_up' and archived_at is null for update;
 if k.id is null then raise exception 'This intake has no Catch-up batch.' using errcode = 'P0002'; end if;
 select u.id into v_row from public.intake_batch_units u where u.batch_id = k.id and u.unit_id = p_unit and u.status <> 'cancelled' limit 1;
 if v_row is null then
  if p_week is null then raise exception 'Give % its catch-up dates and weekly classes.', v_code using errcode = '22023'; end if;
  v_row := (public.cohort_group_unit_add(g.id, 'catch_up', p_unit, p_start, p_end, p_week)->>'unitBatchId')::uuid;
 end if;
 if (select end_date from public.intake_batch_units where id = v_row) < current_date then raise exception 'The catch-up class for % has already ended.', v_code using errcode = '22023'; end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 if not exists (select 1 from public.batch_students m where m.enrolment_id = e.id and m.batch_id = k.id and m.unit_id = p_unit and m.archived_at is null) then
  insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (e.id, k.id, p_unit, 'add_on', current_date);
 end if;
 if not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.batch_id = v_row and a.allocation_status in ('active', 'suspended')) then
  perform public.batch_move_student(e.id, v_row, 'Catch-up in ' || coalesce(k.name, k.code), false);
 end if;
 update public.scheduling_exceptions set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(),
   resolution_note = left('Placed in the catch-up batch ' || coalesce(k.name, k.code), 2000)
  where enrolment_id = e.id and unit_id = p_unit and status = 'open';
 get diagnostics v_n = row_count;
 insert into public.enrolment_catch_ups(enrolment_id, pause_id, unit_id, plan, batch_id)
  values (e.id, (select p.id from public.enrolment_pauses p where p.enrolment_id = e.id order by p.start_date desc limit 1), p_unit, 'cohort_catch_up', v_row);
 perform public.lms_audit('catch_up_assigned', 'enrolment', e.id::text, null, null, jsonb_build_object('group', g.id, 'batch', k.id, 'unitBatch', v_row, 'unit', p_unit, 'problemsResolved', v_n));
 return jsonb_build_object('unit', v_code, 'unitBatchId', v_row, 'problemsResolved', v_n,
   'start', (select start_date from public.intake_batch_units where id = v_row), 'end', (select end_date from public.intake_batch_units where id = v_row));
end $$;
revoke all on function public.catch_up_assign(uuid, uuid, text, date, date, jsonb) from public, anon;
grant execute on function public.catch_up_assign(uuid, uuid, text, date, date, jsonb) to authenticated;
