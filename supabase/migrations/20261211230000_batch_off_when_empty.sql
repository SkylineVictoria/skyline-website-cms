-- BATCH-OFF-WHEN-EMPTY (owner, 2026-12-11: "batch should be deactivated when last student go away"). With the morning's batch rules back
-- (BATCH-LOGIC-MORNING, 20261211220000), a batch (Regular, PreReq or Catch-up) whose last student is gone is deactivated at the end of
-- that change, as an Admin's Deactivate does (the same steps as batch_set_active(batch, false), written by the system: future classes without attendance or changes wait in
-- class_sessions_on_hold, its rooms and trainers are free for other batches; Activate puts them back).
--  * "Gone": no batch_students row left (archived, moved or deleted), no enrolment with it as home batch (tentative / active / deferred /
--    suspended / completed) and no active / suspended unit place in it; the same test batch_set_active makes before deactivating.
--  * Checked by deferred constraint triggers on batch_students, intake_enrolments and batch_allocations, so a move out and back in (or a
--    swap) in one transaction changes nothing.
--  * It never blocks the student's change: if the deactivation cannot run, the change stays and the reason is kept in the audit log
--    ('batch_off_when_empty_failed').
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
begin;

create or replace function public.batch_off_when_empty(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; v_n integer := 0;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 if p_batch is null then return; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null or b.archived_at is not null or not coalesce(b.is_active, true) then return; end if;
 -- rule-policy: technical batch-off-when-empty 2026-12-11 owner (BATCH-OFF-WHEN-EMPTY): a batch whose last student is gone is deactivated; no configurable value.
 if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)
    or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
    -- rule-policy: technical batch-off-when-empty 2026-12-11 owner (BATCH-OFF-WHEN-EMPTY): a batch whose last student is gone is deactivated; no configurable value.
                where u.batch_id = b.id and a.allocation_status in ('active', 'suspended')) then
  return;
 end if;
 begin
  perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
  perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
  with movable as (
   select s.* from public.class_sessions s
   where s.batch_id = b.id and s.session_date >= current_date
     -- rule-policy: technical batch-off-when-empty 2026-12-11 owner (BATCH-OFF-WHEN-EMPTY): a batch whose last student is gone is deactivated; no configurable value.
     and not exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id and a.class_date = s.session_date)
     and not exists (select 1 from public.class_session_changes c where c.session_id = s.id)
  ), held as (
   insert into public.class_sessions_on_hold(session_id, batch_id, session_date, session, held_by)
   select m.id, b.id, m.session_date, to_jsonb(m), auth.uid() from movable m
   on conflict (session_id) do nothing
   returning session_id
  )
  select count(*) into v_n from held;
  delete from public.class_sessions s using public.class_sessions_on_hold h where h.session_id = s.id and h.batch_id = b.id;
  update public.intake_batches set is_active = false, held_at = now() where id = b.id;
  perform set_config('lms.master_sync', v_sync, true);
  perform set_config('lms.bulk_classes', v_bulk, true);
  -- the system's own audit row (the change can come from a student's own step or a job, so not through lms_audit's staff check)
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_deactivated', 'cohort', b.id::text, jsonb_build_object('held', v_n, 'why', 'last student gone'));
 exception when others then
  perform set_config('lms.master_sync', v_sync, true);
  perform set_config('lms.bulk_classes', v_bulk, true);
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_off_when_empty_failed', 'cohort', b.id::text, jsonb_build_object('reason', sqlerrm));
 end;
end $$;
revoke all on function public.batch_off_when_empty(uuid) from public, anon, authenticated;

create or replace function public.batch_students_off_when_empty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if old.batch_id is not null and (tg_op = 'DELETE' or new.archived_at is not null or new.batch_id is distinct from old.batch_id) then
  perform public.batch_off_when_empty(old.batch_id);
 end if;
 return null;
end $$;
revoke all on function public.batch_students_off_when_empty() from public, anon, authenticated;
drop trigger if exists batch_students_off_when_empty on public.batch_students;
create constraint trigger batch_students_off_when_empty after update of archived_at, batch_id or delete on public.batch_students
 deferrable initially deferred for each row execute function public.batch_students_off_when_empty();

create or replace function public.intake_enrolments_off_when_empty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if old.home_cohort_id is not null then perform public.batch_off_when_empty(old.home_cohort_id); end if;
 return null;
end $$;
revoke all on function public.intake_enrolments_off_when_empty() from public, anon, authenticated;
drop trigger if exists intake_enrolments_off_when_empty on public.intake_enrolments;
create constraint trigger intake_enrolments_off_when_empty after update of home_cohort_id, status or delete on public.intake_enrolments
 deferrable initially deferred for each row execute function public.intake_enrolments_off_when_empty();

create or replace function public.batch_allocations_off_when_empty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 -- rule-policy: technical batch-off-when-empty 2026-12-11 owner (BATCH-OFF-WHEN-EMPTY): a batch whose last student is gone is deactivated; no configurable value.
 if old.allocation_status in ('active', 'suspended') and new.allocation_status not in ('active', 'suspended') then
  perform public.batch_off_when_empty((select u.batch_id from public.intake_batch_units u where u.id = old.batch_id));
 end if;
 return null;
end $$;
revoke all on function public.batch_allocations_off_when_empty() from public, anon, authenticated;
drop trigger if exists batch_allocations_off_when_empty on public.batch_allocations;
create constraint trigger batch_allocations_off_when_empty after update of allocation_status on public.batch_allocations
 deferrable initially deferred for each row execute function public.batch_allocations_off_when_empty();

commit;
