-- PROGRESS-TRACKING (owner, 2026-12-01: "not able to track finished units and remaining").
-- (1) A scheduling problem on a unit the student has finished (competent / recognised) is closed: the open ones now (Himani: BSBHRM611 and
--     BSBLDR601 "no regular batch", opened when the enrolment was confirmed, before the import's results), one opened later for such a unit
--     is stored closed, and one open when the unit is finished is closed then.
-- (2) enrolment_full_calendar also returns each finished unit's result date and outcome code (the screen lists finished and remaining units).

-- (1)
-- closed by the signed-in admin, or (a background import) the admin who started the latest aXcelerate import; left open when there is none
create function public.scheduling_closer() returns uuid
language sql stable security definer set search_path = public as $$
 select coalesce(auth.uid(), (select r.started_by from public.axcelerate_import_runs r where r.started_by is not null order by r.started_at desc limit 1));
$$;
revoke all on function public.scheduling_closer() from public, anon, authenticated;

update public.scheduling_exceptions x set status = 'resolved', resolved_at = now(), resolved_by = public.scheduling_closer(),
  resolution_note = 'The unit is finished (competent or recognised)'
 from public.intake_enrolments e
 where e.id = x.enrolment_id and x.status = 'open' and x.unit_id is not null and public.student_unit_satisfied(e.student_id, e.course_id, x.unit_id)
   and public.scheduling_closer() is not null;

create function public.scheduling_exceptions_skip_finished() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.status = 'open' and new.unit_id is not null and public.scheduling_closer() is not null and exists (select 1 from public.intake_enrolments e
     where e.id = new.enrolment_id and public.student_unit_satisfied(e.student_id, e.course_id, new.unit_id)) then
  new.status := 'resolved'; new.resolved_at := now(); new.resolved_by := public.scheduling_closer();
  new.resolution_note := 'The unit is finished (competent or recognised)';
 end if;
 return new;
end $$;
revoke all on function public.scheduling_exceptions_skip_finished() from public, anon, authenticated;
create trigger scheduling_exceptions_skip_finished before insert on public.scheduling_exceptions
  for each row execute function public.scheduling_exceptions_skip_finished();

create function public.student_units_close_problems() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.internal_status in ('completed', 'recognised') and (tg_op = 'INSERT' or old.internal_status is distinct from new.internal_status) then
  update public.scheduling_exceptions set status = 'resolved', resolved_at = now(), resolved_by = public.scheduling_closer(),
    resolution_note = 'The unit is finished (competent or recognised)'
   where enrolment_id = new.enrolment_id and unit_id = new.unit_id and status = 'open' and public.scheduling_closer() is not null;
 end if;
 return null;
end $$;
revoke all on function public.student_units_close_problems() from public, anon, authenticated;
create trigger student_units_close_problems after insert or update of internal_status on public.student_units
  for each row execute function public.student_units_close_problems();

-- (2)
create or replace function public.enrolment_full_calendar(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; g public.cohort_groups; v_cal text; v_cycle integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 select cg.* into g from public.intake_batches h join public.cohort_groups cg on cg.id = h.group_id where h.id = e.home_cohort_id;
 v_cal := coalesce(g.calendar, public.enrolment_calendar(e.id));
 select min(cycle) into v_cycle from (select cycle from public.course_coe_units where v_cal = 'coe' and course_id = e.course_id
   union all select cycle from public.course_voe_units where v_cal = 'voe' and course_id = e.course_id) c;
 return jsonb_build_object(
  'calendar', v_cal,
  'intake', case when g.id is null then null else jsonb_build_object('id', g.id, 'name', g.name, 'calendar', g.calendar, 'imported', g.imported, 'start', g.start_date,
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'type', b.cohort_type, 'name', coalesce(b.name, b.code), 'status', b.status, 'start', b.start_date, 'end', b.end_date,
        'units', (select count(*) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
        'classes', (select count(*) from public.class_sessions s where s.batch_id = b.id and s.status <> 'cancelled'),
        'mine', (select count(*) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and a.enrolment_id = e.id and a.allocation_status = 'active'))
        order by array_position(array['regular', 'prerequisite', 'catch_up'], b.cohort_type))
      from public.intake_batches b where b.group_id = g.id and b.archived_at is null), '[]'::jsonb)) end,
  'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', x.id, 'code', x.code, 'name', x.name, 'order', x.ord,
      'state', case when x.done then 'finished' when x.batch_id is not null then 'placed' else 'missing' end,
      'label', case when x.done then case when x.internal_status = 'recognised' then 'CT / RPL' else 'Competent' end
                    when x.batch_id is not null then case x.cohort_type when 'catch_up' then 'Catch-up' when 'prerequisite' then 'Prerequisite' else case when x.group_id = g.id then 'Regular' else 'Other batch' end end
                    else 'Missing' end,
      'nyc', x.internal_status = 'not_yet_competent', 'batchType', x.cohort_type, 'batch', x.batch_name, 'start', x.start_date, 'end', x.end_date,
      'nextStart', x.next_start, 'nextEnd', x.next_end, 'regularStart', x.reg_start, 'regularEnd', x.reg_end,
      'resultDate', x.outcome_recorded_at, 'outcomeCode', x.outcome_code) order by x.ord)
    from (select cu.id, cu.code, cu.name, su.internal_status, su.outcome_recorded_at::date as outcome_recorded_at, su.outcome_code,
            su.internal_status in ('completed', 'recognised') or public.student_unit_satisfied(e.student_id, e.course_id, cu.id) done,
            pl.batch_id, pl.cohort_type, pl.group_id, pl.batch_name, pl.start_date, pl.end_date, nx.next_start, nx.next_end,
            (select ub.start_date from public.intake_batch_units ub join public.intake_batches b on b.id = ub.batch_id
              where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null and ub.unit_id = cu.id and ub.status in ('planned', 'open') and ub.end_date >= current_date
              order by ub.start_date limit 1) reg_start,
            (select ub.end_date from public.intake_batch_units ub join public.intake_batches b on b.id = ub.batch_id
              where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null and ub.unit_id = cu.id and ub.status in ('planned', 'open') and ub.end_date >= current_date
              order by ub.start_date limit 1) reg_end,
            row_number() over (order by mf.first_start nulls last, coalesce(cu.sort, 9999), cu.code) ord
          from public.cms_course_units cu
          left join public.student_units su on su.enrolment_id = e.id and su.unit_id = cu.id
          left join lateral (select ub.batch_id, b.cohort_type, b.group_id, coalesce(b.name, b.code) batch_name, ub.start_date, ub.end_date
              from public.batch_allocations a join public.intake_batch_units ub on ub.id = a.batch_id join public.intake_batches b on b.id = ub.batch_id
              where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status = 'active' order by ub.start_date limit 1) pl on true
          left join lateral (select min(m.start_date) first_start from (
              select unit_id, start_date, cycle from public.course_coe_units where v_cal = 'coe' and course_id = e.course_id
              union all select unit_id, start_date, cycle from public.course_voe_units where v_cal = 'voe' and course_id = e.course_id) m
            where m.unit_id = cu.id and m.cycle is not distinct from v_cycle) mf on true
          left join lateral (select m.start_date next_start, m.end_date next_end from (
              select unit_id, start_date, end_date from public.course_coe_units where v_cal = 'coe' and course_id = e.course_id
              union all select unit_id, start_date, end_date from public.course_voe_units where v_cal = 'voe' and course_id = e.course_id) m
            where m.unit_id = cu.id and m.start_date >= current_date order by m.start_date limit 1) nx on true
          where cu.course_id = e.course_id and cu.archived_at is null) x), '[]'::jsonb));
end $$;
