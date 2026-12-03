-- ASM-OVERRIDE-LATE-GRACE (owner 2026-12-03, lab e2e 4.5 finding): overriding one student's dates on a Qualification assignment set
-- "late until" to the new due date + lms.assessment_late_days_after_batch_end (7 days), while the assignment itself uses due + the
-- assessment's grace days (settings late_grace_days, default 0; ASM-QUAL-ASSIGN 20261202370000). An override now follows the same rule
-- as the assignment: late until = the new due date + the assessment's grace days. Older batch / intake assignments keep their rule.
--  * asm_late_grace_days(assessment): the assessment's grace days (its own setting, else the effective settings, else 0; 0 to 90), the
--    value asm_qual_sync uses.
--  * asm_student_dates_override: a from_qualification assignment takes due + grace days.
-- Rows written before this migration are not rewritten (the next override of that student writes the new value).
begin;

create or replace function public.asm_late_grace_days(p_assessment uuid) returns integer
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical asm-override-late-grace ASM-OVERRIDE-LATE-GRACE (owner 2026-12-03): late until = due + the assessment's grace days (default 0), as ASM-QUAL-ASSIGN; no new configurable value.
 select greatest(0, least(90, coalesce((x.settings_override->>'late_grace_days')::integer, (public.asm_effective_settings(x.id)->>'late_grace_days')::integer, 0)))
   from public.asm_assessments x where x.id = p_assessment;
$$;
revoke all on function public.asm_late_grace_days(uuid) from public, anon;
grant execute on function public.asm_late_grace_days(uuid) to authenticated;

do $patch$
declare d text; a text; n integer;
begin
  d := pg_get_functiondef('public.asm_student_dates_override(jsonb)'::regprocedure);
  -- rule-policy: technical asm-override-late-grace ASM-OVERRIDE-LATE-GRACE (owner 2026-12-03): anchor of the old override rule (due + batch-end late days); no configurable value.
  a := 'if public.asm_late_allowed(a.assessment_id) then v_late := v_due + make_interval(days => public.asm_late_days_after_batch_end()); end if;';
  n := (char_length(d) - char_length(replace(d, a, ''))) / char_length(a);
  if n <> 1 then raise exception 'anchor found % times in asm_student_dates_override', n; end if;
  -- rule-policy: technical asm-override-late-grace ASM-OVERRIDE-LATE-GRACE (owner 2026-12-03): Qualification overrides take due + grace days, batch ones keep their rule; no configurable value.
  execute replace(d, a,
    'if a.from_qualification then v_late := v_due + make_interval(days => coalesce(public.asm_late_grace_days(a.assessment_id), 0)); ' ||
    'elsif public.asm_late_allowed(a.assessment_id) then v_late := v_due + make_interval(days => public.asm_late_days_after_batch_end()); end if;'); -- rule-policy: technical asm-override-late-grace batch / intake overrides keep the batch-end late days; no configurable value.
end $patch$;

commit;
