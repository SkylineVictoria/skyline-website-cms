-- SCHEDULING-EXCEPTION-CLOSE (owner 2026-11-30): a "No batch for this unit" (or "Batches full") exception closes itself once the
-- student is allocated to a batch for that unit.
--  * Cause: the exception is raised when the enrolment is confirmed and no batch exists yet; an RTO Manager then creates a unit batch
--    and allocates the student (batch_allocate), but only the scheduler's own allocation closed exceptions, so it stayed open: the red
--    "No batch for this unit" banner, "1 to do" on the enrolment and the Overview badge.
--  * Now: an allocation that is (or becomes) active, suspended or completed resolves the open no_prerequisite_batch, no_regular_batch,
--    no_catchup_batch and capacity_full exceptions of the same enrolment and unit, with a note naming the batch and its dates
--    (resolved_by: the allocating user, else the system id the scheduler uses). Trainer / student conflicts, break reviews and
--    calendar notices are left for a person to decide.
--  * Exceptions already stale are closed by the separate, idempotent backfill (the same update for allocations that exist).
-- Additive: a new trigger function and trigger on batch_allocations; no row is changed by this file. Down: drop trigger
-- batch_allocations_close_exceptions on public.batch_allocations; drop function public.scheduling_exceptions_close_on_allocation().
begin;

create or replace function public.scheduling_exceptions_close_on_allocation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_batch record;
begin
 -- rule-policy: technical scheduling-exception-close SCHEDULING-EXCEPTION-CLOSE (owner 2026-11-30): an allocation answers the "no batch" exceptions of its unit; no configurable value.
 if new.allocation_status not in ('active', 'suspended', 'completed') then return null; end if;
 if tg_op = 'UPDATE' and old.allocation_status in ('active', 'suspended', 'completed') then return null; end if;
 select b.start_date, b.end_date, b.batch_type into v_batch from public.intake_batch_units b where b.id = new.batch_id;
 -- rule-policy: technical scheduling-exception-close SCHEDULING-EXCEPTION-CLOSE (owner 2026-11-30): closing note of an answered exception; no configurable value.
 update public.scheduling_exceptions x
    set status = 'resolved', resolved_at = now(), resolved_by = coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid),
        resolution_note = format('Resolved: the student was allocated to a %s batch for this unit (%s to %s).', coalesce(v_batch.batch_type, 'unit'),
          -- rule-policy: technical scheduling-exception-close SCHEDULING-EXCEPTION-CLOSE (owner 2026-11-30): closing note of an answered exception; no configurable value.
          to_char(v_batch.start_date, 'DD Mon YYYY'), to_char(v_batch.end_date, 'DD Mon YYYY'))
  where x.enrolment_id = new.enrolment_id and x.unit_id = new.unit_id and x.status = 'open'
    -- rule-policy: technical scheduling-exception-close SCHEDULING-EXCEPTION-CLOSE (owner 2026-11-30): the kinds an allocation answers, as the scheduler's own allocation does.
    and x.kind in ('no_prerequisite_batch', 'no_regular_batch', 'no_catchup_batch', 'capacity_full');
 return null;
end $$;
revoke all on function public.scheduling_exceptions_close_on_allocation() from public, anon, authenticated;

drop trigger if exists batch_allocations_close_exceptions on public.batch_allocations;
create trigger batch_allocations_close_exceptions after insert or update of allocation_status on public.batch_allocations
 for each row execute function public.scheduling_exceptions_close_on_allocation();

commit;
