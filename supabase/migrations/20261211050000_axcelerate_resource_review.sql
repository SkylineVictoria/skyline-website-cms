-- AXCELERATE-RESOURCE-IMPORT (owner, 2026-12-10: "axelerate import for room it must open drawers and allow selection of location and rooms
-- with it attach subject and seats so user can only import it with proper data same with trainer too multi select allow"):
-- the aXcelerate import no longer creates rooms ("aXcelerate room <id>", active, no seats, no courses) or trainers (active staff with no
-- courses) on its own. A room or trainer it meets that Skyline does not have waits in axcelerate_pending_resources; an admin imports the
-- ones they pick from a drawer, each with complete data: a room with its location, seats and courses (room_save), a trainer with at least
-- one course (staff_courses_set). The class days that named them get them on import.
-- A. axcelerate_pending_resources: the waiting list (admins read it; written only by the functions below).
-- B. axcelerate_room_for: a linked, active room is used as before; otherwise the room waits (pending) and the day gets no room for now.
-- C. axcelerate_import_trainer: a linked trainer or one matched by email is used as before; otherwise the trainer waits (outcome 'pending').
-- D. axcelerate_pending_resources(kind): what is waiting, with the courses, classes and class days that use each one.
-- E. axcelerate_rooms_import / axcelerate_trainers_import: import the picked ones with their data, then fill their class days.
-- rule-policy: technical axcelerate-resource-import 2026-12-10 owner (AXCELERATE-RESOURCE-IMPORT): a room needs location, seats 1-10000 and a course; a trainer needs a course; no configurable value.

-- A ------------------------------------------------------------------------------------------------------------------------------------
create table if not exists public.axcelerate_pending_resources (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null,
  kind text not null check (kind in ('room', 'trainer')),
  axcelerate_id text not null,
  name text not null,
  location text,
  email text,
  raw jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_run_id uuid,
  resolved_at timestamptz,
  resolved_by uuid,
  resolved_target text,
  unique (connection_id, kind, axcelerate_id)
);
comment on table public.axcelerate_pending_resources is
  'AXCELERATE-RESOURCE-IMPORT: rooms and trainers named by aXcelerate classes that wait for an admin to import them with complete data.';
alter table public.axcelerate_pending_resources enable row level security;
drop policy if exists axcelerate_pending_resources_read on public.axcelerate_pending_resources;
create policy axcelerate_pending_resources_read on public.axcelerate_pending_resources for select
  using (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false));
revoke insert, update, delete on public.axcelerate_pending_resources from anon, authenticated;
grant select on public.axcelerate_pending_resources to authenticated;
select public.admin_view_attach('public.axcelerate_pending_resources'); -- Switch view write log, like every table

create or replace function public.axcelerate_pending_note(p_connection uuid, p_run uuid, p_kind text, p_ax text, p_name text, p_location text, p_email text, p_raw jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.axcelerate_pending_resources(connection_id, kind, axcelerate_id, name, location, email, raw, last_run_id)
  values (p_connection, p_kind, p_ax, left(coalesce(nullif(btrim(p_name), ''), p_ax), 200), nullif(btrim(coalesce(p_location, '')), ''),
          nullif(btrim(coalesce(p_email, '')), ''), coalesce(p_raw, '{}'::jsonb), p_run)
  on conflict (connection_id, kind, axcelerate_id) do update
    set name = case when axcelerate_pending_resources.resolved_at is null then excluded.name else axcelerate_pending_resources.name end,
        location = coalesce(excluded.location, axcelerate_pending_resources.location),
        email = coalesce(excluded.email, axcelerate_pending_resources.email),
        raw = excluded.raw, last_seen_at = now(), last_run_id = excluded.last_run_id,
        -- Seen again without a usable record (the room was made inactive, the staff profile removed): it waits again.
        resolved_at = null, resolved_by = null, resolved_target = null;
end $$;
revoke all on function public.axcelerate_pending_note(uuid, uuid, text, text, text, text, text, jsonb) from public, anon, authenticated;

-- B ------------------------------------------------------------------------------------------------------------------------------------
create or replace function public.axcelerate_room_for(p_connection uuid, p_run uuid, p_actor uuid, p_room text, p_location text)
returns uuid language plpgsql security definer set search_path = public as $$
declare l public.axcelerate_links; v_id uuid;
begin
  if nullif(btrim(coalesce(p_room, '')), '') is null then return null; end if;
  l := public.axcelerate_link_find(p_connection, 'room', p_room);
  if l.id is not null then
    -- Only a complete room (active: it has seats and courses) is put on class days; an inactive one waits for its details.
    select id into v_id from public.classrooms where id::text = l.target_id and is_active;
    if v_id is not null then return v_id; end if;
  end if;
  perform public.axcelerate_pending_note(p_connection, p_run, 'room', p_room, coalesce(
      (select name from public.classrooms where id::text = l.target_id), left('aXcelerate room ' || p_room, 120)),
    p_location, null, jsonb_build_object('ROOMID', p_room, 'LOCATION', p_location));
  return null;
end $$;

-- C ------------------------------------------------------------------------------------------------------------------------------------
create or replace function public.axcelerate_import_trainer(p_connection uuid, p_run uuid, p_actor uuid, p_rec jsonb)
returns jsonb language plpgsql security definer set search_path = public, hr as $$
declare v_ax text := public.axcelerate_text(p_rec, 'CONTACTID');
  v_first text := public.axcelerate_text(p_rec, 'GIVENNAME', 'FIRSTNAME'); v_last text := public.axcelerate_text(p_rec, 'SURNAME', 'LASTNAME');
  v_full text := public.axcelerate_text(p_rec, 'NAME', 'CONTACT_NAME');
  v_email text := lower(public.axcelerate_text(p_rec, 'EMAILADDRESS', 'EMAIL'));
  v_phone text := public.axcelerate_phone(public.axcelerate_text(p_rec, 'MOBILEPHONE', 'PHONE', 'WORKPHONE'));
  v_active boolean := lower(coalesce(p_rec->>'ACTIVE', 'true')) not in ('false', '0', 'no', 'n');
  l public.axcelerate_links; v_id uuid; v_old jsonb; v_new jsonb;
begin
  if v_ax is null then raise exception 'The trainer has no aXcelerate contact ID' using errcode = '22023'; end if;
  perform public.axcelerate_importing(p_actor);
  if public.axcelerate_is_skipped(p_connection, 'trainer', v_ax) then return public.axcelerate_outcome('skipped', null); end if;
  if v_first is null and v_full is not null then v_first := split_part(v_full, ' ', 1); v_last := nullif(btrim(substr(v_full, char_length(split_part(v_full, ' ', 1)) + 1)), ''); end if;
  v_first := left(coalesce(v_first, 'Trainer'), 100); v_last := left(coalesce(v_last, v_ax), 100);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then v_email := null; end if;
  if v_phone is not null and exists (select 1 from hr.staff_profiles where phone_e164 = v_phone) then v_phone := null; end if;
  v_new := jsonb_build_object('first_name', v_first, 'last_name', v_last, 'email', v_email);
  l := public.axcelerate_link_find(p_connection, 'trainer', v_ax);
  if l.id is not null then
    select jsonb_build_object('first_name', first_name, 'last_name', last_name, 'email', email) into v_old from hr.staff_profiles where id = l.target_id::uuid;
    if v_old is null then delete from public.axcelerate_links where id = l.id; l := null;
    elsif l.edited_in_skyline_at is not null and l.edited_in_skyline_at > l.last_imported_at then
      perform public.axcelerate_conflicts_record(l.id, p_run, v_old, v_new);
      perform public.axcelerate_link_save(p_connection, p_run, 'trainer', v_ax, 'hr.staff_profiles', l.target_id, p_rec);
      return public.axcelerate_outcome('conflict', l.target_id);
    else
      update hr.staff_profiles set first_name = v_first, last_name = v_last,
             email = case when auth_user_id is null then coalesce(v_email, email) else email end where id = l.target_id::uuid;
      perform public.axcelerate_link_save(p_connection, p_run, 'trainer', v_ax, 'hr.staff_profiles', l.target_id, p_rec);
      return public.axcelerate_outcome('updated', l.target_id);
    end if;
  end if;
  if v_email is not null then
    select id into v_id from hr.staff_profiles where lower(email) = v_email limit 1;
    if v_id is not null then
      perform public.axcelerate_link_save(p_connection, p_run, 'trainer', v_ax, 'hr.staff_profiles', v_id::text, p_rec);
      return public.axcelerate_outcome('linked', v_id::text);
    end if;
  end if;
  -- A trainer Skyline does not have waits for an admin to import them with their courses (axcelerate_trainers_import sets the flag).
  if coalesce(current_setting('axcelerate.trainer_create', true), '') <> 'on' then
    perform public.axcelerate_pending_note(p_connection, p_run, 'trainer', v_ax, btrim(v_first || ' ' || coalesce(v_last, '')), null, v_email, p_rec);
    return public.axcelerate_outcome('pending', null);
  end if;
  insert into hr.staff_profiles(first_name, last_name, email, phone_e164, status) values (v_first, v_last, v_email, v_phone, 'active') returning id into v_id;
  insert into hr.staff_applications(profile_id) values (v_id) on conflict (profile_id) do nothing;
  insert into hr.employment(profile_id) values (v_id) on conflict (profile_id) do nothing;
  insert into hr.staff_roles(profile_id, role, granted_by) select v_id, 'trainer', p_actor
   where not exists (select 1 from hr.staff_roles r where r.profile_id = v_id and r.role = 'trainer' and r.revoked_at is null);
  if not v_active then
    begin update hr.staff_profiles set status = 'inactive' where id = v_id; exception when others then null; end;
  end if;
  perform public.axcelerate_link_save(p_connection, p_run, 'trainer', v_ax, 'hr.staff_profiles', v_id::text, p_rec);
  return public.axcelerate_outcome('created', v_id::text);
end $$;

-- D ------------------------------------------------------------------------------------------------------------------------------------
-- The class days (and, for trainers, the classes) that name an aXcelerate room or trainer, with their course.
create or replace function public.axcelerate_resource_uses(p_connection uuid, p_kind text, p_ax text)
returns table(session_id uuid, batch_id uuid, intake_id uuid, course_id text) language sql stable security definer set search_path = public as $$
  select s.id, s.batch_id, coalesce(s.intake_id, b.intake_id), coalesce(b.course_id, ci.course_id)
    from public.axcelerate_links l
    join public.class_sessions s on s.id::text = l.target_id
    left join public.intake_batches b on b.id = s.batch_id
    left join public.course_intakes ci on ci.id = coalesce(s.intake_id, b.intake_id)
   where l.connection_id = p_connection and l.entity = 'class_day'
     and case when p_kind = 'room' then l.raw->>'ROOMID' else coalesce(l.raw->>'TRAINERCONTACTID', l.raw#>>'{TRAINERS,0,TRAINERCONTACTID}') end = p_ax
  union all
  select null::uuid, null::uuid, ci.id, ci.course_id
    from public.axcelerate_links l join public.course_intakes ci on ci.id::text = l.target_id
   where p_kind = 'trainer' and l.connection_id = p_connection and l.entity = 'class' and l.raw->>'TRAINERCONTACTID' = p_ax
$$;
revoke all on function public.axcelerate_resource_uses(uuid, text, text) from public, anon, authenticated;

create or replace function public.axcelerate_pending_resources(p_kind text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_kind text := case p_kind when 'rooms' then 'room' when 'trainers' then 'trainer' else p_kind end;
begin
  if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  if v_kind not in ('room', 'trainer') then raise exception 'Unknown kind %', p_kind using errcode = '22023'; end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(x order by x->>'name') from (
      select jsonb_build_object('axId', p.axcelerate_id, 'name', p.name, 'location', p.location, 'email', p.email,
        'locationId', (select lo.id from public.locations lo where lower(lo.name) = lower(p.location) and lo.is_active order by lo.sort nulls last limit 1),
        'capacity', r.capacity, 'existingId', r.id, 'existingName', r.name,
        'courseIds', coalesce((select jsonb_agg(distinct u.course_id) from public.axcelerate_resource_uses(p.connection_id, v_kind, p.axcelerate_id) u
                                join public.cms_courses c on c.id = u.course_id and c.archived_at is null), '[]'::jsonb),
        'classes', (select count(distinct u.intake_id) from public.axcelerate_resource_uses(p.connection_id, v_kind, p.axcelerate_id) u),
        'sessions', (select count(distinct u.session_id) from public.axcelerate_resource_uses(p.connection_id, v_kind, p.axcelerate_id) u)) x
        from public.axcelerate_pending_resources p
        left join public.axcelerate_links l on v_kind = 'room' and l.connection_id = p.connection_id and l.entity = 'room' and l.axcelerate_id = p.axcelerate_id
        left join public.classrooms r on r.id::text = l.target_id
       where p.kind = v_kind and p.resolved_at is null) q), '[]'::jsonb),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort nulls last, name) from public.locations where is_active), '[]'::jsonb),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', coalesce(code, ''), 'name', coalesce(name, '')) order by code, name)
                           from public.cms_courses where archived_at is null), '[]'::jsonb));
end $$;
revoke all on function public.axcelerate_pending_resources(text) from public, anon;
grant execute on function public.axcelerate_pending_resources(text) to authenticated;

-- E ------------------------------------------------------------------------------------------------------------------------------------
create or replace function public.axcelerate_rooms_import(p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; p public.axcelerate_pending_resources; l public.axcelerate_links; v_room uuid; v_courses text[]; v_main text[]; v_seats integer;
  n integer := 0; v_days integer := 0; v_skipped integer := 0; u record;
begin
  if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Pick the rooms to import.' using errcode = '22023'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    select * into p from public.axcelerate_pending_resources where kind = 'room' and axcelerate_id = it->>'axId' and resolved_at is null
     order by last_seen_at desc limit 1;
    if p.id is null then raise exception 'aXcelerate room % is not waiting to be imported.', it->>'axId' using errcode = 'P0002'; end if;
    v_courses := coalesce((select array_agg(distinct x) from jsonb_array_elements_text(coalesce(it->'courseIds', '[]')) x where btrim(x) <> ''), '{}');
    v_main := coalesce((select array_agg(distinct x) from jsonb_array_elements_text(coalesce(it->'mainIds', '[]')) x where x = any (v_courses)), '{}');
    if cardinality(v_courses) = 0 then raise exception 'Pick the courses that use %.', coalesce(it->>'name', p.name) using errcode = '23514'; end if;
    if cardinality(v_main) = 0 then raise exception 'Star the course % is the main room for.', coalesce(it->>'name', p.name) using errcode = '23514'; end if;
    begin v_seats := (it->>'seats')::integer; exception when others then v_seats := null; end;
    if (it->>'locationId') is null or not exists (select 1 from public.locations where id::text = it->>'locationId' and is_active) then
      raise exception 'Choose the location of %.', coalesce(it->>'name', p.name) using errcode = '23514';
    end if;
    l := public.axcelerate_link_find(p.connection_id, 'room', p.axcelerate_id);
    select id into v_room from public.classrooms where id::text = l.target_id;
    -- room_save checks the name, seats (1-10000), location and courses, and makes the room active.
    v_room := public.room_save(v_room, coalesce(it->>'name', p.name), v_seats, (it->>'locationId')::uuid, true, v_courses, v_main);
    perform public.axcelerate_link_save(p.connection_id, p.last_run_id, 'room', p.axcelerate_id, 'public.classrooms', v_room::text,
      jsonb_build_object('ROOMID', p.axcelerate_id, 'LOCATION', p.location));
    update public.axcelerate_pending_resources set resolved_at = now(), resolved_by = auth.uid(), resolved_target = v_room::text where id = p.id;
    -- Its class days (of the courses it was given) get the room; a day it would clash on keeps no room and is counted.
    for u in select distinct x.session_id, x.batch_id, x.intake_id from public.axcelerate_resource_uses(p.connection_id, 'room', p.axcelerate_id) x
              join public.class_sessions s on s.id = x.session_id where s.room_id is null and x.course_id = any (v_courses) loop
      begin
        update public.class_sessions set room_id = v_room, updated_at = now() where id = u.session_id and room_id is null;
        v_days := v_days + 1;
      exception when others then v_skipped := v_skipped + 1;
      end;
    end loop;
    begin
      update public.intake_batches b set room_id = v_room, updated_at = now()
       where (b.room_id is null or b.room_id in (select id from public.classrooms where name = 'aXcelerate import (set room)'))
         and b.id in (select x.batch_id from public.axcelerate_resource_uses(p.connection_id, 'room', p.axcelerate_id) x where x.course_id = any (v_courses));
      update public.course_intakes ci set classroom_id = v_room
       where ci.classroom_id in (select id from public.classrooms where name = 'aXcelerate import (set room)')
         and ci.id in (select x.intake_id from public.axcelerate_resource_uses(p.connection_id, 'room', p.axcelerate_id) x where x.course_id = any (v_courses));
    exception when others then v_skipped := v_skipped + 1;
    end;
    perform public.lms_audit('axcelerate_room_import', 'room', v_room::text, null, null,
      jsonb_build_object('axcelerate_room', p.axcelerate_id, 'courses', to_jsonb(v_courses), 'seats', v_seats));
    n := n + 1;
  end loop;
  return jsonb_build_object('imported', n, 'sessions', v_days, 'skipped', v_skipped);
end $$;
revoke all on function public.axcelerate_rooms_import(jsonb) from public, anon;
grant execute on function public.axcelerate_rooms_import(jsonb) to authenticated;

create or replace function public.axcelerate_trainers_import(p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public, hr as $$
declare it jsonb; p public.axcelerate_pending_resources; v_out jsonb; v_staff uuid; v_courses text[]; n integer := 0; v_linked integer := 0;
  v_days integer := 0; v_skipped integer := 0; u record; v_was text := coalesce(current_setting('axcelerate.importing', true), '');
begin
  if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Pick the trainers to import.' using errcode = '22023'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    select * into p from public.axcelerate_pending_resources where kind = 'trainer' and axcelerate_id = it->>'axId' and resolved_at is null
     order by last_seen_at desc limit 1;
    if p.id is null then raise exception 'aXcelerate trainer % is not waiting to be imported.', it->>'axId' using errcode = 'P0002'; end if;
    v_courses := coalesce((select array_agg(distinct x) from jsonb_array_elements_text(coalesce(it->'courseIds', '[]')) x where btrim(x) <> ''), '{}');
    if cardinality(v_courses) = 0 then raise exception 'Pick the courses % teaches.', p.name using errcode = '23514'; end if;
    perform set_config('axcelerate.trainer_create', 'on', true);
    v_out := public.axcelerate_import_trainer(p.connection_id, p.last_run_id, auth.uid(), p.raw || jsonb_build_object('CONTACTID', p.axcelerate_id));
    perform set_config('axcelerate.trainer_create', '', true);
    perform set_config('axcelerate.importing', v_was, true);
    v_staff := nullif(v_out->>'id', '')::uuid;
    if v_staff is null then raise exception '% could not be imported (%).', p.name, coalesce(v_out->>'action', 'no record') using errcode = '22023'; end if;
    if v_out->>'action' = 'created' then n := n + 1; else v_linked := v_linked + 1; end if;
    -- An existing staff member keeps their courses; the picked ones are added.
    v_courses := array(select distinct x from unnest(v_courses || coalesce((select array_agg(course_id) from public.course_trainers
                   where staff_id = v_staff and status <> 'removed'), '{}')) x);
    perform public.staff_courses_set(v_staff, v_courses, 'manual');
    update public.axcelerate_pending_resources set resolved_at = now(), resolved_by = auth.uid(), resolved_target = v_staff::text where id = p.id;
    for u in select distinct x.session_id from public.axcelerate_resource_uses(p.connection_id, 'trainer', p.axcelerate_id) x
              join public.class_sessions s on s.id = x.session_id where s.trainer_id is null and x.course_id = any (v_courses) loop
      begin
        update public.class_sessions set trainer_id = v_staff, updated_at = now() where id = u.session_id and trainer_id is null;
        v_days := v_days + 1;
      exception when others then v_skipped := v_skipped + 1;
      end;
    end loop;
    begin
      update public.intake_batches b set default_trainer_id = v_staff, updated_at = now()
       where b.default_trainer_id is null
         and b.id in (select x.batch_id from public.axcelerate_resource_uses(p.connection_id, 'trainer', p.axcelerate_id) x where x.course_id = any (v_courses));
    exception when others then v_skipped := v_skipped + 1;
    end;
    perform public.lms_audit('axcelerate_trainer_import', 'staff', v_staff::text, null, null,
      jsonb_build_object('axcelerate_contact', p.axcelerate_id, 'courses', to_jsonb(v_courses)));
  end loop;
  return jsonb_build_object('imported', n, 'linked', v_linked, 'sessions', v_days, 'skipped', v_skipped);
end $$;
revoke all on function public.axcelerate_trainers_import(jsonb) from public, anon;
grant execute on function public.axcelerate_trainers_import(jsonb) to authenticated;

-- Rooms aXcelerate already made that are not complete (inactive: no seats or courses) wait in the list too.
insert into public.axcelerate_pending_resources(connection_id, kind, axcelerate_id, name, location, raw)
select l.connection_id, 'room', l.axcelerate_id, r.name, coalesce(l.raw->>'LOCATION', r.campus), l.raw
  from public.axcelerate_links l join public.classrooms r on r.id::text = l.target_id
 where l.entity = 'room' and not r.is_active
on conflict (connection_id, kind, axcelerate_id) do nothing;
