-- PRIOR-UNITS (owner 2026-12-18): before a student is placed, Skyline asks whether they already finished units of the course
-- (another college, another course, RPL). The Admin ticks them, adds the activity dates and a proof file; they are recorded as
-- Credit transfer (60) or RPL granted (51) and are never placed in a batch. A student who has finished every PreReq unit gets no
-- PreReq batch. Credit transfer, RPL granted and RPL not granted need proof wherever the result is set by staff.
-- 1. prior_unit_results: a recorded prior unit, kept until it is written onto the student's unit row (applied) when they have an intake.
-- 2. student_unit_satisfied counts a recorded prior unit that is not applied yet (placement skips it before the first enrolment).
-- 3. prior_units_options / prior_units_save: the checklist and the save (Admin / RTO Manager, proof and dates required).
-- 4. prior_units_apply + trigger on intake_enrolments: recorded units go onto the unit rows when the student gets an intake.
-- 5. student_start_options(…, p_student): a student not placed yet who finished every PreReq unit is offered unit starts only.
-- 6. enrolment_unit_status: 'proof' / 'proofNote' per unit. 7. avetmiss_unit_results_save: 51 / 52 / 60 need a proof file.
-- 8. student_place_core: a student with some PreReq units finished starts the run at the first unit still to do (accepted, not refused).

create table if not exists public.prior_unit_results (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  course_id text not null,
  unit_id text not null references public.cms_course_units(id) on delete restrict,
  outcome_code text not null,
  actual_start_date date not null,
  actual_end_date date not null,
  evidence_path text not null,
  evidence_note text,
  recorded_by uuid default auth.uid(),
  recorded_at timestamptz not null default now(),
  applied_intake_id uuid,
  applied_at timestamptz,
  apply_error text,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  -- rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): a prior unit is Credit transfer (60) or RPL granted (51) only; no configurable value.
  constraint prior_unit_results_outcome check (outcome_code in ('51', '60')),
  constraint prior_unit_results_dates check (actual_end_date >= actual_start_date),
  constraint prior_unit_results_proof check (btrim(evidence_path) <> '' and position('/outcome-evidence/' || student_id::text || '/' in evidence_path) > 0)
);
comment on table public.prior_unit_results is 'PRIOR-UNITS: units a student finished before placement (Credit transfer / RPL granted with proof); written onto lms_unit_students when the student has an intake.';
create unique index if not exists prior_unit_results_one_live on public.prior_unit_results(student_id, course_id, unit_id) where voided_at is null;
create index if not exists prior_unit_results_pending on public.prior_unit_results(student_id, course_id) where voided_at is null and applied_at is null;
alter table public.prior_unit_results enable row level security;
revoke all on public.prior_unit_results from anon, authenticated;
grant select on public.prior_unit_results to authenticated;
drop policy if exists prior_unit_results_staff_read on public.prior_unit_results;
create policy prior_unit_results_staff_read on public.prior_unit_results for select to authenticated using (coalesce(public.cms_is_staff(), false));
select public.admin_view_attach('public.prior_unit_results'::regclass); -- VIEW-AS-GUARD: writes made in Switch view are logged

CREATE OR REPLACE FUNCTION public.student_unit_satisfied(p_student uuid, p_course text, p_unit text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 -- rule-policy: technical prereq-on-demand 2026-12-09 owner (PREREQ-ON-DEMAND): Competent counts once office use is done (results signed before office use began count as they are).
 -- PRIOR-UNITS (owner 2026-12-18): a prior unit recorded before the student has a unit row (Credit transfer / RPL granted with proof) counts too.
 -- PREREQ-ONCE (owner 2026-12-14): 52 (RPL not granted) is not done; 61 (superseded) only when the superseding unit is Competent.
 select exists (select 1 from (
     select z.id, z.outcome, z.created_at from public.asm_unit_outcomes z
      where z.student_id = p_student and z.unit_id = p_unit and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)
      order by z.signed_at desc limit 1) x
    where x.outcome = 'C'
      and (exists (select 1 from public.asm_office_use u where u.outcome_id = x.id and u.status = 'done')
           or (not exists (select 1 from public.asm_office_use u where u.outcome_id = x.id)
               and x.created_at < coalesce((select s.active_from from public.asm_office_use_settings s where s.id), 'infinity'::timestamptz))))
  or exists (select 1 from public.prior_unit_results p where p.student_id = p_student and p.course_id = p_course and p.unit_id = p_unit
              and p.voided_at is null and p.applied_at is null)
  or exists (select 1 from public.lms_unit_students s where s.student_id = p_student and s.course_id = p_course and s.unit_id = p_unit
              and (s.outcome_code in ('51', '60')
                   or (s.outcome_code = '20' and not exists (select 1 from public.asm_office_use u where u.student_id = p_student and u.unit_id = p_unit and u.status = 'awaiting'))
                   or (s.outcome_code = '61' and exists (
                        select 1 from public.cms_course_units cu join public.cms_course_units nu on nu.tga_supersedes_code = cu.code and nu.id <> cu.id
                          join public.lms_unit_students n on n.student_id = p_student and n.unit_id = nu.id and n.outcome_code = '20'
                         where cu.id = p_unit
                           and not exists (select 1 from public.asm_office_use u where u.student_id = p_student and u.unit_id = nu.id and u.status = 'awaiting')))));
$function$;

-- Write the student's recorded prior units onto their unit rows of the enrolment's intake (one row at a time; a row that cannot be
-- written keeps its message in apply_error and stays counted by student_unit_satisfied).
create or replace function public.prior_units_apply(p_enrolment uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare e public.intake_enrolments; p public.prior_unit_results; v_n integer := 0; v_note text;
begin
 -- rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): recorded prior units go onto the unit rows when the student has an intake; no configurable value.
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.intake_id is null or e.status not in ('tentative', 'active', 'deferred', 'suspended') then return 0; end if;
 for p in select * from public.prior_unit_results x where x.student_id = e.student_id and x.course_id = e.course_id
            and x.voided_at is null and x.applied_at is null order by x.recorded_at loop
  begin
   perform set_config('unit_status.source', 'manual', true);
   v_note := left(coalesce(p.evidence_note, case p.outcome_code when '60' then 'Credit transfer' else 'RPL granted' end || ' recorded before placement'), 1000);
   insert into public.lms_intake_students(intake_id, student_id) values (e.intake_id, e.student_id) on conflict do nothing;
   update public.lms_unit_students set outcome_code = p.outcome_code, outcome_manual = true, outcome_recorded_at = now(), outcome_recorded_by = p.recorded_by,
     actual_start_date = p.actual_start_date, actual_end_date = p.actual_end_date, outcome_evidence_path = p.evidence_path, outcome_evidence_note = v_note
    where intake_id = e.intake_id and unit_id = p.unit_id and student_id = e.student_id;
   if not found then
    insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, outcome_code, outcome_manual, outcome_recorded_at, outcome_recorded_by,
      actual_start_date, actual_end_date, outcome_evidence_path, outcome_evidence_note)
    values (e.intake_id, p.unit_id, e.student_id, e.course_id, p.outcome_code, true, now(), p.recorded_by,
      p.actual_start_date, p.actual_end_date, p.evidence_path, v_note);
   end if;
   update public.scheduling_exceptions set status = 'resolved', resolved_by = p.recorded_by, resolved_at = now(),
     resolution_note = case p.outcome_code when '60' then 'Credit transfer' else 'RPL granted' end || ' recorded before placement'
    where enrolment_id = e.id and unit_id = p.unit_id and status = 'open';
   update public.prior_unit_results set applied_intake_id = e.intake_id, applied_at = now(), apply_error = null where id = p.id;
   v_n := v_n + 1;
  exception when others then
   update public.prior_unit_results set apply_error = left(sqlerrm, 500) where id = p.id;
  end;
 end loop;
 return v_n;
end $function$;
revoke all on function public.prior_units_apply(uuid) from public, anon, authenticated;

create or replace function public.prior_units_on_enrolment()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
 -- rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): an enrolment that gets an intake takes the student's recorded prior units; no configurable value.
 if new.intake_id is not null and new.status in ('tentative', 'active', 'deferred', 'suspended')
    and exists (select 1 from public.prior_unit_results x where x.student_id = new.student_id and x.course_id = new.course_id and x.voided_at is null and x.applied_at is null) then
  perform public.prior_units_apply(new.id);
 end if;
 return null;
end $function$;
drop trigger if exists zz_prior_units_apply on public.intake_enrolments;
create trigger zz_prior_units_apply after insert or update of intake_id, status on public.intake_enrolments
 for each row execute function public.prior_units_on_enrolment();

-- The checklist: every unit of the course (PreReq first), what is already finished, and suggested ticks from other courses / aXcelerate.
create or replace function public.prior_units_options(p_student uuid, p_course text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare v_course text := public.course_resolve_id(p_course); v_units jsonb;
begin
 -- rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): the prior units checklist; no configurable value.
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can record prior units.' using errcode = '42501'; end if;
 if p_student is null or v_course is null then raise exception 'Choose the student and the course.' using errcode = '22023'; end if;
 select coalesce(jsonb_agg(u.j order by u.pre desc, u.sort, u.code), '[]'::jsonb) into v_units from (
  select cu.code, coalesce(cu.sort, 9999) as sort, (pu.unit_id is not null) as pre, jsonb_build_object(
    'unitId', cu.id, 'code', cu.code, 'name', cu.name, 'prereq', pu.unit_id is not null,
    'done', public.student_unit_satisfied(p_student, v_course, cu.id),
    'doneText', case when public.student_unit_satisfied(p_student, v_course, cu.id) then
        case coalesce(r.outcome_code, pr.outcome_code) when '60' then 'Done: Credit transfer' when '51' then 'Done: RPL' when '61' then 'Done: Superseded' else 'Done: Competent' end end,
    'status', coalesce(a.label, case when pr.id is not null then case pr.outcome_code when '60' then 'Credit transfer (recorded)' else 'RPL granted (recorded)' end end,
                       case when r.unit_id is not null then 'Not finished' else 'Not started' end),
    'proof', coalesce(r.outcome_evidence_path, pr.evidence_path),
    'suggest', (select s.j from (
        select 1 as k, jsonb_build_object('from', case o.outcome_code when '20' then 'Competent in ' when '51' then 'RPL granted in ' else 'Credit transfer in ' end
                   || coalesce(nullif(btrim(coalesce(c2.code, '') || ' ' || coalesce(c2.name, '')), ''), o.course_id),
                 'outcome', case o.outcome_code when '51' then '51' else '60' end, 'start', o.actual_start_date, 'end', o.actual_end_date,
                 'proof', o.outcome_evidence_path) as j, o.actual_end_date as d
          from public.lms_unit_students o join public.cms_course_units u2 on u2.id = o.unit_id
          left join public.cms_courses c2 on c2.id = o.course_id
         where o.student_id = p_student and o.course_id <> v_course and upper(u2.code) = upper(cu.code) and o.outcome_code in ('20', '51', '60')
        union all
        select 2, jsonb_build_object('from', 'aXcelerate: ' || coalesce(x.axcelerate_outcome, 'finished') || coalesce(' (' || x.name || ')', ''),
                 'outcome', '60', 'start', x.start_date, 'end', x.end_date, 'proof', null), x.end_date
          from public.enrolment_outside_units x join public.intake_enrolments ee on ee.id = x.enrolment_id
         where ee.student_id = p_student and upper(x.code) = upper(cu.code) and coalesce(x.decision, 'pending') = 'pending'
        order by 1, 3 desc nulls last limit 1) s
       where not public.student_unit_satisfied(p_student, v_course, cu.id))) as j
  from public.cms_course_units cu
  left join public.course_prereq_units(v_course) pu on pu.unit_id = cu.id
  left join lateral (select l.* from public.lms_unit_students l where l.student_id = p_student and l.course_id = v_course and l.unit_id = cu.id
                      order by (l.outcome_code is not null) desc, l.allocated_at desc limit 1) r on true
  left join public.avetmiss_codes a on a.code_set = 'outcome' and a.code = r.outcome_code
  left join public.prior_unit_results pr on pr.student_id = p_student and pr.course_id = v_course and pr.unit_id = cu.id and pr.voided_at is null and pr.applied_at is null
  where cu.course_id = v_course and cu.archived_at is null and coalesce(cu.is_active, true)) u;
 return jsonb_build_object('units', v_units,
   'total', jsonb_array_length(v_units),
   'done', (select count(*) from jsonb_array_elements(v_units) x where (x->>'done')::boolean),
   'prereqTotal', (select count(*) from jsonb_array_elements(v_units) x where (x->>'prereq')::boolean),
   'prereqDone', (select count(*) from jsonb_array_elements(v_units) x where (x->>'prereq')::boolean and (x->>'done')::boolean));
end $function$;
revoke all on function public.prior_units_options(uuid, text) from public, anon;
grant execute on function public.prior_units_options(uuid, text) to authenticated;

-- Save the ticked units. Rows: {unitId, outcome ('60' | '51'), start, end, evidencePath, note}.
create or replace function public.prior_units_save(p_student uuid, p_course text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_course text := public.course_resolve_id(p_course); r jsonb; u public.cms_course_units; v_s date; v_e date; v_o text; v_path text;
  v_saved integer := 0; v_applied integer := 0; e record; v_today date := public.course_intake_today(); v_opt jsonb;
begin
 -- rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): prior units are Credit transfer or RPL granted with dates and a proof file; no configurable value.
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can record prior units.' using errcode = '42501'; end if;
 if p_student is null or v_course is null then raise exception 'Choose the student and the course.' using errcode = '22023'; end if;
 if not exists (select 1 from public.enrollment_students s where s.id = p_student) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Tick at least one unit the student has already finished.' using errcode = '22023'; end if;
 for r in select * from jsonb_array_elements(p_rows) loop
  select * into u from public.cms_course_units where id = r->>'unitId' and course_id = v_course and archived_at is null;
  if u.id is null then raise exception 'This unit is not part of the course.' using errcode = '22023'; end if;
  v_o := coalesce(nullif(r->>'outcome', ''), '60');
  if v_o not in ('51', '60') then raise exception 'Choose Credit transfer or RPL granted for %.', u.code using errcode = '23514'; end if;
  v_s := nullif(r->>'start', '')::date; v_e := nullif(r->>'end', '')::date;
  if v_s is null or v_e is null then raise exception 'Add the activity start and end dates for %.', u.code using errcode = '23514'; end if;
  if v_e < v_s then raise exception 'The end date of % is before its start date.', u.code using errcode = '23514'; end if;
  if v_e > v_today then raise exception 'The end date of % is in the future: a finished unit ends on or before today.', u.code using errcode = '23514'; end if;
  v_path := nullif(btrim(coalesce(r->>'evidencePath', '')), '');
  if v_path is null then raise exception 'Add the proof file for % (a transcript, statement of attainment or RPL assessment).', u.code using errcode = '23514'; end if;
  if position('/outcome-evidence/' || p_student::text || '/' in v_path) = 0 then raise exception 'The proof file for % must be uploaded for this student.', u.code using errcode = '23514'; end if;
  if public.student_unit_satisfied(p_student, v_course, u.id) then raise exception '% is already finished for this student: it is not recorded again.', u.code using errcode = '23514'; end if;
  insert into public.prior_unit_results(student_id, course_id, unit_id, outcome_code, actual_start_date, actual_end_date, evidence_path, evidence_note)
  values (p_student, v_course, u.id, v_o, v_s, v_e, v_path, nullif(left(btrim(coalesce(r->>'note', '')), 1000), ''));
  v_saved := v_saved + 1;
 end loop;
 for e in select x.id from public.intake_enrolments x where x.student_id = p_student and x.course_id = v_course
            and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.intake_id is not null loop
  v_applied := v_applied + public.prior_units_apply(e.id);
 end loop;
 perform public.lms_audit('prior_units_recorded', 'student', p_student::text, null, null,
   jsonb_build_object('course', v_course, 'units', (select jsonb_agg(jsonb_build_object('unit', x->>'unitId', 'outcome', coalesce(nullif(x->>'outcome', ''), '60'),
     'start', x->>'start', 'end', x->>'end', 'proof', x->>'evidencePath')) from jsonb_array_elements(p_rows) x), 'applied', v_applied));
 v_opt := public.prior_units_options(p_student, v_course);
 return jsonb_build_object('saved', v_saved, 'applied', v_applied, 'total', v_opt->'total', 'done', v_opt->'done',
   'prereqTotal', v_opt->'prereqTotal', 'prereqDone', v_opt->'prereqDone',
   'errors', (select coalesce(jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'message', x.apply_error)), '[]'::jsonb) from public.prior_unit_results x
               where x.student_id = p_student and x.course_id = v_course and x.voided_at is null and x.applied_at is null and x.apply_error is not null));
end $function$;
revoke all on function public.prior_units_save(uuid, text, jsonb) from public, anon;
grant execute on function public.prior_units_save(uuid, text, jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.student_place_core(p_enrolment uuid, p_start date, p_regular_batch uuid DEFAULT NULL::uuid, p_room uuid DEFAULT NULL::uuid, p_trainer uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_options jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o jsonb := coalesce(p_options, '{}'::jsonb); e public.intake_enrolments; g public.cohort_groups; r public.intake_batches; v_student uuid; v_course text; v_side text;
  v_today date := (now() at time zone public.institution_tz())::date; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_needs boolean; v_opt jsonb; v_target date; v_pair uuid; v_run jsonb; v_res jsonb := '{}'::jsonb; v_before jsonb; v_after jsonb; v_placed boolean := false;
  v_rel integer := 0; v_made jsonb := '[]'::jsonb; v_main uuid; v_ids uuid[]; v_week jsonb; v_pweek jsonb; v_sync text := coalesce(current_setting('lms.master_sync', true), '');
  v_rroom uuid := coalesce(nullif(o->>'regularRoom', '')::uuid, p_room); v_rtrainer uuid := coalesce(nullif(o->>'regularTrainer', '')::uuid, p_trainer);
  v_bid uuid;
  v_proom uuid := coalesce(nullif(o->>'prereqRoom', '')::uuid, p_room); v_ptrainer uuid := coalesce(nullif(o->>'prereqTrainer', '')::uuid, p_trainer);
begin
 -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): one placement step for every screen; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 if p_start is null then raise exception 'Choose the start date.' using errcode = '22023'; end if;
 if p_enrolment is not null then
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  v_student := e.student_id;
 else
  v_student := nullif(o->>'studentId', '')::uuid;
 end if;
 if v_student is null then raise exception 'Choose the student.' using errcode = '22023'; end if;
 if p_regular_batch is not null then
  select * into r from public.intake_batches where id = p_regular_batch and archived_at is null and cohort_type = 'regular';
  if r.id is null then raise exception 'Choose a Regular batch.' using errcode = '22023'; end if;
 end if;
 select * into g from public.cohort_groups x where x.archived_at is null and x.id = coalesce(
   r.group_id, (select y.group_id from public.intake_batches y where y.id = r.parallel_of), nullif(o->>'groupId', '')::uuid,
   (select coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of)) from public.intake_batches b where b.id = e.home_cohort_id));
 if g.id is null then raise exception 'Choose the intake (course and CoE / VoE side) the student is placed in.' using errcode = '22023'; end if;
 v_course := g.course_id; v_side := lower(coalesce(g.calendar, 'coe'));
 if e.id is null then
  select * into e from public.intake_enrolments x where x.student_id = v_student and x.course_id = v_course and x.archived_at is null
    and x.status in ('tentative', 'active', 'deferred', 'suspended') order by x.status_changed_at desc nulls last limit 1 for update;
 end if;
 if e.id is not null then
  if e.course_id is distinct from v_course then raise exception 'That batch is of another course: use Change course on the Qualification.' using errcode = '23514'; end if;
  if e.status not in ('tentative', 'active', 'deferred') or e.archived_at is not null then
   raise exception 'Only an In Progress, Tentative or Deferred Qualification is placed (this one is %).', public.qualification_label(e.status) using errcode = '23514';
  end if;
  if lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) is distinct from v_side then
   raise exception 'This student studies on the % calendar: choose a % batch.', upper(lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe'))),
    upper(lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe'))) using errcode = '23514';
  end if;
  v_placed := exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.archived_at is null);
 end if;
 perform set_config('rto.carry_over_planning', 'on', true);

 -- a student already placed: the old places still to do are released here (a unit in progress is unfinished and starts again in full)
 if v_placed then
  if v_reason is null then raise exception 'Give a reason for the change.' using errcode = '22023'; end if;
  perform set_config('lms.timeline_system', 'on', true);
  v_before := public.student_timeline(e.id);
  perform set_config('lms.timeline_system', '', true);
  -- nothing changes: the same batch and the same first class
  if e.home_cohort_id is not distinct from coalesce(r.id, e.home_cohort_id) and (v_before->>'first')::date = p_start and coalesce(o->>'again', '') <> 'true' then
   return jsonb_build_object('enrolmentId', e.id, 'unchanged', true, 'timeline', v_before, 'before', v_before);
  end if;
  update public.batch_allocations a set allocation_status = 'released', released_at = now(),
         allocation_reason = 'Released: placed again (' || v_reason || ')'
    from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
   where x.id = a.batch_id and a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended') and b.cohort_type in ('regular', 'prerequisite')
     and x.end_date >= v_today and not public.student_unit_satisfied(v_student, v_course, x.unit_id);
  get diagnostics v_rel = row_count;
 end if;

 -- the start: one of the dates offered for what the student still needs
 v_needs := exists (select 1 from public.course_prereq_units(v_course) pu where not public.student_unit_satisfied(v_student, v_course, pu.unit_id));
 if r.id is null then
  select * into r from public.intake_batches x where x.archived_at is null and x.cohort_type = 'regular' and x.id = e.home_cohort_id;
 end if;
 select x.id into v_main from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null order by x.start_date nulls last, x.created_at limit 1;
 if r.id is null and v_main is not null and coalesce(o->>'newBatch', '') <> 'true' then
  v_bid := public.batch_with_seat(v_main);
  select * into r from public.intake_batches x where x.id = v_bid;
 end if;
 select x into v_opt from jsonb_array_elements(public.student_start_options_core(v_course, v_side, coalesce(r.id, v_main), v_needs)) x where (x->>'date')::date = p_start limit 1;
 if v_opt is null then
  raise exception '% is not a start offered: % starts on %.', to_char(p_start, 'FMDD Mon YYYY'),
   case when v_needs then 'the PreReq (it ends the day before a unit start)' else 'a unit' end,
   coalesce((select string_agg(to_char((x->>'date')::date, 'FMDD Mon YYYY'), ', ') from (select y x from jsonb_array_elements(public.student_start_options_core(v_course, v_side, coalesce(r.id, v_main), v_needs)) y limit 5) z), 'no date yet (add the next cycle on the master calendar)')
   using errcode = '22023';
 end if;
 v_target := (v_opt->>'classesFrom')::date;

 -- the weeks of a batch made with this student (checked: exactly the side's hours)
 v_week := case when jsonb_typeof(o->'regularWeek') = 'array' and jsonb_array_length(o->'regularWeek') > 0 then o->'regularWeek' end;
 v_pweek := case when jsonb_typeof(o->'prereqWeek') = 'array' and jsonb_array_length(o->'prereqWeek') > 0 then o->'prereqWeek' end;
 if v_week is not null then perform public.batch_week_check_side(v_course, v_side, v_week); perform set_config('lms.new_batch_week_regular', v_week::text, true); end if;
 if v_pweek is not null then perform public.batch_week_check_side(v_course, v_side || '_prereq', v_pweek); perform set_config('lms.new_batch_week_prerequisite', v_pweek::text, true); end if;

 -- the Regular batch (made with this student when the side has none with a seat) and its own PreReq batch
 if r.id is null then
  v_bid := public.group_batch_ensure(g.id, 'regular', v_rtrainer, v_rroom, v_target);
  select * into r from public.intake_batches x where x.id = v_bid;
  if r.id is null then raise exception 'The Regular batch could not be made: pick its trainer and room.' using errcode = '22023'; end if;
  v_made := v_made || to_jsonb('regular'::text);
  perform set_config('lms.master_sync', 'on', true);
  perform public.batch_day_staff_apply(r.id, v_week);
  update public.class_sessions set room_id = coalesce(room_id, v_rroom), trainer_id = coalesce(trainer_id, v_rtrainer), resources_manual = true
   where batch_id = r.id and status <> 'cancelled' and (room_id is null or trainer_id is null) and v_rroom is not null and v_rtrainer is not null;
  perform set_config('lms.master_sync', v_sync, true);
 elsif not coalesce(r.is_active, true) then
  perform public.batch_set_active(r.id, true); -- a batch is active once a student comes in
 end if;
 if public.batch_allowed(r.id) is not null and public.batch_filled(r.id) >= public.batch_allowed(r.id)
    and not exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.batch_id = r.id and s.archived_at is null) then
  raise exception '% is full (% of % seats taken): choose another Regular batch or give it more seats.', coalesce(r.name, r.code), public.batch_filled(r.id), public.batch_allowed(r.id) using errcode = '23514';
 end if;
 if v_needs then
  -- PREREQ-MASTER-RUNS: the course and side's PreReq batch and its run right before the unit start (a parallel run when it is full)
  -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a student joins the run before their unit start; no configurable value.
  -- PREREQ-INDEPENDENT (owner 2026-12-17): any PreReq batch of the course and side may be picked; else the usual one
  v_pair := (select x.id from public.intake_batches x, public.prereq_batch_side(x.id) s
              where x.id = nullif(o->>'prereqBatch', '')::uuid and x.cohort_type = 'prerequisite' and x.archived_at is null
                and s.course_id = v_course and s.side = v_side);
  if nullif(o->>'prereqBatch', '') is not null and v_pair is null then
   raise exception 'The chosen PreReq batch is not a PreReq batch of this course and calendar.' using errcode = '22023';
  end if;
  if v_pair is null then v_pair := public.prereq_side_ensure(r.id, true);
  elsif not coalesce((select x.is_active from public.intake_batches x where x.id = v_pair), true) then
   perform set_config('lms.prereq_release', 'on', true); perform public.batch_set_active(v_pair, true); perform set_config('lms.prereq_release', '', true);
  end if;
  if v_pair is not null and public.prereq_run_get(v_pair, v_target) is null then
   perform public.prereq_master_sync(v_course, v_side); -- a PreReq batch made in this step: its runs now
  end if;
  if v_pair is null then
   raise exception '% has no PreReq batch: the course has no % PreReq calendar to lay its runs (Master calendars).', coalesce(r.name, r.code), upper(v_side) using errcode = '23514';
  end if;
  v_run := public.prereq_run_for_student(v_pair, v_target);
  if v_run is null or (v_run->>'start')::date is distinct from p_start then
   raise exception '% has no PreReq run from % leading into %: nothing was saved.', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_pair),
    to_char(p_start, 'FMDD Mon YYYY'), to_char(v_target, 'FMDD Mon YYYY') using errcode = '23514';
  end if;
  perform set_config('lms.join_prereq_run', v_run::text, true);
  perform set_config('lms.join_prereq_batch', v_pair::text, true);
  perform set_config('lms.join_prereq_from', v_run->>'start', true);
 end if;
 perform set_config('lms.join_regular_from', v_target::text, true);
 perform set_config('lms.prereq_hold', 'off', true);
 perform set_config('lms.enrolment_override', coalesce(o->>'overrideReason', ''), true);
 if e.id is null or not v_placed then
  -- the first placement: the Qualification is made (or its unplaced one used) and placed in one pass
  v_res := public.intake_enrol_student(p_group => g.id, p_student => v_student, p_regular_from => v_target, p_prereq_from => (v_run->>'start')::date,
    p_study_reason => nullif(o->>'studyReason', ''), p_regular_batch => r.id, p_prereq_batch => v_pair);
  select * into e from public.intake_enrolments where id = (v_res->>'enrolmentId')::uuid;
 else
  v_res := public.cohort_add_member(r.id, e.id, 'home', null, coalesce(v_reason, 'Placed'));
 end if;
 perform set_config('lms.join_prereq_run', '', true); perform set_config('lms.join_prereq_batch', '', true); perform set_config('lms.join_prereq_from', '', true);
 perform set_config('lms.join_regular_from', '', true); perform set_config('lms.prereq_hold', '', true); perform set_config('lms.enrolment_override', '', true);
 perform set_config('lms.new_batch_week_regular', '', true); perform set_config('lms.new_batch_week_prerequisite', '', true);
 -- a picked room / trainer: for the PreReq run's classes and the Regular batch from its first class
 if v_run is not null and (v_proom is not null or v_ptrainer is not null) then
  select array_agg((j->>'id')::uuid) into v_ids from jsonb_array_elements(v_run->'units') j;
  perform public.placement_book(v_pair, (v_run->>'start')::date, (v_run->>'end')::date, v_ids, v_proom, v_ptrainer, null, null, e.id, v_reason);
 end if;
 if (v_rroom is not null or v_rtrainer is not null) and (v_made ? 'regular' or coalesce(o->>'bookRegular', '') = 'true') then
  perform public.placement_book(r.id, v_target, null, null, v_rroom, v_rtrainer, null, null, e.id, v_reason);
 end if;
 -- all or nothing: every chain rule is checked now, not at the end of the request
 set constraints zy_prereq_side_sync immediate;
 set constraints zz_prereq_chain immediate;
 set constraints zy_prereq_side_sync, zz_prereq_chain deferred;
 v_after := public.student_timeline_sync(e.id);
 -- PRIOR-UNITS (owner 2026-12-18): a student who already finished some PreReq units starts the run at its first unit still to do (later than the run start, within the run).
 if (v_after->>'first')::date is distinct from p_start
    and not (v_needs and (v_after->>'first')::date > p_start and (v_after->>'first')::date <= coalesce((v_opt->>'prereqEnd')::date, p_start)
             and exists (select 1 from public.course_prereq_units(v_course) pu where public.student_unit_satisfied(v_student, v_course, pu.unit_id))) then
  raise exception 'The placement would start on %, not on %: nothing was saved.', coalesce(to_char((v_after->>'first')::date, 'FMDD Mon YYYY'), 'no date'), to_char(p_start, 'FMDD Mon YYYY') using errcode = '23514';
 end if;
 perform public.lms_audit('student_placed', 'enrolment', e.id::text, v_reason, v_before,
   jsonb_build_object('start', p_start, 'classesFrom', v_target, 'regularBatch', r.id, 'prereqBatch', v_pair, 'released', v_rel, 'moved', v_placed, 'batchesMade', v_made,
     'first', v_after->>'first', 'last', v_after->>'last'));
 return coalesce(v_res, '{}'::jsonb) || jsonb_build_object('enrolmentId', e.id, 'start', p_start, 'classesFrom', v_target, 'regularBatchId', r.id, 'prereqBatchId', v_pair,
   'moved', v_placed, 'released', v_rel, 'batchesMade', v_made, 'run', v_run, 'before', v_before, 'timeline', v_after);
end $function$;

drop function if exists public.student_start_options(text, text, uuid, uuid);
CREATE OR REPLACE FUNCTION public.student_start_options(p_course text, p_side text DEFAULT NULL::text, p_enrolment uuid DEFAULT NULL::uuid, p_regular_batch uuid DEFAULT NULL::uuid, p_student uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_course text := public.course_resolve_id(p_course); v_out jsonb := '[]'::jsonb; s text; v_reg uuid; v_pre boolean; e public.intake_enrolments;
  v_staff boolean := coalesce(public.cms_is_staff(), false);
begin
 if p_enrolment is not null then
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  if not (v_staff or e.student_id = public.portal_student_id()) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  v_course := e.course_id;
  p_side := coalesce(nullif(lower(coalesce(p_side, '')), ''), lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')));
 end if;
 -- PRIOR-UNITS (owner 2026-12-18): a student not placed yet is passed so finished PreReq units are known before the first placement.
 if p_student is not null and e.id is null and not (v_staff or p_student = public.portal_student_id()) then raise exception 'Not allowed.' using errcode = '42501'; end if;
 if v_course is null then return '[]'::jsonb; end if;
 v_pre := exists (select 1 from public.course_prereq_units(v_course) pu
                   where coalesce(e.student_id, p_student) is null or not public.student_unit_satisfied(coalesce(e.student_id, p_student), v_course, pu.unit_id));
 foreach s in array case when lower(coalesce(p_side, '')) in ('coe', 'voe') then array[lower(p_side)] else array['coe', 'voe'] end loop
  -- rule-policy: technical student-place 2026-12-15 owner (STUDENT-PLACE): applicants are offered open, set-up sides only; staff also see a side closed to new students; no configurable value.
  continue when not v_staff and not (public.course_side_setup_complete(v_course, s) and public.course_enrolment_open(v_course, s));
  v_reg := coalesce(
    (select x.id from public.intake_batches x where v_staff and x.id = p_regular_batch and x.archived_at is null and x.cohort_type = 'regular'),
    (select x.id from public.intake_batches x where x.id = e.home_cohort_id and x.archived_at is null and x.cohort_type = 'regular'),
    (select b.id from public.cohort_groups g join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
      where g.course_id = v_course and g.archived_at is null and lower(g.calendar) = s order by b.start_date limit 1));
  v_out := v_out || public.student_start_options_core(v_course, s, v_reg, v_pre);
 end loop;
 return v_out;
end $function$;
grant execute on function public.student_start_options(text, text, uuid, uuid, uuid) to anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enrolment_unit_status(p_enrolment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.intake_enrolments; v_del jsonb;
begin
  if not (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false) or public.portal_reads_enrolment(p_enrolment)) then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  -- DEFERRAL-VIEW-SPEED: every unit's delivered days and hours in one pass
  -- rule-policy: technical deferral-view-speed one read of every unit s delivered days and hours, no configurable value.
  select coalesce(jsonb_object_agg(x.unit_id, jsonb_build_object('d', x.days, 'h', x.hours)), '{}'::jsonb) into v_del from public.enrolment_delivery_by_unit(e.student_id) x;
  -- rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS): each unit's assessment, delivery and AVETMISS status, shown only; no configurable value.
  return coalesce((select jsonb_object_agg(cu.id, jsonb_build_object(
      'assessment', (select case
          when o.outcome = 'C' and ou.status = 'done' then 'Competent · office use done'
          when o.outcome = 'C' then 'Competent · office use waiting'
          when o.outcome = 'NYC' then 'Not yet competent'
          when t.state = 'final' then 'Marked'
          when t.state = 'returned' then 'Returned to student'
          when t.state = 'marking' then 'Being marked'
          when t.state = 'submitted' then 'Submitted'
          when t.state = 'draft' then 'Started (draft)'
          when exists (select 1 from public.asm_assignments a join public.asm_assessments s on s.id = a.assessment_id
                        where s.unit_id = cu.id and (a.only_student_id = e.student_id
                          or a.unit_batch_id in (select b.batch_id from public.batch_allocations b where b.enrolment_id = e.id)
                          or (a.unit_batch_id is null and a.only_student_id is null and a.intake_id = e.intake_id))) then 'Not submitted'
          when exists (select 1 from public.asm_assessments s where s.unit_id = cu.id and s.archived_at is null) then 'Not assigned'
          else 'No assessment' end
        from (select 1) one
        left join lateral (select x.outcome, x.id from public.asm_unit_outcomes x where x.student_id = e.student_id and x.unit_id = cu.id order by x.signed_at desc nulls last limit 1) o on true
        left join lateral (select y.status from public.asm_office_use y where y.outcome_id = o.id) ou on true
        left join lateral (select z.state from public.asm_attempts z join public.asm_assignments a on a.id = z.assignment_id join public.asm_assessments s on s.id = a.assessment_id
                            where s.unit_id = cu.id and z.student_id = e.student_id and z.state <> 'void' order by z.created_at desc limit 1) t on true),
      'deliveredDays', coalesce((v_del->cu.id->>'d')::bigint, 0),
      'deliveredHours', coalesce((v_del->cu.id->>'h')::numeric, 0),
      'neededHours', public.unit_required_hours(cu.id),
      'avetmiss', (select r.outcome_code from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),
      'avetmissLabel', (select a.label from public.lms_unit_students r join public.avetmiss_codes a on a.code_set = 'outcome' and a.code = r.outcome_code
                         where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),
      'unitRow', exists (select 1 from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id),
      'manual', coalesce((select r.outcome_manual from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1), false),
      'intakeId', (select r.intake_id from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),
      -- PRIOR-UNITS (owner 2026-12-18): the result's proof file and note (a recorded prior unit that is not on a unit row yet shows its own).
      'proof', coalesce((select r.outcome_evidence_path from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),
                        (select p.evidence_path from public.prior_unit_results p where p.student_id = e.student_id and p.course_id = e.course_id and p.unit_id = cu.id and p.voided_at is null and p.applied_at is null)),
      'proofNote', coalesce((select r.outcome_evidence_note from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),
                        (select p.evidence_note from public.prior_unit_results p where p.student_id = e.student_id and p.course_id = e.course_id and p.unit_id = cu.id and p.voided_at is null and p.applied_at is null))))
    from public.cms_course_units cu where cu.course_id = e.course_id and cu.archived_at is null), '{}'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.avetmiss_unit_results_save(p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb; v_n integer := 0; v_changed boolean; v_row public.lms_unit_students;
begin
 if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then
  raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Nothing to save.' using errcode = '22023'; end if;
 if jsonb_array_length(p_rows) > 500 then raise exception 'Save at most 500 rows at a time.' using errcode = '22023'; end if;
 perform set_config('unit_status.source', 'manual', true);
 for r in select * from jsonb_array_elements(p_rows) loop
  v_changed := r ? 'outcome';
  -- rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): Credit transfer, RPL granted and RPL not granted need a proof file when the result is set; no configurable value.
  if r ? 'outcome' and nullif(r->>'outcome', '') in ('51', '52', '60') then
   select l.* into v_row from public.lms_unit_students l
    where l.intake_id = (r->>'intakeId')::uuid and l.unit_id = r->>'unitId' and l.student_id = (r->>'studentId')::uuid;
   if v_row.unit_id is not null and v_row.outcome_code is distinct from (r->>'outcome')
      and nullif(case when r ? 'evidencePath' then r->>'evidencePath' else v_row.outcome_evidence_path end, '') is null then
    raise exception 'Add the proof file for % (a transcript, statement of attainment or RPL assessment): % needs proof.',
      coalesce((select cu.code from public.cms_course_units cu where cu.id = v_row.unit_id), v_row.unit_id),
      case r->>'outcome' when '60' then 'Credit transfer' when '51' then 'RPL granted' else 'RPL not granted' end using errcode = '23514';
   end if;
  end if;
  update public.lms_unit_students l set
   outcome_code = case when r ? 'outcome' then nullif(r->>'outcome', '') else l.outcome_code end,
   outcome_manual = case when r ? 'outcome' then true else l.outcome_manual end,
   actual_start_date = case when r ? 'actualStart' then nullif(r->>'actualStart', '')::date else l.actual_start_date end,
   actual_end_date = case when r ? 'actualEnd' then nullif(r->>'actualEnd', '')::date else l.actual_end_date end,
   predominant_delivery_mode = case when r ? 'deliveryMode' then nullif(r->>'deliveryMode', '') else l.predominant_delivery_mode end,
   delivery_mode_identifier = case when r ? 'deliveryIdentifier' then nullif(upper(r->>'deliveryIdentifier'), '') else l.delivery_mode_identifier end,
   location_id = case when r ? 'locationId' then nullif(r->>'locationId', '')::uuid else l.location_id end,
   outcome_evidence_note = case when r ? 'evidenceNote' then nullif(btrim(r->>'evidenceNote'), '') else l.outcome_evidence_note end,
   outcome_evidence_path = case when r ? 'evidencePath' then nullif(r->>'evidencePath', '') else l.outcome_evidence_path end,
   outcome_recorded_at = case when v_changed then now() else l.outcome_recorded_at end,
   outcome_recorded_by = case when v_changed then auth.uid() else l.outcome_recorded_by end
  where l.intake_id = (r->>'intakeId')::uuid and l.unit_id = r->>'unitId' and l.student_id = (r->>'studentId')::uuid;
  if found then v_n := v_n + 1; end if;
 end loop;
 return v_n;
end $function$;

-- Students who already have an intake and a recorded prior unit (none before this release) are written now.
do $$ declare e record; begin
 for e in select distinct x.id from public.intake_enrolments x join public.prior_unit_results p on p.student_id = x.student_id and p.course_id = x.course_id
           where p.voided_at is null and p.applied_at is null and x.intake_id is not null and x.status in ('tentative', 'active', 'deferred', 'suspended') loop
  perform public.prior_units_apply(e.id);
 end loop;
end $$;
