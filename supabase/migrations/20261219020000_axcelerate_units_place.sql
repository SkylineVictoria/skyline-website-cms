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
--  3. Placement: an In Progress / Tentative imported Qualification is placed like Place student (student_place: the PreReq run when PreReq
--     units are still to do, then the Regular batch) on the first start offered, instead of waiting. The student no longer joins the
--     aXcelerate class's own batch. If it cannot be placed, the results stay and the reason is shown, with an open scheduling item.
-- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): outside units kept for a decision, aXcelerate 70 in progress, imported students placed on the first start; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.batch_admin()'::regprocedure)) <> '715899314ae974c791067da77d134650' then raise exception 'batch_admin changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.student_unit_sync(uuid,text)'::regprocedure)) <> 'b883feb51c4cba44c11e26092c9cf846' then raise exception 'student_unit_sync changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.axcelerate_import_unit_results(uuid,uuid,uuid,uuid,jsonb)'::regprocedure)) <> '67de028f9d92d3e7320bdc64c5b501ea' then raise exception 'axcelerate_import_unit_results changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.axcelerate_precheck_student(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure)) <> 'be1c8bfeaf975d18b8c7b551883ea541' then raise exception 'axcelerate_precheck_student changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.course_completion_units(uuid)'::regprocedure)) <> 'e877099620d70463f5beb0b46f9a4f22' then raise exception 'course_completion_units changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.student_place(uuid,date,uuid,uuid,uuid,text,jsonb)'::regprocedure)) <> '71e5bbacbb50838c8766cc23eeed8439' then raise exception 'student_place changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.axcelerate_import_unit_results_full(uuid,uuid,uuid,uuid,jsonb)'::regprocedure)) <> 'c27e56e0bdee9a35def7420247b275c9' then raise exception 'axcelerate_import_unit_results_full changed since this migration was written: re-read it first.'; end if;
end $$;

-- 3. The student no longer joins the aXcelerate class's own batch (ONE-BATCH-PER-CLASS home); axcelerate_place_student places them.
do $$
declare v_old text := pg_get_functiondef('public.axcelerate_import_unit_results_full(uuid,uuid,uuid,uuid,jsonb)'::regprocedure); v_new text;
begin
 v_new := regexp_replace(v_old,
   $p$  -- The Qualification's batch is the home batch \(the automatic one is moved\)\.\n  begin\n.*?sqlerrm\);\n  end;\n$p$,
   $r$  -- AXCELERATE-UNITS-PLACE (owner 2026-12-19): the student is not put in the aXcelerate class's own batch; Place student places them.
$r$);
 if v_new = v_old or v_new ~ 'insert into public\.batch_students' then raise exception 'axcelerate_import_unit_results_full: the class batch block was not found.'; end if;
 execute v_new;
end $$;

-- 3. The import places as the batch admin, only while it places (axcelerate_place_student sets and clears the flag).
CREATE OR REPLACE FUNCTION public.batch_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the PreReq release places the student as the batch admin; no configurable value.
  or coalesce(current_setting('lms.prereq_release', true), '') = 'on'
  -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): the intake made with the first student; no configurable value.
  or coalesce(current_setting('lms.side_group_ensure', true), '') = 'on'
  -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): the aXcelerate import places its student as the batch admin; no configurable value.
  or coalesce(current_setting('axcelerate.import_place', true), '') = 'on';
$function$;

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

-- 3. Place an imported Qualification like Place student, on the first start offered (PreReq run first when PreReq units are still to do).
CREATE OR REPLACE FUNCTION public.axcelerate_place_student(p_enrolment uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.intake_enrolments; g public.cohort_groups; v_side text; v_course_code text; v_main uuid; v_needs boolean; v_start date;
  v_importing text := coalesce(current_setting('axcelerate.importing', true), ''); r jsonb; v_msg text;
begin
 -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): an imported In Progress / Tentative Qualification is placed on the first start offered; no configurable value.
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.archived_at is not null or e.status not in ('tentative', 'active') then return jsonb_build_object('placed', false, 'skipped', 'not in progress'); end if;
 if e.home_cohort_id is not null then return jsonb_build_object('placed', false, 'skipped', 'already placed'); end if;
 -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): a Tentative student waits for induction; staff place them then; no configurable value.
 if e.status = 'tentative' then
  return jsonb_build_object('placed', false, 'skipped', 'waits for induction',
    'message', 'Not placed in a batch yet: the student is Tentative until induction. After induction, place them with Place student.');
 end if;
 select c.code into v_course_code from public.cms_courses c where c.id = e.course_id;
 v_side := lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe'));
 select * into g from public.cohort_groups x where x.course_id = e.course_id and lower(coalesce(x.calendar, 'coe')) = v_side and x.archived_at is null
  order by x.created_at limit 1;
 if g.id is null then
  v_msg := format('Not placed in a batch: %s has no %s intake yet. Set it up on Intake / Batches, then place the student.', coalesce(v_course_code, 'the course'), upper(v_side));
 else
  select x.id into v_main from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null
   order by x.start_date nulls last, x.created_at limit 1;
  -- Same test as the batch-chain check (prereq_chain_problem): a PreReq unit not done and not withdrawn is still to do.
  v_needs := exists (select 1 from public.course_prereq_units(e.course_id) pu where public.student_prereq_state(e.student_id, e.course_id, pu.unit_id)->>'state' <> 'done'
    and not exists (select 1 from public.lms_unit_students w where w.student_id = e.student_id and w.course_id = e.course_id and w.unit_id = pu.unit_id
                      and w.outcome_code in ('40', '41', '42')));
  select min((x->>'date')::date) into v_start from jsonb_array_elements(public.student_start_options_core(e.course_id, v_side, v_main, v_needs)) x;
  if v_start is null then
   v_msg := format('Not placed in a batch: %s has no start offered on the %s calendar yet (add the next cycle on the master calendar), then place the student.', coalesce(v_course_code, 'the course'), upper(v_side));
  else
   begin
    -- the placement runs as Place student (the import's own exemptions are off while it places);
    -- the import's own pending checks run first, under the import's rules (they would otherwise run with the import flag off)
    set constraints all immediate;
    set constraints all deferred;
    perform set_config('axcelerate.importing', '', true);
    perform set_config('axcelerate.import_place', 'on', true);
    -- the unit results import leaves open places in the course's batches without a batch membership: they are released
    -- (as Place student does when it places again; units already done keep theirs) and Place student books them again
    -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): open places of units still to do are released before the import places the student; no configurable value.
    update public.batch_allocations a set allocation_status = 'released', released_at = now(),
           allocation_reason = 'Released: placed by the aXcelerate import'
      from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
     -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): only units still to do are released; no configurable value.
     where x.id = a.batch_id and a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended') and b.cohort_type in ('regular', 'prerequisite')
       and not public.student_unit_satisfied(e.student_id, e.course_id, x.unit_id);
    r := public.student_place(e.id, v_start, null, null, null, 'Imported from aXcelerate', jsonb_build_object('groupId', g.id));
    perform set_config('axcelerate.import_place', '', true);
    perform set_config('axcelerate.importing', v_importing, true);
    -- the remaining checks run now, under the import's rules as at commit (an imported Tentative student may be in a batch, as before);
    -- a failure undoes the placement only
    set constraints all immediate;
    set constraints all deferred;
    return jsonb_build_object('placed', true, 'start', v_start, 'regularBatch', (select coalesce(b.name, b.code) from public.intake_batches b where b.id = (r->>'regularBatchId')::uuid),
      'prereqBatch', (select coalesce(b.name, b.code) from public.intake_batches b where b.id = nullif(r->>'prereqBatchId', '')::uuid),
      'first', r->'timeline'->>'first', 'last', r->'timeline'->>'last',
      'message', format('Placed from %s in %s.', to_char(v_start, 'FMDD Mon YYYY'),
        concat_ws(' and ', (select coalesce(b.name, b.code) from public.intake_batches b where b.id = nullif(r->>'prereqBatchId', '')::uuid),
                           (select coalesce(b.name, b.code) from public.intake_batches b where b.id = (r->>'regularBatchId')::uuid))));
   exception when others then
    v_msg := 'Not placed in a batch: ' || sqlerrm || ' Place the student on Intake / Batches.';
   end;
  end if;
 end if;
 perform set_config('axcelerate.import_place', '', true);
 perform set_config('axcelerate.importing', v_importing, true);
 -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): one open Needs attention item per imported student not placed; no configurable value.
 if not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = e.id and x.kind = 'other' and x.status = 'open' and x.detail->>'reason' like 'Imported:%') then
  insert into public.scheduling_exceptions(enrolment_id, kind, detail) values (e.id, 'other', jsonb_build_object('reason', left('Imported: ' || v_msg, 500)));
 end if;
 return jsonb_build_object('placed', false, 'message', v_msg);
end $function$;
revoke all on function public.axcelerate_place_student(uuid, uuid) from public, anon, authenticated;

-- 1 + 3. Unit results: units outside the course are kept for a decision (no stop); then the student is placed.
CREATE OR REPLACE FUNCTION public.axcelerate_import_unit_results(p_connection uuid, p_run uuid, p_actor uuid, p_enrolment uuid, p_units jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): outside units kept for a decision; no configurable value.
declare e public.intake_enrolments; v_course text; u jsonb; v_code text; v_missing text[] := '{}'; v_msg text; v_out jsonb; v_place jsonb;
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
 -- 3. the student is placed (a finished Qualification never is)
 select * into e from public.intake_enrolments where id = p_enrolment;
 -- rule-policy: technical axcelerate-units-place 2026-12-19 owner (AXCELERATE-UNITS-PLACE): only a Tentative or In Progress student not yet placed is placed; no configurable value.
 if e.status in ('tentative', 'active') and e.home_cohort_id is null then
  v_place := public.axcelerate_place_student(e.id, p_actor);
  v_out := v_out || jsonb_build_object('placement', v_place);
  if v_place->>'message' is not null then v_out := jsonb_set(v_out, '{warnings}', (v_out->'warnings') || to_jsonb(v_place->>'message')); end if;
 end if;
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
