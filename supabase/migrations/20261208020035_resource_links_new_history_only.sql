-- RESOURCE-LINKS-NEW-HISTORY-ONLY (owner, 2026-12-08: "not for future, for old batches"): history suggestions come back, but only from
-- classes created from 8 Dec 2026 on and dated from then (old batches and old aXcelerate classes never feed suggestions).
create or replace function public.resource_links_since()
 returns timestamptz language sql immutable as $f$ select timestamptz '2026-12-08 02:00:00+00' $f$;

create temp table _p(ord serial, fn text, old_s text, new_s text) on commit drop;
insert into _p(fn, old_s, new_s) values
('course_trainers_refresh', 'where c.status <> ''cancelled'' and not c.soft and (p_course is null or coalesce(b.course_id, ci.course_id) = p_course)',
 'where c.status <> ''cancelled'' and not c.soft and (p_course is null or coalesce(b.course_id, ci.course_id) = p_course)
    and c.created_at >= public.resource_links_since() and c.session_date >= public.resource_links_since()::date'),
('course_trainers_refresh', 'where x.staff_id is not null and coalesce(b.course_id, ci.course_id) is not null',
 'where x.staff_id is not null and coalesce(b.course_id, ci.course_id) is not null and b.created_at >= public.resource_links_since()'),
('course_trainers_from_classes', 'where n.status <> ''cancelled'' and coalesce(b.course_id, ci.course_id) is not null',
 'where n.status <> ''cancelled'' and not n.soft and coalesce(b.course_id, ci.course_id) is not null
   and n.created_at >= public.resource_links_since() and n.session_date >= public.resource_links_since()::date'),
('course_locations_refresh', 'where c.status <> ''cancelled'' and not c.soft and r.location_id is not null',
 'where c.status <> ''cancelled'' and not c.soft and r.location_id is not null
    and c.created_at >= public.resource_links_since() and c.session_date >= public.resource_links_since()::date'),
('course_locations_from_classes', 'where n.status <> ''cancelled'' and not n.soft and r.location_id is not null',
 'where n.status <> ''cancelled'' and not n.soft and r.location_id is not null
   and n.created_at >= public.resource_links_since() and n.session_date >= public.resource_links_since()::date');

do $do$
declare f text; d text; p record;
begin
 for f in select distinct fn from _p loop
  select pg_get_functiondef(pr.oid) into d from pg_proc pr where pr.proname = f and pr.pronamespace = 'public'::regnamespace;
  for p in select * from _p where fn = f order by ord loop
   if position(p.old_s in d) = 0 then raise exception 'patch: text not found in %: %', f, left(p.old_s, 70); end if;
   d := replace(d, p.old_s, p.new_s);
  end loop;
  execute d;
 end loop;
end $do$;

create trigger zz_course_trainers_ins after insert on public.class_sessions referencing new table as new_rows for each statement execute function public.course_trainers_from_classes();
create trigger zz_course_trainers_upd after update on public.class_sessions referencing new table as new_rows for each statement execute function public.course_trainers_from_classes();
create trigger zz_course_locations_ins after insert on public.class_sessions referencing new table as new_rows for each statement execute function public.course_locations_from_classes();
create trigger zz_course_locations_upd after update on public.class_sessions referencing new table as new_rows for each statement execute function public.course_locations_from_classes();
select cron.schedule('course-trainers-refresh', '58 14 * * *', $c$select public.course_trainers_refresh(null); select public.course_locations_refresh(null)$c$);

comment on table public.course_trainers is 'COURSE-TRAINERS: trainers who teach a course (whole course). suggested = from classes created from 8 Dec 2026 on (RESOURCE-LINKS-NEW-HISTORY-ONLY); confirmed / removed by Admin / RTO Manager, never changed by the refresh.';
comment on table public.course_location_links is 'COURSE-LOCATIONS: theory / practical locations of a course. suggested = from classes created from 8 Dec 2026 on (RESOURCE-LINKS-NEW-HISTORY-ONLY); confirmed / removed by Admin / RTO Manager.';

select public.course_trainers_refresh(null), public.course_locations_refresh(null);