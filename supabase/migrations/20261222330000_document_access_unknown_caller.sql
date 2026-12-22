-- DOCUMENT-ACCESS-UNKNOWN-CALLER (owner 2026-12-22: "fix qualification_document_get and student_start_options now and release the
-- migration ... Block signed-out callers from both functions completely, as well as fixing the check."): a refusal written as
-- "if not (staff or x = portal_student_id())" was skipped for a caller who is not a student (portal_student_id() null -> the test is
-- unknown, and "if unknown" does not refuse). qualification_document_get handed a student-visible Qualification file to a signed-out
-- caller holding its ID; student_start_options showed another student's PreReq progress and start dates.
-- Fix: every permission test is coalesced to "not allowed"; qualification_document_get is closed to signed-out callers;
-- student_start_options stays open to signed-out callers for a course only (the public application and assistant pages ask for a
-- course's start dates), and refuses any student or enrolment ID unless the caller is staff or that student.
-- Tests: supabase/tests/phase2_authorization_red.sql (DOCUMENT-ACCESS-UNKNOWN-CALLER cases).
-- rules-register: DOCUMENT-ACCESS-UNKNOWN-CALLER
begin;

-- rule-policy: security document-access-unknown-caller 2026-12-22 owner (DOCUMENT-ACCESS-UNKNOWN-CALLER): a Qualification file opens only for staff, the student, or the agency of the student's application.
create or replace function public.qualification_document_get(p_document uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare d public.intake_enrolment_documents; e public.intake_enrolments;
begin
  select * into d from public.intake_enrolment_documents where id = p_document;
  select * into e from public.intake_enrolments where id = d.enrolment_id;
  -- DOCUMENT-ACCESS-UNKNOWN-CALLER (owner 2026-12-22): an unknown answer is a refusal (coalesce), never a pass.
  if d.id is null or not coalesce(public.cms_is_staff()
       or (d.student_visible and e.application_id is not null and public.portal_can_access_application(e.application_id))
       or (d.student_visible and e.student_id = public.portal_student_id()), false) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if d.content is null then raise exception 'This copy is not made yet.' using errcode = '22023'; end if;
  return jsonb_build_object('fileName', coalesce(d.file_name, d.title), 'mimeType', coalesce(d.mime_type, 'application/octet-stream'), 'content', encode(d.content, 'base64'));
end $function$;

revoke all on function public.qualification_document_get(uuid) from public, anon;
grant execute on function public.qualification_document_get(uuid) to authenticated, service_role;

-- rule-policy: security document-access-unknown-caller 2026-12-22 owner (DOCUMENT-ACCESS-UNKNOWN-CALLER): a student's start options are shown only to staff or that student; a signed-out visitor sees a course's dates only.
create or replace function public.student_start_options(p_course text, p_side text DEFAULT NULL::text, p_enrolment uuid DEFAULT NULL::uuid, p_regular_batch uuid DEFAULT NULL::uuid, p_student uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_course text := public.course_resolve_id(p_course); v_out jsonb := '[]'::jsonb; s text; v_reg uuid; v_pre boolean; e public.intake_enrolments;
  v_staff boolean := coalesce(public.cms_is_staff(), false);
begin
 if p_enrolment is not null then
  select * into e from public.intake_enrolments where id = p_enrolment;
  -- DOCUMENT-ACCESS-UNKNOWN-CALLER (owner 2026-12-22): an unknown caller is refused (coalesce), and before "not found" so an ID cannot be probed.
  if not (v_staff or coalesce(e.student_id = public.portal_student_id(), false)) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  v_course := e.course_id;
  p_side := coalesce(nullif(lower(coalesce(p_side, '')), ''), lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')));
 end if;
 -- PRIOR-UNITS (owner 2026-12-18): a student not placed yet is passed so finished PreReq units are known before the first placement.
 if p_student is not null and e.id is null and not (v_staff or coalesce(p_student = public.portal_student_id(), false)) then raise exception 'Not allowed.' using errcode = '42501'; end if;
 if v_course is null then return '[]'::jsonb; end if;
 v_pre := exists (select 1 from public.course_prereq_units(v_course) pu
                   where coalesce(e.student_id, p_student) is null or not public.student_unit_satisfied(coalesce(e.student_id, p_student), v_course, pu.unit_id));
 foreach s in array case when lower(coalesce(p_side, '')) in ('coe', 'voe') then array[lower(p_side)] else array['coe', 'voe'] end loop
  -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): applicants are offered open, set-up sides only; staff also see a side closed to new students; no configurable value.
  continue when not v_staff and not (public.course_side_setup_complete(v_course, s) and public.course_enrolment_open(v_course, s));
  v_reg := coalesce(
    (select x.id from public.intake_batches x where v_staff and x.id = p_regular_batch and x.archived_at is null and x.cohort_type = 'regular'),
    (select x.id from public.intake_batches x where x.id = e.home_cohort_id and x.archived_at is null and x.cohort_type = 'regular'),
    (select b.id from public.cohort_groups g join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
      where g.course_id = v_course and g.archived_at is null and lower(g.calendar) = s order by b.start_date limit 1));
  v_out := v_out || public.student_start_options_core(v_course, s, v_reg, v_pre);
 end loop;
 return v_out;
end $function$;

commit;
