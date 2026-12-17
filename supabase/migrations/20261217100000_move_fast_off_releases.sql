-- MOVE-FAST + OFF-BATCH-RELEASES (owner 2026-12-17, on Move student P1 -> P2 with R1 -> R2: "why its taking so long its small change?"
-- and "we are only allowing it because it must be available no need to check again. when batch status is not active resources should
-- be released"). Not AVETMISS (no reportable column added or changed). rules-register: MOVE-FAST
--  * batch_change_student: the same move in one transaction: an inactive batch picked in Move is switched on inside it (so a move that
--    fails leaves it off), and the per-class room / trainer re-checks run once per batch at the end (lms.soft_sync_defer, as student_place
--    since PREREQ-RUNS-LATER); a PreReq batch's later runs are queued (lms.prereq_sync_later). A hosted rolled-back probe of R1 -> R2
--    (AUR30620) timed out at 50 s in class_session_soft_x before.
--  * OFF-BATCH-RELEASES replaces OFF-BATCH-KEEPS-ROOMS (2026-12-15): a batch switched off (by an Admin, batch_set_active, or by the system
--    when its last student goes, batch_off_when_empty) lets its room and trainer go (batch_release_resources) and its future classes hold
--    nothing (soft), also when it was made by hand; batch_holds_resources is false while a batch is switched off (inactive with held_at; a new batch that starts off is unchanged). Switching it on again needs
--    its class times with a trainer and room (Move asks for them first); the first student books them (batch_soft_sync).
--  * NO-STUDENT-NO-RESOURCES (owner: "i still see resources allocated need to get released when they dont have student and when moving
--    student to that batch we must setup those batch first and move it"): a batch made by hand no longer keeps its trainer and room without
--    a student (replaces REGULAR-NAMES-MANUAL's "keeps its trainer and room"); the batch a moved student leaves is released and switched
--    off when it is empty (batch_off_when_empty after the move); the batches empty now and still holding are released here (R2 (Regular)
--    of AUR30620: 480 classes in Room 8.1). A batch is set up (switched on, class times with trainer and room) before a student moves in.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical off-batch-releases 2026-12-17 owner (OFF-BATCH-RELEASES): a batch that is not active holds no room or trainer; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.batch_change_student(uuid,uuid,uuid,text)'::regprocedure)) <> 'e46bfbe07acf8821505d24c07ca3204c' then raise exception 'batch_change_student changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.batch_set_active(uuid,boolean)'::regprocedure)) <> '51096d34acc9c3f01c6466e0e4bcf699' then raise exception 'batch_set_active changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.batch_off_when_empty(uuid)'::regprocedure)) <> 'cc275eb96c11e29ecbb746bb658d4739' then raise exception 'batch_off_when_empty changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.batch_holds_resources(uuid)'::regprocedure)) <> 'bc94fcce7600eff6b3d49f9585036c31' then raise exception 'batch_holds_resources changed since this migration was written: re-read it first.'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.batch_holds_resources(p_batch uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): only an active or deferred student is attached to a batch (owner: "only 2 status"); no configurable value.
 -- rule-policy: technical off-batch-releases 2026-12-17 owner (OFF-BATCH-RELEASES): a batch that is not active holds no room or trainer; no configurable value.
 select coalesce((select b0.is_active or b0.held_at is null from public.intake_batches b0 where b0.id = p_batch), true) and (
 exists (select 1 from public.batch_students s join public.intake_enrolments e on e.id = s.enrolment_id
                where s.batch_id = p_batch and s.archived_at is null and s.left_on is null and e.archived_at is null and e.status in ('active', 'deferred'))
  -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): only an active or deferred student is attached to a batch (owner: "only 2 status"); no configurable value.
  or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = p_batch and e.archived_at is null and e.status in ('active', 'deferred'))
  or coalesce(current_setting('lms.manual_batch', true), '') = 'on'
  -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): only an active or deferred student is attached to a batch (owner: "only 2 status"); no configurable value.
  or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_enrolments e on e.id = a.enrolment_id
              where u.batch_id = p_batch and a.allocation_status = 'active' and e.archived_at is null and e.status in ('active', 'deferred')));
$function$;

CREATE OR REPLACE FUNCTION public.batch_set_active(p_batch uuid, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; v_n integer := 0; v_kept integer := 0; v_clash text;
begin
 if not public.batch_admin() and not (p_active and coalesce(current_setting('axcelerate.reactivate', true), '') = p_batch::text) then raise exception 'Only an Admin or RTO Manager can activate or deactivate a batch.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per insert (GO-LIVE-ONCE)
 if not p_active then
  if not b.is_active then return jsonb_build_object('active', false, 'held', 0, 'kept', 0); end if;
  if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)
     -- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): a deactivated batch keeps its classes booked; activation lists clashes; no configurable value.
     or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
     or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and u.end_date >= current_date and a.allocation_status in ('active', 'suspended')) then
   raise exception 'Students are in this batch: move them first, then deactivate it.' using errcode = '23503';
  end if;
  select count(*) into v_kept from public.class_sessions s where s.batch_id = b.id and s.session_date >= current_date and s.status <> 'cancelled';
  update public.intake_batches set is_active = false, held_at = now() where id = b.id;
  -- OFF-BATCH-RELEASES: a batch that is not active holds no room or trainer; its future classes hold nothing (soft) until it is active again
  -- rule-policy: technical off-batch-releases 2026-12-17 owner (OFF-BATCH-RELEASES): a batch that is not active holds no room or trainer; no configurable value.
  perform public.batch_release_resources(b.id);
  perform set_config('lms.links_defer', 'on', true);
  update public.class_sessions set soft = true where batch_id = b.id and session_date >= current_date and status <> 'cancelled' and not soft;
  perform set_config('lms.links_defer', '', true);
  perform public.lms_audit('batch_deactivated', 'cohort', b.id::text, null, null, jsonb_build_object('held', v_n, 'kept', v_kept));
  return jsonb_build_object('active', false, 'held', v_n, 'kept', v_kept);
 end if;
 if b.is_active then return jsonb_build_object('active', true, 'restored', 0); end if;
 -- Activating: every held class must still find its room and trainer free (classes of other batches on that day and time).
 select string_agg(x, '; ') into v_clash from (
  select to_char(h.session_date, 'DD Mon YYYY') || ' ' || left((h.session->>'start_time'), 5) || '–' || left((h.session->>'end_time'), 5)
    || case when o.room_id is not distinct from nullif(h.session->>'room_id', '')::uuid and o.room_id is not null then ': room taken' else ': trainer busy' end as x
  from public.class_sessions_on_hold h
  -- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): a deactivated batch keeps its classes booked; activation lists clashes; no configurable value.
  join public.class_sessions o on o.session_date = h.session_date and o.status = 'scheduled' and not o.soft
   and o.start_time < (h.session->>'end_time')::time and o.end_time > (h.session->>'start_time')::time
   and ((o.room_id is not null and o.room_id = nullif(h.session->>'room_id', '')::uuid) or (o.trainer_id is not null and o.trainer_id = nullif(h.session->>'trainer_id', '')::uuid))
  where h.batch_id = b.id and h.session_date >= current_date
  order by h.session_date limit 8) c;
 if v_clash is not null then
  -- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): a deactivated batch keeps its classes booked; activation lists clashes; no configurable value.
  raise exception 'This batch cannot be activated: % of its classes clash with other classes (first: %). Give it another room or trainer for those days, or delete it.',
   (select count(distinct h.session_id) from public.class_sessions_on_hold h join public.class_sessions o on o.session_date = h.session_date and o.status = 'scheduled' and not o.soft
     and o.start_time < (h.session->>'end_time')::time and o.end_time > (h.session->>'start_time')::time
     and ((o.room_id is not null and o.room_id = nullif(h.session->>'room_id', '')::uuid) or (o.trainer_id is not null and o.trainer_id = nullif(h.session->>'trainer_id', '')::uuid))
    where h.batch_id = b.id and h.session_date >= current_date), v_clash using errcode = '23P01';
 end if;
 perform set_config('lms.restore_held', 'on', true); -- an empty batch's own held classes add no student hours (COE-WEEK-CAP checks students placed later)
 insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
  where h.batch_id = b.id and h.session_date >= current_date;
 perform set_config('lms.restore_held', '', true);
 get diagnostics v_n = row_count;
 delete from public.class_sessions_on_hold where batch_id = b.id;
 update public.intake_batches set is_active = true, held_at = null where id = b.id;
 perform set_config('lms.bulk_classes', 'off', true);
 perform public.course_go_live_check(coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id)));
 perform public.lms_audit('batch_activated', 'cohort', b.id::text, null, null, jsonb_build_object('restored', v_n));
 return jsonb_build_object('active', true, 'restored', v_n);
end $function$;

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
  update public.intake_batches set is_active = false, held_at = now() where id = b.id;
  -- OFF-BATCH-RELEASES: a batch that is not active holds no room or trainer; its future classes hold nothing (soft) until it is active again
  -- rule-policy: technical off-batch-releases 2026-12-17 owner (OFF-BATCH-RELEASES): a batch that is not active holds no room or trainer; no configurable value.
  perform public.batch_release_resources(b.id);
  perform set_config('lms.links_defer', 'on', true);
  update public.class_sessions set soft = true where batch_id = b.id and session_date >= current_date and status <> 'cancelled' and not soft;
  perform set_config('lms.links_defer', '', true);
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

-- rule-policy: technical move-fast 2026-12-17 owner (MOVE-FAST): the same move in one transaction, re-checks once per batch; no configurable value.
-- MOVE-SETUP-IN-MOVE (owner: "still resources i see booked for places which are not active so plz dont allocate any resources"): a batch set up
-- in Move gets its class times (p_week, as batch_week_save) in the same transaction as the move, so nothing is booked for a batch without a
-- student, and a move that fails or is cancelled books nothing. The old 4-argument function is replaced (calls without p_week still work).
drop function public.batch_change_student(uuid, uuid, uuid, text);
CREATE FUNCTION public.batch_change_student(p_enrolment uuid, p_from uuid, p_to uuid, p_reason text, p_week jsonb default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb; v_course text; v_defer text := coalesce(current_setting('lms.links_defer', true), ''); v_batch uuid; t public.intake_batches;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a student''s batch.' using errcode = '42501'; end if;
 if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason for the change of batch.' using errcode = '22023'; end if;
 perform set_config('lms.prereq_sync_later', 'on', true);
 perform set_config('lms.links_defer', 'on', true);
 perform set_config('lms.soft_sync_defer', 'on', true); perform set_config('lms.soft_sync_ids', '', true);
 -- MOVE-FAST: an inactive batch picked in Move is switched on in the same transaction
 select * into t from public.intake_batches where id = p_to;
 if t.id is not null and t.archived_at is null and not coalesce(t.is_active, true) then
  if p_week is null and not public.batch_staff_ready(t.id) then
   raise exception '% has no trainer and room on every class time yet: set its class times first, then move the student.', coalesce(t.name, t.code) using errcode = '23514';
  end if;
  perform public.batch_set_active(p_to, true);
 end if;
 -- MOVE-SETUP-IN-MOVE: the class times picked in Move, with their trainer and room
 if p_week is not null and jsonb_typeof(p_week) = 'array' and jsonb_array_length(p_week) > 0 then
  if exists (select 1 from jsonb_array_elements(p_week) w where nullif(w->>'roomId', '') is null or nullif(w->>'trainerId', '') is null) then
   raise exception 'Every class time needs a trainer and a room.' using errcode = '23514';
  end if;
  perform public.batch_week_save(p_to, p_week);
 end if;
 r := public.batch_change_student_core(p_enrolment, p_from, p_to, p_reason);
 perform set_config('lms.soft_sync_defer', '', true);
 for v_batch in select distinct x::uuid from unnest(string_to_array(current_setting('lms.soft_sync_ids', true), ',')) x where x <> '' loop
  perform public.batch_soft_sync(v_batch);
 end loop;
 perform set_config('lms.soft_sync_ids', '', true);
 -- NO-STUDENT-NO-RESOURCES: the batch the student left lets its trainer and room go, and is switched off, once nobody is in it
 perform public.batch_off_when_empty(p_from);
 perform set_config('lms.links_defer', v_defer, true);
 if v_defer <> 'on' then
  select coalesce(b.course_id, ci.course_id) into v_course from public.intake_batches b left join public.course_intakes ci on ci.id = b.intake_id where b.id = p_to;
  if v_course is not null then perform public.course_trainers_refresh(v_course); perform public.course_locations_refresh(v_course); end if;
 end if;
 return r;
end $function$;
revoke all on function public.batch_change_student(uuid, uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.batch_change_student(uuid, uuid, uuid, text, jsonb) to authenticated, service_role;

-- NO-STUDENT-NO-RESOURCES: the batches without a student that still hold a trainer, room or booked classes are released and switched off now
-- rule-policy: technical no-student-no-resources 2026-12-17 owner (NO-STUDENT-NO-RESOURCES): a batch without a student holds no room or trainer; no configurable value.
do $$ declare v uuid; begin
 for v in select b.id from public.intake_batches b
   where b.archived_at is null and b.cohort_type in ('regular', 'prerequisite') and coalesce(b.is_active, true)
     and not public.batch_holds_resources(b.id)
     and (b.room_id is not null or b.default_trainer_id is not null
       or exists (select 1 from public.batch_week_times w where w.batch_id = b.id and (w.room_id is not null or w.trainer_id is not null))
       or exists (select 1 from public.class_sessions s where s.batch_id = b.id and not s.soft and s.session_date >= current_date and s.status <> 'cancelled' and (s.room_id is not null or s.trainer_id is not null)))
 loop
  perform public.batch_off_when_empty(v);
 end loop;
end $$;
