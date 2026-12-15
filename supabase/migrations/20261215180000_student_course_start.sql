-- STUDENT-COURSE-START (owner 2026-12-15: "The offer letter, the CoE start and the orientation limit must all use the same start as the
-- enrolment: the student's first class, PreReq included. Use one shared source so the letter, CoE, Qualification and plan can never
-- differ again."): public.student_course_start(application, course) is that source:
--   1. the application's enrolment in the course (not withdrawn / cancelled): its course start (ENROLMENT-COURSE-START keeps it on the
--      first class of the active allocations, PreReq included);
--   2. before an enrolment: the application's planned start: the PreReq join date, else the start of the PreReq run planned for the
--      chosen start when the course has PreReq units, else the chosen start (join date).
-- The offer letter's course.start_date (and so offer.first_start_date, the orientation limit, the Enrol default and the CoE date staff
-- read) uses it; the enrolment's fallback before any class uses the same planned start; the payment plans' course dates follow the
-- enrolment. The letter's end date stays the course length from the chosen (regular) start.
-- rule-policy: technical student-course-start 2026-12-15 owner (STUDENT-COURSE-START): one start source; no configurable value.
begin;

-- The CoE / VoE side an application chose: its intake's students, else its preferred master start.
create or replace function public.application_course_side(p_application uuid, p_course text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select lower(i.study_load) from public.enrollment_application_courses x join public.course_intakes i on i.id = x.intake_id
      where x.application_id = p_application and (p_course is null or x.course_id = p_course) and lower(i.study_load) in ('coe', 'voe') order by x.created_at limit 1),
    (select case when a.data->'values'->>'preferred_intake' ~ '^CoE intake ' then 'coe' when a.data->'values'->>'preferred_intake' ~ '^VoE intake ' then 'voe' end
       from public.enrollment_applications a where a.id = p_application));
$$;

-- The application's planned start (no enrolment needed): PreReq join date, else the PreReq run of the chosen start, else the chosen start.
-- p_regular: the chosen (regular) start only. Only for the course the dates were chosen for (the application's first course).
create or replace function public.enrolment_application_start(p_application uuid, p_course text, p_regular boolean default false)
returns date language plpgsql stable security definer set search_path = public as $$
declare a public.enrollment_applications; v_first text; j date; p date; v_side text; v_run date;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null then return null; end if;
  select x.course_id into v_first from public.enrollment_application_courses x where x.application_id = a.id order by x.created_at, x.id limit 1;
  if p_course is not null and v_first is not null and v_first is distinct from p_course then return null; end if;
  j := case when a.data->'values'->>'intake_join_date' ~ '^\d{4}-\d{2}-\d{2}$' then (a.data->'values'->>'intake_join_date')::date end;
  if p_regular then return j; end if;
  p := case when a.data->'values'->>'prereq_join_date' ~ '^\d{4}-\d{2}-\d{2}$' then (a.data->'values'->>'prereq_join_date')::date end;
  if p is not null then return least(p, coalesce(j, p)); end if;
  if j is null then return null; end if;
  v_side := public.application_course_side(a.id, coalesce(p_course, v_first));
  if coalesce(p_course, v_first) is not null and v_side is not null and exists (select 1 from public.course_prereq_units(coalesce(p_course, v_first))) then
    select min(r.start_date) into v_run from public.prereq_run_plan(coalesce(p_course, v_first), v_side, j) r;
  end if;
  return least(coalesce(v_run, j), j);
end $$;

-- The shared start: the enrolment's course start, else the application's planned start.
create or replace function public.student_course_start(p_application uuid, p_course text)
returns date language sql stable security definer set search_path = public as $$
  select coalesce(
    (select e.course_start_date from public.intake_enrolments e
      where e.application_id = p_application and (p_course is null or e.course_id = p_course)
        and e.status not in ('withdrawn', 'cancelled') and e.course_start_date is not null
      order by e.course_start_date limit 1),
    public.enrolment_application_start(p_application, p_course));
$$;

revoke all on function public.application_course_side(uuid, text) from public, anon, authenticated;
revoke all on function public.enrolment_application_start(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.student_course_start(uuid, text) from public, anon, authenticated;

-- The offer letter's start (course.start_date, offer.first_start_date and the orientation limit) from the shared source.
do $patch$
declare v_def text; v_anchor text := ' fee_src := case when fi.id is not null then ''for intake '''; v_n int;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p where p.proname = 'application_letter_course' and p.pronamespace = 'public'::regnamespace;
  v_n := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  if v_n <> 1 then raise exception 'application_letter_course changed since this migration was written (anchor x%): re-read it first.', v_n; end if;
  if v_def like '%STUDENT-COURSE-START%' then raise exception 'application_letter_course already patched.'; end if;
  v_def := replace(v_def, v_anchor,
    ' -- STUDENT-COURSE-START (owner 2026-12-15): the start is the shared one (the enrolment''s first class, else the planned start, PreReq included).' || chr(10) ||
    ' if p_ac.application_id is not null then v_start := coalesce(public.student_course_start(p_ac.application_id, coalesce(c.id, p_ac.course_id)), v_start); end if;' || chr(10) || v_anchor);
  execute v_def;
end $patch$;

-- The payment plans' course dates follow the enrolment (paid instalments are never moved).
update public.student_payment_plans p set course_start = e.course_start_date, course_end = coalesce(e.course_end_date, p.course_end)
  from public.intake_enrolments e
 where e.id = p.intake_enrolment_id and p.status in ('draft', 'active', 'on_hold') and e.course_start_date is not null
   and (p.course_start is distinct from e.course_start_date or p.course_end is distinct from coalesce(e.course_end_date, p.course_end));

-- Enrolments not started and without a class yet: the planned start now includes the PreReq run.
do $$ declare r record; begin
  for r in select id from public.intake_enrolments where actual_start_date is null loop
    perform public.enrolment_sync_course_start(r.id);
  end loop;
end $$;

commit;
