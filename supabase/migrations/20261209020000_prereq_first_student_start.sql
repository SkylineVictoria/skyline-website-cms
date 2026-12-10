-- PREREQ-FIRST-ON-START + INDUCTION-PLACEMENT, follow-up (owner 2026-12-09, after 20261209010000).
-- The ZZ Induction Test signed the induction on hosted: the induction and the signed PDF were stored and the placement was kept waiting
-- (task "Induction done: placement needs attention": "Sign in to the CMS first."). The PreReq-first start itself worked; only its batch
-- log call (lms_audit, which is for CMS staff) refused the student, who starts the Qualification by signing.
-- 1. intake_enrolments_batch_sync (as 20261209010000): writes its batch log row directly (as lms_audit does), so a student's start works.
-- 2. induction_record (as 20261209010000): when the application is inducted already and only the placement waits (open task), Record
--    induction retries the start and keeps the induction as recorded (the student's signature date and name); audit induction_placement_retry.

-- 1.
create or replace function public.intake_enrolments_batch_sync()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
-- rule-policy: technical prereq-first-on-start PREREQ-FIRST-ON-START (owner 2026-12-09): a student starting with a PreReq unit not satisfied joins the PreReq batch, the Regular batch waits until it is Competent; no configurable value.
declare v_first uuid; v_prereq uuid; v_group uuid; v_type text; v_course text; v_student uuid; ub record; v_np integer := 0; v_rel integer := 0;
 v_flag text := coalesce(current_setting('lms.prereq_release', true), ''); v_wait text := coalesce(current_setting('lms.prereq_waiting', true), '');
begin
  if tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id then
    update public.batch_students bs set archived_at = now(), archive_reason = 'Moved to another intake'
     where bs.enrolment_id = new.id and bs.archived_at is null
       and bs.batch_id in (select b.id from public.intake_batches b where b.intake_id = old.intake_id);
  end if;
  if new.status = 'active' and new.intake_id is not null
     and not exists (select 1 from public.batch_students bs join public.intake_batches b on b.id = bs.batch_id
                      where bs.enrolment_id = new.id and bs.archived_at is null and b.intake_id = new.intake_id) then
    v_first := public.intake_default_batch(new.intake_id);
    select b.cohort_type, b.group_id into v_type, v_group from public.intake_batches b where b.id = v_first;
    select ci.course_id into v_course from public.course_intakes ci where ci.id = new.intake_id;
    v_student := new.student_id;
    if v_type = 'regular' and v_group is not null then
      select b.id into v_prereq from public.intake_batches b where b.group_id = v_group and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.sort, b.code limit 1;
    end if;
    -- PREREQ-FIRST-ON-START (owner 2026-12-09): with a PreReq unit not satisfied the student starts in the PreReq batch; the Regular batch
    -- is kept as a waiting place (no seat, no Regular unit or class) that prereq_hold_release_for fills once every PreReq unit is satisfied.
    if v_prereq is not null and coalesce(current_setting('lms.prereq_hold', true), '') <> 'off'
       and exists (select 1 from public.course_prereq_units(v_course) pu where not public.student_unit_satisfied(v_student, v_course, pu.unit_id)) then
      v_prereq := public.batch_with_seat(v_prereq);
      if v_prereq is null then
        raise exception 'Every PreReq batch of this intake is full: add a PreReq batch with + Batch, or give the batch more seats.' using errcode = '23514';
      end if;
      -- the Regular units the scheduler gave on confirmation wait too (they come back with the Regular batch)
      -- (any batch: the scheduler may have placed a unit in another intake's batch)
      update public.batch_allocations a set allocation_status = 'released', released_at = now(),
             allocation_reason = 'Released: PreReq first (the Regular units wait until the PreReq is Competent)'
       where a.enrolment_id = new.id and a.allocation_status in ('active', 'suspended')
         and a.unit_id not in (select pu.unit_id from public.course_prereq_units(v_course) pu);
      get diagnostics v_rel = row_count;
      perform set_config('lms.prereq_release', 'on', true);  -- placed as the batch admin, as prereq_hold_release_for does
      for ub in select distinct on (u.unit_id) u.id, u.unit_id from public.intake_batch_units u
          where u.batch_id = v_prereq and u.status in ('planned', 'open') and u.end_date >= current_date
            and u.unit_id in (select pu.unit_id from public.course_prereq_units(v_course) pu)
            and not public.student_unit_satisfied(v_student, v_course, u.unit_id)
            and not exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id
                             where a.enrolment_id = new.id and a.unit_id = u.unit_id and a.allocation_status in ('active', 'suspended') and x.batch_id = v_prereq)
          order by u.unit_id, u.start_date loop
        perform public.batch_move_student(new.id, ub.id, 'Starts: prerequisite unit first', false);
        v_np := v_np + 1;
      end loop;
      perform set_config('lms.prereq_release', v_flag, true);
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (new.id, v_prereq, null, 'add_on', current_date);
      v_first := coalesce(public.batch_with_seat(v_first), v_first);
      perform set_config('lms.prereq_waiting', 'on', true);  -- the seat guard lets the waiting row in (it holds no seat)
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on, waiting_prereq) values (new.id, v_first, null, 'home', current_date, true);
      perform set_config('lms.prereq_waiting', v_wait, true);
      update public.intake_enrolments set home_cohort_id = v_first where id = new.id and home_cohort_id is distinct from v_first;
      -- the batch log row as lms_audit writes it (lms_audit is for CMS staff; here the student may start it, by signing the induction)
      insert into public.lms_audit_log(action, entity, entity_id, reason, before, after) values ('cohort_member_added', 'cohort', v_first::text, 'Starts: PreReq first', null,
        jsonb_build_object('enrolment', new.id, 'role', 'home', 'prerequisiteBatch', v_prereq, 'prerequisite', v_np, 'regularReleased', v_rel, 'waitingPrereq', true));
      return null;
    end if;
    insert into public.batch_students (enrolment_id, batch_id) values (new.id, coalesce(public.batch_with_seat(v_first), v_first));
  end if;
  return null;
end $function$;

-- 2.
create or replace function skyline_private.induction_record(p_application uuid, p_inducted_on date, p_note text, p_actor uuid, p_actor_name text, p_actor_role text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare a public.enrollment_applications; v_today date := public.course_intake_today(); r record; v_problem text; v_problems text[] := '{}'; v_retry boolean;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null) then
    raise exception 'This application has no Qualification yet: place the student first (the "Place student manually" task, or Re-add to intake on the student page).' using errcode = '22023';
  end if;
  -- INDUCTION-PLACEMENT: inducted already and only the placement waits: Record induction retries the start and keeps the induction as recorded
  v_retry := exists (select 1 from public.application_inductions i where i.application_id = a.id)
         and exists (select 1 from public.qualification_tasks t where t.application_id = a.id and t.kind = 'induction_placement' and t.status = 'open');
  if not v_retry then
    insert into public.application_inductions(application_id, inducted_on, note, recorded_by, recorded_by_name, tenant_id)
    values (a.id, p_inducted_on, nullif(btrim(coalesce(p_note, '')), ''), p_actor, p_actor_name, a.tenant_id)
    on conflict (application_id) do update set inducted_on = excluded.inducted_on, note = excluded.note, recorded_by = excluded.recorded_by,
      recorded_by_name = excluded.recorded_by_name, recorded_at = now();
  end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, case when v_retry then 'induction_placement_retry' else 'induction_recorded' end, 'application', a.id::text, a.id,
          jsonb_build_object('inductedOn', p_inducted_on, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  -- start each Tentative Qualification whose start (the later of the induction date and its start date) has come
  for r in select e.id, e.student_id, public.qualification_start_on(e.id) s from public.intake_enrolments e
            where e.application_id = a.id and e.status = 'tentative' and e.archived_at is null loop
    if r.s <= v_today then
      -- rule-policy: technical induction-placement INDUCTION-PLACEMENT (owner 2026-12-09): a signed induction is never lost to a placement problem; the Qualification waits and staff get a task; no configurable value.
      begin
        perform set_config('qualification.system', 'on', true);
        perform set_config('qualification.reason', 'Induction recorded', true);
        perform set_config('qualification.effective_on', r.s::text, true);
        update public.intake_enrolments set status = 'active' where id = r.id;
      exception when others then
        v_problem := sqlerrm;
        v_problems := v_problems || v_problem;
        perform public.qualification_open_task('induction_placement', null, r.id, a.id, r.student_id, 'Induction done: placement needs attention',
          'The induction is recorded, but the Qualification could not start: ' || v_problem
          || ' Fix the placement (batch, seats or class times), then use Record induction on the application to start it.', v_today);
        insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
        values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, 'induction_placement_problem', 'application', a.id::text, a.id,
                jsonb_build_object('enrolment', r.id, 'reason', v_problem));
      end;
      perform set_config('qualification.effective_on', '', true);
      perform set_config('qualification.reason', '', true);
      perform set_config('qualification.system', '', true);
    end if;
  end loop;
  -- a placement that now works closes the open task
  if cardinality(v_problems) = 0 then
    update public.qualification_tasks set status = 'done', closed_at = now(), closed_note = 'The Qualification started (induction recorded again).'
     where application_id = a.id and kind = 'induction_placement' and status = 'open';
  end if;
  -- a Qualification already In Progress moves the application to Active now
  perform public.qualification_sync_application(a.id);
  select * into a from public.enrollment_applications where id = a.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status),
    'placementPending', cardinality(v_problems) > 0,
    -- the reason is for staff; the student is told their timetable will be confirmed
    'placementProblem', case when cardinality(v_problems) > 0 and coalesce(p_actor_role, '') <> 'student' then array_to_string(v_problems, ' ') end,
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'startsOn', public.qualification_start_on(e.id)) order by e.enrolled_on)
                                  from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null), '[]'::jsonb));
end $function$;
