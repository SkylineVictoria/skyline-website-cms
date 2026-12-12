-- NO-SHARING-LEFT (owner 2026-12-12: "Plz remove share logic completely, we are allocating resources when a student is attached; make logic movable").
-- Sharing (soft / tentative classes that held no room or trainer, so other batches could book over them) is gone for good:
--  * class_sessions.soft can no longer be true (constraint class_sessions_no_sharing); the triggers that set it and stripped
--    room / trainer from soft classes are dropped.
--  * batch_soft_sync no longer parks classes as soft: it only allocates a room and trainer to the future classes of a batch that
--    has an Active or Deferred student, and does nothing for a batch without one.
--  * Movable: resources follow the students. The trigger on batch_students / intake_enrolments / batch_allocations /
--    lms_unit_students (renamed zz_resources_follow_students) re-allocates both the batch a student leaves and the one they join;
--    the batch left empty releases its room and trainer (batch_off_when_empty -> batch_release_resources).
-- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): busy means busy; no configurable value.

drop trigger if exists class_sessions_0_soft on public.class_sessions;
drop trigger if exists class_sessions_z_soft_strip on public.class_sessions;
drop function if exists public.class_sessions_soft_default();
drop function if exists public.class_sessions_soft_strip();

alter function public.soft_hold_follow_students() rename to resources_follow_students;
alter trigger zz_soft_hold on public.batch_students rename to zz_resources_follow_students;
alter trigger zz_soft_hold on public.intake_enrolments rename to zz_resources_follow_students;
alter trigger zz_soft_hold on public.batch_allocations rename to zz_resources_follow_students;
alter trigger zz_soft_hold on public.lms_unit_students rename to zz_resources_follow_students;

-- No class is soft any more (NO-SHARING); kept as a guard so nothing can bring sharing back.
update public.class_sessions set soft = false where soft;
alter table public.class_sessions add constraint class_sessions_no_sharing check (not soft);
comment on column public.class_sessions.soft is 'Retired (NO-SHARING-LEFT 2026-12-12): always false; every class of a batch with students holds its room and trainer.';

CREATE OR REPLACE FUNCTION public.batch_soft_sync(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; v_ms text; v_sp text; v_rel int := 0; v_n int := 0; v_ids uuid[]; v_course text;
 v_best_tr uuid; v_best_room uuid; v_cnt int; v_top int; c uuid; s record; v_tr uuid; v_room uuid;
 v_tr_sw int := 0; v_room_sw int := 0; v_room_issue text[] := '{}'; v_tr_issue text[] := '{}'; v_room_ids uuid[] := '{}'; v_tr_ids uuid[] := '{}';
 v_trs uuid[]; v_rooms uuid[]; v_res jsonb; v_seats int; v_pref_room uuid; v_pref_tr uuid; v_auto boolean := public.auto_allocation_on(); -- NO-AUTO-ALLOCATION
begin
 if p_batch is null then return null; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then return null; end if;
 -- NO-SHARING-LEFT (owner 2026-12-12): rooms and trainers are allocated when a student is attached; a batch without an Active or
 -- Deferred student gets none (batch_off_when_empty has released them).
 if not public.batch_holds_resources(p_batch) then return jsonb_build_object('confirmed', 0, 'released', 0, 'soft', false); end if;
 v_ms := coalesce(current_setting('lms.master_sync', true), ''); v_sp := coalesce(current_setting('lms.soft_promote', true), '');
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.soft_promote', 'on', true);
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));

 -- Which future classes still need a room or trainer (NO-SHARING-LEFT: every class of a batch with students holds both).
 -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
 select coalesce(array_agg(c2.id order by c2.session_date, c2.start_time) filter (where c2.status <> 'cancelled' and (c2.room_id is null or c2.trainer_id is null)), '{}')
   into v_ids
   from public.class_sessions c2
  where c2.batch_id = p_batch and c2.session_date >= current_date;


 if coalesce(cardinality(v_ids), 0) > 0 then
  -- Free them first so they do not count against themselves.
  -- PARALLEL-WEEK-STAFF: also without auto allocation, or a class without its trainer counted as the batch trainer's clash with itself.
  update public.class_sessions set room_id = null, trainer_id = null where id = any (v_ids) and not resources_manual; -- an Admin's choice stays
  v_seats := b.capacity;
  -- Trainer candidates: what the batch already uses, its main trainer, the course's trainers, then trainers already teaching the course.
  select array_agg(x order by o) into v_trs from (
    select distinct on (x) x, o from (
      -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
      select t.trainer_id x, 0 o from (select trainer_id, count(*) n from public.class_sessions where batch_id = p_batch and status <> 'cancelled'
                                         -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
                                         and session_date >= current_date and trainer_id is not null group by trainer_id order by n desc limit 1) t
      union all select b.default_trainer_id, 1 where b.default_trainer_id is not null
      -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
      union all select ct.staff_id, case when ct.status = 'confirmed' and ct.is_main then 2 when ct.status = 'confirmed' then 3 else 4 end
        -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
        from public.course_trainers ct where ct.course_id = v_course and ct.status <> 'removed' and v_auto
      union all select distinct x2.trainer_id, 5 from public.class_sessions x2 join public.intake_batches b2 on b2.id = x2.batch_id
        where b2.course_id = v_course and x2.trainer_id is not null and v_auto) y
    order by x, o) z;
  v_trs := array(select x from unnest(coalesce(v_trs, '{}')) with ordinality u(x, k) where public.course_trainer_ok(v_course, x) order by k); -- COURSE-TRAINERS-ONLY
  -- Choose the trainer free for the most of these classes (ties: the earlier candidate).
  v_top := -1; v_best_tr := null;
  foreach c in array coalesce(v_trs, '{}') loop
   select count(*) into v_cnt from public.class_sessions s2 where s2.id = any (v_ids) and public.trainer_free_x(c, s2.session_date, s2.start_time, s2.end_time);
   if v_cnt > v_top then v_top := v_cnt; v_best_tr := c; end if;
  end loop;
  -- Room candidates: what the batch already uses, its room, then the course's rooms for the first class.
  select array_agg(x order by o) into v_rooms from (
    select distinct on (x) x, o from (
      -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
      select r.room_id x, 0 o from (select room_id, count(*) n from public.class_sessions where batch_id = p_batch and status <> 'cancelled'
                                      -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
                                      and session_date >= current_date and room_id is not null group by room_id order by n desc limit 1) r
      union all select b.room_id, 1 where b.room_id is not null
      union all select (j->>'roomId')::uuid, 2 + k::int from public.class_sessions f,
        lateral jsonb_array_elements(public.course_room_candidates_x(v_course, f.session_type, f.session_date, f.start_time, f.end_time, v_seats)) with ordinality q(j, k)
        where f.id = v_ids[1] and v_auto) y
    order by x, o) z;
  v_top := -1; v_best_room := null;
  foreach c in array coalesce(v_rooms, '{}') loop
   select count(*) into v_cnt from public.class_sessions s2 where s2.id = any (v_ids) and public.room_free_x(c, s2.session_date, s2.start_time, s2.end_time);
   if v_cnt > v_top then v_top := v_cnt; v_best_room := c; end if;
  end loop;
  -- Book them one by one (each booking counts for the next), the chosen pair first, else another free one of the course.
  for s in select * from public.class_sessions where id = any (v_ids) order by session_date, start_time loop
   v_tr := null; v_room := null;
   select p.room_id, p.trainer_id into v_pref_room, v_pref_tr from public.batch_resource_prefs p
    -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
    where p.batch_id = p_batch and s.session_date >= p.from_date and (p.to_date is null or s.session_date <= p.to_date) order by p.set_at desc limit 1; -- PLACEMENT-DIALOG
   if not v_auto then -- NO-AUTO-ALLOCATION: the unit run's or the weekly time's room / trainer (set by staff)
    select coalesce(v_pref_room, u.classroom_id, w.room_id), coalesce(v_pref_tr, u.trainer_id, w.trainer_id) into v_pref_room, v_pref_tr
      from (select 1) d0 left join public.intake_batch_units u on u.id = s.unit_batch_id
      -- PARALLEL-WEEK-STAFF (owner 2026-12-11: "we saved trainer and updated batch also, why this problem"): an extra batch keeps its week in
      -- batch_week_times (NEW-BATCH-FROM-SCRATCH), so its weekly time's room / trainer is read there too.
      -- rule-policy: technical parallel-week-staff 2026-12-11 owner (PARALLEL-WEEK-STAFF): the weekly time's room / trainer set by staff; no configurable value.
      left join lateral (select t.room_id, t.trainer_id from (
                            select ct.room_id, ct.trainer_id, ct.weekday, ct.start_time, 0 as o from public.intake_class_times ct where ct.batch_id = p_batch
                            union all select bw.room_id, bw.trainer_id, bw.weekday, bw.start_time, 1 from public.batch_week_times bw where bw.batch_id = p_batch) t
                          -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
                          where t.weekday = extract(isodow from s.session_date) and t.start_time = s.start_time order by t.o limit 1) w on true;
   end if;
   if v_pref_tr is not null and public.course_trainer_ok(v_course, v_pref_tr) and public.trainer_free_x(v_pref_tr, s.session_date, s.start_time, s.end_time) then v_tr := v_pref_tr;
   elsif v_best_tr is not null and public.trainer_free_x(v_best_tr, s.session_date, s.start_time, s.end_time) then v_tr := v_best_tr;
   elsif v_course is not null and v_auto then
    -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
    select (x->>'staffId')::uuid into v_tr from jsonb_array_elements(public.course_trainer_candidates_x(v_course, s.session_date, s.start_time, s.end_time, null)) x limit 1;
    if v_tr is not null then v_tr_sw := v_tr_sw + 1; end if;
   end if;
   if v_pref_room is not null and public.room_free_x(v_pref_room, s.session_date, s.start_time, s.end_time) then v_room := v_pref_room;
   elsif v_best_room is not null and public.room_free_x(v_best_room, s.session_date, s.start_time, s.end_time) then v_room := v_best_room;
   elsif v_course is not null and v_auto then
    -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
    select (x->>'roomId')::uuid into v_room from jsonb_array_elements(public.course_room_candidates_x(v_course, s.session_type, s.session_date, s.start_time, s.end_time, v_seats)) x limit 1;
    if v_room is not null then v_room_sw := v_room_sw + 1; end if;
   end if;
   if v_room is null then v_room_issue := v_room_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI')); v_room_ids := v_room_ids || s.id; end if;
   if v_tr is null then v_tr_issue := v_tr_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI')); v_tr_ids := v_tr_ids || s.id; end if;
   update public.class_sessions set
     resources_manual = resources_manual or coalesce(v_room = v_pref_room, false) or coalesce(v_tr = v_pref_tr, false),
     room_id = case when (resources_manual or not v_auto) and room_id is not null then room_id else v_room end,
     trainer_id = case when (resources_manual or not v_auto) and trainer_id is not null then trainer_id else v_tr end where id = s.id;
   v_n := v_n + 1;
  end loop;
  v_res := jsonb_build_object('confirmed', v_n, 'roomsSwapped', v_room_sw, 'trainersSwapped', v_tr_sw,
    'roomStillBusy', to_jsonb(v_room_issue), 'trainerBusy', to_jsonb(v_tr_issue), 'roomStillBusyIds', to_jsonb(v_room_ids), 'trainerBusyIds', to_jsonb(v_tr_ids));
  perform public.lms_audit('batch_resources_confirmed', 'cohort', p_batch::text, null, null, v_res);
 else
  v_res := jsonb_build_object('confirmed', 0);
 end if;

 -- The batch shows the room and trainer it uses now (NO-SHARING: it keeps the one it was made with while no class has one).
 update public.intake_batches ib set
   -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
   room_id = coalesce((select room_id from public.class_sessions where batch_id = p_batch and status <> 'cancelled' and session_date >= current_date and room_id is not null group by room_id order by count(*) desc limit 1), ib.room_id),
   -- rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): carried over unchanged from the function's earlier version; no configurable value.
   default_trainer_id = coalesce((select trainer_id from public.class_sessions where batch_id = p_batch and status <> 'cancelled' and session_date >= current_date and trainer_id is not null group by trainer_id order by count(*) desc limit 1), ib.default_trainer_id)
  where ib.id = p_batch and lower(coalesce(ib.calendar, '')) in ('coe', 'voe');

 v_res := v_res || jsonb_build_object('released', v_rel,
   'soft', false);
 perform set_config('lms.master_sync', v_ms, true); perform set_config('lms.soft_promote', v_sp, true);
 return v_res;
end $function$

;
