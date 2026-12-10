-- PHASE 3b-0: outcome 70 (not yet competent, attempts left) counts as a missed unit for catch-up (owner decision, 2026-11-29).
do $$
declare d text;
begin
 d := pg_get_functiondef('public.scheduling_run_internal(uuid, text)'::regprocedure);
 if position('s.outcome_code in (''30'', ''40'', ''41'')' in d) = 0 then raise exception 'anchor not found'; end if;
 d := replace(d, 's.outcome_code in (''30'', ''40'', ''41'')', 's.outcome_code in (''30'', ''40'', ''41'', ''70'')');
 execute d;
end $$;
