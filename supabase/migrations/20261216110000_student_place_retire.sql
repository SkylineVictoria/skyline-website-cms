-- STUDENT-PLACE-RETIRE (owner 2026-12-16: "Retire the old placement functions"): every placement screen now uses student_start_options /
-- student_place / student_timeline (20261215320000, 20261216100000). The functions only the removed screens called (Move PreReq dialog,
-- PreReq start drawer, PreReq waiting / hold list, old timeline panel) are dropped; nothing else calls them (no function body, trigger,
-- policy, view, cron job, Edge Function or screen). The write helpers that placed students around student_place keep running inside
-- the database (their callers are SECURITY DEFINER) but can no longer be called by a signed-in user. The live student SLIT-2026-0286
-- is placed again through student_place on the same start and batch; the timeline must come out identical or nothing is saved.
-- SLIT-2026-0289 and ANMOL CHAND are left as they are: placing them again rolls their intake's first Regular batch forward (CPC C1 and
-- AUR C1, both without students), which books rooms on a batch with no student (owner 2026-12-16, to be fixed first). No other data
-- changes; on a database without this enrolment the step does nothing. Not AVETMISS.
-- rule-policy: technical student-place-retire 2026-12-16 owner (STUDENT-PLACE): one placement path; no configurable value.

-- dropped (14): the old screens' calls (prereq_run_ensure_from_core stays: the PreReq backup rule uses it)
drop function if exists public.prereq_move(uuid, date, text, boolean);
drop function if exists public.prereq_move_options(uuid);
drop function if exists public.prereq_run_start_set(text, text, date, date, text);
drop function if exists public.prereq_run_ensure_from(uuid, date);
drop function if exists public.prereq_run_hours(uuid[]);
drop function if exists public.prereq_run_short_weeks(text, text, date);
drop function if exists public.prereq_calendar_dates(text, text, date, text[]);
drop function if exists public.prereq_hold_release();
drop function if exists public.prereq_master_rows_json(text, text, date, integer);
drop function if exists public.prereq_master_rows(text, text, date, integer);
drop function if exists public.course_prereq_batch_set(text, boolean);
drop function if exists public.rto_placement_waiting();
drop function if exists public.rto_placement_overrides_list(uuid);
drop function if exists public.admin_student_timeline(uuid);

-- kept for the database's own use only (5): no signed-in user places a student except through student_place
revoke all on function public.intake_enrol_student(uuid, uuid, date, date, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.intake_enrol_student(text, uuid, uuid, date, date, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.prereq_run_ensure(uuid, date) from public, anon, authenticated;
revoke all on function public.prereq_run_relay(text) from public, anon, authenticated;
revoke all on function public.prereq_run_set_aside(uuid, integer) from public, anon, authenticated;

-- guard: nothing left in the database names a dropped function
do $g$
declare v text;
begin
  select string_agg(distinct p.proname, ', ') into v from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosrc ~ '\m(prereq_move|prereq_move_options|prereq_run_start_set|prereq_run_ensure_from|prereq_run_hours|prereq_run_short_weeks|prereq_calendar_dates|prereq_hold_release|prereq_master_rows_json|prereq_master_rows|course_prereq_batch_set|rto_placement_waiting|rto_placement_overrides_list|admin_student_timeline)\s*\(';
  if v is not null then raise exception 'STUDENT-PLACE-RETIRE: still called by %', v; end if;
end $g$;

-- the live student placed again through student_place (same start, same Regular batch); an identical timeline or nothing is saved
do $rp$
declare r record; b jsonb; a jsonb; bi jsonb; ai jsonb; s jsonb;
begin
  perform set_config('lms.prereq_release', 'on', true); -- the system places as the batch admin (as the PreReq release does)
  for r in select e.id, e.home_cohort_id from public.intake_enrolments e
            where e.id = '2fe20fc4-d478-4d5e-886b-f1a8ec7d57a9' and e.archived_at is null loop
    perform set_config('lms.timeline_system', 'on', true);
    b := public.student_timeline(r.id);
    select jsonb_agg(jsonb_build_array(x->>'kind', x->>'code', x->>'start', x->>'end', x->>'batch') order by x->>'start', x->>'code') into bi from jsonb_array_elements(b->'items') x;
    s := public.student_place(r.id, (b->>'first')::date, r.home_cohort_id, null, null, 'Placed again through student_place (STUDENT-PLACE-RETIRE)', '{"again": "true"}'::jsonb);
    perform set_config('lms.timeline_system', 'on', true);
    a := public.student_timeline(r.id);
    select jsonb_agg(jsonb_build_array(x->>'kind', x->>'code', x->>'start', x->>'end', x->>'batch') order by x->>'start', x->>'code') into ai from jsonb_array_elements(a->'items') x;
    if ai is distinct from bi then
      raise exception 'STUDENT-PLACE-RETIRE: the timeline of enrolment % changed (% items before, % after): nothing was saved.', r.id, jsonb_array_length(bi), jsonb_array_length(ai);
    end if;
  end loop;
  perform set_config('lms.timeline_system', '', true);
  perform set_config('lms.prereq_release', '', true);
end $rp$;
