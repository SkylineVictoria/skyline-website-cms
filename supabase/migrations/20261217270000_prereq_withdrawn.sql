-- PREREQ-WITHDRAWN (owner 2026-12-17: "Fix the PreReq withdrawal too"). Not AVETMISS (no reportable column added or changed; the outcome
-- codes and their dates are still checked by lms_unit_students_avetmiss). rules-register: PREREQ-WITHDRAWN
-- Cause: setting Withdrawn (40) on a PreReq unit ends its PreReq placement, but student_prereq_state still calls the unit "needed"
-- (only C / RPL / CT / superseded count as done), so prereq_chain_problem saw "in a PreReq batch, PreReq still to do, no PreReq unit placed"
-- and refused the status with "... is in P2 (PreReq) with no PreReq unit placed: the PreReq units and the Regular units are placed together."
-- Fix: in prereq_chain_problem only, a PreReq unit the student is withdrawn from (40 withdrawn / discontinued, 41 incomplete due to RTO
-- closure, 42 withdrawn - not reported) no longer counts as still to do. Everything else is unchanged: student_prereq_state still calls it
-- needed, so if the student is placed again the PreReq run is laid again first; a re-placed unit (active allocation) is checked as before.
-- Undo: taking the withdrawal off a PreReq unit whose run was released would leave the student in a PreReq batch with nothing placed (every
-- later batch change then refused; Move only carries existing placements, it lays no new PreReq run). prereq_unwithdraw_guard refuses
-- it with the way out: Place the student again first (student_place lays the PreReq run, then the Regular units after it), then change
-- the status. A unit placed again (active / suspended PreReq allocation) changes freely.
begin;
do $$
declare v_def text; v_old text; v_n integer;
begin
  v_def := pg_get_functiondef('public.prereq_chain_problem(uuid)'::regprocedure);
  if md5(v_def) <> 'd5314666e0730346abd644a0fe3194f1' then raise exception 'prereq_chain_problem changed since this migration was written: re-read it first.'; end if;
  v_old := $o$ v_needs := exists (select 1 from public.course_prereq_units(e.course_id) pu where public.student_prereq_state(e.student_id, e.course_id, pu.unit_id)->>'state' <> 'done');$o$;
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_n <> 1 then raise exception 'prereq_chain_problem: the PreReq-needed line found % times (expected once).', v_n; end if;
  execute replace(v_def, v_old, $n$ -- rule-policy: technical prereq-withdrawn 2026-12-17 owner (PREREQ-WITHDRAWN): a PreReq unit the student is withdrawn from is not still to do; no configurable value.
 v_needs := exists (select 1 from public.course_prereq_units(e.course_id) pu where public.student_prereq_state(e.student_id, e.course_id, pu.unit_id)->>'state' <> 'done'
   and not exists (select 1 from public.lms_unit_students w where w.student_id = e.student_id and w.course_id = e.course_id and w.unit_id = pu.unit_id
                     and w.outcome_code in ('40', '41', '42')));$n$);
end $$;

create or replace function public.prereq_unwithdraw_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 -- rule-policy: technical prereq-withdrawn 2026-12-17 owner (PREREQ-WITHDRAWN): a withdrawn PreReq unit is placed again before its withdrawal comes off; no configurable value.
 if old.outcome_code in ('40', '41', '42') and coalesce(new.outcome_code, '') not in ('40', '41', '42')
    and exists (select 1 from public.course_prereq_units(new.course_id) pu where pu.unit_id = new.unit_id)
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                     join public.intake_enrolments en on en.id = a.enrolment_id
                    where en.student_id = new.student_id and en.course_id = new.course_id and u.unit_id = new.unit_id
                      and u.batch_type = 'prerequisite' and a.allocation_status in ('active', 'suspended')) then
  raise exception 'This PreReq unit was withdrawn and its PreReq run released. Place the student again first (Place student): that lays the PreReq run and the Regular units after it. Then change this status.'
   using errcode = '23514';
 end if;
 return new;
end $$;
revoke all on function public.prereq_unwithdraw_guard() from public, anon, authenticated;
drop trigger if exists prereq_unwithdraw_guard on public.lms_unit_students;
create trigger prereq_unwithdraw_guard before update of outcome_code on public.lms_unit_students
 for each row execute function public.prereq_unwithdraw_guard();
commit;
