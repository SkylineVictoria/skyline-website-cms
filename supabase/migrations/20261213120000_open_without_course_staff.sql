-- OPEN-WITHOUT-COURSE-STAFF (owner, 2026-12-13: "Don't stop to make it active after wizard is finished"; chosen: drop the rule):
-- replaces COURSE-NEEDS-STAFF (20261210160000) points 2-4. Since BATCH-AT-FIRST-STUDENT (2026-12-11) the trainer and room are picked when
-- the first student is placed in a batch (each batch still needs its own active trainer and room, BATCH-NEEDS-STAFF, unchanged), so a
-- course no longer needs a course-level trainer / room before it takes students:
--   1. course_enrolment_guard: no refusal for a course without an active trainer / room; only the Admin's own pauses hold students back.
--   2. course_enrolment_reopen: Open is no longer refused for a missing trainer / room.
--   3. course_enrolment_reopen_due: the daily reopen no longer skips such courses.
--   4. The automatic pauses stop: the triggers that paused a course when its trainers, rooms, a staff member's status or a room changed
--      are dropped; course_staff_pause stays (unused) and course_staff_gap stays (screens may still show the hint).
--   5. Automatic staff pauses still open (paused_by null, reason = the gap text) are reopened and audited (hosted had none on 2026-12-13).
-- ACTIVE-ONLY (point 5 of 20261210160000: inactive trainers / rooms refused on classes, batches, runs) is unchanged.
-- rule-policy: technical open-without-course-staff 2026-12-13 owner (OPEN-WITHOUT-COURSE-STAFF): enrolments do not need a course-level trainer or room; no configurable value.

create or replace function public.course_enrolment_guard(p_course text, p_calendar text, p_student uuid, p_application uuid, p_action text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_course text := coalesce(public.course_resolve_id(p_course), p_course); p public.course_enrolment_pauses; v_ov text; v_key text;
begin
  p := public.course_enrolment_pause_of(v_course, p_calendar);
  if p.id is null then return; end if;
  -- a student with a Qualification on the course is not new
  if p_student is not null and exists (select 1 from public.intake_enrolments e where e.student_id = p_student and e.course_id = v_course and e.archived_at is null) then return; end if;
  -- an application submitted before the pause carries on
  if p_application is not null and exists (select 1 from public.enrollment_applications a where a.id = p_application and a.submitted_at < p.paused_at) then return; end if;
  if p_application is null and p_student is not null and exists (select 1 from public.enrollment_applications a join public.enrollment_application_courses k on k.application_id = a.id
       where a.student_id = p_student and k.course_id = v_course and a.submitted_at < p.paused_at) then return; end if;
  v_ov := nullif(btrim(coalesce(current_setting('lms.enrolment_override', true), '')), '');
  if v_ov is not null then
    if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can enrol anyway while enrolments are paused.' using errcode = '42501'; end if;
    v_key := concat_ws(':', v_course, p.calendar, p_student, p_application);
    if position(v_key in coalesce(current_setting('lms.enrolment_override_logged', true), '')) = 0 then
      perform public.lms_audit('enrolment_pause_override', 'course', v_course, v_ov, null,
        jsonb_build_object('action', p_action, 'calendar', p.calendar, 'studentId', p_student, 'applicationId', p_application, 'pauseReason', p.reason));
      perform set_config('lms.enrolment_override_logged', coalesce(current_setting('lms.enrolment_override_logged', true), '') || '|' || v_key, true);
    end if;
    return;
  end if;
  raise exception '%', 'Not taking new enrolments right now (' || case p.calendar when 'voe' then 'VoE' else 'CoE' end || ')' || coalesce(': ' || p.reason, '') || '.'
    using errcode = 'P0001', hint = 'enrolment_paused',
      detail = jsonb_build_object('courseId', v_course, 'calendar', p.calendar, 'reason', p.reason, 'reopenOn', p.reopen_on, 'pausedAt', p.paused_at, 'action', p_action)::text;
end $$;

create or replace function public.course_enrolment_reopen(p_course text, p_calendar text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_course text := public.course_resolve_id(p_course); r record;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can open enrolments.' using errcode = '42501'; end if;
  if v_course is null then raise exception 'Course not found' using errcode = 'P0002'; end if;
  if lower(coalesce(p_calendar, '')) not in ('coe', 'voe', 'both') then raise exception 'Choose CoE, VoE or both.' using errcode = '22023'; end if;
  for r in update public.course_enrolment_pauses p set reopened_at = now(), reopened_by = auth.uid()
     where p.course_id = v_course and p.reopened_at is null and (lower(p_calendar) = 'both' or p.calendar = lower(p_calendar)) returning p.calendar, p.reason loop
    perform public.lms_audit('enrolment_reopened', 'course', v_course, null, jsonb_build_object('calendar', r.calendar, 'reason', r.reason), jsonb_build_object('calendar', r.calendar, 'automatic', false));
  end loop;
  return public.course_enrolment_state(v_course);
end $$;

create or replace function public.course_enrolment_reopen_due()
returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in update public.course_enrolment_pauses p set reopened_at = now(), reopened_by = null
     where p.reopened_at is null and p.reopen_on is not null and p.reopen_on <= public.course_enrolment_today()
     returning p.course_id, p.calendar, p.reason, p.reopen_on loop
    insert into public.lms_audit_log(action, entity, entity_id, reason, before, after)
      values ('enrolment_reopened', 'course', r.course_id, 'Reopen date reached', jsonb_build_object('calendar', r.calendar, 'reason', r.reason),
              jsonb_build_object('calendar', r.calendar, 'automatic', true, 'reopenOn', r.reopen_on));
    n := n + 1;
  end loop;
  return n;
end $$;

drop trigger if exists course_trainers_needs_staff on public.course_trainers;
drop trigger if exists course_default_rooms_needs_staff on public.course_default_rooms;
drop trigger if exists staff_profiles_needs_staff on hr.staff_profiles;
drop trigger if exists classrooms_needs_staff on public.classrooms;

do $$
declare r record;
begin
  for r in update public.course_enrolment_pauses p set reopened_at = now(), reopened_by = null
     where p.reopened_at is null and p.paused_by is null
       and p.reason in (public.course_staff_gap_text('trainer'), public.course_staff_gap_text('room'))
     returning p.course_id, p.calendar, p.reason loop
    insert into public.lms_audit_log(action, entity, entity_id, reason, before, after)
      values ('enrolment_reopened', 'course', r.course_id, 'Course trainer and room no longer needed (OPEN-WITHOUT-COURSE-STAFF)',
              jsonb_build_object('calendar', r.calendar, 'reason', r.reason), jsonb_build_object('calendar', r.calendar, 'automatic', true));
  end loop;
end $$;
