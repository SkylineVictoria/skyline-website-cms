-- BATCH-NEEDS-STAFF (owner 2026-12-10: "Batch to be active we must have Room and Trainer selected first"; "don't activate this batch till
-- you assign a student in the batch, and block [the trainer and room]"; "before Assign it must check whether it has a Regular active batch; if
-- not, first open the assignment of Trainer and Room and make sure that trainer and room have availability for this batch's timing"):
-- a CoE / VoE Regular batch is active once it has its own trainer and room (intake_batches.default_trainer_id / room_id), and it gets them
-- only with its first student: the trainer and room picked in Add to batch's "Room and trainer" step (placement_book's
-- batch_resource_prefs row) become the batch's own, after checking they are free at every upcoming class of the batch. Without them a
-- person can't place a student in it.
-- 1. batch_staff_ready(batch): a Regular CoE / VoE batch needs both; other batches always can take students.
-- 2. batch_resource_prefs after insert: a Regular batch without its trainer / room takes the placement's (each must be free at all of the
--    batch's upcoming classes, else 23514 naming the first clash); the student's booking then follows (batch_soft_sync uses them first).
-- 3. lms_unit_students (deferred to the end of the placement): a person placing a student into a Regular batch without both is refused.
--    Automatic jobs (no signed-in person), the PreReq release and the aXcelerate import are not stopped; past rows are not re-checked.
-- rule-policy: technical batch-needs-staff 2026-12-10 owner (BATCH-NEEDS-STAFF): a Regular batch takes students only with its trainer and room, given at its first placement; no configurable value.

create or replace function public.batch_staff_ready(p_batch uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
 select coalesce((select not (lower(coalesce(b.cohort_type, '')) = 'regular' and lower(coalesce(b.calendar, '')) in ('coe', 'voe'))
                     or (b.room_id is not null and b.default_trainer_id is not null)
                  from public.intake_batches b where b.id = p_batch), true);
$$;
grant execute on function public.batch_staff_ready(uuid) to authenticated;

create or replace function public.batch_staff_from_placement()
returns trigger language plpgsql security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; s record; v_why text; v_room uuid; v_trainer uuid;
begin
 select * into b from public.intake_batches where id = new.batch_id;
 if b.id is null or b.archived_at is not null or lower(coalesce(b.cohort_type, '')) <> 'regular' or lower(coalesce(b.calendar, '')) not in ('coe', 'voe') then return null; end if;
 v_room := case when b.room_id is null then new.room_id end;
 v_trainer := case when b.default_trainer_id is null then new.trainer_id end;
 if v_room is null and v_trainer is null then return null; end if;
 -- the batch's trainer and room hold every class of the batch from the student's start: each must be free at all of them
 for s in select x.id, x.session_date, x.start_time, x.end_time from public.class_sessions x
            where x.batch_id = b.id and x.status <> 'cancelled' and x.session_date >= greatest(coalesce(new.from_date, '-infinity'::date), (now() at time zone public.institution_tz())::date)
            order by x.session_date, x.start_time loop
  if v_room is not null then
   v_why := public.room_busy_reason(v_room, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    raise exception 'This room is not free for the batch''s class on % at % (%): pick a room free at all of the batch''s class times.',
      to_char(s.session_date, 'DD Mon YYYY'), to_char(s.start_time, 'HH24:MI'), v_why using errcode = '23514', hint = 'batch_needs_staff';
   end if;
  end if;
  if v_trainer is not null then
   v_why := public.trainer_busy_reason(v_trainer, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    raise exception 'This trainer is not free for the batch''s class on % at % (%): pick a trainer free at all of the batch''s class times.',
      to_char(s.session_date, 'DD Mon YYYY'), to_char(s.start_time, 'HH24:MI'), v_why using errcode = '23514', hint = 'batch_needs_staff';
   end if;
  end if;
 end loop;
 update public.intake_batches set room_id = coalesce(room_id, v_room), default_trainer_id = coalesce(default_trainer_id, v_trainer) where id = b.id;
 perform public.lms_audit('batch_activated', 'cohort', b.id::text, new.reason, jsonb_build_object('roomId', b.room_id, 'trainerId', b.default_trainer_id),
   jsonb_build_object('roomId', coalesce(b.room_id, v_room), 'trainerId', coalesce(b.default_trainer_id, v_trainer), 'enrolment', new.enrolment_id));
 return null;
end $$;

drop trigger if exists a_batch_staff_from_placement on public.batch_resource_prefs;
create trigger a_batch_staff_from_placement after insert on public.batch_resource_prefs
 for each row execute function public.batch_staff_from_placement();

create or replace function public.lms_unit_students_batch_staff()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
 if new.batch_id is null or (tg_op = 'UPDATE' and old.batch_id is not distinct from new.batch_id) then return null; end if;
 if auth.uid() is null or coalesce(current_setting('axcelerate.importing', true), '') = 'on'
    or coalesce(current_setting('lms.prereq_release', true), '') = 'on' then return null; end if;
 if not public.batch_staff_ready(new.batch_id) then
  raise exception 'This batch is not active yet: pick its trainer and room in Add to batch''s "Room and trainer" step (they become the batch''s own), then save.'
   using errcode = '23514', hint = 'batch_needs_staff';
 end if;
 return null;
end $$;

drop trigger if exists zz_batch_needs_staff on public.lms_unit_students;
create constraint trigger zz_batch_needs_staff after insert or update of batch_id on public.lms_unit_students
 deferrable initially deferred for each row execute function public.lms_unit_students_batch_staff();

-- 4. batch_staff_options(batch, from): the course's active rooms and its active confirmed trainers, each with whether it is free at every
--    class of the batch from that date (the first clash as the reason). Read only; Assign batch offers the free ones before the students.
create or replace function public.batch_staff_options(p_batch uuid, p_from date default null)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; v_from date; v_rooms jsonb := '[]'::jsonb; v_tr jsonb := '[]'::jsonb; r record; s record; v_why text; v_at date;
begin
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 v_from := greatest(coalesce(p_from, '-infinity'::date), (now() at time zone public.institution_tz())::date);
 for r in select cr.id, cr.name, coalesce(l.name, '') as place from public.course_default_rooms d join public.classrooms cr on cr.id = d.room_id and cr.is_active
            left join public.locations l on l.id = cr.location_id where d.course_id = b.course_id order by d.is_main desc, cr.name loop
  v_why := null; v_at := null;
  for s in select x.id, x.session_date, x.start_time, x.end_time from public.class_sessions x where x.batch_id = b.id and x.status <> 'cancelled' and x.session_date >= v_from order by 2, 3 loop
   v_why := public.room_busy_reason(r.id, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then v_at := s.session_date; v_why := to_char(s.session_date, 'DD Mon') || ' ' || to_char(s.start_time, 'HH24:MI') || ': ' || v_why; exit; end if;
  end loop;
  v_rooms := v_rooms || jsonb_build_object('id', r.id, 'name', r.name, 'location', r.place, 'free', v_why is null, 'why', v_why, 'at', v_at);
 end loop;
 for r in select t.staff_id as id, coalesce(nullif(concat_ws(' ', p.first_name, p.last_name), ''), 'Trainer') as name, t.is_main
            from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
            where t.course_id = b.course_id and t.status = 'confirmed' order by t.is_main desc, 2 loop
  v_why := null; v_at := null;
  for s in select x.id, x.session_date, x.start_time, x.end_time from public.class_sessions x where x.batch_id = b.id and x.status <> 'cancelled' and x.session_date >= v_from order by 2, 3 loop
   v_why := public.trainer_busy_reason(r.id, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then v_at := s.session_date; v_why := to_char(s.session_date, 'DD Mon') || ' ' || to_char(s.start_time, 'HH24:MI') || ': ' || v_why; exit; end if;
  end loop;
  v_tr := v_tr || jsonb_build_object('id', r.id, 'name', r.name, 'main', r.is_main, 'free', v_why is null, 'why', v_why, 'at', v_at);
 end loop;
 return jsonb_build_object('batchId', b.id, 'from', v_from, 'rooms', v_rooms, 'trainers', v_tr);
end $$;
revoke all on function public.batch_staff_options(uuid, date) from public, anon;
grant execute on function public.batch_staff_options(uuid, date) to authenticated;

-- 5. batch_slot_check(batch, from, slots): for each weekly time box asked ({weekday 1-7, start, end}), the course's active rooms and its
--    active confirmed trainers with whether each is free on that weekday at that time in the 12 weeks from the date (the first clash as
--    the reason). Read only; Assign batch's slot planner shows which boxes can be used and why the others can't.
create or replace function public.batch_slot_check(p_batch uuid, p_from date, p_slots jsonb)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; v_from date; v_out jsonb := '[]'::jsonb; sl jsonb; v_wd int; v_s time; v_e time; r record; d date;
  v_why text; v_rooms jsonb; v_tr jsonb;
begin
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) > 42 then raise exception 'Give up to 42 time boxes.' using errcode = '22023'; end if;
 v_from := greatest(coalesce(p_from, '-infinity'::date), (now() at time zone public.institution_tz())::date);
 for sl in select * from jsonb_array_elements(p_slots) loop
  v_wd := (sl->>'weekday')::int; v_s := (sl->>'start')::time; v_e := (sl->>'end')::time;
  if v_wd not between 1 and 7 or v_e <= v_s then raise exception 'A time box needs a weekday 1-7 and an end after its start.' using errcode = '22023'; end if;
  v_rooms := '[]'::jsonb; v_tr := '[]'::jsonb;
  for r in select cr.id, cr.name from public.course_default_rooms cd join public.classrooms cr on cr.id = cd.room_id and cr.is_active
             where cd.course_id = b.course_id order by cd.is_main desc, cr.name loop
   v_why := null;
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd loop
    -- the batch's own class at that time is not a clash (an active batch's week is changed here too)
    v_why := public.room_busy_reason(r.id, d, v_s, v_e, (select x.id from public.class_sessions x where x.batch_id = b.id and x.session_date = d and x.status <> 'cancelled' and x.start_time < v_e and x.end_time > v_s limit 1));
    if v_why is not null then v_why := to_char(d, 'DD Mon') || ': ' || v_why; exit; end if;
   end loop;
   v_rooms := v_rooms || jsonb_build_object('id', r.id, 'name', r.name, 'free', v_why is null, 'why', v_why);
  end loop;
  for r in select t.staff_id as id, coalesce(nullif(concat_ws(' ', p.first_name, p.last_name), ''), 'Trainer') as name
             from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
             where t.course_id = b.course_id and t.status = 'confirmed' order by t.is_main desc, 2 loop
   v_why := null;
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd loop
    v_why := public.trainer_busy_reason(r.id, d, v_s, v_e, (select x.id from public.class_sessions x where x.batch_id = b.id and x.session_date = d and x.status <> 'cancelled' and x.start_time < v_e and x.end_time > v_s limit 1));
    if v_why is not null then v_why := to_char(d, 'DD Mon') || ': ' || v_why; exit; end if;
   end loop;
   v_tr := v_tr || jsonb_build_object('id', r.id, 'name', r.name, 'free', v_why is null, 'why', v_why);
  end loop;
  v_out := v_out || jsonb_build_object('weekday', v_wd, 'start', to_char(v_s, 'HH24:MI'), 'end', to_char(v_e, 'HH24:MI'), 'rooms', v_rooms, 'trainers', v_tr);
 end loop;
 return jsonb_build_object('from', v_from, 'weeks', 12, 'slots', v_out);
end $$;
revoke all on function public.batch_slot_check(uuid, date, jsonb) from public, anon;
grant execute on function public.batch_slot_check(uuid, date, jsonb) to authenticated;
