-- UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): a student enrolled in Skyline (not from aXcelerate) gets the unit enrolment
-- (lms_unit_students, the NAT00120 training activity) when an RTO Manager or the scheduler allocates them to a batch for the unit, and
-- a trainer's unit outcome recorded before that row existed (parked in avetmiss_outcome_reconcile as no_unit_enrolment) is applied.
--  * Cause: only the aXcelerate import created unit enrolments. A Skyline-enrolled student on a unit batch had none, so the trainer's
--    Competent (asm_unit_outcomes) never reached NAT00120, the unit status (student_units), "N of M units competent" or the AVETMISS file.
--  * Never a duplicate: a unit enrolment that already exists for the student, course and unit (any intake, any source, the same rule as
--    axcelerate_import_unit_results) is reused; the primary key also refuses a second one per intake, unit and student.
--  * aXcelerate-linked students are skipped (owner 2026-11-30, until it is confirmed whether SLIT reports to NCVER from aXcelerate): they get
--    unit enrolments only from the aXcelerate import. The one check is public.unit_enrolment_from_skyline_allowed(student); to lift the
--    limit, replace its body with "select true" (documented in docs/compliance/AVETMISS.md, AVM-ACT-04).
--  * The row's AVETMISS values come from existing data only: intake, course, student and unit from the enrolment and the allocation;
--    planned dates from the unit batch; funding (enrolment), delivery mode (course), delivery location (avetmiss_batch_location, which now
--    also reads the allocated unit batch's classroom), cohort batch and qualification link by the table's own triggers; the unit's RTO
--    hours, field of education and VET flag are checked by lms_unit_students_avetmiss. When a value is missing the row is not created
--    (the allocation still stands) and unit_enrolment_ensure returns the reason.
--  * The trainer's outcome -> NAT00120 rule (C = 20; NYC = 70 with attempts left, else 30; dates) moves unchanged into
--    public.asm_outcome_apply, called by the existing trigger and by the parked-outcome step.
-- Additive: new functions and a trigger on batch_allocations; asm_outcome_to_avetmiss and avetmiss_batch_location are replaced with the same
-- behaviour plus the above. No row is changed by this file (existing allocations: the separate, idempotent backfill).
-- Down: drop trigger batch_allocations_unit_enrolment on public.batch_allocations; re-run asm_outcome_to_avetmiss and avetmiss_batch_location
-- from their previous migrations; drop the functions unit_enrolment_ensure(uuid, text), unit_enrolment_apply_parked(uuid, text),
-- unit_enrolment_from_skyline_allowed(uuid), asm_outcome_apply(uuid, boolean), unit_enrolment_on_allocation().
begin;

-- the one switch: may Skyline create this student's unit enrolments? (no while the student is linked to aXcelerate)
-- rule-policy: technical unit-enrolment-source UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): one source of unit enrolments per student until the NCVER reporting system is confirmed; no configurable value.
create or replace function public.unit_enrolment_from_skyline_allowed(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 select not exists (select 1 from public.axcelerate_links l where l.entity = 'student' and l.target_table = 'public.enrollment_students' and l.target_id = p_student::text);
$$;
-- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
comment on function public.unit_enrolment_from_skyline_allowed(uuid) is 'UNIT-ENROLMENT-FROM-ALLOCATION: false for an aXcelerate-linked student (unit enrolments only from the import). To lift: body "select true". See docs/compliance/AVETMISS.md AVM-ACT-04.';

-- the trainer's unit outcome -> the unit enrolment's NAT00120 outcome (unchanged rule, from asm_outcome_to_avetmiss). p_log: record a
-- reconcile row when there is not exactly one unit enrolment. Returns the code applied, or the reason it was not.
-- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
create or replace function public.asm_outcome_apply(p_outcome uuid, p_log boolean default true) returns text
language plpgsql security definer set search_path = public as $$
declare
  o public.asm_unit_outcomes; v_day date;
  v_assignment uuid; v_used integer := 0; v_max integer; v_code text; v_matches integer;
begin
  select * into o from public.asm_unit_outcomes where id = p_outcome;
  if o.id is null then return 'no_outcome'; end if;
  v_day := (o.signed_at at time zone public.institution_tz())::date;
  if o.outcome = 'C' then
    v_code := '20';
  elsif o.outcome = 'NYC' then
    select t.assignment_id into v_assignment
      from asm_attempts t join asm_assignments a on a.id = t.assignment_id
     where a.assessment_id = o.assessment_id and t.student_id = o.student_id
     order by t.attempt_no desc, t.created_at desc limit 1;
    select count(*) into v_used
      from asm_attempts t join asm_assignments a on a.id = t.assignment_id
     where a.assessment_id = o.assessment_id and t.student_id = o.student_id
       and t.voided_at is null and t.submitted_at is not null and t.attempt_no > public.asm_round_start(t.assignment_id, t.student_id);
    v_max := case when v_assignment is not null then asm_max_attempts(v_assignment) end;
    v_code := case when v_max is null or v_used >= v_max then '30' else '70' end;
  else
    return 'not_reportable';
  end if;

  -- Exactly one unit enrolment (training activity) may take this result.
  select count(*) into v_matches from lms_unit_students u
   where u.student_id = o.student_id and u.unit_id = o.unit_id
     and (o.intake_id is null or u.intake_id = o.intake_id);
  if v_matches <> 1 then
    if p_log then
      insert into avetmiss_outcome_reconcile (outcome_id, student_id, unit_id, intake_id, reason, matches)
      values (o.id, o.student_id, o.unit_id, o.intake_id,
              -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
              case when v_matches = 0 then 'no_unit_enrolment' else 'ambiguous_unit_enrolment' end, v_matches);
    end if;
    -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
    return case when v_matches = 0 then 'no_unit_enrolment' else 'ambiguous_unit_enrolment' end;
  end if;

  update lms_unit_students u
     set outcome_code = v_code, outcome_recorded_at = now(), outcome_recorded_by = o.signed_by,
         actual_end_date = case when v_code = '70' then null else v_day end,
         actual_start_date = coalesce(u.actual_start_date, least(u.assigned_start_date, v_day))
   where u.student_id = o.student_id and u.unit_id = o.unit_id
     and (o.intake_id is null or u.intake_id = o.intake_id)
     and coalesce(u.outcome_code, '') not in ('40', '41', '51', '52', '60', '61');
  return v_code;
end $$;
revoke all on function public.asm_outcome_apply(uuid, boolean) from public, anon, authenticated;

create or replace function public.asm_outcome_to_avetmiss() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.asm_outcome_apply(new.id, true);
  return null;
end $$;

-- a parked outcome (recorded while the student had no unit enrolment) is applied once the unit enrolment exists: the student's
-- current outcome for the unit (the latest one no later outcome replaces); the parked rows are then closed with what was applied
create or replace function public.unit_enrolment_apply_parked(p_student uuid, p_unit text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_outcome uuid; v_result text;
begin
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 if not exists (select 1 from public.avetmiss_outcome_reconcile r where r.student_id = p_student and r.unit_id = p_unit and r.resolved_at is null and r.reason = 'no_unit_enrolment') then
  return null;
 end if;
 select o.id into v_outcome from public.asm_unit_outcomes o
  where o.student_id = p_student and o.unit_id = p_unit and not exists (select 1 from public.asm_unit_outcomes n where n.supersedes_id = o.id)
  order by o.signed_at desc limit 1;
 if v_outcome is null then return null; end if;
 begin
  v_result := public.asm_outcome_apply(v_outcome, false);
 exception when check_violation then
  -- an AVETMISS value the outcome needs is missing (e.g. no delivery location yet): it stays parked, the allocation stands
  return 'not_applied: ' || sqlerrm;
 end;
 if v_result ~ '^[0-9]{2}$' then
  update public.avetmiss_outcome_reconcile r set resolved_at = now(), resolved_by = coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid),
    -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
    resolution_note = format('Applied to the unit enrolment created from the batch allocation: outcome %s (from the unit outcome signed %s).', v_result,
      (select to_char(o.signed_at at time zone public.institution_tz(), 'DD Mon YYYY') from public.asm_unit_outcomes o where o.id = v_outcome))
   -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
   where r.student_id = p_student and r.unit_id = p_unit and r.resolved_at is null and r.reason = 'no_unit_enrolment';
 end if;
 return v_result;
end $$;
revoke all on function public.unit_enrolment_apply_parked(uuid, text) from public, anon, authenticated;

-- the unit enrolment for an allocated unit: reused when one exists (any source), skipped for an aXcelerate-linked student, else created
-- from existing data; then a parked outcome is applied. Never raises for a missing AVETMISS value: returns it.
create or replace function public.unit_enrolment_ensure(p_enrolment uuid, p_unit text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.intake_enrolments; bu record; v_applied text;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 if e.id is null then return jsonb_build_object('action', 'none', 'reason', 'no_enrolment'); end if;
 if exists (select 1 from public.lms_unit_students u where u.student_id = e.student_id and u.course_id = e.course_id and u.unit_id = p_unit) then
  v_applied := public.unit_enrolment_apply_parked(e.student_id, p_unit);
  return jsonb_build_object('action', 'reused', 'outcomeApplied', v_applied);
 end if;
 if not public.unit_enrolment_from_skyline_allowed(e.student_id) then
  return jsonb_build_object('action', 'skipped', 'reason', 'axcelerate_linked');
 end if;
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 if e.intake_id is null or e.course_id is null then return jsonb_build_object('action', 'none', 'reason', 'enrolment_without_intake'); end if;
 select b.start_date, b.end_date into bu from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
  -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
  where a.enrolment_id = p_enrolment and a.unit_id = p_unit and a.allocation_status in ('active', 'suspended', 'completed') order by a.allocated_at desc limit 1;
 if bu.start_date is null then return jsonb_build_object('action', 'none', 'reason', 'no_allocation'); end if;
 begin
  insert into public.lms_intake_students(intake_id, student_id) values (e.intake_id, e.student_id) on conflict do nothing;
  insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, assigned_start_date, assigned_end_date, funding_source_code)
  values (e.intake_id, p_unit, e.student_id, e.course_id, bu.start_date, bu.end_date, e.funding_source_code);
 exception when check_violation or foreign_key_violation or not_null_violation then
  return jsonb_build_object('action', 'error', 'reason', 'avetmiss_values_missing', 'message', sqlerrm);
 end;
 v_applied := public.unit_enrolment_apply_parked(e.student_id, p_unit);
 return jsonb_build_object('action', 'created', 'outcomeApplied', v_applied);
end $$;
revoke all on function public.unit_enrolment_ensure(uuid, text) from public, anon, authenticated;

create or replace function public.unit_enrolment_on_allocation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 if new.allocation_status not in ('active', 'suspended', 'completed') then return null; end if;
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 if tg_op = 'UPDATE' and old.allocation_status in ('active', 'suspended', 'completed') then return null; end if;
 perform public.unit_enrolment_ensure(new.enrolment_id, new.unit_id);
 return null;
end $$;
revoke all on function public.unit_enrolment_on_allocation() from public, anon, authenticated;
drop trigger if exists batch_allocations_unit_enrolment on public.batch_allocations;
create trigger batch_allocations_unit_enrolment after insert or update of allocation_status on public.batch_allocations
 for each row execute function public.unit_enrolment_on_allocation();

-- the delivery location also from the allocated unit batch's classroom (after face-to-face sessions, before the cohort's room)
do $mig$
declare d text := pg_get_functiondef('public.avetmiss_batch_location(uuid,uuid,text)'::regprocedure);
 a text := '    (select c.location_id
       from my_batches mb';
 n integer;
begin
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 if position('UNIT-ENROLMENT-FROM-ALLOCATION' in d) > 0 then return; end if;
 d := replace(d, E'\r\n', E'\n');
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
 if n <> 1 then raise exception 'UNIT-ENROLMENT-FROM-ALLOCATION location anchor found % times, expected 1', n; end if;
 execute replace(d, a, '    -- UNIT-ENROLMENT-FROM-ALLOCATION: the classroom of the unit batch the student is allocated to
    (select c.location_id
       from intake_enrolments e
       -- rule-policy: technical unit-enrolment-from-allocation UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): unit enrolment from the allocation, single source per student, the unchanged outcome rule; no configurable value.
       join batch_allocations ba on ba.enrolment_id = e.id and ba.unit_id = p_unit and ba.allocation_status in (''active'', ''suspended'', ''completed'')
       join intake_batch_units ib on ib.id = ba.batch_id
       join classrooms c on c.id = ib.classroom_id and c.location_id is not null
      where e.intake_id = p_intake and e.student_id = p_student and e.archived_at is null
      order by ba.allocated_at desc
      limit 1),
' || a);
end $mig$;

commit;
