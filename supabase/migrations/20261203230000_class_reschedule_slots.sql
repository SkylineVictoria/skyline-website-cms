-- CLASS-RESCHEDULE-SLOTS (owner, 2026-12-03: "the calendar only allows a slot to be seen when rooms and trainers are available"; "again it
-- allowed me to click a date which doesn't have a slot"). Reschedule a class offered days from Bookings' weekly hours only, while the save
-- (class_reschedule_problem) also checks holidays and term breaks, time off on that date, the room's seats, the intake's other classes and
-- the exact classes of that date. This read-only function lists, for one class, every date of its reschedule window (up to 62 days) and
-- start (every half hour, 07:00 to 22:00, same length) where the save would succeed, with the rooms and trainers free then. Each slot is
-- confirmed with class_reschedule_problem itself for its first room and trainer. Same access as the Reschedule dialog's history.
-- rule-policy: technical class-reschedule-slots 2026-12-03 owner (CLASS-RESCHEDULE-SLOTS): only the slots the save accepts are offered; no configurable value.
create or replace function public.class_reschedule_slots(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public, hr as $$
declare
  s public.class_sessions; w record; v_len interval; d date; t time; e time; v_dow int; v_group int;
  v_rooms jsonb; v_trs jsonb; v_out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into s from public.class_sessions where id = p_session;
  if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
  if not (public.intake_group_can_manage() or public.class_reschedule_can(s.id)) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  v_len := s.end_time - s.start_time;
  select * into w from public.class_reschedule_window(p_session);
  v_group := public.class_reschedule_group_size(s.intake_id);
  if v_len <= interval '0' or w.from_date is null or w.to_date is null or w.to_date < w.from_date then
    return jsonb_build_object('from', w.from_date, 'to', w.to_date, 'minutes', 0, 'slots', '[]'::jsonb);
  end if;
  for d in select g::date from generate_series(w.from_date, least(w.to_date, w.from_date + 61), interval '1 day') g loop
    continue when not public.rto_is_teaching_day(d);
    v_dow := extract(dow from d)::int;
    for t in select time '07:00' + make_interval(mins => 30 * k) from generate_series(0, 29) k loop
      exit when t + v_len > time '22:00' or t + v_len <= t;
      e := t + v_len;
      -- the intake already has a class then
      continue when exists (select 1 from public.class_sessions x where x.session_date = d and x.id <> s.id and x.status <> 'cancelled'
        and x.intake_id = s.intake_id and x.start_time < e and t < x.end_time and x.joined_session_id is distinct from s.id);
      v_rooms := (select jsonb_agg(r.id order by r.name) from public.classrooms r
        where r.is_active and public.room_open_for(r.id, v_dow, t, e)
          and not exists (select 1 from public.booking_time_off o where o.room_id = r.id and d between o.start_date and o.end_date)
          and (r.capacity is null or r.capacity >= v_group)
          and not exists (select 1 from public.class_sessions x join public.course_intakes ci on ci.id = x.intake_id
                           where x.session_date = d and x.id <> s.id and x.status <> 'cancelled' and x.start_time < e and t < x.end_time
                             and x.joined_session_id is distinct from s.id and coalesce(x.room_id, ci.classroom_id) = r.id));
      continue when v_rooms is null;
      v_trs := (select jsonb_agg(p.id order by p.first_name, p.last_name) from hr.staff_profiles p
        where p.status = 'active' and public.trainer_open_for(p.id, v_dow, t, e)
          and not exists (select 1 from public.booking_time_off o where d between o.start_date and o.end_date
                           and (o.staff_id = p.id or (o.user_id is not null and o.user_id = public.trainer_booking_user(p.id))))
          and not exists (select 1 from public.class_sessions x where x.session_date = d and x.id <> s.id and x.status <> 'cancelled'
                           and x.start_time < e and t < x.end_time and x.joined_session_id is distinct from s.id
                           and p.id = any(public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id))));
      continue when v_trs is null;
      -- the save's own check, for the first room and trainer
      continue when public.class_reschedule_problem(s.id, d, t, e, (v_rooms->>0)::uuid, (v_trs->>0)::uuid) is not null;
      v_out := v_out || jsonb_build_object('date', d, 'start', to_char(t, 'HH24:MI'), 'end', to_char(e, 'HH24:MI'), 'rooms', v_rooms, 'trainers', v_trs);
    end loop;
  end loop;
  return jsonb_build_object('from', w.from_date, 'to', w.to_date, 'minutes', extract(epoch from v_len)::int / 60, 'slots', v_out);
end $$;
revoke all on function public.class_reschedule_slots(uuid) from public, anon;
grant execute on function public.class_reschedule_slots(uuid) to authenticated;
