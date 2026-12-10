-- BATCH-DRAWER (owner 2026-12-09: "give admin full right to change whatever he wants and design the screen accordingly"): one batch drawer
-- (Overview, Students, Classes, Units, Room and trainer, History) where an Admin / RTO Manager changes anything about a batch.
-- (0) batch_resources_classes: the batch's room, trainer, calendar and future classes for the batch screens (class_sessions has no SELECT for
--     authenticated, by design: the panel read it directly, got 403 and showed "No students yet" on every batch). class_sessions_read: the
--     same read for the other screens that read classes (staff only).
-- (1) batch_drawer: everything the drawer shows, in one read (staff read; canManage = batch_admin()). batch_history: the batch's log.
-- (2) Override: a check that refuses an Admin's change (room or trainer busy, room closed or outside its hours, holiday, unit overlap) is
--     returned as warnings; with Override and a reason the change is saved, logged with the reason (lms_audit after.override) and listed in
--     batch_overrides (Needs attention). Hard stops only: a date inside a submitted / locked AVETMISS period (avetmiss_report_locks), a
--     class with attendance (moving or cancelling it would drop the register), and anyone who is not an Admin / RTO Manager.
-- (3) Book now: batch_resources_hold keeps a room and trainer on classes with no students yet (class_sessions.resource_hold, kept by
--     batch_soft_sync) until batch_resources_release.
-- (4) batch_class_edit / batch_class_cancel / batch_class_add (one class), batch_unit_move (a unit block moves, later blocks shift by the
--     same days; students' unit dates and assessments follow through the existing intake_batch_units triggers).
-- rule-policy: technical batch-drawer 2026-12-09 owner (BATCH-DRAWER): admin changes with warnings and Override + reason; hard stops from AVETMISS locks and attendance; no configurable value.

create function pg_temp.bd_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'BATCH-DRAWER anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

-- ---------------------------------------------------------------- A. storage
alter table public.class_sessions add column if not exists resource_hold boolean not null default false;
comment on column public.class_sessions.resource_hold is 'BATCH-DRAWER: an Admin booked this class''s room / trainer before any student joined (Book now); batch_soft_sync keeps it until Release.';

create table if not exists public.batch_overrides (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.intake_batches(id) on delete cascade,
  session_ids uuid[] not null default '{}',
  unit_batch_id uuid references public.intake_batch_units(id) on delete set null,
  kind text not null check (kind in ('room', 'trainer', 'class', 'unit_dates', 'hold')),
  clashes text[] not null default '{}',
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  set_by uuid default auth.uid(),
  set_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz);
comment on table public.batch_overrides is 'BATCH-DRAWER: changes an Admin saved over a warning (Override), with the clashes and the reason; open ones show in the batch''s Needs attention.';
create index if not exists batch_overrides_batch on public.batch_overrides(batch_id) where resolved_at is null;
alter table public.batch_overrides enable row level security;
revoke all on public.batch_overrides from public, anon, authenticated;
drop policy if exists batch_overrides_staff_read on public.batch_overrides;
create policy batch_overrides_staff_read on public.batch_overrides for select to authenticated using (coalesce(public.cms_is_staff(), false));
grant select on public.batch_overrides to authenticated;

-- a date inside a submitted / locked AVETMISS reporting period: never changed
create or replace function public.avetmiss_period_locked(p_date date) returns boolean
language sql stable security definer set search_path to 'public' as $$
 select p_date is not null and exists (select 1 from public.avetmiss_report_locks l where p_date between l.period_from and l.period_to and l.status in ('submitted', 'locked'));
$$;
revoke all on function public.avetmiss_period_locked(date) from public, anon, authenticated;

-- ---------------------------------------------------------------- B. patches: an Admin's override passes the class checks; holds are kept
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.class_sessions_no_clash()'::regprocedure);
 d := pg_temp.bd_patch(d, 'if new.status = ''cancelled'' or coalesce(current_setting(''lms.soft_promote'', true), '''') = ''on'' then return new; end if;',
   'if new.status = ''cancelled'' or coalesce(current_setting(''lms.soft_promote'', true), '''') = ''on'' or coalesce(current_setting(''lms.admin_override'', true), '''') = ''on'' then return new; end if; -- BATCH-DRAWER');
 execute d;

 d := pg_get_functiondef('public.class_sessions_room_time_off()'::regprocedure);
 d := pg_temp.bd_patch(d, 'if new.room_id is null or new.status <> ''scheduled'' then return new; end if;',
   'if new.room_id is null or new.status <> ''scheduled'' or coalesce(current_setting(''lms.admin_override'', true), '''') = ''on'' then return new; end if; -- BATCH-DRAWER');
 execute d;

 d := pg_get_functiondef('public.class_sessions_unit_batch_resources()'::regprocedure);
 d := pg_temp.bd_patch(d, 'or new.soft or coalesce(current_setting(''lms.soft_promote'', true), '''') = ''on'' then return new; end if;',
   'or new.soft or coalesce(current_setting(''lms.soft_promote'', true), '''') = ''on'' or coalesce(current_setting(''lms.admin_override'', true), '''') = ''on'' then return new; end if; -- BATCH-DRAWER');
 execute d;

 d := pg_get_functiondef('public.class_sessions_no_drop()'::regprocedure);
 d := pg_temp.bd_patch(d, 'if new.status = ''cancelled'' and new.made_up_by is null and not coalesce(new.needs_reschedule, false)',
   'if new.status = ''cancelled'' and new.made_up_by is null and not coalesce(new.needs_reschedule, false) and coalesce(current_setting(''lms.admin_cancel'', true), '''') <> ''on''');
 execute d;

 d := pg_get_functiondef('public.batch_soft_sync(uuid)'::regprocedure);
 d := pg_temp.bd_patch(d, 'update public.class_sessions c2 set soft = true where c2.id = any (v_free) and not c2.soft;',
   'update public.class_sessions c2 set soft = true where c2.id = any (v_free) and not c2.soft and not c2.resource_hold; -- BATCH-DRAWER: Book now keeps it');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- C. reads
create or replace function public.batch_resources_classes(p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; v_today date := (now() at time zone public.institution_tz())::date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can see the batch''s rooms and trainers.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object('roomId', b.room_id, 'trainerId', b.default_trainer_id, 'calendar', b.calendar,
  'classes', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'session_date', s.session_date, 'start_time', s.start_time, 'end_time', s.end_time,
      'unit', cu.code, 'unit_id', s.unit_id, 'room_id', s.room_id, 'trainer_id', s.trainer_id, 'soft', s.soft, 'hold', s.resource_hold, 'status', s.status)
      order by s.session_date, s.start_time)
     from public.class_sessions s left join public.cms_course_units cu on cu.id = s.unit_id
    where s.batch_id = p_batch and s.status = 'scheduled' and s.session_date >= v_today), '[]'::jsonb));
end $$;
revoke all on function public.batch_resources_classes(uuid) from public, anon;
grant execute on function public.batch_resources_classes(uuid) to authenticated;

-- class rows for the staff screens that show classes (one class, a batch's week, a student's unit blocks)
create or replace function public.class_sessions_read(p_session uuid default null, p_batch uuid default null, p_unit_batches uuid[] default null,
  p_from date default null, p_to date default null)
returns table(id uuid, batch_id uuid, unit_batch_id uuid, unit_id text, session_type text, session_date date, start_time time, end_time time,
  room_id uuid, trainer_id uuid, soft boolean, status text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 if p_session is null and p_batch is null and p_unit_batches is null then return; end if;
 return query select s.id, s.batch_id, s.unit_batch_id, s.unit_id, s.session_type, s.session_date, s.start_time, s.end_time, s.room_id, s.trainer_id, s.soft, s.status
   from public.class_sessions s
  where (p_session is null or s.id = p_session) and (p_batch is null or s.batch_id = p_batch) and (p_unit_batches is null or s.unit_batch_id = any (p_unit_batches))
    and (p_from is null or s.session_date >= p_from) and (p_to is null or s.session_date <= p_to)
  order by s.session_date, s.start_time limit 5000;
end $$;
revoke all on function public.class_sessions_read(uuid, uuid, uuid[], date, date) from public, anon;
grant execute on function public.class_sessions_read(uuid, uuid, uuid[], date, date) to authenticated;

-- the batch drawer in one read
create or replace function public.batch_drawer(p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; v_today date := (now() at time zone public.institution_tz())::date; v_course text; v_week jsonb; v_classes jsonb;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
 -- the weekly pattern of the coming classes (weekday, start, end)
 select coalesce(jsonb_agg(jsonb_build_object('weekday', w.d, 'start', w.s, 'end', w.e) order by w.d, w.s), '[]'::jsonb) into v_week
   from (select distinct extract(isodow from s.session_date)::int d, s.start_time s, s.end_time e from public.class_sessions s
          where s.batch_id = p_batch and s.status = 'scheduled' and s.session_date between v_today and v_today + 27) w;
 select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'date', s.session_date, 'start', s.start_time, 'end', s.end_time, 'unitId', s.unit_id, 'unit', cu.code,
     'unitBatchId', s.unit_batch_id, 'roomId', s.room_id, 'room', r.name, 'trainerId', s.trainer_id, 'trainer', btrim(concat_ws(' ', p.first_name, p.last_name)),
     'soft', s.soft, 'hold', s.resource_hold, 'manual', s.resources_manual, 'status', s.status, 'past', s.session_date < v_today,
     'override', exists (select 1 from public.batch_overrides o where o.batch_id = p_batch and o.resolved_at is null and s.id = any (o.session_ids)))
     order by s.session_date, s.start_time), '[]'::jsonb) into v_classes
   from (select * from public.class_sessions x where x.batch_id = p_batch and x.status <> 'cancelled' and x.session_date >= v_today - 14
          order by x.session_date, x.start_time limit 400) s
   left join public.cms_course_units cu on cu.id = s.unit_id left join public.classrooms r on r.id = s.room_id left join hr.staff_profiles p on p.id = s.trainer_id;
 return jsonb_build_object(
  'id', b.id, 'name', coalesce(b.name, b.code), 'code', b.code, 'type', b.cohort_type, 'calendar', b.calendar, 'courseId', v_course,
  'courseCode', (select c.code from public.cms_courses c where c.id = v_course), 'groupId', b.group_id, 'start', b.start_date, 'end', b.end_date,
  'capacity', b.capacity, 'active', coalesce(b.is_active, true), 'status', b.status, 'ownCalendar', coalesce(b.own_calendar, false),
  'filled', coalesce(public.batch_filled(b.id), 0), 'canManage', public.batch_admin(), 'today', v_today,
  'roomId', b.room_id, 'room', (select r.name from public.classrooms r where r.id = b.room_id),
  'trainerId', b.default_trainer_id, 'trainer', (select btrim(concat_ws(' ', p.first_name, p.last_name)) from hr.staff_profiles p where p.id = b.default_trainer_id),
  'week', v_week, 'classes', v_classes,
  'upcoming', (select count(*) from public.class_sessions s where s.batch_id = p_batch and s.status = 'scheduled' and s.session_date >= v_today),
  'units', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'unitId', u.unit_id, 'code', cu.code, 'name', cu.name, 'start', u.start_date, 'end', u.end_date,
      'status', u.status, 'started', exists (select 1 from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date <= v_today),
      'students', (select count(distinct a.enrolment_id) from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended', 'completed')),
      'classes', (select count(*) from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled'))
      order by u.start_date, cu.code)
     from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id where u.batch_id = b.id and u.status <> 'cancelled'), '[]'::jsonb),
  'students', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'studentId', e.student_id, 'name', st.full_name, 'role', m.role, 'status', e.status,
      'waitingPrereq', coalesce(m.waiting_prereq, false), 'regularFrom', m.regular_from,
      'now', (select jsonb_build_object('code', cu.code, 'start', u.start_date, 'end', u.end_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
               join public.cms_course_units cu on cu.id = u.unit_id
              where a.enrolment_id = e.id and u.batch_id = b.id and a.allocation_status in ('active', 'suspended') and u.end_date >= v_today
              order by u.start_date limit 1),
      'unitNo', (select count(*) + 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
              where a.enrolment_id = e.id and u.batch_id = b.id and a.allocation_status in ('active', 'suspended', 'completed') and u.end_date < v_today))
      order by st.full_name)
     from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.enrollment_students st on st.id = e.student_id
    where m.batch_id = b.id and m.archived_at is null and m.unit_id is null), '[]'::jsonb),
  -- students on the course not in this batch (Add student opens the placement dialog for them)
  'candidates', case when public.batch_admin() then coalesce((select jsonb_agg(jsonb_build_object('studentId', x.student_id, 'name', x.full_name) order by x.full_name)
     from (select distinct e.student_id, st.full_name from public.intake_enrolments e join public.enrollment_students st on st.id = e.student_id
            where e.course_id = v_course and e.archived_at is null and coalesce(e.status, '') not in ('withdrawn', 'cancelled', 'completed', 'deferred')
              and not exists (select 1 from public.batch_students m where m.enrolment_id = e.id and m.batch_id = b.id and m.archived_at is null)
            limit 500) x), '[]'::jsonb) else '[]'::jsonb end,
  'attention', jsonb_build_object(
     'noRoomOrTrainer', (select count(*) from public.class_sessions s where s.batch_id = p_batch and s.status = 'scheduled' and not s.soft and s.session_date >= v_today
                          and (s.room_id is null or s.trainer_id is null)),
     'overrides', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'clashes', o.clashes, 'reason', o.reason, 'at', o.set_at, 'classes', cardinality(o.session_ids)) order by o.set_at desc)
        from public.batch_overrides o where o.batch_id = p_batch and o.resolved_at is null), '[]'::jsonb)));
end $$;
revoke all on function public.batch_drawer(uuid) from public, anon;
grant execute on function public.batch_drawer(uuid) to authenticated;

create or replace function public.batch_history(p_batch uuid, p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'action', l.action, 'entity', l.entity, 'entityId', l.entity_id, 'reason', l.reason,
     'before', l.before, 'after', l.after, 'override', coalesce((l.after->>'override')::boolean, false),
     'who', (select u.name from public.cms_users u where u.auth_user_id = l.actor limit 1)) order by l.at desc, l.id desc)
   from (select * from public.lms_audit_log l
          where (l.entity in ('cohort', 'intake_batch') and l.entity_id = p_batch::text)
             or (l.entity = 'class' and l.after->>'batch' = p_batch::text)
             or (l.entity = 'unit_batch' and l.after->>'batch' = p_batch::text)
          order by l.at desc, l.id desc limit least(greatest(coalesce(p_limit, 200), 1), 500)) l), '[]'::jsonb);
end $$;
revoke all on function public.batch_history(uuid, integer) from public, anon;
grant execute on function public.batch_history(uuid, integer) to authenticated;

-- ---------------------------------------------------------------- D. room / trainer change with Override
drop function if exists public.batch_resources_set(uuid, uuid, uuid, text, date, uuid, boolean, text);
create function public.batch_resources_set(p_batch uuid, p_room uuid, p_trainer uuid, p_scope text default 'batch', p_from date default null,
  p_session uuid default null, p_swap boolean default false, p_reason text default null, p_override boolean default false, p_notify boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; s record; v_x record; v_reason text; v_old uuid; v_n integer := 0; v_swaps jsonb := '[]'::jsonb; v_ids uuid[] := '{}';
 v_clash text[] := '{}'; v_clash_ids uuid[] := '{}'; v_why text; v_ov boolean := coalesce(p_override, false); v_r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change rooms and trainers.' using errcode = '42501'; end if;
 if p_room is null and p_trainer is null then raise exception 'Choose a room or a trainer.' using errcode = '22023'; end if;
 if coalesce(p_scope, 'batch') not in ('class', 'from', 'batch') then raise exception 'Choose one class, from a date, or the whole batch.' using errcode = '22023'; end if;
 if v_ov and v_r is null then raise exception 'Give the reason for the override.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_scope = 'class' and exists (select 1 from public.class_sessions x where x.id = p_session and x.soft) then
  raise exception 'This class has no students: use Book now to hold a room and trainer for it.' using errcode = '23514';
 end if;
 for s in select * from public.batch_resources_targets(p_batch, coalesce(p_scope, 'batch'), p_from, p_session) loop
  if public.avetmiss_period_locked(s.session_date) then
   raise exception 'The class on % is inside a reported AVETMISS period and can''t be changed.', to_char(s.session_date, 'DD Mon YYYY') using errcode = '23514';
  end if;
  if p_room is not null and s.room_id is distinct from p_room then
   v_x := null;
   select x.id, x.room_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      and coalesce(x.room_id, ci.classroom_id) = p_room limit 1;
   if v_x.id is not null and coalesce(p_swap, false) and s.room_id is not null then
    v_old := s.room_id;
    update public.class_sessions set room_id = null where id = s.id;
    v_reason := public.room_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null and not v_ov then raise exception 'Cannot swap on %: the other class cannot take this room (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    perform set_config('lms.admin_override', case when v_reason is not null then 'on' else '' end, true);
    update public.class_sessions set room_id = v_old, resources_manual = true where id = v_x.id;
    perform set_config('lms.admin_override', '', true);
    if v_reason is not null then v_clash := v_clash || ('Swap ' || to_char(s.session_date, 'DD Mon') || ': ' || v_reason); v_clash_ids := v_clash_ids || v_x.id; end if;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'room', v_old);
   end if;
   v_why := public.room_busy_reason(p_room, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    if not v_ov then
     raise exception 'The room is not free on % (%).%', to_char(s.session_date, 'DD Mon YYYY'), v_why,
       case when v_x.id is not null and s.room_id is not null then ' Tick Swap to exchange rooms with that class, or Override.' else ' Tick Override to book it anyway.' end using errcode = '23514';
    end if;
    v_clash := v_clash || ('Room ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id;
   end if;
   perform set_config('lms.admin_override', case when v_why is not null then 'on' else '' end, true);
   update public.class_sessions set room_id = p_room, resources_manual = true where id = s.id;
   perform set_config('lms.admin_override', '', true);
  end if;
  if p_trainer is not null and s.trainer_id is distinct from p_trainer then
   v_x := null;
   select x.id, x.trainer_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      and p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) limit 1;
   if v_x.id is not null and coalesce(p_swap, false) and s.trainer_id is not null and v_x.trainer_id is not distinct from p_trainer then
    v_old := (select trainer_id from public.class_sessions where id = s.id);
    update public.class_sessions set trainer_id = null where id = s.id;
    v_reason := public.trainer_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null and not v_ov then raise exception 'Cannot swap on %: the other class cannot take this trainer (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    perform set_config('lms.admin_override', case when v_reason is not null then 'on' else '' end, true);
    update public.class_sessions set trainer_id = v_old, resources_manual = true where id = v_x.id;
    perform set_config('lms.admin_override', '', true);
    if v_reason is not null then v_clash := v_clash || ('Swap ' || to_char(s.session_date, 'DD Mon') || ': ' || v_reason); v_clash_ids := v_clash_ids || v_x.id; end if;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'trainer', v_old);
   end if;
   v_why := public.trainer_busy_reason(p_trainer, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    if not v_ov then
     raise exception 'The trainer is not free on % (%).%', to_char(s.session_date, 'DD Mon YYYY'), v_why,
       case when v_x.id is not null and s.trainer_id is not null then ' Tick Swap to exchange trainers with that class, or Override.' else ' Tick Override to book them anyway.' end using errcode = '23514';
    end if;
    v_clash := v_clash || ('Trainer ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id;
   end if;
   perform set_config('lms.admin_override', case when v_why is not null then 'on' else '' end, true);
   update public.class_sessions set trainer_id = p_trainer, resources_manual = true where id = s.id;
   perform set_config('lms.admin_override', '', true);
  end if;
  v_ids := v_ids || s.id; v_n := v_n + 1;
 end loop;
 if v_n = 0 then raise exception 'No future class with students to change: use Book now for classes with no students yet.' using errcode = '23514'; end if;
 update public.intake_batches ib set
   room_id = coalesce((select room_id from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled' and session_date >= current_date and room_id is not null group by room_id order by count(*) desc limit 1), ib.room_id),
   default_trainer_id = coalesce((select trainer_id from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled' and session_date >= current_date and trainer_id is not null group by trainer_id order by count(*) desc limit 1), ib.default_trainer_id)
  where ib.id = p_batch;
 if cardinality(v_clash) > 0 then
  insert into public.batch_overrides(batch_id, session_ids, kind, clashes, reason)
   values (p_batch, v_clash_ids, case when p_room is not null and p_trainer is null then 'room' when p_room is null then 'trainer' else 'class' end, v_clash[1:50], v_r);
 end if;
 perform public.lms_audit('batch_resources_set', 'cohort', p_batch::text, v_r, null,
   jsonb_build_object('scope', coalesce(p_scope, 'batch'), 'from', p_from, 'session', p_session, 'room', p_room, 'trainer', p_trainer, 'classes', v_n, 'swaps', v_swaps,
     'override', cardinality(v_clash) > 0, 'clashes', to_jsonb(v_clash[1:50]), 'notify', coalesce(p_notify, false)));
 return jsonb_build_object('classes', v_n, 'sessionIds', to_jsonb(v_ids), 'swaps', v_swaps, 'override', cardinality(v_clash) > 0, 'clashes', to_jsonb(v_clash[1:20]));
end $$;
revoke all on function public.batch_resources_set(uuid, uuid, uuid, text, date, uuid, boolean, text, boolean, boolean) from public, anon;
grant execute on function public.batch_resources_set(uuid, uuid, uuid, text, date, uuid, boolean, text, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------- E. Book now / Release (classes with no students yet)
create or replace function public.batch_resources_hold(p_batch uuid, p_from date, p_to date, p_room uuid, p_trainer uuid, p_reason text,
  p_override boolean default false, p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare s record; v_n integer := 0; v_why text; v_clash text[] := '{}'; v_clash_ids uuid[] := '{}'; v_ids uuid[] := '{}'; v_r text := nullif(btrim(coalesce(p_reason, '')), '');
 v_today date := (now() at time zone public.institution_tz())::date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can book rooms and trainers.' using errcode = '42501'; end if;
 if p_room is null and p_trainer is null then raise exception 'Choose a room or a trainer.' using errcode = '22023'; end if;
 if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose the weeks to book (from and to).' using errcode = '22023'; end if;
 if not coalesce(p_preview, false) and v_r is null then raise exception 'Give the reason for booking ahead.' using errcode = '22023'; end if;
 for s in select * from public.class_sessions x where x.batch_id = p_batch and x.status = 'scheduled' and x.soft and not x.resource_hold
            and x.session_date between greatest(p_from, v_today) and p_to order by x.session_date, x.start_time loop
  if public.avetmiss_period_locked(s.session_date) then continue; end if;
  if p_room is not null then
   v_why := public.room_busy_reason(p_room, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then v_clash := v_clash || ('Room ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id; end if;
  end if;
  if p_trainer is not null then
   v_why := public.trainer_busy_reason(p_trainer, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then v_clash := v_clash || ('Trainer ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id; end if;
  end if;
  v_ids := v_ids || s.id; v_n := v_n + 1;
 end loop;
 if coalesce(p_preview, false) or (cardinality(v_clash) > 0 and not coalesce(p_override, false)) then
  return jsonb_build_object('saved', false, 'classes', v_n, 'warnings', to_jsonb(v_clash[1:50]));
 end if;
 if v_n = 0 then raise exception 'No class without students in these weeks.' using errcode = '23514'; end if;
 perform set_config('lms.soft_promote', 'on', true); perform set_config('lms.admin_override', 'on', true);
 update public.class_sessions set soft = false, resource_hold = true, resources_manual = true,
   room_id = coalesce(p_room, room_id), trainer_id = coalesce(p_trainer, trainer_id) where id = any (v_ids);
 perform set_config('lms.soft_promote', '', true); perform set_config('lms.admin_override', '', true);
 if cardinality(v_clash) > 0 then
  insert into public.batch_overrides(batch_id, session_ids, kind, clashes, reason) values (p_batch, v_clash_ids, 'hold', v_clash[1:50], v_r);
 end if;
 perform public.lms_audit('batch_resources_held', 'cohort', p_batch::text, v_r, null, jsonb_build_object('from', p_from, 'to', p_to, 'room', p_room, 'trainer', p_trainer,
   'classes', v_n, 'override', cardinality(v_clash) > 0, 'clashes', to_jsonb(v_clash[1:50])));
 return jsonb_build_object('saved', true, 'classes', v_n, 'warnings', to_jsonb(v_clash[1:50]));
end $$;
revoke all on function public.batch_resources_hold(uuid, date, date, uuid, uuid, text, boolean, boolean) from public, anon;
grant execute on function public.batch_resources_hold(uuid, date, date, uuid, uuid, text, boolean, boolean) to authenticated;

create or replace function public.batch_resources_release(p_batch uuid, p_from date default null, p_to date default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can release a booking.' using errcode = '42501'; end if;
 update public.class_sessions set resource_hold = false, resources_manual = false
  where batch_id = p_batch and resource_hold and session_date >= coalesce(p_from, (now() at time zone public.institution_tz())::date) and (p_to is null or session_date <= p_to);
 get diagnostics v_n = row_count;
 update public.batch_overrides set resolved_at = clock_timestamp() where batch_id = p_batch and kind = 'hold' and resolved_at is null
   and not exists (select 1 from public.class_sessions s where s.id = any (session_ids) and s.resource_hold);
 perform public.batch_soft_sync(p_batch);
 perform public.lms_audit('batch_resources_hold_released', 'cohort', p_batch::text, p_reason, null, jsonb_build_object('from', p_from, 'to', p_to, 'classes', v_n));
 return jsonb_build_object('released', v_n);
end $$;
revoke all on function public.batch_resources_release(uuid, date, date, text) from public, anon;
grant execute on function public.batch_resources_release(uuid, date, date, text) to authenticated;

-- ---------------------------------------------------------------- F. one class: change, cancel, add
-- warnings for a class at a date / time with a room and trainer (every refusal the checks know, as text)
create or replace function public.batch_class_warnings(p_session uuid, p_batch uuid, p_unit text, p_date date, p_start time, p_end time, p_room uuid, p_trainer uuid)
returns text[] language plpgsql stable security definer set search_path to 'public', 'hr' as $$
declare w text[] := '{}'; v text; v_ub uuid;
begin
 if not public.rto_is_teaching_day(p_date) then w := w || (to_char(p_date, 'Dy DD Mon') || ' is a public holiday or in a term break.'); end if;
 if p_room is not null then
  v := public.room_busy_reason(p_room, p_date, p_start, p_end, p_session); if v is not null then w := w || ('Room: ' || v); end if;
  if not public.room_open_for(p_room, extract(dow from p_date)::int, p_start, p_end) then w := w || 'Room: not open at that time (Bookings hours).'::text; end if;
 end if;
 if p_trainer is not null then
  v := public.trainer_busy_reason(p_trainer, p_date, p_start, p_end, p_session); if v is not null then w := w || ('Trainer: ' || v); end if;
  if not public.trainer_open_for(p_trainer, extract(dow from p_date)::int, p_start, p_end) then w := w || 'Trainer: not available at that time (Bookings hours).'::text; end if;
 end if;
 if exists (select 1 from public.class_sessions x where x.batch_id = p_batch and x.id is distinct from p_session and x.status <> 'cancelled'
              and x.session_date = p_date and x.start_time < p_end and p_start < x.end_time) then
  w := w || 'The batch already has a class at that time.'::text;
 end if;
 select u.id into v_ub from public.intake_batch_units u where u.batch_id = p_batch and u.unit_id = p_unit and u.status <> 'cancelled' and p_date between u.start_date and u.end_date limit 1;
 if v_ub is null then w := w || 'The date is outside the unit''s dates.'::text; end if;
 return w;
end $$;
revoke all on function public.batch_class_warnings(uuid, uuid, text, date, time, time, uuid, uuid) from public, anon, authenticated;

create or replace function public.batch_class_edit(p_session uuid, p_date date, p_start time, p_end time, p_room uuid, p_trainer uuid, p_reason text,
  p_override boolean default false, p_preview boolean default false, p_notify boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare s public.class_sessions; w text[]; v_r text := nullif(btrim(coalesce(p_reason, '')), ''); v_room uuid; v_tr uuid; v_ub uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a class.' using errcode = '42501'; end if;
 select * into s from public.class_sessions where id = p_session for update;
 if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
 if p_date is null or p_start is null or p_end is null or p_end <= p_start then raise exception 'The class must end after it starts.' using errcode = '22023'; end if;
 if public.avetmiss_period_locked(s.session_date) or public.avetmiss_period_locked(p_date) then
  raise exception 'This date is inside a reported AVETMISS period and can''t be changed.' using errcode = '23514';
 end if;
 if p_date is distinct from s.session_date and exists (select 1 from public.lms_attendance_register ar where ar.unit_batch_id = s.unit_batch_id and ar.class_date = s.session_date) then
  raise exception 'Attendance is already marked for this class: its date can''t move (the register would be lost).' using errcode = '23514';
 end if;
 v_room := p_room; v_tr := p_trainer;
 w := public.batch_class_warnings(s.id, s.batch_id, s.unit_id, p_date, p_start, p_end, v_room, v_tr);
 if coalesce(p_preview, false) or (cardinality(w) > 0 and not coalesce(p_override, false)) then
  return jsonb_build_object('saved', false, 'warnings', to_jsonb(w));
 end if;
 if v_r is null then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
 select u.id into v_ub from public.intake_batch_units u where u.batch_id = s.batch_id and u.unit_id = s.unit_id and u.status <> 'cancelled' and p_date between u.start_date and u.end_date limit 1;
 perform set_config('lms.admin_override', 'on', true); perform set_config('lms.master_sync', 'on', true); perform set_config('lms.class_reschedule', 'on', true);
 update public.class_sessions set session_date = p_date, start_time = p_start, end_time = p_end, room_id = v_room, trainer_id = v_tr,
   unit_batch_id = coalesce(v_ub, unit_batch_id), resources_manual = true, soft = case when v_room is not null or v_tr is not null then false else soft end, updated_at = now()
  where id = s.id;
 perform set_config('lms.admin_override', '', true); perform set_config('lms.master_sync', '', true); perform set_config('lms.class_reschedule', '', true);
 if cardinality(w) > 0 then
  insert into public.batch_overrides(batch_id, session_ids, kind, clashes, reason) values (s.batch_id, array[s.id], 'class', w, v_r);
 end if;
 perform public.lms_audit('class_changed', 'class', s.id::text, v_r,
   jsonb_build_object('date', s.session_date, 'start', s.start_time, 'end', s.end_time, 'room', s.room_id, 'trainer', s.trainer_id),
   jsonb_build_object('batch', s.batch_id, 'date', p_date, 'start', p_start, 'end', p_end, 'room', v_room, 'trainer', v_tr, 'override', cardinality(w) > 0,
     'clashes', to_jsonb(w), 'notify', coalesce(p_notify, false)));
 return jsonb_build_object('saved', true, 'warnings', to_jsonb(w));
end $$;
revoke all on function public.batch_class_edit(uuid, date, time, time, uuid, uuid, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.batch_class_edit(uuid, date, time, time, uuid, uuid, text, boolean, boolean, boolean) to authenticated;

create or replace function public.batch_class_cancel(p_session uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare s public.class_sessions; v_r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can cancel a class.' using errcode = '42501'; end if;
 select * into s from public.class_sessions where id = p_session for update;
 if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
 if v_r is null then raise exception 'Give the reason for cancelling the class.' using errcode = '22023'; end if;
 if s.status = 'cancelled' then return jsonb_build_object('cancelled', false); end if;
 if public.avetmiss_period_locked(s.session_date) then raise exception 'This class is inside a reported AVETMISS period and can''t be cancelled.' using errcode = '23514'; end if;
 if exists (select 1 from public.lms_attendance_register ar where ar.unit_batch_id = s.unit_batch_id and ar.class_date = s.session_date) then
  raise exception 'Attendance is already marked for this class: it can''t be cancelled.' using errcode = '23514';
 end if;
 perform set_config('lms.admin_cancel', 'on', true); perform set_config('lms.master_sync', 'on', true); perform set_config('lms.class_reschedule', 'on', true);
 update public.class_sessions set status = 'cancelled', updated_at = now() where id = s.id;
 perform set_config('lms.admin_cancel', '', true); perform set_config('lms.master_sync', '', true); perform set_config('lms.class_reschedule', '', true);
 perform public.lms_audit('class_cancelled', 'class', s.id::text, v_r, jsonb_build_object('date', s.session_date, 'start', s.start_time, 'end', s.end_time, 'status', s.status),
   jsonb_build_object('batch', s.batch_id, 'status', 'cancelled'));
 return jsonb_build_object('cancelled', true);
end $$;
revoke all on function public.batch_class_cancel(uuid, text) from public, anon;
grant execute on function public.batch_class_cancel(uuid, text) to authenticated;

create or replace function public.batch_class_add(p_batch uuid, p_unit_batch uuid, p_date date, p_start time, p_end time, p_room uuid, p_trainer uuid, p_reason text,
  p_override boolean default false, p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; u public.intake_batch_units; w text[]; v_r text := nullif(btrim(coalesce(p_reason, '')), ''); v_id uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can add a class.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 select * into u from public.intake_batch_units where id = p_unit_batch and batch_id = p_batch and status <> 'cancelled';
 if b.id is null or u.id is null then raise exception 'Choose the batch''s unit for the class.' using errcode = 'P0002'; end if;
 if p_date is null or p_start is null or p_end is null or p_end <= p_start then raise exception 'The class must end after it starts.' using errcode = '22023'; end if;
 if public.avetmiss_period_locked(p_date) then raise exception 'This date is inside a reported AVETMISS period.' using errcode = '23514'; end if;
 w := public.batch_class_warnings(null, b.id, u.unit_id, p_date, p_start, p_end, p_room, p_trainer);
 if coalesce(p_preview, false) or (cardinality(w) > 0 and not coalesce(p_override, false)) then return jsonb_build_object('saved', false, 'warnings', to_jsonb(w)); end if;
 if v_r is null then raise exception 'Give the reason for the extra class.' using errcode = '22023'; end if;
 perform set_config('lms.admin_override', 'on', true); perform set_config('lms.master_sync', 'on', true);
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual, resources_manual)
  values (p_date, p_start, p_end, 'theory', u.unit_id, 'scheduled', p_room, p_trainer, b.id, u.id, b.intake_id, true, p_room is not null or p_trainer is not null)
  returning id into v_id;
 perform set_config('lms.admin_override', '', true); perform set_config('lms.master_sync', '', true);
 update public.intake_batch_units set sessions = (select count(*) from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled') where id = u.id;
 if cardinality(w) > 0 then insert into public.batch_overrides(batch_id, session_ids, kind, clashes, reason) values (b.id, array[v_id], 'class', w, v_r); end if;
 perform public.lms_audit('class_added', 'class', v_id::text, v_r, null, jsonb_build_object('batch', b.id, 'unitBatch', u.id, 'date', p_date, 'start', p_start, 'end', p_end,
   'room', p_room, 'trainer', p_trainer, 'override', cardinality(w) > 0, 'clashes', to_jsonb(w)));
 return jsonb_build_object('saved', true, 'id', v_id, 'warnings', to_jsonb(w));
end $$;
revoke all on function public.batch_class_add(uuid, uuid, date, time, time, uuid, uuid, text, boolean, boolean) from public, anon;
grant execute on function public.batch_class_add(uuid, uuid, date, time, time, uuid, uuid, text, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------- G. a unit block moves; the later blocks shift by the same days
create or replace function public.batch_unit_move(p_unit_batch uuid, p_start date, p_reason text, p_override boolean default false, p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare u public.intake_batch_units; v_delta integer; v_today date := (now() at time zone public.institution_tz())::date;
 v_blocks jsonb := '[]'::jsonb; w text[] := '{}'; r record; v_prev_end date; v_ids uuid[]; v_r text := nullif(btrim(coalesce(p_reason, '')), ''); s record; v text; v_moved integer := 0;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can move a unit.' using errcode = '42501'; end if;
 select * into u from public.intake_batch_units where id = p_unit_batch and status <> 'cancelled';
 if u.id is null then raise exception 'Unit not found.' using errcode = 'P0002'; end if;
 if p_start is null then raise exception 'Choose the new start date.' using errcode = '22023'; end if;
 v_delta := p_start - u.start_date;
 if v_delta = 0 then return jsonb_build_object('saved', false, 'delta', 0, 'blocks', '[]'::jsonb, 'warnings', '[]'::jsonb); end if;
 if p_start < v_today then raise exception 'The new start can''t be in the past.' using errcode = '22023'; end if;
 select array_agg(x.id order by x.start_date) into v_ids from public.intake_batch_units x where x.batch_id = u.batch_id and x.status <> 'cancelled' and x.start_date >= u.start_date;
 for r in select x.*, cu.code from public.intake_batch_units x join public.cms_course_units cu on cu.id = x.unit_id where x.id = any (v_ids) order by x.start_date loop
  if exists (select 1 from public.class_sessions s2 where s2.unit_batch_id = r.id and s2.status <> 'cancelled' and s2.session_date <= v_today) then
   raise exception '% has already started: a started unit can''t move (its attendance stays with its classes).', r.code using errcode = '23514';
  end if;
  if public.avetmiss_period_locked(r.start_date) or public.avetmiss_period_locked(r.start_date + v_delta) or public.avetmiss_period_locked(r.end_date + v_delta) then
   raise exception '% is inside a reported AVETMISS period and can''t move.', r.code using errcode = '23514';
  end if;
  v_blocks := v_blocks || jsonb_build_object('id', r.id, 'code', r.code, 'from', r.start_date, 'to', r.end_date, 'newFrom', r.start_date + v_delta, 'newTo', r.end_date + v_delta,
    'students', (select count(distinct a.enrolment_id) from public.batch_allocations a where a.batch_id = r.id and a.allocation_status in ('active', 'suspended')));
 end loop;
 -- the unit before: an overlap is a warning
 select max(x.end_date) into v_prev_end from public.intake_batch_units x where x.batch_id = u.batch_id and x.status <> 'cancelled' and x.start_date < u.start_date and x.id <> all (v_ids);
 if v_prev_end is not null and p_start <= v_prev_end then w := w || ('Overlaps the unit before, which ends on ' || to_char(v_prev_end, 'DD Mon YYYY') || '.'); end if;
 if v_delta % 7 <> 0 then w := w || 'The classes move to other weekdays (the move is not whole weeks).'::text; end if;
 for s in select x.* from public.class_sessions x where x.unit_batch_id = any (v_ids) and x.status <> 'cancelled' order by x.session_date limit 400 loop
  if not public.rto_is_teaching_day(s.session_date + v_delta) then w := w || (to_char(s.session_date + v_delta, 'Dy DD Mon') || ': public holiday or term break.'); end if;
  if s.room_id is not null then v := public.room_busy_reason(s.room_id, s.session_date + v_delta, s.start_time, s.end_time, s.id);
   if v is not null then w := w || ('Room ' || to_char(s.session_date + v_delta, 'DD Mon') || ': ' || v); end if; end if;
  if s.trainer_id is not null then v := public.trainer_busy_reason(s.trainer_id, s.session_date + v_delta, s.start_time, s.end_time, s.id);
   if v is not null then w := w || ('Trainer ' || to_char(s.session_date + v_delta, 'DD Mon') || ': ' || v); end if; end if;
 end loop;
 if coalesce(p_preview, false) or (cardinality(w) > 0 and not coalesce(p_override, false)) then
  return jsonb_build_object('saved', false, 'delta', v_delta, 'blocks', v_blocks, 'warnings', to_jsonb(w[1:50]));
 end if;
 if v_r is null then raise exception 'Give the reason for moving the unit.' using errcode = '22023'; end if;
 perform set_config('lms.master_sync', 'on', true); perform set_config('lms.admin_override', 'on', true); perform set_config('lms.class_reschedule', 'on', true);
 -- blocks first (in the direction of the move, so no two blocks share dates on the way), then their classes
 for r in select x.id from public.intake_batch_units x where x.id = any (v_ids) order by case when v_delta > 0 then -extract(epoch from x.start_date) else extract(epoch from x.start_date) end loop
  update public.intake_batch_units set start_date = start_date + v_delta, end_date = end_date + v_delta, updated_at = now() where id = r.id;
  v_moved := v_moved + 1;
 end loop;
 update public.class_sessions set session_date = session_date + v_delta, updated_at = now() where unit_batch_id = any (v_ids) and status <> 'cancelled';
 perform set_config('lms.master_sync', '', true); perform set_config('lms.admin_override', '', true); perform set_config('lms.class_reschedule', '', true);
 perform public.batch_dates_from_units(u.batch_id);
 if cardinality(w) > 0 then
  insert into public.batch_overrides(batch_id, session_ids, unit_batch_id, kind, clashes, reason)
   values (u.batch_id, coalesce((select array_agg(x.id) from public.class_sessions x where x.unit_batch_id = any (v_ids) and x.status <> 'cancelled'), '{}'), u.id, 'unit_dates', w[1:50], v_r);
 end if;
 perform public.lms_audit('unit_block_moved', 'unit_batch', u.id::text, v_r, jsonb_build_object('start', u.start_date, 'end', u.end_date),
   jsonb_build_object('batch', u.batch_id, 'start', p_start, 'end', u.end_date + v_delta, 'days', v_delta, 'blocks', v_blocks, 'override', cardinality(w) > 0, 'clashes', to_jsonb(w[1:50])));
 return jsonb_build_object('saved', true, 'delta', v_delta, 'moved', v_moved, 'blocks', v_blocks, 'warnings', to_jsonb(w[1:50]));
end $$;
revoke all on function public.batch_unit_move(uuid, date, text, boolean, boolean) from public, anon;
grant execute on function public.batch_unit_move(uuid, date, text, boolean, boolean) to authenticated;

-- an override that no longer applies can be closed (Needs attention)
create or replace function public.batch_override_resolve(p_override uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can close a warning.' using errcode = '42501'; end if;
 update public.batch_overrides set resolved_at = clock_timestamp() where id = p_override and resolved_at is null;
end $$;
revoke all on function public.batch_override_resolve(uuid) from public, anon;
grant execute on function public.batch_override_resolve(uuid) to authenticated;

-- Switch view write log (AVETMISS gate: every new table)
select public.admin_view_attach('public.batch_overrides');
