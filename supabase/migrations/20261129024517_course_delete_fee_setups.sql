-- COURSE-DELETE-FEES (owner 2026-11-29: "allow me to delete courses now so I can test end to end"). Delete course (rto_course_delete_all)
-- failed for every imported course: "duplicate key value violates unique constraint course_fee_setups_course_id_intake_id_key". The course's
-- fee setups (one for the course, one per class, from aXcelerate's costs) are unique on (course, intake) with nulls not distinct; while the
-- purge removed the classes it cleared each class's fee setup to (course, no class), which collided with the course's own. The course's fee
-- setups now go first (nothing references them); everything else is unchanged.
begin;

do $$
declare d text := pg_get_functiondef('public.rto_course_delete_all(text)'::regprocedure); a text := '  set local session_replication_role = replica;';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'rto_course_delete_all: anchor not found once'; end if;
  d := replace(d, a, '  delete from public.course_fee_setups where course_id = c.id; -- COURSE-DELETE-FEES
' || a);
  execute d;
end $$;

commit;
