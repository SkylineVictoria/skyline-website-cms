-- ONBOARD-LEFTOVERS (owner 2026-12-02: "the wizard finishes and runs in a loop, it never reaches the VoE and CoE batch pages"). MSF30422's VoE
-- intake (imported) kept 160 future classes of two batches removed on 2026-12-01 (archived, no students, no attendance); every new VoE batch
-- made on its week clashed with them ("The room is already booked on 85 class day(s)"), Finish failed and Continue setup started over.
--   (1) intake_onboard: before the intake's batches are made, future classes on its week whose batch was removed (archived) and that have no
--       attendance are removed, as cohort_delete removes a removed batch's unused classes.
--   (2) The same leftovers are removed now (hosted: the 160 MSF30422 VoE classes, 7 Dec 2026 - 7 Apr 2027; no attendance, no students).
-- ASSIGN-PREFILL (owner 2026-12-02: "prefill the assign batch popup with dates from the form"): intake_enrol_options gives each student the
-- choices of their latest application per course (chosen: CoE / VoE from the intake, the start date intake_join_date and the PreReq start
-- prereq_join_date), which the Assign batch popup preselects.
begin;

create function pg_temp.ol_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception '% anchor found % times: %', p_fn, n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical onboard-leftovers 2026-12-02 owner (ONBOARD-LEFTOVERS): a removed batch's unused future classes make way; fixed, no configurable value.
 d := pg_get_functiondef('public.intake_onboard(text,text)'::regprocedure);
 d := pg_temp.ol_patch('intake_onboard', d, '  r := public.cohort_group_create(p_course, cal, v_start,',
   E'  -- ONBOARD-LEFTOVERS: future classes on this week left by batches already removed (archived), with no attendance, make way\n'
   || E'  perform set_config(''lms.master_sync'', ''on'', true);\n'
   || E'  delete from public.class_sessions s where s.intake_id = v_week and s.session_date >= public.course_intake_today()\n'
   || E'    and exists (select 1 from public.intake_batches x where x.id = s.batch_id and x.archived_at is not null)\n'
   || E'    and not exists (select 1 from public.lms_attendance_register a where a.class_date = s.session_date and (a.batch_id = s.batch_id or a.unit_batch_id = s.unit_batch_id));\n'
   || E'  r := public.cohort_group_create(p_course, cal, v_start,');
 execute d;

 -- rule-policy: technical assign-prefill 2026-12-02 owner (ASSIGN-PREFILL): the application's chosen side and start dates for the Assign batch popup; fixed.
 d := pg_get_functiondef('public.intake_enrol_options()'::regprocedure);
 d := pg_temp.ol_patch('intake_enrol_options', d, E'      ''fromAxcelerate'', coalesce(',
   E'      ''chosen'', coalesce((select jsonb_object_agg(z.course_id, z.v) from (\n'
   || E'          select distinct on (ac.course_id) ac.course_id, jsonb_build_object(\n'
   || E'            ''calendar'', (select lower(i.study_load) from public.course_intakes i where i.id = ac.intake_id),\n'
   || E'            ''start'', nullif(public.application_values(a.id)->>''intake_join_date'', ''''),\n'
   || E'            ''prereq'', nullif(public.application_values(a.id)->>''prereq_join_date'', '''')) v\n'
   || E'          from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id\n'
   || E'          where a.student_id = s.id and ac.course_id is not null order by ac.course_id, a.created_at desc) z), ''{}''::jsonb),\n'
   || E'      ''fromAxcelerate'', coalesce(');
 execute d;
end $patch$;

-- (2) the leftovers there are now
set local lms.master_sync = 'on';
delete from public.class_sessions s where s.session_date >= public.course_intake_today()
  and exists (select 1 from public.intake_batches x where x.id = s.batch_id and x.archived_at is not null)
  and not exists (select 1 from public.lms_attendance_register a where a.class_date = s.session_date and (a.batch_id = s.batch_id or a.unit_batch_id = s.unit_batch_id));

commit;
