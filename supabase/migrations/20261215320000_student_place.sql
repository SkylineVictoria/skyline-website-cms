-- STUDENT-PLACE (owner 2026-12-15): one placement model. Three functions are the only way a screen offers a start, places / moves a
-- student and reads their dates:
--   student_start_options(course, side)  the dates to offer: a PreReq run that ends the day before a Regular unit start (a course without
--                                        PreReq units, or a student whose PreReq is done: the Regular unit starts). No gaps, never mid-unit.
--   student_place(enrolment, start, regular batch, room, trainer, reason)  one transaction, all or nothing: the PreReq run in the Regular
--                                        course and side's PreReq batch (its run before that unit start) + every Regular unit from the next unit start. The same
--                                        call moves a student (other batch, other start): the old places are released in the same step.
--   student_timeline(enrolment)          first / last class and every unit; the Qualification's course start / end follow it.
-- The database hard rules stay as they are (chain guard, live Qualification only, course trainers only, no resources held by empty
-- batches); the placement internals (placement_save*, cohort_add_member, prereq_run_ensure) are helpers of student_place from here on.
-- AVETMISS: no NAT source column added; unit activity dates keep coming from the unit batch the student is placed in (AVM-ACT-05).

-- the Regular unit(s) starting on a day (the batch's own units, else the master calendar)
create or replace function public.student_start_units(p_course text, p_side text, p_regular uuid, p_day date)
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
 select string_agg(distinct cu.code, ', ' order by cu.code) from (
   select u.unit_id from public.intake_batch_units u where u.batch_id = p_regular and u.status in ('planned', 'open') and u.start_date = p_day
   union select m.unit_id from public.course_coe_units m where lower(p_side) = 'coe' and m.course_id = p_course and m.start_date = p_day
   union select m.unit_id from public.course_voe_units m where lower(p_side) = 'voe' and m.course_id = p_course and m.start_date = p_day) x
  join public.cms_course_units cu on cu.id = x.unit_id;
$function$;
revoke all on function public.student_start_units(text, text, uuid, date) from public, anon, authenticated;

-- the dates of one side (p_prereq: with the PreReq run first)
create or replace function public.student_start_options_core(p_course text, p_side text, p_regular uuid, p_prereq boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare v_out jsonb := '[]'::jsonb; r record; v_today date := (now() at time zone public.institution_tz())::date; v_units text;
begin
 if p_prereq and exists (select 1 from public.prereq_master_runs(public.prereq_side_batch(p_course, p_side))) then
  -- PREREQ-MASTER-RUNS: the runs of the course and side's PreReq batch, one before each master unit start (parallel runs share their dates)
  for r in select distinct on (x.start_date, x.before) x.start_date d, x.end_date e, x.before target, (select string_agg(j->>'code', ', ' order by j->>'start') from jsonb_array_elements(x.units) j) units
             from public.prereq_master_runs(public.prereq_side_batch(p_course, p_side)) x where x.start_date >= v_today and x.before is not null order by x.start_date, x.before, x.cycle loop
   continue when r.e >= r.target;
   v_units := public.student_start_units(p_course, p_side, p_regular, r.target);
   v_out := v_out || jsonb_build_object('side', p_side, 'date', r.d, 'prereq', true, 'prereqEnd', r.e, 'prereqUnits', r.units, 'classesFrom', r.target, 'unit', v_units,
     'label', 'PreReq ' || to_char(r.d, 'FMDD Mon YYYY') || ' → classes from ' || to_char(r.target, 'FMDD Mon YYYY') || coalesce(' (' || v_units || ')', ''));
  end loop;
 elsif p_prereq then
  -- no Regular batch yet (it is made with the first student, its runs with it): the master calendar's runs
  for r in select * from public.prereq_plan_runs(p_course, p_side, p_regular, 24) loop
   -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): a PreReq run ends the day before a Regular unit start; no configurable value.
   continue when r.e is null or r.e >= r.target;
   v_units := public.student_start_units(p_course, p_side, p_regular, r.target);
   v_out := v_out || jsonb_build_object('side', p_side, 'date', r.d, 'prereq', true, 'prereqEnd', r.e, 'prereqUnits', r.units, 'classesFrom', r.target, 'unit', v_units,
     'label', 'PreReq ' || to_char(r.d, 'FMDD Mon YYYY') || ' → classes from ' || to_char(r.target, 'FMDD Mon YYYY') || coalesce(' (' || v_units || ')', ''));
  end loop;
 else
  for r in select t.target from public.prereq_targets(p_regular, p_course, p_side, v_today - 1, 24) t loop
   v_units := public.student_start_units(p_course, p_side, p_regular, r.target);
   v_out := v_out || jsonb_build_object('side', p_side, 'date', r.target, 'prereq', false, 'classesFrom', r.target, 'unit', v_units,
     'label', 'Classes from ' || to_char(r.target, 'FMDD Mon YYYY') || coalesce(' (' || v_units || ')', ''));
  end loop;
 end if;
 return v_out;
end $function$;
revoke all on function public.student_start_options_core(text, text, uuid, boolean) from public, anon, authenticated;

-- 1. the dates to offer. p_side null = both sides. For a student already enrolled (p_enrolment) the dates follow what they still need
-- (PreReq done = Regular unit starts) and their Regular batch; staff may name the Regular batch.
create or replace function public.student_start_options(p_course text, p_side text default null, p_enrolment uuid default null, p_regular_batch uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare v_course text := public.course_resolve_id(p_course); v_out jsonb := '[]'::jsonb; s text; v_reg uuid; v_pre boolean; e public.intake_enrolments;
  v_staff boolean := coalesce(public.cms_is_staff(), false);
begin
 if p_enrolment is not null then
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  if not (v_staff or e.student_id = public.portal_student_id()) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  v_course := e.course_id;
  p_side := coalesce(nullif(lower(coalesce(p_side, '')), ''), lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')));
 end if;
 if v_course is null then return '[]'::jsonb; end if;
 v_pre := exists (select 1 from public.course_prereq_units(v_course) pu
                   where e.id is null or not public.student_unit_satisfied(e.student_id, v_course, pu.unit_id));
 foreach s in array case when lower(coalesce(p_side, '')) in ('coe', 'voe') then array[lower(p_side)] else array['coe', 'voe'] end loop
  -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): applicants are offered open, set-up sides only; staff also see a side closed to new students; no configurable value.
  continue when not v_staff and not (public.course_side_setup_complete(v_course, s) and public.course_enrolment_open(v_course, s));
  v_reg := coalesce(
    (select x.id from public.intake_batches x where v_staff and x.id = p_regular_batch and x.archived_at is null and x.cohort_type = 'regular'),
    (select x.id from public.intake_batches x where x.id = e.home_cohort_id and x.archived_at is null and x.cohort_type = 'regular'),
    (select b.id from public.cohort_groups g join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
      where g.course_id = v_course and g.archived_at is null and lower(g.calendar) = s order by b.start_date limit 1));
  v_out := v_out || public.student_start_options_core(v_course, s, v_reg, v_pre);
 end loop;
 return v_out;
end $function$;
revoke all on function public.student_start_options(text, text, uuid, uuid) from public;
grant execute on function public.student_start_options(text, text, uuid, uuid) to anon, authenticated;

-- 4. the timeline: first / last class and every unit
create or replace function public.student_timeline(p_enrolment uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare e public.intake_enrolments; v_items jsonb; v_first date; v_last date; v_pre date; v_reg date; v_open integer; v_home uuid;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if not (coalesce(public.cms_is_staff(), false) or e.student_id = public.portal_student_id() or coalesce(current_setting('lms.timeline_system', true), '') = 'on') then
  raise exception 'Not allowed.' using errcode = '42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('kind', case when b.cohort_type = 'prerequisite' then 'prereq' when b.cohort_type = 'catch_up' then 'catch_up' else 'regular' end,
     'unitId', x.unit_id, 'code', cu.code, 'name', cu.name, 'start', x.start_date, 'end', x.end_date, 'batch', coalesce(b.name, b.code), 'batchId', b.id,
     'status', a.allocation_status, 'done', public.student_unit_satisfied(e.student_id, e.course_id, x.unit_id)) order by x.start_date, cu.code), '[]'::jsonb),
   min(x.start_date), max(x.end_date),
   min(x.start_date) filter (where b.cohort_type = 'prerequisite'), min(x.start_date) filter (where b.cohort_type = 'regular')
   into v_items, v_first, v_last, v_pre, v_reg
   from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
   join public.cms_course_units cu on cu.id = x.unit_id
  where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed');
 -- the units of the course not placed yet (waiting for a later cycle)
 select count(*) into v_open from public.cms_course_units cu
  where cu.course_id = e.course_id and cu.archived_at is null and coalesce(cu.is_active, true)
    and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
    and not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended', 'completed'));
 select b.id into v_home from public.intake_batches b where b.id = e.home_cohort_id;
 return jsonb_build_object('enrolmentId', e.id, 'courseId', e.course_id, 'first', v_first, 'last', v_last, 'prereqStart', v_pre, 'regularStart', v_reg,
   'regularBatchId', v_home, 'regularBatch', (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_home),
   'prereqBatch', (select coalesce(p.name, p.code) from public.intake_batches b join public.intake_batches p on p.id = b.prereq_batch_id where b.id = v_home),
   'unitsNotPlaced', v_open, 'waitingPrereq', false, 'nextRegularStart', null, 'items', v_items, 'units', v_items);
end $function$;
revoke all on function public.student_timeline(uuid) from public, anon;
grant execute on function public.student_timeline(uuid) to authenticated;

-- the Qualification's course start / end follow the timeline (the application, letters, CoE, payment plan and assessments read them)
create or replace function public.student_timeline_sync(p_enrolment uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare t jsonb; v_first date; v_last date; v_was text := coalesce(current_setting('lms.timeline_system', true), ''); v_plan text := coalesce(current_setting('rto.carry_over_planning', true), '');
begin
 perform set_config('lms.timeline_system', 'on', true);
 t := public.student_timeline(p_enrolment);
 perform set_config('lms.timeline_system', v_was, true);
 v_first := (t->>'first')::date; v_last := (t->>'last')::date;
 if v_first is null then return t; end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): course start = the first class; course end = the last class once every unit is placed; no configurable value.
 update public.intake_enrolments e set
   course_start_date = v_first, planned_start_date = v_first,
   course_end_date = case when (t->>'unitsNotPlaced')::int = 0 then v_last else greatest(coalesce(e.course_end_date, v_last), v_last) end,
   expected_end_date = case when (t->>'unitsNotPlaced')::int = 0 then v_last else greatest(coalesce(e.expected_end_date, v_last), v_last) end
  where e.id = p_enrolment and (e.course_start_date is distinct from v_first or e.planned_start_date is distinct from v_first
    or ((t->>'unitsNotPlaced')::int = 0 and (e.course_end_date is distinct from v_last or e.expected_end_date is distinct from v_last))
    or e.course_end_date is null or e.course_end_date < v_last);
 perform set_config('rto.carry_over_planning', v_plan, true);
 return t;
end $function$;
revoke all on function public.student_timeline_sync(uuid) from public, anon, authenticated;

-- a PreReq run pinned by the planner belongs to the Regular batch's own PreReq batch
do $o$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_on_demand(uuid,uuid,uuid)'::regprocedure);
 n := replace(d, $a$ if nullif(current_setting('lms.join_prereq_run', true), '') is not null then return current_setting('lms.join_prereq_run', true)::jsonb; end if; -- PLACEMENT-DIALOG$a$,
   $a$ if nullif(current_setting('lms.join_prereq_run', true), '') is not null then -- PLACEMENT-DIALOG
  v_run := current_setting('lms.join_prereq_run', true)::jsonb;
  -- STUDENT-PLACE: the run is in this Regular batch's own PreReq batch (its run with the same unit start)
  -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): one PreReq batch per Regular batch; no configurable value.
  if nullif(v_run->>'batchId', '')::uuid is distinct from p_prereq and nullif(v_run->>'before', '') is not null then
   v_run := public.prereq_run_get(p_prereq, (v_run->>'before')::date);
  end if;
  return v_run;
 end if;$a$);
 if n = d then raise exception 'STUDENT-PLACE: prereq_on_demand is not the expected version.'; end if;
 execute n;
end $o$;

-- 3. place / move: one transaction, all or nothing
create or replace function public.student_place(p_enrolment uuid, p_start date, p_regular_batch uuid default null, p_room uuid default null,
  p_trainer uuid default null, p_reason text default null, p_options jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare o jsonb := coalesce(p_options, '{}'::jsonb); e public.intake_enrolments; g public.cohort_groups; r public.intake_batches; v_student uuid; v_course text; v_side text;
  v_today date := (now() at time zone public.institution_tz())::date; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_needs boolean; v_opt jsonb; v_target date; v_pair uuid; v_run jsonb; v_res jsonb := '{}'::jsonb; v_before jsonb; v_after jsonb; v_placed boolean := false;
  v_rel integer := 0; v_made jsonb := '[]'::jsonb; v_main uuid; v_ids uuid[]; v_week jsonb; v_pweek jsonb; v_sync text := coalesce(current_setting('lms.master_sync', true), '');
  v_rroom uuid := coalesce(nullif(o->>'regularRoom', '')::uuid, p_room); v_rtrainer uuid := coalesce(nullif(o->>'regularTrainer', '')::uuid, p_trainer);
  v_proom uuid := coalesce(nullif(o->>'prereqRoom', '')::uuid, p_room); v_ptrainer uuid := coalesce(nullif(o->>'prereqTrainer', '')::uuid, p_trainer);
begin
 -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): one placement step for every screen; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 if p_start is null then raise exception 'Choose the start date.' using errcode = '22023'; end if;
 if p_enrolment is not null then
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  v_student := e.student_id;
 else
  v_student := nullif(o->>'studentId', '')::uuid;
 end if;
 if v_student is null then raise exception 'Choose the student.' using errcode = '22023'; end if;
 if p_regular_batch is not null then
  select * into r from public.intake_batches where id = p_regular_batch and archived_at is null and cohort_type = 'regular';
  if r.id is null then raise exception 'Choose a Regular batch.' using errcode = '22023'; end if;
 end if;
 select * into g from public.cohort_groups x where x.archived_at is null and x.id = coalesce(
   r.group_id, (select y.group_id from public.intake_batches y where y.id = r.parallel_of), nullif(o->>'groupId', '')::uuid,
   (select coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of)) from public.intake_batches b where b.id = e.home_cohort_id));
 if g.id is null then raise exception 'Choose the intake (course and CoE / VoE side) the student is placed in.' using errcode = '22023'; end if;
 v_course := g.course_id; v_side := lower(coalesce(g.calendar, 'coe'));
 if e.id is null then
  select * into e from public.intake_enrolments x where x.student_id = v_student and x.course_id = v_course and x.archived_at is null
    and x.status in ('tentative', 'active', 'deferred', 'suspended') order by x.status_changed_at desc nulls last limit 1 for update;
 end if;
 if e.id is not null then
  if e.course_id is distinct from v_course then raise exception 'That batch is of another course: use Change course on the Qualification.' using errcode = '23514'; end if;
  if e.status not in ('tentative', 'active', 'deferred') or e.archived_at is not null then
   raise exception 'Only an In Progress, Tentative or Deferred Qualification is placed (this one is %).', public.qualification_label(e.status) using errcode = '23514';
  end if;
  if lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) is distinct from v_side then
   raise exception 'This student studies on the % calendar: choose a % batch.', upper(lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe'))),
    upper(lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe'))) using errcode = '23514';
  end if;
  v_placed := exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.archived_at is null);
 end if;
 perform set_config('rto.carry_over_planning', 'on', true);

 -- a student already placed: the old places still to do are released here (a unit in progress is unfinished and starts again in full)
 if v_placed then
  if v_reason is null then raise exception 'Give a reason for the change.' using errcode = '22023'; end if;
  perform set_config('lms.timeline_system', 'on', true);
  v_before := public.student_timeline(e.id);
  perform set_config('lms.timeline_system', '', true);
  -- nothing changes: the same batch and the same first class
  if e.home_cohort_id is not distinct from coalesce(r.id, e.home_cohort_id) and (v_before->>'first')::date = p_start and coalesce(o->>'again', '') <> 'true' then
   return jsonb_build_object('enrolmentId', e.id, 'unchanged', true, 'timeline', v_before, 'before', v_before);
  end if;
  update public.batch_allocations a set allocation_status = 'released', released_at = now(),
         allocation_reason = 'Released: placed again (' || v_reason || ')'
    from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
   where x.id = a.batch_id and a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended') and b.cohort_type in ('regular', 'prerequisite')
     and x.end_date >= v_today and not public.student_unit_satisfied(v_student, v_course, x.unit_id);
  get diagnostics v_rel = row_count;
 end if;

 -- the start: one of the dates offered for what the student still needs
 v_needs := exists (select 1 from public.course_prereq_units(v_course) pu where not public.student_unit_satisfied(v_student, v_course, pu.unit_id));
 if r.id is null then
  select * into r from public.intake_batches x where x.archived_at is null and x.cohort_type = 'regular' and x.id = e.home_cohort_id;
 end if;
 select x.id into v_main from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date nulls last, x.created_at limit 1;
 if r.id is null and v_main is not null and coalesce(o->>'newBatch', '') <> 'true' then
  select * into r from public.intake_batches x where x.id = public.batch_with_seat(v_main);
 end if;
 select x into v_opt from jsonb_array_elements(public.student_start_options_core(v_course, v_side, coalesce(r.id, v_main), v_needs)) x where (x->>'date')::date = p_start limit 1;
 if v_opt is null then
  raise exception '% is not a start offered: % starts on %.', to_char(p_start, 'FMDD Mon YYYY'),
   case when v_needs then 'the PreReq (it ends the day before a unit start)' else 'a unit' end,
   coalesce((select string_agg(to_char((x->>'date')::date, 'FMDD Mon YYYY'), ', ') from (select y x from jsonb_array_elements(public.student_start_options_core(v_course, v_side, coalesce(r.id, v_main), v_needs)) y limit 5) z), 'no date yet (add the next cycle on the master calendar)')
   using errcode = '22023';
 end if;
 v_target := (v_opt->>'classesFrom')::date;

 -- the weeks of a batch made with this student (checked: exactly the side's hours)
 v_week := case when jsonb_typeof(o->'regularWeek') = 'array' and jsonb_array_length(o->'regularWeek') > 0 then o->'regularWeek' end;
 v_pweek := case when jsonb_typeof(o->'prereqWeek') = 'array' and jsonb_array_length(o->'prereqWeek') > 0 then o->'prereqWeek' end;
 if v_week is not null then perform public.batch_week_check_side(v_course, v_side, v_week); perform set_config('lms.new_batch_week_regular', v_week::text, true); end if;
 if v_pweek is not null then perform public.batch_week_check_side(v_course, v_side || '_prereq', v_pweek); perform set_config('lms.new_batch_week_prerequisite', v_pweek::text, true); end if;

 -- the Regular batch (made with this student when the side has none with a seat) and its own PreReq batch
 if r.id is null then
  select * into r from public.intake_batches x where x.id = public.group_batch_ensure(g.id, 'regular', v_rtrainer, v_rroom, v_target);
  if r.id is null then raise exception 'The Regular batch could not be made: pick its trainer and room.' using errcode = '22023'; end if;
  v_made := v_made || to_jsonb('regular'::text);
  perform set_config('lms.master_sync', 'on', true);
  perform public.batch_day_staff_apply(r.id, v_week);
  update public.class_sessions set room_id = coalesce(room_id, v_rroom), trainer_id = coalesce(trainer_id, v_rtrainer), resources_manual = true
   where batch_id = r.id and status <> 'cancelled' and (room_id is null or trainer_id is null) and v_rroom is not null and v_rtrainer is not null;
  perform set_config('lms.master_sync', v_sync, true);
 elsif not coalesce(r.is_active, true) then
  perform public.batch_set_active(r.id, true); -- a batch is active once a student comes in
 end if;
 if public.batch_allowed(r.id) is not null and public.batch_filled(r.id) >= public.batch_allowed(r.id)
    and not exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.batch_id = r.id and s.archived_at is null) then
  raise exception '% is full (% of % seats taken): choose another Regular batch or give it more seats.', coalesce(r.name, r.code), public.batch_filled(r.id), public.batch_allowed(r.id) using errcode = '23514';
 end if;
 if v_needs then
  -- PREREQ-MASTER-RUNS: the course and side's PreReq batch and its run right before the unit start (a parallel run when it is full)
  -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a student joins the run before their unit start; no configurable value.
  v_pair := public.prereq_side_ensure(r.id, true);
  if v_pair is not null and public.prereq_run_get(v_pair, v_target) is null then
   perform public.prereq_master_sync(v_course, v_side); -- a PreReq batch made in this step: its runs now
  end if;
  if v_pair is null then
   raise exception '% has no PreReq batch: the course has no % PreReq calendar to lay its runs (Master calendars).', coalesce(r.name, r.code), upper(v_side) using errcode = '23514';
  end if;
  v_run := public.prereq_run_for_student(v_pair, v_target);
  if v_run is null or (v_run->>'start')::date is distinct from p_start then
   raise exception '% has no PreReq run from % leading into %: nothing was saved.', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_pair),
    to_char(p_start, 'FMDD Mon YYYY'), to_char(v_target, 'FMDD Mon YYYY') using errcode = '23514';
  end if;
  perform set_config('lms.join_prereq_run', v_run::text, true);
  perform set_config('lms.join_prereq_batch', v_pair::text, true);
  perform set_config('lms.join_prereq_from', v_run->>'start', true);
 end if;
 perform set_config('lms.join_regular_from', v_target::text, true);
 perform set_config('lms.prereq_hold', 'off', true);
 perform set_config('lms.enrolment_override', coalesce(o->>'overrideReason', ''), true);
 if e.id is null or not v_placed then
  -- the first placement: the Qualification is made (or its unplaced one used) and placed in one pass
  v_res := public.intake_enrol_student(p_group => g.id, p_student => v_student, p_regular_from => v_target, p_prereq_from => (v_run->>'start')::date,
    p_study_reason => nullif(o->>'studyReason', ''), p_regular_batch => r.id, p_prereq_batch => v_pair);
  select * into e from public.intake_enrolments where id = (v_res->>'enrolmentId')::uuid;
 else
  v_res := public.cohort_add_member(r.id, e.id, 'home', null, coalesce(v_reason, 'Placed'));
 end if;
 perform set_config('lms.join_prereq_run', '', true); perform set_config('lms.join_prereq_batch', '', true); perform set_config('lms.join_prereq_from', '', true);
 perform set_config('lms.join_regular_from', '', true); perform set_config('lms.prereq_hold', '', true); perform set_config('lms.enrolment_override', '', true);
 perform set_config('lms.new_batch_week_regular', '', true); perform set_config('lms.new_batch_week_prerequisite', '', true);
 -- a picked room / trainer: for the PreReq run's classes and the Regular batch from its first class
 if v_run is not null and (v_proom is not null or v_ptrainer is not null) then
  select array_agg((j->>'id')::uuid) into v_ids from jsonb_array_elements(v_run->'units') j;
  perform public.placement_book(v_pair, (v_run->>'start')::date, (v_run->>'end')::date, v_ids, v_proom, v_ptrainer, null, null, e.id, v_reason);
 end if;
 if (v_rroom is not null or v_rtrainer is not null) and (v_made ? 'regular' or coalesce(o->>'bookRegular', '') = 'true') then
  perform public.placement_book(r.id, v_target, null, null, v_rroom, v_rtrainer, null, null, e.id, v_reason);
 end if;
 -- all or nothing: every chain rule is checked now, not at the end of the request
 set constraints zy_prereq_side_sync immediate;
 set constraints zz_prereq_chain immediate;
 set constraints zy_prereq_side_sync, zz_prereq_chain deferred;
 v_after := public.student_timeline_sync(e.id);
 if (v_after->>'first')::date is distinct from p_start then
  raise exception 'The placement would start on %, not on %: nothing was saved.', coalesce(to_char((v_after->>'first')::date, 'FMDD Mon YYYY'), 'no date'), to_char(p_start, 'FMDD Mon YYYY') using errcode = '23514';
 end if;
 perform public.lms_audit('student_placed', 'enrolment', e.id::text, v_reason, v_before,
   jsonb_build_object('start', p_start, 'classesFrom', v_target, 'regularBatch', r.id, 'prereqBatch', v_pair, 'released', v_rel, 'moved', v_placed, 'batchesMade', v_made,
     'first', v_after->>'first', 'last', v_after->>'last'));
 return coalesce(v_res, '{}'::jsonb) || jsonb_build_object('enrolmentId', e.id, 'start', p_start, 'classesFrom', v_target, 'regularBatchId', r.id, 'prereqBatchId', v_pair,
   'moved', v_placed, 'released', v_rel, 'batchesMade', v_made, 'run', v_run, 'before', v_before, 'timeline', v_after);
end $function$;
revoke all on function public.student_place(uuid, date, uuid, uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.student_place(uuid, date, uuid, uuid, uuid, text, jsonb) to authenticated;

-- PREREQ-MASTER-RUNS (test data): every course side with a PreReq batch gets a run before every master unit start; every Regular batch of the
-- side follows that PreReq batch. Students stay in the runs they are in (their runs lead into a master unit start); nothing is split or deleted.
do $r$
declare x record;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 for x in select distinct s.course_id, s.side from public.intake_batches b, public.prereq_batch_side(b.id) s
           where b.cohort_type = 'prerequisite' and b.archived_at is null and s.course_id is not null loop
  perform public.prereq_master_sync(x.course_id, x.side);
 end loop;
 for x in select r.id from public.intake_batches r where r.cohort_type = 'regular' and r.archived_at is null and r.prereq_batch_id is null loop
  perform public.prereq_side_ensure(x.id, false);
 end loop;
end $r$;
