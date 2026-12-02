-- CATCH-UP-NAMES (owner, 2026-12-02: "for catch-up batches give the name like Student Name_Catchup_Unit").
-- A catch-up batch made for a student (catch_up_place: one unit; catch_up_consolidate: several units, joined with +) is named
-- "<student>_Catchup_<unit code(s)>". Existing batches keep their names; no data is changed.
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.catch_up_place'::regproc);
 a := $a$left('Catch-up · ' || v_code || ' · ' || coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student'), 120)$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_place anchor: %', n; end if;
 d := replace(d, a, $b$left(coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || '_Catchup_' || v_code, 120)$b$);
 execute d;

 d := pg_get_functiondef('public.catch_up_consolidate'::regproc);
 a := $a$ v_name := left('Catch-up · ' || coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || ' · '
   || cardinality(p_units) || ' unit' || case when cardinality(p_units) = 1 then '' else 's' end, 120);$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_consolidate anchor: %', n; end if;
 d := replace(d, a, $b$ v_name := left(coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || '_Catchup_'
   || coalesce((select string_agg(cu.code, '+' order by array_position(p_units, cu.id)) from public.cms_course_units cu where cu.id = any (p_units)), 'units'), 120);$b$);
 execute d;
end $p$;
