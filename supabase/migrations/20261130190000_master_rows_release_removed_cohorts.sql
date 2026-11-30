-- MASTER-SAVE-AFTER-COHORTS (owner, 2026-11-30: "not allowing to change date"; the CoE save failed with
-- "update or delete on table course_coe_units violates foreign key constraint intake_batch_units_coe_schedule_id_fkey").
-- A removed (archived) cohort's unit rows, and cancelled unit rows, still pointed at the master calendar rows, so the calendar could
-- not be saved again. Now, when a CoE / VoE master row is deleted, those rows let go of it (their dates stay as history). A live
-- cohort still holds its rows: the save is refused with a message naming the cohort, instead of the database error.

create or replace function public.master_rows_release_removed_cohorts()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_live text;
begin
 if tg_table_name = 'course_coe_units' then
  update public.intake_batch_units u set coe_schedule_id = null
   where u.coe_schedule_id = old.id and (u.status = 'cancelled' or exists (select 1 from public.intake_batches b where b.id = u.batch_id and b.archived_at is not null));
  select b.name into v_live from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id where u.coe_schedule_id = old.id limit 1;
 else
  update public.intake_batch_units u set voe_schedule_id = null
   where u.voe_schedule_id = old.id and (u.status = 'cancelled' or exists (select 1 from public.intake_batches b where b.id = u.batch_id and b.archived_at is not null));
  select b.name into v_live from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id where u.voe_schedule_id = old.id limit 1;
 end if;
 if v_live is not null then
  raise exception 'The cohort % follows these % master calendar dates. Change its start date or remove it on Cohorts first.', v_live,
   case when tg_table_name = 'course_coe_units' then 'CoE' else 'VoE' end using errcode = '23503';
 end if;
 return old;
end $$;

drop trigger if exists master_rows_release_removed_cohorts on public.course_coe_units;
create trigger master_rows_release_removed_cohorts before delete on public.course_coe_units
 for each row execute function public.master_rows_release_removed_cohorts();
drop trigger if exists master_rows_release_removed_cohorts on public.course_voe_units;
create trigger master_rows_release_removed_cohorts before delete on public.course_voe_units
 for each row execute function public.master_rows_release_removed_cohorts();

-- Removed cohorts' unit rows that were left open are cancelled (they belong to an archived cohort and have no classes).
update public.intake_batch_units u set status = 'cancelled'
 where u.status <> 'cancelled' and exists (select 1 from public.intake_batches b where b.id = u.batch_id and b.archived_at is not null)
  and not exists (select 1 from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled')
  and not exists (select 1 from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended'));
