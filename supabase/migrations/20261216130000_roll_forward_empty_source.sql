-- ROLL-FORWARD-EMPTY-SOURCE (owner, 2026-12-16): a Regular source batch with no student (kept only because its
-- copies, parallel_of, follow its units) still gets its rolled-forward units and classes, but those classes are soft
-- (class_session_soft_x) and hold no room and no trainer; they get them when a student joins the batch, so the no-student guard (batch_resources_need_student) no longer refuses the placement and the
-- empty batch no longer books rooms that clash with real classes. Then SLIT-2026-0289 and ANMOL CHAND are placed again
-- (their timelines must stay identical). Not AVETMISS.
-- placing two students again takes ~220 s on hosted, over its 2-minute statement timeout
set local statement_timeout = '9min';

do $g$ begin
 if (select md5(prosrc) from pg_proc where oid = 'public.intake_roll_forward(uuid,date)'::regprocedure) <> 'ec831684f327d72ecc1cf59a65269b91'
    or (select md5(prosrc) from pg_proc where oid = 'public.batch_lay_classes(uuid,date,boolean)'::regprocedure) <> '4aeacfa31ae14747c419339dc6abe9c1'
    or (select md5(prosrc) from pg_proc where oid = 'public.class_session_soft_x(uuid,uuid,text,date)'::regprocedure) <> '224fb8dac1dd038eb083b1de77ac722e'
    or (select md5(prosrc) from pg_proc where oid = 'public.class_sessions_from_week()'::regprocedure) <> '2b34f5d694e19efc25406d217b67fd72'
    or (select md5(prosrc) from pg_proc where oid = 'public.class_sessions_batch_defaults()'::regprocedure) <> '046822fa51c2077deddf716d8d6d8d22' then
  raise exception 'roll-forward-empty-source: a function this migration replaces changed since this migration was written';
 end if;
end $g$;

create or replace function public.batch_bare_source(p_batch uuid) returns boolean
 language sql stable security definer set search_path = public as $$
 -- rule-policy: technical roll-forward-empty-source 2026-12-16 owner (ROLL-FORWARD-EMPTY-SOURCE): a batch with no student kept only for its copies holds no room or trainer; no configurable value.
 select exists (select 1 from public.intake_batches x where x.parallel_of = p_batch and x.archived_at is null)
  and not public.batch_holds_resources(p_batch);
$$;
comment on function public.batch_bare_source(uuid) is 'ROLL-FORWARD-EMPTY-SOURCE: true for a batch with no student that is kept only because its copies (parallel_of) follow it; its classes get no room or trainer. Not AVETMISS.';
revoke all on function public.batch_bare_source(uuid) from public, anon;
grant execute on function public.batch_bare_source(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.class_session_soft_x(p_batch uuid, p_unit_batch uuid, p_unit text, p_date date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 -- NO-SHARING (owner 2026-12-11): a batch exists only with students, so every class of it holds its room and trainer (busy means busy)
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a PreReq run with no student holds no room or trainer; no configurable value.
 return p_unit_batch is not null
   and exists (select 1 from public.intake_batches b where b.id = p_batch and b.cohort_type = 'prerequisite')
   and not exists (select 1 from public.batch_allocations a where a.batch_id = p_unit_batch and a.allocation_status in ('active', 'suspended'))
  -- rule-policy: technical roll-forward-empty-source 2026-12-16 owner (ROLL-FORWARD-EMPTY-SOURCE): a batch with no student kept only for its copies holds no room or trainer; no configurable value.
  or public.batch_bare_source(p_batch);
end $function$;

CREATE OR REPLACE FUNCTION public.class_sessions_from_week()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare w record;
begin
  -- ROLL-FORWARD-EMPTY-SOURCE: a batch with no student, kept only for its copies, takes no room or trainer
  if (new.trainer_id is null or new.room_id is null) and not public.batch_bare_source(new.batch_id) then
    select t.trainer_id, t.room_id into w from public.intake_class_times t
     where t.batch_id = new.batch_id and t.weekday = extract(isodow from new.session_date) and t.start_time = new.start_time limit 1;
    if found then
      new.trainer_id := coalesce(new.trainer_id, w.trainer_id);
      new.room_id := coalesce(new.room_id, w.room_id);
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.class_sessions_batch_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches;
begin
  -- ROLL-FORWARD-EMPTY-SOURCE: a batch with no student, kept only for its copies, takes no room or trainer
  if (new.trainer_id is null or new.room_id is null) and not public.batch_bare_source(new.batch_id) then
    select * into b from public.intake_batches where id = new.batch_id;
    new.trainer_id := coalesce(new.trainer_id, b.default_trainer_id);
    new.room_id := coalesce(new.room_id, b.room_id);
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.intake_roll_forward(p_group uuid, p_until date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; r public.intake_batches; pb public.intake_batches; v_until date := coalesce(p_until, (current_date + interval '18 months')::date);
  cyc record; v_plan jsonb; u jsonb; v_ub uuid; v_n integer; w record; v_m integer; v_p integer; v_k integer; v_rows integer := 0; v_classes integer := 0;
  v_room uuid; v_own boolean; v_bare boolean; v_total integer; pp record; v_prows integer := 0; v_pfill jsonb;
begin
 perform set_config('lms.master_sync', 'on', true); -- REGULAR-MASTER-ONLY: the system's own change
 perform set_config('lms.lay_lenient', 'on', true); -- WEEKLY-HOURS-ONLY
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohorts.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
 if r.id is null then return jsonb_build_object('units', 0, 'classes', 0); end if;
 -- BATCH-AT-FIRST-STUDENT: a batch made for its first student keeps its one trainer and room on every class
 v_own := exists (select 1 from public.lms_audit_log l where l.action = 'batch_made_for_student' and l.entity_id = r.id::text);
 -- ROLL-FORWARD-EMPTY-SOURCE: a source batch with no student, kept only for its copies, gets its classes without room or trainer
 v_bare := public.batch_bare_source(r.id);
 select * into pb from public.intake_batches where group_id = g.id and cohort_type = 'prerequisite' and archived_at is null order by start_date limit 1;
 perform set_config('rto.carry_over_planning', 'on', true);
 v_room := coalesce(r.room_id, (select t.room_id from public.intake_class_times t where t.intake_id = public.cohort_week_intake(g.course_id, g.calendar) and t.room_id is not null order by t.sort limit 1));
 select coalesce(max(sort), 0) into v_total from public.intake_batch_units where batch_id = r.id;
 for cyc in select m.cycle, min(m.start_date) s from (
     select cycle, start_date from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
     union all select cycle, start_date from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
   group by m.cycle having min(m.start_date) > coalesce(r.start_date, g.start_date) and min(m.start_date) <= v_until order by 2 loop
  -- the Regular batch: this cycle's units it does not have yet, with their classes
  v_plan := public.cohort_plan(g.course_id, g.calendar, cyc.s, r.slot_id);
  for u in select * from jsonb_array_elements(v_plan->'units') loop
   continue when exists (select 1 from public.intake_batch_units x where x.batch_id = r.id and x.status <> 'cancelled'
     and (x.coe_schedule_id = (u->>'occurrenceId')::uuid or x.voe_schedule_id = (u->>'occurrenceId')::uuid
          or (x.unit_id = u->>'unitId' and (x.start_date = (u->>'start')::date or x.cycle = cyc.cycle))));
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, coe_schedule_id, voe_schedule_id, sort, cycle)
    values (r.id, u->>'unitId', 'regular', g.course_id, (u->>'start')::date, (u->>'end')::date, r.capacity, null, v_room, left(g.name || ' · ' || (u->>'code') || ' · cycle ' || cyc.cycle, 120),
     case when g.calendar = 'coe' then (u->>'occurrenceId')::uuid end, case when g.calendar = 'voe' then (u->>'occurrenceId')::uuid end, v_total + 1, cyc.cycle)
    returning id into v_ub;
   v_total := v_total + 1; v_rows := v_rows + 1; v_n := 0;
   -- the classes, as cohort_create makes them from the booked week (a unit sharing days with another takes them in turn)
   for w in select distinct on (d.day, d.start_time, d.end_time) d.* from public.cohort_week_days(g.course_id, g.calendar, (u->>'start')::date, (u->>'end')::date) d
     order by d.day, d.start_time, d.end_time, d.room_id nulls last loop
    continue when exists (select 1 from public.class_sessions o where o.batch_id = r.id and o.session_date = w.day and o.status <> 'cancelled'
                            and o.start_time < w.end_time and w.start_time < o.end_time);
    select count(*), count(*) filter (where (x->>'start')::date < (u->>'start')::date or ((x->>'start')::date = (u->>'start')::date and x->>'code' < u->>'code'))
      into v_m, v_p from jsonb_array_elements(v_plan->'units') x where w.day between (x->>'start')::date and (x->>'end')::date;
    v_k := (select count(distinct t2.start_time) from public.intake_class_times t2 where t2.intake_id = public.cohort_week_intake(g.course_id, g.calendar)
              and t2.weekday = extract(isodow from w.day)::integer and t2.start_time < w.start_time);
    continue when v_m > 1 and ((w.day - (v_plan->>'start')::date) + v_k) % v_m <> v_p;
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
     values (w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), u->>'unitId', 'scheduled', case when v_bare then null when v_own then coalesce(r.room_id, w.room_id) else w.room_id end, case when v_bare then null when v_own then coalesce(r.default_trainer_id, w.trainer_id) else w.trainer_id end, r.id, v_ub);
    v_n := v_n + 1;
   end loop;
   update public.intake_batch_units ub set sessions = v_n,
     trainer_id = (select cs.trainer_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.trainer_id is not null group by cs.trainer_id order by count(*) desc, cs.trainer_id limit 1),
     classroom_id = coalesce((select cs.room_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.room_id is not null group by cs.room_id order by count(*) desc, cs.room_id limit 1), ub.classroom_id)
    where ub.id = v_ub;
   v_classes := v_classes + v_n;
  end loop;
  -- the Prerequisite batch repeats each cycle with its own weekly classes
  if pb.id is not null and not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar)
     and exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id and x.status <> 'cancelled')
     and not exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id and x.status <> 'cancelled' and (x.cycle = cyc.cycle or x.start_date >= cyc.s)) then
   for u in select * from jsonb_array_elements(public.prereq_batch_plan(g.course_id, cyc.s)->'units') loop
    continue when exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id and x.unit_id = u->>'unitId' and x.cycle = cyc.cycle);
    insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
     values (pb.id, u->>'unitId', 'prerequisite', g.course_id, (u->>'start')::date, (u->>'end')::date, pb.capacity, pb.default_trainer_id, pb.room_id,
      left(coalesce(pb.name, pb.code) || ' · ' || coalesce(u->>'code', '') || ' · cycle ' || cyc.cycle, 120),
      (select coalesce(max(sort), 0) + 1 from public.intake_batch_units where batch_id = pb.id), cyc.cycle)
     returning id into v_ub;
    v_n := 0;
    for pp in select distinct extract(isodow from s.session_date)::integer wd, s.start_time, s.end_time, s.session_type, s.room_id, s.trainer_id
      from public.class_sessions s where s.batch_id = pb.id and s.status <> 'cancelled' and not s.is_manual and s.unit_batch_id <> v_ub loop
     insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
      select d::date, pp.start_time, pp.end_time, pp.session_type, u->>'unitId', 'scheduled', pp.room_id, pp.trainer_id, pb.id, v_ub, pb.intake_id
      from generate_series((u->>'start')::date, (u->>'end')::date, interval '1 day') d

      -- rule-policy: technical continuous-backups 2026-12-14 owner: use the same off-day calendar when copying legacy PreReq weeks.
      where extract(isodow from d)::integer = pp.wd and not d::date = any(public.course_off_days(g.course_id, (u->>'start')::date, (u->>'end')::date))
        and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id));
     get diagnostics v_k = row_count; v_n := v_n + v_k;
    end loop;
    update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
    v_prows := v_prows + 1; v_classes := v_classes + v_n;
   end loop;
  end if;
 end loop;
 v_classes := v_classes + public.batch_lay_classes(r.id, greatest(public.course_intake_today() + 1, coalesce(r.start_date, public.course_intake_today() + 1)), false); -- WEEKLY-HOURS-ONLY
 update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = r.id and status <> 'cancelled') where id = r.id;
 -- PREREQ-MASTER-CALENDARS: the Prerequisite batch follows the PreReq master of its calendar
 if pb.id is not null and exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar) then
  v_pfill := public.prereq_batch_fill(pb.id, v_until);
  v_prows := v_prows + coalesce((v_pfill->>'units')::integer, 0); v_classes := v_classes + coalesce((v_pfill->>'classes')::integer, 0);
 end if;
 if pb.id is not null then

  -- rule-policy: technical continuous-backups 2026-12-14 owner: later legacy cycles also inherit the batch's saved backup rule.
  if v_prows > 0 then v_classes := v_classes + public.batch_prereq_backups_from(pb.id, public.course_intake_today()); end if;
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
 perform set_config('lms.lay_lenient', '', true);
 return jsonb_build_object('until', v_until, 'units', v_rows, 'prerequisiteUnits', v_prows, 'classes', v_classes,
   'end', (select end_date from public.intake_batches where id = r.id));
end $function$;

do $x$ declare d text; begin
 -- batch_lay_classes: the hosted body (md5-guarded above) with ROLL-FORWARD-EMPTY-SOURCE edits applied below
 d := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
 d := replace(d, 'v_days integer; v_mon date;', 'v_days integer; v_mon date; v_bare boolean;');
 d := replace(d, E' v_course := public.batch_course(b.id);\n', E' v_course := public.batch_course(b.id);\n -- ROLL-FORWARD-EMPTY-SOURCE: a source batch with no student, kept only for its copies, gets its classes without room or trainer\n v_bare := public.batch_bare_source(b.id);\n');
 d := replace(d, 'v_room := coalesce(w.room_id, public.batch_pick(''room'', b.room_id));', 'v_room := case when v_bare then null else coalesce(w.room_id, public.batch_pick(''room'', b.room_id)) end;');
 d := replace(d, 'v_trainer := coalesce(w.trainer_id, public.batch_pick(''trainer'', b.default_trainer_id));', 'v_trainer := case when v_bare then null else coalesce(w.trainer_id, public.batch_pick(''trainer'', b.default_trainer_id)) end;');
 d := replace(d, 'coalesce(nullif(r_x->>''roomId'', '''')::uuid, public.batch_pick(''room'', b.room_id)),', 'case when v_bare then null else coalesce(nullif(r_x->>''roomId'', '''')::uuid, public.batch_pick(''room'', b.room_id)) end,');
 d := replace(d, 'coalesce(nullif(r_x->>''trainerId'', '''')::uuid, public.batch_pick(''trainer'', b.default_trainer_id)), b.id', 'case when v_bare then null else coalesce(nullif(r_x->>''trainerId'', '''')::uuid, public.batch_pick(''trainer'', b.default_trainer_id)) end, b.id');
 if (length(d) - length(replace(d, 'v_bare', ''))) / 6 <> 6 then raise exception 'roll-forward-empty-source: batch_lay_classes edit count %', (length(d) - length(replace(d, 'v_bare', ''))) / 6; end if;
 execute d;
end $x$;

do $rp$
declare r record; b jsonb; a jsonb; bi jsonb; ai jsonb; s jsonb;
begin
  perform set_config('lms.prereq_release', 'on', true); -- the system places as the batch admin (as the PreReq release does)
  for r in select e.id, e.home_cohort_id from public.intake_enrolments e
            where e.id in ('538d021f-a968-4aa3-a30f-8d8a2dab799e', 'ca21cc47-d356-4219-a1eb-ff9292ce95a6') and e.archived_at is null order by e.id loop
    perform set_config('lms.timeline_system', 'on', true);
    b := public.student_timeline(r.id);
    select jsonb_agg(jsonb_build_array(x->>'kind', x->>'code', x->>'start', x->>'end', x->>'batch') order by x->>'start', x->>'code') into bi from jsonb_array_elements(b->'items') x;
    s := public.student_place(r.id, (b->>'first')::date, r.home_cohort_id, null, null, 'Placed again through student_place (ROLL-FORWARD-EMPTY-SOURCE)', '{"again": "true"}'::jsonb);
    perform set_config('lms.timeline_system', 'on', true);
    a := public.student_timeline(r.id);
    select jsonb_agg(jsonb_build_array(x->>'kind', x->>'code', x->>'start', x->>'end', x->>'batch') order by x->>'start', x->>'code') into ai from jsonb_array_elements(a->'items') x;
    if ai is distinct from bi then
      raise exception 'ROLL-FORWARD-EMPTY-SOURCE: the timeline of enrolment % changed (% items before, % after): nothing was saved.', r.id, jsonb_array_length(bi), jsonb_array_length(ai);
    end if;
  end loop;
  perform set_config('lms.timeline_system', '', true);
  perform set_config('lms.prereq_release', '', true);
end $rp$;
