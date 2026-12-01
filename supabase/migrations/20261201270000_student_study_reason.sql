-- STUDENT-STUDY-REASON (owner 2026-12-01: "yes, add study reason in the student page"). A student with no application and no enrolment had
-- nowhere to record their main study reason, and an enrolment needs it (intake_enrolments_avetmiss_required reads it from the student record's
-- details.study_reason), so they could not be assigned to a batch. student_set_study_reason(student, code) records it from the student page:
-- staff who manage batches (Admin / RTO Manager) only; an AVETMISS study_reason code from public.avetmiss_codes, refused otherwise (23514);
-- saved through student_apply_details as the application form saves it. Live enrolments without a study reason take it too.
begin;

create or replace function public.student_set_study_reason(p_student uuid, p_code text) returns text
language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare v_code text;
begin
 -- rule-policy: technical student-study-reason 2026-12-01 owner (STUDENT-STUDY-REASON): the main study reason on the student page; AVETMISS list only.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change the study reason.' using errcode = '42501'; end if;
 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 v_code := public.avetmiss_code('study_reason', nullif(btrim(coalesce(p_code, '')), ''));
 if v_code is null then raise exception 'Choose the study reason from the list.' using errcode = '23514'; end if;
 perform public.student_apply_details(p_student, jsonb_build_object('study_reason', v_code), null);
 update public.intake_enrolments set study_reason_code = v_code
  where student_id = p_student and study_reason_code is null and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null;
 return v_code;
end $function$;
revoke all on function public.student_set_study_reason(uuid, text) from public, anon;
grant execute on function public.student_set_study_reason(uuid, text) to authenticated;

commit;
