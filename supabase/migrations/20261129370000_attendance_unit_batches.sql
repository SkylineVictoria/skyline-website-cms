-- CONTINUOUS-ENROLMENT 6.3 ATTENDANCE (owner 2026-11-29: "go"). The second area moved off the intake. Hosted had no registers and no marks,
-- so nothing is converted.
--   * class_sessions.unit_batch_id is filled: the 466 existing classes are linked to the unit batch of their cohort batch, unit and date
--     (a class the link would make clash is left unlinked and counted), and trigger class_sessions_c_unit_batch_link links new or moved
--     classes the same way.
--   * class_session_roll(session): who is on a class's roll. A class of a unit batch: the students allocated to that batch (active or
--     completed, or released after the class day) whose enrolment is active and started on or before the class day. Any other class: the
--     intake's active students, as before.
--   * lms_attendance_register.unit_batch_id: a register of a unit batch class is keyed by batch and class day (unique), and keeps its
--     intake unit when the intake has one (older reports keep working); intake_unit_id may now be empty for a bridge intake without units.
--   * trainer_session_attendance / _save and admin_class_session_students use the roll and the unit batch register; the class calendar and
--     the student timeline read a unit batch register too. Marks stay per enrolment, so attendance percentages, alerts and the student's
--     view are unchanged.
begin;

alter table public.lms_attendance_register add column if not exists unit_batch_id uuid references public.intake_batch_units(id) on delete restrict;
alter table public.lms_attendance_register alter column intake_unit_id drop not null;
alter table public.lms_attendance_register drop constraint if exists lms_attendance_register_unit_check;
alter table public.lms_attendance_register add constraint lms_attendance_register_unit_check check (intake_unit_id is not null or unit_batch_id is not null);
create unique index if not exists lms_attendance_register_unit_batch_date_key on public.lms_attendance_register(unit_batch_id, class_date) where unit_batch_id is not null;

-- The unit batch a class belongs to: its cohort batch's delivery of the class's unit on the class day.
create or replace function public.class_session_unit_batch(p_batch uuid, p_unit text, p_date date)
returns uuid language sql stable security definer set search_path = public as $$
  select u.id from public.intake_batch_units u
   where u.batch_id = p_batch and u.unit_id = p_unit and p_date between u.start_date and u.end_date and u.status <> 'cancelled'
   order by u.start_date desc, u.id limit 1;
$$;
revoke all on function public.class_session_unit_batch(uuid, text, date) from public, anon, authenticated;

create or replace function public.class_sessions_unit_batch_link()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.unit_batch_id is null or (tg_op = 'UPDATE' and (new.session_date, new.unit_id, new.batch_id) is distinct from (old.session_date, old.unit_id, old.batch_id)
                                    and new.unit_batch_id is not distinct from old.unit_batch_id) then
    new.unit_batch_id := coalesce(public.class_session_unit_batch(new.batch_id, new.unit_id, new.session_date),
                                  case when tg_op = 'UPDATE' then null else new.unit_batch_id end);
  end if;
  return new;
end $$;
revoke all on function public.class_sessions_unit_batch_link() from public, anon, authenticated;
drop trigger if exists class_sessions_c_unit_batch_link on public.class_sessions;
create trigger class_sessions_c_unit_batch_link before insert or update of session_date, unit_id, batch_id on public.class_sessions
  for each row execute function public.class_sessions_unit_batch_link();

create or replace function public.class_session_roll(p_session uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct e.id from public.class_sessions cs
    join public.batch_allocations ba on ba.batch_id = cs.unit_batch_id
     -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a unit batch class's roll is the batch's allocated students; fixed, no configurable value.
     and (ba.allocation_status in ('active', 'completed') or (ba.allocation_status in ('released', 'cancelled') and ba.released_at::date > cs.session_date))
    join public.intake_enrolments e on e.id = ba.enrolment_id and e.status = 'active' and e.enrolled_on <= cs.session_date
   where cs.id = p_session and cs.unit_batch_id is not null
  union
  select e.id from public.class_sessions cs
    join public.intake_enrolments e on e.intake_id = cs.intake_id and e.status = 'active' and e.enrolled_on <= cs.session_date
   where cs.id = p_session and cs.unit_batch_id is null;
$$;
revoke all on function public.class_session_roll(uuid) from public, anon, authenticated;

create or replace function public.trainer_session_attendance(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cs public.class_sessions; v_iu uuid; v_reg public.lms_attendance_register;
begin
  select * into cs from public.class_sessions where id = p_session;
  if cs.id is null then raise exception 'Class not found' using errcode = 'P0002'; end if;
  if not (public.lms_session_trainer(p_session) or coalesce(public.cms_is_staff(), false)) then raise exception 'Only the trainer of this class can mark it' using errcode = '42501'; end if;
  select iu.id into v_iu from public.intake_units iu where iu.intake_id = cs.intake_id and iu.unit_id = cs.unit_id limit 1;
  if cs.unit_batch_id is not null then
    select * into v_reg from public.lms_attendance_register where unit_batch_id = cs.unit_batch_id and class_date = cs.session_date;
  else
    if v_iu is null then raise exception 'This class has no unit, so attendance cannot be marked' using errcode = '22023'; end if;
    select * into v_reg from public.lms_attendance_register where batch_id = cs.batch_id and intake_unit_id = v_iu and class_date = cs.session_date;
  end if;
  return jsonb_build_object('sessionId', cs.id, 'date', cs.session_date, 'start', to_char(cs.start_time, 'HH24:MI'), 'end', to_char(cs.end_time, 'HH24:MI'),
    'state', coalesce(v_reg.state, 'new'), 'canChangeFinal', coalesce(public.cms_is_rto_manager(), false), 'unitBatchId', cs.unit_batch_id,
    'students', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'name', s.full_name,
        'status', (select m.status from public.lms_attendance_marks m where m.register_id = v_reg.id and m.enrolment_id = e.id)) order by s.full_name)
      from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
      where e.id in (select public.class_session_roll(cs.id))), '[]'::jsonb));
end $$;

create or replace function public.trainer_session_attendance_save(p_session uuid, p_marks jsonb, p_state text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cs public.class_sessions; v_iu uuid; v_reg uuid; v_old text; x jsonb; v_enrol uuid; v_status text;
begin
  select * into cs from public.class_sessions where id = p_session;
  if cs.id is null then raise exception 'Class not found' using errcode = 'P0002'; end if;
  if not (public.lms_session_trainer(p_session) or coalesce(public.cms_is_rto_manager(), false)) then raise exception 'Only the trainer of this class can mark it' using errcode = '42501'; end if;
  if p_state not in ('draft', 'final') then raise exception 'Invalid state' using errcode = '22023'; end if;
  if public.rule_bool('lms.attendance_mark_from_class_date', true) and cs.session_date > public.course_intake_today() then raise exception 'Attendance can be marked on or after the class day' using errcode = '22023'; end if;
  select iu.id into v_iu from public.intake_units iu where iu.intake_id = cs.intake_id and iu.unit_id = cs.unit_id limit 1;
  if cs.unit_batch_id is not null then
    select id, state into v_reg, v_old from public.lms_attendance_register where unit_batch_id = cs.unit_batch_id and class_date = cs.session_date;
  else
    if v_iu is null then raise exception 'This class has no unit, so attendance cannot be marked' using errcode = '22023'; end if;
    select id, state into v_reg, v_old from public.lms_attendance_register where batch_id = cs.batch_id and intake_unit_id = v_iu and class_date = cs.session_date;
  end if;
  if v_old = 'final' and not coalesce(public.cms_is_rto_manager(), false) then raise exception 'This register is final. Ask an RTO Manager to change it.' using errcode = '42501'; end if;
  if cs.unit_batch_id is not null then
    insert into public.lms_attendance_register(batch_id, intake_id, intake_unit_id, unit_batch_id, class_date, state, updated_by)
    values (cs.batch_id, cs.intake_id, v_iu, cs.unit_batch_id, cs.session_date, p_state, auth.uid())
    on conflict (unit_batch_id, class_date) where unit_batch_id is not null do update set state = excluded.state, updated_at = now(), updated_by = excluded.updated_by
    returning id into v_reg;
  else
    insert into public.lms_attendance_register(batch_id, intake_id, intake_unit_id, class_date, state, updated_by) values (cs.batch_id, cs.intake_id, v_iu, cs.session_date, p_state, auth.uid())
    on conflict (batch_id, intake_unit_id, class_date) do update set state = excluded.state, updated_at = now(), updated_by = excluded.updated_by
    returning id into v_reg;
  end if;
  delete from public.lms_attendance_marks where register_id = v_reg;
  for x in select value from jsonb_array_elements(coalesce(p_marks, '[]'::jsonb)) loop
    v_enrol := (x->>'enrolmentId')::uuid; v_status := x->>'status';
    if v_status not in ('present', 'absent', 'late', 'excused') then raise exception 'Invalid attendance status' using errcode = '22023'; end if;
    if not exists (select 1 from public.class_session_roll(cs.id) r(id) where r.id = v_enrol) then
      raise exception 'Student is not on this class''s roll' using errcode = '22023';
    end if;
    insert into public.lms_attendance_marks(register_id, enrolment_id, status) values (v_reg, v_enrol, v_status);
  end loop;
  if p_state = 'final' and exists (select 1 from public.class_session_roll(cs.id) r(id)
      where not exists (select 1 from public.lms_attendance_marks m where m.register_id = v_reg and m.enrolment_id = r.id)) then
    raise exception 'Mark every student before saving as final' using errcode = '22023';
  end if;
  return jsonb_build_object('saved', true, 'state', p_state);
end $$;

create or replace function public.admin_class_session_students(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cs public.class_sessions;
begin
  if not public.admin_calendar_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  select * into cs from public.class_sessions where id = p_session;
  if cs.id is null then raise exception 'Class not found' using errcode = 'P0002'; end if;
  if cs.unit_batch_id is not null then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'email', st.email, 'joined', e.enrolled_on,
        'carryOver', e.carry_over, 'prereqFirst', e.prereq_first, 'status', e.status,
        'mark', (select m.status from public.lms_attendance_register reg join public.lms_attendance_marks m on m.register_id = reg.id and m.enrolment_id = e.id
          where reg.unit_batch_id = cs.unit_batch_id and reg.class_date = cs.session_date limit 1))
        order by st.full_name)
      from public.intake_enrolments e join public.enrollment_students st on st.id = e.student_id
      where e.id in (select public.class_session_roll(cs.id))), '[]'::jsonb);
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'email', st.email, 'joined', e.enrolled_on,
      'carryOver', e.carry_over, 'prereqFirst', e.prereq_first, 'status', e.status,
      'mark', (select m.status from public.lms_attendance_register reg join public.intake_units iu on iu.id = reg.intake_unit_id
        join public.lms_attendance_marks m on m.register_id = reg.id and m.enrolment_id = e.id
        where reg.batch_id = cs.batch_id and iu.unit_id = cs.unit_id and reg.class_date = cs.session_date limit 1))
      order by st.full_name)
    from public.intake_enrolments e join public.enrollment_students st on st.id = e.student_id
    where e.intake_id = cs.intake_id and e.status = 'active' and public.enrolment_in_session(e.id, cs.batch_id, cs.unit_id) and (cs.unit_id is null or exists (select 1 from public.rto_enrolment_units(e.id) u where u.unit_id = cs.unit_id))), '[]'::jsonb);
end $$;

-- The class calendar and the student timeline read a unit batch register too (anchored; nothing is applied unless each anchor is found).
do $$
declare r record; d text; cur text := '';
begin
  for r in select * from (values
    (0, 'public.admin_class_calendar(date,date,jsonb)', '''attendance'', (select reg.state from public.lms_attendance_register reg join public.intake_units iu on iu.id = reg.intake_unit_id', '''attendance'', coalesce((select reg2.state from public.lms_attendance_register reg2 where s.unit_batch_id is not null and reg2.unit_batch_id = s.unit_batch_id and reg2.class_date = s.session_date limit 1), (select reg.state from public.lms_attendance_register reg join public.intake_units iu on iu.id = reg.intake_unit_id', 1),
    (1, 'public.admin_class_calendar(date,date,jsonb)', 'where reg.batch_id = s.batch_id and iu.unit_id = s.unit_id and reg.class_date = s.session_date limit 1))', 'where reg.batch_id = s.batch_id and iu.unit_id = s.unit_id and reg.class_date = s.session_date limit 1)))', 1),
    (2, 'public.admin_student_timeline(uuid)', 'join public.intake_units iu on iu.id = g.intake_unit_id join public.cms_course_units u on u.id = iu.unit_id', 'left join public.intake_units iu on iu.id = g.intake_unit_id left join public.intake_batch_units gub on gub.id = g.unit_batch_id join public.cms_course_units u on u.id = coalesce(iu.unit_id, gub.unit_id)', 1)) v(ord, fn, a, b, n) order by fn, ord loop
    if r.fn <> cur then
      if cur <> '' then execute d; end if;
      cur := r.fn; d := pg_get_functiondef(r.fn::regprocedure);
    end if;
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception '%: anchor % not found % time(s)', r.fn, left(r.a, 60), r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $$;

-- Existing classes: linked to their unit batch; a class whose link would clash with another class stays unlinked (counted in the notice).
do $$
declare s record; n integer := 0; k integer := 0;
begin
  for s in select cs.id, public.class_session_unit_batch(cs.batch_id, cs.unit_id, cs.session_date) ub from public.class_sessions cs
            where cs.unit_batch_id is null and cs.batch_id is not null and cs.unit_id is not null loop
    continue when s.ub is null;
    begin
      update public.class_sessions set unit_batch_id = s.ub where id = s.id;
      n := n + 1;
    exception when others then k := k + 1;
    end;
  end loop;
  raise notice 'class sessions linked to their unit batch: %, left unlinked: %', n, k;
end $$;

commit;
