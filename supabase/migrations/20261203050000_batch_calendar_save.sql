-- BATCH-OWN-CALENDAR-EDITOR (owner, 2026-12-03: "its own calendar must allow to create a custom timetable for each unit: give the user the
-- same view as the master calendar and let them change it, a custom calendar for this batch").
-- batch_calendar_get(batch): an own-calendar Regular batch's units in date order, per cycle, with each unit's hours and prerequisites (as on
-- the master calendar), the course's term breaks, and whether a unit has started (its start is then fixed).
-- batch_calendar_save(batch, rows [{unitBatchId, start, end}]): saves all changed unit dates at once with the same limits as
-- batch_unit_dates (start not after a class already held, nothing new in the past, a year at most, a unit after the units it needs in the
-- same cycle), then lays the batch's classes out again from tomorrow once. Audited. The master calendar is not touched.

create or replace function public.batch_calendar_get(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.intake_batches; g public.cohort_groups; v_today date := public.course_intake_today();
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s calendar.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = b.group_id;
 return jsonb_build_object('batchId', b.id, 'name', b.name, 'ownCalendar', b.own_calendar, 'calendar', g.calendar, 'courseId', g.course_id, 'today', v_today,
  'rows', coalesce((select jsonb_agg(jsonb_build_object('unitBatchId', u.id, 'unitId', u.unit_id, 'code', cu.code, 'name', cu.name,
       'unitType', coalesce(cu.unit_type, 'core'), 'hours', coalesce(cu.slit_hours, cu.nominal_hours),
       'prerequisites', coalesce((select jsonb_agg(p.code order by p.code) from public.unit_prerequisite_links l join public.cms_course_units p on p.id = l.prerequisite_unit_id
                                   where l.unit_id = u.unit_id), '[]'::jsonb),
       'cycle', u.cycle, 'start', u.start_date, 'end', u.end_date,
       'heldFrom', (select min(s.session_date) from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date <= v_today),
       'started', u.start_date <= v_today, 'finished', u.end_date < v_today,
       'students', (select count(*) from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended')),
       'sessions', (select count(*) from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled'))
      order by u.start_date, cu.code)
     from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
     where u.batch_id = b.id and u.status <> 'cancelled'), '[]'::jsonb),
  'breaks', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'label', h.label, 'startDate', h.start_date, 'endDate', h.end_date, 'courseId', h.course_id) order by h.start_date)
     from public.academic_breaks h where (h.course_id is null or h.course_id = g.course_id) and h.end_date >= coalesce(b.start_date, v_today) - 400), '[]'::jsonb));
end $$;
revoke all on function public.batch_calendar_get(uuid) from public, anon;
grant execute on function public.batch_calendar_get(uuid) to authenticated;

create or replace function public.batch_calendar_save(p_batch uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; g public.cohort_groups; v_today date := public.course_intake_today(); r jsonb; u public.intake_batch_units;
  v_s date; v_e date; v_held date; v_code text; v_changed integer := 0; v_made integer := 0; v_bad text; v_old jsonb := '[]'::jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s calendar.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if b.cohort_type <> 'regular' or not b.own_calendar then
  raise exception 'This batch follows the master calendar: change the master calendar, or give the batch its own calendar first.' using errcode = '22023';
 end if;
 select * into g from public.cohort_groups where id = b.group_id;
 if g.id is null or public.cohort_week_intake(g.course_id, g.calendar) is null then
  raise exception 'The course has no booked week: book it in the course setup first.' using errcode = '22023';
 end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Nothing to save.' using errcode = '22023'; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  select * into u from public.intake_batch_units where id = nullif(r->>'unitBatchId', '')::uuid and batch_id = b.id for update;
  if u.id is null or u.status = 'cancelled' then raise exception 'A unit is not in this batch.' using errcode = '22023'; end if;
  select code into v_code from public.cms_course_units where id = u.unit_id;
  v_s := nullif(r->>'start', '')::date; v_e := nullif(r->>'end', '')::date;
  if v_s is null or v_e is null or v_e < v_s then raise exception '%: choose a start date and an end date on or after it.', v_code using errcode = '22023'; end if;
  continue when v_s = u.start_date and v_e = u.end_date;
  if v_e > v_s + 366 then raise exception '%: a unit runs for a year at most.', v_code using errcode = '22023'; end if;
  select min(s.session_date) into v_held from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date <= v_today;
  if v_held is not null and v_s > v_held then
   raise exception '%: classes were already held from %, the start can''t be after that.', v_code, to_char(v_held, 'DD Mon YYYY') using errcode = '22023';
  end if;
  if v_s <> u.start_date and v_s < v_today and v_held is null then raise exception '%: the start date can''t be in the past.', v_code using errcode = '22023'; end if;
  if v_e <> u.end_date and v_e < v_today then raise exception '%: the end date can''t be in the past.', v_code using errcode = '22023'; end if;
  v_old := v_old || jsonb_build_object('unitBatch', u.id, 'start', u.start_date, 'end', u.end_date);
  update public.intake_batch_units set start_date = v_s, end_date = v_e, updated_at = now() where id = u.id;
  v_changed := v_changed + 1;
 end loop;
 if v_changed = 0 then return jsonb_build_object('batchId', b.id, 'changed', 0, 'classes', 0); end if;
 select string_agg(distinct cu.code || ' needs ' || cp.code || ' first', '; ') into v_bad
   from public.intake_batch_units x join public.cms_course_units cu on cu.id = x.unit_id
   join public.unit_prerequisite_links l on l.unit_id = x.unit_id
   join public.intake_batch_units p on p.batch_id = b.id and p.unit_id = l.prerequisite_unit_id and p.status <> 'cancelled' and p.cycle is not distinct from x.cycle
   join public.cms_course_units cp on cp.id = p.unit_id
  where x.batch_id = b.id and x.status <> 'cancelled' and x.start_date > v_today and x.start_date <= p.end_date;
 if v_bad is not null then raise exception '%: move it after them.', v_bad using errcode = '23514'; end if;
 v_made := public.regular_batch_rebuild(b.id, v_today + 1, '[]'::jsonb);
 perform public.batch_dates_from_units(b.id);
 perform public.lms_audit('batch_calendar_saved', 'intake_batch', b.id::text, null, jsonb_build_object('units', v_old),
   jsonb_build_object('rows', p_rows, 'changed', v_changed, 'classes', v_made));
 return jsonb_build_object('batchId', b.id, 'changed', v_changed, 'classes', v_made);
end $$;
revoke all on function public.batch_calendar_save(uuid, jsonb) from public, anon;
grant execute on function public.batch_calendar_save(uuid, jsonb) to authenticated;
