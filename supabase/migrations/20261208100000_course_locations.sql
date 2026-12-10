-- COURSE-LOCATIONS (Dec 2026, step 2 of resource links): where a course's theory (and assessment) and practical classes are held.
-- Filled from aXcelerate + Skyline class history (status 'suggested'); Admin / RTO Manager confirm or remove and mark one main location
-- per use. The history refresh never changes status or main. course_room_candidates orders free rooms for a course's class, and the
-- SOFT-HOLD promote (batch_soft_sync) uses it when a pencilled class's room has been taken. public.course_locations (old address list)
-- is not used here.

create table if not exists public.course_location_links (
  course_id    text not null references public.cms_courses(id) on delete cascade,
  location_id  uuid not null references public.locations(id) on delete cascade,
  use_for      text not null check (use_for in ('theory', 'practical')),
  status       text not null default 'suggested' check (status in ('suggested', 'confirmed', 'removed')),
  is_main      boolean not null default false,
  classes_held integer not null default 0,
  last_used    date,
  source       text not null check (source in ('axcelerate', 'skyline', 'manual', 'onboarding')),
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  primary key (course_id, location_id, use_for)
);
comment on table public.course_location_links is 'COURSE-LOCATIONS: locations a course uses for theory (and assessment) and practical classes. suggested = from class history, confirmed / removed = by an Admin or RTO Manager (never changed by the history refresh).';
create unique index if not exists course_location_links_one_main on public.course_location_links(course_id, use_for) where is_main;
create index if not exists course_location_links_location on public.course_location_links(location_id);
alter table public.course_location_links enable row level security;
drop policy if exists course_location_links_read on public.course_location_links;
create policy course_location_links_read on public.course_location_links for select to authenticated using (public.course_trainers_can());
select public.admin_view_attach('public.course_location_links');
-- COURSE-TRAINERS (step 1) table: the Switch view write log, as for every table in public.
select public.admin_view_attach('public.course_trainers');

-- History: every non-pencilled class's location per course and use.
create or replace function public.course_locations_refresh(p_course text default null)
 returns integer language plpgsql security definer set search_path to 'public' as $f$
declare v_n integer;
begin
 with s as (
  select coalesce(b.course_id, ci.course_id) course_id, r.location_id,
   case when c.session_type = 'practical' then 'practical' else 'theory' end use_for, c.id, c.session_date
  from public.class_sessions c
  left join public.intake_batches b on b.id = c.batch_id
  left join public.course_intakes ci on ci.id = c.intake_id
  join public.classrooms r on r.id = coalesce(c.room_id, ci.classroom_id)
  where c.status <> 'cancelled' and not c.soft and r.location_id is not null
    and (p_course is null or coalesce(b.course_id, ci.course_id) = p_course)
 ), h as (
  select s.course_id, s.location_id, s.use_for, count(*)::int n, max(s.session_date) filter (where s.session_date <= current_date) last_used,
   bool_or(exists (select 1 from public.axcelerate_links l where l.entity = 'class_day' and l.target_id = s.id::text)) ax
  from s where s.course_id is not null group by 1, 2, 3
 )
 insert into public.course_location_links(course_id, location_id, use_for, status, classes_held, last_used, source)
 select h.course_id, h.location_id, h.use_for, 'suggested', h.n, h.last_used, case when h.ax then 'axcelerate' else 'skyline' end
 from h where exists (select 1 from public.cms_courses c where c.id = h.course_id)
 on conflict (course_id, location_id, use_for) do update set classes_held = excluded.classes_held, last_used = excluded.last_used
  where (course_location_links.classes_held, course_location_links.last_used) is distinct from (excluded.classes_held, excluded.last_used);
 get diagnostics v_n = row_count;
 return v_n;
end $f$;
revoke all on function public.course_locations_refresh(text) from public, anon, authenticated;

-- New or confirmed class: add its course / location / use as suggested at once (counts come with the nightly refresh).
create or replace function public.course_locations_from_classes()
 returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
 insert into public.course_location_links(course_id, location_id, use_for, status, source)
 select distinct coalesce(b.course_id, ci.course_id), r.location_id, case when n.session_type = 'practical' then 'practical' else 'theory' end, 'suggested', 'skyline'
 from new_rows n
 left join public.intake_batches b on b.id = n.batch_id
 left join public.course_intakes ci on ci.id = n.intake_id
 join public.classrooms r on r.id = coalesce(n.room_id, ci.classroom_id)
 where n.status <> 'cancelled' and not n.soft and r.location_id is not null and coalesce(b.course_id, ci.course_id) is not null
   and exists (select 1 from public.cms_courses c where c.id = coalesce(b.course_id, ci.course_id))
 on conflict (course_id, location_id, use_for) do nothing;
 return null;
end $f$;
drop trigger if exists zz_course_locations_ins on public.class_sessions;
create trigger zz_course_locations_ins after insert on public.class_sessions referencing new table as new_rows
 for each statement execute function public.course_locations_from_classes();
drop trigger if exists zz_course_locations_upd on public.class_sessions;
create trigger zz_course_locations_upd after update on public.class_sessions referencing new table as new_rows
 for each statement execute function public.course_locations_from_classes();

create or replace function public.course_locations_list(p_course text)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return (select jsonb_build_object('courseId', p_course,
   'practicalHours', exists (select 1 from public.cms_course_units u where u.course_id = p_course and coalesce(u.practical_hours, 0) > 0 and u.archived_at is null),
   'theory', coalesce(jsonb_agg(x.j order by x.o) filter (where x.use_for = 'theory'), '[]'::jsonb),
   'practical', coalesce(jsonb_agg(x.j order by x.o) filter (where x.use_for = 'practical'), '[]'::jsonb))
  from (select k.use_for, jsonb_build_object('locationId', l.id, 'name', l.name, 'kind', l.kind, 'active', l.is_active,
      'rooms', (select count(*) from public.classrooms r where r.location_id = l.id and r.is_active),
      'status', k.status, 'isMain', k.is_main, 'classesHeld', k.classes_held, 'lastUsed', k.last_used, 'source', k.source) j,
      row_number() over (order by (k.status = 'removed'), k.is_main desc, (k.status = 'confirmed') desc, k.classes_held desc, l.name) o
    from public.course_location_links k join public.locations l on l.id = k.location_id where k.course_id = p_course) x);
end $f$;

-- p_status: confirmed | removed (null keeps it); p_main: true / false (null keeps it). A location not listed yet is added (source manual).
-- A location of the other kind is allowed, with a warning.
create or replace function public.course_locations_set(p_course text, p_location uuid, p_use_for text, p_status text default 'confirmed', p_main boolean default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare v_kind text;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if p_use_for is null or p_use_for not in ('theory', 'practical') then raise exception 'Choose theory or practical.' using errcode = '22023'; end if;
 if p_status is not null and p_status not in ('confirmed', 'removed') then raise exception 'Confirm or remove the location.' using errcode = '22023'; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 select kind into v_kind from public.locations where id = p_location;
 if not found then raise exception 'Location not found.' using errcode = 'P0002'; end if;
 if p_main then update public.course_location_links set is_main = false where course_id = p_course and use_for = p_use_for and location_id <> p_location and is_main; end if;
 insert into public.course_location_links(course_id, location_id, use_for, status, is_main, source, updated_by)
 values (p_course, p_location, p_use_for, coalesce(p_status, 'confirmed'), coalesce(p_main, false) and coalesce(p_status, 'confirmed') <> 'removed', 'manual', auth.uid())
 on conflict (course_id, location_id, use_for) do update set
  status = coalesce(p_status, course_location_links.status),
  is_main = case when coalesce(p_status, course_location_links.status) = 'removed' then false else coalesce(p_main, course_location_links.is_main) end,
  updated_at = now(), updated_by = auth.uid();
 perform public.lms_audit('course_location_set', 'course', p_course, null, null, jsonb_build_object('location', p_location, 'useFor', p_use_for, 'status', p_status, 'main', p_main));
 return public.course_locations_list(p_course) || jsonb_build_object('warning',
  case when v_kind is distinct from p_use_for and coalesce(p_status, 'confirmed') <> 'removed'
   then format('This is a %s location, used here for %s classes.', coalesce(v_kind, 'unknown'), p_use_for) end);
end $f$;

create or replace function public.course_locations_review()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code, 'title', c.name,
    'theoryConfirmed', coalesce(a.theory, 0), 'practicalConfirmed', coalesce(a.practical, 0), 'suggested', coalesce(a.suggested, 0),
    'practicalHours', exists (select 1 from public.cms_course_units u where u.course_id = c.id and coalesce(u.practical_hours, 0) > 0 and u.archived_at is null))
   order by coalesce(a.suggested, 0) desc, c.code)
  from public.cms_courses c
  left join (select k.course_id,
     count(*) filter (where k.status = 'confirmed' and k.use_for = 'theory')::int theory,
     count(*) filter (where k.status = 'confirmed' and k.use_for = 'practical')::int practical,
     count(*) filter (where k.status = 'suggested')::int suggested
    from public.course_location_links k group by k.course_id) a on a.course_id = c.id), '[]'::jsonb);
end $f$;

-- Free rooms for a course's class, best first. tier 1 = the main confirmed location for that use, 2 = other confirmed, 3 = suggested,
-- 4 = any other active location of the matching kind (locations removed for this course and use are left out).
create or replace function public.course_room_candidates_x(p_course text, p_session_type text, p_date date, p_start time, p_end time, p_seats integer default null)
 returns jsonb language sql stable security definer set search_path to 'public' as $f$
 with u as (select case when p_session_type = 'practical' then 'practical' else 'theory' end use_for),
 t as (
  select l.id location_id, l.name location_name,
   case when k.status = 'confirmed' and k.is_main then 1 when k.status = 'confirmed' then 2 when k.status = 'suggested' then 3 else 4 end tier
  from public.locations l cross join u
  left join public.course_location_links k on k.location_id = l.id and k.course_id = p_course and k.use_for = u.use_for
  where l.is_active and coalesce(k.status, '') <> 'removed' and (k.status is not null or l.kind = u.use_for)
 )
 select coalesce(jsonb_agg(jsonb_build_object('roomId', r.id, 'name', r.name, 'locationId', t.location_id, 'locationName', t.location_name, 'tier', t.tier)
   order by t.tier, r.capacity nulls last, r.sort nulls last, r.name), '[]'::jsonb)
 from t join public.classrooms r on r.location_id = t.location_id
 where r.is_active
   and (p_seats is null or r.capacity is null or r.capacity >= p_seats)
   and public.room_open_for(r.id, extract(dow from p_date)::int, p_start, p_end)
   and not exists (select 1 from public.booking_time_off o where o.room_id = r.id and p_date between o.start_date and o.end_date)
   and not exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
     where x.session_date = p_date and x.status <> 'cancelled' and not x.soft
       and x.start_time < p_end and p_start < x.end_time and coalesce(x.room_id, ci.classroom_id) = r.id);
$f$;
revoke all on function public.course_room_candidates_x(text, text, date, time, time, integer) from public, anon, authenticated;

create or replace function public.course_room_candidates(p_course text, p_session_type text, p_date date, p_start time, p_end time, p_seats integer default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return public.course_room_candidates_x(p_course, p_session_type, p_date, p_start, p_end, p_seats);
end $f$;

revoke all on function public.course_locations_list(text), public.course_locations_set(text, uuid, text, text, boolean), public.course_locations_review(),
  public.course_room_candidates(text, text, date, time, time, integer) from public, anon;
grant execute on function public.course_locations_list(text), public.course_locations_set(text, uuid, text, text, boolean), public.course_locations_review(),
  public.course_room_candidates(text, text, date, time, time, integer) to authenticated;

-- SOFT-HOLD promote: a confirmed class whose room was taken moves to the first free room of course_room_candidates
-- (right kind for the class, this course's locations first) instead of only the same location.
do $do$
declare d text; a text;
begin
 select pg_get_functiondef('public.batch_soft_sync(uuid)'::regprocedure) into d;
 a := substring(d from '     select r\.id into v_alt from public\.classrooms r.*?order by r\.capacity nulls last, r\.sort nulls last, r\.name limit 1;');
 if a is null then raise exception 'COURSE-LOCATIONS patch: batch_soft_sync room anchor not found'; end if;
 d := replace(d, a, '     -- COURSE-LOCATIONS: the course''s rooms of the right kind first, then other rooms of that kind.
     select (x->>''roomId'')::uuid into v_alt from jsonb_array_elements(public.course_room_candidates_x(
        coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = coalesce(b.intake_id, s.intake_id))),
        s.session_type, s.session_date, s.start_time, s.end_time, coalesce(b.capacity, v_cap))) x
      where (x->>''roomId'')::uuid <> v_room limit 1;');
 execute d;
end $do$;

-- Fill now, and refresh counts every night in the course trainers job.
select public.course_locations_refresh(null);
select cron.schedule('course-trainers-refresh', '58 14 * * *', $c$select public.course_trainers_refresh(null); select public.course_locations_refresh(null)$c$);
