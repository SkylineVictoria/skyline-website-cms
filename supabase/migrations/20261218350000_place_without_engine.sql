-- PLACE-WITHOUT-ENGINE (owner 2026-12-18: "Why class is assigned it's only in master calender batch just need to sync with it simple", then
-- "Sure go"): Create batch and place for a student starting with PreReq failed with "This batch already has a class on 25 Jan 2027 from
-- 09:00 to 13:00" (Himani, AUR30620). Cause: while Place student laid the PreReq run (the master calendar's PreReq weeks), the scheduling
-- engine woke on each new run unit (scheduling_on_batch, for the student's open "no batch" items left from the activation) and placed the
-- student itself, with the run's classes; the placement then added the same classes again. Now:
--  * while Place student runs, the scheduling engine does not run (scheduling_run_safe returns at once): the placement places the student;
--  * a placed student's open scheduling items are closed (resolved, "Placed by an Admin (Place student)"), so the engine does not place them
--    again later when another batch unit is added.
-- Classes still come only from the master calendar's dates and the picked week, trainer and room; nothing else changes.
-- rule-policy: technical place-without-engine 2026-12-18 owner (PLACE-WITHOUT-ENGINE): Place student places the student; the engine stays out; no configurable value.

do $m$
declare d text; a text; n integer;
begin
 -- rule-policy: technical place-without-engine 2026-12-18 owner (PLACE-WITHOUT-ENGINE): kept as written (guard or unchanged body); no configurable value.
 if md5((select prosrc from pg_proc where oid = 'public.scheduling_run_safe(uuid,text)'::regprocedure)) <> '17c3ad594220afae5bbcf98d854f64d9' then
  raise exception 'scheduling_run_safe changed since this migration was written: re-read it first.';
 end if;
 -- rule-policy: technical place-without-engine 2026-12-18 owner (PLACE-WITHOUT-ENGINE): kept as written (guard or unchanged body); no configurable value.
 if md5(replace((select prosrc from pg_proc where oid = 'public.student_place(uuid,date,uuid,uuid,uuid,text,jsonb)'::regprocedure), E'\r', '')) <> '8b06b540766af2d99b745863b328625d' then -- line endings ignored (live has CRLF)
  raise exception 'student_place changed since this migration was written: re-read it first.';
 end if;

 d := pg_get_functiondef('public.scheduling_run_safe(uuid,text)'::regprocedure);
 a := $a$begin
 begin
  perform public.scheduling_run_internal$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'scheduling_run_safe anchor: %', n; end if;
 d := replace(d, a, $b$begin
 -- PLACE-WITHOUT-ENGINE (owner 2026-12-18): inside Place student the placement places the student; the engine stays out
 -- rule-policy: technical place-without-engine 2026-12-18 owner (PLACE-WITHOUT-ENGINE): kept as written (guard or unchanged body); no configurable value.
 if coalesce(current_setting('lms.placing', true), '') = 'on' then return; end if;
 begin
  perform public.scheduling_run_internal$b$);
 execute d;

 d := pg_get_functiondef('public.student_place(uuid,date,uuid,uuid,uuid,text,jsonb)'::regprocedure);
 a := $a$ r := public.student_place_core(p_enrolment, p_start, p_regular_batch, p_room, p_trainer, p_reason, p_options);$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'student_place anchor: %', n; end if;
 d := replace(d, a, $b$ -- PLACE-WITHOUT-ENGINE (owner 2026-12-18): the engine stays out while the student is placed; their open scheduling items are then closed
 perform set_config('lms.placing', 'on', true);
 r := public.student_place_core(p_enrolment, p_start, p_regular_batch, p_room, p_trainer, p_reason, p_options);
 perform set_config('lms.placing', '', true);
 -- rule-policy: technical place-without-engine 2026-12-18 owner (PLACE-WITHOUT-ENGINE): kept as written (guard or unchanged body); no configurable value.
 update public.scheduling_exceptions x set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Placed by an Admin (Place student)'
  where x.status = 'open' and x.enrolment_id = nullif(r->>'enrolmentId', '')::uuid;$b$);
 execute d;
end $m$;
