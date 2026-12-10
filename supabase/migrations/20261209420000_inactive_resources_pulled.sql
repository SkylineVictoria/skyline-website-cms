-- INACTIVE-PULLED (owner 2026-12-09: "Inactive classes can't be offered just take them out same for trainor if trainor is not active he has to be
-- inactive and pulled out from course"; choices: take the inactive rooms out of their upcoming classes now, and from now on remove automatically):
--   * a room made inactive is taken out of every upcoming class and of what makes future classes (weekly timetables, batch / unit-run / intake
--     rooms, course default rooms, PreReq classes, timetable slots, resource preferences, upcoming assessment events and induction sessions);
--     past classes keep it;
--   * a trainer made inactive (active -> any other status) is taken off all their courses (course_trainers -> removed, not main) and out of
--     every upcoming class and of what makes future classes (timetables, batches, unit runs, intake units, timing templates, preferences,
--     upcoming assessment events). Past classes, marking and assessor lists are not touched.
--   * now: the rooms and trainers already inactive are taken out the same way (trainers with status inactive only; onboarding staff keep the
--     courses picked at onboarding).
-- "Upcoming" = from today in Melbourne. No AVETMISS field changes (rooms / trainers are not NAT data).
-- rule-policy: technical inactive-pulled 2026-12-09 owner (INACTIVE-PULLED): an inactive room or trainer leaves upcoming classes and courses; no configurable value.
set local statement_timeout = '120s';

-- The master-hours check (deferred, on intake_class_times) re-checked a timetable's weekly hours on ANY change, so taking a room or trainer
-- off a class time was refused when that timetable was already short of hours. Hours only change with the day, times or intake: a change of
-- room / trainer alone is not re-checked (inserts, deletes and hour changes are, as before).
create or replace function public.course_master_group_hours() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare v_problem text;
begin
 -- trigger on intake_class_times: NEW / OLD are class time rows of an intake
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if; -- AXCELERATE-NEXT-CYCLE
 if tg_op = 'UPDATE' and (to_jsonb(new) - 'room_id' - 'trainer_id' - 'updated_at' - 'updated_by') = (to_jsonb(old) - 'room_id' - 'trainer_id' - 'updated_at' - 'updated_by') then return null; end if; -- INACTIVE-PULLED
 v_problem := public.course_master_group_problem(case when tg_op = 'DELETE' then old.intake_id else new.intake_id end);
 if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 return null;
end $fn$;

create or replace function public.resource_pull_room(p_room uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  v_out jsonb := '{}'::jsonb; n int; v_prev text;
begin
  if p_room is null then return v_out; end if;
  -- only taking a resource away: the clash check (which reads the class's fallback room / trainer) is skipped for these updates, as for an
  -- admin override (BATCH-DRAWER), and set back afterwards
  v_prev := coalesce(current_setting('lms.admin_override', true), '');
  perform set_config('lms.admin_override', 'on', true);
  -- what makes future classes first, then the classes themselves
  update public.intake_class_times set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_class_times', n);
  update public.prereq_class_times set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('prereq_class_times', n);
  update public.batch_week_times set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_week_times', n);
  update public.course_master_weeks set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_master_weeks', n);
  update public.prereq_classes set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('prereq_classes', n);
  update public.timetable_slots set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('timetable_slots', n);
  update public.course_class_defaults set classroom_id = null where classroom_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_class_defaults', n);
  delete from public.course_default_rooms where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_default_rooms', n);
  -- a preference holds a room or a trainer (batch_resource_prefs_some): one that named only this room goes
  delete from public.batch_resource_prefs where room_id = p_room and trainer_id is null and (to_date is null or to_date >= v_today);
  update public.batch_resource_prefs set room_id = null where room_id = p_room and (to_date is null or to_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_resource_prefs', n);
  update public.intake_batches set room_id = null where room_id = p_room and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batches', n);
  update public.intake_batch_units set classroom_id = null where classroom_id = p_room and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batch_units', n);
  update public.course_intakes set classroom_id = null where classroom_id = p_room and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_intakes', n);
  update public.asm_schedule_events set room_id = null where room_id = p_room and starts_at >= now(); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('asm_schedule_events', n);
  update public.induction_sessions set room_id = null where room_id = p_room and starts_at >= now() and ended_at is null; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('induction_sessions', n);
  update public.class_sessions set room_id = null where room_id = p_room and session_date >= v_today and status <> 'cancelled'; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('class_sessions', n);
  perform set_config('lms.admin_override', v_prev, true);
  return v_out;
end $fn$;
revoke all on function public.resource_pull_room(uuid) from public, anon, authenticated;

create or replace function public.resource_pull_trainer(p_staff uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $fn$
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
  update public.course_trainers set status = 'removed', is_main = false where staff_id = p_staff and (status <> 'removed' or is_main); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_trainers', n);
  perform set_config('lms.admin_override', v_prev, true);
  return v_out;
end $fn$;
revoke all on function public.resource_pull_trainer(uuid) from public, anon, authenticated;

create or replace function public.resource_pull_room_tg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $fn$
begin
  if old.is_active and not new.is_active then perform public.resource_pull_room(new.id); end if;
  return null;
end $fn$;
drop trigger if exists zz_room_inactive_pull on public.classrooms;
create trigger zz_room_inactive_pull after update of is_active on public.classrooms for each row execute function public.resource_pull_room_tg();

create or replace function public.resource_pull_trainer_tg() returns trigger
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
begin
  if old.status = 'active' and new.status <> 'active' then perform public.resource_pull_trainer(new.id); end if;
  return null;
end $fn$;
drop trigger if exists zz_staff_inactive_pull on hr.staff_profiles;
create trigger zz_staff_inactive_pull after update of status on hr.staff_profiles for each row execute function public.resource_pull_trainer_tg();

-- now: the rooms and trainers already inactive
do $now$
declare r record; v jsonb;
begin
  for r in select id, name from public.classrooms where not is_active loop
    v := public.resource_pull_room(r.id);
    raise notice 'INACTIVE-PULLED room %: %', r.name, v;
  end loop;
  for r in select id from hr.staff_profiles where status = 'inactive' loop
    v := public.resource_pull_trainer(r.id);
    raise notice 'INACTIVE-PULLED trainer %: %', r.id, v;
  end loop;
end $now$;
