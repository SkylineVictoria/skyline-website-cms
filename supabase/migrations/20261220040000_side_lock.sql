-- SIDE-LOCK (owner 2026-12-20): a student follows one side's cycle (CoE or VoE) fully, with no mixing.
--   * A CoE (student visa) student follows the CoE cycle. A VoE student follows the CoE or the VoE cycle they chose on the enrolment
--     form (VOE-MAY-TAKE-COE); their PreReq and Regular batches both come from that side, for the whole course.
--   * No movement between sides for now (no "change cycle" action).
--   * Each side's PreReq follows its own cycle: the PreReq run is planned on the student's own side (ends right before that side's next
--     Regular unit; only a holiday may sit between).
--   * Replaces VOE-MIX-SIDES (owner 2026-12-12, 20261212090000_weekly_hours_only.sql section 7), where a VoE student could take CoE or
--     VoE batches with the PreReq and the Regular side chosen separately.
-- The student's side is the side of the start they chose (the intake's study load, kept on the Qualification as master_calendar; see
-- intake_enrolments_master_calendar and enrolment_side). The CoE / VoE paperwork (issue_coe_voe, COE-DOMESTIC-GUARD) stays by visa.
-- Past rows (aXcelerate history included) are never re-checked: only new batch places (insert, a move to another batch) are refused.
-- AVETMISS impact: none (which batch a student sits in does not feed a NAT file; the enrolment's dates and outcomes are unchanged).
begin;

create or replace function pg_temp.side_patch(d text, old text, new text, label text) returns text language plpgsql as $f$
declare n integer;
begin
 n := (length(d) - length(replace(d, old, ''))) / greatest(length(old), 1);
 if n <> 1 then raise exception 'SIDE-LOCK anchor "%": found % times (expected 1)', label, n; end if;
 return replace(d, old, new);
end $f$;

-- 1. Every batch place (PreReq or Regular, a home batch or a unit's batch) is on the student's own side, in both directions.
-- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): a student follows one cycle; a batch of the other side is refused; no configurable value.
create or replace function public.batch_students_master_calendar() returns trigger
 language plpgsql security definer set search_path to 'public' as $function$
declare v_cal text; v_mc text;
begin
 -- archived rows, the aXcelerate import and an update that does not move the student to another batch are never checked (past rows stay)
 if new.archived_at is not null
    or coalesce(current_setting('axcelerate.importing', true), '') = 'on'
    or (tg_op = 'UPDATE' and new.batch_id is not distinct from old.batch_id and new.role is not distinct from old.role) then
  return new;
 end if;
 v_cal := split_part(public.batch_side(new.batch_id), '_', 1);
 v_mc := public.enrolment_side(new.enrolment_id);
 -- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): the batch's side against the student's chosen side; no configurable value.
 if v_cal in ('coe', 'voe') and v_mc in ('coe', 'voe') and v_cal <> v_mc then
  raise exception 'This student follows the % cycle: choose a % batch.', upper(v_mc), upper(v_mc) using errcode = '23514';
 end if;
 return new;
end $function$;
comment on function public.batch_students_master_calendar() is
 'SIDE-LOCK: a batch place (PreReq or Regular) must be on the student''s own side (the start they chose); past rows are not re-checked.';

drop trigger if exists batch_students_master_calendar on public.batch_students;
create trigger batch_students_master_calendar before insert or update of batch_id, role, archived_at on public.batch_students
 for each row execute function public.batch_students_master_calendar();

do $do$
declare d text;
begin
 -- 2. The placement plan: PreReq and Regular always from the student's side (VOE-MIX-SIDES removed).
 d := pg_get_functiondef('public.placement_plan_core(uuid, uuid, date, date, uuid, uuid)'::regprocedure);
 d := pg_temp.side_patch(d, ' -- VOE-MIX-SIDES: the PreReq batch may be on the other side of the course; the run follows its side',
  ' -- SIDE-LOCK: the PreReq batch''s side (it must be the student''s own side, checked below)', 'plan comment');
 d := pg_temp.side_patch(d, $o$ v_scal := public.student_study_calendar(p_student, v_course);
 if coalesce(v_scal, v_cal) = 'coe' and (v_cal = 'voe' or v_pcal = 'voe') then
$o$ || -- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): the old VOE-MIX-SIDES text being replaced by the one-cycle refusal; no configurable value.
$o$  raise exception 'A CoE student studies 20 hours a week: place them in CoE batches only.' using errcode = '23514';
 end if;
 if v_pcal <> v_cal and coalesce(v_scal, '') <> 'voe' then
$o$ || -- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): the old VOE-MIX-SIDES text being replaced by the one-cycle refusal; no configurable value.
$o$  raise exception 'Only a VoE student can take a PreReq batch and a Regular batch from different sides (CoE / VoE).' using errcode = '23514';
 end if;
$o$, $n$ -- SIDE-LOCK (owner 2026-12-20): the student follows one cycle, the side of the start they chose; PreReq and Regular both from it
 v_scal := coalesce(case when e.id is not null then public.enrolment_side(e.id) end, public.student_study_calendar(p_student, v_course));
 v_scal := case when v_scal in ('coe', 'voe') then v_scal else v_cal end;
 if v_cal <> v_scal or v_pcal <> v_scal then
  raise exception 'This student follows the % cycle: choose a % batch.', upper(v_scal), upper(v_scal) using errcode = '23514';
 end if;
$n$, 'plan side check');
 execute d;

 -- 3. The enrolment: the PreReq batch is one of the student's own intake (VOE-MIX-SIDES removed); the side message in plain words.
 -- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): the old VOE-MIX-SIDES text being replaced by the one-cycle refusal; no configurable value.
 d := pg_get_functiondef('public.intake_enrol_student(uuid, uuid, date, date, text, uuid, uuid)'::regprocedure);
 -- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): the old VOE-MIX-SIDES text being replaced by the one-cycle refusal; no configurable value.
 d := pg_temp.side_patch(d, 'join public.intake_batches s on s.group_id in (select y.id from public.cohort_groups y where y.course_id = g.course_id and y.archived_at is null) and s.cohort_type = ''prerequisite''',
  'join public.intake_batches s on s.group_id = g.id and s.cohort_type = ''prerequisite''', 'enrol batch');
 -- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): the old VOE-MIX-SIDES text being replaced by the one-cycle refusal; no configurable value.
 d := pg_temp.side_patch(d, 'where (pb.group_id = g.id or pb.id = p_prereq_batch or pb.parallel_of = p_prereq_batch) and pb.cohort_type = ''prerequisite''',
  'where pb.group_id = g.id and pb.cohort_type = ''prerequisite''', 'enrol order');
 -- rule-policy: technical side-lock 2026-12-20 owner (SIDE-LOCK): the old VOE-MIX-SIDES text being replaced by the one-cycle refusal; no configurable value.
 d := pg_temp.side_patch(d, $o$  raise exception 'This student studies on the % calendar: enrol them from the % side of this intake.',$o$,
  $n$  raise exception 'This student follows the % cycle: choose a % batch.',$n$, 'enrol message');
 execute d;

 -- 4. placement_save: a new PreReq batch's week is checked against the intake's own side again.
 d := pg_get_functiondef('public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb)'::regprocedure);
 d := pg_temp.side_patch(d, 'perform public.batch_week_check_side(g.course_id, coalesce(public.batch_side(p_prereq_batch), lower(g.calendar) || ''_prereq''), p_prereq_week);',
  'perform public.batch_week_check_side(g.course_id, lower(g.calendar) || ''_prereq'', p_prereq_week);', 'save week');
 execute d;

 -- 5. The Qualification from an application without an intake: the side the student chose on the form (application_course_side:
 --    the chosen intake's study load or the "CoE / VoE intake" start), not the CoE / VoE paperwork; the visa only when nothing was chosen.
 d := pg_get_functiondef('public.qualification_create_from_application(uuid)'::regprocedure);
 d := pg_temp.side_patch(d, $o$      v_intake := public.course_bridge_intake(c.course_id,
        case when v_type = 'CoE'$o$, $n$      v_intake := public.course_bridge_intake(c.course_id, coalesce(public.application_course_side(a.id, c.course_id), -- SIDE-LOCK: the chosen side
        case when v_type = 'CoE'$n$, 'qualification side');
 d := pg_temp.side_patch(d, $o$                  and exists (select 1 from public.course_coe_units cu where cu.course_id = c.course_id) then 'coe' else 'voe' end);$o$,
  $n$                  and exists (select 1 from public.course_coe_units cu where cu.course_id = c.course_id) then 'coe' else 'voe' end));$n$, 'qualification side end');
 execute d;
end $do$;

-- the side a student's calendar came from (kept: used by the placement plan when no Qualification exists yet)
comment on function public.student_study_calendar(uuid, text) is
 'SIDE-LOCK: the student''s chosen side for the course (the current Qualification''s intake, else the latest application''s intake).';

commit;
