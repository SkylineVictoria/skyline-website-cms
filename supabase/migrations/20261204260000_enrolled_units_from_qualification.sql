-- PRACTICE-UNITS-FROM-QUALIFICATION (owner, 2026-12-04: "one student has practice material, I can't see that MCQ view").
-- student_enrolled_unit_ids read only the intake's units (intake_units). Under continuous enrolment a student's units are their
-- Qualification's units (student_units, one row per enrolment and unit) and the intake can list none: ABHIJIT, HEMPRASAD and
-- MIHIRKUMAR have 34 units each and an intake with 0, so Practice, Learn with AI and My learning found no unit for them.
--  * student_enrolled_unit_ids = the intake's units (as before) plus the units of the student's live Qualifications (student_units),
--    except a unit withdrawn from the Qualification. Same enrolment statuses as before.
-- Grants are kept (create or replace). Nothing reportable changes; nothing is written.
-- rule-policy: technical practice-units-from-qualification 2026-12-04 owner (PRACTICE-UNITS-FROM-QUALIFICATION): the same enrolment statuses as before, read from the Qualification too; no configurable value.
begin;

create or replace function public.student_enrolled_unit_ids(p_student uuid) returns setof text
language sql stable security definer set search_path = public as $$
  select iu.unit_id
  from public.intake_enrolments e
  join public.intake_units iu on iu.intake_id = e.intake_id
  -- rule-policy: technical practice-units-from-qualification 2026-12-04 owner (PRACTICE-UNITS-FROM-QUALIFICATION): enrolment statuses unchanged; no configurable value.
  where p_student is not null and e.student_id = p_student and e.status in ('active', 'deferred', 'suspended', 'completed')
  union
  select su.unit_id
  from public.intake_enrolments e
  join public.student_units su on su.enrolment_id = e.id
  -- rule-policy: technical practice-units-from-qualification 2026-12-04 owner (PRACTICE-UNITS-FROM-QUALIFICATION): enrolment statuses unchanged, withdrawn units left out; no configurable value.
  where p_student is not null and e.student_id = p_student and e.status in ('active', 'deferred', 'suspended', 'completed')
    and su.internal_status <> 'withdrawn';
$$;

commit;
