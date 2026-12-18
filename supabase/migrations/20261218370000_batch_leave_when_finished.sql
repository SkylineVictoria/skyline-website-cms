-- BATCH-LEAVE-WHEN-FINISHED (owner 2026-12-18): "Himani has finished all units in prereq batch so at time of finish he should be
-- out from this batch and if batch has no student batch should be inactive too right".
-- A student whose every unit in a batch (other than their home batch) is done leaves that batch at the moment the last one is done:
-- the membership is archived (left_on = today, Melbourne), and the batch is switched off when nobody is left (batch_off_when_empty:
-- not active, trainer and room released, future classes soft). Done = public.student_unit_satisfied (Competent after office use,
-- Credit transfer / RPL granted, prior unit with proof, superseded by a Competent unit). The home batch (enrolment's home_cohort_id)
-- is left as it is: it stays the student's batch until the course itself ends.
-- Checked when a unit result changes (lms_unit_students outcome), office use is done and an allocation stops being active, all at
-- the end of the transaction (deferred), so every change of the same save is seen. One-off: memberships already finished are closed.

create or replace function public.batch_leave_when_finished(p_enrolment uuid, p_batch uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_student uuid; v_course text; v_home uuid; v_n integer;
begin
 -- rule-policy: technical batch-leave-when-finished 2026-12-18 owner (BATCH-LEAVE-WHEN-FINISHED): a student whose every unit in a batch is done leaves it; no configurable value.
 if p_enrolment is null or p_batch is null then return false; end if;
 select e.student_id, ci.course_id, e.home_cohort_id into v_student, v_course, v_home
   from public.intake_enrolments e join public.course_intakes ci on ci.id = e.intake_id where e.id = p_enrolment;
 if v_student is null or v_home is not distinct from p_batch then return false; end if;
 if not exists (select 1 from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_batch and s.archived_at is null) then
  return false;
 end if;
 if exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
             where a.enrolment_id = p_enrolment and u.batch_id = p_batch and a.allocation_status in ('active', 'suspended')) then
  return false;
 end if;
 select count(distinct a.unit_id) into v_n from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
  where a.enrolment_id = p_enrolment and u.batch_id = p_batch;
 if v_n = 0 then return false; end if;
 if exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
             where a.enrolment_id = p_enrolment and u.batch_id = p_batch
               and not public.student_unit_satisfied(v_student, v_course, a.unit_id)) then
  return false;
 end if;
 update public.batch_students s
    set archived_at = now(), archive_reason = 'Finished: every unit in this batch is done',
        left_on = greatest(coalesce(s.joined_on, public.course_intake_today()), public.course_intake_today())
  where s.enrolment_id = p_enrolment and s.batch_id = p_batch and s.archived_at is null;
 insert into public.lms_audit_log(action, entity, entity_id, after)
 values ('batch_left_finished', 'cohort', p_batch::text, jsonb_build_object('enrolment', p_enrolment, 'units', v_n, 'why', 'every unit in this batch is done'));
 perform public.batch_off_when_empty(p_batch);
 return true;
end $function$;

create or replace function public.batch_leave_finished_for_student(p_student uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare r record; v_n integer := 0;
begin
 if p_student is null then return 0; end if;
 for r in select distinct s.enrolment_id, s.batch_id from public.batch_students s join public.intake_enrolments e on e.id = s.enrolment_id
           where e.student_id = p_student and s.archived_at is null loop
  if public.batch_leave_when_finished(r.enrolment_id, r.batch_id) then v_n := v_n + 1; end if;
 end loop;
 return v_n;
end $function$;

create or replace function public.batch_leave_on_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
 -- rule-policy: technical batch-leave-when-finished 2026-12-18 owner (BATCH-LEAVE-WHEN-FINISHED): a student whose every unit in a batch is done leaves it; no configurable value.
 if tg_table_name = 'batch_allocations' then
  if new.allocation_status not in ('active', 'suspended') then
   perform public.batch_leave_when_finished(new.enrolment_id, (select u.batch_id from public.intake_batch_units u where u.id = new.batch_id));
  end if;
 elsif tg_table_name = 'lms_unit_students' then
  perform public.batch_leave_finished_for_student(new.student_id);
 elsif tg_table_name = 'asm_office_use' then
  if new.status = 'done' then perform public.batch_leave_finished_for_student(new.student_id); end if;
 end if;
 return null;
end $function$;

drop trigger if exists zzz_batch_leave_when_finished on public.batch_allocations;
create constraint trigger zzz_batch_leave_when_finished after update of allocation_status on public.batch_allocations
 deferrable initially deferred for each row execute function public.batch_leave_on_change();
drop trigger if exists zzz_batch_leave_when_finished on public.lms_unit_students;
create constraint trigger zzz_batch_leave_when_finished after insert or update of outcome_code on public.lms_unit_students
 deferrable initially deferred for each row execute function public.batch_leave_on_change();
drop trigger if exists zzz_batch_leave_when_finished on public.asm_office_use;
create constraint trigger zzz_batch_leave_when_finished after insert or update of status on public.asm_office_use
 deferrable initially deferred for each row execute function public.batch_leave_on_change();

revoke all on function public.batch_leave_when_finished(uuid, uuid) from public, anon, authenticated;
revoke all on function public.batch_leave_finished_for_student(uuid) from public, anon, authenticated;
revoke all on function public.batch_leave_on_change() from public, anon, authenticated;

-- One-off: memberships whose every unit is already done are closed now (their batch switched off when nobody is left).
do $repair$
declare r record;
begin
 for r in select distinct s.enrolment_id, s.batch_id from public.batch_students s where s.archived_at is null loop
  perform public.batch_leave_when_finished(r.enrolment_id, r.batch_id);
 end loop;
end $repair$;
