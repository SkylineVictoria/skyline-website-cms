-- PREREQ-CHAIN (owner 2026-12-15, hard rule, enforced in the database): "a PreReq batch is never on its own. It is always connected to the
-- regular batch that follows it."
-- 1. A student's chain: their PreReq batch (live membership, unit_id null) and their Regular home batch; the Regular batch names that PreReq
--    batch (intake_batches.prereq_batch_id); the Regular units are placed with the PreReq units, the first one starting after the PreReq's
--    last class. prereq_chain_problem(enrolment) says what breaks it; deferred constraint triggers on batch_students, batch_allocations,
--    intake_batches and intake_enrolments refuse a transaction that leaves a live enrolment broken (check_violation 23514, the reason as the
--    message): a PreReq batch without its Regular batch, a Regular batch without the PreReq batch (course with PreReq units, PreReq not done),
--    a Regular batch that follows another PreReq batch, PreReq units without Regular units after them.
-- 2. Batches: a Regular batch of a course with PreReq units names a PreReq batch of the same intake side once the side has one, never loses
--    it; a PreReq batch is always named by a live Regular batch.
-- 3. Placing (cohort_add_member, intake_enrol_student, placement_save, the start sync intake_enrolments_batch_sync) is all or nothing: the
--    PreReq batch is the one the Regular batch follows (or the picked one, which it then follows); the Regular units are placed in the same
--    step from the day after the PreReq run; no PreReq run or no Regular unit after it = nothing is saved.
-- 4. batch_students.waiting_prereq is never set any more (a BEFORE trigger clears it); the Regular units are placed, not held.
-- 5. Moving (batch_change_student) moves the whole chain: a Regular move to a batch that follows another PreReq batch moves the PreReq
--    membership and units too (refused when the student's PreReq is already done there); a PreReq move takes the student to a Regular batch
--    that follows the new PreReq batch, or is refused with the reason. Removing a student from one side removes the chain; deleting an empty
--    Regular batch deletes its PreReq batch too when nothing else uses it.
-- 6. Repair: the Regular batches without their PreReq batch are linked; waiting_prereq is cleared; the Regular units are placed for the
--    students who have only PreReq units (SLIT-2026-0286, SLIT-2026-0289, ANMOL CHAND); the migration fails if anything still breaks the rule.
-- No AVETMISS data changes: batch placement only (no NAT field is written).
-- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.

-- the functions changed below are exactly the ones this migration was written against
do $$
declare r record;
begin
 for r in select * from (values
   ('public.cohort_add_member(uuid,uuid,text,text,text)', 'c8bc545b71c991002b3534bb3f068584'),
   ('public.intake_enrolments_batch_sync()', '8730c1460b3be92d511f39e1c37b8d0a'),
   ('public.batch_change_student_core(uuid,uuid,uuid,text)', 'da1e12205525ad7c6bc46737e8e0067e'),
   ('public.prereq_move(uuid,date,text,boolean)', 'ce29a782933be69535a6481342b2b457'),
   ('public.cohort_remove_member(uuid,uuid,text)', 'b369e8b630044d28c3048fcd1eb169b5'),
   ('public.cohort_delete(uuid)', 'f86956c2083ae85578da6310a127bcd9')) v(fn, h) loop
  if md5(pg_get_functiondef(r.fn::regprocedure)) <> r.h then raise exception '% changed since PREREQ-CHAIN was written: re-read it first.', r.fn; end if;
 end loop;
end $$;

comment on column public.batch_students.waiting_prereq is 'Not used since PREREQ-CHAIN (20261215250000): the Regular units are placed with the PreReq units; never set on a live row.';

-- the chain problem of one enrolment (null = fine)
create or replace function public.prereq_chain_problem(p_enrolment uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_who text; v_p uuid; v_r uuid; v_rp uuid; v_needs boolean; v_pre_end date; v_reg_first date; v_late date;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 if e.id is null or e.archived_at is not null or e.status not in ('tentative', 'active', 'deferred', 'suspended') then return null; end if;
 if not exists (select 1 from public.course_prereq_units(e.course_id)) then return null; end if;
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 select coalesce(nullif(s.full_name, ''), 'The student') || coalesce(' (' || s.student_number || ')', '') into v_who from public.enrollment_students s where s.id = e.student_id;
 v_who := coalesce(v_who, 'The student');
 select s.batch_id into v_p from public.batch_students s join public.intake_batches b on b.id = s.batch_id
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  where s.enrolment_id = e.id and s.archived_at is null and s.unit_id is null and b.cohort_type = 'prerequisite' and b.archived_at is null
  order by s.joined_on desc limit 1;
 select s.batch_id, b.prereq_batch_id into v_r, v_rp from public.batch_students s join public.intake_batches b on b.id = s.batch_id
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  where s.enrolment_id = e.id and s.archived_at is null and s.unit_id is null and s.role = 'home' and b.cohort_type = 'regular' and b.archived_at is null
  order by s.joined_on desc limit 1;
 v_needs := exists (select 1 from public.course_prereq_units(e.course_id) pu where public.student_prereq_state(e.student_id, e.course_id, pu.unit_id)->>'state' <> 'done');
 if v_p is not null and v_r is null then
  return format('%s is in %s without the Regular batch that follows it: a PreReq batch is never on its own, so place the PreReq and Regular batches together (or remove both).',
   v_who, (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_p));
 end if;
 -- Like prereq_batch_problem: a Regular batch needs its PreReq batch once it follows one or its intake has one.
 if v_r is not null and v_p is null and v_needs and (v_rp is not null or exists (
      select 1 from public.intake_batches r, public.intake_batches x
      where r.id = v_r and x.cohort_type = 'prerequisite' and x.archived_at is null
        and coalesce(x.group_id, (select y.group_id from public.intake_batches y where y.id = x.parallel_of))
          = coalesce(r.group_id, (select y.group_id from public.intake_batches y where y.id = r.parallel_of)))) then
  return format('%s is in %s without its PreReq batch: this course has PreReq units, so the PreReq batch and the Regular batch that follows it are placed together.',
   v_who, (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_r));
 end if;
 if v_p is not null and v_rp is distinct from v_p then
  return format('%s follows %s, but %s does %s: move the whole chain (the PreReq batch and the Regular batch that follows it) together.',
   (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_r), coalesce((select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_rp), 'no PreReq batch'),
   v_who, (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_p));
 end if;
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 if exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.archived_at is null and s.waiting_prereq) then
  return format('%s still waits for the Regular batch: the Regular units are placed with the PreReq units.', v_who);
 end if;
 if v_p is not null and v_needs then
  select max(u.end_date) into v_pre_end from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id
   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
   where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'prerequisite';
  if v_pre_end is null then
   return format('%s is in %s with no PreReq unit placed: the PreReq units and the Regular units are placed together.', v_who, (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_p));
  end if;
  select min(u.start_date) filter (where u.start_date > v_pre_end), min(u.start_date) filter (where u.start_date <= v_pre_end and u.end_date >= current_date)
    into v_reg_first, v_late
   from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id
   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
   where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'regular';
  if v_late is not null then
   return format('%s has a Regular unit starting %s, before the PreReq ends (%s): the Regular units start after the PreReq''s last class.', v_who, to_char(v_late, 'DD Mon YYYY'), to_char(v_pre_end, 'DD Mon YYYY'));
  end if;
  if v_reg_first is null then
   return format('%s has the PreReq units but no Regular unit after the PreReq ends (%s) in %s: the PreReq and Regular units are placed together.',
    v_who, to_char(v_pre_end, 'DD Mon YYYY'), coalesce((select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_r), 'the Regular batch'));
  end if;
 end if;
 return null;
end $$;
revoke all on function public.prereq_chain_problem(uuid) from public, anon, authenticated;

-- the batch problem of one batch (null = fine)
create or replace function public.prereq_batch_problem(p_batch uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare b public.intake_batches; v_course text; v_group uuid; p public.intake_batches;
begin
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null or b.archived_at is not null or b.cohort_type not in ('regular', 'prerequisite') then return null; end if;
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
 if not exists (select 1 from public.course_prereq_units(v_course)) then return null; end if;
 v_group := coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of));
 if b.cohort_type = 'prerequisite' then
  if not exists (select 1 from public.intake_batches r where r.prereq_batch_id = b.id and r.archived_at is null and r.cohort_type = 'regular') then
   return format('%s is not followed by a Regular batch: a PreReq batch is never on its own, so pick the Regular batch it feeds (or make one with it).', coalesce(b.name, b.code));
  end if;
  return null;
 end if;
 if b.prereq_batch_id is not null then
  select * into p from public.intake_batches where id = b.prereq_batch_id;
  if p.id is null or p.archived_at is not null or p.cohort_type <> 'prerequisite'
     or coalesce(p.group_id, (select x.group_id from public.intake_batches x where x.id = p.parallel_of)) is distinct from v_group then
   return format('%s must follow a PreReq batch of the same intake.', coalesce(b.name, b.code));
  end if;
  return null;
 end if;
 if v_group is not null and exists (select 1 from public.intake_batches x where x.cohort_type = 'prerequisite' and x.archived_at is null
      and coalesce(x.group_id, (select y.group_id from public.intake_batches y where y.id = x.parallel_of)) = v_group) then
  return format('%s has no PreReq batch: this course has PreReq units, so pick the PreReq batch it follows.', coalesce(b.name, b.code));
 end if;
 return null;
end $$;
revoke all on function public.prereq_batch_problem(uuid) from public, anon, authenticated;

-- every break of the rule (read-only; the repair below and the SQL suites use it)
create or replace function public.prereq_chain_problems()
returns table(kind text, id uuid, problem text) language sql stable security definer set search_path = public as $$
 select 'enrolment', e.id, public.prereq_chain_problem(e.id) from public.intake_enrolments e
  where e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')
    -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
    and exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.archived_at is null)
    and public.prereq_chain_problem(e.id) is not null
 union all
 select 'batch', b.id, public.prereq_batch_problem(b.id) from public.intake_batches b
  where b.archived_at is null and b.cohort_type in ('regular', 'prerequisite') and public.prereq_batch_problem(b.id) is not null;
$$;
revoke all on function public.prereq_chain_problems() from public, anon, authenticated;

-- the deferred guard (checked when the transaction commits, so a placement can make both sides in any order)
create or replace function public.prereq_chain_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_e uuid; v_msg text; v_b uuid;
begin
 if tg_table_name = 'intake_batches' then
  foreach v_b in array array_remove(array[new.id, case when tg_op = 'UPDATE' then old.prereq_batch_id end, new.prereq_batch_id], null) loop
   v_msg := public.prereq_batch_problem(v_b);
   if v_msg is not null then raise exception '%', v_msg using errcode = '23514'; end if;
  end loop;
  if tg_op = 'UPDATE' and old.prereq_batch_id is not null and new.prereq_batch_id is null and new.archived_at is null and new.cohort_type = 'regular' then
   raise exception '% keeps its PreReq batch: pick another PreReq batch of the intake instead.', coalesce(new.name, new.code) using errcode = '23514';
  end if;
  for v_e in select distinct s.enrolment_id from public.batch_students s
     where s.archived_at is null and (s.batch_id = new.id or s.batch_id in (select r.id from public.intake_batches r where r.prereq_batch_id = new.id)) loop
   v_msg := public.prereq_chain_problem(v_e);
   if v_msg is not null then raise exception '%', v_msg using errcode = '23514'; end if;
  end loop;
  return null;
 end if;
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 if tg_table_name = 'intake_enrolments' then v_e := new.id;
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 elsif tg_op = 'DELETE' then v_e := old.enrolment_id;
 else v_e := new.enrolment_id; end if;
 v_msg := public.prereq_chain_problem(v_e);
 if v_msg is not null then raise exception '%', v_msg using errcode = '23514'; end if;
 return null;
end $$;
revoke all on function public.prereq_chain_guard() from public, anon, authenticated;

drop trigger if exists zz_prereq_chain on public.batch_students;
create constraint trigger zz_prereq_chain after insert or update or delete on public.batch_students
 deferrable initially deferred for each row execute function public.prereq_chain_guard();
drop trigger if exists zz_prereq_chain on public.batch_allocations;
create constraint trigger zz_prereq_chain after insert or update of allocation_status, batch_id, released_at on public.batch_allocations
 deferrable initially deferred for each row execute function public.prereq_chain_guard();
drop trigger if exists zz_prereq_chain on public.intake_batches;
create constraint trigger zz_prereq_chain after insert or update of prereq_batch_id, archived_at, cohort_type on public.intake_batches
 deferrable initially deferred for each row execute function public.prereq_chain_guard();
drop trigger if exists zz_prereq_chain on public.intake_enrolments;
create constraint trigger zz_prereq_chain after update of status, archived_at on public.intake_enrolments
 deferrable initially deferred for each row execute function public.prereq_chain_guard();

-- waiting_prereq is never set any more
create or replace function public.batch_students_no_waiting()
returns trigger language plpgsql set search_path = public as $$
begin
 new.waiting_prereq := false;
 return new;
end $$;
drop trigger if exists a_no_waiting on public.batch_students;
create trigger a_no_waiting before insert or update of waiting_prereq on public.batch_students
 for each row when (new.waiting_prereq) execute function public.batch_students_no_waiting();

-- the student's Regular units in their Regular home batch, from the day after their PreReq run (inside: the callers are the batch admin)
create or replace function public.prereq_chain_fill(p_enrolment uuid)
returns integer language plpgsql security definer set search_path = public as $$
-- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
declare e public.intake_enrolments; v_r uuid; v_pre_end date; ub record; v_n integer := 0;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then return 0; end if;
 select s.batch_id into v_r from public.batch_students s join public.intake_batches b on b.id = s.batch_id
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  where s.enrolment_id = e.id and s.archived_at is null and s.unit_id is null and s.role = 'home' and b.cohort_type = 'regular' and b.archived_at is null
  order by s.joined_on desc limit 1;
 select max(u.end_date) into v_pre_end from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'prerequisite';
 if v_r is null or v_pre_end is null then return 0; end if;
 for ub in select distinct on (b.unit_id) b.id, b.unit_id from public.intake_batch_units b
    -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
    where b.batch_id = v_r and b.status in ('planned', 'open') and b.start_date > v_pre_end
      and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
      -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
      and not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.unit_id = b.unit_id and a.allocation_status in ('active', 'suspended'))
    order by b.unit_id, b.start_date loop
  perform public.batch_move_student(e.id, ub.id, 'Regular units placed with the PreReq (PREREQ-CHAIN)', false);
  v_n := v_n + 1;
 end loop;
 return v_n;
end $$;
revoke all on function public.prereq_chain_fill(uuid) from public, anon, authenticated;

-- after the PreReq run moved: the Regular units not started yet that now start before the PreReq ends are placed again after it
-- (a unit no later run of the batch has gets a scheduling exception, as cohort_add_member's next cycle does)
create or replace function public.prereq_chain_refit(p_enrolment uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_pre_end date; v_rel text[]; v_n integer; v_u text;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 select max(u.end_date) into v_pre_end from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'prerequisite';
 if e.id is null or v_pre_end is null then return 0; end if;
 with r as (
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: the PreReq moved, placed again after it (PREREQ-CHAIN)'
    from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id
   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
   where u.id = a.batch_id and a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'regular'
     and u.start_date <= v_pre_end and u.start_date > current_date
  returning a.unit_id)
 select array_agg(unit_id) into v_rel from r;
 v_n := public.prereq_chain_fill(p_enrolment);
 foreach v_u in array coalesce(v_rel, '{}') loop
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  if not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = v_u and a.allocation_status in ('active', 'suspended'))
     -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
     and not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = p_enrolment and x.unit_id = v_u and x.status = 'open') then
   insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail)
   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
   values (p_enrolment, v_u, 'no_regular_batch', jsonb_build_object('unit', (select code from public.cms_course_units where id = v_u),
     'reason', 'The PreReq moved: no later run of the Regular batch has this unit yet', 'after', v_pre_end));
  end if;
 end loop;
 return v_n;
end $$;
revoke all on function public.prereq_chain_refit(uuid) from public, anon, authenticated;

-- prereq_move: the Regular units follow the moved PreReq run
do $$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.prereq_move(uuid,date,text,boolean)'::regprocedure);
 a := $o$  v_moved := v_moved + 1;$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'prereq_move anchor: %', n; end if;
 d := replace(d, a, $n$  perform public.prereq_chain_refit(x); -- PREREQ-CHAIN: the Regular units start after the moved PreReq run
$n$ || a);
 execute d;
end $$;

-- cohort_add_member: the PreReq batch the Regular batch follows; no waiting; all or nothing
do $$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.cohort_add_member(uuid,uuid,text,text,text)'::regprocedure);
 a := $o$  select id into v_prereq from public.intake_batches where group_id = c.group_id and cohort_type = 'prerequisite' and archived_at is null;$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member prereq anchor: %', n; end if;
 d := replace(d, a, $n$  -- PREREQ-CHAIN: the PreReq batch this Regular batch follows; else the one picked (the Regular batch then follows it); else the intake's
  v_prereq := (select x.id from public.intake_batches x where x.id = c.prereq_batch_id and x.archived_at is null and x.cohort_type = 'prerequisite');
  if v_prereq is not null and nullif(current_setting('lms.join_prereq_batch', true), '')::uuid is distinct from v_prereq
     and nullif(current_setting('lms.join_prereq_batch', true), '') is not null then
   raise exception '% follows %: pick that PreReq batch, or a Regular batch that follows the PreReq batch you picked.', coalesce(c.name, c.code),
    (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_prereq) using errcode = '23514';
  end if;
  if v_prereq is null then
   v_prereq := (select x.id from public.intake_batches x where x.id = nullif(current_setting('lms.join_prereq_batch', true), '')::uuid and x.archived_at is null and x.cohort_type = 'prerequisite');
  end if;
  if v_prereq is null then
   select id into v_prereq from public.intake_batches where group_id = c.group_id and cohort_type = 'prerequisite' and archived_at is null;
  end if;$n$);
 a := $o$   v_prereq := coalesce(public.batch_with_seat(v_prereq), v_prereq);$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member seat anchor: %', n; end if;
 d := replace(d, a, $n$   if c.prereq_batch_id is null and nullif(current_setting('lms.join_prereq_batch', true), '') is null then
    v_prereq := coalesce(public.batch_with_seat(v_prereq), v_prereq); -- PREREQ-CHAIN: a Regular batch's own PreReq batch is kept
   end if;$n$);
 a := $o$  if v_prereq is not null then v_run := public.prereq_on_demand(v_prereq, p_cohort, p_enrolment); end if; -- PREREQ-ON-DEMAND$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member run anchor: %', n; end if;
 d := replace(d, a, $n$  if v_prereq is not null and c.prereq_batch_id is null then -- PREREQ-CHAIN: the Regular batch follows this PreReq batch from now
   update public.intake_batches set prereq_batch_id = v_prereq where id = p_cohort;
   c.prereq_batch_id := v_prereq;
  end if;
$n$ || a);
 a := $o$   perform set_config('lms.prereq_waiting', 'on', true); -- the seat guard lets the waiting row in (it holds no seat)$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member waiting anchor: %', n; end if;
 d := replace(d, a, $n$   null; -- PREREQ-CHAIN: no waiting row; the Regular units are placed with the PreReq units$n$);
 a := $o$  v_from := greatest(current_date, coalesce(v_pre_end + 1, current_date),$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member from anchor: %', n; end if;
 d := replace(d, a, $n$  -- PREREQ-CHAIN: the Regular units start after the student's whole PreReq run (units placed earlier included)
  v_pre_end := greatest(v_pre_end, (select max(u.end_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
    -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
    join public.intake_batches k on k.id = u.batch_id where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended') and k.cohort_type = 'prerequisite'));
$n$ || a);
 a := $o$  v_n := v_np + v_nr + v_nc;$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member total anchor: %', n; end if;
 d := replace(d, a, $n$  -- PREREQ-CHAIN: all or nothing: the PreReq units and the Regular units after them, or nothing is saved
  if v_prereq is not null and exists (select 1 from public.course_prereq_units(e.course_id) pu where public.student_prereq_state(e.student_id, e.course_id, pu.unit_id)->>'state' <> 'done') then
   if v_pre_end is null then
    raise exception '% has no PreReq class run ahead for this student: the PreReq and Regular batches are placed together, so nothing was saved. Add a PreReq run or choose another start.',
     (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_prereq) using errcode = '23514';
   end if;
   if not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches k on k.id = u.batch_id
                   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
                   where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended') and k.cohort_type = 'regular' and u.start_date > v_pre_end) then
    raise exception '% runs no Regular unit after the PreReq ends (%): the PreReq and Regular units are placed together, so nothing was saved.',
     coalesce(c.name, c.code), to_char(v_pre_end, 'DD Mon YYYY') using errcode = '23514';
   end if;
  end if;
$n$ || a);
 execute d;
end $$;

-- the start sync (a student starting with PreReq units): the Regular batch follows the PreReq batch, its units come straight after, no waiting
do $$
declare d text; a text; n integer;
begin
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 d := pg_get_functiondef('public.intake_enrolments_batch_sync()'::regprocedure);
 a := $o$    v_student := new.student_id;
    if v_type = 'regular' and v_group is not null then$o$;
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_sync default anchor: %', n; end if;
 d := replace(d, a, $n$    v_student := new.student_id;
    -- PREREQ-CHAIN: a PreReq batch is never a student's only batch: start from the Regular batch that follows it (else the side's first Regular batch)
    if v_type = 'prerequisite' and exists (select 1 from public.course_prereq_units(v_course)) then
      v_group := coalesce(v_group, (select p.group_id from public.intake_batches b join public.intake_batches p on p.id = b.parallel_of where b.id = v_first));
      v_first := coalesce(
        -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
        (select r.id from public.intake_batches r where r.prereq_batch_id = v_first and r.cohort_type = 'regular' and r.archived_at is null order by r.sort, r.code limit 1),
        -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
        (select r.id from public.intake_batches r where r.group_id = v_group and r.cohort_type = 'regular' and r.archived_at is null order by r.sort, r.code limit 1));
      if v_first is null then
        raise exception 'This intake has a PreReq batch but no Regular batch to follow it: make the Regular batch (Create batch, Regular) so the student is placed in both.' using errcode = '23514';
      end if;
      v_type := 'regular';
    end if;
    if v_type = 'regular' and v_group is not null then$n$);
 a := $o$      v_prereq := public.batch_with_seat(v_prereq);$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_sync seat anchor: %', n; end if;
 d := replace(d, a, $n$      v_first := coalesce(public.batch_with_seat(v_first), v_first);
      -- PREREQ-CHAIN: the PreReq batch the Regular batch follows, else the first with a seat (the Regular batch then follows it)
      v_prereq := coalesce((select x.id from public.intake_batches r join public.intake_batches x on x.id = r.prereq_batch_id where r.id = v_first and x.archived_at is null),
        public.batch_with_seat(v_prereq));$n$);
 a := $o$      v_first := coalesce(public.batch_with_seat(v_first), v_first);
      perform set_config('lms.prereq_waiting', 'on', true);  -- the seat guard lets the waiting row in (it holds no seat)
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on, waiting_prereq) values (new.id, v_first, null, 'home', current_date, true);
      perform set_config('lms.prereq_waiting', v_wait, true);
      update public.intake_enrolments set home_cohort_id = v_first where id = new.id and home_cohort_id is distinct from v_first;$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_sync waiting anchor: %', n; end if;
 d := replace(d, a, $n$      update public.intake_batches set prereq_batch_id = v_prereq where id = v_first and prereq_batch_id is null;
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (new.id, v_first, null, 'home', current_date);
      update public.intake_enrolments set home_cohort_id = v_first where id = new.id and home_cohort_id is distinct from v_first;
      perform set_config('lms.prereq_release', 'on', true);
      perform public.prereq_chain_fill(new.id); -- PREREQ-CHAIN: the Regular units straight after the PreReq run
      perform set_config('lms.prereq_release', v_flag, true);$n$);
 execute d;
end $$;

-- batch_change_student: the whole chain moves, or the move is refused with the reason
do $$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.batch_change_student_core(uuid,uuid,uuid,text)'::regprocedure);
 a := $o$declare f public.intake_batches;$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'change declare anchor: %', n; end if;
 d := replace(d, a, $n$declare v_pre_cur uuid; v_reg_cur uuid; v_reg_pre uuid; v_chain_from uuid; v_chain_to uuid; v_link boolean := false; v_chain jsonb; f public.intake_batches;$n$);
 a := $o$ perform set_config('rto.carry_over_planning', 'on', true);$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'change chain anchor: %', n; end if;
 d := replace(d, a, $n$ -- PREREQ-CHAIN: the PreReq batch and the Regular batch that follows it move together, or the move is refused
 if coalesce(current_setting('lms.chain_move', true), '') <> 'on' then
  if f.cohort_type = 'regular' then
   select s.batch_id into v_pre_cur from public.batch_students s join public.intake_batches b on b.id = s.batch_id
    -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
    where s.enrolment_id = p_enrolment and s.archived_at is null and s.unit_id is null and b.cohort_type = 'prerequisite' and b.archived_at is null limit 1;
   if v_pre_cur is not null and t.prereq_batch_id is distinct from v_pre_cur then
    if t.prereq_batch_id is null then
     v_link := true;
    elsif exists (select 1 from public.batch_allocations x join public.intake_batch_units u on u.id = x.batch_id
                   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
                   where x.enrolment_id = p_enrolment and x.allocation_status in ('active', 'suspended') and u.batch_id = v_pre_cur and u.end_date >= current_date) then
     v_chain_from := v_pre_cur; v_chain_to := t.prereq_batch_id;
    else
     raise exception '% follows %, but the student did %: choose a Regular batch that follows %.', coalesce(t.name, t.code),
      (select coalesce(x.name, x.code) from public.intake_batches x where x.id = t.prereq_batch_id),
      (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_pre_cur), (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_pre_cur)
      using errcode = '23514';
    end if;
   end if;
  elsif f.cohort_type = 'prerequisite' then
   select s.batch_id, b.prereq_batch_id into v_reg_cur, v_reg_pre from public.batch_students s join public.intake_batches b on b.id = s.batch_id
    -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
    where s.enrolment_id = p_enrolment and s.archived_at is null and s.unit_id is null and s.role = 'home' and b.cohort_type = 'regular' and b.archived_at is null limit 1;
   if v_reg_cur is not null and v_reg_pre is distinct from t.id then
    select x.id into v_chain_to from public.intake_batches x
     where x.cohort_type = 'regular' and x.prereq_batch_id = t.id and x.archived_at is null and coalesce(x.is_active, true) and x.id <> v_reg_cur
       and not exists (select 1 from public.batch_allocations y join public.intake_batch_units u on u.id = y.batch_id
                        -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
                        where y.enrolment_id = p_enrolment and y.allocation_status in ('active', 'suspended') and u.batch_id = v_reg_cur and u.end_date >= current_date
                          -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
                          and not exists (select 1 from public.intake_batch_units n where n.batch_id = x.id and n.unit_id = u.unit_id and n.end_date >= current_date and n.status in ('planned', 'open')))
     order by (public.batch_allowed(x.id) is null or public.batch_filled(x.id) < public.batch_allowed(x.id)) desc, x.created_at
     limit 1;
    if v_chain_to is null then
     raise exception 'No Regular batch follows % with the student''s Regular units ahead: make one (Create batch, Regular, following %), or choose another PreReq batch.',
      coalesce(t.name, t.code), coalesce(t.name, t.code) using errcode = '23514';
    end if;
    v_chain_from := v_reg_cur;
   end if;
  end if;
 end if;
$n$ || a);
 a := $o$ v_kind := f.cohort_type;$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'change partner anchor: %', n; end if;
 d := replace(d, a, $n$ if v_link then update public.intake_batches set prereq_batch_id = v_pre_cur where id = t.id; end if; -- PREREQ-CHAIN
 if v_chain_from is not null then -- PREREQ-CHAIN: the other side of the chain moves with it
  perform set_config('lms.chain_move', 'on', true);
  v_chain := public.batch_change_student_core(p_enrolment, v_chain_from, v_chain_to, p_reason);
  perform set_config('lms.chain_move', '', true);
 end if;
 if coalesce(current_setting('lms.chain_move', true), '') <> 'on' and f.cohort_type in ('regular', 'prerequisite') then
  perform public.prereq_chain_refit(p_enrolment); -- PREREQ-CHAIN: the Regular units start after the (new) PreReq run
 end if;
$n$ || a);
 a := $o$ return jsonb_build_object('from', coalesce(f.name, f.code), 'to', coalesce(t.name, t.code), 'units', v_moved);$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'change return anchor: %', n; end if;
 d := replace(d, a, $n$ return jsonb_build_object('from', coalesce(f.name, f.code), 'to', coalesce(t.name, t.code), 'units', v_moved)
   || case when v_chain is not null then jsonb_build_object('chain', v_chain) else '{}'::jsonb end;$n$);
 execute d;
end $$;

-- cohort_remove_member: removing a student from one side of the chain removes the chain
create or replace function public.cohort_remove_member(p_cohort uuid, p_enrolment uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n integer; v_m integer := 0; v_type text; v_other uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohort members.' using errcode = '42501'; end if;
 select cohort_type into v_type from public.intake_batches where id = p_cohort;
 -- PREREQ-CHAIN: the other side of the student's chain (their PreReq batch, or their Regular home batch) leaves with it
 if v_type in ('regular', 'prerequisite') then
  select s.batch_id into v_other from public.batch_students s join public.intake_batches b on b.id = s.batch_id
   where s.enrolment_id = p_enrolment and s.archived_at is null and s.unit_id is null and b.archived_at is null and s.batch_id <> p_cohort
     and ((v_type = 'regular' and b.cohort_type = 'prerequisite') or (v_type = 'prerequisite' and b.cohort_type = 'regular' and s.role = 'home'))
     -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
     and exists (select 1 from public.batch_students h where h.enrolment_id = p_enrolment and h.batch_id = p_cohort and h.archived_at is null and h.unit_id is null
                  and (v_type = 'prerequisite' or h.role = 'home'))
   limit 1;
 end if;
 update public.batch_students set archived_at = now(), archive_reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Removed from the cohort'), left_on = current_date
  where batch_id in (p_cohort, v_other) and enrolment_id = p_enrolment and archived_at is null;
 if not found then raise exception 'The student is not in this cohort.' using errcode = 'P0002'; end if;
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Left the cohort'
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended')
   and exists (select 1 from public.intake_batch_units b where b.id = a.batch_id and b.batch_id in (p_cohort, v_other) and b.end_date >= current_date);
 get diagnostics v_n = row_count;
 update public.intake_enrolments set home_cohort_id = null where id = p_enrolment and home_cohort_id in (p_cohort, v_other);
 -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
 perform public.lms_audit('cohort_member_removed', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'released', v_n, 'chain', v_other));
 return jsonb_build_object('released', v_n) || case when v_other is not null then jsonb_build_object('chain', v_other) else '{}'::jsonb end;
end $$;
revoke all on function public.cohort_remove_member(uuid, uuid, text) from public, anon;
grant execute on function public.cohort_remove_member(uuid, uuid, text) to authenticated;

-- cohort_delete: an empty Regular batch takes its PreReq batch with it when no other Regular batch follows it and nobody is in it
do $$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.cohort_delete(uuid)'::regprocedure);
 a := $o$ update public.intake_batches set archived_at = now() where id = b.id;$o$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_delete archive anchor: %', n; end if;
 d := replace(d, a, a || $n$
 -- PREREQ-CHAIN: a PreReq batch is never left on its own
 if b.cohort_type = 'regular' and b.prereq_batch_id is not null
    and not exists (select 1 from public.intake_batches r where r.prereq_batch_id = b.prereq_batch_id and r.archived_at is null) then
  if exists (select 1 from public.batch_students s where s.batch_id = b.prereq_batch_id and s.archived_at is null)
     -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
     or exists (select 1 from public.lms_attendance_register x where x.batch_id = b.prereq_batch_id) then
   raise exception '% follows % only: move its students to a batch that another Regular batch follows first.',
    (select coalesce(x.name, x.code) from public.intake_batches x where x.id = b.prereq_batch_id), coalesce(b.name, b.code) using errcode = '23503';
  end if;
  delete from public.class_sessions where batch_id = b.prereq_batch_id;
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  update public.intake_batch_units set status = 'cancelled' where batch_id = b.prereq_batch_id and status <> 'cancelled';
  update public.intake_batches set archived_at = now() where id = b.prereq_batch_id;
 end if;$n$);
 execute d;
end $$;

-- repair (2026-12-15): link the Regular batches without their PreReq batch, clear waiting_prereq, place the missing Regular units
-- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): repair of the live chains; no configurable value.
do $$
declare r record; v_p uuid; v_n integer; v_total integer := 0; v_left text;
begin
 perform set_config('lms.prereq_release', 'on', true); -- placed as the batch admin
 perform set_config('rto.carry_over_planning', 'on', true);
 for r in select b.id, coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) gid
    from public.intake_batches b
   where b.archived_at is null and b.cohort_type = 'regular' and b.prereq_batch_id is null
     and exists (select 1 from public.course_prereq_units(coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id)))) loop
  -- the PreReq batch its students did, else the intake side's first PreReq batch
  -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
  select s2.batch_id into v_p from public.batch_students s join public.batch_students s2 on s2.enrolment_id = s.enrolment_id and s2.archived_at is null and s2.unit_id is null
    join public.intake_batches p on p.id = s2.batch_id and p.cohort_type = 'prerequisite' and p.archived_at is null
   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
   where s.batch_id = r.id and s.archived_at is null and s.unit_id is null and s.role = 'home' limit 1;
  if v_p is null then
   select x.id into v_p from public.intake_batches x where x.cohort_type = 'prerequisite' and x.archived_at is null
     and coalesce(x.group_id, (select y.group_id from public.intake_batches y where y.id = x.parallel_of)) = r.gid
   order by (x.parallel_of is null) desc, x.created_at limit 1;
  end if;
  if v_p is not null then update public.intake_batches set prereq_batch_id = v_p where id = r.id; end if;
 end loop;
 -- live rows only: an archived row is history (touching it would wake the soft hold of a batch the student has left)
 update public.batch_students set waiting_prereq = false where waiting_prereq and archived_at is null;
 for r in select distinct s.enrolment_id from public.batch_students s join public.intake_batches b on b.id = s.batch_id
   -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
   join public.intake_enrolments e on e.id = s.enrolment_id and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')
  where s.archived_at is null and s.unit_id is null and b.cohort_type = 'prerequisite' loop
  v_n := public.prereq_chain_fill(r.enrolment_id);
  v_total := v_total + v_n;
 end loop;
 perform set_config('lms.prereq_release', '', true);
 perform set_config('rto.carry_over_planning', '', true);
 select string_agg(kind || ' ' || id || ': ' || problem, ' | ') into v_left from public.prereq_chain_problems();
 if v_left is not null then raise exception 'PREREQ-CHAIN repair left: %', v_left; end if;
 raise notice 'PREREQ-CHAIN repair: % Regular units placed', v_total;
end $$;
