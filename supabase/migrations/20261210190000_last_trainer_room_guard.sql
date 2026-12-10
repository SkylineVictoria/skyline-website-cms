-- LAST-TRAINER-ROOM-GUARD (owner 2026-12-10: "if there is only one room and trainer, we must first add a trainer and room before it gets
-- none, as long as there are students in it"). A course with a running batch that has students keeps at least one active trainer and one
-- active room: making its last active trainer inactive, taking them off the course, deactivating its last active room or taking that room
-- off the course is refused (23514) until another one is added.
-- rule-policy: technical last-trainer-room-guard 2026-12-10 owner (LAST-TRAINER-ROOM-GUARD): a course with students keeps one active trainer and room; no configurable value.

-- the course has a batch, not ended, with a student in it
create or replace function public.course_has_students(p_course text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.intake_batches b
    where b.course_id = p_course and b.archived_at is null
      and (b.end_date is null or b.end_date >= (now() at time zone 'Australia/Melbourne')::date)
      and (exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null and s.left_on is null)
        or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended'))));
$$;
revoke all on function public.course_has_students(text) from public, anon;
grant execute on function public.course_has_students(text) to authenticated;

-- the courses with students for which this trainer is the last active confirmed one ("CODE, CODE")
create or replace function public.trainer_last_for(p_staff uuid)
returns text language sql stable security definer set search_path to 'public', 'hr' as $$
  select string_agg(c.code, ', ' order by c.code)
  from public.course_trainers t join public.cms_courses c on c.id = t.course_id
  where t.staff_id = p_staff and t.status = 'confirmed' and public.course_has_students(t.course_id)
    and not exists (select 1 from public.course_trainers o join hr.staff_profiles p on p.id = o.staff_id and p.status = 'active'
                    where o.course_id = t.course_id and o.staff_id <> p_staff and o.status = 'confirmed');
$$;
-- the same for a room
create or replace function public.room_last_for(p_room uuid)
returns text language sql stable security definer set search_path to 'public' as $$
  select string_agg(c.code, ', ' order by c.code)
  from public.course_default_rooms d join public.cms_courses c on c.id = d.course_id
  where d.room_id = p_room and public.course_has_students(d.course_id)
    and not exists (select 1 from public.course_default_rooms o join public.classrooms r on r.id = o.room_id and r.is_active
                    where o.course_id = d.course_id and o.room_id <> p_room);
$$;
revoke all on function public.trainer_last_for(uuid) from public, anon;
revoke all on function public.room_last_for(uuid) from public, anon;
grant execute on function public.trainer_last_for(uuid) to authenticated;
grant execute on function public.room_last_for(uuid) to authenticated;

-- a staff member going inactive
create or replace function hr.staff_last_trainer_guard()
returns trigger language plpgsql security definer set search_path to 'public', 'hr' as $$
declare v text;
begin
  if old.status = 'active' and new.status is distinct from 'active' then
    v := public.trainer_last_for(new.id);
    if v is not null then
      raise exception '% is the only trainer of % which has students: add another trainer to the course first.', coalesce(nullif(btrim(concat_ws(' ', new.first_name, new.last_name)), ''), 'This trainer'), v
        using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists a_staff_last_trainer_guard on hr.staff_profiles;
create trigger a_staff_last_trainer_guard before update of status on hr.staff_profiles for each row execute function hr.staff_last_trainer_guard();

-- a trainer taken off the course (checked at commit, so a swap in one save passes)
create or replace function public.course_trainers_last_guard()
returns trigger language plpgsql security definer set search_path to 'public', 'hr' as $$
begin
  if old.status = 'confirmed' and (tg_op = 'DELETE' or new.status is distinct from 'confirmed')
     and exists (select 1 from hr.staff_profiles p where p.id = old.staff_id and p.status = 'active')
     and public.course_has_students(old.course_id)
     and not exists (select 1 from public.course_trainers o join hr.staff_profiles p on p.id = o.staff_id and p.status = 'active'
                     where o.course_id = old.course_id and o.status = 'confirmed') then
    raise exception 'This course has students and this is its only trainer: add another trainer to the course first.' using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists a_course_trainers_last_guard on public.course_trainers;
create constraint trigger a_course_trainers_last_guard after update of status or delete on public.course_trainers
  deferrable initially deferred for each row execute function public.course_trainers_last_guard();

-- a room deactivated
create or replace function public.classrooms_last_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if coalesce(old.is_active, false) and not coalesce(new.is_active, false) then
    v := public.room_last_for(new.id);
    if v is not null then
      raise exception '% is the only room of % which has students: add another room to the course first.', new.name, v using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists a_classrooms_last_guard on public.classrooms;
create trigger a_classrooms_last_guard before update of is_active on public.classrooms for each row execute function public.classrooms_last_guard();

-- a room taken off the course (checked at commit: course_rooms_set deletes the old rooms before it inserts the new ones)
create or replace function public.course_default_rooms_last_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from public.classrooms r where r.id = old.room_id and r.is_active)
     and public.course_has_students(old.course_id)
     and not exists (select 1 from public.course_default_rooms o join public.classrooms r on r.id = o.room_id and r.is_active
                     where o.course_id = old.course_id) then
    raise exception 'This course has students and this is its only room: add another room to the course first.' using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists a_course_default_rooms_last_guard on public.course_default_rooms;
create constraint trigger a_course_default_rooms_last_guard after delete on public.course_default_rooms
  deferrable initially deferred for each row execute function public.course_default_rooms_last_guard();
