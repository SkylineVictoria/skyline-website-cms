-- PREREQ-MASTER-RUNS (owner 2026-12-16, final rule, replaces one PreReq batch per Regular batch): everything follows the master, no exceptions.
--  * One master per course + side (CoE / VoE) sets every unit date; every Regular batch follows it. A batch's own calendar (own_calendar)
--    and Regular unit dates off the master are refused; batches that had one go back to the master.
--  * One PreReq batch per course + side, on the same master: a PreReq run before EVERY master unit start (ending the day before). It feeds
--    every Regular batch of that course + side; a Regular batch made is linked to it (and it is made with the first Regular batch).
--    Rule: a Regular batch follows the PreReq batch of its own course + side.
--  * A student joins the run right before their chosen unit start (unit 3 on 26 Apr -> the run of 19-25 Apr), then Regular from that unit.
--  * Runs with no student are soft (no room or trainer held). A full run opens a parallel run for the same weeks (runs of one PreReq batch
--    may share a time: the class key carries the run).
--  * A master change moves the Regular units (master_follow_apply) and the PreReq runs (prereq_side_dirty, synced at commit) together.
-- AVETMISS: none (batch structure only; unit activity dates still come from the unit batches, AVM-ACT-05).

-- a PreReq run with no student holds nothing: its classes are soft (no room or trainer) until its first student; every other class holds its
-- room and trainer as before (NO-SHARING). batch_soft_sync books a run's classes when a student joins it and releases them when the last leaves.
create or replace function public.class_session_soft_x(p_batch uuid, p_unit_batch uuid, p_unit text, p_date date)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
 -- NO-SHARING (owner 2026-12-11): a batch exists only with students, so every class of it holds its room and trainer (busy means busy)
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a PreReq run with no student holds no room or trainer; no configurable value.
 return p_unit_batch is not null
   and exists (select 1 from public.intake_batches b where b.id = p_batch and b.cohort_type = 'prerequisite')
   and not exists (select 1 from public.batch_allocations a where a.batch_id = p_unit_batch and a.allocation_status in ('active', 'suspended'));
end $function$;

-- runs of one PreReq batch may overlap in time (unit starts closer together than the PreReq takes: one run before each of them); they are
-- parallel runs, not a clash in the batch. A room or trainer clash still counts when both runs hold their room and trainer.
create or replace function public.prereq_other_run(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
 select coalesce((select a.batch_id = b.batch_id and a.cycle is distinct from b.cycle
   and exists (select 1 from public.intake_batches x where x.id = a.batch_id and x.cohort_type = 'prerequisite')
   from public.intake_batch_units a, public.intake_batch_units b where a.id = p_a and b.id = p_b), false);
$function$;
revoke all on function public.prereq_other_run(uuid, uuid) from public, anon, authenticated;
do $cl$
declare d text; n text;
begin
 d := pg_get_functiondef('public.class_session_clash_ex(uuid,uuid,text,uuid,uuid,date,time,time,uuid)'::regprocedure);
 n := replace(d, $a$declare v_batch uuid; v_room uuid; v_tr uuid[]; c record; v_soft boolean;$a$,
   $a$declare v_batch uuid; v_room uuid; v_tr uuid[]; c record; v_soft boolean; v_ub uuid; -- PREREQ-MASTER-RUNS: v_ub = the class's run unit$a$);
 n := replace(n, $a$  v_soft := public.class_session_soft_x(v_batch, (select x.unit_batch_id from public.class_sessions x where x.id = p_id), p_unit, p_date);$a$,
   $a$  v_ub := coalesce(nullif(current_setting('lms.unit_batch_id', true), '')::uuid, (select x.unit_batch_id from public.class_sessions x where x.id = p_id));
  v_soft := public.class_session_soft_x(v_batch, v_ub, p_unit, p_date);$a$);
 n := replace(n, $a$              and (x.batch_id is not distinct from v_batch or (not x.soft and not v_soft)) loop
    if c.batch_id = v_batch then return$a$,
   $a$              and ((x.batch_id is not distinct from v_batch and not public.prereq_other_run(v_ub, x.unit_batch_id)) or (not x.soft and not v_soft)) loop
    -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): parallel PreReq runs of one batch are not a batch clash; no configurable value.
    if c.batch_id = v_batch and not public.prereq_other_run(v_ub, c.unit_batch_id) then return$a$);
 if n = d or n not like '%v_ub := coalesce(nullif(current_setting(''lms.unit_batch_id''%' or n not like '%parallel PreReq runs of one batch are not a batch clash%' then
  raise exception 'PREREQ-MASTER-RUNS: class_session_clash_ex is not the expected version.';
 end if;
 execute n;
 d := pg_get_functiondef('public.class_sessions_no_clash()'::regprocedure);
 n := replace(d, $a$perform set_config('lms.batch_id', new.batch_id::text, true); v_problem$a$,
   $a$perform set_config('lms.batch_id', new.batch_id::text, true); perform set_config('lms.unit_batch_id', coalesce(new.unit_batch_id::text, ''), true); v_problem$a$);
 n := replace(n, $a$perform set_config('lms.batch_id', '', true); if v_problem$a$, $a$perform set_config('lms.batch_id', '', true); perform set_config('lms.unit_batch_id', '', true); if v_problem$a$);
 if n = d or n not like '%lms.unit_batch_id'', '''', true); if v_problem%' then raise exception 'PREREQ-MASTER-RUNS: class_sessions_no_clash is not the expected version.'; end if;
 execute n;
end $cl$;
-- the same: two runs of one PreReq batch may have a class at the same start time (the batch's unique class key carries the run)
-- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): the PreReq run is part of the class key; no configurable value.
alter table public.class_sessions add column if not exists run_cycle integer not null default 0;
comment on column public.class_sessions.run_cycle is
  'Not AVETMISS. PREREQ-MASTER-RUNS: the PreReq run (cycle) of a class of a PreReq batch, set on classes saved from 20261215310000, so parallel runs of one batch may share a time; 0 for every other class.';
create or replace function public.class_sessions_run_cycle()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): parallel PreReq runs of one batch; no configurable value.
 new.run_cycle := coalesce((select u.cycle from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id
   where u.id = new.unit_batch_id and b.id = new.batch_id and b.cohort_type = 'prerequisite'), 0);
 return new;
end $function$;
drop trigger if exists class_sessions_00_run_cycle on public.class_sessions;
create trigger class_sessions_00_run_cycle before insert or update of unit_batch_id, batch_id on public.class_sessions
  for each row execute function public.class_sessions_run_cycle();
drop index if exists public.class_sessions_batch_date_start_key;
create unique index class_sessions_batch_date_start_key on public.class_sessions (batch_id, session_date, start_time, run_cycle);
do $gen$
declare d text; n text;
begin
 d := pg_get_functiondef('public.rto_class_sessions_generate'::regproc);
 n := replace(d, 'on conflict (batch_id, session_date, start_time)', 'on conflict (batch_id, session_date, start_time, run_cycle)');
 if n = d then raise exception 'PREREQ-MASTER-RUNS: rto_class_sessions_generate is not the expected version.'; end if;
 execute n;
end $gen$;

-- prereq_master_sync lays many runs of one course in one step: the course's PreReq units are worked out once per sync (they cannot change
-- during it), not again for every run (hosted: about 310 runs)
create or replace function public.course_prereq_units_memo(p_course text)
returns table(unit_id text, code text, name text, weeks integer, sort integer)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare k text := 'lms.pu_' || md5(coalesce(p_course, '')); v text;
begin
 if coalesce(current_setting('lms.prereq_units_memo', true), '') <> 'on' then
  return query select * from public.course_prereq_units(p_course);
  return;
 end if;
 v := nullif(current_setting(k, true), '');
 if v is null then
  v := coalesce((select jsonb_agg(to_jsonb(x)) from public.course_prereq_units(p_course) x), '[]'::jsonb)::text;
  perform set_config(k, v, true);
 end if;
 return query select x.unit_id, x.code, x.name, x.weeks, x.sort from jsonb_to_recordset(v::jsonb) x(unit_id text, code text, name text, weeks integer, sort integer);
end $function$;
revoke all on function public.course_prereq_units_memo(text) from public, anon, authenticated;
do $mu$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_run_sessions(text,text,date,date)'::regprocedure);
 n := replace(d, 'from public.course_prereq_units(p_course) p join public.cms_course_units cu on cu.id = p.unit_id;',
   'from public.course_prereq_units_memo(p_course) p join public.cms_course_units cu on cu.id = p.unit_id; -- PREREQ-MASTER-RUNS: once per sync');
 if n = d then raise exception 'PREREQ-MASTER-RUNS: prereq_run_sessions is not the expected version.'; end if;
 execute n;
end $mu$;


-- 1. a batch has no calendar of its own; Regular unit dates are the master's
update public.intake_batches set own_calendar = false where own_calendar; -- test data back to the master
create or replace function public.batch_master_only()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): every batch follows the master; no configurable value.
 if new.own_calendar then
  raise exception '% follows the master calendar of its course and side: a batch has no calendar of its own (change the master calendar instead).',
   coalesce(new.name, new.code, 'This batch') using errcode = '23514';
 end if;
 return new;
end $function$;
drop trigger if exists a0_batch_master_only on public.intake_batches;
create trigger a0_batch_master_only before insert or update of own_calendar on public.intake_batches
  for each row execute function public.batch_master_only();

create or replace function public.batch_unit_master_dates()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare b public.intake_batches; g public.cohort_groups;
begin
 if new.status = 'cancelled' or new.start_date is null or new.start_date <= public.course_intake_today() then return new; end if;
 if tg_op = 'UPDATE' and new.start_date is not distinct from old.start_date and new.unit_id is not distinct from old.unit_id
    and new.status is not distinct from old.status then return new; end if;
 select * into b from public.intake_batches where id = new.batch_id;
 if b.cohort_type is distinct from 'regular' then return new; end if;
 select * into g from public.cohort_groups where id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of));
 if g.id is null or not exists (select 1 from public.master_side_rows(g.course_id, lower(g.calendar))) then return new; end if;
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): Regular unit dates are the master's; no configurable value.
 if not exists (select 1 from public.master_side_rows(g.course_id, lower(g.calendar)) m where m.unit_id = new.unit_id and m.start_date = new.start_date) then
  raise exception '% of % does not start on % on the % master calendar: every Regular batch follows the master of its course and side (change the master calendar instead).',
   coalesce((select cu.code from public.cms_course_units cu where cu.id = new.unit_id), new.unit_id), coalesce(b.name, b.code), to_char(new.start_date, 'FMDD Mon YYYY'),
   upper(lower(g.calendar)) using errcode = '23514';
 end if;
 return new;
end $function$;
drop trigger if exists j0_batch_unit_master_dates on public.intake_batch_units;
create trigger j0_batch_unit_master_dates before insert or update of start_date, unit_id, status on public.intake_batch_units
  for each row execute function public.batch_unit_master_dates();

-- 2. one PreReq batch per course + side
create or replace function public.prereq_side_batch(p_course text, p_side text)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
 select b.id from public.intake_batches b join public.cohort_groups g on g.id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of))
  where b.cohort_type = 'prerequisite' and b.archived_at is null and g.course_id = p_course and lower(g.calendar) = lower(p_side)
  order by b.created_at, b.id limit 1;
$function$;
revoke all on function public.prereq_side_batch(text, text) from public, anon, authenticated;
-- the course + side of a batch
create or replace function public.prereq_batch_side(p_batch uuid, out course_id text, out side text)
language sql
stable
security definer
set search_path to 'public'
as $function$
 select g.course_id, lower(g.calendar) from public.intake_batches b
   join public.cohort_groups g on g.id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of))
  where b.id = p_batch;
$function$;
revoke all on function public.prereq_batch_side(uuid) from public, anon, authenticated;
create or replace function public.prereq_side_of_batch(p_batch uuid)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
 select public.prereq_side_batch(s.course_id, s.side) from public.prereq_batch_side(p_batch) s;
$function$;
revoke all on function public.prereq_side_of_batch(uuid) from public, anon, authenticated;

create or replace function public.prereq_side_one()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare s record; v_other uuid;
begin
 if new.cohort_type <> 'prerequisite' or new.archived_at is not null then return null; end if;
 select * into s from public.prereq_batch_side(new.id);
 select b.id into v_other from public.intake_batches b join public.cohort_groups g on g.id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of))
  where b.cohort_type = 'prerequisite' and b.archived_at is null and b.id <> new.id and g.course_id = s.course_id and lower(g.calendar) = s.side limit 1;
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): one PreReq batch per course and side; no configurable value.
 if v_other is not null then
  raise exception '% (%) already has its PreReq batch %: one PreReq batch per course and side (a full run opens a parallel run in it).',
   (select c.code from public.cms_courses c where c.id = s.course_id), upper(s.side), (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_other)
   using errcode = '23514';
 end if;
 return null;
end $function$;
drop trigger if exists a1_prereq_side_one on public.intake_batches;
create constraint trigger a1_prereq_side_one after insert or update of cohort_type, archived_at, group_id, parallel_of on public.intake_batches
  deferrable initially deferred for each row execute function public.prereq_side_one();

-- the batch rule: a Regular batch follows the PreReq batch of its own course + side
create or replace function public.prereq_batch_problem(p_batch uuid)
returns text
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare b public.intake_batches; v_course text; s record; p public.intake_batches; v_side uuid;
begin
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null or b.archived_at is not null or b.cohort_type not in ('regular', 'prerequisite') then return null; end if;
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
 if not exists (select 1 from public.course_prereq_units(v_course)) then return null; end if;
 select * into s from public.prereq_batch_side(b.id);
 if b.cohort_type = 'prerequisite' then
  if not exists (select 1 from public.intake_batches r where r.prereq_batch_id = b.id and r.archived_at is null and r.cohort_type = 'regular') then
   return format('%s is not followed by a Regular batch: a PreReq batch is never on its own, so pick the Regular batch it feeds (or make one with it).', coalesce(b.name, b.code));
  end if;
  return null;
 end if;
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a Regular batch follows its course and side's PreReq batch; no configurable value.
 v_side := public.prereq_side_batch(s.course_id, s.side);
 if b.prereq_batch_id is not null then
  select * into p from public.intake_batches where id = b.prereq_batch_id;
  if p.id is null or p.archived_at is not null or p.cohort_type <> 'prerequisite' or p.id is distinct from v_side then
   return format('%s must follow %s, the PreReq batch of its course and side (%s).', coalesce(b.name, b.code),
     coalesce((select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_side), 'the PreReq batch'), upper(coalesce(s.side, '')));
  end if;
  return null;
 end if;
 if v_side is not null then
  return format('%s has no PreReq batch: this course has PreReq units, so it follows %s.', coalesce(b.name, b.code), (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_side));
 end if;
 return null;
end $function$;

-- the side's PreReq batch for a Regular batch: the one there is, else made now (room / trainer from the Regular batch); every Regular batch
-- of the side is linked to it
create or replace function public.prereq_side_ensure(p_regular uuid, p_activate boolean default false)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare r public.intake_batches; g public.cohort_groups; v_pre uuid; v_code text; v_intake uuid;
  v_flag text := coalesce(current_setting('lms.prereq_release', true), ''); v_mb text := coalesce(current_setting('lms.manual_batch', true), '');
begin
 select * into r from public.intake_batches where id = p_regular and cohort_type = 'regular' and archived_at is null;
 if r.id is null then return null; end if;
 select * into g from public.cohort_groups where id = coalesce(r.group_id, (select x.group_id from public.intake_batches x where x.id = r.parallel_of));
 if g.id is null or not exists (select 1 from public.course_prereq_units(g.course_id)) then return null; end if;
 v_pre := public.prereq_side_batch(g.course_id, g.calendar);
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): one PreReq batch per course and side, made with the first Regular batch; no configurable value.
 if v_pre is null then
  -- a side without a PreReq calendar has nothing to lay its runs from
  if public.prereq_week_json(g.course_id, lower(g.calendar), null) is null then return null; end if;
  v_intake := coalesce(r.intake_id, public.course_bridge_intake(g.course_id, g.calendar));
  v_code := 'P' || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = 'prerequisite') + 1);
  while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
  perform set_config('lms.manual_batch', 'on', true);
  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id, room_id, default_trainer_id, is_active)
  values (v_intake, v_code, public.prereq_batch_name(g.id), coalesce(r.capacity, g.capacity), g.course_id, 'prerequisite', g.calendar, 'planned', auth.uid(),
          g.id, r.room_id, r.default_trainer_id, false)
  returning id into v_pre;
  perform set_config('lms.manual_batch', v_mb, true);
  perform public.lms_audit('prereq_side_made', 'cohort', v_pre::text, null, null, jsonb_build_object('regular', r.id, 'group', g.id));
 end if;
 update public.intake_batches x set prereq_batch_id = v_pre
  where x.cohort_type = 'regular' and x.archived_at is null and x.prereq_batch_id is null
    and (x.id = r.id or (select s.course_id from public.prereq_batch_side(x.id) s) = g.course_id and (select s.side from public.prereq_batch_side(x.id) s) = lower(g.calendar));
 if p_activate and not coalesce((select x.is_active from public.intake_batches x where x.id = v_pre), true) then
  perform set_config('lms.prereq_release', 'on', true);
  perform public.batch_set_active(v_pre, true); -- a batch is active once a student comes in
  perform set_config('lms.prereq_release', v_flag, true);
 end if;
 return v_pre;
end $function$;
revoke all on function public.prereq_side_ensure(uuid, boolean) from public, anon, authenticated;

-- 3. the runs: a run before every master unit start; the unit start each run leads into is the master's
create or replace function public.prereq_master_runs(p_prereq uuid)
returns table(cycle integer, start_date date, end_date date, before date, units jsonb, students integer, capacity integer, batch_id uuid)
language sql
stable
security definer
set search_path to 'public'
as $function$
 with b as (select x.id, x.capacity, s.course_id, s.side from public.intake_batches x, public.prereq_batch_side(x.id) s where x.id = p_prereq and x.cohort_type = 'prerequisite'),
 ms0 as (select distinct m.start_date from b, public.master_side_rows(b.course_id, b.side) m),
 -- a side with no master rows yet: the unit starts of its Regular batches
 ms as (select ms0.start_date from ms0
        union
        select distinct u.start_date from b, public.intake_batch_units u join public.intake_batches r on r.id = u.batch_id cross join lateral public.prereq_batch_side(r.id) rs
         where not exists (select 1 from ms0) and r.cohort_type = 'regular' and r.archived_at is null and u.status <> 'cancelled' and rs.course_id = b.course_id and rs.side = b.side),
 runs as (select u.cycle, min(u.start_date) s, max(u.end_date) e, min(u.capacity) cap,
            jsonb_agg(jsonb_build_object('id', u.id, 'unitId', u.unit_id, 'code', cu.code, 'start', u.start_date, 'end', u.end_date, 'hours', coalesce(cu.slit_hours, cu.nominal_hours),
              'days', (select count(distinct cs.session_date) from public.class_sessions cs where cs.unit_batch_id = u.id and cs.status <> 'cancelled')) order by u.start_date) units
            from public.intake_batch_units u join b on u.batch_id = b.id left join public.cms_course_units cu on cu.id = u.unit_id
           where u.status <> 'cancelled' group by u.cycle)
 select runs.cycle, runs.s, runs.e, (select min(ms.start_date) from ms where ms.start_date > runs.e), runs.units,
   (select count(distinct a.enrolment_id)::int from public.batch_allocations a
     where a.batch_id in (select (j->>'id')::uuid from jsonb_array_elements(runs.units) j) and a.allocation_status in ('active', 'suspended', 'completed')),
   coalesce(runs.cap, (select b.capacity from b)), p_prereq
  from runs order by runs.s, runs.cycle;
$function$;
revoke all on function public.prereq_master_runs(uuid) from public, anon;
grant execute on function public.prereq_master_runs(uuid) to authenticated;

-- the run leading into p_before, with a free seat first, in the shape the placement steps use
create or replace function public.prereq_run_get(p_prereq uuid, p_before date)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
 select jsonb_build_object('batchId', x.batch_id, 'before', x.before, 'start', x.start_date, 'end', x.end_date, 'units', x.units, 'cycle', x.cycle,
   'students', x.students, 'capacity', x.capacity, 'full', x.capacity is not null and x.students >= x.capacity)
   from public.prereq_master_runs(p_prereq) x
  where x.before = p_before
  order by (x.capacity is null or x.students < x.capacity) desc, x.end_date desc, x.students desc, x.cycle limit 1;
$function$;
revoke all on function public.prereq_run_get(uuid, date) from public, anon, authenticated;

-- a run may be laid again for the same weeks (a parallel run) when the others are full
do $pe$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_run_ensure_core(uuid,date)'::regprocedure);
 n := replace(d, $a$and x.start_date = r.start_date and x.end_date = r.end_date order by x.created_at limit 1;$a$,
   $a$and x.start_date = r.start_date and x.end_date = r.end_date
     and coalesce(current_setting('lms.prereq_run_parallel', true), '') <> 'on' -- PREREQ-MASTER-RUNS: a parallel run is laid anew
   order by x.created_at limit 1;$a$);
 if n = d then raise exception 'PREREQ-MASTER-RUNS: prereq_run_ensure_core is not the expected version.'; end if;
 execute n;
end $pe$;

-- the run a student joins: the one right before their unit start with a free seat; all full: a parallel run for the same weeks
create or replace function public.prereq_run_for_student(p_prereq uuid, p_before date)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v jsonb; v_par text := coalesce(current_setting('lms.prereq_run_parallel', true), '');
begin
 v := public.prereq_run_get(p_prereq, p_before);
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a full run opens a parallel run for the same weeks; no configurable value.
 if v is null then
  perform public.prereq_run_ensure(p_prereq, p_before);
  v := public.prereq_run_get(p_prereq, p_before);
 elsif coalesce((v->>'full')::boolean, false) then
  perform set_config('lms.prereq_run_parallel', 'on', true);
  perform public.prereq_run_ensure(p_prereq, p_before);
  perform set_config('lms.prereq_run_parallel', v_par, true);
  v := public.prereq_run_get(p_prereq, p_before);
  perform public.lms_audit('prereq_run_parallel', 'cohort', p_prereq::text, null, null, jsonb_build_object('before', p_before, 'cycle', v->>'cycle'));
 end if;
 return v;
end $function$;
revoke all on function public.prereq_run_for_student(uuid, date) from public, anon, authenticated;

-- the side's runs in step with the master: a run before every future master unit start; a run not started that no longer fits (the master
-- moved) takes its students to the run of the unit start it now leads into, and is set aside
create or replace function public.prereq_master_sync(p_course text, p_side text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_pre uuid; v_cal text; x record; a record; v_s date; v_e date; v_run jsonb; v_to date; v_ub uuid; v_have text[];
  v_made integer := 0; v_moved integer := 0; v_aside integer := 0; v_today date := (now() at time zone public.institution_tz())::date;
  v_flag text := coalesce(current_setting('lms.prereq_release', true), ''); v_targets date[]; v_memo text;
  v_bkc text := coalesce(current_setting('lms.backup_classes', true), ''); v_bkr text := coalesce(current_setting('lms.backup_rule_pre', true), '');
begin
 v_pre := public.prereq_side_batch(p_course, p_side);
 if v_pre is null or not exists (select 1 from public.course_prereq_units(p_course)) then return null; end if;
 select g.calendar into v_cal from public.intake_batches b join public.cohort_groups g on g.id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of)) where b.id = v_pre;
 perform set_config('lms.prereq_release', 'on', true);
 v_memo := coalesce(current_setting('lms.prereq_units_memo', true), '');
 perform set_config('lms.pu_' || md5(p_course), '', true); perform set_config('lms.prereq_units_memo', 'on', true); -- worked out once in this sync
 -- the runs are laid as the batch's own (a placement's backup classes go into its run when the student is placed, not here)
 perform set_config('lms.backup_classes', '', true); perform set_config('lms.backup_rule_pre', '', true);
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a PreReq run before every master unit start; no configurable value.
 select coalesce(array_agg(distinct m.start_date order by m.start_date), '{}') into v_targets from public.master_side_rows(p_course, lower(p_side)) m where m.start_date > v_today;
 select coalesce(array_agg(z.before || '/' || z.start_date), '{}') into v_have from public.prereq_master_runs(v_pre) z where z.before is not null;
 foreach v_to in array v_targets loop
  select min(y.start_date) into v_s from public.prereq_run_plan(p_course, v_cal, v_to) y;
  continue when v_s is null or v_s < v_today or (v_to || '/' || v_s) = any (v_have);
  v_run := public.prereq_run_ensure(v_pre, v_to);
  v_made := v_made + coalesce((v_run->>'made')::int, 0);
 end loop;
 for x in select * from public.prereq_master_runs(v_pre) z where z.start_date > v_today loop
  select min(y.start_date), max(y.end_date) into v_s, v_e from public.prereq_run_plan(p_course, v_cal, x.before) y;
  continue when x.before is not null and v_s = x.start_date and v_e = x.end_date and x.before = any (v_targets);
  if x.students > 0 then
   select min(z) into v_to from unnest(v_targets) z where z > x.end_date;
   v_to := coalesce(v_to, (select max(z) from unnest(v_targets) z));
   continue when v_to is null;
   v_run := public.prereq_run_for_student(v_pre, v_to);
   continue when v_run is null or (v_run->>'cycle')::int is not distinct from x.cycle;
   for a in select al.enrolment_id, al.unit_id from public.batch_allocations al
             where al.batch_id in (select (j->>'id')::uuid from jsonb_array_elements(x.units) j) and al.allocation_status in ('active', 'suspended') loop
    select (j->>'id')::uuid into v_ub from jsonb_array_elements(v_run->'units') j where j->>'unitId' = a.unit_id limit 1;
    continue when v_ub is null;
    perform public.batch_move_student(a.enrolment_id, v_ub, 'PreReq run moved with the master unit start', true);
    v_moved := v_moved + 1;
   end loop;
  end if;
  v_aside := v_aside + public.prereq_run_set_aside(v_pre, x.cycle);
 end loop;
 perform public.batch_soft_sync(v_pre); -- empty runs hold nothing; a run with students keeps its room and trainer
 perform set_config('lms.backup_classes', v_bkc, true); perform set_config('lms.backup_rule_pre', v_bkr, true);
 perform set_config('lms.prereq_release', v_flag, true);
 perform set_config('lms.prereq_units_memo', v_memo, true); perform set_config('lms.pu_' || md5(p_course), '', true);
 return jsonb_build_object('course', p_course, 'side', lower(p_side), 'prereqBatch', v_pre, 'runsMade', v_made, 'moved', v_moved, 'setAside', v_aside);
end $function$;
revoke all on function public.prereq_master_sync(text, text) from public, anon, authenticated;

-- 4. kept in step at commit: a master change, a PreReq calendar change, a Regular or PreReq batch made
create table if not exists public.prereq_side_dirty (course_id text not null, side text not null, marked_at timestamptz not null default now(), primary key (course_id, side));
comment on table public.prereq_side_dirty is 'Not AVETMISS. PREREQ-MASTER-RUNS: course sides whose PreReq runs are brought in step with the master at commit (a row lives only inside a transaction).';
alter table public.prereq_side_dirty enable row level security;
revoke all on table public.prereq_side_dirty from public, anon, authenticated;
select public.admin_view_attach('public.prereq_side_dirty'); -- the Switch view write log, as every table has

create or replace function public.prereq_side_mark()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare s record;
begin
 if tg_table_name in ('course_coe_units', 'course_voe_units') then
  insert into public.prereq_side_dirty(course_id, side)
   values (case when tg_op = 'DELETE' then old.course_id else new.course_id end, case when tg_table_name = 'course_coe_units' then 'coe' else 'voe' end)
   on conflict do nothing;
 elsif tg_table_name = 'course_prereq_calendars' then
  insert into public.prereq_side_dirty(course_id, side) values (new.course_id, lower(new.calendar)) on conflict do nothing;
 elsif tg_table_name = 'intake_batches' then
  if new.cohort_type = 'regular' and new.archived_at is null then perform public.prereq_side_ensure(new.id, false); end if; -- linked to its side's PreReq batch
  if new.cohort_type in ('regular', 'prerequisite') then
   select * into s from public.prereq_batch_side(new.id);
   if s.course_id is not null then insert into public.prereq_side_dirty(course_id, side) values (s.course_id, s.side) on conflict do nothing; end if;
  end if;
 end if;
 return null;
end $function$;
create or replace function public.prereq_side_dirty_run()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
 delete from public.prereq_side_dirty where course_id = new.course_id and side = new.side;
 perform public.prereq_master_sync(new.course_id, new.side);
 return null;
end $function$;
drop trigger if exists zy_prereq_side_mark on public.intake_batches;
create trigger zy_prereq_side_mark after insert on public.intake_batches for each row execute function public.prereq_side_mark();
drop trigger if exists zy_prereq_side_mark on public.course_coe_units;
create trigger zy_prereq_side_mark after insert or delete or update of start_date, end_date, unit_id on public.course_coe_units for each row execute function public.prereq_side_mark();
drop trigger if exists zy_prereq_side_mark on public.course_voe_units;
create trigger zy_prereq_side_mark after insert or delete or update of start_date, end_date, unit_id on public.course_voe_units for each row execute function public.prereq_side_mark();
drop trigger if exists zy_prereq_side_mark on public.course_prereq_calendars;
create trigger zy_prereq_side_mark after insert or update on public.course_prereq_calendars for each row execute function public.prereq_side_mark();
drop trigger if exists zy_prereq_side_sync on public.prereq_side_dirty;
create constraint trigger zy_prereq_side_sync after insert on public.prereq_side_dirty deferrable initially deferred
  for each row execute function public.prereq_side_dirty_run();

-- 5. the existing steps use the side's runs
-- a Regular batch made by hand: linked to its side's PreReq batch (made with the first one), no PreReq batch picked or made separately
do $rb$
declare d text; n text;
begin
 d := pg_get_functiondef('public.regular_batch_create(uuid,date,jsonb,uuid,jsonb)'::regprocedure);
 n := replace(d, $a$  else
   raise exception 'This course has PreReq units: pick its PreReq batch, or make a new one with it.' using errcode = '22023';
  end if;$a$, $a$  end if; -- PREREQ-MASTER-RUNS: otherwise it is linked to its course and side's PreReq batch when saved (prereq_side_mark)$a$);
 if n = d then raise exception 'PREREQ-MASTER-RUNS: regular_batch_create is not the expected version.'; end if;
 execute n;
end $rb$;

-- the run a student joins is the one before their unit start (a parallel run when it is full); no run is worked out for a student
do $od$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_on_demand(uuid,uuid,uuid)'::regprocedure);
 n := replace(d, $a$   v_run := public.prereq_run_ensure(p_prereq, t.target);
   return v_run;$a$, $a$   v_run := public.prereq_run_for_student(p_prereq, t.target); -- PREREQ-MASTER-RUNS: the run before this master unit start (parallel when full)
   return v_run;$a$);
 if n = d then raise exception 'PREREQ-MASTER-RUNS: prereq_on_demand is not the expected version.'; end if;
 execute n;
end $od$;

-- the placement planner: the side's PreReq batch; the runs offered are its runs (no earliest-slot default worked out, no run from a typed date)
do $pp$
declare d text; n text; i int; j int;
begin
 d := pg_get_functiondef('public.placement_plan_core(uuid,uuid,date,date,uuid,uuid)'::regprocedure);
 n := replace(d, $a$ v_pb := coalesce(p_prereq_batch, nullif(v_cur->>'batchId', '')::uuid,$a$,
   $a$ v_pb := coalesce(p_prereq_batch, nullif(v_cur->>'batchId', '')::uuid, public.prereq_side_of_batch(r.id), -- PREREQ-MASTER-RUNS: the side's PreReq batch$a$);
 n := replace(n, $a$  for v_t in select x.target from public.prereq_targets(r.id, v_course, v_cal, v_today, 60) x loop
   select min(y.start_date) into v_start from public.prereq_run_plan(v_course, v_pcal, v_t.target) y;
   if v_start is not null and v_start >= v_today then v_default := v_t.target; exit; end if;
  end loop;$a$, $a$  -- PREREQ-MASTER-RUNS: the first run of the side's PreReq batch that starts today or later
  -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): only the side's runs are offered; no configurable value.
  if not exists (select 1 from public.prereq_master_runs(public.prereq_side_of_batch(r.id))) then
   perform public.prereq_master_sync(s.course_id, s.side) from public.prereq_batch_side(r.id) s; -- a batch made in this step: its side's runs now
  end if;
  select min(x.before) into v_default from public.prereq_master_runs(public.prereq_side_of_batch(r.id)) x
   where x.start_date >= v_today and x.before is not null and x.before in (select u.start_date from public.intake_batch_units u where u.batch_id = r.id and u.status in ('planned', 'open'));$a$);
 i := strpos(n, $a$    v_custom := true;$a$);
 j := strpos(n, $a$  elsif v_cur is not null then v_current := true;$a$);
 if i = 0 or j = 0 or j < i then raise exception 'PREREQ-MASTER-RUNS: placement_plan_core is not the expected version (custom run).'; end if;
 n := substr(n, 1, i - 1) || $a$    -- PREREQ-MASTER-RUNS: a start is one of the side's PreReq runs
    select x.before into v_default from public.prereq_master_runs(public.prereq_side_of_batch(r.id)) x where x.start_date = p_prereq_start and x.before is not null order by x.students desc limit 1;
    if v_default is null then
     raise exception 'Pick one of the PreReq runs offered: there is no PreReq run of % starting on %.', coalesce(r.name, r.code), to_char(p_prereq_start, 'DD Mon YYYY') using errcode = '22023';
    end if;
   end if;
$a$ || substr(n, j);
 if n = d or n not like '%the side''s PreReq batch%' or n not like '%only the side''s runs are offered%' or n not like '%a start is one of the side''s PreReq runs%' then
  raise exception 'PREREQ-MASTER-RUNS: placement_plan_core is not the expected version.';
 end if;
 execute n;
 -- saving: the run before the unit start with a free seat (a parallel run when full)
 d := pg_get_functiondef('public.placement_save_core(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text)'::regprocedure);
 n := replace(d, $a$  v_run := case when (v_pre->>'custom')::boolean then public.prereq_run_ensure_from((v_pre->>'batchId')::uuid, p_prereq_start)
                else public.prereq_run_ensure((v_pre->>'batchId')::uuid, (v_pre->>'target')::date) end;$a$,
   $a$  v_run := public.prereq_run_for_student((v_pre->>'batchId')::uuid, (v_pre->>'target')::date); -- PREREQ-MASTER-RUNS: the side's run$a$);
 -- the backup classes picked here go into the run once the student is in it (a run with a student holds its rooms and trainers)
 n := replace(n, $a$ -- the chosen room / trainer, for exactly the PreReq run's classes and the Regular batch from the start$a$,
   $a$ if v_run is not null then perform public.prereq_run_backup_add((v_pre->>'batchId')::uuid, v_run->'units'); end if; -- PREREQ-BACKUP-HOURS: the backups picked here
 -- the chosen room / trainer, for exactly the PreReq run's classes and the Regular batch from the start$a$);
 if n = d or n not like '%PREREQ-BACKUP-HOURS: the backups picked here%' or n not like '%PREREQ-MASTER-RUNS: the side''s run%' then raise exception 'PREREQ-MASTER-RUNS: placement_save_core is not the expected version.'; end if;
 execute n;
end $pp$;

-- enrolling: the side's PreReq batch is switched on with its first student (it is made deactivated)
do $ie$
declare d text; n text;
begin
 d := pg_get_functiondef('public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure);
 n := replace(d, $a$  if not coalesce((select x.is_active from public.intake_batches x where x.id = p_prereq_batch), true) then
   raise exception 'The chosen PreReq batch is disabled$a$, $a$  -- PREREQ-MASTER-RUNS: the side's PreReq batch takes students once one is placed (made deactivated)
  if p_prereq_batch is not null and p_prereq_batch = public.prereq_side_of_batch(r.id) then perform public.prereq_side_ensure(r.id, true); end if;
  if not coalesce((select x.is_active from public.intake_batches x where x.id = p_prereq_batch), true) then
   raise exception 'The chosen PreReq batch is disabled$a$);
 if n = d then raise exception 'PREREQ-MASTER-RUNS: intake_enrol_student is not the expected version.'; end if;
 execute n;
end $ie$;

-- placing a student: seats are per run (a full run opens a parallel run), not per PreReq batch; the side's PreReq batch is switched on
do $c$
declare d text; n text;
begin
 d := pg_get_functiondef('public.cohort_add_member(uuid,uuid,text,text,text)'::regprocedure);
 n := replace(d, $a$   if public.batch_with_seat(v_prereq) is null and exists (select 1 from public.course_prereq_units(e.course_id) pu where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)) then
    raise exception 'Every PreReq batch of this intake is full (% of % seats taken). Add a PreReq batch with + Batch, or give the batch more seats.',
     public.batch_filled(v_prereq), public.batch_allowed(v_prereq) using errcode = '23514';
   end if;$a$, $a$   -- PREREQ-MASTER-RUNS: seats are per run (a full run opens a parallel run for the same weeks); the side's PreReq batch is active once a student comes in
   if not coalesce((select x.is_active from public.intake_batches x where x.id = v_prereq), true) then perform public.batch_set_active(v_prereq, true); end if;$a$);
 n := replace(n, $a$  if v_prereq is null then
   select id into v_prereq from public.intake_batches where group_id = c.group_id and cohort_type = 'prerequisite' and archived_at is null;
  end if;$a$, $a$  if v_prereq is null then -- PREREQ-MASTER-RUNS: the course and side's PreReq batch (made with the first Regular batch)
   v_prereq := public.prereq_side_ensure(p_cohort, true);
  end if;$a$);
 if n = d or n not like '%seats are per run%' or n not like '%v_prereq := public.prereq_side_ensure(p_cohort, true);%' then
  raise exception 'PREREQ-MASTER-RUNS: cohort_add_member is not the expected version.';
 end if;
 execute n;
end $c$;

-- a unit of a Regular or PreReq batch moves only with the master calendar (master_unit_move), never batch by batch
do $um$
declare d text; n text;
begin
 d := pg_get_functiondef('public.batch_unit_move(uuid,date,text,boolean,boolean)'::regprocedure);
 n := replace(d, $a$ if u.id is null then raise exception 'Unit not found.' using errcode = 'P0002'; end if;$a$,
   $a$ if u.id is null then raise exception 'Unit not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): Regular and PreReq unit dates come from the master calendar only; no configurable value.
 if exists (select 1 from public.intake_batches b cross join lateral public.prereq_batch_side(b.id) bs
             where b.id = u.batch_id and b.cohort_type in ('regular', 'prerequisite') and exists (select 1 from public.master_side_rows(bs.course_id, bs.side))) then
  raise exception 'Unit dates follow the master calendar of this course and side: move the unit on the master calendar (every batch on it and its PreReq runs move with it).' using errcode = '23514';
 end if;$a$);
 if n = d then raise exception 'PREREQ-MASTER-RUNS: batch_unit_move is not the expected version.'; end if;
 execute n;
end $um$;

-- the batch-calendar refusals no longer offer a calendar of the batch's own (there is none)
do $wd$
declare f text; d text; n text;
begin
 foreach f in array array['public.batch_unit_dates', 'public.batch_calendar_save'] loop
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.oid = (select min(oid) from pg_proc where oid::regproc::text = f or (pronamespace = 'public'::regnamespace and proname = split_part(f, '.', 2)));
  n := replace(d, ', or give the batch its own calendar first', ' (every batch on it moves with it)');
  if n = d then raise exception 'PREREQ-MASTER-RUNS: % is not the expected version.', f; end if;
  execute n;
 end loop;
end $wd$;
