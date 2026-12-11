-- WAITING-BATCH-WEEK (owner, 2026-12-11: "we have decided batch why its asking again"): Assign batch's step 1 saved the AUR40226 CoE batch's
-- week (Mon-Fri 13:00-17:00, AALAP NAYAK, Room 8.1), but Add to batch's "Room and trainer" step still found "no trainer free" because it
-- checks the batch's held classes (BATCH-SLEEPS-WITHOUT-STUDENTS), which kept the old imported times (Mon-Fri 07:00-11:00: Room 8.1 closed,
-- the trainer teaching elsewhere). regular_batch_rebuild only looked at live classes: a waiting batch has none, so every old slot was kept
-- empty and no new class was made. Now a waiting batch's held classes come back before the rebuild and are held again at commit with the new
-- week. The three waiting batches whose held classes do not match their saved week (AUR40226 CoE, BSB80120 VoE, CPC30620 CoE) are rebuilt
-- from tomorrow once. No student, enrolment, attendance or result is touched: these batches have no students and their classes are held.
-- rule-policy: technical waiting-batch-week 2026-12-11 owner (WAITING-BATCH-WEEK): a waiting batch's held classes follow its saved week; no configurable value.
CREATE OR REPLACE FUNCTION public.regular_batch_rebuild(p_batch uuid, p_from date, p_old jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; g public.cohort_groups; ub record; w record; v_m integer; v_p integer; v_k integer; v_n integer; v_total integer := 0;
 v_week uuid; v_pstart date; v_slots text[];
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null and cohort_type = 'regular';
 if b.id is null then raise exception 'Regular batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = b.group_id;
 if g.id is null then raise exception 'This batch is not in an intake.' using errcode = '22023'; end if;
 v_week := public.cohort_week_intake(g.course_id, g.calendar);
 if v_week is null then raise exception 'The course has no booked % week.' , upper(g.calendar) using errcode = '22023'; end if;
 -- WAITING-BATCH-WEEK: a batch waiting for its first student keeps its future classes in class_sessions_on_hold, so the rebuild saw no
 -- class, kept every old slot empty and made none. Its held classes from p_from come back first (no room / trainer clash is possible:
 -- batch_sleep released them), the rebuild replaces them with the new week, and class_sessions_wait_hold holds them again at commit.
 if b.waiting_students and coalesce(b.is_active, true) then
  declare v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
  begin
   perform set_config('lms.master_sync', 'on', true);
   perform set_config('lms.bulk_classes', 'on', true);
   insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
    where h.batch_id = b.id and h.session_date >= p_from on conflict do nothing;
   delete from public.class_sessions_on_hold h where h.batch_id = b.id and h.session_date >= p_from;
   perform set_config('lms.master_sync', v_sync, true);
   perform set_config('lms.bulk_classes', v_bulk, true);
  end;
 end if;
 -- slots of the old week that have no class of the batch on a day now stay without one ("day#place in the day")
 with o as (select (x->>'weekday')::integer wd, (x->>'startTime')::time st, (x->>'endTime')::time et,
              (select count(distinct (y->>'startTime')::time) from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) y
                where (y->>'weekday')::integer = (x->>'weekday')::integer and (y->>'startTime')::time < (x->>'startTime')::time) as k
            from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) x)
 select coalesce(array_agg(distinct (d::date)::text || '#' || o.k), '{}') into v_slots
 from generate_series(p_from, coalesce((select max(x.end_date) from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled'), p_from), interval '1 day') d
 join o on o.wd = extract(isodow from d)::integer
 where exists (select 1 from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled' and d::date between x.start_date and x.end_date)
   and not exists (select 1 from public.class_sessions c where c.batch_id = b.id and c.session_date = d::date and c.start_time < o.et and o.st < c.end_time);
 -- the planned classes from p_from on go (hand-changed and cancelled ones stay)
 delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= p_from and c.status = 'scheduled' and not coalesce(c.is_manual, false);
 for ub in select x.id, x.unit_id, x.start_date, x.end_date, coalesce(x.cycle, -1) as cyc, cu.code
   from public.intake_batch_units x join public.cms_course_units cu on cu.id = x.unit_id
   where x.batch_id = b.id and x.status <> 'cancelled' and x.end_date >= p_from order by x.start_date, cu.code loop
  -- the run's cycle: its units take shared days in turn, counted from the cycle's first day
  select min(y.start_date) into v_pstart from public.intake_batch_units y where y.batch_id = b.id and y.status <> 'cancelled' and coalesce(y.cycle, -1) = ub.cyc;
  for w in select distinct on (d.day, d.start_time, d.end_time) d.* from public.cohort_week_days(g.course_id, g.calendar, greatest(ub.start_date, p_from), ub.end_date) d
    order by d.day, d.start_time, d.end_time, d.room_id nulls last loop
   -- a class kept on that day and time (hand-changed, or cancelled with Can't run) keeps its place
   continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = w.day
                           and o.start_time < w.end_time and w.start_time < o.end_time);
   select count(*), count(*) filter (where y.start_date < ub.start_date or (y.start_date = ub.start_date and cy.code < ub.code))
     into v_m, v_p from public.intake_batch_units y join public.cms_course_units cy on cy.id = y.unit_id
     where y.batch_id = b.id and y.status <> 'cancelled' and coalesce(y.cycle, -1) = ub.cyc and w.day between y.start_date and y.end_date;
   v_k := (select count(distinct t2.start_time) from public.intake_class_times t2 where t2.intake_id = v_week
             and t2.weekday = extract(isodow from w.day)::integer and t2.start_time < w.start_time);
   continue when (w.day::text || '#' || v_k) = any(v_slots);
   continue when v_m > 1 and ((w.day - v_pstart) + v_k) % v_m <> v_p;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
    values (w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), ub.unit_id, 'scheduled', w.room_id, w.trainer_id, b.id, ub.id);
   v_total := v_total + 1;
  end loop;
  select count(*) into v_n from public.class_sessions c where c.unit_batch_id = ub.id and c.status <> 'cancelled';
  update public.intake_batch_units set sessions = v_n where id = ub.id;
 end loop;
 return v_total;
end $function$;

-- the waiting batches whose held classes kept an old week
do $do$
declare r record; v_n integer; v_sync text := coalesce(current_setting('lms.master_sync', true), '');
begin
 perform set_config('lms.master_sync', 'on', true);
 for r in
  select b.id from public.intake_batches b join public.cohort_groups g on g.id = b.group_id
   where b.archived_at is null and b.cohort_type = 'regular' and b.waiting_students and coalesce(b.is_active, true) and b.parallel_of is null
     and exists (select 1 from public.class_sessions_on_hold h where h.batch_id = b.id and h.session_date > current_date
       and coalesce(h.session->>'status', '') = 'scheduled' and not coalesce((h.session->>'is_manual')::boolean, false)
       and not exists (select 1 from public.intake_class_times t where t.intake_id = public.cohort_week_intake(g.course_id, g.calendar)
                         and t.weekday = extract(isodow from h.session_date)::integer
                         and t.start_time = (h.session->>'start_time')::time and t.end_time = (h.session->>'end_time')::time))
 loop
  v_n := public.regular_batch_rebuild(r.id, current_date + 1, '[]'::jsonb);
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_week_followed', 'cohort', r.id::text, jsonb_build_object('classes', v_n, 'from', current_date + 1, 'why', 'WAITING-BATCH-WEEK'));
 end loop;
 perform set_config('lms.master_sync', v_sync, true);
end $do$;
