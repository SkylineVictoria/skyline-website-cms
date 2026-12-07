-- RETURN-REJOIN-NEXT-RUN (owner, 2026-12-07: "I needed to put Himani in a catch-up batch; even with the deferred time assigned the catch-up
-- batch didn't get created"). enrolment_return_complete's rejoin step walked every run of every unit of the home batch on or after the rejoin
-- start and moved the student into each in turn; with a batch that keeps running (cycles 1-4) every unit ended in its LAST cycle (Himani:
-- every unit in cycle 4, 2028), and the missed unit kept for catch-up (action "none") was moved too, so it no longer counted as missed and
-- catch_up_days_create refused it ("… was not missed during the deferral").
-- Now the rejoin step places each unit once, in its earliest run on or after the rejoin start, skips a unit already placed in a run on or
-- after that start, and leaves alone the units the Return wizard lists in p_plan (the missed units, kept for their catch-up).
-- Only the rejoin loop changes (patched in place, anchor checked); the rest of the function is as hosted runs it.
begin;

do $patch$
declare d text; a text; n integer;
begin
  d := pg_get_functiondef('public.enrolment_return_complete(uuid,date,jsonb,uuid,text)'::regprocedure);
  a := $a$for ub in select b.id from public.intake_batch_units b where b.batch_id = e.home_cohort_id and b.status in ('planned', 'open') and b.start_date >= rj.start_date
    and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id) order by b.start_date loop$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'enrolment_return_complete: rejoin anchor found % times', n; end if;
  -- rule-policy: technical return-rejoin-next-run 2026-12-07 owner (RETURN-REJOIN-NEXT-RUN): each unit rejoins once, at its earliest run on or after the rejoin start; the missed units kept for catch-up are not moved; no configurable value.
  d := replace(d, a, $b$for ub in select x.id from (
     select distinct on (b.unit_id) b.id, b.start_date from public.intake_batch_units b
      where b.batch_id = e.home_cohort_id and b.status in ('planned', 'open') and b.start_date >= rj.start_date
        and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
        and b.unit_id not in (select y->>'unitId' from jsonb_array_elements(coalesce(p_plan, '[]'::jsonb)) y where y->>'unitId' is not null)
        and not exists (select 1 from public.batch_allocations a2 join public.intake_batch_units o on o.id = a2.batch_id
                         where a2.enrolment_id = p_enrolment and o.unit_id = b.unit_id and o.id <> b.id
                           and a2.allocation_status in ('active', 'suspended') and o.start_date >= rj.start_date)
      order by b.unit_id, b.start_date) x
    order by x.start_date loop$b$);
  execute d;
end $patch$;

commit;
