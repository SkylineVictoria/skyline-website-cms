-- BATCH-ADMIN-CONTROL (owner 2026-11-30: "allow admin to control whatever he wants" on a batch). Admins (not only RTO Managers) manage batches; a batch can be
-- edited by hand (name, dates, trainer, room, seats) with a reason; a student can be added, moved or removed by hand. Every change is recorded: date
-- changes of a master-linked batch as a deviation (existing trigger), trainer / room changes as deviations with the reason, allocations keep their reason.
-- Manual edits do not move class sessions (the Timetable does) and never edit the master timetable.
create function public.batch_admin() returns boolean
language sql stable security definer set search_path = public as $$
 select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
$$;
revoke all on function public.batch_admin() from public, anon;
grant execute on function public.batch_admin() to authenticated;

-- Admins may use every batch and scheduling action RTO Managers can.
do $$
declare f record; d text; n int := 0;
begin
 for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
   ('batch_create', 'batch_allocate', 'batch_release', 'batch_generate_regular', 'batch_set_status', 'scheduling_run', 'scheduling_exception_create_catchup', 'scheduling_exception_resolve') loop
  d := pg_get_functiondef(f.oid);
  if position('not coalesce(public.cms_is_rto_manager(), false)' in d) > 0 then
   execute replace(d, 'not coalesce(public.cms_is_rto_manager(), false)', 'not public.batch_admin()');
   n := n + 1;
  end if;
 end loop;
 if n < 7 then raise exception 'expected at least 7 functions to widen, found %', n; end if;
end $$;

-- Choices for the edit form: active trainers and rooms.
create function public.batch_edit_options() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can edit batches.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'trainers', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', btrim(s.first_name || ' ' || s.last_name)) order by s.first_name, s.last_name)
    from hr.staff_profiles s where exists (select 1 from hr.staff_roles r where r.profile_id = s.id and r.role = 'trainer' and r.revoked_at is null)), '[]'::jsonb),
  'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'capacity', c.capacity) order by c.sort, c.name) from public.classrooms c where c.is_active), '[]'::jsonb));
end $$;
revoke all on function public.batch_edit_options() from public, anon;
grant execute on function public.batch_edit_options() to authenticated;

-- Edit a batch by hand. All values are sent (empty trainer / room / seats = none).
create function public.batch_update(p_batch uuid, p_name text, p_start date, p_end date, p_trainer uuid, p_classroom uuid, p_capacity integer, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.intake_batch_units; v public.intake_batch_units; v_note text := nullif(btrim(coalesce(p_reason, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can edit batches.' using errcode = '42501'; end if;
 select * into o from public.intake_batch_units where id = p_batch for update;
 if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose a start date and an end date on or after it.' using errcode = '22023'; end if;
 if p_capacity is not null and (p_capacity < 1 or p_capacity > 1000) then raise exception 'Seats must be between 1 and 1000.' using errcode = '22023'; end if;
 update public.intake_batch_units set name = nullif(btrim(coalesce(p_name, '')), ''), start_date = p_start, end_date = p_end, trainer_id = p_trainer,
   classroom_id = p_classroom, capacity = p_capacity, updated_at = now()
  where id = p_batch returning * into v;
 if o.trainer_id is distinct from v.trainer_id then
  insert into public.batch_delivery_deviations(batch_id, kind, note, tenant_id) values (v.id, 'trainer_changed', coalesce(v_note, 'Trainer changed by hand.'), v.tenant_id);
 end if;
 if o.classroom_id is distinct from v.classroom_id then
  insert into public.batch_delivery_deviations(batch_id, kind, note, tenant_id) values (v.id, 'room_changed', coalesce(v_note, 'Room changed by hand.'), v.tenant_id);
 end if;
 if (o.start_date, o.end_date) is distinct from (v.start_date, v.end_date) and v.coe_schedule_id is null and v.voe_schedule_id is null then
  insert into public.batch_delivery_deviations(batch_id, kind, planned_start, planned_end, actual_start, actual_end, note, tenant_id)
   values (v.id, 'dates_changed', o.start_date, o.end_date, v.start_date, v.end_date, coalesce(v_note, 'Dates changed by hand.'), v.tenant_id);
 end if;
 return to_jsonb(v);
end $$;
revoke all on function public.batch_update(uuid, text, date, date, uuid, uuid, integer, text) from public, anon;
grant execute on function public.batch_update(uuid, text, date, date, uuid, uuid, integer, text) to authenticated;

-- Put a student in a batch by hand, in one step: their open place in another batch of the same unit is released first. All or nothing.
create function public.batch_move_student(p_enrolment uuid, p_batch uuid, p_reason text default null, p_override boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_unit text; v_old uuid; v public.batch_allocations; v_note text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Placed by hand');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select unit_id into v_unit from public.intake_batch_units where id = p_batch;
 if v_unit is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 select id into v_old from public.batch_allocations where enrolment_id = p_enrolment and unit_id = v_unit and allocation_status in ('active', 'suspended') for update;
 if v_old is not null then
  if (select batch_id from public.batch_allocations where id = v_old) = p_batch then raise exception 'The student is already in this batch.' using errcode = '22023'; end if;
  update public.batch_allocations set allocation_status = 'released', released_at = now(), allocation_reason = 'Moved by hand: ' || v_note where id = v_old;
 end if;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason, capacity_override, capacity_override_by)
  values (p_enrolment, v_unit, p_batch, v_note, coalesce(p_override, false), case when p_override then auth.uid() end) returning * into v;
 return jsonb_build_object('allocation', to_jsonb(v), 'moved', v_old is not null);
end $$;
revoke all on function public.batch_move_student(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.batch_move_student(uuid, uuid, text, boolean) to authenticated;
