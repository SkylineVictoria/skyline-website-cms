-- IMPORT-STOPS-ON-MISSING-UNITS (owner, 2026-12-05: "aXcelerate is the boss and we follow aXcelerate only ... if that unit is not in Skyline
-- stop at time of importing and ask admin: warning that unit is not there").
-- Until now a Qualification's unit results were written unit by unit and a unit whose code is not a unit of the Skyline course was only marked
-- "This unit is not in the course in Skyline." while the others went in (half a picture of the student's study plan).
-- Now, before anything is written, every unit aXcelerate lists for the Qualification is checked against the Skyline course:
--   * all there: unchanged (the import goes on as before: axcelerate_import_unit_results_apply = the previous function);
--   * one or more missing: NO unit result of this Qualification is written; each missing unit is kept against the enrolment under
--     "Units outside the course" (pending: Needs attention, as OUTSIDE-UNITS); the answer names them (action "stopped") with the warning
--     "Stopped: ... add them to <course> in Skyline (Setup > Units), then import the student again"; an import error is logged (Import centre >
--     Errors) so the admin sees it after the run.
-- Read only towards aXcelerate as always. Nothing reportable changes (no outcome, date or unit written on a stop).
begin;

alter function public.axcelerate_import_unit_results(uuid, uuid, uuid, uuid, jsonb) rename to axcelerate_import_unit_results_apply;

create function public.axcelerate_import_unit_results(p_connection uuid, p_run uuid, p_actor uuid, p_enrolment uuid, p_units jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_course text; v_student text; u jsonb; v_code text; v_missing text[] := '{}'; v_res jsonb := '[]'::jsonb; v_msg text;
begin
 perform public.axcelerate_importing(p_actor);
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical import-stops-on-missing-units 2026-12-05 owner (IMPORT-STOPS-ON-MISSING-UNITS): aXcelerate is the source; a unit missing from the Skyline course stops the Qualification's unit results; no configurable value.
 for u in select * from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) loop
  v_code := upper(coalesce(public.axcelerate_text(u, 'CODE'), ''));
  if v_code = '' or v_code = any(v_missing) then continue; end if;
  if exists (select 1 from public.cms_course_units where course_id = e.course_id and upper(code) = v_code) then continue; end if;
  v_missing := v_missing || v_code;
  insert into public.enrolment_outside_units(enrolment_id, code, name, axcelerate_outcome, start_date, end_date, raw)
  values (e.id, left(v_code, 40), left(public.axcelerate_text(u, 'NAME', 'UNITNAME', 'TITLE'), 300), left(public.axcelerate_text(u, 'OUTCOMECODE'), 20),
          public.axcelerate_date(public.axcelerate_text(u, 'COMMENCEDDATE', 'STARTDATE')), public.axcelerate_date(public.axcelerate_text(u, 'COMPLETIONDATE', 'FINISHDATE')), u)
  on conflict (enrolment_id, code) do update set name = coalesce(excluded.name, enrolment_outside_units.name),
    axcelerate_outcome = excluded.axcelerate_outcome, start_date = excluded.start_date, end_date = excluded.end_date, raw = excluded.raw, last_seen_at = now();
  v_res := v_res || jsonb_build_object('code', v_code, 'action', 'stopped', 'message', 'not in the course in Skyline');
 end loop;
 if cardinality(v_missing) = 0 then
  return public.axcelerate_import_unit_results_apply(p_connection, p_run, p_actor, p_enrolment, p_units);
 end if;
 select c.code into v_course from public.cms_courses c where c.id = e.course_id;
 select s.full_name into v_student from public.enrollment_students s where s.id = e.student_id;
 -- rule-policy: technical import-stops-on-missing-units 2026-12-05 owner (IMPORT-STOPS-ON-MISSING-UNITS): aXcelerate is the source; a unit missing from the Skyline course stops the Qualification's unit results; no configurable value.
 v_msg := format('Stopped: aXcelerate lists %s unit%s that %s not in %s in Skyline (%s). No unit result of this Qualification was imported. Add %s to %s in Skyline (Setup > Units), or check the student''s course, then import the student again.',
   cardinality(v_missing), case when cardinality(v_missing) = 1 then '' else 's' end, case when cardinality(v_missing) = 1 then 'is' else 'are' end,
   coalesce(v_course, 'the course'), array_to_string(v_missing, ', '), case when cardinality(v_missing) = 1 then 'it' else 'them' end, coalesce(v_course, 'the course'));
 if p_run is not null then perform public.axcelerate_import_error(p_run, 'unit_result', p_enrolment::text, coalesce(v_student, 'Student') || ' · ' || coalesce(v_course, ''), v_msg,
   jsonb_build_object('enrolment', p_enrolment, 'course', v_course, 'missing', to_jsonb(v_missing))); end if;
 return jsonb_build_object('units', v_res, 'allocated', '[]'::jsonb, 'missed', '[]'::jsonb, 'stopped', true, 'warnings', jsonb_build_array(v_msg));
end $$;

revoke all on function public.axcelerate_import_unit_results(uuid, uuid, uuid, uuid, jsonb), public.axcelerate_import_unit_results_apply(uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.axcelerate_import_unit_results(uuid, uuid, uuid, uuid, jsonb), public.axcelerate_import_unit_results_apply(uuid, uuid, uuid, uuid, jsonb) to service_role;

commit;
