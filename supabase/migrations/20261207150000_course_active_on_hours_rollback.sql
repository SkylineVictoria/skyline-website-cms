-- COURSE-ACTIVE-ON-HOURS-ROLLBACK (owner 2026-12-07: "people will make mistakes if we allow a course to be activated without the wizard
-- finishing; roll it back, don't allow a course to be activated without the wizard finished"). Undoes 20261207130000 and 20261207140000:
-- 1. Trigger cms_course_units_active_on_hours and the functions cms_course_units_active_on_hours, course_activate_on_hours and
--    course_hours_complete are dropped: saving unit hours no longer activates a course. A course becomes active and Published only through
--    go-live once the whole setup wizard is done (course_go_live / course_go_live_check / course_go_live_after_classes, unchanged).
-- 2. AUR40226, activated by 20261207130000 with its setup unfinished (Draft and active since 20261207140000), goes back to inactive.
--    Only while it is still Draft with its setup unfinished.
-- AVETMISS impact: none.
begin;

drop trigger if exists cms_course_units_active_on_hours on public.cms_course_units;
drop function if exists public.cms_course_units_active_on_hours();
drop function if exists public.course_activate_on_hours(text);
drop function if exists public.course_hours_complete(text);

update public.cms_courses c set is_active = false
 where c.code = 'AUR40226' and c.is_active and c.status is distinct from 'Published' and not public.course_setup_complete(c.id);

commit;
