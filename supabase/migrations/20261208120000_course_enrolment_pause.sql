-- COURSE-ENROLMENT-PAUSE (owner, 2026-12-08): an Admin stops new students enrolling in a course, per CoE / VoE side, and opens it
-- again (by hand or on a "reopen on" date). Not the course status: cms_courses.status / is_active are untouched. Applies from now on
-- (existing rows are test data, no backfill).
-- A "new student" is one with no Qualification (intake_enrolments row) on the course whose application was not submitted before the
-- pause. New students are refused at: application submit, offer letter, CoE / VoE issue and a new Qualification (Enrol in batch makes
-- it through rto_admin 'enrol'). Students with a Qualification (running, deferred, suspended, returning, waiting for the PreReq),
-- catch-ups and batch moves are not affected. An Admin may go ahead with a reason (p_override_reason, audited
-- 'enrolment_pause_override'); RTO Managers cannot.
-- rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): an Admin's on / off switch per course side; no configurable value.

-- ---------------------------------------------------------------- 1. pauses
create table if not exists public.course_enrolment_pauses (
  id uuid primary key default gen_random_uuid(),
  course_id text not null references public.cms_courses(id) on delete cascade,
  calendar text not null check (calendar in ('coe', 'voe')),
  paused_at timestamptz not null default now(),
  paused_by uuid,
  reason text,
  reopen_on date,
  reopened_at timestamptz,
  reopened_by uuid
);
create unique index if not exists course_enrolment_pauses_open on public.course_enrolment_pauses(course_id, calendar) where reopened_at is null;
alter table public.course_enrolment_pauses enable row level security;
drop policy if exists course_enrolment_pauses_read on public.course_enrolment_pauses;
create policy course_enrolment_pauses_read on public.course_enrolment_pauses for select to authenticated
  using (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false));
revoke all on public.course_enrolment_pauses from anon, authenticated;
grant select on public.course_enrolment_pauses to authenticated;

create or replace function public.course_enrolment_today() returns date
language sql stable set search_path = public as $$ select (now() at time zone 'Australia/Melbourne')::date $$;

-- the open pause of a side; for an unknown side (null) only when both sides are paused (the latest of the two)
create or replace function public.course_enrolment_pause_of(p_course text, p_calendar text)
returns public.course_enrolment_pauses
language sql stable security definer set search_path = public as $$
  select p.* from public.course_enrolment_pauses p
  where p.course_id = coalesce(public.course_resolve_id(p_course), p_course) and p.reopened_at is null
    and (case when lower(coalesce(p_calendar, '')) in ('coe', 'voe') then p.calendar = lower(p_calendar)
              else (select count(*) from public.course_enrolment_pauses q where q.course_id = p.course_id and q.reopened_at is null) = 2 end)
  order by p.paused_at desc limit 1
$$;
revoke all on function public.course_enrolment_pause_of(text, text) from public, anon, authenticated;

-- 2. open = no open pause on that side ('both' / unknown side: open unless both sides are paused)
create or replace function public.course_enrolment_open(p_course text, p_calendar text)
returns boolean
language sql stable security definer set search_path = public as $$
  select (public.course_enrolment_pause_of(p_course, p_calendar)).id is null
$$;
revoke all on function public.course_enrolment_open(text, text) from public;
grant execute on function public.course_enrolment_open(text, text) to anon, authenticated;

create or replace function public.course_enrolment_state(p_course text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_object_agg(s.k, jsonb_build_object('open', p.id is null, 'reason', p.reason, 'reopenOn', p.reopen_on, 'pausedAt', p.paused_at))
  from (values ('coe'), ('voe')) s(k)
  left join public.course_enrolment_pauses p on p.course_id = coalesce(public.course_resolve_id(p_course), p_course) and p.calendar = s.k and p.reopened_at is null
$$;
revoke all on function public.course_enrolment_state(text) from public, anon;
grant execute on function public.course_enrolment_state(text) to authenticated;

-- ---------------------------------------------------------------- 3. pause / reopen (Admin only)
create or replace function public.course_enrolment_pause(p_course text, p_calendar text, p_reason text default null, p_reopen_on date default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_course text := public.course_resolve_id(p_course); v_side text; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can pause enrolments.' using errcode = '42501'; end if;
  if v_course is null or not exists (select 1 from public.cms_courses c where c.id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
  if lower(coalesce(p_calendar, '')) not in ('coe', 'voe', 'both') then raise exception 'Choose CoE, VoE or both.' using errcode = '22023'; end if;
  if p_reopen_on is not null and p_reopen_on <= public.course_enrolment_today() then raise exception 'The reopen date must be after today.' using errcode = '22023'; end if;
  for v_side in select x from unnest(case when lower(p_calendar) = 'both' then array['coe', 'voe'] else array[lower(p_calendar)] end) x loop
    if exists (select 1 from public.course_enrolment_pauses p where p.course_id = v_course and p.calendar = v_side and p.reopened_at is null) then
      update public.course_enrolment_pauses p set reason = v_reason, reopen_on = p_reopen_on
       where p.course_id = v_course and p.calendar = v_side and p.reopened_at is null;
    else
      insert into public.course_enrolment_pauses(course_id, calendar, paused_by, reason, reopen_on) values (v_course, v_side, auth.uid(), v_reason, p_reopen_on);
    end if;
    perform public.lms_audit('enrolment_paused', 'course', v_course, v_reason, null, jsonb_build_object('calendar', v_side, 'reopenOn', p_reopen_on));
  end loop;
  return public.course_enrolment_state(v_course);
end $$;
revoke all on function public.course_enrolment_pause(text, text, text, date) from public, anon;
grant execute on function public.course_enrolment_pause(text, text, text, date) to authenticated;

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
revoke all on function public.course_enrolment_reopen(text, text) from public, anon;
grant execute on function public.course_enrolment_reopen(text, text) to authenticated;

-- 4. the daily job: pauses whose reopen date has come are opened (reopened_by null = automatic)
create or replace function public.course_enrolment_reopen_due()
returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in update public.course_enrolment_pauses p set reopened_at = now(), reopened_by = null
     where p.reopened_at is null and p.reopen_on is not null and p.reopen_on <= public.course_enrolment_today() returning p.course_id, p.calendar, p.reason, p.reopen_on loop
    insert into public.lms_audit_log(action, entity, entity_id, reason, before, after)
      values ('enrolment_reopened', 'course', r.course_id, 'Reopen date reached', jsonb_build_object('calendar', r.calendar, 'reason', r.reason),
              jsonb_build_object('calendar', r.calendar, 'automatic', true, 'reopenOn', r.reopen_on));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.course_enrolment_reopen_due() from public, anon, authenticated;

-- 00:10 Melbourne: 13:10 UTC in daylight saving, 14:10 UTC otherwise; running at both is harmless (only due dates reopen)
do $$
begin
  if exists (select 1 from cron.job where jobname = 'course-enrolment-reopen') then perform cron.unschedule('course-enrolment-reopen'); end if;
  perform cron.schedule('course-enrolment-reopen', '10 13,14 * * *', 'select public.course_enrolment_reopen_due()');
end $$;

-- ---------------------------------------------------------------- 5/6. the guard for new students, with the Admin override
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
revoke all on function public.course_enrolment_guard(text, text, uuid, uuid, text) from public, anon, authenticated;

-- every course of an application, on its side (the chosen intake's study load; unknown side: only when both sides are paused)
create or replace function public.course_enrolment_guard_application(p_application uuid, p_action text)
returns void
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; k record;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found then return; end if;
  for k in select c.course_id, lower(i.study_load) side from public.enrollment_application_courses c left join public.course_intakes i on i.id = c.intake_id
     where c.application_id = a.id and c.course_id is not null loop
    perform public.course_enrolment_guard(k.course_id, k.side, a.student_id, a.id, p_action);
  end loop;
end $$;
revoke all on function public.course_enrolment_guard_application(uuid, text) from public, anon, authenticated;

-- application submit (portal submit / admin create): the first time submitted_at is set
create or replace function public.enrolment_pause_application_submit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.submitted_at is not null and (tg_op = 'INSERT' or old.submitted_at is null) then
    perform public.course_enrolment_guard_application(new.id, 'application_submit');
  end if;
  return new;
end $$;
drop trigger if exists a000_enrolment_pause_submit on public.enrollment_applications;
create trigger a000_enrolment_pause_submit before insert or update of submitted_at on public.enrollment_applications
  for each row execute function public.enrolment_pause_application_submit();

-- a course added to an application that is already submitted
create or replace function public.enrolment_pause_application_course() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications;
begin
  select * into a from public.enrollment_applications where id = new.application_id;
  if found and a.submitted_at is not null and new.course_id is not null then
    perform public.course_enrolment_guard(new.course_id, (select lower(i.study_load) from public.course_intakes i where i.id = new.intake_id), a.student_id, a.id, 'application_course');
  end if;
  return new;
end $$;
drop trigger if exists a000_enrolment_pause_course on public.enrollment_application_courses;
create trigger a000_enrolment_pause_course before insert or update of course_id, intake_id on public.enrollment_application_courses
  for each row execute function public.enrolment_pause_application_course();

-- a new Qualification (Enrol in batch via rto_admin 'enrol', Enrolled application, ...); a returning student continues theirs.
-- System writes (no signed-in user: imports, jobs) are not affected.
create or replace function public.enrolment_pause_new_qualification() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.continues_enrolment_id is null and new.course_id is not null and new.archived_at is null then
    perform public.course_enrolment_guard(new.course_id, (select lower(i.study_load) from public.course_intakes i where i.id = new.intake_id),
      new.student_id, new.application_id, 'enrol');
  end if;
  return new;
end $$;
drop trigger if exists zz0_enrolment_pause on public.intake_enrolments;
create trigger zz0_enrolment_pause before insert on public.intake_enrolments for each row execute function public.enrolment_pause_new_qualification();

-- anchored patches of existing functions
create or replace function pg_temp.mig_patch(p_fn regprocedure, p_from text, p_to text, p_count integer default 1)
returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> p_count then raise exception 'ENROLMENT-PAUSE anchor in % found % times, expected %: %', p_fn, n, p_count, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- offer letter and CoE / VoE: after the reviewer check
select pg_temp.mig_patch('public.portal_offer_letter_issue(uuid,text,text,text,uuid,text,text)'::regprocedure,
  E'''Reviewer access required'' using errcode = ''42501''; end if;\r\n if p_source not in',
  E'''Reviewer access required'' using errcode = ''42501''; end if;\r\n perform public.course_enrolment_guard_application(a.id, ''offer_letter''); -- COURSE-ENROLMENT-PAUSE\r\n if p_source not in');
select pg_temp.mig_patch('public.issue_coe_voe(uuid,text,text,date,text,text,text,boolean)'::regprocedure,
  E'''Reviewer access required'' using errcode = ''42501''; end if;\n if not exists (select 1 from public.application_status_transitions',
  E'''Reviewer access required'' using errcode = ''42501''; end if;\n perform public.course_enrolment_guard_application(a.id, ''coe_voe''); -- COURSE-ENROLMENT-PAUSE\n if not exists (select 1 from public.application_status_transitions');
select pg_temp.mig_patch('public.portal_coe_voe_issue(uuid,text)'::regprocedure,
  E'  a := public.portal_registration_authority(p_application);\n',
  E'  a := public.portal_registration_authority(p_application);\n  perform public.course_enrolment_guard_application(a.id, ''coe_voe''); -- COURSE-ENROLMENT-PAUSE\n');

-- the same actions with p_override_reason: an Admin's reason lets a new student through (audited)
create or replace function public.portal_offer_letter_issue(p_override_reason text, p_application uuid, p_source text, p_file_name text, p_content_base64 text,
  p_template uuid default null, p_message text default '', p_override_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform set_config('lms.enrolment_override', coalesce(p_override_reason, ''), true);
  v := public.portal_offer_letter_issue(p_application => p_application, p_source => p_source, p_file_name => p_file_name, p_content_base64 => p_content_base64,
    p_template => p_template, p_message => p_message, p_override_note => p_override_note);
  perform set_config('lms.enrolment_override', '', true);
  return v;
end $$;
create or replace function public.issue_coe_voe(p_override_reason text, p_application uuid, p_kind text, p_number text, p_issue_date date, p_file_name text, p_content text,
  p_note text default '', p_notify boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform set_config('lms.enrolment_override', coalesce(p_override_reason, ''), true);
  v := public.issue_coe_voe(p_application => p_application, p_kind => p_kind, p_number => p_number, p_issue_date => p_issue_date, p_file_name => p_file_name,
    p_content => p_content, p_note => p_note, p_notify => p_notify);
  perform set_config('lms.enrolment_override', '', true);
  return v;
end $$;
create or replace function public.portal_coe_voe_issue(p_override_reason text, p_application uuid, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform set_config('lms.enrolment_override', coalesce(p_override_reason, ''), true);
  v := public.portal_coe_voe_issue(p_application => p_application, p_note => p_note);
  perform set_config('lms.enrolment_override', '', true);
  return v;
end $$;
create or replace function public.intake_enrol_student(p_override_reason text, p_group uuid, p_student uuid, p_regular_from date default null, p_prereq_from date default null,
  p_study_reason text default null, p_regular_batch uuid default null, p_prereq_batch uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform set_config('lms.enrolment_override', coalesce(p_override_reason, ''), true);
  v := public.intake_enrol_student(p_group => p_group, p_student => p_student, p_regular_from => p_regular_from, p_prereq_from => p_prereq_from,
    p_study_reason => p_study_reason, p_regular_batch => p_regular_batch, p_prereq_batch => p_prereq_batch);
  perform set_config('lms.enrolment_override', '', true);
  return v;
end $$;
revoke all on function public.portal_offer_letter_issue(text, uuid, text, text, text, uuid, text, text) from public, anon;
revoke all on function public.issue_coe_voe(text, uuid, text, text, date, text, text, text, boolean) from public, anon;
revoke all on function public.portal_coe_voe_issue(text, uuid, text) from public, anon;
revoke all on function public.intake_enrol_student(text, uuid, uuid, date, date, text, uuid, uuid) from public, anon;
grant execute on function public.portal_offer_letter_issue(text, uuid, text, text, text, uuid, text, text) to authenticated;
grant execute on function public.issue_coe_voe(text, uuid, text, text, date, text, text, text, boolean) to authenticated;
grant execute on function public.portal_coe_voe_issue(text, uuid, text) to authenticated;
grant execute on function public.intake_enrol_student(text, uuid, uuid, date, date, text, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- listings for students and agents leave out paused sides
alter function public.course_join_options(text) rename to course_join_options_all;
revoke all on function public.course_join_options_all(text) from public, anon, authenticated;
-- offer letters of existing applications keep every start (not a listing for new students)
select pg_temp.mig_patch('public.application_letter_course(enrollment_application_courses,text,cms_settings,text)'::regprocedure,
  'public.course_join_options(', 'public.course_join_options_all(', (select (length(pg_get_functiondef('public.application_letter_course(enrollment_application_courses,text,cms_settings,text)'::regprocedure))
     - length(replace(pg_get_functiondef('public.application_letter_course(enrollment_application_courses,text,cms_settings,text)'::regprocedure), 'public.course_join_options(', ''))) / length('public.course_join_options(')));
create or replace function public.course_join_options(p_course text)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select coalesce(jsonb_agg(x order by o), '[]'::jsonb)
  from jsonb_array_elements(public.course_join_options_all(p_course)) with ordinality t(x, o)
  where public.course_enrolment_open(p_course, x->>'studyLoad')
$$;
revoke all on function public.course_join_options(text) from public;
grant execute on function public.course_join_options(text) to anon, authenticated;

select pg_temp.mig_patch('public.course_batch_choices(text,text,date)'::regprocedure,
  '    and b.cohort_type = ''regular'' and b.parallel_of is null and b.archived_at is null',
  '    and b.cohort_type = ''regular'' and b.parallel_of is null and b.archived_at is null and public.course_enrolment_open(p_course, coalesce(p_load, ''coe''))');

-- the application form's courses: a fully paused course is listed as unavailable
create or replace function public.portal_course_options()
returns jsonb
language sql stable security definer set search_path = public as $$
 select coalesce(jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code,
   'title', c.name || public.course_variant_suffix(c.name, c.variant_label), 'variant', coalesce(btrim(c.variant_label), ''),
   'enrolment', jsonb_build_object('coe', public.course_enrolment_open(c.id, 'coe'), 'voe', public.course_enrolment_open(c.id, 'voe')),
   'available', public.course_enrolment_open(c.id, null),
   'unavailableReason', case when public.course_enrolment_open(c.id, null) then null else 'Not taking new enrolments right now' end)
   order by c.name, c.variant_label), '[]')
 from public.cms_courses c
 where nullif(btrim(c.name), '') is not null
  -- who may see it: per-tenant access, or single-tenant mode (no tenants set up yet)
  and (
   (c.tenant_id = public.tenant_current()
     and (public.tenant_has_role(c.tenant_id, array['tenant_admin', 'staff']) or public.tenant_agency_access(c.tenant_id, public.portal_agency_id())))
   or (c.tenant_id is null and not exists (select 1 from public.tenants)
     and (public.cms_is_staff() or public.portal_agency_id() is not null))
  )
  -- what is offered: published on the website, or has an open intake in LMS
  and (c.status = 'Published' or not public.rule_bool('admissions.applications_require_published_course', true)) and public.course_has_open_intake(c.id);
$$;

-- an extra batch is not made for a paused side
select pg_temp.mig_patch('public.parallel_batch_auto_create(uuid,text)'::regprocedure,
  E' v_s := public.parallel_week_suggest(p_group, p_type);\n',
  E' if exists (select 1 from public.cohort_groups g where g.id = p_group and not public.course_enrolment_open(g.course_id, lower(g.calendar))) then\n  return jsonb_build_object(''created'', false, ''suggestion'', null, ''reason'', ''Not taking new enrolments right now'');\n end if;\n v_s := public.parallel_week_suggest(p_group, p_type);\n');

-- ---------------------------------------------------------------- 7. the course JSON and the dashboard
select pg_temp.mig_patch('public.rto_course_json(cms_courses)'::regprocedure,
  '''nextIntake'', (select min(i.start_date) from public.course_intakes i where i.course_id = c.id and i.status = ''open'' and i.start_date >= current_date));',
  '''nextIntake'', (select min(i.start_date) from public.course_intakes i where i.course_id = c.id and i.status = ''open'' and i.start_date >= current_date),
  ''enrolment'', public.course_enrolment_state(c.id));');

select pg_temp.mig_patch('public.lms_dashboard()'::regprocedure,
  '    -- ---------------------------------------------------------------- info',
  '    -- ---------------------------------------------------------------- info
    -- COURSE-ENROLMENT-PAUSE: courses an Admin stopped new enrolments for
    select count(distinct p.course_id), coalesce(jsonb_agg(to_jsonb(coalesce(c.code, p.course_id) || '' · '' || case p.calendar when ''voe'' then ''VoE'' else ''CoE'' end) order by c.code, p.calendar), ''[]'')
      into v_n, v_s from public.course_enrolment_pauses p left join public.cms_courses c on c.id = p.course_id where p.reopened_at is null;
    if v_n > 0 then items := items || jsonb_build_object(''key'', ''enrolmentPaused'', ''level'', ''info'', ''count'', v_n, ''title'', ''Courses with enrolments paused'',
      ''detail'', ''No new students until they are opened again.'', ''sample'', v_s, ''action'', ''Open course'', ''to'', ''/admin/lms/courses''); end if;');
