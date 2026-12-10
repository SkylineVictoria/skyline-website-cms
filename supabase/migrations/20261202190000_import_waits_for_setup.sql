-- IMPORT-WAITS-FOR-SETUP (owner, 2026-12-02: "intakes, batches and a student showed for a course whose setup is not finished; don't allow this";
-- chose "No batch until the setup is done"). aXcelerate's class import made its own intake, batch and classes for CPC30620 while its setup was
-- not finished (CPC30620 NOV 2025 TO DEC 2026_VoE); those classes then blocked the setup's own week. axcelerate_import_class now skips a class
-- whose course setup is not finished (outcome skipped, reason given): no intake, batch or classes are made; the students stay "waiting for
-- course setup" and are placed once it is finished. The existing batch is kept (owner). No data is changed.
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.axcelerate_import_class(uuid,uuid,uuid,jsonb,text,jsonb,uuid,uuid)'::regprocedure);
 a := E'  if public.axcelerate_is_skipped(p_connection, ''class'', v_ax) then return public.axcelerate_outcome(''skipped'', null); end if;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'axcelerate_import_class anchor: %', n; end if;
 d := replace(d, a, a || $r$
  -- IMPORT-WAITS-FOR-SETUP: nothing is made for a course whose setup is not finished
  if not coalesce(public.course_setup_complete(p_course), false) then
   return public.axcelerate_outcome('skipped', null, jsonb_build_object('reason', 'The course setup is not finished: its students wait for the setup, then join its intake.'));
  end if;$r$);
 execute d;
end $p$;
