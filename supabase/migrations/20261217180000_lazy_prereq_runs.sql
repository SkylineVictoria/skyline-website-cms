-- LAZY-PREREQ-RUNS (owner 2026-12-17: "why r u attaching everywhere cant we just have rely on weekly schedule and unit for master table",
-- "yes and also when booking cant u rely fully on master calender and also weekly calender since its alawyas available"; Move P2 -> P1 with
-- a new week timed out). Not AVETMISS (no reportable column added or changed). rules-register: LAZY-PREREQ-RUNS
-- A PreReq batch keeps its runs (intake_batch_units, from the master calendar) but stores class rows only for the runs a student is in:
-- new runs get no classes (prereq_run_ensure_core / _from_core); a run's classes are laid from the batch's weekly times when its first
-- student joins (trigger zx_prereq_run_classes on batch_allocations, prereq_run_sessions); when its last student leaves, its future
-- classes go (kept: attended, changed, delivered, rescheduled or leave-moved ones). batch_lay_classes (a week save) lays only runs with a
-- student, and backups (prereq_run_backup_add) only for them. One-off: the stored future classes of PreReq runs with no student go
-- (about 7,700 on hosted, none with a room or trainer, none attended or changed).
-- No student record, enrolment, result, attendance or anything reportable (AVETMISS) is changed or deleted.
-- rule-policy: technical lazy-prereq-runs 2026-12-17 owner (LAZY-PREREQ-RUNS): a PreReq run keeps classes only while a student is in it; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.prereq_run_ensure_core(uuid,date)'::regprocedure)) <> 'fc93a6fe80075dd6718b3f7714b8814d' then raise exception 'prereq_run_ensure_core changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.prereq_run_ensure_from_core(uuid,date)'::regprocedure)) <> 'bf63688319a1b61a30a9e267b7efc10d' then raise exception 'prereq_run_ensure_from_core changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure)) <> '16c9fa0c4b610e1b8f9642b6f23c8970' then raise exception 'batch_lay_classes changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.prereq_run_backup_add(uuid,jsonb)'::regprocedure)) <> 'b1657a6bc8fc0be4c2d6b259f4be3072' then raise exception 'prereq_run_backup_add changed since this migration was written: re-read it first.'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.prereq_run_ensure_core(p_batch uuid, p_before date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; g public.cohort_groups; c public.course_prereq_calendars; r record; w jsonb; v_ub uuid; v_cycle integer; v_units jsonb := '[]'::jsonb;
 v_made integer := 0; v_reused integer := 0; v_k integer; v_n integer; v_start date; v_end date; v_new jsonb := '{}'::jsonb; v_later text; v_prev date;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.cohort_type <> 'prerequisite' then raise exception 'Prerequisite batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of));
 if g.id is null then return null; end if;
 select * into c from public.course_prereq_calendars where course_id = g.course_id and calendar = lower(g.calendar);
 if c.course_id is null then return null; end if;
 select min(x.start_date), max(x.end_date) into v_start, v_end from public.prereq_run_plan(g.course_id, g.calendar, p_before) x;
 if v_start is null then return null; end if;
 -- CLASS-CHECKS-ONCE: only a run ending on or after the master start before p_before (and before p_before) can serve p_before
 -- (prereq_run_target is the first master start after a run's end), so the others are not worked out
 select max(z.s) into v_prev from (select m.start_date s from public.course_coe_units m where lower(g.calendar) = 'coe' and m.course_id = g.course_id and m.start_date < p_before
   union all select m.start_date from public.course_voe_units m where lower(g.calendar) = 'voe' and m.course_id = g.course_id and m.start_date < p_before) z;
 -- PREREQ-EXACT-HOURS: an empty run for this unit start laid on other dates (the old rounding) is set aside first
 perform public.prereq_run_set_aside(b.id, x.cycle) from (select u.cycle from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled' group by u.cycle
   having case when max(u.end_date) < p_before and (v_prev is null or max(u.end_date) >= v_prev)
               then public.prereq_run_target(g.course_id, g.calendar, max(u.end_date)) = p_before else false end
      and (min(u.start_date) <> v_start or max(u.end_date) <> v_end)) x;
 for r in select * from public.prereq_run_plan(g.course_id, g.calendar, p_before) x order by x.start_date loop
  select x.id into v_ub from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = r.unit_id and x.status <> 'cancelled'
     and x.start_date = r.start_date and x.end_date = r.end_date
     and coalesce(current_setting('lms.prereq_run_parallel', true), '') <> 'on' -- PREREQ-MASTER-RUNS: a parallel run is laid anew
   order by x.created_at limit 1;
  if v_ub is not null then
   v_reused := v_reused + 1;
  else
   if v_cycle is null then v_cycle := coalesce((select max(x.cycle) from public.intake_batch_units x where x.batch_id = b.id), 0) + 1; end if;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
    values (b.id, r.unit_id, 'prerequisite', g.course_id, r.start_date, r.end_date, b.capacity, null, null,
     left(coalesce(b.name, b.code) || ' · ' || coalesce(r.code, '') || ' · before ' || to_char(p_before, 'DD Mon YYYY'), 120),
     (select coalesce(max(x.sort), 0) + 1 from public.intake_batch_units x where x.batch_id = b.id), v_cycle)
    returning id into v_ub;
   v_new := v_new || jsonb_build_object(r.unit_id::text, v_ub); -- CLASS-CHECKS-ONCE: the run's classes go in below, in one insert
   v_made := v_made + 1;
  end if;
  v_units := v_units || jsonb_build_object('id', v_ub, 'unitId', r.unit_id, 'code', r.code, 'start', r.start_date, 'end', r.end_date, 'hours', r.hours, 'days', r.class_days);
 end loop;
 -- LAZY-PREREQ-RUNS: a new run gets its classes when its first student joins it (prereq_run_classes_follow), not here
 -- rule-policy: technical lazy-prereq-runs 2026-12-17 owner (LAZY-PREREQ-RUNS): a PreReq run keeps classes only while a student is in it; no configurable value.
 if v_new <> '{}'::jsonb and exists (select 1 from jsonb_each_text(v_new) v join public.batch_allocations a on a.batch_id = v.value::uuid and a.allocation_status = 'active') then
  v_later := public.class_checks_later_begin();
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): only the rule's classes (the hours, no rest of the week); no configurable value.
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
   select x.session_date, x.start_time, x.end_time, x.session_type, x.unit_id, 'scheduled', null, null, b.id, (v_new->>x.unit_id::text)::uuid, b.intake_id
     from public.prereq_run_sessions(g.course_id, g.calendar, p_before, null) x where v_new ? x.unit_id::text;
  update public.intake_batch_units u set sessions = least((select count(*) from public.class_sessions cs where cs.unit_batch_id = u.id), 1000)
   where u.id in (select (v.value #>> '{}')::uuid from jsonb_each(v_new) v);
  perform public.class_checks_later_end(v_later);
 end if;
 -- PREREQ-BACKUP-HOURS: the backup classes given at placement (lms.backup_classes) for this run's units, so their hours count
 -- CLASS-CHECKS-ONCE: backup classes are checked at once (a refused slot is skipped there, next slot tried)
 v_later := coalesce(current_setting('lms.class_checks_later', true), ''); perform set_config('lms.class_checks_later', '', true);
 perform public.prereq_run_backup_add(b.id, v_units);
 perform set_config('lms.class_checks_later', v_later, true);
 -- CLASS-CHECKS-ONCE: inside a side sync the batch dates are set once, after all its runs (prereq_batch_runs_sync)
 if v_made > 0 and coalesce(current_setting('lms.prereq_dates_later', true), '') <> 'on' then
  update public.intake_batches x set
    start_date = (select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
    end_date = (select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled')
   where x.id = b.id;
 end if;
 if v_made > 0 then
  perform public.lms_audit('prereq_run_made', 'cohort', b.id::text, null, null, jsonb_build_object('before', p_before, 'start', v_start, 'end', v_end, 'units', v_units));
 end if;
 return jsonb_build_object('batchId', b.id, 'before', p_before, 'start', v_start, 'end', v_end, 'made', v_made, 'reused', v_reused, 'units', v_units);
end $function$;

CREATE OR REPLACE FUNCTION public.prereq_run_ensure_from_core(p_batch uuid, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; g public.cohort_groups; c public.course_prereq_calendars; r record; w jsonb; v_ub uuid; v_cycle integer; v_units jsonb := '[]'::jsonb;
 v_made integer := 0; v_reused integer := 0; v_k integer; v_n integer; v_start date; v_end date;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.cohort_type <> 'prerequisite' then raise exception 'Prerequisite batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of));
 if g.id is null then return null; end if;
 select * into c from public.course_prereq_calendars where course_id = g.course_id and calendar = lower(g.calendar);
 if c.course_id is null then return null; end if;
 select min(x.start_date), max(x.end_date) into v_start, v_end from public.prereq_run_plan_from(g.course_id, g.calendar, p_start) x;
 if v_start is null then return null; end if;
 for r in select * from public.prereq_run_plan_from(g.course_id, g.calendar, p_start) x order by x.start_date loop
  select x.id into v_ub from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = r.unit_id and x.status <> 'cancelled'
     and x.start_date = r.start_date and x.end_date = r.end_date order by x.created_at limit 1;
  if v_ub is not null then
   v_reused := v_reused + 1;
  else
   if v_cycle is null then v_cycle := coalesce((select max(x.cycle) from public.intake_batch_units x where x.batch_id = b.id), 0) + 1; end if;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
    values (b.id, r.unit_id, 'prerequisite', g.course_id, r.start_date, r.end_date, b.capacity, null, null,
     left(coalesce(b.name, b.code) || ' · ' || coalesce(r.code, '') || ' · from ' || to_char(v_start, 'DD Mon YYYY'), 120),
     (select coalesce(max(x.sort), 0) + 1 from public.intake_batch_units x where x.batch_id = b.id), v_cycle)
    returning id into v_ub;
   v_n := 0;
   -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): only the rule's classes (the hours, no rest of the week); no configurable value.
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
    select x.session_date, x.start_time, x.end_time, x.session_type, r.unit_id, 'scheduled', null, null, b.id, v_ub, b.intake_id
      from public.prereq_run_sessions(g.course_id, g.calendar, null, p_start) x where x.unit_id = r.unit_id
       and exists (select 1 from public.batch_allocations a where a.batch_id = v_ub and a.allocation_status = 'active'); -- LAZY-PREREQ-RUNS
   get diagnostics v_n = row_count;
   update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
   v_made := v_made + 1;
  end if;
  v_units := v_units || jsonb_build_object('id', v_ub, 'unitId', r.unit_id, 'code', r.code, 'start', r.start_date, 'end', r.end_date, 'hours', r.hours, 'days', r.class_days);
 end loop;
 -- PREREQ-BACKUP-HOURS: the backup classes given at placement (lms.backup_classes) for this run's units, so their hours count
 perform public.prereq_run_backup_add(b.id, v_units);
 if v_made > 0 then
  update public.intake_batches x set
    start_date = (select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
    end_date = (select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled')
   where x.id = b.id;
  perform public.lms_audit('prereq_run_made', 'cohort', b.id::text, null, null, jsonb_build_object('from', p_start, 'start', v_start, 'end', v_end, 'units', v_units));
 end if;
 return jsonb_build_object('batchId', b.id, 'from', p_start, 'start', v_start, 'end', v_end, 'made', v_made, 'reused', v_reused, 'units', v_units);
end $function$;

CREATE OR REPLACE FUNCTION public.batch_lay_classes(p_batch uuid, p_from date DEFAULT NULL::date, p_strict boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare b public.intake_batches; v_course text; v_from date; v_strict boolean; v_prereq boolean; v_wk numeric;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
 v_ub uuid[]; v_unit text[]; v_code text[]; v_s date[]; v_e date[]; v_left numeric[]; v_rate numeric[]; v_free boolean[]; v_cyc integer[];
 v_used numeric[]; v_cap numeric[]; n integer; i integer; v_pick integer; v_best numeric; v_ratio numeric; v_max date;
 v_off date[]; d date; w record; v_take numeric; v_total integer := 0; v_short text; v_room uuid; v_trainer uuid; v_days integer; v_mon date; v_bare boolean; v_later text;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.batch_week_times t where t.batch_id = b.id) then return 0; end if;
 v_course := public.batch_course(b.id);
 -- ROLL-FORWARD-EMPTY-SOURCE: a source batch with no student, kept only for its copies, gets its classes without room or trainer
 v_bare := public.batch_bare_source(b.id);
 v_prereq := b.cohort_type = 'prerequisite';
 v_wk := coalesce(public.course_weekly_hours(v_course, public.batch_side(b.id)),
   (select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t where t.batch_id = b.id));
 v_strict := coalesce(p_strict, coalesce(current_setting('lms.lay_lenient', true), '') <> 'on');
 v_from := coalesce(p_from, public.course_intake_today() + 1);
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.bulk_classes', 'on', true);
 v_later := public.class_checks_later_begin(); -- CLASS-CHECKS-ONCE: the CoE week check and AVETMISS locations run once, at the end
 -- the planned classes from v_from go (hand-changed, cancelled and attended ones stay)
 delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= v_from and c.status = 'scheduled' and not coalesce(c.is_manual, false)
   and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = c.unit_batch_id and a.class_date = c.session_date);
 -- PREREQ-BACKUP-RULE (Regular): the future backups made by the batch's backup choice go too; they are made again below
 if not v_prereq then
  delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= v_from and c.status = 'scheduled' and c.is_manual
    and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = c.unit_batch_id and a.class_date = c.session_date)
    and exists (select 1 from public.lms_audit_log l where l.action = 'backup_class_added' and l.entity = 'class' and l.entity_id = c.id::text and l.after->>'rule' = 'true');
 end if;
 -- BACKUP-CLASSES: backup classes given at placement (lms.backup_classes) are added as one-off classes of their unit first, so they count
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual)
  select (x->>'date')::date, (x->>'start')::time, (x->>'end')::time, 'theory', u.unit_id, 'scheduled', nullif(x->>'roomId', '')::uuid,
         nullif(x->>'trainerId', '')::uuid, b.id, u.id, b.intake_id, true
    from jsonb_array_elements(coalesce(nullif(current_setting('lms.backup_classes', true), ''), '[]')::jsonb) x
    join public.intake_batch_units u on u.batch_id = b.id and u.status <> 'cancelled'
    join public.cms_course_units cu on cu.id = u.unit_id and cu.code = x->>'code'
   where (x->>'date')::date between u.start_date and u.end_date and (x->>'date')::date >= v_from
     and not exists (select 1 from public.class_sessions o where o.unit_batch_id = u.id and o.session_date = (x->>'date')::date and o.start_time = (x->>'start')::time);
 -- the units still to run, with the hours each still needs (its hours less the classes it keeps)
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a unit's hours are its SLIT hours, else nominal hours; its rate is its master hours a week (CoE hours_week, VoE lane rate), else the side's; no configurable value.
 select array_agg(z.id order by z.ord), array_agg(z.unit_id order by z.ord), array_agg(z.code order by z.ord),
        array_agg(z.s order by z.ord), array_agg(z.e order by z.ord), array_agg(z.left_h order by z.ord), array_agg(z.rate order by z.ord),
        array_agg(z.free order by z.ord), array_agg(z.cyc order by z.ord)
   into v_ub, v_unit, v_code, v_s, v_e, v_left, v_rate, v_free, v_cyc
   from (select u.id, u.unit_id, cu.code,
                u.start_date s,
                u.end_date e,
                greatest(coalesce(cu.slit_hours, cu.nominal_hours, 0) - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0)
                  from public.class_sessions c where c.unit_batch_id = u.id and c.status <> 'cancelled'), 0), 0) left_h,
                coalesce(cu.slit_hours, cu.nominal_hours) is null free,
                coalesce((select m.hours_week from public.course_coe_units m where m.id = u.coe_schedule_id),
                         (select max(r) from public.course_voe_units m, unnest(m.rates) r where m.id = u.voe_schedule_id and r > 0), v_wk) rate,
                coalesce(u.cycle, -1) cyc,
                row_number() over (order by u.start_date, u.sort, cu.code) ord
           from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = b.id and u.status <> 'cancelled' and u.end_date >= v_from
            -- LAZY-PREREQ-RUNS: a PreReq batch lays only the runs a student is in
            and (not v_prereq or exists (select 1 from public.batch_allocations a where a.batch_id = u.id and a.allocation_status = 'active'))) z;
 n := coalesce(array_length(v_ub, 1), 0);
 if n = 0 then
  perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
  perform public.class_checks_later_end(v_later);
  return 0;
 end if;
 select max(x) into v_max from unnest(v_e) x;
 v_off := public.course_off_days(v_course, v_from, v_max);
 v_used := array_fill(0::numeric, array[n]); v_cap := array_fill(0::numeric, array[n]);
 d := v_from;
 while d <= v_max loop
  -- each unit's share of this week (its rate on the week's teaching weekdays inside its dates), counted afresh each Monday
  if d = v_from or extract(isodow from d) = 1 then
   v_mon := d - (extract(isodow from d)::integer - 1);
   for i in 1 .. n loop
    select count(*) into v_days from generate_series(greatest(v_mon, v_s[i]), least(v_mon + 4, v_e[i]), interval '1 day') g where not (g::date = any(v_off));
    v_cap[i] := coalesce(v_rate[i], v_wk) * v_days / 5.0; v_used[i] := 0;
   end loop;
  end if;
  if not (d = any(v_off)) then
   for w in select t.start_time, t.end_time, t.session_type, t.room_id, t.trainer_id, extract(epoch from (t.end_time - t.start_time)) / 3600.0 h
              from public.batch_week_times t where t.batch_id = b.id and t.weekday = extract(isodow from d)::integer order by t.start_time loop
    -- a class kept at that time (hand-changed, cancelled with Can't run, attended) keeps its place
    continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = d and o.start_time < w.end_time and w.start_time < o.end_time);
    v_pick := null; v_best := null;
    for i in 1 .. n loop
     continue when d < v_s[i] or d > v_e[i] or (v_left[i] <= 0.0001 and not v_free[i]);
     if v_prereq and v_wk <= public.course_weekly_hours(v_course, 'coe') then v_pick := i; exit; end if; -- a PreReq run: units back to back, in order
     -- units running together share the week by their rates; one under its share goes first, else the one with most hours left
     v_ratio := case when v_cap[i] > 0 and v_used[i] < v_cap[i] then v_used[i] / v_cap[i] else 1 + 1.0 / (1 + v_left[i]) end;
     if v_best is null or v_ratio < v_best then v_best := v_ratio; v_pick := i; end if;
    end loop;
    continue when v_pick is null;
    v_take := case when v_free[v_pick] then w.h else least(w.h, v_left[v_pick]) end;
    continue when v_take <= 0.0001;
    v_room := case when v_bare then null else coalesce(w.room_id, public.batch_pick('room', b.room_id)) end; -- DAY-STAFF
    v_trainer := case when v_bare then null else coalesce(w.trainer_id, public.batch_pick('trainer', b.default_trainer_id)) end; -- DAY-STAFF
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
     values (d, w.start_time, (w.start_time + make_interval(mins => round(v_take * 60)::integer))::time, coalesce(w.session_type, 'theory'), v_unit[v_pick], 'scheduled',
       v_room, v_trainer, b.id, v_ub[v_pick], b.intake_id);
    v_total := v_total + 1;
    v_left[v_pick] := v_left[v_pick] - v_take; v_used[v_pick] := v_used[v_pick] + v_take;
   end loop;
  end if;
  d := d + 1;
 end loop;
 -- PREREQ-BACKUP-RULE (Regular): each week's lost class hours of a unit left short are made up from the batch's backup slots
 declare r_set text := nullif(current_setting('lms.backup_rule_reg', true), ''); r_rule jsonb; r_x jsonb; r_d date; r_s time; r_e time; r_h numeric; r_w date;
   r_lost numeric; r_ucap numeric; r_budget jsonb := '{}'::jsonb; r_id uuid; r_names text; r_wd integer[];
 begin
  if not v_prereq then
   if r_set is not null then
    r_rule := r_set::jsonb;
    update public.intake_batches set backup_rule = case when not public.backup_rule_on(r_rule) then null else r_rule end where id = b.id;
   else
    r_rule := b.backup_rule;
   end if;
  end if;
  if public.backup_rule_on(r_rule) then
   r_wd := array(select distinct t.weekday from public.batch_week_times t where t.batch_id = b.id);
   for i in 1 .. n loop
    continue when v_free[i] or v_left[i] <= 0.01;
    r_w := greatest(v_s[i], v_from); r_w := r_w - (extract(isodow from r_w)::integer - 1);
    while r_w <= v_e[i] and v_left[i] > 0.01 loop
     if not (r_budget ? r_w::text) then
      -- the class hours this week loses: off days on the batch's class weekdays (from the lay's first day)
      select coalesce(sum((select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t
                             where t.batch_id = b.id and t.weekday = extract(isodow from o.d)::integer)), 0)
        into r_lost from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from), least(r_w + 6, v_max))) o(d);
      -- less the one-off classes this week already holds (backups kept from an earlier lay)
      r_lost := r_lost - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c
                  where c.batch_id = b.id and c.is_manual and c.status <> 'cancelled' and c.session_date between greatest(r_w, v_from) and r_w + 6), 0);
      r_budget := r_budget || jsonb_build_object(r_w::text, r_lost);
     end if;
     r_lost := (r_budget->>r_w::text)::numeric;
     -- UNIT-WEEK-HOURS: this unit's own share of the hours its week loses (its master hours a week / the batch's), less its backups that week
     r_ucap := coalesce((select sum((select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t
                                       where t.batch_id = b.id and t.weekday = extract(isodow from o.d)::integer))
                           from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from, v_s[i]), least(r_w + 6, v_max, v_e[i]))) o(d)), 0)
               * least(1, coalesce(coalesce(v_rate[i], v_wk) / nullif(v_wk, 0), 1))
               - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c
                            where c.unit_batch_id = v_ub[i] and c.is_manual and c.status <> 'cancelled' and c.session_date between greatest(r_w, v_from) and r_w + 6), 0);
     for r_x in select y from jsonb_array_elements(public.backup_week_slots(r_rule, b.id, r_w)) y loop
      exit when r_lost <= 0.01 or v_left[i] <= 0.01 or r_ucap <= 0.01;
      r_d := r_w + ((r_x->>'weekday')::integer - 1); r_s := (r_x->>'start')::time; r_e := (r_x->>'end')::time;

      -- rule-policy: technical continuous-backups 2026-12-14 owner: cap a saved slot by the unit's own losses for both backup modes.
      r_e := r_s + least(r_e - r_s, make_interval(secs => least(r_lost, v_left[i], r_ucap) * 3600));
      continue when r_d < v_from or r_d < v_s[i] or r_d > v_e[i] or r_d = any(v_off);
      continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = r_d and o.status <> 'cancelled' and o.start_time < r_e and o.end_time > r_s);
      r_h := extract(epoch from (r_e - r_s)) / 3600.0;
      -- CLASS-CHECKS-ONCE: a backup slot is checked at once, so a refused slot is skipped (next slot tried) as before
      perform set_config('lms.class_checks_later', '', true);
      begin
       insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual)
        values (r_d, r_s, r_e, 'theory', v_unit[i], 'scheduled', case when v_bare then null else coalesce(nullif(r_x->>'roomId', '')::uuid, public.batch_pick('room', b.room_id)) end,
                case when v_bare then null else coalesce(nullif(r_x->>'trainerId', '')::uuid, public.batch_pick('trainer', b.default_trainer_id)) end, b.id, v_ub[i], b.intake_id, true) -- BACKUP-EXTRA-STAFF
        returning id into r_id;
      exception when others then perform set_config('lms.class_checks_later', 'on', true); continue; -- a clash: the next slot is tried
      end;
      perform set_config('lms.class_checks_later', 'on', true);
      select string_agg(distinct coalesce((select ph.name from hr.public_holidays ph where ph.holiday_date = o.d and ph.status = 'confirmed' limit 1),
               (select ab.label from public.academic_breaks ab where o.d between ab.start_date and ab.end_date and (ab.course_id is null or ab.course_id = v_course) limit 1)), ', ')
        into r_names from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from), least(r_w + 6, v_max))) o(d) where extract(isodow from o.d)::integer = any(r_wd);
      perform public.lms_audit('backup_class_added', 'class', r_id::text, 'Backup hours (the batch''s backup slots)', null,
        jsonb_build_object('code', v_code[i], 'date', r_d, 'start', r_s, 'end', r_e, 'unitBatch', v_ub[i], 'lost', coalesce(r_names, ''), 'rule', true, 'extra', coalesce((r_x->>'extra')::boolean, false)));
      v_left[i] := v_left[i] - r_h; r_lost := r_lost - r_h; r_ucap := r_ucap - r_h; v_total := v_total + 1;
     end loop;
     r_budget := jsonb_set(r_budget, array[r_w::text], to_jsonb(r_lost));
     r_w := r_w + 7;
    end loop;
   end loop;
  end if;
 end;
 update public.intake_batch_units x set sessions = (select count(*) from public.class_sessions c where c.unit_batch_id = x.id and c.status <> 'cancelled')
  where x.id = any(v_ub);
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);

 -- rule-policy: technical continuous-backups 2026-12-14 owner: apply the saved rule after reconstruction and audit shortages per week.
 if v_prereq then
   v_total := v_total + public.batch_prereq_backups_from(b.id, v_from);
   select array_agg(greatest(0, coalesce(cu.slit_hours, cu.nominal_hours, 0) - coalesce(s.hours, 0)) order by q.ord)
     into v_left from unnest(v_ub) with ordinality q(id, ord)
     join public.intake_batch_units u on u.id = q.id join public.cms_course_units cu on cu.id = u.unit_id
     left join lateral (select sum(extract(epoch from (c.end_time - c.start_time)) / 3600) hours
       -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
       from public.class_sessions c where c.unit_batch_id = q.id and c.status <> 'cancelled') s on true;
 else
   perform public.batch_backup_week_audit(b.id, v_from, v_max);
 end if;
 -- a unit that does not get its hours inside its dates
 select string_agg(format('%s is %s hours short (%s – %s)', v_code[q.j], trim_scale(round(v_left[q.j], 1)), to_char(v_s[q.j], 'DD Mon YYYY'), to_char(v_e[q.j], 'DD Mon YYYY')), '; ')
   into v_short from generate_series(1, n) q(j) where not v_free[q.j] and v_left[q.j] > 0.01;
 if v_short is not null then
  if v_strict then
   raise exception 'The batch''s class times do not give every unit its hours inside its dates: %. Add class times or move the unit in the master calendar.', v_short
    using errcode = '23514';
  end if;
  perform public.lms_audit('batch_hours_short', 'intake_batch', b.id::text, v_short, null, jsonb_build_object('from', v_from));
 end if;
 perform public.class_checks_later_end(v_later);
 return v_total;
end $function$;

CREATE OR REPLACE FUNCTION public.prereq_run_backup_add(p_batch uuid, p_units jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare b public.intake_batches; x jsonb; u jsonb; v_mon date; v_sun date; d date; s time; e time; n integer := 0;
 v_list jsonb := coalesce(nullif(current_setting('lms.backup_classes', true), ''), '[]')::jsonb;
 v_rule_set text := nullif(current_setting('lms.backup_rule_pre', true), ''); v_rule jsonb; v_course text; v_off date[]; v_today date := public.course_intake_today();
 w date; v_hol date[]; v_names text; v_h numeric; v_id uuid; i integer; v_k integer; v_nu integer; v_dh numeric; v_days integer; v_have numeric; v_got numeric;
 v_ub uuid[] := '{}'; v_uid text[] := '{}'; v_code text[] := '{}'; v_us date[] := '{}'; v_ue date[] := '{}'; v_hrs numeric[] := '{}'; v_lost numeric[];
 v_slots jsonb; v_ext uuid; v_wds integer[];
begin
  if p_units is null or jsonb_typeof(p_units) <> 'array' or jsonb_array_length(p_units) = 0 then return 0; end if;
  select * into b from public.intake_batches where id = p_batch;
  if b.id is null then return 0; end if;
  -- LAZY-PREREQ-RUNS: backups only for the runs a student is in (a run gets them when its first student joins)
  if b.cohort_type = 'prerequisite' then
    select coalesce(jsonb_agg(y), '[]'::jsonb) into p_units from jsonb_array_elements(p_units) y
     where exists (select 1 from public.batch_allocations a where a.batch_id = (y->>'id')::uuid and a.allocation_status = 'active');
    if jsonb_array_length(p_units) = 0 then return 0; end if;
  end if;
  select min((y->>'start')::date), max((y->>'end')::date) into v_mon, v_sun from jsonb_array_elements(p_units) y;
  v_mon := public.week_monday(v_mon); v_sun := public.week_monday(v_sun) + 6;
  -- PREREQ-BACKUP-HOURS: the backup classes given at placement, each inside its own unit's weeks (UNIT-WEEK-HOURS)
  if jsonb_typeof(v_list) = 'array' then
    for x in select y from jsonb_array_elements(v_list) y where jsonb_typeof(y) = 'object' loop
      u := (select y from jsonb_array_elements(p_units) y where y->>'code' = x->>'code' limit 1);
      continue when u is null;
      d := (x->>'date')::date; s := (x->>'start')::time; e := (x->>'end')::time;
      if d not between public.week_monday((u->>'start')::date) and public.week_monday((u->>'end')::date) + 6 then
        raise exception 'Backup class for % on %: pick a day inside its own weeks of the PreReq run (% – %).', x->>'code', to_char(d, 'Dy DD Mon YYYY'),
          to_char(public.week_monday((u->>'start')::date), 'Dy DD Mon'), to_char(public.week_monday((u->>'end')::date) + 6, 'Dy DD Mon YYYY') using errcode = '22023';
      end if;
      continue when exists (select 1 from public.class_sessions o where o.unit_batch_id = (u->>'id')::uuid and o.session_date = d and o.start_time = s and o.status <> 'cancelled');
      insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual, resources_manual)
        values (d, s, e, 'theory', u->>'unitId', 'scheduled', nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid, b.id, (u->>'id')::uuid, b.intake_id, true, nullif(x->>'trainerId', '') is not null);
      update public.intake_batch_units set sessions = least(coalesce(sessions, 0) + 1, 1000) where id = (u->>'id')::uuid;
      n := n + 1;
    end loop;
  end if;

  -- PREREQ-BACKUP-RULE: the batch's backup rule for every holiday week of the run
  if v_rule_set is not null then
    v_rule := v_rule_set::jsonb;
    update public.intake_batches set backup_rule = case when not public.backup_rule_on(v_rule) then null else v_rule end where id = b.id;
  else
    v_rule := b.backup_rule;
  end if;
  if not public.backup_rule_on(v_rule) then return n; end if;
  for u in select y from jsonb_array_elements(p_units) y order by (y->>'start')::date, y->>'code' loop
    v_ub := v_ub || (u->>'id')::uuid; v_uid := v_uid || (u->>'unitId'); v_code := v_code || (u->>'code');
    v_us := v_us || public.week_monday((u->>'start')::date); v_ue := v_ue || (public.week_monday((u->>'end')::date) + 6);
    v_hrs := v_hrs || coalesce((u->>'hours')::numeric, 0);
  end loop;
  v_nu := coalesce(array_length(v_ub, 1), 0);
  select ub.course_id into v_course from public.intake_batch_units ub where ub.id = v_ub[1];
  v_off := coalesce(public.course_off_days(v_course, v_mon, v_sun), '{}'::date[]);
  v_wds := array(select distinct t.weekday from public.batch_week_times t where t.batch_id = b.id);
  if coalesce(array_length(v_wds, 1), 0) = 0 then
    v_wds := array(select distinct extract(isodow from c.session_date)::int from public.class_sessions c where c.unit_batch_id = any(v_ub) and not c.is_manual and c.status <> 'cancelled');
  end if;

  -- rule-policy: technical continuous-backups 2026-12-14 owner: a holiday edit can only lay backups in the affected week.
  w := coalesce(nullif(current_setting('lms.holiday_backup_week', true), '')::date, v_mon);
  if nullif(current_setting('lms.holiday_backup_week', true), '') is not null then v_sun := w + 6; end if;

  while w <= v_sun loop
    v_hol := coalesce(public.course_backup_holidays(v_course, w, w + 6), '{}'::date[]);
    if array_length(v_hol, 1) > 0 then
      -- what each unit running this week lost to this week's public holidays (inside its own dates), less the backups it has this week
      v_lost := array_fill(0::numeric, array[v_nu]);
      for i in 1 .. v_nu loop
        continue when v_us[i] > w + 6 or v_ue[i] < w;
        select count(*) into v_days from unnest(v_hol) h(d) where h.d between v_us[i] and v_ue[i] and extract(isodow from h.d)::int = any(v_wds);
        continue when v_days = 0;
        select max(t.dh) into v_dh from (select c.session_date, sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) dh from public.class_sessions c
                                          where c.unit_batch_id = v_ub[i] and not c.is_manual and c.status <> 'cancelled' group by c.session_date) t;
        select coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) filter (where c.is_manual and c.session_date between w and w + 6), 0),
               coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0), 0)
          into v_have, v_got from public.class_sessions c where c.unit_batch_id = v_ub[i] and c.status <> 'cancelled';

        -- rule-policy: technical continuous-backups 2026-12-14 owner: for a holiday edit use the actual lost hours, accounting for attendance.
        if nullif(current_setting('lms.holiday_backup_week', true), '') is not null then
          v_lost[i] := (select coalesce(max(q.short), 0) from public.batch_backup_week_units(b.id, w, w + 6) q where q.unit_batch = v_ub[i]);
          continue;
        end if;
        v_lost[i] := greatest(least(v_hrs[i] - v_got, coalesce(v_dh, v_hrs[i] - v_got) * v_days - v_have), 0);
      end loop;
      if exists (select 1 from unnest(v_lost) l where l > 0.0001) then
        select string_agg(distinct ph.name, ', ') into v_names from hr.public_holidays ph where ph.holiday_date = any(v_hol) and ph.status = 'confirmed';
        -- first the free class time of the batch's own week (a half-load week), then the rule's slots
        select coalesce(jsonb_agg(z.slot order by z.d, z.st), '[]'::jsonb) into v_slots from (
          select g::date d, f.st, jsonb_build_object('weekday', extract(isodow from g)::int, 'start', to_char(f.st, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI'),
                   'trainerId', t.trainer_id, 'roomId', t.room_id, 'free', true) slot
            from generate_series(w, w + 6, interval '1 day') g
            join public.batch_week_times t on t.batch_id = b.id and t.weekday = extract(isodow from g)::int
            cross join lateral (select greatest(t.start_time, coalesce(max(o.end_time), t.start_time)) st from public.class_sessions o
                                 where o.batch_id = b.id and o.session_date = g::date and o.status <> 'cancelled' and o.start_time < t.end_time and o.end_time > t.start_time) f
           where f.st < t.end_time) z;
        v_slots := v_slots || coalesce(public.backup_week_slots(v_rule, b.id, w), '[]'::jsonb);
        for x in select y from jsonb_array_elements(v_slots) y loop
          exit when not exists (select 1 from unnest(v_lost) l where l > 0.0001);
          d := w + ((x->>'weekday')::int - 1); s := (x->>'start')::time; e := (x->>'end')::time;

          -- rule-policy: technical continuous-backups 2026-12-14 owner: holiday edits respect the teaching calendar and locked reporting periods.
          continue when d = any(v_off) or d < v_today or public.avetmiss_period_locked(d);
          -- the unit: extra hours go to the unit of the class they extend; else the first unit this week still short (inside its dates)
          v_k := null;
          if coalesce((x->>'extra')::boolean, false) then
            select c.unit_batch_id into v_ext from public.class_sessions c where c.batch_id = b.id and c.session_date = d and c.end_time = s and not c.is_manual and c.status <> 'cancelled' limit 1;
            v_k := array_position(v_ub, v_ext);
            if v_k is not null and (v_lost[v_k] <= 0.0001 or d not between v_us[v_k] and v_ue[v_k]) then v_k := null; end if;
          end if;
          if v_k is null then
            select q.i into v_k from generate_series(1, v_nu) q(i) where v_lost[q.i] > 0.0001 and d between v_us[q.i] and v_ue[q.i] order by q.i limit 1;
          end if;
          continue when v_k is null;
          -- only the hours lost (in quarter hours)
          e := s + least(e - s, make_interval(secs => ceil(v_lost[v_k] * 4) / 4 * 3600));
          continue when e <= s;
          continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = d and o.status <> 'cancelled' and o.start_time < e and o.end_time > s);
          begin
            insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual, resources_manual)
              values (d, s, e, 'theory', v_uid[v_k], 'scheduled', nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid, b.id, v_ub[v_k], b.intake_id, true,
                      nullif(x->>'trainerId', '') is not null and nullif(x->>'roomId', '') is not null) -- BACKUP-EXTRA-STAFF: extra hours keep the extended class's trainer / room
              returning id into v_id;
          exception when others then continue;  -- a clash: the next slot is tried
          end;
          update public.intake_batch_units set sessions = least(coalesce(sessions, 0) + 1, 1000) where id = v_ub[v_k];
          perform public.lms_audit('backup_class_added', 'class', v_id::text, 'Backup hours (the batch''s backup slots)', null,
            jsonb_build_object('code', v_code[v_k], 'date', d, 'start', s, 'end', e, 'unitBatch', v_ub[v_k], 'lost', coalesce(v_names, ''), 'rule', true,
              'extra', coalesce((x->>'extra')::boolean, false), 'free', coalesce((x->>'free')::boolean, false)));
          v_h := extract(epoch from (e - s)) / 3600.0;
          v_lost[v_k] := v_lost[v_k] - v_h; n := n + 1;
        end loop;
      end if;
    end if;
    w := w + 7;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.prereq_run_classes_follow()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare u public.intake_batch_units; b public.intake_batches; g public.cohort_groups; cu public.cms_course_units; v_end date; v_first date; v_n integer := 0;
 v_was text; v_later text; v_ms text; v_bulk text;
begin
 -- LAZY-PREREQ-RUNS: a PreReq run's classes follow its students
 -- rule-policy: technical lazy-prereq-runs 2026-12-17 owner (LAZY-PREREQ-RUNS): a PreReq run keeps classes only while a student is in it; no configurable value.
 select * into u from public.intake_batch_units where id = coalesce(new.batch_id, old.batch_id);
 if u.id is null or coalesce(u.batch_type, '') <> 'prerequisite' then return null; end if;
 select * into b from public.intake_batches where id = u.batch_id;
 if b.id is null or b.cohort_type <> 'prerequisite' or b.archived_at is not null then return null; end if;
 v_ms := coalesce(current_setting('lms.master_sync', true), ''); v_bulk := coalesce(current_setting('lms.bulk_classes', true), '');
 if new.allocation_status = 'active' and (tg_op = 'INSERT' or old.allocation_status is distinct from 'active' or old.batch_id is distinct from new.batch_id) then
  -- the first student of the run: lay its classes from the batch's weekly times (as the master calendar places the run)
  if u.status = 'cancelled' or u.end_date < public.course_intake_today() or exists (select 1 from public.class_sessions c where c.unit_batch_id = u.id) then return null; end if;
  select * into g from public.cohort_groups where id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of));
  if g.id is null then return null; end if;
  select * into cu from public.cms_course_units where id = u.unit_id;
  select max(x.end_date), min(x.start_date) into v_end, v_first from public.intake_batch_units x where x.batch_id = b.id and x.cycle is not distinct from u.cycle and x.status <> 'cancelled';
  v_was := coalesce(current_setting('lms.prereq_week_batch', true), '');
  perform set_config('lms.prereq_week_batch', b.id::text, true);
  v_later := public.class_checks_later_begin();
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
   select x.session_date, x.start_time, x.end_time, x.session_type, u.unit_id, 'scheduled', null, null, b.id, u.id, b.intake_id
     from public.prereq_run_sessions(g.course_id, g.calendar, public.prereq_run_target(g.course_id, g.calendar, v_end), null) x
    where x.unit_id = u.unit_id and x.session_date between u.start_date and u.end_date;
  get diagnostics v_n = row_count;
  if v_n = 0 then -- a run laid from a start date (prereq_run_ensure_from_core)
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
    select x.session_date, x.start_time, x.end_time, x.session_type, u.unit_id, 'scheduled', null, null, b.id, u.id, b.intake_id
      from public.prereq_run_sessions(g.course_id, g.calendar, null, v_first) x
     where x.unit_id = u.unit_id and x.session_date between u.start_date and u.end_date;
   get diagnostics v_n = row_count;
  end if;
  update public.intake_batch_units set sessions = least((select count(*) from public.class_sessions c where c.unit_batch_id = u.id), 1000) where id = u.id;
  perform public.class_checks_later_end(v_later);
  perform set_config('lms.prereq_week_batch', v_was, true);
  -- its backups (the batch's backup rule, or those given at placement)
  v_later := coalesce(current_setting('lms.class_checks_later', true), ''); perform set_config('lms.class_checks_later', '', true);
  perform public.prereq_run_backup_add(b.id, jsonb_build_array(jsonb_build_object('id', u.id, 'unitId', u.unit_id, 'code', cu.code, 'start', u.start_date,
    'end', u.end_date, 'hours', coalesce(cu.slit_hours, cu.nominal_hours, 0))));
  perform set_config('lms.class_checks_later', v_later, true);
 elsif tg_op = 'UPDATE' and old.allocation_status = 'active' and new.allocation_status is distinct from 'active'
   and not exists (select 1 from public.batch_allocations a where a.batch_id = u.id and a.allocation_status = 'active') then
  -- the last student left the run: its future classes go
  perform set_config('lms.master_sync', 'on', true); perform set_config('lms.bulk_classes', 'on', true);
  v_later := public.class_checks_later_begin();
  delete from public.class_sessions c where c.unit_batch_id = u.id and c.session_date > public.course_intake_today() and c.status = 'scheduled'
    and not exists (select 1 from public.lms_attendance_register r where r.unit_batch_id = c.unit_batch_id and r.class_date = c.session_date)
    and not exists (select 1 from public.class_session_changes x where x.session_id = c.id)
    and not exists (select 1 from public.class_session_delivery x where x.session_id = c.id)
    and not exists (select 1 from public.class_reschedule_requests x where x.session_id = c.id)
    and not exists (select 1 from hr.leave_class_moves x where x.session_id = c.id);
  update public.intake_batch_units set sessions = least((select count(*) from public.class_sessions c where c.unit_batch_id = u.id), 1000) where id = u.id;
  perform public.class_checks_later_end(v_later);
  perform set_config('lms.master_sync', v_ms, true); perform set_config('lms.bulk_classes', v_bulk, true);
 end if;
 return null;
end $function$;
REVOKE ALL ON FUNCTION public.prereq_run_classes_follow() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zx_prereq_run_classes ON public.batch_allocations;
CREATE TRIGGER zx_prereq_run_classes AFTER INSERT OR UPDATE OF allocation_status, batch_id ON public.batch_allocations
 FOR EACH ROW EXECUTE FUNCTION public.prereq_run_classes_follow();

-- one-off: the stored future classes of PreReq runs with no student
do $$ declare v_later text; v_n integer;
begin
 perform set_config('lms.master_sync', 'on', true); perform set_config('lms.bulk_classes', 'on', true);
 v_later := public.class_checks_later_begin();
 delete from public.class_sessions c using public.intake_batch_units u
  where u.id = c.unit_batch_id and u.batch_type = 'prerequisite'
    and not exists (select 1 from public.batch_allocations a where a.batch_id = u.id and a.allocation_status = 'active')
    and c.session_date > public.course_intake_today() and c.status = 'scheduled'
     and not exists (select 1 from public.lms_attendance_register r where r.unit_batch_id = c.unit_batch_id and r.class_date = c.session_date)
     and not exists (select 1 from public.class_session_changes x where x.session_id = c.id)
     and not exists (select 1 from public.class_session_delivery x where x.session_id = c.id)
     and not exists (select 1 from public.class_reschedule_requests x where x.session_id = c.id)
     and not exists (select 1 from hr.leave_class_moves x where x.session_id = c.id);
 get diagnostics v_n = row_count;
 update public.intake_batch_units u set sessions = least((select count(*) from public.class_sessions c where c.unit_batch_id = u.id), 1000)
  where u.batch_type = 'prerequisite' and u.sessions is distinct from least((select count(*) from public.class_sessions c where c.unit_batch_id = u.id), 1000);
 perform public.class_checks_later_end(v_later);
 perform set_config('lms.master_sync', '', true); perform set_config('lms.bulk_classes', '', true);
 raise notice 'LAZY-PREREQ-RUNS: % stored classes of PreReq runs with no student removed', v_n;
end $$;
