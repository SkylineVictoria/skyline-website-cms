-- ASM-DATES-PLACEMENT (owner, 2026-12-04): a student's assessment dates follow the dates their student drawer shows.
-- Source order, one resolver for the drawer, the Assignments tab, the portal's My Assessments and the unit row:
--   1. the student's active batch placement (batch_allocations -> intake_batch_units, the week the drawer shows);
--   2. their unit enrolment row (lms_unit_students assigned dates);
--   3. the master calendar: the intake's unit dates, then the course's CoE / VoE master calendar for the student's study load;
--   4. none: listed as waiting, no assignment.
-- A date override still wins over all of them; "Clear override" (asm_qual_override_clear, Admin / RTO Manager, reason required, logged)
-- puts the student back on these dates.
-- A batch week's date change re-syncs only the students placed in that week and only the assessments of its unit (statement-level,
-- set-based, idempotent: running it twice changes nothing). The unit enrolment row (NAT00120 source) follows the batch week only when
-- ALL hold (owner answer 1, 2026-12-04): no outcome yet; dates not set by hand (the row still has the week's old dates); the unit has not
-- started (old start >= today, Melbourne); the row is not in a submitted or locked AVETMISS report (then it is left and flagged by the
-- AVETMISS audit, AVM-DATES-001). Every change and every skip is logged in avetmiss_unit_date_changes (old -> new, cause "batch date change").
-- A placement change (moved to another week, released and placed again) moves the unit row under the same conditions (cause "placement change").
-- The unit-row exception in preserve_allocation opens only through a one-transaction grant in a private table that no client can write
-- (lms_allocation_private.unit_date_follow_grants, written only by lms_allocation_private.unit_row_follow); there is no session setting.
-- My Learning (portal_my_learning) reads the same active placement as the drawer and the assessments.
-- aXcelerate-linked students keep aXcelerate as the source of their unit enrolments: no row is created or changed for them.
-- Notifications (owner answer 2): a new assignment notifies as before; a date change on an existing assignment never sends another
-- "New assessment"; a "Your dates changed" notice goes at most once per student per change (asm_notify_once) and goes through the testing
-- mode hold like every assessment notice. The one-off catch-up at the end of this migration runs with notifications off.

-- 1. The student's placement for a unit: the week the student drawer shows (active allocation, earliest week).
create or replace function public.student_unit_placement(p_enrolment uuid, p_unit text)
returns table(allocation_id uuid, batch_unit_id uuid, start_date date, end_date date)
language sql stable security definer set search_path = public as $$
  select a.id, ub.id, ub.start_date, ub.end_date
    from public.batch_allocations a join public.intake_batch_units ub on ub.id = a.batch_id
   -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): the active placement's batch week, as the student drawer shows it; no configurable value.
   where a.enrolment_id = p_enrolment and a.unit_id = p_unit and a.allocation_status = 'active'
   order by ub.start_date limit 1;
$$;
revoke all on function public.student_unit_placement(uuid, text) from public, anon, authenticated;
grant execute on function public.student_unit_placement(uuid, text) to service_role;
comment on function public.student_unit_placement(uuid, text) is
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  'ASM-DATES-PLACEMENT: the batch week of the student''s active placement in a unit (the student drawer''s dates). Shared by enrolment_full_calendar, asm_qual_students_for_unit and the unit-row date sync.';

-- The student drawer reads the same function (no change in what it shows).
do $do$
declare
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  v_def text := pg_get_functiondef('public.enrolment_full_calendar(uuid)'::regprocedure);
  v_a1 text := 'from public.batch_allocations a join public.intake_batch_units ub on ub.id = a.batch_id join public.intake_batches b on b.id = ub.batch_id';
  v_b1 text := 'from public.student_unit_placement(e.id, cu.id) sp join public.intake_batch_units ub on ub.id = sp.batch_unit_id join public.intake_batches b on b.id = ub.batch_id';
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  v_a2 text := 'where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status = ''active'' order by ub.start_date limit 1) pl on true';
  v_b2 text := ') pl on true';
begin
  if position('student_unit_placement' in v_def) > 0 then return; end if;
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  if (length(v_def) - length(replace(v_def, v_a1, ''))) / length(v_a1) <> 1 then raise exception 'enrolment_full_calendar: placement anchor 1 not found exactly once'; end if;
  if (length(v_def) - length(replace(v_def, v_a2, ''))) / length(v_a2) <> 1 then raise exception 'enrolment_full_calendar: placement anchor 2 not found exactly once'; end if;
  execute replace(replace(v_def, v_a1, v_b1), v_a2, v_b2);
end
$do$;

-- 2. The assignment's date source may be the placement.
alter table public.asm_assignments drop constraint if exists asm_assignments_dates_source_check;
alter table public.asm_assignments add constraint asm_assignments_dates_source_check
  -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): the date sources of an assignment; no configurable value.
  check (dates_source is null or dates_source = any (array['placement', 'unit', 'master', 'override', 'converted']));

-- 3. The resolver: placement -> unit row -> master calendar (intake, then the course's CoE / VoE calendar) -> none.
create or replace function public.asm_qual_students_for_unit(p_unit text)
 returns table(student_id uuid, enrolment_id uuid, intake_id uuid, study_load text, start_date date, end_date date, source text, competent_elsewhere jsonb)
 language sql stable security definer set search_path to 'public'
as $function$
  with u as (select c.id as unit_id, c.course_id, coalesce(c.unit_type, 'core') = 'core' as core from public.cms_course_units c where c.id = p_unit),
  e as (
    select distinct on (en.student_id) en.student_id, en.id as enrolment_id, en.intake_id, ci.study_load,
           coalesce(en.course_start_date, en.planned_start_date, en.enrolled_on) as from_day
      from public.intake_enrolments en join public.course_intakes ci on ci.id = en.intake_id cross join u
     where en.status = 'active' and en.archived_at is null and coalesce(en.course_id, ci.course_id) = u.course_id -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): an active Qualification of the unit's course; no configurable value.
       and (u.core or exists (select 1 from public.lms_unit_students l where l.student_id = en.student_id and l.unit_id = u.unit_id)
            -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): an elective the student is placed in counts as theirs (aXcelerate-linked students have no unit row); no configurable value.
            or exists (select 1 from public.student_unit_placement(en.id, u.unit_id)))
     order by en.student_id, en.enrolled_on desc nulls last, en.id)
  select e.student_id, e.enrolment_id, e.intake_id, e.study_load,
         coalesce(pl.start_date, own.s, m.s, cal.s), coalesce(pl.end_date, own.f, m.f, cal.f),
         -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): placement, then unit row, then master calendar, else waiting; no configurable value.
         case when pl.start_date is not null then 'placement' when own.s is not null then 'unit' when coalesce(m.s, cal.s) is not null then 'master' else 'none' end,
         done.j
    from e cross join u
    left join lateral (select p.start_date, p.end_date from public.student_unit_placement(e.enrolment_id, u.unit_id) p) pl on true
    left join lateral (select l.assigned_start_date s, l.assigned_end_date f from public.lms_unit_students l
       where l.student_id = e.student_id and l.unit_id = u.unit_id and l.assigned_start_date is not null and l.assigned_end_date is not null
       order by (l.qualification_id is not distinct from public.qualification_root_enrolment(e.enrolment_id)) desc, l.assigned_start_date desc limit 1) own on true
    left join lateral (select iu.start_date s, iu.end_date f from public.intake_units iu
       where iu.intake_id = e.intake_id and iu.unit_id = u.unit_id and iu.archived_at is null and iu.start_date is not null and iu.end_date is not null
       -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
       order by (iu.end_date < coalesce(e.from_day, current_date)), iu.start_date limit 1) m on true
    -- the course's master calendar for the student's study load (CoE / VoE): the first window that has not ended before the student starts
    left join lateral (select c.s, c.f from (
         -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
         select cc.start_date s, cc.end_date f from public.course_coe_units cc where cc.course_id = u.course_id and cc.unit_id = u.unit_id and public.enrolment_calendar(e.enrolment_id) = 'coe'
         union all
         -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
         select cv.start_date, cv.end_date from public.course_voe_units cv where cv.course_id = u.course_id and cv.unit_id = u.unit_id and public.enrolment_calendar(e.enrolment_id) = 'voe') c
       -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): the master CoE / VoE calendar of the student's study load; no configurable value.
       order by (c.f < coalesce(e.from_day, current_date)), c.s limit 1) cal on true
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
$function$;

-- The publish preview counts a student placed in a batch week with the students on their own dates.
CREATE OR REPLACE FUNCTION public.asm_qual_preview(p_unit text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when public.asm_is_admin() then coalesce((
    select jsonb_agg(jsonb_build_object('intakeId', z.intake_id, 'intake', ci.name, 'studyLoad', ci.study_load, 'students', z.students,
             'ownDates', z.own, 'masterDates', z.master, 'waiting', z.waiting, 'firstStart', z.first_start, 'lastEnd', z.last_end) order by ci.name)
      from (select q.intake_id, count(*) students, count(*) filter (where q.source in ('placement', 'unit')) own, count(*) filter (where q.source = 'master') master,
                   count(*) filter (where q.source = 'none') waiting, min(q.start_date) first_start, max(q.end_date) last_end
              from public.asm_qual_students_for_unit(p_unit) q group by q.intake_id) z
      join public.course_intakes ci on ci.id = z.intake_id), '[]'::jsonb) end;
$function$;

-- 4. "Your dates changed": at most once per student per change (the new dates are the key); through asm_notify, so the testing mode
--    hold applies. Never during a quiet run (asm.qual_notify = off).
create or replace function public.asm_qual_dates_notice(p_assignment uuid, p_student uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare g public.asm_assignments; v_from timestamptz; v_due timestamptz; v_tz text := public.institution_tz(); v_title text;
begin
  if coalesce(current_setting('asm.qual_notify', true), '') = 'off' then return false; end if;
  select * into g from public.asm_assignments where id = p_assignment;
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  if g.id is null or g.status <> 'open' then return false; end if;
  v_from := public.asm_available_for(g.id, p_student); v_due := public.asm_due_for(g.id, p_student);
  -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): one "dates changed" notice per student per change; no configurable value.
  insert into public.asm_notify_once(assignment_id, event, recipient_key)
  values (g.id, 'dates_changed:' || to_char(v_from at time zone 'UTC', 'YYYYMMDDHH24MI') || '/' || to_char(v_due at time zone 'UTC', 'YYYYMMDDHH24MI'), 'student:' || p_student::text)
  on conflict do nothing;
  if not found then return false; end if;
  select title into v_title from public.asm_assessments where id = g.assessment_id;
  perform public.asm_notify_student(p_student, 'extended', 'Your dates changed: ' || v_title,
    'Opens ' || to_char(v_from at time zone v_tz, 'DD Mon YYYY') || ', due ' || to_char(v_due at time zone v_tz, 'DD Mon YYYY HH24:MI') || '.', null, g.id, g.tenant_id);
  return true;
end $$;
revoke all on function public.asm_qual_dates_notice(uuid, uuid) from public, anon, authenticated;
grant execute on function public.asm_qual_dates_notice(uuid, uuid) to service_role;

-- 5. The sync: unchanged rules, plus: the catch-up can run quietly (asm.qual_notify = off); a date change on an existing assignment sends
--    no "New assessment", only the once-per-change "dates changed" notice (not while the student's dates are overridden).
create or replace function public.asm_qual_sync(p_assessment uuid, p_student uuid default null::uuid)
 returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare x public.asm_assessments; v public.asm_versions; r record; g public.asm_assignments; n integer := 0; v_tz text := public.institution_tz();
  v_from timestamptz; v_due timestamptz; v_late timestamptz; v_grace integer; v_has boolean; v_quiet boolean := coalesce(current_setting('asm.qual_notify', true), '') = 'off';
  v_dates_changed boolean;
begin
  -- a database session (the SQL suites' batch-era fixtures) may turn the sync off; the app cannot set this
  if coalesce(current_setting('asm.qual_sync', true), '') = 'off' then return 0; end if;
  select * into x from public.asm_assessments where id = p_assessment and archived_at is null;
  if x.id is null or x.unit_id is null then return 0; end if;
  -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  select * into v from public.asm_versions where id = x.current_version_id and status = 'published';
  if v.id is null then return 0; end if;
  v_grace := greatest(0, least(90, coalesce((x.settings_override->>'late_grace_days')::integer, (public.asm_effective_settings(x.id)->>'late_grace_days')::integer, 0))); -- rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): late until = due + the assessment's grace days (default 0); no configurable value.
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
      -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): a brand-new assignment notifies; the one-off catch-up runs quietly; no configurable value.
      if not v_quiet then
        perform public.asm_notify_student(r.student_id, 'published', 'New assessment: ' || x.title,
          'Opens ' || to_char(v_from at time zone v_tz, 'DD Mon YYYY') || ', due ' || to_char(v_due at time zone v_tz, 'DD Mon YYYY HH24:MI') || '. Open My Assessments to start.', null, g.id, x.tenant_id);
      end if;
      n := n + 1;
    else
      v_has := exists (select 1 from public.asm_attempts t where t.assignment_id = g.id);
      v_dates_changed := g.available_from is distinct from v_from or g.due_at is distinct from v_due;
      if v_dates_changed or g.late_until is distinct from v_late or g.dates_source is distinct from r.source
         or g.intake_id is distinct from r.intake_id or (not v_has and g.version_id <> v.id) then
        update public.asm_assignments set available_from = v_from, due_at = v_due, late_until = v_late, dates_source = r.source, intake_id = r.intake_id,
               version_id = case when v_has then version_id else v.id end, window_from_master = false, late_until_from_rule = false
         where id = g.id;
        update public.asm_attempts t set due_at = public.asm_due_for(g.id, r.student_id)
         -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
         where t.assignment_id = g.id and t.student_id = r.student_id and t.state = 'draft' and t.due_at is distinct from public.asm_due_for(g.id, r.student_id);
        -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): a date change never sends another "New assessment"; at most one "dates changed" per change; no configurable value.
        if v_dates_changed and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = g.id and s.student_id = r.student_id and s.dates_override) then
          perform public.asm_qual_dates_notice(g.id, r.student_id);
        end if;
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
end $function$;

-- 6. The AVETMISS side: report locks and the unit-row date history.
create table if not exists public.avetmiss_report_locks (
  id uuid primary key default gen_random_uuid(),
  period_from date not null,
  period_to date not null,
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  status text not null check (status in ('submitted', 'locked')),
  note text not null default '' check (char_length(note) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (period_to >= period_from)
);
comment on table public.avetmiss_report_locks is
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  'ASM-DATES-PLACEMENT: periods of a submitted or locked NCVER report. A unit enrolment in such a period is never moved by a batch date change (flagged AVM-DATES-001 instead).';
alter table public.avetmiss_report_locks enable row level security;
revoke all on public.avetmiss_report_locks from anon, authenticated;
grant select on public.avetmiss_report_locks to authenticated;
drop policy if exists avetmiss_report_locks_staff_read on public.avetmiss_report_locks;
create policy avetmiss_report_locks_staff_read on public.avetmiss_report_locks for select to authenticated
  using (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false));

create table if not exists public.avetmiss_unit_date_changes (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,
  unit_id text not null,
  intake_id uuid,
  batch_unit_id uuid,
  old_start date, old_end date, new_start date, new_end date,
  cause text not null check (cause in ('batch date change', 'placement change')),
  applied boolean not null,
  skipped_reason text check (skipped_reason is null or skipped_reason in ('in_locked_report', 'refused')),
  message text check (char_length(message) <= 1000),
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default clock_timestamp()
);
comment on table public.avetmiss_unit_date_changes is
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  'ASM-DATES-PLACEMENT: register history of unit enrolment (NAT00120 source) date changes made by a batch date change: old -> new, applied or skipped and why.';
create index if not exists avetmiss_unit_date_changes_student_idx on public.avetmiss_unit_date_changes (student_id, unit_id);
alter table public.avetmiss_unit_date_changes enable row level security;
revoke all on public.avetmiss_unit_date_changes from anon, authenticated;
grant select on public.avetmiss_unit_date_changes to authenticated;
drop policy if exists avetmiss_unit_date_changes_staff_read on public.avetmiss_unit_date_changes;
create policy avetmiss_unit_date_changes_staff_read on public.avetmiss_unit_date_changes for select to authenticated
  using (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false));

-- Switch view (read-only) write log on the two new tables, as on every public table.
-- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
select public.admin_view_attach('public.avetmiss_report_locks'::regclass);
select public.admin_view_attach('public.avetmiss_unit_date_changes'::regclass);

-- 7a. Unit enrolment dates are permanent (lms_allocation_private.preserve_allocation). One narrow exception, the owner's four conditions.
--     No session setting and no RPC argument opens it: the database itself records a one-row grant in a private table (no rights for anon /
--     authenticated / service_role, written only by lms_allocation_private.unit_row_follow, which nobody but the owner can execute), for the
--     current transaction and that one student / unit, and removes it straight after the update. A direct update by any user, Admin
--     included, is still refused.
create table if not exists lms_allocation_private.unit_date_follow_grants (
  txid bigint not null,
  student_id uuid not null,
  unit_id text not null,
  primary key (txid, student_id, unit_id)
);
revoke all on lms_allocation_private.unit_date_follow_grants from public, anon, authenticated, service_role;
comment on table lms_allocation_private.unit_date_follow_grants is
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  'ASM-DATES-PLACEMENT: one-transaction grant for lms_allocation_private.unit_row_follow to move one unit enrolment''s dates; never readable or writable by a client.';

do $do$
declare
  v_def text := pg_get_functiondef('lms_allocation_private.preserve_allocation()'::regprocedure);
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  v_marker text := ' -- STUDENT-DELETE-EVERYTHING: the confirmed delete of this one student (admin_student_purge).';
  v_block text := $ins$ -- ASM-DATES-PLACEMENT (owner 2026-12-04): a batch week's date change or a placement change moves an unstarted unit enrolment with no outcome that still has its old week's dates (lms_allocation_private.unit_row_follow only).
 if tg_op = 'UPDATE' and tg_table_name = 'lms_unit_students' then
  if exists (select 1 from lms_allocation_private.unit_date_follow_grants g where g.txid = txid_current() and g.student_id = old.student_id and g.unit_id = old.unit_id)
     and new.intake_id is not distinct from old.intake_id and new.unit_id is not distinct from old.unit_id
     and new.student_id is not distinct from old.student_id and new.course_id is not distinct from old.course_id
     and new.allocated_at is not distinct from old.allocated_at and new.carried_from_intake_id is not distinct from old.carried_from_intake_id
     and old.outcome_code is null and old.actual_end_date is null and old.assigned_start_date >= public.course_intake_today() then
   return new;
  end if;
 end if;
$ins$;
begin
  if position('unit_date_follow_grants' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_marker, ''))) / length(v_marker) <> 1 then raise exception 'preserve_allocation: anchor not found exactly once'; end if;
  execute replace(v_def, v_marker, v_block || v_marker);
end
$do$;

-- 7b. One unit enrolment follows its week, under the four conditions, logged either way. Used by a week's date change and by a placement change.
create or replace function lms_allocation_private.unit_row_follow(p_student uuid, p_course text, p_unit text, p_batch_unit uuid,
  p_old_start date, p_old_end date, p_new_start date, p_new_end date, p_cause text)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0; v_today date := public.course_intake_today();
begin
  if (p_old_start, p_old_end) is not distinct from (p_new_start, p_new_end) or p_old_start is null or p_new_start is null then return 0; end if;
  -- aXcelerate-linked students keep aXcelerate as the source of their unit enrolments: nothing to move
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  if not public.unit_enrolment_from_skyline_allowed(p_student) then return 0; end if;
  for r in
    select l.intake_id from public.lms_unit_students l
     -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): no outcome, dates still the old week's, not started (Melbourne); no configurable value.
     where l.student_id = p_student and l.course_id = p_course and l.unit_id = p_unit and l.outcome_code is null and l.actual_end_date is null
       and l.assigned_start_date = p_old_start and l.assigned_end_date = p_old_end and p_old_start >= v_today
  loop
    -- TODO(AVM-LOCKS): avetmiss_report_locks is empty until a report-submission screen records a submitted / locked period; this check and
    -- the audit (AVM-DATES-001) then apply with no change. Until then the "not started" condition keeps any reported unit from moving.
    if exists (select 1 from public.avetmiss_report_locks k where k.period_from <= greatest(p_old_end, p_new_end) and k.period_to >= least(p_old_start, p_new_start)) then
      insert into public.avetmiss_unit_date_changes(student_id, unit_id, intake_id, batch_unit_id, old_start, old_end, new_start, new_end, cause, applied, skipped_reason, message)
      values (p_student, p_unit, r.intake_id, p_batch_unit, p_old_start, p_old_end, p_new_start, p_new_end, p_cause, false, 'in_locked_report', 'The unit enrolment is in a submitted or locked AVETMISS report; left as it was.');
      continue;
    end if;
    begin
      insert into lms_allocation_private.unit_date_follow_grants(txid, student_id, unit_id) values (txid_current(), p_student, p_unit) on conflict do nothing;
      update public.lms_unit_students set assigned_start_date = p_new_start, assigned_end_date = p_new_end
       where intake_id = r.intake_id and unit_id = p_unit and student_id = p_student;
      delete from lms_allocation_private.unit_date_follow_grants where txid = txid_current() and student_id = p_student and unit_id = p_unit;
      insert into public.avetmiss_unit_date_changes(student_id, unit_id, intake_id, batch_unit_id, old_start, old_end, new_start, new_end, cause, applied)
      values (p_student, p_unit, r.intake_id, p_batch_unit, p_old_start, p_old_end, p_new_start, p_new_end, p_cause, true);
      n := n + 1;
    exception when others then
      insert into public.avetmiss_unit_date_changes(student_id, unit_id, intake_id, batch_unit_id, old_start, old_end, new_start, new_end, cause, applied, skipped_reason, message)
      values (p_student, p_unit, r.intake_id, p_batch_unit, p_old_start, p_old_end, p_new_start, p_new_end, p_cause, false, 'refused', left(sqlerrm, 1000));
    end;
  end loop;
  return n;
end $$;
revoke all on function lms_allocation_private.unit_row_follow(uuid, text, text, uuid, date, date, date, date, text) from public, anon, authenticated, service_role;

-- 7c. A batch week's dates changed: the unit rows that follow it, then the assessments of its unit for the students placed in it.
create or replace function public.batch_unit_dates_follow()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform lms_allocation_private.unit_row_follow(x.student_id, x.course_id, x.unit_id, x.bu, x.old_s, x.old_f, x.new_s, x.new_f, 'batch date change')
     from (select distinct e.student_id, e.course_id, a.unit_id, o.id bu, o.start_date old_s, o.end_date old_f, n.start_date new_s, n.end_date new_f
             from old_rows o join new_rows n on n.id = o.id
             -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
             join public.batch_allocations a on a.batch_id = n.id and a.allocation_status in ('active', 'suspended')
             join public.intake_enrolments e on e.id = a.enrolment_id
            -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): only the changed week's students; no configurable value.
            where o.start_date is distinct from n.start_date or o.end_date is distinct from n.end_date) x;
  -- the assessments of the week's unit, for the students placed in that week only (each pair once)
  perform public.asm_qual_sync_safe(p.assessment_id, p.student_id)
     from (select distinct x.id assessment_id, e.student_id
             from old_rows o join new_rows n on n.id = o.id
             -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
             join public.batch_allocations a on a.batch_id = n.id and a.allocation_status = 'active'
             join public.intake_enrolments e on e.id = a.enrolment_id
             -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): re-sync only the changed week's unit and its students; no configurable value.
             join public.asm_assessments x on x.unit_id = a.unit_id and x.archived_at is null and x.current_version_id is not null
            where o.start_date is distinct from n.start_date or o.end_date is distinct from n.end_date) p;
  return null;
end $$;
revoke all on function public.batch_unit_dates_follow() from public, anon, authenticated;

drop trigger if exists zz_asm_dates_follow_batch on public.intake_batch_units;
create trigger zz_asm_dates_follow_batch after update on public.intake_batch_units
  referencing old table as old_rows new table as new_rows for each statement execute function public.batch_unit_dates_follow();

-- 8. A placement made, moved (released + placed again, or its week changed), suspended or released: the unit row follows a move to another
--    week under the same four conditions (cause "placement change"), then the assessments of that unit for that student only.
create or replace function public.batch_allocation_asm_follow()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    -- placed again after a release (batch_move_student, a re-placement): from the student's previous week of the unit to the new one
    perform lms_allocation_private.unit_row_follow(e.student_id, e.course_id, n.unit_id, n.batch_id, pw.start_date, pw.end_date, nw.start_date, nw.end_date, 'placement change')
       from new_rows n
       join public.intake_enrolments e on e.id = n.enrolment_id
       join public.intake_batch_units nw on nw.id = n.batch_id
       -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): the previous placement of the same unit is the old week; no configurable value.
       cross join lateral (select ub.start_date, ub.end_date from public.batch_allocations p join public.intake_batch_units ub on ub.id = p.batch_id
                            where p.enrolment_id = n.enrolment_id and p.unit_id = n.unit_id and p.id <> n.id and p.allocation_status in ('released', 'cancelled')
                            order by coalesce(p.released_at, p.allocated_at) desc limit 1) pw
      -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
      where n.allocation_status = 'active';
    perform public.asm_qual_sync_safe(p.assessment_id, p.student_id)
       from (select distinct x.id assessment_id, e.student_id from new_rows n
               join public.intake_enrolments e on e.id = n.enrolment_id
               -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): re-sync only the placed unit and student; no configurable value.
               join public.asm_assessments x on x.unit_id = n.unit_id and x.archived_at is null and x.current_version_id is not null) p;
  else
    -- the placement's week changed in place
    perform lms_allocation_private.unit_row_follow(e.student_id, e.course_id, n.unit_id, n.batch_id, ow.start_date, ow.end_date, nw.start_date, nw.end_date, 'placement change')
       from old_rows o join new_rows n on n.id = o.id
       join public.intake_enrolments e on e.id = n.enrolment_id
       join public.intake_batch_units ow on ow.id = o.batch_id
       join public.intake_batch_units nw on nw.id = n.batch_id
      -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): a placement moved to another week; no configurable value.
      where o.batch_id is distinct from n.batch_id and n.allocation_status in ('active', 'suspended');
    perform public.asm_qual_sync_safe(p.assessment_id, p.student_id)
       from (select distinct x.id assessment_id, e.student_id from old_rows o join new_rows n on n.id = o.id
               join public.intake_enrolments e on e.id = n.enrolment_id
               -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): re-sync only the placed unit and student; no configurable value.
               join public.asm_assessments x on x.unit_id = n.unit_id and x.archived_at is null and x.current_version_id is not null
              where o.allocation_status is distinct from n.allocation_status or o.batch_id is distinct from n.batch_id) p;
  end if;
  return null;
end $$;
revoke all on function public.batch_allocation_asm_follow() from public, anon, authenticated;

drop trigger if exists zz_asm_follow_allocation_ins on public.batch_allocations;
create trigger zz_asm_follow_allocation_ins after insert on public.batch_allocations
  referencing new table as new_rows for each statement execute function public.batch_allocation_asm_follow();
drop trigger if exists zz_asm_follow_allocation_upd on public.batch_allocations;
create trigger zz_asm_follow_allocation_upd after update on public.batch_allocations
  referencing old table as old_rows new table as new_rows for each statement execute function public.batch_allocation_asm_follow();

-- 8b. My Learning (portal) reads the same placement as the drawer and the assessments: the active one (a suspended placement shows no week).
do $do$
declare
  v_def text := pg_get_functiondef('public.portal_my_learning()'::regprocedure);
  v_a1 text := 'left join lateral (select b.start_date, b.end_date, b.batch_type from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id';
  v_b1 text := 'left join lateral (select b.start_date, b.end_date, b.batch_type from public.student_unit_placement(en.id, cu.id) sp join public.intake_batch_units b on b.id = sp.batch_unit_id';
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  v_a2 text := 'where a.enrolment_id = en.id and a.unit_id = cu.id and a.allocation_status in (''active'', ''suspended'') order by a.allocated_at desc limit 1) bb on true';
  v_b2 text := ') bb on true';
begin
  if position('student_unit_placement' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_a1, ''))) / length(v_a1) <> 1 then raise exception 'portal_my_learning: placement anchor 1 not found exactly once'; end if;
  if (length(v_def) - length(replace(v_def, v_a2, ''))) / length(v_a2) <> 1 then raise exception 'portal_my_learning: placement anchor 2 not found exactly once'; end if;
  execute replace(replace(v_def, v_a1, v_b1), v_a2, v_b2);
end
$do$;

-- 9. Clear override: the student goes back to the resolved dates (placement / unit / master). Admin or RTO Manager, reason required, logged;
--    one "dates changed" notice at most (through the testing mode hold).
create or replace function public.asm_qual_override_clear(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x public.asm_assessments; v_student uuid := public.asm_json_uuid(p_data, 'studentId'); g public.asm_assignments; q record;
  v_reason text := btrim(coalesce(p_data->>'reason', '')); v_old jsonb; v_new jsonb;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager clears an override.' using errcode = '42501'; end if;
  -- rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): clearing an override needs a reason and is logged; no configurable value.
  if char_length(v_reason) < 3 then raise exception 'Give a reason for clearing the override (it is recorded).' using errcode = '23514'; end if;
  select * into x from public.asm_assessments where id = public.asm_json_uuid(p_data, 'assessmentId') and public.tenant_scope(tenant_id);
  if x.id is null then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  select * into g from public.asm_assignments a where a.assessment_id = x.id and a.only_student_id = v_student and a.from_qualification and a.status <> 'cancelled';
  if g.id is null or not exists (select 1 from public.asm_assignment_students s where s.assignment_id = g.id and s.student_id = v_student and s.dates_override) then
    raise exception 'This student has no date override.' using errcode = '22023';
  end if;
  select * into q from public.asm_qual_students(x.id) s where s.student_id = v_student;
  if q.start_date is null then
    raise exception 'There are no unit dates to go back to yet: place the student in a batch week or give the unit dates first.' using errcode = '22023';
  end if;
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  v_old := jsonb_build_object('availableFrom', public.asm_available_for(g.id, v_student), 'dueAt', public.asm_due_for(g.id, v_student), 'lateUntil', public.asm_late_until_for(g.id, v_student));
  update public.asm_assignment_students set dates_override = false, available_from = null, due_at = null, late_until = null, override_reason = null,
         updated_by = auth.uid(), updated_at = now()
   where assignment_id = g.id and student_id = v_student;
  perform public.asm_qual_sync(x.id, v_student);
  update public.asm_attempts t set due_at = public.asm_due_for(g.id, v_student)
   -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
   where t.assignment_id = g.id and t.student_id = v_student and t.state = 'draft' and t.due_at is distinct from public.asm_due_for(g.id, v_student);
  v_new := jsonb_build_object('availableFrom', public.asm_available_for(g.id, v_student), 'dueAt', public.asm_due_for(g.id, v_student), 'lateUntil', public.asm_late_until_for(g.id, v_student));
  perform public.asm_log('admin', 'student_dates_override_cleared', 'assignment', g.id::text,
    jsonb_build_object('studentId', v_student, 'old', v_old, 'new', v_new, 'source', q.source, 'reason', v_reason), x.tenant_id);
  if v_old is distinct from v_new then perform public.asm_qual_dates_notice(g.id, v_student); end if;
  return jsonb_build_object('ok', true, 'source', q.source) || v_new;
end $$;
revoke all on function public.asm_qual_override_clear(jsonb) from public, anon;
grant execute on function public.asm_qual_override_clear(jsonb) to authenticated, service_role;

-- 10. AVETMISS audit: a unit enrolment left on old dates because its report is locked (or a guard refused the move).
do $do$
declare
  v_def text := pg_get_functiondef('public.avetmiss_full_audit(date, date)'::regprocedure);
  v_marker text := '  -- The NAT files of the period.';
  -- rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): assessment and unit dates follow the student drawer (placement); fixed rules, no configurable value.
  v_block text := $ins$  -- AVM-DATES-001: a batch date change or a placement change could not move a unit enrolment (in a submitted or locked report, or refused by a guard).
  -- TODO(AVM-LOCKS): no screen records avetmiss_report_locks yet; once a report submission writes its period there, lms_allocation_private.unit_row_follow
  -- skips the rows of that period and this check lists them, with no further change. Until then "not started" keeps any reported unit from moving.
  return query select 'consistency'::text, 'warning'::text, 'lms_unit_students'::text, c.student_id::text, 'assigned_start_date'::text, 'AVM-DATES-001'::text,
    ('Unit ' || coalesce(cu.code, c.unit_id) || ': the week moved (' || c.cause || ') from ' || to_char(c.old_start, 'DD/MM/YYYY') || '-' || to_char(c.old_end, 'DD/MM/YYYY')
      || ' to ' || to_char(c.new_start, 'DD/MM/YYYY') || '-' || to_char(c.new_end, 'DD/MM/YYYY') || ' but the unit enrolment kept its dates ('
      || case c.skipped_reason when 'in_locked_report' then 'it is in a submitted or locked report' else 'refused: ' || coalesce(c.message, '') end || ').')::text
    from (select distinct on (d.student_id, d.unit_id, d.intake_id) d.* from avetmiss_unit_date_changes d order by d.student_id, d.unit_id, d.intake_id, d.changed_at desc) c
    join lms_unit_students l on l.student_id = c.student_id and l.unit_id = c.unit_id and l.intake_id is not distinct from c.intake_id
    left join cms_course_units cu on cu.id = c.unit_id
   where not c.applied and l.assigned_start_date = c.old_start and l.assigned_end_date = c.old_end
     and c.old_start <= p_to and c.old_end >= p_from;

$ins$;
begin
  if position(v_marker in v_def) = 0 then raise exception 'marker not found in avetmiss_full_audit'; end if;
  if position('AVM-DATES-001' in v_def) > 0 then return; end if;
  execute replace(v_def, v_marker, v_block || v_marker);
end
$do$;

-- 11. One-off catch-up, quietly (owner answer 2): every published assessment re-resolves its students' dates; nobody is notified.
--     Overrides are kept (Abhijit's is cleared by the owner after release with "Clear override").
do $do$
declare x record;
begin
  perform set_config('asm.qual_notify', 'off', true);
  for x in select a.id from public.asm_assessments a where a.archived_at is null and a.unit_id is not null and a.current_version_id is not null loop
    perform public.asm_qual_sync_safe(x.id, null);
  end loop;
  perform set_config('asm.qual_notify', '', true);
end
$do$;
