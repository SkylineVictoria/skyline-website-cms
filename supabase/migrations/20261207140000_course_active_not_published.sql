-- COURSE-ACTIVE-NOT-PUBLISHED (owner 2026-12-07: "we can't publish a course to be selected by the student application wizard whose full
-- wizard is not finished; let Setup not finished stay on the course as it was"). Corrects 20261207130000:
-- 1. course_activate_on_hours now only makes the course active (is_active); it never publishes it. The course stays Draft, so the
--    application wizard and the website do not offer it (portal_course_options and application_intake_problem need status Published),
--    until the full setup is done and course_go_live / course_go_live_check / course_go_live_after_classes publish it as before.
-- 2. AUR40226, published by 20261207130000 with its setup unfinished (no application chose it: 0 on hosted before this), goes back to
--    Draft and stays active. Only when its setup is still unfinished.
-- AVETMISS impact: none (publishing and its AVETMISS check unchanged).
begin;

create or replace function public.course_activate_on_hours(p_course text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  -- rule-policy: technical course-active-not-published 2026-12-07 owner (COURSE-ACTIVE-NOT-PUBLISHED): hours make a course active, never Published; no configurable value.
  update public.cms_courses c set is_active = true
   where c.id = p_course and not c.is_active
     -- rule-policy: business lms.course_auto_go_live A course goes live by itself only while automatic go-live is on.
     and public.rule_bool('lms.course_auto_go_live', true)
     -- rule-policy: technical course-active-on-hours 2026-12-07 owner (COURSE-ACTIVE-ON-HOURS): a Non-Current course is never activated; no configurable value.
     and c.tga_national_status is distinct from 'Non-Current'
     and public.course_hours_complete(c.id);
  return exists (select 1 from public.cms_courses where id = p_course and is_active);
end $$;
revoke all on function public.course_activate_on_hours(text) from public, anon, authenticated;

update public.cms_courses c set status = 'Draft'
 where c.code = 'AUR40226' and c.status = 'Published' and not public.course_setup_complete(c.id);

commit;
