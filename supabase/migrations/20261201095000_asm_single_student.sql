-- ASM-SINGLE-STUDENT + ASM-DATES-OVERRIDE (owner, 2026-12-01: "add a third option to the Assign dialog: A single student (exception)";
-- "start date and end date manually, a manual override: reason required, audited, Admin / RTO Manager only"; "never follow batch date
-- changes"; "late-until = end + 7 days by default (same business rule)"; "assessor: the student's batch trainer if they have one,
-- otherwise pick one"; "if the student is already taking this assessment, don't create a duplicate: offer to change their dates on the
-- existing assignment, saved as the same kind of audited override"; decisions: an override end may be earlier than the class due date;
-- intake trainers don't mark one-student assignments).
-- (1) asm_assignments.only_student_id: a one-student assignment (no unit batch; keeps the student's intake for lists). Only that student
--     is eligible; its assessors are the ones stored on it (asm_assignment_trainers), never the intake's trainers; it never follows the
--     batch or the Master (reassign_rule keep, no unit batch); intake joiners are not told about it.
-- (2) asm_assignment_students.available_from / late_until / dates_override / override_reason: a student's own start, end and late-until
--     on an existing assignment. With dates_override the student's dates are exact (an end earlier than the class is kept); without it
--     an extension is the later of the extension and the assignment's due date (20261201090000, unchanged).
-- (3) asm_available_for / asm_late_until_for: the student's start and late-until, used where a student opens or submits.
-- (4) asm_single_student_options(assessment, query), asm_assign_single_student(data), asm_student_dates_override(data): Admin / RTO
--     Manager, reason required, audited (asm_audit_log); the student is told (held for review while assessment_* is held).
-- Additive; existing assignments and students keep their dates (dates_override false, the new columns empty).

alter table public.asm_assignments add column if not exists only_student_id uuid references public.enrollment_students(id);
comment on column public.asm_assignments.only_student_id is 'ASM-SINGLE-STUDENT: a one-student assignment (manual override; never follows the batch or the Master).';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'asm_assignments_single_no_batch') then
    alter table public.asm_assignments add constraint asm_assignments_single_no_batch check (only_student_id is null or unit_batch_id is null); -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): a one-student assignment has no unit batch; no configurable value.
  end if;
end $$;
drop index if exists public.asm_assignments_version_intake_key;
create unique index asm_assignments_version_intake_key on public.asm_assignments (version_id, intake_id) where unit_batch_id is null and only_student_id is null;
create unique index if not exists asm_assignments_version_single_key on public.asm_assignments (version_id, only_student_id) where only_student_id is not null and status <> 'cancelled'; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): one live one-student assignment per student and version; no configurable value.

alter table public.asm_assignment_students add column if not exists available_from timestamptz;
alter table public.asm_assignment_students add column if not exists late_until timestamptz;
alter table public.asm_assignment_students add column if not exists dates_override boolean not null default false; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT / ASM-DATES-OVERRIDE (owner 2026-12-01): manual one-student exception and date override; no configurable value.
alter table public.asm_assignment_students add column if not exists override_reason text;
comment on column public.asm_assignment_students.dates_override is 'ASM-DATES-OVERRIDE: the student''s own start, end and late-until are exact (audited manual override).';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'asm_assignment_students_start_before_due') then
    alter table public.asm_assignment_students add constraint asm_assignment_students_start_before_due check (available_from is null or due_at is null or due_at >= available_from);
  end if;
end $$;

-- (2) + (3) the student's dates
create or replace function public.asm_due_for(p_assignment uuid, p_student uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
 select coalesce((select case when s.dates_override then s.due_at else greatest(s.due_at, a.due_at) end
                    from public.asm_assignment_students s where s.assignment_id = p_assignment and s.student_id = p_student), a.due_at) -- rule-policy: technical asm-dates-override ASM-DATES-OVERRIDE (owner 2026-12-01): an override is exact, an extension is the later date; no configurable value.
 from public.asm_assignments a where a.id = p_assignment;
$$;
create or replace function public.asm_available_for(p_assignment uuid, p_student uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
 select coalesce((select s.available_from from public.asm_assignment_students s where s.assignment_id = p_assignment and s.student_id = p_student and s.dates_override), a.available_from)
 from public.asm_assignments a where a.id = p_assignment;
$$;
create or replace function public.asm_late_until_for(p_assignment uuid, p_student uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
 select case when exists (select 1 from public.asm_assignment_students s where s.assignment_id = p_assignment and s.student_id = p_student and s.dates_override)
   then (select s.late_until from public.asm_assignment_students s where s.assignment_id = p_assignment and s.student_id = p_student) else a.late_until end
 from public.asm_assignments a where a.id = p_assignment;
$$;
create or replace function public.asm_student_end(p_assignment uuid, p_student uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
 select greatest(public.asm_due_for(p_assignment, p_student), public.asm_late_until_for(p_assignment, p_student));
$$;
revoke all on function public.asm_available_for(uuid, uuid) from public, anon;
revoke all on function public.asm_late_until_for(uuid, uuid) from public, anon;
grant execute on function public.asm_available_for(uuid, uuid) to authenticated;
grant execute on function public.asm_late_until_for(uuid, uuid) to authenticated;

-- (1) who takes it: a one-student assignment is that student only
create or replace function public.asm_assignment_eligible(p_assignment uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
 select e.student_id from public.asm_assignments a join public.intake_enrolments e on e.intake_id = a.intake_id and e.status = 'active' -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): intake students, unless the assignment is for one student; no configurable value.
 where a.id = p_assignment and a.status <> 'cancelled' and a.unit_batch_id is null and a.only_student_id is null -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): intake students, unless the assignment is for one student; no configurable value.
   and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = e.student_id and s.excluded)
 union
 -- ASM-COMPLETED-ELIGIBLE (owner 2026-12-01): a completed allocation (the unit signed off) keeps the student's assessments visible
 select e.student_id from public.asm_assignments a
   join public.batch_allocations ba on ba.batch_id = a.unit_batch_id and ba.allocation_status in ('active', 'completed') -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
   join public.intake_enrolments e on e.id = ba.enrolment_id and e.status in ('active', 'completed') -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
 where a.id = p_assignment and a.status <> 'cancelled' -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
   and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = e.student_id and s.excluded)
 union
 select s.student_id from public.asm_assignments a join public.asm_assignment_students s on s.assignment_id = a.id and s.added_manually and not s.excluded
 where a.id = p_assignment and a.status <> 'cancelled' -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
 union
 select a.only_student_id from public.asm_assignments a
 where a.id = p_assignment and a.status <> 'cancelled' and a.only_student_id is not null -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the one student of a one-student assignment; no configurable value.
   and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = a.only_student_id and s.excluded);
$$;

-- in-place patches (anchors checked: each must occur exactly as often as expected; the patch is skipped when already applied)
create function pg_temp.asm_patch(p_fn regprocedure, p_from text, p_to text, p_count integer) returns void language plpgsql as $f$
declare d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n'); n integer;
begin
  if position(p_to in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> p_count then raise exception 'ASM-SINGLE-STUDENT anchor in %: found % (expected %): %', p_fn, n, p_count, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;
-- intake trainers never assess, see or get told about a one-student assignment
select pg_temp.asm_patch('public.asm_trainer_on_assignment(uuid, uuid)', 'bt.staff_id = p_profile and a.unit_batch_id is null', 'bt.staff_id = p_profile and a.unit_batch_id is null and a.only_student_id is null', 1);
select pg_temp.asm_patch('public.asm_notify_trainers(uuid, text, text, text, uuid)', 'where bt.intake_id = a.intake_id and a.unit_batch_id is null', 'where bt.intake_id = a.intake_id and a.unit_batch_id is null and a.only_student_id is null', 1);
select pg_temp.asm_patch('public.asm_assignment_json(public.asm_assignments)', 'where bt.intake_id = a.intake_id and a.unit_batch_id is null', 'where bt.intake_id = a.intake_id and a.unit_batch_id is null and a.only_student_id is null', 1);
select pg_temp.asm_patch('public.asm_attempt_history(uuid)', 'join public.asm_assignments g on g.intake_id = it.intake_id where g.id = t.assignment_id', 'join public.asm_assignments g on g.intake_id = it.intake_id where g.id = t.assignment_id and g.only_student_id is null', 1);
select pg_temp.asm_patch('public.asm_pdf_snapshot_take(uuid)', 'join public.asm_assignments g on g.intake_id = it.intake_id where g.id = t.assignment_id', 'join public.asm_assignments g on g.intake_id = it.intake_id where g.id = t.assignment_id and g.only_student_id is null', 1);
-- intake leavers and joiners: a one-student assignment is not the intake's
select pg_temp.asm_patch('public.asm_batch_enrolment_change()', 'x.unit_batch_id is null and x.status = ''open''', 'x.unit_batch_id is null and x.only_student_id is null and x.status = ''open''', 2); -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT / ASM-DATES-OVERRIDE (owner 2026-12-01): manual one-student exception and date override; no configurable value.
-- the student's own start and late-until where they open and submit
select pg_temp.asm_patch('public.asm_attempts_dates()', 'v_a.available_from', 'public.asm_available_for(new.assignment_id, new.student_id)', 3);
select pg_temp.asm_patch('public.asm_attempts_dates()', 'if v_a.late_until is not null then v_end := greatest(v_end, v_a.late_until); end if;', 'v_end := greatest(v_end, public.asm_late_until_for(new.assignment_id, new.student_id));', 1);
select pg_temp.asm_patch('public.asm_student(text, jsonb)', '''availableFrom'', a.available_from', '''availableFrom'', public.asm_available_for(a.id, v_student)', 1);
select pg_temp.asm_patch('public.asm_student(text, jsonb)', '''lateUntil'', a.late_until', '''lateUntil'', public.asm_late_until_for(a.id, v_student)', 1);
select pg_temp.asm_patch('public.asm_student(text, jsonb)', '''lateUntil'', v_a.late_until', '''lateUntil'', public.asm_late_until_for(v_id, v_student)', 1);
select pg_temp.asm_patch('public.asm_student(text, jsonb)', 'v_a.available_from', 'public.asm_available_for(v_id, v_student)', 2);
select pg_temp.asm_patch('public.asm_student(text, jsonb)', 'coalesce(v_a.late_until, v_due)', 'coalesce(public.asm_late_until_for(v_a.id, v_student), v_due)', 1);
-- an intake assignment's duplicate check uses the narrowed unique index (one-student rows are not the intake's)
select pg_temp.asm_patch('public.asm_admin(text, jsonb)', 'on conflict (version_id, intake_id) where unit_batch_id is null do nothing', 'on conflict (version_id, intake_id) where unit_batch_id is null and only_student_id is null do nothing', 1);
-- the assignment says when it is for one student
select pg_temp.asm_patch('public.asm_assignment_json(public.asm_assignments)', '''eligibleCount'', (select count(*) from public.asm_assignment_eligible(a.id)))', '''onlyStudent'', (select jsonb_build_object(''id'', st.id, ''name'', st.full_name) from public.enrollment_students st where st.id = a.only_student_id), ''eligibleCount'', (select count(*) from public.asm_assignment_eligible(a.id)))', 1); -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the assignment summary names the one student; no configurable value.
-- the drawer shows a student's own start and the override
select pg_temp.asm_patch('public.asm_admin(text, jsonb)', '''note'', coalesce(x.note, ''''), ''endAt''', '''note'', coalesce(x.note, ''''), ''availableFrom'', public.asm_available_for(v_id, s.id), ''override'', coalesce(x.dates_override, false), ''overrideReason'', x.override_reason, ''endAt''', 1);

-- (4) the students an Admin / RTO Manager can pick for one assessment
create or replace function public.asm_single_student_options(p_assessment uuid, p_query text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(btrim(coalesce(p_query, ''))); s public.asm_assessments;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can assign to a single student.' using errcode = '42501'; end if;
  select * into s from public.asm_assessments where id = p_assessment and public.tenant_scope(tenant_id);
  if s.id is null then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  if char_length(q) < 2 then return '[]'::jsonb; end if; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): search starts at two characters; no configurable value.
  return coalesce((select jsonb_agg(x.j order by x.name) from (
    select st.full_name as name, jsonb_build_object('id', st.id, 'name', st.full_name, 'email', st.email, 'intakeId', e.intake_id, 'intake', public.intake_group_name(e.intake_id),
      'batch', (select jsonb_build_object('id', ub.id, 'name', coalesce(ub.name, to_char(ub.start_date, 'FMDD Mon YYYY')), 'trainerId', ub.trainer_id,
                  'trainer', (select btrim(p.first_name || ' ' || p.last_name) from hr.staff_profiles p where p.id = ub.trainer_id))
                from public.batch_allocations ba join public.intake_batch_units ub on ub.id = ba.batch_id
                where ba.enrolment_id = e.id and ba.unit_id = s.unit_id and ba.allocation_status in ('active', 'completed') order by (ba.allocation_status = 'active') desc limit 1), -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the student's live batch of the unit gives the assessor; no configurable value.
      'existing', (select jsonb_agg(jsonb_build_object('assignmentId', a.id, 'label', coalesce((select ub.name from public.intake_batch_units ub where ub.id = a.unit_batch_id), case when a.only_student_id is not null then 'One-student assignment' else public.intake_group_name(a.intake_id) end),
                     'availableFrom', public.asm_available_for(a.id, st.id), 'dueAt', public.asm_due_for(a.id, st.id), 'lateUntil', public.asm_late_until_for(a.id, st.id), 'classDueAt', a.due_at,
                     'override', coalesce((select x.dates_override from public.asm_assignment_students x where x.assignment_id = a.id and x.student_id = st.id), false), 'single', a.only_student_id is not null))
                   from public.asm_assignments a where a.assessment_id = s.id and a.status <> 'cancelled' and st.id in (select public.asm_assignment_eligible(a.id)))) as j -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): live assignments the student already takes; no configurable value.
    from public.enrollment_students st
    join lateral (select e.* from public.intake_enrolments e where e.student_id = st.id and e.course_id = s.course_id and e.status = 'active' order by (select ci.start_date from public.course_intakes ci where ci.id = e.intake_id) desc nulls last limit 1) e on true -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): only students with an active enrolment in the assessment's course; no configurable value.
    where st.status = 'Active' and public.tenant_scope(st.tenant_id) -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): active students only; no configurable value.
      and (lower(st.full_name) like '%' || q || '%' or lower(coalesce(st.email, '')) like '%' || q || '%')
    order by st.full_name limit 20) x), '[]'::jsonb); -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): at most twenty matches shown; no configurable value.
end $$;
revoke all on function public.asm_single_student_options(uuid, text) from public, anon;
grant execute on function public.asm_single_student_options(uuid, text) to authenticated;

-- (4) a one-student assignment (manual override)
create or replace function public.asm_assign_single_student(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.asm_assessments; v_student uuid := public.asm_json_uuid(p_data, 'studentId'); v_from timestamptz := public.asm_json_ts(p_data, 'availableFrom');
  v_due timestamptz := public.asm_json_ts(p_data, 'dueAt'); v_reason text := btrim(coalesce(p_data->>'reason', '')); v_trainer uuid := public.asm_json_uuid(p_data, 'trainerStaffId'); -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT / ASM-DATES-OVERRIDE (owner 2026-12-01): manual one-student exception and date override; no configurable value.
  e public.intake_enrolments; a public.asm_assignments; v_late timestamptz; v_batch_trainer uuid;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can assign to a single student.' using errcode = '42501'; end if;
  select * into s from public.asm_assessments where id = public.asm_json_uuid(p_data, 'assessmentId') and public.tenant_scope(tenant_id);
  if s.id is null then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  if s.current_version_id is null then raise exception 'Publish a version first.' using errcode = '22023'; end if;
  if char_length(v_reason) < 3 then raise exception 'Give a reason for this exception (it is recorded).' using errcode = '23514'; end if; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): a manual override needs a reason; no configurable value.
  if v_from is null or v_due is null then raise exception 'Enter the start and end dates.' using errcode = '23514'; end if;
  if v_due < v_from then raise exception 'The end date is before the start date.' using errcode = '23514'; end if;
  select en.* into e from public.intake_enrolments en join public.enrollment_students st on st.id = en.student_id and st.status = 'Active' -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): only students with an active enrolment in the assessment's course; no configurable value.
   where en.student_id = v_student and en.course_id = s.course_id and en.status = 'active' order by (select ci.start_date from public.course_intakes ci where ci.id = en.intake_id) desc nulls last limit 1; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): only students with an active enrolment in the assessment's course; no configurable value.
  if e.id is null then raise exception 'The student has no active enrolment in this course.' using errcode = '23514'; end if;
  if exists (select 1 from public.asm_assignments x where x.assessment_id = s.id and x.status <> 'cancelled' and v_student in (select public.asm_assignment_eligible(x.id))) then -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): no duplicate; change their dates on the existing assignment instead; no configurable value.
    raise exception 'The student already takes this assessment: change their dates on that assignment instead.' using errcode = '23505';
  end if;
  if public.asm_late_allowed(s.id) then v_late := v_due + make_interval(days => public.asm_late_days_after_batch_end()); end if; -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-SINGLE-STUDENT (owner 2026-12-01): late work until the end + the rule days
  select ub.trainer_id into v_batch_trainer from public.batch_allocations ba join public.intake_batch_units ub on ub.id = ba.batch_id
   where ba.enrolment_id = e.id and ba.unit_id = s.unit_id and ba.allocation_status in ('active', 'completed') and ub.trainer_id is not null order by (ba.allocation_status = 'active') desc limit 1; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the student's batch trainer is the assessor; no configurable value.
  v_trainer := coalesce(v_batch_trainer, v_trainer);
  insert into public.asm_assignments(assessment_id, version_id, intake_id, only_student_id, available_from, due_at, late_until, reassign_rule, notes, created_by)
  values (s.id, s.current_version_id, e.intake_id, v_student, v_from, v_due, v_late, 'keep', coalesce(p_data->>'notes', ''), auth.uid()) returning * into a; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): a manual override never follows the batch or the Master; no configurable value.
  update public.asm_assignments set window_from_master = false where id = a.id and window_from_master;
  select * into a from public.asm_assignments x where x.id = a.id;
  if v_trainer is not null then insert into public.asm_assignment_trainers(assignment_id, staff_id) values (a.id, v_trainer) on conflict do nothing; end if;
  insert into public.asm_schedule_events(assignment_id, kind, title, starts_at) values (a.id, 'due', s.title || ': due', a.due_at); -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the due calendar entry, as for other assignments; no configurable value.
  perform public.asm_log('admin', 'assignment_single_create', 'assignment', a.id::text,
    jsonb_build_object('studentId', v_student, 'availableFrom', v_from, 'dueAt', v_due, 'lateUntil', v_late, 'assessor', v_trainer, 'assessorFromBatch', v_batch_trainer is not null, 'reason', v_reason), a.tenant_id);
  perform public.asm_notify_student(v_student, 'published', 'New assessment: ' || s.title,
    'Opens ' || to_char(v_from at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || ', due ' || to_char(v_due at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '. Open My Assessments to start.', null, a.id, a.tenant_id);
  perform public.asm_notify_trainers(a.id, 'published', 'Assessment assigned to one of your students: ' || s.title, 'Due ' || to_char(v_due at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '.');
  return public.asm_assignment_json(a);
end $$;
revoke all on function public.asm_assign_single_student(jsonb) from public, anon;
grant execute on function public.asm_assign_single_student(jsonb) to authenticated;

-- (4) a student's own dates on an existing assignment (the same kind of audited override)
create or replace function public.asm_student_dates_override(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.asm_assignments; v_student uuid := public.asm_json_uuid(p_data, 'studentId'); v_from timestamptz := public.asm_json_ts(p_data, 'availableFrom');
  v_due timestamptz := public.asm_json_ts(p_data, 'dueAt'); v_reason text := btrim(coalesce(p_data->>'reason', '')); v_late timestamptz; -- rule-policy: technical asm-single-student ASM-SINGLE-STUDENT / ASM-DATES-OVERRIDE (owner 2026-12-01): manual one-student exception and date override; no configurable value.
  v_old jsonb; v_title text;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can change a student''s dates.' using errcode = '42501'; end if;
  select * into a from public.asm_assignments where id = public.asm_json_uuid(p_data, 'assignmentId') and public.tenant_scope(tenant_id);
  if a.id is null or a.status = 'cancelled' then raise exception 'Assignment not found' using errcode = 'P0002'; end if; -- rule-policy: technical asm-dates-override ASM-DATES-OVERRIDE (owner 2026-12-01): only a live assignment; no configurable value.
  if v_student is null or v_student not in (select public.asm_assignment_eligible(a.id)) then raise exception 'The student does not take this assignment.' using errcode = '23514'; end if;
  if char_length(v_reason) < 3 then raise exception 'Give a reason for this exception (it is recorded).' using errcode = '23514'; end if; -- rule-policy: technical asm-dates-override ASM-DATES-OVERRIDE (owner 2026-12-01): a manual override needs a reason; no configurable value.
  if v_from is null or v_due is null then raise exception 'Enter the start and end dates.' using errcode = '23514'; end if;
  if v_due < v_from then raise exception 'The end date is before the start date.' using errcode = '23514'; end if;
  if public.asm_late_allowed(a.assessment_id) then v_late := v_due + make_interval(days => public.asm_late_days_after_batch_end()); end if; -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-DATES-OVERRIDE (owner 2026-12-01): late work until the end + the rule days
  v_old := jsonb_build_object('availableFrom', public.asm_available_for(a.id, v_student), 'dueAt', public.asm_due_for(a.id, v_student), 'lateUntil', public.asm_late_until_for(a.id, v_student));
  insert into public.asm_assignment_students(assignment_id, student_id, available_from, due_at, late_until, dates_override, override_reason, updated_by)
  values (a.id, v_student, v_from, v_due, v_late, true, v_reason, auth.uid())
  on conflict (assignment_id, student_id) do update set available_from = excluded.available_from, due_at = excluded.due_at, late_until = excluded.late_until,
    dates_override = true, override_reason = excluded.override_reason, updated_by = auth.uid(), updated_at = now();
  update public.asm_attempts set due_at = public.asm_due_for(a.id, v_student) where assignment_id = a.id and student_id = v_student and state = 'draft'; -- rule-policy: technical asm-dates-override ASM-DATES-OVERRIDE (owner 2026-12-01): open drafts take the new end; no configurable value.
  perform public.asm_log('admin', 'student_dates_override', 'assignment', a.id::text,
    jsonb_build_object('studentId', v_student, 'old', v_old, 'new', jsonb_build_object('availableFrom', v_from, 'dueAt', v_due, 'lateUntil', v_late), 'reason', v_reason), a.tenant_id);
  select title into v_title from public.asm_assessments where id = a.assessment_id;
  perform public.asm_notify_student(v_student, 'extended', 'Your dates changed: ' || v_title,
    'Opens ' || to_char(v_from at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || ', due ' || to_char(v_due at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '.', null, a.id, a.tenant_id);
  return jsonb_build_object('ok', true, 'availableFrom', v_from, 'dueAt', v_due, 'lateUntil', v_late);
end $$;
revoke all on function public.asm_student_dates_override(jsonb) from public, anon;
grant execute on function public.asm_student_dates_override(jsonb) to authenticated;
