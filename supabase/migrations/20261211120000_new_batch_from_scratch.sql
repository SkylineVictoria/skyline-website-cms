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
