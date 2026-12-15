-- RESCHEDULE-BLOCKS (owner 2026-12-15: "its not right", the Reschedule drawer's month: class_reschedule_slots reads 62 days from tomorrow
-- in 30-minute starts, so a February class saw only 16 Dec - 15 Feb (days before its unit as free, the rest of the unit as not
-- available) and twenty start times a day). class_reschedule_free reads the range the screen asks for (the class's unit dates, from
-- tomorrow, 62 days at most) at the three block starts only: Morning 9am, Afternoon 1pm, Evening 5pm, with the class's length; every
-- check is class_reschedule_slots' own (teaching day, the intake's other classes, rooms of the course open and free, trainers open,
-- not on leave and free, class_reschedule_problem for the first room and trainer).
-- rule-policy: technical reschedule-blocks 2026-12-15 owner (RESCHEDULE-BLOCKS): free blocks of a class's unit dates; no configurable value.
CREATE OR REPLACE FUNCTION public.class_reschedule_free(p_session uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare
  s public.class_sessions; v_from date; v_to date; v_len interval; d date; t time; e time; v_dow int; v_group int;
  v_rooms jsonb; v_trs jsonb; v_out jsonb := '[]'::jsonb; v_course text;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into s from public.class_sessions where id = p_session;
  if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
  if not (public.intake_group_can_manage() or public.class_reschedule_can(s.id)) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  v_course := coalesce((select coalesce(b.course_id, bi.course_id) from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id where b.id = s.batch_id),
    (select ci.course_id from public.course_intakes ci where ci.id = s.intake_id)); -- ROOM-SEATS-COURSES
  v_len := s.end_time - s.start_time;
  -- the range asked for (the unit's dates on the batch screen), from tomorrow, 62 days at most
  v_from := greatest(p_from, (now() at time zone public.institution_tz())::date + 1);
  v_to := least(p_to, v_from + 61);
  v_group := public.class_reschedule_group_size(s.intake_id);
  if v_len <= interval '0' or v_from is null or v_to is null or v_to < v_from then
    return jsonb_build_object('from', v_from, 'to', v_to, 'minutes', 0, 'slots', '[]'::jsonb);
  end if;
  for d in select g::date from generate_series(v_from, v_to, interval '1 day') g loop
    continue when not public.rto_is_teaching_day(d);
    v_dow := extract(dow from d)::int;
    -- Morning, Afternoon, Evening: a class starts at 9am, 1pm or 5pm
    for t in select x from unnest(array[time '09:00', time '13:00', time '17:00']) x loop
      continue when t + v_len > time '22:00' or t + v_len <= t;
      e := t + v_len;
      -- the intake already has a class then
      continue when exists (select 1 from public.class_sessions x where x.session_date = d and x.id <> s.id and x.status <> 'cancelled'
        and x.intake_id = s.intake_id and x.start_time < e and t < x.end_time and x.joined_session_id is distinct from s.id);
      v_rooms := (select jsonb_agg(r.id order by r.name) from public.classrooms r
        where r.is_active and public.course_room_ok(v_course, r.id) and public.room_open_for(r.id, v_dow, t, e)
          and not exists (select 1 from public.booking_time_off o where o.room_id = r.id and d between o.start_date and o.end_date)
          and (r.capacity is null or r.capacity >= v_group)
          and not exists (select 1 from public.class_sessions x join public.course_intakes ci on ci.id = x.intake_id
                           where x.session_date = d and x.id <> s.id and x.status <> 'cancelled' and x.start_time < e and t < x.end_time
                             and x.joined_session_id is distinct from s.id and not x.soft and coalesce(x.room_id, ci.classroom_id) = r.id));
      continue when v_rooms is null;
      v_trs := (select jsonb_agg(p.id order by p.first_name, p.last_name) from hr.staff_profiles p
        where p.status = 'active' and public.trainer_open_for(p.id, v_dow, t, e)
          and not exists (select 1 from public.booking_time_off o where d between o.start_date and o.end_date
                           and (o.staff_id = p.id or (o.user_id is not null and o.user_id = public.trainer_booking_user(p.id))))
          and not exists (select 1 from public.class_sessions x where x.session_date = d and x.id <> s.id and x.status <> 'cancelled'
                           and x.start_time < e and t < x.end_time and x.joined_session_id is distinct from s.id
                           and not x.soft and p.id = any(public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id))));
      continue when v_trs is null;
      -- the save's own check, for the first room and trainer
      continue when public.class_reschedule_problem(s.id, d, t, e, (v_rooms->>0)::uuid, (v_trs->>0)::uuid) is not null;
      v_out := v_out || jsonb_build_object('date', d, 'start', to_char(t, 'HH24:MI'), 'end', to_char(e, 'HH24:MI'), 'rooms', v_rooms, 'trainers', v_trs);
    end loop;
  end loop;
  return jsonb_build_object('from', v_from, 'to', v_to, 'minutes', extract(epoch from v_len)::int / 60, 'slots', v_out);
end $function$;

revoke all on function public.class_reschedule_free(uuid, date, date) from public, anon;
grant execute on function public.class_reschedule_free(uuid, date, date) to authenticated;
