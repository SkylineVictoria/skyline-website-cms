-- RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): the course wizard's weekly timetables and PreReq calendars take days and times
-- only; a class row no longer needs a room or a trainer (they are given when students join the batch). The checks
-- "Each class needs a room and a trainer." are taken out of prereq_calendar, batch_week_save and parallel_week_check, and the
-- setup / go-live messages no longer ask for rooms and trainers. Each function is rewritten from its live definition.
do $$
declare f text; d text; n text;
begin
 foreach f in array array['public.prereq_calendar(text,jsonb)', 'public.batch_week_save(uuid,jsonb)', 'public.parallel_week_check(uuid,jsonb)'] loop
  d := pg_get_functiondef(f::regprocedure);
  n := regexp_replace(d, 'if\s+nullif\(w->>''roomId'',\s*''''\)\s+is\s+null\s+or\s+nullif\(w->>''trainerId'',\s*''''\)\s+is\s+null\s+then\s+raise\s+exception\s+''Each class needs a room and a trainer\.''\s+using\s+errcode\s*=\s*''22023'';\s+end\s+if;',
    '-- RESOURCES-FOLLOW-STUDENTS: room and trainer are optional here (given when students join).', 'g');
  if n = d or strpos(n, 'Each class needs a room and a trainer.') > 0 then raise exception 'RESOURCES-FOLLOW-STUDENTS: the room/trainer check was not found in %', f; end if;
  execute n;
 end loop;
 foreach f in array array['public.course_setup_gaps(text)', 'public.course_go_live(text)'] loop
  d := pg_get_functiondef(f::regprocedure);
  n := replace(d, '(its days, times, rooms and trainers)', '(its days and times)');
  if n = d then raise exception 'RESOURCES-FOLLOW-STUDENTS: the setup message was not found in %', f; end if;
  execute n;
 end loop;
end $$;
