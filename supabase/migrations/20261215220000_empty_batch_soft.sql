-- EMPTY-BATCH-SOFT (owner 2026-12-15, on R1 (Regular) after a student was moved in and out: "Needs attention: 480 classes have students
-- but no room or trainer" and "Needs fixing" on an empty batch: "when u allow move plz manage state properly so this doesnt happen").
-- Since OFF-BATCH-KEEPS-ROOMS (20261215200000) a batch whose last student goes keeps its classes on the timetable; for a batch that holds
-- no trainer or room without a student (STUDENT-HOLDS-RESOURCES: not made by hand) batch_off_when_empty let them go but left the classes
-- marked booked (soft false), so they showed as booked classes without a trainer or room. Now those classes are made soft (holding
-- nothing), as a batch waiting for its first student; moving a student in books them again (batch_soft_sync, as before).
--  * The batches already in that state (no student, not holding resources, future classes booked with neither room nor trainer) get the
--    same now (R1 (Regular) of AUR30620).
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical empty-batch-soft 2026-12-15 owner (EMPTY-BATCH-SOFT): an empty batch's released classes hold nothing; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.batch_off_when_empty(uuid)'::regprocedure)) <> '3225e8df75b7ca89fcf5485ed12f673a' then raise exception 'batch_off_when_empty changed since this migration was written: re-read it first.'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.batch_off_when_empty(p_batch uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; v_n integer := 0;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 if p_batch is null then return; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null or b.archived_at is not null or not coalesce(b.is_active, true) then return; end if;
 if not public.batch_holds_resources(b.id) then
  perform public.batch_release_resources(b.id);
  -- EMPTY-BATCH-SOFT: its future classes hold nothing now: soft (not booked), so they are not flagged as missing a room or trainer;
  -- the first student's move books them again (batch_soft_sync)
  perform set_config('lms.links_defer', 'on', true);
  -- rule-policy: technical empty-batch-soft 2026-12-15 owner (EMPTY-BATCH-SOFT): an empty batch's released classes hold nothing; no configurable value.
  update public.class_sessions set soft = true where batch_id = b.id and session_date >= current_date and status <> 'cancelled' and not soft and room_id is null and trainer_id is null;
  perform set_config('lms.links_defer', '', true);
 end if;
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
  -- OFF-BATCH-KEEPS-ROOMS: switched off only; its classes stay booked (a batch without an Active / Deferred student that was not
  -- made by hand already let its room and trainer go above, STUDENT-HOLDS-RESOURCES)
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
end $function$;

-- the batches already in that state
do $$
declare r record; v_n integer;
begin
 perform set_config('lms.links_defer', 'on', true);
 for r in select b.id from public.intake_batches b where b.archived_at is null and not public.batch_holds_resources(b.id)
          -- rule-policy: technical empty-batch-soft 2026-12-15 owner (EMPTY-BATCH-SOFT): an empty batch's released classes hold nothing; no configurable value.
          and exists (select 1 from public.class_sessions s where s.batch_id = b.id and s.session_date >= current_date and s.status <> 'cancelled' and not s.soft and s.room_id is null and s.trainer_id is null) loop
  -- rule-policy: technical empty-batch-soft 2026-12-15 owner (EMPTY-BATCH-SOFT): an empty batch's released classes hold nothing; no configurable value.
  update public.class_sessions set soft = true where batch_id = r.id and session_date >= current_date and status <> 'cancelled' and not soft and room_id is null and trainer_id is null;
  get diagnostics v_n = row_count;
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_classes_made_soft', 'cohort', r.id::text, jsonb_build_object('classes', v_n, 'why', 'EMPTY-BATCH-SOFT'));
 end loop;
 perform set_config('lms.links_defer', '', true);
end $$;
