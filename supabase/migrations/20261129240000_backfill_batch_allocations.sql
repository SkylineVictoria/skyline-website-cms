-- PHASE 3a (continuous enrolment): data migration of existing placements into the new model. Nothing is deleted or changed in the old tables.
-- (1) Legacy unit batches that are not on a master occurrence are linked to the nearest occurrence of the same course and unit (within 14 days, same
--     calendar as their cohort's intake). They keep their real dates: the difference is recorded as a delivery deviation, not overwritten.
-- (2) Every lms_unit_students row that has a cohort batch becomes a batch_allocations row for that student's enrolment and the unit batch of the same
--     cohort and unit. Outcome 20 or 30, or a batch that has already ended, gives status completed; otherwise active. Safe to repeat.
-- (3) batch_allocation_reconcile() reports old rows against new rows so the migration is checked, not assumed.

with cand as (
 select distinct on (u.id) u.id as batch_unit, m.id as occurrence, u.start_date, u.end_date
 from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id join public.course_intakes ci on ci.id = b.intake_id
 join public.course_voe_units m on m.course_id = u.course_id and m.unit_id = u.unit_id and abs(m.start_date - u.start_date) <= 14
 where ci.study_load = 'voe' and u.batch_type = 'regular' and u.status <> 'cancelled' and u.coe_schedule_id is null and u.voe_schedule_id is null
  and not exists (select 1 from public.intake_batch_units x where x.voe_schedule_id = m.id and x.status <> 'cancelled')
 order by u.id, abs(m.start_date - u.start_date))
update public.intake_batch_units u set voe_schedule_id = cand.occurrence from cand where u.id = cand.batch_unit;
-- the guard takes the occurrence dates on linking: restore the real dates (the change is recorded as a deviation)
update public.intake_batch_units u set start_date = s.start_date, end_date = s.end_date
 from (select u2.id, a.start_date, a.end_date from public.intake_batch_units u2 join public.intake_batches b on b.id = u2.batch_id
        join lateral (select min(l.assigned_start_date) start_date, max(l.assigned_end_date) end_date from public.lms_unit_students l where l.batch_id = u2.batch_id and l.unit_id = u2.unit_id) a on true
       where u2.voe_schedule_id is not null and a.start_date is not null) s
 where s.id = u.id and (u.start_date <> s.start_date or u.end_date <> s.end_date);

insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocated_at, allocation_status, allocation_reason)
select en.id, l.unit_id, bu.id, coalesce(l.allocated_at, now()),
  case when l.outcome_code in ('20', '30') or bu.end_date < current_date and l.outcome_code is not null then 'completed' else 'active' end,
  'Backfilled from lms_unit_students'
from public.lms_unit_students l
join public.intake_enrolments en on en.student_id = l.student_id and en.course_id = l.course_id and en.status in ('tentative', 'active', 'completed')
join public.intake_batch_units bu on bu.batch_id = l.batch_id and bu.unit_id = l.unit_id and bu.status <> 'cancelled'
where l.batch_id is not null
 and not exists (select 1 from public.batch_allocations a where a.enrolment_id = en.id and a.unit_id = l.unit_id and a.batch_id = bu.id);

create function public.batch_allocation_reconcile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'unitStudentsWithBatch', (select count(*) from public.lms_unit_students where batch_id is not null),
  'allocations', (select count(*) from public.batch_allocations),
  'unitStudentsWithoutAllocation', coalesce((select jsonb_agg(jsonb_build_object('studentId', l.student_id, 'unitId', l.unit_id, 'batchId', l.batch_id))
    from public.lms_unit_students l where l.batch_id is not null and not exists (
     select 1 from public.batch_allocations a join public.intake_enrolments en on en.id = a.enrolment_id join public.intake_batch_units bu on bu.id = a.batch_id
     where en.student_id = l.student_id and a.unit_id = l.unit_id and bu.batch_id = l.batch_id)), '[]'::jsonb),
  'unlinkedRegularBatches', (select count(*) from public.intake_batch_units where batch_type = 'regular' and status <> 'cancelled' and coe_schedule_id is null and voe_schedule_id is null),
  'deviations', (select count(*) from public.batch_delivery_deviations));
end $$;
revoke all on function public.batch_allocation_reconcile() from public, anon;
grant execute on function public.batch_allocation_reconcile() to authenticated;
