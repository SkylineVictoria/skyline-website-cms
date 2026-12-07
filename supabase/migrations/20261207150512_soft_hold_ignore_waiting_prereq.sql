-- SOFT-HOLD + BATCH-FULL-PREREQ-HOLD: a student waiting to finish the PreReq (batch_students.waiting_prereq) holds no seat,
-- so he doesn't confirm the Regular batch's rooms and trainers either; they are booked when he actually joins (waiting_prereq -> false).
create or replace function public.batch_is_soft(p_batch uuid)
 returns boolean language sql stable security definer set search_path to 'public' as $f$
 select coalesce((select lower(coalesce(b.calendar, '')) in ('coe', 'voe') and b.archived_at is null
   and not exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null and not s.waiting_prereq)
   and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.archived_at is null
                     and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')
                     and not exists (select 1 from public.batch_students w where w.batch_id = b.id and w.enrolment_id = e.id and w.archived_at is null and w.waiting_prereq))
   and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                    where u.batch_id = b.id and a.allocation_status in ('active', 'suspended'))
  from public.intake_batches b where b.id = p_batch), false);
$f$;

do $do$ declare v uuid; begin
 for v in select distinct s.batch_id from public.batch_students s where s.waiting_prereq loop perform public.batch_soft_sync(v); end loop;
end $do$;