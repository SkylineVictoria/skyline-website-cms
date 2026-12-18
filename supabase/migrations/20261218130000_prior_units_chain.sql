-- PRIOR-UNITS-CHAIN (owner 2026-12-18: "Fix the PreReq chain edge case too"): a student whose every Regular unit is finished
-- (Credit transfer / RPL / Competent, or withdrawn) keeps their PreReq places without a Regular unit after the PreReq: there is no
-- Regular unit left to place. Recording the last Regular units as prior units after placement was refused by the chain guard
-- ("has the PreReq units but no Regular unit after the PreReq ends"). Only prereq_chain_problem changes, in that one check.
-- Not AVETMISS (no reportable column or value is written).
-- rule-policy: technical prior-units-chain 2026-12-18 owner (PRIOR-UNITS): no Regular place is needed after the PreReq when no Regular unit is left to do; no configurable value.

do $m$
declare d text; a text; n integer;
begin
 if md5((select prosrc from pg_proc where oid = 'public.prereq_chain_problem(uuid)'::regprocedure)) not like '647ee3f9%' then
  raise exception 'prereq_chain_problem changed since this migration was written: re-read it first.';
 end if;
 d := pg_get_functiondef('public.prereq_chain_problem(uuid)'::regprocedure);
 a := '  if v_reg_first is null then';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'prereq_chain_problem anchor: %', n; end if;
 d := replace(d, a, '  -- PRIOR-UNITS-CHAIN (owner 2026-12-18): no Regular place is needed when every Regular unit is finished or withdrawn.
  if v_reg_first is null and exists (select 1 from public.cms_course_units cu
       where cu.course_id = e.course_id and cu.archived_at is null and coalesce(cu.is_active, true)
         and not exists (select 1 from public.course_prereq_units(e.course_id) pu where pu.unit_id = cu.id)
         and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
         and not exists (select 1 from public.lms_unit_students w where w.student_id = e.student_id and w.course_id = e.course_id and w.unit_id = cu.id
                           and w.outcome_code in (''40'', ''41'', ''42''))) then');
 execute d;
end $m$;
