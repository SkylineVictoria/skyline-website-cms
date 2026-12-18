-- PREREQ-NEW-BATCH-WEEK (owner 2026-12-18, after PLACE-WITHOUT-ENGINE: "Now what is it"): Create batch and place for a student starting
-- with PreReq was refused at the save with "P1 (PreReq) has no class times, so it cannot be switched on" (Himani, AUR30620). The new PreReq
-- batch (prereq_side_ensure) got its classes from the PreReq run, but the PreReq week picked on the screen (days, times, trainer, room) was
-- never stored as its class times, so ACTIVE-NEEDS-TIMES refused switching it on when the step was saved. Now prereq_side_ensure stores the
-- picked PreReq week (lms.new_batch_week_prerequisite, set by Place student) on the PreReq batch before switching it on, when the batch has
-- no class times yet. Without a picked week nothing changes (a batch without times is still refused).
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical prereq-new-batch-week 2026-12-18 owner (PREREQ-NEW-BATCH-WEEK): a new PreReq batch keeps the week picked for it; no configurable value.

do $m$
declare d text; a text; n integer;
begin
 -- rule-policy: technical prereq-new-batch-week 2026-12-18 owner (PREREQ-NEW-BATCH-WEEK): kept as written (guard or unchanged body); no configurable value.
 if md5(replace((select prosrc from pg_proc where oid = 'public.prereq_side_ensure(uuid,boolean)'::regprocedure), E'\r', '')) <> '0f326093e7c800bf12095417397218af' then
  raise exception 'prereq_side_ensure changed since this migration was written: re-read it first.';
 end if;
 d := replace(pg_get_functiondef('public.prereq_side_ensure(uuid,boolean)'::regprocedure), E'\r', '');
 a := $a$ if p_activate and not coalesce((select x.is_active from public.intake_batches x where x.id = v_pre), true) then$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'prereq_side_ensure anchor: %', n; end if;
 d := replace(d, a, $b$ -- PREREQ-NEW-BATCH-WEEK (owner 2026-12-18): the PreReq week picked in Place student becomes the batch's class times before it is switched on
 -- rule-policy: technical prereq-new-batch-week 2026-12-18 owner (PREREQ-NEW-BATCH-WEEK): kept as written (guard or unchanged body); no configurable value.
 if p_activate and nullif(current_setting('lms.new_batch_week_prerequisite', true), '') is not null
    and not exists (select 1 from public.batch_week_times t where t.batch_id = v_pre) then
  perform public.batch_week_set(v_pre, current_setting('lms.new_batch_week_prerequisite', true)::jsonb);
 end if;
$b$ || a);
 execute d;
end $m$;
