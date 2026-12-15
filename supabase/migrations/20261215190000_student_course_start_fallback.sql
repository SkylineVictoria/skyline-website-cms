-- STUDENT-COURSE-START follow-up (owner 2026-12-15): the offer letter takes the shared start only when the letter has a start of its own
-- (an intake or a master calendar start) or the student is enrolled. A chosen start that is not a master start (the fallback) still
-- leaves the dates to be filled, as before (continuous_enrolment "offer-master-start" fallback check).
-- rule-policy: technical student-course-start 2026-12-15 owner (STUDENT-COURSE-START): one start source; no configurable value.
begin;

do $patch$
declare v_def text; v_n int;
 v_old text := ' if p_ac.application_id is not null then v_start := coalesce(public.student_course_start(p_ac.application_id, coalesce(c.id, p_ac.course_id)), v_start); end if;';
 v_new text := ' if p_ac.application_id is not null and v_start is not null then v_start := coalesce(public.student_course_start(p_ac.application_id, coalesce(c.id, p_ac.course_id)), v_start);'
   || ' elsif p_ac.application_id is not null then v_start := (select e.course_start_date from public.intake_enrolments e where e.application_id = p_ac.application_id'
   || ' and e.course_id = coalesce(c.id, p_ac.course_id) and e.status not in (''withdrawn'', ''cancelled'') order by e.course_start_date limit 1); end if;';
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p where p.proname = 'application_letter_course' and p.pronamespace = 'public'::regnamespace;
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_n <> 1 then raise exception 'application_letter_course changed since this migration was written (anchor x%): re-read it first.', v_n; end if;
  execute replace(v_def, v_old, v_new);
end $patch$;

commit;
