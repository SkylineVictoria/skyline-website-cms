-- IMPORTED-UNIT-STATUS (owner 2026-12-04: "No student imported getting unit status at all" -> "Both"; "if you need to move batch older we can
-- move back to ... the day it's imported so it will get fitted"; "Changing prereq is not moving start date" for a deferred student).
--  (1) Unit enrolments from Skyline for every student (lifts the 30 Nov limit, AVM-ACT-04): an aXcelerate-linked student now also gets
--      the unit enrolment (lms_unit_students, NAT00120) from their batch places, the same rule as every other student. Backfill: each
--      live allocation without a unit enrolment gets one (unit_enrolment_ensure; a missing AVETMISS value leaves the place as it is).
--  (2) The aXcelerate import links a course enrolment to the student's existing Skyline Qualification of the same course (any intake,
--      not withdrawn / finished) instead of failing on a new application, so the unit results come in for students staff enrolled by hand.
--  (3) Unit results for such a Qualification (staff-placed: no aXcelerate application) are results only: the Skyline cohort, batches and
--      class dates stay; each aXcelerate outcome goes onto the unit enrolment (Skyline's own newer result is kept, as before). A unit done
--      in aXcelerate is reported on aXcelerate's actual dates and its places that start after it are released (the planned dates are permanent).
--      Skyline's automatic Not yet started / Continuing (85 / 70) gives way to the aXcelerate result.
--  (4) A deferred or suspended Qualification may be re-planned by an Admin / RTO Manager: a place in a batch that starts on or after
--      the resume date (or today). Withdrawn / finished stay refused.
-- Down: unit_enrolment_from_skyline_allowed back to the axcelerate_links check (20261201030000); axcelerate_import_unit_results_full renamed
-- back to axcelerate_import_unit_results (drop the wrapper first); axcelerate_import_qualification and batch_allocations_guard from their
-- previous definitions. The backfilled unit enrolments are AVETMISS history and stay.
begin;

-- (1)
create or replace function public.unit_enrolment_from_skyline_allowed(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select true;
$$;
-- rule-policy: technical imported-unit-status IMPORTED-UNIT-STATUS (owner 2026-12-04): unit enrolments from batch places for every student; no configurable value.
comment on function public.unit_enrolment_from_skyline_allowed(uuid) is 'IMPORTED-UNIT-STATUS (owner 2026-12-04): true for every student; aXcelerate-linked students also get unit enrolments from their batch places. See docs/compliance/AVETMISS.md AVM-ACT-04.';

-- (4) before the backfill: nothing below allocates, but keep the order of the file = the order of the rules
create or replace function public.batch_allocations_guard() returns trigger
language plpgsql security definer set search_path = 'public' as $function$
declare b record; e record; v_live integer;
begin
 if tg_op = 'DELETE' then
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  if exists (select 1 from public.intake_enrolments en where en.id = old.enrolment_id and en.student_id::text = coalesce(current_setting('skyline.purging_student', true), '')) then return old; end if;
  raise exception 'A batch allocation is history and cannot be deleted. Release it instead.' using errcode = '23503';
 end if;
 select u.unit_id, u.course_id, u.tenant_id, u.capacity, u.status, u.start_date into b from public.intake_batch_units u where u.id = new.batch_id for update;
 if b.unit_id is distinct from new.unit_id then raise exception 'The batch is for a different unit.' using errcode = '23514'; end if;
 select en.course_id, en.tenant_id, en.status, en.resume_date into e from public.intake_enrolments en where en.id = new.enrolment_id;
 -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
 if e.course_id is distinct from b.course_id then raise exception 'The student is enrolled in a different course from the batch.' using errcode = '23514'; end if;
 if e.tenant_id is distinct from b.tenant_id then raise exception 'The student and the batch belong to different tenants.' using errcode = '23514'; end if;
 new.tenant_id := b.tenant_id;
 -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
 if new.allocation_status in ('active', 'suspended')
    -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
    and (tg_op = 'INSERT' or old.allocation_status not in ('active', 'suspended') or old.batch_id <> new.batch_id) then
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  if b.status not in ('planned', 'open') then raise exception 'This batch is not open for allocation.' using errcode = '23514'; end if;
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  if new.allocation_status = 'active' then
   -- rule-policy: technical imported-unit-status IMPORTED-UNIT-STATUS (owner 2026-12-04): a deferred / suspended student is re-planned by an Admin / RTO Manager from the resume date; no configurable value.
   if e.status in ('deferred', 'suspended') then
    if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can re-plan a deferred or suspended student.' using errcode = '42501'; end if;
    if b.start_date < greatest(coalesce(e.resume_date, current_date), current_date) then
     -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
     raise exception 'The student is % until %: choose a batch that starts on or after that date.', e.status,
       to_char(greatest(coalesce(e.resume_date, current_date), current_date), 'DD Mon YYYY') using errcode = '23514';
    end if;
   -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
   elsif e.status not in ('tentative', 'active') then raise exception 'Only an active enrolment can be allocated to a batch.' using errcode = '23514';
   end if;
   if b.capacity is not null and not new.capacity_override then
    -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
    select count(*) into v_live from public.batch_allocations x where x.batch_id = new.batch_id and x.allocation_status = 'active' and x.id is distinct from new.id;
    -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
    if v_live >= b.capacity then raise exception 'This batch is full (% seats).', b.capacity using errcode = '23514'; end if;
   end if;
   if public.batch_allocation_clash(new.enrolment_id, new.batch_id, new.id) then
    raise exception 'The student already has a class at the same time in another batch.' using errcode = '23P01';
   end if;
  end if;
 end if;
 return new;
end $function$;

-- (1) backfill: one unit enrolment per live allocation (the latest per Qualification and unit)
do $mig$
declare a record;
begin
 for a in select distinct on (x.enrolment_id, x.unit_id) x.enrolment_id, x.unit_id
   from public.batch_allocations x join public.intake_enrolments e on e.id = x.enrolment_id
   -- rule-policy: technical imported-unit-status IMPORTED-UNIT-STATUS (owner 2026-12-04): unit enrolments from batch places for every student; no configurable value.
  where x.allocation_status in ('active', 'suspended', 'completed') and e.archived_at is null
    and not exists (select 1 from public.lms_unit_students u where u.student_id = e.student_id and u.course_id = e.course_id and u.unit_id = x.unit_id)
  order by x.enrolment_id, x.unit_id, x.allocated_at desc loop
  perform public.unit_enrolment_ensure(a.enrolment_id, a.unit_id);
 end loop;
end $mig$;

-- (2) the import links to the student's existing Qualification of the course
do $mig$
declare d text := pg_get_functiondef('public.axcelerate_import_qualification(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure);
 -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
 a text := E'    if v_enrol is not null then v_action := ''linked''; end if;\n  end if;';
 n integer;
begin
 -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
 if position('IMPORTED-UNIT-STATUS' in d) > 0 then return; end if;
 d := replace(d, E'\r\n', E'\n');
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
 if n <> 1 then raise exception 'IMPORTED-UNIT-STATUS qualification anchor found % times, expected 1', n; end if;
 -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
 execute replace(d, a, E'    if v_enrol is not null then v_action := ''linked''; end if;\n'
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  || E'    -- IMPORTED-UNIT-STATUS: else the student''s Qualification of the same course that staff made (any intake, not withdrawn or finished)\n'
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  || E'    if v_enrol is null then\n'
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  || E'      select e.id into v_enrol from public.intake_enrolments e where e.course_id = i.course_id and e.student_id = s.id and e.archived_at is null\n'
  || E'         and e.status in (''tentative'', ''active'', ''deferred'', ''suspended'') order by e.status_changed_at desc nulls last limit 1;\n'
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  || E'      if v_enrol is not null then v_action := ''linked''; end if;\n'
  || E'    end if;\n  end if;');
end $mig$;

-- (3) results only for a staff-placed Qualification; the full import (cohort, batches, dates) stays for the import's own Qualifications
alter function public.axcelerate_import_unit_results(uuid, uuid, uuid, uuid, jsonb) rename to axcelerate_import_unit_results_full;

create function public.axcelerate_import_unit_results(p_connection uuid, p_run uuid, p_actor uuid, p_enrolment uuid, p_units jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; u jsonb; v_code text; v_out text; v_start date; v_end date; v_unit text; r public.lms_unit_students;
 l public.axcelerate_links; v_key text; v_res jsonb := '[]'::jsonb; v_made jsonb; v_released integer;
begin
 perform public.axcelerate_importing(p_actor);
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
 if exists (select 1 from public.enrollment_applications a where a.id = e.application_id and a.source = 'axcelerate') then
  return public.axcelerate_import_unit_results_full(p_connection, p_run, p_actor, p_enrolment, p_units);
 end if;
 for u in select * from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) loop
  v_code := upper(coalesce(public.axcelerate_text(u, 'CODE'), ''));
  v_out := public.axcelerate_text(u, 'OUTCOMECODE');
  v_start := public.axcelerate_date(public.axcelerate_text(u, 'COMMENCEDDATE', 'STARTDATE'));
  v_end := public.axcelerate_date(public.axcelerate_text(u, 'COMPLETIONDATE', 'FINISHDATE'));
  -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
  select id into v_unit from public.cms_course_units where course_id = e.course_id and upper(code) = v_code order by is_active desc limit 1;
  if v_unit is null then v_res := v_res || jsonb_build_object('code', v_code, 'action', 'error', 'message', 'This unit is not in the course in Skyline.'); continue; end if;
  if v_out is null then v_res := v_res || jsonb_build_object('code', v_code, 'action', 'open'); continue; end if;
  if not public.avetmiss_is_code('outcome', v_out) then
   v_res := v_res || jsonb_build_object('code', v_code, 'action', 'error', 'message', format('"%s" is not an AVETMISS outcome code.', v_out)); continue;
  end if;
  begin
   v_made := public.unit_enrolment_ensure(e.id, v_unit);
   select * into r from public.lms_unit_students where student_id = e.student_id and course_id = e.course_id and unit_id = v_unit
    -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
    order by (intake_id = e.intake_id) desc, assigned_start_date desc limit 1;
   if r.unit_id is null then
    v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'error',
      -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
      'message', 'No unit enrolment: ' || coalesce(v_made->>'message', v_made->>'reason', 'the student has no batch place for this unit'));
    continue;
   end if;
   -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
   v_key := p_enrolment::text || ':' || v_unit;
   l := public.axcelerate_link_find(p_connection, 'unit_result', v_key);
   -- Skyline's own result is kept (a person's, or a final one); its automatic Not yet started / Continuing (85 / 70) gives way
   -- rule-policy: technical imported-unit-status IMPORTED-UNIT-STATUS (owner 2026-12-04): automatic 85 / 70 statuses give way to the aXcelerate result; no configurable value.
   if r.outcome_code is not null and r.outcome_code is distinct from v_out and (coalesce(r.outcome_manual, false) or r.outcome_code not in ('70', '85'))
      and (l.id is null or r.outcome_recorded_at > l.last_imported_at + interval '5 seconds') then
    v_res := v_res || jsonb_build_object('code', v_code, 'outcome', r.outcome_code, 'action', 'kept',
      'message', format('Skyline has result %s (kept); aXcelerate has %s.', r.outcome_code, v_out));
    continue;
   end if;
   -- rule-policy: technical imported-unit-status IMPORTED-UNIT-STATUS (owner 2026-12-04): the aXcelerate outcome and dates as the import has them (70 / 85 no end); no configurable value.
   update public.lms_unit_students
      set outcome_code = v_out,
          actual_start_date = case when v_out = '85' then null else coalesce(v_start, actual_start_date, assigned_start_date) end,
          actual_end_date = case when v_out in ('70', '85') then null else coalesce(v_end, actual_end_date) end,
          outcome_recorded_at = now(), outcome_recorded_by = p_actor,
          -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
          outcome_evidence_note = left('Imported from aXcelerate (unit enrolment ' || coalesce(public.axcelerate_text(u, 'ENROLID'), '?')
            -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
            || ', status ' || coalesce(public.axcelerate_text(u, 'STATUS'), '?') || ')', 2000),
          funding_source_code = coalesce(funding_source_code, e.funding_source_code)
    where intake_id = r.intake_id and student_id = e.student_id and unit_id = v_unit
      and (outcome_code is distinct from v_out
           or actual_start_date is distinct from (case when v_out = '85' then null else coalesce(v_start, actual_start_date, assigned_start_date) end)
           or actual_end_date is distinct from (case when v_out in ('70', '85') then null else coalesce(v_end, actual_end_date) end));
   v_released := 0;
   if public.student_unit_satisfied(e.student_id, e.course_id, v_unit) then
    -- done in aXcelerate (on its actual dates; the planned dates are permanent): the places after it are released
    with x as (
     -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
     update public.batch_allocations a set allocation_status = 'released', released_at = now(),
            allocation_reason = 'Done in aXcelerate (outcome ' || v_out || ')'
      from public.intake_batch_units b
     -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
     where b.id = a.batch_id and a.enrolment_id = e.id and a.unit_id = v_unit and a.allocation_status in ('active', 'suspended')
       and b.start_date > coalesce(v_end, v_start, current_date)
     returning 1)
    select count(*) into v_released from x;
   end if;
   perform public.axcelerate_link_save(p_connection, p_run, 'unit_result', v_key, 'public.lms_unit_students', v_key, u);
   v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out,
     'action', case when r.outcome_code is not distinct from v_out then 'unchanged' else 'updated' end, 'released', v_released);
  exception when others then
   v_res := v_res || jsonb_build_object('code', v_code, 'outcome', v_out, 'action', 'error', 'message', sqlerrm);
  end;
 end loop;
 return jsonb_build_object('units', v_res, 'allocated', '[]'::jsonb, 'missed', '[]'::jsonb,
   -- rule-policy: technical imported-unit-status 2026-12-04 owner (IMPORTED-UNIT-STATUS): unit enrolments for every student, aXcelerate results onto staff-enrolled Qualifications, deferred re-planning from the resume date; no configurable value.
   'warnings', jsonb_build_array('Results only: the Qualification was enrolled in Skyline, so its cohort, batches and class dates stay as they are.'));
end $$;
revoke all on function public.axcelerate_import_unit_results(uuid, uuid, uuid, uuid, jsonb), public.axcelerate_import_unit_results_full(uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.axcelerate_import_unit_results(uuid, uuid, uuid, uuid, jsonb), public.axcelerate_import_unit_results_full(uuid, uuid, uuid, uuid, jsonb) to service_role;

commit;
