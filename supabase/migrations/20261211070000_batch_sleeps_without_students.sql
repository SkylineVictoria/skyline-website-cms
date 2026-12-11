-- BATCH-SLEEPS-WITHOUT-STUDENTS (owner, 2026-12-11: "First time we must allocate student to batch at that time we assign this in short inactive
-- to active state ... when student is gone batch is inactive do same for catchup and prereq too"; "Inactive state release resources attach to
-- batch also"). Follows BATCH-WAITS-FOR-STUDENTS (20261211060000) and BATCH-NEEDS-STAFF (20261210170000):
--  * batch_sleep(batch): when the last student of a batch (Regular, Catch-up or PreReq) is gone (batch_students row archived or moved, the
--    enrolment withdrawn / cancelled / moved to another home batch, the unit allocation released), the batch waits for a student again at the
--    end of that change (deferred constraint triggers): its future classes without attendance or change history go to class_sessions_on_hold
--    with no room and no trainer, and the batch's own room and trainer (intake_batches.room_id / default_trainer_id) are released. What was
--    released is kept in the audit row 'batch_no_students'.
--  * The 24 batches already waiting on hosted (BATCH-WAITS-FOR-STUDENTS) release their rooms and trainers the same way.
--  * A unit allocation (PreReq run, Catch-up) wakes its batch too, like a batch_students row or a home enrolment does.
--  * placement_plan: a waiting batch's held classes are the slots of Add to batch's "Room and trainer" step, so the first student's placement
--    picks the room and trainer (placement_book / batch_staff_from_placement make them the batch's own). Each resources block says
--    'waiting': true while the batch (PreReq: the run) has no student; once it has one, the room and trainer are shown and kept.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed: only classes without attendance (held, not deleted) and
-- the batch's room / trainer, which have no students to report.
begin;

create or replace function public.batch_sleep(p_batch uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; v_n integer := 0;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 if p_batch is null then return jsonb_build_object('slept', false); end if;
 select * into b from public.intake_batches where id = p_batch for update;
 if b.id is null or b.archived_at is not null or b.waiting_students or public.batch_has_students(b.id) then return jsonb_build_object('slept', false); end if;
 -- rule-policy: technical batch-sleeps-without-students 2026-12-11 owner (BATCH-SLEEPS-WITHOUT-STUDENTS): a batch with no student holds no room or trainer time; no configurable value.
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
 with movable as (
  select s.* from public.class_sessions s
  where s.batch_id = b.id and s.session_date >= current_date
    and not exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id and a.class_date = s.session_date)
    and not exists (select 1 from public.class_session_changes c where c.session_id = s.id)
 ), held as (
  insert into public.class_sessions_on_hold(session_id, batch_id, session_date, session, held_by)
  select m.id, b.id, m.session_date, to_jsonb(m) || jsonb_build_object('room_id', null, 'trainer_id', null, 'resources_manual', false), auth.uid() from movable m
  on conflict (session_id) do nothing
  returning session_id
 )
 select count(*) into v_n from held;
 delete from public.class_sessions s using public.class_sessions_on_hold h where h.session_id = s.id and h.batch_id = b.id;
 -- classes already held (an Admin's deactivation) release theirs too
 update public.class_sessions_on_hold h set session = h.session || jsonb_build_object('room_id', null, 'trainer_id', null, 'resources_manual', false)
  where h.batch_id = b.id and (h.session->>'room_id' is not null or h.session->>'trainer_id' is not null);
 update public.intake_batches set waiting_students = true, held_at = coalesce(held_at, now()), room_id = null, default_trainer_id = null where id = b.id;
 perform set_config('lms.master_sync', v_sync, true);
 perform set_config('lms.bulk_classes', v_bulk, true);
 insert into public.lms_audit_log(action, entity, entity_id, before, after) values ('batch_no_students', 'cohort', b.id::text,
  jsonb_build_object('room', b.room_id, 'trainer', b.default_trainer_id), jsonb_build_object('held', v_n));
 return jsonb_build_object('slept', true, 'held', v_n);
end $$;
revoke all on function public.batch_sleep(uuid) from public, anon, authenticated;

-- The last student gone: checked at the end of the change, so a move out and back in (or a swap) in one transaction changes nothing.
create or replace function public.batch_students_sleep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if old.batch_id is not null and (tg_op = 'DELETE' or new.archived_at is not null or new.batch_id is distinct from old.batch_id) then
  perform public.batch_sleep(old.batch_id);
 end if;
 return null;
end $$;
revoke all on function public.batch_students_sleep() from public, anon, authenticated;
drop trigger if exists batch_students_sleep on public.batch_students;
create constraint trigger batch_students_sleep after update of archived_at, batch_id or delete on public.batch_students
 deferrable initially deferred for each row execute function public.batch_students_sleep();

create or replace function public.intake_enrolments_sleep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if old.home_cohort_id is not null then perform public.batch_sleep(old.home_cohort_id); end if;
 return null;
end $$;
revoke all on function public.intake_enrolments_sleep() from public, anon, authenticated;
drop trigger if exists intake_enrolments_sleep on public.intake_enrolments;
create constraint trigger intake_enrolments_sleep after update of home_cohort_id, status or delete on public.intake_enrolments
 deferrable initially deferred for each row execute function public.intake_enrolments_sleep();

create or replace function public.batch_allocations_sleep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if old.allocation_status in ('active', 'suspended') and new.allocation_status not in ('active', 'suspended') then
  perform public.batch_sleep((select u.batch_id from public.intake_batch_units u where u.id = old.batch_id));
 end if;
 return null;
end $$;
revoke all on function public.batch_allocations_sleep() from public, anon, authenticated;
drop trigger if exists batch_allocations_sleep on public.batch_allocations;
create constraint trigger batch_allocations_sleep after update of allocation_status on public.batch_allocations
 deferrable initially deferred for each row execute function public.batch_allocations_sleep();

-- A unit allocation (PreReq run, Catch-up) is a student in the batch: it wakes it.
create or replace function public.batch_allocations_wake() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.allocation_status in ('active', 'suspended') then
  perform public.batch_wake((select u.batch_id from public.intake_batch_units u where u.id = new.batch_id));
 end if;
 return null;
end $$;
revoke all on function public.batch_allocations_wake() from public, anon, authenticated;
drop trigger if exists batch_allocations_wake on public.batch_allocations;
create trigger batch_allocations_wake after insert or update of allocation_status on public.batch_allocations for each row execute function public.batch_allocations_wake();

create or replace function public.placement_plan(p_group uuid, p_student uuid, p_prereq_start date DEFAULT NULL::date, p_regular_start date DEFAULT NULL::date, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare g public.cohort_groups; v_cal text; v_course text; e public.intake_enrolments; v_mode text := 'new'; r public.intake_batches; v_pb uuid;
 v_today date := (now() at time zone public.institution_tz())::date; v_buffer integer := greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
 v_need boolean; v_units jsonb; v_cur jsonb; v_run jsonb; v_target date; v_t record; v_start date; v_end date; v_custom boolean := false; v_current boolean := false;
 v_default date; v_ids uuid[]; v_existing jsonb; v_warn text[] := '{}'; v_first date; v_chosen date; v_starts jsonb; v_wait boolean := false; v_regfrom date;
 v_cur_reg date; v_locked boolean := false; v_timeline jsonb := '[]'::jsonb; v_pre_slots jsonb := '[]'::jsonb; v_reg_slots jsonb := '[]'::jsonb; v_week jsonb;
 v_pre_res jsonb; v_reg_res jsonb; v_others integer := 0; v_cfg text; v_alt uuid; v_clash boolean := false;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 v_cal := lower(coalesce(g.calendar, 'coe')); v_course := g.course_id;
 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where student_id = p_student and course_id = v_course and status in ('tentative', 'active', 'deferred', 'suspended')
   and archived_at is null order by status_changed_at desc nulls last limit 1;
 if e.id is not null and e.home_cohort_id is not null then
  v_mode := case when exists (select 1 from public.intake_batches b where b.id = e.home_cohort_id
      and coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) = g.id) then 'change' else 'other' end;
 end if;
 -- the Regular batch: the one asked for, the student's own, else the first with a free seat
 select * into r from public.intake_batches b where b.id = coalesce(p_regular_batch,
   case when v_mode = 'change' then (select x.id from public.intake_batches x where x.id = e.home_cohort_id and x.cohort_type = 'regular') end,
   public.batch_with_seat((select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date limit 1)),
   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date limit 1));
 if v_mode = 'change' then
  v_cur := public.prereq_student_run(e.id);
  if jsonb_array_length(coalesce(v_cur->'units', '[]'::jsonb)) = 0 then v_cur := null; end if;
  select s.waiting_prereq, s.regular_from into v_wait, v_regfrom from public.batch_students s
   where s.enrolment_id = e.id and s.batch_id = e.home_cohort_id and s.unit_id is null and s.archived_at is null limit 1;
  v_wait := coalesce(v_wait, false);
 end if;
 v_pb := coalesce(p_prereq_batch, nullif(v_cur->>'batchId', '')::uuid,
   public.batch_with_seat((select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null order by x.sort, x.code limit 1)),
   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null order by x.sort, x.code limit 1));
 select coalesce(jsonb_agg(jsonb_build_object('unitId', pu.unit_id, 'code', pu.code, 'name', pu.name,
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
    select coalesce(jsonb_agg(jsonb_build_object('unitId', y.unit_id, 'code', y.code, 'hours', y.hours, 'days', y.class_days, 'start', y.start_date, 'end', y.end_date) order by y.start_date), '[]'::jsonb)
      into v_run from public.prereq_run_plan_from(v_course, v_cal, p_prereq_start) y;
    select min(x.target) into v_target from public.prereq_targets(r.id, v_course, v_cal, v_end + v_buffer, 1) x;
    if v_default is not null and v_end + v_buffer >= v_default then
     v_warn := v_warn || ('These dates end on ' || to_char(v_end, 'Dy DD Mon YYYY') || ', after the unit start of ' || to_char(v_default, 'DD Mon YYYY')
       || case when v_buffer > 0 then ' (less ' || v_buffer || ' days)' else '' end || ': the Regular units start on '
       || coalesce(to_char(v_target, 'Dy DD Mon YYYY'), 'the following unit start') || ' instead.');
    end if;
   end if;
  elsif v_cur is not null then v_current := true;
  end if;
  if v_current then
   v_start := (v_cur->>'start')::date; v_end := (v_cur->>'end')::date;
   select coalesce(jsonb_agg(jsonb_build_object('unitId', u->>'unitId', 'code', u->>'code', 'hours', coalesce(cu.slit_hours, cu.nominal_hours),
       'days', (select count(distinct cs.session_date) from public.class_sessions cs where cs.unit_batch_id = (u->>'id')::uuid and cs.status <> 'cancelled'),
       'start', u->>'start', 'end', u->>'end', 'id', u->>'id') order by u->>'start'), '[]'::jsonb)
     into v_run from jsonb_array_elements(v_cur->'units') u join public.cms_course_units cu on cu.id = u->>'unitId';
   select min(x.target) into v_target from public.prereq_targets(r.id, v_course, v_cal, v_end + v_buffer, 1) x;
  elsif not v_custom then
   if v_default is null then raise exception 'No Regular unit start ahead to place the PreReq before: use Keep running on the course''s batches in Cohorts.' using errcode = 'P0002'; end if;
   v_target := v_default;
   select min(y.start_date), max(y.end_date) into v_start, v_end from public.prereq_run_plan(v_course, v_cal, v_target) y;
   select coalesce(jsonb_agg(jsonb_build_object('unitId', y.unit_id, 'code', y.code, 'hours', y.hours, 'days', y.class_days, 'start', y.start_date, 'end', y.end_date) order by y.start_date), '[]'::jsonb)
     into v_run from public.prereq_run_plan(v_course, v_cal, v_target) y;
  end if;
  -- only the units the student still needs are booked; a run already made with these dates (in this PreReq batch) is joined
  select array_agg(x.id) into v_ids from jsonb_array_elements(v_run) u
    join lateral (select x.id from public.intake_batch_units x where x.batch_id = v_pb and x.unit_id = u->>'unitId' and x.status <> 'cancelled'
                   and x.start_date = (u->>'start')::date and x.end_date = (u->>'end')::date order by x.created_at limit 1) x on true;
  if coalesce(cardinality(v_ids), 0) = jsonb_array_length(v_run) and jsonb_array_length(v_run) > 0 then
   select count(distinct a.enrolment_id) into v_others from public.batch_allocations a
    where a.batch_id = any (v_ids) and a.allocation_status in ('active', 'suspended') and a.enrolment_id is distinct from e.id;
   v_existing := jsonb_build_object('batchId', v_pb, 'unitBatchIds', to_jsonb(v_ids), 'students', v_others);
   select coalesce(jsonb_agg(jsonb_build_object('id', cs.id, 'date', cs.session_date, 'start', cs.start_time, 'end', cs.end_time, 'type', cs.session_type,
       'room', cs.room_id, 'trainer', cs.trainer_id) order by cs.session_date, cs.start_time), '[]'::jsonb) into v_pre_slots
     from (select * from public.class_sessions cs where cs.unit_batch_id = any (v_ids) and cs.status <> 'cancelled' and cs.session_date >= v_today
            order by cs.session_date, cs.start_time limit 40) cs;
   if jsonb_array_length(v_pre_slots) = 0 and coalesce((select x.waiting_students from public.intake_batches x where x.id = v_pb), false) then
    select coalesce(jsonb_agg(jsonb_build_object('id', h.session_id, 'date', h.session_date, 'start', h.session->>'start_time', 'end', h.session->>'end_time',
        'type', h.session->>'session_type', 'room', null, 'trainer', null) order by h.session_date, h.session->>'start_time'), '[]'::jsonb) into v_pre_slots
      from (select * from public.class_sessions_on_hold h where h.batch_id = v_pb and nullif(h.session->>'unit_batch_id', '')::uuid = any (v_ids)
             and coalesce(h.session->>'status', '') <> 'cancelled' and h.session_date >= v_today order by h.session_date, h.session->>'start_time' limit 40) h;
   end if;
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
               and cs.status <> 'cancelled' and cs.start_time < (sl->>'end')::time and (sl->>'start')::time < cs.end_time) then
    select x.id into v_alt from public.intake_batches x
     where (x.group_id = g.id or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = g.id)) and x.cohort_type = 'prerequisite'
       and x.archived_at is null and coalesce(x.is_active, true) and x.id <> v_pb
       and not exists (select 1 from jsonb_array_elements(v_pre_slots) sl join public.class_sessions cs on cs.batch_id = x.id and cs.session_date = (sl->>'date')::date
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
  v_pre_res := public.placement_resource_options(v_course, v_pre_slots, greatest(v_others + 1, 1))
    || jsonb_build_object('waiting', v_others = 0 or coalesce((select x.waiting_students from public.intake_batches x where x.id = v_pb), false));
  v_timeline := v_timeline || (select coalesce(jsonb_agg(jsonb_build_object('kind', 'prereq', 'code', u->>'code', 'start', u->>'start', 'end', u->>'end', 'hours', u->>'hours') order by u->>'start'), '[]'::jsonb) from jsonb_array_elements(v_run) u);
  v_first := v_target;
 else
  select min(x.target) into v_first from public.prereq_targets(r.id, v_course, v_cal, v_today - 1, 1) x;
 end if;

 -- the Regular start: the first unit start after the PreReq (never mid-unit); a later unit start only
 if v_mode = 'change' and not v_wait then
  select min(x.start_date) into v_cur_reg from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id
    join public.intake_batches b on b.id = x.batch_id
   where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed') and b.cohort_type = 'regular';
  v_locked := v_cur_reg is not null and (v_cur_reg <= v_today or exists (select 1 from public.lms_attendance_register ar
      where ar.unit_batch_id in (select a.batch_id from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
                                  where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed') and b.cohort_type = 'regular')));
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d), '[]'::jsonb) into v_starts from (
   select u.start_date d, string_agg(distinct cu.code, ', ') units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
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
          where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= coalesce(v_chosen, v_today)
            and not public.student_unit_satisfied(p_student, v_course, u.unit_id)
            and u.unit_id not in (select pu.unit_id from public.course_prereq_units(v_course) pu)
          order by u.unit_id, u.start_date) z);
 select coalesce(jsonb_agg(jsonb_build_object('id', cs.id, 'date', cs.session_date, 'start', cs.start_time, 'end', cs.end_time, 'type', cs.session_type,
     'room', cs.room_id, 'trainer', cs.trainer_id) order by cs.session_date, cs.start_time), '[]'::jsonb) into v_reg_slots
   from (select * from public.class_sessions cs where cs.batch_id = r.id and cs.status <> 'cancelled' and cs.session_date >= greatest(coalesce(v_chosen, v_today), v_today)
          order by cs.session_date, cs.start_time limit 40) cs;
 -- BATCH-SLEEPS-WITHOUT-STUDENTS: a batch waiting for its first student has its classes held (no room / trainer): the slots come from them
 if jsonb_array_length(v_reg_slots) = 0 and r.waiting_students then
  select coalesce(jsonb_agg(jsonb_build_object('id', h.session_id, 'date', h.session_date, 'start', h.session->>'start_time', 'end', h.session->>'end_time',
      'type', h.session->>'session_type', 'room', null, 'trainer', null) order by h.session_date, h.session->>'start_time'), '[]'::jsonb) into v_reg_slots
    from (select * from public.class_sessions_on_hold h where h.batch_id = r.id and coalesce(h.session->>'status', '') <> 'cancelled'
           and h.session_date >= greatest(coalesce(v_chosen, v_today), v_today) order by h.session_date, h.session->>'start_time' limit 40) h;
 end if;
 v_reg_res := public.placement_resource_options(v_course, v_reg_slots, greatest(coalesce(public.batch_filled(r.id), 0) + 1, 1))
   || jsonb_build_object('waiting', coalesce(r.waiting_students, false));

 return jsonb_build_object('mode', v_mode, 'groupId', g.id, 'courseId', v_course, 'calendar', v_cal, 'enrolmentId', e.id, 'today', v_today, 'buffer', v_buffer,
  'otherIntake', case when v_mode = 'other' then (select coalesce(b.name, b.code) from public.intake_batches b where b.id = e.home_cohort_id) end,
  'prereq', jsonb_build_object('needed', v_need, 'units', v_units, 'batchId', v_pb, 'week', coalesce(v_week, '[]'::jsonb),
     'weekHours', public.prereq_week_hours(v_course, v_cal), 'current', v_current, 'custom', v_custom, 'hasCurrent', v_cur is not null,
     'currentStart', v_cur->>'start', 'currentEnd', v_cur->>'end',
     'start', v_start, 'end', v_end, 'target', v_target, 'defaultTarget', v_default, 'run', coalesce(v_run, '[]'::jsonb),
     'hours', (select sum((u->>'hours')::numeric) from jsonb_array_elements(coalesce(v_run, '[]'::jsonb)) u),
     'days', (select sum((u->>'days')::numeric) from jsonb_array_elements(coalesce(v_run, '[]'::jsonb)) u),
     'existing', v_existing, 'clash', v_clash, 'resources', v_pre_res),
  'regular', jsonb_build_object('batchId', r.id, 'batch', coalesce(r.name, r.code), 'first', v_first, 'chosen', v_chosen, 'starts', v_starts,
     'waiting', v_wait, 'current', v_cur_reg, 'locked', v_locked, 'resources', v_reg_res),
  'timeline', v_timeline, 'warnings', to_jsonb(v_warn));
end $function$;

-- The batches already waiting (no student) release their rooms and trainers.
do $$
declare b record;
begin
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.bulk_classes', 'on', true);
 for b in select x.id, x.room_id, x.default_trainer_id from public.intake_batches x
           where x.archived_at is null and x.waiting_students and not public.batch_has_students(x.id) loop
  update public.class_sessions_on_hold h set session = h.session || jsonb_build_object('room_id', null, 'trainer_id', null, 'resources_manual', false)
   where h.batch_id = b.id and (h.session->>'room_id' is not null or h.session->>'trainer_id' is not null);
  if b.room_id is not null or b.default_trainer_id is not null then
   update public.intake_batches set room_id = null, default_trainer_id = null where id = b.id;
   insert into public.lms_audit_log(action, entity, entity_id, before, after) values ('batch_no_students', 'cohort', b.id::text,
    jsonb_build_object('room', b.room_id, 'trainer', b.default_trainer_id), jsonb_build_object('released', true));
  end if;
 end loop;
end $$;

commit;
