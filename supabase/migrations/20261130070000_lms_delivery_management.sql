-- Manage course cohorts and the individual unit batches beneath them.
-- Deletion is limited to unused delivery and unstarted classes. Student, attendance
-- and assessment records, historical delivery and master calendars are preserved.

create function public.lms_can_manage_delivery_course(p_course text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.cms_courses c where c.id = p_course and (
      public.tenant_is_platform_admin()
      or public.tenant_has_role(c.tenant_id, array['tenant_admin', 'staff'])
      -- Existing single-tenant deployments have legacy courses without a tenant ID.
      or (c.tenant_id is null and not exists (select 1 from public.tenants where status = 'active'))
    )
  );
$$;
revoke all on function public.lms_can_manage_delivery_course(text) from public, anon, authenticated;

create function public.cohort_update(p_cohort uuid, p_name text, p_capacity integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  before_row public.intake_batches;
  after_row public.intake_batches;
begin
  if not public.batch_admin() then
    raise exception 'Only an Admin or RTO Manager can edit a cohort.' using errcode = '42501';
  end if;

  select * into before_row from public.intake_batches where id = p_cohort and archived_at is null for update;
  if not found then
    raise exception 'Cohort not found.' using errcode = 'P0002';
  end if;
  if not public.lms_can_manage_delivery_course(coalesce(before_row.course_id, (select course_id from public.course_intakes where id = before_row.intake_id))) then
    raise exception 'You cannot edit this cohort.' using errcode = '42501';
  end if;

  p_name := nullif(btrim(p_name), '');
  if p_name is null then
    raise exception 'Enter a cohort name.' using errcode = '22023';
  end if;
  if p_capacity is distinct from before_row.capacity then
    -- Only batches still using the old cohort capacity inherit the new value.
    perform 1 from public.intake_batch_units
      where batch_id = p_cohort and capacity is not distinct from before_row.capacity and status in ('planned', 'open')
      order by id for update;

    if p_capacity is not null and exists (
      select 1 from public.intake_batch_units b
      where b.batch_id = p_cohort and b.capacity is not distinct from before_row.capacity and b.status in ('planned', 'open')
        and p_capacity < (select count(*) from public.batch_allocations a where a.batch_id = b.id and a.allocation_status in ('active', 'suspended'))
    ) then
      raise exception 'An inheriting unit batch already has more students than the proposed seat limit.' using errcode = '23514';
    end if;

    update public.intake_batch_units set capacity = p_capacity, updated_at = now()
      where batch_id = p_cohort and capacity is not distinct from before_row.capacity and status in ('planned', 'open');
  end if;

  update public.intake_batches set name = p_name, capacity = p_capacity, updated_at = now(), updated_by = auth.uid()
    where id = p_cohort returning * into after_row;
  perform public.lms_audit('cohort_updated', 'cohort', p_cohort::text, null, to_jsonb(before_row), to_jsonb(after_row));
  return to_jsonb(after_row);
end $$;

revoke all on function public.cohort_update(uuid, text, integer) from public, anon;
grant execute on function public.cohort_update(uuid, text, integer) to authenticated;

-- Pass the preview back on confirmation. Recheck it after locking the parent,
-- unit batches and classes so concurrent placements or schedule changes cannot
-- invalidate an approved deletion.
create function public.lms_delivery_delete(p_kind text, p_id uuid, p_confirm jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  cohort_row public.intake_batches;
  batch_row public.intake_batch_units;
  batch_ids uuid[];
  session_ids uuid[];
  revision text;
  blockers text[] := '{}';
  preview jsonb;
begin
  if not public.batch_admin() then
    raise exception 'Only an Admin or RTO Manager can delete a cohort or unit batch.' using errcode = '42501';
  end if;

  if p_kind = 'cohort' then
    select * into cohort_row from public.intake_batches where id = p_id and archived_at is null for update;
    if not found then
      raise exception 'Cohort not found.' using errcode = 'P0002';
    end if;
    if not public.lms_can_manage_delivery_course(coalesce(cohort_row.course_id, (select course_id from public.course_intakes where id = cohort_row.intake_id))) then
      raise exception 'You cannot delete this cohort.' using errcode = '42501';
    end if;

    -- The legacy timetable and placement functions still need a default group.
    perform 1 from public.course_intakes where id = cohort_row.intake_id for no key update;
    if not exists (select 1 from public.intake_batches where intake_id = cohort_row.intake_id and id <> p_id and archived_at is null) then
      blockers := array_append(blockers, 'This is the only remaining class group for its course schedule.');
    end if;

    perform 1 from public.intake_batch_units where batch_id = p_id order by id for update;
    select array(select id from public.intake_batch_units where batch_id = p_id order by id) into batch_ids;

    if exists (select 1 from public.batch_students where batch_id = p_id)
      or exists (select 1 from public.intake_enrolments where home_cohort_id = p_id)
      or exists (select 1 from public.lms_unit_students where batch_id = p_id) then
      blockers := array_append(blockers, 'This cohort has student membership or unit history.');
    end if;
    if exists (select 1 from public.intake_class_times where batch_id = p_id)
      or exists (select 1 from public.intake_trainers where batch_id = p_id) then
      blockers := array_append(blockers, 'This cohort is linked to an intake timetable or trainer assignment.');
    end if;
  elsif p_kind = 'unit_batch' then
    select * into batch_row from public.intake_batch_units where id = p_id for update;
    if not found then
      raise exception 'Unit batch not found.' using errcode = 'P0002';
    end if;
    if not public.lms_can_manage_delivery_course(batch_row.course_id) then
      raise exception 'You cannot delete this unit batch.' using errcode = '42501';
    end if;
    batch_ids := array[p_id];

    if exists (
      select 1 from public.class_sessions c
      where c.batch_id = batch_row.batch_id and c.unit_id = batch_row.unit_id and c.unit_batch_id is null
        and c.session_date between batch_row.start_date and batch_row.end_date
    ) then
      blockers := array_append(blockers, 'This unit has classes linked directly to its cohort.');
    end if;
  else
    raise exception 'Choose a cohort or a unit batch.' using errcode = '22023';
  end if;

  perform 1 from public.class_sessions
    where unit_batch_id = any(batch_ids) or (p_kind = 'cohort' and batch_id = p_id)
    order by id for update;
  select array(
    select id from public.class_sessions
    where unit_batch_id = any(batch_ids) or (p_kind = 'cohort' and batch_id = p_id)
    order by id
  ) into session_ids;

  if exists (select 1 from public.batch_allocations where batch_id = any(batch_ids)) then
    blockers := array_append(blockers, 'Students have current or historical places in these unit batches.');
  end if;
  if exists (select 1 from public.asm_assignments where unit_batch_id = any(batch_ids))
    or exists (select 1 from public.lms_attendance_register where unit_batch_id = any(batch_ids) or (p_kind = 'cohort' and batch_id = p_id))
    or exists (select 1 from public.sign_batch_sends where unit_batch_id = any(batch_ids)) then
    blockers := array_append(blockers, 'This delivery has assessments, attendance or documents sent for signing.');
  end if;
  if exists (select 1 from public.class_sessions where id = any(session_ids) and (status is distinct from 'scheduled' or session_date <= public.course_intake_today()))
    or exists (select 1 from public.class_sessions where joined_session_id = any(session_ids))
    or exists (select 1 from public.class_session_changes where session_id = any(session_ids)) then
    blockers := array_append(blockers, 'One or more classes have already started, were changed, or are linked to another class.');
  end if;
  -- The existing class deletion trigger recalculates automatic AVETMISS
  -- delivery locations for the same intake and unit, including other cohorts.
  if exists (
    select 1 from public.class_sessions c
    join public.lms_unit_students u on u.intake_id = c.intake_id and u.unit_id = c.unit_id
    where c.id = any(session_ids) and (u.location_is_auto or u.location_id is null)
  ) then
    blockers := array_append(blockers, 'These classes are linked to automatic delivery locations on student records.');
  end if;

  select md5(batch_ids::text || ':' || coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]'::jsonb)::text)
    into revision from public.class_sessions c where c.id = any(session_ids);
  preview := jsonb_build_object('unitBatches', cardinality(batch_ids), 'sessions', cardinality(session_ids),
    'revision', revision, 'blockers', to_jsonb(blockers));
  if p_confirm is null then return preview; end if;
  if cardinality(blockers) <> 0 then
    raise exception '%', array_to_string(blockers, ' ') using errcode = '23503';
  end if;
  if p_confirm is distinct from (preview - 'blockers') then
    raise exception 'The schedule changed. Reopen Delete to review the current classes and unit batches.' using errcode = '40001';
  end if;

  delete from public.class_sessions where id = any(session_ids);
  -- These rows describe changes to an unused batch's plan. Snapshot them into the
  -- existing append-only audit trail before the batch's foreign key is removed.
  perform public.lms_audit('delivery_deleted', p_kind, p_id::text, null,
    jsonb_build_object('record', case when p_kind = 'cohort' then to_jsonb(cohort_row) else to_jsonb(batch_row) end,
      'unitBatches', (select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb) from public.intake_batch_units b where b.id = any(batch_ids)),
      'deviations', (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from public.batch_delivery_deviations d where d.batch_id = any(batch_ids))),
    preview);
  delete from public.batch_delivery_deviations where batch_id = any(batch_ids);
  delete from public.intake_batch_units where id = any(batch_ids);
  if p_kind = 'cohort' then
    delete from public.intake_batches where id = p_id;
  end if;
  return preview;
exception when foreign_key_violation then
  if cardinality(blockers) <> 0 then raise; end if;
  raise exception 'This delivery is linked to other records and cannot be deleted.' using errcode = '23503';
end $$;

revoke all on function public.lms_delivery_delete(text, uuid, jsonb) from public, anon;
grant execute on function public.lms_delivery_delete(text, uuid, jsonb) to authenticated;
