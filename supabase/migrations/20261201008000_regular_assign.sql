-- REGULAR-ASSIGN (owner, 2026-12-01: "allow one more button to assign the regular batch, with move to the catch-up batch").
-- (1) regular_assign(group, enrolment, unit): the unit back into the intake's Regular batch (its row for the unit that has not ended; refused when
--     the Regular batch does not run it or has already run it): the place in another batch (e.g. Catch-up) is released, the student's add-on
--     membership of the Catch-up batch for that unit ends (history kept), the catch-up plan for the unit is dropped (the "On catch-up" tag
--     follows), and the unit's open scheduling problems are resolved. One transaction.
-- (2) enrolment_full_calendar also returns, per unit, the Regular batch's dates for it when it can still be joined (regularStart / regularEnd).

create function public.regular_assign(p_group uuid, p_enrolment uuid, p_unit text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; v_row public.intake_batch_units; v_code text; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can move a unit.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 select code into v_code from public.cms_course_units where id = p_unit and course_id = g.course_id;
 if public.student_unit_satisfied(e.student_id, e.course_id, p_unit) then raise exception '% is already competent or recognised for this student.', v_code using errcode = '22023'; end if;
 select ub.* into v_row from public.intake_batch_units ub join public.intake_batches b on b.id = ub.batch_id
  where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null and ub.unit_id = p_unit and ub.status in ('planned', 'open') and ub.end_date >= current_date
  order by ub.start_date limit 1;
 if v_row.id is null then raise exception 'The Regular batch does not run % any more: keep it in catch-up.', v_code using errcode = '22023'; end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 if not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.batch_id = v_row.id and a.allocation_status = 'active') then
  perform public.batch_move_student(e.id, v_row.id, 'Moved back to the Regular batch', false);
 end if;
 update public.batch_students m set archived_at = now(), archive_reason = 'Moved back to the Regular batch', left_on = current_date
  from public.intake_batches k where m.batch_id = k.id and k.group_id = g.id and k.cohort_type = 'catch_up'
    and m.enrolment_id = e.id and m.unit_id = p_unit and m.archived_at is null;
 delete from public.enrolment_catch_ups where enrolment_id = e.id and unit_id = p_unit;
 update public.scheduling_exceptions set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Placed in the Regular batch'
  where enrolment_id = e.id and unit_id = p_unit and status = 'open';
 get diagnostics v_n = row_count;
 perform public.lms_audit('regular_assigned', 'enrolment', e.id::text, null, null, jsonb_build_object('group', g.id, 'unit', p_unit, 'unitBatch', v_row.id, 'problemsResolved', v_n));
 return jsonb_build_object('unit', v_code, 'start', v_row.start_date, 'end', v_row.end_date, 'problemsResolved', v_n);
end $$;
revoke all on function public.regular_assign(uuid, uuid, text) from public, anon;
grant execute on function public.regular_assign(uuid, uuid, text) to authenticated;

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
      'nextStart', x.next_start, 'nextEnd', x.next_end, 'regularStart', x.reg_start, 'regularEnd', x.reg_end) order by x.ord)
    from (select cu.id, cu.code, cu.name, su.internal_status,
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
