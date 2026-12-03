-- BATCHES-FOLLOW-MASTER (owner, 2026-12-03: "batch is the place holder of students and inherits the master calendar; sessions are
-- made from it"; "go ahead").
-- Before: a Regular batch kept its own copy of the master calendar's unit dates (intake_batch_units, linked by coe_schedule_id /
-- voe_schedule_id), and saving the CoE / VoE master calendar was refused while a live Regular batch followed those rows
-- ("The cohort … follows these … master calendar dates", MASTER-SAVE-AFTER-COHORTS 20261130190000).
-- Now the Regular batch follows the master calendar: saving the master moves its live Regular batches with it.
--  (1) A master row a live Regular batch follows is no longer refused when the save deletes it (CoE: cycles are deleted and inserted
--      again) or changes its dates (VoE: rows are updated in place). The batch's unit row is noted for the end of the save.
--  (2) At the end of the transaction (deferred constraint trigger) each noted unit row is linked to the master row of the same unit and
--      cycle. A unit that has not started yet takes the master's new dates; a started or finished unit keeps its dates (history).
--      A unit no longer in the master is cancelled when it has not started and nobody is placed in it; otherwise it is kept, unlinked.
--  (3) The batch's classes are laid out again from tomorrow (regular_batch_rebuild): delivered, past, hand-changed and cancelled classes
--      stay. Date changes reach the placed students, assessments and deviations through the unit row's existing triggers.
-- Other batches that follow a master row (none on hosted today) keep the old refusal. Nothing reportable changes; no new columns.

create or replace function public.master_follow_note(p_calendar text, p_master uuid, p_course text, p_unit text, p_cycle integer, p_unlink boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
 if to_regclass('pg_temp.master_follow_pending') is null then
  create temp table master_follow_pending (unit_row uuid primary key, calendar text, course text, unit_id text, cycle integer, master_id uuid) on commit drop;
 end if;
 insert into pg_temp.master_follow_pending(unit_row, calendar, course, unit_id, cycle, master_id)
 select u.id, p_calendar, p_course, p_unit, p_cycle, case when p_unlink then null else p_master end
 from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id
 where (case when p_calendar = 'coe' then u.coe_schedule_id else u.voe_schedule_id end) = p_master
   and u.status <> 'cancelled' and b.archived_at is null and public.regular_master_batch(b.id)
 on conflict (unit_row) do update set master_id = excluded.master_id, cycle = excluded.cycle, unit_id = excluded.unit_id;
 if p_unlink then
  perform set_config('lms.master_sync', 'on', true);
  if p_calendar = 'coe' then
   update public.intake_batch_units u set coe_schedule_id = null where u.id in (select unit_row from pg_temp.master_follow_pending) and u.coe_schedule_id = p_master;
  else
   update public.intake_batch_units u set voe_schedule_id = null where u.id in (select unit_row from pg_temp.master_follow_pending) and u.voe_schedule_id = p_master;
  end if;
 end if;
end $$;
revoke all on function public.master_follow_note(text, uuid, text, text, integer, boolean) from public, anon, authenticated;

-- (1) Deleting a master row: removed / cancelled rows let go as before; live Regular batches are noted and let go; anything else still refuses.
create or replace function public.master_rows_release_removed_cohorts()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_live text; v_cal text := case when tg_table_name = 'course_coe_units' then 'coe' else 'voe' end;
begin
 if v_cal = 'coe' then
  update public.intake_batch_units u set coe_schedule_id = null
   where u.coe_schedule_id = old.id and (u.status = 'cancelled' or exists (select 1 from public.intake_batches b where b.id = u.batch_id and b.archived_at is not null));
 else
  update public.intake_batch_units u set voe_schedule_id = null
   where u.voe_schedule_id = old.id and (u.status = 'cancelled' or exists (select 1 from public.intake_batches b where b.id = u.batch_id and b.archived_at is not null));
 end if;
 perform public.master_follow_note(v_cal, old.id, old.course_id, old.unit_id, old.cycle, true);
 if v_cal = 'coe' then
  select b.name into v_live from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id where u.coe_schedule_id = old.id limit 1;
 else
  select b.name into v_live from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id where u.voe_schedule_id = old.id limit 1;
 end if;
 if v_live is not null then
  raise exception 'The cohort % follows these % master calendar dates. Change its start date or remove it on Cohorts first.', v_live,
   upper(v_cal) using errcode = '23503';
 end if;
 return old;
end $$;

-- (1) Changing a master row's dates in place (the VoE save) notes the live Regular batches that follow it.
create or replace function public.master_rows_dates_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date then
  perform public.master_follow_note(case when tg_table_name = 'course_coe_units' then 'coe' else 'voe' end, new.id, new.course_id, new.unit_id, new.cycle, false);
 end if;
 return null;
end $$;
revoke all on function public.master_rows_dates_changed() from public, anon, authenticated;
drop trigger if exists master_rows_dates_changed on public.course_coe_units;
create trigger master_rows_dates_changed after update of start_date, end_date on public.course_coe_units
 for each row execute function public.master_rows_dates_changed();
drop trigger if exists master_rows_dates_changed on public.course_voe_units;
create trigger master_rows_dates_changed after update of start_date, end_date on public.course_voe_units
 for each row execute function public.master_rows_dates_changed();

-- (2) + (3) At the end of the save: link, move the units that have not started, cancel removed ones, lay the classes out again.
create or replace function public.master_follow_apply() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare p record; m_id uuid; m_start date; m_end date; v_today date := public.course_intake_today(); v_batches uuid[] := '{}'; v_b uuid; u public.intake_batch_units;
begin
 if to_regclass('pg_temp.master_follow_pending') is null then return null; end if;
 if not exists (select 1 from pg_temp.master_follow_pending) then return null; end if;
 perform set_config('lms.master_sync', 'on', true);
 for p in select * from pg_temp.master_follow_pending loop
  select * into u from public.intake_batch_units where id = p.unit_row;
  continue when u.id is null or u.status = 'cancelled';
  m_id := null;
  if p.calendar = 'coe' then
   select id, start_date, end_date into m_id, m_start, m_end from public.course_coe_units
    where (p.master_id is not null and id = p.master_id) or (p.master_id is null and course_id = p.course and unit_id = p.unit_id and cycle is not distinct from p.cycle)
    order by (id = p.master_id) desc nulls last limit 1;
  else
   select id, start_date, end_date into m_id, m_start, m_end from public.course_voe_units
    where (p.master_id is not null and id = p.master_id) or (p.master_id is null and course_id = p.course and unit_id = p.unit_id and cycle is not distinct from p.cycle)
    order by (id = p.master_id) desc nulls last limit 1;
  end if;
  if m_id is not null then
   update public.intake_batch_units set
     coe_schedule_id = case when p.calendar = 'coe' then m_id else coe_schedule_id end,
     voe_schedule_id = case when p.calendar = 'voe' then m_id else voe_schedule_id end,
     start_date = case when u.start_date > v_today and m_start > v_today then m_start else start_date end,
     end_date = case when u.start_date > v_today and m_start > v_today then m_end else end_date end,
     updated_at = now()
    where id = u.id;
  elsif u.start_date > v_today and not exists (select 1 from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended')) then
   update public.intake_batch_units set status = 'cancelled', updated_at = now() where id = u.id;
  end if;
  if not (u.batch_id = any(v_batches)) then v_batches := v_batches || u.batch_id; end if;
 end loop;
 truncate pg_temp.master_follow_pending;
 foreach v_b in array v_batches loop
  if exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id
             where b.id = v_b and public.cohort_week_intake(g.course_id, g.calendar) is not null) then
   perform public.regular_batch_rebuild(v_b, v_today + 1, '[]'::jsonb);
  end if;
 end loop;
 return null;
end $$;
revoke all on function public.master_follow_apply() from public, anon, authenticated;
drop trigger if exists master_follow_apply on public.course_coe_units;
create constraint trigger master_follow_apply after insert or update or delete on public.course_coe_units
 deferrable initially deferred for each row execute function public.master_follow_apply();
drop trigger if exists master_follow_apply on public.course_voe_units;
create constraint trigger master_follow_apply after insert or update or delete on public.course_voe_units
 deferrable initially deferred for each row execute function public.master_follow_apply();
