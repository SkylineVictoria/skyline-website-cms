-- PHASE 2c (continuous enrolment): the central scheduling engine. ONE server-side function decides where a student studies each unit: it is idempotent
-- (running it twice changes nothing), serialised per enrolment (advisory lock) and transactional. It reads the enrolment, the units of the course, the
-- recorded outcomes (a unit is satisfied only by a Competent outcome), the prerequisite links, approved breaks and open batches; it allocates the student to
-- the earliest eligible batch (capacity, session clash and break overlap are checked), never leaves a unit without a pathway silently (it records a
-- scheduling exception instead), and recalculates the expected completion date. Triggers run it when: an enrolment is confirmed, a unit outcome is recorded
-- or changed (prerequisite competency, recognised credit), a break is approved or the student returns, a batch is created / changed / cancelled (which also
-- covers master timetable extension, since that creates batches). A failure inside the engine never blocks the business action: it becomes an exception row.
-- Not yet checked by the engine (reported as a gap): trainer / room availability at batch level and the weekly study hours cap.

create function public.scheduling_run_internal(p_enrolment uuid, p_trigger text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
 e record; v_today date := public.course_intake_today(); v_floor date; v_pass integer := 0; v_changed boolean := true;
 u record; v_done boolean; v_blocked boolean; v_earliest date; v_foundation boolean; cand record; v_ok boolean; v_why text; v_kind text;
 v_alloc jsonb := '[]'::jsonb; v_exc jsonb := '[]'::jsonb; v_end date; v_open integer; v_prereq_first boolean; v_midjoin boolean; v_clash_blocks boolean;
 v_pend date; v_seen_full boolean; v_seen_clash boolean; v_any boolean;
begin
 perform pg_advisory_xact_lock(hashtextextended('scheduling:' || p_enrolment::text, 0));
 if not public.rule_bool('lms.continuous_enrolment_enabled', true) then return jsonb_build_object('skipped', 'continuous enrolment is off'); end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found or e.status not in ('tentative', 'active') then return jsonb_build_object('skipped', 'enrolment is not active'); end if;
 v_prereq_first := public.rule_bool('lms.prerequisite_first_commencement', true);
 v_midjoin := public.rule_bool('lms.mid_unit_join_allowed', false);
 v_clash_blocks := public.rule_bool('lms.student_clash_blocks_allocation', true);
 v_floor := greatest(v_today, coalesce(e.planned_start_date, v_today));

 while v_changed and v_pass < 30 loop
  v_changed := false; v_pass := v_pass + 1;
  for u in select cu.id, cu.code from public.cms_course_units cu where cu.course_id = e.course_id order by cu.code loop
   select exists (select 1 from public.rto_unit_outcome(e.student_id, u.id) o where o.outcome = 'C') into v_done;
   if v_done then continue; end if;
   if exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = u.id and a.allocation_status in ('active', 'suspended')) then continue; end if;

   -- prerequisites: every one must be satisfied, or be allocated to a batch that ends before this unit starts
   v_blocked := false; v_earliest := v_floor;
   if v_prereq_first then
    for cand in select l.prerequisite_unit_id as pid from public.unit_prerequisite_links l where l.unit_id = u.id loop
     if exists (select 1 from public.rto_unit_outcome(e.student_id, cand.pid) o where o.outcome = 'C') then continue; end if;
     select max(b.end_date) into v_pend from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
      where a.enrolment_id = p_enrolment and a.unit_id = cand.pid and a.allocation_status in ('active', 'suspended');
     if v_pend is null then v_blocked := true; else v_earliest := greatest(v_earliest, v_pend + 1); end if;
    end loop;
   end if;
   if v_blocked then continue; end if;

   v_foundation := exists (select 1 from public.unit_prerequisite_links l where l.prerequisite_unit_id = u.id and l.requirement_type = 'foundation');
   v_any := false; v_seen_full := false; v_seen_clash := false; v_ok := false;
   for cand in
    select b.id, b.batch_type, b.start_date, b.end_date from public.intake_batch_units b
    where b.unit_id = u.id and b.course_id = e.course_id and b.status in ('planned', 'open')
     and ((v_midjoin and b.end_date >= v_earliest) or b.start_date >= v_earliest)
     and not exists (select 1 from public.student_breaks sb where sb.enrolment_id = p_enrolment and sb.approval_status = 'approved'
       and daterange(sb.approved_start_date, coalesce(sb.actual_return_date, sb.approved_end_date), '[]') && daterange(b.start_date, b.end_date, '[]'))
    order by case when v_foundation then (case b.batch_type when 'prerequisite' then 0 when 'regular' then 1 else 2 end)
                  else (case b.batch_type when 'regular' then 0 when 'catchup' then 1 else 2 end) end, b.start_date, b.created_at
   loop
    v_any := true;
    if v_clash_blocks and public.batch_allocation_clash(p_enrolment, cand.id) then v_seen_clash := true; continue; end if;
    begin
     insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason)
      values (p_enrolment, u.id, cand.id, 'Scheduling engine (' || p_trigger || ')');
     v_ok := true; v_changed := true;
     v_alloc := v_alloc || jsonb_build_object('unit', u.code, 'batch', cand.id, 'type', cand.batch_type, 'start', cand.start_date, 'end', cand.end_date);
     exit;
    exception when sqlstate '23514' then v_seen_full := true;
              when sqlstate '23P01' then v_seen_clash := true;
    end;
   end loop;

   if v_ok then
    update public.scheduling_exceptions x set status = 'resolved', resolved_at = now(), resolution_note = 'Resolved by the scheduling engine: allocated to a batch.'
     where x.enrolment_id = p_enrolment and x.unit_id = u.id and x.status = 'open' and x.kind in ('no_prerequisite_batch', 'no_regular_batch', 'no_catchup_batch', 'capacity_full', 'student_conflict');
   else
    v_kind := case when v_seen_clash and not v_seen_full then 'student_conflict' when v_seen_full then 'capacity_full'
                   when v_foundation then 'no_prerequisite_batch' else 'no_regular_batch' end;
    if not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = p_enrolment and x.unit_id = u.id and x.kind = v_kind and x.status = 'open') then
     insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail, tenant_id)
      values (p_enrolment, u.id, v_kind, jsonb_build_object('trigger', p_trigger, 'unit', u.code, 'earliest', v_earliest, 'batchesConsidered', v_any), e.tenant_id);
     v_exc := v_exc || jsonb_build_object('unit', u.code, 'kind', v_kind);
    end if;
   end if;
  end loop;
 end loop;

 -- projected completion: only when every unit is satisfied or allocated; the original date is kept
 if public.rule_bool('lms.completion_date_recalculate', true) then
  select count(*) into v_open from public.cms_course_units cu where cu.course_id = e.course_id
   and not exists (select 1 from public.rto_unit_outcome(e.student_id, cu.id) o where o.outcome = 'C')
   and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended', 'completed'));
  select max(b.end_date) into v_end from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
   where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended');
  if v_open = 0 and v_end is not null and (e.expected_end_date is distinct from v_end or e.original_end_date is null) then
   update public.intake_enrolments set expected_end_date = v_end, original_end_date = coalesce(original_end_date, v_end) where id = p_enrolment;
  end if;
 end if;
 return jsonb_build_object('allocated', v_alloc, 'exceptions', v_exc, 'projectedEnd', v_end, 'unitsWithoutPathway', v_open);
end $$;
revoke all on function public.scheduling_run_internal(uuid, text) from public, anon, authenticated;

-- Trigger-safe wrapper: the business action is never blocked by the engine; a failure is recorded as an exception for staff.
create function public.scheduling_run_safe(p_enrolment uuid, p_trigger text) returns void
language plpgsql security definer set search_path = public as $$
begin
 begin
  perform public.scheduling_run_internal(p_enrolment, p_trigger);
 exception when others then
  insert into public.scheduling_exceptions(enrolment_id, kind, detail, tenant_id)
   select p_enrolment, 'other', jsonb_build_object('trigger', p_trigger, 'engineError', sqlerrm), en.tenant_id from public.intake_enrolments en where en.id = p_enrolment;
 end;
end $$;
revoke all on function public.scheduling_run_safe(uuid, text) from public, anon, authenticated;

-- Staff: run the engine for one enrolment now (RTO Manager).
create function public.scheduling_run(p_enrolment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can run the scheduler.' using errcode = '42501'; end if;
 return public.scheduling_run_internal(p_enrolment, 'manual');
end $$;
revoke all on function public.scheduling_run(uuid) from public, anon;
grant execute on function public.scheduling_run(uuid) to authenticated;

-- Trigger 1: an enrolment is confirmed (created or becomes active).
create function public.scheduling_on_enrolment() returns trigger language plpgsql security definer set search_path = public as $$
begin
 if new.status in ('tentative', 'active') and (tg_op = 'INSERT' or old.status is distinct from new.status) then perform public.scheduling_run_safe(new.id, 'enrolment confirmed'); end if;
 return null;
end $$;
create trigger z_scheduling_enrolment after insert or update of status on public.intake_enrolments for each row execute function public.scheduling_on_enrolment();
revoke all on function public.scheduling_on_enrolment() from public, anon, authenticated;

-- Triggers 2, 3, 9: a unit outcome is recorded or changed (prerequisite competency, recognised credit, outcome corrections).
create function public.scheduling_on_outcome() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
 for r in select en.id from public.intake_enrolments en where en.student_id = new.student_id and en.course_id = new.course_id and en.status in ('tentative', 'active') loop
  perform public.scheduling_run_safe(r.id, 'unit outcome changed');
 end loop;
 return null;
end $$;
create trigger z_scheduling_outcome_ins after insert on public.lms_unit_students for each row when (new.outcome_code is not null) execute function public.scheduling_on_outcome();
create trigger z_scheduling_outcome_upd after update of outcome_code on public.lms_unit_students for each row
 when (new.outcome_code is not null and old.outcome_code is distinct from new.outcome_code) execute function public.scheduling_on_outcome();
revoke all on function public.scheduling_on_outcome() from public, anon, authenticated;

-- Triggers 4 and 5: a break is approved (allocations that fall inside it are released, then the scheduler re-plans) or the student returns.
create function public.scheduling_on_break() returns trigger language plpgsql security definer set search_path = public as $$
begin
 if new.approval_status = 'approved' and old.approval_status is distinct from 'approved' then
  update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: student break approved'
   where a.enrolment_id = new.enrolment_id and a.allocation_status in ('active', 'suspended')
    and exists (select 1 from public.intake_batch_units b where b.id = a.batch_id
      and daterange(b.start_date, b.end_date, '[]') && daterange(new.approved_start_date, new.approved_end_date, '[]'));
  perform public.scheduling_run_safe(new.enrolment_id, 'break approved');
 elsif new.approval_status = 'returned' and old.approval_status is distinct from 'returned' then
  perform public.scheduling_run_safe(new.enrolment_id, 'student returned');
 end if;
 return null;
end $$;
create trigger z_scheduling_break after update of approval_status on public.student_breaks for each row execute function public.scheduling_on_break();
revoke all on function public.scheduling_on_break() from public, anon, authenticated;

-- Triggers 6, 7, 8: a batch is created (master timetable extended), changes availability, or is cancelled.
create function public.scheduling_on_batch() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
 if tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
  for r in select a.id, a.enrolment_id from public.batch_allocations a where a.batch_id = new.id and a.allocation_status in ('active', 'suspended') loop
   update public.batch_allocations set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: batch cancelled' where id = r.id;
   perform public.scheduling_run_safe(r.enrolment_id, 'batch cancelled');
  end loop;
 elsif new.status in ('planned', 'open') then
  for r in select distinct x.enrolment_id from public.scheduling_exceptions x where x.unit_id = new.unit_id and x.status = 'open' and x.enrolment_id is not null
    and x.kind in ('no_prerequisite_batch', 'no_regular_batch', 'no_catchup_batch', 'capacity_full', 'student_conflict') loop
   perform public.scheduling_run_safe(r.enrolment_id, case tg_op when 'INSERT' then 'batch added' else 'batch availability changed' end);
  end loop;
 end if;
 return null;
end $$;
create trigger z_scheduling_batch after insert or update of status, capacity, start_date, end_date on public.intake_batch_units for each row execute function public.scheduling_on_batch();
revoke all on function public.scheduling_on_batch() from public, anon, authenticated;
