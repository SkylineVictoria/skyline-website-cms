-- COHORT CONTAINERS (owner 2026-11-30: "a logical container which holds 3 batches, one regular, one prereq and one catch-up; when we create a cohort it
-- asks the start date and the cohort and the regular batch start the same day"). Owner choices: the Prerequisite batch runs alongside the Regular
-- batch from the same start date; the Catch-up batch is created empty and filled when needed; existing cohorts and batches stay as they are.
-- Built on the batches as they are now (ONFLY-BATCHES, COHORT-WEEK, COHORT-START): Regular = cohort_create (master calendar + the week booked under
-- Weekly class times); Prerequisite and Catch-up units have their own dates and weekly classes (as batch_onfly_create), but sit in the container's one
-- Prerequisite / Catch-up batch, a unit at a time.
-- (1) cohort_groups: the container (course, CoE / VoE, name, start date, seats). intake_batches.group_id: the container's batches, one live batch of
--     each type.
-- (2) cohort_group_create: the start date must be a unit start of the chosen master calendar; the Regular batch starts that day; the Prerequisite
--     and Catch-up batches are made empty on the same intake. One transaction.
-- (3) cohort_group_unit_add: a unit into the container's Prerequisite or Catch-up batch with its dates and weekly classes (the checks of
--     batch_onfly_create: a prerequisite batch only takes a prerequisite unit; term breaks skipped; the database's room / trainer clash checks apply).
-- (4) cohort_group_delete: removes a container nobody is in (each batch through cohort_delete, which refuses students, placements or attendance).
-- (5) cohort_change_start keeps a moved Regular batch in its container and moves the container's start with it.
-- (6) cohort_groups_overview: the containers with their batch ids for the Cohorts screen.

create table public.cohort_groups (
  id uuid primary key default gen_random_uuid(),
  course_id text not null references public.cms_courses(id),
  calendar text not null check (calendar in ('coe', 'voe')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  start_date date not null,
  capacity integer check (capacity is null or capacity between 1 and 1000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index cohort_groups_course on public.cohort_groups(course_id, start_date) where archived_at is null;
alter table public.cohort_groups enable row level security;
create policy cohort_groups_read on public.cohort_groups for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke all on public.cohort_groups from anon;
grant select on public.cohort_groups to authenticated;

alter table public.intake_batches add column group_id uuid references public.cohort_groups(id) on delete restrict;
comment on column public.intake_batches.group_id is 'The cohort container this batch belongs to (one live Regular, Prerequisite and Catch-up batch each); null for batches made before containers.';
create unique index intake_batches_group_type on public.intake_batches(group_id, cohort_type) where group_id is not null and archived_at is null;

-- (2) a container with its three batches
create function public.cohort_group_create(p_course text, p_calendar text, p_start date, p_name text, p_capacity integer default null,
  p_override_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_plan jsonb; v_group uuid; v_name text := nullif(btrim(coalesce(p_name, '')), ''); r jsonb; v_regular uuid; v_intake uuid; v_code text; v_ids uuid[] := '{}'; t text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create cohorts.' using errcode = '42501'; end if;
 if v_name is null then raise exception 'Give the cohort a name.' using errcode = '22023'; end if;
 if p_start is null or p_start < current_date then raise exception 'Choose a start date from today on.' using errcode = '22023'; end if;
 v_plan := public.cohort_plan(p_course, p_calendar, p_start, null);
 -- The cohort and its Regular batch start the same day: a unit start of the master calendar.
 if (v_plan->>'start')::date is distinct from p_start then
  raise exception 'Pick a start date from the % master calendar: the next unit start on or after % is %.', upper(p_calendar), to_char(p_start, 'DD Mon YYYY'),
   coalesce(to_char((v_plan->>'start')::date, 'DD Mon YYYY'), 'none') using errcode = '22023';
 end if;
 insert into public.cohort_groups(course_id, calendar, name, start_date, capacity) values (p_course, p_calendar, left(v_name, 120), p_start, p_capacity) returning id into v_group;
 r := public.cohort_create(p_course, p_calendar, p_start, null, left(v_name, 120), p_capacity, null, p_override_reason);
 v_regular := (r->>'cohortId')::uuid;
 update public.intake_batches set group_id = v_group where id = v_regular returning intake_id into v_intake;
 foreach t in array array['prerequisite', 'catch_up'] loop
  v_code := case t when 'prerequisite' then 'P' else 'K' end || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = t) + 1);
  while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id)
   values (v_intake, v_code, left(v_name || case t when 'prerequisite' then ' · Prerequisite' else ' · Catch-up' end, 120), p_capacity, p_course, t, p_calendar, 'planned', auth.uid(), v_group)
   returning array_append(v_ids, id) into v_ids;
 end loop;
 perform public.lms_audit('cohort_group_created', 'cohort_group', v_group::text, null, null,
   jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'regular', v_regular, 'prerequisite', v_ids[1], 'catchUp', v_ids[2]));
 return jsonb_build_object('groupId', v_group, 'regularId', v_regular, 'prerequisiteId', v_ids[1], 'catchUpId', v_ids[2], 'units', (r->>'units')::integer, 'start', p_start);
end $$;
revoke all on function public.cohort_group_create(text, text, date, text, integer, text) from public, anon;
grant execute on function public.cohort_group_create(text, text, date, text, integer, text) to authenticated;

-- (3) a unit into the container's Prerequisite or Catch-up batch
create function public.cohort_group_unit_add(p_group uuid, p_type text, p_unit text, p_start date, p_end date, p_week jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; b public.intake_batches; v_unit public.cms_course_units; w jsonb; v_first jsonb; v_ub uuid; v_n integer := 0; v_k integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohorts.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 if p_type not in ('prerequisite', 'catch_up') then raise exception 'Units are added to the Prerequisite or the Catch-up batch.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where group_id = g.id and cohort_type = p_type and archived_at is null for update;
 if b.id is null then raise exception 'This cohort has no % batch.', replace(p_type, '_', '-') using errcode = 'P0002'; end if;
 select * into v_unit from public.cms_course_units where id = p_unit and course_id = g.course_id and archived_at is null;
 if v_unit.id is null then raise exception 'Choose a unit of this course.' using errcode = '22023'; end if;
 -- A prerequisite batch teaches a prerequisite unit: one that another unit of the course needs first (owner, 2026-11-30; as batch_onfly_create).
 if p_type = 'prerequisite' and not exists (select 1 from public.unit_prerequisite_links l where l.prerequisite_unit_id = p_unit) then
  raise exception '% is not a prerequisite of any unit of this course. A prerequisite batch is for a prerequisite unit.', v_unit.code using errcode = '23514';
 end if;
 if exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.unit_id = p_unit and u.status <> 'cancelled') then
  raise exception '% is already in this batch.', v_unit.code using errcode = '22023';
 end if;
 if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose the start date and an end date on or after it.' using errcode = '22023'; end if;
 if p_start < current_date then raise exception 'The start date can''t be in the past.' using errcode = '22023'; end if;
 if p_end > p_start + 366 then raise exception 'A unit runs for a year at most.' using errcode = '22023'; end if;
 if jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class (day and times).' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce((w->>'weekday')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if (w->>'start') is null or (w->>'end') is null or (w->>'end')::time <= (w->>'start')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(w->>'type', 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'Class type must be theory, practical or assessment.' using errcode = '22023'; end if;
 end loop;
 v_first := p_week->0;
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort)
  values (b.id, p_unit, case p_type when 'prerequisite' then 'prerequisite' else 'catchup' end, g.course_id, p_start, p_end, b.capacity,
   nullif(v_first->>'trainerId', '')::uuid, nullif(v_first->>'roomId', '')::uuid, left(coalesce(b.name, b.code) || ' · ' || v_unit.code, 120),
   (select coalesce(max(sort), 0) + 1 from public.intake_batch_units where batch_id = b.id))
  returning id into v_ub;
 for w in select value from jsonb_array_elements(p_week) loop
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
   select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), p_unit, 'scheduled', nullif(w->>'roomId', '')::uuid, nullif(w->>'trainerId', '')::uuid, b.id, v_ub, b.intake_id
   from generate_series(p_start, p_end, interval '1 day') d
   where extract(isodow from d)::integer = (w->>'weekday')::integer
    and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id));
  get diagnostics v_k = row_count;
  v_n := v_n + v_k;
 end loop;
 if v_n = 0 then raise exception 'No class falls on those days between % and % (term breaks are skipped).', to_char(p_start, 'DD Mon YYYY'), to_char(p_end, 'DD Mon YYYY') using errcode = '22023'; end if;
 update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
 update public.intake_batches set start_date = least(coalesce(start_date, p_start), p_start), end_date = greatest(coalesce(end_date, p_end), p_end),
   room_id = coalesce(room_id, nullif(v_first->>'roomId', '')::uuid), default_trainer_id = coalesce(default_trainer_id, nullif(v_first->>'trainerId', '')::uuid),
   status = case when least(coalesce(start_date, p_start), p_start) <= current_date then 'running' else 'planned' end
  where id = b.id;
 perform public.lms_audit('cohort_group_unit_added', 'cohort', b.id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type, 'unit', p_unit, 'start', p_start, 'end', p_end, 'classes', v_n));
 return jsonb_build_object('cohortId', b.id, 'unitBatchId', v_ub, 'unit', v_unit.code, 'classes', v_n);
end $$;
revoke all on function public.cohort_group_unit_add(uuid, text, text, date, date, jsonb) from public, anon;
grant execute on function public.cohort_group_unit_add(uuid, text, text, date, date, jsonb) to authenticated;

-- (4) remove a container nobody is in
create function public.cohort_group_delete(p_group uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; v uuid; v_n integer := 0;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can remove cohorts.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null for update;
 if g.id is null then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 for v in select id from public.intake_batches where group_id = g.id and archived_at is null loop
  perform public.cohort_delete(v); v_n := v_n + 1;
 end loop;
 update public.cohort_groups set archived_at = now() where id = g.id;
 perform public.lms_audit('cohort_group_removed', 'cohort_group', g.id::text, null, null, jsonb_build_object('batches', v_n));
 return jsonb_build_object('removed', true, 'batches', v_n);
end $$;
revoke all on function public.cohort_group_delete(uuid) from public, anon;
grant execute on function public.cohort_group_delete(uuid) to authenticated;

-- (5) a moved Regular batch stays in its container, and the container starts with it
create or replace function public.cohort_change_start(p_cohort uuid, p_start date, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.intake_batches%rowtype; v_course text; v_calendar text; v_out jsonb; v_new public.intake_batches%rowtype;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a cohort.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_cohort and archived_at is null;
 if b.id is null then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 if b.cohort_type <> 'regular' then raise exception 'Only a regular cohort follows the master calendar; change a prerequisite or catch-up batch by making a new one.' using errcode = '22023'; end if;
 if p_start is null or p_start < current_date then raise exception 'Choose a start date from today on.' using errcode = '22023'; end if;
 select coalesce(b.course_id, ci.course_id), lower(coalesce(b.calendar, ci.study_load, 'coe')) into v_course, v_calendar from public.course_intakes ci where ci.id = b.intake_id;
 if v_course is null then raise exception 'The cohort has no course.' using errcode = '22023'; end if;
 perform public.cohort_delete(b.id);
 v_out := public.cohort_create(v_course, v_calendar, p_start, null, coalesce(b.name, b.code), b.capacity, b.default_trainer_id, p_reason);
 if b.group_id is not null then
  update public.intake_batches set group_id = b.group_id where id = (v_out->>'cohortId')::uuid returning * into v_new;
  update public.cohort_groups set start_date = v_new.start_date where id = b.group_id;
 end if;
 perform public.lms_audit('cohort_start_changed', 'cohort', (v_out->>'cohortId'), null, null, jsonb_build_object('from', b.id, 'oldStart', b.start_date, 'start', p_start, 'group', b.group_id));
 return v_out;
end $$;

-- (6) containers for the Cohorts screen
create function public.cohort_groups_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'courseId', g.course_id, 'calendar', g.calendar, 'name', g.name, 'start', g.start_date, 'capacity', g.capacity,
   'batches', coalesce((select jsonb_object_agg(b.cohort_type, b.id) from public.intake_batches b where b.group_id = g.id and b.archived_at is null), '{}'::jsonb))
   order by g.start_date, g.name)
  from public.cohort_groups g where g.archived_at is null), '[]'::jsonb);
end $$;
revoke all on function public.cohort_groups_overview() from public, anon;
grant execute on function public.cohort_groups_overview() to authenticated;
