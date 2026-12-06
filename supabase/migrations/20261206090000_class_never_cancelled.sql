-- CLASS-NEVER-CANCELLED (owner 2026-12-06: "Remove delivered button fully, we will count all as delivered; we count only not delivered
-- by only allowing rescheduling class; when the teacher is off and he has a batch, admin first has to approve and reschedule the class;
-- same for any unknown reason SLIT can't deliver a class: it can't get cancelled, it must be rescheduled" / "class can only be
-- rescheduled, can't be cancelled in any way").
--  (1) class_sessions_no_drop: a class is never cancelled. A class may only leave its slot while it waits for a new time
--      (needs_reschedule, "Reschedule later") or because its hours were made up elsewhere (made_up_by = 'spread'). The course rule
--      general.allowCancel (lms.reschedule_cancellation_default) no longer opens a way round, and the waiting flag cannot be cleared while
--      the class is still out of its slot. Checked on insert too.
--  (2) catch_up_close_finished: the finished catch-up batch's future classes are no longer cancelled; they wait for a new time
--      ("Catch-up finished: move or join these classes"), like any class that cannot run.
--  (3) class_done / class_done_undo: no manual "Class done" / "Mark delivered" / Undo any more. Every class counts as delivered once it
--      has ended (class_delivered + the class-delivery-auto job, unchanged); only a class waiting to be rescheduled is not delivered.
--  (4) class_trainer_off: approved HR leave also makes the trainer off (it read Bookings time off and inactive staff only).
--  (5) Leave: public.hr_leave_classes(id) lists the trainer's classes on the leave days that still run with them; public.hr_leave_decide
--      refuses to approve while any is listed ("Reschedule ... first"). A class rescheduled to another day / trainer, or waiting for a new
--      time, no longer counts.
--  (6) Rescheduling (owner 2026-12-06: "trainer needs reschedule for all classes, also admin; give an easy and proper view"): the class's
--      trainer may always reschedule it (class_reschedule_can no longer depends on the course rule general.who), RTO Managers / batch
--      admins every class; public.class_reschedule_board(days) feeds the Reschedule classes page (admin: every class; trainer: their own):
--      the classes that need a new time (waiting, or trainer off) and the coming days' classes.
-- Past rows are not rewritten (classes already cancelled, delivered or undone stay as they are).
-- AVETMISS: no reportable column changes.
begin;

-- (1)
-- rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes are only rescheduled, never cancelled; no configurable value.
create or replace function public.class_sessions_no_drop() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  if new.status = 'cancelled' and new.made_up_by is null and not coalesce(new.needs_reschedule, false)
     -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
     and (tg_op = 'INSERT' or old.status is distinct from 'cancelled' or coalesce(old.needs_reschedule, false)) then
    -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
    raise exception 'Classes are never cancelled: reschedule it (Can''t run: a new time now, or Reschedule later).' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists class_sessions_no_drop on public.class_sessions;
create trigger class_sessions_no_drop before insert or update of status, needs_reschedule, made_up_by on public.class_sessions
  for each row execute function public.class_sessions_no_drop();

-- (2)
create or replace function public.catch_up_close_finished() returns jsonb
language plpgsql security definer set search_path = public as $function$
declare k record; v_n integer := 0; v_c integer := 0; v_x integer;
begin
 if not public.batch_admin() then return jsonb_build_object('closed', 0, 'released', 0); end if;
 for k in select b.id from public.intake_batches b where b.cohort_type = 'catch_up' and b.archived_at is null and coalesce(b.is_active, true)
            and public.catch_up_batch_finished(b.id) for update loop
  with gone as (
   -- rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a finished catch-up's future classes wait for a new time, never cancelled; no configurable value.
   update public.class_sessions s set status = 'cancelled', needs_reschedule = true, reschedule_reason = 'Catch-up finished: move or join these classes',
          updated_at = now(), updated_by = auth.uid()
    -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
    where s.batch_id = k.id and s.status = 'scheduled' and s.session_date > current_date
      and not exists (select 1 from public.class_session_delivery d where d.session_id = s.id)
      -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
      and not exists (select 1 from public.lms_attendance_register r where r.unit_batch_id = s.unit_batch_id and r.class_date = s.session_date)
   returning 1)
  select count(*) into v_x from gone;
  update public.intake_batches set is_active = false, updated_at = now() where id = k.id;
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  perform public.lms_audit('catch_up_finished', 'cohort', k.id::text, null, null, jsonb_build_object('toReschedule', v_x));
  v_n := v_n + 1; v_c := v_c + v_x;
 end loop;
 return jsonb_build_object('closed', v_n, 'released', v_c);
end $function$;

-- (3)
-- rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): delivery is automatic; no manual Class done / Undo.
create or replace function public.class_done(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  raise exception 'Classes count as delivered automatically when they end; a class that cannot run is rescheduled.' using errcode = '22023';
end $$;
create or replace function public.class_done_undo(p_session uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  raise exception 'Classes count as delivered automatically when they end; a class that cannot run is rescheduled.' using errcode = '22023';
end $$;

-- (4)
create or replace function public.class_trainer_off(p_session uuid) returns text
language sql stable security definer set search_path = public, hr as $$
  select coalesce(
    (select format('%s has time off%s', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'The trainer'),
              coalesce(' (' || nullif(btrim(o.note), '') || ')', ''))
       from unnest(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id)) t(id)
       join hr.staff_profiles p on p.id = t.id
       join public.booking_time_off o on s.session_date between o.start_date and o.end_date
        and (o.staff_id = p.id or (o.user_id is not null and o.user_id = public.trainer_booking_user(p.id)))
      limit 1),
    (select format('%s is on approved leave', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'The trainer'))
       from unnest(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id)) t(id)
       join hr.staff_profiles p on p.id = t.id
       -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
       join hr.leave_requests l on l.profile_id = p.id and l.status = 'approved' and s.session_date between l.start_date and l.end_date
      limit 1),
    (select format('%s is no longer active', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'The trainer'))
       from unnest(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id)) t(id)
       join hr.staff_profiles p on p.id = t.id
      -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
      where p.status <> 'active' limit 1))
  from public.class_sessions s where s.id = p_session;
$$;

-- (5)
create or replace function hr.leave_trainer_classes(p_profile uuid, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public, hr as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'date', s.session_date, 'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
      'unit', cu.code, 'unitName', cu.name, 'batch', coalesce(b.name, b.code), 'batchId', s.batch_id) order by s.session_date, s.start_time), '[]'::jsonb)
    from public.class_sessions s
    left join public.cms_course_units cu on cu.id = s.unit_id
    left join public.intake_batches b on b.id = s.batch_id
   -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
   where s.status = 'scheduled' and s.session_date between p_from and p_to
     and p_profile = any(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id));
$$;
revoke all on function hr.leave_trainer_classes(uuid, date, date) from public, anon, authenticated;

create or replace function public.hr_leave_classes(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare r hr.leave_requests;
begin
  select * into r from hr.leave_requests where id = p_id;
  if not found then raise exception 'Leave request not found.' using errcode = 'P0002'; end if;
  if not coalesce(public.batch_admin(), false) then perform hr.require_decider(r.profile_id); end if;
  return hr.leave_trainer_classes(r.profile_id, r.start_date, r.end_date);
end $$;
revoke all on function public.hr_leave_classes(uuid) from public, anon;
grant execute on function public.hr_leave_classes(uuid) to authenticated;

create or replace function public.hr_leave_decide(p_id uuid, p_decision text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare r hr.leave_requests; v_classes jsonb;
begin
 select * into r from hr.leave_requests where id = p_id for update;
 if not found then raise exception 'Leave request not found.' using errcode = 'P0002'; end if;
 perform hr.require_decider(r.profile_id);
 -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
 if p_decision = 'approved' then
  -- rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): a trainer's leave is approved only after their classes on those days are rescheduled; no configurable value.
  v_classes := hr.leave_trainer_classes(r.profile_id, r.start_date, r.end_date);
  if jsonb_array_length(v_classes) > 0 then
   -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
   raise exception 'Reschedule % first: this trainer has % class% on the leave days.',
     case when jsonb_array_length(v_classes) = 1 then 'the class' else 'the classes' end, jsonb_array_length(v_classes),
     case when jsonb_array_length(v_classes) = 1 then '' else 'es' end
     using errcode = '23514', hint = 'leave_classes';
  end if;
  perform hr.leave_approve(r.id, p_note);
 elsif p_decision = 'rejected' then
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  if r.status <> 'pending' then raise exception 'Only a pending request can be rejected.' using errcode = '22023'; end if;
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  update hr.leave_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = left(btrim(coalesce(p_note, '')), 1000) where id = r.id;
 else
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  raise exception 'Decision must be approved or rejected.' using errcode = '22023';
 end if;
 select * into r from hr.leave_requests where id = p_id;
 return hr.leave_request_json(r);
end $fn$;

-- (6)
-- rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): the class's trainer and RTO Managers / batch admins reschedule; no configurable value.
create or replace function public.class_reschedule_can(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.cms_is_rto_manager(), false) or coalesce(public.intake_group_can_manage(), false)
      or coalesce(public.asm_trainer_profile() = any(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id))
                  or public.asm_trainer_profile() = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id)), false)
    from public.class_sessions s where s.id = p_session;
$$;

-- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
create or replace function public.class_reschedule_board(p_days integer default 28) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare v_admin boolean := coalesce(public.cms_is_rto_manager(), false) or coalesce(public.intake_group_can_manage(), false);
  v_me uuid := public.asm_trainer_profile();
  v_today date := (now() at time zone public.institution_tz())::date;
  v_from date := coalesce((select (active_from at time zone public.institution_tz())::date from public.unit_delivery_settings), v_today - 62);
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  v_days integer := least(greatest(coalesce(p_days, 28), 1), 92);
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
  if not v_admin and v_me is null then return jsonb_build_object('admin', false, 'needs', '[]'::jsonb, 'upcoming', '[]'::jsonb); end if;
  return (
    with mine as (
      select s.*, public.class_trainer_off(s.id) as off
        from public.class_sessions s
       where s.session_date between least(v_from, v_today - 62) and v_today + v_days + 62
         and (v_admin or v_me = any(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id))
                     or v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id)))),
    rows as (
      -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
      select m.*, case when m.needs_reschedule then 'waiting'
                       -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
                       when m.status = 'scheduled' and m.off is not null and m.session_date >= v_from
                            and not public.class_delivered(m.id, m.session_date) then 'trainer_off'
                       -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
                       when m.status = 'scheduled' and m.session_date between v_today and v_today + v_days then 'upcoming' end as kind
        from mine m),
    j as (
      select r.kind, r.session_date, r.start_time, jsonb_build_object('id', r.id, 'kind', r.kind, 'date', r.session_date,
          'start', to_char(r.start_time, 'HH24:MI'), 'end', to_char(r.end_time, 'HH24:MI'),
          'unit', cu.code, 'unitName', cu.name, 'batch', coalesce(b.name, b.code), 'course', c.code,
          'trainer', (select string_agg(btrim(p.first_name || ' ' || p.last_name), ', ') from hr.staff_profiles p
                       where p.id = any(public.session_trainer_ids_b(r.trainer_id, r.batch_id, r.unit_id))),
          -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
          'why', case r.kind when 'waiting' then coalesce(r.reschedule_reason, 'Waiting for a new time') when 'trainer_off' then r.off end,
          'past', r.session_date < v_today) as item
        from rows r
        left join public.cms_course_units cu on cu.id = r.unit_id
        left join public.intake_batches b on b.id = r.batch_id
        left join public.course_intakes ci on ci.id = r.intake_id
        left join public.cms_courses c on c.id = ci.course_id
       where r.kind is not null)
    select jsonb_build_object('admin', v_admin,
      -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
      'needs', coalesce((select jsonb_agg(item order by session_date, start_time) from (select * from j where kind in ('waiting', 'trainer_off') limit 500) x), '[]'::jsonb),
      -- rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value.
      'upcoming', coalesce((select jsonb_agg(item order by session_date, start_time) from (select * from j where kind = 'upcoming' order by session_date, start_time limit 600) y), '[]'::jsonb)));
end $$;
revoke all on function public.class_reschedule_board(integer) from public, anon;
grant execute on function public.class_reschedule_board(integer) to authenticated;

commit;
