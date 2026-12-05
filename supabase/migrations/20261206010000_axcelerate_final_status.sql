-- AXCELERATE-FINAL-STATUS (owner, 2026-12-05: "an enrolment that's Completed (or Withdrawn/Cancelled) in aXcelerate must import with that
-- status and its real dates and results, with no batch placement and no assessments"). Until now (AXCELERATE-QUALIFICATIONS, 20261128081517)
-- the import enrolled every aXcelerate enrolment the way an application is enrolled (placed in the class's batches) and only then looked at
-- aXcelerate's status: Completed stayed In Progress, Cancelled was placed and then withdrawn.
--  * axcelerate_import_qualification, an aXcelerate enrolment that is Completed, Withdrawn, Cancelled or Discontinued:
--    - with no Qualification of it in Skyline: the application is made and submitted as before (same AVETMISS check; a draft when answers
--      are missing), then axcelerate_final_qualification makes the Qualification directly with aXcelerate's status (Completed, or Cancelled =
--      withdrawn), aXcelerate's start and finish dates and the history row "Completed in aXcelerate" / "Cancelled in aXcelerate"; no batch
--      place, no unit place, no assessments, no PRISMS / refund task (it happened in aXcelerate); the application follows (Completed /
--      Withdrawn).
--    - when the student has an In Progress (tentative, active, deferred, suspended) Qualification of the course made in Skyline, the
--      enrolment is not linked to it and nothing changes: the import error names both, for staff to decide.
--    - an enrolment already linked keeps today's behaviour (unchanged).
--  * axcelerate_import_unit_results_apply: a Completed or Cancelled Qualification takes aXcelerate's unit results on aXcelerate's dates
--    (axcelerate_final_unit_results): a unit enrolment with no batch, outcome and dates from aXcelerate, linked as before; no batch, class
--    or allocation is made. While it runs (axcelerate.final_results on), rto_lms_place_student does not place the student and
--    lms_unit_students_batch keeps the unit result without a batch; every other insert is unchanged.
-- Existing rows are not changed. Rollback: restore axcelerate_import_qualification, axcelerate_import_unit_results_apply,
-- rto_lms_place_student and lms_unit_students_batch from the live definitions (pg_get_functiondef before this migration) and drop the two
-- new functions.
-- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): aXcelerate's final status is imported as it is; no configurable value.
begin;

-- The Qualification of a finished aXcelerate enrolment, made directly (no placement).
create or replace function public.axcelerate_final_qualification(p_app uuid, p_intake uuid, p_status text, p_start date, p_finish date, p_ax text, p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare a public.enrollment_applications; i public.course_intakes; v_id uuid; v_start date; v_end date; v_eff date; v_type text;
begin
  select * into a from public.enrollment_applications where id = p_app;
  select * into i from public.course_intakes where id = p_intake;
  if a.id is null or i.id is null then raise exception 'The application or the class is missing' using errcode = 'P0002'; end if;
  -- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): aXcelerate's final status is imported as it is; no configurable value.
  if p_status not in ('completed', 'withdrawn') then raise exception 'Not a final status: %', p_status using errcode = '22023'; end if;
  v_start := coalesce(p_start, i.start_date, public.course_intake_today());
  v_end := greatest(coalesce(p_finish, v_start), v_start);
  -- the day it ended in aXcelerate (never after today)
  v_eff := least(case when p_status = 'completed' then v_end else coalesce(p_finish, v_start) end, public.course_intake_today());
  v_type := case when public.axcelerate_student_calendar(a.student_id) = 'voe' then 'VoE' else 'CoE' end;
  perform set_config('rto.auto_place', 'on', true);
  perform set_config('qualification.system', 'on', true);
  perform set_config('qualification.quiet', 'on', true);
  -- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): the history row names aXcelerate's status; no configurable value.
  perform set_config('qualification.reason', case when p_status = 'completed' then 'Completed in aXcelerate' else 'Cancelled in aXcelerate' end, true);
  perform set_config('qualification.note', 'Imported from aXcelerate (enrolment ' || coalesce(p_ax, '?') || ')', true);
  perform set_config('qualification.effective_on', v_eff::text, true);
  insert into public.intake_enrolments(student_id, intake_id, course_id, application_id, status, enrolment_type, study_reason_code,
    enrolled_on, course_start_date, course_end_date, withdrawn_on, actual_completion_date, status_note)
  values (a.student_id, i.id, i.course_id, a.id, p_status, v_type,
    case when public.avetmiss_is_code('study_reason', a.data #>> '{values,study_reason}') then nullif(a.data #>> '{values,study_reason}', '') end,
    v_start, v_start, v_end, case when p_status = 'withdrawn' then v_eff end, v_eff, 'Imported from aXcelerate (enrolment ' || coalesce(p_ax, '?') || ')')
  returning id into v_id;
  perform set_config('rto.auto_place', 'off', true);
  perform set_config('qualification.system', '', true);
  perform set_config('qualification.quiet', '', true);
  perform set_config('qualification.reason', '', true);
  perform set_config('qualification.note', '', true);
  perform set_config('qualification.effective_on', '', true);
  -- the application follows: Completed, or Withdrawn
  perform public.qualification_move_application(a.id, p_status, 'Imported from aXcelerate (enrolment ' || coalesce(p_ax, '?') || '): '
    || case when p_status = 'completed' then 'Completed' else 'Cancelled' end || ' in aXcelerate');
  return v_id;
end $function$;
revoke all on function public.axcelerate_final_qualification(uuid, uuid, text, date, date, text, uuid) from public, anon, authenticated;

-- Unit results of a Completed or Cancelled Qualification: on aXcelerate's dates, with no batch.
create or replace function public.axcelerate_final_unit_results(p_connection uuid, p_run uuid, p_actor uuid, p_enrolment uuid, p_units jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare e public.intake_enrolments; u jsonb; v_code text; v_out text; v_start date; v_end date; v_unit text; r public.lms_unit_students;
  v_key text; v_res jsonb := '[]'::jsonb; v_loc uuid;
begin
  perform public.axcelerate_importing(p_actor);
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  select l.id into v_loc from public.course_intakes ci join public.locations l on l.name = ci.campus where ci.id = e.intake_id order by l.created_at limit 1;
  -- the intake place a unit result needs, without the LMS placement or a default batch (rto_lms_place_student, lms_unit_students_batch)
  perform set_config('axcelerate.final_results', 'on', true);
  for u in select * from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) loop
    v_code := upper(coalesce(public.axcelerate_text(u, 'CODE'), ''));
    v_out := public.axcelerate_text(u, 'OUTCOMECODE');
    v_start := public.axcelerate_date(public.axcelerate_text(u, 'COMMENCEDDATE', 'STARTDATE'));
    v_end := public.axcelerate_date(public.axcelerate_text(u, 'COMPLETIONDATE', 'FINISHDATE'));
    v_unit := null;
    select id into v_unit from public.cms_course_units where course_id = e.course_id and upper(code) = v_code order by is_active desc limit 1;
    if v_unit is null then v_res := v_res || jsonb_build_object('code', v_code, 'action', 'error', 'message', 'This unit is not in the course in Skyline.'); continue; end if;
    if v_out is null then v_res := v_res || jsonb_build_object('code', v_code, 'action', 'open'); continue; end if;
    if not public.avetmiss_is_code('outcome', v_out) then
      v_res := v_res || jsonb_build_object('code', v_code, 'action', 'error', 'message', format('"%s" is not an AVETMISS outcome code.', v_out)); continue;
    end if;
    begin
      r := null;
      select * into r from public.lms_unit_students where intake_id = e.intake_id and student_id = e.student_id and unit_id = v_unit;
      if r.unit_id is null then
        insert into public.lms_intake_students(intake_id, student_id, enrolled_at)
        values (e.intake_id, e.student_id, coalesce(e.enrolled_on, e.course_start_date)::timestamptz) on conflict do nothing;
        -- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): a finished Qualification's units have no batch; no configurable value.
        insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, qualification_id, assigned_start_date, assigned_end_date, batch_id,
          funding_source_code, location_id)
        values (e.intake_id, v_unit, e.student_id, e.course_id, e.id, coalesce(v_start, e.course_start_date),
          greatest(coalesce(v_end, v_start, e.course_end_date), coalesce(v_start, e.course_start_date)), null, e.funding_source_code, v_loc)
        returning * into r;
      end if;
      v_key := p_enrolment::text || ':' || v_unit;
      if r.outcome_code is not distinct from v_out
         and r.actual_start_date is not distinct from (case when v_out = '85' then null else coalesce(v_start, r.actual_start_date, r.assigned_start_date) end)
         and r.actual_end_date is not distinct from (case when v_out in ('70', '85') then null else coalesce(v_end, r.actual_end_date) end) then
        perform public.axcelerate_link_save(p_connection, p_run, 'unit_result', v_key, 'public.lms_unit_students', v_key, u);
        v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'unchanged');
        continue;
      end if;
      update public.lms_unit_students
         set outcome_code = v_out,
             actual_start_date = case when v_out = '85' then null else coalesce(v_start, actual_start_date, assigned_start_date) end,
             actual_end_date = case when v_out in ('70', '85') then null else coalesce(v_end, actual_end_date) end,
             outcome_recorded_at = now(), outcome_recorded_by = p_actor,
             outcome_evidence_note = left('Imported from aXcelerate (unit enrolment ' || coalesce(public.axcelerate_text(u, 'ENROLID'), '?')
               || ', status ' || coalesce(public.axcelerate_text(u, 'STATUS'), '?') || ')', 2000),
             location_id = coalesce(location_id, v_loc),
             funding_source_code = coalesce(funding_source_code, e.funding_source_code)
       where intake_id = r.intake_id and student_id = e.student_id and unit_id = v_unit;
      perform public.axcelerate_link_save(p_connection, p_run, 'unit_result', v_key, 'public.lms_unit_students', v_key, u);
      v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', case when r.outcome_code is null then 'created' else 'updated' end);
    exception when others then
      v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'error', 'message', sqlerrm);
    end;
  end loop;
  perform set_config('axcelerate.final_results', '', true);
  return jsonb_build_object('units', v_res, 'allocated', '[]'::jsonb, 'missed', '[]'::jsonb,
    'warnings', jsonb_build_array(format('Results only: the Qualification is %s, so no batch, class or allocation is made.', public.qualification_label(e.status))));
end $function$;
revoke all on function public.axcelerate_final_unit_results(uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;

-- While axcelerate_final_unit_results runs (axcelerate.final_results on), an intake place does not place the student in a batch and a unit
-- result keeps no batch. Every other insert is unchanged.
do $patch$
declare d text := pg_get_functiondef('public.rto_lms_place_student()'::regprocedure);
  a text := $a$ select ci.course_id into v_course from public.course_intakes ci where ci.id = new.intake_id;$a$;
  b text := $b$ -- AXCELERATE-FINAL-STATUS (20261206010000): a Completed / Cancelled aXcelerate Qualification's results are not a placement
 -- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): no batch placement for a finished import; no configurable value.
 if coalesce(current_setting('axcelerate.final_results', true), '') = 'on' then return null; end if;
$b$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'AXCELERATE-FINAL-STATUS: rto_lms_place_student anchor not found once'; end if;
  execute replace(d, a, b || a);
end $patch$;

do $patch$
declare d text := pg_get_functiondef('public.lms_unit_students_batch()'::regprocedure);
  a text := $a$  if new.batch_id is null then$a$;
  b text := $b$  -- AXCELERATE-FINAL-STATUS (20261206010000): a Completed / Cancelled aXcelerate Qualification's unit result keeps no batch
  -- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): no batch for a finished import; no configurable value.
  if new.batch_id is null and coalesce(current_setting('axcelerate.final_results', true), '') = 'on' then return new; end if;
$b$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'AXCELERATE-FINAL-STATUS: lms_unit_students_batch anchor not found once'; end if;
  execute replace(d, a, b || a);
end $patch$;

do $patch$
declare d text := pg_get_functiondef('public.axcelerate_import_qualification(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure);
  a1 text := $a$v_task text; v_action text := 'created';$a$;
  a2 text := E'  if v_enrol is null then\n    perform public.axcelerate_class_room(i.id, p_actor);\n';
  a3 text := E'    perform set_config(''portal.signed_submit'', '''', true);\n    perform set_config(''portal.status_note'', '''', true);\n';
  b2 text := $b$  -- AXCELERATE-FINAL-STATUS (20261206010000): a finished aXcelerate enrolment is never linked to a Qualification still In Progress in
  -- Skyline (nothing changes; staff decide)
  -- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): aXcelerate's final status is imported as it is; no configurable value.
  v_final := case when v_status ~ '(withdraw|cancel|discontinu)' then 'withdrawn' when v_status like '%complete%' then 'completed' end;
  if v_final is not null and v_action = 'linked'
     and exists (select 1 from public.intake_enrolments x where x.id = v_enrol and x.status in ('tentative', 'active', 'deferred', 'suspended')) then
    raise exception 'Not imported: % is % in aXcelerate (%) but % has an In Progress % Qualification made in Skyline (from %): it was not linked and nothing changed. Check which is right.',
      v_name, initcap(v_status), concat_ws(' to ', to_char(v_start, 'DD/MM/YYYY'), to_char(v_finish, 'DD/MM/YYYY')),
      coalesce(s.full_name, 'the student'), coalesce(c.code, 'course'),
      (select to_char(x.course_start_date, 'DD/MM/YYYY') from public.intake_enrolments x where x.id = v_enrol) using errcode = '22023';
  end if;
$b$;
  b3 text := $b$    -- AXCELERATE-FINAL-STATUS (20261206010000): Completed / Cancelled in aXcelerate: made with that status and its dates, never placed
    if v_final is not null then
      v_enrol := public.axcelerate_final_qualification(v_app, i.id, v_final, v_start, v_finish, v_ax, p_actor);
      perform public.axcelerate_link_save(p_connection, p_run, 'qualification', v_ax, 'public.intake_enrolments', v_enrol::text, r || jsonb_build_object('NAME', v_name));
      return public.axcelerate_outcome('created', v_enrol::text, jsonb_build_object('name', v_name, 'application', v_app, 'status', v_final,
        'warnings', v_warn || to_jsonb(format('%s in aXcelerate: imported as %s (%s) with no class place and no assessments; the unit results come from aXcelerate.',
          initcap(v_status), public.qualification_label(v_final), concat_ws(' to ', to_char(v_start, 'DD/MM/YYYY'), to_char(v_finish, 'DD/MM/YYYY'))))));
    end if;
$b$;
begin
  if (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 then raise exception 'AXCELERATE-FINAL-STATUS: declare anchor not found once'; end if;
  if (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 then raise exception 'AXCELERATE-FINAL-STATUS: create-path anchor not found once'; end if;
  if (length(d) - length(replace(d, a3, ''))) / length(a3) <> 1 then raise exception 'AXCELERATE-FINAL-STATUS: submit anchor not found once'; end if;
  d := replace(d, a1, a1 || ' v_final text;');
  d := replace(d, a2, b2 || a2);
  d := replace(d, a3, a3 || b3);
  execute d;
end $patch$;

do $patch$
declare d text := pg_get_functiondef('public.axcelerate_import_unit_results_apply(uuid,uuid,uuid,uuid,jsonb)'::regprocedure);
  a text := $a$ if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;$a$;
  b text := $b$
 -- AXCELERATE-FINAL-STATUS (20261206010000): a Completed or Cancelled Qualification takes its results on aXcelerate's dates, with no batch
 -- rule-policy: technical axcelerate-final-status 2026-12-05 owner (AXCELERATE-FINAL-STATUS): a finished Qualification's units have no batch; no configurable value.
 if e.status in ('completed', 'withdrawn') then return public.axcelerate_final_unit_results(p_connection, p_run, p_actor, p_enrolment, p_units); end if;$b$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'AXCELERATE-FINAL-STATUS: unit results anchor not found once'; end if;
  execute replace(d, a, a || b);
end $patch$;

commit;
