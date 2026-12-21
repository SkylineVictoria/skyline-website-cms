-- BATCH-PAST-START (owner 2026-12-21: "currently create new batch is not allowing me to get created in past allow it"):
-- New batch may make an intake's first Regular batch on a past master unit start. regular_batch_create drops its "not in the past" check
-- (the start must still be a master unit start of the side); group_batch_ensure keeps a hand-made first batch's picked start (a batch
-- made with a student's placement still starts today at the earliest; a next Regular batch still runs beside the first from tomorrow); batch_master_starts lists every master unit start of an intake side for the
-- New batch form (the enrolment form keeps offering future starts only).

CREATE OR REPLACE FUNCTION public.regular_batch_create(p_group uuid, p_start date, p_week jsonb, p_prereq_batch uuid DEFAULT NULL::uuid, p_prereq_week jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_pre uuid; g public.cohort_groups; v_first boolean; v_tr uuid; v_room uuid; v_id uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if p_week is null or jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then
  raise exception 'Pick the class times of the new Regular batch.' using errcode = '22023';
 end if;
 if exists (select 1 from jsonb_array_elements(p_week) w where nullif(w->>'trainerId', '') is null or nullif(w->>'roomId', '') is null) then
  raise exception 'Pick a trainer and a room for every class time.' using errcode = '22023';
 end if;
 -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a course with PreReq units: the Regular batch names its PreReq batch; no configurable value.
 if exists (select 1 from public.course_prereq_units(g.course_id)) then
  -- CREATE-BATCH-PREREQ (owner 2026-12-16): the side's PreReq batch when it has one (shown "Follows P1"), else a new one made in this step
  -- REGULAR-PICKS-PREREQ (owner 2026-12-16): the PreReq batch picked (one of its side's), or a new one made with it; nothing picked: the side's first
  -- rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): a new Regular batch picks one PreReq batch of its side or makes one; no configurable value.
  if p_prereq_batch is not null then
   if p_prereq_batch not in (select public.prereq_side_batches(g.course_id, g.calendar)) then
    raise exception 'Pick a PreReq batch of this course and % side.', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '22023';
   end if;
   v_pre := p_prereq_batch;
  elsif p_prereq_week is not null then
   v_pre := public.prereq_batch_make(g.id, p_prereq_week);
  elsif public.prereq_side_batch(g.course_id, g.calendar) is not null then
   v_pre := public.prereq_side_batch(g.course_id, g.calendar);
  else
   -- rule-policy: technical create-batch-prereq 2026-12-16 owner (CREATE-BATCH-PREREQ): a course with PreReq units never has a Regular batch without its side's PreReq batch; no configurable value.
   raise exception 'This course has PreReq units and no % PreReq batch yet: add the class times, trainer and room of its new PreReq batch.', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '22023';
  end if;
 end if;
 v_first := not exists (select 1 from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null);
 -- rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): every Regular batch follows the master calendar: the first starts on a master unit start, the next ones run beside it; no configurable value.
 -- BATCH-PAST-START (owner 2026-12-21: "create new batch is not allowing me to get created in past allow it"): any master unit start, past ones too.
 -- rule-policy: technical batch-past-start 2026-12-21 owner (BATCH-PAST-START): a hand-made first Regular batch may start on a past master unit start; no configurable value.
 if v_first and (p_start is null or not exists (
     select 1 from public.course_coe_units c where lower(g.calendar) = 'coe' and c.course_id = g.course_id and c.start_date = p_start
     union all select 1 from public.course_voe_units v where lower(g.calendar) = 'voe' and v.course_id = g.course_id and v.start_date = p_start)) then
  raise exception 'Pick a start date from the master % calendar (a unit start).', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '22023';
 end if;
 select (w->>'trainerId')::uuid into v_tr from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 select (w->>'roomId')::uuid into v_room from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 perform set_config('lms.manual_batch', 'on', true);
 perform set_config('lms.new_regular_batch', 'on', true);
 perform set_config('lms.new_batch_week_regular', p_week::text, true);
 perform set_config('lms.links_defer', 'on', true);
 v_id := public.group_batch_ensure(g.id, 'regular', v_tr, v_room, p_start);
 perform set_config('lms.links_defer', '', true);
 perform public.course_trainers_refresh(g.course_id);
 perform public.course_locations_refresh(g.course_id);
 update public.intake_batches set made_manually = true, prereq_batch_id = v_pre where id = v_id;
 perform public.batch_set_active(v_id, false); -- REGULAR-WITH-PREREQ: a hand-made batch starts deactivated
 perform set_config('lms.new_batch_week_regular', '', true);
 perform set_config('lms.new_regular_batch', '', true);
 perform set_config('lms.manual_batch', '', true);
 perform public.lms_audit('batch_made_manually', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'start', p_start, 'trainer', v_tr, 'room', v_room));
 return (select jsonb_build_object('batchId', b.id, 'name', b.name, 'start', b.start_date, 'end', b.end_date) from public.intake_batches b where b.id = v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.group_batch_ensure(p_group uuid, p_type text, p_trainer uuid DEFAULT NULL::uuid, p_room uuid DEFAULT NULL::uuid, p_start date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare g public.cohort_groups; v_id uuid; v_main uuid; v_code text; v_label text; r jsonb; v_code2 text; v_intake uuid; v_sug jsonb; v_week jsonb;
 v_preview boolean := coalesce(current_setting('lms.batch_preview', true), '') = 'on';
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 if p_type not in ('regular', 'prerequisite') then raise exception 'Unknown batch type.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select x.id into v_main from public.intake_batches x where x.group_id = g.id and x.cohort_type = p_type and x.archived_at is null
  order by x.start_date nulls last, x.created_at limit 1;
 -- a batch with a free seat is used as it is
 if p_type = 'regular' and v_main is not null then v_id := case when coalesce(current_setting('lms.new_regular_batch', true), '') = 'on' then null else public.batch_with_seat(v_main) end; -- ASSIGN-NEW-OR-EXISTING
 elsif v_main is not null then
  select x.id into v_id from public.intake_batches x where (x.id = v_main or x.parallel_of = v_main) and x.archived_at is null and coalesce(x.is_active, true)
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   order by (x.id = v_main) desc, x.created_at limit 1;
 end if;
 if v_id is not null then return v_id; end if;
 -- a batch of this intake that was deactivated (its last student left) comes back rather than another one
 select x.id into v_id from public.intake_batches x
  where (x.id = v_main or x.parallel_of = v_main) and x.archived_at is null and not coalesce(x.is_active, true)
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  order by (x.id = v_main) desc, x.created_at limit 1;
 if v_id is not null and not (p_type = 'regular' and coalesce(current_setting('lms.new_regular_batch', true), '') = 'on') then
  perform public.batch_set_active(v_id, true);
  perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
  return v_id;
 end if;
 v_label := case when p_type = 'regular' then 'Regular' else 'PreReq' end;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the trainer and room are picked when the batch is made; no configurable value.
 if not v_preview and (p_trainer is null or p_room is null) then
  raise exception 'Pick the trainer and the room for the new % batch of this intake.', v_label using errcode = '22023', hint = 'new_batch_staff';
 end if;
 perform public.batch_pick_check(g.course_id, p_trainer, p_room, g.capacity);
 select code into v_code from public.cms_courses where id = g.course_id;
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
 perform set_config('lms.batch_room_pick', coalesce(p_room::text, 'none'), true);
 perform set_config('lms.batch_trainer_pick', coalesce(p_trainer::text, 'none'), true);
 if p_type = 'regular' and v_main is null then
  -- the intake's first Regular batch: from the chosen master-calendar unit start, the weekly pattern's days and times
  -- BATCH-PAST-START (owner 2026-12-21): a batch made by hand (New batch) starts on the picked master unit start, past ones too; a batch made
  -- with a student's placement still starts today at the earliest.
  -- rule-policy: technical batch-past-start 2026-12-21 owner (BATCH-PAST-START): a hand-made first Regular batch keeps its picked start; no configurable value.
  r := public.cohort_create(g.course_id, g.calendar, case when coalesce(current_setting('lms.new_regular_batch', true), '') = 'on' and p_start is not null then p_start
    else greatest(coalesce(p_start, (now() at time zone public.institution_tz())::date), (now() at time zone public.institution_tz())::date) end, null,
   public.regular_batch_name(g.id), g.capacity, p_trainer, null);
  v_id := (r->>'cohortId')::uuid;
  update public.intake_batches set group_id = g.id, name = public.regular_batch_name(g.id, v_id),
    room_id = p_room, default_trainer_id = p_trainer where id = v_id;
  perform public.lms_audit('batch_made_for_student', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'room', p_room, 'trainer', p_trainer));
  perform public.intake_roll_forward(g.id);
 elsif p_type = 'regular' then
  -- every Regular batch is full: the next one, on the suggested week, with the picked trainer and room on every class
  v_sug := public.parallel_week_suggest(g.id, 'regular');
  select coalesce(jsonb_agg(jsonb_build_object('roomId', p_room, 'trainerId', p_trainer) || jsonb_strip_nulls(w) /* DAY-STAFF */ order by n), '[]'::jsonb) into v_week
   from jsonb_array_elements(coalesce(nullif(current_setting('lms.new_batch_week_regular', true), '')::jsonb, v_sug->'week', '[]'::jsonb)) with ordinality a(w, n);
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  r := public.parallel_batch_add(g.id, 'regular', public.regular_batch_name(g.id), g.capacity, v_week);
  v_id := (r->>'batchId')::uuid;
  update public.intake_batches set room_id = p_room, default_trainer_id = p_trainer where id = v_id;
  perform public.lms_audit('batch_made_for_student', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'room', p_room, 'trainer', p_trainer, 'next', true));
 else
  -- the PreReq batch: its classes come with each student's PreReq run (prereq_run_ensure), booked with this trainer and room
  v_intake := public.course_bridge_intake(g.course_id, g.calendar);
  v_code2 := 'P' || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = 'prerequisite') + 1);
  while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code2)) loop v_code2 := v_code2 || 'b'; end loop;
  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id, room_id, default_trainer_id)
   values (v_intake, v_code2, public.prereq_batch_name(g.id), g.capacity, g.course_id, 'prerequisite', g.calendar, 'planned', auth.uid(), g.id, p_room, p_trainer)
   returning id into v_id;
  perform public.batch_week_take(v_id, false); -- WEEKLY-HOURS-ONLY: the PreReq batch's own week (its classes come with each run)
  perform public.lms_audit('batch_made_for_student', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'room', p_room, 'trainer', p_trainer));
 end if;
 perform set_config('lms.batch_room_pick', '', true); perform set_config('lms.batch_trainer_pick', '', true);
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
 return v_id;
end $function$;

-- rule-policy: technical batch-past-start 2026-12-21 owner (BATCH-PAST-START): every master unit start of the side, newest last; no configurable value.
create or replace function public.batch_master_starts(p_group uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare g public.cohort_groups;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d) from (
   select m.start_date d, string_agg(cu.code, ', ' order by cu.code) units from (
     select c.unit_id, c.start_date from public.course_coe_units c where lower(g.calendar) = 'coe' and c.course_id = g.course_id
     union all select v.unit_id, v.start_date from public.course_voe_units v where lower(g.calendar) = 'voe' and v.course_id = g.course_id) m
    join public.cms_course_units cu on cu.id = m.unit_id
   where m.start_date is not null group by m.start_date) t), '[]'::jsonb);
end $function$;
revoke all on function public.batch_master_starts(uuid) from public, anon;
grant execute on function public.batch_master_starts(uuid) to authenticated;
