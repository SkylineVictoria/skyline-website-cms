-- NEW-BATCH-FROM-SCRATCH (owner 2026-12-11: "new batch can't inherit main regular batch, we need to set it up from scratch").
-- An extra Regular / PreReq batch of an intake side (parallel_of = the first batch) no longer copies the first batch:
--  1. parallel_week_check: no "keeps the first batch's class days" rule; any valid week (days, times, no overlap).
--  2. parallel_batch_add: the week may be empty: the batch is made with its name, seats and the first batch's unit runs (the units follow
--     the master calendar) and no classes; the admin sets its days, times, trainer and room in its Session weekly timetable.
--  3. parallel_batch_mirror: its classes come from its own week (batch_week_times) on its unit runs' dates, skipping academic breaks and
--     sharing days between units of one cycle in turn (as regular_batch_rebuild does), instead of copying the first batch's class dates.
--     A batch waiting for its first student gets its held classes back first; class_sessions_wait_hold holds the new ones again at commit.
-- Existing classes are not rebuilt by this migration.

create or replace function public.parallel_week_check(p_source uuid, p_week jsonb)
 returns void
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare w jsonb;
begin
 -- rule-policy: technical new-batch-from-scratch 2026-12-11 owner (NEW-BATCH-FROM-SCRATCH): an extra batch keeps its own days and times; p_source kept for callers.
 if jsonb_typeof(p_week) is distinct from 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add the batch''s classes (day and times).' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce(nullif(w->>'weekday', '')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if nullif(w->>'startTime', '') is null or nullif(w->>'endTime', '') is null or (w->>'endTime')::time <= (w->>'startTime')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(nullif(w->>'type', ''), 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'A class is theory, practical or assessment.' using errcode = '22023'; end if;
  -- RESOURCES-FOLLOW-STUDENTS: room and trainer are optional here (given when students join).
 end loop;
 if exists (select 1 from jsonb_array_elements(p_week) with ordinality a(x, i) join jsonb_array_elements(p_week) with ordinality o(y, k) on o.k > a.i
   where (a.x->>'weekday') = (o.y->>'weekday') and (a.x->>'startTime')::time < (o.y->>'endTime')::time and (o.y->>'startTime')::time < (a.x->>'endTime')::time) then
  raise exception 'Two classes overlap on the same day.' using errcode = '22023';
 end if;
end $function$;

create or replace function public.parallel_batch_add(p_group uuid, p_type text, p_name text, p_seats integer, p_week jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare g public.cohort_groups; s public.intake_batches; b public.intake_batches; v_code text; v_n integer; v_name text := btrim(coalesce(p_name, ''));
 v_week jsonb := coalesce(p_week, '[]'::jsonb);
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can add a batch.' using errcode = '42501'; end if;
 if p_type not in ('regular', 'prerequisite') then raise exception 'A parallel batch is Regular or PreReq.' using errcode = '22023'; end if;
 if v_name = '' then raise exception 'Give the batch a name.' using errcode = '22023'; end if;
 if length(v_name) > 120 then raise exception 'A batch name is at most 120 characters.' using errcode = '22023'; end if;
 if p_seats is not null and (p_seats < 1 or p_seats > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into s from public.intake_batches where group_id = g.id and cohort_type = p_type and archived_at is null order by start_date, created_at limit 1;
 if s.id is null then raise exception 'This intake has no % batch to follow yet.', case when p_type = 'regular' then 'Regular' else 'PreReq' end using errcode = '22023'; end if;
 -- rule-policy: technical new-batch-from-scratch 2026-12-11 owner (NEW-BATCH-FROM-SCRATCH): the week may be empty; it is set in the batch's timetable.
 if jsonb_typeof(v_week) is distinct from 'array' then raise exception 'The week must be a list of classes.' using errcode = '22023'; end if;
 if jsonb_array_length(v_week) > 0 then perform public.parallel_week_check(s.id, v_week); end if;
 v_code := s.code || '-' || ((select count(*) from public.intake_batches x where x.parallel_of = s.id) + 2);
 while exists (select 1 from public.intake_batches x where x.intake_id = s.intake_id and lower(x.code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batches(intake_id, code, name, room_id, capacity, default_trainer_id, course_id, cohort_type, calendar, start_date, end_date, status, parallel_of, updated_by)
 values (s.intake_id, v_code, v_name, ((v_week->0)->>'roomId')::uuid, p_seats, ((v_week->0)->>'trainerId')::uuid, coalesce(s.course_id, g.course_id), s.cohort_type,
   coalesce(s.calendar, g.calendar), current_date + 1, s.end_date, 'planned', s.id, auth.uid())
 returning * into b;
 perform public.parallel_week_store(b.id, v_week);
 v_n := public.parallel_batch_mirror(b.id, current_date + 1);
 update public.intake_batches set status = case when start_date <= current_date then 'running' else 'planned' end where id = b.id;
 perform public.lms_audit('parallel_batch_added', 'intake_batch', b.id::text, null, null, jsonb_build_object('source', s.id, 'group', g.id, 'type', p_type, 'classes', v_n, 'seats', p_seats, 'from_scratch', jsonb_array_length(v_week) = 0));
 return jsonb_build_object('batchId', b.id, 'name', v_name, 'classes', v_n, 'source', s.id);
end $function$;

create or replace function public.parallel_batch_mirror(p_batch uuid, p_from date)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare b public.intake_batches; s public.intake_batches; v_first record; ub record; w record; v_m integer; v_p integer; v_k integer; v_n integer; v_total integer := 0;
 v_pstart date; v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.parallel_of is null then raise exception 'Parallel batch not found.' using errcode = 'P0002'; end if;
 select * into s from public.intake_batches where id = b.parallel_of;
 select * into v_first from public.batch_week_times where batch_id = b.id order by weekday, place limit 1;
 perform set_config('lms.master_sync', 'on', true);
 -- WAITING-BATCH-WEEK for an extra batch: its held classes from p_from come back first; the new ones are held again at commit.
 if b.waiting_students and coalesce(b.is_active, true) then
  perform set_config('lms.bulk_classes', 'on', true);
  insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
   where h.batch_id = b.id and h.session_date >= p_from on conflict do nothing;
  delete from public.class_sessions_on_hold h where h.batch_id = b.id and h.session_date >= p_from;
  perform set_config('lms.bulk_classes', v_bulk, true);
 end if;
 -- the first batch's unit runs it does not have yet (the units follow the master calendar)
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
 select b.id, u.unit_id, u.batch_type, u.course_id, u.start_date, u.end_date, b.capacity, v_first.trainer_id, v_first.room_id,
   left(coalesce(b.name, b.code) || ' · ' || coalesce(cu.code, '') || coalesce(' · cycle ' || u.cycle, ''), 120), u.sort, u.cycle
 from public.intake_batch_units u left join public.cms_course_units cu on cu.id = u.unit_id
 where u.batch_id = s.id and u.status <> 'cancelled' and u.end_date >= p_from
   and not exists (select 1 from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = u.unit_id and x.start_date = u.start_date);
 -- its planned classes from p_from on are laid out again (hand-changed and cancelled ones stay)
 delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= p_from and c.status = 'scheduled' and not coalesce(c.is_manual, false);
 -- rule-policy: technical new-batch-from-scratch 2026-12-11 owner (NEW-BATCH-FROM-SCRATCH): classes from the batch's own week on its unit runs (breaks skipped, a cycle's units take shared days in turn); no configurable value.
 for ub in select x.id, x.unit_id, x.start_date, x.end_date, coalesce(x.cycle, -1) as cyc, cu.code
   from public.intake_batch_units x join public.cms_course_units cu on cu.id = x.unit_id
   where x.batch_id = b.id and x.status <> 'cancelled' and x.end_date >= p_from order by x.start_date, cu.code loop
  select min(y.start_date) into v_pstart from public.intake_batch_units y where y.batch_id = b.id and y.status <> 'cancelled' and coalesce(y.cycle, -1) = ub.cyc;
  for w in select d::date as day, t.start_time, t.end_time, t.session_type, t.room_id, t.trainer_id
    from public.batch_week_times t, generate_series(greatest(ub.start_date, p_from), ub.end_date, interval '1 day') d
    where t.batch_id = b.id and extract(isodow from d)::integer = t.weekday
      and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id::text = b.course_id::text))
    order by 1, 2 loop
   -- a class kept on that day and time (hand-changed, or cancelled with Can't run) keeps its place
   continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = w.day and o.start_time < w.end_time and w.start_time < o.end_time);
   select count(*), count(*) filter (where y.start_date < ub.start_date or (y.start_date = ub.start_date and cy.code < ub.code))
     into v_m, v_p from public.intake_batch_units y join public.cms_course_units cy on cy.id = y.unit_id
     where y.batch_id = b.id and y.status <> 'cancelled' and coalesce(y.cycle, -1) = ub.cyc and w.day between y.start_date and y.end_date;
   v_k := (select count(distinct t2.start_time) from public.batch_week_times t2 where t2.batch_id = b.id
             and t2.weekday = extract(isodow from w.day)::integer and t2.start_time < w.start_time);
   continue when v_m > 1 and ((w.day - v_pstart) + v_k) % v_m <> v_p;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
    values (w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), ub.unit_id, 'scheduled', w.room_id, w.trainer_id, b.id, ub.id, b.intake_id);
   v_total := v_total + 1;
  end loop;
 end loop;
 update public.intake_batch_units x set sessions = (select count(*) from public.class_sessions c where c.unit_batch_id = x.id and c.status <> 'cancelled') where x.batch_id = b.id;
 update public.intake_batches x set start_date = coalesce((select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'), x.start_date),
   end_date = coalesce((select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'), x.end_date) where x.id = b.id;
 perform set_config('lms.master_sync', v_sync, true);
 return v_total;
end $function$;

-- CHANGE-TO-WAITING-BATCH (owner 2026-12-11: "allow student to get change batch"): Change batch also offers a Regular / PreReq batch that is
-- waiting for its first student (held_at set by the wait, not by an Admin); it takes the student once it has a trainer and room (its own,
-- or on every class time of its week). The first student wakes it (batch_students_wake), so its held classes come back.
create or replace function public.batch_staff_ready(p_batch uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
 -- rule-policy: technical change-to-waiting-batch 2026-12-11 owner (CHANGE-TO-WAITING-BATCH): a trainer and a room on the batch or on every class time of its week; no configurable value.
 select exists (select 1 from public.intake_batches b where b.id = p_batch and b.room_id is not null and b.default_trainer_id is not null)
   or (exists (select 1 from public.batch_week_times w where w.batch_id = p_batch)
       and not exists (select 1 from public.batch_week_times w where w.batch_id = p_batch and (w.trainer_id is null or w.room_id is null)));
$function$;
revoke all on function public.batch_staff_ready(uuid) from public, anon;

create or replace function public.batch_change_options(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; v_course text; v_cal text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a student''s batch.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
 v_cal := lower(coalesce(b.calendar, (select ci.study_load from public.course_intakes ci where ci.id = b.intake_id), 'coe'));
 return coalesce((select jsonb_agg(jsonb_build_object(
    'id', x.id, 'name', coalesce(x.name, x.code), 'type', x.cohort_type, 'ownCalendar', coalesce(x.own_calendar, false),
    'filled', public.batch_filled(x.id), 'allowed', public.batch_allowed(x.id),
    -- rule-policy: technical change-to-waiting-batch 2026-12-11 owner (CHANGE-TO-WAITING-BATCH): a batch waiting for its first student is offered; it takes the student once its week has a trainer and room; no configurable value.
    'waiting', coalesce(x.waiting_students, false), 'staffReady', public.batch_staff_ready(x.id),
    'start', (select min(u.start_date) from public.intake_batch_units u where u.batch_id = x.id and u.end_date >= current_date),
    'end', (select max(u.end_date) from public.intake_batch_units u where u.batch_id = x.id),
    'week', (select string_agg(w.line, ' · ' order by w.weekday) from (
       select t.weekday, (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[t.weekday] || ' ' || to_char(min(t.start_time), 'HH24:MI') || '–' || to_char(max(t.end_time), 'HH24:MI') line
         from (select ct.batch_id, ct.weekday, ct.start_time, ct.end_time from public.intake_class_times ct
               union all select wt.batch_id, wt.weekday, wt.start_time, wt.end_time from public.batch_week_times wt) t where t.batch_id = x.id group by t.weekday) w))
   order by x.created_at)
  from public.intake_batches x
  where x.id <> b.id and x.archived_at is null and coalesce(x.is_active, true) and (x.held_at is null or coalesce(x.waiting_students, false))
    and x.cohort_type = b.cohort_type
    and coalesce(x.course_id, (select ci.course_id from public.course_intakes ci where ci.id = x.intake_id)) = v_course
    and lower(coalesce(x.calendar, (select ci.study_load from public.course_intakes ci where ci.id = x.intake_id), 'coe')) = v_cal
    and exists (select 1 from public.intake_batch_units u where u.batch_id = x.id and u.end_date >= current_date)), '[]'::jsonb);
end $function$;

create or replace function public.batch_change_student(p_enrolment uuid, p_from uuid, p_to uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.intake_batches; t public.intake_batches; e public.intake_enrolments; v_note text; a record; v_target uuid;
  v_missing text; v_moved integer := 0; m record; v_home boolean := false; v_kind text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a student''s batch.' using errcode = '42501'; end if;
 v_note := nullif(btrim(coalesce(p_reason, '')), '');
 if v_note is null then raise exception 'Give a reason for the change of batch.' using errcode = '22023'; end if;
 select * into f from public.intake_batches where id = p_from;
 select * into t from public.intake_batches where id = p_to;
 if f.id is null or t.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if f.id = t.id then raise exception 'The student is already in this batch.' using errcode = '22023'; end if;
 if t.archived_at is not null or not coalesce(t.is_active, true) or (t.held_at is not null and not coalesce(t.waiting_students, false)) then
  raise exception '% is not active: activate it first.', coalesce(t.name, t.code) using errcode = '23514';
 end if;
 if t.cohort_type is distinct from f.cohort_type then
  raise exception 'A student moves to a batch of the same kind (% to %).', initcap(replace(f.cohort_type, '_', '-')), initcap(replace(f.cohort_type, '_', '-')) using errcode = '23514';
 end if;
 if coalesce(t.course_id, (select ci.course_id from public.course_intakes ci where ci.id = t.intake_id))
    is distinct from coalesce(f.course_id, (select ci.course_id from public.course_intakes ci where ci.id = f.intake_id))
  or lower(coalesce(t.calendar, (select ci.study_load from public.course_intakes ci where ci.id = t.intake_id), 'coe'))
    is distinct from lower(coalesce(f.calendar, (select ci.study_load from public.course_intakes ci where ci.id = f.intake_id), 'coe')) then
  raise exception 'The new batch must be of the same course and calendar (CoE / VoE).' using errcode = '23514';
 end if;
 -- CHANGE-TO-WAITING-BATCH: a batch waiting for its first student takes one once every class time of its week has a trainer and room;
 -- the batch's own trainer and room are set from its week at the end, and the first student wakes it (batch_students_wake brings its classes back).
 -- rule-policy: technical change-to-waiting-batch 2026-12-11 owner (CHANGE-TO-WAITING-BATCH): no student in a batch without its trainer and room; no configurable value.
 if coalesce(t.waiting_students, false) then
  if not public.batch_staff_ready(t.id) then
   raise exception '% has no trainer and room on every class yet: set them in its Session weekly timetable, then change the batch.', coalesce(t.name, t.code) using errcode = '23514';
  end if;
 end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_from and s.archived_at is null) then
  raise exception 'The student is not in %.', coalesce(f.name, f.code) using errcode = 'P0002';
 end if;
 -- every unit still to come must run in the new batch
 select string_agg(distinct cu.code, ', ') into v_missing
   from public.batch_allocations x join public.intake_batch_units u on u.id = x.batch_id
   left join public.cms_course_units cu on cu.id = u.unit_id
  where x.enrolment_id = p_enrolment and x.allocation_status in ('active', 'suspended') and u.batch_id = p_from and u.end_date >= current_date
    and not exists (select 1 from public.intake_batch_units n where n.batch_id = p_to and n.unit_id = u.unit_id and n.end_date >= current_date and n.status in ('planned', 'open'));
 if v_missing is not null then
  raise exception '% does not run % ahead: choose another batch.', coalesce(t.name, t.code), v_missing using errcode = '23514';
 end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 -- the memberships move first (one Regular / PreReq batch at a time), then the units
 for m in select * from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_from and s.archived_at is null loop
  update public.batch_students set archived_at = now(), archive_reason = 'Moved to ' || coalesce(t.name, t.code) || ': ' || v_note, left_on = current_date where id = m.id;
  if m.role = 'home' then v_home := true; end if;
 end loop;
 for m in select distinct on (coalesce(s.unit_id, '')) s.unit_id, s.role from public.batch_students s
     where s.enrolment_id = p_enrolment and s.batch_id = p_from and s.archived_at = now()
     order by coalesce(s.unit_id, ''), s.archived_at desc loop
  if not exists (select 1 from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_to and coalesce(s.unit_id, '') = coalesce(m.unit_id, '') and s.archived_at is null) then
   insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, p_to, m.unit_id, m.role, current_date);
  end if;
 end loop;
 if v_home then update public.intake_enrolments set home_cohort_id = p_to where id = p_enrolment and home_cohort_id = p_from; end if;
 for a in select x.id, u.unit_id, u.cycle from public.batch_allocations x join public.intake_batch_units u on u.id = x.batch_id
    where x.enrolment_id = p_enrolment and x.allocation_status in ('active', 'suspended') and u.batch_id = p_from and u.end_date >= current_date loop
  select n.id into v_target from public.intake_batch_units n where n.batch_id = p_to and n.unit_id = a.unit_id and n.end_date >= current_date and n.status in ('planned', 'open')
   order by (coalesce(n.cycle, 1) = coalesce(a.cycle, 1)) desc, n.start_date limit 1;
  perform public.batch_move_student(p_enrolment, v_target, 'Batch changed: ' || v_note, false);
  v_moved := v_moved + 1;
 end loop;
 -- CHANGE-TO-WAITING-BATCH: a batch that was waiting gets its own trainer and room from its week once the student is in
 if coalesce(t.waiting_students, false) then
  update public.intake_batches x set
    default_trainer_id = coalesce(x.default_trainer_id, (select w.trainer_id from public.batch_week_times w where w.batch_id = x.id and w.trainer_id is not null group by 1 order by count(*) desc limit 1)),
    room_id = coalesce(x.room_id, (select w.room_id from public.batch_week_times w where w.batch_id = x.id and w.room_id is not null group by 1 order by count(*) desc limit 1))
  where x.id = t.id;
 end if;
 v_kind := f.cohort_type;
 perform public.lms_audit('batch_student_changed', 'cohort', p_to::text, v_note, null,
   jsonb_build_object('enrolment', p_enrolment, 'from', p_from, 'to', p_to, 'kind', v_kind, 'units', v_moved));
 return jsonb_build_object('from', coalesce(f.name, f.code), 'to', coalesce(t.name, t.code), 'units', v_moved);
end $function$;
