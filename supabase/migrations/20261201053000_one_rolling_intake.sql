-- ONE-ROLLING-INTAKE (owner, 2026-12-01: "merge the regular and imported intake into one intake, students join any time; don't move the catch-up
-- batches out of their intake: each intake has one Regular and one Prerequisite batch, both rolling (they keep on running and repeating), and
-- multiple Catch-up batches for exceptions").
-- (1) One live intake per course and CoE / VoE (unique index); cohort_group_create refuses a second one. The Imported intake becomes the course's
--     intake (imported = false, renamed); its students, places, catch-up batches and history are kept.
-- (2) A batch unit row has a cycle (the master calendar cycle a rolled-forward row belongs to; null for the rows a batch was made with). One unit
--     per batch stays the rule for rows without a cycle; a rolling batch holds a unit once per cycle. The aXcelerate class import and the intake
--     merge keep their "one row per unit" upsert on the rows without a cycle.
-- (3) intake_roll_forward(group, until): the Regular batch keeps running: each later cycle of the master calendar up to the date (default 18
--     months ahead) is added to it, unit by unit, with its classes from the course's weekly class times (as cohort_create makes them); the
--     Prerequisite batch repeats each cycle the same way with its own weekly classes. A unit already in the batch for that occurrence is left as it
--     is, so it can run again safely. Run when an intake is made, before a student is placed, and from the intake card.
-- (4) imported_cohort_for joins imported students to the course's intake (rolled forward); cohort_add_member rolls the intake forward first, so a
--     unit the intake has already run is placed in its next cycle in the same Regular batch.

-- (1)
update public.cohort_groups g set imported = false,
  name = left(coalesce((select c.code from public.cms_courses c where c.id = g.course_id), 'Course') || ' ' || upper(g.calendar) || ' intake', 120)
 where g.imported and g.archived_at is null
   and not exists (select 1 from public.cohort_groups o where o.course_id = g.course_id and o.calendar = g.calendar and o.archived_at is null and not o.imported);
update public.intake_batches b set name = left(g.name || case b.cohort_type when 'prerequisite' then ' · Prerequisite' else '' end, 120)
  from public.cohort_groups g where b.group_id = g.id and g.archived_at is null and b.archived_at is null and b.cohort_type in ('regular', 'prerequisite')
   and b.name like '%Imported%';
update public.intake_batch_units u set name = left(g.name || ' · ' || (select cu.code from public.cms_course_units cu where cu.id = u.unit_id), 120)
  from public.intake_batches b join public.cohort_groups g on g.id = b.group_id
 where u.batch_id = b.id and b.cohort_type in ('regular', 'prerequisite') and u.name like '%Imported%';
create unique index cohort_groups_one_live on public.cohort_groups(course_id, calendar) where archived_at is null;

-- (2)
alter table public.intake_batch_units add column cycle integer check (cycle is null or cycle between 1 and 1000);
alter table public.intake_batch_units drop constraint intake_batch_units_key;
create unique index intake_batch_units_key on public.intake_batch_units(batch_id, unit_id) where cycle is null;
create unique index intake_batch_units_cycle_key on public.intake_batch_units(batch_id, unit_id, cycle) where cycle is not null;

do $$
declare d text; a text;
begin
  foreach a in array array['public.axcelerate_batch_unit(uuid, text, date, date, integer, uuid)', 'public.rto_intake_merge'] loop
    d := pg_get_functiondef(case when a like '%(%' then a::regprocedure::oid else a::regproc::oid end);
    if (length(d) - length(replace(d, 'on conflict (batch_id, unit_id)', ''))) / length('on conflict (batch_id, unit_id)') <> 1 then
      raise exception '%: on conflict anchor not found once', a;
    end if;
    d := replace(d, 'on conflict (batch_id, unit_id)', 'on conflict (batch_id, unit_id) where cycle is null');
    execute d;
  end loop;

  -- (1) one intake per course and calendar
  d := pg_get_functiondef('public.cohort_group_create(text, text, date, text, integer, text)'::regprocedure);
  a := E' v_plan := public.cohort_plan(p_course, p_calendar, p_start, null);\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cohort_group_create: plan anchor not found once'; end if;
  d := replace(d, a, E' -- ONE-ROLLING-INTAKE: one intake per course and calendar; students join it any time\n'
    || E' if exists (select 1 from public.cohort_groups x where x.course_id = p_course and x.calendar = p_calendar and x.archived_at is null) then\n'
    || E'  raise exception ''This course already has its % intake: students join it any time and it keeps running.'', upper(p_calendar) using errcode = ''23505'';\n'
    || E' end if;\n' || a);
  execute d;
end $$;

-- (3)
create function public.intake_roll_forward(p_group uuid, p_until date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; r public.intake_batches; pb public.intake_batches; v_until date := coalesce(p_until, (current_date + interval '18 months')::date);
  cyc record; v_plan jsonb; u jsonb; v_ub uuid; v_n integer; w record; v_m integer; v_p integer; v_k integer; v_rows integer := 0; v_classes integer := 0;
  v_room uuid; v_total integer; pp record; v_prows integer := 0;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohorts.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
 if r.id is null then return jsonb_build_object('units', 0, 'classes', 0); end if;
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
     values (w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), u->>'unitId', 'scheduled', w.room_id, w.trainer_id, r.id, v_ub);
    v_n := v_n + 1;
   end loop;
   update public.intake_batch_units ub set sessions = v_n,
     trainer_id = (select cs.trainer_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.trainer_id is not null group by cs.trainer_id order by count(*) desc, cs.trainer_id limit 1),
     classroom_id = coalesce((select cs.room_id from public.class_sessions cs where cs.unit_batch_id = v_ub and cs.room_id is not null group by cs.room_id order by count(*) desc, cs.room_id limit 1), ub.classroom_id)
    where ub.id = v_ub;
   v_classes := v_classes + v_n;
  end loop;
  -- the Prerequisite batch repeats each cycle with its own weekly classes
  if pb.id is not null and exists (select 1 from public.intake_batch_units x where x.batch_id = pb.id and x.status <> 'cancelled')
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
      from public.class_sessions s where s.batch_id = pb.id and s.status <> 'cancelled' and s.unit_batch_id <> v_ub loop
     insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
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
 update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = r.id and status <> 'cancelled') where id = r.id;
 if pb.id is not null then
  update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = pb.id and status <> 'cancelled') where id = pb.id;
 end if;
 if v_rows + v_prows > 0 then
  perform public.lms_audit('intake_rolled_forward', 'cohort_group', g.id::text, null, null, jsonb_build_object('until', v_until, 'regularUnits', v_rows, 'prerequisiteUnits', v_prows, 'classes', v_classes));
 end if;
 return jsonb_build_object('until', v_until, 'units', v_rows, 'prerequisiteUnits', v_prows, 'classes', v_classes,
   'end', (select end_date from public.intake_batches where id = r.id));
end $$;
revoke all on function public.intake_roll_forward(uuid, date) from public, anon;
grant execute on function public.intake_roll_forward(uuid, date) to authenticated;

-- (1), (4)
do $$
declare d text; a text;
begin
  d := pg_get_functiondef('public.cohort_group_create(text, text, date, text, integer, text)'::regprocedure);
  a := E' perform public.lms_audit(''cohort_group_created''';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cohort_group_create: audit anchor not found once'; end if;
  d := replace(d, a, E' perform public.intake_roll_forward(v_group); -- ONE-ROLLING-INTAKE: the Regular batch keeps running\n' || a);
  execute d;

  d := pg_get_functiondef('public.imported_cohort_for(text, text)'::regprocedure);
  a := E' select g.id into v_group from public.cohort_groups g\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'imported_cohort_for: anchor not found once'; end if;
  d := replace(d, a, E' -- ONE-ROLLING-INTAKE: the course''s intake for the calendar, rolled forward\n'
    || E' select g.id into v_group from public.cohort_groups g where g.course_id = p_course and g.calendar = p_calendar and g.archived_at is null limit 1;\n'
    || E' if v_group is not null then perform public.intake_roll_forward(v_group); return v_group; end if;\n' || a);
  a := E'   update public.cohort_groups set imported = true where id = (r->>''groupId'')::uuid;\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'imported_cohort_for: imported anchor not found once'; end if;
  d := replace(d, a, '');
  d := replace(d, '|| '' Imported '' ||', '|| '' intake from '' ||');
  execute d;

  d := pg_get_functiondef('public.cohort_add_member(uuid, uuid, text, text, text)'::regprocedure);
  a := E'  -- MID-JOINER: prerequisite units first, in the intake''s Prerequisite batch\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cohort_add_member: anchor not found once'; end if;
  d := replace(d, a, E'  perform public.intake_roll_forward(c.group_id); -- ONE-ROLLING-INTAKE: a unit already run goes to its next cycle here\n' || a);
  execute d;
end $$;
