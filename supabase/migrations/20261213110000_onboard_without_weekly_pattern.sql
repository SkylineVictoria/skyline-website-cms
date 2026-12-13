-- ONBOARD-WITHOUT-WEEKLY-PATTERN (2026-12-13): WEEKLY-HOURS-ONLY (20261212090000) retired the intake weekly pattern rows
-- (intake_class_times with batch_id null; class days and times are set on each batch when it is made), but intake_onboard still
-- skipped a side with "no weekly class times". So course_side_group (NO-INTAKE-UNTIL-STUDENT) never made the side's intake and the
-- first student's placement was refused with "Choose an active intake." The skip now only asks for the master calendar start.
do $do$
declare d text; v_old text := E'  if v_week is null or not exists (select 1 from public.intake_class_times t where t.intake_id = v_week) then\n   v_skip := v_skip || jsonb_build_object(''calendar'', cal, ''reason'', ''no weekly class times''); continue;\n  end if;\n';
begin
 d := pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure);
 if position(v_old in d) = 0 then raise exception 'ONBOARD-WITHOUT-WEEKLY-PATTERN: intake_onboard is not the expected version'; end if;
 d := replace(d, v_old, E'  -- ONBOARD-WITHOUT-WEEKLY-PATTERN: no weekly pattern is needed (WEEKLY-HOURS-ONLY: each batch has its own week)\n');
 execute d;
end $do$;
