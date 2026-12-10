-- PLACEMENT-DIALOG (owner 2026-12-09): the student "Add to batch" placement in one dialog.
-- (1) placement_plan: the course side, the PreReq (done, or ONE proposed run: length from the units' hours and the PreReq calendar's class
--     hours on real class days, ending before the next Regular unit start minus lms.prereq_buffer_days; an existing run with the same dates is
--     joined; the Admin may pick any start, the end is worked out and an overlap with the next unit start is warned about), the Regular start
--     (the first unit start after the PreReq; later starts only), the timeline, and the proposed room and trainer for the PreReq run and the
--     Regular batch (current ones kept when free, else the best free; busy ones with their reason).
-- (2) placement_save: makes / joins the run, enrols and places (intake_enrol_student), keeps the chosen Regular start for a student who waits
--     for the PreReq result (batch_students.regular_from), and books the chosen room / trainer (batch_resource_prefs, kept by batch_soft_sync).
--     Reopened from the student page it changes the PreReq dates, the start unit (before the Regular units start), the room or the trainer.
-- rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): placement steps; timing comes from lms.prereq_buffer_days and the calendars.

create function pg_temp.pd_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'PLACEMENT-DIALOG anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

-- ---------------------------------------------------------------- A. storage
create table if not exists public.batch_resource_prefs (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.intake_batches(id) on delete cascade,
  from_date date not null,
  to_date date,
  room_id uuid references public.classrooms(id) on delete set null,
  trainer_id uuid references hr.staff_profiles(id) on delete set null,
  enrolment_id uuid references public.intake_enrolments(id) on delete set null,
  reason text,
  set_by uuid default auth.uid(),
  set_at timestamptz not null default clock_timestamp(),
  constraint batch_resource_prefs_range check (to_date is null or to_date >= from_date),
  constraint batch_resource_prefs_some check (room_id is not null or trainer_id is not null));
comment on table public.batch_resource_prefs is 'PLACEMENT-DIALOG: the room / trainer an Admin chose for a batch''s classes in a date range; batch_soft_sync books it when it is free (the latest choice wins).';
create index if not exists batch_resource_prefs_batch on public.batch_resource_prefs(batch_id, from_date);
alter table public.batch_resource_prefs enable row level security;
revoke all on public.batch_resource_prefs from public, anon, authenticated;
drop policy if exists batch_resource_prefs_staff_read on public.batch_resource_prefs;
create policy batch_resource_prefs_staff_read on public.batch_resource_prefs for select to authenticated using (coalesce(public.cms_is_staff(), false));
grant select on public.batch_resource_prefs to authenticated;

alter table public.batch_students add column if not exists regular_from date;
comment on column public.batch_students.regular_from is 'PLACEMENT-DIALOG: the earliest Regular unit start an Admin chose for a student waiting for the PreReq result; on release the student joins the first unit start on or after it.';

-- ---------------------------------------------------------------- B. a PreReq run from a chosen start
-- The PreReq units placed forwards from p_start: each unit takes as many real class days as its hours need.
create or replace function public.prereq_run_plan_from(p_course text, p_calendar text, p_start date)
returns table(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
language plpgsql stable security definer set search_path to 'public', 'hr' as $$
#variable_conflict use_column
declare v_week jsonb; v_day numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; w jsonb; v_cursor date; v_need numeric; v_acc numeric;
 v_first date; v_last date; v_n integer; u record; k integer; v_total numeric; v_out jsonb := '[]'::jsonb; v_rc text;
begin
 select pc.week into v_week from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar);
 if v_week is null or p_start is null then return; end if;
 for w in select value from jsonb_array_elements(v_week) loop
  if (w->>'weekday') ~ '^[1-7]$' and (w->>'end')::time > (w->>'start')::time then
   v_day[(w->>'weekday')::int] := v_day[(w->>'weekday')::int] + extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600.0;
  end if;
 end loop;
 select sum(x) into v_total from unnest(v_day) x;
 if coalesce(v_total, 0) <= 0 then return; end if;
 v_rc := coalesce(current_setting('rto.course', true), '');
 perform set_config('rto.course', p_course, true);
 v_cursor := p_start;
 for u in select p.sort s, p.unit_id uid, cu.code c, coalesce(cu.slit_hours, cu.nominal_hours, p.weeks * v_total) h
            from public.course_prereq_units(p_course) p join public.cms_course_units cu on cu.id = p.unit_id
           order by p.sort nulls last, p.code loop
  v_need := greatest(coalesce(u.h, v_total), 0.5); v_acc := 0; v_first := null; v_last := null; v_n := 0; k := 0;
  while v_acc < v_need and k < 1500 loop
   k := k + 1;
   if v_day[extract(isodow from v_cursor)::int] > 0 and public.rto_is_teaching_day(v_cursor) then
    v_acc := v_acc + v_day[extract(isodow from v_cursor)::int]; v_n := v_n + 1; v_first := coalesce(v_first, v_cursor); v_last := v_cursor;
   end if;
   v_cursor := v_cursor + 1;
  end loop;
  if v_acc < v_need then perform set_config('rto.course', v_rc, true); return; end if;
  v_out := v_out || jsonb_build_object('sort', u.s, 'unitId', u.uid, 'code', u.c, 'hours', u.h, 'days', v_n, 'start', v_first, 'end', v_last);
 end loop;
 perform set_config('rto.course', v_rc, true);
 return query select (j->>'sort')::int, j->>'unitId', j->>'code', (j->>'hours')::numeric, (j->>'days')::int, (j->>'start')::date, (j->>'end')::date
   from jsonb_array_elements(v_out) j order by (j->>'start')::date;
end $$;
revoke all on function public.prereq_run_plan_from(text, text, date) from public, anon, authenticated;

-- The run starting on p_start (as prereq_run_ensure: reused when the batch has one with the same units and dates, else made now).
create or replace function public.prereq_run_ensure_from(p_batch uuid, p_start date)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare b public.intake_batches; g public.cohort_groups; c public.course_prereq_calendars; r record; w jsonb; v_ub uuid; v_cycle integer; v_units jsonb := '[]'::jsonb;
 v_made integer := 0; v_reused integer := 0; v_k integer; v_n integer; v_start date; v_end date;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.cohort_type <> 'prerequisite' then raise exception 'Prerequisite batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of));
 if g.id is null then return null; end if;
 select * into c from public.course_prereq_calendars where course_id = g.course_id and calendar = lower(g.calendar);
 if c.course_id is null then return null; end if;
 select min(x.start_date), max(x.end_date) into v_start, v_end from public.prereq_run_plan_from(g.course_id, g.calendar, p_start) x;
 if v_start is null then return null; end if;
 for r in select * from public.prereq_run_plan_from(g.course_id, g.calendar, p_start) x order by x.start_date loop
  select x.id into v_ub from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = r.unit_id and x.status <> 'cancelled'
     and x.start_date = r.start_date and x.end_date = r.end_date order by x.created_at limit 1;
  if v_ub is not null then
   v_reused := v_reused + 1;
  else
   if v_cycle is null then v_cycle := coalesce((select max(x.cycle) from public.intake_batch_units x where x.batch_id = b.id), 0) + 1; end if;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
    values (b.id, r.unit_id, 'prerequisite', g.course_id, r.start_date, r.end_date, b.capacity, null, null,
     left(coalesce(b.name, b.code) || ' · ' || coalesce(r.code, '') || ' · from ' || to_char(v_start, 'DD Mon YYYY'), 120),
     (select coalesce(max(x.sort), 0) + 1 from public.intake_batch_units x where x.batch_id = b.id), v_cycle)
    returning id into v_ub;
   v_n := 0;
   for w in select value from jsonb_array_elements(c.week) loop
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
     select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), r.unit_id, 'scheduled', null, null, b.id, v_ub, b.intake_id
       from generate_series(r.start_date, r.end_date, interval '1 day') d
      where extract(isodow from d)::integer = (w->>'weekday')::integer
        and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id))
        and not exists (select 1 from hr.public_holidays h where h.holiday_date = d::date and h.status = 'confirmed');
    get diagnostics v_k = row_count; v_n := v_n + v_k;
   end loop;
   update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
   v_made := v_made + 1;
  end if;
  v_units := v_units || jsonb_build_object('id', v_ub, 'unitId', r.unit_id, 'code', r.code, 'start', r.start_date, 'end', r.end_date, 'hours', r.hours, 'days', r.class_days);
 end loop;
 if v_made > 0 then
  update public.intake_batches x set
    start_date = (select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
    end_date = (select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled')
   where x.id = b.id;
  perform public.lms_audit('prereq_run_made', 'cohort', b.id::text, null, null, jsonb_build_object('from', p_start, 'start', v_start, 'end', v_end, 'units', v_units));
 end if;
 return jsonb_build_object('batchId', b.id, 'from', p_start, 'start', v_start, 'end', v_end, 'made', v_made, 'reused', v_reused, 'units', v_units);
end $$;
revoke all on function public.prereq_run_ensure_from(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- C. patches
do $patch$
declare d text;
begin
 -- the run the placement dialog made is the run the joining student gets
 d := pg_get_functiondef('public.prereq_on_demand(uuid, uuid, uuid)'::regprocedure);
 d := pg_temp.pd_patch(d, ' if p_prereq is null or p_enrolment is null then return null; end if;
', ' if p_prereq is null or p_enrolment is null then return null; end if;
 if nullif(current_setting(''lms.join_prereq_run'', true), '''') is not null then return current_setting(''lms.join_prereq_run'', true)::jsonb; end if; -- PLACEMENT-DIALOG
');
 execute d;

 -- the Admin's room / trainer for a date range is booked first when it is free (and kept as a manual choice)
 d := pg_get_functiondef('public.batch_soft_sync(uuid)'::regprocedure);
 d := pg_temp.pd_patch(d, ' v_trs uuid[]; v_rooms uuid[]; v_res jsonb; v_seats int; v_free uuid[];', ' v_trs uuid[]; v_rooms uuid[]; v_res jsonb; v_seats int; v_free uuid[]; v_pref_room uuid; v_pref_tr uuid;');
 d := pg_temp.pd_patch(d, '   v_tr := null; v_room := null;
', '   v_tr := null; v_room := null;
   select p.room_id, p.trainer_id into v_pref_room, v_pref_tr from public.batch_resource_prefs p
    where p.batch_id = p_batch and s.session_date >= p.from_date and (p.to_date is null or s.session_date <= p.to_date) order by p.set_at desc limit 1; -- PLACEMENT-DIALOG
');
 d := pg_temp.pd_patch(d, '   if v_best_tr is not null and public.trainer_free_x(v_best_tr, s.session_date, s.start_time, s.end_time) then v_tr := v_best_tr;',
   '   if v_pref_tr is not null and public.trainer_free_x(v_pref_tr, s.session_date, s.start_time, s.end_time) then v_tr := v_pref_tr;
   elsif v_best_tr is not null and public.trainer_free_x(v_best_tr, s.session_date, s.start_time, s.end_time) then v_tr := v_best_tr;');
 d := pg_temp.pd_patch(d, '   if v_best_room is not null and public.room_free_x(v_best_room, s.session_date, s.start_time, s.end_time) then v_room := v_best_room;',
   '   if v_pref_room is not null and public.room_free_x(v_pref_room, s.session_date, s.start_time, s.end_time) then v_room := v_pref_room;
   elsif v_best_room is not null and public.room_free_x(v_best_room, s.session_date, s.start_time, s.end_time) then v_room := v_best_room;');
 d := pg_temp.pd_patch(d, '   update public.class_sessions set soft = false,
     room_id = case',
   '   update public.class_sessions set soft = false,
     resources_manual = resources_manual or coalesce(v_room = v_pref_room, false) or coalesce(v_tr = v_pref_tr, false),
     room_id = case');
 execute d;

 -- a student released after the PreReq joins the Regular units from the start the Admin chose (or the first one after)
 d := pg_get_functiondef('public.prereq_hold_release_for(uuid)'::regprocedure);
 d := pg_temp.pd_patch(d, 'perform set_config(''lms.join_regular_from'', '''', true);',
   'perform set_config(''lms.join_regular_from'', coalesce((select m.regular_from::text from public.batch_students m where m.id = w.id), ''''), true); -- PLACEMENT-DIALOG');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- D. rooms and trainers for a set of classes
-- p_slots: [{id?, date, start, end, type?, room?, trainer?}]. Every active room and the course's trainers (and the current ones), with how many
-- of the classes each is busy for and the first reason; the proposal: the current one when free, else the best free one.
create or replace function public.placement_resource_options(p_course text, p_slots jsonb, p_seats integer default 1)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare v_n integer; v_cur_room uuid; v_cur_tr uuid; v_first record; v_rooms jsonb; v_trs jsonb; v_seats integer := greatest(coalesce(p_seats, 1), 1); v_linked uuid[] := '{}';
begin
 create temp table if not exists pd_slots (id uuid, d date, s time, e time, typ text, room uuid, trainer uuid) on commit drop;
 truncate pd_slots;
 insert into pd_slots select nullif(j->>'id', '')::uuid, (j->>'date')::date, (j->>'start')::time, (j->>'end')::time, coalesce(j->>'type', 'theory'),
   nullif(j->>'room', '')::uuid, nullif(j->>'trainer', '')::uuid
   from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) j where (j->>'date') is not null order by (j->>'date')::date, (j->>'start')::time limit 40;
 select count(*) into v_n from pd_slots;
 select room into v_cur_room from pd_slots where room is not null group by room order by count(*) desc limit 1;
 select trainer into v_cur_tr from pd_slots where trainer is not null group by trainer order by count(*) desc limit 1;
 select * into v_first from pd_slots order by d, s limit 1;
 if v_first.d is not null and p_course is not null then
  select coalesce(array_agg((j->>'roomId')::uuid), '{}') into v_linked
    from jsonb_array_elements(coalesce(public.course_room_candidates_x(p_course, v_first.typ, v_first.d, v_first.s, v_first.e, v_seats), '[]'::jsonb)) j;
 end if;
 select coalesce(jsonb_agg(r order by (r->>'busy')::int, (r->>'current')::boolean desc, (r->>'linked')::boolean desc, r->>'name'), '[]'::jsonb) into v_rooms from (
   select jsonb_build_object('id', c.id, 'name', c.name, 'seats', c.capacity, 'linked', c.id = any (v_linked), 'current', c.id = v_cur_room,
     'busy', case when c.capacity is not null and c.capacity < v_seats then v_n else
       (select count(*) from pd_slots t where t.room is distinct from c.id and public.room_busy_reason(c.id, t.d, t.s, t.e, t.id) is not null) end,
     'reason', coalesce(case when c.capacity is not null and c.capacity < v_seats then 'Too small (' || c.capacity || ' seats)' end,
       (select public.room_busy_reason(c.id, t.d, t.s, t.e, t.id) from pd_slots t where t.room is distinct from c.id
          and public.room_busy_reason(c.id, t.d, t.s, t.e, t.id) is not null order by t.d, t.s limit 1))) r
     from public.classrooms c where c.is_active) z;
 select coalesce(jsonb_agg(r order by (r->>'busy')::int, (r->>'current')::boolean desc, (r->>'courseTrainer')::boolean desc, (r->>'main')::boolean desc, r->>'name'), '[]'::jsonb) into v_trs from (
   select jsonb_build_object('id', p.id, 'name', btrim(concat_ws(' ', p.first_name, p.last_name)), 'courseTrainer', ct.staff_id is not null,
     'main', coalesce(ct.is_main, false), 'current', p.id = v_cur_tr,
     'busy', (select count(*) from pd_slots t where t.trainer is distinct from p.id and public.trainer_busy_reason(p.id, t.d, t.s, t.e, t.id) is not null),
     'reason', (select public.trainer_busy_reason(p.id, t.d, t.s, t.e, t.id) from pd_slots t where t.trainer is distinct from p.id
          and public.trainer_busy_reason(p.id, t.d, t.s, t.e, t.id) is not null order by t.d, t.s limit 1)) r
     from hr.staff_profiles p left join public.course_trainers ct on ct.staff_id = p.id and ct.course_id = p_course and ct.status <> 'removed'
    where p.status = 'active' and (ct.staff_id is not null or p.id = v_cur_tr)) z;
 return jsonb_build_object('classes', v_n, 'currentRoom', v_cur_room, 'currentTrainer', v_cur_tr,
   'proposedRoom', (select (r->>'id')::uuid from jsonb_array_elements(v_rooms) r where (r->>'busy')::int = 0 and v_n > 0
                     order by (r->>'current')::boolean desc, (r->>'linked')::boolean desc, r->>'name' limit 1),
   'proposedTrainer', (select (r->>'id')::uuid from jsonb_array_elements(v_trs) r where (r->>'busy')::int = 0 and v_n > 0
                        and ((r->>'courseTrainer')::boolean or (r->>'current')::boolean)
                        order by (r->>'current')::boolean desc, (r->>'main')::boolean desc, r->>'name' limit 1),
   'noCourseTrainer', not exists (select 1 from public.course_trainers ct where ct.course_id = p_course and ct.status <> 'removed'),
   'rooms', v_rooms, 'trainers', v_trs);
end $$;
revoke all on function public.placement_resource_options(text, jsonb, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------- E. the plan the dialog shows
create or replace function public.placement_plan(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare g public.cohort_groups; v_cal text; v_course text; e public.intake_enrolments; v_mode text := 'new'; r public.intake_batches; v_pb uuid;
 v_today date := (now() at time zone public.institution_tz())::date; v_buffer integer := greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
 v_need boolean; v_units jsonb; v_cur jsonb; v_run jsonb; v_target date; v_t record; v_start date; v_end date; v_custom boolean := false; v_current boolean := false;
 v_default date; v_ids uuid[]; v_existing jsonb; v_warn text[] := '{}'; v_first date; v_chosen date; v_starts jsonb; v_wait boolean := false; v_regfrom date;
 v_cur_reg date; v_locked boolean := false; v_timeline jsonb := '[]'::jsonb; v_pre_slots jsonb := '[]'::jsonb; v_reg_slots jsonb := '[]'::jsonb; v_week jsonb;
 v_pre_res jsonb; v_reg_res jsonb; v_others integer := 0; v_cfg text; v_alt uuid; v_clash boolean := false;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 v_cal := lower(coalesce(g.calendar, 'coe')); v_course := g.course_id;
 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where student_id = p_student and course_id = v_course and status in ('tentative', 'active', 'deferred', 'suspended')
   and archived_at is null order by status_changed_at desc nulls last limit 1;
 if e.id is not null and e.home_cohort_id is not null then
  v_mode := case when exists (select 1 from public.intake_batches b where b.id = e.home_cohort_id
      and coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) = g.id) then 'change' else 'other' end;
 end if;
 -- the Regular batch: the one asked for, the student's own, else the first with a free seat
 select * into r from public.intake_batches b where b.id = coalesce(p_regular_batch,
   case when v_mode = 'change' then (select x.id from public.intake_batches x where x.id = e.home_cohort_id and x.cohort_type = 'regular') end,
   public.batch_with_seat((select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date limit 1)),
   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date limit 1));
 if v_mode = 'change' then
  v_cur := public.prereq_student_run(e.id);
  if jsonb_array_length(coalesce(v_cur->'units', '[]'::jsonb)) = 0 then v_cur := null; end if;
  select s.waiting_prereq, s.regular_from into v_wait, v_regfrom from public.batch_students s
   where s.enrolment_id = e.id and s.batch_id = e.home_cohort_id and s.unit_id is null and s.archived_at is null limit 1;
  v_wait := coalesce(v_wait, false);
 end if;
 v_pb := coalesce(p_prereq_batch, nullif(v_cur->>'batchId', '')::uuid,
   public.batch_with_seat((select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null order by x.sort, x.code limit 1)),
   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null order by x.sort, x.code limit 1));
 select coalesce(jsonb_agg(jsonb_build_object('unitId', pu.unit_id, 'code', pu.code, 'name', pu.name,
     'hours', coalesce(cu.slit_hours, cu.nominal_hours), 'done', public.student_unit_satisfied(p_student, v_course, pu.unit_id)) order by pu.sort nulls last, pu.code), '[]'::jsonb)
   into v_units from public.course_prereq_units(v_course) pu join public.cms_course_units cu on cu.id = pu.unit_id;
 v_need := exists (select 1 from jsonb_array_elements(v_units) u where not (u->>'done')::boolean);
 select pc.week into v_week from public.course_prereq_calendars pc where pc.course_id = v_course and pc.calendar = v_cal;

 if r.id is null then raise exception 'This intake has no Regular batch yet.' using errcode = 'P0002'; end if;
 if v_need then
  if v_pb is null then raise exception 'This intake has no PreReq batch: add one before placing a student who needs the PreReq.' using errcode = 'P0002'; end if;
  if v_week is null then raise exception 'The course has no % PreReq calendar yet: set its weekly class times first.', upper(v_cal) using errcode = 'P0002'; end if;
  -- the default: the first Regular unit start whose run (ending before it) starts today or later
  for v_t in select x.target from public.prereq_targets(r.id, v_course, v_cal, v_today, 60) x loop
   select min(y.start_date) into v_start from public.prereq_run_plan(v_course, v_cal, v_t.target) y;
   if v_start is not null and v_start >= v_today then v_default := v_t.target; exit; end if;
  end loop;
  if p_prereq_start is not null then
   if p_prereq_start < v_today then raise exception 'The PreReq can start today at the earliest.' using errcode = '22023'; end if;
   if v_cur is not null and p_prereq_start = (v_cur->>'start')::date then v_current := true;
   else
    v_custom := true;
    select min(y.start_date), max(y.end_date) into v_start, v_end from public.prereq_run_plan_from(v_course, v_cal, p_prereq_start) y;
    if v_start is null then raise exception 'The PreReq units do not fit the calendar from %.', to_char(p_prereq_start, 'DD Mon YYYY') using errcode = '22023'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('unitId', y.unit_id, 'code', y.code, 'hours', y.hours, 'days', y.class_days, 'start', y.start_date, 'end', y.end_date) order by y.start_date), '[]'::jsonb)
      into v_run from public.prereq_run_plan_from(v_course, v_cal, p_prereq_start) y;
    select min(x.target) into v_target from public.prereq_targets(r.id, v_course, v_cal, v_end + v_buffer, 1) x;
    if v_default is not null and v_end + v_buffer >= v_default then
     v_warn := v_warn || ('These dates end on ' || to_char(v_end, 'Dy DD Mon YYYY') || ', after the unit start of ' || to_char(v_default, 'DD Mon YYYY')
       || case when v_buffer > 0 then ' (less ' || v_buffer || ' days)' else '' end || ': the Regular units start on '
       || coalesce(to_char(v_target, 'Dy DD Mon YYYY'), 'the following unit start') || ' instead.');
    end if;
   end if;
  elsif v_cur is not null then v_current := true;
  end if;
  if v_current then
   v_start := (v_cur->>'start')::date; v_end := (v_cur->>'end')::date;
   select coalesce(jsonb_agg(jsonb_build_object('unitId', u->>'unitId', 'code', u->>'code', 'hours', coalesce(cu.slit_hours, cu.nominal_hours),
       'days', (select count(distinct cs.session_date) from public.class_sessions cs where cs.unit_batch_id = (u->>'id')::uuid and cs.status <> 'cancelled'),
       'start', u->>'start', 'end', u->>'end', 'id', u->>'id') order by u->>'start'), '[]'::jsonb)
     into v_run from jsonb_array_elements(v_cur->'units') u join public.cms_course_units cu on cu.id = u->>'unitId';
   select min(x.target) into v_target from public.prereq_targets(r.id, v_course, v_cal, v_end + v_buffer, 1) x;
  elsif not v_custom then
   if v_default is null then raise exception 'No Regular unit start ahead to place the PreReq before: use Keep running on the course''s batches in Cohorts.' using errcode = 'P0002'; end if;
   v_target := v_default;
   select min(y.start_date), max(y.end_date) into v_start, v_end from public.prereq_run_plan(v_course, v_cal, v_target) y;
   select coalesce(jsonb_agg(jsonb_build_object('unitId', y.unit_id, 'code', y.code, 'hours', y.hours, 'days', y.class_days, 'start', y.start_date, 'end', y.end_date) order by y.start_date), '[]'::jsonb)
     into v_run from public.prereq_run_plan(v_course, v_cal, v_target) y;
  end if;
  -- only the units the student still needs are booked; a run already made with these dates (in this PreReq batch) is joined
  select array_agg(x.id) into v_ids from jsonb_array_elements(v_run) u
    join lateral (select x.id from public.intake_batch_units x where x.batch_id = v_pb and x.unit_id = u->>'unitId' and x.status <> 'cancelled'
                   and x.start_date = (u->>'start')::date and x.end_date = (u->>'end')::date order by x.created_at limit 1) x on true;
  if coalesce(cardinality(v_ids), 0) = jsonb_array_length(v_run) and jsonb_array_length(v_run) > 0 then
   select count(distinct a.enrolment_id) into v_others from public.batch_allocations a
    where a.batch_id = any (v_ids) and a.allocation_status in ('active', 'suspended') and a.enrolment_id is distinct from e.id;
   v_existing := jsonb_build_object('batchId', v_pb, 'unitBatchIds', to_jsonb(v_ids), 'students', v_others);
   select coalesce(jsonb_agg(jsonb_build_object('id', cs.id, 'date', cs.session_date, 'start', cs.start_time, 'end', cs.end_time, 'type', cs.session_type,
       'room', cs.room_id, 'trainer', cs.trainer_id) order by cs.session_date, cs.start_time), '[]'::jsonb) into v_pre_slots
     from (select * from public.class_sessions cs where cs.unit_batch_id = any (v_ids) and cs.status <> 'cancelled' and cs.session_date >= v_today
            order by cs.session_date, cs.start_time limit 40) cs;
  else
   v_cfg := coalesce(current_setting('rto.course', true), '');
   perform set_config('rto.course', v_course, true);
   select coalesce(jsonb_agg(jsonb_build_object('date', d.d, 'start', w->>'start', 'end', w->>'end', 'type', coalesce(w->>'type', 'theory')) order by d.d, w->>'start'), '[]'::jsonb)
     into v_pre_slots
     from (select dd::date d from generate_series(greatest(v_start, v_today), v_end, interval '1 day') dd) d
     cross join lateral jsonb_array_elements(v_week) w
    where extract(isodow from d.d)::integer = (w->>'weekday')::integer and public.rto_is_teaching_day(d.d) and d.d < greatest(v_start, v_today) + 70;
   perform set_config('rto.course', v_cfg, true);
   -- a new run cannot share class times with another run of the same PreReq batch: another PreReq batch of the intake without a clash, else refused
   if exists (select 1 from jsonb_array_elements(v_pre_slots) sl join public.class_sessions cs on cs.batch_id = v_pb and cs.session_date = (sl->>'date')::date
               and cs.status <> 'cancelled' and cs.start_time < (sl->>'end')::time and (sl->>'start')::time < cs.end_time) then
    select x.id into v_alt from public.intake_batches x
     where (x.group_id = g.id or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = g.id)) and x.cohort_type = 'prerequisite'
       and x.archived_at is null and coalesce(x.is_active, true) and x.id <> v_pb
       and not exists (select 1 from jsonb_array_elements(v_pre_slots) sl join public.class_sessions cs on cs.batch_id = x.id and cs.session_date = (sl->>'date')::date
               and cs.status <> 'cancelled' and cs.start_time < (sl->>'end')::time and (sl->>'start')::time < cs.end_time)
     order by x.sort, x.code limit 1;
    if v_alt is not null then v_pb := v_alt;
    else
     v_clash := true;
     v_warn := v_warn || ('These dates overlap another PreReq run of ' || coalesce((select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_pb), 'the PreReq batch')
       || ' at the same class times: choose dates after it, or add a second PreReq batch.');
    end if;
   end if;
  end if;
  v_pre_res := public.placement_resource_options(v_course, v_pre_slots, greatest(v_others + 1, 1));
  v_timeline := v_timeline || (select coalesce(jsonb_agg(jsonb_build_object('kind', 'prereq', 'code', u->>'code', 'start', u->>'start', 'end', u->>'end', 'hours', u->>'hours') order by u->>'start'), '[]'::jsonb) from jsonb_array_elements(v_run) u);
  v_first := v_target;
 else
  select min(x.target) into v_first from public.prereq_targets(r.id, v_course, v_cal, v_today - 1, 1) x;
 end if;

 -- the Regular start: the first unit start after the PreReq (never mid-unit); a later unit start only
 if v_mode = 'change' and not v_wait then
  select min(x.start_date) into v_cur_reg from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id
    join public.intake_batches b on b.id = x.batch_id
   where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed') and b.cohort_type = 'regular';
  v_locked := v_cur_reg is not null and (v_cur_reg <= v_today or exists (select 1 from public.lms_attendance_register ar
      where ar.unit_batch_id in (select a.batch_id from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
                                  where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed') and b.cohort_type = 'regular')));
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d), '[]'::jsonb) into v_starts from (
   select u.start_date d, string_agg(distinct cu.code, ', ') units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
    where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= coalesce(v_first, v_today)
    group by u.start_date order by u.start_date limit 12) t;
 if jsonb_array_length(v_starts) = 0 and v_first is not null then v_starts := jsonb_build_array(jsonb_build_object('date', v_first, 'units', '')); end if;
 v_first := coalesce((v_starts->0->>'date')::date, v_first);
 v_chosen := case when p_regular_start is not null then p_regular_start
                  when v_mode = 'change' and v_wait then greatest(coalesce(v_regfrom, v_first), v_first)
                  when v_mode = 'change' and v_cur_reg is not null then v_cur_reg else v_first end;
 if v_chosen is not null and v_first is not null and v_chosen < v_first and not v_locked then
  v_warn := v_warn || ('The Regular units can start on ' || to_char(v_first, 'Dy DD Mon YYYY') || ' at the earliest (the first unit start after the PreReq).');
  v_chosen := v_first;
 end if;
 if v_need then
  v_timeline := v_timeline || jsonb_build_array(jsonb_build_object('kind', 'waiting', 'start', v_end + 1, 'end', v_chosen,
    'note', 'Joins Regular only after the PreReq result and office use; if late, moves to the next unit start.'));
 end if;
 v_timeline := v_timeline || (select coalesce(jsonb_agg(jsonb_build_object('kind', 'regular', 'code', z.code, 'name', z.name, 'start', z.start_date, 'end', z.end_date) order by z.start_date, z.code), '[]'::jsonb)
   from (select distinct on (u.unit_id) u.unit_id, cu.code, cu.name, u.start_date, u.end_date from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= coalesce(v_chosen, v_today)
            and not public.student_unit_satisfied(p_student, v_course, u.unit_id)
            and u.unit_id not in (select pu.unit_id from public.course_prereq_units(v_course) pu)
          order by u.unit_id, u.start_date) z);
 select coalesce(jsonb_agg(jsonb_build_object('id', cs.id, 'date', cs.session_date, 'start', cs.start_time, 'end', cs.end_time, 'type', cs.session_type,
     'room', cs.room_id, 'trainer', cs.trainer_id) order by cs.session_date, cs.start_time), '[]'::jsonb) into v_reg_slots
   from (select * from public.class_sessions cs where cs.batch_id = r.id and cs.status <> 'cancelled' and cs.session_date >= greatest(coalesce(v_chosen, v_today), v_today)
          order by cs.session_date, cs.start_time limit 40) cs;
 v_reg_res := public.placement_resource_options(v_course, v_reg_slots, greatest(coalesce(public.batch_filled(r.id), 0) + 1, 1));

 return jsonb_build_object('mode', v_mode, 'groupId', g.id, 'courseId', v_course, 'calendar', v_cal, 'enrolmentId', e.id, 'today', v_today, 'buffer', v_buffer,
  'otherIntake', case when v_mode = 'other' then (select coalesce(b.name, b.code) from public.intake_batches b where b.id = e.home_cohort_id) end,
  'prereq', jsonb_build_object('needed', v_need, 'units', v_units, 'batchId', v_pb, 'week', coalesce(v_week, '[]'::jsonb),
     'weekHours', public.prereq_week_hours(v_course, v_cal), 'current', v_current, 'custom', v_custom, 'hasCurrent', v_cur is not null,
     'currentStart', v_cur->>'start', 'currentEnd', v_cur->>'end',
     'start', v_start, 'end', v_end, 'target', v_target, 'defaultTarget', v_default, 'run', coalesce(v_run, '[]'::jsonb),
     'hours', (select sum((u->>'hours')::numeric) from jsonb_array_elements(coalesce(v_run, '[]'::jsonb)) u),
     'days', (select sum((u->>'days')::numeric) from jsonb_array_elements(coalesce(v_run, '[]'::jsonb)) u),
     'existing', v_existing, 'clash', v_clash, 'resources', v_pre_res),
  'regular', jsonb_build_object('batchId', r.id, 'batch', coalesce(r.name, r.code), 'first', v_first, 'chosen', v_chosen, 'starts', v_starts,
     'waiting', v_wait, 'current', v_cur_reg, 'locked', v_locked, 'resources', v_reg_res),
  'timeline', v_timeline, 'warnings', to_jsonb(v_warn));
end $$;
revoke all on function public.placement_plan(uuid, uuid, date, date, uuid, uuid) from public, anon;
grant execute on function public.placement_plan(uuid, uuid, date, date, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- F. booking the chosen room / trainer
create or replace function public.placement_book(p_batch uuid, p_from date, p_to date, p_unit_batches uuid[], p_room uuid, p_trainer uuid,
  p_current_room uuid, p_current_trainer uuid, p_enrolment uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare s record; v_n integer := 0; v_warn text[] := '{}'; v_why text;
begin
 if p_batch is null or (p_room is null and p_trainer is null) or (p_room is not distinct from p_current_room and p_trainer is not distinct from p_current_trainer) then
  return jsonb_build_object('classes', 0, 'warnings', '[]'::jsonb);
 end if;
 insert into public.batch_resource_prefs(batch_id, from_date, to_date, room_id, trainer_id, enrolment_id, reason)
  values (p_batch, p_from, p_to, p_room, p_trainer, p_enrolment, nullif(btrim(coalesce(p_reason, '')), ''));
 perform public.batch_soft_sync(p_batch);
 for s in select * from public.class_sessions x where x.batch_id = p_batch and x.status <> 'cancelled' and not x.soft
            and x.session_date >= greatest(p_from, (now() at time zone public.institution_tz())::date) and (p_to is null or x.session_date <= p_to)
            and (p_unit_batches is null or x.unit_batch_id = any (p_unit_batches)) order by x.session_date, x.start_time loop
  if p_room is not null and s.room_id is distinct from p_room then
   v_why := public.room_busy_reason(p_room, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is null then update public.class_sessions set room_id = p_room, resources_manual = true where id = s.id;
   else v_warn := v_warn || ('Room not free on ' || to_char(s.session_date, 'DD Mon') || ' (' || v_why || ')'); end if;
  elsif p_room is not null then update public.class_sessions set resources_manual = true where id = s.id and not resources_manual;
  end if;
  if p_trainer is not null and s.trainer_id is distinct from p_trainer then
   v_why := public.trainer_busy_reason(p_trainer, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is null then update public.class_sessions set trainer_id = p_trainer, resources_manual = true where id = s.id;
   else v_warn := v_warn || ('Trainer not free on ' || to_char(s.session_date, 'DD Mon') || ' (' || v_why || ')'); end if;
  elsif p_trainer is not null then update public.class_sessions set resources_manual = true where id = s.id and not resources_manual;
  end if;
  v_n := v_n + 1;
 end loop;
 perform public.lms_audit('placement_resources_booked', 'cohort', p_batch::text, nullif(btrim(coalesce(p_reason, '')), ''), null,
   jsonb_build_object('from', p_from, 'to', p_to, 'room', p_room, 'trainer', p_trainer, 'classes', v_n, 'enrolment', p_enrolment, 'warnings', to_jsonb(v_warn)));
 return jsonb_build_object('classes', v_n, 'warnings', to_jsonb(v_warn[1:5]));
end $$;
revoke all on function public.placement_book(uuid, date, date, uuid[], uuid, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- G. save
create or replace function public.placement_save(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null,
  p_regular_room uuid default null, p_regular_trainer uuid default null, p_reason text default null, p_override_reason text default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare v_plan jsonb; v_pre jsonb; v_reg jsonb; v_run jsonb; v_res jsonb := '{}'::jsonb; v_enrol uuid; v_start date; v_chosen date; v_warn text[] := '{}';
 u jsonb; e public.intake_enrolments; v_moved integer := 0; v_att integer; v_book jsonb; v_ids uuid[]; v_regb uuid; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
 v_today date := (now() at time zone public.institution_tz())::date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 v_plan := public.placement_plan(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch);
 if v_plan->>'mode' = 'other' then
  raise exception 'This student is already in another intake (%): change it from their Qualification.', v_plan->>'otherIntake' using errcode = '23505';
 end if;
 v_pre := v_plan->'prereq'; v_reg := v_plan->'regular'; v_regb := (v_reg->>'batchId')::uuid;
 v_chosen := (v_reg->>'chosen')::date;
 if p_regular_start is not null and p_regular_start < (v_reg->>'first')::date and not (v_reg->>'locked')::boolean then
  raise exception 'The Regular units can start on % at the earliest (the first unit start after the PreReq).', to_char((v_reg->>'first')::date, 'DD Mon YYYY') using errcode = '22023';
 end if;
 if p_regular_start is not null and not exists (select 1 from jsonb_array_elements(v_reg->'starts') x where (x->>'date')::date = p_regular_start)
    and p_regular_start is distinct from (v_reg->>'current')::date then
  raise exception 'Choose one of the Regular unit starts offered (a unit start, never mid-unit).' using errcode = '22023';
 end if;
 if (v_pre->>'clash')::boolean then
  raise exception 'These PreReq dates overlap another run of the PreReq batch at the same class times: choose dates after it, or add a second PreReq batch.' using errcode = '23514';
 end if;
 -- the PreReq run: made or joined now
 if (v_pre->>'needed')::boolean and not (v_pre->>'current')::boolean then
  v_run := case when (v_pre->>'custom')::boolean then public.prereq_run_ensure_from((v_pre->>'batchId')::uuid, p_prereq_start)
                else public.prereq_run_ensure((v_pre->>'batchId')::uuid, (v_pre->>'target')::date) end;
  if v_run is null then raise exception 'No PreReq run fits these dates.' using errcode = '22023'; end if;
 end if;

 if v_plan->>'mode' = 'new' then
  if v_run is not null then perform set_config('lms.join_prereq_run', v_run::text, true); end if;
  perform set_config('lms.enrolment_override', coalesce(p_override_reason, ''), true);
  v_res := public.intake_enrol_student(p_group => p_group, p_student => p_student, p_regular_from => v_chosen, p_prereq_from => (v_run->>'start')::date,
    p_study_reason => null, p_regular_batch => p_regular_batch, p_prereq_batch => case when v_run is not null then (v_pre->>'batchId')::uuid end);
  perform set_config('lms.enrolment_override', '', true);
  perform set_config('lms.join_prereq_run', '', true);
  v_enrol := (v_res->>'enrolmentId')::uuid;
  v_regb := coalesce((v_res->>'cohortId')::uuid, v_regb);
  update public.batch_students set regular_from = v_chosen where enrolment_id = v_enrol and waiting_prereq and unit_id is null and archived_at is null;
 else
  v_enrol := (v_plan->>'enrolmentId')::uuid;
  select * into e from public.intake_enrolments where id = v_enrol;
  -- a new PreReq run: the student's PreReq units move to it (attendance stays with the old classes)
  if v_run is not null then
   if (v_pre->>'hasCurrent')::boolean and (v_pre->>'currentStart')::date <= v_today then
    select count(*) into v_att from public.lms_attendance_register ar
     where ar.unit_batch_id in (select x.id from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
                                 where a.enrolment_id = v_enrol and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'prerequisite');
    v_warn := v_warn || ('The current PreReq run has already started' || case when coalesce(v_att, 0) > 0 then ' (' || v_att || ' class registers are kept with it)' else '' end || '.');
   end if;
   for u in select j from jsonb_array_elements(v_run->'units') j loop
    continue when public.student_unit_satisfied(e.student_id, e.course_id, u->>'unitId');
    continue when exists (select 1 from public.batch_allocations a where a.enrolment_id = v_enrol and a.batch_id = (u->>'id')::uuid and a.allocation_status in ('active', 'suspended'));
    perform public.batch_move_student(v_enrol, (u->>'id')::uuid, 'Placement changed' || coalesce(': ' || v_reason, ''), true);
    v_moved := v_moved + 1;
   end loop;
  end if;
  -- the start unit
  if (v_reg->>'waiting')::boolean then
   update public.batch_students set regular_from = v_chosen where enrolment_id = v_enrol and waiting_prereq and unit_id is null and archived_at is null;
  elsif v_chosen is distinct from (v_reg->>'current')::date and v_chosen is not null then
   if (v_reg->>'locked')::boolean then
    raise exception 'The Regular units have already started: move single units from the student''s timeline instead.' using errcode = '22023';
   end if;
   update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: start unit changed' || coalesce(': ' || v_reason, '')
    from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
   where x.id = a.batch_id and a.enrolment_id = v_enrol and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'regular' and x.start_date > v_today;
   perform set_config('lms.prereq_release', 'on', true); perform set_config('lms.prereq_hold', 'off', true);
   perform set_config('lms.join_regular_from', v_chosen::text, true);
   v_res := public.cohort_add_member(e.home_cohort_id, v_enrol, 'home', null, 'Start unit changed' || coalesce(': ' || v_reason, ''));
   perform set_config('lms.join_regular_from', '', true); perform set_config('lms.prereq_release', '', true); perform set_config('lms.prereq_hold', '', true);
  end if;
  v_regb := coalesce(e.home_cohort_id, v_regb);
 end if;

 -- the chosen room / trainer, for exactly the PreReq run's classes and the Regular batch from the start
 if v_run is not null then
  select array_agg((j->>'id')::uuid) into v_ids from jsonb_array_elements(v_run->'units') j;
  v_book := public.placement_book((v_pre->>'batchId')::uuid, (v_run->>'start')::date, (v_run->>'end')::date, v_ids, p_prereq_room, p_prereq_trainer,
    null, null, v_enrol, v_reason);
 elsif (v_pre->>'needed')::boolean then
  select array_agg((j->>'id')::uuid) into v_ids from jsonb_array_elements(v_pre->'run') j where j ? 'id';
  v_book := public.placement_book((v_pre->>'batchId')::uuid, (v_pre->>'start')::date, (v_pre->>'end')::date, v_ids, p_prereq_room, p_prereq_trainer,
    nullif(v_pre->'resources'->>'currentRoom', '')::uuid, nullif(v_pre->'resources'->>'currentTrainer', '')::uuid, v_enrol, v_reason);
 end if;
 v_warn := v_warn || coalesce(array(select jsonb_array_elements_text(v_book->'warnings')), '{}');
 v_book := public.placement_book(v_regb, coalesce(v_chosen, v_today), null, null, p_regular_room, p_regular_trainer,
   nullif(v_reg->'resources'->>'currentRoom', '')::uuid, nullif(v_reg->'resources'->>'currentTrainer', '')::uuid, v_enrol, v_reason);
 v_warn := v_warn || coalesce(array(select jsonb_array_elements_text(v_book->'warnings')), '{}');

 perform public.lms_audit('placement_saved', 'enrolment', v_enrol::text, v_reason, null,
   jsonb_build_object('mode', v_plan->>'mode', 'group', p_group, 'prereqStart', coalesce(v_run->>'start', v_pre->>'start'), 'prereqEnd', coalesce(v_run->>'end', v_pre->>'end'),
     'regularStart', v_chosen, 'regularBatch', v_regb, 'prereqRoom', p_prereq_room, 'prereqTrainer', p_prereq_trainer, 'regularRoom', p_regular_room,
     'regularTrainer', p_regular_trainer, 'moved', v_moved));
 return v_res || jsonb_build_object('enrolmentId', v_enrol, 'mode', v_plan->>'mode', 'run', v_run, 'regularStart', v_chosen, 'moved', v_moved, 'warnings', to_jsonb(v_warn));
end $$;
revoke all on function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) to authenticated;

-- Switch view write log (AVETMISS gate: every new table)
select public.admin_view_attach('public.batch_resource_prefs');
