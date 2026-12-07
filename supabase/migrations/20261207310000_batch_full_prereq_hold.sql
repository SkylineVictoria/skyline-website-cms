-- BATCH-FULL-PREREQ-HOLD (owner, 2026-12-07: "when a batch is full with seats we must put warnings that it's full for a Regular batch, and this
-- batch needs to inherit the master calendar and ask the admin to pick a new weekly timetable, same UI as now; before allocating any student
-- to this batch or a Regular batch make sure the student finishes the PreReq first; when there are more than 1 Regular batches give the
-- student or agent the option to select the batch based on free slots"; decisions: "Hold Regular until Competent", the seat is taken "when
-- staff enrol").
-- 1. PreReq first (owner, same day: "before any student starts a Regular batch he must finish the PreReq batch; if there is no PreReq the
--    student can go on in the available Regular batches"): while any of the course's PreReq units (course_prereq_units) is not satisfied
--    (student_unit_satisfied: C after office use, or 20 / 51 / 52 / 60 / 61), cohort_add_member (Enrol in batch, Return wizard) places
--    the PreReq units only; the Regular batch picked is kept as a waiting row (batch_students.waiting_prereq) that holds no seat
--    (batch_filled and the seat guard leave it out; a full batch can be picked), no Regular unit, class or roll (enrolment_in_session).
--    intake_enrol_student no longer refuses a full Regular batch for such a student. cohort_detail sends waitingPrereq.
-- 2. prereq_hold_release_for(student): once every PreReq unit is satisfied the student joins a Regular batch with a free seat: the one
--    picked when it still has a seat, else the first of its batches (first one, then second batches) with a free seat (batch_with_seat);
--    every one full = the student keeps waiting (logged "prereq_hold_no_seat": add a batch or seats). The placement is cohort_add_member's
--    Regular and next-cycle placement from today, as the batch admin (lms.prereq_release). A failure keeps the row waiting and is logged.
--    Called by triggers when a result counts (asm_unit_outcomes insert, asm_office_use done, lms_unit_students outcome) and by
--    prereq_hold_release() (Admin / RTO Manager, "Check PreReq now"). A trigger never blocks the result being saved.
--    Students already placed before this change are not re-checked.
-- 3. course_batch_choices(course, load, join date): the Regular batches (first one and its second batches) of the course's CoE / VoE side
--    that run a unit starting on the chosen date, active and with a weekly timetable, with their seats left and weekly days / times, for
--    the application form (anon / authenticated, as course_join_options). The pick is saved on the application as preferred_batch_id
--    and preselected by staff at Enrol in batch; the seat is taken only then (intake_enrol_student checks it is not full).
-- No AVETMISS data changes: batch placement and choice only (no NAT field is written).
begin;

alter table public.batch_students add column if not exists waiting_prereq boolean not null default false;
comment on column public.batch_students.waiting_prereq is 'BATCH-FULL-PREREQ-HOLD: the student picked this Regular batch but holds no seat and no Regular unit until every PreReq unit of the course is satisfied; then they join it, or another Regular batch with a free seat.';

-- the release runs the batch admin's placement for the student (set only by prereq_hold_release_for, cleared before it returns)
create or replace function public.batch_admin() returns boolean
language sql stable security definer set search_path = public as $$
 select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the PreReq release places the student as the batch admin; no configurable value.
  or coalesce(current_setting('lms.prereq_release', true), '') = 'on';
$$;

do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.cohort_add_member(uuid, uuid, text, text, text)'::regprocedure);
 a := '  if v_old = p_cohort then raise exception';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member same anchor: %', n; end if;
 d := replace(d, a, '  if v_old = p_cohort and coalesce(current_setting(''lms.prereq_release'', true), '''') <> ''on'' then raise exception');
 a := '  if v_old is not null then';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member old anchor: %', n; end if;
 d := replace(d, a, '  if v_old is not null and v_old <> p_cohort then');
 a := '  update public.intake_enrolments set home_cohort_id = p_cohort where id = p_enrolment;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member home anchor: %', n; end if;
 -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): a student with PreReq units still to finish waits for the Regular batch without a seat; no configurable value.
 d := replace(d, a, $r$  if c.cohort_type = 'regular' and c.group_id is not null and coalesce(current_setting('lms.prereq_hold', true), '') <> 'off'
     and exists (select 1 from public.course_prereq_units(e.course_id) pu where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)) then
   perform set_config('lms.prereq_waiting', 'on', true); -- the seat guard lets the waiting row in (it holds no seat)
  end if;
$r$ || a);
 a := '  -- then the Regular units that start after the prerequisites (or from today)';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member regular anchor: %', n; end if;
 -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): Regular units wait until every PreReq unit is satisfied; no configurable value.
 d := replace(d, a, $r$  -- BATCH-FULL-PREREQ-HOLD: the Regular batch waits (no seat, no Regular unit) until every PreReq unit is satisfied
  if coalesce(current_setting('lms.prereq_waiting', true), '') = 'on' then
   perform set_config('lms.prereq_waiting', '', true);
   update public.batch_students set waiting_prereq = true
    where enrolment_id = p_enrolment and batch_id = p_cohort and unit_id is null and archived_at is null;
   perform public.lms_audit('cohort_member_added', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'role', p_role,
     'prerequisite', v_np, 'regular', 0, 'waitingPrereq', true));
   return jsonb_build_object('places', v_np, 'movedFrom', v_old, 'prerequisite', v_np, 'regular', 0, 'nextCycle', 0, 'waiting', 0, 'waitingPrereq', true);
  end if;
$r$ || a);
 execute d;
end $p$;

-- a waiting Regular row is not in the batch's classes
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.enrolment_in_session(uuid, uuid, text)'::regprocedure);
 a := 'where bs.enrolment_id = p_enrolment and bs.batch_id = p_batch and bs.archived_at is null)';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'enrolment_in_session anchor: %', n; end if;
 d := replace(d, a, 'where bs.enrolment_id = p_enrolment and bs.batch_id = p_batch and bs.archived_at is null and not bs.waiting_prereq)');
 execute d;
 d := pg_get_functiondef('public.cohort_detail'::regproc);
 a := '''status'', e.status, ''onBreak'',';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_detail anchor: %', n; end if;
 d := replace(d, a, '''status'', e.status, ''waitingPrereq'', coalesce(m.waiting_prereq, false), ''onBreak'',');
 execute d;
end $p$;

-- a waiting row holds no seat
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.batch_filled(uuid)'::regprocedure);
 a := 'where m.batch_id = p_batch and m.archived_at is null';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_filled anchor: %', n; end if;
 d := replace(d, a, a || ' and not m.waiting_prereq');
 execute d;
 d := pg_get_functiondef('public.batch_students_guard()'::regprocedure);
 a := 'and v_cap is not null then';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_students_guard cap anchor: %', n; end if;
 d := replace(d, a, 'and v_cap is not null and not (new.unit_id is null and (new.waiting_prereq or coalesce(current_setting(''lms.prereq_waiting'', true), '''') = ''on'')) then');
 a := 'where bs.batch_id = new.batch_id and bs.archived_at is null and bs.enrolment_id <> new.enrolment_id;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_students_guard count anchor: %', n; end if;
 d := replace(d, a, 'where bs.batch_id = new.batch_id and bs.archived_at is null and not bs.waiting_prereq and bs.enrolment_id <> new.enrolment_id;');
 execute d;
 -- intake_enrol_student: a student with PreReq units to finish may pick a full Regular batch (they wait; the seat is found when the PreReq is done)
 d := pg_get_functiondef('public.intake_enrol_student(uuid, uuid, date, date, text, uuid, uuid)'::regprocedure);
 a := '   if public.batch_allowed(v_seat) is not null and public.batch_filled(v_seat) >= public.batch_allowed(v_seat) then';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_enrol_student full anchor: %', n; end if;
 -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): a student with PreReq units to finish takes no Regular seat yet; no configurable value.
 d := replace(d, a, '   if public.batch_allowed(v_seat) is not null and public.batch_filled(v_seat) >= public.batch_allowed(v_seat)
      and not exists (select 1 from public.course_prereq_units(g.course_id) pu where not public.student_unit_satisfied(p_student, g.course_id, pu.unit_id)) then');
 a := '   v_seat := public.batch_with_seat(r.id);';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_enrol_student seat anchor: %', n; end if;
 d := replace(d, a, '   v_seat := coalesce(public.batch_with_seat(r.id), case when exists (select 1 from public.course_prereq_units(g.course_id) pu
     where not public.student_unit_satisfied(p_student, g.course_id, pu.unit_id)) and coalesce(r.is_active, true) then r.id end);');
 execute d;
end $p$;

/** The student's waiting Regular rows join their batch once every PreReq unit is satisfied (BATCH-FULL-PREREQ-HOLD). */
create or replace function public.prereq_hold_release_for(p_student uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w record; v_done integer := 0; v_wait integer := 0; v_err text; v_to uuid;
begin
 for w in select m.id, m.batch_id, m.enrolment_id, e.student_id, e.course_id from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id
   where m.waiting_prereq and m.archived_at is null and m.left_on is null and (p_student is null or e.student_id = p_student)
     and e.status in ('tentative', 'active', 'deferred', 'suspended') loop
  if exists (select 1 from public.course_prereq_units(w.course_id) pu where not public.student_unit_satisfied(w.student_id, w.course_id, pu.unit_id)) then
   v_wait := v_wait + 1; continue;
  end if;
  -- the batch picked when it has a free seat, else the first of its batches with one
  v_to := case when coalesce((select x.is_active from public.intake_batches x where x.id = w.batch_id), true)
                and (public.batch_allowed(w.batch_id) is null or public.batch_filled(w.batch_id) < public.batch_allowed(w.batch_id)) then w.batch_id
               else public.batch_with_seat(coalesce((select x.parallel_of from public.intake_batches x where x.id = w.batch_id), w.batch_id)) end;
  if v_to is null then
   perform public.lms_audit('prereq_hold_no_seat', 'cohort', w.batch_id::text, 'PreReq done but every Regular batch is full: add a batch or seats', null, jsonb_build_object('enrolment', w.enrolment_id));
   v_wait := v_wait + 1; continue;
  end if;
  begin
   perform set_config('lms.prereq_release', 'on', true); perform set_config('lms.prereq_hold', 'off', true);
   perform set_config('lms.join_regular_from', '', true); perform set_config('lms.join_prereq_from', '', true); perform set_config('lms.join_prereq_batch', '', true);
   perform public.cohort_add_member(v_to, w.enrolment_id, 'home', null, 'PreReq complete: joins the Regular batch');
   update public.batch_students set waiting_prereq = false where enrolment_id = w.enrolment_id and batch_id = v_to and unit_id is null and archived_at is null;
   perform set_config('lms.prereq_release', '', true); perform set_config('lms.prereq_hold', '', true);
   perform public.lms_audit('prereq_hold_released', 'cohort', v_to::text, null, null, jsonb_build_object('enrolment', w.enrolment_id, 'picked', w.batch_id));
   v_done := v_done + 1;
  exception when others then
   v_err := sqlerrm;
   perform set_config('lms.prereq_release', '', true); perform set_config('lms.prereq_hold', '', true);
   perform public.lms_audit('prereq_hold_release_failed', 'cohort', w.batch_id::text, v_err, null, jsonb_build_object('enrolment', w.enrolment_id));
   v_wait := v_wait + 1;
  end;
 end loop;
 return jsonb_build_object('released', v_done, 'waiting', v_wait);
end $$;
revoke all on function public.prereq_hold_release_for(uuid) from public, anon, authenticated;

/** "Check PreReq now" (Admin / RTO Manager): every waiting student whose PreReq is satisfied joins their Regular batch. */
create or replace function public.prereq_hold_release() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 return public.prereq_hold_release_for(null);
end $$;
revoke all on function public.prereq_hold_release() from public, anon;
grant execute on function public.prereq_hold_release() to authenticated;

-- a result that counts releases the student's waiting Regular rows; it never blocks the result being saved
create or replace function public.prereq_hold_on_result() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_student uuid;
begin
 v_student := case tg_table_name
   when 'asm_office_use' then (select o.student_id from public.asm_unit_outcomes o where o.id = (to_jsonb(new) ->> 'outcome_id')::uuid)
   else (to_jsonb(new) ->> 'student_id')::uuid end;
 if v_student is null or not exists (select 1 from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id
     where e.student_id = v_student and m.waiting_prereq and m.archived_at is null) then return null; end if;
 begin
  perform public.prereq_hold_release_for(v_student);
 exception when others then null; -- the result is saved; "Check PreReq now" or the next result tries again
 end;
 return null;
end $$;
revoke all on function public.prereq_hold_on_result() from public, anon, authenticated;
drop trigger if exists prereq_hold_on_outcome on public.asm_unit_outcomes;
create trigger prereq_hold_on_outcome after insert on public.asm_unit_outcomes for each row execute function public.prereq_hold_on_result();
drop trigger if exists prereq_hold_on_office_use on public.asm_office_use;
create trigger prereq_hold_on_office_use after insert or update of status on public.asm_office_use for each row when (new.status = 'done') execute function public.prereq_hold_on_result();
drop trigger if exists prereq_hold_on_unit_result on public.lms_unit_students;
create trigger prereq_hold_on_unit_result after insert or update of outcome_code on public.lms_unit_students for each row execute function public.prereq_hold_on_result();

/** The application form's batch choice: the Regular batches running a unit that starts on the chosen date (BATCH-FULL-PREREQ-HOLD 3). */
create or replace function public.course_batch_choices(p_course text, p_load text, p_join date) returns jsonb
language sql stable security definer set search_path = public as $$
 with src as (
  select b.* from public.intake_batches b join public.cohort_groups g on g.id = b.group_id
  where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null and lower(g.calendar) = lower(coalesce(p_load, 'coe'))
    and b.cohort_type = 'regular' and b.parallel_of is null and b.archived_at is null
    and exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.start_date = p_join and u.status in ('planned', 'open'))),
 batches as (
  select x.*, s.group_id as src_group, (x.id = s.id) as first from src s join public.intake_batches x on (x.id = s.id or x.parallel_of = s.id)
  where x.archived_at is null and coalesce(x.is_active, true)),
 weeks as (
  select k.id, coalesce(case when k.parallel_of is not null then
     (select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'start', to_char(t.start_time, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI')) order by t.weekday, t.start_time)
       from public.batch_week_times t where t.batch_id = k.id)
    else (select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'start', to_char(t.start_time, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI')) order by t.weekday, t.start_time)
       from public.intake_class_times t join public.cohort_groups g on g.id = k.src_group where t.intake_id = public.cohort_week_intake(g.course_id, g.calendar)) end, '[]'::jsonb) w
  from batches k)
 -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the batches with a weekly timetable, with their seats left; no configurable value.
 select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'name', coalesce(nullif(btrim(k.name), ''), k.code), 'first', k.first,
    'seatsLeft', case when public.batch_allowed(k.id) is null then null else greatest(public.batch_allowed(k.id) - public.batch_filled(k.id), 0) end,
    'week', w.w) order by k.first desc, k.created_at), '[]'::jsonb)
 from batches k join weeks w on w.id = k.id where jsonb_array_length(w.w) > 0;
$$;
revoke all on function public.course_batch_choices(text, text, date) from public;
grant execute on function public.course_batch_choices(text, text, date) to anon, authenticated;

commit;
