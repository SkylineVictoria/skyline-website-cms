-- AXCELERATE-UNITS-PLACE (owner 2026-12-19: "fix unit matching and continuing status, place student in batch"; "We will have same units for all")
-- rules-register: AXCELERATE-UNITS-PLACE
-- AVETMISS: no column added; outcome codes are stored as aXcelerate sends them (70 stays 70 for NAT00120). Only the staff label of an
-- imported 70 changes (In progress instead of Not yet competent), and units outside the course are no longer a reason to drop every result.
--  1. Unit matching: a unit aXcelerate lists that is not in the Skyline course no longer stops the Qualification's unit results. It is kept
--     under Units outside the course for a decision (credit transfer or ignore, outside_unit_decide); the units in the course import.
--     The course keeps one unit list for every student (owner: "same units for all"): course units the student has not done stay to do.
--     The check before import (axcelerate_precheck_student) shows it as a warning, not a problem.
--  2. Continuing status: aXcelerate's 70 (Continuing enrolment, the unit is still being studied) shows as In progress, not Not yet competent.
--     Skyline's own 70 (Not Yet Competent with attempts left, from a sign-off) is unchanged.
--  3. Placement (owner: "Don't place them automatically, just bring them with all units status and admin will assign them manually"):
--     the import places no one and no longer puts the student in the aXcelerate class's own batch. Open unit places the results import
--     makes in the course's batches (without a batch membership) are released, so an Admin's Place student books them cleanly; every
--     unit keeps its status (finished, in progress, to do). Units of the student that are not on the course's master calendar (nor its
--     PreReq calendar) are listed, so the Admin sees what Place student cannot book.
-- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): outside units kept for a decision, aXcelerate 70 in progress, imported students placed by an Admin; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.student_unit_sync(uuid,text)'::regprocedure)) <> 'b883feb51c4cba44c11e26092c9cf846' then raise exception 'student_unit_sync changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.axcelerate_import_unit_results(uuid,uuid,uuid,uuid,jsonb)'::regprocedure)) <> '67de028f9d92d3e7320bdc64c5b501ea' then raise exception 'axcelerate_import_unit_results changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.axcelerate_precheck_student(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure)) <> 'be1c8bfeaf975d18b8c7b551883ea541' then raise exception 'axcelerate_precheck_student changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.course_completion_units(uuid)'::regprocedure)) <> 'e877099620d70463f5beb0b46f9a4f22' then raise exception 'course_completion_units changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.axcelerate_import_unit_results_full(uuid,uuid,uuid,uuid,jsonb)'::regprocedure)) <> 'c27e56e0bdee9a35def7420247b275c9' then raise exception 'axcelerate_import_unit_results_full changed since this migration was written: re-read it first.'; end if;
end $$;

-- 3. The student no longer joins the aXcelerate class's own batch (ONE-BATCH-PER-CLASS home); an Admin places them (Place student).
do $$
declare v_old text := pg_get_functiondef('public.axcelerate_import_unit_results_full(uuid,uuid,uuid,uuid,jsonb)'::regprocedure); v_new text;
begin
 v_new := regexp_replace(v_old,
   $p$  -- The Qualification's batch is the home batch \(the automatic one is moved\)\.\n  begin\n.*?sqlerrm\);\n  end;\n$p$,
   $r$  -- AXCELERATE-UNITS-PLACE (owner 2026-12-19): the student is not put in the aXcelerate class's own batch; an Admin places them with Place student.
$r$);
 if v_new = v_old or v_new ~ 'insert into public\.batch_students' then raise exception 'axcelerate_import_unit_results_full: the class batch block was not found.'; end if;
 execute v_new;
end $$;

-- 2. aXcelerate's Continuing (70, imported) is In progress; Skyline's own 70 (a sign-off with attempts left) stays Not yet competent.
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
 select s.outcome_code, s.outcome_recorded_at, s.outcome_evidence_note into l from public.lms_unit_students s
  where s.student_id = e.student_id and s.course_id = e.course_id and s.unit_id = p_unit
  order by s.outcome_recorded_at desc nulls last, s.allocated_at desc nulls last limit 1;
 select x.allocation_status, b.start_date into a from public.batch_allocations x join public.intake_batch_units b on b.id = x.batch_id
  -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): an active place wins (kept as written); no configurable value.
  where x.enrolment_id = p_enrolment and x.unit_id = p_unit order by (x.allocation_status = 'active') desc, x.allocated_at desc limit 1; -- UNIT-STATUS-CODES: an active place wins
 select count(*) into v_attempts from public.batch_allocations x where x.enrolment_id = p_enrolment and x.unit_id = p_unit;
 v_status := case l.outcome_code
   when '20' then 'completed' when '30' then 'not_yet_competent'
   -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): aXcelerate's 70 (Continuing enrolment) is in progress; Skyline's own 70 is not yet competent; no configurable value.
   when '70' then case when coalesce(l.outcome_evidence_note, '') like 'Imported from aXcelerate%' then 'in_progress' else 'not_yet_competent' end
   -- rule-policy: technical unit-status-codes 2026-12-18 owner (UNIT-STATUS-CODES): 52 RPL not granted is not yet competent; 42 / 82 withdrawn; 81 non-assessable completed; no configurable value.
   when '40' then 'withdrawn' when '41' then 'withdrawn' when '42' then 'withdrawn' when '82' then 'withdrawn' when '81' then 'completed'
   when '51' then 'recognised' when '52' then 'not_yet_competent' when '60' then 'recognised' when '61' then 'recognised'
   -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): a unit without a result follows its place (kept as written); no configurable value.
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
end $function$;

-- 2. The completion list: an imported Continuing unit is not a Not Yet Competent.
do $$
declare v_old text := pg_get_functiondef('public.course_completion_units(uuid)'::regprocedure); v_new text;
begin
 v_new := replace(v_old, $o$when su.outcome_code in ('30', '70') then 'NYC' end,$o$,
   -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): aXcelerate Continuing in progress is not NYC; no configurable value.
   $n$when su.outcome_code = '30' or (su.outcome_code = '70' and su.internal_status is distinct from 'in_progress') then 'NYC' end,$n$);
 if v_new = v_old then raise exception 'course_completion_units: the Not Yet Competent line was not found.'; end if;
 execute v_new;
end $$;

-- 1 + 3. Unit results: units outside the course are kept for a decision (no stop); open places are released for Place student.
CREATE OR REPLACE FUNCTION public.axcelerate_import_unit_results(p_connection uuid, p_run uuid, p_actor uuid, p_enrolment uuid, p_units jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): outside units kept for a decision; no configurable value.
declare e public.intake_enrolments; v_course text; u jsonb; v_code text; v_missing text[] := '{}'; v_msg text; v_out jsonb; v_side text; v_off text[]; v_rel integer := 0;
begin
 perform public.axcelerate_importing(p_actor);
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): a unit outside the course is kept for a decision and the other units import (replaces IMPORT-STOPS-ON-MISSING-UNITS); no configurable value.
 for u in select * from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) loop
  v_code := upper(coalesce(public.axcelerate_text(u, 'CODE'), ''));
  if v_code = '' or v_code = any(v_missing) then continue; end if;
  if exists (select 1 from public.cms_course_units where course_id = e.course_id and upper(code) = v_code and archived_at is null) then continue; end if;
  v_missing := v_missing || v_code;
  insert into public.enrolment_outside_units(enrolment_id, code, name, axcelerate_outcome, start_date, end_date, raw)
  values (e.id, left(v_code, 40), left(public.axcelerate_text(u, 'NAME', 'UNITNAME', 'TITLE'), 300), left(public.axcelerate_text(u, 'OUTCOMECODE'), 20),
          public.axcelerate_date(public.axcelerate_text(u, 'COMMENCEDDATE', 'STARTDATE')), public.axcelerate_date(public.axcelerate_text(u, 'COMPLETIONDATE', 'FINISHDATE')), u)
  on conflict (enrolment_id, code) do update set name = coalesce(excluded.name, enrolment_outside_units.name),
    axcelerate_outcome = excluded.axcelerate_outcome, start_date = excluded.start_date, end_date = excluded.end_date, raw = excluded.raw, last_seen_at = now();
 end loop;
 v_out := public.axcelerate_import_unit_results_apply(p_connection, p_run, p_actor, p_enrolment,
   coalesce((select jsonb_agg(x) from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) x
              where not (upper(coalesce(public.axcelerate_text(x, 'CODE'), '')) = any(v_missing))), '[]'::jsonb));
 if not (v_out ? 'warnings') or jsonb_typeof(v_out->'warnings') <> 'array' then v_out := v_out || jsonb_build_object('warnings', '[]'::jsonb); end if;
 if cardinality(v_missing) > 0 then
  select c.code into v_course from public.cms_courses c where c.id = e.course_id;
  v_msg := format('%s unit%s from aXcelerate %s not in %s in Skyline (%s): kept under Units outside the course for a decision (credit transfer or ignore). The other units were imported.',
    cardinality(v_missing), case when cardinality(v_missing) = 1 then '' else 's' end, case when cardinality(v_missing) = 1 then 'is' else 'are' end,
    coalesce(v_course, 'the course'), array_to_string(v_missing, ', '));
  v_out := jsonb_set(v_out, '{warnings}', (v_out->'warnings') || to_jsonb(v_msg))
        || jsonb_build_object('units', coalesce(v_out->'units', '[]'::jsonb) || coalesce((select jsonb_agg(jsonb_build_object('code', m, 'action', 'outside', 'message', 'not in the course in Skyline: kept under Units outside the course')) from unnest(v_missing) m), '[]'::jsonb));
 end if;
 -- 3. no placement: an Admin places the student (Place student). The open places the results import made in the course's batches
 -- (without a batch membership) are released so Place student books the units still to do; finished units keep theirs.
 select * into e from public.intake_enrolments where id = p_enrolment;
 -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): only a Tentative or In Progress student not in a batch; no configurable value.
 if e.status in ('tentative', 'active') and not exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.archived_at is null) then
  update public.batch_allocations a set allocation_status = 'released', released_at = now(),
         allocation_reason = 'Released: imported from aXcelerate, waiting for Place student'
    from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
   -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): only units still to do are released; no configurable value.
   where x.id = a.batch_id and a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended') and b.cohort_type in ('regular', 'prerequisite')
     and not public.student_unit_satisfied(e.student_id, e.course_id, x.unit_id);
  get diagnostics v_rel = row_count;
  -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): the import says the student waits for Place student; no configurable value.
  v_out := jsonb_set(v_out, '{warnings}', (v_out->'warnings') || to_jsonb('Not placed in a batch: an Admin places the student with Place student (every unit keeps its status).'::text));
 end if;
 -- the student's units that are not on the course's master calendar (nor its PreReq calendar): Place student cannot book them
 v_side := lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe'));
 select array_agg(distinct x.code order by x.code) into v_off
   from (select upper(coalesce(public.axcelerate_text(j, 'CODE'), '')) code from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) j) x
  where x.code <> ''
    and not exists (select 1 from public.master_side_rows(e.course_id, v_side) m join public.cms_course_units cu on cu.id = m.unit_id where upper(cu.code) = x.code)
    and not exists (select 1 from public.course_prereq_units(e.course_id) pu join public.cms_course_units cu on cu.id = pu.unit_id where upper(cu.code) = x.code);
 if cardinality(v_off) > 0 then
  v_out := jsonb_set(v_out, '{warnings}', (v_out->'warnings') || to_jsonb(format('Not on the %s master calendar of %s (Place student cannot book them): %s.',
    upper(v_side), coalesce((select c.code from public.cms_courses c where c.id = e.course_id), 'the course'), array_to_string(v_off, ', '))));
 end if;
 v_out := v_out || jsonb_build_object('released', v_rel, 'notOnMasterCalendar', coalesce(to_jsonb(v_off), '[]'::jsonb));
 return v_out;
end $function$;

-- 1. The check before import: units outside the course are a warning (their results wait for a decision), not a problem.
do $$
declare v_old text := pg_get_functiondef('public.axcelerate_precheck_student(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure); v_new text;
begin
 v_new := regexp_replace(v_old,
   $p$v_qp := v_qp \|\| public\.axcelerate_precheck_problem\('units',.*?'Open Courses', '/admin/courses'\);$p$,
   $r$v_warn := v_warn || to_jsonb(format('%s: %s unit(s) of the student are not in the Skyline course (%s): they are kept under Units outside the course for a decision (credit transfer or ignore); the other units import.', v_course_code, array_length(v_missing, 1), array_to_string(v_missing, ', ')));$r$);
 if v_new = v_old then raise exception 'axcelerate_precheck_student: the units problem was not found.'; end if;
 execute v_new;
end $$;
