-- PHASE 2b-2 (continuous enrolment): the authoritative student-to-batch allocation, and creating / generating unit batches.
-- batch_allocations links an enrolment and a course unit to ONE unit batch (intake_batch_units). Database guards: the batch must be that unit, in the
-- enrolment's course and tenant; no second active allocation for the same enrolment and unit; the batch must be open; the student's enrolment must be
-- active; seats are respected (the batch row is locked while counting, so two requests at once cannot overbook) unless an authorised override is
-- recorded; no overlapping dated sessions with the student's other active batches. History is kept: an allocation is released, never deleted.
-- Phase 3 backfills this table from batch_students / lms_unit_students; until then nothing else writes to it (the old allocation paths keep working).
create table public.batch_allocations (
 id uuid primary key default gen_random_uuid(),
 enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
 unit_id text not null references public.cms_course_units(id) on delete restrict,
 batch_id uuid not null references public.intake_batch_units(id) on delete restrict,
 allocated_at timestamptz not null default now(),
 allocated_by uuid default auth.uid(),
 allocation_status text not null default 'active' check (allocation_status in ('active', 'suspended', 'completed', 'released', 'cancelled')),
 allocation_reason text check (allocation_reason is null or char_length(allocation_reason) <= 500),
 released_at timestamptz,
 capacity_override boolean not null default false,
 capacity_override_by uuid,
 tenant_id uuid,
 constraint batch_allocations_released_complete check (allocation_status not in ('released', 'cancelled') or released_at is not null),
 constraint batch_allocations_override_actor check (not capacity_override or capacity_override_by is not null)
);
create unique index batch_allocations_one_open on public.batch_allocations (enrolment_id, unit_id) where allocation_status in ('active', 'suspended');
create index batch_allocations_batch_idx on public.batch_allocations (batch_id, allocation_status);
create index batch_allocations_enrolment_idx on public.batch_allocations (enrolment_id);
alter table public.batch_allocations enable row level security;
revoke all on table public.batch_allocations from anon, authenticated;
grant select on table public.batch_allocations to authenticated;
create policy batch_allocations_staff_read on public.batch_allocations for select to authenticated using (coalesce(public.cms_is_staff(), false));

-- Sessions of this batch against the sessions of the student's other active batches.
create function public.batch_allocation_clash(p_enrolment uuid, p_batch uuid, p_exclude uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (
  select 1 from public.class_sessions a join public.class_sessions b on b.session_date = a.session_date and a.start_time < b.end_time and b.start_time < a.end_time
  where a.unit_batch_id = p_batch and a.status <> 'cancelled' and b.status <> 'cancelled' and b.unit_batch_id <> p_batch
    and b.unit_batch_id in (select x.batch_id from public.batch_allocations x where x.enrolment_id = p_enrolment and x.allocation_status = 'active' and x.id is distinct from p_exclude));
$$;
revoke all on function public.batch_allocation_clash(uuid, uuid, uuid) from public, anon, authenticated;

create function public.batch_allocations_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare b record; e record; v_live integer;
begin
 if tg_op = 'DELETE' then raise exception 'A batch allocation is history and cannot be deleted. Release it instead.' using errcode = '23503'; end if;
 select u.unit_id, u.course_id, u.tenant_id, u.capacity, u.status into b from public.intake_batch_units u where u.id = new.batch_id for update;
 if b.unit_id is distinct from new.unit_id then raise exception 'The batch is for a different unit.' using errcode = '23514'; end if;
 select en.course_id, en.tenant_id, en.status into e from public.intake_enrolments en where en.id = new.enrolment_id;
 if e.course_id is distinct from b.course_id then raise exception 'The student is enrolled in a different course from the batch.' using errcode = '23514'; end if;
 if e.tenant_id is distinct from b.tenant_id then raise exception 'The student and the batch belong to different tenants.' using errcode = '23514'; end if;
 new.tenant_id := b.tenant_id;
 if new.allocation_status in ('active', 'suspended')
    and (tg_op = 'INSERT' or old.allocation_status not in ('active', 'suspended') or old.batch_id <> new.batch_id) then
  if b.status not in ('planned', 'open') then raise exception 'This batch is not open for allocation.' using errcode = '23514'; end if;
  if new.allocation_status = 'active' then
   if e.status not in ('tentative', 'active') then raise exception 'Only an active enrolment can be allocated to a batch.' using errcode = '23514'; end if;
   if b.capacity is not null and not new.capacity_override then
    select count(*) into v_live from public.batch_allocations x where x.batch_id = new.batch_id and x.allocation_status = 'active' and x.id is distinct from new.id;
    if v_live >= b.capacity then raise exception 'This batch is full (% seats).', b.capacity using errcode = '23514'; end if;
   end if;
   if public.batch_allocation_clash(new.enrolment_id, new.batch_id, new.id) then
    raise exception 'The student already has a class at the same time in another batch.' using errcode = '23P01';
   end if;
  end if;
 end if;
 return new;
end $$;
create trigger batch_allocations_guard before insert or update on public.batch_allocations for each row execute function public.batch_allocations_guard();
create trigger batch_allocations_no_delete before delete on public.batch_allocations for each row execute function public.batch_allocations_guard();
revoke all on function public.batch_allocations_guard() from public, anon, authenticated;

-- Create a prerequisite, catch-up or regular batch for one unit (RTO Manager). A regular batch needs its master occurrence and takes its dates.
create function public.batch_create(p_unit text, p_type text, p_start date default null, p_end date default null, p_trainer uuid default null, p_classroom uuid default null,
  p_capacity integer default null, p_name text default null, p_calendar text default null, p_occurrence uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_course text; v public.intake_batch_units;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can create a batch.' using errcode = '42501'; end if;
 select course_id into v_course from public.cms_course_units where id = p_unit;
 if v_course is null then raise exception 'Unit not found.' using errcode = 'P0002'; end if;
 if p_type not in ('prerequisite', 'regular', 'catchup') then raise exception 'The batch type must be prerequisite, regular or catchup.' using errcode = '22023'; end if;
 if p_type = 'regular' then
  if p_calendar not in ('coe', 'voe') or p_occurrence is null then raise exception 'A regular batch comes from a master timetable occurrence: choose CoE or VoE and the occurrence.' using errcode = '22023'; end if;
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, trainer_id, classroom_id, capacity, name, coe_schedule_id, voe_schedule_id)
   values (p_unit, 'regular', v_course, coalesce(p_start, current_date), coalesce(p_end, current_date), p_trainer, p_classroom, p_capacity, p_name,
     case when p_calendar = 'coe' then p_occurrence end, case when p_calendar = 'voe' then p_occurrence end) returning * into v;
 else
  if p_start is null or p_end is null then raise exception 'Choose the start and end dates.' using errcode = '22023'; end if;
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, trainer_id, classroom_id, capacity, name)
   values (p_unit, p_type, v_course, p_start, p_end, p_trainer, p_classroom, p_capacity, p_name) returning * into v;
 end if;
 return to_jsonb(v);
end $$;

-- Idempotent generation of the regular batches of the coming months from a course's master calendar. Safe to repeat: an occurrence that already has a
-- batch is skipped. Seats come from the Business Rule lms.batch_default_capacity, the horizon from lms.batch_generation_horizon_months.
create function public.batch_generate_regular(p_course text, p_calendar text, p_months integer default null) returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer; v_horizon integer := coalesce(p_months, public.rule_int('lms.batch_generation_horizon_months', 12)); v_cap integer := public.rule_int('lms.batch_default_capacity', 20);
 v_from date := public.course_intake_today(); v_to date;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can generate batches.' using errcode = '42501'; end if;
 if p_calendar not in ('coe', 'voe') then raise exception 'The calendar must be coe or voe.' using errcode = '22023'; end if;
 v_to := (v_from + make_interval(months => v_horizon))::date;
 if p_calendar = 'coe' then
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity, name, coe_schedule_id)
   select m.unit_id, 'regular', m.course_id, m.start_date, m.end_date, v_cap, (select u.code from public.cms_course_units u where u.id = m.unit_id) || ' · ' || to_char(m.start_date, 'DD Mon YYYY'), m.id
   from public.course_coe_units m where m.course_id = p_course and m.start_date between v_from and v_to
    and not exists (select 1 from public.intake_batch_units x where x.coe_schedule_id = m.id and x.status <> 'cancelled')
   on conflict do nothing;
 else
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity, name, voe_schedule_id)
   select m.unit_id, 'regular', m.course_id, m.start_date, m.end_date, v_cap, (select u.code from public.cms_course_units u where u.id = m.unit_id) || ' · ' || to_char(m.start_date, 'DD Mon YYYY'), m.id
   from public.course_voe_units m where m.course_id = p_course and m.start_date between v_from and v_to
    and not exists (select 1 from public.intake_batch_units x where x.voe_schedule_id = m.id and x.status <> 'cancelled')
   on conflict do nothing;
 end if;
 get diagnostics v_n = row_count;
 return v_n;
end $$;

create function public.batch_allocate(p_enrolment uuid, p_batch uuid, p_reason text default null, p_override boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.batch_allocations; v_unit text;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can allocate a student to a batch.' using errcode = '42501'; end if;
 select unit_id into v_unit from public.intake_batch_units where id = p_batch;
 if v_unit is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason, capacity_override, capacity_override_by)
  values (p_enrolment, v_unit, p_batch, p_reason, coalesce(p_override, false), case when p_override then auth.uid() end) returning * into v;
 return to_jsonb(v);
end $$;
create function public.batch_release(p_allocation uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.batch_allocations;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can release a batch allocation.' using errcode = '42501'; end if;
 update public.batch_allocations set allocation_status = 'released', released_at = now(), allocation_reason = coalesce(p_reason, allocation_reason)
  where id = p_allocation and allocation_status in ('active', 'suspended') returning * into v;
 if not found then raise exception 'Only an active or suspended allocation can be released.' using errcode = '22023'; end if;
 return to_jsonb(v);
end $$;
revoke all on function public.batch_create(text, text, date, date, uuid, uuid, integer, text, text, uuid), public.batch_generate_regular(text, text, integer),
 public.batch_allocate(uuid, uuid, text, boolean), public.batch_release(uuid, text) from public, anon;
grant execute on function public.batch_create(text, text, date, date, uuid, uuid, integer, text, text, uuid), public.batch_generate_regular(text, text, integer),
 public.batch_allocate(uuid, uuid, text, boolean), public.batch_release(uuid, text) to authenticated;
