-- UNIT-STATUS-REINSTATE + UNIT-STATUS-CODES (owner 2026-12-18: "fix the other two also", after the lab status test).
-- 1. A Cancelled Qualification's unfinished units get 40 automatically (QUALIFICATION-CANCEL-OUTCOMES). When the Qualification is made
--    In Progress / Deferred / Suspended again, those automatic 40s now move back like any automatic status (85 not yet started, 70
--    continuing, with the start of real delivery only, the cancel date is not a start). A 40 set by staff (Manual) never moves; a change
--    an AVETMISS or PreReq rule refuses is left as it was (as before).
-- 2. The internal unit status (student_units) for 52 RPL not granted was "recognised"; now "not yet competent". 42 and 82 now
--    "withdrawn" (were "not scheduled"); 81 now "completed" (was "not scheduled"). The AVETMISS code itself is unchanged.
-- 3. The internal status reads the unit's active place first (a released place made in the same save no longer hides it).
-- 4. Re-sync: student_units rows with those codes (hosted had none on 2026-12-18), and automatic 40s of Qualifications not Cancelled.

CREATE OR REPLACE FUNCTION public.unit_status_target(p_student uuid, p_unit text, p_intake uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.lms_unit_students; e public.intake_enrolments; v_today date := public.course_intake_today(); v_first date; v_start date; v_end date; v_revert boolean; v_own date;
begin
  select * into r from public.lms_unit_students where student_id = p_student and unit_id = p_unit and intake_id = p_intake;
  if r.student_id is null or r.outcome_manual then return null; end if;
  -- rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): only an empty status, 70 or 85 moves; results are never rewritten.
  -- rule-policy: technical unit-status-reinstate 2026-12-18 owner (UNIT-STATUS-REINSTATE): an automatic 40 (the Cancelled Qualification's) moves again once the Qualification is no longer Cancelled; a 40 set by staff never moves; no configurable value.
  v_revert := r.outcome_code = '40';
  if coalesce(r.outcome_code, '') not in ('', '70', '85') and not v_revert then return null; end if;
  select * into e from public.intake_enrolments x where x.student_id = p_student and x.course_id = r.course_id and x.archived_at is null
   order by (x.intake_id = r.intake_id) desc nulls last, x.status_changed_at desc nulls last limit 1;
  if e.id is null then return null; end if;
  if v_revert and e.status in ('withdrawn', 'completed') then return null; end if;
  v_own := case when v_revert then null else r.actual_start_date end; -- the cancel date filled by the withdrawal is not a start
  select min(x.session_date) into v_first from public.delivery_sessions(p_student, p_unit) x where x.delivered and not x.paused;
  v_start := coalesce(v_own, v_first, r.assigned_start_date);
  if e.status = 'withdrawn' then
    -- rule-policy: technical qualification-cancel-outcomes 2026-12-07 owner (QUALIFICATION-CANCEL-OUTCOMES): a Cancelled Qualification's unfinished unit is 40 on the cancel date, never "0"; no configurable value.
    v_end := least(coalesce(e.withdrawn_on, v_today), v_today);
    return jsonb_build_object('code', '40', 'start', least(v_start, v_end), 'end', v_end);
  elsif e.status = 'completed' then
    return null;
  elsif e.status in ('deferred', 'suspended') then
    return jsonb_build_object('code', case when v_first is not null then '70' else '85' end, 'start', case when v_first is not null then v_start end);
  end if;
  if v_first is not null or coalesce(v_own, r.assigned_start_date) <= v_today then
    return jsonb_build_object('code', '70', 'start', v_start);
  end if;
  return jsonb_build_object('code', '85');
end $function$
;

CREATE OR REPLACE FUNCTION public.unit_status_auto_apply(p_student uuid, p_unit text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; t jsonb; v_changed integer := 0; v_skipped integer := 0; v_prev text := current_setting('unit_status.source', true);
begin
  if current_setting('unit_status.running', true) = 'on' then return jsonb_build_object('changed', 0, 'skipped', 0); end if; -- no re-entry
  perform set_config('unit_status.running', 'on', true);
  perform set_config('unit_status.source', 'auto', true);
  for r in select x.student_id, x.unit_id, x.intake_id, x.outcome_code from public.lms_unit_students x
            where x.student_id = p_student and (p_unit is null or x.unit_id = p_unit) and not x.outcome_manual
              and coalesce(x.outcome_code, '') in ('', '70', '85', '40') loop -- UNIT-STATUS-REINSTATE: an automatic 40 (unit_status_target decides)
    t := public.unit_status_target(r.student_id, r.unit_id, r.intake_id);
    continue when t is null or (t->>'code') is not distinct from r.outcome_code;
    begin
      update public.lms_unit_students x set outcome_code = t->>'code',
          actual_start_date = case when r.outcome_code = '40' then nullif(t->>'start', '')::date
                                   when t ? 'start' and t->>'start' is not null then coalesce(x.actual_start_date, (t->>'start')::date) else x.actual_start_date end,
          actual_end_date = case when t->>'code' = '40' then (t->>'end')::date when t->>'code' in ('70', '85', '0') then null else x.actual_end_date end,
          outcome_recorded_at = now()
       where x.student_id = r.student_id and x.unit_id = r.unit_id and x.intake_id = r.intake_id;
      v_changed := v_changed + 1;
    exception when others then
      v_skipped := v_skipped + 1; -- an AVETMISS check refused it (e.g. no delivery location): left as it was, shown on the AVETMISS units report
    end;
  end loop;
  perform set_config('unit_status.source', coalesce(v_prev, ''), true);
  perform set_config('unit_status.running', 'off', true);
  return jsonb_build_object('changed', v_changed, 'skipped', v_skipped);
end $function$
;

CREATE OR REPLACE FUNCTION public.student_unit_sync(p_enrolment uuid, p_unit text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e record; l record; a record; v_status text; v_id uuid; old_outcome text; v_attempts integer;
begin
 select en.student_id, en.course_id, en.tenant_id into e from public.intake_enrolments en where en.id = p_enrolment;
 if not found then return null; end if;
 select s.outcome_code, s.outcome_recorded_at into l from public.lms_unit_students s
  where s.student_id = e.student_id and s.course_id = e.course_id and s.unit_id = p_unit
  order by s.outcome_recorded_at desc nulls last, s.allocated_at desc nulls last limit 1;
 select x.allocation_status, b.start_date into a from public.batch_allocations x join public.intake_batch_units b on b.id = x.batch_id
  where x.enrolment_id = p_enrolment and x.unit_id = p_unit order by (x.allocation_status = 'active') desc, x.allocated_at desc limit 1; -- UNIT-STATUS-CODES: an active place wins
 select count(*) into v_attempts from public.batch_allocations x where x.enrolment_id = p_enrolment and x.unit_id = p_unit;
 v_status := case l.outcome_code
   when '20' then 'completed' when '30' then 'not_yet_competent' when '70' then 'not_yet_competent'
   -- rule-policy: technical unit-status-codes 2026-12-18 owner (UNIT-STATUS-CODES): 52 RPL not granted is not yet competent; 42 / 82 withdrawn; 81 non-assessable completed; no configurable value.
   when '40' then 'withdrawn' when '41' then 'withdrawn' when '42' then 'withdrawn' when '82' then 'withdrawn' when '81' then 'completed'
   when '51' then 'recognised' when '52' then 'not_yet_competent' when '60' then 'recognised' when '61' then 'recognised'
   else case when a.allocation_status = 'active' and a.start_date <= public.course_intake_today() then 'in_progress'
             when a.allocation_status = 'active' then 'scheduled' else 'not_scheduled' end end;
 select outcome_code into old_outcome from public.student_units where enrolment_id = p_enrolment and unit_id = p_unit;
 insert into public.student_units(enrolment_id, unit_id, internal_status, outcome_code, outcome_recorded_at, attempts_used, tenant_id)
  values (p_enrolment, p_unit, v_status, l.outcome_code, l.outcome_recorded_at, v_attempts, e.tenant_id)
  on conflict (enrolment_id, unit_id) do update set internal_status = excluded.internal_status, outcome_code = excluded.outcome_code,
   outcome_recorded_at = excluded.outcome_recorded_at, attempts_used = excluded.attempts_used, updated_at = now()
  returning id into v_id;
 if l.outcome_code is not null and l.outcome_code is distinct from old_outcome then
  insert into public.student_unit_outcome_history(student_unit_id, outcome_code, internal_status, tenant_id) values (v_id, l.outcome_code, v_status, e.tenant_id);
 end if;
 return v_id;
end $function$
;


do $resync$
declare r record;
begin
 for r in select su.enrolment_id, su.unit_id from public.student_units su where su.outcome_code in ('42', '52', '81', '82') loop
  perform public.student_unit_sync(r.enrolment_id, r.unit_id);
 end loop;
 for r in select distinct l.student_id from public.lms_unit_students l join public.intake_enrolments e on e.student_id = l.student_id and e.course_id = l.course_id and e.archived_at is null
           where l.outcome_code = '40' and not l.outcome_manual and e.status not in ('withdrawn', 'completed') loop
  perform public.unit_status_auto_apply(r.student_id, null);
 end loop;
end $resync$;
