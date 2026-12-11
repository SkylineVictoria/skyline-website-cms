-- BATCH-LOGIC-MORNING (owner, 2026-12-11: "I think I messed it up don't allow batch to select trainer and class without student so before
-- morning logic was correct ... reverse logic for batch to morning plz"). Undoes BATCH-WAITS-FOR-STUDENTS (20261211060000) and
-- BATCH-SLEEPS-WITHOUT-STUDENTS (20261211070000) and the hold of empty batches done this morning (EMPTY-BATCHES-ON-HOLD), back to the rules of
-- the morning (BATCH-NEEDS-STAFF, 20261210170000: a Regular batch gets its trainer and room only with its first student's placement):
--  * the wait / wake / sleep triggers and their functions are removed; batch_has_students gets back its definition and grants from
--    20261210200000; intake_batches.waiting_students stays as an unused column (false).
--  * placement_plan is back to its definition before 20261211070000.
--  * the batches that were waiting get their classes back from class_sessions_on_hold (same ids, as held), and the two batches whose own room /
--    trainer 20261211070000 released get them back (from its audit rows 'batch_no_students').
--  * owner choices (2026-12-11): "Waiting logic only" (the other session's Monday-Sunday units, extra batches following the master and
--    Shared marks stay; their waiting-batch branches go quiet because no batch waits any more) and "Remove" empty batches: the empty
--    catch-up batches (a catch-up is always made for a student) and the empty extra batches (parallel_of) are archived with their held
--    classes; an intake side's only Regular / PreReq batch stays (placement needs it) and gets its classes back, as this morning.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
begin;

drop trigger if exists intake_batches_wait_new on public.intake_batches;
drop trigger if exists class_sessions_wait_hold on public.class_sessions;
drop trigger if exists batch_students_wake on public.batch_students;
drop trigger if exists intake_enrolments_wake on public.intake_enrolments;
drop trigger if exists batch_students_sleep on public.batch_students;
drop trigger if exists intake_enrolments_sleep on public.intake_enrolments;
drop trigger if exists batch_allocations_sleep on public.batch_allocations;
drop trigger if exists batch_allocations_wake on public.batch_allocations;
drop function if exists public.intake_batches_wait_new();
drop function if exists public.class_sessions_wait_hold();
drop function if exists public.batch_students_wake();
drop function if exists public.intake_enrolments_wake();
drop function if exists public.batch_students_sleep();
drop function if exists public.intake_enrolments_sleep();
drop function if exists public.batch_allocations_sleep();
drop function if exists public.batch_allocations_wake();
drop function if exists public.batch_sleep(uuid);
drop function if exists public.batch_wake(uuid);
-- batch_has_students is older (STAFF-COVER-ON-INACTIVE, 20261210200000): its definition and grants from then come back.
create or replace function public.batch_has_students(p_batch uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.batch_students s where s.batch_id = p_batch and s.archived_at is null and s.left_on is null)
      -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
      or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = p_batch and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended'));
$$;
revoke all on function public.batch_has_students(uuid) from public, anon;
grant execute on function public.batch_has_students(uuid) to authenticated;
comment on column public.intake_batches.waiting_students is 'Unused since BATCH-LOGIC-MORNING (20261211220000); kept so older rows read the same.';

create or replace function public.placement_plan(p_group uuid, p_student uuid, p_prereq_start date DEFAULT NULL::date, p_regular_start date DEFAULT NULL::date, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
-- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
declare g public.cohort_groups; v_cal text; v_course text; e public.intake_enrolments; v_mode text := 'new'; r public.intake_batches; v_pb uuid;
 -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
 v_today date := (now() at time zone public.institution_tz())::date; v_buffer integer := greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
 v_need boolean; v_units jsonb; v_cur jsonb; v_run jsonb; v_target date; v_t record; v_start date; v_end date; v_custom boolean := false; v_current boolean := false;
 -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
 v_default date; v_ids uuid[]; v_existing jsonb; v_warn text[] := '{}'; v_first date; v_chosen date; v_starts jsonb; v_wait boolean := false; v_regfrom date;
 v_cur_reg date; v_locked boolean := false; v_timeline jsonb := '[]'::jsonb; v_pre_slots jsonb := '[]'::jsonb; v_reg_slots jsonb := '[]'::jsonb; v_week jsonb;
 v_pre_res jsonb; v_reg_res jsonb; v_others integer := 0; v_cfg text; v_alt uuid; v_clash boolean := false;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 v_cal := lower(coalesce(g.calendar, 'coe')); v_course := g.course_id;
 -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
 select * into e from public.intake_enrolments where student_id = p_student and course_id = v_course and status in ('tentative', 'active', 'deferred', 'suspended')
   and archived_at is null order by status_changed_at desc nulls last limit 1;
 if e.id is not null and e.home_cohort_id is not null then
  v_mode := case when exists (select 1 from public.intake_batches b where b.id = e.home_cohort_id
      and coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) = g.id) then 'change' else 'other' end;
 end if;
 -- the Regular batch: the one asked for, the student's own, else the first with a free seat
 select * into r from public.intake_batches b where b.id = coalesce(p_regular_batch,
   case when v_mode = 'change' then (select x.id from public.intake_batches x where x.id = e.home_cohort_id and x.cohort_type = 'regular') end,
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   public.batch_with_seat((select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date limit 1)),
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date limit 1));
 if v_mode = 'change' then
  v_cur := public.prereq_student_run(e.id);
  if jsonb_array_length(coalesce(v_cur->'units', '[]'::jsonb)) = 0 then v_cur := null; end if;
  select s.waiting_prereq, s.regular_from into v_wait, v_regfrom from public.batch_students s
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   where s.enrolment_id = e.id and s.batch_id = e.home_cohort_id and s.unit_id is null and s.archived_at is null limit 1;
  v_wait := coalesce(v_wait, false);
 end if;
 v_pb := coalesce(p_prereq_batch, nullif(v_cur->>'batchId', '')::uuid,
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   public.batch_with_seat((select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null order by x.sort, x.code limit 1)),
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null order by x.sort, x.code limit 1));
 select coalesce(jsonb_agg(jsonb_build_object('unitId', pu.unit_id, 'code', pu.code, 'name', pu.name,
     -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
     'hours', coalesce(cu.slit_hours, cu.nominal_hours), 'done', public.student_unit_satisfied(p_student, v_course, pu.unit_id)) order by pu.sort nulls last, pu.code), '[]'::jsonb)
   into v_units from public.course_prereq_units(v_course) pu join public.cms_course_units cu on cu.id = pu.unit_id;
 v_need := exists (select 1 from jsonb_array_elements(v_units) u where not (u->>'done')::boolean);
 select pc.week into v_week from public.course_prereq_calendars pc where pc.course_id = v_course and pc.calendar = v_cal;

 if r.id is null then raise exception 'This intake has no Regular batch yet.' using errcode = 'P0002'; end if;
 if v_need then
  if v_pb is null then raise exception 'This intake has no PreReq batch: add one before placing a student who needs the PreReq.' using errcode = 'P0002'; end if;
  if v_week is null then raise exception 'The course has no % PreReq calendar yet: set its weekly class times first.', upper(v_cal) using errcode = 'P0002'; end if;
  -- the default: the first Regular unit start whose run (ending before it) starts today or later
  for v_t in select x.target from public.prereq_targets(r.id, v_course, v_cal, v_today, 60) x loop
   select min(y.start_date) into v_start from public.prereq_run_plan(v_course, v_cal, v_t.target) y;
   if v_start is not null and v_start >= v_today then v_default := v_t.target; exit; end if;
  end loop;
  if p_prereq_start is not null then
   if p_prereq_start < v_today then raise exception 'The PreReq can start today at the earliest.' using errcode = '22023'; end if;
   if v_cur is not null and p_prereq_start = (v_cur->>'start')::date then v_current := true;
   else
    v_custom := true;
    select min(y.start_date), max(y.end_date) into v_start, v_end from public.prereq_run_plan_from(v_course, v_cal, p_prereq_start) y;
    if v_start is null then raise exception 'The PreReq units do not fit the calendar from %.', to_char(p_prereq_start, 'DD Mon YYYY') using errcode = '22023'; end if;
    -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
    select coalesce(jsonb_agg(jsonb_build_object('unitId', y.unit_id, 'code', y.code, 'hours', y.hours, 'days', y.class_days, 'start', y.start_date, 'end', y.end_date) order by y.start_date), '[]'::jsonb)
      into v_run from public.prereq_run_plan_from(v_course, v_cal, p_prereq_start) y;
    select min(x.target) into v_target from public.prereq_targets(r.id, v_course, v_cal, v_end + v_buffer, 1) x;
    if v_default is not null and v_end + v_buffer >= v_default then
     -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
     v_warn := v_warn || ('These dates end on ' || to_char(v_end, 'Dy DD Mon YYYY') || ', after the unit start of ' || to_char(v_default, 'DD Mon YYYY')
       -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
       || case when v_buffer > 0 then ' (less ' || v_buffer || ' days)' else '' end || ': the Regular units start on '
       || coalesce(to_char(v_target, 'Dy DD Mon YYYY'), 'the following unit start') || ' instead.');
    end if;
   end if;
  elsif v_cur is not null then v_current := true;
  end if;
  if v_current then
   v_start := (v_cur->>'start')::date; v_end := (v_cur->>'end')::date;
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   select coalesce(jsonb_agg(jsonb_build_object('unitId', u->>'unitId', 'code', u->>'code', 'hours', coalesce(cu.slit_hours, cu.nominal_hours),
       -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
       'days', (select count(distinct cs.session_date) from public.class_sessions cs where cs.unit_batch_id = (u->>'id')::uuid and cs.status <> 'cancelled'),
       'start', u->>'start', 'end', u->>'end', 'id', u->>'id') order by u->>'start'), '[]'::jsonb)
     into v_run from jsonb_array_elements(v_cur->'units') u join public.cms_course_units cu on cu.id = u->>'unitId';
   select min(x.target) into v_target from public.prereq_targets(r.id, v_course, v_cal, v_end + v_buffer, 1) x;
  elsif not v_custom then
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   if v_default is null then raise exception 'No Regular unit start ahead to place the PreReq before: use Keep running on the course''s batches in Cohorts.' using errcode = 'P0002'; end if;
   v_target := v_default;
   select min(y.start_date), max(y.end_date) into v_start, v_end from public.prereq_run_plan(v_course, v_cal, v_target) y;
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   select coalesce(jsonb_agg(jsonb_build_object('unitId', y.unit_id, 'code', y.code, 'hours', y.hours, 'days', y.class_days, 'start', y.start_date, 'end', y.end_date) order by y.start_date), '[]'::jsonb)
     into v_run from public.prereq_run_plan(v_course, v_cal, v_target) y;
  end if;
  -- only the units the student still needs are booked; a run already made with these dates (in this PreReq batch) is joined
  select array_agg(x.id) into v_ids from jsonb_array_elements(v_run) u
    -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
    join lateral (select x.id from public.intake_batch_units x where x.batch_id = v_pb and x.unit_id = u->>'unitId' and x.status <> 'cancelled'
                   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
                   and x.start_date = (u->>'start')::date and x.end_date = (u->>'end')::date order by x.created_at limit 1) x on true;
  if coalesce(cardinality(v_ids), 0) = jsonb_array_length(v_run) and jsonb_array_length(v_run) > 0 then
   select count(distinct a.enrolment_id) into v_others from public.batch_allocations a
    -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
    where a.batch_id = any (v_ids) and a.allocation_status in ('active', 'suspended') and a.enrolment_id is distinct from e.id;
   v_existing := jsonb_build_object('batchId', v_pb, 'unitBatchIds', to_jsonb(v_ids), 'students', v_others);
   select coalesce(jsonb_agg(jsonb_build_object('id', cs.id, 'date', cs.session_date, 'start', cs.start_time, 'end', cs.end_time, 'type', cs.session_type,
       'room', cs.room_id, 'trainer', cs.trainer_id) order by cs.session_date, cs.start_time), '[]'::jsonb) into v_pre_slots
     -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
     from (select * from public.class_sessions cs where cs.unit_batch_id = any (v_ids) and cs.status <> 'cancelled' and cs.session_date >= v_today
            order by cs.session_date, cs.start_time limit 40) cs;
  else
   v_cfg := coalesce(current_setting('rto.course', true), '');
   perform set_config('rto.course', v_course, true);
   select coalesce(jsonb_agg(jsonb_build_object('date', d.d, 'start', w->>'start', 'end', w->>'end', 'type', coalesce(w->>'type', 'theory')) order by d.d, w->>'start'), '[]'::jsonb)
     into v_pre_slots
     from (select dd::date d from generate_series(greatest(v_start, v_today), v_end, interval '1 day') dd) d
     cross join lateral jsonb_array_elements(v_week) w
    where extract(isodow from d.d)::integer = (w->>'weekday')::integer and public.rto_is_teaching_day(d.d) and d.d < greatest(v_start, v_today) + 70;
   perform set_config('rto.course', v_cfg, true);
   -- a new run cannot share class times with another run of the same PreReq batch: another PreReq batch of the intake without a clash, else refused
   if exists (select 1 from jsonb_array_elements(v_pre_slots) sl join public.class_sessions cs on cs.batch_id = v_pb and cs.session_date = (sl->>'date')::date
               -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
               and cs.status <> 'cancelled' and cs.start_time < (sl->>'end')::time and (sl->>'start')::time < cs.end_time) then
    select x.id into v_alt from public.intake_batches x
     where (x.group_id = g.id or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = g.id)) and x.cohort_type = 'prerequisite'
       and x.archived_at is null and coalesce(x.is_active, true) and x.id <> v_pb
       and not exists (select 1 from jsonb_array_elements(v_pre_slots) sl join public.class_sessions cs on cs.batch_id = x.id and cs.session_date = (sl->>'date')::date
               -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
               and cs.status <> 'cancelled' and cs.start_time < (sl->>'end')::time and (sl->>'start')::time < cs.end_time)
     order by x.sort, x.code limit 1;
    if v_alt is not null then v_pb := v_alt;
    else
     v_clash := true;
     v_warn := v_warn || ('These dates overlap another PreReq run of ' || coalesce((select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_pb), 'the PreReq batch')
       || ' at the same class times: choose dates after it, or add a second PreReq batch.');
    end if;
   end if;
  end if;
  v_pre_res := public.placement_resource_options(v_course, v_pre_slots, greatest(v_others + 1, 1));
  -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
  v_timeline := v_timeline || (select coalesce(jsonb_agg(jsonb_build_object('kind', 'prereq', 'code', u->>'code', 'start', u->>'start', 'end', u->>'end', 'hours', u->>'hours') order by u->>'start'), '[]'::jsonb) from jsonb_array_elements(v_run) u);
  v_first := v_target;
 else
  select min(x.target) into v_first from public.prereq_targets(r.id, v_course, v_cal, v_today - 1, 1) x;
 end if;

 -- the Regular start: the first unit start after the PreReq (never mid-unit); a later unit start only
 if v_mode = 'change' and not v_wait then
  select min(x.start_date) into v_cur_reg from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id
    join public.intake_batches b on b.id = x.batch_id
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed') and b.cohort_type = 'regular';
  -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
  v_locked := v_cur_reg is not null and (v_cur_reg <= v_today or exists (select 1 from public.lms_attendance_register ar
      where ar.unit_batch_id in (select a.batch_id from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
                                  -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
                                  where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed') and b.cohort_type = 'regular')));
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d), '[]'::jsonb) into v_starts from (
   select u.start_date d, string_agg(distinct cu.code, ', ') units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
    -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
    where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= coalesce(v_first, v_today)
    group by u.start_date order by u.start_date limit 12) t;
 if jsonb_array_length(v_starts) = 0 and v_first is not null then v_starts := jsonb_build_array(jsonb_build_object('date', v_first, 'units', '')); end if;
 v_first := coalesce((v_starts->0->>'date')::date, v_first);
 v_chosen := case when p_regular_start is not null then p_regular_start
                  when v_mode = 'change' and v_wait then greatest(coalesce(v_regfrom, v_first), v_first)
                  when v_mode = 'change' and v_cur_reg is not null then v_cur_reg else v_first end;
 if v_chosen is not null and v_first is not null and v_chosen < v_first and not v_locked then
  v_warn := v_warn || ('The Regular units can start on ' || to_char(v_first, 'Dy DD Mon YYYY') || ' at the earliest (the first unit start after the PreReq).');
  v_chosen := v_first;
 end if;
 if v_need then
  v_timeline := v_timeline || jsonb_build_array(jsonb_build_object('kind', 'waiting', 'start', v_end + 1, 'end', v_chosen,
    'note', 'Joins Regular only after the PreReq result and office use; if late, moves to the next unit start.'));
 end if;
 v_timeline := v_timeline || (select coalesce(jsonb_agg(jsonb_build_object('kind', 'regular', 'code', z.code, 'name', z.name, 'start', z.start_date, 'end', z.end_date) order by z.start_date, z.code), '[]'::jsonb)
   from (select distinct on (u.unit_id) u.unit_id, cu.code, cu.name, u.start_date, u.end_date from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
          where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= coalesce(v_chosen, v_today)
            and not public.student_unit_satisfied(p_student, v_course, u.unit_id)
            and u.unit_id not in (select pu.unit_id from public.course_prereq_units(v_course) pu)
          order by u.unit_id, u.start_date) z);
 select coalesce(jsonb_agg(jsonb_build_object('id', cs.id, 'date', cs.session_date, 'start', cs.start_time, 'end', cs.end_time, 'type', cs.session_type,
     'room', cs.room_id, 'trainer', cs.trainer_id) order by cs.session_date, cs.start_time), '[]'::jsonb) into v_reg_slots
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   from (select * from public.class_sessions cs where cs.batch_id = r.id and cs.status <> 'cancelled' and cs.session_date >= greatest(coalesce(v_chosen, v_today), v_today)
          order by cs.session_date, cs.start_time limit 40) cs;
 v_reg_res := public.placement_resource_options(v_course, v_reg_slots, greatest(coalesce(public.batch_filled(r.id), 0) + 1, 1));

 return jsonb_build_object('mode', v_mode, 'groupId', g.id, 'courseId', v_course, 'calendar', v_cal, 'enrolmentId', e.id, 'today', v_today, 'buffer', v_buffer,
  'otherIntake', case when v_mode = 'other' then (select coalesce(b.name, b.code) from public.intake_batches b where b.id = e.home_cohort_id) end,
  'prereq', jsonb_build_object('needed', v_need, 'units', v_units, 'batchId', v_pb, 'week', coalesce(v_week, '[]'::jsonb),
     'weekHours', public.prereq_week_hours(v_course, v_cal), 'current', v_current, 'custom', v_custom, 'hasCurrent', v_cur is not null,
     'currentStart', v_cur->>'start', 'currentEnd', v_cur->>'end',
     -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
     'start', v_start, 'end', v_end, 'target', v_target, 'defaultTarget', v_default, 'run', coalesce(v_run, '[]'::jsonb),
     -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
     'hours', (select sum((u->>'hours')::numeric) from jsonb_array_elements(coalesce(v_run, '[]'::jsonb)) u),
     -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
     'days', (select sum((u->>'days')::numeric) from jsonb_array_elements(coalesce(v_run, '[]'::jsonb)) u),
     'existing', v_existing, 'clash', v_clash, 'resources', v_pre_res),
  'regular', jsonb_build_object('batchId', r.id, 'batch', coalesce(r.name, r.code), 'first', v_first, 'chosen', v_chosen, 'starts', v_starts,
     'waiting', v_wait, 'current', v_cur_reg, 'locked', v_locked, 'resources', v_reg_res),
  'timeline', v_timeline, 'warnings', to_jsonb(v_warn));
end $function$;


-- The waiting batches: empty catch-up and extra batches archived (held classes dropped); the others get their classes back from hold (as
-- held, same ids) and their own room / trainer where 20261211070000 released them.
do $$
declare b record; v_room uuid; v_trainer uuid; v_empty boolean;
begin
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
 for b in select x.id, x.course_id, x.intake_id, x.cohort_type, x.parallel_of from public.intake_batches x where x.waiting_students and x.archived_at is null loop
  v_empty := not public.batch_has_students(b.id)
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                     -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
                     where u.batch_id = b.id and a.allocation_status in ('active', 'suspended', 'completed'));
  if v_empty and (b.cohort_type = 'catch_up' or b.parallel_of is not null) then
   delete from public.class_sessions_on_hold where batch_id = b.id;
   update public.intake_batches set waiting_students = false, archived_at = now() where id = b.id;
   insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_archived_no_students', 'cohort', b.id::text, jsonb_build_object('type', b.cohort_type));
   continue;
  end if;
  -- a batch whose classes cannot come back (e.g. the CoE 20 h week of a student of another batch of the same intake) keeps them held
  -- (held_at stays): reported in the audit row, never forced.
  begin
   insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
    where h.batch_id = b.id and h.session_date >= current_date
    on conflict do nothing;
   delete from public.class_sessions_on_hold where batch_id = b.id;
  exception when check_violation or exclusion_violation then
   update public.intake_batches set waiting_students = false where id = b.id;
   insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_logic_morning_kept_held', 'cohort', b.id::text,
    jsonb_build_object('reason', sqlerrm));
   continue;
  end;
  select nullif(l.before->>'room', '')::uuid, nullif(l.before->>'trainer', '')::uuid into v_room, v_trainer from public.lms_audit_log l
   -- rule-policy: technical batch-logic-morning 2026-12-11 owner (BATCH-LOGIC-MORNING): this morning's definition restored; no configurable value.
   where l.action = 'batch_no_students' and l.entity_id = b.id::text order by l.at limit 1;
  update public.intake_batches set waiting_students = false, held_at = null,
    room_id = coalesce(room_id, v_room), default_trainer_id = coalesce(default_trainer_id, v_trainer) where id = b.id;
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_logic_morning', 'cohort', b.id::text,
   jsonb_build_object('room', v_room, 'trainer', v_trainer));
  perform public.course_go_live_check(coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id)));
 end loop;
 update public.intake_batches set waiting_students = false where waiting_students;
end $$;

commit;
