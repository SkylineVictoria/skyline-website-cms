-- PARALLEL-FOLLOW-MASTER (owner 2026-12-11, "sure go": the extra batches move to Monday-Sunday like their main batch). An extra Regular
-- batch (parallel_of) keeps its own copies of the main batch's unit runs, not linked to the master calendar, so UNIT-WEEK-ALIGN left 51
-- of them (b2, BSB80120 CoE batch 2) on the old dates. parallel_follow_source gives an extra batch's future unit runs the dates of the
-- main batch's run of the same unit and cycle (runs that have started, hand-set runs and cancelled ones stay), then lays its classes out
-- again from its own week (parallel_batch_mirror from tomorrow; hand-changed classes stay). master_follow_apply now calls it for the
-- extra batches of every batch it moves, so later master changes reach them too. Once now: every extra Regular batch.
-- rule-policy: technical parallel-follow-master 2026-12-11 owner (PARALLEL-FOLLOW-MASTER): extra batches follow their main batch's unit dates; no configurable value.
create or replace function public.parallel_follow_source(p_batch uuid) returns integer
 language plpgsql security definer set search_path to 'public'
as $function$
declare b public.intake_batches; v_today date := public.course_intake_today(); v_n integer;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null and parallel_of is not null;
 if b.id is null then return 0; end if;
 update public.intake_batch_units x set start_date = u.start_date, end_date = u.end_date, updated_at = now()
   from public.intake_batch_units u
  where x.batch_id = b.id and u.batch_id = b.parallel_of and u.unit_id = x.unit_id and u.cycle is not distinct from x.cycle
    and x.status <> 'cancelled' and u.status <> 'cancelled' and not coalesce(x.manual_override, false)
    and x.start_date > v_today and u.start_date > v_today
    and (x.start_date, x.end_date) is distinct from (u.start_date, u.end_date);
 get diagnostics v_n = row_count;
 if v_n > 0 then perform public.parallel_batch_mirror(b.id, v_today + 1); end if;
 return v_n;
end $function$;
revoke all on function public.parallel_follow_source(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.master_follow_apply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  -- PARALLEL-FOLLOW-MASTER: the extra batches of this batch take its new unit dates and lay out their classes again
  perform public.parallel_follow_source(p.id) from public.intake_batches p where p.parallel_of = v_b and p.archived_at is null;
 end loop;
 return null;
end $function$;

do $$
declare r record; v_n integer := 0;
begin
 for r in select id from public.intake_batches where parallel_of is not null and archived_at is null and cohort_type = 'regular' order by created_at loop
  v_n := v_n + public.parallel_follow_source(r.id);
 end loop;
 raise notice 'PARALLEL-FOLLOW-MASTER: % unit runs of extra batches moved to their main batch dates', v_n;
end $$;
