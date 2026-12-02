-- PARALLEL-BATCHES (owner, 2026-12-02: "allow me to create a second Regular batch inheriting the master calendar when the room of the batch
-- is full; always show Allowed / Filled; same for the PreReq batch"). Owner's choices: seats per batch, the room's capacity as default;
-- a new student joins the first batch with a free seat automatically; the second batch keeps the first batch's class days and units, with
-- its own room, times and trainer.
-- (1) intake_batches.parallel_of: a parallel Regular / PreReq batch points to the intake's first batch of that kind (its source). It has no
--     group_id of its own, so every "the intake's Regular / PreReq batch" lookup keeps finding the source.
-- (2) batch_week_times: a parallel batch's own week (its n-th class of each day: time, kind, room, trainer).
-- (3) parallel_batch_mirror: its classes mirror the source's classes from a date on (same day, same unit, its n-th class of the day), in its
--     own room and times; parallel_batch_add makes one; intake_roll_forward mirrors new cycles; batch_week_get / batch_week_save show and
--     change its own week (same days and number of classes as the source).
-- (4) Seats: batch_seats (Allowed = the batch's seats, else its room's capacity; Filled = students in it), batch_set_seats, batch_with_seat.
--     intake_enrol_student puts a new student in the first Regular batch (source, then parallels) with a free seat, and cohort_add_member
--     the first PreReq batch with a free seat; all full is refused with the reason.
-- (5) cohort_groups_overview lists each intake side's parallel batches.
-- Nothing reportable changes: parallel_of has a foreign key; batch_week_times holds no AVETMISS data.

alter table public.intake_batches add column if not exists parallel_of uuid references public.intake_batches(id);
comment on column public.intake_batches.parallel_of is 'PARALLEL-BATCHES: the intake''s first Regular / PreReq batch this parallel batch mirrors (null for the first one).';
create index if not exists intake_batches_parallel_of on public.intake_batches(parallel_of) where parallel_of is not null;

create table if not exists public.batch_week_times (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null references public.intake_batches(id) on delete cascade,
 weekday integer not null check (weekday between 1 and 7),
 place integer not null check (place between 1 and 10),
 start_time time not null,
 end_time time not null,
 session_type text not null default 'theory' check (session_type in ('theory', 'practical', 'assessment')),
 room_id uuid references public.classrooms(id) on delete set null,
 trainer_id uuid,
 created_at timestamptz not null default now(),
 check (end_time > start_time),
 unique (batch_id, weekday, place)
);
comment on table public.batch_week_times is 'PARALLEL-BATCHES: a parallel batch''s own week: its n-th class of each day (time, kind, room, trainer).';
alter table public.batch_week_times enable row level security;
create policy batch_week_times_staff_read on public.batch_week_times for select to authenticated using (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false));
grant select on public.batch_week_times to authenticated;
select public.admin_view_attach('public.batch_week_times'); -- VIEW-AS-GUARD: writes made in Switch view are logged

-- (4) seats
create or replace function public.batch_allowed(p_batch uuid) returns integer
language sql stable security definer set search_path = public as $$
 select coalesce(b.capacity, (select r.capacity from public.classrooms r where r.id = b.room_id)) from public.intake_batches b where b.id = p_batch;
$$;
create or replace function public.batch_filled(p_batch uuid) returns integer
language sql stable security definer set search_path = public as $$
 select count(distinct x.enrolment_id)::integer from (
  select m.enrolment_id from public.batch_students m where m.batch_id = p_batch and m.archived_at is null
  union select a.enrolment_id from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = p_batch and a.allocation_status in ('active', 'suspended')) x;
$$;
revoke all on function public.batch_allowed(uuid) from public, anon, authenticated;
revoke all on function public.batch_filled(uuid) from public, anon, authenticated;

create or replace function public.batch_seats(p_batches uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_object_agg(b.id, jsonb_build_object('allowed', public.batch_allowed(b.id), 'filled', public.batch_filled(b.id), 'seats', b.capacity,
   'room', (select r.capacity from public.classrooms r where r.id = b.room_id), 'parallelOf', b.parallel_of))
  from public.intake_batches b where b.id = any(coalesce(p_batches, '{}'))), '{}'::jsonb);
end $$;
revoke all on function public.batch_seats(uuid[]) from public, anon;
grant execute on function public.batch_seats(uuid[]) to authenticated;

create or replace function public.batch_set_seats(p_batch uuid, p_seats integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s seats.' using errcode = '42501'; end if;
 if p_seats is not null and (p_seats < 1 or p_seats > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_seats is not null and p_seats < public.batch_filled(b.id) then
  raise exception '% students are already in this batch: seats can''t be fewer.', public.batch_filled(b.id) using errcode = '23514';
 end if;
 perform set_config('lms.master_sync', 'on', true);
 update public.intake_batches set capacity = p_seats where id = b.id;
 perform public.lms_audit('batch_seats_set', 'intake_batch', b.id::text, null, null, jsonb_build_object('from', b.capacity, 'to', p_seats));
 return jsonb_build_object('batchId', b.id, 'allowed', public.batch_allowed(b.id), 'filled', public.batch_filled(b.id));
end $$;
revoke all on function public.batch_set_seats(uuid, integer) from public, anon;
grant execute on function public.batch_set_seats(uuid, integer) to authenticated;

-- the first of a source batch and its parallels (active) with a free seat; null when all are full
create or replace function public.batch_with_seat(p_source uuid) returns uuid
language sql stable security definer set search_path = public as $$
 select x.id from public.intake_batches x
 where (x.id = p_source or x.parallel_of = p_source) and x.archived_at is null and coalesce(x.is_active, true)
   and (public.batch_allowed(x.id) is null or public.batch_filled(x.id) < public.batch_allowed(x.id))
 order by (x.id = p_source) desc, x.created_at limit 1;
$$;
revoke all on function public.batch_with_seat(uuid) from public, anon, authenticated;

-- (3) a parallel batch's classes mirror its source's from p_from on
create or replace function public.parallel_batch_mirror(p_batch uuid, p_from date) returns integer
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; s public.intake_batches; v_n integer; v_first record; v_sync text := coalesce(current_setting('lms.master_sync', true), '');
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.parallel_of is null then raise exception 'Parallel batch not found.' using errcode = 'P0002'; end if;
 select * into s from public.intake_batches where id = b.parallel_of;
 select * into v_first from public.batch_week_times where batch_id = b.id order by weekday, place limit 1;
 perform set_config('lms.master_sync', 'on', true);
 -- the source's unit runs it does not have yet
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
 select b.id, u.unit_id, u.batch_type, u.course_id, u.start_date, u.end_date, b.capacity, v_first.trainer_id, v_first.room_id,
   left(coalesce(b.name, b.code) || ' · ' || coalesce(cu.code, '') || coalesce(' · cycle ' || u.cycle, ''), 120), u.sort, u.cycle
 from public.intake_batch_units u left join public.cms_course_units cu on cu.id = u.unit_id
 where u.batch_id = s.id and u.status <> 'cancelled' and u.end_date >= p_from
   and not exists (select 1 from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = u.unit_id and x.start_date = u.start_date);
 -- its planned classes from p_from on are laid out again (hand-changed and cancelled ones stay)
 delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= p_from and c.status = 'scheduled' and not coalesce(c.is_manual, false);
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
 select q.session_date, w.start_time, w.end_time, w.session_type, q.unit_id, 'scheduled', w.room_id, w.trainer_id, b.id, nu.id, b.intake_id
 from (select c.session_date, c.unit_id, c.unit_batch_id, row_number() over (partition by c.session_date order by c.start_time) as place
         from public.class_sessions c where c.batch_id = s.id and c.status <> 'cancelled') q
 join public.intake_batch_units su on su.id = q.unit_batch_id
 join public.intake_batch_units nu on nu.batch_id = b.id and nu.unit_id = su.unit_id and nu.start_date = su.start_date and nu.status <> 'cancelled'
 join public.batch_week_times w on w.batch_id = b.id and w.weekday = extract(isodow from q.session_date)::integer and w.place = q.place
 where q.session_date >= p_from
   and not exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = q.session_date and o.start_time < w.end_time and w.start_time < o.end_time);
 get diagnostics v_n = row_count;
 update public.intake_batch_units x set sessions = (select count(*) from public.class_sessions c where c.unit_batch_id = x.id and c.status <> 'cancelled') where x.batch_id = b.id;
 update public.intake_batches x set start_date = coalesce((select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'), x.start_date),
   end_date = coalesce((select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'), x.end_date) where x.id = b.id;
 perform set_config('lms.master_sync', v_sync, true);
 return v_n;
end $$;
revoke all on function public.parallel_batch_mirror(uuid, date) from public, anon, authenticated;

-- the source's class days: how many classes each weekday has from p_from on (its n-th class of the day)
create or replace function public.parallel_source_days(p_source uuid, p_from date) returns table(weekday integer, places integer)
language sql stable security definer set search_path = public as $$
 select extract(isodow from q.session_date)::integer, max(q.place)::integer from (
  select c.session_date, row_number() over (partition by c.session_date order by c.start_time) as place
  from public.class_sessions c where c.batch_id = p_source and c.status <> 'cancelled' and c.session_date >= p_from) q group by 1 order by 1;
$$;
revoke all on function public.parallel_source_days(uuid, date) from public, anon, authenticated;

-- a parallel week: checked, then stored with each class's place in its day
create or replace function public.parallel_week_check(p_source uuid, p_week jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare w jsonb; v_need text; v_have text;
begin
 if jsonb_typeof(p_week) is distinct from 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add the batch''s classes (day and times).' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce(nullif(w->>'weekday', '')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if nullif(w->>'startTime', '') is null or nullif(w->>'endTime', '') is null or (w->>'endTime')::time <= (w->>'startTime')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(nullif(w->>'type', ''), 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'A class is theory, practical or assessment.' using errcode = '22023'; end if;
  if nullif(w->>'roomId', '') is null or nullif(w->>'trainerId', '') is null then raise exception 'Each class needs a room and a trainer.' using errcode = '22023'; end if;
 end loop;
 if exists (select 1 from jsonb_array_elements(p_week) with ordinality a(x, i) join jsonb_array_elements(p_week) with ordinality o(y, k) on o.k > a.i
   where (a.x->>'weekday') = (o.y->>'weekday') and (a.x->>'startTime')::time < (o.y->>'endTime')::time and (o.y->>'startTime')::time < (a.x->>'endTime')::time) then
  raise exception 'Two classes overlap on the same day.' using errcode = '22023';
 end if;
 select string_agg((array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[d.weekday] || ' ' || d.places, ', ' order by d.weekday) into v_need from public.parallel_source_days(p_source, current_date + 1) d;
 if v_need is null then raise exception 'The first batch has no classes ahead to follow.' using errcode = '22023'; end if;
 select string_agg((array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[z.wd] || ' ' || z.n, ', ' order by z.wd) into v_have
 from (select (x->>'weekday')::integer wd, count(*) n from jsonb_array_elements(p_week) x group by 1) z;
 if v_have is distinct from v_need then
  raise exception 'This batch keeps the first batch''s class days: % (classes per day). Change its times, rooms and trainers only.', v_need using errcode = '22023';
 end if;
end $$;
revoke all on function public.parallel_week_check(uuid, jsonb) from public, anon, authenticated;

create or replace function public.parallel_week_store(p_batch uuid, p_week jsonb) returns void
language sql security definer set search_path = public as $$
 delete from public.batch_week_times where batch_id = p_batch;
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, session_type, room_id, trainer_id)
 select p_batch, (x->>'weekday')::integer, row_number() over (partition by (x->>'weekday')::integer order by (x->>'startTime')::time)::integer,
   (x->>'startTime')::time, (x->>'endTime')::time, coalesce(nullif(x->>'type', ''), 'theory'), (x->>'roomId')::uuid, (x->>'trainerId')::uuid
 from jsonb_array_elements(p_week) x;
$$;
revoke all on function public.parallel_week_store(uuid, jsonb) from public, anon, authenticated;

create or replace function public.parallel_batch_add(p_group uuid, p_type text, p_name text, p_seats integer, p_week jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; s public.intake_batches; b public.intake_batches; v_code text; v_n integer; v_name text := btrim(coalesce(p_name, ''));
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can add a batch.' using errcode = '42501'; end if;
 if p_type not in ('regular', 'prerequisite') then raise exception 'A parallel batch is Regular or PreReq.' using errcode = '22023'; end if;
 if v_name = '' then raise exception 'Give the batch a name.' using errcode = '22023'; end if;
 if length(v_name) > 120 then raise exception 'A batch name is at most 120 characters.' using errcode = '22023'; end if;
 if p_seats is not null and (p_seats < 1 or p_seats > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into s from public.intake_batches where group_id = g.id and cohort_type = p_type and archived_at is null order by start_date, created_at limit 1;
 if s.id is null then raise exception 'This intake has no % batch to follow yet.', case when p_type = 'regular' then 'Regular' else 'PreReq' end using errcode = '22023'; end if;
 perform public.parallel_week_check(s.id, p_week);
 v_code := s.code || '-' || ((select count(*) from public.intake_batches x where x.parallel_of = s.id) + 2);
 while exists (select 1 from public.intake_batches x where x.intake_id = s.intake_id and lower(x.code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batches(intake_id, code, name, room_id, capacity, default_trainer_id, course_id, cohort_type, calendar, start_date, end_date, status, parallel_of, updated_by)
 values (s.intake_id, v_code, v_name, ((p_week->0)->>'roomId')::uuid, p_seats, ((p_week->0)->>'trainerId')::uuid, coalesce(s.course_id, g.course_id), s.cohort_type,
   coalesce(s.calendar, g.calendar), current_date + 1, s.end_date, 'planned', s.id, auth.uid())
 returning * into b;
 perform public.parallel_week_store(b.id, p_week);
 v_n := public.parallel_batch_mirror(b.id, current_date + 1);
 update public.intake_batches set status = case when start_date <= current_date then 'running' else 'planned' end where id = b.id;
 perform public.lms_audit('parallel_batch_added', 'intake_batch', b.id::text, null, null, jsonb_build_object('source', s.id, 'group', g.id, 'type', p_type, 'classes', v_n, 'seats', p_seats));
 return jsonb_build_object('batchId', b.id, 'name', v_name, 'classes', v_n, 'source', s.id);
end $$;
revoke all on function public.parallel_batch_add(uuid, text, text, integer, jsonb) from public, anon;
grant execute on function public.parallel_batch_add(uuid, text, text, integer, jsonb) to authenticated;

-- patches of existing functions (anchors checked once each)
do $p$
declare d text; a text; n integer;
begin
 -- batch_week_get: a parallel batch shows its own week
 d := pg_get_functiondef('public.batch_week_get(uuid)'::regprocedure);
 a := E' select * into g from public.cohort_groups where id = b.group_id;\n if b.cohort_type = ''regular'' and g.id is not null then';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_week_get anchor: %', n; end if;
 d := replace(d, a, $r$ if b.parallel_of is not null then -- PARALLEL-BATCHES: its own week
  return jsonb_build_object('batchId', b.id, 'type', b.cohort_type, 'editable', true, 'parallel', true, 'active', coalesce(b.is_active, true), 'calendar', b.calendar,
   'source', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = b.parallel_of),
   'sessions', coalesce((select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'startTime', to_char(t.start_time, 'HH24:MI'), 'endTime', to_char(t.end_time, 'HH24:MI'),
       'type', t.session_type, 'roomId', t.room_id, 'room', concat_ws(' · ', r.name, lo.name), 'trainerId', t.trainer_id,
       'trainer', nullif(btrim(coalesce(sp.first_name, '') || ' ' || coalesce(sp.last_name, '')), '')) order by t.weekday, t.place)
     from public.batch_week_times t left join public.classrooms r on r.id = t.room_id left join public.locations lo on lo.id = r.location_id
     left join hr.staff_profiles sp on sp.id = t.trainer_id where t.batch_id = b.id), '[]'::jsonb));
 end if;
$r$ || a);
 execute d;

 -- batch_week_save: a parallel batch changes its own week (same days) and its classes mirror again from tomorrow
 d := pg_get_functiondef('public.batch_week_save(uuid,jsonb)'::regprocedure);
 a := E' if b.cohort_type <> ''regular'' then raise exception';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_week_save anchor: %', n; end if;
 d := replace(d, a, $r$ if b.parallel_of is not null then -- PARALLEL-BATCHES
  if not coalesce(b.is_active, true) then raise exception 'This batch is on hold: resume its classes first.' using errcode = '22023'; end if;
  perform public.parallel_week_check(b.parallel_of, p_week);
  perform public.parallel_week_store(b.id, p_week);
  v_made := public.parallel_batch_mirror(b.id, v_from);
  perform public.lms_audit('batch_week_saved', 'intake_batch', b.id::text, null, null, jsonb_build_object('parallel', true, 'from', v_from, 'made', v_made));
  return jsonb_build_object('classes', v_made, 'from', v_from, 'week', public.batch_week_get(b.id));
 end if;
$r$ || a);
 execute d;

 -- intake_roll_forward: parallel batches mirror the new cycles
 d := pg_get_functiondef('public.intake_roll_forward(uuid,date)'::regprocedure);
 a := E' if v_rows + v_prows > 0 then';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_roll_forward anchor: %', n; end if;
 d := replace(d, a, $r$ -- PARALLEL-BATCHES: parallel Regular / PreReq batches follow their source's new cycles
 declare v_par record;
 begin
  for v_par in select x.id from public.intake_batches x where x.parallel_of in (r.id, pb.id) and x.archived_at is null and coalesce(x.is_active, true) loop
   v_classes := v_classes + public.parallel_batch_mirror(v_par.id, current_date + 1);
  end loop;
 end;
$r$ || a);
 execute d;

 -- intake_enrol_student: the first Regular batch with a free seat
 d := pg_get_functiondef('public.intake_enrol_student(uuid,uuid,date,date,text)'::regprocedure);
 a := E' if r.id is null then raise exception ''This intake has no Regular batch yet.'' using errcode = ''P0002''; end if;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_enrol_student anchor: %', n; end if;
 d := replace(d, a, a || $r$
 -- PARALLEL-BATCHES: the first Regular batch (the intake's, then its parallel ones) with a free seat
 declare v_seat uuid;
 begin
  v_seat := public.batch_with_seat(r.id);
  if v_seat is null then
   raise exception 'Every Regular batch of this intake is full (% of % seats taken in %). Add a Regular batch with + Batch, or give the batch more seats.',
    public.batch_filled(r.id), public.batch_allowed(r.id), coalesce(r.name, r.code) using errcode = '23514';
  end if;
  if v_seat <> r.id then select * into r from public.intake_batches where id = v_seat; end if;
 end;
$r$);
 execute d;

 -- cohort_add_member: a parallel batch belongs to its source's intake; the first PreReq batch with a free seat
 d := pg_get_functiondef('public.cohort_add_member(uuid,uuid,text,text,text)'::regprocedure);
 a := E' select * into c from public.intake_batches where id = p_cohort;\n if not found then raise exception ''Cohort not found.'' using errcode = ''P0002''; end if;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member anchor 1: %', n; end if;
 d := replace(d, a, a || E'\n if c.group_id is null and c.parallel_of is not null then c.group_id := (select x.group_id from public.intake_batches x where x.id = c.parallel_of); end if; -- PARALLEL-BATCHES');
 a := E'  select id into v_prereq from public.intake_batches where group_id = c.group_id and cohort_type = ''prerequisite'' and archived_at is null;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member anchor 2: %', n; end if;
 d := replace(d, a, a || $r$
  if v_prereq is not null then -- PARALLEL-BATCHES: the first PreReq batch with a free seat
   if public.batch_with_seat(v_prereq) is null and exists (select 1 from public.course_prereq_units(e.course_id) pu where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)) then
    raise exception 'Every PreReq batch of this intake is full (% of % seats taken). Add a PreReq batch with + Batch, or give the batch more seats.',
     public.batch_filled(v_prereq), public.batch_allowed(v_prereq) using errcode = '23514';
   end if;
   v_prereq := coalesce(public.batch_with_seat(v_prereq), v_prereq);
  end if;
$r$);
 execute d;

 -- cohort_groups_overview: each intake side's parallel batches
 d := pg_get_functiondef('public.cohort_groups_overview()'::regprocedure);
 a := E'   ''catchUps'', coalesce(';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_groups_overview anchor: %', n; end if;
 d := replace(d, a, $r$   'parallels', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'type', p.cohort_type) order by p.created_at) from public.intake_batches p
      join public.intake_batches s on s.id = p.parallel_of where s.group_id = g.id and p.archived_at is null), '[]'::jsonb),
$r$ || a);
 execute d;
end $p$;
