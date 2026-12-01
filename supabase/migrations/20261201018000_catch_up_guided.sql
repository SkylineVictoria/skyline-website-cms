-- CATCH-UP-GUIDED (owner, 2026-12-01: "in deferred display all units whose hours are missed so it is easy to fix; currently it's open-ended boxes,
-- no good; make sure there is no chance for an admin mistake").
-- The catch-up is chosen, not typed: the hours, the dates and who / where are worked out and checked by the database.
-- (1) catch_up_need(enrolment, unit): the hours to make up (the hours missed in a pause, else the unit's hours) and the first allowed start (the
--     day the student is back: the actual / expected return of the open pause, else today).
-- (2) catch_up_dates(course, start, weekday, from, to, hours): the dates of one weekly class from the start, term breaks skipped, until the hours
--     are made up.
-- (3) catch_up_slots(group, enrolment, unit, start): every weekly class (Monday to Saturday x the course's class times and the standard blocks)
--     with its dates, end date and hours for exactly the hours needed, the student's clashes, and the trainers and rooms free on every one of those
--     dates; the existing catch-up class of the unit, if the Catch-up batch already runs it.
-- (4) catch_up_place(group, enrolment, unit, start, weekday, from, to, room, trainer, join_existing): checks it all again (start on or after the
--     return, the hours covered, no clash for the student, the trainer or the room, room and trainer given) and places the student
--     (catch_up_assign). Nothing typed by hand reaches the catch-up batch. A deferred / suspended enrolment can't be in a batch
--     (batch_allocations_guard): it is placed by the Return wizard, which offers the same slots from its return date.

-- (1)
create function public.catch_up_need(p_enrolment uuid, p_unit text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m jsonb; u jsonb; v_back date;
begin
 m := public.enrolment_missed(p_enrolment);
 select x into u from jsonb_array_elements(m->'units') x where x->>'unitId' = p_unit;
 select greatest(current_date, coalesce(p.actual_return, p.expected_return, current_date)) into v_back
   from public.enrolment_pauses p where p.enrolment_id = p_enrolment and p.actual_return is null order by p.start_date desc limit 1;
 return jsonb_build_object('unitId', p_unit, 'code', (select code from public.cms_course_units where id = p_unit),
   'hours', case when coalesce((u->>'missedClasses')::integer, 0) > 0 then (u->>'missedHours')::numeric
                 else coalesce((u->>'unitHours')::numeric, (select coalesce(nullif(slit_hours, 0), nullif(nominal_hours, 0)) from public.cms_course_units where id = p_unit)) end,
   'missed', coalesce((u->>'missedClasses')::integer, 0) > 0, 'missedHours', coalesce((u->>'missedHours')::numeric, 0), 'missedClasses', coalesce((u->>'missedClasses')::integer, 0),
   'unitHours', (u->>'unitHours')::numeric, 'earliest', coalesce(v_back, current_date));
end $$;
revoke all on function public.catch_up_need(uuid, text) from public, anon;
grant execute on function public.catch_up_need(uuid, text) to authenticated;

-- (2)
create function public.catch_up_dates(p_course text, p_start date, p_weekday integer, p_from time, p_to time, p_hours numeric) returns date[]
language sql stable security definer set search_path = public as $$
 select coalesce(array_agg(x.d order by x.d), '{}') from (
   select d::date d, (row_number() over (order by d) - 1) * public.session_hours(p_from, p_to) before
   from generate_series(p_start, p_start + 366, interval '1 day') d
   where extract(isodow from d)::integer = p_weekday
     and not exists (select 1 from public.academic_breaks b where d::date between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course))) x
 where public.session_hours(p_from, p_to) > 0 and x.before < p_hours;
$$;
revoke all on function public.catch_up_dates(text, date, integer, time, time, numeric) from public, anon, authenticated;

-- (3)
create function public.catch_up_slots(p_group uuid, p_enrolment uuid, p_unit text, p_start date default null, p_hours numeric default null) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare g public.cohort_groups; e public.intake_enrolments; v_need jsonb; v_hours numeric; v_from date; wd integer; b record; v_dates date[];
  v_out jsonb := '[]'::jsonb; v_existing jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can plan a catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 v_need := public.catch_up_need(p_enrolment, p_unit);
 -- the Return wizard passes its return date and the hours its gap check found for that date
 v_hours := coalesce(nullif(p_hours, 0), (v_need->>'hours')::numeric);
 if coalesce(v_hours, 0) <= 0 then raise exception '% has no hours to make up: set the unit''s hours (Setup › Units).', v_need->>'code' using errcode = '22023'; end if;
 v_from := greatest(current_date, coalesce(p_start, (v_need->>'earliest')::date));
 select jsonb_build_object('unitBatchId', u.id, 'start', u.start_date, 'end', u.end_date,
   'classesLeft', (select count(*) from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date >= v_from),
   'hoursLeft', (select coalesce(sum(public.session_hours(s.start_time, s.end_time)), 0) from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date >= v_from))
   into v_existing
   from public.intake_batch_units u join public.intake_batches k on k.id = u.batch_id
   where k.group_id = g.id and k.cohort_type = 'catch_up' and k.archived_at is null and u.unit_id = p_unit and u.status <> 'cancelled' and u.end_date >= current_date limit 1;
 for wd in 1..6 loop
  for b in select distinct x.s, x.t from (
      select t.start_time s, t.end_time t from public.intake_class_times t
       where t.intake_id in (public.cohort_week_intake(g.course_id, 'coe'), public.cohort_week_intake(g.course_id, 'voe'))
      union select time '09:00', time '13:00' union select time '13:30', time '17:30' union select time '18:00', time '22:00') x
     where x.t > x.s order by x.s, x.t loop
   v_dates := public.catch_up_dates(g.course_id, v_from, wd, b.s, b.t, v_hours);
   continue when cardinality(v_dates) = 0;
   v_out := v_out || jsonb_build_object('weekday', wd, 'from', to_char(b.s, 'HH24:MI'), 'to', to_char(b.t, 'HH24:MI'),
     'start', v_dates[1], 'end', v_dates[cardinality(v_dates)], 'classes', cardinality(v_dates),
     'hours', cardinality(v_dates) * public.session_hours(b.s, b.t),
     'studentClashes', (select count(*) from public.class_sessions s where s.session_date = any (v_dates) and s.status <> 'cancelled'
        and s.start_time < b.t and b.s < s.end_time
        and s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> p_unit)),
     'trainers', coalesce((select jsonb_agg(jsonb_build_object('id', sp.id, 'name', btrim(sp.first_name || ' ' || sp.last_name)) order by sp.first_name, sp.last_name)
        from hr.staff_profiles sp where sp.status = 'active'
          and not exists (select 1 from public.class_sessions s where s.trainer_id = sp.id and s.status <> 'cancelled' and s.session_date = any (v_dates)
                            and s.start_time < b.t and b.s < s.end_time)), '[]'::jsonb),
     'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name || coalesce(' · ' || nullif(btrim(r.campus), ''), '')) order by r.sort, r.name)
        from public.classrooms r where r.is_active
          and not exists (select 1 from public.class_sessions s where s.room_id = r.id and s.status <> 'cancelled' and s.session_date = any (v_dates)
                            and s.start_time < b.t and b.s < s.end_time)), '[]'::jsonb));
  end loop;
 end loop;
 return jsonb_build_object('need', v_need, 'from', v_from, 'existing', v_existing,
   'slots', coalesce((select jsonb_agg(x order by (x->>'studentClashes')::integer, (x->>'end')::date, (x->>'weekday')::integer, x->>'from') from jsonb_array_elements(v_out) x), '[]'::jsonb));
end $$;
revoke all on function public.catch_up_slots(uuid, uuid, text, date, numeric) from public, anon;
grant execute on function public.catch_up_slots(uuid, uuid, text, date, numeric) to authenticated;

-- (4)
create function public.catch_up_place(p_group uuid, p_enrolment uuid, p_unit text, p_start date, p_weekday integer, p_from time, p_to time,
  p_room uuid, p_trainer uuid, p_join_existing boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; v_need jsonb; v_hours numeric; v_dates date[]; v_n integer; v_code text; r jsonb; v_existing uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can assign catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 v_need := public.catch_up_need(p_enrolment, p_unit); v_code := v_need->>'code'; v_hours := (v_need->>'hours')::numeric;
 select u.id into v_existing from public.intake_batch_units u join public.intake_batches k on k.id = u.batch_id
  where k.group_id = g.id and k.cohort_type = 'catch_up' and k.archived_at is null and u.unit_id = p_unit and u.status <> 'cancelled' and u.end_date >= current_date limit 1;
 if v_existing is not null then
  if not coalesce(p_join_existing, false) then
   raise exception 'The Catch-up batch already runs %: choose "Join the existing catch-up class".', v_code using errcode = '22023';
  end if;
  r := public.catch_up_assign(g.id, e.id, p_unit, null, null, null);
  return r || jsonb_build_object('joined', true, 'hoursNeeded', v_hours);
 end if;
 if coalesce(v_hours, 0) <= 0 then raise exception '% has no hours to make up: set the unit''s hours (Setup › Units).', v_code using errcode = '22023'; end if;
 if p_start is null or p_start < (v_need->>'earliest')::date then
  raise exception 'The catch-up can start on % at the earliest (the student is back then).', to_char((v_need->>'earliest')::date, 'DD Mon YYYY') using errcode = '22023';
 end if;
 if coalesce(p_weekday, 0) not between 1 and 7 or p_from is null or p_to is null or p_to <= p_from then raise exception 'Choose a weekly class from the list.' using errcode = '22023'; end if;
 if p_room is null or p_trainer is null then raise exception 'Choose the room and the trainer.' using errcode = '22023'; end if;
 v_dates := public.catch_up_dates(g.course_id, p_start, p_weekday, p_from, p_to, v_hours);
 if cardinality(v_dates) = 0 or cardinality(v_dates) * public.session_hours(p_from, p_to) < v_hours then
  raise exception 'These classes do not make up the % hours of %.', v_hours, v_code using errcode = '22023';
 end if;
 select count(*) into v_n from public.class_sessions s where s.session_date = any (v_dates) and s.status <> 'cancelled' and s.start_time < p_to and p_from < s.end_time
   and s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> p_unit);
 if v_n > 0 then raise exception 'The student has other classes at that time on % day(s): choose another weekly class.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from public.class_sessions s where s.trainer_id = p_trainer and s.session_date = any (v_dates) and s.status <> 'cancelled' and s.start_time < p_to and p_from < s.end_time;
 if v_n > 0 then raise exception 'The trainer is already teaching at that time on % day(s): choose another trainer.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from public.class_sessions s where s.room_id = p_room and s.session_date = any (v_dates) and s.status <> 'cancelled' and s.start_time < p_to and p_from < s.end_time;
 if v_n > 0 then raise exception 'The room is already booked at that time on % day(s): choose another room.', v_n using errcode = '23514'; end if;
 r := public.catch_up_assign(g.id, e.id, p_unit, v_dates[1], v_dates[cardinality(v_dates)],
   jsonb_build_array(jsonb_build_object('weekday', p_weekday, 'start', to_char(p_from, 'HH24:MI'), 'end', to_char(p_to, 'HH24:MI'), 'type', 'theory',
     'roomId', p_room, 'trainerId', p_trainer)));
 return r || jsonb_build_object('joined', false, 'classes', cardinality(v_dates), 'hours', cardinality(v_dates) * public.session_hours(p_from, p_to), 'hoursNeeded', v_hours);
end $$;
revoke all on function public.catch_up_place(uuid, uuid, text, date, integer, time, time, uuid, uuid, boolean) from public, anon;
grant execute on function public.catch_up_place(uuid, uuid, text, date, integer, time, time, uuid, uuid, boolean) to authenticated;
