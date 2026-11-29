-- PHASE 2a-2 (continuous enrolment): an enrolment belongs to a course directly. intake_enrolments gets course_id and tenant_id (filled from its
-- intake, kept consistent by a trigger) and the planned / actual / original / expected date columns of the target model (planned and expected
-- start and end copy the existing course dates; nothing existing changes). Additive: no function or screen needs to change.
alter table public.intake_enrolments
 add column if not exists course_id text references public.cms_courses(id) on delete restrict,
 add column if not exists tenant_id uuid,
 add column if not exists planned_start_date date,
 add column if not exists actual_start_date date,
 add column if not exists original_end_date date,
 add column if not exists expected_end_date date,
 add column if not exists voe_document_id uuid references public.enrollment_coe_documents(id) on delete set null;

update public.intake_enrolments e set
  course_id = ci.course_id,
  tenant_id = c.tenant_id,
  planned_start_date = coalesce(e.planned_start_date, e.course_start_date),
  original_end_date = coalesce(e.original_end_date, e.course_end_date),
  expected_end_date = coalesce(e.expected_end_date, e.course_end_date)
 from public.course_intakes ci join public.cms_courses c on c.id = ci.course_id
 where ci.id = e.intake_id and e.course_id is null;

alter table public.intake_enrolments alter column course_id set not null;
alter table public.intake_enrolments add constraint intake_enrolments_expected_dates check (expected_end_date is null or planned_start_date is null or expected_end_date >= planned_start_date);
create index if not exists intake_enrolments_course_idx on public.intake_enrolments (course_id);
create index if not exists intake_enrolments_student_course_idx on public.intake_enrolments (student_id, course_id);

create function public.intake_enrolments_course_fill() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_course text; v_tenant uuid;
begin
 if new.intake_id is not null then
  select ci.course_id, c.tenant_id into v_course, v_tenant from public.course_intakes ci join public.cms_courses c on c.id = ci.course_id where ci.id = new.intake_id;
  if new.course_id is null then new.course_id := v_course;
  elsif new.course_id <> v_course then raise exception 'The enrolment''s course must be the course of its intake.' using errcode = '23514'; end if;
  new.tenant_id := coalesce(new.tenant_id, v_tenant);
 elsif new.course_id is not null and new.tenant_id is null then
  select c.tenant_id into new.tenant_id from public.cms_courses c where c.id = new.course_id;
 end if;
 return new;
end $$;
create trigger a0_enrolment_course before insert or update of intake_id, course_id on public.intake_enrolments for each row execute function public.intake_enrolments_course_fill();
revoke all on function public.intake_enrolments_course_fill() from public, anon, authenticated;
