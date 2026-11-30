-- CONTINUOUS-ENROLMENT 6.3 SIGNING (owner 2026-11-29: "yes"). Unit documents (Sign templates linked to a course unit) are sent to the
-- students of a unit batch instead of an intake; the panel goes on LMS › Unit batches › a batch. Hosted had no sends, so nothing is
-- converted; intake sends keep working.
--   * sign_batch_sends.unit_batch_id; intake_id may be empty (one of the two is set); one send per template, unit batch and student.
--   * unit_documents: 'batch_status' and 'send_record' take unitBatchId (the unit is the batch's unit; only a student allocated to the
--     batch, active or completed, can be recorded); new 'batch_students' lists the batch's students with their email for the panel.
begin;

alter table public.sign_batch_sends add column if not exists unit_batch_id uuid references public.intake_batch_units(id) on delete restrict;
alter table public.sign_batch_sends alter column intake_id drop not null;
alter table public.sign_batch_sends drop constraint if exists sign_batch_sends_target_check;
alter table public.sign_batch_sends add constraint sign_batch_sends_target_check check (intake_id is not null or unit_batch_id is not null);
create unique index if not exists sign_batch_sends_template_unit_batch_student_key on public.sign_batch_sends(template_id, unit_batch_id, student_id) where unit_batch_id is not null;

-- The students of a unit batch who can be sent its unit's documents.
create or replace function public.unit_batch_students(p_unit_batch uuid)
returns table (student_id uuid, full_name text, email text, status text)
language sql stable security definer set search_path = public as $$
  select distinct on (s.id) s.id, s.full_name, s.email, 'active'::text
    from public.batch_allocations ba
    -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): unit documents go to the students allocated to the unit batch; fixed, no configurable value.
    join public.intake_enrolments e on e.id = ba.enrolment_id and e.status = 'active'
    join public.enrollment_students s on s.id = e.student_id
   where ba.batch_id = p_unit_batch and ba.allocation_status in ('active', 'completed')
   order by s.id;
$$;
revoke all on function public.unit_batch_students(uuid) from public, anon, authenticated;

create or replace function public.unit_documents(p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, hr, pg_temp as $$
declare v_admin uuid := hr.require_admin(); d jsonb := coalesce(p_data, '{}'::jsonb); v_template uuid; v_unit text; v_course text; v_batch uuid; v_ub uuid;
begin
 v_ub := nullif(d->>'unitBatchId', '')::uuid;
 if v_ub is not null then
  select u.unit_id into v_unit from public.intake_batch_units u where u.id = v_ub;
  if v_unit is null then raise exception 'Batch not found' using errcode = 'P0002'; end if;
 end if;
 if p_action = 'links' then
  -- Every unit link, for the Sign › Templates list.
  return coalesce((select jsonb_agg(jsonb_build_object('templateId', l.template_id, 'courseId', l.course_id, 'unitId', l.unit_id, 'unitCode', u.code, 'unitName', u.name))
   from public.sign_template_units l join public.cms_course_units u on u.id = l.unit_id), '[]'::jsonb);

 elsif p_action = 'link_set' then
  v_template := nullif(d->>'templateId', '')::uuid; v_unit := nullif(d->>'unitId', '');
  if v_template is null or not exists (select 1 from hr.sign_templates t where t.id = v_template and t.deleted_at is null) then raise exception 'Template not found' using errcode = 'P0002'; end if;
  if v_unit is null then
   delete from public.sign_template_units where template_id = v_template;
   return jsonb_build_object('ok', true, 'templateId', v_template, 'unitId', null);
  end if;
  select u.course_id into v_course from public.cms_course_units u where u.id = v_unit;
  if v_course is null then raise exception 'Unit not found' using errcode = 'P0002'; end if;
  if nullif(d->>'courseId', '') is not null and d->>'courseId' <> v_course then raise exception 'The unit does not belong to the course' using errcode = '22023'; end if;
  insert into public.sign_template_units(template_id, course_id, unit_id, created_by) values (v_template, v_course, v_unit, v_admin)
  on conflict (template_id) do update set course_id = excluded.course_id, unit_id = excluded.unit_id, updated_at = now();
  return jsonb_build_object('ok', true, 'templateId', v_template, 'courseId', v_course, 'unitId', v_unit);

 elsif p_action = 'batch_students' then
  if v_ub is null then raise exception 'unitBatchId is required' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.student_id, 'name', x.full_name, 'email', x.email, 'status', x.status) order by x.full_name)
   from public.unit_batch_students(v_ub) x), '[]'::jsonb);

 elsif p_action = 'batch_status' then
  -- The active templates of one unit, with who in the unit batch (or the intake) was sent each and the state of that request.
  v_batch := coalesce(nullif(d->>'batchId', ''), nullif(d->>'intakeId', ''))::uuid; v_unit := coalesce(v_unit, nullif(d->>'unitId', ''));
  if (v_batch is null and v_ub is null) or v_unit is null then raise exception 'unitBatchId (or batchId) and unitId are required' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('templateId', t.id, 'name', t.name, 'title', t.title, 'version', t.version, 'roles', t.roles,
    'sends', coalesce((select jsonb_agg(jsonb_build_object('studentId', s.student_id, 'requestId', s.request_id, 'sentAt', s.created_at,
       'state', case when r.id is null then null else hr.sign_status(r) end, 'reference', r.reference))
      from public.sign_batch_sends s left join hr.sign_requests r on r.id = s.request_id
     where s.template_id = t.id and (case when v_ub is not null then s.unit_batch_id = v_ub else s.intake_id = v_batch end)), '[]'::jsonb))
    order by lower(t.name))
   from hr.sign_templates t join public.sign_template_units l on l.template_id = t.id
   where l.unit_id = v_unit and t.deleted_at is null and t.status = 'active'), '[]'::jsonb);

 elsif p_action = 'send_record' then
  v_template := nullif(d->>'templateId', '')::uuid; v_batch := coalesce(nullif(d->>'batchId', ''), nullif(d->>'intakeId', ''))::uuid;
  if v_template is null or (v_batch is null and v_ub is null) or nullif(d->>'studentId', '') is null then raise exception 'templateId, unitBatchId (or batchId) and studentId are required' using errcode = '22023'; end if;
  if v_ub is not null then
   if not exists (select 1 from public.unit_batch_students(v_ub) x where x.student_id = (d->>'studentId')::uuid) then
    raise exception 'The student is not in this batch' using errcode = '22023'; end if;
   insert into public.sign_batch_sends(template_id, unit_batch_id, student_id, request_id, created_by)
   values (v_template, v_ub, (d->>'studentId')::uuid, nullif(d->>'requestId', '')::uuid, v_admin)
   on conflict (template_id, unit_batch_id, student_id) where unit_batch_id is not null do update set request_id = excluded.request_id, created_at = now(), created_by = excluded.created_by;
   return jsonb_build_object('ok', true);
  end if;
  if not exists (select 1 from public.intake_enrolments e where e.intake_id = v_batch and e.student_id = (d->>'studentId')::uuid) then
   raise exception 'The student is not in this intake' using errcode = '22023'; end if;
  insert into public.sign_batch_sends(template_id, intake_id, student_id, request_id, created_by)
  values (v_template, v_batch, (d->>'studentId')::uuid, nullif(d->>'requestId', '')::uuid, v_admin)
  on conflict (template_id, intake_id, student_id) do update set request_id = excluded.request_id, created_at = now(), created_by = excluded.created_by;
  return jsonb_build_object('ok', true);
 end if;
 raise exception 'Unknown unit documents action' using errcode = '22023';
end $$;

commit;
