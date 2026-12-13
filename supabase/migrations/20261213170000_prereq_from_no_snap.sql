-- PREREQ-FROM-NO-SNAP (owner 2026-12-13: "Only weeks need to be taken from master so it can't go beyond regular unit start date, nothing
-- else"): a PreReq run laid forwards from a chosen day (prereq_run_sessions with p_from: placement_plan_core / prereq_run_ensure_from_core
-- via prereq_run_plan_from) started on the Monday on or after that day. The master calendar's run (laid backwards from the unit start,
-- PREREQ-RIGHT-BEFORE) has no Monday snap, so the same run started from its own first day moved: Fri 18 Dec 2026 became Mon 21 Dec (the
-- break), first class 25 Jan, end Mon 15 Feb (the unit start) instead of Fri 12 Feb. Now a run starts on the day given, like the master run,
-- so picking the master calendar's run gives exactly its weeks.
-- rule-policy: technical prereq-from-no-snap 2026-12-13 owner (PREREQ-FROM-NO-SNAP): a PreReq run laid from a day starts on that day; no configurable value.
do $do$
declare d text;
begin
 d := pg_get_functiondef('public.prereq_run_sessions(text, text, date, date)'::regprocedure);
 if position('v_mon := public.week_monday_on_or_after(p_from);' in d) = 0 then
  raise exception 'PREREQ-FROM-NO-SNAP: prereq_run_sessions is not the expected version';
 end if;
 d := replace(d, 'v_mon := public.week_monday_on_or_after(p_from);',
   'v_mon := p_from; -- PREREQ-FROM-NO-SNAP: the run starts on the day given (no Monday snap), like the master calendar''s run');
 execute d;
end
$do$;
