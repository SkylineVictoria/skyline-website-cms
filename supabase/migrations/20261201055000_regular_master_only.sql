-- REGULAR-MASTER-ONLY (owner, 2026-12-01: "the Regular batch only inherits the master table, so don't allow changes inside Regular; if you want a
-- change, only go to catch-up").
-- An intake's Regular batch is made and rolled forward from the master calendar and the booked week only. A signed-in user can't change it by hand:
-- (1) its unit rows can't be added, removed, cancelled or have their unit or dates changed;
-- (2) its classes can't be added, removed, cancelled or moved (date, time, unit or batch).
-- Trainer, room, capacity and other status changes, attendance and placing students stay as they are. The system's own work is allowed: rolling
-- the intake forward and removing a whole intake (they set lms.master_sync), and jobs that run without a signed-in user (e.g. the holiday sync).
-- Refused changes say to use a Catch-up batch (Enrolments › Change… › Catch-up batch of its own, or Make one catch-up batch…).

create function public.regular_master_batch(p_batch uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.intake_batches b where b.id = p_batch and b.group_id is not null and b.cohort_type = 'regular');
$$;
revoke all on function public.regular_master_batch(uuid) from public, anon, authenticated;

create function public.regular_master_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_batch uuid; v_changed boolean;
begin
 if auth.uid() is null or coalesce(current_setting('lms.master_sync', true), '') = 'on' then
  return case when tg_op = 'DELETE' then old else new end;
 end if;
 v_batch := case when tg_op = 'DELETE' then old.batch_id else new.batch_id end;
 if tg_op = 'UPDATE' and old.batch_id is distinct from new.batch_id and public.regular_master_batch(old.batch_id) then v_batch := old.batch_id; end if;
 if not public.regular_master_batch(v_batch) then return case when tg_op = 'DELETE' then old else new end; end if;
 if tg_op = 'UPDATE' then
  if tg_table_name = 'intake_batch_units' then
   v_changed := new.unit_id is distinct from old.unit_id or new.batch_id is distinct from old.batch_id or new.start_date is distinct from old.start_date
     or new.end_date is distinct from old.end_date or (new.status = 'cancelled' and old.status is distinct from 'cancelled');
  else
   v_changed := new.session_date is distinct from old.session_date or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time
     or new.unit_id is distinct from old.unit_id or new.batch_id is distinct from old.batch_id or new.unit_batch_id is distinct from old.unit_batch_id
     or (new.status = 'cancelled' and old.status is distinct from 'cancelled');
  end if;
  if not v_changed then return new; end if;
 end if;
 raise exception 'The Regular batch follows the master calendar and can''t be changed by hand. For a different plan, use a Catch-up batch (Enrolments › Change… › Catch-up batch of its own, or Make one catch-up batch…).'
   using errcode = '23514';
end $$;
revoke all on function public.regular_master_guard() from public, anon, authenticated;

create trigger intake_batch_units_regular_master before insert or update or delete on public.intake_batch_units
  for each row execute function public.regular_master_guard();
create trigger class_sessions_regular_master before insert or update or delete on public.class_sessions
  for each row execute function public.regular_master_guard();

-- the system's own work on the Regular batch
do $$
declare d text; a text;
begin
  foreach a in array array['public.intake_roll_forward(uuid, date)', 'public.cohort_group_delete(uuid)'] loop
    d := pg_get_functiondef(a::regprocedure);
    if (length(d) - length(replace(d, E'\nbegin\n', ''))) / 7 <> 1 then raise exception '%: begin anchor not found once', a; end if;
    d := replace(d, E'\nbegin\n', E'\nbegin\n perform set_config(''lms.master_sync'', ''on'', true); -- REGULAR-MASTER-ONLY: the system''s own change\n');
    execute d;
  end loop;
end $$;
