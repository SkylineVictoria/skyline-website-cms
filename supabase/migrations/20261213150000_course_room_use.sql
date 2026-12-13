-- ROOM-USE-BOTH (owner, 2026-12-13: "Practical should show all open rooms with practical and theory one room can be used for both plz make ui
-- proper"): each room a course uses says what the course uses it for: theory, practical or both (course_default_rooms.use_for). The course's
-- Rooms drawer lists every open room under Theory and under Practical; a room ticked under both is "both".
--   * use_for: 'theory' | 'practical' | 'both' (default theory); a row added by any other path takes its location's kind (practical location =
--     practical, else theory), as before; existing rows are filled the same way;
--   * course_room_use_set(p_course, p_room, p_theory, p_practical): one room's use for the course (both false = the room is taken off; the
--     existing guards stay: a course with students keeps an active room); an inactive room cannot be added; logged (lms_audit);
--   * the room's location is linked to the course for each use (course_location_links theory / practical), as course_rooms_set did by kind;
--   * course_slot_check counts theory rooms (theory or both) and practical rooms (practical or both) by use, and a room's kind in a box is its
--     use ('practical' only when practical-only).
-- Nothing reportable changes (rooms are not in the NAT files; AVETMISS register: no impact).
-- rule-policy: technical room-use-both 2026-12-13 owner (ROOM-USE-BOTH): a course room is used for theory, practical or both; no configurable value.

alter table public.course_default_rooms add column if not exists use_for text;
update public.course_default_rooms d set use_for = case when l.kind = 'practical' then 'practical' else 'theory' end
  from public.classrooms r left join public.locations l on l.id = r.location_id where r.id = d.room_id and d.use_for is null;
update public.course_default_rooms set use_for = 'theory' where use_for is null;

create or replace function public.course_default_rooms_use_default() returns trigger
 language plpgsql security definer set search_path to 'public'
as $$
begin
 -- rule-policy: technical room-use-both 2026-12-13 owner (ROOM-USE-BOTH): a room added without a use takes its location's kind; no configurable value.
 -- (course_room_use_set sets the use on purpose, lms.room_use_explicit; every other insert takes the location's kind, as before)
 if coalesce(current_setting('lms.room_use_explicit', true), '') <> 'on' or new.use_for is null then
  new.use_for := coalesce((select case when l.kind = 'practical' then 'practical' else 'theory' end
                            from public.classrooms r left join public.locations l on l.id = r.location_id where r.id = new.room_id), 'theory');
 end if;
 return new;
end $$;
drop trigger if exists a_course_default_rooms_use_default on public.course_default_rooms;
create trigger a_course_default_rooms_use_default before insert on public.course_default_rooms
 for each row execute function public.course_default_rooms_use_default();

alter table public.course_default_rooms alter column use_for set default 'theory';
alter table public.course_default_rooms alter column use_for set not null;
alter table public.course_default_rooms drop constraint if exists course_default_rooms_use_for_check;
alter table public.course_default_rooms add constraint course_default_rooms_use_for_check check (use_for in ('theory', 'practical', 'both'));
comment on column public.course_default_rooms.use_for is 'What the course uses the room for: theory, practical or both (ROOM-USE-BOTH, 2026-12-13).';

-- the room's location is linked to the course for each use
create or replace function public.course_default_rooms_location()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
 if new.status <> 'confirmed' then return null; end if;
 insert into public.course_location_links(course_id, location_id, use_for, status, source, updated_by)
 select new.course_id, r.location_id, u.k, 'confirmed', 'manual', auth.uid()
 from public.classrooms r
 cross join lateral (select 'theory'::text k where new.use_for in ('theory', 'both') union all select 'practical' where new.use_for in ('practical', 'both')) u
 where r.id = new.room_id and r.location_id is not null
 on conflict (course_id, location_id, use_for) do update set status = 'confirmed', updated_at = now(), updated_by = excluded.updated_by
  where course_location_links.status <> 'confirmed';
 return null;
end $function$;
drop trigger if exists zz_course_default_rooms_location on public.course_default_rooms;
create trigger zz_course_default_rooms_location after insert or update of status, room_id, use_for on public.course_default_rooms
 for each row execute function public.course_default_rooms_location();

create or replace function public.course_room_use_set(p_course text, p_room uuid, p_theory boolean, p_practical boolean)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v_use text; v_before text; v_main boolean;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.classrooms where id = p_room) then raise exception 'Room not found.' using errcode = 'P0002'; end if;
 v_use := case when coalesce(p_theory, false) and coalesce(p_practical, false) then 'both' when coalesce(p_theory, false) then 'theory'
               when coalesce(p_practical, false) then 'practical' end;
 select use_for into v_before from public.course_default_rooms where course_id = p_course and room_id = p_room;
 if v_use is null then
  delete from public.course_default_rooms where course_id = p_course and room_id = p_room;
  -- the main room goes with it: the next active room becomes main
  if not exists (select 1 from public.course_default_rooms where course_id = p_course and is_main) then
   update public.course_default_rooms set is_main = true where course_id = p_course and room_id = (
     select d.room_id from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active
     where d.course_id = p_course order by (d.use_for <> 'practical') desc, r.name limit 1);
  end if;
 else
  if v_before is null and not exists (select 1 from public.classrooms where id = p_room and is_active) then
   raise exception 'This room is inactive: activate it first.' using errcode = '22023';
  end if;
  v_main := not exists (select 1 from public.course_default_rooms where course_id = p_course and is_main);
  perform set_config('lms.room_use_explicit', 'on', true);
  insert into public.course_default_rooms(course_id, room_id, is_main, set_by, set_at, status, source, updated_by, use_for)
   values (p_course, p_room, v_main, auth.uid(), clock_timestamp(), 'confirmed', 'manual', auth.uid(), v_use)
   on conflict (course_id, room_id) do update set use_for = excluded.use_for, status = 'confirmed';
  perform set_config('lms.room_use_explicit', '', true);
 end if;
 perform public.lms_audit('course_room_use_set', 'course', p_course, null, jsonb_build_object('room', p_room, 'use', v_before),
   jsonb_build_object('room', p_room, 'use', v_use));
 return jsonb_build_object('courseId', p_course, 'roomId', p_room, 'use', v_use);
end $function$;
revoke all on function public.course_room_use_set(text, uuid, boolean, boolean) from public, anon;
grant execute on function public.course_room_use_set(text, uuid, boolean, boolean) to authenticated, service_role;

-- course_slot_check: theory / practical rooms by the course's use
do $do$
declare d text;
begin
 select pg_get_functiondef('public.course_slot_check(text,date,jsonb)'::regprocedure) into d;
 if position('case when l.kind = ''practical'' then ''practical'' else ''theory'' end as kind' in d) = 0 then raise exception 'ROOM-USE-BOTH: room kind not found'; end if;
 d := replace(d, 'case when l.kind = ''practical'' then ''practical'' else ''theory'' end as kind', 'case when cd.use_for = ''practical'' then ''practical'' else ''theory'' end as kind, cd.use_for');
 if position('''kind'', r.kind, ''free''' in d) = 0 then raise exception 'ROOM-USE-BOTH: room json not found'; end if;
 d := replace(d, '''kind'', r.kind, ''free''', '''kind'', r.kind, ''use'', r.use_for, ''free''');
 if position('where cd.course_id = p_course and coalesce(l.kind, ''theory'') <> ''practical''' in d) = 0 then raise exception 'ROOM-USE-BOTH: theory count not found'; end if;
 d := replace(d, 'where cd.course_id = p_course and coalesce(l.kind, ''theory'') <> ''practical''', 'where cd.course_id = p_course and cd.use_for in (''theory'', ''both'')');
 if position('join public.locations l on l.id = cr.location_id where cd.course_id = p_course and l.kind = ''practical''' in d) = 0 then raise exception 'ROOM-USE-BOTH: practical count not found'; end if;
 d := replace(d, 'join public.locations l on l.id = cr.location_id where cd.course_id = p_course and l.kind = ''practical''', 'where cd.course_id = p_course and cd.use_for in (''practical'', ''both'')');
 execute d;
end $do$;
