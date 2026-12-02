-- ENROLMENT-UNIT-STATUS (owner 2026-12-02: "in the Qualification / Enrolment screen show with each unit its assessment status, the days
-- delivered, and a last column from AVETMISS for every status; no other changes"). Read only: per unit of the enrolment's course,
--  * assessment: the latest result (Competent / Not yet competent with office use waiting or done), else the latest attempt's state
--    (draft, submitted, being marked, returned, marked), else not submitted / no assessment;
--  * delivery: the days and hours SLIT delivered to the student (delivery_sessions: done classes, not while paused) and the unit's RTO hours;
--  * avetmiss: the unit row's AVETMISS outcome code and its label (or no result yet / no unit row).
begin;

create or replace function public.enrolment_unit_status(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments;
begin
  if not (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false)) then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS): each unit's assessment, delivery and AVETMISS status, shown only; no configurable value.
  return coalesce((select jsonb_object_agg(cu.id, jsonb_build_object(
      'assessment', (select case
          when o.outcome = 'C' and ou.status = 'done' then 'Competent · office use done'
          when o.outcome = 'C' then 'Competent · office use waiting'
          when o.outcome = 'NYC' then 'Not yet competent'
          when t.state = 'final' then 'Marked'
          when t.state = 'returned' then 'Returned to student'
          when t.state = 'marking' then 'Being marked'
          when t.state = 'submitted' then 'Submitted'
          when t.state = 'draft' then 'Started (draft)'
          when exists (select 1 from public.asm_assignments a join public.asm_assessments s on s.id = a.assessment_id
                        where s.unit_id = cu.id and (a.only_student_id = e.student_id
                          or a.unit_batch_id in (select b.batch_id from public.batch_allocations b where b.enrolment_id = e.id)
                          or (a.unit_batch_id is null and a.only_student_id is null and a.intake_id = e.intake_id))) then 'Not submitted'
          when exists (select 1 from public.asm_assessments s where s.unit_id = cu.id and s.archived_at is null) then 'Not assigned'
          else 'No assessment' end
        from (select 1) one
        left join lateral (select x.outcome, x.id from public.asm_unit_outcomes x where x.student_id = e.student_id and x.unit_id = cu.id order by x.signed_at desc nulls last limit 1) o on true
        left join lateral (select y.status from public.asm_office_use y where y.outcome_id = o.id) ou on true
        left join lateral (select z.state from public.asm_attempts z join public.asm_assignments a on a.id = z.assignment_id join public.asm_assessments s on s.id = a.assessment_id
                            where s.unit_id = cu.id and z.student_id = e.student_id and z.state <> 'void' order by z.created_at desc limit 1) t on true),
      'deliveredDays', (select count(distinct x.session_date) from public.delivery_sessions(e.student_id, cu.id) x where x.delivered and not x.paused),
      'deliveredHours', public.delivery_hours(e.student_id, cu.id),
      'neededHours', public.unit_required_hours(cu.id),
      'avetmiss', (select r.outcome_code from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),
      'avetmissLabel', (select a.label from public.lms_unit_students r join public.avetmiss_codes a on a.code_set = 'outcome' and a.code = r.outcome_code
                         where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),
      'unitRow', exists (select 1 from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id)))
    from public.cms_course_units cu where cu.course_id = e.course_id and cu.archived_at is null), '{}'::jsonb);
end $$;
revoke all on function public.enrolment_unit_status(uuid) from public, anon;
grant execute on function public.enrolment_unit_status(uuid) to authenticated;

commit;
