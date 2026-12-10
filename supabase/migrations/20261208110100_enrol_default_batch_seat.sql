-- AUTO-PARALLEL-BATCH follow-up (owner 2026-12-08): a new enrolment's first membership goes to the intake's first batch with a free
-- seat (the first batch, else one of its parallel batches), not always the first batch. Before this, enrolling into a parallel batch
-- (chosen in Enrol in batch, or made by lms.parallel_batch_auto) failed with "This batch is full" when the first batch was full,
-- because the enrolment row's trigger placed the student there before intake_enrol_student moved them.
-- rule-policy: technical enrol-default-batch-seat 2026-12-08 owner (AUTO-PARALLEL-BATCH): first batch with a free seat; no configurable value.
create or replace function public.intake_enrolments_batch_sync()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_first uuid;
begin
  if tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id then
    update public.batch_students bs set archived_at = now(), archive_reason = 'Moved to another intake'
     where bs.enrolment_id = new.id and bs.archived_at is null
       and bs.batch_id in (select b.id from public.intake_batches b where b.intake_id = old.intake_id);
  end if;
  if new.status = 'active' and new.intake_id is not null
     and not exists (select 1 from public.batch_students bs join public.intake_batches b on b.id = bs.batch_id
                      where bs.enrolment_id = new.id and bs.archived_at is null and b.intake_id = new.intake_id) then
    v_first := public.intake_default_batch(new.intake_id);
    insert into public.batch_students (enrolment_id, batch_id) values (new.id, coalesce(public.batch_with_seat(v_first), v_first));
  end if;
  return null;
end $function$;
