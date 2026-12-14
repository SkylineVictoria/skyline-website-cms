-- rule-policy: technical continuous-backups 2026-12-14 owner (CONTINUOUS-BATCHES): make up public holiday hours inside each affected teaching week using the batch's saved rule.

create function public.batch_backup_week_units(p_batch uuid, p_from date, p_to date)
returns table(unit_batch uuid, unit_id text, code text, week date, days date[], lost numeric, booked numeric, short numeric)
language sql stable set search_path = public as $$
 -- rule-policy: technical continuous-backups 2026-12-14 owner: calculate the Monday-Sunday shortfall per unit using laid hours and the existing weekly rates.
 with batch as (
   select b.id, b.cohort_type, public.batch_course(b.id) course,
          public.course_weekly_hours(public.batch_course(b.id), public.batch_side(b.id)) rate
     from public.intake_batches b where b.id = p_batch and b.archived_at is null
 ), unit as (
   -- rule-policy: technical continuous-backups 2026-12-14 owner: use the existing CoE or VoE lane hours and only units still on the schedule.
   select u.id, u.unit_id, cu.code, u.start_date, u.end_date, b.course, b.rate, b.cohort_type,
          coalesce(cu.slit_hours, cu.nominal_hours) needed,
          -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
          coalesce(co.hours_week, (select max(r) from unnest(vo.rates) r where r > 0),
            case when b.cohort_type = 'prerequisite' then
              b.rate / greatest(1, round(b.rate / nullif(public.course_weekly_hours(b.course, 'coe'), 0)))
            else b.rate end) unit_rate
     from batch b join public.intake_batch_units u on u.batch_id = b.id
     join public.cms_course_units cu on cu.id = u.unit_id
     left join public.course_coe_units co on co.id = u.coe_schedule_id
     left join public.course_voe_units vo on vo.id = u.voe_schedule_id
    -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
    where u.status <> 'cancelled' and u.start_date <= p_to and u.end_date >= p_from
 ), holidays as (
   -- rule-policy: technical continuous-backups 2026-12-14 owner: term breaks are excluded by course_backup_holidays and stay closed.
   select u.id, h.day, public.week_monday(h.day) mon,
          coalesce(exact.lost, greatest(0, coalesce(t.hours, 0) * least(1, coalesce(u.unit_rate / nullif(u.rate, 0), 1)) - coalesce(exact.kept, 0))) hours
     from unit u
     cross join lateral unnest(public.course_backup_holidays(u.course, greatest(u.start_date, p_from), least(u.end_date, p_to))) h(day)
     cross join lateral (
       select sum(extract(epoch from (w.end_time - w.start_time)) / 3600) hours
         from public.batch_week_times w where w.batch_id = p_batch and w.weekday = extract(isodow from h.day)
     ) t
     cross join lateral (
       -- rule-policy: technical continuous-backups 2026-12-14 owner: use actual cancelled teaching hours when available and deduct classes kept for attendance.
       select sum(extract(epoch from (s.end_time - s.start_time)) / 3600) filter (
                where s.status = 'cancelled' and exists (select 1 from public.lms_audit_log a where a.action = 'class_cancelled_for_holiday' and a.entity_id = s.id::text)) lost,
              -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
              sum(extract(epoch from (s.end_time - s.start_time)) / 3600) filter (where s.status <> 'cancelled') kept
         from public.class_sessions s where s.unit_batch_id = u.id and s.session_date = h.day and not coalesce(s.is_manual, false)
     ) exact
 ), weeks as (
   select h.id, h.mon, array_agg(h.day order by h.day) days, sum(h.hours) lost
     -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
     from holidays h where h.hours > 0 group by h.id, h.mon
 ), totals as (
   -- rule-policy: technical continuous-backups 2026-12-14 owner: count one-off classes only in their unit's holiday week.
   select u.id, u.unit_id, u.code, w.mon, w.days, w.lost, coalesce(s.booked, 0) booked,
          greatest(0, coalesce(u.needed - s.delivered, w.lost)) remaining
     from weeks w join unit u on u.id = w.id
     cross join lateral (
       select coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600), 0) delivered,
              sum(extract(epoch from (c.end_time - c.start_time)) / 3600) filter (
                -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
                where c.is_manual and c.session_date between w.mon and w.mon + 6 and not c.session_date = any(w.days)) booked
         from public.class_sessions c where c.unit_batch_id = u.id and c.status <> 'cancelled'
     ) s
 )
 select t.id, t.unit_id, t.code, t.mon, t.days, round(t.lost, 2), round(t.booked, 2),
        round(greatest(0, least(t.lost - t.booked, t.remaining)), 2)
   from totals t;
$$;
revoke all on function public.batch_backup_week_units(uuid, date, date) from public, anon, authenticated;

create function public.batch_backup_week_audit(p_batch uuid, p_from date, p_to date)
returns void language sql set search_path = public as $$
 -- rule-policy: technical continuous-backups 2026-12-14 owner: keep the existing placement shortage format and record each affected week.
 select public.lms_audit('batch_hours_short', 'intake_batch', p_batch::text,
   format('%s is %s hours short (%s – %s)', w.code, trim_scale(w.short), to_char(w.week, 'DD Mon YYYY'), to_char(w.week + 6, 'DD Mon YYYY')),
   null, jsonb_build_object('week', w.week, 'unitBatch', w.unit_batch, 'hours', w.short))
 from public.batch_backup_week_units(p_batch, public.week_monday(p_from), public.week_monday(p_to) + 6) w
 where w.short > 0;
$$;
revoke all on function public.batch_backup_week_audit(uuid, date, date) from public, anon, authenticated;

create function public.batch_backup_rule_regular_week(p_batch uuid, p_week date)
returns integer language plpgsql set search_path = public as $$
declare b public.intake_batches; slot jsonb; item record; day date; starts time; ends time; room uuid; trainer uuid;
        available numeric; session uuid; made integer := 0;
begin
 select * into strict b from public.intake_batches where id = p_batch;
 if not public.backup_rule_on(b.backup_rule) then return 0; end if;
 for slot in select value from jsonb_array_elements(public.backup_week_slots(b.backup_rule, b.id, p_week)) loop
   day := p_week + (slot->>'weekday')::int - 1;
   starts := (slot->>'start')::time;
   -- rule-policy: technical continuous-backups 2026-12-14 owner: no past classes, classes on off-days, or writes to a reported period.
   continue when day < public.course_intake_today() or day = any(public.course_off_days(public.batch_course(b.id), p_week, p_week + 6))
                 or public.avetmiss_period_locked(day);
   room := coalesce(nullif(slot->>'roomId', '')::uuid, b.room_id);
   -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
   trainer := coalesce(nullif(slot->>'trainerId', '')::uuid, b.default_trainer_id);
   -- rule-policy: technical continuous-backups 2026-12-14 owner: use the batch's slot and cap each booking at this unit's remaining holiday hours.
   for item in
     select w.* from public.batch_backup_week_units(b.id, p_week, p_week + 6) w
     join public.intake_batch_units u on u.id = w.unit_batch
     where w.short > 0 and day between u.start_date and u.end_date order by u.start_date, u.sort, w.code
   loop
     available := least(item.short, extract(epoch from ((slot->>'end')::time - starts)) / 3600);
     continue when available <= 0;
     ends := starts + make_interval(secs => available * 3600);
     -- rule-policy: technical continuous-backups 2026-12-14 owner: skip occupied slots and unavailable resources without bypassing booking guards.
     continue when cardinality(public.batch_class_warnings(null, b.id, item.unit_id, day, starts, ends, room, trainer)) > 0;
     begin
       insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status,
          batch_id, unit_batch_id, intake_id, is_manual, room_id, trainer_id, resources_manual)
       values (day, starts, ends, 'theory', item.unit_id, 'scheduled', b.id, item.unit_batch, b.intake_id, true, room, trainer, true)
       returning id into session;
     exception when exclusion_violation or unique_violation or check_violation then
       continue;
     end;
     -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
     perform public.lms_audit('backup_class_added', 'class', session::text, 'Backup hours (saved batch rule)', null,
       jsonb_build_object('code', item.code, 'date', day, 'start', starts, 'end', ends, 'unitBatch', item.unit_batch,
         -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
         'lost', (select string_agg(distinct h.name, ', ') from hr.public_holidays h where h.holiday_date = any(item.days) and h.status = 'confirmed'),
         'rule', true, 'week', p_week));
     made := made + 1;
     starts := ends;
     exit when starts >= (slot->>'end')::time;
   end loop;
 end loop;
 return made;
end $$;
revoke all on function public.batch_backup_rule_regular_week(uuid, date) from public, anon, authenticated;

-- Use the existing PreReq allocator, with an optional week bound for the holiday trigger.
do $patch$
declare d text := pg_get_functiondef('public.prereq_run_backup_add(uuid,jsonb)'::regprocedure);
        marker text := '  w := v_mon;';
begin
 if strpos(d, marker) = 0 then raise exception 'Re-read prereq_run_backup_add before applying continuous backups.'; end if;
 d := replace(d, marker, $new$
  -- rule-policy: technical continuous-backups 2026-12-14 owner: a holiday edit can only lay backups in the affected week.
  w := coalesce(nullif(current_setting('lms.holiday_backup_week', true), '')::date, v_mon);
  if nullif(current_setting('lms.holiday_backup_week', true), '') is not null then v_sun := w + 6; end if;
$new$);
 d := replace(d, '        v_lost[i] := greatest(least', $new$
        -- rule-policy: technical continuous-backups 2026-12-14 owner: for a holiday edit use the actual lost hours, accounting for attendance.
        if nullif(current_setting('lms.holiday_backup_week', true), '') is not null then
          v_lost[i] := (select coalesce(max(q.short), 0) from public.batch_backup_week_units(b.id, w, w + 6) q where q.unit_batch = v_ub[i]);
          continue;
        end if;
        v_lost[i] := greatest(least$new$);
 d := replace(d, '          continue when d = any(v_off) or d < v_today;', $new$
          -- rule-policy: technical continuous-backups 2026-12-14 owner: holiday edits respect the teaching calendar and locked reporting periods.
          continue when d = any(v_off) or d < v_today or public.avetmiss_period_locked(d);$new$);
 execute d;
end $patch$;

create function public.batch_prereq_backups_from(p_batch uuid, p_from date)
returns integer language plpgsql set search_path = public as $$
declare units jsonb; last_day date; made integer;
begin
 -- rule-policy: technical continuous-backups 2026-12-14 owner: reuse the saved PreReq rule for later runs and rebuilt weeks.
 select jsonb_agg(jsonb_build_object('id', u.id, 'unitId', u.unit_id, 'code', cu.code, 'start', u.start_date,
             'end', u.end_date, 'hours', coalesce(cu.slit_hours, cu.nominal_hours, 0))), max(u.end_date)
   into units, last_day from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
   -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
   where u.batch_id = p_batch and u.status <> 'cancelled' and u.end_date >= p_from;
 if units is null then return 0; end if;
 made := public.prereq_run_backup_add(p_batch, units);
 perform public.batch_backup_week_audit(p_batch, p_from, last_day);
 return made;
end $$;
revoke all on function public.batch_prereq_backups_from(uuid, date) from public, anon, authenticated;

-- Week save, week take, parallel mirror and Regular rebuild all call batch_lay_classes.
-- The two on-demand PreReq run builders already call prereq_run_backup_add directly.
do $patch$
declare d text := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
        -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
        tail text := ' -- a unit that does not get its hours inside its dates';
begin
 if strpos(d, tail) = 0 then raise exception 'Re-read batch_lay_classes before applying continuous backups.'; end if;
 d := replace(d, '      if coalesce((r_x->>''extra'')::boolean, false) then r_e := r_s + least(r_e - r_s, make_interval(secs => ceil(least(r_lost, v_left[i], r_ucap) * 4) / 4 * 3600)); end if;', $new$
      -- rule-policy: technical continuous-backups 2026-12-14 owner: cap a saved slot by the unit's own losses for both backup modes.
      r_e := r_s + least(r_e - r_s, make_interval(secs => least(r_lost, v_left[i], r_ucap) * 3600));$new$);
 d := replace(d, 'case when v_prereq then min(u.start_date) over (partition by coalesce(u.cycle, -1)) else u.start_date end s,', 'u.start_date s,');
 d := replace(d, 'case when v_prereq then max(u.end_date) over (partition by coalesce(u.cycle, -1)) else u.end_date end e,', 'u.end_date e,');
 -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
 d := replace(d, 'if v_prereq then v_pick := i; exit; end if;', 'if v_prereq and v_wk <= public.course_weekly_hours(v_course, ''coe'') then v_pick := i; exit; end if;');
 d := replace(d, tail, $new$
 -- rule-policy: technical continuous-backups 2026-12-14 owner: apply the saved rule after reconstruction and audit shortages per week.
 if v_prereq then
   v_total := v_total + public.batch_prereq_backups_from(b.id, v_from);
   select array_agg(greatest(0, coalesce(cu.slit_hours, cu.nominal_hours, 0) - coalesce(s.hours, 0)) order by q.ord)
     into v_left from unnest(v_ub) with ordinality q(id, ord)
     join public.intake_batch_units u on u.id = q.id join public.cms_course_units cu on cu.id = u.unit_id
     left join lateral (select sum(extract(epoch from (c.end_time - c.start_time)) / 3600) hours
       -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
       from public.class_sessions c where c.unit_batch_id = q.id and c.status <> 'cancelled') s on true;
 else
   perform public.batch_backup_week_audit(b.id, v_from, v_max);
 end if;
 -- a unit that does not get its hours inside its dates$new$);
 execute d;

 d := pg_get_functiondef('public.intake_roll_forward(uuid,date)'::regprocedure);
 if strpos(d, 'for pp in select distinct') = 0 then raise exception 'Re-read intake_roll_forward before applying continuous backups.'; end if;
 -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
 d := replace(d, 's.status <> ''cancelled'' and s.unit_batch_id <> v_ub loop', 's.status <> ''cancelled'' and not s.is_manual and s.unit_batch_id <> v_ub loop');
 d := replace(d, '      where extract(isodow from d)::integer = pp.wd', $new$
      -- rule-policy: technical continuous-backups 2026-12-14 owner: use the same off-day calendar when copying legacy PreReq weeks.
      where extract(isodow from d)::integer = pp.wd and not d::date = any(public.course_off_days(g.course_id, (u->>'start')::date, (u->>'end')::date))$new$);
 d := replace(d, '  update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = pb.id', $new$
  -- rule-policy: technical continuous-backups 2026-12-14 owner: later legacy cycles also inherit the batch's saved backup rule.
  if v_prows > 0 then v_classes := v_classes + public.batch_prereq_backups_from(pb.id, public.course_intake_today()); end if;
  update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = pb.id$new$);
 execute d;
end $patch$;

create function public.batch_reconcile_holiday_week(p_batch uuid, p_week date)
returns void language plpgsql set search_path = public, hr as $$
declare b public.intake_batches; class public.class_sessions; holidays date[]; units jsonb; candidate record;
        old_sync text := coalesce(current_setting('lms.master_sync', true), '');
        -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
        old_reschedule text := coalesce(current_setting('lms.class_reschedule', true), '');
        old_cancel text := coalesce(current_setting('lms.admin_cancel', true), '');
        old_week text := coalesce(current_setting('lms.holiday_backup_week', true), '');
begin
 -- rule-policy: technical continuous-backups 2026-12-14 owner: lock each running batch while reconciling its affected week.
 select * into b from public.intake_batches where id = p_batch and archived_at is null and is_active for update;
 if b.id is null then return; end if;
 -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
 holidays := public.course_backup_holidays(public.batch_course(b.id), p_week, p_week + 6);
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.class_reschedule', 'on', true);
 perform set_config('lms.admin_cancel', 'on', true);
 for class in select c.* from public.class_sessions c where c.batch_id = b.id and c.session_date between p_week and p_week + 6
               order by c.session_date, c.start_time for update
 loop
   -- rule-policy: technical continuous-backups 2026-12-14 owner: preserve attendance anywhere in the batch on that date and respect reporting locks.
   continue when public.avetmiss_period_locked(class.session_date) or exists (
     select 1 from public.lms_attendance_register a
      where a.batch_id = b.id and a.class_date = class.session_date);
   if class.session_date = any(holidays) then
     -- rule-policy: technical continuous-backups 2026-12-14 owner: only unattended scheduled classes are cancelled for a newly confirmed holiday.
     continue when class.status <> 'scheduled';
     update public.class_sessions set status = 'cancelled', updated_at = now() where id = class.id;
     perform public.lms_audit('class_cancelled_for_holiday', 'class', class.id::text, 'Confirmed public holiday', to_jsonb(class),
       jsonb_build_object('batch', b.id, 'week', p_week, 'date', class.session_date));
   -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
   elsif class.status = 'cancelled' and class.session_date >= public.course_intake_today()
     and class.session_date <> all(public.course_off_days(public.batch_course(b.id), p_week, p_week + 6))
     and (select a.action from public.lms_audit_log a where a.entity = 'class' and a.entity_id = class.id::text
            and a.action in ('class_cancelled_for_holiday', 'class_restored_after_holiday', 'class_cancelled') order by a.id desc limit 1)
         = 'class_cancelled_for_holiday' then
     -- rule-policy: technical continuous-backups 2026-12-14 owner: release surplus rule-made backups before restoring the original, in one subtransaction.
     begin
       for candidate in
         select c.* from public.class_sessions c
         -- rule-policy: technical continuous-backups 2026-12-14 owner: Identify only rule-made backup classes of the unit being restored.
         where c.unit_batch_id = class.unit_batch_id and c.status = 'scheduled' and c.is_manual
           and c.session_date between greatest(p_week, public.course_intake_today()) and p_week + 6
           and not public.avetmiss_period_locked(c.session_date)
           -- rule-policy: technical continuous-backups 2026-12-14 owner: keep staff-added backups and every backup date with attendance.
           and exists (select 1 from public.lms_audit_log a where a.action = 'backup_class_added' and a.entity = 'class'
             and a.entity_id = c.id::text and a.after->>'rule' = 'true')
           -- rule-policy: technical continuous-backups 2026-12-14 owner: Preserve every backup date with attendance in the batch.
           and not exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id and a.class_date = c.session_date)
         order by c.session_date desc, c.start_time desc
       loop
         -- rule-policy: technical continuous-backups 2026-12-14 owner: keep the hours booked for other confirmed holidays in this same week.
         continue when exists (select 1 from public.batch_backup_week_units(b.id, p_week, p_week + 6) w
           where w.unit_batch = candidate.unit_batch_id and w.lost > w.booked - extract(epoch from (candidate.end_time - candidate.start_time)) / 3600);
         -- rule-policy: technical continuous-backups 2026-12-14 owner: Record surplus backups as cancelled in the class history.
         update public.class_sessions set status = 'cancelled', updated_at = now() where id = candidate.id;
         perform public.lms_audit('backup_class_withdrawn', 'class', candidate.id::text, 'Public holiday changed', null,
           jsonb_build_object('batch', b.id, 'week', p_week, 'date', candidate.session_date));
       end loop;
       -- rule-policy: technical continuous-backups 2026-12-14 owner: restore a future class only while its original slot and resources remain available.
       if cardinality(public.batch_class_warnings(class.id, b.id, class.unit_id, class.session_date,
                       class.start_time, class.end_time, class.room_id, class.trainer_id)) > 0 then
         raise check_violation using message = 'The original class time is unavailable.';
       end if;
       -- rule-policy: technical continuous-backups 2026-12-14 owner: Keep the original class record when a withdrawn holiday frees its old slot.
       update public.class_sessions set status = 'scheduled', updated_at = now() where id = class.id;
       perform public.lms_audit('class_restored_after_holiday', 'class', class.id::text, 'Public holiday changed', null,
         jsonb_build_object('batch', b.id, 'week', p_week, 'date', class.session_date));
     exception when exclusion_violation or unique_violation or check_violation then
       continue;
     end;
   end if;
 end loop;
 perform set_config('lms.admin_cancel', old_cancel, true);
 perform set_config('lms.class_reschedule', old_reschedule, true);

 -- rule-policy: technical continuous-backups 2026-12-14 owner: use each batch's saved rule, in the affected week only.
 if b.cohort_type = 'prerequisite' and cardinality(holidays) > 0 then
   select jsonb_agg(jsonb_build_object('id', u.id, 'unitId', u.unit_id, 'code', cu.code,
                     'start', u.start_date, 'end', u.end_date, 'hours', coalesce(cu.slit_hours, cu.nominal_hours, 0))) into units
   from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
   -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
   where u.batch_id = b.id and u.status <> 'cancelled' and u.start_date <= p_week + 6 and u.end_date >= p_week;
   perform set_config('lms.holiday_backup_week', p_week::text, true);
   perform public.prereq_run_backup_add(b.id, units);
   perform set_config('lms.holiday_backup_week', old_week, true);
 -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
 elsif b.cohort_type = 'regular' and cardinality(holidays) > 0 then
   perform public.batch_backup_rule_regular_week(b.id, p_week);
 end if;
 update public.intake_batch_units u set sessions =
   -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
   (select count(*) from public.class_sessions c where c.unit_batch_id = u.id and c.status <> 'cancelled')
 where u.batch_id = b.id and u.start_date <= p_week + 6 and u.end_date >= p_week;
 perform public.batch_backup_week_audit(b.id, p_week, p_week + 6);
 perform set_config('lms.master_sync', old_sync, true);
end $$;
revoke all on function public.batch_reconcile_holiday_week(uuid, date) from public, anon, authenticated;

create function hr.public_holiday_schedule_changed()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, hr as $$
declare before_day date; after_day date; affected record;
begin
 -- rule-policy: technical continuous-backups 2026-12-14 owner: re-check the old and new weeks when a public holiday's confirmed teaching-day status changes.
 if tg_op <> 'INSERT' and old.status = 'confirmed' then before_day := old.holiday_date; end if;
 if tg_op <> 'DELETE' and new.status = 'confirmed' then after_day := new.holiday_date; end if;
 if tg_op = 'UPDATE' and before_day is not distinct from after_day
   and old.state is not distinct from new.state and old.is_optional is not distinct from new.is_optional then return null; end if;
 for affected in
   select distinct b.id, w.week
   from (select distinct public.week_monday(d) week from unnest(array[before_day, after_day]) d where d is not null) w
   join public.class_sessions c on c.session_date between w.week and w.week + 6
   join public.intake_batches b on b.id = c.batch_id and b.archived_at is null and b.is_active
   order by b.id, w.week
 loop
   perform public.batch_reconcile_holiday_week(affected.id, affected.week);
 end loop;
 return null;
end $$;
revoke all on function hr.public_holiday_schedule_changed() from public, anon, authenticated;
create trigger public_holiday_schedule_changed
after insert or update or delete on hr.public_holidays
for each row execute function hr.public_holiday_schedule_changed();

create function public.batch_backup_hours(p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public, hr as $$
declare result jsonb;
begin
 -- rule-policy: security continuous-backups 2026-12-14 owner: use the batch drawer's authorization before exposing staff and room details.
 perform public.batch_drawer(p_batch);
 select coalesce(jsonb_agg(jsonb_build_object(
   'unitBatch', w.unit_batch, 'code', w.code, 'week', w.week, 'days', w.days, 'lost', w.lost, 'booked', w.booked, 'short', w.short,
   'suggestedDate', (select min(d::date) from generate_series(
       greatest(w.week, u.start_date, public.course_intake_today()), least(w.week + 6, u.end_date), interval '1 day') d
       -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
       where not d::date = any(public.course_off_days(u.course_id, w.week, w.week + 6))
         and not public.avetmiss_period_locked(d::date)),
   'classes', coalesce(s.classes, '[]'::jsonb)) order by w.week, w.code), '[]'::jsonb) into result
 from public.intake_batches b
 cross join lateral public.batch_backup_week_units(b.id, b.start_date, b.end_date) w
 join public.intake_batch_units u on u.id = w.unit_batch
 left join lateral (
   -- rule-policy: technical continuous-backups 2026-12-14 owner: the backup list comes from one-off sessions and displays their audit tag when it exists.
   select jsonb_agg(jsonb_build_object('id', c.id, 'date', c.session_date, 'start', c.start_time, 'end', c.end_time,
     'trainer', nullif(btrim(concat_ws(' ', t.first_name, t.last_name)), ''), 'room', r.name,
     'reason', public.batch_class_tag(c.id, c.session_date)->>'backup') order by c.session_date, c.start_time) classes
     from public.class_sessions c left join hr.staff_profiles t on t.id = c.trainer_id
     left join public.classrooms r on r.id = c.room_id
     where c.unit_batch_id = w.unit_batch and c.session_date between w.week and w.week + 6 and c.is_manual
       -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
       and c.status <> 'cancelled' and not c.session_date = any(w.days)
 ) s on true
 where b.id = p_batch;
 return result;
end $$;
revoke all on function public.batch_backup_hours(uuid) from public, anon;
grant execute on function public.batch_backup_hours(uuid) to authenticated;

create function public.batch_backup_short_weeks()
returns table(batch_id uuid, name text, week date, code text, short numeric)
language sql stable set search_path = public as $$
 -- rule-policy: technical continuous-backups 2026-12-14 owner: look ahead four weeks and include the current teaching week.
 select b.id, coalesce(b.name, b.code), w.week, w.code, w.short
 from public.intake_batches b
 cross join lateral public.batch_backup_week_units(b.id, public.week_monday(public.course_intake_today()), public.course_intake_today() + 27) w
 where b.archived_at is null and b.is_active and b.end_date >= public.course_intake_today() and w.short > 0;
$$;
revoke all on function public.batch_backup_short_weeks() from public, anon, authenticated;

create table skyline_private.batch_backup_tasks (
  batch_id uuid not null references public.intake_batches(id) on delete cascade,
  name text not null,
  week date not null,
  code text not null,
  short numeric not null,
  primary key (batch_id, week, code)
);
alter table skyline_private.batch_backup_tasks enable row level security;
revoke all on skyline_private.batch_backup_tasks from public, anon, authenticated;

create function public.batch_backup_tasks_scan()
returns void language plpgsql set search_path = public as $$
begin
 lock table skyline_private.batch_backup_tasks in share row exclusive mode;
 delete from skyline_private.batch_backup_tasks;
 insert into skyline_private.batch_backup_tasks
 select w.batch_id, w.name, w.week, w.code, sum(w.short) from public.batch_backup_short_weeks() w group by 1, 2, 3, 4;
end $$;
revoke all on function public.batch_backup_tasks_scan() from public, anon, authenticated;

create function public.lms_backup_tasks()
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare result jsonb;
begin
 -- rule-policy: security continuous-backups 2026-12-14 owner: only batch managers see remediation tasks.
 if not public.batch_admin() then return '[]'::jsonb; end if;
 -- Use live amounts so a booked backup clears its task immediately, including between daily scans.
 select coalesce(jsonb_agg(jsonb_build_object('batchId', w.batch_id, 'name', w.name, 'week', w.week,
          'code', w.code, 'short', w.short) order by w.week, w.name, w.code), '[]'::jsonb) into result
 from (select q.batch_id, coalesce(t.name, q.name) name, q.week, q.code, sum(q.short) short
       from public.batch_backup_short_weeks() q
       left join skyline_private.batch_backup_tasks t on (t.batch_id, t.week, t.code) = (q.batch_id, q.week, q.code)
       group by 1, 2, 3, 4) w;
 return result;
end $$;
revoke all on function public.lms_backup_tasks() from public, anon;
grant execute on function public.lms_backup_tasks() to authenticated;

-- rule-policy: technical continuous-backups 2026-12-14 owner: daily batch backup task scan after Melbourne midnight.
select cron.schedule('lms-backup-short-weeks', '37 14 * * *', 'select public.batch_backup_tasks_scan()');

create function public.batch_holiday_backup_add(p_batch uuid, p_unit_batch uuid, p_week date, p_date date,
  p_start time, p_end time, p_room uuid, p_trainer uuid, p_reason text, p_preview boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, hr as $$
declare b public.intake_batches; u public.intake_batch_units; w record; result jsonb;
begin
 -- rule-policy: security continuous-backups 2026-12-14 owner: the Extra class drawer keeps the batch manager authorization.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can add a backup.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null or not b.is_active then raise exception 'Activate the batch before adding a backup.' using errcode = '22023'; end if;
 select * into u from public.intake_batch_units where id = p_unit_batch and batch_id = b.id;
 -- rule-policy: technical continuous-backups 2026-12-14 owner: a makeup class stays inside the selected holiday week and unit dates and avoids off-days.
 if u.id is null or p_week is distinct from public.week_monday(p_week) or p_date is null or p_week is null
   or p_date not between greatest(p_week, u.start_date, public.course_intake_today()) and least(p_week + 6, u.end_date)
   -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
   or p_date = any(public.course_off_days(u.course_id, p_week, p_week + 6)) then
   raise exception 'Choose a teaching date in this unit''s holiday week.' using errcode = '22023';
 end if;
 -- rule-policy: technical continuous-backups 2026-12-14 owner: a manual backup may make up only the remaining holiday hours.
 select * into w from public.batch_backup_week_units(b.id, p_week, p_week + 6) q where q.unit_batch = u.id;
 if w.short is null or w.short <= 0 or extract(epoch from (p_end - p_start)) / 3600 > w.short + 0.005 then
   -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
   raise exception 'The backup must fit the holiday hours still short for this unit.' using errcode = '22023';
 end if;
 result := public.batch_class_add(b.id, u.id, p_date, p_start, p_end, p_room, p_trainer, p_reason, false, p_preview);
 if (result->>'saved')::boolean then
   perform public.lms_audit('backup_class_added', 'class', result->>'id', p_reason, null,
     jsonb_build_object('code', w.code, 'date', p_date, 'start', p_start, 'end', p_end, 'unitBatch', u.id,
       'week', p_week, 'lost', (select string_agg(distinct h.name, ', ') from hr.public_holidays h
         -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
         where h.holiday_date = any(w.days) and h.status = 'confirmed')));
 end if;
 return result;
end $$;
revoke all on function public.batch_holiday_backup_add(uuid, uuid, date, date, time, time, uuid, uuid, text, boolean) from public, anon;
grant execute on function public.batch_holiday_backup_add(uuid, uuid, date, date, time, time, uuid, uuid, text, boolean) to authenticated;
