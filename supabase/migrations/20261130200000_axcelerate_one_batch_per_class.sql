-- ONE-BATCH-PER-CLASS (owner, 2026-11-30: "extra batches are getting created without concern"; chosen: one batch per class).
-- The aXcelerate student import (axcelerate_import_unit_results) made extra batches: a group batch per workshop group ("BSB80120 G1")
-- and a course-calendar cycle batch for units aXcelerate plans later ("BSB80120 C4"). Now every unit of an imported student stays in
-- the student's own aXcelerate class batch: a workshop's unit on the workshop's dates, a later unit on aXcelerate's dates for that
-- student (the class batch gets the unit if it lacks it). No group or cycle batches are made.
-- Tidy (the only two such batches on hosted, both BSB80120): their students' unit records and placements move to the student's own
-- class batch (dates and results unchanged), their never-used classes are removed, their unit rows cancelled, the batches archived.

CREATE OR REPLACE FUNCTION public.axcelerate_import_unit_results(p_connection uuid, p_run uuid, p_actor uuid, p_enrolment uuid, p_units jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.intake_enrolments; i public.course_intakes; c public.cms_courses; u jsonb; w jsonb; v_unit text; v_code text; v_out text; r public.lms_unit_students;
  l public.axcelerate_links; v_start date; v_end date; v_res jsonb := '[]'::jsonb; v_key text; v_loc uuid; v_act text; v_class text;
  v_home uuid; v_batch uuid; v_group text; v_ws date; v_we date; v_alloc jsonb; v_missed jsonb; v_warn jsonb := '[]'::jsonb; v_w text;
  v_touched uuid[] := '{}'; v_days uuid[] := '{}'; v_nd integer; v_b uuid; bu public.intake_batch_units; v_trainer uuid; v_cyc record; v_as date; v_ae date;
begin
  perform public.axcelerate_importing(p_actor);
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  select * into i from public.course_intakes where id = e.intake_id;
  select * into c from public.cms_courses where id = i.course_id;
  select id into v_loc from public.locations where name = i.campus order by created_at limit 1;
  -- The student's own class (the Qualification's aXcelerate class) is their home batch.
  select x.raw->>'INSTANCEID' into v_class from public.axcelerate_links x
   where x.connection_id = p_connection and x.entity = 'qualification' and x.target_id = p_enrolment::text limit 1;
  if v_class is not null then
    select b.id into v_home from public.axcelerate_links x join public.intake_batches b on b.id::text = x.target_id
     where x.connection_id = p_connection and x.entity = 'batch' and x.axcelerate_id = v_class and b.intake_id = i.id limit 1;
  end if;
  v_home := coalesce(v_home, public.intake_default_batch(i.id));
  select staff_id into v_trainer from public.intake_trainers where batch_id = v_home limit 1;
  -- The Qualification's batch is the home batch (the automatic one is moved).
  begin
    update public.batch_students set batch_id = v_home where enrolment_id = e.id and unit_id is null and archived_at is null and batch_id <> v_home
       and not exists (select 1 from public.batch_students z where z.enrolment_id = e.id and z.batch_id = v_home and z.unit_id is null and z.archived_at is null);
    insert into public.batch_students(enrolment_id, batch_id) select e.id, v_home
     where not exists (select 1 from public.batch_students z where z.enrolment_id = e.id and z.unit_id is null and z.archived_at is null);
  exception when others then
    v_warn := v_warn || to_jsonb('The student''s batch was not set: ' || sqlerrm);
  end;
  insert into public.lms_intake_students(intake_id, student_id, enrolled_at)
  values (i.id, e.student_id, coalesce(e.enrolled_on, i.start_date)::timestamptz) on conflict do nothing;

  for u in select * from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) loop
    v_code := upper(coalesce(public.axcelerate_text(u, 'CODE'), ''));
    v_out := public.axcelerate_text(u, 'OUTCOMECODE');
    v_start := public.axcelerate_date(public.axcelerate_text(u, 'COMMENCEDDATE', 'STARTDATE'));
    v_end := public.axcelerate_date(public.axcelerate_text(u, 'COMPLETIONDATE', 'FINISHDATE'));
    v_unit := null;
    select id into v_unit from public.cms_course_units where course_id = i.course_id and upper(code) = v_code order by is_active desc limit 1;
    if v_unit is null then
      v_res := v_res || jsonb_build_object('code', v_code, 'action', 'error', 'message', 'This unit is not in the course in Skyline.');
      continue;
    end if;
    -- The unit's batch: its workshop's group, on the workshop's dates.
    w := case when jsonb_typeof(u->'WORKSHOP') = 'object' then u->'WORKSHOP' end;
    v_group := public.axcelerate_batch_code(public.axcelerate_text(w, 'NAME'));
    v_ws := public.axcelerate_date(public.axcelerate_text(w, 'STARTDATE'));
    v_we := public.axcelerate_date(public.axcelerate_text(w, 'FINISHDATE'));
    -- ONE-BATCH-PER-CLASS (owner, 2026-11-30): every unit stays in the student's own aXcelerate class batch (no group batches).
    v_batch := v_home;
    if v_ws is not null then
      perform public.axcelerate_batch_unit(v_batch, v_unit, v_ws, coalesce(v_we, v_ws),
        coalesce((select sort from public.cms_course_units where id = v_unit), 1), v_trainer);
      if not v_batch = any(v_touched) then v_touched := v_touched || v_batch; end if;
    end if;
    select * into bu from public.intake_batch_units where batch_id = v_batch and unit_id = v_unit;
    -- ONE-BATCH-PER-CLASS: a unit aXcelerate plans for later stays in the student's own class batch (no C<cycle> batch); the student
    -- keeps aXcelerate's dates for it.
    v_as := null; v_ae := null;
    if v_ws is null and v_start is not null and (bu.id is null or bu.end_date < v_start) then
      if bu.id is null then
        perform public.axcelerate_batch_unit(v_batch, v_unit, v_start, greatest(coalesce(v_end, v_start), v_start),
          coalesce((select sort from public.cms_course_units where id = v_unit), 1), v_trainer);
        if not v_batch = any(v_touched) then v_touched := v_touched || v_batch; end if;
        select * into bu from public.intake_batch_units where batch_id = v_batch and unit_id = v_unit;
      end if;
      v_as := v_start; v_ae := greatest(coalesce(v_end, bu.end_date, v_start), v_start);
    end if;
    -- The allocation (permanent: an existing one keeps its dates; one without a batch gets this one).
    begin
      if not exists (select 1 from public.lms_unit_students a where a.student_id = e.student_id and a.course_id = i.course_id and a.unit_id = v_unit) then
        if bu.id is null then
          v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'error',
            'message', 'aXcelerate gave no dates for this unit (no workshop and not in the class): it was not allocated.');
          continue;
        end if;
        insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, assigned_start_date, assigned_end_date, batch_id, funding_source_code, location_id)
        values (i.id, v_unit, e.student_id, i.course_id, coalesce(v_as, bu.start_date), coalesce(v_ae, bu.end_date), v_batch, e.funding_source_code, v_loc);
      else
        update public.lms_unit_students u2 set batch_id = coalesce((select xb.batch_id from public.intake_batch_units xb
             join public.intake_batches bb on bb.id = xb.batch_id
            where bb.intake_id = i.id and bb.archived_at is null and xb.unit_id = v_unit
              and u2.assigned_start_date between xb.start_date and xb.end_date order by xb.start_date desc limit 1), v_batch)
         where u2.intake_id = i.id and u2.student_id = e.student_id and u2.unit_id = v_unit
           and u2.batch_id is distinct from coalesce((select xb.batch_id from public.intake_batch_units xb
             join public.intake_batches bb on bb.id = xb.batch_id
            where bb.intake_id = i.id and bb.archived_at is null and xb.unit_id = v_unit
              and u2.assigned_start_date between xb.start_date and xb.end_date order by xb.start_date desc limit 1), v_batch)
           and not exists (select 1 from public.lms_attendance_marks m join public.lms_attendance_register g on g.id = m.register_id
                            where m.enrolment_id = e.id and g.batch_id = u2.batch_id);
      end if;
    exception when others then
      v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'error', 'message', 'Not allocated: ' || sqlerrm);
      continue;
    end;
    -- The unit's aXcelerate class days (date, times, room, trainer) are its classes in the batch.
    if jsonb_typeof(w->'COMPLEXDATES') = 'array' then
      v_nd := public.axcelerate_unit_days(p_connection, p_run, p_actor, v_batch, v_unit, w);
      if v_nd > 0 and not v_batch = any(v_days) then v_days := v_days || v_batch; end if;
    end if;
    if v_out is null then
      v_res := v_res || jsonb_build_object('code', v_code, 'action', 'open', 'batch', (select code from public.intake_batches where id = v_batch));
      continue;
    end if;
    if not public.avetmiss_is_code('outcome', v_out) then
      v_res := v_res || jsonb_build_object('code', v_code, 'action', 'error', 'message', format('"%s" is not an AVETMISS outcome code.', v_out));
      continue;
    end if;
    v_key := p_enrolment::text || ':' || v_unit;
    l := public.axcelerate_link_find(p_connection, 'unit_result', v_key);
    begin
      select * into r from public.lms_unit_students where student_id = e.student_id and course_id = i.course_id and unit_id = v_unit
       order by (intake_id = i.id) desc, assigned_start_date desc limit 1;
      if r.outcome_code is not null and r.outcome_code is distinct from v_out
            and (l.id is null or r.outcome_recorded_at > l.last_imported_at + interval '5 seconds') then
        v_res := v_res || jsonb_build_object('code', v_code, 'outcome', r.outcome_code, 'action', 'kept',
          'message', format('Skyline has result %s (kept); aXcelerate has %s.', r.outcome_code, v_out));
        continue;
      elsif r.outcome_code is not distinct from v_out
            and r.actual_start_date is not distinct from (case when v_out = '85' then null else coalesce(v_start, r.actual_start_date, r.assigned_start_date) end)
            and r.actual_end_date is not distinct from (case when v_out in ('70', '85') then null else coalesce(v_end, r.actual_end_date) end) then
        perform public.axcelerate_link_save(p_connection, p_run, 'unit_result', v_key, 'public.lms_unit_students', v_key, u);
        v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'unchanged');
        continue;
      else
        v_act := 'updated';
      end if;
      update public.lms_unit_students
         set outcome_code = v_out,
             actual_start_date = case when v_out = '85' then null else coalesce(v_start, actual_start_date, assigned_start_date) end,
             actual_end_date = case when v_out in ('70', '85') then null else coalesce(v_end, actual_end_date) end,
             outcome_recorded_at = now(), outcome_recorded_by = p_actor,
             outcome_evidence_note = left('Imported from aXcelerate (unit enrolment ' || coalesce(public.axcelerate_text(u, 'ENROLID'), '?')
               || ', status ' || coalesce(public.axcelerate_text(u, 'STATUS'), '?') || ')', 2000),
             location_id = coalesce(location_id, v_loc),
             funding_source_code = coalesce(funding_source_code, e.funding_source_code)
       where intake_id = r.intake_id and student_id = e.student_id and unit_id = v_unit;
      perform public.axcelerate_link_save(p_connection, p_run, 'unit_result', v_key, 'public.lms_unit_students', v_key, u);
      v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', v_act);
    exception when others then
      v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'error', 'message', sqlerrm);
    end;
  end loop;
  -- aXcelerate's term breaks (the gaps in its class days) first, so the classes laid out below skip them (AXCELERATE-BREAKS).
  perform public.axcelerate_class_breaks(p_connection, p_run, p_actor, i.course_id);
  -- Batches with aXcelerate class days take aXcelerate's weekly days and times; the intake's other batches copy them.
  foreach v_b in array v_days loop
    v_w := public.axcelerate_batch_pattern(v_b, p_actor);
    if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  end loop;
  for v_b in select x.id from public.intake_batches x where x.intake_id = i.id and x.archived_at is null and not (x.id = any(v_days)) and not (x.id = any(v_touched)) loop
    v_w := public.axcelerate_batch_timetable(v_b, v_trainer, p_actor);
    if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  end loop;
  -- The import's placeholder rooms nothing uses any more go (TIMETABLE-TIDY).
  perform public.axcelerate_placeholder_rooms_cleanup();
  -- Batches that got unit dates from the workshops get their weekly class times and classes.
  foreach v_b in array v_touched loop
    if v_b <> v_home or not exists (select 1 from public.class_sessions s where s.batch_id = v_b) then
      v_w := public.axcelerate_batch_timetable(v_b, v_trainer, p_actor);
      if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
    end if;
  end loop;
  select coalesce(jsonb_agg(cu.code || coalesce(' (' || b.code || ')', '') order by a.assigned_start_date, cu.code), '[]'::jsonb) into v_alloc
    from public.lms_unit_students a join public.cms_course_units cu on cu.id = a.unit_id left join public.intake_batches b on b.id = a.batch_id
   where a.student_id = e.student_id and a.course_id = i.course_id;
  -- One Qualification: from the student's start (aXcelerate's) to the end of their last unit.
  update public.intake_enrolments q
     set course_start_date = coalesce(q.enrolled_on, q.course_start_date),
         course_end_date = greatest(coalesce(q.enrolled_on, q.course_start_date), x.last_end)
    from (select max(coalesce(a.actual_end_date, a.assigned_end_date)) as last_end from public.lms_unit_students a
           where a.student_id = e.student_id and a.course_id = i.course_id) x
   where q.id = e.id and x.last_end is not null
     and (q.course_end_date is distinct from greatest(coalesce(q.enrolled_on, q.course_start_date), x.last_end)
          or q.course_start_date is distinct from coalesce(q.enrolled_on, q.course_start_date));
  select coalesce(jsonb_agg(cu.code order by cu.sort, cu.code), '[]'::jsonb) into v_missed from public.cms_course_units cu
   where cu.course_id = i.course_id and cu.is_active and not lms_allocation_private.unit_completed(e.student_id, cu.id)
     and not exists (select 1 from public.lms_unit_students a where a.student_id = e.student_id and a.course_id = i.course_id and a.unit_id = cu.id);
  return jsonb_build_object('units', v_res, 'allocated', v_alloc, 'missed', v_missed, 'warnings', v_warn);
end $function$;

-- Tidy: group / cycle batches made by the import.
do $tidy$
declare g uuid; r record; v_home uuid; v_unit_row uuid;
begin
 for g in select b.id from public.axcelerate_links x join public.intake_batches b on b.id::text = x.target_id
           where x.entity = 'batch' and b.archived_at is null and (x.axcelerate_id like 'group:%' or x.axcelerate_id like 'cycle:%') loop
  if exists (select 1 from public.lms_attendance_register a where a.batch_id = g) then
   raise notice 'Batch % has attendance; left as it is.', g; continue;
  end if;
  -- Unit records: to the student's own class batch (the home batch of their enrolment in that intake).
  for r in select l.student_id, l.intake_id, l.unit_id from public.lms_unit_students l where l.batch_id = g loop
   v_home := null;
   select m.batch_id into v_home from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id
    where e.student_id = r.student_id and e.intake_id = r.intake_id and m.role = 'home' and m.archived_at is null and m.batch_id <> g limit 1;
   if v_home is not null then update public.lms_unit_students set batch_id = v_home where student_id = r.student_id and intake_id = r.intake_id and unit_id = r.unit_id and batch_id = g; end if;
  end loop;
  -- Placements: released here and made again on the same unit of the student's own class batch.
  for r in select a.id, a.enrolment_id, a.unit_id from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
            where u.batch_id = g and a.allocation_status in ('active', 'suspended') loop
   v_home := null; v_unit_row := null;
   select m.batch_id into v_home from public.batch_students m where m.enrolment_id = r.enrolment_id and m.role = 'home' and m.archived_at is null and m.batch_id <> g limit 1;
   select u.id into v_unit_row from public.intake_batch_units u where u.batch_id = v_home and u.unit_id = r.unit_id and u.status <> 'cancelled' limit 1;
   if v_unit_row is null then raise notice 'No class unit row for % of %; placement kept.', r.unit_id, r.enrolment_id; continue; end if;
   update public.batch_allocations set allocation_status = 'released', released_at = now(),
     allocation_reason = 'Moved to the student''s own class batch (one batch per class)' where id = r.id;
   insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason)
     values (r.enrolment_id, r.unit_id, v_unit_row, 'Own class batch (one batch per class)');
  end loop;
  if exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = g and a.allocation_status in ('active', 'suspended'))
     or exists (select 1 from public.lms_unit_students l where l.batch_id = g) then
   raise notice 'Batch % still has students; left as it is.', g; continue;
  end if;
  delete from public.class_sessions where batch_id = g;
  update public.intake_batch_units set status = 'cancelled' where batch_id = g and status <> 'cancelled';
  update public.intake_batches set archived_at = now() where id = g;
 end loop;
end $tidy$;
