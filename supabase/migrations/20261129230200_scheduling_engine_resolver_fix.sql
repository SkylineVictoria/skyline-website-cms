-- PHASE 2c-3: the engine records who resolved an exception (the table requires it); the system actor is the nil uuid when no user is signed in.
do $$
declare d text;
begin
 d := pg_get_functiondef('public.scheduling_run_internal(uuid, text)'::regprocedure);
 if position('resolved_at = now(), resolution_note' in d) = 0 then raise exception 'anchor not found'; end if;
 d := replace(d, 'resolved_at = now(), resolution_note', 'resolved_at = now(), resolved_by = coalesce(auth.uid(), ''00000000-0000-0000-0000-000000000000''::uuid), resolution_note');
 execute d;
end $$;
