-- REGULAR-GUARD-UNIT-BATCH-FIX (2026-12-03, e2e finding on CLASS-RESCHEDULE-FROM-HERE 20261203160000): regular_master_guard runs on
-- both class_sessions and intake_batch_units, but its reschedule check read new.unit_batch_id, a column only class_sessions has, so
-- every signed-in insert or update of a unit batch failed with 'record "new" has no field "unit_batch_id"' (batch_create,
-- batch_allocate, unit date edits). The check now reads that field through to_jsonb, which is null for a unit batch row; nothing
-- else about the guard changes (the check still only applies to class_sessions updates flagged by lms.class_reschedule).
begin;

do $patch$
declare d text; a text; n integer;
begin
  d := pg_get_functiondef('public.regular_master_guard()'::regprocedure);
  a := 'new.unit_batch_id is not distinct from old.unit_batch_id';
  n := (char_length(d) - char_length(replace(d, a, ''))) / char_length(a);
  if n <> 1 then raise exception 'regular_master_guard anchor found % times', n; end if;
  execute replace(d, a, '(to_jsonb(new)->>''unit_batch_id'') is not distinct from (to_jsonb(old)->>''unit_batch_id'')');
end $patch$;

commit;
