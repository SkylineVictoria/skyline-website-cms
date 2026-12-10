-- COURSE-DEFAULT-ROOM (owner 2026-12-09: "allow me to see change trainer and room; in the drop-down show the trainer and room who are
-- assigned, and allow the admin to change"): the course's default room is the exact room the Admin picked (the course's location links
-- keep only the location, and a location has several rooms). One row per course; staff read it, only an Admin / RTO Manager sets it
-- (course_default_room_set, logged). The room's location is linked to the course by the screen as before (course_locations_set).
-- rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-DEFAULT-ROOM): the course's default room; no configurable value.

create table if not exists public.course_default_rooms (
  course_id text primary key references public.cms_courses(id) on delete cascade,
  room_id uuid not null references public.classrooms(id) on delete cascade,
  set_by uuid default auth.uid(),
  set_at timestamptz not null default clock_timestamp());
comment on table public.course_default_rooms is 'COURSE-DEFAULT-ROOM: the room an Admin picked as the course''s default room (Cohorts and course setup: Change trainer and room).';
alter table public.course_default_rooms enable row level security;
revoke all on public.course_default_rooms from public, anon, authenticated;
drop policy if exists course_default_rooms_staff_read on public.course_default_rooms;
create policy course_default_rooms_staff_read on public.course_default_rooms for select to authenticated using (coalesce(public.cms_is_staff(), false));
grant select on public.course_default_rooms to authenticated;

create or replace function public.course_default_room_set(p_course text, p_room uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_old uuid;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.classrooms where id = p_room and is_active) then raise exception 'Room not found or not active.' using errcode = 'P0002'; end if;
 select room_id into v_old from public.course_default_rooms where course_id = p_course;
 insert into public.course_default_rooms(course_id, room_id, set_by, set_at) values (p_course, p_room, auth.uid(), clock_timestamp())
  on conflict (course_id) do update set room_id = excluded.room_id, set_by = excluded.set_by, set_at = excluded.set_at;
 if v_old is distinct from p_room then
  perform public.lms_audit('course_default_room_set', 'course', p_course, null, jsonb_build_object('room', v_old), jsonb_build_object('room', p_room));
 end if;
 return jsonb_build_object('courseId', p_course, 'roomId', p_room);
end $$;
revoke all on function public.course_default_room_set(text, uuid) from public, anon;
grant execute on function public.course_default_room_set(text, uuid) to authenticated;

-- Switch view write log (AVETMISS gate: every new table)
select public.admin_view_attach('public.course_default_rooms');
