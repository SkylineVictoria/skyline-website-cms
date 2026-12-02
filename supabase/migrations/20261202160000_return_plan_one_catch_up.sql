-- RETURN-PLAN-FIX (owner, 2026-12-02: Return for ANMOL CHAND failed at Check gaps with "more than one row returned by a subquery used as an
-- expression"). enrolment_return_plan's catchUpCohort read "the intake's catch-up batch" as if there were one; an intake now has several
-- (per student, CATCH-UP-ON-THE-FLY). It takes the intake's first live catch-up batch; the plan only uses its intake (groupId), where
-- catch_up_consolidate makes the student's own batch. No data is changed.
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.enrolment_return_plan(uuid,date)'::regprocedure);
 a := 'where h.id = e.home_cohort_id and h.group_id is not null),';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'enrolment_return_plan anchor: %', n; end if;
 d := replace(d, a, 'where h.id = e.home_cohort_id and h.group_id is not null order by k.created_at limit 1),');
 execute d;
end $p$;
