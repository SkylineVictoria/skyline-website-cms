-- MY-CLASSES-FROM-BATCHES (owner, 2026-12-04: the student's weekly calendar showed no classes): my_class_schedule (My timetable, My record
-- weekly grid) found a student's classes only through the old unit list (rto_enrolment_units), which is empty under continuous enrolment, so
-- a student placed in unit batches saw nothing. A student now also sees every class of a unit batch they have an active place in
-- (batch_allocations, as the enrolment view and the registers use); the old rule is kept for intakes still on it. The trainer side and the
-- rest of the function are unchanged. Nothing is written; nothing reportable changes.
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.my_class_schedule(date,date)'::regprocedure);
 a := $a$exists (select 1 from public.intake_enrolments e where e.intake_id = ci.id and e.student_id = v_student and e.status = 'active' and public.enrolment_in_session(e.id, cs.batch_id, cs.unit_id) and (cs.unit_id is null or exists (select 1 from public.rto_enrolment_units(e.id) eu where eu.unit_id = cs.unit_id)))$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'my_class_schedule student anchor: %', n; end if;
 -- rule-policy: technical my-classes-from-batches 2026-12-04 owner (MY-CLASSES-FROM-BATCHES): a student's classes are those of the unit batches they are placed in; no configurable value.
 d := replace(d, a, $r$exists (select 1 from public.intake_enrolments e where e.student_id = v_student and e.status = 'active' and e.archived_at is null and (
          (cs.unit_batch_id is not null and exists (select 1 from public.batch_allocations ba where ba.enrolment_id = e.id and ba.batch_id = cs.unit_batch_id and ba.allocation_status = 'active'))
          or (e.intake_id = ci.id and public.enrolment_in_session(e.id, cs.batch_id, cs.unit_id) and (cs.unit_id is null or exists (select 1 from public.rto_enrolment_units(e.id) eu where eu.unit_id = cs.unit_id)))))$r$);
 execute d;
end $p$;
