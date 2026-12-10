-- INTAKE-CLEANUP + BATCH-CALENDAR-CHOICE (owner, 2026-12-03: "can't we create batch and intake same" -> keep the intake as the course's
-- CoE / VoE home and clean it up; "in future I want the user to have the option to inherit the master or create their own"; "finish both").
-- (A) Clean-up: five old one-off intakes (not ongoing, only an archived empty batch, no students, no classes) still held their course's
--     weekly class times while the live ongoing intake had none. Their week rows move to the live intake and its Regular batch (same rows,
--     same times, rooms and trainers: the classes don't change, cohort_week_intake now picks the live intake), and the old intake is
--     closed and archived (never deleted). Intakes that are the only one of their course stay as they are.
-- (B) A Regular batch either follows its master CoE / VoE calendar (as today, the default) or keeps its own calendar:
--     intake_batches.own_calendar. An own-calendar batch is left alone when the master calendar is saved; its unit dates are changed on the
--     batch (batch_unit_dates), and its classes are laid out again from tomorrow from the course week. batch_calendar_choose detaches
--     (dates kept, master links let go) or follows the master again (units linked by unit and cycle; units that have not started take the
--     master's dates, started ones keep theirs; a unit not in the master that has not started and nobody is in is taken out).
--     Nothing reportable changes (own_calendar is a planning flag, not an AVETMISS value).

-- (A) --------------------------------------------------------------------------------------------------------------------------------
do $$
declare r record; v_n integer := 0; v_rows integer;
begin
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('rto.auto_place', 'on', true);
 perform set_config('rto.carry_over_planning', 'on', true);
 for r in
  select w.id wid, l.id lid, rb.id rbid
    from public.course_intakes w
    join public.course_intakes l on l.course_id = w.course_id and lower(coalesce(l.study_load, 'coe')) = lower(coalesce(w.study_load, 'coe'))
         and l.id <> w.id and coalesce(l.ongoing, false) and l.archived_at is null and l.status <> 'closed'
    join lateral (select b.id from public.intake_batches b where b.intake_id = l.id and b.cohort_type = 'regular' and b.group_id is not null
                    and b.archived_at is null and b.parallel_of is null order by b.created_at, b.id limit 1) rb on true
   where not coalesce(w.ongoing, false) and w.archived_at is null and w.status <> 'closed'
     and exists (select 1 from public.intake_class_times t where t.intake_id = w.id)
     and not exists (select 1 from public.intake_class_times t where t.intake_id = l.id)
     and not exists (select 1 from public.intake_batches b where b.intake_id = w.id
                       and (b.archived_at is null or exists (select 1 from public.intake_batch_units u where u.batch_id = b.id)))
     and not exists (select 1 from public.class_sessions s where s.intake_id = w.id)
     and not exists (select 1 from public.intake_enrolments x where x.intake_id = w.id)
     and not exists (select 1 from public.lms_intake_students x where x.intake_id = w.id)
     and not exists (select 1 from public.enrollment_application_courses x where x.intake_id = w.id)
 loop
  update public.intake_class_times set intake_id = r.lid, batch_id = r.rbid where intake_id = r.wid;
  get diagnostics v_rows = row_count;
  update public.course_intakes set status = 'closed', archived_at = now(),
    archive_reason = 'INTAKE-CLEANUP 2026-12-03: its weekly class times moved to the live intake; nothing else in it'
   where id = r.wid;
  raise notice 'intake % -> % (% week rows)', r.wid, r.lid, v_rows;
  v_n := v_n + 1;
 end loop;
 raise notice 'INTAKE-CLEANUP: % intake(s) folded', v_n;
end $$;

-- (B) --------------------------------------------------------------------------------------------------------------------------------
alter table public.intake_batches add column if not exists own_calendar boolean not null default false;
comment on column public.intake_batches.own_calendar is
 'BATCH-CALENDAR-CHOICE: a Regular batch that keeps its own unit dates instead of following the master CoE / VoE calendar (planning only).';

-- A batch that follows the master: the hand-change guard and master-calendar saves apply to it only.
create or replace function public.regular_master_batch(p_batch uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.intake_batches b where b.id = p_batch and b.group_id is not null and b.cohort_type = 'regular'
                  and not b.own_calendar);
$$;
revoke all on function public.regular_master_batch(uuid) from public, anon, authenticated;

-- Deleting a master row also lets go of own-calendar batches' links (e.g. cycles added by Keep running).
create or replace function public.master_rows_release_removed_cohorts()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_live text; v_cal text := case when tg_table_name = 'course_coe_units' then 'coe' else 'voe' end;
begin
 if v_cal = 'coe' then
  update public.intake_batch_units u set coe_schedule_id = null
   where u.coe_schedule_id = old.id and (u.status = 'cancelled' or exists (select 1 from public.intake_batches b where b.id = u.batch_id
     and (b.archived_at is not null or b.own_calendar)));
 else
  update public.intake_batch_units u set voe_schedule_id = null
   where u.voe_schedule_id = old.id and (u.status = 'cancelled' or exists (select 1 from public.intake_batches b where b.id = u.batch_id
     and (b.archived_at is not null or b.own_calendar)));
 end if;
 perform public.master_follow_note(v_cal, old.id, old.course_id, old.unit_id, old.cycle, true);
 if v_cal = 'coe' then
  select b.name into v_live from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id where u.coe_schedule_id = old.id limit 1;
 else
  select b.name into v_live from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id where u.voe_schedule_id = old.id limit 1;
 end if;
 if v_live is not null then
  raise exception 'The cohort % follows these % master calendar dates. Change its start date or remove it on Cohorts first.', v_live,
   upper(v_cal) using errcode = '23503';
 end if;
 return old;
end $$;

-- the batch's dates follow its units
create or replace function public.batch_dates_from_units(p_batch uuid) returns void
language sql security definer set search_path = public as $$
 update public.intake_batches b set start_date = x.s, end_date = x.e
   from (select min(y.start_date) s, max(y.end_date) e from public.intake_batch_units y where y.batch_id = p_batch and y.status <> 'cancelled') x
  where b.id = p_batch and x.s is not null and (b.start_date is distinct from x.s or b.end_date is distinct from x.e);
$$;
revoke all on function public.batch_dates_from_units(uuid) from public, anon, authenticated;

-- Detach (own calendar) or follow the master again.
create or replace function public.batch_calendar_choose(p_batch uuid, p_own boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; g public.cohort_groups; u record; m_id uuid; m_s date; m_e date; v_today date := public.course_intake_today();
  v_linked integer := 0; v_moved integer := 0; v_out integer := 0; v_made integer := 0;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s calendar.' using errcode = '42501'; end if;
 if p_own is null then raise exception 'Choose the master calendar or its own calendar.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if b.cohort_type <> 'regular' or b.group_id is null then
  raise exception 'Only a Regular batch follows the master calendar; a catch-up batch always has its own dates.' using errcode = '22023';
 end if;
 select * into g from public.cohort_groups where id = b.group_id;
 if b.own_calendar = p_own then return jsonb_build_object('batchId', b.id, 'ownCalendar', p_own, 'changed', false); end if;
 perform set_config('lms.master_sync', 'on', true);
 if p_own then
  update public.intake_batches set own_calendar = true, updated_at = now() where id = b.id;
  update public.intake_batch_units set coe_schedule_id = null, voe_schedule_id = null, updated_at = now()
   where batch_id = b.id and (coe_schedule_id is not null or voe_schedule_id is not null);
  get diagnostics v_linked = row_count;
 else
  update public.intake_batches set own_calendar = false, updated_at = now() where id = b.id;
  for u in select x.* from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled' order by x.start_date, x.id loop
   m_id := null;
   if g.calendar = 'coe' then
    select m.id, m.start_date, m.end_date into m_id, m_s, m_e from public.course_coe_units m
     where m.course_id = g.course_id and m.unit_id = u.unit_id and (u.cycle is null or m.cycle is not distinct from u.cycle)
       and not exists (select 1 from public.intake_batch_units y where y.batch_id = b.id and y.status <> 'cancelled' and y.coe_schedule_id = m.id)
     order by (m.cycle is not distinct from u.cycle) desc, abs(m.start_date - u.start_date), m.id limit 1;
   else
    select m.id, m.start_date, m.end_date into m_id, m_s, m_e from public.course_voe_units m
     where m.course_id = g.course_id and m.unit_id = u.unit_id and (u.cycle is null or m.cycle is not distinct from u.cycle)
       and not exists (select 1 from public.intake_batch_units y where y.batch_id = b.id and y.status <> 'cancelled' and y.voe_schedule_id = m.id)
     order by (m.cycle is not distinct from u.cycle) desc, abs(m.start_date - u.start_date), m.id limit 1;
   end if;
   if m_id is not null then
    update public.intake_batch_units set
      coe_schedule_id = case when g.calendar = 'coe' then m_id else coe_schedule_id end,
      voe_schedule_id = case when g.calendar = 'voe' then m_id else voe_schedule_id end,
      start_date = case when u.start_date > v_today and m_s > v_today then m_s else start_date end,
      end_date = case when u.start_date > v_today and m_s > v_today then m_e else end_date end,
      updated_at = now()
     where id = u.id;
    v_linked := v_linked + 1;
    if u.start_date > v_today and m_s > v_today and (m_s <> u.start_date or m_e <> u.end_date) then v_moved := v_moved + 1; end if;
   elsif u.start_date > v_today and not exists (select 1 from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended')) then
    update public.intake_batch_units set status = 'cancelled', updated_at = now() where id = u.id;
    v_out := v_out + 1;
   end if;
  end loop;
  if public.cohort_week_intake(g.course_id, g.calendar) is not null then
   v_made := public.regular_batch_rebuild(b.id, v_today + 1, '[]'::jsonb);
  end if;
  perform public.batch_dates_from_units(b.id);
 end if;
 perform public.lms_audit('batch_calendar_changed', 'intake_batch', b.id::text, null, jsonb_build_object('ownCalendar', b.own_calendar),
   jsonb_build_object('ownCalendar', p_own, 'linked', v_linked, 'moved', v_moved, 'takenOut', v_out, 'classes', v_made));
 return jsonb_build_object('batchId', b.id, 'ownCalendar', p_own, 'changed', true, 'linked', v_linked, 'moved', v_moved, 'takenOut', v_out, 'classes', v_made);
end $$;
revoke all on function public.batch_calendar_choose(uuid, boolean) from public, anon;
grant execute on function public.batch_calendar_choose(uuid, boolean) to authenticated;

-- An own-calendar Regular batch: change one unit's dates; its classes are laid out again from tomorrow from the course week.
create or replace function public.batch_unit_dates(p_unit_batch uuid, p_start date, p_end date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.intake_batch_units; b public.intake_batches; g public.cohort_groups; v_today date := public.course_intake_today(); v_held date; v_made integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s dates.' using errcode = '42501'; end if;
 select * into u from public.intake_batch_units where id = p_unit_batch for update;
 select * into b from public.intake_batches where id = u.batch_id;
 if u.id is null or b.id is null or b.archived_at is not null then raise exception 'Unit not found.' using errcode = 'P0002'; end if;
 if b.cohort_type <> 'regular' or not b.own_calendar then
  raise exception 'This batch follows the master calendar: change the master calendar, or give the batch its own calendar first.' using errcode = '22023';
 end if;
 if u.status = 'cancelled' then raise exception 'This unit was taken out of the batch.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = b.group_id;
 if g.id is null or public.cohort_week_intake(g.course_id, g.calendar) is null then
  raise exception 'The course has no booked week: book it in the course setup first.' using errcode = '22023';
 end if;
 if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose the start date and an end date on or after it.' using errcode = '22023'; end if;
 if p_end > p_start + 366 then raise exception 'A unit runs for a year at most.' using errcode = '22023'; end if;
 select min(s.session_date) into v_held from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date <= v_today;
 if v_held is not null and p_start > v_held then
  raise exception 'Classes were already held from %: the start can''t be after that.', to_char(v_held, 'DD Mon YYYY') using errcode = '22023';
 end if;
 if v_held is null and p_start < v_today and p_start <> u.start_date then raise exception 'The start date can''t be in the past.' using errcode = '22023'; end if;
 if p_end < v_today then raise exception 'The end date can''t be in the past.' using errcode = '22023'; end if;
 update public.intake_batch_units set start_date = p_start, end_date = p_end, updated_at = now() where id = u.id;
 v_made := public.regular_batch_rebuild(b.id, v_today + 1, '[]'::jsonb);
 perform public.batch_dates_from_units(b.id);
 perform public.lms_audit('batch_unit_dates_changed', 'intake_batch', b.id::text, null, jsonb_build_object('unitBatch', u.id, 'start', u.start_date, 'end', u.end_date),
   jsonb_build_object('unitBatch', u.id, 'start', p_start, 'end', p_end, 'classes', v_made));
 return jsonb_build_object('unitBatchId', u.id, 'start', p_start, 'end', p_end, 'classes', v_made,
   'sessions', (select count(*) from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled'));
end $$;
revoke all on function public.batch_unit_dates(uuid, date, date) from public, anon;
grant execute on function public.batch_unit_dates(uuid, date, date) to authenticated;
