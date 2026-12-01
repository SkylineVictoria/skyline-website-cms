-- OUTSIDE-UNITS (owner, 2026-12-01: "how did you handle a missing unit which is not in our course?" -> "yes build it and show under needs attention").
-- Until now the aXcelerate import dropped a unit result whose code is not a unit of the course ("This unit is not in the course in Skyline.",
-- reported in that run only, saved nowhere), and nothing else saw it.
-- (1) enrolment_outside_units: such a unit is kept against the student's enrolment (code, name, aXcelerate outcome and dates, raw record) with a
--     decision: pending (needs attention), credit_transfer (to a unit of the course), added_to_course, ignored. A later import refreshes the
--     aXcelerate details and keeps the decision.
-- (2) axcelerate_import_unit_results: the one branch for a unit not in the course saves it there (everything else unchanged).
-- (3) outside_unit_decide(id, decision, course unit, note):
--     credit_transfer: the chosen course unit gets AVETMISS outcome 60 (credit transfer) for the student, with the activity start / end dates given
--       (else aXcelerate's dates for the unit, else today) and the aXcelerate unit as the evidence note, through the unit result record (lms_unit_students, its AVETMISS triggers and the unit sync); its open scheduling problems resolved;
--     added_to_course: allowed once a unit with that code is in the course (Setup > Units); the next import brings its result;
--     ignored: needs a note; kept as history, not counted;
--     back to pending: allowed except after a credit transfer (that is changed on Results).
-- (4) Needs attention: pending ones count in the menu's alerts, the enrolments workspace (outsidePending), a cohort's Students needing attention
--     ("Units outside the course"), and are listed per student on the enrolment and in the intake calendar.
-- (5) ENROLMENT-CALENDAR (owner, 2026-12-01: "inside the enrolment show the full calendar: finished units, and for the remaining units when the
--     next date is coming; allow switching that unit to the catch-up batch with its dates; show the intake / cohort and all its batches"):
--     enrolment_full_calendar(enrolment): the student's intake (cohort / intake, CoE / VoE, imported, start) with its batches (dates, units,
--     classes, how many of the student's units sit in each) and every unit of the course in the master calendar's first-cycle order: finished
--     (competent / CT-RPL), placed (batch, dates) or missing, and the master calendar's next run of the unit. Moving a unit to the catch-up batch
--     uses catch_up_assign (the unit's place in another batch is released, its open problems resolved).

create table public.enrolment_outside_units (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete cascade,
  code text not null check (char_length(code) between 1 and 40),
  name text check (name is null or char_length(name) <= 300),
  axcelerate_outcome text check (axcelerate_outcome is null or char_length(axcelerate_outcome) <= 20),
  start_date date,
  end_date date,
  raw jsonb,
  decision text not null default 'pending' check (decision in ('pending', 'credit_transfer', 'added_to_course', 'ignored')),
  course_unit_id text references public.cms_course_units(id),
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  decided_by uuid,
  decided_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint enrolment_outside_units_one unique (enrolment_id, code),
  constraint enrolment_outside_units_ct check (decision <> 'credit_transfer' or course_unit_id is not null)
);
comment on column public.enrolment_outside_units.axcelerate_outcome is 'The outcome code as aXcelerate sent it (raw import data, not reported); the reportable outcome lives on the unit result.';
alter table public.enrolment_outside_units enable row level security;
create policy enrolment_outside_units_read on public.enrolment_outside_units for select to authenticated using (public.batch_admin());
revoke all on public.enrolment_outside_units from anon;
grant select on public.enrolment_outside_units to authenticated;

-- (2) the import keeps them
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
      -- OUTSIDE-UNITS (owner, 2026-12-01): a unit that is not in the course is kept against the student for a decision (credit transfer,
      -- added to the course, or ignored) instead of being dropped; a decision already made stays.
      if v_code <> '' then
        insert into public.enrolment_outside_units(enrolment_id, code, name, axcelerate_outcome, start_date, end_date, raw)
        values (e.id, v_code, left(public.axcelerate_text(u, 'NAME', 'UNITNAME', 'TITLE'), 300), left(v_out, 20), v_start, v_end, u)
        on conflict (enrolment_id, code) do update set name = coalesce(excluded.name, enrolment_outside_units.name),
          axcelerate_outcome = excluded.axcelerate_outcome, start_date = excluded.start_date, end_date = excluded.end_date, raw = excluded.raw, last_seen_at = now();
      end if;
      v_res := v_res || jsonb_build_object('code', v_code, 'action', 'error', 'message', 'This unit is not in the course in Skyline. It is kept under Units outside the course for a decision.');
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


-- (3) decide
create function public.outside_unit_decide(p_id uuid, p_decision text, p_course_unit text default null, p_note text default null,
  p_start date default null, p_end date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.enrolment_outside_units; e public.intake_enrolments; v_unit public.cms_course_units; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_n integer := 0;
  v_s date; v_e date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can decide on units outside the course.' using errcode = '42501'; end if;
 select * into o from public.enrolment_outside_units where id = p_id for update;
 if o.id is null then raise exception 'Unit not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = o.enrolment_id;
 if p_decision not in ('pending', 'credit_transfer', 'added_to_course', 'ignored') then raise exception 'Choose credit transfer, added to the course or ignore.' using errcode = '22023'; end if;
 if o.decision = 'credit_transfer' then raise exception 'This unit was already used for a credit transfer; change that result on Results.' using errcode = '22023'; end if;
 if p_decision = 'credit_transfer' then
  select * into v_unit from public.cms_course_units where id = p_course_unit and course_id = e.course_id and archived_at is null;
  if v_unit.id is null then raise exception 'Choose the unit of the course this credit transfer is for.' using errcode = '22023'; end if;
  if public.student_unit_satisfied(e.student_id, e.course_id, v_unit.id) then raise exception '% is already competent or recognised for this student.', v_unit.code using errcode = '22023'; end if;
  -- AVETMISS: a credit transfer carries activity start and end dates: the ones given, else aXcelerate's dates for the unit, else today.
  v_s := coalesce(p_start, o.start_date, o.end_date, current_date);
  v_e := greatest(coalesce(p_end, o.end_date, v_s), v_s);
  update public.lms_unit_students set outcome_code = '60', outcome_recorded_at = now(), outcome_recorded_by = auth.uid(),
    actual_start_date = coalesce(actual_start_date, v_s), actual_end_date = coalesce(actual_end_date, v_e),
    outcome_evidence_note = left('Credit transfer from ' || o.code || coalesce(' ' || o.name, '') || ' (aXcelerate)' || coalesce('. ' || v_note, ''), 1000)
   where intake_id = e.intake_id and unit_id = v_unit.id and student_id = e.student_id;
  if not found then
   insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, outcome_code, outcome_recorded_at, outcome_recorded_by, actual_start_date, actual_end_date, outcome_evidence_note)
   values (e.intake_id, v_unit.id, e.student_id, e.course_id, '60', now(), auth.uid(), v_s, v_e,
     left('Credit transfer from ' || o.code || coalesce(' ' || o.name, '') || ' (aXcelerate)' || coalesce('. ' || v_note, ''), 1000));
  end if;
  update public.scheduling_exceptions set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Credit transfer from ' || o.code
   where enrolment_id = e.id and unit_id = v_unit.id and status = 'open';
  get diagnostics v_n = row_count;
 elsif p_decision = 'added_to_course' then
  select * into v_unit from public.cms_course_units where course_id = e.course_id and archived_at is null and upper(code) = o.code limit 1;
  if v_unit.id is null then raise exception '% is not in the course yet: add it under Setup > Units first.', o.code using errcode = '22023'; end if;
 elsif p_decision = 'ignored' and v_note is null then
  raise exception 'Say why this unit is ignored.' using errcode = '22023';
 end if;
 update public.enrolment_outside_units set decision = p_decision, course_unit_id = case when p_decision in ('credit_transfer', 'added_to_course') then v_unit.id end,
   decision_note = v_note, decided_by = case when p_decision = 'pending' then null else auth.uid() end, decided_at = case when p_decision = 'pending' then null else now() end
  where id = o.id;
 perform public.lms_audit('outside_unit_decided', 'enrolment', e.id::text, v_note, jsonb_build_object('decision', o.decision),
   jsonb_build_object('unit', o.code, 'decision', p_decision, 'courseUnit', v_unit.id, 'problemsResolved', v_n));
 return jsonb_build_object('decision', p_decision, 'courseUnit', v_unit.code, 'problemsResolved', v_n);
end $$;
revoke all on function public.outside_unit_decide(uuid, text, text, text, date, date) from public, anon;
grant execute on function public.outside_unit_decide(uuid, text, text, text, date, date) to authenticated;

-- (4) needs attention
create or replace function public.enrolments_workspace() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', e.id, 'status', e.status, 'label', public.qualification_label(e.status), 'type', e.enrolment_type,
   'studentId', s.id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'email', s.email, 'usi', nullif(btrim(s.details->>'usi_number'), ''),
   'courseId', e.course_id, 'courseCode', c.code, 'courseName', c.name,
   'homeCohortId', e.home_cohort_id, 'homeCohort', (select coalesce(h.name, h.code) from public.intake_batches h where h.id = e.home_cohort_id),
   'startDate', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'expectedEnd', coalesce(e.expected_end_date, e.course_end_date),
   'agentId', a.assigned_agent_id, 'agentName', (select g.full_name from public.agents g where g.id = a.assigned_agent_id),
   'applicationId', e.application_id, 'applicationReference', a.reference,
   'openTasks', (select count(*) from public.qualification_tasks t where t.enrolment_id = e.id and t.status = 'open'),
   'problems', (select count(*) from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'),
   'unitsDone', (select count(*) from public.student_units su where su.enrolment_id = e.id and su.internal_status in ('completed', 'recognised')),
   'unitsTotal', (select count(*) from public.cms_course_units u where u.course_id = e.course_id and u.archived_at is null),
   'onCatchUp', public.enrolment_on_catch_up(e.id),
   'outsidePending', (select count(*) from public.enrolment_outside_units o where o.enrolment_id = e.id and o.decision = 'pending'),
   'pause', (select jsonb_build_object('kind', p.kind, 'start', p.start_date, 'expectedReturn', p.expected_return) from public.enrolment_pauses p where p.enrolment_id = e.id and p.actual_return is null))
   order by s.full_name, e.id)
  from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id left join public.cms_courses c on c.id = e.course_id
  left join public.enrollment_applications a on a.id = e.application_id
  where e.archived_at is null), '[]'::jsonb);
end $$;

create or replace function public.enrolment_workspace_extra(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_paused boolean;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 v_paused := e.status in ('suspended', 'deferred');
 return jsonb_build_object(
  'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code, 'name', u.name,
     'status', case when v_paused and su.internal_status in ('in_progress', 'scheduled') then 'paused' else coalesce(su.internal_status, 'not_scheduled') end,
     'outcome', su.outcome_code, 'attempts', coalesce(su.attempts_used, 0), 'batchId', bb.id, 'batchStart', bb.start_date, 'batchEnd', bb.end_date, 'batchType', bb.batch_type,
     'cohort', bb.cohort,
     'catchUp', exists (select 1 from public.enrolment_catch_ups cu where cu.enrolment_id = e.id and cu.unit_id = u.id)
       and coalesce(su.internal_status, '') not in ('completed', 'recognised')) order by coalesce(u.sort, 9999), u.code)
   from public.cms_course_units u
   left join public.student_units su on su.enrolment_id = e.id and su.unit_id = u.id
   left join lateral (select b.id, b.start_date, b.end_date, b.batch_type, (select coalesce(h.name, h.code) from public.intake_batches h where h.id = b.batch_id) as cohort
     from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
     where a.enrolment_id = e.id and a.unit_id = u.id and a.allocation_status in ('active', 'suspended', 'completed') order by a.allocated_at desc limit 1) bb on true
   where u.course_id = e.course_id and u.archived_at is null), '[]'::jsonb),
  'cohorts', coalesce((select jsonb_agg(jsonb_build_object('cohortId', m.batch_id, 'name', coalesce(h.name, h.code), 'role', m.role, 'unit', (select code from public.cms_course_units where id = m.unit_id),
     'joined', m.joined_on, 'left', m.left_on, 'current', m.archived_at is null) order by m.archived_at is null desc, m.joined_on desc)
   from public.batch_students m join public.intake_batches h on h.id = m.batch_id where m.enrolment_id = e.id), '[]'::jsonb),
  'homeCohortId', e.home_cohort_id,
  'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'unit', x.detail->>'unit', 'createdAt', x.created_at) order by x.created_at)
   from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'), '[]'::jsonb),
  'pauses', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'start', p.start_date, 'expectedReturn', p.expected_return, 'actualReturn', p.actual_return,
     'endedAs', p.ended_as, 'reason', p.reason) order by p.start_date desc) from public.enrolment_pauses p where p.enrolment_id = e.id), '[]'::jsonb),
  'onCatchUp', public.enrolment_on_catch_up(e.id),
  'outside', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'name', o.name, 'outcome', o.axcelerate_outcome, 'start', o.start_date, 'end', o.end_date,
     'decision', o.decision, 'courseUnitId', o.course_unit_id, 'courseUnit', (select code from public.cms_course_units where id = o.course_unit_id), 'note', o.decision_note,
     'decidedAt', o.decided_at, 'inCourseNow', exists (select 1 from public.cms_course_units c where c.course_id = e.course_id and c.archived_at is null and upper(c.code) = o.code))
     order by o.decision = 'pending' desc, o.code) from public.enrolment_outside_units o where o.enrolment_id = e.id), '[]'::jsonb));
end $$;

create or replace function public.cohort_exceptions(p_cohort uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.intake_batches;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open cohorts.' using errcode = '42501'; end if;
 select * into c from public.intake_batches where id = p_cohort;
 if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object(
  'exempt', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'unit', cu.code, 'unitName', cu.name, 'outcome', su.outcome_code) order by s.full_name, cu.code)
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    join public.student_units su on su.enrolment_id = e.id and su.internal_status = 'recognised' join public.cms_course_units cu on cu.id = su.unit_id
    where e.home_cohort_id = c.id and e.archived_at is null), '[]'::jsonb),
  'ourAddOns', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'unit', cu.code, 'batchId', b.id,
      'cohort', coalesce(oc.name, oc.code, b.name), 'cohortType', oc.cohort_type, 'start', b.start_date, 'end', b.end_date,
      'slot', (select t.name from public.timetable_slots t where t.id = oc.slot_id), 'progress', coalesce(su.internal_status, 'scheduled'), 'placement', a.allocation_status) order by s.full_name, b.start_date)
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    join public.batch_allocations a on a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed')
    join public.intake_batch_units b on b.id = a.batch_id and b.batch_id is distinct from c.id
    left join public.intake_batches oc on oc.id = b.batch_id left join public.cms_course_units cu on cu.id = a.unit_id
    left join public.student_units su on su.enrolment_id = e.id and su.unit_id = a.unit_id
    where e.home_cohort_id = c.id and e.archived_at is null), '[]'::jsonb),
  'guests', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'role', m.role, 'unit', cu.code, 'joined', m.joined_on,
      'homeCohort', (select coalesce(h.name, h.code) from public.intake_batches h where h.id = e.home_cohort_id),
      'reason', (select a.allocation_reason from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
                 where a.enrolment_id = e.id and b.batch_id = c.id and a.unit_id = m.unit_id order by a.allocated_at desc limit 1)) order by s.full_name)
    from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.enrollment_students s on s.id = e.student_id
    left join public.cms_course_units cu on cu.id = m.unit_id
    where m.batch_id = c.id and m.role in ('add_on', 'guest') and m.archived_at is null), '[]'::jsonb),
  'attention', coalesce((select jsonb_agg(t.j order by t.n) from (
    select s.full_name n, jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'status', e.status,
      'tag', case when e.status in ('suspended', 'deferred') then public.qualification_label(e.status)
        when exists (select 1 from public.enrolment_outside_units o where o.enrolment_id = e.id and o.decision = 'pending') then 'Units outside the course'
        when public.enrolment_on_catch_up(e.id) then 'On catch-up' else 'Scheduling problem' end,
      'canReturn', e.status in ('suspended', 'deferred'), 'expectedReturn', (public.enrolment_open_pause(e.id)).expected_return,
      'problems', (select count(*) from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open')) j
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    where e.home_cohort_id = c.id and e.archived_at is null
      and (e.status in ('suspended', 'deferred') or public.enrolment_on_catch_up(e.id)
           or exists (select 1 from public.enrolment_outside_units o where o.enrolment_id = e.id and o.decision = 'pending')
           or exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'))) t), '[]'::jsonb));
end $$;

create or replace function public.lms_menu_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_manager boolean := public.batch_admin(); v_profile uuid := public.asm_trainer_profile(); v_today date := public.course_intake_today();
begin
 if not coalesce(public.cms_is_staff(), false) and v_profile is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'alerts', case when v_manager then
     (select count(*) from public.scheduling_exceptions where status = 'open')
   + (select count(*) from public.qualification_tasks where status = 'open' and due_on < v_today)
   + (select count(distinct o.enrolment_id) from public.enrolment_outside_units o join public.intake_enrolments e on e.id = o.enrolment_id where o.decision = 'pending' and e.archived_at is null)
   + (select count(*) from public.intake_batch_units b where b.batch_id is not null and b.trainer_id is null and b.status in ('planned', 'open') and b.start_date between v_today and v_today + 14)
   else 0 end,
  'pendingEnrolments', case when v_manager then (select count(*) from public.intake_enrolments where status = 'tentative' and archived_at is null) else 0 end,
  'classesToday', (select count(*) from public.class_sessions s where s.session_date = v_today and s.status <> 'cancelled' and (v_manager or s.trainer_id = v_profile)),
  'toMark', (select count(*) from public.asm_attempts a where a.submitted_at is not null and a.finalised_at is null and a.voided_at is null
     and (a.returned_at is null or a.returned_at < a.submitted_at) and (v_manager or public.asm_trainer_on_attempt(a.id))));
end $$;

create or replace function public.cohort_group_calendar(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.cohort_groups; v_cycle integer;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select min(cycle) into v_cycle from (select cycle from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
   union all select cycle from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) c;
 return jsonb_build_object(
  'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code, 'name', u.name, 'order', u.ord,
      'intake', (select jsonb_agg(jsonb_build_object('type', b.cohort_type, 'start', ub.start_date, 'end', ub.end_date) order by ub.start_date)
                 from public.intake_batch_units ub join public.intake_batches b on b.id = ub.batch_id
                 where b.group_id = g.id and b.archived_at is null and ub.unit_id = u.id and ub.status <> 'cancelled'),
      'nextStart', (select min(m.start_date) from (select unit_id, start_date from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
                      union all select unit_id, start_date from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
                    where m.unit_id = u.id and m.start_date >= current_date),
      'nextEnd', (select m.end_date from (select unit_id, start_date, end_date from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
                      union all select unit_id, start_date, end_date from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
                    where m.unit_id = u.id and m.start_date >= current_date order by m.start_date limit 1)) order by u.ord)
    from (select cu.id, cu.code, cu.name, row_number() over (order by mf.first_start nulls last, coalesce(cu.sort, 9999), cu.code) ord
          from public.cms_course_units cu
          left join lateral (select min(m.start_date) first_start from (
              select unit_id, start_date, cycle from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
              union all select unit_id, start_date, cycle from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
            where m.unit_id = cu.id and m.cycle is not distinct from v_cycle) mf on true
          where cu.course_id = g.course_id and cu.archived_at is null) u), '[]'::jsonb),
  'students', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'name', s.full_name,
      'outside', coalesce((select jsonb_agg(jsonb_build_object('code', o.code, 'name', o.name, 'decision', o.decision,
          'courseUnit', (select code from public.cms_course_units where id = o.course_unit_id)) order by o.code) from public.enrolment_outside_units o where o.enrolment_id = e.id), '[]'::jsonb),
      'units', coalesce((select jsonb_object_agg(cu.id, case
          when su.internal_status in ('completed', 'recognised') or public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
            then jsonb_build_object('state', 'finished', 'label', case when su.internal_status = 'recognised' then 'CT / RPL' else 'Competent' end)
          when pl.batch_id is not null then jsonb_build_object('state', 'placed', 'label', case pl.cohort_type when 'catch_up' then 'Catch-up' when 'prerequisite' then 'Prerequisite' when 'regular' then case when pl.group_id = g.id then 'This intake' else 'Other batch' end else 'Placed' end,
            'start', pl.start_date, 'end', pl.end_date, 'nyc', su.internal_status = 'not_yet_competent')
          else jsonb_build_object('state', 'missing', 'label', 'Missing') end)
        from public.cms_course_units cu
        left join public.student_units su on su.enrolment_id = e.id and su.unit_id = cu.id
        left join lateral (select ub.batch_id, ub.start_date, ub.end_date, b.cohort_type, b.group_id from public.batch_allocations a
            join public.intake_batch_units ub on ub.id = a.batch_id join public.intake_batches b on b.id = ub.batch_id
            where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status = 'active' order by ub.start_date limit 1) pl on true
        where cu.course_id = e.course_id and cu.archived_at is null), '{}'::jsonb)) order by s.full_name)
    from public.intake_enrolments e join public.intake_batches h on h.id = e.home_cohort_id and h.group_id = g.id
    join public.enrollment_students s on s.id = e.student_id where e.archived_at is null), '[]'::jsonb));
end $$;

-- (5) the student's full calendar and intake
create function public.enrolment_full_calendar(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; g public.cohort_groups; v_cal text; v_cycle integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 select cg.* into g from public.intake_batches h join public.cohort_groups cg on cg.id = h.group_id where h.id = e.home_cohort_id;
 v_cal := coalesce(g.calendar, public.enrolment_calendar(e.id));
 select min(cycle) into v_cycle from (select cycle from public.course_coe_units where v_cal = 'coe' and course_id = e.course_id
   union all select cycle from public.course_voe_units where v_cal = 'voe' and course_id = e.course_id) c;
 return jsonb_build_object(
  'calendar', v_cal,
  'intake', case when g.id is null then null else jsonb_build_object('id', g.id, 'name', g.name, 'calendar', g.calendar, 'imported', g.imported, 'start', g.start_date,
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'type', b.cohort_type, 'name', coalesce(b.name, b.code), 'status', b.status, 'start', b.start_date, 'end', b.end_date,
        'units', (select count(*) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
        'classes', (select count(*) from public.class_sessions s where s.batch_id = b.id and s.status <> 'cancelled'),
        'mine', (select count(*) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and a.enrolment_id = e.id and a.allocation_status = 'active'))
        order by array_position(array['regular', 'prerequisite', 'catch_up'], b.cohort_type))
      from public.intake_batches b where b.group_id = g.id and b.archived_at is null), '[]'::jsonb)) end,
  'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', x.id, 'code', x.code, 'name', x.name, 'order', x.ord,
      'state', case when x.done then 'finished' when x.batch_id is not null then 'placed' else 'missing' end,
      'label', case when x.done then case when x.internal_status = 'recognised' then 'CT / RPL' else 'Competent' end
                    when x.batch_id is not null then case x.cohort_type when 'catch_up' then 'Catch-up' when 'prerequisite' then 'Prerequisite' else case when x.group_id = g.id then 'Regular' else 'Other batch' end end
                    else 'Missing' end,
      'nyc', x.internal_status = 'not_yet_competent', 'batchType', x.cohort_type, 'batch', x.batch_name, 'start', x.start_date, 'end', x.end_date,
      'nextStart', x.next_start, 'nextEnd', x.next_end) order by x.ord)
    from (select cu.id, cu.code, cu.name, su.internal_status,
            su.internal_status in ('completed', 'recognised') or public.student_unit_satisfied(e.student_id, e.course_id, cu.id) done,
            pl.batch_id, pl.cohort_type, pl.group_id, pl.batch_name, pl.start_date, pl.end_date, nx.next_start, nx.next_end,
            row_number() over (order by mf.first_start nulls last, coalesce(cu.sort, 9999), cu.code) ord
          from public.cms_course_units cu
          left join public.student_units su on su.enrolment_id = e.id and su.unit_id = cu.id
          left join lateral (select ub.batch_id, b.cohort_type, b.group_id, coalesce(b.name, b.code) batch_name, ub.start_date, ub.end_date
              from public.batch_allocations a join public.intake_batch_units ub on ub.id = a.batch_id join public.intake_batches b on b.id = ub.batch_id
              where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status = 'active' order by ub.start_date limit 1) pl on true
          left join lateral (select min(m.start_date) first_start from (
              select unit_id, start_date, cycle from public.course_coe_units where v_cal = 'coe' and course_id = e.course_id
              union all select unit_id, start_date, cycle from public.course_voe_units where v_cal = 'voe' and course_id = e.course_id) m
            where m.unit_id = cu.id and m.cycle is not distinct from v_cycle) mf on true
          left join lateral (select m.start_date next_start, m.end_date next_end from (
              select unit_id, start_date, end_date from public.course_coe_units where v_cal = 'coe' and course_id = e.course_id
              union all select unit_id, start_date, end_date from public.course_voe_units where v_cal = 'voe' and course_id = e.course_id) m
            where m.unit_id = cu.id and m.start_date >= current_date order by m.start_date limit 1) nx on true
          where cu.course_id = e.course_id and cu.archived_at is null) x), '[]'::jsonb));
end $$;
revoke all on function public.enrolment_full_calendar(uuid) from public, anon;
grant execute on function public.enrolment_full_calendar(uuid) to authenticated;
