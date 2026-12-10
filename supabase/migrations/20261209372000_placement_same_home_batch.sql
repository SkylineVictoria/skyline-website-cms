-- PLACEMENT-SAME-HOME (owner 2026-12-09: "No error plz" on Add to batch › Save placement: "This is already the student's home cohort.").
-- A new enrolment made Active by intake_enrol_student gets its home cohort from intake_enrolments_batch_sync (the intake's first Regular
-- batch); intake_enrol_student then calls cohort_add_member for that same batch, which refused it. cohort_add_member now carries on when
-- the call is a system placement (rto.carry_over_planning already on when it is called, set by intake_enrol_student), as it already did for
-- placement_save's start change (lms.prereq_release = on). Staff adding a student to their own home cohort again is still refused.
-- rule-policy: technical placement-same-home 2026-12-09 owner (PLACEMENT-SAME-HOME): a system placement into the home cohort the enrolment already has carries on; no configurable value.
CREATE OR REPLACE FUNCTION public.cohort_add_member(p_cohort uuid, p_enrolment uuid, p_role text DEFAULT 'home'::text, p_unit text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_system boolean := coalesce(current_setting('rto.carry_over_planning', true), '') = 'on'; v_run jsonb; c public.intake_batches; e public.intake_enrolments; ub record; v_n integer := 0; v_old uuid; v_note text;
  v_prereq uuid; v_pre_end date; v_from date; v_last date; v_next uuid; v_np integer := 0; v_nr integer := 0; v_nc integer := 0; v_nf integer := 0; v_master date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohort members.' using errcode = '42501'; end if;
 select * into c from public.intake_batches where id = p_cohort;
 if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 if c.cohort_type = 'catch_up' and coalesce(current_setting('rto.catch_up_for', true), '') <> 'on' then -- CATCH-UP-DEFERRED-ONLY
  raise exception 'A catch-up batch belongs to one deferred student: make the student''s own catch-up batch (Change… on a missed unit, or Start return).' using errcode = '23514';
 end if;
 if c.group_id is null and c.parallel_of is not null then c.group_id := (select x.group_id from public.intake_batches x where x.id = c.parallel_of); end if; -- PARALLEL-BATCHES
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 -- A cohort made by the course setup (no course of its own) belongs to its intake's course.
 if e.course_id is distinct from coalesce(c.course_id, (select ci.course_id from public.course_intakes ci where ci.id = c.intake_id)) then raise exception 'Only students enrolled in this course can join this cohort.' using errcode = '23514'; end if;
 -- A home cohort follows the CoE or VoE master calendar: it must be the one the student studies on (owner, 2026-11-30).
 if p_role = 'home' and c.cohort_type = 'regular' and lower(coalesce(c.calendar, (select ci.study_load from public.course_intakes ci where ci.id = c.intake_id), 'coe'))
    is distinct from lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) then
  raise exception 'This student studies on the % calendar: choose a % cohort as the home cohort.',
   upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')), upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) using errcode = '23514';
 end if;
 if p_role not in ('home', 'add_on', 'guest') then raise exception 'The role must be home, add-on or guest.' using errcode = '22023'; end if;
 if p_role <> 'home' and p_unit is null then raise exception 'Choose the one unit an add-on or guest student joins.' using errcode = '22023'; end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 v_note := nullif(btrim(coalesce(p_reason, '')), '');
 if p_role = 'home' then
  v_old := e.home_cohort_id;
  -- PLACEMENT-SAME-HOME (owner 2026-12-09: "no error please"): a system placement (intake_enrol_student, placement_save) of a student
  -- whose new enrolment already got this home cohort (intake_enrolments_batch_sync on Active) carries on and places them; only a staff
  -- member adding the student to their own home cohort again is refused.
  if v_old = p_cohort and coalesce(current_setting('lms.prereq_release', true), '') <> 'on'
     and not v_system then raise exception 'This is already the student''s home cohort.' using errcode = '22023'; end if;
  if v_old is not null and v_old <> p_cohort then
   update public.batch_students set archived_at = now(), archive_reason = 'Moved to another home cohort', left_on = current_date where enrolment_id = p_enrolment and batch_id = v_old and archived_at is null;
  end if;
  if c.cohort_type = 'regular' then
   update public.batch_students s set archived_at = now(), archive_reason = 'Moved to another home cohort', left_on = current_date
    from public.intake_batches b where b.id = s.batch_id and b.cohort_type = 'regular' and s.enrolment_id = p_enrolment and s.batch_id <> p_cohort
     and s.unit_id is null and s.archived_at is null;
  end if;
  if c.cohort_type = 'regular' and c.group_id is not null and coalesce(current_setting('lms.prereq_hold', true), '') <> 'off'
     and exists (select 1 from public.course_prereq_units(e.course_id) pu where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)) then
   perform set_config('lms.prereq_waiting', 'on', true); -- the seat guard lets the waiting row in (it holds no seat)
  end if;
  update public.intake_enrolments set home_cohort_id = p_cohort where id = p_enrolment;
 end if;
 -- ASSIGN-DUPLICATE: a live row of this student in this batch (and unit) is kept, with this role
 update public.batch_students set role = p_role
  where enrolment_id = p_enrolment and batch_id = p_cohort and coalesce(unit_id, '') = coalesce(case when p_role = 'home' then null else p_unit end, '') and archived_at is null;
 if not found then
  insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, p_cohort, case when p_role = 'home' then null else p_unit end, p_role, current_date);
 end if;

 if p_role = 'home' and c.cohort_type = 'regular' and c.group_id is not null then
  perform public.intake_roll_forward(c.group_id); -- ONE-ROLLING-INTAKE: a unit already run goes to its next cycle here
  -- MID-JOINER: prerequisite units first, in the intake's Prerequisite batch
  select id into v_prereq from public.intake_batches where group_id = c.group_id and cohort_type = 'prerequisite' and archived_at is null;
  if v_prereq is not null then -- PARALLEL-BATCHES: the first PreReq batch with a free seat
   if public.batch_with_seat(v_prereq) is null and exists (select 1 from public.course_prereq_units(e.course_id) pu where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)) then
    raise exception 'Every PreReq batch of this intake is full (% of % seats taken). Add a PreReq batch with + Batch, or give the batch more seats.',
     public.batch_filled(v_prereq), public.batch_allowed(v_prereq) using errcode = '23514';
   end if;
   v_prereq := coalesce(public.batch_with_seat(v_prereq), v_prereq);
  end if;

  if v_prereq is not null then v_run := public.prereq_on_demand(v_prereq, p_cohort, p_enrolment); end if; -- PREREQ-ON-DEMAND
  for ub in select distinct on (b.unit_id) b.id, b.unit_id, b.end_date from public.intake_batch_units b
     where b.batch_id = v_prereq and b.status in ('planned', 'open') and b.end_date >= current_date
       and b.start_date >= coalesce(nullif(current_setting('lms.join_prereq_from', true), '')::date, b.start_date) and (v_run is null or b.id in (select (j->>'id')::uuid from jsonb_array_elements(v_run->'units') j)) -- INTAKE-ENROL, PREREQ-ON-DEMAND
       and b.unit_id in (select pu.unit_id from public.course_prereq_units(e.course_id) pu)
       and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
       and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = b.unit_id and a.allocation_status in ('active', 'suspended'))
     order by b.unit_id, b.start_date loop
   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, 'Joins the intake: prerequisite unit first'), false);
   v_pre_end := greatest(coalesce(v_pre_end, ub.end_date), ub.end_date); v_np := v_np + 1;
  end loop;
  if v_np > 0 and not exists (select 1 from public.batch_students m where m.enrolment_id = p_enrolment and m.batch_id = v_prereq and m.archived_at is null) then
   update public.batch_students s set archived_at = now(), archive_reason = 'Moved to another PreReq batch', left_on = current_date
    from public.intake_batches b where b.id = s.batch_id and b.cohort_type = 'prerequisite' and s.enrolment_id = p_enrolment and s.batch_id <> v_prereq
     and s.unit_id is null and s.archived_at is null;
   insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, v_prereq, null, 'add_on', current_date);
  end if;
  -- BATCH-FULL-PREREQ-HOLD: the Regular batch waits (no seat, no Regular unit) until every PreReq unit is satisfied
  if coalesce(current_setting('lms.prereq_waiting', true), '') = 'on' then
   perform set_config('lms.prereq_waiting', '', true);
   update public.batch_students set waiting_prereq = true
    where enrolment_id = p_enrolment and batch_id = p_cohort and unit_id is null and archived_at is null;
   perform public.lms_audit('cohort_member_added', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'role', p_role,
     'prerequisite', v_np, 'regular', 0, 'waitingPrereq', true));
   return jsonb_build_object('places', v_np, 'movedFrom', v_old, 'prerequisite', v_np, 'regular', 0, 'nextCycle', 0, 'waiting', 0, 'waitingPrereq', true);
  end if;
  -- then the Regular units that start after the prerequisites (or from today)
  v_from := greatest(current_date, coalesce(v_pre_end + 1, current_date),
    coalesce(nullif(current_setting('lms.join_regular_from', true), '')::date, current_date)); -- INTAKE-ENROL: the chosen Regular start
  for ub in select distinct on (b.unit_id) b.id, b.unit_id, b.end_date from public.intake_batch_units b
     where b.batch_id = p_cohort and b.status in ('planned', 'open') and b.start_date >= v_from
       and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
       and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = b.unit_id and a.allocation_status in ('active', 'suspended'))
     order by b.unit_id, b.start_date loop
   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, 'Home cohort'), false);
   v_nr := v_nr + 1;
  end loop;
  -- then every other unit not finished, in the next cycle: after the student's last unit here
  select greatest(max(b.end_date), coalesce(v_pre_end, current_date), current_date) into v_last
    from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
   where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended');
  v_last := coalesce(v_last, current_date);
  for ub in select cu.id unit_id, cu.code from public.cms_course_units cu
     where cu.course_id = e.course_id and cu.archived_at is null and cu.is_active
       and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
       and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended'))
     order by coalesce(cu.sort, 9999), cu.code loop
   select b.id into v_next from public.intake_batch_units b join public.intake_batches k on k.id = b.batch_id
    where b.unit_id = ub.unit_id and k.group_id is not null and k.group_id <> c.group_id and k.archived_at is null
      and k.cohort_type in ('regular', 'prerequisite') and lower(coalesce(k.calendar, 'coe')) = lower(coalesce(c.calendar, 'coe'))
      and (k.course_id = e.course_id or k.course_id is null) and b.status in ('planned', 'open') and b.start_date > v_last
    order by b.start_date limit 1;
   if v_next is not null then
    perform public.batch_move_student(p_enrolment, v_next, coalesce(v_note, 'Next cycle: the intake had already run this unit'), false);
    if not exists (select 1 from public.batch_students m where m.enrolment_id = p_enrolment and m.batch_id = (select batch_id from public.intake_batch_units where id = v_next) and m.unit_id = ub.unit_id and m.archived_at is null) then
     insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on)
     values (p_enrolment, (select batch_id from public.intake_batch_units where id = v_next), ub.unit_id, 'add_on', current_date);
    end if;
    v_nc := v_nc + 1;
   else
    select min(m.start_date) into v_master from (
      select start_date from public.course_coe_units where lower(coalesce(c.calendar, 'coe')) = 'coe' and course_id = e.course_id and unit_id = ub.unit_id
      union all select start_date from public.course_voe_units where lower(coalesce(c.calendar, 'coe')) = 'voe' and course_id = e.course_id and unit_id = ub.unit_id) m
     where m.start_date > v_last;
    if not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = p_enrolment and x.unit_id = ub.unit_id and x.status = 'open') then
     insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail)
     values (p_enrolment, ub.unit_id, 'no_regular_batch', jsonb_build_object('unit', ub.code, 'reason', 'Next cycle: no later intake runs this unit yet',
       'after', v_last, 'nextMasterStart', v_master));
    end if;
    v_nf := v_nf + 1;
   end if;
  end loop;
  v_n := v_np + v_nr + v_nc;
  perform public.lms_audit('cohort_member_added', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'role', p_role,
    'prerequisite', v_np, 'regular', v_nr, 'nextCycle', v_nc, 'waiting', v_nf));
  return jsonb_build_object('places', v_n, 'movedFrom', v_old, 'prerequisite', v_np, 'regular', v_nr, 'nextCycle', v_nc, 'waiting', v_nf);
 end if;

 for ub in select b.id from public.intake_batch_units b where b.batch_id = p_cohort and b.status in ('planned', 'open') and b.end_date >= current_date
   and (p_role = 'home' or b.unit_id = p_unit)
   and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
   and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.batch_id = b.id and a.allocation_status in ('active', 'suspended'))
   order by b.start_date loop
  perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, case p_role when 'home' then 'Home cohort' else 'Joins one unit of this cohort' end), false);
  v_n := v_n + 1;
 end loop;
 perform public.lms_audit('cohort_member_added', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'role', p_role, 'unit', p_unit, 'places', v_n));
 return jsonb_build_object('places', v_n, 'movedFrom', v_old);
end $function$;
