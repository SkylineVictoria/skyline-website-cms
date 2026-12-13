-- STAFF-PLACED-ACTIVE (owner 2026-12-13: "Yes set their applications Active too"; chosen: "Active on placement"). aXcelerate students come
-- in with a draft application (source 'axcelerate') that has no course on it. Until now Add to batch made a second, empty 'direct enrolment'
-- draft beside it, and a draft never became Active (only Enrolled / Awaiting induction follow the Qualification).
--  1. rto_direct_application uses the student's own open staff draft (aXcelerate first, then an earlier direct enrolment draft) that has no
--     course yet: the course is added to it instead of making another draft. Otherwise it makes the direct enrolment draft as before.
--  2. qualification_sync_application: a staff draft ('axcelerate' / 'direct enrolment', not submitted) whose own Qualification is running
--     (In Progress, Deferred or Suspended) becomes Active when CMS staff place the student. The AVETMISS submit check still runs: when it
--     refuses (e.g. no study reason) the application stays a draft and the placement still goes ahead. Agent applications are unchanged.
-- rule-policy: technical staff-placed-active 2026-12-13 owner (STAFF-PLACED-ACTIVE): a staff-placed aXcelerate / direct enrolment draft becomes Active with its running Qualification; no configurable value.

CREATE OR REPLACE FUNCTION public.rto_direct_application(p_student uuid, p_intake uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st public.enrollment_students; i public.course_intakes; c public.cms_courses; v_app uuid;
begin
 select * into st from public.enrollment_students where id = p_student;
 if st.id is null then raise exception 'Student not found' using errcode = 'P0002'; end if;
 select * into i from public.course_intakes where id = p_intake;
 select * into c from public.cms_courses where id = i.course_id;
 -- STAFF-PLACED-ACTIVE: the student's own open staff draft without a course takes this course (no second draft)
 select a.id into v_app from public.enrollment_applications a
  where a.student_id = st.id and a.status = 'draft' and a.submitted_at is null
    and coalesce(a.source, '') in ('axcelerate', 'direct enrolment')
    and not exists (select 1 from public.enrollment_application_courses ac where ac.application_id = a.id)
  order by (a.source = 'axcelerate') desc, a.created_at desc limit 1;
 if v_app is null then
  insert into public.enrollment_applications(agency_id, student_id, student_name, student_email, tenant_id, status, source, data)
  values (st.agency_id, st.id, coalesce(st.full_name, ''), coalesce(st.email, ''), st.tenant_id, 'draft', 'direct enrolment', jsonb_build_object('source', 'direct enrolment'))
  returning id into v_app;
 end if;
 perform set_config('portal.draft_command', v_app::text, true);
 insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, variant, intake_id)
 values (v_app, c.id, coalesce(c.code, ''), coalesce(c.name, ''), coalesce(btrim(c.variant_label), ''),
  case when i.id in (select public.course_intake_offered(c.id)) then i.id end);
 perform set_config('portal.draft_command', '', true);
 return v_app;
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_sync_application(p_application uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cmd text;
begin
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): an application Awaiting induction becomes Active only once its induction is recorded; no configurable value.
  if exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status in ('enrolled', 'awaiting_induction'))
     and not public.qualification_waits_induction(p_application)
     -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): only a running Qualification makes the application Active; no configurable value.
     and exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.status in ('active', 'deferred', 'suspended')) then
    perform public.qualification_move_application(p_application, 'active', 'Qualification In Progress');
  -- STAFF-PLACED-ACTIVE: a staff draft placed by CMS staff follows its running Qualification to Active
  -- rule-policy: technical staff-placed-active 2026-12-13 owner (STAFF-PLACED-ACTIVE): staff draft -> Active with its running Qualification; the AVETMISS submit check still applies; no configurable value.
  elsif public.cms_is_staff() and public.portal_student_id() is null
     and exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status = 'draft'
                  and coalesce(a.source, '') in ('axcelerate', 'direct enrolment'))
     and exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.status in ('active', 'deferred', 'suspended')) then
    v_cmd := current_setting('portal.status_command', true);
    begin
      perform set_config('portal.status_command', p_application::text, true);
      update public.enrollment_applications set submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, auth.uid())
       where id = p_application and status = 'draft';
      perform public.qualification_move_application(p_application, 'active', 'Placed by staff (direct enrolment)');
    exception when check_violation then
      null; -- AVETMISS details missing: the application stays a draft; the placement itself stands
    end;
    perform set_config('portal.status_command', coalesce(v_cmd, ''), true);
  end if;
end $function$;
