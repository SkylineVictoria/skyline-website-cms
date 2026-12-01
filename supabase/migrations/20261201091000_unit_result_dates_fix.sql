-- RESULT-DATES-FIX (owner, 2026-12-01: "allow the admin to modify the dates too, in case a mistake was made in the dates when marking").
-- unit_result_dates_fix(enrolment, unit, start, end, reason): an Admin or RTO Manager corrects a finished unit's dates: the activity start and
-- end dates reported in NAT00120 (lms_unit_students.actual_start_date / actual_end_date) and the result date shown (outcome_recorded_at, same
-- time of day, moved to the end date). The outcome itself is not touched. The end date cannot be in the future or before the start; a reason
-- is required and kept in the LMS audit with the old and new dates. The existing AVETMISS triggers and checks still run on the row.

create or replace function public.unit_result_dates_fix(p_enrolment uuid, p_unit text, p_start date, p_end date, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_course text; r public.lms_unit_students; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can correct result dates.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 select ci.course_id into v_course from public.course_intakes ci where ci.id = e.intake_id;
 select * into r from public.lms_unit_students l
  where l.student_id = e.student_id and l.unit_id = p_unit and (l.course_id = v_course or l.intake_id = e.intake_id) and l.outcome_code is not null
  order by l.outcome_recorded_at desc nulls last limit 1;
 if r.unit_id is null then raise exception 'This unit has no result to correct.' using errcode = 'P0002'; end if;
 if r.outcome_code = '70' then raise exception 'A continuing unit (70) has no end date to correct.' using errcode = '22023'; end if;
 if p_end is null then raise exception 'Enter the end date.' using errcode = '22023'; end if;
 if p_end > current_date then raise exception 'The end date cannot be in the future.' using errcode = '22023'; end if;
 if coalesce(p_start, r.actual_start_date) is not null and p_end < coalesce(p_start, r.actual_start_date) then
  raise exception 'The end date must be on or after the start date (%).', to_char(coalesce(p_start, r.actual_start_date), 'DD Mon YYYY') using errcode = '22023';
 end if;
 if v_reason is null or length(v_reason) < 3 then raise exception 'Say why the dates are corrected.' using errcode = '22023'; end if;
 update public.lms_unit_students l set
   actual_start_date = coalesce(p_start, l.actual_start_date),
   actual_end_date = p_end,
   outcome_recorded_at = case when l.outcome_recorded_at is null then p_end::timestamptz
     else (p_end::timestamp + (l.outcome_recorded_at - date_trunc('day', l.outcome_recorded_at))) at time zone 'UTC' end
  where l.student_id = r.student_id and l.intake_id = r.intake_id and l.unit_id = r.unit_id;
 perform public.lms_audit('unit_result_dates_fixed', 'unit_result', r.student_id::text || ':' || r.intake_id::text || ':' || r.unit_id, null, null,
   jsonb_build_object('enrolment', p_enrolment, 'unit', r.unit_id, 'outcome', r.outcome_code, 'reason', left(v_reason, 500),
     'from', jsonb_build_object('start', r.actual_start_date, 'end', r.actual_end_date, 'recorded', r.outcome_recorded_at),
     'to', jsonb_build_object('start', coalesce(p_start, r.actual_start_date), 'end', p_end)));
 return jsonb_build_object('unit', r.unit_id, 'start', coalesce(p_start, r.actual_start_date), 'end', p_end);
end $$;
revoke all on function public.unit_result_dates_fix(uuid, text, date, date, text) from public, anon;
grant execute on function public.unit_result_dates_fix(uuid, text, date, date, text) to authenticated;
