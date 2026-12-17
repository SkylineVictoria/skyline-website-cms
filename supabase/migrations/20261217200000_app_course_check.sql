-- APP-COURSE-CHECK (owner 2026-12-17): an application course is always an existing course (cms_courses.id), whatever saves it and whether
-- or not the application has an organisation (tenant). The (course_id, tenant_id) foreign key is skipped while tenant_id is null (every
-- hosted application in single-tenant mode), and portal_save_draft_v2 stored the sent courseId unchecked then; a slug or an unknown value
-- left the offer letter's tuition at $0 (OFFER-TUITION-SLUG). Checked on insert and when the course changes; rows already stored are not
-- re-checked or changed. Covers portal_save_draft_v2, the direct table insert of the Agency Portal, the assistant, the admin direct
-- application / re-add to intake and both aXcelerate imports (they all write through this table).
-- No AVETMISS data changed (the course link only; course codes are checked by their own guards).
-- rules-register: fixedRules.ts APP-COURSE-CHECK

create or replace function skyline_private.application_course_exists()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- rule-policy: technical app-course-check 2026-12-17 owner (APP-COURSE-CHECK): an application course must be an existing course id; no configurable value.
  if tg_op = 'UPDATE' and new.course_id is not distinct from old.course_id then return new; end if;
  if new.course_id is null or not exists (select 1 from public.cms_courses c where c.id = new.course_id) then
    raise exception 'This course no longer exists. Choose another course.' using errcode = '23503';
  end if;
  return new;
end $$;

revoke all on function skyline_private.application_course_exists() from public, anon, authenticated;

-- After the access check (row triggers fire in name order: ... portal_course_command_only < portal_course_exists < tenant_bind ...),
-- so a writer who may not change the courses is still told that first.
drop trigger if exists portal_course_exists on public.enrollment_application_courses;
create trigger portal_course_exists before insert or update of course_id on public.enrollment_application_courses
  for each row execute function skyline_private.application_course_exists();
