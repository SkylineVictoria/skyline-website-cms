-- INDUCTION-NO-AUTO-BATCH (owner 2026-12-18: "don't assign batch automatically, admin will create and assign both together for first time;
-- second student option for create and assign or create new and assign"): recording the induction starts the Qualification (In Progress)
-- without giving it a batch. Before, the activation trigger put the student in the intake's first batch, making an empty "Batch 1" (no
-- trainer, room, week or units) when the intake had none (Himani, 18 Dec), and the scheduling engine placed the student. Both now leave the
-- Qualification the induction starts alone. Now the student waits for an Admin's Place student, which already
-- makes the batch with the first student of a course side and offers an existing batch or a new one to the next students.
do $guard$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public.qualification_start_due(uuid)'::regprocedure) <> '85f7c61a0715812a1450af1ceef47abb' then
    raise exception 'INDUCTION-NO-AUTO-BATCH: qualification_start_due changed since this migration was written';
  end if;
  -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
  if (select md5(prosrc) from pg_proc where oid = 'public.intake_enrolments_batch_sync()'::regprocedure) <> '88e2188dc84250c94aef387712b2b440' then
    raise exception 'INDUCTION-NO-AUTO-BATCH: intake_enrolments_batch_sync changed since this migration was written';
  end if;
  -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
  if (select md5(prosrc) from pg_proc where oid = 'public.scheduling_on_enrolment()'::regprocedure) <> '4c9d75f0e50f4e0118de50fa13b5a624' then
    raise exception 'INDUCTION-NO-AUTO-BATCH: scheduling_on_enrolment changed since this migration was written';
  end if;
end $guard$;

CREATE OR REPLACE FUNCTION public.qualification_start_due(p_enrolment uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; n integer := 0; v_from date; v_outer boolean; v_batch uuid; v_course text; v_courses text[] := '{}';
begin
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17): Tentative until the induction is recorded, then In Progress at once whatever its start date
  -- (no daily start); the official start date stays the course start (qualification_start_on); no batch is given (INDUCTION-NO-AUTO-BATCH).
  -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
  -- INDUCTION-START-FAST: placement the fast way, as student_place (unless a caller already deferred them)
  v_outer := coalesce(current_setting('lms.soft_sync_defer', true), '') = 'on';
  if not v_outer then
    perform set_config('lms.prereq_sync_later', 'on', true); -- kept to the end of the transaction, so a sync at commit is queued too
    perform set_config('lms.links_defer', 'on', true);
    perform set_config('lms.soft_sync_defer', 'on', true); perform set_config('lms.soft_sync_ids', '', true);
  end if;
  for r in select e.id, e.course_id, public.qualification_start_on(e.id) s from public.intake_enrolments e
          -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
            where e.status = 'tentative' and e.archived_at is null and (p_enrolment is null or e.id = p_enrolment)
              and e.application_id is not null
              and exists (select 1 from public.application_inductions i where i.application_id = e.application_id) loop
    v_from := nullif(current_setting('qualification.effective_on', true), '');
    perform set_config('qualification.system', 'on', true);
    perform set_config('qualification.reason', 'Induction completed', true);
    perform set_config('qualification.effective_on', coalesce(r.s, public.course_intake_today())::text, true);
    -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
    -- INDUCTION-NO-AUTO-BATCH (owner 2026-12-18): the induction starts the Qualification without giving a batch (no made-up "Batch 1");
    -- an Admin places the student (Place student: the first student of a side creates the batch with them, later ones join a batch or create one)
    -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): fixed rule in fixedRules.ts; no configurable value.
    perform set_config('lms.no_default_batch', 'on', true);
    update public.intake_enrolments set status = 'active' where id = r.id;
    perform set_config('lms.no_default_batch', '', true);
    perform set_config('qualification.effective_on', coalesce(v_from::text, ''), true);
    perform set_config('qualification.reason', '', true);
    perform set_config('qualification.system', '', true);
    if r.course_id is not null and not (r.course_id = any(v_courses)) then v_courses := v_courses || r.course_id; end if;
    n := n + 1;
  end loop;
  if not v_outer then
    perform set_config('lms.soft_sync_defer', '', true);
    for v_batch in select distinct x::uuid from unnest(string_to_array(current_setting('lms.soft_sync_ids', true), ',')) x where x <> '' loop
      perform public.batch_soft_sync(v_batch);
    end loop;
    perform set_config('lms.soft_sync_ids', '', true);
    perform set_config('lms.links_defer', '', true);
    foreach v_course in array v_courses loop
      perform public.course_trainers_refresh(v_course);
      perform public.course_locations_refresh(v_course);
    end loop;
  end if;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.intake_enrolments_batch_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- rule-policy: technical prereq-first-on-start PREREQ-FIRST-ON-START (owner 2026-12-09): a student starting with a PreReq unit not satisfied joins the PreReq batch, the Regular batch waits until it is Competent; no configurable value.
declare v_run jsonb; v_first uuid; v_prereq uuid; v_group uuid; v_type text; v_course text; v_student uuid; ub record; v_np integer := 0; v_rel integer := 0;
 v_flag text := coalesce(current_setting('lms.prereq_release', true), ''); v_wait text := coalesce(current_setting('lms.prereq_waiting', true), '');
begin
  if tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id then
    update public.batch_students bs set archived_at = now(), archive_reason = 'Moved to another intake'
     where bs.enrolment_id = new.id and bs.archived_at is null
       and bs.batch_id in (select b.id from public.intake_batches b where b.intake_id = old.intake_id);
  end if;
  -- rule-policy: technical suspend-releases 2026-12-17 owner (SUSPEND-RELEASES): a student back from Suspended was released from every batch; an Admin places them again (no automatic placement); no configurable value.
  if tg_op = 'UPDATE' and old.status = 'suspended' and new.status = 'active' then return null; end if;
  -- INDUCTION-NO-AUTO-BATCH (owner 2026-12-18): the Qualification started by the induction gets no batch here; an Admin places the student
  -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
  if coalesce(current_setting('lms.no_default_batch', true), '') = 'on' then return null; end if;
  if new.status = 'active' and new.intake_id is not null
     and not exists (select 1 from public.batch_students bs join public.intake_batches b on b.id = bs.batch_id
                      where bs.enrolment_id = new.id and bs.archived_at is null and b.intake_id = new.intake_id) then
    v_first := public.intake_default_batch(new.intake_id);
    select b.cohort_type, b.group_id into v_type, v_group from public.intake_batches b where b.id = v_first;
    select ci.course_id into v_course from public.course_intakes ci where ci.id = new.intake_id;
    v_student := new.student_id;
    -- PREREQ-CHAIN: a PreReq batch is never a student's only batch: start from the Regular batch that follows it (else the side's first Regular batch)
    if v_type = 'prerequisite' and exists (select 1 from public.course_prereq_units(v_course)) then
      v_group := coalesce(v_group, (select p.group_id from public.intake_batches b join public.intake_batches p on p.id = b.parallel_of where b.id = v_first));
      v_first := coalesce(
        -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
        (select r.id from public.intake_batches r where r.prereq_batch_id = v_first and r.cohort_type = 'regular' and r.archived_at is null order by r.sort, r.code limit 1),
        -- rule-policy: technical prereq-chain 2026-12-15 owner (PREREQ-CHAIN): a PreReq batch always comes with the Regular batch that follows it; no configurable value.
        (select r.id from public.intake_batches r where r.group_id = v_group and r.cohort_type = 'regular' and r.archived_at is null order by r.sort, r.code limit 1));
      if v_first is null then
        raise exception 'This intake has a PreReq batch but no Regular batch to follow it: make the Regular batch (Create batch, Regular) so the student is placed in both.' using errcode = '23514';
      end if;
      v_type := 'regular';
    end if;
    if v_type = 'regular' and v_group is not null then
      -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
      select b.id into v_prereq from public.intake_batches b where b.group_id = v_group and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.sort, b.code limit 1;
    end if;
    -- PREREQ-FIRST-ON-START (owner 2026-12-09): with a PreReq unit not satisfied the student starts in the PreReq batch; the Regular batch
    -- is kept as a waiting place (no seat, no Regular unit or class) that prereq_hold_release_for fills once every PreReq unit is satisfied.
    if v_prereq is not null and coalesce(current_setting('lms.prereq_hold', true), '') <> 'off'
       and exists (select 1 from public.course_prereq_units(v_course) pu where not public.student_unit_satisfied(v_student, v_course, pu.unit_id)) then
      v_first := coalesce(public.batch_with_seat(v_first), v_first);
      -- PREREQ-CHAIN: the PreReq batch the Regular batch follows, else the first with a seat (the Regular batch then follows it)
      v_prereq := coalesce((select x.id from public.intake_batches r join public.intake_batches x on x.id = r.prereq_batch_id where r.id = v_first and x.archived_at is null),
        public.batch_with_seat(v_prereq));
      if v_prereq is null then
        raise exception 'Every PreReq batch of this intake is full: add a PreReq batch with + Batch, or give the batch more seats.' using errcode = '23514';
      end if;
      -- the Regular units the scheduler gave on confirmation wait too (they come back with the Regular batch)
      -- (any batch: the scheduler may have placed a unit in another intake's batch)
      -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
      update public.batch_allocations a set allocation_status = 'released', released_at = now(),
             allocation_reason = 'Released: PreReq first (the Regular units wait until the PreReq is Competent)'
       -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
       where a.enrolment_id = new.id and a.allocation_status in ('active', 'suspended')
         and a.unit_id not in (select pu.unit_id from public.course_prereq_units(v_course) pu);
      get diagnostics v_rel = row_count;
      perform set_config('lms.prereq_release', 'on', true);  -- placed as the batch admin, as prereq_hold_release_for does
      v_run := public.prereq_on_demand(v_prereq, v_first, new.id); -- PREREQ-ON-DEMAND
      for ub in select distinct on (u.unit_id) u.id, u.unit_id from public.intake_batch_units u
          -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
          where u.batch_id = v_prereq and u.status in ('planned', 'open') and u.end_date >= public.course_intake_today()
            and (v_run is null or u.id in (select (j->>'id')::uuid from jsonb_array_elements(v_run->'units') j))
            and u.unit_id in (select pu.unit_id from public.course_prereq_units(v_course) pu)
            and not public.student_unit_satisfied(v_student, v_course, u.unit_id)
            and not exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id
                             -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
                             where a.enrolment_id = new.id and a.unit_id = u.unit_id and a.allocation_status in ('active', 'suspended') and x.batch_id = v_prereq)
          order by u.unit_id, u.start_date loop
        perform public.batch_move_student(new.id, ub.id, 'Starts: prerequisite unit first', false);
        v_np := v_np + 1;
      end loop;
      perform set_config('lms.prereq_release', v_flag, true);
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (new.id, v_prereq, null, 'add_on', public.course_intake_today());
      update public.intake_batches set prereq_batch_id = v_prereq where id = v_first and prereq_batch_id is null;
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (new.id, v_first, null, 'home', public.course_intake_today());
      update public.intake_enrolments set home_cohort_id = v_first where id = new.id and home_cohort_id is distinct from v_first;
      perform set_config('lms.prereq_release', 'on', true);
      perform public.prereq_chain_fill(new.id); -- PREREQ-CHAIN: the Regular units straight after the PreReq run
      perform set_config('lms.prereq_release', v_flag, true);
      -- the batch log row as lms_audit writes it (lms_audit is for CMS staff; here the student may start it, by signing the induction)
      insert into public.lms_audit_log(action, entity, entity_id, reason, before, after) values ('cohort_member_added', 'cohort', v_first::text, 'Starts: PreReq first', null,
        jsonb_build_object('enrolment', new.id, 'role', 'home', 'prerequisiteBatch', v_prereq, 'prerequisite', v_np, 'regularReleased', v_rel, 'waitingPrereq', true));
      return null;
    end if;
    insert into public.batch_students (enrolment_id, batch_id) values (new.id, coalesce(public.batch_with_seat(v_first), v_first));
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.scheduling_on_enrolment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 -- rule-policy: technical places-active-deferred 2026-12-18 owner (PLACES-ACTIVE-DEFERRED): only an Active or Deferred student holds a batch place; the engine places Active students only; no configurable value.
 -- INDUCTION-NO-AUTO-BATCH (owner 2026-12-18): the Qualification started by the induction is not placed by the engine; an Admin places the student
 if coalesce(current_setting('lms.no_default_batch', true), '') = 'on' then return null; end if;
 -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): kept as written (guard or unchanged body); no configurable value.
 if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from new.status) then perform public.scheduling_run_safe(new.id, 'enrolment confirmed'); end if;
 return null;
end $function$;
