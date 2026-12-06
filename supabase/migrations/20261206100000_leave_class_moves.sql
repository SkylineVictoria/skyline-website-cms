-- LEAVE-CLASS-MOVES (owner, 2026-12-06: "when trainer is taking off he has to provide reschedule his hours which are going to be missed;
-- the same wizard asks for rescheduling hours and admin has to approve or reject. For rejected leave the class is back to schedule; if he
-- approves, admin can check the hours which are rescheduled and can overwrite them or simply approve. The student can see the class as
-- rescheduled in a proper view"; "Hours delivered should be the same as admin for staff and student based on what they can do").
--  (1) hr.leave_class_moves: the new time a trainer proposes, with the leave request, for each of their classes on the leave days.
--  (2) public.leave_class_slots(session, leave from, leave to, leaving trainer): the times the class can move to (class_reschedule_slots) with room and
--      trainer names; the leaving trainer is not offered on the leave days.
--  (3) public.hr_leave_request_classes(request, moves): the trainer's leave request together with a new time for every class on the leave
--      days (refused while one is missing, or a new time is on a leave day). Nothing moves yet.
--  (4) public.hr_leave_classes(id): the classes on the leave days with the proposed time; the trainer sees their own request too.
-- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
--  (5) public.hr_leave_decide(id, decision, note, moves): approve applies each class's new time (the admin's change where given, else the
--      trainer's proposal) through class_reschedule apply (the usual checks, the students told), then approves; a class with no new time
--      still blocks the approval. Reject / cancel: the proposals are dropped and the classes stay where they were.
--  (6) public.portal_my_delivery(): the student's units with hours delivered and every class (delivered, upcoming, rescheduled from ...,
--      waiting for a new time). my_class_schedule also returns movedFrom for a rescheduled class.
-- Nothing reportable changes (class times only; AVETMISS hours come from the delivered classes as before). Past rows are not rewritten.
begin;

-- (1)
create table if not exists hr.leave_class_moves (
  leave_id uuid not null references hr.leave_requests(id) on delete cascade,
  session_id uuid not null references public.class_sessions(id) on delete cascade,
  proposed_date date not null, proposed_start time not null, proposed_end time not null,
  proposed_room_id uuid references public.classrooms(id) on delete set null,
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  proposed_trainer_id uuid references hr.staff_profiles(id) on delete set null,
  final_date date, final_start time, final_end time, final_room_id uuid, final_trainer_id uuid,
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  admin_changed boolean not null default false,
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): a proposal is pending until the leave is decided; no configurable value.
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  status text not null default 'pending' check (status in ('pending', 'applied', 'dropped')),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz,
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  primary key (leave_id, session_id),
  check (proposed_end > proposed_start)
);
alter table hr.leave_class_moves enable row level security;
revoke all on hr.leave_class_moves from public, anon, authenticated;
select public.admin_view_attach('hr.leave_class_moves');

-- rejected or cancelled leave: the proposals are dropped, the classes stay where they were
create or replace function hr.leave_class_moves_drop() returns trigger
language plpgsql security definer set search_path = hr, public as $$
begin
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): rejected or cancelled leave keeps the classes as scheduled; no configurable value.
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  if new.status in ('rejected', 'cancelled') and old.status is distinct from new.status then
    -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): rejected or cancelled leave keeps the classes as scheduled; no configurable value.
    update hr.leave_class_moves set status = 'dropped', decided_by = auth.uid(), decided_at = now() where leave_id = new.id and status = 'pending';
  end if;
  return new;
end $$;
-- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
drop trigger if exists leave_class_moves_drop on hr.leave_requests;
-- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
create trigger leave_class_moves_drop after update of status on hr.leave_requests for each row execute function hr.leave_class_moves_drop();

-- (2)
create or replace function public.leave_class_slots(p_session uuid, p_from date, p_to date, p_profile uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare v jsonb; v_me uuid := coalesce(p_profile, hr.me_profile()); v_out jsonb := '[]'::jsonb; x jsonb; v_trs jsonb;
begin
  v := public.class_reschedule_slots(p_session);
  for x in select e from jsonb_array_elements(coalesce(v->'slots', '[]'::jsonb)) e loop
    v_trs := coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', btrim(p.first_name || ' ' || p.last_name)) order by (p.id = v_me) desc, p.first_name)
      from jsonb_array_elements_text(x->'trainers') t(id) join hr.staff_profiles p on p.id = t.id::uuid
      -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): the leaving trainer is not offered on their leave days; no configurable value.
      where not (p.id = v_me and (x->>'date')::date between p_from and coalesce(p_to, p_from))), '[]'::jsonb);
    continue when jsonb_array_length(v_trs) = 0;
    -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
    v_out := v_out || jsonb_build_object('date', x->'date', 'start', x->'start', 'end', x->'end', 'trainers', v_trs,
      'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
        from jsonb_array_elements_text(x->'rooms') t(id) join public.classrooms r on r.id = t.id::uuid), '[]'::jsonb));
  end loop;
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  return jsonb_build_object('from', v->'from', 'to', v->'to', 'minutes', v->'minutes', 'slots', v_out);
end $$;
revoke all on function public.leave_class_slots(uuid, date, date, uuid) from public, anon;
-- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
grant execute on function public.leave_class_slots(uuid, date, date, uuid) to authenticated;

-- the classes a trainer has on given days (for the leave wizard, before the request exists)
-- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
create or replace function public.hr_leave_my_classes(p_from date, p_to date) returns jsonb
-- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
language plpgsql stable security definer set search_path = public, hr as $$
declare v_me uuid := hr.me_profile();
-- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
begin
  if v_me is null then raise exception 'You need an active staff profile.' using errcode = '42501'; end if;
  if p_from is null then return '[]'::jsonb; end if;
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): a leave request covers at most a year of classes; no configurable value.
  if coalesce(p_to, p_from) < p_from or coalesce(p_to, p_from) - p_from > 366 then raise exception 'Choose up to a year.' using errcode = '22023'; end if;
  return hr.leave_trainer_classes(v_me, p_from, coalesce(p_to, p_from));
end $$;
revoke all on function public.hr_leave_my_classes(date, date) from public, anon;
grant execute on function public.hr_leave_my_classes(date, date) to authenticated;

-- (3)
create or replace function public.hr_leave_request_classes(p_request jsonb, p_moves jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_r jsonb; r hr.leave_requests; c jsonb; m jsonb; s public.class_sessions; v_missing int := 0; v_p text; v_end time;
begin
  v_r := public.hr_leave_request(p_request);
  select * into r from hr.leave_requests where id = (v_r->>'id')::uuid;
  for c in select e from jsonb_array_elements(hr.leave_trainer_classes(r.profile_id, r.start_date, r.end_date)) e loop
    -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
    select x into m from jsonb_array_elements(coalesce(p_moves, '[]'::jsonb)) x where x->>'sessionId' = c->>'id' limit 1;
    -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): every class on the leave days gets a new time with the request; no configurable value.
    if m is null or nullif(m->>'date', '') is null or nullif(m->>'start', '') is null then v_missing := v_missing + 1; continue; end if;
    select * into s from public.class_sessions where id = (c->>'id')::uuid;
    v_end := (m->>'start')::time + (s.end_time - s.start_time);
    -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): the new time of a class is outside the trainer's own leave unless another trainer takes it; no configurable value.
    if (m->>'date')::date between r.start_date and r.end_date and coalesce(nullif(m->>'trainerId', '')::uuid, r.profile_id) = r.profile_id then
      raise exception 'The new time for the class on % is in your leave. Pick another day or another trainer.', to_char(s.session_date, 'DD Mon') using errcode = '23514';
    end if;
    -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
    v_p := public.class_reschedule_problem(s.id, (m->>'date')::date, (m->>'start')::time, v_end, nullif(m->>'roomId', '')::uuid, nullif(m->>'trainerId', '')::uuid, null);
    if v_p is not null then raise exception 'The class on %: %', to_char(s.session_date, 'DD Mon'), v_p using errcode = '23514'; end if;
    insert into hr.leave_class_moves(leave_id, session_id, proposed_date, proposed_start, proposed_end, proposed_room_id, proposed_trainer_id)
      values (r.id, s.id, (m->>'date')::date, (m->>'start')::time, v_end, nullif(m->>'roomId', '')::uuid, nullif(m->>'trainerId', '')::uuid)
      on conflict (leave_id, session_id) do update set proposed_date = excluded.proposed_date, proposed_start = excluded.proposed_start,
        proposed_end = excluded.proposed_end, proposed_room_id = excluded.proposed_room_id, proposed_trainer_id = excluded.proposed_trainer_id;
  end loop;
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): every class on the leave days gets a new time with the request; no configurable value.
  if v_missing > 0 then
    raise exception 'Give each of your classes on the leave days a new time first (% left).', v_missing using errcode = '23514', hint = 'leave_classes';
  end if;
  return v_r || jsonb_build_object('classesMoved', (select count(*) from hr.leave_class_moves where leave_id = r.id));
end $fn$;
revoke all on function public.hr_leave_request_classes(jsonb, jsonb) from public, anon;
grant execute on function public.hr_leave_request_classes(jsonb, jsonb) to authenticated;

-- (4)
create or replace function hr.leave_move_json(m hr.leave_class_moves) returns jsonb
language sql stable security definer set search_path = public, hr as $$
  select case when m.leave_id is null then null else jsonb_build_object(
    'date', coalesce(m.final_date, m.proposed_date), 'start', to_char(coalesce(m.final_start, m.proposed_start), 'HH24:MI'),
    'end', to_char(coalesce(m.final_end, m.proposed_end), 'HH24:MI'),
    'roomId', coalesce(m.final_room_id, m.proposed_room_id), 'trainerId', coalesce(m.final_trainer_id, m.proposed_trainer_id),
    'room', (select name from public.classrooms where id = coalesce(m.final_room_id, m.proposed_room_id)),
    'trainer', (select btrim(p.first_name || ' ' || p.last_name) from hr.staff_profiles p where p.id = coalesce(m.final_trainer_id, m.proposed_trainer_id)),
    'proposed', jsonb_build_object('date', m.proposed_date, 'start', to_char(m.proposed_start, 'HH24:MI'), 'end', to_char(m.proposed_end, 'HH24:MI')),
    'adminChanged', m.admin_changed, 'status', m.status) end;
$$;
revoke all on function hr.leave_move_json(hr.leave_class_moves) from public, anon, authenticated;

create or replace function public.hr_leave_classes(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare r hr.leave_requests;
begin
  select * into r from hr.leave_requests where id = p_id;
  if not found then raise exception 'Leave request not found.' using errcode = 'P0002'; end if;
  if r.profile_id is distinct from hr.me_profile() and not coalesce(public.batch_admin(), false) then perform hr.require_decider(r.profile_id); end if;
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): the classes on the leave days with the trainer's proposed new time; no configurable value.
  return coalesce((select jsonb_agg(c || jsonb_build_object('move', hr.leave_move_json(m)) order by c->>'date', c->>'start')
    from jsonb_array_elements(hr.leave_trainer_classes(r.profile_id, r.start_date, r.end_date)) c
    -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
    left join hr.leave_class_moves m on m.leave_id = r.id and m.session_id = (c->>'id')::uuid and m.status = 'pending'), '[]'::jsonb);
end $$;
revoke all on function public.hr_leave_classes(uuid) from public, anon;
grant execute on function public.hr_leave_classes(uuid) to authenticated;

-- (5)
create or replace function public.hr_leave_decide(p_id uuid, p_decision text, p_note text, p_moves jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare r hr.leave_requests; c jsonb; m hr.leave_class_moves; o jsonb; s public.class_sessions;
  v_date date; v_start time; v_end time; v_room uuid; v_tr uuid; v_missing int := 0; v_reason text; v_changed boolean;
begin
 select * into r from hr.leave_requests where id = p_id for update;
 if not found then raise exception 'Leave request not found.' using errcode = 'P0002'; end if;
 perform hr.require_decider(r.profile_id);
 -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): approving applies each class's new time first; no configurable value.
 if p_decision = 'approved' then
  for c in select e from jsonb_array_elements(hr.leave_trainer_classes(r.profile_id, r.start_date, r.end_date)) e loop
   -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
   select * into m from hr.leave_class_moves where leave_id = r.id and session_id = (c->>'id')::uuid and status = 'pending';
   -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
   select x into o from jsonb_array_elements(coalesce(p_moves, '[]'::jsonb)) x where x->>'sessionId' = c->>'id' limit 1;
   -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): the admin's change wins over the trainer's proposal; no configurable value.
   if o is null and m.leave_id is null then v_missing := v_missing + 1; continue; end if;
   select * into s from public.class_sessions where id = (c->>'id')::uuid;
   v_date := coalesce(nullif(o->>'date', '')::date, m.proposed_date);
   v_start := coalesce(nullif(o->>'start', '')::time, m.proposed_start);
   v_end := v_start + (s.end_time - s.start_time);
   v_room := case when o ? 'roomId' then nullif(o->>'roomId', '')::uuid else m.proposed_room_id end;
   v_tr := case when o ? 'trainerId' then nullif(o->>'trainerId', '')::uuid else m.proposed_trainer_id end;
   v_changed := o is not null and (m.leave_id is null or v_date is distinct from m.proposed_date or v_start is distinct from m.proposed_start
     or v_room is distinct from m.proposed_room_id or v_tr is distinct from m.proposed_trainer_id);
   -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
   select x->>'key' into v_reason from jsonb_array_elements(coalesce(public.class_reschedule_rules_for(
       (select ci.course_id from public.course_intakes ci where ci.id = s.intake_id))->'reasons', '[]'::jsonb)) x
     -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
     order by (x->>'key' = 'trainer_sick') desc, (x->>'key' = 'other') desc limit 1;
   perform public.class_reschedule('apply', jsonb_build_object('sessionId', s.id, 'reason', v_reason,
     -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
     'note', 'Trainer on approved leave', 'choice', jsonb_build_object('step', 'another_day', 'date', v_date, 'start', to_char(v_start, 'HH24:MI'),
       'end', to_char(v_end, 'HH24:MI'), 'roomId', v_room, 'trainerId', v_tr)));
   insert into hr.leave_class_moves(leave_id, session_id, proposed_date, proposed_start, proposed_end, proposed_room_id, proposed_trainer_id)
     values (r.id, s.id, v_date, v_start, v_end, v_room, v_tr) on conflict (leave_id, session_id) do nothing;
   update hr.leave_class_moves set final_date = v_date, final_start = v_start, final_end = v_end, final_room_id = v_room, final_trainer_id = v_tr,
     -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
     admin_changed = v_changed, status = 'applied', decided_by = auth.uid(), decided_at = now() where leave_id = r.id and session_id = s.id;
  end loop;
  if v_missing > 0 then
   -- rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a trainer's leave is approved only after their classes on those days are rescheduled; no configurable value.
   raise exception 'Reschedule % first: this trainer has % class% on the leave days.',
     case when v_missing = 1 then 'the class' else 'the classes' end, v_missing, case when v_missing = 1 then '' else 'es' end
     using errcode = '23514', hint = 'leave_classes';
  end if;
  perform hr.leave_approve(r.id, p_note);
 elsif p_decision = 'rejected' then
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): only a pending request is rejected; no configurable value.
  if r.status <> 'pending' then raise exception 'Only a pending request can be rejected.' using errcode = '22023'; end if;
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): rejected leave keeps the classes as scheduled; no configurable value.
  update hr.leave_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = left(btrim(coalesce(p_note, '')), 1000) where id = r.id;
 else
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  raise exception 'Decision must be approved or rejected.' using errcode = '22023';
 end if;
 select * into r from hr.leave_requests where id = p_id;
 return hr.leave_request_json(r);
end $fn$;
revoke all on function public.hr_leave_decide(uuid, text, text, jsonb) from public, anon;
grant execute on function public.hr_leave_decide(uuid, text, text, jsonb) to authenticated;

create or replace function public.hr_leave_decide(p_id uuid, p_decision text, p_note text default null) returns jsonb
language sql security definer set search_path = public, hr, pg_temp as $$ select public.hr_leave_decide(p_id, p_decision, p_note, null::jsonb) $$;

-- (6)
create or replace function public.class_moved_from(p_session uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('date', ch.old->>'date', 'start', left(ch.old->>'start', 5), 'end', left(ch.old->>'end', 5),
      'reason', ch.reason_label, 'at', ch.at)
    from public.class_session_changes ch
   -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): the student sees where a rescheduled class was; no configurable value.
   where ch.session_id = p_session and ch.kind in ('moved', 'trainer', 'room', 'joined', 'online')
     and (ch.old->>'date' is distinct from ch.new->>'date' or ch.old->>'start' is distinct from ch.new->>'start')
   order by ch.at desc limit 1;
$$;
revoke all on function public.class_moved_from(uuid) from public, anon, authenticated;

create or replace function public.portal_my_delivery() returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare v_student uuid := public.portal_student_id(); v_now timestamp := (now() at time zone public.institution_tz());
begin
  -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
  if auth.uid() is null or v_student is null then raise exception 'Student access required.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(u.j order by u.sort_start nulls last, u.code) from (
    select ub.start_date sort_start, cu.code, jsonb_build_object('unitBatchId', ub.id, 'unitId', a.unit_id, 'code', cu.code, 'name', cu.name,
      'start', ub.start_date, 'end', ub.end_date, 'needed', public.unit_required_hours(a.unit_id),
      'delivered', public.delivery_hours(v_student, a.unit_id),
      'classes', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'date', s.session_date, 'start', to_char(s.start_time, 'HH24:MI'),
          -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
          'end', to_char(s.end_time, 'HH24:MI'), 'hours', public.session_hours(s.start_time, s.end_time),
          'trainer', (select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '') from hr.staff_profiles p where p.id = s.trainer_id),
          'room', (select r.name from public.classrooms r where r.id = s.room_id), 'online', s.delivery = 'online',
          -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): the student's class states, read only; no configurable value.
          'state', case when s.needs_reschedule then 'waiting' when s.status = 'cancelled' then 'replaced'
                        when public.class_delivered(s.id, s.session_date) then 'delivered'
                        -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
                        when (s.session_date + s.start_time) <= v_now then 'in_class' else 'upcoming' end,
          'movedFrom', public.class_moved_from(s.id)) order by s.session_date, s.start_time)
        from public.class_sessions s where s.unit_batch_id = ub.id), '[]'::jsonb)) j
    from (select distinct on (a.batch_id) a.batch_id, a.unit_id from public.batch_allocations a
           join public.intake_enrolments e on e.id = a.enrolment_id
          -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
          where e.student_id = v_student and e.archived_at is null and a.allocation_status in ('active', 'suspended', 'completed')) a
    join public.intake_batch_units ub on ub.id = a.batch_id
    join public.cms_course_units cu on cu.id = a.unit_id) u), '[]'::jsonb);
end $$;
revoke all on function public.portal_my_delivery() from public, anon;
grant execute on function public.portal_my_delivery() to authenticated;

-- my_class_schedule: a rescheduled class says where it was (exact text, checked)
do $p$
declare d text; a text; n integer;
begin
 -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
 d := pg_get_functiondef('public.my_class_schedule(date,date)'::regprocedure);
 -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
 a := $a$'type', cs.session_type, 'status', cs.status,$a$;
 -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'my_class_schedule anchor: %', n; end if;
 -- rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave class moves and student class view logic; no configurable value.
 d := replace(d, a, $r$'type', cs.session_type, 'status', cs.status, 'movedFrom', public.class_moved_from(cs.id), 'waiting', cs.needs_reschedule,$r$);
 execute d;
end $p$;

commit;
