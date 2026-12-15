-- OFF-BATCH-KEEPS-ROOMS (owner 2026-12-15, on Change batch: "R2 (Regular) could not be activated: The room is already used on 20 Jun 2028
-- ... by CPC30326 (CoE)": "why room got assigned should not be like this"; chosen: "Off batch keeps its rooms"). Replaces BATCH-ON-HOLD's
-- "its rooms and trainers are free" (2026-12-01): a deactivated batch (by an Admin, batch_set_active, or by the system when its last student
-- goes, batch_off_when_empty) keeps its future classes on the timetable with their rooms and trainers, so no other batch can take them;
-- it is only marked off (is_active false). STUDENT-HOLDS-RESOURCES is unchanged: a batch with no Active / Deferred student that was not made
-- by hand still lets its room and trainer go (batch_release_resources).
--  * Activating a batch that still has classes on hold (deactivated before this change) puts them back when their rooms and trainers are
--    free; otherwise it says how many clash and lists the first ones (also for a batch without students, which the check skipped before
--    and which then failed on the first clashing class).
--  * Batches on hold now whose classes clash with nothing get their classes back on the timetable here (they stay deactivated); a batch
--    with clashes stays on hold as it is.
--  * Putting an empty batch's held classes back skips the per-class CoE week check (lms.restore_held): no student sits in them yet, and
--    a student moved in afterwards is checked as before (batch_students / batch_allocations). Without it, 480 classes took over 60 s.
--    The same flag skips the automatic re-booking (class_sessions_resources_after_insert): classes whose room / trainer was let go come back
--    without them, and staff set them on the batch (Add / change trainer / room).
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): a deactivated batch keeps its classes booked; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.batch_set_active(uuid,boolean)'::regprocedure)) <> '7ccebc3b1e26b84d7c55d8d6acf3cf71' then raise exception 'batch_set_active changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.class_sessions_coe_cap()'::regprocedure)) <> 'ea4795f10dcf18446485d1c8cba4b8f7' then raise exception 'class_sessions_coe_cap changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.class_sessions_resources_after_insert()'::regprocedure)) <> 'ebf8e5e80faf156dc890816236f97b1f' then raise exception 'class_sessions_resources_after_insert changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.batch_off_when_empty(uuid)'::regprocedure)) <> '5531ae1d5c48711a55f54a52f60310ac' then raise exception 'batch_off_when_empty changed since this migration was written: re-read it first.'; end if;
end $$;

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
  -- OFF-BATCH-KEEPS-ROOMS: the future classes stay on the timetable with their rooms and trainers (nothing goes on hold)
  -- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): a deactivated batch keeps its classes booked; activation lists clashes; no configurable value.
  select count(*) into v_kept from public.class_sessions s where s.batch_id = b.id and s.session_date >= current_date and s.status <> 'cancelled';
  update public.intake_batches set is_active = false, held_at = now() where id = b.id;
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
 if not public.batch_holds_resources(b.id) then perform public.batch_release_resources(b.id); end if;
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

CREATE OR REPLACE FUNCTION public.class_sessions_coe_cap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ids uuid[]; v_problem text;
begin
 -- OFF-BATCH-KEEPS-ROOMS: an empty batch's own held classes going back (batch_set_active) add no student hours; students placed later are checked
 if coalesce(current_setting('lms.restore_held', true), '') = 'on' then return null; end if;
 if tg_op = 'UPDATE' then
  select array_agg(n.id) into v_ids from new_rows n join old_rows o on o.id = n.id
   where (n.session_date, n.start_time, n.end_time, n.batch_id, n.unit_id, n.unit_batch_id, n.status) is distinct from
         (o.session_date, o.start_time, o.end_time, o.batch_id, o.unit_id, o.unit_batch_id, o.status);
 else
  select array_agg(n.id) into v_ids from new_rows n;
 end if;
 if v_ids is null then return null; end if;
 v_problem := public.coe_week_cap_problem(public.coe_week_cap_pairs(v_ids));
 if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 return null;
end $function$;

CREATE OR REPLACE FUNCTION public.class_sessions_resources_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v uuid;
begin
 -- OFF-BATCH-KEEPS-ROOMS: an empty batch's held classes come back as they were (a room / trainer let go stays empty: staff set it on the batch)
 if coalesce(current_setting('lms.restore_held', true), '') = 'on' then return null; end if;
 -- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): off batch keeps its classes; faster restore and move; no configurable value.
 for v in select distinct r.batch_id from new_rows r where not r.soft and r.status <> 'cancelled' and r.session_date >= current_date
            and (r.room_id is null or r.trainer_id is null) and r.batch_id is not null loop
  perform public.batch_soft_sync(v);
 end loop;
 return null;
end $function$;

-- batch_change_student into a batch with many classes: the course trainer / location lists refreshed after every class it books (each
-- class update ran course_links_refresh_kick); moving a student into R1 (Regular, 480 classes) took over 60 s and failed. The move now
-- defers that refresh (lms.links_defer, as REGULAR-NAMES-MANUAL / RESOURCES-SET-FAST) and refreshes the batch's course once at the end
-- (rolled-back hosted probe: 5.8 s). Same arguments, checks and result: the old body is kept as batch_change_student_core.
alter function public.batch_change_student(uuid, uuid, uuid, text) rename to batch_change_student_core;
revoke all on function public.batch_change_student_core(uuid, uuid, uuid, text) from public, anon, authenticated;
create or replace function public.batch_change_student(p_enrolment uuid, p_from uuid, p_to uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_course text; v_defer text := coalesce(current_setting('lms.links_defer', true), '');
begin
 perform set_config('lms.links_defer', 'on', true);
 r := public.batch_change_student_core(p_enrolment, p_from, p_to, p_reason);
 perform set_config('lms.links_defer', v_defer, true);
 if v_defer <> 'on' then
  select coalesce(b.course_id, ci.course_id) into v_course from public.intake_batches b left join public.course_intakes ci on ci.id = b.intake_id where b.id = p_to;
  if v_course is not null then perform public.course_trainers_refresh(v_course); perform public.course_locations_refresh(v_course); end if;
 end if;
 return r;
end $$;
revoke all on function public.batch_change_student(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.batch_change_student(uuid, uuid, uuid, text) to authenticated, service_role;

-- batches on hold whose classes clash with nothing: classes back on the timetable (the batch stays deactivated)
do $$
declare r record; v_n integer;
begin
 for r in select distinct h.batch_id from public.class_sessions_on_hold h join public.intake_batches b on b.id = h.batch_id
          where b.archived_at is null and not b.is_active and h.session_date >= current_date loop
  -- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): a batch whose held classes clash with nothing gets them back; no configurable value.
  if exists (select 1 from public.class_sessions_on_hold h join public.class_sessions o on o.session_date = h.session_date and o.status <> 'cancelled'
              and o.start_time < (h.session->>'end_time')::time and o.end_time > (h.session->>'start_time')::time
              and ((o.room_id is not null and o.room_id = nullif(h.session->>'room_id', '')::uuid) or (o.trainer_id is not null and o.trainer_id = nullif(h.session->>'trainer_id', '')::uuid))
             where h.batch_id = r.batch_id and h.session_date >= current_date) then continue; end if;
  begin
   perform set_config('lms.master_sync', 'on', true); perform set_config('lms.bulk_classes', 'on', true);
   perform set_config('lms.restore_held', 'on', true);
   insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
    where h.batch_id = r.batch_id and h.session_date >= current_date;
   perform set_config('lms.restore_held', '', true);
   get diagnostics v_n = row_count;
   delete from public.class_sessions_on_hold where batch_id = r.batch_id;
   insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_classes_kept_while_off', 'cohort', r.batch_id::text, jsonb_build_object('restored', v_n, 'why', 'OFF-BATCH-KEEPS-ROOMS'));
  exception when others then
   raise notice 'batch % stays on hold: %', r.batch_id, sqlerrm;
  end;
 end loop;
 perform set_config('lms.master_sync', '', true); perform set_config('lms.bulk_classes', '', true);
end $$;
