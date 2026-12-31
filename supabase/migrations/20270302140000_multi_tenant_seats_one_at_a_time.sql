-- MULTI-TENANT: a class group never takes more students than its seats, also when many join at the same moment. The guard counted the seats without
-- holding the group, so 20 people saving together all saw a free seat (21 students in a group of 6). It now holds the group's row while it counts,
-- as the guard of the unit classes already does; the others wait a moment and are then counted. Same rule, same message.
-- rules-register: none the existing seat rule also holds when people save at the same moment
do $m$
declare src text; a text := 'select count(distinct bs.enrolment_id) into v_live from public.batch_students bs'; n integer;
begin
  src := pg_get_functiondef('public.batch_students_guard'::regproc); n := (length(src) - length(replace(src, a, ''))) / length(a);
  if n <> 1 then raise exception 'MULTI-TENANT: the seat count was found % times in batch_students_guard', n; end if;
  execute replace(src, a, 'perform 1 from public.intake_batches b where b.id = new.batch_id for no key update;' || chr(10) || '    ' || a);
end $m$;
select tenancy.hand_over();
