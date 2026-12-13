-- PREREQ-MONDAY-FIRST (owner 2026-12-13: "Monday is priority not date"; "U can push back but must finish before"): a PreReq run starts on a
-- Monday and finishes before its Regular unit start. The master calendar's run (prereq_run_sessions laid backwards from the unit start,
-- PREREQ-RIGHT-BEFORE) started on the exact first day needed (e.g. Fri 18 Dec 2026), while a run laid from that day (placement, a new PreReq
-- batch) starts on the Monday on or after it (Mon 21 Dec, the break), so the two disagreed and the run ran into the unit start (Mon 15 Feb).
-- Now the master run starts on the Monday of the week of its first needed day (Mon 14 Dec 2026, ending Mon 8 Feb 2027), so both ways give
-- the same Monday run, ending before the unit start (it may end earlier than the last teaching day). A start an Admin set for a unit start
-- (prereq_run_starts, PREREQ-START-EDIT) is kept as set.
-- rule-policy: technical prereq-monday-first 2026-12-13 owner (PREREQ-MONDAY-FIRST): a PreReq run starts on a Monday; no configurable value.
do $do$
declare d text;
begin
 d := pg_get_functiondef('public.prereq_run_sessions(text, text, date, date)'::regprocedure);
 if position('   v_mon := v_first;' in d) = 0 or position('v_mon := public.week_monday_on_or_after(p_from);' in d) = 0 then
  raise exception 'PREREQ-MONDAY-FIRST: prereq_run_sessions is not the expected version';
 end if;
 d := replace(d, '   v_mon := v_first;',
   '   v_mon := v_first - (extract(isodow from v_first)::integer - 1); -- PREREQ-MONDAY-FIRST: the Monday of the first needed day''s week');
 execute d;
end
$do$;
