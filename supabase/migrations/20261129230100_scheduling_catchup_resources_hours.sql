-- PHASE 2c-2 (continuous enrolment): the engine gaps. (1) Catch-up: a unit the student missed (earlier outcome that is not Competent, or a released allocation)
-- that has no eligible batch raises a no_catchup_batch exception with the earliest date a catch-up could start; an RTO Manager approves it with
-- scheduling_exception_create_catchup, which makes the catch-up batch (the batch trigger then places every waiting student; students needing the same unit
-- share it because existing catch-up batches are candidates first). (2) Trainer and room double-booking of a unit batch's sessions is refused (rules
-- lms.trainer_availability_check / lms.classroom_availability_check). (3) The weekly study hours cap (lms.max_weekly_study_hours) stops an allocation.

create function public.student_week_hours_exceed(p_enrolment uuid, p_batch uuid, p_cap integer) returns boolean
language sql stable security definer set search_path = public as $$
 with mine as (select date_trunc('week', s.session_date)::date wk, extract(epoch from (s.end_time - s.start_time)) / 3600.0 h
   from public.class_sessions s where s.unit_batch_id = p_batch and s.status <> 'cancelled'),
 other as (select date_trunc('week', s.session_date)::date wk, sum(extract(epoch from (s.end_time - s.start_time)) / 3600.0) h
   from public.class_sessions s join public.batch_allocations a on a.batch_id = s.unit_batch_id and a.enrolment_id = p_enrolment and a.allocation_status = 'active'
   where s.status <> 'cancelled' and s.unit_batch_id <> p_batch group by 1)
 select exists (select 1 from (select m.wk, sum(m.h) + coalesce(max(o.h), 0) tot from mine m left join other o on o.wk = m.wk group by m.wk) t where t.tot > p_cap);
$$;
revoke all on function public.student_week_hours_exceed(uuid, uuid, integer) from public, anon, authenticated;

create function public.class_sessions_unit_batch_resources() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.unit_batch_id is null or new.status = 'cancelled' then return new; end if;
 if public.rule_bool('lms.trainer_availability_check', true) and new.trainer_id is not null and exists (
   select 1 from public.class_sessions x where x.id <> new.id and x.status <> 'cancelled' and x.trainer_id = new.trainer_id and x.session_date = new.session_date
    and x.start_time < new.end_time and new.start_time < x.end_time) then
  raise exception 'The trainer already has a class at this time.' using errcode = '23P01';
 end if;
 if public.rule_bool('lms.classroom_availability_check', true) and new.room_id is not null and exists (
   select 1 from public.class_sessions x where x.id <> new.id and x.status <> 'cancelled' and x.room_id = new.room_id and x.session_date = new.session_date
    and x.start_time < new.end_time and new.start_time < x.end_time) then
  raise exception 'The room is already in use at this time.' using errcode = '23P01';
 end if;
 return new;
end $$;
create trigger class_sessions_unit_batch_resources before insert or update of session_date, start_time, end_time, trainer_id, room_id, status, unit_batch_id
 on public.class_sessions for each row execute function public.class_sessions_unit_batch_resources();
revoke all on function public.class_sessions_unit_batch_resources() from public, anon, authenticated;

-- Patch the engine in place: weekly hours check and the catch-up exception.
do $$
declare d text;
begin
 d := pg_get_functiondef('public.scheduling_run_internal(uuid, text)'::regprocedure);
 if position('v_pend date;' in d) = 0 or position('v_any := false;' in d) = 0
    or position('then v_seen_clash := true; continue; end if;' in d) = 0 or position('when v_foundation then ''no_prerequisite_batch''' in d) = 0
    or position('''batchesConsidered'', v_any' in d) = 0 then raise exception 'engine anchors not found'; end if;
 d := replace(d, 'v_pend date;', 'v_pend date; v_missed boolean; v_cap integer := public.rule_int(''lms.max_weekly_study_hours'', 40);');
 d := replace(d, 'v_any := false;', 'v_any := false; v_missed := exists (select 1 from public.lms_unit_students s where s.student_id = e.student_id and s.unit_id = u.id and s.outcome_code is not null and s.outcome_code in (''30'', ''40'', ''41'')) or exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = u.id and a.allocation_status = ''released'');');
 d := replace(d, 'then v_seen_clash := true; continue; end if;', 'then v_seen_clash := true; continue; end if; if public.student_week_hours_exceed(p_enrolment, cand.id, v_cap) then v_seen_clash := true; continue; end if;');
 d := replace(d, 'when v_foundation then ''no_prerequisite_batch''', 'when v_missed then ''no_catchup_batch'' when v_foundation then ''no_prerequisite_batch''');
 d := replace(d, '''batchesConsidered'', v_any', '''batchesConsidered'', v_any, ''missedBefore'', v_missed, ''needsApproval'', public.rule_bool(''lms.catchup_new_batch_needs_approval'', true)');
 execute d;
end $$;

-- An RTO Manager approves a catch-up suggestion: the batch is made, the waiting students are placed by the batch trigger.
create function public.scheduling_exception_create_catchup(p_exception uuid, p_start date, p_end date, p_capacity integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.scheduling_exceptions; v jsonb;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can approve a catch-up batch.' using errcode = '42501'; end if;
 select * into x from public.scheduling_exceptions where id = p_exception and status = 'open' and kind = 'no_catchup_batch';
 if not found then raise exception 'Open catch-up exception not found.' using errcode = 'P0002'; end if;
 v := public.batch_create(x.unit_id, 'catchup', p_start, p_end, null, null, coalesce(p_capacity, public.rule_int('lms.batch_default_capacity', 20)), 'Catch-up');
 return v;
end $$;
revoke all on function public.scheduling_exception_create_catchup(uuid, date, date, integer) from public, anon;
grant execute on function public.scheduling_exception_create_catchup(uuid, date, date, integer) to authenticated;
