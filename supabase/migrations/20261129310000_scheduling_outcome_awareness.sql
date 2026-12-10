-- PHASE 5 fixes found by supabase/tests/continuous_enrolment.sql (scenarios 5 and 6):
-- (1) The scheduler decided "unit done" only from the trainer sign-off table (asm_unit_outcomes). A unit is satisfied by a Competent sign-off OR by an
--     AVETMISS outcome that counts as completion on the unit result (20 competency achieved; 51, 52, 60, 61 recognised: owner mapping 2026-11-29), so
--     recognised credit now unlocks dependent units and removes the unit from the student's plan.
-- (2) A recorded outcome now ends the student's allocation: finished batch -> completed; a future batch that is no longer needed (credit) -> released.
-- (3) A dependent unit planned after a prerequisite that has since ended without Competent (and is not planned again) is released, so the student
--     never stays in a batch they are not eligible for; the failed prerequisite is re-planned or raised as an exception.
create function public.student_unit_satisfied(p_student uuid, p_course text, p_unit text) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.rto_unit_outcome(p_student, p_unit) o where o.outcome = 'C')
  or exists (select 1 from public.lms_unit_students s where s.student_id = p_student and s.course_id = p_course and s.unit_id = p_unit and s.outcome_code in ('20', '51', '52', '60', '61'));
$$;
revoke all on function public.student_unit_satisfied(uuid, text, text) from public, anon, authenticated;

do $$
declare d text;
begin
 d := pg_get_functiondef('public.scheduling_run_internal(uuid, text)'::regprocedure);
 if position('select exists (select 1 from public.rto_unit_outcome(e.student_id, u.id) o where o.outcome = ''C'') into v_done;' in d) = 0
    or position('if exists (select 1 from public.rto_unit_outcome(e.student_id, cand.pid) o where o.outcome = ''C'') then continue; end if;' in d) = 0
    or position('and not exists (select 1 from public.rto_unit_outcome(e.student_id, cu.id) o where o.outcome = ''C'')' in d) = 0
    or position('while v_changed and v_pass < 30 loop' in d) = 0 then raise exception 'engine anchors not found'; end if;
 d := replace(d, 'select exists (select 1 from public.rto_unit_outcome(e.student_id, u.id) o where o.outcome = ''C'') into v_done;', 'v_done := public.student_unit_satisfied(e.student_id, e.course_id, u.id);');
 d := replace(d, 'if exists (select 1 from public.rto_unit_outcome(e.student_id, cand.pid) o where o.outcome = ''C'') then continue; end if;', 'if public.student_unit_satisfied(e.student_id, e.course_id, cand.pid) then continue; end if;');
 d := replace(d, 'and not exists (select 1 from public.rto_unit_outcome(e.student_id, cu.id) o where o.outcome = ''C'')', 'and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)');
 d := replace(d, 'while v_changed and v_pass < 30 loop', 'if v_prereq_first then
  update public.batch_allocations a set allocation_status = ''released'', released_at = now(), allocation_reason = ''Released: a prerequisite is not satisfied''
   where a.enrolment_id = p_enrolment and a.allocation_status = ''active''
    and exists (select 1 from public.intake_batch_units b where b.id = a.batch_id and b.start_date > v_today)
    and exists (select 1 from public.unit_prerequisite_links l where l.unit_id = a.unit_id
      and not public.student_unit_satisfied(e.student_id, e.course_id, l.prerequisite_unit_id)
      and not exists (select 1 from public.batch_allocations pa where pa.enrolment_id = p_enrolment and pa.unit_id = l.prerequisite_unit_id and pa.allocation_status in (''active'', ''suspended'')));
 end if;
 while v_changed and v_pass < 30 loop');
 execute d;
end $$;

create or replace function public.scheduling_on_outcome() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
 for r in select en.id from public.intake_enrolments en where en.student_id = new.student_id and en.course_id = new.course_id and en.status in ('tentative', 'active') loop
  if new.outcome_code in ('20', '30', '40', '41', '51', '52', '60', '61') then
   -- a batch that has not started and is no longer needed is released; one that has run is completed
   update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: the unit now has an outcome'
    where a.enrolment_id = r.id and a.unit_id = new.unit_id and a.allocation_status in ('active', 'suspended')
     and exists (select 1 from public.intake_batch_units b where b.id = a.batch_id and b.start_date > public.course_intake_today());
   update public.batch_allocations set allocation_status = 'completed' where enrolment_id = r.id and unit_id = new.unit_id and allocation_status in ('active', 'suspended');
  end if;
  perform public.scheduling_run_safe(r.id, 'unit outcome changed');
 end loop;
 return null;
end $$;
