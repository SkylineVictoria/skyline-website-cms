-- BATCH-STAFF-SCOPE (owner 2026-12-11: assessment_management failed 732/872 "This batch is not active yet" since CHANGE-TO-WAITING-BATCH):
-- 20261211130000 rewrote batch_staff_ready to add "a trainer and room on every class time of its week" for a batch waiting for its first
-- student, and in doing so dropped the 10 Dec scope of BATCH-NEEDS-STAFF ("a Regular CoE / VoE batch needs both; other batches always can
-- take students") and its "no batch = ready". Every batch without its own trainer and room was then refused, including the intake's
-- default batch an office-use result falls back to.
--  1. batch_staff_ready: the trainer and room are required for a Regular CoE / VoE batch and for a batch waiting for its first student
--     (CHANGE-TO-WAITING-BATCH); either the batch's own pair or one on every class time of its week; any other batch is ready; no batch = ready.
--  2. Office use (unit_completion_prepare) records the unit row of a result already assessed: zz_batch_needs_staff does not refuse it
--     (lms.unit_completion for the transaction, like the aXcelerate import and the PreReq release). Placing a student by a person is unchanged.
-- rule-policy: technical batch-staff-scope 2026-12-11 owner (BATCH-STAFF-SCOPE): restores the 10 Dec scope; no configurable value.
begin;

create or replace function public.batch_staff_ready(p_batch uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
 -- rule-policy: technical batch-staff-scope 2026-12-11 owner (BATCH-NEEDS-STAFF 10 Dec + CHANGE-TO-WAITING-BATCH 11 Dec): Regular CoE / VoE or waiting batches need a trainer and a room; no configurable value.
 select coalesce((select case
   when not ((lower(coalesce(b.cohort_type, '')) = 'regular' and lower(coalesce(b.calendar, '')) in ('coe', 'voe')) or coalesce(b.waiting_students, false)) then true
   else (b.room_id is not null and b.default_trainer_id is not null)
     or (exists (select 1 from public.batch_week_times w where w.batch_id = b.id)
         and not exists (select 1 from public.batch_week_times w where w.batch_id = b.id and (w.trainer_id is null or w.room_id is null))) end
  from public.intake_batches b where b.id = p_batch), true);
$function$;
revoke all on function public.batch_staff_ready(uuid) from public, anon;

CREATE OR REPLACE FUNCTION public.lms_unit_students_batch_staff()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 if new.batch_id is null or (tg_op = 'UPDATE' and old.batch_id is not distinct from new.batch_id) then return null; end if;
 if auth.uid() is null or coalesce(current_setting('axcelerate.importing', true), '') = 'on'
    or coalesce(current_setting('lms.prereq_release', true), '') = 'on'
    -- BATCH-STAFF-SCOPE: office use records a result for a unit already assessed; a class-placement rule never refuses it
    or coalesce(current_setting('lms.unit_completion', true), '') = 'on' then return null; end if;
 if not public.batch_staff_ready(new.batch_id) then
  raise exception 'This batch is not active yet: pick its trainer and room in Add to batch''s "Room and trainer" step (they become the batch''s own), then save.'
   using errcode = '23514', hint = 'batch_needs_staff';
 end if;
 return null;
end $function$;

CREATE OR REPLACE FUNCTION public.unit_completion_prepare(p_office_use uuid, p_activity jsonb, p_note text, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n jsonb := public.unit_completion_needs(p_office_use); u public.asm_office_use; v_course text; e public.intake_enrolments;
  v_start date; v_loc uuid; v_intake uuid; v_first date; v_final date; v_kinds text[]; v_missing text[]; v_axc boolean; v_waiting boolean := false;
begin
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the unit activity entered at office use and its date-order rules; fixed, no configurable value.
  select * into u from public.asm_office_use where id = p_office_use;
  v_kinds := array(select jsonb_array_elements_text(n->'kinds'));
  v_missing := array(select jsonb_array_elements_text(n->'missing'));
  v_axc := coalesce((n->>'axcelerateLinked')::boolean, false);
  v_first := (n->>'firstAttemptDate')::date; v_final := (n->>'finalMarkingDate')::date;
  if cardinality(v_missing) > 0 then
    if 'unit_row' = any(v_missing) and v_axc then
      -- owner 2026-12-02: aXcelerate-linked students get their unit rows from the aXcelerate import only; the result stays parked until then
      v_waiting := true;
    else
      v_start := public.asm_json_date(coalesce(p_activity, '{}'::jsonb), 'startDate');
      v_loc := nullif(coalesce(p_activity, '{}'::jsonb)->>'locationId', '')::uuid;
      if 'start_date' = any(v_missing) and v_start is null then
        raise exception 'Enter the unit start date: this unit has no class dates.' using errcode = '23514';
      end if;
      if 'location' = any(v_missing) and v_loc is null then
        raise exception 'Choose the delivery location: this unit has none.' using errcode = '23514';
      end if;
      if v_loc is not null and not exists (select 1 from public.locations l where l.id = v_loc and l.is_active) then
        raise exception 'Choose an active delivery location.' using errcode = '23514';
      end if;
      if v_start is not null then
        if v_first is not null and v_start > v_first then
          raise exception 'The unit start date cannot be after the first attempt date (%).', to_char(v_first, 'DD/MM/YYYY') using errcode = '23514';
        end if;
        if v_final is not null and v_start > v_final then
          raise exception 'The unit start date cannot be after the final marking date (%).', to_char(v_final, 'DD/MM/YYYY') using errcode = '23514';
        end if;
        select course_id into v_course from public.cms_course_units where id = u.unit_id;
        if exists (select 1 from public.academic_breaks h where v_start between h.start_date and h.end_date and (h.course_id is null or h.course_id = v_course)) then
          raise exception '% is in a term break: pick a teaching day for the unit start.', to_char(v_start, 'DD/MM/YYYY') using errcode = '23514';
        end if;
      end if;
      if 'unit_row' = any(v_missing) then
        select course_id into v_course from public.cms_course_units where id = u.unit_id;
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        select * into e from public.intake_enrolments where id = (n->>'enrolmentId')::uuid;
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        if e.id is null then raise exception 'This student has no enrolment in the course, so the unit cannot be recorded.' using errcode = '23514'; end if;
        v_intake := coalesce(u.intake_id, e.intake_id);
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        if v_intake is null then raise exception 'This enrolment has no intake, so the unit cannot be recorded.' using errcode = '23514'; end if;
        insert into public.lms_intake_students(intake_id, student_id) values (v_intake, u.student_id) on conflict do nothing;
        -- BATCH-STAFF-SCOPE (owner 2026-12-11): the unit row of an office-use result is a record, not a class placement (zz_batch_needs_staff skips it)
        perform set_config('lms.unit_completion', 'on', true);
        insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, funding_source_code, location_id, location_is_auto, actual_start_date)
        values (v_intake, u.unit_id, u.student_id, v_course, e.funding_source_code, v_loc, false, v_start);
      else
        update public.lms_unit_students x set
            actual_start_date = case when 'start_date' = any(v_missing) then coalesce(x.actual_start_date, v_start) else x.actual_start_date end,
            location_id = case when 'location' = any(v_missing) then v_loc else x.location_id end,
            location_is_auto = case when 'location' = any(v_missing) then false else x.location_is_auto end
         where x.student_id = u.student_id and x.unit_id = u.unit_id and (u.intake_id is null or x.intake_id = u.intake_id);
      end if;
    end if;
  end if;
  if cardinality(v_kinds) > 0 then
    insert into public.unit_completion_exceptions(tenant_id, office_use_id, enrolment_id, student_id, unit_id, kinds, missing, start_date, end_date, location_id,
      axcelerate_waiting, note, confirmed_by, confirmed_name)
    -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
    values (u.tenant_id, u.id, (n->>'enrolmentId')::uuid, u.student_id, u.unit_id, v_kinds, v_missing, v_start, v_final, v_loc,
      v_waiting, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), coalesce(p_name, 'Administrator'))
    on conflict (office_use_id) do update set kinds = excluded.kinds, missing = excluded.missing, start_date = excluded.start_date, end_date = excluded.end_date,
      location_id = excluded.location_id, axcelerate_waiting = excluded.axcelerate_waiting, note = excluded.note,
      confirmed_by = excluded.confirmed_by, confirmed_name = excluded.confirmed_name, confirmed_at = now();
    perform public.asm_log('admin', 'unit_completion_exception', 'office_use', u.id::text,
      jsonb_build_object('studentId', u.student_id, 'unitId', u.unit_id, 'kinds', v_kinds, 'missing', v_missing, 'startDate', v_start, 'endDate', v_final,
        'locationId', v_loc, 'axcelerateWaiting', v_waiting), u.tenant_id);
  end if;
  return jsonb_build_object('kinds', to_jsonb(v_kinds), 'missing', to_jsonb(v_missing), 'axcelerateWaiting', v_waiting);
end $function$;

commit;
