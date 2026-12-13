-- ONBOARD-WITHOUT-WEEKLY-PATTERN (2026-12-13): WEEKLY-HOURS-ONLY (20261212090000) retired the intake weekly pattern rows
-- (intake_class_times with batch_id null; class days and times are set on each batch when it is made), but intake_onboard still
-- skipped a side with "no weekly class times". So course_side_group (NO-INTAKE-UNTIL-STUDENT) never made the side's intake and the
-- first student's placement was refused with "Choose an active intake." The skip now only asks for the master calendar start.
-- rto_place_core also refused the placement: intake_has_group asks for a room or weekly class times on the course intake, which a
-- course set up after WEEKLY-HOURS-ONLY never has; the side's live intake group (just made by course_side_group) now counts too, and a
-- course intake without a study load is the CoE side (as cohort_week_intake reads it), so it also gets its side's intake.
do $do$
declare d text; v_old text := E'  if v_week is null or not exists (select 1 from public.intake_class_times t where t.intake_id = v_week) then\n   v_skip := v_skip || jsonb_build_object(''calendar'', cal, ''reason'', ''no weekly class times''); continue;\n  end if;\n';
begin
 d := pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure);
 if position(v_old in d) = 0 then raise exception 'ONBOARD-WITHOUT-WEEKLY-PATTERN: intake_onboard is not the expected version'; end if;
 d := replace(d, v_old, E'  -- ONBOARD-WITHOUT-WEEKLY-PATTERN: no weekly pattern is needed (WEEKLY-HOURS-ONLY: each batch has its own week)\n');
 execute d;
 d := pg_get_functiondef('public.rto_place_core(uuid, uuid, text, date)'::regprocedure);
 v_old := E' if i.id is null or not public.intake_has_group(i.id) then raise exception ''Choose an active intake.'' using errcode = ''22023''; end if;\n';
 if position(v_old in d) = 0 then raise exception 'ONBOARD-WITHOUT-WEEKLY-PATTERN: rto_place_core is not the expected version'; end if;
 -- rule-policy: technical onboard-without-weekly-pattern 2026-12-13 owner (NO-INTAKE-UNTIL-STUDENT): the first student's placement makes the intake; no configurable value.
 d := replace(d, v_old, E' -- ONBOARD-WITHOUT-WEEKLY-PATTERN: the side\'s live intake group counts (no weekly class times since WEEKLY-HOURS-ONLY)\n'
  || E' if i.id is null or not (public.intake_has_group(i.id) or exists (select 1 from public.cohort_groups g where g.course_id = i.course_id\n'
  || E'   and lower(g.calendar) = lower(coalesce(i.study_load, \'\')) and g.archived_at is null)) then raise exception \'Choose an active intake.\' using errcode = \'22023\'; end if;\n');
 d := replace(d, E' if i.id is not null and lower(coalesce(i.study_load, \'\')) in (\'coe\', \'voe\') then\n',
  E' if i.id is not null and lower(coalesce(i.study_load, \'coe\')) in (\'coe\', \'voe\') then\n');
 d := replace(d, E'   perform public.course_side_group(i.course_id, lower(i.study_load));\n',
  E'   perform public.course_side_group(i.course_id, lower(coalesce(i.study_load, \'coe\')));\n');
 d := replace(d, E'and lower(g.calendar) = lower(coalesce(i.study_load, \'\')) and g.archived_at is null', E'and lower(g.calendar) = lower(coalesce(i.study_load, \'coe\')) and g.archived_at is null');
 if position(E'lower(coalesce(i.study_load, \'coe\')))' in d) = 0 then raise exception 'ONBOARD-WITHOUT-WEEKLY-PATTERN: rto_place_core side call not found'; end if;
 execute d;
end $do$;
