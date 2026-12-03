-- INTAKE-GROUP-NEEDS-MEMBER (owner 2026-12-03, hosted e2e 4.3 finding): the course wizard's dated intakes that only hold the weekly
-- class times (named by lms.intake_name_format, e.g. CPC30620_07-Dec-2026_Intake_Batch_COE) were given real, empty Microsoft 365 groups,
-- because only an ongoing intake waited for its first member (CONTINUOUS-ENROLMENT 6.3, 20261129420000). Now every intake's group is
-- created in Microsoft 365 only once it has an active member; nothing else about groups changes (members, closing, nicknames).
--  * intake_group_m365_work, intake_groups_dispatch: the "ongoing only" exception is removed from the "has an active member" condition.
-- Groups already made in Microsoft 365 are not touched here (the owner deletes the empty ones in the Microsoft 365 admin centre).
begin;

do $patch$
declare f text; d text; a text; n integer;
begin
  -- rule-policy: technical intake-group-needs-member INTAKE-GROUP-NEEDS-MEMBER (owner 2026-12-03): an intake group is made in Microsoft 365 once it has an active member; fixed, no configurable value.
  a := '(not exists (select 1 from public.course_intakes oi where oi.id = g.intake_id and oi.ongoing)';
  foreach f in array array['public.intake_group_m365_work(uuid)', 'public.intake_groups_dispatch()'] loop
    d := pg_get_functiondef(f::regprocedure);
    n := (char_length(d) - char_length(replace(d, a, ''))) / char_length(a);
    if n <> 1 then raise exception 'anchor found % times in %', n, f; end if;
    execute replace(d, a, '(false -- INTAKE-GROUP-NEEDS-MEMBER: every intake group waits for its first active member');
  end loop;
end $patch$;

commit;
