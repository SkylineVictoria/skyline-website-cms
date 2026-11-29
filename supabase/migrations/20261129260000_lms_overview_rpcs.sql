-- PHASE 4a (continuous enrolment): read models for the new Batches and Enrolments screens, and the one batch status action. Read-only apart from batch_set_status.
create function public.lms_batches_overview(p_course text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', b.id, 'unitId', b.unit_id, 'unitCode', u.code, 'unitName', u.name, 'type', b.batch_type, 'name', b.name, 'start', b.start_date, 'end', b.end_date,
   'status', b.status, 'capacity', b.capacity,
   'allocated', (select count(*) from public.batch_allocations a where a.batch_id = b.id and a.allocation_status in ('active', 'suspended')),
   'master', case when b.coe_schedule_id is not null then 'coe' when b.voe_schedule_id is not null then 'voe' end,
   'deviations', (select count(*) from public.batch_delivery_deviations d where d.batch_id = b.id),
   'cohort', (select ib.name from public.intake_batches ib where ib.id = b.batch_id)) order by b.start_date, u.code)
  from public.intake_batch_units b join public.cms_course_units u on u.id = b.unit_id where b.course_id = p_course), '[]'::jsonb);
end $$;
revoke all on function public.lms_batches_overview(text) from public, anon;
grant execute on function public.lms_batches_overview(text) to authenticated;

create function public.lms_enrolments_overview(p_course text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'enrolmentId', en.id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'status', en.status, 'type', en.enrolment_type,
   'plannedStart', en.planned_start_date, 'expectedEnd', en.expected_end_date, 'originalEnd', en.original_end_date,
   'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', cu.id, 'code', cu.code, 'name', cu.name, 'status', coalesce(su.internal_status, 'not_scheduled'),
      'outcome', su.outcome_code, 'attempts', coalesce(su.attempts_used, 0),
      'batchStart', bb.start_date, 'batchEnd', bb.end_date, 'batchType', bb.batch_type, 'batchId', bb.id) order by cu.code)
     from public.cms_course_units cu
     left join public.student_units su on su.enrolment_id = en.id and su.unit_id = cu.id
     left join lateral (select b.id, b.start_date, b.end_date, b.batch_type from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
       where a.enrolment_id = en.id and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended') order by a.allocated_at desc limit 1) bb on true
     where cu.course_id = en.course_id), '[]'::jsonb),
   'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'unitId', x.unit_id, 'kind', x.kind, 'detail', x.detail, 'createdAt', x.created_at) order by x.created_at)
     from public.scheduling_exceptions x where x.enrolment_id = en.id and x.status = 'open'), '[]'::jsonb),
   'breaks', coalesce((select jsonb_agg(jsonb_build_object('id', sb.id, 'status', sb.approval_status, 'start', coalesce(sb.approved_start_date, sb.requested_start_date),
      'end', coalesce(sb.approved_end_date, sb.requested_end_date), 'returned', sb.actual_return_date, 'review', sb.compliance_review) order by sb.created_at)
     from public.student_breaks sb where sb.enrolment_id = en.id and sb.approval_status in ('requested', 'approved')), '[]'::jsonb))
   order by s.full_name)
  from public.intake_enrolments en join public.enrollment_students s on s.id = en.student_id
  where en.course_id = p_course and en.status in ('tentative', 'active', 'deferred', 'suspended')), '[]'::jsonb);
end $$;
revoke all on function public.lms_enrolments_overview(text) from public, anon;
grant execute on function public.lms_enrolments_overview(text) to authenticated;

create function public.batch_set_status(p_batch uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.intake_batch_units;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can change a batch.' using errcode = '42501'; end if;
 if p_status not in ('planned', 'open', 'closed', 'cancelled') then raise exception 'The status must be planned, open, closed or cancelled.' using errcode = '22023'; end if;
 update public.intake_batch_units set status = p_status where id = p_batch returning * into v;
 if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 return to_jsonb(v);
end $$;
revoke all on function public.batch_set_status(uuid, text) from public, anon;
grant execute on function public.batch_set_status(uuid, text) to authenticated;
