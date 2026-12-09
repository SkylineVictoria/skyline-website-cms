-- PREREQ-RUNS-FAST (owner 2026-12-09: "Add to batch is taking way too long"): prereq_plan_runs worked out the PreReq run of all 120
-- targets (prereq_run_plan, ~57 ms each) before keeping the first p_limit, so intake_enrol_options took ~27 s on hosted and the
-- dialog timed out. Same rows, same order: the targets are read in date order and the loop stops once p_limit runs are found.
-- rule-policy: technical prereq-runs-fast 2026-12-09 owner (PREREQ-RUNS-FAST): speed only, results unchanged; no configurable value.
create or replace function public.prereq_plan_runs(p_course text, p_calendar text, p_regular uuid, p_limit integer default 24)
returns table(target date, d date, e date, units text)
language plpgsql stable security definer set search_path to 'public' as $function$
declare
 v_today date := (now() at time zone public.institution_tz())::date;
 v_max int := greatest(1, least(coalesce(p_limit, 24), 120));
 v_n int := 0;
 t record;
begin
 for t in select x.target from public.prereq_targets(p_regular, p_course, p_calendar, v_today, 120) x order by x.target loop
  select min(r.start_date), max(r.end_date), string_agg(r.code, ', ' order by r.start_date)
    into d, e, units from public.prereq_run_plan(p_course, p_calendar, t.target) r;
  if d >= v_today then
   target := t.target;
   return next;
   v_n := v_n + 1;
   exit when v_n >= v_max;
  end if;
 end loop;
end $function$;
