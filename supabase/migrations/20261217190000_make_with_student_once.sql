-- MAKE-WITH-STUDENT-ONCE (owner 2026-12-17: "still taking lot of time is there any good solution"; "push and finish all 3", option 2).
-- Not AVETMISS (no reportable column added or changed). rules-register: NEW-BATCH-WITH-STUDENT
-- New batch with a student moving in laid the batch's classes, released them all when the new batch was made switched off, then booked
-- them again one by one in the move (17 s for a Regular batch of 480 classes). Inside batch_make_with_student (lms.make_with_student) the
-- switch-off keeps the week, trainers, rooms and classes, so the move only switches the batch on. Every other switch-off releases as before.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical make-with-student-once 2026-12-17 owner (MAKE-WITH-STUDENT-ONCE): a batch made with its student is booked once; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.batch_set_active(uuid,boolean)'::regprocedure)) <> 'e0f58bdebab009f76a24b70f75b2c1d4' then raise exception 'batch_set_active changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.batch_make_with_student(text,uuid,jsonb,date,text,integer,uuid,uuid,text)'::regprocedure)) <> 'b4bf9288b8d8631129a1a84535451aab' then raise exception 'batch_make_with_student changed since this migration was written: re-read it first.'; end if;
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
  select count(*) into v_kept from public.class_sessions s where s.batch_id = b.id and s.session_date >= current_date and s.status <> 'cancelled';
  update public.intake_batches set is_active = false, held_at = now() where id = b.id;
  -- OFF-BATCH-RELEASES: a batch that is not active holds no room or trainer; its future classes hold nothing (soft) until it is active again
  -- rule-policy: technical off-batch-releases 2026-12-17 owner (OFF-BATCH-RELEASES): a batch that is not active holds no room or trainer; no configurable value.
  -- MAKE-WITH-STUDENT-ONCE: a batch made with the student moving in (batch_make_with_student) keeps its classes booked; the move switches it on
  -- rule-policy: technical make-with-student-once 2026-12-17 owner (MAKE-WITH-STUDENT-ONCE): a batch made with its student is booked once; no configurable value.
  if coalesce(current_setting('lms.make_with_student', true), '') <> 'on' then
    perform public.batch_release_resources(b.id);
    perform set_config('lms.links_defer', 'on', true);
    update public.class_sessions set soft = true where batch_id = b.id and session_date >= current_date and status <> 'cancelled' and not soft;
    perform set_config('lms.links_defer', '', true);
  end if;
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

CREATE OR REPLACE FUNCTION public.batch_make_with_student(p_kind text, p_group uuid, p_week jsonb, p_start date, p_name text, p_seats integer, p_enrolment uuid, p_from uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; f public.intake_batches; r jsonb; v_id uuid; m jsonb; v_was text := coalesce(current_setting('lms.manual_batch', true), ''); c record;
begin
 -- NEW-BATCH-WITH-STUDENT (owner 2026-12-17: "allow to transfer student to here"): the batch is made and the student moved in at once
 -- rule-policy: technical new-batch-with-student 2026-12-17 owner (NEW-BATCH-WITH-STUDENT): a new batch is made with the student moving in; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason for the change of batch.' using errcode = '22023'; end if;
 if p_kind not in ('prerequisite', 'regular') then raise exception 'Pick PreReq or Regular.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into f from public.intake_batches where id = p_from and archived_at is null;
 if f.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if f.cohort_type is distinct from p_kind then
  raise exception 'A student moves to a batch of the same kind (% to %).', initcap(replace(f.cohort_type, '_', '-')), initcap(replace(p_kind, '_', '-')) using errcode = '23514';
 end if;
 perform set_config('lms.manual_batch', 'on', true);
 perform set_config('lms.make_with_student', 'on', true); -- MAKE-WITH-STUDENT-ONCE: its classes stay booked when it is made switched off
 if p_kind = 'prerequisite' then
  r := public.prereq_batch_create(p_group, p_week, null, null, null, true);
 else
  r := public.regular_batch_create(p_group, p_start, p_week, null, null);
 end if;
 v_id := (r->>'batchId')::uuid;
 if v_id is null then raise exception 'The batch was not made.' using errcode = 'P0002'; end if;
 if nullif(btrim(coalesce(p_name, '')), '') is not null and btrim(p_name) is distinct from (select name from public.intake_batches where id = v_id) then
  perform public.batch_rename(v_id, btrim(p_name));
 end if;
 if p_seats is not null then perform public.batch_set_seats(v_id, p_seats); end if;
 -- a PreReq batch gets only the runs the student is in (each run's unit start, as in their present batch)
 if p_kind = 'prerequisite' then
  for c in select max(u.end_date) e from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
            where a.enrolment_id = p_enrolment and a.allocation_status = 'active' and u.batch_id = p_from and u.end_date >= current_date group by u.cycle loop
   perform public.prereq_run_ensure(v_id, public.prereq_run_target(g.course_id, g.calendar, c.e));
  end loop;
 end if;
 -- MAKE-WITH-STUDENT-ONCE: the batch kept its week, trainers, rooms and classes; the move switches it on
 perform set_config('lms.make_with_student', '', true);
 perform set_config('lms.manual_batch', v_was, true);
 m := public.batch_change_student(p_enrolment, p_from, v_id, p_reason, null);
 return r || jsonb_build_object('batchId', v_id, 'name', (select coalesce(name, code) from public.intake_batches where id = v_id), 'move', m);
end $function$;
