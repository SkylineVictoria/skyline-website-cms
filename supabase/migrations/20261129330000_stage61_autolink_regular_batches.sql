-- STAGE 6.1 (intake retirement): every regular unit batch is tied to its master occurrence. The old paths (course wizard, aXcelerate sync, intake creation)
-- still insert cohort batches without a master link; a new batch inherits the link when a master occurrence of the same course and unit has the same dates
-- in the calendar of its intake (CoE or VoE) and is not already used. A batch with no matching occurrence stays unlinked and shows in batch_unlinked_regular().
-- The 23 existing unlinked batches are linked the same way (all matched exactly).
create function public.intake_batch_units_autolink() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_load text; v_occ uuid;
begin
 if new.batch_type <> 'regular' or new.coe_schedule_id is not null or new.voe_schedule_id is not null or new.batch_id is null then return new; end if;
 select ci.study_load into v_load from public.intake_batches ib join public.course_intakes ci on ci.id = ib.intake_id where ib.id = new.batch_id;
 if v_load = 'coe' then
  select m.id into v_occ from public.course_coe_units m where m.course_id = new.course_id and m.unit_id = new.unit_id and m.start_date = new.start_date and m.end_date = new.end_date
   and not exists (select 1 from public.intake_batch_units x where x.coe_schedule_id = m.id and x.status <> 'cancelled') limit 1;
  new.coe_schedule_id := v_occ;
 elsif v_load = 'voe' then
  select m.id into v_occ from public.course_voe_units m where m.course_id = new.course_id and m.unit_id = new.unit_id and m.start_date = new.start_date and m.end_date = new.end_date
   and not exists (select 1 from public.intake_batch_units x where x.voe_schedule_id = m.id and x.status <> 'cancelled') limit 1;
  new.voe_schedule_id := v_occ;
 end if;
 return new;
end $$;
revoke all on function public.intake_batch_units_autolink() from public, anon, authenticated;
create trigger a0_intake_batch_units_autolink before insert on public.intake_batch_units for each row execute function public.intake_batch_units_autolink();

-- Backfill: the unlinked batches that match a free occurrence exactly.
with cand as (
 select distinct on (m.id) u.id as batch_unit, m.id as occurrence, ci.study_load
 from public.intake_batch_units u join public.intake_batches ib on ib.id = u.batch_id join public.course_intakes ci on ci.id = ib.intake_id
 join public.course_voe_units m on m.course_id = u.course_id and m.unit_id = u.unit_id and m.start_date = u.start_date and m.end_date = u.end_date
 where ci.study_load = 'voe' and u.batch_type = 'regular' and u.status <> 'cancelled' and u.coe_schedule_id is null and u.voe_schedule_id is null
  and not exists (select 1 from public.intake_batch_units x where x.voe_schedule_id = m.id and x.status <> 'cancelled')
 order by m.id, u.created_at, u.id)
update public.intake_batch_units u set voe_schedule_id = cand.occurrence from cand where u.id = cand.batch_unit;
with cand as (
 select distinct on (m.id) u.id as batch_unit, m.id as occurrence
 from public.intake_batch_units u join public.intake_batches ib on ib.id = u.batch_id join public.course_intakes ci on ci.id = ib.intake_id
 join public.course_coe_units m on m.course_id = u.course_id and m.unit_id = u.unit_id and m.start_date = u.start_date and m.end_date = u.end_date
 where ci.study_load = 'coe' and u.batch_type = 'regular' and u.status <> 'cancelled' and u.coe_schedule_id is null and u.voe_schedule_id is null
  and not exists (select 1 from public.intake_batch_units x where x.coe_schedule_id = m.id and x.status <> 'cancelled')
 order by m.id, u.created_at, u.id)
update public.intake_batch_units u set coe_schedule_id = cand.occurrence from cand where u.id = cand.batch_unit;
