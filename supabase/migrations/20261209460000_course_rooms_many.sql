-- COURSE-ROOMS-MANY (owner 2026-12-09: "Show trainor and room screen here and also in wizard allow adding more than one room and trainor"):
-- a course has any number of rooms, one of them its main room (course_default_rooms: one row per course and room, is_main).
--   A. course_default_rooms: primary key (course_id, room_id), is_main (one per course); the existing row of each course becomes its main room.
--   B. course_default_room_set adds the room and makes it the main one (was: replaced the course's only room).
--   C. course_rooms_set(course, rooms[], main): the course's whole room list (Admin / RTO Manager; active rooms only; audited).
--   D. course_room_candidates_x: the course's own rooms come first in the room pickers (tier 0).
-- Nothing is written into classes or batches (no automatic allocation, 20261209430000).

-- ---------------------------------------------------------------- A. many rooms, one main
alter table public.course_default_rooms add column if not exists is_main boolean not null default false;
update public.course_default_rooms set is_main = true where not is_main;
alter table public.course_default_rooms drop constraint if exists course_default_rooms_pkey;
alter table public.course_default_rooms add constraint course_default_rooms_pkey primary key (course_id, room_id);
create unique index if not exists course_default_rooms_one_main on public.course_default_rooms(course_id) where is_main;
comment on table public.course_default_rooms is 'COURSE-ROOMS-MANY (owner 2026-12-09): the rooms a course is taught in, one of them the main room (is_main); set by an Admin / RTO Manager (course_rooms_set, course_default_room_set).';

-- ---------------------------------------------------------------- B. one room: add it as the main room
create or replace function public.course_default_room_set(p_course text, p_room uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_old uuid;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.classrooms where id = p_room and is_active) then raise exception 'Room not found or not active.' using errcode = 'P0002'; end if;
 select room_id into v_old from public.course_default_rooms where course_id = p_course and is_main;
 update public.course_default_rooms set is_main = false where course_id = p_course and is_main and room_id <> p_room;
 insert into public.course_default_rooms(course_id, room_id, is_main, set_by, set_at) values (p_course, p_room, true, auth.uid(), clock_timestamp())
  on conflict (course_id, room_id) do update set is_main = true, set_by = excluded.set_by, set_at = excluded.set_at;
 if v_old is distinct from p_room then
  perform public.lms_audit('course_default_room_set', 'course', p_course, null, jsonb_build_object('room', v_old), jsonb_build_object('room', p_room));
 end if;
 return jsonb_build_object('courseId', p_course, 'roomId', p_room);
end $$;
revoke all on function public.course_default_room_set(text, uuid) from public, anon;
grant execute on function public.course_default_room_set(text, uuid) to authenticated;

-- ---------------------------------------------------------------- C. the course's whole room list
create or replace function public.course_rooms_set(p_course text, p_rooms uuid[], p_main uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rooms uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_rooms, '{}')) x where x is not null), '{}');
 v_before uuid[]; v_main uuid; v_bad text;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 select string_agg(coalesce(r.name, x::text), ', ') into v_bad from unnest(v_rooms) x left join public.classrooms r on r.id = x where r.id is null or not r.is_active;
 if v_bad is not null then raise exception 'Room not found or not active: %.', v_bad using errcode = 'P0002'; end if;
 if p_main is not null and not p_main = any (v_rooms) then raise exception 'The main room must be one of the course''s rooms.' using errcode = '22023'; end if;
 select coalesce(array_agg(room_id order by room_id), '{}') into v_before from public.course_default_rooms where course_id = p_course;
 v_main := coalesce(p_main, (select room_id from public.course_default_rooms where course_id = p_course and is_main and room_id = any (v_rooms)),
   (select x from unnest(v_rooms) with ordinality u(x, k) order by k limit 1));
 delete from public.course_default_rooms where course_id = p_course and not room_id = any (v_rooms);
 update public.course_default_rooms set is_main = false where course_id = p_course and is_main and room_id is distinct from v_main;
 insert into public.course_default_rooms(course_id, room_id, is_main, set_by, set_at)
  select p_course, x, x = v_main, auth.uid(), clock_timestamp() from unnest(v_rooms) x
  on conflict (course_id, room_id) do update set is_main = excluded.is_main,
   set_by = case when course_default_rooms.is_main is distinct from excluded.is_main then excluded.set_by else course_default_rooms.set_by end,
   set_at = case when course_default_rooms.is_main is distinct from excluded.is_main then excluded.set_at else course_default_rooms.set_at end;
 perform public.lms_audit('course_rooms_set', 'course', p_course, null, jsonb_build_object('rooms', to_jsonb(v_before)),
   jsonb_build_object('rooms', to_jsonb(v_rooms), 'main', v_main));
 return jsonb_build_object('courseId', p_course, 'rooms', to_jsonb(v_rooms), 'mainRoomId', v_main);
end $$;
revoke all on function public.course_rooms_set(text, uuid[], uuid) from public, anon;
grant execute on function public.course_rooms_set(text, uuid[], uuid) to authenticated;

-- ---------------------------------------------------------------- D. the course's own rooms first in the room pickers
create or replace function public.course_room_candidates_x(p_course text, p_session_type text, p_date date, p_start time without time zone, p_end time without time zone, p_seats integer default null::integer)
 returns jsonb language sql stable security definer set search_path to 'public' as $function$
 with u as (select case when p_session_type = 'practical' then 'practical' else 'theory' end use_for),
 t as (
  select l.id location_id, l.name location_name,
   case when k.status = 'confirmed' and k.is_main then 1 when k.status = 'confirmed' then 2 when k.status = 'suggested' then 3 else 4 end tier
  from public.locations l cross join u
  left join public.course_location_links k on k.location_id = l.id and k.course_id = p_course and k.use_for = u.use_for
  where l.is_active and coalesce(k.status, '') <> 'removed'
    and (k.status is not null or l.kind = u.use_for
         or exists (select 1 from public.course_default_rooms d join public.classrooms dr on dr.id = d.room_id where d.course_id = p_course and dr.location_id = l.id)) -- COURSE-ROOMS-MANY
 )
 select coalesce(jsonb_agg(jsonb_build_object('roomId', r.id, 'name', r.name, 'locationId', t.location_id, 'locationName', t.location_name, 'tier', x.tier)
   order by x.tier, r.capacity nulls last, r.sort nulls last, r.name), '[]'::jsonb)
 from t join public.classrooms r on r.location_id = t.location_id
 cross join lateral (select case when exists (select 1 from public.course_default_rooms d where d.course_id = p_course and d.room_id = r.id) then 0 else t.tier end tier) x -- COURSE-ROOMS-MANY: the course's rooms first
 where r.is_active
   and (p_seats is null or r.capacity is null or r.capacity >= p_seats)
   and public.room_open_for(r.id, extract(dow from p_date)::int, p_start, p_end)
   and not exists (select 1 from public.booking_time_off o where o.room_id = r.id and p_date between o.start_date and o.end_date)
   and not exists (select 1 from public.class_sessions x2 left join public.course_intakes ci on ci.id = x2.intake_id
     where x2.session_date = p_date and x2.status <> 'cancelled' and not x2.soft
       and x2.start_time < p_end and p_start < x2.end_time and coalesce(x2.room_id, ci.classroom_id) = r.id);
$function$;
