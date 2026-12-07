-- COURSE-ACTIVE-ON-HOURS (owner 2026-12-07: "make course active once hours of units are added; let the wizard stay as it is, but activate
-- the course after adding hours, no need to finish the whole wizard").
-- 1. public.course_hours_complete(course): the course has active units and every active unit has its RTO hours saved (slit_hours above 0,
--    confirmed through the Hours step / Edit all hours).
-- 2. public.course_activate_on_hours(course): makes such a course active (status Published, is_active) unless it is Non-Current on
--    training.gov.au or the Business Rule lms.course_auto_go_live is off. The course's publish check (cms_courses_avetmiss_delivery:
--    delivery mode and the AVETMISS details from training.gov.au) still applies: when it refuses, the course stays as it is and its
--    page keeps listing what is missing. Never makes a course inactive.
-- 3. Trigger cms_course_units_active_on_hours: runs it after a unit's hours are saved, so the last unit's hours activate the course.
-- 4. Existing draft courses whose hours are all saved are activated once now (on hosted 2026-12-07: AUR40226 only; AUR40216 is
--    Non-Current, CPC30620 lacks its training.gov.au AVETMISS details).
-- The wizard is unchanged: its remaining steps (master calendars, batch weeks, intakes) still show as Continue setup until done.
-- AVETMISS impact: none new; publishing still requires the course's AVETMISS details (register AVM-CRS-01 unchanged).
begin;

create or replace function public.course_hours_complete(p_course text) returns boolean
language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical course-active-on-hours 2026-12-07 owner (COURSE-ACTIVE-ON-HOURS): hours saved for every active unit; no configurable value.
  select exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active and u.archived_at is null)
     and not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active and u.archived_at is null
                       and (coalesce(u.slit_hours, 0) <= 0 or u.hours_confirmed_at is null));
$$;
revoke all on function public.course_hours_complete(text) from public, anon;
grant execute on function public.course_hours_complete(text) to authenticated;

create or replace function public.course_activate_on_hours(p_course text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  begin
    update public.cms_courses c set status = 'Published', is_active = true
     where c.id = p_course and (c.status is distinct from 'Published' or not c.is_active)
       -- rule-policy: business lms.course_auto_go_live A course goes live by itself only while automatic go-live is on.
       and public.rule_bool('lms.course_auto_go_live', true)
       -- rule-policy: technical course-active-on-hours 2026-12-07 owner (COURSE-ACTIVE-ON-HOURS): a Non-Current course is never activated; no configurable value.
       and c.tga_national_status is distinct from 'Non-Current'
       and public.course_hours_complete(c.id);
  exception when check_violation then
    null; -- the publish check refused (delivery mode or AVETMISS details missing): the course stays as it is
  end;
  return exists (select 1 from public.cms_courses where id = p_course and is_active and status = 'Published');
end $$;
revoke all on function public.course_activate_on_hours(text) from public, anon, authenticated;

create or replace function public.cms_course_units_active_on_hours() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.hours_confirmed_at is not null and coalesce(new.slit_hours, 0) > 0 then
    perform public.course_activate_on_hours(new.course_id);
  end if;
  return null;
end $$;
drop trigger if exists cms_course_units_active_on_hours on public.cms_course_units;
create trigger cms_course_units_active_on_hours after update of slit_hours, hours_confirmed_at on public.cms_course_units
  for each row execute function public.cms_course_units_active_on_hours();

-- (4) once: draft courses that already have every unit's hours
do $once$
declare r record;
begin
  for r in select c.id from public.cms_courses c where c.status is distinct from 'Published' or not c.is_active loop
    perform public.course_activate_on_hours(r.id);
  end loop;
end $once$;

commit;
