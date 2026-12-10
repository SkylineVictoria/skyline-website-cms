-- ROOM-SEATS-COURSES (owner 2026-12-10: "Seats are mandatory for every room ... Rooms are linked to courses, the same way trainers are"):
--  A. course_default_rooms (the room <-> course table) gains the course_trainers shape: status (suggested / confirmed), source, updated_at,
--     updated_by. Existing links are confirmed / manual. A confirmed room link also confirms the room's location for the course
--     (course_location_links, use_for = the location's kind), so room links and location links agree.
--  B. An inactive room keeps its courses (it needs one to be made active again): making a room inactive no longer deletes its links, it only
--     stops being a course's main room (another active room of the course becomes main). course_rooms_set accepts inactive rooms; the main
--     room must be active.
--  C. Seats: a room is added only with its seats (1 or more) and its seats are never cleared; an active room needs them (as before).
--     aXcelerate imports keep their exemption (the room shows "Add seats"). The column stays nullable because 6 hosted rooms (all
--     inactive) have no seats yet: they stay inactive until an Admin enters them.
--  D. An active room has at least one confirmed course (checked at commit, so a room saved with its courses in one call passes); taking an
--     active room's last course away is refused. room_save saves a room with its seats, location, courses (and where it is the main room).
--  E. Room allocation mirrors COURSE-TRAINERS-ONLY: a class, batch, unit batch or weekly time gets only a room linked to its course, except
--     an aXcelerate import (the room is linked to the course), past classes, the batch's own room (checked when it was set), and an Admin's
--     override from the batch / resource calendar dialog (batch_resources_set p_override with its reason; logged in batch_overrides and
--     lms_audit). Pickers and auto-placement (course_room_candidates_x, batch_resources_options, placement_resource_options,
--     class_reschedule_slots) offer only linked rooms; the dialogs list the others only under Override.
-- No pg_cron job. Free / Shared / Booked views and "rooms only when a batch gets students" are unchanged.
-- rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and course links of rooms through existing tables and calls; no configurable value.
begin;

create function pg_temp.rc_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'ROOM-SEATS-COURSES anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

-- ---------------------------------------------------------------- A. The link table, shaped like course_trainers
alter table public.course_default_rooms
 add column if not exists status text not null default 'confirmed',
 add column if not exists source text not null default 'manual',
 add column if not exists updated_at timestamptz not null default now(),
 add column if not exists updated_by uuid default auth.uid();
-- rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): the same status / source values as course_trainers and course_location_links; no configurable value.
alter table public.course_default_rooms add constraint course_default_rooms_status_check check (status in ('suggested', 'confirmed'));
alter table public.course_default_rooms add constraint course_default_rooms_source_check check (source in ('axcelerate', 'skyline', 'manual', 'onboarding'));
comment on column public.course_default_rooms.status is 'ROOM-SEATS-COURSES: confirmed = the course may use the room (pickers, auto-placement, the allocation guard).';

create or replace function public.course_default_rooms_touch() returns trigger language plpgsql set search_path = public as $$
begin
 new.updated_at := now();
 new.updated_by := coalesce(auth.uid(), new.updated_by);
 return new;
end $$;
drop trigger if exists a_course_default_rooms_touch on public.course_default_rooms;
create trigger a_course_default_rooms_touch before update on public.course_default_rooms for each row execute function public.course_default_rooms_touch();

-- A confirmed room link confirms the room's location for the course.
create or replace function public.course_default_rooms_location() returns trigger language plpgsql security definer set search_path = public as $$
begin
 if new.status <> 'confirmed' then return null; end if;
 insert into public.course_location_links(course_id, location_id, use_for, status, source, updated_by)
 -- rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): a practical location is used for practical classes, else theory; no configurable value.
 select new.course_id, r.location_id, case when l.kind = 'practical' then 'practical' else 'theory' end, 'confirmed', 'manual', auth.uid()
 from public.classrooms r join public.locations l on l.id = r.location_id where r.id = new.room_id
 on conflict (course_id, location_id, use_for) do update set status = 'confirmed', updated_at = now(), updated_by = excluded.updated_by
  where course_location_links.status <> 'confirmed';
 return null;
end $$;
drop trigger if exists zz_course_default_rooms_location on public.course_default_rooms;
create trigger zz_course_default_rooms_location after insert or update of status, room_id on public.course_default_rooms
 for each row execute function public.course_default_rooms_location();

insert into public.course_location_links(course_id, location_id, use_for, status, source)
select distinct d.course_id, r.location_id, case when l.kind = 'practical' then 'practical' else 'theory' end, 'confirmed', 'manual'
from public.course_default_rooms d join public.classrooms r on r.id = d.room_id join public.locations l on l.id = r.location_id
on conflict (course_id, location_id, use_for) do update set status = 'confirmed', updated_at = now() where course_location_links.status <> 'confirmed';

-- ---------------------------------------------------------------- B. Inactive rooms keep their courses
drop trigger if exists zzy_active_resource on public.course_default_rooms;

create or replace function public.course_rooms_set(p_course text, p_rooms uuid[], p_main uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_rooms uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_rooms, '{}')) x where x is not null), '{}');
 v_before uuid[]; v_main uuid; v_bad text;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 select string_agg(x::text, ', ') into v_bad from unnest(v_rooms) x where not exists (select 1 from public.classrooms r where r.id = x);
 if v_bad is not null then raise exception 'Room not found: %.', v_bad using errcode = 'P0002'; end if;
 if p_main is not null and not p_main = any (v_rooms) then raise exception 'The main room must be one of the course''s rooms.' using errcode = '22023'; end if;
 if p_main is not null and not exists (select 1 from public.classrooms where id = p_main and is_active) then
  raise exception 'The main room must be active.' using errcode = '22023';
 end if;
 select coalesce(array_agg(room_id order by room_id), '{}') into v_before from public.course_default_rooms where course_id = p_course;
 v_main := coalesce(p_main,
   (select d.room_id from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active where d.course_id = p_course and d.is_main and d.room_id = any (v_rooms)),
   (select x from unnest(v_rooms) with ordinality u(x, k) join public.classrooms r on r.id = x and r.is_active order by k limit 1));
 delete from public.course_default_rooms where course_id = p_course and not room_id = any (v_rooms);
 update public.course_default_rooms set is_main = false where course_id = p_course and is_main and room_id is distinct from v_main;
 insert into public.course_default_rooms(course_id, room_id, is_main, set_by, set_at, status, source, updated_by)
  select p_course, x, x = v_main, auth.uid(), clock_timestamp(), 'confirmed', 'manual', auth.uid() from unnest(v_rooms) x
  on conflict (course_id, room_id) do update set is_main = excluded.is_main, status = 'confirmed',
   set_by = case when course_default_rooms.is_main is distinct from excluded.is_main then excluded.set_by else course_default_rooms.set_by end,
   set_at = case when course_default_rooms.is_main is distinct from excluded.is_main then excluded.set_at else course_default_rooms.set_at end;
 perform public.lms_audit('course_rooms_set', 'course', p_course, null, jsonb_build_object('rooms', to_jsonb(v_before)),
   jsonb_build_object('rooms', to_jsonb(v_rooms), 'main', v_main));
 return jsonb_build_object('courseId', p_course, 'rooms', to_jsonb(v_rooms), 'mainRoomId', v_main);
end $$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.resource_pull_room(uuid)'::regprocedure);
 d := pg_temp.rc_patch(d, 'delete from public.course_default_rooms where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object(''course_default_rooms'', n);',
  '-- ROOM-SEATS-COURSES: the room keeps its courses (to be made active again); it stops being their main room, another active room of the course is main
  update public.course_default_rooms set is_main = false where room_id = p_room and is_main; get diagnostics n = row_count; v_out := v_out || jsonb_build_object(''course_default_rooms_main'', n);
  update public.course_default_rooms d2 set is_main = true
   where (d2.course_id, d2.room_id) in (select distinct on (o.course_id) o.course_id, o.room_id from public.course_default_rooms o join public.classrooms r on r.id = o.room_id and r.is_active
     where o.room_id <> p_room and o.status = ''confirmed'' and o.course_id in (select x.course_id from public.course_default_rooms x where x.room_id = p_room)
       and not exists (select 1 from public.course_default_rooms m where m.course_id = o.course_id and m.is_main)
     order by o.course_id, r.sort nulls last, r.name);');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- C. Seats are required
create or replace function public.classrooms_seats_before_active() returns trigger language plpgsql set search_path = public as $$
declare v_importing boolean := coalesce(current_setting('axcelerate.importing', true), '') = 'on';
begin
 if new.capacity is not null and new.capacity < 1 and (tg_op = 'INSERT' or new.capacity is distinct from old.capacity or (new.is_active and not old.is_active)) then
  raise exception 'Seats must be 1 or more.' using errcode = '23514';
 end if;
 if new.is_active and new.capacity is null and (tg_op = 'INSERT' or not old.is_active or old.capacity is not null) and not v_importing then
  raise exception 'Enter the number of seats for % before making it active.', coalesce(nullif(btrim(new.name), ''), 'this room') using errcode = '23514';
 end if;
 -- ROOM-SEATS-COURSES: a room is added with its seats and they are never cleared (rooms without seats from before stay as they are until edited).
 if new.capacity is null and (tg_op = 'INSERT' or old.capacity is not null) and not v_importing then
  raise exception 'Enter the number of seats for % (a whole number, 1 or more).', coalesce(nullif(btrim(new.name), ''), 'this room') using errcode = '23514';
 end if;
 return new;
end $$;

-- ---------------------------------------------------------------- D. An active room has a course
create or replace function public.classrooms_needs_course() returns trigger language plpgsql security definer set search_path = public as $$
declare r public.classrooms;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 if tg_op = 'UPDATE' and old.is_active then return null; end if;
 select * into r from public.classrooms where id = new.id;
 -- an aXcelerate import's placeholder room (no seats; only an import makes one active) is linked by the classes imported into it
 if r.id is null or not r.is_active or r.capacity is null then return null; end if;
 if not exists (select 1 from public.course_default_rooms d where d.room_id = r.id and d.status = 'confirmed') then
  raise exception 'Pick the courses that use % before making it active. A room is used only by the courses it is linked to.', coalesce(nullif(btrim(r.name), ''), 'this room')
   using errcode = '23514';
 end if;
 return null;
end $$;
drop trigger if exists zz_classrooms_needs_course on public.classrooms;
create constraint trigger zz_classrooms_needs_course after insert or update of is_active on public.classrooms
 deferrable initially deferred for each row execute function public.classrooms_needs_course();

create or replace function public.course_default_rooms_room_keeps_course() returns trigger language plpgsql security definer set search_path = public as $$
declare r public.classrooms;
begin
 if tg_op = 'UPDATE' and old.status <> 'confirmed' then return null; end if;
 select * into r from public.classrooms where id = old.room_id;
 if r.id is null or not r.is_active or r.capacity is null or not exists (select 1 from public.cms_courses where id = old.course_id) then return null; end if;
 if not exists (select 1 from public.course_default_rooms d where d.room_id = r.id and d.status = 'confirmed') then
  raise exception '% is active and needs at least one course: add another course to it first, or make it inactive.', coalesce(nullif(btrim(r.name), ''), 'This room')
   using errcode = '23514';
 end if;
 return null;
end $$;
drop trigger if exists c_course_default_rooms_room_keeps_course on public.course_default_rooms;
create constraint trigger c_course_default_rooms_room_keeps_course after delete or update of status, room_id on public.course_default_rooms
 deferrable initially deferred for each row execute function public.course_default_rooms_room_keeps_course();

-- A room with its seats, location, courses and status in one save (Resources › Rooms). p_main: the courses this room is the main room of.
create or replace function public.room_save(p_id uuid, p_name text, p_capacity integer, p_location uuid, p_active boolean, p_courses text[], p_main text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; v_courses text[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_courses, '{}')) x where nullif(btrim(x), '') is not null), '{}');
 v_main text[] := coalesce(p_main, '{}'); v_before text[]; v_bad text; c text;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception 'Give the room a name.' using errcode = '22023'; end if;
 -- rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): the seats limits of classrooms_capacity_check; no configurable value.
 if p_capacity is null or p_capacity < 1 or p_capacity > 10000 then raise exception 'Seats must be a whole number from 1 to 10000.' using errcode = '23514'; end if;
 if p_location is null then raise exception 'Choose the room''s location.' using errcode = '23514'; end if;
 select string_agg(x, ', ') into v_bad from unnest(v_courses) x where not exists (select 1 from public.cms_courses where id = x);
 if v_bad is not null then raise exception 'Course not found: %.', v_bad using errcode = 'P0002'; end if;
 if coalesce(p_active, false) and cardinality(v_courses) = 0 then
  raise exception 'Pick the courses that use % before making it active. A room is used only by the courses it is linked to.', btrim(p_name) using errcode = '23514';
 end if;
 if v_id is null then
  insert into public.classrooms(name, campus, capacity, is_active, location_id, sort)
  values (btrim(p_name), (select name from public.locations where id = p_location), p_capacity, false, p_location,
   coalesce((select max(sort) + 1 from public.classrooms where location_id = p_location), 1)) returning id into v_id;
 else
  update public.classrooms set name = btrim(p_name), capacity = p_capacity, location_id = p_location,
   campus = case when location_id is distinct from p_location then (select name from public.locations where id = p_location) else campus end
  where id = v_id;
  if not found then raise exception 'Room not found.' using errcode = 'P0002'; end if;
 end if;
 select coalesce(array_agg(course_id order by course_id), '{}') into v_before from public.course_default_rooms where room_id = v_id;
 -- added first, then removed (a course keeps a room: course_default_rooms_last_guard)
 insert into public.course_default_rooms(course_id, room_id, status, source, set_by, updated_by)
  select x, v_id, 'confirmed', case when p_id is null then 'onboarding' else 'manual' end, auth.uid(), auth.uid() from unnest(v_courses) x
  on conflict (course_id, room_id) do update set status = 'confirmed';
 delete from public.course_default_rooms where room_id = v_id and not course_id = any (v_courses);
 -- the main room of a course is active: an inactive room is never main
 foreach c in array v_courses loop
  if c = any (v_main) and coalesce(p_active, false) then
   update public.course_default_rooms set is_main = false where course_id = c and is_main and room_id <> v_id;
   update public.course_default_rooms set is_main = true where course_id = c and room_id = v_id and not is_main;
  elsif exists (select 1 from public.course_default_rooms where course_id = c and room_id = v_id and is_main) then
   update public.course_default_rooms set is_main = false where course_id = c and room_id = v_id;
   update public.course_default_rooms d set is_main = true
    where d.course_id = c and d.room_id = (select o.room_id from public.course_default_rooms o join public.classrooms r on r.id = o.room_id and r.is_active
      where o.course_id = c and o.room_id <> v_id and o.status = 'confirmed' order by r.sort nulls last, r.name limit 1);
  end if;
 end loop;
 update public.classrooms set is_active = coalesce(p_active, false) where id = v_id and is_active is distinct from coalesce(p_active, false);
 perform public.lms_audit('room_save', 'room', v_id::text, null, jsonb_build_object('courses', to_jsonb(v_before)),
   jsonb_build_object('courses', to_jsonb(v_courses), 'main', to_jsonb(v_main), 'seats', p_capacity, 'active', coalesce(p_active, false)));
 return v_id;
end $$;
revoke all on function public.room_save(uuid, text, integer, uuid, boolean, text[], text[]) from public, anon;
grant execute on function public.room_save(uuid, text, integer, uuid, boolean, text[], text[]) to authenticated;

-- ---------------------------------------------------------------- E. Rooms only for their courses
create or replace function public.course_room_ok(p_course text, p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select p_room is null or p_course is null
  or exists (select 1 from public.course_default_rooms d where d.course_id = p_course and d.room_id = p_room and d.status = 'confirmed');
$$;
revoke all on function public.course_room_ok(text, uuid) from public, anon;
grant execute on function public.course_room_ok(text, uuid) to authenticated;

create or replace function public.course_room_guard_x(p_course text, p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_room text; v_code text; v_key text := p_course || '/' || p_room::text;
begin
 if public.course_room_ok(p_course, p_room) then return; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) or not exists (select 1 from public.classrooms where id = p_room) then return; end if;
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then
  -- The imported class ran in this room: link it to the course.
  insert into public.course_default_rooms(course_id, room_id, status, source) values (p_course, p_room, 'confirmed', 'axcelerate')
  on conflict (course_id, room_id) do update set status = 'confirmed';
  return;
 end if;
 if coalesce(current_setting('lms.room_override', true), '') = 'on' then
  -- An Admin's override (batch_resources_set with its reason): logged once per course and room in this save.
  if position(v_key in coalesce(current_setting('lms.room_override_logged', true), '')) = 0 then
   perform public.lms_audit('course_room_override', 'course', p_course, null, null, jsonb_build_object('room', p_room));
   perform set_config('lms.room_override_logged', coalesce(current_setting('lms.room_override_logged', true), '') || ' ' || v_key, true);
  end if;
  return;
 end if;
 select name into v_room from public.classrooms where id = p_room;
 select coalesce(nullif(btrim(code), ''), nullif(btrim(name), ''), id) into v_code from public.cms_courses where id = p_course;
 raise exception '% is not a room of %. Add the course to the room (Resources › Rooms › Courses) or the room to the course (Courses › Rooms) first, or tick Override with a reason.',
   coalesce(nullif(btrim(v_room), ''), 'This room'), coalesce(v_code, 'this course') using errcode = '23514';
end $$;
revoke all on function public.course_room_guard_x(text, uuid) from public, anon, authenticated;

create or replace function public.class_sessions_course_room_only() returns trigger language plpgsql security definer set search_path = public as $$
declare v_course text;
begin
 if new.room_id is null then return new; end if;
 if tg_op = 'UPDATE' and new.room_id is not distinct from old.room_id and new.batch_id is not distinct from old.batch_id then return new; end if;
 if new.session_date < (now() at time zone 'Australia/Melbourne')::date then return new; end if;
 -- the batch's own room was checked when it was set on the batch
 if new.batch_id is not null and new.room_id = (select b.room_id from public.intake_batches b where b.id = new.batch_id) then return new; end if;
 v_course := coalesce(
   (select coalesce(b.course_id, bi.course_id) from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id where b.id = new.batch_id),
   (select ci.course_id from public.course_intakes ci where ci.id = new.intake_id));
 perform public.course_room_guard_x(v_course, new.room_id);
 return new;
end $$;
drop trigger if exists zzz_course_room_only on public.class_sessions;
create trigger zzz_course_room_only before insert or update of room_id, batch_id on public.class_sessions for each row execute function public.class_sessions_course_room_only();

create or replace function public.intake_batches_course_room_only() returns trigger language plpgsql security definer set search_path = public as $$
begin
 if new.room_id is null or (tg_op = 'UPDATE' and new.room_id is not distinct from old.room_id) then return new; end if;
 if new.end_date is not null and new.end_date < (now() at time zone 'Australia/Melbourne')::date then return new; end if;
 perform public.course_room_guard_x(coalesce(new.course_id, (select ci.course_id from public.course_intakes ci where ci.id = new.intake_id)), new.room_id);
 return new;
end $$;
drop trigger if exists zzz_course_room_only on public.intake_batches;
create trigger zzz_course_room_only before insert or update of room_id on public.intake_batches for each row execute function public.intake_batches_course_room_only();

-- unit batches (classroom_id), weekly times of a batch / intake (room_id)
create or replace function public.batch_rows_course_room_only() returns trigger language plpgsql security definer set search_path = public as $$
declare n jsonb := to_jsonb(new); col text := tg_argv[0]; v_room uuid; v_batch uuid; v_intake uuid;
begin
 v_room := (n->>col)::uuid;
 if v_room is null or (tg_op = 'UPDATE' and v_room is not distinct from (to_jsonb(old)->>col)::uuid) then return new; end if;
 if n ? 'end_date' and (n->>'end_date')::date < (now() at time zone 'Australia/Melbourne')::date then return new; end if;
 v_batch := (n->>'batch_id')::uuid;
 v_intake := (n->>'intake_id')::uuid;
 if v_batch is not null and v_room = (select b.room_id from public.intake_batches b where b.id = v_batch) then return new; end if;
 perform public.course_room_guard_x(coalesce(
   (select coalesce(b.course_id, bi.course_id) from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id where b.id = v_batch),
   (select ci.course_id from public.course_intakes ci where ci.id = v_intake)), v_room);
 return new;
end $$;
drop trigger if exists zzz_course_room_only on public.intake_batch_units;
create trigger zzz_course_room_only before insert or update of classroom_id on public.intake_batch_units for each row execute function public.batch_rows_course_room_only('classroom_id');
drop trigger if exists zzz_course_room_only on public.batch_week_times;
create trigger zzz_course_room_only before insert or update of room_id on public.batch_week_times for each row execute function public.batch_rows_course_room_only('room_id');
drop trigger if exists zzz_course_room_only on public.intake_class_times;
create trigger zzz_course_room_only before insert or update of room_id on public.intake_class_times for each row execute function public.batch_rows_course_room_only('room_id');

-- Pickers and auto-placement: only the course's rooms (the dialogs show the others under Override).
do $patch$
declare d text; nl text := chr(10);
begin
 d := pg_get_functiondef('public.course_room_candidates_x(text,text,date,time,time,integer)'::regprocedure);
 d := pg_temp.rc_patch(d, ' where r.is_active' || nl || '   and (p_seats is null',
   ' where r.is_active' || nl || '   and (p_course is null or exists (select 1 from public.course_default_rooms d3 where d3.course_id = p_course and d3.room_id = r.id and d3.status = ''confirmed'')) -- ROOM-SEATS-COURSES' || nl || '   and (p_seats is null');
 execute d;

 d := pg_get_functiondef('public.batch_resources_options(uuid,text,date,uuid)'::regprocedure);
 d := pg_temp.rc_patch(d, '''seats'', c.capacity, ''linked'', c.id in (',
   '''seats'', c.capacity, ''courseRoom'', exists (select 1 from public.course_default_rooms d3 where d3.course_id = v_course and d3.room_id = c.id and d3.status = ''confirmed''), ''linked'', c.id in (');
 d := pg_temp.rc_patch(d, '''noCourseTrainer'', not exists (select 1 from public.course_trainers ct where ct.course_id = v_course',
   '''noCourseRoom'', not exists (select 1 from public.course_default_rooms d3 join public.classrooms r3 on r3.id = d3.room_id and r3.is_active where d3.course_id = v_course and d3.status = ''confirmed''),' || nl
   || '  ''noCourseTrainer'', not exists (select 1 from public.course_trainers ct where ct.course_id = v_course');
 execute d;

 d := pg_get_functiondef('public.placement_resource_options(text,jsonb,integer)'::regprocedure);
 d := pg_temp.rc_patch(d, '''seats'', c.capacity, ''linked'', c.id = any (v_linked)',
   '''seats'', c.capacity, ''courseRoom'', exists (select 1 from public.course_default_rooms d3 where d3.course_id = p_course and d3.room_id = c.id and d3.status = ''confirmed''), ''linked'', c.id = any (v_linked)');
 d := pg_temp.rc_patch(d, '''proposedRoom'', (select (r->>''id'')::uuid from jsonb_array_elements(v_rooms) r where (r->>''busy'')::int = 0 and v_n > 0',
   '''proposedRoom'', (select (r->>''id'')::uuid from jsonb_array_elements(v_rooms) r where (r->>''busy'')::int = 0 and v_n > 0 and (r->>''courseRoom'')::boolean');
 d := pg_temp.rc_patch(d, '''noCourseTrainer'', not exists (select 1 from public.course_trainers ct where ct.course_id = p_course',
   '''noCourseRoom'', not exists (select 1 from public.course_default_rooms d3 join public.classrooms r3 on r3.id = d3.room_id and r3.is_active where d3.course_id = p_course and d3.status = ''confirmed''),' || nl
   || '   ''noCourseTrainer'', not exists (select 1 from public.course_trainers ct where ct.course_id = p_course');
 execute d;

 d := pg_get_functiondef('public.class_reschedule_slots(uuid)'::regprocedure);
 d := pg_temp.rc_patch(d, 'v_rooms jsonb; v_trs jsonb; v_out jsonb := ''[]''::jsonb;', 'v_rooms jsonb; v_trs jsonb; v_out jsonb := ''[]''::jsonb; v_course text;');
 d := pg_temp.rc_patch(d, '  v_len := s.end_time - s.start_time;',
   '  v_course := coalesce((select coalesce(b.course_id, bi.course_id) from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id where b.id = s.batch_id),' || nl
   || '    (select ci.course_id from public.course_intakes ci where ci.id = s.intake_id)); -- ROOM-SEATS-COURSES' || nl || '  v_len := s.end_time - s.start_time;');
 d := pg_temp.rc_patch(d, 'where r.is_active and public.room_open_for(r.id, v_dow, t, e)', 'where r.is_active and public.course_room_ok(v_course, r.id) and public.room_open_for(r.id, v_dow, t, e)');
 execute d;

 -- the Admin's override (with its reason) also covers a room that is not the course's; it is logged with the override
 d := pg_get_functiondef('public.batch_resources_set(uuid,uuid,uuid,text,date,uuid,boolean,text,boolean,boolean)'::regprocedure);
 d := pg_temp.rc_patch(d, 'if v_ov and v_r is null then raise exception ''Give the reason for the override.'' using errcode = ''22023''; end if;',
   'if v_ov and v_r is null then raise exception ''Give the reason for the override.'' using errcode = ''22023''; end if;' || nl
   || ' perform set_config(''lms.room_override'', case when v_ov then ''on'' else '''' end, true); -- ROOM-SEATS-COURSES');
 d := pg_temp.rc_patch(d, ' if cardinality(v_clash) > 0 then' || nl || '  insert into public.batch_overrides',
   ' if v_ov and p_room is not null and not public.course_room_ok((select coalesce(b2.course_id, bi2.course_id) from public.intake_batches b2 left join public.course_intakes bi2 on bi2.id = b2.intake_id where b2.id = p_batch), p_room) then -- ROOM-SEATS-COURSES' || nl
   || '  v_clash := v_clash || (coalesce((select name from public.classrooms where id = p_room), ''The room'') || '' is not a room of this course'');' || nl
   || ' end if;' || nl || ' if cardinality(v_clash) > 0 then' || nl || '  insert into public.batch_overrides');
 d := pg_temp.rc_patch(d, ' return jsonb_build_object(''classes'', v_n, ''sessionIds'', to_jsonb(v_ids),',
   ' perform set_config(''lms.room_override'', '''', true); -- ROOM-SEATS-COURSES: the override covers this save only' || nl || ' return jsonb_build_object(''classes'', v_n, ''sessionIds'', to_jsonb(v_ids),');
 execute d;
end $patch$;

commit;
