-- INTAKE-NAME-LIVE-ONLY (owner 2026-12-03, hosted e2e 4.3 finding): the "no two intakes of a course with the same name" index
-- (20261119184213) also counted archived intakes, so an intake could not be made again under the name of an archived one, and the
-- refusal showed as the generic error. Now only live (unarchived) intakes count, and a duplicate among them is refused in words.
--  * course_intakes_name_no_duplicate: unique (course, name) over unarchived intakes only.
--  * course_intakes_name_check (before insert / update of name, course or archived_at): 'This course already has an intake named "..."'
--    (23505), so the screen shows the reason instead of a raw constraint name.
-- No data is changed.
begin;

drop index if exists public.course_intakes_name_no_duplicate;
-- rule-policy: technical intake-name-live-only INTAKE-NAME-LIVE-ONLY (owner 2026-12-03): live intake names are unique per course; archived ones do not count; no configurable value.
create unique index course_intakes_name_no_duplicate on public.course_intakes (course_id, lower(btrim(name)))
  where coalesce(btrim(name), '') <> '' and archived_at is null;

create or replace function public.course_intakes_name_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.archived_at is null and coalesce(btrim(new.name), '') <> '' and exists (
    select 1 from public.course_intakes i
     where i.course_id = new.course_id and i.id <> new.id and i.archived_at is null
       and lower(btrim(i.name)) = lower(btrim(new.name))) then
    raise exception 'This course already has an intake named "%". Choose another name.', btrim(new.name) using errcode = '23505';
  end if;
  return new;
end $$;

drop trigger if exists course_intakes_name_check on public.course_intakes;
create trigger course_intakes_name_check before insert or update of name, course_id, archived_at on public.course_intakes
  for each row execute function public.course_intakes_name_check();

commit;
