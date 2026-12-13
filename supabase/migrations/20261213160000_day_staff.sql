-- DAY-STAFF (owner 2026-12-13: "Trainer and room r separate don't connect with each other plz"; "Every change is independent here plz"):
-- a batch made with its first student (Add to batch) can have its own trainer and room on each class day of its week. The week sent with
-- placement_save (p_regular_week / p_prereq_week: [{weekday, startTime, endTime, type, roomId?, trainerId?}]) keeps each day's trainer and
-- room:
--   * placement_save checks each day's trainer and room are the course's (batch_pick_check, as for the batch's own pick);
--   * batch_lay_classes books a week row's own room / trainer before the batch's pick (outside a placement batch_pick returns the same
--     coalesce(week row, batch) as before, so nothing else changes);
--   * the next Regular batch (group_batch_ensure, every Regular batch full) keeps each row's own room / trainer, the batch's pick fills the rest;
--   * placement_save_picked gives the new batch's classes (and its week rows) each day's trainer and room before the batch's pick fills
--     the rest (batch_day_staff_apply); a busy one is refused by class_sessions_no_clash as before.
-- rule-policy: technical day-staff 2026-12-13 owner (DAY-STAFF): a new batch's trainer and room per class day, else the batch's; no configurable value.

create or replace function pg_temp.ds_patch(d text, a text, b text, label text) returns text language plpgsql as $f$
declare n integer := (length(d) - length(replace(d, a, ''))) / greatest(length(a), 1);
begin
 if n <> 1 then raise exception 'DAY-STAFF patch % : anchor found % times', label, n; end if;
 return replace(d, a, b);
end $f$;

-- 1. each day's trainer and room on the new batch's classes and week rows
create or replace function public.batch_day_staff_apply(p_batch uuid, p_week jsonb) returns integer
 language plpgsql security definer set search_path to 'public' as $function$
declare n integer := 0;
begin
 if p_batch is null or p_week is null or jsonb_typeof(p_week) <> 'array' then return 0; end if;
 -- rule-policy: technical day-staff 2026-12-13 owner (DAY-STAFF): a day's own trainer / room first, the batch's fills the rest; no configurable value.
 update public.batch_week_times t set room_id = coalesce(nullif(w->>'roomId', '')::uuid, t.room_id), trainer_id = coalesce(nullif(w->>'trainerId', '')::uuid, t.trainer_id)
   from jsonb_array_elements(p_week) w
  where t.batch_id = p_batch and t.weekday = (w->>'weekday')::integer and t.start_time = (w->>'startTime')::time
    and (nullif(w->>'roomId', '') is not null or nullif(w->>'trainerId', '') is not null);
 update public.class_sessions c set room_id = coalesce(nullif(w->>'roomId', '')::uuid, c.room_id), trainer_id = coalesce(nullif(w->>'trainerId', '')::uuid, c.trainer_id),
   resources_manual = true
   from jsonb_array_elements(p_week) w
  where c.batch_id = p_batch and c.status <> 'cancelled' and extract(isodow from c.session_date)::integer = (w->>'weekday')::integer
    and c.start_time = (w->>'startTime')::time
    and (nullif(w->>'roomId', '') is not null or nullif(w->>'trainerId', '') is not null)
    and (c.room_id is distinct from coalesce(nullif(w->>'roomId', '')::uuid, c.room_id) or c.trainer_id is distinct from coalesce(nullif(w->>'trainerId', '')::uuid, c.trainer_id));
 get diagnostics n = row_count;
 return n;
end $function$;
revoke all on function public.batch_day_staff_apply(uuid, jsonb) from public, anon, authenticated;

-- 2. placement_save: each day's trainer and room are the course's
create or replace function public.placement_save(p_group uuid, p_student uuid, p_prereq_start date DEFAULT NULL::date, p_regular_start date DEFAULT NULL::date,
  p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid, p_prereq_room uuid DEFAULT NULL::uuid, p_prereq_trainer uuid DEFAULT NULL::uuid,
  p_regular_room uuid DEFAULT NULL::uuid, p_regular_trainer uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_override_reason text DEFAULT NULL::text,
  p_regular_week jsonb DEFAULT NULL::jsonb, p_prereq_week jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v jsonb; g public.cohort_groups; w jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group;
 -- WEEKLY-HOURS-ONLY: a week given is checked first (exactly the side's hours), then used by the batch made for this student
 if p_regular_week is not null and jsonb_typeof(p_regular_week) = 'array' and jsonb_array_length(p_regular_week) > 0 then
  perform public.batch_week_check_side(g.course_id, lower(g.calendar), p_regular_week);
  perform set_config('lms.new_batch_week_regular', p_regular_week::text, true);
 end if;
 if p_prereq_week is not null and jsonb_typeof(p_prereq_week) = 'array' and jsonb_array_length(p_prereq_week) > 0 then
  perform public.batch_week_check_side(g.course_id, coalesce(public.batch_side(p_prereq_batch), lower(g.calendar) || '_prereq'), p_prereq_week);
  perform set_config('lms.new_batch_week_prerequisite', p_prereq_week::text, true);
 end if;
 -- DAY-STAFF: a day's own trainer and room are the course's (as the batch's own pick)
 -- rule-policy: technical day-staff 2026-12-13 owner (DAY-STAFF): a day's trainer / room passes the same check as the batch's; no configurable value.
 for w in select x from jsonb_array_elements(case when jsonb_typeof(p_regular_week) = 'array' then p_regular_week else '[]'::jsonb end
                                        || case when jsonb_typeof(p_prereq_week) = 'array' then p_prereq_week else '[]'::jsonb end) x loop
  perform public.batch_pick_check(g.course_id, nullif(w->>'trainerId', '')::uuid, nullif(w->>'roomId', '')::uuid, g.capacity);
 end loop;
 v := public.placement_save_picked(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch, p_prereq_room, p_prereq_trainer,
   p_regular_room, p_regular_trainer, p_reason, p_override_reason);
 perform set_config('lms.new_batch_week_regular', '', true);
 perform set_config('lms.new_batch_week_prerequisite', '', true);
 return v;
end $function$;

do $do$
declare d text;
begin
 -- 3. a week row's own room / trainer is booked before the batch's pick
 d := pg_get_functiondef('public.batch_lay_classes(uuid, date, boolean)'::regprocedure);
 d := pg_temp.ds_patch(d, E'v_room := public.batch_pick(''room'', coalesce(w.room_id, b.room_id));',
  E'v_room := coalesce(w.room_id, public.batch_pick(''room'', b.room_id)); -- DAY-STAFF', 'lay room');
 d := pg_temp.ds_patch(d, E'v_trainer := public.batch_pick(''trainer'', coalesce(w.trainer_id, b.default_trainer_id));',
  E'v_trainer := coalesce(w.trainer_id, public.batch_pick(''trainer'', b.default_trainer_id)); -- DAY-STAFF', 'lay trainer');
 execute d;
 -- 4. the next Regular batch keeps each row's own room / trainer
 d := pg_get_functiondef('public.group_batch_ensure(uuid, text, uuid, uuid, date)'::regprocedure);
 d := pg_temp.ds_patch(d, E'w || jsonb_build_object(''roomId'', p_room, ''trainerId'', p_trainer)',
  E'jsonb_build_object(''roomId'', p_room, ''trainerId'', p_trainer) || jsonb_strip_nulls(w) /* DAY-STAFF */', 'next batch rows');
 execute d;
 -- 5. the new batch's classes get each day's trainer and room before the batch's pick fills the rest
 d := pg_get_functiondef('public.placement_save_picked(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text)'::regprocedure);
 d := pg_temp.ds_patch(d, E'  update public.class_sessions set room_id = coalesce(room_id, p_prereq_room)',
  E'  perform public.batch_day_staff_apply(v_pre, nullif(current_setting(''lms.new_batch_week_prerequisite'', true), '''')::jsonb); -- DAY-STAFF\n'
  || E'  update public.class_sessions set room_id = coalesce(room_id, p_prereq_room)', 'picked prereq');
 d := pg_temp.ds_patch(d, E'  update public.class_sessions set room_id = coalesce(room_id, p_regular_room)',
  E'  perform public.batch_day_staff_apply(v_reg, nullif(current_setting(''lms.new_batch_week_regular'', true), '''')::jsonb); -- DAY-STAFF\n'
  || E'  update public.class_sessions set room_id = coalesce(room_id, p_regular_room)', 'picked regular');
 execute d;
end $do$;
