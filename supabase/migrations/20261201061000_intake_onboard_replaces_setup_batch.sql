-- INTAKE-ONBOARD-SETUP-BATCH (owner, 2026-12-01: "cohort can only come when its setup is finished and its intake with sub batches is
-- created"). intake_onboard was refused on CPC30326 and BSB80120: the setup wizard's own booking batch ("Batch 1", no course, no intake
-- group, nobody in it) holds the booked week's rooms, so the intake's Regular batch clashed with it on every class day.
-- Now, before an intake is created for a calendar, the empty batches outside any intake on that calendar's booked week are removed
-- (cohort_delete: only a batch nobody is in, with no placements and no attendance; its never-used classes go with it). A batch with
-- students is kept and the intake is not created (the clash message says so). The empty default "Batch 1" (no classes) that
-- cohort_create's new course intake gets is removed too: an intake holds only its Regular, Prerequisite and Catch-up batches.

create or replace function public.intake_onboard(p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_code text; cal text; v_start date; v_week uuid; r jsonb; v_out jsonb := '[]'::jsonb; v_skip jsonb := '[]'::jsonb; b uuid; v_removed integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create intakes.' using errcode = '42501'; end if;
 select code into v_code from public.cms_courses where id = p_course;
 if v_code is null then raise exception 'Course not found.' using errcode = '22023'; end if;
 foreach cal in array array['coe', 'voe'] loop
  if exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = cal and g.archived_at is null) then
   v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'has an intake'); continue;
  end if;
  v_start := public.master_first_start(p_course, cal);
  if v_start is null then v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'no master calendar'); continue; end if;
  v_week := public.cohort_week_intake(p_course, cal);
  if v_week is null or not exists (select 1 from public.intake_class_times t where t.intake_id = v_week) then
   v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'no weekly class times'); continue;
  end if;
  -- The setup's booking batches (outside any intake) on this week make way for the intake's Regular batch when nobody is in them.
  v_removed := 0;
  for b in select x.id from public.intake_batches x where x.intake_id = v_week and x.group_id is null and x.archived_at is null
    and not exists (select 1 from public.batch_students s where s.batch_id = x.id and s.archived_at is null)
    and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = x.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended'))
    and not exists (select 1 from public.lms_attendance_register a where a.batch_id = x.id) loop
   perform set_config('lms.master_sync', 'on', true);
   perform public.cohort_delete(b); v_removed := v_removed + 1;
  end loop;
  r := public.cohort_group_create(p_course, cal, v_start, v_code || ' ' || upper(cal) || ' intake', null, null);
  -- The empty default batch ("Batch 1", no classes) made with the intake's own course intake is not one of its batches: removed.
  for b in select x.id from public.intake_batches x where x.intake_id = (select y.intake_id from public.intake_batches y where y.id = (r->>'regularId')::uuid)
    and x.group_id is null and x.archived_at is null
    and not exists (select 1 from public.class_sessions s where s.batch_id = x.id)
    and not exists (select 1 from public.batch_students s where s.batch_id = x.id and s.archived_at is null)
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended')) loop
   perform public.cohort_delete(b);
  end loop;
  v_out := v_out || jsonb_build_array(r || jsonb_build_object('calendar', cal, 'setupBatchesRemoved', v_removed));
 end loop;
 return jsonb_build_object('created', v_out, 'skipped', v_skip);
end $$;
revoke all on function public.intake_onboard(text) from public, anon;
grant execute on function public.intake_onboard(text) to authenticated;
