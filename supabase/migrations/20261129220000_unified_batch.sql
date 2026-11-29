-- PHASE 2b-1 (continuous enrolment): the unified Batch. One batch = delivery of ONE course unit. It is the existing table intake_batch_units extended in
-- place (no parallel table): batch_type (prerequisite | regular | catchup), course, optional parent cohort (batch_id may now be empty for an independent
-- prerequisite or catch-up batch), the master schedule occurrence a regular batch comes from (course_coe_units or course_voe_units), classroom, seats,
-- status and tenant. Delivery sessions reuse class_sessions through the new class_sessions.unit_batch_id. Actual delivery that differs from the master
-- is recorded in batch_delivery_deviations (never by editing the master). Existing rows keep working: they become `regular`, 13 of the 16 are linked to
-- their master occurrence, and the rest are reported by batch_unlinked_regular(). Existing writers (aXcelerate sync) are not blocked.
alter table public.intake_batch_units
 add column if not exists batch_type text not null default 'regular' check (batch_type in ('prerequisite', 'regular', 'catchup')),
 add column if not exists course_id text references public.cms_courses(id) on delete restrict,
 add column if not exists name text check (name is null or char_length(name) <= 120),
 add column if not exists coe_schedule_id uuid references public.course_coe_units(id) on delete restrict,
 add column if not exists voe_schedule_id uuid references public.course_voe_units(id) on delete restrict,
 add column if not exists classroom_id uuid references public.classrooms(id) on delete set null,
 add column if not exists capacity integer check (capacity is null or capacity between 1 and 1000),
 add column if not exists status text not null default 'open' check (status in ('planned', 'open', 'closed', 'cancelled')),
 add column if not exists tenant_id uuid;
alter table public.intake_batch_units alter column batch_id drop not null;

update public.intake_batch_units u set course_id = ci.course_id, tenant_id = c.tenant_id
 from public.intake_batches b join public.course_intakes ci on ci.id = b.intake_id join public.cms_courses c on c.id = ci.course_id
 where b.id = u.batch_id and u.course_id is null;

-- Link each legacy unit batch to the master occurrence with the same course, unit and dates (one batch per occurrence: the earliest).
with cand as (
 select distinct on (m.id) u.id as batch_unit, m.id as occurrence, ci.study_load
 from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id join public.course_intakes ci on ci.id = b.intake_id
 join public.course_voe_units m on m.course_id = u.course_id and m.unit_id = u.unit_id and m.start_date = u.start_date and m.end_date = u.end_date
 where ci.study_load = 'voe' order by m.id, u.created_at, u.id)
update public.intake_batch_units u set voe_schedule_id = cand.occurrence from cand where cand.batch_unit = u.id;
with cand as (
 select distinct on (m.id) u.id as batch_unit, m.id as occurrence
 from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id join public.course_intakes ci on ci.id = b.intake_id
 join public.course_coe_units m on m.course_id = u.course_id and m.unit_id = u.unit_id and m.start_date = u.start_date and m.end_date = u.end_date
 where ci.study_load = 'coe' order by m.id, u.created_at, u.id)
update public.intake_batch_units u set coe_schedule_id = cand.occurrence from cand where cand.batch_unit = u.id;

alter table public.intake_batch_units alter column course_id set not null;
alter table public.intake_batch_units add constraint intake_batch_units_one_calendar check (coe_schedule_id is null or voe_schedule_id is null);
alter table public.intake_batch_units add constraint intake_batch_units_only_regular_linked check (batch_type = 'regular' or (coe_schedule_id is null and voe_schedule_id is null));
create unique index if not exists intake_batch_units_coe_occurrence on public.intake_batch_units (coe_schedule_id) where coe_schedule_id is not null and status <> 'cancelled';
create unique index if not exists intake_batch_units_voe_occurrence on public.intake_batch_units (voe_schedule_id) where voe_schedule_id is not null and status <> 'cancelled';
create index if not exists intake_batch_units_course_idx on public.intake_batch_units (course_id, batch_type, start_date);
create index if not exists intake_batch_units_unit_idx on public.intake_batch_units (unit_id, status);

-- Delivery deviations: planned (master) against actual, recorded and auditable.
create table public.batch_delivery_deviations (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null references public.intake_batch_units(id) on delete restrict,
 kind text not null check (kind in ('dates_changed', 'session_cancelled', 'trainer_changed', 'room_changed', 'other')),
 planned_start date, planned_end date, actual_start date, actual_end date,
 note text check (note is null or char_length(note) <= 2000),
 tenant_id uuid,
 recorded_by uuid default auth.uid(),
 recorded_at timestamptz not null default now()
);
create index batch_delivery_deviations_batch_idx on public.batch_delivery_deviations (batch_id, recorded_at);
alter table public.batch_delivery_deviations enable row level security;
revoke all on table public.batch_delivery_deviations from anon, authenticated;
grant select on table public.batch_delivery_deviations to authenticated;
create policy batch_delivery_deviations_staff_read on public.batch_delivery_deviations for select to authenticated using (coalesce(public.cms_is_staff(), false));

create function public.intake_batch_units_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_parent_course text; v_unit_course text; v_tenant uuid; m_course text; m_unit text; m_start date; m_end date;
begin
 if new.batch_id is not null then
  select ci.course_id into v_parent_course from public.intake_batches b join public.course_intakes ci on ci.id = b.intake_id where b.id = new.batch_id;
  if new.course_id is null then new.course_id := v_parent_course;
  elsif new.course_id is distinct from v_parent_course then raise exception 'A batch must be in the course of its cohort.' using errcode = '23514'; end if;
 end if;
 select u.course_id into v_unit_course from public.cms_course_units u where u.id = new.unit_id;
 if v_unit_course is distinct from new.course_id then raise exception 'The unit does not belong to the batch''s course.' using errcode = '23514'; end if;
 select c.tenant_id into v_tenant from public.cms_courses c where c.id = new.course_id;
 new.tenant_id := v_tenant;
 if new.coe_schedule_id is not null then
  select m.course_id, m.unit_id, m.start_date, m.end_date into m_course, m_unit, m_start, m_end from public.course_coe_units m where m.id = new.coe_schedule_id;
 elsif new.voe_schedule_id is not null then
  select m.course_id, m.unit_id, m.start_date, m.end_date into m_course, m_unit, m_start, m_end from public.course_voe_units m where m.id = new.voe_schedule_id;
 end if;
 if m_course is not null then
  if m_course <> new.course_id or m_unit <> new.unit_id then raise exception 'The master schedule occurrence is for another course or unit.' using errcode = '23514'; end if;
  -- A new batch, or one newly linked, takes its dates from the occurrence; later changes are deviations, recorded below.
  if tg_op = 'INSERT' or new.coe_schedule_id is distinct from old.coe_schedule_id or new.voe_schedule_id is distinct from old.voe_schedule_id then
   new.start_date := m_start; new.end_date := m_end;
  end if;
 end if;
 return new;
end $$;
create trigger intake_batch_units_guard before insert or update on public.intake_batch_units for each row execute function public.intake_batch_units_guard();
revoke all on function public.intake_batch_units_guard() from public, anon, authenticated;

create function public.intake_batch_units_deviation() returns trigger
language plpgsql security definer set search_path = public as $$
declare m_start date; m_end date;
begin
 if new.coe_schedule_id is not null then select start_date, end_date into m_start, m_end from public.course_coe_units where id = new.coe_schedule_id;
 elsif new.voe_schedule_id is not null then select start_date, end_date into m_start, m_end from public.course_voe_units where id = new.voe_schedule_id; end if;
 if m_start is not null and (new.start_date <> m_start or new.end_date <> m_end) then
  insert into public.batch_delivery_deviations(batch_id, kind, planned_start, planned_end, actual_start, actual_end, tenant_id, note)
   values (new.id, 'dates_changed', m_start, m_end, new.start_date, new.end_date, new.tenant_id, 'Batch dates differ from the master timetable.');
 end if;
 return null;
end $$;
create trigger intake_batch_units_deviation after update of start_date, end_date on public.intake_batch_units for each row
 when (new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date) execute function public.intake_batch_units_deviation();
revoke all on function public.intake_batch_units_deviation() from public, anon, authenticated;

-- Delivery sessions of a unit batch reuse class_sessions.
alter table public.class_sessions add column if not exists unit_batch_id uuid references public.intake_batch_units(id) on delete restrict;
create index if not exists class_sessions_unit_batch_idx on public.class_sessions (unit_batch_id) where unit_batch_id is not null;

-- Legacy regular batches that are not linked to a master occurrence yet.
create function public.batch_unlinked_regular() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'courseId', u.course_id, 'unitId', u.unit_id, 'start', u.start_date, 'end', u.end_date) order by u.start_date)
  from public.intake_batch_units u where u.batch_type = 'regular' and u.status <> 'cancelled' and u.coe_schedule_id is null and u.voe_schedule_id is null), '[]'::jsonb);
end $$;
revoke all on function public.batch_unlinked_regular() from public, anon;
grant execute on function public.batch_unlinked_regular() to authenticated;
