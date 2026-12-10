-- BATCH-DEFAULT-FROM-COURSE (owner 2026-12-10: "Hardik doesn't teach this course any more, so it must be allowed"): after a class change,
-- batch_resources_set makes the room / trainer most of the batch's classes have the batch's own. One no longer on the course (taken off, or
-- inactive) was picked and refused (course_trainer_guard_x), so no class of such a batch could be changed. Now only a trainer / room still on
-- the course is picked; none = the batch keeps its own if that is still on the course, else none (the classes keep theirs).
-- rule-policy: technical batch-default-from-course 2026-12-10 owner (BATCH-DEFAULT-FROM-COURSE): the batch's own trainer / room from the course's; no configurable value.
CREATE OR REPLACE FUNCTION public.batch_resources_set(p_batch uuid, p_room uuid, p_trainer uuid, p_scope text DEFAULT 'batch'::text, p_from date DEFAULT NULL::date, p_session uuid DEFAULT NULL::uuid, p_swap boolean DEFAULT false, p_reason text DEFAULT NULL::text, p_override boolean DEFAULT false, p_notify boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare b public.intake_batches; s record; v_x record; v_reason text; v_old uuid; v_n integer := 0; v_swaps jsonb := '[]'::jsonb; v_ids uuid[] := '{}';
 v_clash text[] := '{}'; v_clash_ids uuid[] := '{}'; v_why text; v_ov boolean := coalesce(p_override, false); v_r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change rooms and trainers.' using errcode = '42501'; end if;
 if p_room is null and p_trainer is null then raise exception 'Choose a room or a trainer.' using errcode = '22023'; end if;
 if coalesce(p_scope, 'batch') not in ('class', 'from', 'batch') then raise exception 'Choose one class, from a date, or the whole batch.' using errcode = '22023'; end if;
 if v_ov and v_r is null then raise exception 'Give the reason for the override.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_scope = 'class' and exists (select 1 from public.class_sessions x where x.id = p_session and x.soft) then
  raise exception 'This class has no students: use Book now to hold a room and trainer for it.' using errcode = '23514';
 end if;
 for s in select * from public.batch_resources_targets(p_batch, coalesce(p_scope, 'batch'), p_from, p_session) loop
  if public.avetmiss_period_locked(s.session_date) then
   raise exception 'The class on % is inside a reported AVETMISS period and can''t be changed.', to_char(s.session_date, 'DD Mon YYYY') using errcode = '23514';
  end if;
  if p_room is not null and s.room_id is distinct from p_room then
   v_x := null;
   select x.id, x.room_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      and coalesce(x.room_id, ci.classroom_id) = p_room limit 1;
   if v_x.id is not null and coalesce(p_swap, false) and s.room_id is not null then
    v_old := s.room_id;
    update public.class_sessions set room_id = null where id = s.id;
    v_reason := public.room_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null and not v_ov then raise exception 'Cannot swap on %: the other class cannot take this room (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    perform set_config('lms.admin_override', case when v_reason is not null then 'on' else '' end, true);
    update public.class_sessions set room_id = v_old, resources_manual = true where id = v_x.id;
    perform set_config('lms.admin_override', '', true);
    if v_reason is not null then v_clash := v_clash || ('Swap ' || to_char(s.session_date, 'DD Mon') || ': ' || v_reason); v_clash_ids := v_clash_ids || v_x.id; end if;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'room', v_old);
   end if;
   v_why := public.room_busy_reason(p_room, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    if not v_ov then
     raise exception 'The room is not free on % (%).%', to_char(s.session_date, 'DD Mon YYYY'), v_why,
       case when v_x.id is not null and s.room_id is not null then ' Tick Swap to exchange rooms with that class, or Override.' else ' Tick Override to book it anyway.' end using errcode = '23514';
    end if;
    v_clash := v_clash || ('Room ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id;
   end if;
   perform set_config('lms.admin_override', case when v_why is not null then 'on' else '' end, true);
   update public.class_sessions set room_id = p_room, resources_manual = true where id = s.id;
   perform set_config('lms.admin_override', '', true);
  end if;
  if p_trainer is not null and s.trainer_id is distinct from p_trainer then
   v_x := null;
   select x.id, x.trainer_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      and p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) limit 1;
   if v_x.id is not null and coalesce(p_swap, false) and s.trainer_id is not null and v_x.trainer_id is not distinct from p_trainer then
    v_old := (select trainer_id from public.class_sessions where id = s.id);
    update public.class_sessions set trainer_id = null where id = s.id;
    v_reason := public.trainer_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null and not v_ov then raise exception 'Cannot swap on %: the other class cannot take this trainer (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    perform set_config('lms.admin_override', case when v_reason is not null then 'on' else '' end, true);
    update public.class_sessions set trainer_id = v_old, resources_manual = true where id = v_x.id;
    perform set_config('lms.admin_override', '', true);
    if v_reason is not null then v_clash := v_clash || ('Swap ' || to_char(s.session_date, 'DD Mon') || ': ' || v_reason); v_clash_ids := v_clash_ids || v_x.id; end if;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'trainer', v_old);
   end if;
   v_why := public.trainer_busy_reason(p_trainer, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    if not v_ov then
     raise exception 'The trainer is not free on % (%).%', to_char(s.session_date, 'DD Mon YYYY'), v_why,
       case when v_x.id is not null and s.trainer_id is not null then ' Tick Swap to exchange trainers with that class, or Override.' else ' Tick Override to book them anyway.' end using errcode = '23514';
    end if;
    v_clash := v_clash || ('Trainer ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id;
   end if;
   perform set_config('lms.admin_override', case when v_why is not null then 'on' else '' end, true);
   update public.class_sessions set trainer_id = p_trainer, resources_manual = true where id = s.id;
   perform set_config('lms.admin_override', '', true);
  end if;
  v_ids := v_ids || s.id; v_n := v_n + 1;
 end loop;
 if v_n = 0 then raise exception 'No future class with students to change: use Book now for classes with no students yet.' using errcode = '23514'; end if;
 update public.intake_batches ib set
   -- BATCH-DEFAULT-FROM-COURSE: only a room / trainer still on the course (active) becomes the batch's own
   room_id = coalesce((select x.room_id from public.class_sessions x
      join public.course_default_rooms d on d.course_id = ib.course_id and d.room_id = x.room_id join public.classrooms r on r.id = x.room_id and r.is_active
      where x.batch_id = p_batch and not x.soft and x.status <> 'cancelled' and x.session_date >= current_date group by x.room_id order by count(*) desc limit 1),
     case when exists (select 1 from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active where d.course_id = ib.course_id and d.room_id = ib.room_id) then ib.room_id end),
   default_trainer_id = coalesce((select x.trainer_id from public.class_sessions x
      join public.course_trainers t on t.course_id = ib.course_id and t.staff_id = x.trainer_id and t.status = 'confirmed' join hr.staff_profiles sp on sp.id = x.trainer_id and sp.status = 'active'
      where x.batch_id = p_batch and not x.soft and x.status <> 'cancelled' and x.session_date >= current_date group by x.trainer_id order by count(*) desc limit 1),
     case when exists (select 1 from public.course_trainers t join hr.staff_profiles sp on sp.id = t.staff_id and sp.status = 'active' where t.course_id = ib.course_id and t.staff_id = ib.default_trainer_id and t.status = 'confirmed') then ib.default_trainer_id end)
  where ib.id = p_batch;
 if cardinality(v_clash) > 0 then
  insert into public.batch_overrides(batch_id, session_ids, kind, clashes, reason)
   values (p_batch, v_clash_ids, case when p_room is not null and p_trainer is null then 'room' when p_room is null then 'trainer' else 'class' end, v_clash[1:50], v_r);
 end if;
 perform public.lms_audit('batch_resources_set', 'cohort', p_batch::text, v_r, null,
   jsonb_build_object('scope', coalesce(p_scope, 'batch'), 'from', p_from, 'session', p_session, 'room', p_room, 'trainer', p_trainer, 'classes', v_n, 'swaps', v_swaps,
     'override', cardinality(v_clash) > 0, 'clashes', to_jsonb(v_clash[1:50]), 'notify', coalesce(p_notify, false)));
 return jsonb_build_object('classes', v_n, 'sessionIds', to_jsonb(v_ids), 'swaps', v_swaps, 'override', cardinality(v_clash) > 0, 'clashes', to_jsonb(v_clash[1:20]));
end $function$;
