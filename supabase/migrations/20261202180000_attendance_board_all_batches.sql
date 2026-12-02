-- ATTENDANCE-ALL-BATCHES (owner, 2026-12-02: "show the batches connected to it, and the students inside"). attendance_board lists every unit
-- batch of the intake side in its window (8 weeks back / ahead, or with classes to mark), those with no students too, marked 'empty' (they
-- used to be left out, BATCH-ACTIVE-BY-STUDENTS); the queue counts are unchanged (classes to mark count only unit batches with students).
-- No data is changed.
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.attendance_board(text,text)'::regprocedure);
 a := 'shown as (select * from stats s where s.students > 0 and (s.to_mark > 0 or (s.end_date >= v_today - 56 and s.start_date <= v_today + 56))),';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'attendance_board anchor 1: %', n; end if;
 d := replace(d, a, 'shown as (select * from stats s where s.to_mark > 0 or (s.end_date >= v_today - 56 and s.start_date <= v_today + 56)),');
 a := $a$'state', case when s.to_mark > 0 then 'to_mark'$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'attendance_board anchor 2: %', n; end if;
 d := replace(d, a, $b$'state', case when s.students = 0 then 'empty' when s.to_mark > 0 then 'to_mark'$b$);
 execute d;
end $p$;
