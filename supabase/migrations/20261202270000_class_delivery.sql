-- CLASS-DELIVERY (owner 2026-12-02: "any unit is completed only when the student has finished all the days SLIT needs, and the assessment
-- finished before that is not over; a deferred student's missed classes must all be given to him in a catch-up batch"; "we don't care whether
-- the student comes, but SLIT must have taught the subject for the required days"; "the teacher just clicks a button and it's done, no manual
-- entries"; the mock-up "Hours delivered" approved: "Perfect, make it a vertical view as other pages and give it a link on the menu").
--  (1) class_session_delivery: a class marked "Class done" by its trainer (or an Admin / RTO Manager): who, when, the hours (the class's planned
--      length). class_done(session) records it (not before the class starts); class_done_undo(session, reason) is Admin / RTO Manager only.
--      Classes before this release's day count as delivered (Class done did not exist then).
--  (2) delivery_hours(student, unit): the hours SLIT delivered to the student for a unit: the done classes of every unit batch the student was
--      placed in (Regular, PreReq, catch-up) while placed there and not deferred / suspended. Student attendance does not matter.
--      delivery_short(student, unit): fewer than the unit's RTO hours (cms_course_units.slit_hours, else nominal hours). Exempt: students
--      linked to aXcelerate (their results come from aXcelerate), units with no hours set.
--  (3) asm_outcome_apply: a final result (20 / 30) of an outcome signed from this release on waits ('waiting_hours', unit_delivery_waits) while
--      delivery_short; the unit then completes by itself when the class that reaches the hours is marked done (delivery_release); its end date
--      is the later of the final marking date and the last class delivered to the student. Results before this release are not re-checked.
--  (4) Reads for the "Hours delivered" page: delivery_overview() (courses and batches), delivery_batch(batch) (its units: hours needed,
--      planned, delivered), delivery_unit(unit batch) (class days with Class done, and each student's delivered hours and unit state).
--      Admin / RTO Manager see every batch; a trainer sees the batches they teach.
begin;

create table if not exists public.unit_delivery_settings (id boolean primary key default true check (id), active_from timestamptz not null default now());
insert into public.unit_delivery_settings(id) values (true) on conflict do nothing;
alter table public.unit_delivery_settings enable row level security;
-- rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY): the day the delivered-hours rule starts; fixed, no configurable value.
comment on table public.unit_delivery_settings is 'CLASS-DELIVERY: when the delivered-hours rule started (results and classes before it are not re-checked).';
select public.admin_view_attach('public.unit_delivery_settings');

create table if not exists public.class_session_delivery (
  session_id uuid primary key references public.class_sessions(id) on delete cascade,
  hours numeric(6,2) not null check (hours >= 0 and hours <= 24),
  done_at timestamptz not null default now(),
  done_by uuid,
  done_name text,
  undone_at timestamptz,
  undone_by uuid,
  undo_reason text check (undo_reason is null or char_length(undo_reason) <= 500)
);
comment on table public.class_session_delivery is 'CLASS-DELIVERY: a class marked "Class done" (taught) by its trainer or an Admin; hours = its planned length.';
alter table public.class_session_delivery enable row level security;
create policy class_session_delivery_staff_read on public.class_session_delivery for select to authenticated
  using (coalesce(public.batch_admin(), false) or public.asm_trainer_profile() is not null);
revoke all on public.class_session_delivery from anon;
select public.admin_view_attach('public.class_session_delivery');

create table if not exists public.unit_delivery_waits (
  outcome_id uuid primary key references public.asm_unit_outcomes(id) on delete cascade,
  student_id uuid not null,
  unit_id text not null,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  result text
);
create index if not exists unit_delivery_waits_open_idx on public.unit_delivery_waits(student_id, unit_id) where released_at is null;
comment on table public.unit_delivery_waits is 'CLASS-DELIVERY: final results waiting until SLIT has delivered the unit''s hours to the student.';
alter table public.unit_delivery_waits enable row level security;
create policy unit_delivery_waits_staff_read on public.unit_delivery_waits for select to authenticated using (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false));
revoke all on public.unit_delivery_waits from anon;
select public.admin_view_attach('public.unit_delivery_waits');

-- a class counts as delivered: marked done (not undone), or held before the rule started
create or replace function public.class_delivered(p_session uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.class_session_delivery d where d.session_id = p_session and d.undone_at is null)
      or p_date < (select (s.active_from at time zone public.institution_tz())::date from public.unit_delivery_settings s);
$$;

create or replace function public.unit_required_hours(p_unit text) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(cu.slit_hours, 0), nullif(cu.nominal_hours, 0))::numeric from public.cms_course_units cu where cu.id = p_unit;
$$;

-- (2) the classes of a unit delivered to a student (placed there, not paused), each class once
create or replace function public.delivery_sessions(p_student uuid, p_unit text) returns table(session_id uuid, session_date date, hours numeric, delivered boolean, paused boolean, unit_batch_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct on (s.id) s.id, s.session_date, public.session_hours(s.start_time, s.end_time), public.class_delivered(s.id, s.session_date),
    exists (select 1 from public.enrolment_pauses p where p.enrolment_id = a.enrolment_id and s.session_date >= p.start_date and s.session_date < coalesce(p.actual_return, 'infinity'::date)),
    s.unit_batch_id
  from public.batch_allocations a
  join public.intake_enrolments e on e.id = a.enrolment_id and e.student_id = p_student
  join public.class_sessions s on s.unit_batch_id = a.batch_id and s.status <> 'cancelled'
  where a.unit_id = p_unit and a.allocation_status in ('active', 'suspended', 'completed', 'released')
    and s.session_date >= coalesce(e.enrolled_on, e.planned_start_date, (a.allocated_at at time zone public.institution_tz())::date)
    and (a.released_at is null or a.allocation_status <> 'released' or s.session_date <= (a.released_at at time zone public.institution_tz())::date)
  order by s.id;
$$;

create or replace function public.delivery_hours(p_student uuid, p_unit text) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(x.hours) filter (where x.delivered and not x.paused), 0) from public.delivery_sessions(p_student, p_unit) x;
$$;

create or replace function public.delivery_last_day(p_student uuid, p_unit text) returns date
language sql stable security definer set search_path = public as $$
  select max(x.session_date) filter (where x.delivered and not x.paused) from public.delivery_sessions(p_student, p_unit) x;
$$;

create or replace function public.delivery_short(p_student uuid, p_unit text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_need numeric := public.unit_required_hours(p_unit);
begin
  if coalesce(v_need, 0) <= 0 then return false; end if;
  if not public.unit_enrolment_from_skyline_allowed(p_student) then return false; end if; -- aXcelerate-linked: results come from aXcelerate
  return public.delivery_hours(p_student, p_unit) < v_need;
end $$;
revoke all on function public.class_delivered(uuid, date), public.unit_required_hours(text), public.delivery_sessions(uuid, text), public.delivery_hours(uuid, text),
  public.delivery_last_day(uuid, text), public.delivery_short(uuid, text) from public, anon;
grant execute on function public.delivery_hours(uuid, text), public.delivery_short(uuid, text), public.unit_required_hours(text) to authenticated;

-- (3) the waiting results of a student's unit complete once the hours are delivered
create or replace function public.delivery_release(p_student uuid, p_unit text) returns integer
language plpgsql security definer set search_path = public as $$
declare w record; v text; n integer := 0;
begin
  if public.delivery_short(p_student, p_unit) then return 0; end if;
  for w in select * from public.unit_delivery_waits where student_id = p_student and unit_id = p_unit and released_at is null loop
    v := public.asm_outcome_apply(w.outcome_id, true);
    if v is distinct from 'waiting_hours' then
      update public.unit_delivery_waits set released_at = now(), result = v where outcome_id = w.outcome_id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.delivery_release(uuid, text) from public, anon, authenticated;

create function pg_temp.cd_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY): a final result waits until the unit's hours are delivered; fixed, no configurable value.
 d := pg_get_functiondef('public.asm_outcome_apply(uuid,boolean)'::regprocedure);
 d := pg_temp.cd_patch('asm_outcome_apply', d, E'  select count(*) into v_matches from lms_unit_students u2\n',
   E'  -- CLASS-DELIVERY: a final result (signed from the rule''s start) waits until SLIT has delivered the unit''s hours to the student;\n'
   || E'  -- its end date is then the later of the final marking date and the last class delivered to the student\n'
   || E'  if v_code in (''20'', ''30'') and o.created_at >= (select active_from from public.unit_delivery_settings) then\n'
   || E'    if public.delivery_short(o.student_id, o.unit_id) then\n'
   || E'      insert into public.unit_delivery_waits(outcome_id, student_id, unit_id) values (o.id, o.student_id, o.unit_id)\n'
   || E'      on conflict (outcome_id) do update set released_at = null, result = null;\n'
   || E'      return ''waiting_hours'';\n'
   || E'    end if;\n'
   || E'    v_day := greatest(v_day, coalesce(public.delivery_last_day(o.student_id, o.unit_id), v_day));\n'
   || E'  end if;\n'
   || E'  select count(*) into v_matches from lms_unit_students u2\n');
 execute d;
end $patch$;

-- (1) Class done
create or replace function public.class_done(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.class_sessions; v_me uuid := public.asm_trainer_profile(); v_name text; v_now timestamp := (now() at time zone public.institution_tz());
  v_hours numeric; v_released integer := 0; st record;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into s from public.class_sessions where id = p_session for update;
  if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
  if not (coalesce(public.batch_admin(), false) or (v_me is not null and v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id)))) then
    raise exception 'Only the class''s trainer or an Admin / RTO Manager can mark it done.' using errcode = '42501';
  end if;
  if s.status = 'cancelled' then raise exception 'This class was cancelled.' using errcode = '22023'; end if;
  if (s.session_date + s.start_time) > v_now then raise exception 'This class has not started yet.' using errcode = '22023'; end if;
  if exists (select 1 from public.class_session_delivery d where d.session_id = s.id and d.undone_at is null) then
    return jsonb_build_object('sessionId', s.id, 'already', true);
  end if;
  v_hours := public.session_hours(s.start_time, s.end_time);
  select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'Staff') into v_name from hr.staff_profiles p where p.auth_user_id = auth.uid() limit 1;
  insert into public.class_session_delivery(session_id, hours, done_by, done_name) values (s.id, v_hours, auth.uid(), coalesce(v_name, 'Administrator'))
  on conflict (session_id) do update set hours = excluded.hours, done_at = now(), done_by = excluded.done_by, done_name = excluded.done_name,
    undone_at = null, undone_by = null, undo_reason = null;
  -- the students' units waiting for these hours complete now if they are reached
  for st in select distinct e.student_id from public.batch_allocations a join public.intake_enrolments e on e.id = a.enrolment_id
            where a.batch_id = s.unit_batch_id and a.allocation_status in ('active', 'suspended', 'completed', 'released') loop
    v_released := v_released + public.delivery_release(st.student_id, s.unit_id);
  end loop;
  perform public.asm_log(case when coalesce(public.batch_admin(), false) then 'admin' else 'trainer' end, 'class_done', 'class_session', s.id::text,
    jsonb_build_object('date', s.session_date, 'hours', v_hours, 'unitBatch', s.unit_batch_id, 'completed', v_released));
  return jsonb_build_object('sessionId', s.id, 'hours', v_hours, 'completed', v_released);
end $$;
revoke all on function public.class_done(uuid) from public, anon;
grant execute on function public.class_done(uuid) to authenticated;

create or replace function public.class_done_undo(p_session uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can undo Class done.' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  update public.class_session_delivery set undone_at = now(), undone_by = auth.uid(), undo_reason = left(btrim(p_reason), 500)
   where session_id = p_session and undone_at is null;
  if not found then raise exception 'This class is not marked done.' using errcode = '22023'; end if;
  perform public.asm_log('admin', 'class_done_undone', 'class_session', p_session::text, jsonb_build_object('reason', left(btrim(p_reason), 500)));
  return jsonb_build_object('sessionId', p_session, 'undone', true);
end $$;
revoke all on function public.class_done_undo(uuid, text) from public, anon;
grant execute on function public.class_done_undo(uuid, text) to authenticated;

-- (4) reads: who sees what
create or replace function public.delivery_can_see(p_batch uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.batch_admin(), false) or (public.asm_trainer_profile() is not null and exists (
    select 1 from public.class_sessions s where s.batch_id = p_batch and public.asm_trainer_profile() = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id))));
$$;

create or replace function public.delivery_unit_numbers(p_unit_batch uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('needed', public.unit_required_hours(u.unit_id),
    'planned', coalesce(sum(public.session_hours(s.start_time, s.end_time)) filter (where s.status <> 'cancelled'), 0),
    'delivered', coalesce(sum(public.session_hours(s.start_time, s.end_time)) filter (where s.status <> 'cancelled' and public.class_delivered(s.id, s.session_date)), 0),
    'classCount', count(s.id) filter (where s.status <> 'cancelled'),
    'done', count(s.id) filter (where s.status <> 'cancelled' and public.class_delivered(s.id, s.session_date)),
    'toMark', count(s.id) filter (where s.status <> 'cancelled' and not public.class_delivered(s.id, s.session_date)
       and (s.session_date + s.start_time) <= (now() at time zone public.institution_tz())))
  from public.intake_batch_units u left join public.class_sessions s on s.unit_batch_id = u.id
  where u.id = p_unit_batch group by u.id, u.unit_id;
$$;

create or replace function public.delivery_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_admin boolean := coalesce(public.batch_admin(), false); v_me uuid := public.asm_trainer_profile();
  v_from date := (select (active_from at time zone public.institution_tz())::date from public.unit_delivery_settings); v_now timestamp := (now() at time zone public.institution_tz());
begin
  if not v_admin and v_me is null then raise exception 'Only staff see Hours delivered.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'batches', c.batches) order by c.code) from (
    select cc.id, cc.code, cc.name, jsonb_agg(jsonb_build_object('id', b.id, 'name', coalesce(b.name, b.code), 'type', b.cohort_type, 'calendar', b.calendar,
        'start', b.start_date, 'end', b.end_date, 'units', (select count(*) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
        -- only classes from the rule's start day can be waiting for Class done (earlier ones count as delivered)
        'toMark', (select count(*) from public.class_sessions s where s.batch_id = b.id and s.status <> 'cancelled' and s.session_date between v_from and v_now::date
           and (s.session_date + s.start_time) <= v_now and not exists (select 1 from public.class_session_delivery x where x.session_id = s.id and x.undone_at is null)))
        order by case b.cohort_type when 'regular' then 1 when 'prerequisite' then 2 else 3 end, b.start_date nulls last, b.name) batches
    from public.intake_batches b join public.cms_courses cc on cc.id = b.course_id
    where b.archived_at is null and exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled')
      and (v_admin or exists (select 1 from public.class_sessions s where s.batch_id = b.id and v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id))))
    group by cc.id, cc.code, cc.name) c), '[]'::jsonb);
end $$;

create or replace function public.delivery_batch(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.intake_batches;
begin
  select * into b from public.intake_batches where id = p_batch;
  if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  if not public.delivery_can_see(b.id) then raise exception 'You don''t teach this batch.' using errcode = '42501'; end if;
  return jsonb_build_object('id', b.id, 'name', coalesce(b.name, b.code), 'type', b.cohort_type, 'calendar', b.calendar,
    'students', (select count(distinct a.enrolment_id) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and a.allocation_status in ('active', 'completed')),
    'units', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'unitId', u.unit_id, 'code', cu.code, 'name', cu.name, 'start', u.start_date, 'end', u.end_date)
        || public.delivery_unit_numbers(u.id) order by u.start_date, cu.code)
      from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id where u.batch_id = b.id and u.status <> 'cancelled'), '[]'::jsonb));
end $$;

create or replace function public.delivery_unit(p_unit_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.intake_batch_units; v_admin boolean := coalesce(public.batch_admin(), false); v_me uuid := public.asm_trainer_profile();
  v_now timestamp := (now() at time zone public.institution_tz()); v_need numeric; v_from date;
begin
  select * into u from public.intake_batch_units where id = p_unit_batch;
  if u.id is null then raise exception 'Unit batch not found.' using errcode = 'P0002'; end if;
  if not public.delivery_can_see(u.batch_id) then raise exception 'You don''t teach this batch.' using errcode = '42501'; end if;
  v_need := public.unit_required_hours(u.unit_id);
  select (active_from at time zone public.institution_tz())::date into v_from from public.unit_delivery_settings;
  return jsonb_build_object('id', u.id, 'unitId', u.unit_id, 'code', (select code from public.cms_course_units where id = u.unit_id),
    'name', (select name from public.cms_course_units where id = u.unit_id), 'start', u.start_date, 'end', u.end_date, 'ruleFrom', v_from, 'canUndo', v_admin)
    || public.delivery_unit_numbers(u.id)
    || jsonb_build_object(
    'classes', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'date', s.session_date, 'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
        'hours', public.session_hours(s.start_time, s.end_time), 'cancelled', s.status = 'cancelled',
        'trainer', (select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '') from hr.staff_profiles p where p.id = s.trainer_id),
        'done', public.class_delivered(s.id, s.session_date), 'auto', s.session_date < v_from and d.session_id is null,
        'doneBy', case when d.undone_at is null then d.done_name end, 'doneAt', case when d.undone_at is null then d.done_at end,
        'started', (s.session_date + s.start_time) <= v_now,
        'canMark', s.status <> 'cancelled' and (s.session_date + s.start_time) <= v_now and not public.class_delivered(s.id, s.session_date)
          and (v_admin or (v_me is not null and v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id)))))
        order by s.session_date, s.start_time)
      from public.class_sessions s left join public.class_session_delivery d on d.session_id = s.id where s.unit_batch_id = u.id), '[]'::jsonb),
    'students', coalesce((select jsonb_agg(x.j order by x.name) from (
      select st.full_name name, jsonb_build_object('enrolmentId', e.id, 'studentId', st.id, 'name', st.full_name, 'enrolmentStatus', e.status,
        'pause', (select jsonb_build_object('kind', p.kind, 'start', p.start_date, 'back', coalesce(p.actual_return, p.expected_return)) from public.enrolment_pauses p
                   where p.enrolment_id = e.id order by p.start_date desc limit 1),
        'delivered', public.delivery_hours(st.id, u.unit_id), 'needed', v_need,
        'missedPaused', (select coalesce(sum(x2.hours), 0) from public.delivery_sessions(st.id, u.unit_id) x2 where x2.paused),
        'exempt', not public.unit_enrolment_from_skyline_allowed(st.id),
        'outcome', (select r.outcome_code from public.lms_unit_students r where r.student_id = st.id and r.unit_id = u.unit_id order by r.allocated_at desc nulls last limit 1),
        'officeUse', (select ou.status from public.asm_office_use ou where ou.student_id = st.id and ou.unit_id = u.unit_id and ou.status <> 'superseded' order by ou.created_at desc limit 1),
        'assessment', (select o.outcome from public.asm_unit_outcomes o where o.student_id = st.id and o.unit_id = u.unit_id order by o.signed_at desc nulls last limit 1),
        'waiting', exists (select 1 from public.unit_delivery_waits w where w.student_id = st.id and w.unit_id = u.unit_id and w.released_at is null)) j
      from (select distinct a.enrolment_id from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended', 'completed')) al
      join public.intake_enrolments e on e.id = al.enrolment_id join public.enrollment_students st on st.id = e.student_id) x), '[]'::jsonb));
end $$;
revoke all on function public.delivery_can_see(uuid), public.delivery_unit_numbers(uuid), public.delivery_overview(), public.delivery_batch(uuid), public.delivery_unit(uuid) from public, anon;
grant execute on function public.delivery_overview(), public.delivery_batch(uuid), public.delivery_unit(uuid) to authenticated;

commit;
