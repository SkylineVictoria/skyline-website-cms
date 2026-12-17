-- PREREQ-INDEPENDENT (owner 2026-12-17): PreReq and Regular batches are independent; batches only follow the master calendar.
-- Per student: a student needing PreReq is placed in a PreReq batch and a Regular batch, Regular units start after the
-- student's PreReq ends, and a finished unit is never placed again. Any number of PreReq batches per course and side.

create schema if not exists backup;
create table if not exists backup.function_defs (name text, saved_at timestamptz default now(), reason text, def text);
revoke all on schema backup from public, anon, authenticated;
insert into backup.function_defs(name, reason, def)
select p.oid::regprocedure::text, 'before PREREQ-INDEPENDENT 2026-12-17', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('prereq_batch_problem','prereq_chain_problem','prereq_chain_guard','batch_change_student_core',
  'cohort_add_member','cohort_delete','student_place_core','batch_allocations_guard');

create or replace function public.prereq_batch_problem(p_batch uuid)
 returns text language sql stable security definer set search_path to 'public'
as $f$
 -- rule-policy: technical prereq-independent 2026-12-17 owner (PREREQ-INDEPENDENT): PreReq and Regular batches don't depend on each other; no configurable value.
 select null::text;
$f$;

create or replace function public.prereq_chain_guard()
 returns trigger language plpgsql security definer set search_path to 'public'
as $f$
declare v_e uuid; v_msg text;
begin
 -- rule-policy: technical prereq-independent 2026-12-17 owner (PREREQ-INDEPENDENT): batches only follow the master calendar; the PreReq-first rule is per student; no configurable value.
 if tg_table_name = 'intake_batches' then
  if tg_op = 'DELETE' then return null; end if;
  if not exists (select 1 from public.intake_batches x where x.id = new.id) then return null; end if;
  for v_e in select distinct s.enrolment_id from public.batch_students s where s.archived_at is null and s.batch_id = new.id loop
   v_msg := public.prereq_chain_problem(v_e);
   if v_msg is not null then raise exception '%', v_msg using errcode = '23514'; end if;
  end loop;
  return null;
 end if;
 if tg_table_name = 'intake_enrolments' then v_e := new.id;
 elsif tg_op = 'DELETE' then v_e := old.enrolment_id;
 else v_e := new.enrolment_id; end if;
 v_msg := public.prereq_chain_problem(v_e);
 if v_msg is not null then raise exception '%', v_msg using errcode = '23514'; end if;
 return null;
end $f$;

do $mig$
declare d text; d0 text; i int; j int;
begin
 d := pg_get_functiondef('public.prereq_chain_problem(uuid)'::regprocedure); d0 := d;
 d := replace(d, $a$ if v_r is not null and v_p is null and v_needs and (v_rp is not null or exists (
      select 1 from public.intake_batches r, public.intake_batches x
      where r.id = v_r and x.cohort_type = 'prerequisite' and x.archived_at is null
        and coalesce(x.group_id, (select y.group_id from public.intake_batches y where y.id = x.parallel_of))
          = coalesce(r.group_id, (select y.group_id from public.intake_batches y where y.id = r.parallel_of)))) then
  return format('%s is in %s without its PreReq batch: this course has PreReq units, so the PreReq batch and the Regular batch that follows it are placed together.',$a$,
  $b$ -- PREREQ-INDEPENDENT: the student needs a PreReq batch (any one of the course) while PreReq units are still to do
 if v_r is not null and v_p is null and v_needs and exists (
      select 1 from public.intake_batches x where x.cohort_type = 'prerequisite' and x.archived_at is null
        and coalesce(x.course_id, (select ci.course_id from public.course_intakes ci where ci.id = x.intake_id)) = e.course_id) then
  return format('%s is in %s without a PreReq batch: this course has PreReq units still to do, so place the student in a PreReq batch too.',$b$);
 if d = d0 then raise exception 'prereq_chain_problem: regular-without-prereq block not found'; end if;
 i := strpos(d, ' if v_p is not null and v_rp is distinct from v_p then');
 if i = 0 then raise exception 'prereq_chain_problem: link block not found'; end if;
 j := strpos(substr(d, i), E'\n end if;\n');
 d := substr(d, 1, i - 1) || substr(d, i + j + length(E'\n end if;\n') - 1);
 execute d;

 d := pg_get_functiondef('public.batch_change_student_core(uuid,uuid,uuid,text)'::regprocedure); d0 := d;
 i := strpos(d, ' -- PREREQ-CHAIN: the PreReq batch and the Regular batch that follows it move together, or the move is refused');
 j := strpos(d, ' perform set_config(''rto.carry_over_planning'', ''on'', true);');
 if i = 0 or j = 0 or j < i then raise exception 'batch_change_student_core: chain block not found'; end if;
 d := substr(d, 1, i - 1) || ' -- PREREQ-INDEPENDENT (owner 2026-12-17): only this batch changes; the student''s PreReq / Regular dates are refitted below' || E'\n' || substr(d, j);
 i := strpos(d, ' if v_link then update public.intake_batches set prereq_batch_id = v_pre_cur where id = t.id; end if; -- PREREQ-CHAIN');
 if i = 0 then raise exception 'batch_change_student_core: v_link line not found'; end if;
 d := substr(d, 1, i - 1) || substr(d, i + strpos(substr(d, i), E'\n'));
 i := strpos(d, ' if v_chain_from is not null then -- PREREQ-CHAIN');
 if i = 0 then raise exception 'batch_change_student_core: chain move not found'; end if;
 j := strpos(substr(d, i), E'\n end if;\n');
 d := substr(d, 1, i - 1) || substr(d, i + j + length(E'\n end if;\n') - 1);
 d0 := d;
 d := replace(d, $a$ and u.batch_id = p_from and u.end_date >= current_date
    and not exists$a$, $b$ and u.batch_id = p_from and u.end_date >= current_date
    and not public.student_unit_satisfied(e.student_id, e.course_id, u.unit_id) -- NO-REPEAT: a finished unit is not moved
    and not exists$b$);
 if d = d0 then raise exception 'batch_change_student_core: missing-units query not found'; end if;
 d0 := d;
 d := replace(d, $a$ and u.batch_id = p_from and u.end_date >= current_date loop$a$,
  $b$ and u.batch_id = p_from and u.end_date >= current_date
      and not public.student_unit_satisfied(e.student_id, e.course_id, u.unit_id) loop -- NO-REPEAT: a finished unit stays where it was done$b$);
 if d = d0 then raise exception 'batch_change_student_core: move loop not found'; end if;
 d := replace(d, $a$initcap(replace(f.cohort_type, '_', '-')), initcap(replace(f.cohort_type, '_', '-'))$a$, $b$initcap(replace(f.cohort_type, '_', '-')), initcap(replace(t.cohort_type, '_', '-'))$b$);
 execute d;

 d := pg_get_functiondef('public.cohort_add_member(uuid,uuid,text,text,text)'::regprocedure);
 i := strpos(d, '  -- PREREQ-CHAIN: the PreReq batch this Regular batch follows; else the one picked');
 j := strpos(d, '  if v_prereq is null then -- PREREQ-MASTER-RUNS');
 if i = 0 or j = 0 or j < i then raise exception 'cohort_add_member: prereq pick block not found'; end if;
 d := substr(d, 1, i - 1) || $b$  -- PREREQ-INDEPENDENT (owner 2026-12-17): the PreReq batch picked; else the Regular batch's usual PreReq batch (a default only); else the side's
  v_prereq := (select x.id from public.intake_batches x where x.id = nullif(current_setting('lms.join_prereq_batch', true), '')::uuid and x.archived_at is null and x.cohort_type = 'prerequisite');
  if v_prereq is null then
   v_prereq := (select x.id from public.intake_batches x where x.id = c.prereq_batch_id and x.archived_at is null and x.cohort_type = 'prerequisite');
  end if;
$b$ || substr(d, j);
 execute d;

 d := pg_get_functiondef('public.cohort_delete(uuid)'::regprocedure);
 i := strpos(d, ' -- rule-policy: technical regular-with-prereq 2026-12-15');
 j := strpos(d, ' -- Nobody is in it and no attendance was taken');
 if i = 0 or j = 0 or j < i then raise exception 'cohort_delete: uses-prereq block not found'; end if;
 d := substr(d, 1, i - 1) || $b$ -- PREREQ-INDEPENDENT (owner 2026-12-17): Regular batches that used it as their usual PreReq batch just lose that default
 update public.intake_batches set prereq_batch_id = null where prereq_batch_id = b.id;
$b$ || substr(d, j);
 i := strpos(d, ' -- PREREQ-CHAIN: a PreReq batch is never left on its own');
 j := strpos(d, ' return jsonb_build_object(''ok'', true');
 if i = 0 or j = 0 or j < i then raise exception 'cohort_delete: chain archive block not found'; end if;
 d := substr(d, 1, i - 1) || substr(d, j);
 execute d;

 d := pg_get_functiondef('public.student_place_core(uuid,date,uuid,uuid,uuid,text,jsonb)'::regprocedure); d0 := d;
 d := replace(d, $a$  v_pair := public.prereq_side_ensure(r.id, true);$a$, $b$  -- PREREQ-INDEPENDENT (owner 2026-12-17): any PreReq batch of the course and side may be picked; else the usual one
  v_pair := (select x.id from public.intake_batches x, public.prereq_batch_side(x.id) s
              where x.id = nullif(o->>'prereqBatch', '')::uuid and x.cohort_type = 'prerequisite' and x.archived_at is null
                and s.course_id = v_course and s.side = v_side);
  if nullif(o->>'prereqBatch', '') is not null and v_pair is null then
   raise exception 'The chosen PreReq batch is not a PreReq batch of this course and calendar.' using errcode = '22023';
  end if;
  if v_pair is null then v_pair := public.prereq_side_ensure(r.id, true);
  elsif not coalesce((select x.is_active from public.intake_batches x where x.id = v_pair), true) then
   perform set_config('lms.prereq_release', 'on', true); perform public.batch_set_active(v_pair, true); perform set_config('lms.prereq_release', '', true);
  end if;$b$);
 if d = d0 then raise exception 'student_place_core: pair line not found'; end if;
 execute d;

 d := pg_get_functiondef('public.batch_allocations_guard()'::regprocedure); d0 := d;
 d := replace(d, $a$   if public.batch_allocation_clash(new.enrolment_id, new.batch_id, new.id) then$a$, $b$   -- rule-policy: technical no-repeat-finished 2026-12-17 owner (NO-REPEAT-FINISHED): a unit the student has finished is never placed again; no configurable value.
   if tg_op = 'INSERT' and coalesce(current_setting('axcelerate.importing', true), '') <> 'on' then
    if public.student_unit_satisfied((select en.student_id from public.intake_enrolments en where en.id = new.enrolment_id), e.course_id, new.unit_id)
       and not exists (select 1 from public.prereq_rerun_overrides o join public.intake_enrolments en on en.student_id = o.student_id
                        where en.id = new.enrolment_id and o.unit_id = new.unit_id) then
     raise exception 'The student has already finished % (Competent, RPL or Credit transfer): it is not placed again.',
      coalesce((select cu.code from public.cms_course_units cu where cu.id = new.unit_id), new.unit_id) using errcode = '23514';
    end if;
   end if;
   if public.batch_allocation_clash(new.enrolment_id, new.batch_id, new.id) then$b$);
 if d = d0 then raise exception 'batch_allocations_guard: clash line not found'; end if;
 execute d;
end $mig$;