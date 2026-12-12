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
--  8. NO-SHARING (owner 2026-12-11: "we allow a batch only when a student is coming, so no need of sharing; if someone is busy means busy"):
--     a class is never on hold (class_session_soft_x is always false), so every class of a batch keeps its room and trainer, even in a
--     unit block with no student yet (RESOURCES-FOLLOW-STUDENTS release is gone). placement_book refuses a busy room or trainer (23P01)
--     instead of booking with a warning; batch_soft_sync keeps the batch's room / trainer. Classes on hold now are booked again from
--     their batch's room / trainer where free (batch_soft_sync); a class whose room or trainer is busy stays without it for staff.
--  9. STUDENT-HOLDS-RESOURCES (owner 2026-12-11: "student can't exist without batch ... as long as a student is attached to the batch we
--     have allocation, if not, no"): the rule is per batch. A batch with a student attached (a member, a home enrolment or an active
--     allocation) holds its room and trainer on every class; a batch with none holds nothing. A deferred check (23514) refuses, at the end
--     of the change, a room or trainer on a future class, a weekly class time or the batch itself while the batch has no student, so
--     making a batch and assigning its first student in one change still works (catch-up included). When the last student leaves
--     (batch_off_when_empty) the classes that stay and the batch let their room and trainer go. Weekly times / batches on file with no
--     student lose theirs (the hosted probe lists them).
-- 10. ACTIVE-OR-DEFERRED (owner 2026-12-11: "student can be attach to batch with deffered or active status only" ... "Yes only 2 status"):
--     a student is attached to a batch only while their enrolment is Active or Deferred (batch_holds_resources, the one rule used by the
--     guard, the resource check and batch_off_when_empty). Tentative, Suspended, Withdrawn or Completed students hold no room or trainer:
--     when the last Active / Deferred student leaves, the batch lets its room and trainer go (it stays, with its history, while other
--     students are on it, and is turned off when none is left, as before). A student can be put in a batch (member or home batch) only
--     while Active or Deferred (23514). Unit allocations of other students stay as they are but hold nothing.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed; every class of a new batch has its room from the start.
begin;

-- the anchor helper for the changes below (this session only)
create function pg_temp.baf_patch(d text, a text, b text, what text) returns text language plpgsql as $h$
declare n integer := (length(d) - length(replace(d, a, ''))) / greatest(length(a), 1);
begin
 if n <> 1 then raise exception 'BATCH-AT-FIRST-STUDENT anchor % matched % times', what, n; end if;
 return replace(d, a, b);
end $h$;

-- the one rule (STUDENT-HOLDS-RESOURCES, ACTIVE-OR-DEFERRED): a batch has a student while an Active or Deferred enrolment is on it
create or replace function public.batch_holds_resources(p_batch uuid) returns boolean
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): only an active or deferred student is attached to a batch (owner: "only 2 status"); no configurable value.
 select exists (select 1 from public.batch_students s join public.intake_enrolments e on e.id = s.enrolment_id
                where s.batch_id = p_batch and s.archived_at is null and s.left_on is null and e.archived_at is null and e.status in ('active', 'deferred'))
  -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): only an active or deferred student is attached to a batch (owner: "only 2 status"); no configurable value.
  or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = p_batch and e.archived_at is null and e.status in ('active', 'deferred'))
  -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): only an active or deferred student is attached to a batch (owner: "only 2 status"); no configurable value.
  or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_enrolments e on e.id = a.enrolment_id
              where u.batch_id = p_batch and a.allocation_status = 'active' and e.archived_at is null and e.status in ('active', 'deferred'));
$$;
revoke all on function public.batch_holds_resources(uuid) from public, anon;
grant execute on function public.batch_holds_resources(uuid) to authenticated, service_role;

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
 if public.batch_holds_resources(b.id) then
  return null;
 end if;
 raise exception 'A batch is made only with an Active or Deferred student in it: assign the student on Cohorts (pick the trainer and the room) and their batch is made for them.'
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

-- intake_batch_fill: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.intake_batch_fill()'::regprocedure);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E'    new.batch_id := public.intake_default_batch(new.intake_id);', E'    if tg_table_name = ''intake_class_times'' then return new; end if; -- BATCH-AT-FIRST-STUDENT: the weekly class pattern has no batch\n    new.batch_id := public.intake_default_batch(new.intake_id);', E'intake_batch_fill fill');
 execute d;
end $p$;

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

-- course_setup_gaps: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.course_setup_gaps(text)'::regprocedure);
 d := pg_temp.baf_patch(d, E'    if i.id is null or coalesce(i.status, ''open'') in (''closed'', ''draft'') or coalesce(i.wizard_pending, false)\n       or not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then', E'    -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the weekly class pattern (days and times) is enough; no trainer or room; no configurable value.\n    if not exists (select 1 from public.course_master_weeks m where m.course_id = p_course and m.calendar = v_cal)\n       and (i.id is null or coalesce(i.status, ''open'') in (''closed'', ''draft'') or coalesce(i.wizard_pending, false)\n       or not exists (select 1 from public.intake_class_times t where t.intake_id = i.id)) then', E'course_setup_gaps gaps');
 d := pg_temp.baf_patch(d, E'format(''Save the %s batch week (its days and times).'', v_label)', E'format(''Save the %s weekly class pattern (its days and times).'', v_label)', E'course_setup_gaps gaps2');
 execute d;
end $p$;

-- course_go_live: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.course_go_live(text)'::regprocedure);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E'format(''Save the %s batch week (its days and times).'', v_label)', E'format(''Save the %s weekly class pattern (its days and times).'', v_label)', E'course_go_live gl1');
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E'format(''The %s batch week has no class times: open the %s batch and save its week.'', v_label, v_label)', E'format(''The %s weekly class pattern has no class times: save its days and times in the course setup.'', v_label)', E'course_go_live gl2');
 d := pg_temp.baf_patch(d, E'format(''The %s intake and its batches were not created: finish the wizard again, or press Create on Cohort / Intake.'', v_label)', E'format(''The %s intake was not created: finish the wizard again, or press Create on Cohort / Intake (its batches come with the first student assigned).'', v_label)', E'course_go_live gl3');
 execute d;
end $p$;

-- intake_onboard: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.intake_onboard(text,text)'::regprocedure);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E' if cardinality(public.course_setup_gaps(p_course)) > 0 then', E' -- BATCH-AT-FIRST-STUDENT: the weekly class pattern (days and times only) from the course setup, no batch\n perform public.course_week_pattern_sync(p_course, x) from unnest(array[''coe'', ''voe'']) x where public.course_side_offered(p_course, x);\n if cardinality(public.course_setup_gaps(p_course)) > 0 then', E'intake_onboard onb');
 execute d;
end $p$;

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

-- cohort_groups_overview: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.cohort_groups_overview()'::regprocedure);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E'''capacity'', g.capacity,', E'''capacity'', g.capacity, ''nextStart'', public.cohort_next_start(g.course_id, g.calendar),', E'cohort_groups_overview ov');
 execute d;
end $p$;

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

-- cohort_create: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.cohort_create(text,text,date,uuid,text,integer,uuid,text)'::regprocedure);
 d := pg_temp.baf_patch(d, E'if jsonb_array_length(v_plan->''roomClashes'') > 0 and v_reason is null then', E'if jsonb_array_length(v_plan->''roomClashes'') > 0 and v_reason is null and coalesce(current_setting(''lms.batch_room_pick'', true), '''') = '''' then -- BATCH-AT-FIRST-STUDENT: a picked room is checked on each class', E'cohort_create cc1');
 d := pg_temp.baf_patch(d, E'v_room := coalesce(s.room_id, case when v_week then', E'v_room := public.batch_pick(''room'', coalesce(s.room_id, case when v_week then', E'cohort_create cc2');
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): anchors of the live cohort_create (room / trainer picks); no configurable value.
 d := pg_temp.baf_patch(d, E'and t.room_id is not null order by t.sort limit 1) end);\n v_intake', E'and t.room_id is not null order by t.sort limit 1) end));\n v_intake', E'cohort_create cc3');
 d := pg_temp.baf_patch(d, E'''scheduled'', w.room_id, coalesce(p_trainer, w.trainer_id), v_cohort, v_ub);', E'''scheduled'', public.batch_pick(''room'', w.room_id), coalesce(p_trainer, public.batch_pick(''trainer'', w.trainer_id)), v_cohort, v_ub);', E'cohort_create cc4');
 execute d;
end $p$;

-- intake_roll_forward: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.intake_roll_forward(uuid,date)'::regprocedure);
 d := pg_temp.baf_patch(d, E'v_room uuid; v_total integer;', E'v_room uuid; v_own boolean; v_total integer;', E'intake_roll_forward rf1');
 d := pg_temp.baf_patch(d, E' if r.id is null then return jsonb_build_object(''units'', 0, ''classes'', 0); end if;\n', E' if r.id is null then return jsonb_build_object(''units'', 0, ''classes'', 0); end if;\n -- BATCH-AT-FIRST-STUDENT: a batch made for its first student keeps its one trainer and room on every class\n v_own := exists (select 1 from public.lms_audit_log l where l.action = ''batch_made_for_student'' and l.entity_id = r.id::text);\n', E'intake_roll_forward rf2');
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): anchors of the live intake_roll_forward (the batch's own room / trainer); no configurable value.
 d := pg_temp.baf_patch(d, E'''scheduled'', w.room_id, w.trainer_id, r.id, v_ub);', E'''scheduled'', case when v_own then coalesce(r.room_id, w.room_id) else w.room_id end, case when v_own then coalesce(r.default_trainer_id, w.trainer_id) else w.trainer_id end, r.id, v_ub);', E'intake_roll_forward rf3');
 execute d;
end $p$;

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

-- intake_enrol_student: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_get_functiondef(E'public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E' if r.id is null then raise exception ''This intake has no Regular batch yet.'' using errcode = ''P0002''; end if;', E' if r.id is null then\n  -- BATCH-AT-FIRST-STUDENT: the intake''s first Regular batch is made with this student, with the trainer and room its caller picked\n  perform public.group_batch_ensure(g.id, ''regular'', nullif(current_setting(''lms.new_batch_trainer'', true), '''')::uuid,\n    nullif(current_setting(''lms.new_batch_room'', true), '''')::uuid, p_regular_from);\n  select * into r from public.intake_batches where group_id = g.id and cohort_type = ''regular'' and archived_at is null order by start_date limit 1;\n  if r.id is null then raise exception ''This intake has no Regular batch yet.'' using errcode = ''P0002''; end if;\n end if;', E'intake_enrol_student ies1');
 d := pg_temp.baf_patch(d, E'  if v_seat is null then\n   raise exception ''Every Regular batch of this intake is full (% of % seats taken in %). Add a Regular batch with + Batch, or give the batch more seats.'',', E'  if v_seat is null and nullif(current_setting(''lms.new_batch_room'', true), '''') is not null then\n   -- BATCH-AT-FIRST-STUDENT: every Regular batch is full: the next one is made with this student, with the picked trainer and room\n   v_seat := public.group_batch_ensure(g.id, ''regular'', nullif(current_setting(''lms.new_batch_trainer'', true), '''')::uuid,\n     nullif(current_setting(''lms.new_batch_room'', true), '''')::uuid, p_regular_from);\n  end if;\n  if v_seat is null then\n   raise exception ''Every Regular batch of this intake is full (% of % seats taken in %). Assign the student with a trainer and a room for the next batch, or give the batch more seats.'',', E'intake_enrol_student ies2');
 execute d;
end $p$;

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

-- placement_resource_options: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.placement_resource_options(text,jsonb,integer)'::regprocedure);
 d := pg_temp.baf_patch(d, E'from public.classrooms c where c.is_active) z;', E'from public.classrooms c where c.is_active\n     -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): only the course''s Rooms tab with enough seats (and the room the classes have now); no configurable value.\n     and (c.id = v_cur_room or (exists (select 1 from public.course_default_rooms d4 where d4.course_id = p_course and d4.room_id = c.id and d4.status = ''confirmed'')\n          and (c.capacity is null or c.capacity >= v_seats)))) z;', E'placement_resource_options pro');
 execute d;
end $p$;

-- intake_enrol_options: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_get_functiondef(E'public.intake_enrol_options()'::regprocedure);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E'    join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = ''regular'' and b.archived_at is null order by b.start_date limit 1) r on true', E'    -- BATCH-AT-FIRST-STUDENT: an intake side without a batch yet is offered too (its batch is made with the first student assigned)\n    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = ''regular'' and b.archived_at is null order by b.start_date limit 1) r on true', E'intake_enrol_options eo1');
 d := pg_temp.baf_patch(d, E'          where u.batch_id = r.id and u.status in (''planned'', ''open'') and u.start_date >= v_today group by u.start_date order by u.start_date limit 60) t), ''[]''::jsonb),', E'          where u.batch_id = r.id and u.status in (''planned'', ''open'') and u.start_date >= v_today group by u.start_date\n          union all\n          -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): no batch yet: the master calendar''s unit starts; no configurable value.\n          select m.start_date d, string_agg(cu.code, '', '' order by cu.code) units from (\n            select c.unit_id, c.start_date from public.course_coe_units c where lower(g.calendar) = ''coe'' and c.course_id = g.course_id\n            union all select v.unit_id, v.start_date from public.course_voe_units v where lower(g.calendar) = ''voe'' and v.course_id = g.course_id) m\n           join public.cms_course_units cu on cu.id = m.unit_id\n          where r.id is null and m.start_date >= v_today group by m.start_date\n          order by 1 limit 60) t), ''[]''::jsonb),', E'intake_enrol_options eo2');
 d := pg_temp.baf_patch(d, E'from public.prereq_plan_runs(g.course_id, g.calendar, r.id, 8) x where p.id is not null order by x.target', E'from public.prereq_plan_runs(g.course_id, g.calendar, r.id, 8) x where p.id is not null or exists (select 1 from public.course_prereq_units(g.course_id)) order by x.target', E'intake_enrol_options eo3');
 execute d;
end $p$;

-- imported_place: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.imported_place(uuid)'::regprocedure);
 d := pg_temp.baf_patch(d, E' select id into v_regular from public.intake_batches where group_id = v_group and cohort_type = ''regular'' and archived_at is null;\n', E' select id into v_regular from public.intake_batches where group_id = v_group and cohort_type = ''regular'' and archived_at is null;\n if v_regular is null then\n  -- BATCH-AT-FIRST-STUDENT: the intake gets its batch with its first student assigned (trainer and room picked then)\n  return jsonb_build_object(''skipped'', true, ''waiting'', ''batch'', ''groupId'', v_group,\n    ''reason'', ''This intake has no batch yet: assign its first student on Cohorts (pick the trainer and the room), then import again.'');\n end if;\n', E'imported_place imp');
 execute d;
end $p$;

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

-- 8. NO-SHARING: no class is on hold; a busy room or trainer is refused
create or replace function public.class_session_soft_x(p_batch uuid, p_unit_batch uuid, p_unit text, p_date date)
 returns boolean language plpgsql stable security definer set search_path = public as $$
begin
 -- NO-SHARING (owner 2026-12-11): a batch exists only with students, so every class of it holds its room and trainer (busy means busy)
 return false;
end $$;

-- batch_soft_sync: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.batch_soft_sync(uuid)'::regprocedure);
 d := pg_temp.baf_patch(d, E' -- The batch shows the room and trainer it uses now; none while it has no students.\n', E' -- The batch shows the room and trainer it uses now (NO-SHARING: it keeps the one it was made with while no class has one).\n', E'batch_soft_sync ns1');
 -- rule-policy: technical no-sharing 2026-12-11 owner (NO-SHARING): anchors of the live batch_soft_sync (the batch keeps its room / trainer); no configurable value.
 d := pg_temp.baf_patch(d, E'   room_id = (select room_id from public.class_sessions where batch_id = p_batch and not soft and status <> ''cancelled'' and session_date >= current_date and room_id is not null group by room_id order by count(*) desc limit 1),\n', E'   room_id = coalesce((select room_id from public.class_sessions where batch_id = p_batch and not soft and status <> ''cancelled'' and session_date >= current_date and room_id is not null group by room_id order by count(*) desc limit 1), ib.room_id),\n', E'batch_soft_sync ns2');
 d := pg_temp.baf_patch(d, E'   default_trainer_id = (select trainer_id from public.class_sessions where batch_id = p_batch and not soft and status <> ''cancelled'' and session_date >= current_date and trainer_id is not null group by trainer_id order by count(*) desc limit 1)\n', E'   default_trainer_id = coalesce((select trainer_id from public.class_sessions where batch_id = p_batch and not soft and status <> ''cancelled'' and session_date >= current_date and trainer_id is not null group by trainer_id order by count(*) desc limit 1), ib.default_trainer_id)\n', E'batch_soft_sync ns3');
 execute d;
end $p$;

-- placement_book: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.placement_book(uuid,date,date,uuid[],uuid,uuid,uuid,uuid,uuid,text)'::regprocedure);
 d := pg_temp.baf_patch(d, E'   else v_warn := v_warn || (''Room not free on '' || to_char(s.session_date, ''DD Mon'') || '' ('' || v_why || '')''); end if;\n', E'   -- NO-SHARING (owner 2026-12-11: "if someone is busy means busy"): a busy room is refused, not booked with a warning\n   else raise exception ''That room is not free on % at % (%). Pick another room.'', to_char(s.session_date, ''DD Mon YYYY''), to_char(s.start_time, ''HH24:MI''), v_why using errcode = ''23P01''; end if;\n', E'placement_book nb1');
 d := pg_temp.baf_patch(d, E'   else v_warn := v_warn || (''Trainer not free on '' || to_char(s.session_date, ''DD Mon'') || '' ('' || v_why || '')''); end if;\n', E'   else raise exception ''That trainer is not free on % at % (%). Pick another trainer.'', to_char(s.session_date, ''DD Mon YYYY''), to_char(s.start_time, ''HH24:MI''), v_why using errcode = ''23P01''; end if;\n', E'placement_book nb2');
 execute d;
end $p$;

-- the classes on hold now: booked again from their batch's room / trainer where free; a busy one stays without it for staff
do $ns$
declare b record; v_n integer := 0;
begin
 for b in select distinct c.batch_id from public.class_sessions c join public.intake_batches ib on ib.id = c.batch_id
           where c.soft and ib.archived_at is null loop
  perform public.batch_soft_sync(b.batch_id);
  v_n := v_n + 1;
 end loop;
 update public.class_sessions c set soft = false where c.soft;
 if v_n > 0 then
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('classes_on_hold_booked', 'cohort', null, jsonb_build_object('why', 'NO-SHARING', 'batches', v_n));
 end if;
end $ns$;

-- 9. STUDENT-HOLDS-RESOURCES: no student in the batch, no room or trainer (batch_holds_resources is defined at the top)

create or replace function public.batch_resources_need_student() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_batch uuid; v_room uuid; v_tr uuid; v_live boolean := true;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 if tg_table_name = 'class_sessions' then
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  select s.batch_id, s.room_id, s.trainer_id, s.status <> 'cancelled' and s.session_date >= public.course_intake_today()
    into v_batch, v_room, v_tr, v_live from public.class_sessions s where s.id = new.id;
 elsif tg_table_name = 'intake_class_times' then
  select t.batch_id, t.room_id, t.trainer_id into v_batch, v_room, v_tr from public.intake_class_times t where t.id = new.id;
 elsif tg_table_name = 'batch_week_times' then
  select t.batch_id, t.room_id, t.trainer_id into v_batch, v_room, v_tr from public.batch_week_times t where t.id = new.id;
 else
  select b.id, b.room_id, b.default_trainer_id into v_batch, v_room, v_tr from public.intake_batches b where b.id = new.id;
 end if;
 if v_batch is null or not coalesce(v_live, false) or (v_room is null and v_tr is null) then return null; end if;
 if exists (select 1 from public.intake_batches b where b.id = v_batch and b.archived_at is not null) then return null; end if;
 if not public.batch_holds_resources(v_batch) then
  raise exception 'This batch has no student, so it holds no room or trainer. Assign its first student and pick them in the same step.'
   using errcode = '23514', detail = tg_table_name || ' ' || new.id::text;
 end if;
 return null;
end $$;
drop trigger if exists class_sessions_need_student on public.class_sessions;
create constraint trigger class_sessions_need_student after insert or update of room_id, trainer_id, batch_id, status, session_date on public.class_sessions
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists intake_class_times_need_student on public.intake_class_times;
create constraint trigger intake_class_times_need_student after insert or update of room_id, trainer_id, batch_id on public.intake_class_times
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists batch_week_times_need_student on public.batch_week_times;
create constraint trigger batch_week_times_need_student after insert or update of room_id, trainer_id, batch_id on public.batch_week_times
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists intake_batches_resources_need_student on public.intake_batches;
create constraint trigger intake_batches_resources_need_student after insert or update of room_id, default_trainer_id on public.intake_batches
 deferrable initially deferred for each row execute function public.batch_resources_need_student();

-- ACTIVE-OR-DEFERRED: a batch with no Active / Deferred student lets its room and trainer go (future classes, weekly times, the batch)
create or replace function public.batch_release_resources(p_batch uuid) returns integer
language plpgsql security definer set search_path = public as $$
-- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): the system's own change, as the cleanup below; no configurable value.
declare n integer := 0; k integer;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_ovr text := coalesce(current_setting('lms.admin_override', true), '');
begin
 perform set_config('lms.master_sync', 'on', true); perform set_config('lms.admin_override', 'on', true);
 update public.class_sessions s set room_id = null, trainer_id = null
  -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): the future classes of the batch; no configurable value.
  where s.batch_id = p_batch and s.session_date >= public.course_intake_today() and s.status <> 'cancelled' and (s.room_id is not null or s.trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 update public.intake_class_times t set room_id = null, trainer_id = null where t.batch_id = p_batch and (t.room_id is not null or t.trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 update public.batch_week_times t set room_id = null, trainer_id = null where t.batch_id = p_batch and (t.room_id is not null or t.trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 update public.intake_batches b set room_id = null, default_trainer_id = null where b.id = p_batch and (b.room_id is not null or b.default_trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.admin_override', v_ovr, true);
 if n > 0 then
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('resources_released_no_student', 'cohort', p_batch::text,
   jsonb_build_object('why', 'ACTIVE-OR-DEFERRED', 'rows', n));
 end if;
 return n;
end $$;
revoke all on function public.batch_release_resources(uuid) from public, anon, authenticated;

-- ACTIVE-OR-DEFERRED: only an Active or Deferred student is put in a batch (as a member or as their home batch)
create or replace function public.batch_attach_needs_live_student() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_enrol uuid; v_status text;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 if tg_table_name = 'batch_students' then
  if tg_op = 'UPDATE' and old.archived_at is null and old.batch_id is not distinct from new.batch_id then return null; end if;
  select s.enrolment_id into v_enrol from public.batch_students s where s.id = new.id and s.archived_at is null and s.left_on is null;
 else
  if tg_op = 'UPDATE' and old.home_cohort_id is not distinct from new.home_cohort_id then return null; end if;
  select e.id into v_enrol from public.intake_enrolments e where e.id = new.id and e.home_cohort_id is not null;
 end if;
 if v_enrol is null then return null; end if;
 select e.status into v_status from public.intake_enrolments e where e.id = v_enrol;
 -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): only an active or deferred student is attached to a batch (owner: "only 2 status"); no configurable value.
 if v_status in ('active', 'deferred') then return null; end if;
 raise exception 'Only an Active or Deferred student can be put in a batch (this student is %).', public.qualification_label(v_status)
  using errcode = '23514';
end $$;
revoke all on function public.batch_attach_needs_live_student() from public, anon, authenticated;
drop trigger if exists batch_students_need_live_student on public.batch_students;
create constraint trigger batch_students_need_live_student after insert or update of archived_at, batch_id on public.batch_students
 deferrable initially deferred for each row execute function public.batch_attach_needs_live_student();
drop trigger if exists intake_enrolments_need_live_student on public.intake_enrolments;
create constraint trigger intake_enrolments_need_live_student after insert or update of home_cohort_id on public.intake_enrolments
 deferrable initially deferred for each row execute function public.batch_attach_needs_live_student();

-- batch_off_when_empty: the live definition, changed in place (each anchor must match exactly once)
do $p$
declare d text;
begin
 d := pg_get_functiondef(E'public.batch_off_when_empty(uuid)'::regprocedure);
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
 d := pg_temp.baf_patch(d, E'  update public.intake_batches set is_active = false, held_at = now() where id = b.id;\n', E'  -- STUDENT-HOLDS-RESOURCES (owner 2026-12-11): a batch with no student holds no room or trainer; a class that stays (attendance or a change on it) lets them go\n  update public.class_sessions set room_id = null, trainer_id = null where batch_id = b.id and session_date >= current_date and status <> ''cancelled'' and (room_id is not null or trainer_id is not null);\n  update public.intake_batches set is_active = false, held_at = now(), room_id = null, default_trainer_id = null where id = b.id;\n', E'batch_off_when_empty he1');
 -- ACTIVE-OR-DEFERRED: other students may stay on the batch, but with no Active / Deferred one it lets its room and trainer go
 d := pg_temp.baf_patch(d, E' if b.id is null or b.archived_at is not null or not coalesce(b.is_active, true) then return; end if;\n', E' if b.id is null or b.archived_at is not null or not coalesce(b.is_active, true) then return; end if;\n if not public.batch_holds_resources(b.id) then perform public.batch_release_resources(b.id); end if;\n', E'batch_off_when_empty ad1');
 execute d;
end $p$;

-- the batches on file with no student let their room and trainer go (classes, weekly times, the batch)
do $hr$
declare v_c integer; v_w integer; v_b integer; v_n integer;
begin
 perform set_config('lms.master_sync', 'on', true); perform set_config('lms.admin_override', 'on', true);
 update public.class_sessions s set room_id = null, trainer_id = null from public.intake_batches b
  -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): kept from the function it replaces or the batch made with its first student; no configurable value.
  where b.id = s.batch_id and b.archived_at is null and s.session_date >= public.course_intake_today() and s.status <> 'cancelled'
    and (s.room_id is not null or s.trainer_id is not null) and not public.batch_holds_resources(b.id);
 get diagnostics v_c = row_count;
 update public.intake_class_times t set room_id = null, trainer_id = null from public.intake_batches b
  where b.id = t.batch_id and b.archived_at is null and (t.room_id is not null or t.trainer_id is not null) and not public.batch_holds_resources(b.id);
 get diagnostics v_w = row_count;
 update public.batch_week_times t set room_id = null, trainer_id = null from public.intake_batches b
  where b.id = t.batch_id and b.archived_at is null and (t.room_id is not null or t.trainer_id is not null) and not public.batch_holds_resources(b.id);
 get diagnostics v_n = row_count; v_w := v_w + v_n;
 update public.intake_batches b set room_id = null, default_trainer_id = null
  where b.archived_at is null and (b.room_id is not null or b.default_trainer_id is not null) and not public.batch_holds_resources(b.id);
 get diagnostics v_b = row_count;
 perform set_config('lms.master_sync', '', true); perform set_config('lms.admin_override', '', true);
 if v_c + v_w + v_b > 0 then
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('resources_released_no_student', 'cohort', null,
   jsonb_build_object('why', 'STUDENT-HOLDS-RESOURCES', 'classes', v_c, 'weeklyTimes', v_w, 'batches', v_b));
 end if;
end $hr$;

commit;
