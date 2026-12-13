-- STAFF-FIRST-GRID (owner, 2026-12-13: "We had view which was showing morning evening.... Vs monday,tues.... And available room and trainers
-- so before asking ask to add trainer and room first for theory and practical than show view"): Add to batch, when the placement makes a new
-- Regular or PreReq batch, first asks for the course's trainer and rooms (theory, and practical when a unit has practical hours), then shows
-- the week grid (Mon-Sun x Morning / Afternoon / Evening) with the course's trainers and rooms free or busy (and why) in every box.
-- course_slot_check(p_course, p_from, p_slots) is batch_slot_check for a batch that does not exist yet: the course's confirmed active trainers
-- and its active rooms (theory rooms: a location of kind theory or none; practical rooms: kind practical), each free or busy over the 12
-- weeks from p_from (today at the earliest), with room_busy_reason / trainer_busy_reason (no own class to leave out). "staff" counts what
-- the course has, so the screen shows what is missing before the grid. Read only; Admin / RTO Manager only (batch_admin()).
-- Nothing reportable changes (AVETMISS register: no impact).
-- rule-policy: technical staff-first-grid 2026-12-13 owner (STAFF-FIRST-GRID): a new batch's trainer and rooms come first, then the week grid; no configurable value.

create or replace function public.course_slot_check(p_course text, p_from date, p_slots jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'hr'
as $function$
declare v_from date; v_out jsonb := '[]'::jsonb; sl jsonb; v_wd int; v_s time; v_e time; r record; d date;
  v_why text; v_rooms jsonb; v_tr jsonb;
begin
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses c where c.id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 if jsonb_typeof(coalesce(p_slots, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_slots, '[]'::jsonb)) > 42 then raise exception 'Give up to 42 time boxes.' using errcode = '22023'; end if;
 v_from := greatest(coalesce(p_from, '-infinity'::date), (now() at time zone public.institution_tz())::date);
 for sl in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
  v_wd := (sl->>'weekday')::int; v_s := (sl->>'start')::time; v_e := (sl->>'end')::time;
  if v_wd not between 1 and 7 or v_e <= v_s then raise exception 'A time box needs a weekday 1-7 and an end after its start.' using errcode = '22023'; end if;
  v_rooms := '[]'::jsonb; v_tr := '[]'::jsonb;
  for r in select cr.id, cr.name, case when l.kind = 'practical' then 'practical' else 'theory' end as kind
             from public.course_default_rooms cd join public.classrooms cr on cr.id = cd.room_id and cr.is_active
             left join public.locations l on l.id = cr.location_id
             where cd.course_id = p_course order by cd.is_main desc, cr.name loop
   v_why := null;
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd loop
    v_why := public.room_busy_reason(r.id, d, v_s, v_e, null);
    if v_why is not null then v_why := to_char(d, 'DD Mon') || ': ' || v_why; exit; end if;
   end loop;
   v_rooms := v_rooms || jsonb_build_object('id', r.id, 'name', r.name, 'kind', r.kind, 'free', v_why is null, 'why', v_why);
  end loop;
  for r in select t.staff_id as id, coalesce(nullif(concat_ws(' ', p.first_name, p.last_name), ''), 'Trainer') as name
             from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
             where t.course_id = p_course and t.status = 'confirmed' order by t.is_main desc, 2 loop
   v_why := null;
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd loop
    v_why := public.trainer_busy_reason(r.id, d, v_s, v_e, null);
    if v_why is not null then v_why := to_char(d, 'DD Mon') || ': ' || v_why; exit; end if;
   end loop;
   v_tr := v_tr || jsonb_build_object('id', r.id, 'name', r.name, 'free', v_why is null, 'why', v_why);
  end loop;
  v_out := v_out || jsonb_build_object('weekday', v_wd, 'start', to_char(v_s, 'HH24:MI'), 'end', to_char(v_e, 'HH24:MI'), 'rooms', v_rooms, 'trainers', v_tr);
 end loop;
 return jsonb_build_object('from', v_from, 'weeks', 12, 'slots', v_out, 'staff', jsonb_build_object(
   'trainers', (select count(*) from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
                 where t.course_id = p_course and t.status = 'confirmed'),
   'theoryRooms', (select count(*) from public.course_default_rooms cd join public.classrooms cr on cr.id = cd.room_id and cr.is_active
                    left join public.locations l on l.id = cr.location_id where cd.course_id = p_course and coalesce(l.kind, 'theory') <> 'practical'),
   'practicalRooms', (select count(*) from public.course_default_rooms cd join public.classrooms cr on cr.id = cd.room_id and cr.is_active
                    join public.locations l on l.id = cr.location_id where cd.course_id = p_course and l.kind = 'practical'),
   'practicalHours', exists (select 1 from public.cms_course_units u where u.course_id = p_course and coalesce(u.practical_hours, 0) > 0 and u.archived_at is null)));
end $function$;

revoke all on function public.course_slot_check(text, date, jsonb) from public, anon;
grant execute on function public.course_slot_check(text, date, jsonb) to authenticated, service_role;
