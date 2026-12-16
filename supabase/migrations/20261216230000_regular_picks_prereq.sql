-- REGULAR-PICKS-PREREQ (owner 2026-12-16: "At time of creating regular batch we should give option to select all available batch of prereq
-- if available and also create prereq batch on same wizard if user want"; "one prereq batch per regular but need option to pick or create
-- prereq"). Replaces PREREQ-MASTER-RUNS' "one PreReq batch per course + side":
--  * A course + side may have several PreReq batches (each with its own class times, trainer and room). The second and later ones run beside
--    the first (parallel_of, as Regular batches do). Each lays its own PreReq run before every master unit start (prereq_master_sync loops
--    over all of them).
--  * Every Regular batch follows exactly one PreReq batch of its own course + side (prereq_batch_id): picked when it is made, or a new one
--    made in the same step. A PreReq batch is never on its own (it feeds at least one Regular batch). A Regular batch with no link is still
--    linked to the side's first PreReq batch (paths that do not pick: placement, the batch trigger).
--  * A student's PreReq run comes from their Regular batch's own PreReq batch (prereq_side_of_batch).
--  * A new PreReq batch made from the PreReq form when the side already has one comes with a new Regular batch (it cannot take the side's
--    Regular batches from their PreReq batch).
-- AVETMISS: none (batch structure only). Not AVETMISS.

do $$ begin
  if md5(pg_get_functiondef('public.prereq_side_ensure(uuid,boolean)'::regprocedure)) <> 'b35b87e7caaff8fcc34c1c658b4d500b'
     or md5(pg_get_functiondef('public.prereq_side_info(uuid)'::regprocedure)) <> 'fc2e71608a524eace7a459298f21ee4b'
     or md5(pg_get_functiondef('public.regular_batch_create(uuid,date,jsonb,uuid,jsonb)'::regprocedure)) <> '8d9cdc6758b076747b07a6c27e4a79ff'
     or md5(pg_get_functiondef('public.prereq_batch_create(uuid,jsonb,uuid,jsonb,date,boolean)'::regprocedure)) <> 'e7a7ed2ffb56c7d118a36d989c721cda'
     or md5(pg_get_functiondef('public.prereq_batch_problem(uuid)'::regprocedure)) <> '78050093c7bd228c4d2032a67b37343f'
     or md5(pg_get_functiondef('public.prereq_side_of_batch(uuid)'::regprocedure)) <> '5abb75804ae6ebd6610e0c1fb25578b8'
     or md5(pg_get_functiondef('public.prereq_master_sync_core(text,text)'::regprocedure)) <> 'e92136afb3dca60fe703d8c0ca065cfd'
     or md5(pg_get_functiondef('public.student_start_options_core(text,text,uuid,boolean)'::regprocedure)) <> '63480816830376c2e2e0fba653d20eb9'
     or md5(pg_get_functiondef('public.master_unit_move(text,text,date,date,text,boolean,date)'::regprocedure)) <> 'b018b64713ddafb5be4098ca62b038ca'
     or md5(pg_get_functiondef('public.master_unit_move_check(text,text,date,date,text,date)'::regprocedure)) <> '70a48a7d4cb902470575043e4e1cf815' then
    raise exception 'REGULAR-PICKS-PREREQ: a PreReq batch function changed since this migration was written; re-read it first.';
  end if;
end $$;

-- 1. several PreReq batches per course + side
drop trigger if exists a1_prereq_side_one on public.intake_batches;
comment on function public.prereq_side_one() is 'Not AVETMISS. Retired by REGULAR-PICKS-PREREQ (several PreReq batches per course + side); no trigger calls it.';

create or replace function public.prereq_side_batches(p_course text, p_side text)
returns setof uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
 select b.id from public.intake_batches b join public.cohort_groups g on g.id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of))
  where b.cohort_type = 'prerequisite' and b.archived_at is null and g.course_id = p_course and lower(g.calendar) = lower(p_side)
  order by b.created_at, b.id;
$function$;
comment on function public.prereq_side_batches(text, text) is 'Not AVETMISS. REGULAR-PICKS-PREREQ: every live PreReq batch of a course + side, oldest first.';
revoke all on function public.prereq_side_batches(text, text) from public, anon, authenticated;

-- the PreReq batch a batch's students do: a Regular batch's own (prereq_batch_id), a PreReq batch itself, else the side's first
create or replace function public.prereq_side_of_batch(p_batch uuid)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
 -- rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): a Regular batch's students do its own PreReq batch; no configurable value.
 select case
   when b.cohort_type = 'prerequisite' and b.archived_at is null then b.id
   when b.cohort_type = 'regular' and exists (select 1 from public.intake_batches p where p.id = b.prereq_batch_id and p.cohort_type = 'prerequisite' and p.archived_at is null) then b.prereq_batch_id
   else (select public.prereq_side_batch(s.course_id, s.side) from public.prereq_batch_side(b.id) s) end
  from public.intake_batches b where b.id = p_batch;
$function$;
revoke all on function public.prereq_side_of_batch(uuid) from public, anon, authenticated;

-- 2. a Regular batch keeps the PreReq batch it follows; an unlinked one gets the side's first (or a new one when the side has none)
do $e$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_side_ensure(uuid,boolean)'::regprocedure);
 n := replace(d, $a$ v_pre := public.prereq_side_batch(g.course_id, g.calendar);$a$,
  $a$ -- REGULAR-PICKS-PREREQ: the PreReq batch it follows, else the side's first
 v_pre := coalesce((select p.id from public.intake_batches p where p.id = r.prereq_batch_id and p.cohort_type = 'prerequisite' and p.archived_at is null),
   public.prereq_side_batch(g.course_id, g.calendar));$a$);
 if n = d then raise exception 'REGULAR-PICKS-PREREQ: prereq_side_ensure is not the expected version.'; end if;
 execute n;
end $e$;

-- 3. each PreReq batch of the side lays its runs
do $s$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_master_sync_core(text,text)'::regprocedure);
 n := replace(replace(d, 'public.prereq_master_sync_core(p_course text, p_side text)', 'public.prereq_batch_runs_sync(p_course text, p_side text, p_pre uuid)'),
   ' v_pre := public.prereq_side_batch(p_course, p_side);', ' v_pre := p_pre; -- REGULAR-PICKS-PREREQ: one PreReq batch of the side');
 if n = d or position('v_pre := p_pre;' in n) = 0 then raise exception 'REGULAR-PICKS-PREREQ: prereq_master_sync_core is not the expected version.'; end if;
 execute n;
end $s$;
comment on function public.prereq_batch_runs_sync(text, text, uuid) is 'Not AVETMISS. REGULAR-PICKS-PREREQ: lays one PreReq batch''s runs before every master unit start (was prereq_master_sync_core for the side''s only batch).';
revoke all on function public.prereq_batch_runs_sync(text, text, uuid) from public, anon, authenticated;

create or replace function public.prereq_master_sync_core(p_course text, p_side text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_pre uuid; v jsonb; v_first uuid; v_made integer := 0; v_moved integer := 0; v_aside integer := 0; v_n integer := 0;
begin
 -- rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): every PreReq batch of the side lays its runs; no configurable value.
 for v_pre in select x from public.prereq_side_batches(p_course, p_side) x loop
  v := public.prereq_batch_runs_sync(p_course, p_side, v_pre);
  continue when v is null;
  v_first := coalesce(v_first, v_pre); v_n := v_n + 1;
  v_made := v_made + coalesce((v->>'runsMade')::int, 0); v_moved := v_moved + coalesce((v->>'moved')::int, 0); v_aside := v_aside + coalesce((v->>'setAside')::int, 0);
 end loop;
 if v_first is null then return null; end if;
 return jsonb_build_object('course', p_course, 'side', lower(p_side), 'prereqBatch', v_first, 'prereqBatches', v_n, 'runsMade', v_made, 'moved', v_moved, 'setAside', v_aside);
end $function$;
revoke all on function public.prereq_master_sync_core(text, text) from public, anon, authenticated;

-- 4. start options: the runs of the Regular batch's own PreReq batch
do $o$
declare d text; n text;
begin
 d := pg_get_functiondef('public.student_start_options_core(text,text,uuid,boolean)'::regprocedure);
 n := replace(d, 'public.prereq_master_runs(public.prereq_side_batch(p_course, p_side))',
   'public.prereq_master_runs(coalesce(public.prereq_side_of_batch(p_regular), public.prereq_side_batch(p_course, p_side)))');
 if n = d then raise exception 'REGULAR-PICKS-PREREQ: student_start_options_core is not the expected version.'; end if;
 execute n;
end $o$;

-- 5. a master change moves the runs of every PreReq batch of the side
do $m$
declare d text; n text;
begin
 d := pg_get_functiondef('public.master_unit_move(text,text,date,date,text,boolean,date)'::regprocedure);
 n := replace(d, ' v_batches := v_batches || public.prereq_side_batch(p_course, v_side);',
   ' v_batches := v_batches || coalesce((select array_agg(x) from public.prereq_side_batches(p_course, v_side) x), ''{}''::uuid[]); -- REGULAR-PICKS-PREREQ');
 if n = d then raise exception 'REGULAR-PICKS-PREREQ: master_unit_move is not the expected version.'; end if;
 execute n;
 d := pg_get_functiondef('public.master_unit_move_check(text,text,date,date,text,date)'::regprocedure);
 n := replace(d, 'for r in select * from public.prereq_master_runs(v_pre) x where x.before = k.o and x.students > 0 loop',
   'for r in select x.* from public.prereq_side_batches(p_course, v_side) pb cross join lateral public.prereq_master_runs(pb) x where x.before = k.o and x.students > 0 loop');
 if n = d then raise exception 'REGULAR-PICKS-PREREQ: master_unit_move_check is not the expected version.'; end if;
 execute n;
end $m$;

-- 6. the batch rule: a Regular batch follows one PreReq batch of its own course + side; a PreReq batch feeds a Regular batch
create or replace function public.prereq_batch_problem(p_batch uuid)
returns text
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare b public.intake_batches; v_course text; s record; p public.intake_batches; ps record; v_list text;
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
 -- rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): a Regular batch follows one PreReq batch of its own course and side; no configurable value.
 if b.prereq_batch_id is not null then
  select * into p from public.intake_batches where id = b.prereq_batch_id;
  select * into ps from public.prereq_batch_side(p.id);
  if p.id is null or p.archived_at is not null or p.cohort_type <> 'prerequisite' or ps.course_id is distinct from s.course_id or ps.side is distinct from s.side then
   return format('%s must follow a PreReq batch of its own course and side (%s).', coalesce(b.name, b.code), upper(coalesce(s.side, '')));
  end if;
  return null;
 end if;
 -- a batch with no course + side (an old intake batch without its group and calendar) has no side PreReq batch to follow
 if s.course_id is null or s.side is null then return null; end if;
 select string_agg(coalesce(x.name, x.code), ', ' order by x.created_at) into v_list from public.intake_batches x where x.id in (select public.prereq_side_batches(s.course_id, s.side));
 if v_list is not null then
  return format('%s has no PreReq batch: this course has PreReq units, so pick one (%s) or make a new one with it.', coalesce(b.name, b.code), v_list);
 end if;
 return format('%s has no PreReq batch: this course has PreReq units, so its %s PreReq batch is made with it (its class times, trainer and room).', coalesce(b.name, b.code), case when s.side = 'voe' then 'VoE' else 'CoE' end);
end $function$;
revoke all on function public.prereq_batch_problem(uuid) from public, anon, authenticated;

-- 7. what the create-batch form shows: every PreReq batch of the side
create or replace function public.prereq_side_info(p_group uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
 -- REGULAR-PICKS-PREREQ: the side's PreReq batches (to pick one for a new Regular batch) and Regular batches
 select jsonb_build_object(
   'hasPrereqUnits', exists (select 1 from public.course_prereq_units(g.course_id)),
   'side', lower(g.calendar),
   'prereqBatch', (select jsonb_build_object('id', b.id, 'name', coalesce(b.name, b.code), 'code', b.code) from public.intake_batches b where b.id = public.prereq_side_batch(g.course_id, g.calendar)),
   'prereqBatches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', coalesce(b.name, b.code), 'code', b.code, 'active', b.is_active,
        'trainer', (select nullif(concat_ws(' ', t.first_name, t.last_name), '') from hr.staff_profiles t where t.id = b.default_trainer_id),
        'room', (select r.name from public.classrooms r where r.id = b.room_id),
        'regulars', (select count(*) from public.intake_batches x where x.prereq_batch_id = b.id and x.archived_at is null and x.cohort_type = 'regular')) order by b.created_at, b.id)
      from public.intake_batches b where b.id in (select public.prereq_side_batches(g.course_id, g.calendar))), '[]'::jsonb),
   'regularBatches', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', coalesce(x.name, x.code), 'code', x.code) order by x.start_date, x.code)
      from public.intake_batches x cross join lateral public.prereq_batch_side(x.id) s
      where x.cohort_type = 'regular' and x.archived_at is null and s.course_id = g.course_id and s.side = lower(g.calendar)), '[]'::jsonb))
 from public.cohort_groups g where g.id = p_group and public.batch_admin();
$function$;
revoke all on function public.prereq_side_info(uuid) from public, anon;
grant execute on function public.prereq_side_info(uuid) to authenticated;

-- 8. a new Regular batch: the PreReq batch picked (any of its side), or a new one made in the same step
do $r$
declare d text; n text;
begin
 d := pg_get_functiondef('public.regular_batch_create(uuid,date,jsonb,uuid,jsonb)'::regprocedure);
 n := replace(d, $a$  v_pre := public.prereq_side_batch(g.course_id, g.calendar);
  if v_pre is not null then
   if p_prereq_batch is not null and p_prereq_batch is distinct from v_pre then
    raise exception 'This Regular batch follows %, the PreReq batch of its course and side.', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_pre) using errcode = '22023';
   end if;
  elsif p_prereq_week is not null then
   v_pre := public.prereq_batch_make(g.id, p_prereq_week);
  else$a$, $a$  -- REGULAR-PICKS-PREREQ (owner 2026-12-16): the PreReq batch picked (one of its side's), or a new one made with it; nothing picked: the side's first
  -- rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): a new Regular batch picks one PreReq batch of its side or makes one; no configurable value.
  if p_prereq_batch is not null then
   if p_prereq_batch not in (select public.prereq_side_batches(g.course_id, g.calendar)) then
    raise exception 'Pick a PreReq batch of this course and % side.', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '22023';
   end if;
   v_pre := p_prereq_batch;
  elsif p_prereq_week is not null then
   v_pre := public.prereq_batch_make(g.id, p_prereq_week);
  elsif public.prereq_side_batch(g.course_id, g.calendar) is not null then
   v_pre := public.prereq_side_batch(g.course_id, g.calendar);
  else$a$);
 if n = d then raise exception 'REGULAR-PICKS-PREREQ: regular_batch_create is not the expected version.'; end if;
 execute n;
end $r$;

-- 9. a new PreReq batch: the side's Regular batches when it is the side's first, else made with a new Regular batch
do $p$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_batch_create(uuid,jsonb,uuid,jsonb,date,boolean)'::regprocedure);
 n := replace(d, $a$ if v_side is not null then
  raise exception '% already exists for %: open it.', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_side),
    case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '23505', detail = v_side::text;
 end if;$a$, $a$ -- REGULAR-PICKS-PREREQ: several per side; a next one comes with a new Regular batch (the side's Regular batches keep the PreReq batch they follow)
 -- rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): a second PreReq batch of a side is made with a new Regular batch; no configurable value.
 if v_side is not null and p_regular_week is null then
  raise exception '% already has its PreReq batch %: a next PreReq batch is made with a new Regular batch.', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end,
    (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_side) using errcode = '23505', detail = v_side::text;
 end if;$a$);
 n := replace(n, $a$  where x.cohort_type = 'regular' and x.archived_at is null and x.prereq_batch_id is distinct from v_id
    and (select s.course_id$a$, $a$  where x.cohort_type = 'regular' and x.archived_at is null and x.prereq_batch_id is distinct from v_id
    and (v_side is null or x.id = v_reg)
    and (select s.course_id$a$);
 if n = d or position('x.id = v_reg)' in n) = 0 then raise exception 'REGULAR-PICKS-PREREQ: prereq_batch_create is not the expected version.'; end if;
 execute n;
end $p$;

-- 10. the PREREQ-RUNS-LATER queue table logs Switch view writes as every public table does (avetmiss_no_junk: every table has the write log)
select public.admin_view_attach('public.prereq_side_sync_queue');
