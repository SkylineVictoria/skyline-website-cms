-- PREREQ-ALL-RUNS (owner 2026-12-14: "We do have start date for all prereqs because it's attach to unit so why it's not showing";
-- replaces PREREQ-TWO-MONTHS of 2026-12-01): the enrolment form offers every planned PreReq run (prereq_plan_runs, up to 24 per side),
-- not only those of the next 2 months.
create or replace function public.course_prereq_options(p_course text)
returns jsonb language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
  -- rule-policy: technical prereq-all-runs 2026-12-14 owner (PREREQ-ALL-RUNS): every planned PreReq run; no configurable value.
  with runs as (
    select lower(g.calendar) study_load, p.d, p.e, p.units
      from public.cohort_groups g
      join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) p
     where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null
       and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null)),
  distinct_runs as (select distinct on (study_load, d) * from runs order by study_load, d)
  select coalesce(jsonb_agg(jsonb_build_object('studyLoad', r.study_load, 'date', r.d, 'end', r.e, 'units', r.units) order by r.study_load, r.d), '[]'::jsonb)
    from distinct_runs r;
$function$;
