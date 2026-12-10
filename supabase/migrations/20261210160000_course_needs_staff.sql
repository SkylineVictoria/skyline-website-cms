-- COURSE-NEEDS-STAFF (owner, 2026-12-10: "If there is not any active trainer or the room has gone inactive we have to pause this course,
-- and at the time of enrolment we must have an active room and an active trainer, at least one"):
--   1. course_staff_gap(course): 'trainer' when no active staff member is a confirmed trainer of the course (course_trainers), 'room' when
--      none of its rooms (course_default_rooms) is active; null when it has both.
--   2. course_staff_pause(course): a course with a gap has both sides paused (a pause row per open side, paused_by null, the reason says
--      what is missing; audited 'enrolment_paused' with automatic = true). Run by triggers when a course's trainers or rooms change, when a
--      staff member's status changes and when a room is made inactive; and once now for every course.
--   3. course_enrolment_reopen refuses while the course has a gap (hint 'needs_staff'); the daily reopen job skips such courses.
--   4. course_enrolment_guard refuses a new student on a course with a gap, with no Admin override (hint 'enrolment_paused', so every
--      screen shows the message it already shows for a paused course). Students with a Qualification on the course carry on.
--   5. ACTIVE-ONLY (owner, 2026-12-10: "a trainer can only be assigned when he is active and teaches this subject, in all other cases he is
--      not allowed; only active rooms can be allocated; a room that goes inactive must be gone from the class and be reassigned"): a room
--      that is not active, or a trainer whose staff status is not active, is refused (23514) when newly put on an upcoming class, a batch,
--      a unit run, a weekly timetable, a PreReq class or a master week. The course check (a confirmed trainer of the course) stays as it is
--      (zzz_course_trainer_only); taking inactive ones out stays INACTIVE-PULLED's (20261209420000). Rows already there are not re-checked.
-- Applies from now on; nothing else is rewritten.
-- rule-policy: technical course-needs-staff 2026-12-10 owner (COURSE-NEEDS-STAFF): a course takes new students only with an active trainer and an active room; no configurable value.

-- ---------------------------------------------------------------- 1. the gap
create or replace function public.course_staff_gap(p_course text)
returns text
language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from public.course_trainers t join hr.staff_profiles s on s.id = t.staff_id
                      where t.course_id = p_course and t.status = 'confirmed' and s.status = 'active') then 'trainer'
    when not exists (select 1 from public.course_default_rooms r join public.classrooms k on k.id = r.room_id
                      where r.course_id = p_course and k.is_active) then 'room'
  end
$$;
revoke all on function public.course_staff_gap(text) from public, anon;
grant execute on function public.course_staff_gap(text) to authenticated;

create or replace function public.course_staff_gap_text(p_gap text)
returns text
language sql immutable set search_path = public as $$
  select case p_gap when 'trainer' then 'No active trainer on this course' when 'room' then 'No active room on this course' end
$$;
revoke all on function public.course_staff_gap_text(text) from public, anon;
grant execute on function public.course_staff_gap_text(text) to authenticated;

-- ---------------------------------------------------------------- 2. the automatic pause
create or replace function public.course_staff_pause(p_course text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_gap text; v_reason text; v_side text;
begin
  if p_course is null or not exists (select 1 from public.cms_courses where id = p_course) then return; end if;
  v_gap := public.course_staff_gap(p_course);
  if v_gap is null then return; end if;
  v_reason := public.course_staff_gap_text(v_gap);
  foreach v_side in array array['coe', 'voe'] loop
    if not exists (select 1 from public.course_enrolment_pauses p where p.course_id = p_course and p.calendar = v_side and p.reopened_at is null) then
      insert into public.course_enrolment_pauses(course_id, calendar, paused_by, reason) values (p_course, v_side, null, v_reason);
      insert into public.lms_audit_log(action, entity, entity_id, reason, before, after)
        values ('enrolment_paused', 'course', p_course, v_reason, null, jsonb_build_object('calendar', v_side, 'automatic', true, 'missing', v_gap));
    end if;
  end loop;
end $$;
revoke all on function public.course_staff_pause(text) from public, anon, authenticated;

create or replace function public.course_staff_pause_course_row() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.course_staff_pause(old.course_id); end if;
  if tg_op = 'UPDATE' and new.course_id is distinct from old.course_id then perform public.course_staff_pause(new.course_id); end if;
  return null;
end $$;
revoke all on function public.course_staff_pause_course_row() from public, anon, authenticated;

drop trigger if exists course_trainers_needs_staff on public.course_trainers;
create trigger course_trainers_needs_staff after update or delete on public.course_trainers
  for each row execute function public.course_staff_pause_course_row();
drop trigger if exists course_default_rooms_needs_staff on public.course_default_rooms;
create trigger course_default_rooms_needs_staff after update or delete on public.course_default_rooms
  for each row execute function public.course_staff_pause_course_row();

create or replace function public.course_staff_pause_staff_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_course text;
begin
  if new.status is distinct from old.status and old.status = 'active' then
    for v_course in select distinct t.course_id from public.course_trainers t where t.staff_id = new.id and t.status = 'confirmed' loop
      perform public.course_staff_pause(v_course);
    end loop;
  end if;
  return null;
end $$;
revoke all on function public.course_staff_pause_staff_row() from public, anon, authenticated;
drop trigger if exists staff_profiles_needs_staff on hr.staff_profiles;
create trigger staff_profiles_needs_staff after update of status on hr.staff_profiles
  for each row execute function public.course_staff_pause_staff_row();

create or replace function public.course_staff_pause_room_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_course text;
begin
  if old.is_active and not new.is_active then
    for v_course in select distinct r.course_id from public.course_default_rooms r where r.room_id = new.id loop
      perform public.course_staff_pause(v_course);
    end loop;
  end if;
  return null;
end $$;
revoke all on function public.course_staff_pause_room_row() from public, anon, authenticated;
drop trigger if exists classrooms_needs_staff on public.classrooms;
create trigger classrooms_needs_staff after update of is_active on public.classrooms
  for each row execute function public.course_staff_pause_room_row();

-- ---------------------------------------------------------------- 3. Open refused while something is missing
create or replace function public.course_enrolment_reopen(p_course text, p_calendar text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_course text := public.course_resolve_id(p_course); r record; v_gap text;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can open enrolments.' using errcode = '42501'; end if;
  if v_course is null then raise exception 'Course not found' using errcode = 'P0002'; end if;
  if lower(coalesce(p_calendar, '')) not in ('coe', 'voe', 'both') then raise exception 'Choose CoE, VoE or both.' using errcode = '22023'; end if;
  v_gap := public.course_staff_gap(v_course);
  if v_gap is not null then
    raise exception '%', 'Enrolments stay paused: ' || lower(public.course_staff_gap_text(v_gap)) || '. Add an active ' || v_gap || ' to the course first.'
      using errcode = 'P0001', hint = 'needs_staff';
  end if;
  for r in update public.course_enrolment_pauses p set reopened_at = now(), reopened_by = auth.uid()
     where p.course_id = v_course and p.reopened_at is null and (lower(p_calendar) = 'both' or p.calendar = lower(p_calendar)) returning p.calendar, p.reason loop
    perform public.lms_audit('enrolment_reopened', 'course', v_course, null, jsonb_build_object('calendar', r.calendar, 'reason', r.reason), jsonb_build_object('calendar', r.calendar, 'automatic', false));
  end loop;
  return public.course_enrolment_state(v_course);
end $$;
revoke all on function public.course_enrolment_reopen(text, text) from public, anon;
grant execute on function public.course_enrolment_reopen(text, text) to authenticated;

create or replace function public.course_enrolment_reopen_due()
returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in update public.course_enrolment_pauses p set reopened_at = now(), reopened_by = null
     where p.reopened_at is null and p.reopen_on is not null and p.reopen_on <= public.course_enrolment_today()
       and public.course_staff_gap(p.course_id) is null returning p.course_id, p.calendar, p.reason, p.reopen_on loop
    insert into public.lms_audit_log(action, entity, entity_id, reason, before, after)
      values ('enrolment_reopened', 'course', r.course_id, 'Reopen date reached', jsonb_build_object('calendar', r.calendar, 'reason', r.reason),
              jsonb_build_object('calendar', r.calendar, 'automatic', true, 'reopenOn', r.reopen_on));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.course_enrolment_reopen_due() from public, anon, authenticated;

-- ---------------------------------------------------------------- 4. the guard for new students
create or replace function public.course_enrolment_guard(p_course text, p_calendar text, p_student uuid, p_application uuid, p_action text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_course text := coalesce(public.course_resolve_id(p_course), p_course); p public.course_enrolment_pauses; v_ov text; v_key text; v_gap text;
begin
  p := public.course_enrolment_pause_of(v_course, p_calendar);
  v_gap := public.course_staff_gap(v_course);
  if p.id is null and v_gap is null then return; end if;
  -- a student with a Qualification on the course is not new
  if p_student is not null and exists (select 1 from public.intake_enrolments e where e.student_id = p_student and e.course_id = v_course and e.archived_at is null) then return; end if;
  -- COURSE-NEEDS-STAFF: no active trainer / room = no new student, whatever the pause or override says
  if v_gap is not null then
    raise exception '%', 'Not taking new enrolments right now: ' || lower(public.course_staff_gap_text(v_gap)) || '.'
      using errcode = 'P0001', hint = 'enrolment_paused',
        detail = jsonb_build_object('courseId', v_course, 'calendar', lower(p_calendar), 'reason', public.course_staff_gap_text(v_gap), 'missing', v_gap, 'action', p_action)::text;
  end if;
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
revoke all on function public.course_enrolment_guard(text, text, uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 5. once now: every course without an active trainer or room is paused
do $$
declare v_course text;
begin
  for v_course in select id from public.cms_courses loop perform public.course_staff_pause(v_course); end loop;
end $$;

-- ---------------------------------------------------------------- 6. ACTIVE-ONLY: no inactive room or trainer put on anything upcoming
create or replace function public.active_resource_guard() returns trigger
language plpgsql security definer set search_path = public, hr as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  rc text := nullif(tg_argv[0], ''); tc text := nullif(tg_argv[1], ''); v uuid; v_name text;
begin
  if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return new; end if;
  -- past classes keep what they had (corrections to history are not refused)
  if n ? 'session_date' and (n->>'session_date')::date < (now() at time zone 'Australia/Melbourne')::date then return new; end if;
  if rc is not null then
    v := (n->>rc)::uuid;
    if v is not null and (o is null or v is distinct from (o->>rc)::uuid) and not exists (select 1 from public.classrooms k where k.id = v and k.is_active) then
      select k.name into v_name from public.classrooms k where k.id = v;
      raise exception '%', coalesce(v_name, 'This room') || ' is inactive: choose an active room.' using errcode = '23514', hint = 'room_inactive';
    end if;
  end if;
  if tc is not null then
    v := (n->>tc)::uuid;
    -- rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value.
    if v is not null and (o is null or v is distinct from (o->>tc)::uuid) and not exists (select 1 from hr.staff_profiles s where s.id = v and s.status = 'active') then
      select nullif(concat_ws(' ', s.first_name, s.last_name), '') into v_name from hr.staff_profiles s where s.id = v;
      raise exception '%', coalesce(v_name, 'This trainer') || ' is not active: only active trainers can be put on classes and batches.' using errcode = '23514', hint = 'trainer_inactive';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.active_resource_guard() from public, anon, authenticated;

do $$
declare t record; cols text;
begin
  for t in select * from (values
      ('class_sessions', 'room_id', 'trainer_id'), ('intake_batches', 'room_id', 'default_trainer_id'), ('intake_batch_units', 'classroom_id', 'trainer_id'),
      ('intake_class_times', 'room_id', 'trainer_id'), ('batch_week_times', 'room_id', 'trainer_id'), ('course_master_weeks', 'room_id', 'trainer_id'),
      ('prereq_classes', 'room_id', 'trainer_id'), ('prereq_class_times', 'room_id', ''), ('course_default_rooms', 'room_id', '')) x(tbl, rc, tc) loop
    cols := concat_ws(', ', t.rc, nullif(t.tc, ''));
    execute format('drop trigger if exists zzy_active_resource on public.%I', t.tbl);
    execute format('create trigger zzy_active_resource before insert or update of %s on public.%I for each row execute function public.active_resource_guard(%L, %L)', cols, t.tbl, t.rc, t.tc);
  end loop;
end $$;

-- ---------------------------------------------------------------- 7. PREREQ-REQUIRED (owner, 2026-12-10: "if training.gov.au says prereq,
-- we must finish the prereq; it can't go further and we can't give this option to the user"): the PREREQ-BATCH-OFF switch (20261209373000)
-- is withdrawn. No course keeps it on (every course's flag back to off; none was on when this was written), and course_prereq_batch_set
-- refuses to switch it on. The column stays (history: who and when).
-- rule-policy: technical prereq-required 2026-12-10 owner (PREREQ-REQUIRED): a course whose units list a prerequisite always has its PreReq batch; no configurable value.
update public.cms_courses set prereq_batch_off = false where prereq_batch_off;
create or replace function public.course_prereq_batch_set(p_course text, p_off boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
begin
 if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then
  raise exception 'Only an Admin or RTO Manager can change this.' using errcode = '42501';
 end if;
 if coalesce(p_off, false) then
  raise exception 'A course whose units list a prerequisite on training.gov.au always has its PreReq batch.' using errcode = '23514';
 end if;
 update public.cms_courses set prereq_batch_off = false, prereq_batch_off_by = auth.uid(), prereq_batch_off_at = now() where id = p_course;
 if not found then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object('courseId', p_course, 'prereqBatchOff', false);
end $function$;
revoke all on function public.course_prereq_batch_set(text, boolean) from public, anon;
grant execute on function public.course_prereq_batch_set(text, boolean) to authenticated;

-- ---------------------------------------------------------------- 8. TUITION-BEFORE-LIVE (owner, 2026-12-10: "without tuition fees a course
-- can't get activated"): a course is made Active or Published only with a tuition fee above $0 (a course_fee_items 'tuition' line of the
-- course or of one of its intakes). Refused with 23514 and the message (course_go_live lists it with what else is missing); a course
-- inserted as Active / Published without one (an import) is stored as Draft and inactive, like COURSE-NEEDS-INTAKE. Courses already active
-- are not changed.
-- rule-policy: technical tuition-before-live 2026-12-10 owner (TUITION-BEFORE-LIVE): a course goes live only with a tuition fee; no configurable value.
create or replace function public.cms_course_needs_tuition() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not (new.status = 'Published' and (tg_op = 'INSERT' or old.status is distinct from 'Published'))
     and not (new.is_active and (tg_op = 'INSERT' or not coalesce(old.is_active, false))) then
    return new;
  end if;
  if exists (select 1 from public.course_fee_items f where f.course_id = new.id and f.item_type = 'tuition' and f.amount_cents > 0) then return new; end if;
  if tg_op = 'INSERT' then new.status := 'Draft'; new.is_active := false; return new; end if;
  raise exception '% cannot be published or made active: set its tuition fee first (Course › Fees).', coalesce(nullif(new.code, ''), 'This course')
    using errcode = '23514';
end $$;
revoke all on function public.cms_course_needs_tuition() from public, anon, authenticated;
drop trigger if exists cms_courses_needs_tuition on public.cms_courses;
create trigger cms_courses_needs_tuition before insert or update of status, is_active on public.cms_courses
  for each row execute function public.cms_course_needs_tuition();
