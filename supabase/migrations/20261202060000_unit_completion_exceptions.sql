-- UNIT-COMPLETION-EXCEPTIONS (owner 2026-12-02: "a unit becomes Finished when the student passes and office use is done, even if the unit has
-- missing dates (no batch, no scheduled start / end) or the enrolment is deferred; track these as exceptions (reason, who, when, the dates entered
-- at office use, date-order rules), audited; badges on the Units tab and a report; AVETMISS follows the normal office-use rules and anything that
-- would fail NAT validation is flagged"; "grab units for all AVETMISS statuses for all units"; owner choices: the report lists every unit with
-- every status; aXcelerate-linked students keep their unit rows from the aXcelerate import only; deferred or suspended, at office use or on the
-- final marking date; the location is pre-filled with the course's campus and can be changed).
-- Today (from the code): a deferred student's passed unit finished like any other, unflagged; a unit with no unit row (never in a batch, e.g. a
-- single-student assignment) had its result parked as "no unit enrolment" after office use (never Finished); a unit row without a delivery
-- location made office use fail ("AVETMISS details missing: delivery location").
--  (1) unit_completion_exceptions: one row per office use finished as an exception: its kinds (finished_while_deferred, finished_while_suspended,
--      finished_with_missing_dates), what was missing (unit_row, start_date, location), the start date and location entered, the end date (the
--      final marking date), who confirmed it and when, the AVETMISS result; Switch-view write log; audit entry (asm_log).
--  (2) unit_completion_needs(office use): what the result needs before it can finish (the unit row, a start date, a location), the suggested
--      location, the first attempt date and final marking date (date-order limits), and the exception kinds that will be recorded.
--  (3) asm_office_use_confirm takes p_data.activity {startDate, locationId}: when needed it creates the unit row (lms_unit_students) or fills its
--      start date / location, checks the date order (start not after the first attempt date, not after the final marking date, not in a term
--      break), records the exception and audits it; the outcome and end date then follow the normal office-use rule (asm_outcome_apply). For an
--      aXcelerate-linked student no unit row is created (the result stays parked until the aXcelerate import brings it); the exception says so.
--  (4) asm_office_use_get carries 'activity' (the needs); asm_office_use_for_enrolment carries each unit's exception (Units tab badges).
--  (5) avetmiss_units_report(filters): every student's every unit with its AVETMISS status (outcome code, or none), dates, location, funding,
--      delivery mode, office use, exception kinds and the problems that would fail NAT validation (no unit row, a parked result, a missing start /
--      end date, location, funding or delivery mode, start after end, a final outcome dated in the future).
-- The return-from-deferral wizard already skips units that are completed or recognised (no change).
begin;

create table if not exists public.unit_completion_exceptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  office_use_id uuid not null unique references public.asm_office_use(id) on delete cascade,
  enrolment_id uuid references public.intake_enrolments(id) on delete set null,
  student_id uuid not null,
  unit_id text not null,
  kinds text[] not null,
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
  missing text[] not null default '{}',
  start_date date,
  end_date date,
  location_id uuid references public.locations(id) on delete set null,
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
  axcelerate_waiting boolean not null default false,
  avetmiss_result text,
  note text,
  confirmed_by uuid,
  confirmed_name text,
  confirmed_at timestamptz not null default now(),
  constraint unit_completion_exceptions_kinds check (cardinality(kinds) > 0
    and kinds <@ array['finished_while_deferred', 'finished_while_suspended', 'finished_with_missing_dates']::text[]),
  constraint unit_completion_exceptions_missing check (missing <@ array['unit_row', 'start_date', 'location']::text[]),
  constraint unit_completion_exceptions_dates check (start_date is null or end_date is null or end_date >= start_date),
  constraint unit_completion_exceptions_note check (note is null or char_length(note) <= 2000)
);
-- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
comment on table public.unit_completion_exceptions is 'Units finished at office use as an exception (while the enrolment was deferred / suspended, or with dates added at office use): who, when and the dates entered.';
create index if not exists unit_completion_exceptions_student_idx on public.unit_completion_exceptions(student_id, unit_id);
alter table public.unit_completion_exceptions enable row level security;
create policy unit_completion_exceptions_staff_read on public.unit_completion_exceptions for select to authenticated
  using (coalesce(public.asm_is_admin(), false) or coalesce(public.batch_admin(), false));
revoke all on public.unit_completion_exceptions from anon;
select public.admin_view_attach('public.unit_completion_exceptions');

-- (2) what a result needs before it can finish
create or replace function public.unit_completion_needs(p_office_use uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.asm_office_use; o public.asm_unit_outcomes; v_course text; e public.intake_enrolments; r public.lms_unit_students;
  v_first date; v_final date; v_pause text; v_axc boolean; v_suggest uuid; v_missing text[] := '{}'; v_kinds text[] := '{}'; v_intake uuid;
begin
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): what a final result needs before it finishes; fixed, no configurable value.
  select * into u from public.asm_office_use where id = p_office_use;
  if u.id is null then return null; end if;
  select * into o from public.asm_unit_outcomes where id = u.outcome_id;
  select course_id into v_course from public.cms_course_units where id = u.unit_id;
  select * into e from public.intake_enrolments x where x.student_id = u.student_id and x.course_id = v_course and x.archived_at is null
   -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
   order by (x.intake_id = u.intake_id) desc nulls last, (x.status in ('active', 'deferred', 'suspended', 'tentative')) desc, x.enrolled_on desc nulls last limit 1;
  select * into r from public.lms_unit_students x where x.student_id = u.student_id and x.unit_id = u.unit_id
     -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
     and (u.intake_id is null or x.intake_id = u.intake_id) order by x.allocated_at desc nulls last limit 1;
  v_intake := coalesce(u.intake_id, e.intake_id);
  select min(public.asm_attempt_day(t.attempt_on, t.submitted_at)) into v_first from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
   where a.assessment_id = u.assessment_id and t.student_id = u.student_id and t.state <> 'void' and t.submitted_at is not null;
  v_final := coalesce((select max(t.marked_on) from public.asm_attempts t where t.id = any(o.evidence_attempt_ids) and t.state <> 'void'),
                      (select max(t.marked_on) from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
                        where a.assessment_id = u.assessment_id and t.student_id = u.student_id and t.state <> 'void'));
  -- deferred or suspended: at office use, or on the final marking date
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
  v_pause := case when e.status = 'deferred' then 'deferred' when e.status = 'suspended' then 'suspended' end;
  if v_pause is null and v_final is not null then
    -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
    select case p.kind when 'deferral' then 'deferred' else 'suspended' end into v_pause from public.enrolment_pauses p
     -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
     where p.enrolment_id = e.id and p.start_date <= v_final and (p.actual_return is null or p.actual_return > v_final) order by p.start_date desc limit 1;
  end if;
  v_axc := not public.unit_enrolment_from_skyline_allowed(u.student_id);
  if r.student_id is null then v_missing := v_missing || array['unit_row', 'start_date', 'location'];
  else
    if r.actual_start_date is null and r.assigned_start_date is null then v_missing := v_missing || 'start_date'::text; end if;
    if r.location_id is null then v_missing := v_missing || 'location'::text; end if;
  end if;
  if v_pause = 'deferred' then v_kinds := v_kinds || 'finished_while_deferred'::text; elsif v_pause = 'suspended' then v_kinds := v_kinds || 'finished_while_suspended'::text; end if;
  if cardinality(v_missing) > 0 then v_kinds := v_kinds || 'finished_with_missing_dates'::text; end if;
  -- the location the dialog suggests: the unit row's / batch's, else the course's campus, else the first active location
  v_suggest := coalesce(r.location_id, case when v_intake is not null then public.avetmiss_batch_location(v_intake, u.student_id, u.unit_id) end,
    -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
    (select l.id from public.locations l join public.cms_courses c on lower(btrim(c.campus)) = lower(btrim(l.name)) where c.id = v_course and l.is_active limit 1),
    (select l.id from public.locations l where l.is_active order by l.sort nulls last, l.name limit 1));
  return jsonb_build_object('enrolmentId', e.id, 'enrolmentStatus', e.status, 'rowExists', r.student_id is not null,
    'missing', to_jsonb(v_missing), 'needsStart', 'start_date' = any(v_missing), 'needsLocation', 'location' = any(v_missing),
    'axcelerateLinked', v_axc, 'paused', v_pause, 'kinds', to_jsonb(v_kinds),
    'firstAttemptDate', v_first, 'finalMarkingDate', v_final, 'suggestedLocationId', v_suggest,
    'assignedStart', r.assigned_start_date, 'actualStart', r.actual_start_date,
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.sort nulls last, l.name) from public.locations l where l.is_active), '[]'::jsonb));
end $$;
revoke all on function public.unit_completion_needs(uuid) from public, anon;
grant execute on function public.unit_completion_needs(uuid) to authenticated;

-- (3) office use fills the unit activity and records the exception (called inside asm_office_use_confirm, after the attempt dates are set)
create or replace function public.unit_completion_prepare(p_office_use uuid, p_activity jsonb, p_note text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n jsonb := public.unit_completion_needs(p_office_use); u public.asm_office_use; v_course text; e public.intake_enrolments;
  v_start date; v_loc uuid; v_intake uuid; v_first date; v_final date; v_kinds text[]; v_missing text[]; v_axc boolean; v_waiting boolean := false;
begin
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the unit activity entered at office use and its date-order rules; fixed, no configurable value.
  select * into u from public.asm_office_use where id = p_office_use;
  v_kinds := array(select jsonb_array_elements_text(n->'kinds'));
  v_missing := array(select jsonb_array_elements_text(n->'missing'));
  v_axc := coalesce((n->>'axcelerateLinked')::boolean, false);
  v_first := (n->>'firstAttemptDate')::date; v_final := (n->>'finalMarkingDate')::date;
  if cardinality(v_missing) > 0 then
    if 'unit_row' = any(v_missing) and v_axc then
      -- owner 2026-12-02: aXcelerate-linked students get their unit rows from the aXcelerate import only; the result stays parked until then
      v_waiting := true;
    else
      v_start := public.asm_json_date(coalesce(p_activity, '{}'::jsonb), 'startDate');
      v_loc := nullif(coalesce(p_activity, '{}'::jsonb)->>'locationId', '')::uuid;
      if 'start_date' = any(v_missing) and v_start is null then
        raise exception 'Enter the unit start date: this unit has no class dates.' using errcode = '23514';
      end if;
      if 'location' = any(v_missing) and v_loc is null then
        raise exception 'Choose the delivery location: this unit has none.' using errcode = '23514';
      end if;
      if v_loc is not null and not exists (select 1 from public.locations l where l.id = v_loc and l.is_active) then
        raise exception 'Choose an active delivery location.' using errcode = '23514';
      end if;
      if v_start is not null then
        if v_first is not null and v_start > v_first then
          raise exception 'The unit start date cannot be after the first attempt date (%).', to_char(v_first, 'DD/MM/YYYY') using errcode = '23514';
        end if;
        if v_final is not null and v_start > v_final then
          raise exception 'The unit start date cannot be after the final marking date (%).', to_char(v_final, 'DD/MM/YYYY') using errcode = '23514';
        end if;
        select course_id into v_course from public.cms_course_units where id = u.unit_id;
        if exists (select 1 from public.academic_breaks h where v_start between h.start_date and h.end_date and (h.course_id is null or h.course_id = v_course)) then
          raise exception '% is in a term break: pick a teaching day for the unit start.', to_char(v_start, 'DD/MM/YYYY') using errcode = '23514';
        end if;
      end if;
      if 'unit_row' = any(v_missing) then
        select course_id into v_course from public.cms_course_units where id = u.unit_id;
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        select * into e from public.intake_enrolments where id = (n->>'enrolmentId')::uuid;
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        if e.id is null then raise exception 'This student has no enrolment in the course, so the unit cannot be recorded.' using errcode = '23514'; end if;
        v_intake := coalesce(u.intake_id, e.intake_id);
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        if v_intake is null then raise exception 'This enrolment has no intake, so the unit cannot be recorded.' using errcode = '23514'; end if;
        insert into public.lms_intake_students(intake_id, student_id) values (v_intake, u.student_id) on conflict do nothing;
        insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, funding_source_code, location_id, location_is_auto, actual_start_date)
        values (v_intake, u.unit_id, u.student_id, v_course, e.funding_source_code, v_loc, false, v_start);
      else
        update public.lms_unit_students x set
            actual_start_date = case when 'start_date' = any(v_missing) then coalesce(x.actual_start_date, v_start) else x.actual_start_date end,
            location_id = case when 'location' = any(v_missing) then v_loc else x.location_id end,
            location_is_auto = case when 'location' = any(v_missing) then false else x.location_is_auto end
         where x.student_id = u.student_id and x.unit_id = u.unit_id and (u.intake_id is null or x.intake_id = u.intake_id);
      end if;
    end if;
  end if;
  if cardinality(v_kinds) > 0 then
    insert into public.unit_completion_exceptions(tenant_id, office_use_id, enrolment_id, student_id, unit_id, kinds, missing, start_date, end_date, location_id,
      axcelerate_waiting, note, confirmed_by, confirmed_name)
    -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
    values (u.tenant_id, u.id, (n->>'enrolmentId')::uuid, u.student_id, u.unit_id, v_kinds, v_missing, v_start, v_final, v_loc,
      v_waiting, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), coalesce(p_name, 'Administrator'))
    on conflict (office_use_id) do update set kinds = excluded.kinds, missing = excluded.missing, start_date = excluded.start_date, end_date = excluded.end_date,
      location_id = excluded.location_id, axcelerate_waiting = excluded.axcelerate_waiting, note = excluded.note,
      confirmed_by = excluded.confirmed_by, confirmed_name = excluded.confirmed_name, confirmed_at = now();
    perform public.asm_log('admin', 'unit_completion_exception', 'office_use', u.id::text,
      jsonb_build_object('studentId', u.student_id, 'unitId', u.unit_id, 'kinds', v_kinds, 'missing', v_missing, 'startDate', v_start, 'endDate', v_final,
        'locationId', v_loc, 'axcelerateWaiting', v_waiting), u.tenant_id);
  end if;
  return jsonb_build_object('kinds', to_jsonb(v_kinds), 'missing', to_jsonb(v_missing), 'axcelerateWaiting', v_waiting);
end $$;
revoke all on function public.unit_completion_prepare(uuid, jsonb, text, text) from public, anon, authenticated;

create function pg_temp.uce_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office use fills the unit activity and records the exception; fixed, no configurable value.
 d := pg_get_functiondef('public.asm_office_use_confirm(jsonb)'::regprocedure);
 d := pg_temp.uce_patch('asm_office_use_confirm', d, '  update public.asm_office_use set status = ''done'', done_at = now(), done_by = auth.uid(),',
   E'  -- UNIT-COMPLETION-EXCEPTIONS: the unit row / start date / location when missing, and the exception (deferred, suspended, dates added)\n'
   || E'  perform public.unit_completion_prepare(u.id, p_data->''activity'', p_data->>''note'', v_name);\n'
   -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
   || '  update public.asm_office_use set status = ''done'', done_at = now(), done_by = auth.uid(),');
 d := pg_temp.uce_patch('asm_office_use_confirm', d, '  v_code := public.asm_outcome_apply(u.outcome_id, true);',
   E'  v_code := public.asm_outcome_apply(u.outcome_id, true);\n  update public.unit_completion_exceptions set avetmiss_result = v_code where office_use_id = u.id;');
 execute d;

 d := pg_get_functiondef('public.asm_office_use_get(uuid)'::regprocedure);
 d := pg_temp.uce_patch('asm_office_use_get', d, 'jsonb_build_object(''attempts'', public.asm_office_use_attempts(u.student_id, u.assessment_id))',
   'jsonb_build_object(''attempts'', public.asm_office_use_attempts(u.student_id, u.assessment_id), ''activity'', public.unit_completion_needs(u.id))');
 execute d;

 -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
 d := pg_get_functiondef('public.asm_office_use_for_enrolment(uuid)'::regprocedure);
 -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
 d := pg_temp.uce_patch('asm_office_use_for_enrolment', d, 'jsonb_object_agg(x.unit_id, public.asm_office_use_row(x))',
   'jsonb_object_agg(x.unit_id, public.asm_office_use_row(x) || jsonb_build_object(''exception'', (select jsonb_build_object(''kinds'', to_jsonb(k.kinds), ''missing'', to_jsonb(k.missing), ''startDate'', k.start_date, ''endDate'', k.end_date, ''location'', (select l.name from public.locations l where l.id = k.location_id), ''axcelerateWaiting'', k.axcelerate_waiting, ''by'', k.confirmed_name, ''at'', k.confirmed_at, ''note'', k.note) from public.unit_completion_exceptions k where k.office_use_id = x.id)))');
 execute d;
end $patch$;

-- (5) every student's every unit with its AVETMISS status and what would fail NAT validation
-- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
create or replace function public.avetmiss_units_report(p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_course text := nullif(p_filters->>'courseId', ''); v_outcome text := nullif(p_filters->>'outcome', ''); v_q text := lower(nullif(btrim(coalesce(p_filters->>'search', '')), ''));
  v_problems boolean := coalesce((p_filters->>'problemsOnly')::boolean, false); v_exc boolean := coalesce((p_filters->>'exceptionsOnly')::boolean, false);
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
  v_limit integer := least(greatest(coalesce((p_filters->>'limit')::integer, 500), 1), 2000); v_today date := public.course_intake_today(); v_out jsonb;
begin
  -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the AVETMISS units report (every unit, every status, NAT problems); fixed, no configurable value.
  if not (coalesce(public.asm_is_admin(), false) or coalesce(public.batch_admin(), false)) then raise exception 'Only an Admin or RTO Manager sees the AVETMISS units report.' using errcode = '42501'; end if;
  with rows as (
    -- the unit rows (NAT00120 training activity)
    select r.student_id, r.unit_id, r.course_id, r.intake_id, true has_row, r.outcome_code, r.assigned_start_date, r.assigned_end_date,
           r.actual_start_date, r.actual_end_date, r.location_id, r.funding_source_code, r.delivery_mode_identifier, r.predominant_delivery_mode
      from public.lms_unit_students r
    union all
    -- units of an enrolment with no unit row yet
    select e.student_id, su.unit_id, e.course_id, e.intake_id, false, null, null, null, null, null, null, null, null, null
      from public.student_units su join public.intake_enrolments e on e.id = su.enrolment_id and e.archived_at is null
     where not exists (select 1 from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = su.unit_id and r.course_id = e.course_id)),
  shaped as (
    select x.*, s.full_name, s.student_number, c.code course_code, cu.code unit_code, cu.name unit_name,
      -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
      (select su.internal_status from public.student_units su join public.intake_enrolments e on e.id = su.enrolment_id where e.student_id = x.student_id and e.course_id = x.course_id and su.unit_id = x.unit_id order by su.updated_at desc limit 1) internal_status,
      -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
      (select ou.status from public.asm_office_use ou where ou.student_id = x.student_id and ou.unit_id = x.unit_id and ou.status <> 'superseded' order by ou.created_at desc limit 1) office_use,
      -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
      (select k.kinds from public.unit_completion_exceptions k where k.student_id = x.student_id and k.unit_id = x.unit_id order by k.confirmed_at desc limit 1) kinds,
      exists (select 1 from public.avetmiss_outcome_reconcile p where p.student_id = x.student_id and p.unit_id = x.unit_id and p.resolved_at is null) parked
      from rows x join public.enrollment_students s on s.id = x.student_id
      left join public.cms_courses c on c.id = x.course_id left join public.cms_course_units cu on cu.id = x.unit_id
     where (v_course is null or x.course_id = v_course)
       and (v_q is null or lower(s.full_name) like '%' || v_q || '%' or lower(coalesce(s.student_number, '')) like '%' || v_q || '%' or lower(coalesce(cu.code, '')) like '%' || v_q || '%')),
  checked as (
    select sh.*, array_remove(array[
        case when not sh.has_row then 'No unit row (NAT00120): the unit is not reported' end,
        case when sh.parked then 'A result is waiting: no unit row to record it on' end,
        case when sh.has_row and sh.outcome_code is not null and sh.outcome_code <> '85' and sh.actual_start_date is null then 'Activity start date missing' end,
        case when sh.has_row and sh.outcome_code is not null and sh.outcome_code not in ('70', '85') and sh.actual_end_date is null then 'Activity end date missing' end,
        case when sh.has_row and sh.location_id is null then 'Delivery location missing' end,
        case when sh.has_row and sh.funding_source_code is null then 'Funding source missing' end,
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        case when sh.has_row and (sh.delivery_mode_identifier is null or sh.predominant_delivery_mode is null) then 'Delivery mode missing' end,
        case when sh.actual_start_date is not null and sh.actual_end_date is not null and sh.actual_end_date < sh.actual_start_date then 'End date before start date' end,
        case when sh.outcome_code in ('20', '30', '40', '51', '52', '60') and sh.actual_end_date > v_today then 'Final outcome dated in the future' end,
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        case when sh.has_row and sh.outcome_code is null and sh.assigned_start_date is null and sh.actual_start_date is null then 'No scheduled dates' end
      ], null) problems
      from shaped sh)
  select jsonb_build_object(
    'total', (select count(*) from checked k where (v_outcome is null or coalesce(k.outcome_code, 'none') = v_outcome) and (not v_problems or cardinality(k.problems) > 0) and (not v_exc or k.kinds is not null)),
    'counts', (select coalesce(jsonb_object_agg(z.code, z.n), '{}'::jsonb) from (select coalesce(outcome_code, 'none') code, count(*) n from checked group by 1) z),
    'withProblems', (select count(*) from checked where cardinality(problems) > 0),
    'exceptions', (select count(*) from checked where kinds is not null),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('studentId', k.student_id, 'name', k.full_name, 'number', k.student_number, 'courseCode', k.course_code,
        'unitId', k.unit_id, 'unitCode', k.unit_code, 'unitName', k.unit_name, 'hasRow', k.has_row, 'outcome', k.outcome_code,
        -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
        'outcomeLabel', (select a.label from public.avetmiss_codes a where a.code_set = 'outcome' and a.code = k.outcome_code), 'status', k.internal_status,
        'assignedStart', k.assigned_start_date, 'assignedEnd', k.assigned_end_date, 'start', k.actual_start_date, 'end', k.actual_end_date,
        'location', (select l.name from public.locations l where l.id = k.location_id), 'funding', k.funding_source_code,
        'officeUse', k.office_use, 'kinds', to_jsonb(k.kinds), 'problems', to_jsonb(k.problems)) order by cardinality(k.problems) desc, k.full_name, k.unit_code)
      from (select * from checked k where (v_outcome is null or coalesce(k.outcome_code, 'none') = v_outcome) and (not v_problems or cardinality(k.problems) > 0)
              -- rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): office-use exceptions and the AVETMISS units report; fixed, no configurable value.
              and (not v_exc or k.kinds is not null) order by cardinality(k.problems) desc, k.full_name, k.unit_code limit v_limit) k), '[]'::jsonb)) into v_out;
  return v_out;
end $$;
revoke all on function public.avetmiss_units_report(jsonb) from public, anon;
grant execute on function public.avetmiss_units_report(jsonb) to authenticated;

commit;
