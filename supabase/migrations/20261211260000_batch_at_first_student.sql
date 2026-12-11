-- BATCH-AT-FIRST-STUDENT (owner decisions, 2026-12-11): a batch is made only when its first student is assigned; trainer and room are
-- picked at that moment, never in the course setup wizard.
--  1. wizard: the course setup saves the weekly class pattern (days and times only, course_master_weeks). The intake's class pattern
--     (intake_class_times on the course's week intake) is written from it with no batch, no room and no trainer
--     (course_week_pattern_sync, called by intake_onboard). intake_class_times.batch_id may now be empty for these pattern rows.
--     course_setup_gaps / course_go_live ask for the weekly pattern, never for trainers or rooms; Finish makes the intake sides
--     (cohort_groups) and no batches.
--  2. no empty batches: a batch made in a change must have a student in it when the change ends (guard, 23514). cohort_group_create /
--     intake_onboard make no batches; a new course intake no longer gets an empty "Batch 1" (trigger course_intakes_default_batch removed).
--     aXcelerate imports (axcelerate.importing) bring their own classes, trainers and rooms and are not checked.
--  3. first student: placement_save (Assign) makes the intake's Regular batch when it has none, or the next Regular batch when every
--     Regular batch is full (parallel_week_suggest / parallel_batch_add), with the trainer and room the admin picked: from the course's
--     Trainers and Rooms tabs only (batch_pick_check), booked hard on every class (a busy room / trainer is refused). Starts from the chosen
--     master-calendar unit start, days / times from the weekly pattern, units / classes from the master calendar (cohort_create,
--     intake_roll_forward). intake_enrol_student does the same when its caller set the picks (lms.new_batch_trainer / lms.new_batch_room),
--     else it asks for them. lms.parallel_batch_auto is unchanged (off).
--  4. PreReq: the PreReq batch is made with the first student who needs prerequisites (placement_save), with its own trainer and room.
--  5. catch-up unchanged.
--  6. other paths: imported_place waits ("assign the first student") instead of failing when the intake has no batch; the daily
--     auto-place sweep already leaves a student waiting when a placement cannot be made.
--  7. existing data: batches with students, attendance or allocations are untouched; empty ones are archived and their future classes removed.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed; every class of a new batch has its room from the start.
begin;

-- 1. the guard: no batch without a student
create or replace function public.intake_batches_need_student() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 select * into b from public.intake_batches where id = new.id;
 if b.id is null or b.archived_at is not null then return null; end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the Regular / PreReq batches of an intake side; catch-up (unchanged) and a course intake's own technical batch (no side) are not checked; no configurable value.
 if coalesce(b.cohort_type, 'regular') not in ('regular', 'prerequisite') or (b.group_id is null and b.parallel_of is null) then return null; end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): a batch exists only with a student in it; no configurable value.
 if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): a batch exists only with a student in it; no configurable value.
    or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): a batch exists only with a student in it; no configurable value.
                where u.batch_id = b.id and a.allocation_status in ('active', 'suspended', 'completed')) then
  return null;
 end if;
 raise exception 'A batch is made only with a student in it: assign the student on Cohorts (pick the trainer and the room) and their batch is made for them.'
  using errcode = '23514';
end $$;
revoke all on function public.intake_batches_need_student() from public, anon, authenticated;
drop trigger if exists intake_batches_need_student on public.intake_batches;
create constraint trigger intake_batches_need_student after insert on public.intake_batches
 deferrable initially deferred for each row execute function public.intake_batches_need_student();

drop trigger if exists course_intakes_default_batch on public.course_intakes;

-- 2. the weekly class pattern of an intake, without a batch, room or trainer
alter table public.intake_class_times alter column batch_id drop not null;
create unique index if not exists intake_class_times_pattern_uq on public.intake_class_times (intake_id, weekday, start_time) where batch_id is null;
comment on column public.intake_class_times.batch_id is 'The batch these class times are for; empty for the course''s weekly class pattern (days and times only, BATCH-AT-FIRST-STUDENT).';

CREATE OR REPLACE FUNCTION public.intake_batch_fill()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_intake uuid;
begin
  if new.batch_id is null then
    if new.intake_id is null then raise exception 'A class row needs an intake or a batch.' using errcode = '23502'; end if;
    if tg_table_name = 'intake_class_times' then return new; end if; -- BATCH-AT-FIRST-STUDENT: the weekly class pattern has no batch
    new.batch_id := public.intake_default_batch(new.intake_id);
  end if;
  select b.intake_id into v_intake from public.intake_batches b where b.id = new.batch_id;
  if v_intake is null then raise exception 'Batch not found.' using errcode = '23503'; end if;
  if new.intake_id is null then new.intake_id := v_intake;
  elsif new.intake_id <> v_intake then raise exception 'That batch belongs to another intake.' using errcode = '23514'; end if;
  return new;
end $function$;

create or replace function public.course_week_pattern_sync(p_course text, p_calendar text) returns integer
language plpgsql security definer set search_path = public as $$
-- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
declare m public.course_master_weeks; v_intake uuid; v_n integer := 0;
begin
 if not (public.batch_admin() or coalesce(public.cms_is_rto_manager(), false)) then
  raise exception 'Only an Admin or RTO Manager can set up a course.' using errcode = '42501';
 end if;
 if p_calendar not in ('coe', 'voe') then raise exception 'Unknown calendar.' using errcode = '22023'; end if;
 select * into m from public.course_master_weeks w where w.course_id = p_course and w.calendar = p_calendar
  order by (w.unit_id is null) desc, w.updated_at desc limit 1;
 if m.id is null then return 0; end if;
 v_intake := coalesce(public.cohort_week_intake(p_course, p_calendar), public.course_bridge_intake(p_course, p_calendar));
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('lms.master_sync', 'on', true);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 update public.course_intakes set wizard_pending = false, status = 'open', is_active = true, updated_at = now()
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  where id = v_intake and (coalesce(wizard_pending, false) or status = 'draft');
 -- the old pattern: rows with no batch, on an archived batch or on an empty setup batch (never on a batch with students)
 delete from public.intake_class_times t where t.intake_id = v_intake
  and (t.batch_id is null or exists (select 1 from public.intake_batches b where b.id = t.batch_id
        and (b.archived_at is not null or (b.group_id is null and b.parallel_of is null and not public.batch_has_students(b.id)))));
 if jsonb_typeof(m.sessions) = 'array' and jsonb_array_length(m.sessions) > 0 then
  insert into public.intake_class_times(intake_id, batch_id, weekday, slot, start_time, end_time, session_type, room_id, trainer_id, sort)
  select v_intake, null, (x->>'weekday')::smallint,
    case when (x->>'start')::time < time '12:00' then 'morning' when (x->>'start')::time < time '16:00' then 'afternoon' else 'evening' end,
    (x->>'start')::time, (x->>'end')::time, coalesce(nullif(x->>'type', ''), 'theory'), null, null, n::integer
  from jsonb_array_elements(m.sessions) with ordinality a(x, n);
 else
  insert into public.intake_class_times(intake_id, batch_id, weekday, slot, start_time, end_time, session_type, room_id, trainer_id, sort)
  select v_intake, null, d, case when m.start_time < time '12:00' then 'morning' when m.start_time < time '16:00' then 'afternoon' else 'evening' end,
    m.start_time, m.end_time, 'theory', null, null, d from unnest(m.weekdays) d;
 end if;
 get diagnostics v_n = row_count;
 perform set_config('rto.carry_over_planning', '', true);
 return v_n;
end $$;
revoke all on function public.course_week_pattern_sync(text, text) from public, anon;
grant execute on function public.course_week_pattern_sync(text, text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.course_setup_gaps(p_course text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v text[] := '{}'; v_cal text; v_label text; i public.course_intakes; v_prereq integer; v_has boolean; v_any boolean := false;
begin
  -- rule-policy: technical intakes-only-after-setup 2026-12-01 owner (INTAKES-ONLY-AFTER-SETUP): every part of the course setup wizard is needed before an intake; fixed, no configurable value.
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then v := v || 'Add the units.'::text; end if;
  select count(*) into v_prereq from public.course_prereq_units(p_course);
  foreach v_cal in array array['coe', 'voe'] loop
    continue when not public.course_side_offered(p_course, v_cal);
    v_label := case v_cal when 'coe' then 'CoE' else 'VoE' end;
    -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course needs only the sides it offers, not CoE and VoE both; no configurable value.
    v_has := case v_cal when 'coe' then exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
                        else exists (select 1 from public.course_voe_units x where x.course_id = p_course) end;
    continue when not v_has;
    v_any := true;
    if v_prereq > 0 and not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = v_cal and jsonb_array_length(pc.week) > 0) then
      v := v || format('Save the %s PreReq calendar.', v_label);
    end if;
    select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, v_cal);
    -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the weekly class pattern (days and times) is enough; no trainer or room; no configurable value.
    if not exists (select 1 from public.course_master_weeks m where m.course_id = p_course and m.calendar = v_cal)
       and (i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false)
       or not exists (select 1 from public.intake_class_times t where t.intake_id = i.id)) then
      -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
      v := v || format('Save the %s weekly class pattern (its days and times).', v_label);
    end if;
  end loop;
  if not v_any then v := v || 'Save the Master CoE or VoE calendar.'::text; end if;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.course_go_live(p_course text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  c public.cms_courses; v_missing text[] := '{}'; v_cal text; v_label text; i public.course_intakes; v_prereq integer; v_saved integer;
begin
  if not public.cms_is_staff() then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  select * into c from public.cms_courses where id = p_course;
  if not found then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical course-go-live-report 2026-12-01 owner (COURSE-GO-LIVE-REPORT): the same parts course_setup_complete requires, named; fixed, no configurable value.
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then
    v_missing := v_missing || 'Add the units.'::text;
  end if;
  if not exists (select 1 from public.course_coe_timetables m where m.course_id = p_course) then
    v_missing := v_missing || 'Save the Master CoE calendar.'::text;
  end if;
  if not exists (select 1 from public.course_voe_units v where v.course_id = p_course) then
    v_missing := v_missing || 'Save the Master VoE calendar.'::text;
  end if;
  select count(*) into v_prereq from public.course_prereq_units(p_course);
  if v_prereq > 0 then
    select count(*) into v_saved from public.course_prereq_calendars pc where pc.course_id = p_course;
    if v_saved < 2 then
      v_missing := v_missing || format('Save the CoE PreReq and VoE PreReq calendars (%s prerequisite unit%s).', v_prereq, case when v_prereq = 1 then '' else 's' end);
    end if;
  end if;
  foreach v_cal in array array['coe', 'voe'] loop
    v_label := case v_cal when 'coe' then 'CoE' else 'VoE' end;
    select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, v_cal);
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    if i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false) then
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      v_missing := v_missing || format('Save the %s weekly class pattern (its days and times).', v_label);
    elsif not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      v_missing := v_missing || format('The %s weekly class pattern has no class times: save its days and times in the course setup.', v_label);
    end if;
    if not exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = v_cal and g.archived_at is null) then
      v_missing := v_missing || format('The %s intake was not created: finish the wizard again, or press Create on Cohort / Intake (its batches come with the first student assigned).', v_label);
    end if;
  end loop;

  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  if cardinality(v_missing) = 0 and not (c.is_active and c.status = 'Published') then
    if not public.rule_bool('lms.course_auto_go_live', true) then
      v_missing := v_missing || 'Automatic go-live is off (Business Rule lms.course_auto_go_live): publish the course on its Website step.'::text;
    elsif not (public.cms_is_rto_manager() or public.cms_is_admin()) then
      v_missing := v_missing || 'Only an Admin or an RTO Manager can make the course live.'::text;
    else
      begin
        -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
        update public.cms_courses set status = 'Published', is_active = true where id = p_course;
      exception when check_violation then
        -- The publish check names what is missing (for example the course's AVETMISS details from training.gov.au).
        v_missing := v_missing || sqlerrm;
      end;
    end if;
  end if;
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  return jsonb_build_object('active', exists (select 1 from public.cms_courses where id = p_course and is_active and status = 'Published'),
                            'missing', to_jsonb(v_missing));
end $function$;

CREATE OR REPLACE FUNCTION public.intake_onboard(p_course text, p_calendar text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_code text; cal text; v_start date; v_week uuid; r jsonb; v_out jsonb := '[]'::jsonb; v_skip jsonb := '[]'::jsonb; b uuid; v_removed integer; v_fill jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create intakes.' using errcode = '42501'; end if;
 perform set_config('lms.bulk_classes', 'on', true); -- GO-LIVE-ONCE
 select code into v_code from public.cms_courses where id = p_course;
 if v_code is null then raise exception 'Course not found.' using errcode = '22023'; end if;
 -- INTAKES-ONLY-AFTER-SETUP (owner 2026-12-01): no intake for a course whose setup wizard is not finished.
 -- BATCH-AT-FIRST-STUDENT: the weekly class pattern (days and times only) from the course setup, no batch
 perform public.course_week_pattern_sync(p_course, x) from unnest(array['coe', 'voe']) x where public.course_side_offered(p_course, x);
 if cardinality(public.course_setup_gaps(p_course)) > 0 then
  raise exception 'The course setup is not finished, so no intake is created. Still to do: %', array_to_string(public.course_setup_gaps(p_course), ' ') using errcode = '55000';
 end if;
 foreach cal in array case when lower(coalesce(p_calendar, '')) in ('coe', 'voe') then array[lower(p_calendar)] else array['coe', 'voe'] end loop
  -- AXCELERATE-COURSE-SIDES: a side the course does not offer (no students) gets no intake.
  if not public.course_side_offered(p_course, cal) then v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'not offered (no students on this side)'); continue; end if;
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
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = x.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended'))
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    and not exists (select 1 from public.lms_attendance_register a where a.batch_id = x.id) loop
   perform set_config('lms.master_sync', 'on', true);
   perform public.cohort_delete(b); v_removed := v_removed + 1;
  end loop;
  -- ONBOARD-LEFTOVERS: future classes on this week left by batches already removed (archived), with no attendance, make way
  perform set_config('lms.master_sync', 'on', true);
  delete from public.class_sessions s where s.intake_id = v_week and s.session_date >= public.course_intake_today()
    and exists (select 1 from public.intake_batches x where x.id = s.batch_id and x.archived_at is not null)
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    and not exists (select 1 from public.lms_attendance_register a where a.class_date = s.session_date and (a.batch_id = s.batch_id or a.unit_batch_id = s.unit_batch_id));
  r := public.cohort_group_create(p_course, cal, v_start, v_code || ' ' || upper(cal) || ' intake', null, null);
  -- The empty default batch ("Batch 1", no classes) made with the intake's own course intake is not one of its batches: removed.
  for b in select x.id from public.intake_batches x where x.intake_id = (select y.intake_id from public.intake_batches y where y.id = (r->>'regularId')::uuid)
    and x.group_id is null and x.archived_at is null
    and not exists (select 1 from public.class_sessions s where s.batch_id = x.id)
    and not exists (select 1 from public.batch_students s where s.batch_id = x.id and s.archived_at is null)
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended')) loop
   perform public.cohort_delete(b);
  end loop;
  -- PREREQ-MASTER-CALENDARS: the Prerequisite batch follows the calendar's PreReq master (when the course has one).
  v_fill := null;
  if (r->>'prerequisiteId') is not null and exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = cal) then
   v_fill := public.prereq_batch_fill((r->>'prerequisiteId')::uuid, null);
  end if;
  -- INTAKE-BATCH-NAMES: the batches are named for what they are, not after the intake.
  update public.intake_batches x set name = public.intake_batch_label(v_code, cal, x.cohort_type)
   where x.group_id = (r->>'groupId')::uuid and x.archived_at is null;
  v_out := v_out || jsonb_build_array(r || jsonb_build_object('calendar', cal, 'setupBatchesRemoved', v_removed, 'prerequisite', v_fill));
 end loop;
 perform set_config('lms.bulk_classes', 'off', true);
 perform public.course_go_live_check(p_course);
 return jsonb_build_object('created', v_out, 'skipped', v_skip);
end $function$;

-- 3. a new intake gets no batches (they come with its first student)
create or replace function public.cohort_group_create(p_course text, p_calendar text, p_start date, p_name text, p_capacity integer DEFAULT NULL::integer, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'hr'
AS $function$
declare v_plan jsonb; v_group uuid; v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create cohorts.' using errcode = '42501'; end if;
 if v_name is null then raise exception 'Give the cohort a name.' using errcode = '22023'; end if;
 if p_start is null or (p_start < current_date and p_start is distinct from public.master_first_start(p_course, p_calendar)) then
  raise exception 'Choose a start date from today on (or the master calendar''s first start, %).', coalesce(to_char(public.master_first_start(p_course, p_calendar), 'DD Mon YYYY'), 'not set') using errcode = '22023'; end if;
 -- ONE-ROLLING-INTAKE: one intake per course and calendar; students join it any time
 if exists (select 1 from public.cohort_groups x where x.course_id = p_course and x.calendar = p_calendar and x.archived_at is null) then
  raise exception 'This course already has its % intake: students join it any time and it keeps running.', upper(p_calendar) using errcode = '23505';
 end if;
 v_plan := public.cohort_plan(p_course, p_calendar, p_start, null);
 if (v_plan->>'start')::date is distinct from p_start then
  raise exception 'Pick a start date from the % master calendar: the next unit start on or after % is %.', upper(p_calendar), to_char(p_start, 'DD Mon YYYY'),
   coalesce(to_char((v_plan->>'start')::date, 'DD Mon YYYY'), 'none') using errcode = '22023';
 end if;
 insert into public.cohort_groups(course_id, calendar, name, start_date, capacity) values (p_course, p_calendar, left(v_name, 120), p_start, p_capacity) returning id into v_group;
 -- BATCH-AT-FIRST-STUDENT: no batch yet; the first student assigned gets its Regular (and PreReq) batch, with the trainer and room picked then
 perform public.lms_audit('cohort_group_created', 'cohort_group', v_group::text, null, null,
   jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'batches', 'with the first student'));
 return jsonb_build_object('groupId', v_group, 'regularId', null, 'prerequisiteId', null, 'catchUpId', null,
   'units', coalesce(jsonb_array_length(v_plan->'units'), 0), 'start', p_start);
end $function$;

-- the intake side's next possible start (from the master calendar, nothing saved)
create or replace function public.cohort_next_start(p_course text, p_calendar text) returns date
language plpgsql stable security definer set search_path = public as $$
begin
 return (public.cohort_plan(p_course, p_calendar, (now() at time zone public.institution_tz())::date, null)->>'start')::date;
exception when others then return null;
end $$;
revoke all on function public.cohort_next_start(text, text) from public, anon;
grant execute on function public.cohort_next_start(text, text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cohort_groups_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'courseId', g.course_id, 'calendar', g.calendar, 'name', g.name, 'start', g.start_date, 'capacity', g.capacity, 'nextStart', public.cohort_next_start(g.course_id, g.calendar),
   'imported', g.imported,
   'batches', coalesce((select jsonb_object_agg(b.cohort_type, b.id) from public.intake_batches b where b.group_id = g.id and b.archived_at is null), '{}'::jsonb),
   'parallels', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'type', p.cohort_type) order by p.created_at) from public.intake_batches p
      join public.intake_batches s on s.id = p.parallel_of where s.group_id = g.id and p.archived_at is null), '[]'::jsonb),
   'catchUps', coalesce((select jsonb_agg(b.id order by b.created_at) from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'catch_up' and b.archived_at is null), '[]'::jsonb),
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   'homeStudents', (select count(*) from public.intake_enrolments e join public.intake_batches b on b.id = e.home_cohort_id where b.group_id = g.id and e.archived_at is null),
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   'unitsFinished', (select count(*) from public.student_units su join public.intake_enrolments e on e.id = su.enrolment_id join public.intake_batches b on b.id = e.home_cohort_id
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      where b.group_id = g.id and e.archived_at is null and su.internal_status in ('completed', 'recognised')),
   'unitsTotal', (select count(*) * (select count(*) from public.cms_course_units cu where cu.course_id = g.course_id and cu.archived_at is null)
      from public.intake_enrolments e join public.intake_batches b on b.id = e.home_cohort_id where b.group_id = g.id and e.archived_at is null),
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   'catchUp', (select count(*) from public.scheduling_exceptions x join public.intake_enrolments e on e.id = x.enrolment_id join public.intake_batches b on b.id = e.home_cohort_id
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      where b.group_id = g.id and x.status = 'open'))
   order by g.start_date, g.name)
  from public.cohort_groups g where g.archived_at is null), '[]'::jsonb);
end $function$;

-- 4. the batch made for its first student
-- the room / trainer a new batch's classes get (lms.batch_room_pick / lms.batch_trainer_pick set by group_batch_ensure; 'none' = no room / trainer)
create or replace function public.batch_pick(p_kind text, p_default uuid) returns uuid
language sql stable set search_path = public as $$
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 select case coalesce(current_setting('lms.batch_' || p_kind || '_pick', true), '') when '' then p_default when 'none' then null
   else current_setting('lms.batch_' || p_kind || '_pick', true)::uuid end;
$$;

create or replace function public.batch_pick_check(p_course text, p_trainer uuid, p_room uuid, p_seats integer) returns void
language plpgsql stable security definer set search_path = public, hr as $$
declare v_cap integer;
begin
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): only the course's Trainers tab (confirmed, active); no configurable value.
 if p_trainer is not null and not exists (select 1 from public.course_trainers ct join hr.staff_profiles p on p.id = ct.staff_id and p.status = 'active'
     where ct.course_id = p_course and ct.staff_id = p_trainer and ct.status = 'confirmed') then
  raise exception 'That trainer is not on this course''s Trainers tab (confirmed and active): pick one of the course''s trainers.' using errcode = '23514';
 end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): only the course's Rooms tab (confirmed, active); no configurable value.
 if p_room is not null and not exists (select 1 from public.course_default_rooms d join public.classrooms c on c.id = d.room_id and c.is_active
     where d.course_id = p_course and d.room_id = p_room and d.status = 'confirmed') then
  raise exception 'That room is not on this course''s Rooms tab: pick one of the course''s rooms.' using errcode = '23514';
 end if;
 select capacity into v_cap from public.classrooms where id = p_room;
 if v_cap is not null and v_cap < greatest(coalesce(p_seats, 1), 1) then
  raise exception 'That room has % seats; the batch needs %.', v_cap, greatest(coalesce(p_seats, 1), 1) using errcode = '23514';
 end if;
end $$;
revoke all on function public.batch_pick_check(text, uuid, uuid, integer) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cohort_create(p_course text, p_calendar text, p_start date, p_slot uuid, p_name text, p_capacity integer DEFAULT NULL::integer, p_trainer uuid DEFAULT NULL::uuid, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_plan jsonb; v_intake uuid; v_cohort uuid; v_code text; s public.timetable_slots; u jsonb; v_ub uuid; v_n integer; v_total integer := 0; v_reason text := nullif(btrim(coalesce(p_override_reason, '')), '');
 v_week boolean; v_room uuid; w record; v_m integer; v_p integer; v_k integer;
begin
 v_plan := public.cohort_plan(p_course, p_calendar, p_start, p_slot);
 if jsonb_array_length(v_plan->'units') = 0 then raise exception 'The % master calendar has no unit starts on or after this date.', upper(p_calendar) using errcode = '22023'; end if;
 if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception 'Give the cohort a name.' using errcode = '22023'; end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 if p_capacity is not null and (p_capacity < 1 or p_capacity > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 select * into s from public.timetable_slots where id = p_slot;
 if p_slot is not null and s.id is null then raise exception 'Class time not found.' using errcode = 'P0002'; end if;
 if jsonb_array_length(v_plan->'roomClashes') > 0 and v_reason is null and coalesce(current_setting('lms.batch_room_pick', true), '') = '' then -- BATCH-AT-FIRST-STUDENT: a picked room is checked on each class
  raise exception 'The room is already booked on % class day(s). Change the week under Weekly class times or give a reason to go ahead.', jsonb_array_length(v_plan->'roomClashes') using errcode = '23P01';
 end if;
 v_week := coalesce((v_plan->>'week')::boolean, false);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 v_room := public.batch_pick('room', coalesce(s.room_id, case when v_week then (select t.room_id from public.intake_class_times t where t.intake_id = public.cohort_week_intake(p_course, p_calendar) and t.room_id is not null order by t.sort limit 1) end));
 v_intake := public.course_bridge_intake(p_course, p_calendar);
 select 'C' || (count(*) + 1) into v_code from public.intake_batches where intake_id = v_intake;
 while exists (select 1 from public.intake_batches where intake_id = v_intake and code = v_code) loop v_code := v_code || 'b'; end loop;
 insert into public.intake_batches(intake_id, code, name, room_id, capacity, default_trainer_id, course_id, cohort_type, calendar, slot_id, location_id, start_date, end_date, status, updated_by)
  values (v_intake, v_code, btrim(p_name), v_room, p_capacity, p_trainer, p_course, 'regular', p_calendar, p_slot, s.location_id,
   (v_plan->>'start')::date, (v_plan->>'end')::date, case when (v_plan->>'start')::date <= current_date then 'running' else 'planned' end, auth.uid())
  returning id into v_cohort;
 for u in select * from jsonb_array_elements(v_plan->'units') loop
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, coe_schedule_id, voe_schedule_id, sort)
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   values (v_cohort, u->>'unitId', 'regular', p_course, (u->>'start')::date, (u->>'end')::date, p_capacity, p_trainer, v_room, btrim(p_name) || ' · ' || (u->>'code'),
    case when p_calendar = 'coe' then (u->>'occurrenceId')::uuid end, case when p_calendar = 'voe' then (u->>'occurrenceId')::uuid end, v_total + 1)
   returning id into v_ub;
  v_n := 0;
  if s.id is not null then
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    select d, s.start_time, s.end_time, 'theory', u->>'unitId', 'scheduled', s.room_id, p_trainer, v_cohort, v_ub
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    from public.cohort_class_days(p_course, p_slot, (u->>'start')::date, (u->>'end')::date) d;
   get diagnostics v_n = row_count;
  elsif v_week then
   -- The week booked under Weekly class times: each class on each of its days (term breaks skipped), its type, room and trainer.
   -- VOE-SHARED-WEEK: a class repeated in the booked week is made once, a class overlapping one already made that day in this cohort is
   -- skipped (a booked week with repeated or overlapping classes), and the units of this cohort that run on the same day (VoE units share
   -- weeks) take that day's classes in turn, so each class belongs to one unit; a unit running alone takes every class, as before.
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   for w in select distinct on (d.day, d.start_time, d.end_time) d.* from public.cohort_week_days(p_course, p_calendar, (u->>'start')::date, (u->>'end')::date) d
     order by d.day, d.start_time, d.end_time, d.room_id nulls last loop
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    continue when exists (select 1 from public.class_sessions o where o.batch_id = v_cohort and o.session_date = w.day and o.status <> 'cancelled'
                            and o.start_time < w.end_time and w.start_time < o.end_time);
    select count(*), count(*) filter (where (x->>'start')::date < (u->>'start')::date or ((x->>'start')::date = (u->>'start')::date and x->>'code' < u->>'code'))
      into v_m, v_p from jsonb_array_elements(v_plan->'units') x where w.day between (x->>'start')::date and (x->>'end')::date;
    v_k := (select count(distinct t2.start_time) from public.intake_class_times t2 where t2.intake_id = public.cohort_week_intake(p_course, p_calendar)
              and t2.weekday = extract(isodow from w.day)::integer and t2.start_time < w.start_time);
    continue when v_m > 1 and ((w.day - (v_plan->>'start')::date) + v_k) % v_m <> v_p;
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     values (w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), u->>'unitId', 'scheduled', public.batch_pick('room', w.room_id), coalesce(p_trainer, public.batch_pick('trainer', w.trainer_id)), v_cohort, v_ub);
    v_n := v_n + 1;
   end loop;
   -- The unit takes the trainer and room of its classes from the week (the one teaching most of them), unless one was given.
   update public.intake_batch_units ub set
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     trainer_id = coalesce(p_trainer, (select cs.trainer_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.trainer_id is not null group by cs.trainer_id order by count(*) desc, cs.trainer_id limit 1)),
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     classroom_id = coalesce((select cs.room_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.room_id is not null group by cs.room_id order by count(*) desc, cs.room_id limit 1), ub.classroom_id)
    where ub.id = v_ub;
  end if;
  update public.intake_batch_units set sessions = v_n where id = v_ub;
  v_total := v_total + 1;
 end loop;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 update public.intake_batches set default_trainer_id = coalesce(p_trainer, (select cs.trainer_id from public.class_sessions cs where cs.batch_id = v_cohort and cs.trainer_id is not null group by cs.trainer_id order by count(*) desc, cs.trainer_id limit 1)) where id = v_cohort;
 if v_reason is not null then perform public.lms_audit('room_clash_override', 'cohort', v_cohort::text, v_reason, null, v_plan->'roomClashes'); end if;
 perform public.lms_audit('cohort_created', 'cohort', v_cohort::text, null, null, jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'slot', p_slot, 'week', v_week, 'units', v_total));
 return jsonb_build_object('cohortId', v_cohort, 'code', v_code, 'units', v_total, 'missingUnits', v_plan->'missingUnits', 'week', v_week);
end $function$;

CREATE OR REPLACE FUNCTION public.intake_roll_forward(p_group uuid, p_until date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; r public.intake_batches; pb public.intake_batches; v_until date := coalesce(p_until, (current_date + interval '18 months')::date);
  cyc record; v_plan jsonb; u jsonb; v_ub uuid; v_n integer; w record; v_m integer; v_p integer; v_k integer; v_rows integer := 0; v_classes integer := 0;
  v_room uuid; v_own boolean; v_total integer; pp record; v_prows integer := 0; v_pfill jsonb;
begin
 perform set_config('lms.master_sync', 'on', true); -- REGULAR-MASTER-ONLY: the system's own change
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohorts.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
 if r.id is null then return jsonb_build_object('units', 0, 'classes', 0); end if;
 -- BATCH-AT-FIRST-STUDENT: a batch made for its first student keeps its one trainer and room on every class
 v_own := exists (select 1 from public.lms_audit_log l where l.action = 'batch_made_for_student' and l.entity_id = r.id::text);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 select * into pb from public.intake_batches where group_id = g.id and cohort_type = 'prerequisite' and archived_at is null order by start_date limit 1;
 perform set_config('rto.carry_over_planning', 'on', true);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 v_room := coalesce(r.room_id, (select t.room_id from public.intake_class_times t where t.intake_id = public.cohort_week_intake(g.course_id, g.calendar) and t.room_id is not null order by t.sort limit 1));
 select coalesce(max(sort), 0) into v_total from public.intake_batch_units where batch_id = r.id;
 for cyc in select m.cycle, min(m.start_date) s from (
     select cycle, start_date from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
     union all select cycle, start_date from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
   group by m.cycle having min(m.start_date) > coalesce(r.start_date, g.start_date) and min(m.start_date) <= v_until order by 2 loop
  -- the Regular batch: this cycle's units it does not have yet, with their classes
  v_plan := public.cohort_plan(g.course_id, g.calendar, cyc.s, r.slot_id);
  for u in select * from jsonb_array_elements(v_plan->'units') loop
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   continue when exists (select 1 from public.intake_batch_units x where x.batch_id = r.id and x.status <> 'cancelled'
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     and (x.coe_schedule_id = (u->>'occurrenceId')::uuid or x.voe_schedule_id = (u->>'occurrenceId')::uuid
          or (x.unit_id = u->>'unitId' and (x.start_date = (u->>'start')::date or x.cycle = cyc.cycle))));
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, coe_schedule_id, voe_schedule_id, sort, cycle)
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    values (r.id, u->>'unitId', 'regular', g.course_id, (u->>'start')::date, (u->>'end')::date, r.capacity, null, v_room, left(g.name || ' · ' || (u->>'code') || ' · cycle ' || cyc.cycle, 120),
     case when g.calendar = 'coe' then (u->>'occurrenceId')::uuid end, case when g.calendar = 'voe' then (u->>'occurrenceId')::uuid end, v_total + 1, cyc.cycle)
    returning id into v_ub;
   v_total := v_total + 1; v_rows := v_rows + 1; v_n := 0;
   -- the classes, as cohort_create makes them from the booked week (a unit sharing days with another takes them in turn)
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   for w in select distinct on (d.day, d.start_time, d.end_time) d.* from public.cohort_week_days(g.course_id, g.calendar, (u->>'start')::date, (u->>'end')::date) d
     order by d.day, d.start_time, d.end_time, d.room_id nulls last loop
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    continue when exists (select 1 from public.class_sessions o where o.batch_id = r.id and o.session_date = w.day and o.status <> 'cancelled'
                            and o.start_time < w.end_time and w.start_time < o.end_time);
    select count(*), count(*) filter (where (x->>'start')::date < (u->>'start')::date or ((x->>'start')::date = (u->>'start')::date and x->>'code' < u->>'code'))
      into v_m, v_p from jsonb_array_elements(v_plan->'units') x where w.day between (x->>'start')::date and (x->>'end')::date;
    v_k := (select count(distinct t2.start_time) from public.intake_class_times t2 where t2.intake_id = public.cohort_week_intake(g.course_id, g.calendar)
              and t2.weekday = extract(isodow from w.day)::integer and t2.start_time < w.start_time);
    continue when v_m > 1 and ((w.day - (v_plan->>'start')::date) + v_k) % v_m <> v_p;
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     values (w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), u->>'unitId', 'scheduled', case when v_own then coalesce(r.room_id, w.room_id) else w.room_id end, case when v_own then coalesce(r.default_trainer_id, w.trainer_id) else w.trainer_id end, r.id, v_ub);
    v_n := v_n + 1;
   end loop;
   update public.intake_batch_units ub set sessions = v_n,
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     trainer_id = (select cs.trainer_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.trainer_id is not null group by cs.trainer_id order by count(*) desc, cs.trainer_id limit 1),
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     classroom_id = coalesce((select cs.room_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.room_id is not null group by cs.room_id order by count(*) desc, cs.room_id limit 1), ub.classroom_id)
    where ub.id = v_ub;
   v_classes := v_classes + v_n;
  end loop;
  -- the Prerequisite batch repeats each cycle with its own weekly classes
  if pb.id is not null and not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar)
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     and exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id and x.status <> 'cancelled')
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     and not exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id and x.status <> 'cancelled' and (x.cycle = cyc.cycle or x.start_date >= cyc.s)) then
   for u in select * from jsonb_array_elements(public.prereq_batch_plan(g.course_id, cyc.s)->'units') loop
    continue when exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id and x.unit_id = u->>'unitId' and x.cycle = cyc.cycle);
    insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     values (pb.id, u->>'unitId', 'prerequisite', g.course_id, (u->>'start')::date, (u->>'end')::date, pb.capacity, pb.default_trainer_id, pb.room_id,
      left(coalesce(pb.name, pb.code) || ' · ' || coalesce(u->>'code', '') || ' · cycle ' || cyc.cycle, 120),
      (select coalesce(max(sort), 0) + 1 from public.intake_batch_units where batch_id = pb.id), cyc.cycle)
     returning id into v_ub;
    v_n := 0;
    for pp in select distinct extract(isodow from s.session_date)::integer wd, s.start_time, s.end_time, s.session_type, s.room_id, s.trainer_id
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      from public.class_sessions s where s.batch_id = pb.id and s.status <> 'cancelled' and s.unit_batch_id <> v_ub loop
     insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      select d::date, pp.start_time, pp.end_time, pp.session_type, u->>'unitId', 'scheduled', pp.room_id, pp.trainer_id, pb.id, v_ub, pb.intake_id
      from generate_series((u->>'start')::date, (u->>'end')::date, interval '1 day') d
      where extract(isodow from d)::integer = pp.wd
        and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id));
     get diagnostics v_k = row_count; v_n := v_n + v_k;
    end loop;
    update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
    v_prows := v_prows + 1; v_classes := v_classes + v_n;
   end loop;
  end if;
 end loop;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = r.id and status <> 'cancelled') where id = r.id;
 -- PREREQ-MASTER-CALENDARS: the Prerequisite batch follows the PreReq master of its calendar
 if pb.id is not null and exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar) then
  v_pfill := public.prereq_batch_fill(pb.id, v_until);
  v_prows := v_prows + coalesce((v_pfill->>'units')::integer, 0); v_classes := v_classes + coalesce((v_pfill->>'classes')::integer, 0);
 end if;
 if pb.id is not null then
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = pb.id and status <> 'cancelled') where id = pb.id;
 end if;
 -- PARALLEL-BATCHES: parallel Regular / PreReq batches follow their source's new cycles
 declare v_par record;
 begin
  for v_par in select x.id from public.intake_batches x where x.parallel_of in (r.id, pb.id) and x.archived_at is null and coalesce(x.is_active, true) loop
   v_classes := v_classes + public.parallel_batch_mirror(v_par.id, current_date + 1);
  end loop;
 end;
 if v_rows + v_prows > 0 then
  perform public.lms_audit('intake_rolled_forward', 'cohort_group', g.id::text, null, null, jsonb_build_object('until', v_until, 'regularUnits', v_rows, 'prerequisiteUnits', v_prows, 'classes', v_classes));
 end if;
 return jsonb_build_object('until', v_until, 'units', v_rows, 'prerequisiteUnits', v_prows, 'classes', v_classes,
   'end', (select end_date from public.intake_batches where id = r.id));
end $function$;

drop function if exists public.group_batch_ensure(uuid, text);
create or replace function public.group_batch_ensure(p_group uuid, p_type text, p_trainer uuid DEFAULT NULL, p_room uuid DEFAULT NULL, p_start date DEFAULT NULL)
returns uuid
language plpgsql security definer set search_path = public, hr as $$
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
 if p_type = 'regular' and v_main is not null then v_id := public.batch_with_seat(v_main);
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
 if v_id is not null then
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
  r := public.cohort_create(g.course_id, g.calendar, greatest(coalesce(p_start, (now() at time zone public.institution_tz())::date), (now() at time zone public.institution_tz())::date), null,
   public.intake_batch_label(v_code, g.calendar, 'regular'), g.capacity, p_trainer, null);
  v_id := (r->>'cohortId')::uuid;
  update public.intake_batches set group_id = g.id, name = public.intake_batch_label(v_code, g.calendar, 'regular'),
    room_id = p_room, default_trainer_id = p_trainer where id = v_id;
  perform public.lms_audit('batch_made_for_student', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'room', p_room, 'trainer', p_trainer));
  perform public.intake_roll_forward(g.id);
 elsif p_type = 'regular' then
  -- every Regular batch is full: the next one, on the suggested week, with the picked trainer and room on every class
  v_sug := public.parallel_week_suggest(g.id, 'regular');
  select coalesce(jsonb_agg(w || jsonb_build_object('roomId', p_room, 'trainerId', p_trainer) order by n), '[]'::jsonb) into v_week
   from jsonb_array_elements(coalesce(v_sug->'week', '[]'::jsonb)) with ordinality a(w, n);
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  r := public.parallel_batch_add(g.id, 'regular', coalesce(nullif(v_sug->>'name', ''), public.intake_batch_label(v_code, g.calendar, 'regular') || ' – 2'), g.capacity, v_week);
  v_id := (r->>'batchId')::uuid;
  update public.intake_batches set room_id = p_room, default_trainer_id = p_trainer where id = v_id;
  perform public.lms_audit('batch_made_for_student', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'room', p_room, 'trainer', p_trainer, 'next', true));
 else
  -- the PreReq batch: its classes come with each student's PreReq run (prereq_run_ensure), booked with this trainer and room
  v_intake := public.course_bridge_intake(g.course_id, g.calendar);
  v_code2 := 'P' || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = 'prerequisite') + 1);
  while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code2)) loop v_code2 := v_code2 || 'b'; end loop;
  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id, room_id, default_trainer_id)
   values (v_intake, v_code2, public.intake_batch_label(v_code, g.calendar, 'prerequisite'), g.capacity, g.course_id, 'prerequisite', g.calendar, 'planned', auth.uid(), g.id, p_room, p_trainer)
   returning id into v_id;
  perform public.lms_audit('batch_made_for_student', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'room', p_room, 'trainer', p_trainer));
 end if;
 perform set_config('lms.batch_room_pick', '', true); perform set_config('lms.batch_trainer_pick', '', true);
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
 return v_id;
end $$;
revoke all on function public.group_batch_ensure(uuid, text, uuid, uuid, date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.intake_enrol_student(p_group uuid, p_student uuid, p_regular_from date DEFAULT NULL::date, p_prereq_from date DEFAULT NULL::date, p_study_reason text DEFAULT NULL::text, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
-- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
declare g public.cohort_groups; r public.intake_batches; e public.intake_enrolments; v_res jsonb; v_cal text; v_reason text; v_made boolean := false; v_axq jsonb; v_app uuid; v_napp integer;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): enrol and place in one step; application rule as rto_admin 'enrol'.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
 if r.id is null then
  -- BATCH-AT-FIRST-STUDENT: the intake's first Regular batch is made with this student, with the trainer and room its caller picked
  perform public.group_batch_ensure(g.id, 'regular', nullif(current_setting('lms.new_batch_trainer', true), '')::uuid,
    nullif(current_setting('lms.new_batch_room', true), '')::uuid, p_regular_from);
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
  if r.id is null then raise exception 'This intake has no Regular batch yet.' using errcode = 'P0002'; end if;
 end if;
 -- PARALLEL-BATCHES: the first Regular batch (the intake's, then its parallel ones) with a free seat
 declare v_seat uuid; v_auto jsonb;
 begin
  if p_regular_batch is not null then
   select x.id into v_seat from public.intake_batches x where x.id = p_regular_batch and (x.id = r.id or x.parallel_of = r.id) and x.archived_at is null;
   if v_seat is null then raise exception 'The chosen Regular batch is not a Regular batch of this intake.' using errcode = '22023'; end if;
   if not coalesce((select x.is_active from public.intake_batches x where x.id = v_seat), true) then
    raise exception 'The chosen Regular batch is disabled: set it Active first, or pick another batch.' using errcode = '22023';
   end if;
   if public.batch_allowed(v_seat) is not null and public.batch_filled(v_seat) >= public.batch_allowed(v_seat)
      and not exists (select 1 from public.course_prereq_units(g.course_id) pu where not public.student_unit_satisfied(p_student, g.course_id, pu.unit_id)) then
    -- AUTO-PARALLEL-BATCH: every Regular batch full and the rule on: the extra batch below
    if public.batch_with_seat(r.id) is null and public.parallel_batch_auto_on() then v_seat := null; else
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    raise exception 'The chosen Regular batch is full (% of % seats taken): pick another batch or give it more seats.', public.batch_filled(v_seat), public.batch_allowed(v_seat) using errcode = '23514';
    end if;
   end if;
  else
   v_seat := coalesce(public.batch_with_seat(r.id), case when exists (select 1 from public.course_prereq_units(g.course_id) pu
     where not public.student_unit_satisfied(p_student, g.course_id, pu.unit_id)) and coalesce(r.is_active, true) then r.id end);
  end if;
  -- AUTO-PARALLEL-BATCH (20261208110000): with lms.parallel_batch_auto on, a full intake gets an extra Regular batch (rooms and trainers filled) and the student goes there
  if v_seat is null and public.parallel_batch_auto_on() then
   v_auto := public.parallel_batch_auto_create(g.id, 'regular');
   if coalesce((v_auto->>'created')::boolean, false) then
    v_seat := (v_auto->>'batchId')::uuid;
    perform public.parallel_batch_auto_notify(g.id, v_auto);
   else
    raise exception 'Batch is full – review the suggested extra batch' using errcode = '23514', hint = 'parallel_batch_suggestion', detail = coalesce(v_auto->'suggestion', '{}'::jsonb)::text;
   end if;
  end if;
  if v_seat is null and nullif(current_setting('lms.new_batch_room', true), '') is not null then
   -- BATCH-AT-FIRST-STUDENT: every Regular batch is full: the next one is made with this student, with the picked trainer and room
   v_seat := public.group_batch_ensure(g.id, 'regular', nullif(current_setting('lms.new_batch_trainer', true), '')::uuid,
     nullif(current_setting('lms.new_batch_room', true), '')::uuid, p_regular_from);
  end if;
  if v_seat is null then
   raise exception 'Every Regular batch of this intake is full (% of % seats taken in %). Assign the student with a trainer and a room for the next batch, or give the batch more seats.',
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    public.batch_filled(r.id), public.batch_allowed(r.id), coalesce(r.name, r.code) using errcode = '23514';
  end if;
  if v_seat <> r.id then select * into r from public.intake_batches where id = v_seat; end if;
 end;

 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 if not public.rto_student_on_course(p_student, g.course_id) and not coalesce(public.cms_is_rto_manager(), false) then
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  raise exception 'This student has no application for this course. Add the application first (an RTO Manager can enrol directly).' using errcode = '22023';
 end if;
 -- rule-policy: technical enrol-links-application 2026-12-07 owner (ENROL-LINKS-APPLICATION): the open application for this course is stored on the Qualification; two are refused; no configurable value.
 select count(*), (array_agg(a.id order by a.created_at desc))[1] into v_napp, v_app from public.enrollment_applications a
  where a.student_id = p_student and not coalesce((select s.is_final from public.application_statuses s where s.value = a.status), false)
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    and exists (select 1 from public.enrollment_application_courses ac where ac.application_id = a.id and ac.course_id = g.course_id);
 if v_napp > 1 then
  raise exception 'This student has % open applications for this course: withdraw the extra one, or use Re-add to intake on the student page to choose the application.', v_napp using errcode = '22023';
 end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 if exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id join public.cohort_groups q on q.id = b.group_id and q.archived_at is null
            -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
            where x.student_id = p_student and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null) then
  raise exception 'This student is already in an intake.' using errcode = '23505';
 end if;
 -- REGULAR-AFTER-PREREQ: the Regular units start once the chosen PreReq run (all its units) has finished
 if p_regular_from is not null and p_prereq_from is not null and p_regular_from <= coalesce((select max(u.end_date) from public.intake_batch_units u
      join public.intake_batches pb on pb.id = u.batch_id
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     where pb.group_id = g.id and pb.cohort_type = 'prerequisite' and pb.archived_at is null and u.status <> 'cancelled'
       and coalesce(u.cycle::text, u.start_date::text) = (select coalesce(u2.cycle::text, u2.start_date::text) from public.intake_batch_units u2
             -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
             where u2.batch_id = pb.id and u2.start_date = p_prereq_from and u2.status <> 'cancelled' limit 1)), p_prereq_from) then
  raise exception 'The Regular batch starts once the PreReq batch has finished: choose a Regular start after the PreReq end.' using errcode = '22023';
 end if;
 v_cal := lower(coalesce(g.calendar, 'coe'));
 select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
   and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
 if e.id is not null and lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) <> v_cal then
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  raise exception 'This student studies on the % calendar: enrol them from the % side of this intake.',
   upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')), upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) using errcode = '23514';
 end if;
 -- STUDY-REASON-AT-ASSIGN: the study reason chosen on the card (an AVETMISS code from the list) is saved as the student's main study reason
 -- (student_apply_details, as the application form saves it); the enrolment takes it from there (intake_enrolments_avetmiss_required).
 if nullif(btrim(coalesce(p_study_reason, '')), '') is not null then
  v_reason := public.avetmiss_code('study_reason', p_study_reason);
  if v_reason is null then raise exception 'Choose the study reason from the list.' using errcode = '23514'; end if;
  perform public.student_apply_details(p_student, jsonb_build_object('study_reason', v_reason), null);
 end if;
 perform set_config('rto.carry_over_planning', 'on', true); -- the system places this student (batch_enrolments_auto_only), as cohort_add_member does
 if e.id is null then
  perform public.rto_admin('enrol', jsonb_build_object('intakeId', r.intake_id,
    'students', jsonb_build_array(jsonb_build_object('id', p_student, 'type', case when v_cal = 'voe' then 'VoE' else 'CoE' end))));
  select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
    and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  if e.id is null then raise exception 'The enrolment was not made.' using errcode = 'P0002'; end if;
  v_made := true;
  -- the scheduler placed the new enrolment by itself when it was made: the intake places it instead, from the chosen starts
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  update public.batch_allocations set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: placed from the intake'
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   where enrolment_id = e.id and allocation_status = 'active';
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  update public.scheduling_exceptions set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Placed from the intake'
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   where enrolment_id = e.id and status = 'open' and auth.uid() is not null;
 end if;
 if p_prereq_batch is not null then
  if not exists (select 1 from public.intake_batches x join public.intake_batches s on s.group_id = g.id and s.cohort_type = 'prerequisite' and s.archived_at is null
                  where x.id = p_prereq_batch and (x.id = s.id or x.parallel_of = s.id) and x.archived_at is null) then
   raise exception 'The chosen PreReq batch is not a PreReq batch of this intake.' using errcode = '22023';
  end if;
  if not coalesce((select x.is_active from public.intake_batches x where x.id = p_prereq_batch), true) then
   raise exception 'The chosen PreReq batch is disabled: set it Active first, or pick another batch.' using errcode = '22023';
  end if;
  if public.batch_allowed(p_prereq_batch) is not null and public.batch_filled(p_prereq_batch) >= public.batch_allowed(p_prereq_batch) then
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   raise exception 'The chosen PreReq batch is full (% of % seats taken): pick another batch or give it more seats.', public.batch_filled(p_prereq_batch), public.batch_allowed(p_prereq_batch) using errcode = '23514';
  end if;
 end if;
 if v_app is not null and e.application_id is null then
  update public.intake_enrolments set application_id = v_app where id = e.id;
  e.application_id := v_app;
 end if;
 perform set_config('lms.join_prereq_batch', coalesce(p_prereq_batch::text, ''), true);
 perform set_config('lms.join_regular_from', coalesce(p_regular_from::text, ''), true);
 perform set_config('lms.join_prereq_from', coalesce(p_prereq_from::text, ''), true);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 v_res := public.cohort_add_member(r.id, e.id, 'home', null, 'Enrolled from the intake');
 perform set_config('lms.join_regular_from', '', true);
 perform set_config('lms.join_prereq_from', '', true);
 perform set_config('lms.join_prereq_batch', '', true);
 -- AXCELERATE-START-SOURCE (20261205190000): aXcelerate's start date for a student In Progress there (after the placement), and its link
 if v_made then
  v_axq := public.axcelerate_qualification_for(p_student, g.course_id);
  if v_axq is not null then
   if public.axcelerate_apply_start(e.id, (v_axq->>'start')::date, v_axq->>'ax', auth.uid()) then
    v_res := v_res || jsonb_build_object('axcelerateStart', v_axq->>'start');
   end if;
   -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
   update public.axcelerate_links x set target_table = 'public.intake_enrolments', target_id = e.id::text
    where x.id = (v_axq->>'linkId')::uuid and not exists (select 1 from public.intake_enrolments y where y.id::text = x.target_id);
  end if;
 end if;
 if e.application_id is not null then perform public.qualification_sync_application(e.application_id); end if;
 return v_res || jsonb_build_object('enrolmentId', e.id, 'cohortId', r.id, 'calendar', v_cal, 'applicationId', e.application_id);
end $function$;

-- 5. placement (Assign): the old functions keep their work; the new ones make the batch when the intake has none with a seat
alter function public.placement_plan(uuid, uuid, date, date, uuid, uuid) rename to placement_plan_core;
alter function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) rename to placement_save_core;
revoke all on function public.placement_plan_core(uuid, uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function public.placement_save_core(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;

-- what an intake has for a student not yet in it: its Regular batch (and one with a free seat), its PreReq batch, whether PreReq is needed
create or replace function public.placement_batches(p_group uuid, p_student uuid)
returns table (in_group boolean, regular uuid, regular_seat uuid, prereq uuid, needs_prereq boolean)
language sql stable security definer set search_path = public as $$
 with g as (select * from public.cohort_groups where id = p_group),
 m as (select (select x.id from public.intake_batches x, g where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null
          order by x.start_date nulls last, x.created_at limit 1) as main)
 select
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  exists (select 1 from public.intake_enrolments e join public.intake_batches b on b.id = e.home_cohort_id, g
           -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): a student already in the intake keeps the old placement; no configurable value.
           where e.student_id = p_student and e.course_id = g.course_id and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')
             and coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) = g.id),
  (select x.id from public.intake_batches x, m where (x.id = m.main or x.parallel_of = m.main) and x.archived_at is null
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    order by coalesce(x.is_active, true) desc, (x.id = m.main) desc, x.created_at limit 1),
  (select public.batch_with_seat(m.main) from m where m.main is not null),
  (select x.id from public.intake_batches x, g where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null
    order by coalesce(x.is_active, true) desc, x.sort, x.code limit 1),
  exists (select 1 from g, public.course_prereq_units(g.course_id) pu where not public.student_unit_satisfied(p_student, g.course_id, pu.unit_id))
 from g;
$$;
revoke all on function public.placement_batches(uuid, uuid) from public, anon, authenticated;

create or replace function public.placement_plan(p_group uuid, p_student uuid, p_prereq_start date DEFAULT NULL::date, p_regular_start date DEFAULT NULL::date, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'hr'
AS $function$
declare pb record; v jsonb; v_new_reg boolean; v_new_pre boolean; v_reg uuid := p_regular_batch; v_pre uuid := p_prereq_batch;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into pb from public.placement_batches(p_group, p_student);
 if coalesce(pb.in_group, true) then
  return public.placement_plan_core(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch);
 end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): a new Regular batch when the intake has none, or none with a seat for a student without PreReq; no configurable value.
 v_new_reg := v_reg is null and (pb.regular is null or (pb.regular_seat is null and not pb.needs_prereq and not exists (
   select 1 from public.intake_batches x where x.id = pb.regular and not coalesce(x.is_active, true))));
 v_new_pre := v_pre is null and pb.needs_prereq and pb.prereq is null;
 if not v_new_reg and not v_new_pre then
  return public.placement_plan_core(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch);
 end if;
 -- the placement is worked out on the batch it would get, made and undone here (nothing is kept; no trainer / room yet)
 begin
  perform set_config('lms.batch_preview', 'on', true);
  if v_new_reg then v_reg := public.group_batch_ensure(p_group, 'regular', null, null, p_regular_start); end if;
  if v_new_pre then v_pre := public.group_batch_ensure(p_group, 'prerequisite', null, null, null); end if;
  v := public.placement_plan_core(p_group, p_student, p_prereq_start, p_regular_start, v_reg, v_pre);
  raise exception using errcode = 'SKB01', message = 'placement preview';
 exception when sqlstate 'SKB01' then null;
 end;
 perform set_config('lms.batch_preview', '', true);
 if v_new_reg then v := jsonb_set(v, '{regular}', (v->'regular') || jsonb_build_object('batchId', null, 'new', true, 'next', pb.regular is not null)); end if;
 if v_new_pre then v := jsonb_set(v, '{prereq}', (v->'prereq') || jsonb_build_object('batchId', null, 'new', true, 'existing', null)); end if;
 return v || jsonb_build_object('newBatch', true, 'newRegular', v_new_reg, 'newPrereq', v_new_pre);
end $function$;
grant execute on function public.placement_plan(uuid, uuid, date, date, uuid, uuid) to authenticated, service_role;

create or replace function public.placement_save(p_group uuid, p_student uuid, p_prereq_start date DEFAULT NULL::date, p_regular_start date DEFAULT NULL::date, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid, p_prereq_room uuid DEFAULT NULL::uuid, p_prereq_trainer uuid DEFAULT NULL::uuid, p_regular_room uuid DEFAULT NULL::uuid, p_regular_trainer uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'hr'
AS $function$
declare pb record; v_reg uuid := p_regular_batch; v_pre uuid := p_prereq_batch; v_made jsonb := '[]'::jsonb; v_new_reg boolean := false; v_new_pre boolean := false; v jsonb; v_sync text := coalesce(current_setting('lms.master_sync', true), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into pb from public.placement_batches(p_group, p_student);
 if not coalesce(pb.in_group, true) then
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): as placement_plan: a new Regular batch when none has a seat; no configurable value.
  v_new_reg := v_reg is null and (pb.regular is null or (pb.regular_seat is null and not pb.needs_prereq and not exists (
    select 1 from public.intake_batches x where x.id = pb.regular and not coalesce(x.is_active, true))));
  v_new_pre := v_pre is null and pb.needs_prereq and pb.prereq is null;
  -- BATCH-AT-FIRST-STUDENT: the batch is made now, for this student, with the picked trainer and room
  if v_new_reg then
   v_reg := public.group_batch_ensure(p_group, 'regular', p_regular_trainer, p_regular_room, p_regular_start); v_made := v_made || to_jsonb('regular'::text);
  elsif v_reg is null and pb.regular is not null and not exists (select 1 from public.intake_batches x where x.id = pb.regular and coalesce(x.is_active, true)) then
   v_reg := public.group_batch_ensure(p_group, 'regular', p_regular_trainer, p_regular_room, p_regular_start); -- brought back (Activate)
  end if;
  if v_new_pre then
   v_pre := public.group_batch_ensure(p_group, 'prerequisite', p_prereq_trainer, p_prereq_room, null); v_made := v_made || to_jsonb('prerequisite'::text);
  end if;
 end if;
 v := public.placement_save_core(p_group, p_student, p_prereq_start, p_regular_start, v_reg, v_pre, p_prereq_room, p_prereq_trainer,
   p_regular_room, p_regular_trainer, p_reason, p_override_reason);
 -- a new batch is booked hard: every class of it gets the picked room and trainer, a busy one is refused (class_sessions_no_clash)
 if v_new_pre then
  perform set_config('lms.master_sync', 'on', true);
  update public.intake_batches set room_id = p_prereq_room, default_trainer_id = p_prereq_trainer
   where id = v_pre and (room_id is distinct from p_prereq_room or default_trainer_id is distinct from p_prereq_trainer);
  update public.class_sessions set room_id = coalesce(room_id, p_prereq_room), trainer_id = coalesce(trainer_id, p_prereq_trainer), resources_manual = true
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   where batch_id = v_pre and status <> 'cancelled' and (room_id is null or trainer_id is null);
 end if;
 if v_new_reg then
  perform set_config('lms.master_sync', 'on', true);
  -- the batch keeps the trainer and room picked for it (the placement itself leaves a waiting student's batch unbooked)
  update public.intake_batches set room_id = p_regular_room, default_trainer_id = p_regular_trainer
   where id = v_reg and (room_id is distinct from p_regular_room or default_trainer_id is distinct from p_regular_trainer);
  update public.class_sessions set room_id = coalesce(room_id, p_regular_room), trainer_id = coalesce(trainer_id, p_regular_trainer), resources_manual = true
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   where batch_id = v_reg and status <> 'cancelled' and (room_id is null or trainer_id is null);
 end if;
 perform set_config('lms.master_sync', v_sync, true);
 return v || jsonb_build_object('batchesMade', v_made);
end $function$;
grant execute on function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) to authenticated, service_role;

-- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
CREATE OR REPLACE FUNCTION public.placement_resource_options(p_course text, p_slots jsonb, p_seats integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_n integer; v_cur_room uuid; v_cur_tr uuid; v_first record; v_rooms jsonb; v_trs jsonb; v_seats integer := greatest(coalesce(p_seats, 1), 1); v_linked uuid[] := '{}';
begin
 create temp table if not exists pd_slots (id uuid, d date, s time, e time, typ text, room uuid, trainer uuid) on commit drop;
 truncate pd_slots;
 insert into pd_slots select nullif(j->>'id', '')::uuid, (j->>'date')::date, (j->>'start')::time, (j->>'end')::time, coalesce(j->>'type', 'theory'),
   nullif(j->>'room', '')::uuid, nullif(j->>'trainer', '')::uuid
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) j where (j->>'date') is not null order by (j->>'date')::date, (j->>'start')::time limit 40;
 select count(*) into v_n from pd_slots;
 select room into v_cur_room from pd_slots where room is not null group by room order by count(*) desc limit 1;
 select trainer into v_cur_tr from pd_slots where trainer is not null group by trainer order by count(*) desc limit 1;
 select * into v_first from pd_slots order by d, s limit 1;
 if v_first.d is not null and p_course is not null then
  select coalesce(array_agg((j->>'roomId')::uuid), '{}') into v_linked
    from jsonb_array_elements(coalesce(public.course_room_candidates_x(p_course, v_first.typ, v_first.d, v_first.s, v_first.e, v_seats), '[]'::jsonb)) j;
 end if;
 select coalesce(jsonb_agg(r order by (r->>'busy')::int, (r->>'current')::boolean desc, (r->>'linked')::boolean desc, r->>'name'), '[]'::jsonb) into v_rooms from (
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   select jsonb_build_object('id', c.id, 'name', c.name, 'seats', c.capacity, 'courseRoom', exists (select 1 from public.course_default_rooms d3 where d3.course_id = p_course and d3.room_id = c.id and d3.status = 'confirmed'), 'linked', c.id = any (v_linked), 'current', c.id = v_cur_room,
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     'busy', case when c.capacity is not null and c.capacity < v_seats then v_n else
       (select count(*) from pd_slots t where t.room is distinct from c.id and public.room_busy_reason(c.id, t.d, t.s, t.e, t.id) is not null) end,
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     'reason', coalesce(case when c.capacity is not null and c.capacity < v_seats then 'Too small (' || c.capacity || ' seats)' end,
       (select public.room_busy_reason(c.id, t.d, t.s, t.e, t.id) from pd_slots t where t.room is distinct from c.id
          and public.room_busy_reason(c.id, t.d, t.s, t.e, t.id) is not null order by t.d, t.s limit 1))) r
     from public.classrooms c where c.is_active
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): only the course's Rooms tab with enough seats (and the room the classes have now); no configurable value.
     and (c.id = v_cur_room or (exists (select 1 from public.course_default_rooms d4 where d4.course_id = p_course and d4.room_id = c.id and d4.status = 'confirmed')
          and (c.capacity is null or c.capacity >= v_seats)))) z;
 select coalesce(jsonb_agg(r order by (r->>'busy')::int, (r->>'current')::boolean desc, (r->>'courseTrainer')::boolean desc, (r->>'main')::boolean desc, r->>'name'), '[]'::jsonb) into v_trs from (
   select jsonb_build_object('id', p.id, 'name', btrim(concat_ws(' ', p.first_name, p.last_name)), 'courseTrainer', ct.staff_id is not null,
     'main', coalesce(ct.is_main, false), 'current', p.id = v_cur_tr,
     'busy', (select count(*) from pd_slots t where t.trainer is distinct from p.id and public.trainer_busy_reason(p.id, t.d, t.s, t.e, t.id) is not null),
     'reason', (select public.trainer_busy_reason(p.id, t.d, t.s, t.e, t.id) from pd_slots t where t.trainer is distinct from p.id
          and public.trainer_busy_reason(p.id, t.d, t.s, t.e, t.id) is not null order by t.d, t.s limit 1)) r
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     from hr.staff_profiles p left join public.course_trainers ct on ct.staff_id = p.id and ct.course_id = p_course and ct.status = 'confirmed'
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    where p.status = 'active' and ct.staff_id is not null) z;
 return jsonb_build_object('classes', v_n, 'currentRoom', v_cur_room, 'currentTrainer', v_cur_tr,
   'proposedRoom', (select (r->>'id')::uuid from jsonb_array_elements(v_rooms) r where (r->>'busy')::int = 0 and v_n > 0 and (r->>'courseRoom')::boolean
                     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
                     order by (r->>'current')::boolean desc, (r->>'linked')::boolean desc, r->>'name' limit 1),
   'proposedTrainer', (select (r->>'id')::uuid from jsonb_array_elements(v_trs) r where (r->>'busy')::int = 0 and v_n > 0
                        and (r->>'courseTrainer')::boolean
                        -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
                        order by (r->>'current')::boolean desc, (r->>'main')::boolean desc, r->>'name' limit 1),
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   'noCourseRoom', not exists (select 1 from public.course_default_rooms d3 join public.classrooms r3 on r3.id = d3.room_id and r3.is_active where d3.course_id = p_course and d3.status = 'confirmed'),
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   'noCourseTrainer', not exists (select 1 from public.course_trainers ct where ct.course_id = p_course and ct.status = 'confirmed'),
   'rooms', v_rooms, 'trainers', v_trs);
end $function$;

CREATE OR REPLACE FUNCTION public.intake_enrol_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_today date := (now() at time zone public.institution_tz())::date;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): who is not assigned and the next starts; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'canDirect', coalesce(public.cms_is_rto_manager(), false),
  'students', coalesce((select jsonb_agg(jsonb_build_object('studentId', s.id, 'name', s.full_name, 'number', s.student_number,
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      'calendar', coalesce((select lower(ci.study_load) from public.intake_enrolments x join public.course_intakes ci on ci.id = x.intake_id
                             -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
                             where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
                             order by x.status_changed_at desc nulls last limit 1),
                           -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
                           case when s.residency_status = 'international' then 'coe' else 'voe' end),
      'courses', coalesce((select jsonb_agg(distinct k.course_id) from (
          select ac.course_id from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id where a.student_id = s.id
          -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
          union select x.course_id from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
          -- ASSIGN-COURSE-FROM-AXCELERATE: the course of the student's aXcelerate qualification whose import has not gone through yet
          union select c.id from public.axcelerate_import_errors ie
            join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
            join public.cms_courses c on c.code = ie.raw->>'CODE'
           where ie.entity = 'qualification' and ie.resolved_at is null) k
         where k.course_id is not null
           -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
           and not exists (select 1 from public.intake_enrolments f where f.student_id = s.id and f.course_id = k.course_id and f.status not in ('tentative', 'active', 'deferred', 'suspended'))), '[]'::jsonb),
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      'applications', coalesce((select jsonb_agg(distinct ac.course_id) from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
                                where a.student_id = s.id and ac.course_id is not null), '[]'::jsonb),
      'chosen', coalesce((select jsonb_object_agg(z.course_id, z.v) from (
          select distinct on (ac.course_id) ac.course_id, jsonb_build_object(
            'calendar', (select lower(i.study_load) from public.course_intakes i where i.id = ac.intake_id),
            'start', nullif(public.application_values(a.id)->>'intake_join_date', ''),
            'prereq', nullif(public.application_values(a.id)->>'prereq_join_date', '')) v
          from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
          where a.student_id = s.id and ac.course_id is not null order by ac.course_id, a.created_at desc) z), '{}'::jsonb),
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      'fromAxcelerate', coalesce((select jsonb_agg(distinct jsonb_build_object('code', ie.raw->>'CODE', 'status', ie.raw->>'STATUS', 'start', left(ie.raw->>'STARTDATE', 10)))
        from public.axcelerate_import_errors ie join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
        where ie.entity = 'qualification' and ie.resolved_at is null), '[]'::jsonb),
      -- what the enrolment needs first (AVETMISS, as intake_enrolments_avetmiss_required checks it)
      'missing', to_jsonb(public.avetmiss_student_missing(s.id)
        || case when public.avetmiss_code('study_reason', s.details->>'study_reason') is null
                 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
                 and not exists (select 1 from public.enrollment_applications a where a.student_id = s.id
                                 and public.avetmiss_code('study_reason', a.data #>> '{values,study_reason}') is not null)
                 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
                 and not exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.study_reason_code is not null
                                 and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
                then array['study reason'] else array[]::text[] end
        -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
        || case when s.residency_status is null then array['residency status'] else array[]::text[] end))
     order by s.full_name)
    from public.enrollment_students s
    where s.archived_at is null
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      and not exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id
                      join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
                      where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
      -- a student who finished, withdrew or left every course they had is not waiting for an intake
      -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
      and (not exists (select 1 from public.intake_enrolments f where f.student_id = s.id)
           -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
           or exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null))), '[]'::jsonb),
  'sides', coalesce((select jsonb_agg(jsonb_build_object('groupId', g.id, 'courseId', g.course_id, 'calendar', lower(g.calendar),
      'regularStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d) from (
          select u.start_date d, string_agg(cu.code, ', ' order by cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
          where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= v_today group by u.start_date
          union all
          -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): no batch yet: the master calendar's unit starts; no configurable value.
          select m.start_date d, string_agg(cu.code, ', ' order by cu.code) units from (
            select c.unit_id, c.start_date from public.course_coe_units c where lower(g.calendar) = 'coe' and c.course_id = g.course_id
            union all select v.unit_id, v.start_date from public.course_voe_units v where lower(g.calendar) = 'voe' and v.course_id = g.course_id) m
           join public.cms_course_units cu on cu.id = m.unit_id
          where r.id is null and m.start_date >= v_today group by m.start_date
          -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
          order by 1 limit 60) t), '[]'::jsonb),
      'prereqStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'end', t.e, 'units', t.units, 'target', t.target) order by t.d) from (
          select x.target, x.d, x.e, x.units from public.prereq_plan_runs(g.course_id, g.calendar, r.id, 8) x where p.id is not null or exists (select 1 from public.course_prereq_units(g.course_id)) order by x.target /* PREREQ-ON-DEMAND: the planned runs; UNIT-WEEK-ALIGN: the run of each Regular start (target) */) t), '[]'::jsonb),
      'hasPrereq', exists (select 1 from public.course_prereq_units(g.course_id)))
     order by g.course_id, g.calendar)
    from public.cohort_groups g
    -- BATCH-AT-FIRST-STUDENT: an intake side without a batch yet is offered too (its batch is made with the first student assigned)
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.start_date limit 1) p on true
    where g.archived_at is null), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.imported_place(p_enrolment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
declare v_setup jsonb; e public.intake_enrolments; v_group uuid; v_regular uuid; v_prereq uuid; u record; v_target uuid; v_placed integer := 0; v_kept integer := 0; v_flag integer := 0; v_done integer := 0;
begin
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 if e.status not in ('tentative', 'active') or e.archived_at is not null or e.home_cohort_id is not null then
  return jsonb_build_object('skipped', true, 'reason', case when e.home_cohort_id is not null then 'has a home cohort' else 'not tentative or in progress' end);
 end if;
 if not exists (select 1 from public.axcelerate_links l where l.entity = 'qualification' and l.target_id = e.id::text) then
  return jsonb_build_object('skipped', true, 'reason', 'not imported');
 end if;
 -- IMPORT-SETUP-GATE: no Imported intake until the course's setup matches its master calendar
 v_setup := public.course_import_setup(e.course_id, public.enrolment_calendar(e.id));
 if not (v_setup->>'ready')::boolean then
  return jsonb_build_object('skipped', true, 'waiting', 'setup', 'courseId', e.course_id, 'reason', 'Finish the course setup first: ' || array_to_string(array(select jsonb_array_elements_text(v_setup->'steps')), '; '), 'setup', v_setup);
 end if;
 v_group := public.imported_cohort_for(e.course_id, public.enrolment_calendar(e.id));
 select id into v_regular from public.intake_batches where group_id = v_group and cohort_type = 'regular' and archived_at is null;
 if v_regular is null then
  -- BATCH-AT-FIRST-STUDENT: the intake gets its batch with its first student assigned (trainer and room picked then)
  return jsonb_build_object('skipped', true, 'waiting', 'batch', 'groupId', v_group,
    'reason', 'This intake has no batch yet: assign its first student on Cohorts (pick the trainer and the room), then import again.');
 end if;
 select id into v_prereq from public.intake_batches where group_id = v_group and cohort_type = 'prerequisite' and archived_at is null;
 perform set_config('rto.carry_over_planning', 'on', true);
 update public.intake_enrolments set home_cohort_id = v_regular where id = e.id;
 -- ONE-INTAKE: the student's other home memberships (e.g. the aXcelerate class) end here; they stay as history.
 update public.batch_students set archived_at = now(), archive_reason = 'Moved to the Imported intake', left_on = current_date
  where enrolment_id = e.id and unit_id is null and archived_at is null and batch_id <> v_regular;
 insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (e.id, v_regular, null, 'home', current_date);
 for u in select cu.id, cu.code, exists (select 1 from public.course_prereq_units(e.course_id) p where p.unit_id = cu.id) as prereq
   from public.cms_course_units cu where cu.course_id = e.course_id and cu.archived_at is null order by coalesce(cu.sort, 9999), cu.code loop
  if public.student_unit_satisfied(e.student_id, e.course_id, u.id) then v_done := v_done + 1; continue; end if;
  -- a unit running now in the student's aXcelerate class stays there
  if exists (select 1 from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     where a.enrolment_id = e.id and a.unit_id = u.id and a.allocation_status = 'active' and b.start_date <= current_date and b.end_date >= current_date) then
   v_kept := v_kept + 1; continue;
  end if;
  v_target := null;
  select b.id into v_target from public.intake_batch_units b
   where b.batch_id = case when u.prereq and v_prereq is not null then v_prereq else v_regular end
     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
     and b.unit_id = u.id and b.status in ('planned', 'open') and b.end_date >= current_date
   order by b.start_date limit 1;
  if v_target is null and u.prereq and v_prereq is not null then
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   select b.id into v_target from public.intake_batch_units b where b.batch_id = v_regular and b.unit_id = u.id and b.status in ('planned', 'open') and b.end_date >= current_date limit 1;
  end if;
  if v_target is not null then
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   if not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.batch_id = v_target and a.allocation_status in ('active', 'suspended')) then
    perform public.batch_move_student(e.id, v_target, 'Imported from aXcelerate: follows the Imported intake', false);
   end if;
   v_placed := v_placed + 1;
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  elsif not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = e.id and x.unit_id = u.id and x.status = 'open') then
   insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail)
   values (e.id, u.id, case when u.prereq then 'no_prerequisite_batch' else 'no_catchup_batch' end,
     jsonb_build_object('unit', u.code, 'reason', 'Imported from aXcelerate: the Imported intake has already run this unit'));
   v_flag := v_flag + 1;
  end if;
 end loop;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 perform public.lms_audit('imported_placed', 'enrolment', e.id::text, null, null,
   jsonb_build_object('group', v_group, 'finished', v_done, 'keptInClass', v_kept, 'placed', v_placed, 'catchUp', v_flag));
 return jsonb_build_object('groupId', v_group, 'finished', v_done, 'keptInClass', v_kept, 'placed', v_placed, 'catchUp', v_flag);
end $function$;

-- 6. the empty batches on file: archived, their future classes removed (batches with students, attendance or allocations untouched)
create or replace function public.batches_archive_empty() returns integer
language plpgsql security definer set search_path = public as $$
declare b record; n integer := 0;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
 for b in select x.id, x.cohort_type from public.intake_batches x where x.archived_at is null
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the Regular / PreReq batches of an intake side, as the guard; no configurable value.
   and coalesce(x.cohort_type, 'regular') in ('regular', 'prerequisite') and (x.group_id is not null or x.parallel_of is not null)
   and not public.batch_has_students(x.id)
   -- a main batch whose extra (parallel) batches still run stays: they follow it (PARALLEL-FOLLOW-MASTER) and the next batch is made from it
   and not exists (select 1 from public.intake_batches p where p.parallel_of = x.id and p.archived_at is null)
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
   and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = x.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
   -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): an empty batch has no student, attendance or allocation; no configurable value.
   and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended', 'completed'))
   and not exists (select 1 from public.lms_attendance_register r where r.batch_id = x.id) loop
  if exists (select 1 from public.intake_batches x where x.id = b.id and coalesce(x.is_active, true)) then
   perform public.batch_off_when_empty(b.id);
  end if;
  delete from public.class_sessions_on_hold where batch_id = b.id;
  begin
   delete from public.class_sessions s where s.batch_id = b.id and s.session_date >= public.course_intake_today()
    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
    and not exists (select 1 from public.lms_attendance_register a where a.class_date = s.session_date and (a.batch_id = s.batch_id or a.unit_batch_id = s.unit_batch_id));
  exception when foreign_key_violation then null; -- a class something else points at stays (it is not shown: the batch is archived)
  end;
  update public.intake_batches set archived_at = now() where id = b.id;
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_archived_no_students', 'cohort', b.id::text,
   jsonb_build_object('why', 'BATCH-AT-FIRST-STUDENT', 'type', b.cohort_type));
  n := n + 1;
 end loop;
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
 return n;
end $$;
revoke all on function public.batches_archive_empty() from public, anon, authenticated;
select public.batches_archive_empty();

commit;
