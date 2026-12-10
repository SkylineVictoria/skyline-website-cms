-- FEES-SAFETY (owner 2026-12-10), after BSB50120 lost its tuition when it was deleted and re-created and the fees page saved its
-- suggested non-tuition fees on its own:
-- 1. COURSE-FEES-AUDIT: every course / intake fee save is logged in lms_audit_log (course_fees_saved / intake_fees_saved: who, when,
--    the lines and the tuition before and after). rto_admin is the hosted body (pg_get_functiondef 2026-12-10) with only that change.
-- 2. COURSE-DELETE-GUARD: deleting a course that has fee lines, intakes or applications needs the course code typed and a reason; the
--    delete is logged (course_deleted, with what it had). admin_delete_course gains p_reason (the 3-argument form is replaced).
-- 3. NAT-NAME-RESTORE: avetmiss_nat_extra again gives NAT00080 / NAT00085 the name the USI was verified with (USI-REGISTRY-NAME) or a
--    retry matched with (USI-NAME-RETRY); AVETMISS-81-READINESS (20261209470000) had redefined it from an older body. Hosted body + that.

-- The fee lines of a course (intake null) or of one intake, in a stable order, as the audit shows them.
-- rule-policy: technical course-fees-audit COURSE-FEES-AUDIT (owner 2026-12-10): the fee lines as the audit shows them; no configurable value.
create or replace function public.course_fee_lines_json(p_course text, p_intake uuid) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('type', f.item_type, 'label', f.label, 'amountCents', f.amount_cents, 'includedInTotal', f.included_in_total,
    'refundable', f.refundable, 'gst', f.gst_treatment) order by f.sort, f.item_type, f.label, f.amount_cents), '[]'::jsonb)
  from public.course_fee_items f where f.course_id = p_course and f.intake_id is not distinct from p_intake;
$fn$;
revoke all on function public.course_fee_lines_json(text, uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rto_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_n integer := 0; v_fee_before jsonb; v_fee_after jsonb;
 d jsonb := coalesce(p_data, '{}'::jsonb); v_course text := nullif(d->>'courseId', ''); v_id uuid; i public.course_intakes;
 x jsonb; n integer := 0; v_keep text[] := '{}'; v_uid text; v_count integer; v_rto boolean := public.cms_is_rto_manager(); v_direct integer := 0;
begin
 if not public.cms_is_staff() then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 if p_action in ('course_save', 'units_save', 'fees_save', 'intake_save', 'schedule_save', 'intake_delete', 'intake_fees_save', 'batch_save', 'batch_delete', 'classroom_save')
    and not v_rto then
  raise exception 'Only an RTO Manager can change courses, intakes, schedules and class groups.' using errcode = '42501';
 end if;
 if p_action in ('enrol', 'unenrol') and not (v_rto or public.cms_is_admin()) then
  raise exception 'Only an Admin or an RTO Manager can enrol students.' using errcode = '42501';
 end if;
 if p_action in ('set_rto_manager') and not (v_rto or public.cms_is_admin()) then
  raise exception 'Only an Admin or an RTO Manager can grant the RTO Manager permission.' using errcode = '42501';
 end if;

 if p_action = 'me' then
  return jsonb_build_object('rtoManager', v_rto, 'admin', public.cms_is_admin());

 elsif p_action = 'course_list' then
  return coalesce((select jsonb_agg(public.rto_course_json(c) order by c.display_order, c.name, c.variant_label) from public.cms_courses c where nullif(btrim(c.name), '') is not null), '[]'::jsonb);

 elsif p_action = 'course_get' then
  if not exists(select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
  return (select jsonb_build_object('course', public.rto_course_json(c),
   'units', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'code', u.code, 'name', u.name, 'unitType', u.unit_type, 'category', u.category,
      'defaultWeeks', coalesce(u.duration_weeks, u.default_weeks), 'nominalHours', u.nominal_hours, 'isActive', u.is_active,
      'scheduled', exists(select 1 from public.intake_units s where s.unit_id = u.id)) order by u.sort, u.code)
     from public.cms_course_units u where u.course_id = c.id), '[]'::jsonb),
   'fees', public.rto_fee_items_json(c.id, null),
   'intakes', coalesce((select jsonb_agg(public.rto_intake_json(ci) order by ci.start_date) from public.course_intakes ci where ci.course_id = c.id), '[]'::jsonb),
   'batches', coalesce((select jsonb_agg(public.rto_batch_json(ci) || jsonb_build_object('intakeName', public.rto_intake_json(ci)->>'name') order by ci.start_date, public.intake_group_name(ci.id))
     from public.course_intakes ci where ci.course_id = c.id and public.intake_has_group(ci.id)), '[]'::jsonb))
   from public.cms_courses c where c.id = v_course);

 elsif p_action = 'course_save' then
  update public.cms_courses set
   name = coalesce(nullif(btrim(d->>'name'), ''), name), code = coalesce(btrim(d->>'code'), code), cricos = coalesce(btrim(d->>'cricos'), cricos),
   category = coalesce(d->>'category', category), training_package = coalesce(d->>'trainingPackage', training_package),
   duration = coalesce(d->>'duration', duration), mode = coalesce(d->>'mode', mode),
   campus = case when d ? 'campus' then nullif(btrim(d->>'campus'), '') else campus end,
   tga_url = case when d ? 'tgaUrl' then nullif(btrim(d->>'tgaUrl'), '') else tga_url end,
   variant_label = case when d ? 'variantLabel' then nullif(btrim(d->>'variantLabel'), '') else variant_label end,
   is_active = coalesce((d->>'isActive')::boolean, is_active), updated_at = now()
  where id = v_course;
  if not found then raise exception 'Course not found' using errcode = 'P0002'; end if;
  return public.rto_admin('course_get', jsonb_build_object('courseId', v_course));

 elsif p_action = 'website_save' then
  update public.cms_courses set
   show_fees = coalesce((d->>'showFees')::boolean, show_fees),
   fee_note = case when d ? 'feeNote' then nullif(btrim(d->>'feeNote'), '') else fee_note end,
   seo_title = case when d ? 'seoTitle' then nullif(btrim(d->>'seoTitle'), '') else seo_title end,
   seo_description = case when d ? 'seoDescription' then nullif(btrim(d->>'seoDescription'), '') else seo_description end,
   featured = coalesce((d->>'homepageCarousel')::boolean, featured),
   homepage_carousel = coalesce((d->>'homepageCarousel')::boolean, homepage_carousel), updated_at = now()
  where id = v_course;
  if not found then raise exception 'Course not found' using errcode = 'P0002'; end if;
  return (select public.rto_course_json(c) from public.cms_courses c where c.id = v_course);

 elsif p_action = 'units_save' then
  if not exists(select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
  for x in select value from jsonb_array_elements(coalesce(d->'units', '[]'::jsonb)) loop
   n := n + 1;
   if btrim(coalesce(x->>'code', '')) = '' or btrim(coalesce(x->>'name', '')) = '' then raise exception 'Each unit needs a code and a name.' using errcode = '22023'; end if;
   v_uid := nullif(x->>'id', '');
   if v_uid is not null and exists(select 1 from public.cms_course_units where id = v_uid and course_id = v_course) then
    update public.cms_course_units set code = btrim(x->>'code'), name = btrim(x->>'name'),
     unit_type = coalesce(nullif(x->>'unitType', ''), unit_type),
     category = case when coalesce(nullif(x->>'unitType', ''), unit_type) = 'elective' then (case when category ilike '%elective%' then category else 'Elective' end) else 'Core' end,
     duration_weeks = coalesce(nullif(x->>'defaultWeeks', '')::numeric, duration_weeks), nominal_hours = nullif(x->>'nominalHours', '')::integer,
     is_active = coalesce((x->>'isActive')::boolean, is_active), sort = n
    where id = v_uid;
   else
    v_uid := 'unit-' || replace(gen_random_uuid()::text, '-', '');
    insert into public.cms_course_units(id, course_id, code, name, category, sort, unit_type, duration_weeks, nominal_hours, is_active, tenant_id)
    select v_uid, v_course, btrim(x->>'code'), btrim(x->>'name'), case when x->>'unitType' = 'elective' then 'Elective' else 'Core' end, n,
     coalesce(nullif(x->>'unitType', ''), 'core'), coalesce(nullif(x->>'defaultWeeks', '')::numeric, 4), nullif(x->>'nominalHours', '')::integer,
     coalesce((x->>'isActive')::boolean, true), c.tenant_id
    from public.cms_courses c where c.id = v_course;
   end if;
   v_keep := v_keep || v_uid;
  end loop;
  update public.cms_course_units u set is_active = false where u.course_id = v_course and u.id <> all(v_keep) and exists(select 1 from public.intake_units s where s.unit_id = u.id);
  update public.cms_course_units u set is_active = false, archived_at = coalesce(u.archived_at, now()) where u.course_id = v_course and u.id <> all(v_keep) and not exists(select 1 from public.intake_units s where s.unit_id = u.id);
  return public.rto_admin('course_get', jsonb_build_object('courseId', v_course));

 elsif p_action in ('fees_save', 'intake_fees_save') then
  v_id := nullif(d->>'intakeId', '')::uuid;
  if p_action = 'intake_fees_save' then
   select course_id into v_course from public.course_intakes where id = v_id;
   if v_course is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  elsif not exists(select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002';
  else v_id := null;
  end if;
  -- rule-policy: technical course-fees-audit COURSE-FEES-AUDIT (owner 2026-12-10): every fee save is logged (who, when, old -> new); no configurable value.
  v_fee_before := public.course_fee_lines_json(v_course, v_id);
  delete from public.course_fee_items where course_id = v_course and intake_id is not distinct from v_id;
  insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents, sort, included_in_total, refundable, gst_treatment)
  select v_course, v_id, e.value->>'type', btrim(coalesce(e.value->>'label', '')), (e.value->>'amountCents')::bigint,
   public.course_fee_type_rank(e.value->>'type') * 100 + e.ordinality::integer,
   (e.value->>'includedInTotal')::boolean, (e.value->>'refundable')::boolean, coalesce(nullif(e.value->>'gstTreatment', ''), 'gst_free')
  from jsonb_array_elements(coalesce(d->'items', '[]'::jsonb)) with ordinality e;
  v_fee_after := public.course_fee_lines_json(v_course, v_id);
  if v_fee_after is distinct from v_fee_before then
   perform public.lms_audit(case when v_id is null then 'course_fees_saved' else 'intake_fees_saved' end, 'course', v_course, null,
    jsonb_build_object('intakeId', v_id, 'tuitionCents', (select sum((l->>'amountCents')::bigint) from jsonb_array_elements(v_fee_before) l where l->>'type' = 'tuition' and (l->>'includedInTotal')::boolean), 'lines', v_fee_before),
    jsonb_build_object('intakeId', v_id, 'tuitionCents', (select sum((l->>'amountCents')::bigint) from jsonb_array_elements(v_fee_after) l where l->>'type' = 'tuition' and (l->>'includedInTotal')::boolean), 'lines', v_fee_after));
  end if;
  return case when p_action = 'fees_save' then public.rto_admin('course_get', jsonb_build_object('courseId', v_course))
              else public.rto_admin('intake_get', jsonb_build_object('intakeId', v_id)) end;

 elsif p_action = 'intake_list' then
  return coalesce((select jsonb_agg(public.rto_intake_json(ci) order by ci.start_date desc) from public.course_intakes ci where not ci.wizard_pending), '[]'::jsonb);

 elsif p_action = 'intake_get' then
  select * into i from public.course_intakes where id = nullif(d->>'intakeId', '')::uuid;
  if i.id is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('intake', public.rto_intake_json(i),
   'schedule', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'unitId', s.unit_id, 'code', u.code, 'name', u.name, 'unitType', u.unit_type,
      'startDate', s.start_date, 'endDate', s.end_date, 'hours', s.hours) order by s.sort, s.start_date)
     from public.intake_units s join public.cms_course_units u on u.id = s.unit_id where s.intake_id = i.id), '[]'::jsonb),
   'batches', case when public.intake_has_group(i.id) then jsonb_build_array(public.rto_batch_json(i)) else '[]'::jsonb end,
   'fees', public.rto_fee_items_json(i.course_id, i.id),
   'courseFees', public.rto_fee_items_json(i.course_id, null));

 elsif p_action = 'intake_save' then
  v_id := nullif(d->>'id', '')::uuid;
  if v_id is null then
   if not exists(select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
   if nullif(d->>'startDate', '') is null then raise exception 'Choose a start date.' using errcode = '22023'; end if;
   if coalesce((d->>'wizard')::boolean, false) is not true then raise exception 'Intakes are created only when the course wizard is finished.' using errcode = '22023'; end if; if false then raise exception 'Finish this course''s wizard first (CoE and VoE weekly calendars and daily timetables), then add intakes.' using errcode = '22023'; end if;
   insert into public.course_intakes(course_id, start_date, end_date, name, campus, capacity, status, is_active, updated_by)
   values (v_course, (d->>'startDate')::date, nullif(d->>'endDate', '')::date, nullif(btrim(d->>'name'), ''), nullif(btrim(d->>'campus'), ''),
    nullif(d->>'capacity', '')::integer, coalesce(nullif(d->>'status', ''), 'draft'), coalesce(nullif(d->>'status', ''), 'draft') = 'open', auth.uid())
   returning id into v_id;
   if coalesce((d->>'wizard')::boolean, false) then update public.course_intakes set wizard_pending = true, status = 'draft', is_active = false where id = v_id; end if;
  else
   update public.course_intakes set
    start_date = coalesce(nullif(d->>'startDate', '')::date, start_date),
    end_date = case when d ? 'endDate' then nullif(d->>'endDate', '')::date else end_date end,
    name = case when d ? 'name' then nullif(btrim(d->>'name'), '') else name end,
    campus = case when d ? 'campus' then nullif(btrim(d->>'campus'), '') else campus end,
    capacity = case when d ? 'capacity' then nullif(d->>'capacity', '')::integer else capacity end,
    status = coalesce(nullif(d->>'status', ''), status), updated_at = now(), updated_by = auth.uid()
   where id = v_id;
   if not found then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  end if;
  if coalesce((d->>'generate')::boolean, false) then
   perform public.intake_generate_schedule(v_id, (select start_date from public.course_intakes where id = v_id),
    case when jsonb_typeof(d->'unitIds') = 'array' then array(select jsonb_array_elements_text(d->'unitIds')) end, nullif(d->>'fitEnd', '')::date);
  end if;
  return public.rto_admin('intake_get', jsonb_build_object('intakeId', v_id));

 elsif p_action = 'schedule_save' then
  v_id := nullif(d->>'intakeId', '')::uuid;
  if not exists(select 1 from public.course_intakes where id = v_id) then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  for x in select value from jsonb_array_elements(coalesce(d->'rows', '[]'::jsonb)) loop
   n := n + 1;
   update public.intake_units set start_date = (x->>'startDate')::date, end_date = (x->>'endDate')::date, hours = nullif(x->>'hours', '')::integer, sort = n
   where id = (x->>'id')::uuid and intake_id = v_id;
  end loop;
  update public.course_intakes ci set start_date = s.first_day, end_date = s.last_day, updated_at = now()
  from (select min(start_date) first_day, max(end_date) last_day from public.intake_units where intake_id = v_id) s
  where ci.id = v_id and s.first_day is not null;
  return public.rto_admin('intake_get', jsonb_build_object('intakeId', v_id));

 elsif p_action = 'intake_delete' then v_id := nullif(d->>'intakeId', '')::uuid; if coalesce((select wizard_pending from public.course_intakes where id = v_id), false) then perform public.lms_intake_purge(v_id); return jsonb_build_object('deleted', true, 'archived', false, 'freed', 0); end if; return public.lms_intake_archive(v_id, nullif(d->>'reason', '')); elsif p_action = 'batch_save' then
  -- An intake is one class group: saving its "batch" sets the intake's room, days, times, seats and trainers.
  v_id := nullif(d->>'id', '')::uuid;
  if v_id is null then
   v_id := nullif(d->>'intakeId', '')::uuid;
   if not exists(select 1 from public.course_intakes where id = v_id) then raise exception 'Intake not found' using errcode = 'P0002'; end if;
   if public.intake_has_group(v_id) then
    raise exception 'An intake is one class group: it already has its room, trainer and class times.' using errcode = '23505';
   end if;
  end if;
  if not coalesce((d->>'isActive')::boolean, true) then
   -- made inactive: the intake's group is cleared
   update public.course_intakes set classroom_id = null, updated_at = now(), updated_by = auth.uid() where id = v_id returning * into i;
   if i.id is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
   delete from public.intake_class_times where intake_id = i.id;
   delete from public.intake_trainers where intake_id = i.id;
   return public.rto_admin('intake_get', jsonb_build_object('intakeId', i.id));
  end if;
  update public.course_intakes set classroom_id = nullif(d->>'classroomId', '')::uuid,
   class_days = coalesce((select array_agg(value) from jsonb_array_elements_text(d->'classDays')), '{}'),
   start_time = nullif(d->>'startTime', '')::time, end_time = nullif(d->>'endTime', '')::time,
   capacity = nullif(d->>'capacity', '')::integer, updated_at = now(), updated_by = auth.uid()
  where id = v_id returning * into i;
  if i.id is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  if d ? 'trainerIds' then
   delete from public.intake_trainers t where t.intake_id = i.id and t.staff_id::text not in (select jsonb_array_elements_text(d->'trainerIds'));
   insert into public.intake_trainers(intake_id, staff_id) select i.id, value::uuid from jsonb_array_elements_text(d->'trainerIds') on conflict do nothing;
  end if;
  return public.rto_admin('intake_get', jsonb_build_object('intakeId', i.id));

 elsif p_action = 'batch_delete' then
  -- removing the "batch" clears the intake's group (room, class times, trainers)
  select * into i from public.course_intakes where id = coalesce(nullif(d->>'batchId', ''), nullif(d->>'intakeId', ''))::uuid;
  if i.id is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  if exists(select 1 from public.intake_enrolments where intake_id = i.id and status in ('tentative', 'active', 'deferred', 'suspended', 'completed')) then
   raise exception 'Students are enrolled in this intake. Make it inactive instead.' using errcode = '23503';
  end if;
  update public.course_intakes set classroom_id = null, updated_at = now(), updated_by = auth.uid() where id = i.id;
  delete from public.intake_class_times where intake_id = i.id;
  delete from public.intake_trainers where intake_id = i.id;
  update public.intake_units set trainer_id = null where intake_id = i.id and trainer_id is not null;
  return public.rto_admin('intake_get', jsonb_build_object('intakeId', i.id));

 elsif p_action = 'enrol' then
  select * into i from public.course_intakes where id = coalesce(nullif(d->>'batchId', ''), nullif(d->>'intakeId', ''))::uuid;
  if i.id is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  for x in select value from jsonb_array_elements(coalesce(d->'students', '[]'::jsonb)) loop
   if not public.rto_student_on_course((x->>'id')::uuid, i.course_id) then
    -- RTO Managers may enrol anyone: the student gets a draft application marked "direct enrolment". Admins keep the application rule.
    if not v_rto then raise exception 'A selected student has no application for this course.' using errcode = '22023'; end if;
    perform public.rto_direct_application((x->>'id')::uuid, i.id);
    v_direct := v_direct + 1;
   end if;
   insert into public.intake_enrolments(intake_id, student_id, enrolment_type, status)
   values (i.id, (x->>'id')::uuid, coalesce(nullif(x->>'type', ''), 'CoE'), 'active')
   on conflict (intake_id, student_id) do update set enrolment_type = excluded.enrolment_type, status = 'active';
  end loop;
  select count(*) into v_count from public.intake_enrolments where intake_id = i.id and status in ('tentative', 'active', 'deferred', 'suspended');
  if i.capacity is not null and v_count > i.capacity then raise exception 'This intake is full (% places).', i.capacity using errcode = '23514'; end if;
  return public.rto_admin('intake_get', jsonb_build_object('intakeId', i.id)) || jsonb_build_object('directApplications', v_direct);

 elsif p_action = 'unenrol' then
  update public.intake_enrolments e set status = 'withdrawn' where e.id = nullif(d->>'enrolmentId', '')::uuid returning e.intake_id into v_id;
  if v_id is null then raise exception 'Enrolment not found' using errcode = 'P0002'; end if;
  return public.rto_admin('intake_get', jsonb_build_object('intakeId', v_id));

 elsif p_action = 'classroom_list' then
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'campus', r.campus, 'capacity', r.capacity, 'isActive', r.is_active) order by r.name) from public.classrooms r), '[]'::jsonb);

 elsif p_action = 'classroom_save' then
  v_id := nullif(d->>'id', '')::uuid;
  if v_id is null then
   insert into public.classrooms(name, campus, capacity, is_active) values (btrim(d->>'name'), nullif(btrim(d->>'campus'), ''), nullif(d->>'capacity', '')::integer, coalesce((d->>'isActive')::boolean, true));
  else
   update public.classrooms set name = coalesce(nullif(btrim(d->>'name'), ''), name), campus = nullif(btrim(d->>'campus'), ''), capacity = nullif(d->>'capacity', '')::integer,
    is_active = coalesce((d->>'isActive')::boolean, is_active) where id = v_id;
  end if;
  return public.rto_admin('classroom_list', '{}'::jsonb);

 elsif p_action = 'staff_list' then
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', btrim(s.first_name || ' ' || s.last_name), 'email', s.email) order by s.first_name, s.last_name)
   from hr.staff_profiles s where s.status = 'active'), '[]'::jsonb);

 elsif p_action = 'student_search' then
  -- Students on the course; an RTO Manager may also ask for every student ("all"): those without an application are marked.
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name, 'email', s.email, 'linked', s.linked) order by s.linked desc, s.full_name)
   from (select st.*, public.rto_student_on_course(st.id, v_course) linked from public.enrollment_students st
         where st.status = 'Active'
           and (public.rto_student_on_course(st.id, v_course) or (v_rto and coalesce((d->>'all')::boolean, false)))
           and (coalesce(d->>'q', '') = '' or st.full_name ilike '%' || (d->>'q') || '%' or st.email ilike '%' || (d->>'q') || '%')
         order by st.full_name limit 50) s), '[]'::jsonb);

 elsif p_action = 'student_studies' then
  v_id := nullif(d->>'studentId', '')::uuid;
  return jsonb_build_object(
   'enrolments', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'type', e.enrolment_type, 'status', e.status, 'enrolledOn', e.enrolled_on,
      'batchId', ci.id, 'batch', public.intake_group_name(ci.id), 'intakeId', ci.id, 'intake', public.rto_intake_json(ci)->>'name', 'startDate', ci.start_date, 'endDate', ci.end_date,
      'courseId', c.id, 'course', public.course_name_variant(c.code, c.name, c.variant_label), 'courseCode', c.code) order by ci.start_date desc)
     from public.intake_enrolments e join public.course_intakes ci on ci.id = e.intake_id join public.cms_courses c on c.id = ci.course_id
     where e.student_id = v_id), '[]'::jsonb),
   'options', coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'course', public.course_name_variant(c.code, c.name, c.variant_label), 'courseCode', c.code,
      'linked', public.rto_student_on_course(v_id, c.id),
      'intakes', coalesce((select jsonb_agg(jsonb_build_object('id', ci.id, 'name', public.rto_intake_json(ci)->>'name', 'status', ci.status,
          'batches', case when public.intake_has_group(ci.id) then jsonb_build_array(jsonb_build_object('id', ci.id, 'name', public.intake_group_name(ci.id))) else '[]'::jsonb end)
        order by ci.start_date) from public.course_intakes ci where ci.course_id = c.id and not ci.wizard_pending and ci.status in ('open', 'full', 'draft')), '[]'::jsonb))
      order by c.code, c.name, c.variant_label)
     from public.cms_courses c where public.rto_student_on_course(v_id, c.id) or (v_rto and c.is_active and nullif(btrim(c.name), '') is not null)), '[]'::jsonb));

 elsif p_action = 'rto_role_get' then
  return (select jsonb_build_object('rtoManager', u.rto_manager, 'canManage', v_rto or public.cms_is_admin()) from public.cms_users u where u.id = d->>'userId');

 elsif p_action = 'set_rto_manager' then
  if not coalesce((d->>'value')::boolean, false)
     and not exists(select 1 from public.cms_users where rto_manager and status = 'Active' and id <> d->>'userId') then
   raise exception 'At least one active RTO Manager must remain.' using errcode = '23514';
  end if;
  update public.cms_users set rto_manager = coalesce((d->>'value')::boolean, false) where id = d->>'userId';
  if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  return public.rto_admin('rto_role_get', jsonb_build_object('userId', d->>'userId'));

 end if;
 raise exception 'Unknown action' using errcode = '22023';
end $function$;


-- COURSE-DELETE-GUARD
drop function public.admin_delete_course(text, text, boolean);
create function public.admin_delete_course(p_course text, p_confirm text default null, p_dry boolean default false, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = 'public' as $fn$
declare c public.cms_courses; v_fees integer; v_intakes integer; v_apps integer; v_guarded boolean; v_res jsonb;
begin
  select * into c from public.cms_courses where id = p_course;
  if c.id is null then return public.hard_delete_run('course', p_course, p_confirm, p_dry); end if;
  select count(*) into v_fees from public.course_fee_items where course_id = c.id;
  select count(*) into v_intakes from public.course_intakes where course_id = c.id;
  select count(*) into v_apps from public.enrollment_application_courses where course_id = c.id;
  -- rule-policy: technical course-delete-guard COURSE-DELETE-GUARD (owner 2026-12-10): a course with fee lines, intakes or applications is deleted only with its code typed and a reason, logged; no configurable value.
  v_guarded := v_fees + v_intakes + v_apps > 0;
  if not p_dry and v_guarded then
    if lower(regexp_replace(btrim(coalesce(p_confirm, '')), '\s+', ' ', 'g')) is distinct from lower(btrim(c.code)) then
      raise exception 'Type the course code % to confirm.', c.code using errcode = '22023';
    end if;
    if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason for deleting this course.' using errcode = '22023'; end if;
  elsif not p_dry and p_confirm is distinct from 'DELETE' and lower(btrim(coalesce(p_confirm, ''))) is distinct from lower(btrim(c.code)) then
    raise exception 'Type DELETE to confirm.' using errcode = '22023';
  end if;
  if not p_dry then
    perform public.lms_audit('course_deleted', 'course', c.id, nullif(btrim(coalesce(p_reason, '')), ''),
      jsonb_build_object('code', c.code, 'name', c.name, 'feeLines', public.course_fee_lines_json(c.id, null), 'feeLineCount', v_fees, 'intakes', v_intakes, 'applications', v_apps), null);
  end if;
  v_res := public.hard_delete_run('course', p_course, case when p_dry then p_confirm else 'DELETE' end, p_dry);
  return v_res || jsonb_build_object('guard', jsonb_build_object('code', c.code, 'needsCode', v_guarded, 'feeLines', v_fees, 'intakes', v_intakes, 'applications', v_apps, 'active', c.is_active));
end $fn$;
revoke all on function public.admin_delete_course(text, text, boolean, text) from public, anon;
grant execute on function public.admin_delete_course(text, text, boolean, text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.avetmiss_nat_extra(p_from date, p_to date, p_nat jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with c as (
    select s.student_number client_id, s.date_of_birth dob, s.email, s.phone, s.full_name,
           s.address_building, s.address_flat, s.address_street_number, s.address_street_name,
           case when jsonb_typeof(s.details) = 'object' then s.details else '{}'::jsonb end d,
           -- NAT-NAME-RESTORE (2026-12-10): USI-REGISTRY-NAME and USI-NAME-RETRY (20261208220000 / 240000), dropped by 20261209470000, restored.
           -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): NAT00080 / NAT00085 name = the name the USI was verified with; no configurable value.
           (select u.sent from public.enrollment_applications a join public.application_usi u on u.application_id = a.id
             where a.student_id = s.id and u.status = 'valid' and u.sent is not null
               and (u.usi_first_name is not null or u.usi_single_name is not null)
               and u.usi = nullif(upper(regexp_replace(coalesce(s.details ->> 'usi_number', ''), '[\s-]', '', 'g')), '')
             order by u.verified_at desc nulls last limit 1) vs,
           -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): the name a Verify retry matched with (the student's own words); no configurable value.
           (select u.name_match -> 'to' from public.enrollment_applications a join public.application_usi u on u.application_id = a.id
             where a.student_id = s.id and u.status = 'valid' and public.usi_name_match_current(u)
               and u.usi_first_name is null and u.usi_single_name is null
               and u.usi = nullif(upper(regexp_replace(coalesce(s.details ->> 'usi_number', ''), '[\s-]', '', 'g')), '')
             order by u.verified_at desc nulls last limit 1) nm
      from public.enrollment_students s
     where s.student_number in (select x->>'client_id' from jsonb_array_elements(coalesce(p_nat->'NAT00080', '[]')) x)),
  a as (
    -- The Australian address when the student gave one; else the overseas address (AVETMISS-81-READINESS).
    select c.*, (nullif(btrim(d->>'au_zip'), '') is null and nullif(btrim(d->>'au_suburb'), '') is null
                 and (d->>'address_type' = 'Overseas Address' or nullif(btrim(d->>'ov_suburb'), '') is not null
                      or nullif(btrim(d->>'ov_street'), '') is not null)) overseas
      from c),
  o as (
    select a.*, sp.building ov_building, sp.flat ov_flat, sp.street_number ov_no, sp.street_name ov_name
      from a left join lateral public.avetmiss_split_street(nullif(btrim(a.d->>'ov_street'), ''), nullif(btrim(a.d->>'ov_line2'), '')) sp on a.overseas),
  clients as (
    select client_id, jsonb_strip_nulls(jsonb_build_object(
      'title', nullif(btrim(d->>'title'), ''),
      -- USI-REGISTRY-NAME: verified with a USI name: that first name (plus the middle name when it is not already part of it), that
      -- family or single name; USI-NAME-RETRY: the name a retry matched with; otherwise the student's details.
      'given', case when vs ? 'singleName' then null
        when vs ? 'firstName' then nullif(btrim(concat_ws(' ', vs->>'firstName', case when nullif(btrim(d->>'middle_name'), '') is not null
          and position(lower(btrim(d->>'middle_name')) in lower(vs->>'firstName')) = 0 then btrim(d->>'middle_name') end)), '')
        when nm is not null then nullif(btrim(concat_ws(' ', nullif(nm->>'firstName', ''), nullif(nm->>'middleName', ''))), '')
        else nullif(btrim(concat_ws(' ', nullif(btrim(d->>'first_name'), ''), nullif(btrim(d->>'middle_name'), ''))), '') end,
      'family', coalesce(vs->>'familyName', vs->>'singleName', nullif(nm->>'familyName', ''), nullif(btrim(d->>'last_name'), ''), nullif(regexp_replace(btrim(full_name), '^.*\s', ''), '')),
      'usi', nullif(upper(btrim(d->>'usi_number')), ''),
      'building', case when overseas then nullif(btrim(ov_building), '') else nullif(btrim(address_building), '') end,
      'flat', case when overseas then nullif(btrim(ov_flat), '') else nullif(btrim(address_flat), '') end,
      'street_no', case when overseas then nullif(btrim(ov_no), '') else nullif(btrim(address_street_number), '') end,
      -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): an overseas address without a street is "not specified"; no configurable value.
      'street_name', case when overseas then coalesce(nullif(btrim(ov_name), ''), 'not specified')
                          else coalesce(nullif(btrim(address_street_name), ''), nullif(btrim(d->>'au_street'), '')) end,
      'suburb', case when overseas then nullif(btrim(d->>'ov_suburb'), '') else nullif(btrim(d->>'au_suburb'), '') end,
      -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): overseas usual residence = postcode OSPC, state 99; no configurable value.
      'postcode', case when overseas then 'OSPC' else nullif(btrim(d->>'au_zip'), '') end,
      -- rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): AVETMISS state identifiers of release 8.0; no configurable value.
      'state', case when overseas then '99' else case upper(btrim(d->>'au_state')) when 'NSW' then '01' when 'VIC' then '02' when 'QLD' then '03' when 'SA' then '04'
                 when 'WA' then '05' when 'TAS' then '06' when 'NT' then '07' when 'ACT' then '08'
                 when 'OTH' then '09' when 'OT' then '09' when 'JBT' then '09' end end,
      'mobile', coalesce(nullif(btrim(d->>'mobile'), ''), nullif(btrim(phone), '')),
      'email', nullif(btrim(email), ''), 'alt_email', nullif(btrim(d->>'alternative_email'), ''),
      -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): survey contact status M under 15 at the period end, O overseas address, else A; no configurable value.
      'survey', case when dob is not null and dob > (p_to - interval '15 years')::date then 'M' when overseas then 'O' else 'A' end)) v
      from o),
  done as (
    -- The date the program was completed comes with the NAT00130 record (avetmiss_nat_build).
    select r->>'client_id' || '|' || (r->>'program_id') k, nullif(r->>'completed', '')::date d
      from jsonb_array_elements(coalesce(p_nat->'NAT00130', '[]')) r)
  select jsonb_build_object(
    'clients', coalesce((select jsonb_object_agg(client_id, v) from clients), '{}'::jsonb),
    'completed', coalesce((select jsonb_object_agg(k, d) from done where d is not null), '{}'::jsonb));
$function$;
