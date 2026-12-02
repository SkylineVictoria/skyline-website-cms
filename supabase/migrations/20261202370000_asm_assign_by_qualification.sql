-- ASM-QUAL-ASSIGN (owner, client decision 2026-12-02): assessments are not assigned through batches any more. Every student whose
-- Qualification (an active intake_enrolments row of the unit's course; an elective only once the student has the unit) includes the
-- assessment's unit gets the published assessment automatically: one assignment row per student and assessment (only_student_id,
-- from_qualification), so every existing per-assignment rule (attempt count, Reset rounds, due dates, marking access) stays per student.
--   Dates: the student's own unit dates (lms_unit_students.assigned_start / end_date, the dates AVETMISS reports); without them the
--   unit's dates on the student's intake master calendar (intake_units, the Master CoE / VoE calendar applied to the intake); without
--   either the student is listed as waiting (no assignment row, not open). A student who already has a Competent outcome (20) for the
--   unit in another Qualification of the same course gets no new assessment: listed as "Already competent" with that result (owner
--   2026-12-02; how the result carries over to the new Qualification for AVETMISS is the owner's decision, not built here). Opens = start day 00:00, due = end day 23:59 (Melbourne),
--   late until = due + the assessment's grace days (settings late_grace_days, default 0). Dates follow the unit / calendar, unless an
--   admin overrides them for the student (asm_student_dates_override, reason required, logged).
--   Assessors: the trainer of the student's timetabled class for the unit (batch_allocations -> intake_batch_units / class_sessions);
--   named assessors on the assessment (asm_assessment_assessors) when there is none, and always allowed to mark. The marking rules
--   (active HR staff profile, trainer role) are unchanged.
--   Batch assignment is off for the app: assignment_create, auto_assign_set and asm_assign_single_student refuse API callers (the
--   release role and the SQL fixtures still use them); batch dates no longer drive assignments.
--   asm_qual_convert(apply): lists (dry run) or converts existing batch / intake / one-student assignments into per-student ones,
--   moving attempts, Reset rounds, per-student dates and the notices about those attempts; nothing is deleted.
begin;

-- ---------------------------------------------------------------- (1) the per-student rows
-- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
alter table public.asm_assignments add column if not exists from_qualification boolean not null default false;
alter table public.asm_assignments add column if not exists dates_source text;
alter table public.asm_assignments add column if not exists converted_at timestamptz;
alter table public.asm_assignments drop constraint if exists asm_assignments_dates_source_check;
alter table public.asm_assignments add constraint asm_assignments_dates_source_check check (dates_source is null or dates_source in ('unit', 'master', 'override', 'converted')); -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): where a student's assessment dates come from; no configurable value.
comment on column public.asm_assignments.from_qualification is 'ASM-QUAL-ASSIGN: one assignment per student and assessment, created from the student''s Qualification (only_student_id).';
create unique index if not exists asm_assignments_qualification_key on public.asm_assignments(assessment_id, only_student_id) where from_qualification and status <> 'cancelled';

create table if not exists public.asm_assessment_assessors (
  assessment_id uuid not null references public.asm_assessments(id) on delete cascade,
  staff_id uuid not null references hr.staff_profiles(id) on delete cascade,
  tenant_id uuid, created_at timestamptz not null default now(), created_by uuid,
  primary key (assessment_id, staff_id));
alter table public.asm_assessment_assessors enable row level security;
revoke all on public.asm_assessment_assessors from public, anon, authenticated;
comment on table public.asm_assessment_assessors is 'ASM-QUAL-ASSIGN: named assessors of an assessment (Settings): assess a student who has no class trainer for the unit, and may always mark.';

create table if not exists public.asm_assessment_exclusions (
  assessment_id uuid not null references public.asm_assessments(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  tenant_id uuid, reason text not null check (char_length(btrim(reason)) >= 3), excluded_by uuid, excluded_at timestamptz not null default now(), -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): an exclusion needs a reason; no configurable value.
  primary key (assessment_id, student_id));
alter table public.asm_assessment_exclusions enable row level security;
revoke all on public.asm_assessment_exclusions from public, anon, authenticated;
-- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
comment on table public.asm_assessment_exclusions is 'ASM-QUAL-ASSIGN: a student excluded from an assessment (Assignments tab, reason required); the Qualification sync skips them.';
-- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
select public.admin_view_attach('public.asm_assessment_assessors'::regclass);
-- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
select public.admin_view_attach('public.asm_assessment_exclusions'::regclass);

-- ---------------------------------------------------------------- (2) who qualifies, and their dates
drop function if exists public.asm_qual_students(uuid);
drop function if exists public.asm_qual_students_for_unit(text);
-- Every student with an active Qualification for the unit's course (an elective only when they have the unit), with their dates.
create or replace function public.asm_qual_students_for_unit(p_unit text)
returns table(student_id uuid, enrolment_id uuid, intake_id uuid, study_load text, start_date date, end_date date, source text, competent_elsewhere jsonb)
language sql stable security definer set search_path = public as $$
  with u as (select c.id as unit_id, c.course_id, coalesce(c.unit_type, 'core') = 'core' as core from public.cms_course_units c where c.id = p_unit),
  e as (
    select distinct on (en.student_id) en.student_id, en.id as enrolment_id, en.intake_id, ci.study_load,
           coalesce(en.course_start_date, en.planned_start_date, en.enrolled_on) as from_day
      from public.intake_enrolments en join public.course_intakes ci on ci.id = en.intake_id cross join u
     where en.status = 'active' and en.archived_at is null and coalesce(en.course_id, ci.course_id) = u.course_id -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): an active Qualification of the unit's course; no configurable value.
       and (u.core or exists (select 1 from public.lms_unit_students l where l.student_id = en.student_id and l.unit_id = u.unit_id))
     order by en.student_id, en.enrolled_on desc nulls last, en.id)
  select e.student_id, e.enrolment_id, e.intake_id, e.study_load, coalesce(own.s, m.s), coalesce(own.f, m.f),
         case when own.s is not null then 'unit' when m.s is not null then 'master' else 'none' end,
         done.j
    from e cross join u
    left join lateral (select l.assigned_start_date s, l.assigned_end_date f from public.lms_unit_students l
       where l.student_id = e.student_id and l.unit_id = u.unit_id and l.assigned_start_date is not null and l.assigned_end_date is not null
       order by (l.qualification_id is not distinct from public.qualification_root_enrolment(e.enrolment_id)) desc, l.assigned_start_date desc limit 1) own on true
    left join lateral (select iu.start_date s, iu.end_date f from public.intake_units iu
       where iu.intake_id = e.intake_id and iu.unit_id = u.unit_id and iu.archived_at is null and iu.start_date is not null and iu.end_date is not null
       -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
       order by (iu.end_date < coalesce(e.from_day, current_date)), iu.start_date limit 1) m on true
    -- a Competent outcome for the unit in another Qualification of the same course (the unit id is the course's own)
    left join lateral (select jsonb_build_object('qualificationId', l.qualification_id, 'intakeId', l.intake_id,
         'intake', (select ci.name from public.course_intakes ci where ci.id = l.intake_id), 'outcome', l.outcome_code, 'endDate', l.actual_end_date,
         'attemptId', (select t.id from public.asm_unit_outcomes o join public.asm_attempts t on t.id = any(o.evidence_attempt_ids)
                        -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
                        where o.student_id = l.student_id and o.unit_id = l.unit_id and o.outcome = 'C' and t.state = 'final' order by o.created_at desc, t.attempt_no desc limit 1)) j
       from public.lms_unit_students l
      where l.student_id = e.student_id and l.unit_id = u.unit_id and l.outcome_code = '20' -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): an existing Competent outcome (AVETMISS 20) is not assessed again; no configurable value.
        and l.qualification_id is distinct from public.qualification_root_enrolment(e.enrolment_id) and l.qualification_id is distinct from e.enrolment_id
      order by l.actual_end_date desc nulls last limit 1) done on true;
$$;
revoke all on function public.asm_qual_students_for_unit(text) from public, anon, authenticated;

create or replace function public.asm_qual_students(p_assessment uuid)
returns table(student_id uuid, enrolment_id uuid, intake_id uuid, study_load text, start_date date, end_date date, source text, competent_elsewhere jsonb)
language sql stable security definer set search_path = public as $$
  select q.* from public.asm_assessments x cross join lateral public.asm_qual_students_for_unit(x.unit_id) q where x.id = p_assessment and x.unit_id is not null;
$$;
revoke all on function public.asm_qual_students(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- (3) the sync: create / move each student's row
create or replace function public.asm_qual_sync(p_assessment uuid, p_student uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare x public.asm_assessments; v public.asm_versions; r record; g public.asm_assignments; n integer := 0; v_tz text := public.institution_tz();
  v_from timestamptz; v_due timestamptz; v_late timestamptz; v_grace integer; v_has boolean;
begin
  -- a database session (the SQL suites' batch-era fixtures) may turn the sync off; the app cannot set this
  if coalesce(current_setting('asm.qual_sync', true), '') = 'off' then return 0; end if;
  select * into x from public.asm_assessments where id = p_assessment and archived_at is null;
  if x.id is null or x.unit_id is null then return 0; end if;
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  select * into v from public.asm_versions where id = x.current_version_id and status = 'published';
  if v.id is null then return 0; end if;
  v_grace := greatest(0, least(90, coalesce((x.settings_override->>'late_grace_days')::integer, (public.asm_effective_settings(x.id)->>'late_grace_days')::integer, 0))); -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): late until = due + the assessment's grace days (default 0); no new configurable value beyond that setting.
  for r in select q.* from public.asm_qual_students(x.id) q where p_student is null or q.student_id = p_student loop
   -- one student at a time: a problem with one never stops the others (it is a warning)
   begin
    if exists (select 1 from public.asm_assessment_exclusions e where e.assessment_id = x.id and e.student_id = r.student_id) then continue; end if;
    -- a batch-era one-student assignment of this assessment is still theirs until the conversion turns it into their row
    -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
    if exists (select 1 from public.asm_assignments a where a.assessment_id = x.id and a.only_student_id = r.student_id and not a.from_qualification and a.status <> 'cancelled') then continue; end if;
    -- likewise a student still served by a batch-era batch / intake assignment of this assessment (until the conversion moves them): never two rows
    -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
    if exists (select 1 from public.asm_assignments a where a.assessment_id = x.id and a.only_student_id is null and not a.from_qualification and a.status <> 'cancelled'
                and r.student_id in (select public.asm_assignment_eligible(a.id))) then continue; end if;
    if r.start_date is null then continue; end if; -- waiting for unit dates: listed on the Assignments tab, no row, not open
    if r.competent_elsewhere is not null and not exists (select 1 from public.asm_assignments a where a.assessment_id = x.id and a.only_student_id = r.student_id
                                                          -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
                                                          and a.from_qualification and a.status <> 'cancelled') then continue; end if; -- already competent: no new assessment
    -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
    select * into g from public.asm_assignments a where a.assessment_id = x.id and a.only_student_id = r.student_id and a.from_qualification and a.status <> 'cancelled';
    v_from := r.start_date::timestamp at time zone v_tz;
    -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
    v_due := greatest(((r.end_date + 1)::timestamp at time zone v_tz) - interval '1 minute', v_from);
    v_late := v_due + make_interval(days => v_grace);
    if g.id is null then
      insert into public.asm_assignments(tenant_id, assessment_id, version_id, intake_id, only_student_id, available_from, due_at, late_until, status,
                                         reassign_rule, from_qualification, dates_source, auto_created)
      values (x.tenant_id, x.id, v.id, r.intake_id, r.student_id, v_from, v_due, v_late, 'open', 'follow_master', true, r.source, true) returning * into g;
      perform public.asm_notify_student(r.student_id, 'published', 'New assessment: ' || x.title,
        'Opens ' || to_char(v_from at time zone v_tz, 'DD Mon YYYY') || ', due ' || to_char(v_due at time zone v_tz, 'DD Mon YYYY HH24:MI') || '. Open My Assessments to start.', null, g.id, x.tenant_id);
      n := n + 1;
    else
      v_has := exists (select 1 from public.asm_attempts t where t.assignment_id = g.id);
      if g.available_from is distinct from v_from or g.due_at is distinct from v_due or g.late_until is distinct from v_late or g.dates_source is distinct from r.source
         or g.intake_id is distinct from r.intake_id or (not v_has and g.version_id <> v.id) then
        update public.asm_assignments set available_from = v_from, due_at = v_due, late_until = v_late, dates_source = r.source, intake_id = r.intake_id,
               version_id = case when v_has then version_id else v.id end, window_from_master = false, late_until_from_rule = false
         where id = g.id;
        n := n + 1;
      end if;
    end if;
   exception when others then
    raise warning 'ASM-QUAL-ASSIGN: assessment % student % skipped: %', x.id, r.student_id, sqlerrm;
   end;
  end loop;
  -- a student whose Qualification no longer includes the unit, with nothing started: their row is withdrawn (attempts always stay)
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  update public.asm_assignments a set status = 'cancelled', notes = left(coalesce(a.notes, '') || ' No longer in the student''s Qualification ' || current_date, 2000)
   -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
   where a.assessment_id = x.id and a.from_qualification and a.status <> 'cancelled' and (p_student is null or a.only_student_id = p_student)
     and coalesce(a.dates_source, '') <> 'override'
     and (not exists (select 1 from public.asm_qual_students(x.id) q where q.student_id = a.only_student_id)
          or exists (select 1 from public.asm_qual_students(x.id) q where q.student_id = a.only_student_id and q.competent_elsewhere is not null))
     and not exists (select 1 from public.asm_attempts t where t.assignment_id = a.id);
  return n;
end $$;
revoke all on function public.asm_qual_sync(uuid, uuid) from public, anon, authenticated;

-- a sync that never blocks the change that triggered it (enrolments, timetables, publishing): a failure is a warning, not an error
create or replace function public.asm_qual_sync_safe(p_assessment uuid, p_student uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.asm_qual_sync(p_assessment, p_student);
exception when others then
  raise warning 'ASM-QUAL-ASSIGN sync of assessment % (student %) skipped: %', p_assessment, p_student, sqlerrm;
end $$;
revoke all on function public.asm_qual_sync_safe(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- (4) what keeps it in step
create or replace function public.asm_qual_on_unit_student() returns trigger language plpgsql security definer set search_path = public as $$
declare x record;
begin
  for x in select a.id from public.asm_assessments a where a.unit_id = new.unit_id and a.archived_at is null and a.current_version_id is not null loop
    perform public.asm_qual_sync_safe(x.id, new.student_id);
  end loop;
  return null;
end $$;
drop trigger if exists zz_asm_qual_unit_student on public.lms_unit_students;
create trigger zz_asm_qual_unit_student after insert or update of assigned_start_date, assigned_end_date, qualification_id, outcome_code on public.lms_unit_students
  for each row execute function public.asm_qual_on_unit_student();

create or replace function public.asm_qual_on_intake_unit() returns trigger language plpgsql security definer set search_path = public as $$
declare x record; s record;
begin
  for x in select a.id from public.asm_assessments a where a.unit_id = new.unit_id and a.archived_at is null and a.current_version_id is not null loop
    -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
    for s in select e.student_id from public.intake_enrolments e where e.intake_id = new.intake_id and e.status = 'active' loop
      perform public.asm_qual_sync_safe(x.id, s.student_id);
    end loop;
  end loop;
  return null;
end $$;
drop trigger if exists zz_asm_qual_intake_unit on public.intake_units;
create trigger zz_asm_qual_intake_unit after insert or update of start_date, end_date, archived_at on public.intake_units
  for each row execute function public.asm_qual_on_intake_unit();

create or replace function public.asm_qual_on_enrolment() returns trigger language plpgsql security definer set search_path = public as $$
declare x record;
begin
  for x in select a.id from public.asm_assessments a join public.cms_course_units c on c.id = a.unit_id
            where a.archived_at is null and a.current_version_id is not null
              and c.course_id = coalesce(new.course_id, (select ci.course_id from public.course_intakes ci where ci.id = new.intake_id)) loop
    perform public.asm_qual_sync_safe(x.id, new.student_id);
  end loop;
  return null;
end $$;
drop trigger if exists zz_asm_qual_enrolment on public.intake_enrolments;
create trigger zz_asm_qual_enrolment after insert or update of status, intake_id, course_id, archived_at on public.intake_enrolments
  for each row execute function public.asm_qual_on_enrolment();

create or replace function public.asm_qual_on_assessment() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.asm_qual_sync_safe(new.id, null);
  return null;
end $$;
revoke all on function public.asm_qual_on_unit_student() from public, anon, authenticated;
revoke all on function public.asm_qual_on_intake_unit() from public, anon, authenticated;
revoke all on function public.asm_qual_on_enrolment() from public, anon, authenticated;
revoke all on function public.asm_qual_on_assessment() from public, anon, authenticated;
drop trigger if exists zz_asm_qual_assessment on public.asm_assessments;
create trigger zz_asm_qual_assessment after update of current_version_id, settings_override, archived_at on public.asm_assessments
  for each row execute function public.asm_qual_on_assessment();

-- batch dates no longer drive assignments; nothing is assigned automatically per batch any more
drop trigger if exists zz_asm_batch_assignments on public.intake_batch_units;
update public.asm_assessments set auto_assign = false where auto_assign;

-- ---------------------------------------------------------------- (5) assessors
create or replace function public.asm_qual_class_trainers(p_assessment uuid, p_student uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct z.t from (
    select ub.trainer_id as t from public.batch_allocations ba
      join public.intake_enrolments e on e.id = ba.enrolment_id and e.student_id = p_student
      join public.intake_batch_units ub on ub.id = ba.batch_id
      join public.asm_assessments x on x.id = p_assessment and x.unit_id = ub.unit_id
     where ba.allocation_status in ('active', 'completed') -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): the student's class for the unit; no configurable value.
    union
    select cs.trainer_id from public.batch_allocations ba
      join public.intake_enrolments e on e.id = ba.enrolment_id and e.student_id = p_student
      join public.intake_batch_units ub on ub.id = ba.batch_id
      join public.asm_assessments x on x.id = p_assessment and x.unit_id = ub.unit_id
      join public.class_sessions cs on cs.unit_batch_id = ub.id
     where ba.allocation_status in ('active', 'completed')) z
  where z.t is not null;
$$;
revoke all on function public.asm_qual_class_trainers(uuid, uuid) from public, anon, authenticated;

-- the assessor rule with the per-student rows: the student's class trainer, or a named assessor (the existing rules unchanged)
create or replace function public.asm_trainer_on_assignment(p_assignment uuid, p_profile uuid default public.asm_trainer_profile())
returns boolean language sql stable security definer set search_path = public as $$
 select p_profile is not null
  and (auth.uid() is null or p_profile = public.asm_trainer_profile() or public.asm_is_admin())
  and exists (
   select 1 from public.asm_assignments a
   left join public.intake_trainers bt on bt.intake_id = a.intake_id and bt.staff_id = p_profile and a.unit_batch_id is null and a.only_student_id is null
   left join public.intake_batch_units ub on ub.id = a.unit_batch_id and ub.trainer_id = p_profile
   left join public.asm_assignment_trainers at on at.assignment_id = a.id and at.staff_id = p_profile
   where a.id = p_assignment
     and (bt.staff_id is not null or ub.id is not null or at.staff_id is not null
          -- ASM-QUAL-ASSIGN (owner 2026-12-02): a per-student row: the student's class trainer for the unit, or a named assessor
          or (a.from_qualification and (exists (select 1 from public.asm_assessment_assessors n where n.assessment_id = a.assessment_id and n.staff_id = p_profile)
                                        or p_profile in (select public.asm_qual_class_trainers(a.assessment_id, a.only_student_id)))))
     and (auth.uid() is null or public.tenant_scope(a.tenant_id)));
$$;

create or replace function public.asm_can_assess(p_assignment uuid, p_profile uuid default public.asm_trainer_profile())
returns boolean language plpgsql stable security definer set search_path = public as $$
declare a public.asm_assignments; v_required boolean;
begin
 if public.asm_is_admin() then return true; end if;
 if p_profile is null or not public.asm_trainer_on_assignment(p_assignment, p_profile) then return false; end if;
 if exists (select 1 from public.asm_assignment_trainers x where x.assignment_id = p_assignment and x.staff_id = p_profile) then return true; end if;
 select * into a from public.asm_assignments where id = p_assignment;
 -- ASM-QUAL-ASSIGN: a named assessor of the assessment marks like an assessor named on the assignment
 if a.from_qualification and exists (select 1 from public.asm_assessment_assessors n where n.assessment_id = a.assessment_id and n.staff_id = p_profile) then return true; end if;
 -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
 v_required := coalesce((public.asm_effective_settings(a.assessment_id)->>'require_trainer_role')::boolean, true);
 return (not v_required) or public.asm_has_trainer_role(p_profile);
end $$;

-- ---------------------------------------------------------------- (6) batch assignment is off for the app
create function pg_temp.patch_once(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> 1 then raise exception '%: anchor found % times: %', p_fn, n, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;
select pg_temp.patch_once('public.asm_admin(text, jsonb)'::regprocedure,
  $a$ elsif p_action = 'assignment_create' then$a$,
  $b$ elsif p_action = 'assignment_create' then
  -- ASM-QUAL-ASSIGN (owner 2026-12-02): assessments reach students from their Qualification; the app does not assign to batches
  if session_user not in ('postgres', 'supabase_admin') then raise exception 'Assessments are assigned from each student''s Qualification; there is nothing to assign to batches.' using errcode = '42501'; end if;$b$);
select pg_temp.patch_once('public.asm_admin(text, jsonb)'::regprocedure,
  $a$ elsif p_action = 'auto_assign_set' then$a$,
  $b$ elsif p_action = 'auto_assign_set' then
  if session_user not in ('postgres', 'supabase_admin') then raise exception 'Assessments are assigned from each student''s Qualification; there is nothing to assign to batches.' using errcode = '42501'; end if;$b$);
select pg_temp.patch_once('public.asm_assign_single_student(jsonb)'::regprocedure,
  $a$  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can assign to a single student.' using errcode = '42501'; end if;$a$,
  $b$  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can assign to a single student.' using errcode = '42501'; end if;
  -- ASM-QUAL-ASSIGN (owner 2026-12-02): a student gets the assessment from their Qualification; a different window is "Override dates"
  if session_user not in ('postgres', 'supabase_admin') then raise exception 'Students get assessments from their Qualification; use Override dates for a different window.' using errcode = '42501'; end if;$b$);

-- the result-notice catch-up (20261202230000) is run by the release, not a person: audited as system (every audited action names its
-- actor unless it is a system action)
select pg_temp.patch_once('public.asm_result_notice_catch_up(boolean)'::regprocedure,
  $a$public.asm_result_notice(r.id, 'admin', v_next.id, v_next.due_at)$a$,
  $b$public.asm_result_notice(r.id, 'system', v_next.id, v_next.due_at)$b$);
select pg_temp.patch_once('public.asm_result_notice_catch_up(boolean)'::regprocedure,
  $a$perform public.asm_log('admin', 'result_notice_catch_up'$a$,
  $b$perform public.asm_log('system', 'result_notice_catch_up'$b$);

-- the conversion may move an attempt to the student's own row (nothing else changes the attempt's identity)
select pg_temp.patch_once('public.asm_attempts_guard()'::regprocedure,
  $a$ if new.assignment_id <> old.assignment_id or new.version_id <> old.version_id$a$,
  $b$ if (new.assignment_id <> old.assignment_id and not (coalesce(current_setting('asm.converting', true), '') = 'on' and session_user in ('postgres', 'supabase_admin'))) or new.version_id <> old.version_id$b$);

-- ---------------------------------------------------------------- (7) the Assignments tab, overrides, exclusions, assessors, preview
create or replace function public.asm_qual_list(p_assessment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare x public.asm_assessments; v_tz text := public.institution_tz();
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager sees the assignments.' using errcode = '42501'; end if;
  select * into x from public.asm_assessments where id = p_assessment and public.tenant_scope(tenant_id);
  if x.id is null then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  return coalesce((
    with q as (select * from public.asm_qual_students(x.id)),
    s as (select q.student_id from q
          -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
          union select a.only_student_id from public.asm_assignments a where a.assessment_id = x.id and a.from_qualification and a.status <> 'cancelled'
          union select e.student_id from public.asm_assessment_exclusions e where e.assessment_id = x.id)
    select jsonb_agg(row order by row->>'name') from (
      select jsonb_build_object(
        'studentId', st.id, 'name', st.full_name, 'email', st.email,
        'intake', (select ci.name from public.course_intakes ci where ci.id = coalesce(q.intake_id, g.intake_id)),
        'studyLoad', coalesce(q.study_load, (select ci.study_load from public.course_intakes ci where ci.id = g.intake_id)),
        'unitStart', q.start_date, 'unitEnd', q.end_date, 'source', coalesce(q.source, 'none'), 'inQualification', q.student_id is not null,
        'competentElsewhere', q.competent_elsewhere,
        'assignmentId', g.id,
        'opensAt', case when g.id is not null then public.asm_available_for(g.id, st.id) end,
        -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
        'dueAt', case when g.id is not null then public.asm_due_for(g.id, st.id) end,
        'lateUntil', case when g.id is not null then public.asm_late_until_for(g.id, st.id) end,
        'override', coalesce(ss.dates_override, false), 'overrideReason', ss.override_reason,
        'excluded', ex.student_id is not null, 'excludedReason', ex.reason,
        'assessors', coalesce((select jsonb_agg(distinct btrim(p.first_name || ' ' || p.last_name)) from hr.staff_profiles p
            where p.id in (select public.asm_qual_class_trainers(x.id, st.id))), '[]'::jsonb),
        'namedAssessors', coalesce((select jsonb_agg(btrim(p.first_name || ' ' || p.last_name) order by p.first_name) from public.asm_assessment_assessors n join hr.staff_profiles p on p.id = n.staff_id where n.assessment_id = x.id), '[]'::jsonb),
        -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
        'detail', case when g.id is not null then (select d from jsonb_array_elements(public.asm_admin('assignment_students', jsonb_build_object('id', g.id))) d where d->>'studentId' = st.id::text limit 1) end
      ) as row
      from s join public.enrollment_students st on st.id = s.student_id
      left join q on q.student_id = st.id
      -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
      left join public.asm_assignments g on g.assessment_id = x.id and g.only_student_id = st.id and g.from_qualification and g.status <> 'cancelled'
      left join public.asm_assignment_students ss on ss.assignment_id = g.id and ss.student_id = st.id
      left join public.asm_assessment_exclusions ex on ex.assessment_id = x.id and ex.student_id = st.id) z), '[]'::jsonb);
end $$;
revoke all on function public.asm_qual_list(uuid) from public, anon;
grant execute on function public.asm_qual_list(uuid) to authenticated;

-- Override dates for one student (reason required, logged): creates their row when they had none (no unit dates yet)
create or replace function public.asm_qual_override(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.asm_assessments; v_student uuid := public.asm_json_uuid(p_data, 'studentId'); g public.asm_assignments; q record;
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  v_from timestamptz := public.asm_json_ts(p_data, 'availableFrom'); v_due timestamptz := public.asm_json_ts(p_data, 'dueAt');
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager overrides dates.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_data->>'reason', ''))) < 3 then raise exception 'Give a reason for the new dates.' using errcode = '23514'; end if;
  if v_from is null or v_due is null or v_due < v_from then raise exception 'Choose an opening date and a due date after it.' using errcode = '23514'; end if;
  select * into x from public.asm_assessments where id = public.asm_json_uuid(p_data, 'assessmentId') and public.tenant_scope(tenant_id);
  if x.id is null then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  select * into q from public.asm_qual_students(x.id) s where s.student_id = v_student;
  if q.student_id is null then raise exception 'This student''s Qualification does not include the unit.' using errcode = '22023'; end if;
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  select * into g from public.asm_assignments a where a.assessment_id = x.id and a.only_student_id = v_student and a.from_qualification and a.status <> 'cancelled';
  if g.id is null then
    if (select current_version_id from public.asm_assessments where id = x.id) is null then raise exception 'Publish the assessment first.' using errcode = '22023'; end if;
    insert into public.asm_assignments(tenant_id, assessment_id, version_id, intake_id, only_student_id, available_from, due_at, late_until, status, reassign_rule, from_qualification, dates_source, auto_created)
    values (x.tenant_id, x.id, x.current_version_id, q.intake_id, v_student, v_from, v_due, v_due, 'open', 'keep', true, 'override', true) returning * into g;
  end if;
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  return public.asm_student_dates_override(jsonb_build_object('assignmentId', g.id, 'studentId', v_student, 'availableFrom', v_from, 'dueAt', v_due, 'reason', btrim(p_data->>'reason')));
end $$;
revoke all on function public.asm_qual_override(jsonb) from public, anon;
grant execute on function public.asm_qual_override(jsonb) to authenticated;

-- Exclude / include a student (reason required to exclude, logged)
create or replace function public.asm_qual_exclude(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.asm_assessments; v_student uuid := public.asm_json_uuid(p_data, 'studentId'); v_on boolean := coalesce((p_data->>'excluded')::boolean, true); g uuid;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager excludes students.' using errcode = '42501'; end if;
  select * into x from public.asm_assessments where id = public.asm_json_uuid(p_data, 'assessmentId') and public.tenant_scope(tenant_id);
  if x.id is null then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  select a.id into g from public.asm_assignments a where a.assessment_id = x.id and a.only_student_id = v_student and a.from_qualification and a.status <> 'cancelled';
  if v_on then
    if char_length(btrim(coalesce(p_data->>'reason', ''))) < 3 then raise exception 'Give a reason for excluding the student.' using errcode = '23514'; end if;
    insert into public.asm_assessment_exclusions(assessment_id, student_id, tenant_id, reason, excluded_by) values (x.id, v_student, x.tenant_id, btrim(p_data->>'reason'), auth.uid())
    on conflict (assessment_id, student_id) do update set reason = excluded.reason, excluded_by = excluded.excluded_by, excluded_at = now();
  else
    delete from public.asm_assessment_exclusions where assessment_id = x.id and student_id = v_student;
  end if;
  if g is not null then
    insert into public.asm_assignment_students(assignment_id, student_id, excluded, updated_by) values (g, v_student, v_on, auth.uid())
    on conflict (assignment_id, student_id) do update set excluded = v_on, updated_by = auth.uid(), updated_at = now();
    if v_on then update public.asm_attempts set state = 'void', voided_at = now(), void_reason = 'excluded from the assessment: ' || btrim(p_data->>'reason'), voided_by = auth.uid() where assignment_id = g and student_id = v_student and state = 'draft'; end if;
  end if;
  perform public.asm_log('admin', case when v_on then 'qualification_exclude' else 'qualification_include' end, 'assessment', x.id::text,
    jsonb_build_object('studentId', v_student, 'reason', nullif(btrim(coalesce(p_data->>'reason', '')), '')), x.tenant_id);
  if not v_on then perform public.asm_qual_sync(x.id, v_student); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.asm_qual_exclude(jsonb) from public, anon;
grant execute on function public.asm_qual_exclude(jsonb) to authenticated;

-- Named assessors (Settings)
create or replace function public.asm_qual_assessors_set(p_assessment uuid, p_staff uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.asm_assessments;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager names assessors.' using errcode = '42501'; end if;
  select * into x from public.asm_assessments where id = p_assessment and public.tenant_scope(tenant_id);
  if x.id is null then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  if exists (select 1 from unnest(coalesce(p_staff, '{}')) s where not exists (select 1 from hr.staff_profiles p where p.id = s and p.status = 'active')) then
    raise exception 'A named assessor must have an active staff profile.' using errcode = '23514'; end if;
  delete from public.asm_assessment_assessors where assessment_id = x.id and staff_id <> all (coalesce(p_staff, '{}'));
  insert into public.asm_assessment_assessors(assessment_id, staff_id, tenant_id, created_by) select x.id, s, x.tenant_id, auth.uid() from unnest(coalesce(p_staff, '{}')) s
  on conflict do nothing;
  perform public.asm_log('admin', 'assessors_set', 'assessment', x.id::text, jsonb_build_object('staffIds', to_jsonb(coalesce(p_staff, '{}'))), x.tenant_id);
  return jsonb_build_object('assessors', (select coalesce(jsonb_agg(jsonb_build_object('staffId', n.staff_id, 'name', btrim(p.first_name || ' ' || p.last_name))), '[]'::jsonb)
                                          from public.asm_assessment_assessors n join hr.staff_profiles p on p.id = n.staff_id where n.assessment_id = x.id));
end $$;
revoke all on function public.asm_qual_assessors_set(uuid, uuid[]) from public, anon;
grant execute on function public.asm_qual_assessors_set(uuid, uuid[]) to authenticated;

create or replace function public.asm_qual_assessors(p_assessment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.asm_is_admin() then coalesce((select jsonb_agg(jsonb_build_object('staffId', n.staff_id, 'name', btrim(p.first_name || ' ' || p.last_name)) order by p.first_name)
    from public.asm_assessment_assessors n join hr.staff_profiles p on p.id = n.staff_id where n.assessment_id = p_assessment), '[]'::jsonb) end;
$$;
revoke all on function public.asm_qual_assessors(uuid) from public, anon;
grant execute on function public.asm_qual_assessors(uuid) to authenticated;

-- The new-assessment flow: the dates each intake's students would get for a unit (review before creating)
create or replace function public.asm_qual_preview(p_unit text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.asm_is_admin() then coalesce((
    select jsonb_agg(jsonb_build_object('intakeId', z.intake_id, 'intake', ci.name, 'studyLoad', ci.study_load, 'students', z.students,
             'ownDates', z.own, 'masterDates', z.master, 'waiting', z.waiting, 'firstStart', z.first_start, 'lastEnd', z.last_end) order by ci.name)
      from (select q.intake_id, count(*) students, count(*) filter (where q.source = 'unit') own, count(*) filter (where q.source = 'master') master,
                   count(*) filter (where q.source = 'none') waiting, min(q.start_date) first_start, max(q.end_date) last_end
              from public.asm_qual_students_for_unit(p_unit) q group by q.intake_id) z
      join public.course_intakes ci on ci.id = z.intake_id), '[]'::jsonb) end;
$$;
revoke all on function public.asm_qual_preview(text) from public, anon;
grant execute on function public.asm_qual_preview(text) to authenticated;

-- A student opening an old (converted) assignment link lands on their own row of the same assessment
create or replace function public.asm_student_assignment_for(p_assignment uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select g.id from public.asm_assignments a join public.asm_assignments g on g.assessment_id = a.assessment_id and g.only_student_id = public.asm_student_id()
                    -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
                    and g.from_qualification and g.status <> 'cancelled'
                   -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
                   where a.id = p_assignment and a.status = 'cancelled' and a.converted_at is not null), p_assignment);
$$;
revoke all on function public.asm_student_assignment_for(uuid) from public, anon;
grant execute on function public.asm_student_assignment_for(uuid) to authenticated;

-- ---------------------------------------------------------------- (8) the conversion (dry run by default; applied by the release)
-- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
create or replace function public.asm_qual_convert(p_apply boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; s record; q record; tgt public.asm_assignments; rep jsonb := '[]'::jsonb; item jsonb; students jsonb; n_att integer; v_conflict boolean;
  v_kind text; v_left integer; v_moved integer := 0; v_converted integer := 0;
begin
  if p_apply and session_user not in ('postgres', 'supabase_admin') then raise exception 'The conversion is applied by the release only.' using errcode = '42501'; end if;
  if not p_apply and not (public.asm_is_admin() or session_user in ('postgres', 'supabase_admin')) then raise exception 'Only an Admin sees the conversion list.' using errcode = '42501'; end if;
  if p_apply then perform set_config('asm.converting', 'on', true); end if;
  for a in select g.*, x.title, x.unit_id as x_unit from public.asm_assignments g join public.asm_assessments x on x.id = g.assessment_id
            -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
            where not g.from_qualification and g.status <> 'cancelled' order by g.created_at, g.id loop
    v_kind := case when a.only_student_id is not null then 'one student' when a.unit_batch_id is not null then 'batch' else 'intake' end;
    students := '[]'::jsonb; v_left := 0;
    -- a one-student assignment is already per student: it becomes that student's Qualification row in place, its window kept as an override
    if v_kind = 'one student' and not exists (select 1 from public.asm_assignments g2 where g2.assessment_id = a.assessment_id and g2.only_student_id = a.only_student_id
                                               -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
                                               and g2.from_qualification and g2.status <> 'cancelled') then
      n_att := (select count(*) from public.asm_attempts t where t.assignment_id = a.id);
      if p_apply then
        update public.asm_assignments set from_qualification = true, dates_source = 'override', converted_at = now(),
          notes = left(coalesce(notes, '') || ' Kept as the student''s Qualification row on ' || current_date, 2000) where id = a.id;
        insert into public.asm_assignment_students(assignment_id, student_id, available_from, due_at, late_until, dates_override, override_reason)
        -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
        values (a.id, a.only_student_id, a.available_from, a.due_at, a.late_until, true, 'Kept from the one-student assignment when assessments moved to Qualifications')
        on conflict (assignment_id, student_id) do update set available_from = excluded.available_from, due_at = excluded.due_at, late_until = excluded.late_until,
          dates_override = true, override_reason = excluded.override_reason
        where not public.asm_assignment_students.dates_override;
        insert into public.asm_assessment_assessors(assessment_id, staff_id, tenant_id) select a.assessment_id, x.staff_id, a.tenant_id from public.asm_assignment_trainers x where x.assignment_id = a.id
        on conflict do nothing;
        v_converted := v_converted + 1;
      end if;
      -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
      rep := rep || jsonb_build_object('assignmentId', a.id, 'assessment', a.title, 'kind', v_kind, 'status', a.status, 'batch', null,
        'intake', (select ci.name from public.course_intakes ci where ci.id = a.intake_id),
        'window', to_char(a.available_from at time zone public.institution_tz(), 'DD/MM/YYYY') || ' to ' || to_char(a.due_at at time zone public.institution_tz(), 'DD/MM/YYYY'),
        -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
        'students', jsonb_build_array(jsonb_build_object('studentId', a.only_student_id, 'name', (select full_name from public.enrollment_students where id = a.only_student_id),
          'attempts', n_att, 'target', 'this row, kept in place', 'dates', 'keeps its one-student window (as an override)', 'conflict', false)),
        'attemptsLeftBehind', 0);
      continue;
    end if;
    for s in select z.st as student_id from (select public.asm_assignment_eligible(a.id) as st union select t.student_id from public.asm_attempts t where t.assignment_id = a.id) z where z.st is not null loop
      n_att := (select count(*) from public.asm_attempts t where t.assignment_id = a.id and t.student_id = s.student_id);
      select * into q from public.asm_qual_students(a.assessment_id) w where w.student_id = s.student_id;
      -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
      select * into tgt from public.asm_assignments g2 where g2.assessment_id = a.assessment_id and g2.only_student_id = s.student_id and g2.from_qualification and g2.status <> 'cancelled';
      v_conflict := tgt.id is not null and exists (select 1 from public.asm_attempts t1 join public.asm_attempts t2 on t2.assignment_id = tgt.id and t2.student_id = t1.student_id and t2.attempt_no = t1.attempt_no
                                                    where t1.assignment_id = a.id and t1.student_id = s.student_id);
      -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
      students := students || jsonb_build_object('studentId', s.student_id, 'name', (select full_name from public.enrollment_students where id = s.student_id), 'attempts', n_att,
        'target', case when tgt.id is not null then 'existing per-student row' else 'new per-student row' end,
        'dates', case when v_kind = 'one student' then 'keeps its one-student window (as an override)' when q.start_date is not null then q.source || ' ' || q.start_date || ' to ' || q.end_date
                      else 'keeps the old window (as an override): no unit or master dates' end,
        'inQualification', q.student_id is not null, 'conflict', v_conflict);
      if v_conflict then v_left := v_left + n_att; continue; end if;
      if p_apply then
        if tgt.id is null then
          insert into public.asm_assignments(tenant_id, assessment_id, version_id, intake_id, only_student_id, available_from, due_at, late_until, status, reassign_rule,
                                             from_qualification, dates_source, auto_created, notes)
          values (a.tenant_id, a.assessment_id, a.version_id, coalesce(q.intake_id, a.intake_id), s.student_id, a.available_from, a.due_at, a.late_until,
                  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
                  case when a.status = 'closed' then 'closed' else 'open' end, a.reassign_rule, true, 'converted', true,
                  'Converted from ' || v_kind || ' assignment ' || a.id || ' on ' || current_date) returning * into tgt;
        end if;
        update public.asm_attempts set assignment_id = tgt.id where assignment_id = a.id and student_id = s.student_id;
        update public.asm_attempt_resets set assignment_id = tgt.id where assignment_id = a.id and student_id = s.student_id;
        update public.asm_held_notifications set assignment_id = tgt.id where assignment_id = a.id and attempt_id in (select t.id from public.asm_attempts t where t.assignment_id = tgt.id);
        update public.asm_notifications set assignment_id = tgt.id where assignment_id = a.id and attempt_id in (select t.id from public.asm_attempts t where t.assignment_id = tgt.id);
        update public.lms_practice_requests set assignment_id = tgt.id where assignment_id = a.id and student_id = s.student_id;
        insert into public.asm_assignment_students(assignment_id, student_id, excluded, added_manually, due_at, note, available_from, late_until, dates_override, override_reason, updated_by)
        select tgt.id, ss.student_id, ss.excluded, false, ss.due_at, ss.note, ss.available_from, ss.late_until, ss.dates_override, ss.override_reason, ss.updated_by
          from public.asm_assignment_students ss where ss.assignment_id = a.id and ss.student_id = s.student_id
        on conflict (assignment_id, student_id) do nothing;
        -- one-student windows, and students with no unit or master dates, keep the old window as an override
        if v_kind = 'one student' or q.start_date is null then
          insert into public.asm_assignment_students(assignment_id, student_id, available_from, due_at, late_until, dates_override, override_reason)
          -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
          values (tgt.id, s.student_id, a.available_from, a.due_at, a.late_until, true, 'Kept from the ' || v_kind || ' assignment when assessments moved to Qualifications')
          on conflict (assignment_id, student_id) do update set available_from = excluded.available_from, due_at = excluded.due_at, late_until = excluded.late_until,
            dates_override = true, override_reason = excluded.override_reason
          where not public.asm_assignment_students.dates_override;
          update public.asm_assignments set dates_source = 'override' where id = tgt.id;
        end if;
        insert into public.asm_assessment_assessors(assessment_id, staff_id, tenant_id) select a.assessment_id, x.staff_id, a.tenant_id from public.asm_assignment_trainers x where x.assignment_id = a.id
        on conflict do nothing;
        v_moved := v_moved + n_att;
      end if;
    end loop;
    -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
    item := jsonb_build_object('assignmentId', a.id, 'assessment', a.title, 'kind', v_kind, 'status', a.status,
      'batch', (select ub.name from public.intake_batch_units ub where ub.id = a.unit_batch_id), 'intake', (select ci.name from public.course_intakes ci where ci.id = a.intake_id),
      'window', to_char(a.available_from at time zone public.institution_tz(), 'DD/MM/YYYY') || ' to ' || to_char(a.due_at at time zone public.institution_tz(), 'DD/MM/YYYY'),
      'students', students, 'attemptsLeftBehind', v_left);
    if p_apply and v_left = 0 then
      -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
      update public.asm_assignments set status = 'cancelled', converted_at = now(),
        notes = left(coalesce(notes, '') || ' Converted to per-student Qualification assignments on ' || current_date, 2000) where id = a.id;
      v_converted := v_converted + 1;
    end if;
    rep := rep || item;
  end loop;
  if p_apply then
    -- then every published assessment gets its Qualification rows (students with no attempts yet)
    perform public.asm_qual_sync(x.id, null) from public.asm_assessments x where x.archived_at is null and x.current_version_id is not null;
    perform public.asm_log('system', 'qualification_convert', 'system', 'asm', jsonb_build_object('assignments', v_converted, 'attemptsMoved', v_moved), null);
  end if;
  return jsonb_build_object('applied', p_apply, 'sessionUser', session_user, 'assignments', rep);
end $$;
revoke all on function public.asm_qual_convert(boolean) from public, anon;
grant execute on function public.asm_qual_convert(boolean) to authenticated;

commit;
