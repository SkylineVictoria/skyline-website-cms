-- FINANCE-STUDENT-SEARCH-ORDER (owner 2026-12-16): Finance › Payments › "Record a refund request" (and every finance student picker) failed
-- for every search: finance_student_search ordered a student's Qualifications by intake_enrolments.created_at, a column that table does
-- not have ("column e.created_at does not exist"). They are ordered by the enrolment date (then id) instead. No data change.
-- AVETMISS impact: none.
-- rule-policy: technical finance-student-search-order 2026-12-16 owner (FINANCE-STUDENT-SEARCH-ORDER): a list order; no configurable value.
do $patch$
declare d text; n int;
  a text := $a$ order by e.created_at)
        from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id$a$;
  b text := $b$ order by e.enrolled_on nulls last, e.id)
        from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id$b$;
begin
  d := replace(pg_get_functiondef('public.finance_student_search(text)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'FINANCE-STUDENT-SEARCH-ORDER: anchor found % times', n; end if;
  execute replace(d, a, b);
end $patch$;
