-- SETUP-FINISHED-ONLY (owner, 2026-12-01: "we can't open these pages if the wizard is not finished for the course; only display courses whose
-- wizard is finished, and if it is not finished allow the user to finish it with Finish setup"). The batch and master calendar pages list the
-- courses by course_setup_complete (the rule that makes a course live: both master calendars, both batch weeks, both intakes, and the PreReq
-- calendars when the course has prerequisite units). course_setup_complete is not open to signed-in staff, so this read-only list is.

create or replace function public.course_setup_list() returns table(course_id text, code text, name text, finished boolean)
language sql stable security definer set search_path = public as $$
 select c.id, c.code, c.name, public.course_setup_complete(c.id)
 from public.cms_courses c
 where coalesce(public.cms_is_staff(), false)
   and exists (select 1 from public.cms_course_units u where u.course_id = c.id)
 order by c.code;
$$;
revoke all on function public.course_setup_list() from public, anon;
grant execute on function public.course_setup_list() to authenticated;
