-- INHERIT-SIGNS (owner 2026-12-17: "Need to insert sign which shows its getting inherited", "do all screens, staff only").
-- Read-only: says for every batch unit, student unit and intake unit whether its dates are inherited from the level
-- above (master calendar -> batch -> student), changed at that level, or kept (started, has a result, reported).
-- Nothing is written; no existing function is changed.

-- One batch unit's sign. p_today is the institution's today.
create or replace function public.inherit_sign_batch_unit(p_unit uuid, p_today date)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare u public.intake_batch_units; b public.intake_batches; g public.cohort_groups; v_side text; m_end date; v_found boolean := false;
  v_state text; v_from text; v_why text;
begin
 select * into u from public.intake_batch_units where id = p_unit;
 if u.id is null then return null; end if;
 select * into b from public.intake_batches where id = u.batch_id;
 select * into g from public.cohort_groups where id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of));
 v_side := lower(coalesce(g.calendar, b.calendar, ''));
 -- rule-policy: technical inherit-signs 2026-12-17 owner (INHERIT-SIGNS): display only; no configurable value.
 if b.cohort_type = 'catch_up' then
  v_state := 'changed'; v_from := 'Catch-up dates'; v_why := 'A catch-up batch has its own dates.';
 elsif b.cohort_type = 'prerequisite' then
  v_state := 'inherited'; v_from := 'PreReq run'; v_why := 'PreReq runs are laid just before the master calendar''s unit start.';
 elsif coalesce(b.own_calendar, false) then
  v_state := 'changed'; v_from := 'Own calendar'; v_why := 'This batch has its own calendar, not the master.';
 else
  select true, m.end_date into v_found, m_end from public.master_side_rows(coalesce(g.course_id, b.course_id), v_side) m
   where m.unit_id = u.unit_id and m.start_date = u.start_date order by m.cycle limit 1;
  if coalesce(v_found, false) and m_end = u.end_date then
   v_state := 'inherited'; v_from := 'Master ' || upper(nullif(v_side, '')); v_why := 'Dates come from the master ' || upper(v_side) || ' calendar.';
  elsif coalesce(v_found, false) then
   v_state := 'changed'; v_from := 'End changed here'; v_why := 'The master ' || upper(v_side) || ' calendar ends this unit on ' || to_char(m_end, 'FMDD Mon YYYY') || '.';
  else
   v_state := 'changed'; v_from := 'Changed here'; v_why := 'These dates are not on the master ' || upper(nullif(v_side, '')) || ' calendar.';
  end if;
 end if;
 if v_state = 'inherited' and public.avetmiss_period_locked(u.start_date) then
  v_state := 'kept'; v_from := 'Kept · reported'; v_why := 'This unit is in a submitted AVETMISS report, so master changes no longer move it.';
 elsif v_state = 'inherited' and u.start_date <= p_today then
  v_state := 'kept'; v_from := 'Kept · started'; v_why := 'This unit has started, so master changes no longer move it.';
 end if;
 return jsonb_build_object('state', v_state, 'from', coalesce(v_from, 'Master'), 'why', v_why);
end $function$;

-- Signs for a batch's units (keyed by batch unit id), an enrolment's units (keyed by course unit id) or an
-- intake side's units (keyed "unitId|start"). Staff only.
create or replace function public.inherit_signs(p_batch uuid default null, p_enrolment uuid default null, p_group uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare v_today date := (now() at time zone public.institution_tz())::date; e public.intake_enrolments; v_out jsonb := '{}'::jsonb; r record; s jsonb;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 if p_batch is not null then
  select coalesce(jsonb_object_agg(u.id::text, public.inherit_sign_batch_unit(u.id, v_today)), '{}'::jsonb) into v_out
    from public.intake_batch_units u where u.batch_id = p_batch and u.status <> 'cancelled';
  return v_out;
 end if;
 if p_group is not null then
  select coalesce(jsonb_object_agg(u.unit_id || '|' || u.start_date::text, public.inherit_sign_batch_unit(u.id, v_today)), '{}'::jsonb) into v_out
    from (select distinct on (u.unit_id, u.start_date) u.id, u.unit_id, u.start_date
            from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id
           where u.status <> 'cancelled' and u.start_date is not null
             and (b.group_id = p_group or b.parallel_of in (select y.id from public.intake_batches y where y.group_id = p_group))
           order by u.unit_id, u.start_date, (b.cohort_type = 'regular') desc, u.id) u;
  return v_out;
 end if;
 if p_enrolment is null then return v_out; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 for r in select distinct on (a.unit_id) a.unit_id, u.id ubid, coalesce(b.name, b.code) batch, u.start_date
            from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id
           where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed')
           order by a.unit_id, a.allocated_at desc loop
  s := public.inherit_sign_batch_unit(r.ubid, v_today);
  if s->>'state' = 'inherited' then
   s := jsonb_build_object('state', 'inherited', 'from', case when s->>'from' = 'PreReq run' then 'PreReq run' else 'Batch week' end,
          'why', 'Follows ' || coalesce(r.batch, 'the batch') || ': ' || (s->>'why'));
  end if;
  if public.student_unit_satisfied(e.student_id, e.course_id, r.unit_id)
     or exists (select 1 from public.lms_unit_students x where x.student_id = e.student_id and x.unit_id = r.unit_id
                  and x.course_id = e.course_id and x.outcome_code is not null and x.outcome_code not in ('70', '85')) then
   s := jsonb_build_object('state', 'kept', 'from', 'Kept · result', 'why', 'This unit has a result, so its dates are kept as they are.');
  end if;
  v_out := v_out || jsonb_build_object(r.unit_id, s);
 end loop;
 return v_out;
end $function$;

revoke all on function public.inherit_sign_batch_unit(uuid, date) from public, anon;
revoke all on function public.inherit_signs(uuid, uuid, uuid) from public, anon;
grant execute on function public.inherit_signs(uuid, uuid, uuid) to authenticated;
