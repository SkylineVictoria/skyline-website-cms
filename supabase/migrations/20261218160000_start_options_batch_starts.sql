-- START-OPTIONS-BATCH (owner 2026-12-18, found placing a student with prior units on live: "Try placing a student with prior units on live"):
-- a student with no PreReq unit to do (every PreReq unit finished, or a course without PreReq units) was offered the master calendar's unit
-- starts as well as the chosen Regular batch's own. A Regular batch does each unit once in its own order, so a master start inside the
-- batch's dates that is not a start in the batch (R1 of AUR30620: AURETR130 on 25 Jan 2027, in R1's summer gap) was offered and then refused
-- ("The placement would start on 15 Feb 2027, not on 25 Jan 2027"). Now, with a Regular batch chosen, a master start up to the batch's last
-- unit start is offered only when the batch has a unit starting that day; master starts after it are offered as before (as for PreReq starts).
-- Only student_start_options_core changes, in the branch without a PreReq. Not AVETMISS (no reportable column or value is written).
-- rule-policy: technical start-options-batch 2026-12-18 owner (PRIOR-UNITS): the starts offered are the chosen Regular batch's own unit starts; no configurable value.

do $m$
declare d text; a text; n integer;
begin
 if md5((select prosrc from pg_proc where oid = 'public.student_start_options_core(text,text,uuid,boolean)'::regprocedure)) not like '8f3e474b%' then
  raise exception 'student_start_options_core changed since this migration was written: re-read it first.';
 end if;
 d := pg_get_functiondef('public.student_start_options_core(text,text,uuid,boolean)'::regprocedure);
 a := '  for r in select t.target from public.prereq_targets(p_regular, p_course, p_side, v_today - 1, 24) t loop';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'student_start_options_core anchor: %', n; end if;
 d := replace(d, a, '  for r in select t.target from public.prereq_targets(p_regular, p_course, p_side, v_today - 1, 48) t loop
   -- START-OPTIONS-BATCH (owner 2026-12-18): inside the chosen Regular batch''s dates only its own unit starts are offered.
   continue when p_regular is not null
     and r.target <= (select max(u.start_date) from public.intake_batch_units u where u.batch_id = p_regular and u.status in (''planned'', ''open''))
     and not exists (select 1 from public.intake_batch_units u where u.batch_id = p_regular and u.status in (''planned'', ''open'') and u.start_date = r.target);
   exit when jsonb_array_length(v_out) >= 24;');
 execute d;
end $m$;
