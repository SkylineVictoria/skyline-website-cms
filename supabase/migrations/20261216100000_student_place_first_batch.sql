-- STUDENT-PLACE-FIRST-BATCH (2026-12-16, found while trying the STUDENT-PLACE screens in the lab): the first student of a course side with no
-- Regular batch could not be placed ("The Regular batch could not be made: pick its trainer and room."). student_place looked the new batch up
-- with the call that makes it inside the WHERE clause (select ... where x.id = group_batch_ensure(...)): the row made by that call is not seen
-- by the same statement, so nothing was found. The batch id is now taken first and the row read after; the same for batch_with_seat (which can
-- open a parallel batch). Nothing else changes. Not AVETMISS.
-- rule-policy: technical student-place-first-batch 2026-12-16 owner (STUDENT-PLACE): the batch made with the first student is found; no configurable value.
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
  v_bid uuid;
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
  v_bid := public.batch_with_seat(v_main);
  select * into r from public.intake_batches x where x.id = v_bid;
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
  v_bid := public.group_batch_ensure(g.id, 'regular', v_rtrainer, v_rroom, v_target);
  select * into r from public.intake_batches x where x.id = v_bid;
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
