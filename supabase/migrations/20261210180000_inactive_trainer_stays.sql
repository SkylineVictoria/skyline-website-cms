-- INACTIVE-TRAINER-STAYS (owner 2026-12-10: "Dhaval Modi went inactive and it deactivated the batch, which is wrong: let him stay in the
-- trainers as deactivated, and the batch must stay active; it has a student in it"). A staff member set inactive is still taken off every
-- class and batch from today (INACTIVE-RESOURCES-PULLED, unchanged: past classes keep their trainer), but stays on the course's trainer
-- list, marked by their staff status; only the main-trainer star moves off them. Pickers and the slot check offer active staff only.
-- rule-policy: technical inactive-trainer-stays 2026-12-10 owner (INACTIVE-TRAINER-STAYS): course_trainers row kept for an inactive trainer; no configurable value.
create or replace function public.resource_pull_trainer(p_staff uuid)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  v_out jsonb := '{}'::jsonb; n int; v_prev text;
begin
  if p_staff is null then return v_out; end if;
  -- only taking a resource away: the clash check (which reads the class's fallback room / trainer) is skipped for these updates, as for an
  -- admin override (BATCH-DRAWER), and set back afterwards
  v_prev := coalesce(current_setting('lms.admin_override', true), '');
  perform set_config('lms.admin_override', 'on', true);
  update public.intake_class_times set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_class_times', n);
  update public.batch_week_times set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_week_times', n);
  update public.course_master_weeks set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_master_weeks', n);
  update public.prereq_classes set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('prereq_classes', n);
  update public.course_timing_templates set trainer_staff_id = null where trainer_staff_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_timing_templates', n);
  delete from public.batch_resource_prefs where trainer_id = p_staff and room_id is null and (to_date is null or to_date >= v_today);
  update public.batch_resource_prefs set trainer_id = null where trainer_id = p_staff and (to_date is null or to_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_resource_prefs', n);
  update public.intake_batches set default_trainer_id = null where default_trainer_id = p_staff and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batches', n);
  update public.intake_batch_units set trainer_id = null where trainer_id = p_staff and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batch_units', n);
  update public.intake_units set trainer_id = null where trainer_id = p_staff and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_units', n);
  update public.asm_schedule_events set trainer_staff_id = null where trainer_staff_id = p_staff and starts_at >= now(); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('asm_schedule_events', n);
  update public.class_sessions set trainer_id = null where trainer_id = p_staff and session_date >= v_today and status <> 'cancelled'; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('class_sessions', n);
  -- INACTIVE-TRAINER-STAYS: the course link stays (shown as inactive); only the main star moves off
  update public.course_trainers set is_main = false where staff_id = p_staff and is_main; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_trainers_main', n);
  perform set_config('lms.admin_override', v_prev, true);
  return v_out;
end $function$;
