-- PREREQ-BACKUP-RULE (owner 2026-12-14, on the Backup hours step: "Remove room and trainer and in backup give me same view as other prereq
-- and regular weekly and ask for apply this for all upcoming holiday weeks or one at time"; "Make sure it happens for if one day is missing
-- 2 day or 3 days ... and let this batch run as long as there is student in it since it's inheriting master calendar"):
-- (owner, next message: "Ask same for regular batch also": the same slots for a Regular batch.)
-- (owner, then: "Allow backup with two option adding day or extra hrs".)
-- 1. intake_batches.backup_rule: how a PreReq or Regular batch makes up a holiday week, either
--    {how: 'day', slots: [{weekday 1-7, start, end}]} (add a class on another day: the slots, in the order used) or
--    {how: 'hours', extra: 0.25-4} (extra hours: that many hours more, at most, right after the class on each class day left that week).
--    backup_week_slots(rule, batch, monday) gives the week's candidate slots for either; backup_rule_on(rule) says whether it adds anything.
-- 2. prereq_run_backup_add (called by both ensure functions whenever a PreReq run is made or joined) also fills every week of the run
--    that loses class days to a confirmed public holiday / break: the lost class hours of that week (1, 2 or 3 days, any hours a day) are
--    made up from the slots, in order, on days of that week that are not off days and hold no class of the batch at that time, until the
--    run's units have their hours; a trainer / room clash skips the slot (the next one is tried). The classes are one-off classes of the
--    unit still short (no trainer / room: placement_book books the batch's own, as for the run's other classes), logged
--    backup_class_added with that week's holidays (calendar tag "Backup · <holiday>").
-- 3. Regular: batch_lay_classes (every lay of a Regular batch: a new batch, a master-calendar change, a later cycle) makes up each week's
--    lost class hours of a unit left short from the Regular batch's slots the same way (inside the unit's dates, from the lay's first day),
--    with the batch's room / trainer (batch_pick), before it checks the units' hours.
-- 4. placement_save_backup / placement_hours_check take p_backup_rule {prerequisite: {slots}, regular: {slots}} (a side left out = keep
--    that batch's slots; {slots: []} = clear them); the slots are saved on the batch, so its later runs / lays get their backups on their own.
--    A Regular batch that already exists is laid again (lenient) when its slots change.
-- 5. placement_hours_check: backup = the unit's one-off classes; rules = {prerequisite, regular} slots of the student's batches.
-- Not covered (reported to the owner): a PreReq run already laid before a holiday is confirmed; a week with no free slot (every slot an off
-- day or clashing) stays short and is listed by the check.
-- rule-policy: technical prereq-backup-rule 2026-12-14 owner (PREREQ-BACKUP-RULE): backup slots kept on the batch, used for every holiday week of its runs; no configurable value.

alter table public.intake_batches add column if not exists backup_rule jsonb;
alter table public.intake_batches drop constraint if exists intake_batches_backup_rule_shape;
alter table public.intake_batches add constraint intake_batches_backup_rule_shape
  check (backup_rule is null or (jsonb_typeof(backup_rule) = 'object' and (
    (coalesce(backup_rule->>'how', 'day') = 'day' and jsonb_typeof(backup_rule->'slots') = 'array')
    or (backup_rule->>'how' = 'hours' and jsonb_typeof(backup_rule->'extra') = 'number' and (backup_rule->>'extra')::numeric between 0.25 and 4)))) not valid;
comment on column public.intake_batches.backup_rule is 'PREREQ-BACKUP-RULE: how the batch makes up a holiday week: {how: day, slots: [{weekday, start, end}]} or {how: hours, extra} (not reported).';

-- whether a backup rule adds anything (slots given, or extra hours)
create or replace function public.backup_rule_on(p_rule jsonb) returns boolean language sql immutable as $$
  select p_rule is not null and jsonb_typeof(p_rule) = 'object' and case when p_rule->>'how' = 'hours'
    then coalesce((p_rule->>'extra')::numeric, 0) > 0 else jsonb_array_length(coalesce(p_rule->'slots', '[]'::jsonb)) > 0 end
$$;

-- the candidate backup slots of one Monday-Sunday week: the rule's slots, or (extra hours) one slot right after the batch's last class
-- of each class day that week, as long as the rule's extra hours (not past 23:59); marked extra so the caller trims it to the hours lost
create or replace function public.backup_week_slots(p_rule jsonb, p_batch uuid, p_mon date) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case when p_rule->>'how' = 'hours' then coalesce((
    select jsonb_agg(jsonb_build_object('weekday', extract(isodow from t.d)::int, 'start', t.e, 'end', t.e + make_interval(secs => (p_rule->>'extra')::numeric * 3600), 'extra', true) order by t.d)
      from (select c.session_date d, max(c.end_time) e from public.class_sessions c
             where c.batch_id = p_batch and c.status <> 'cancelled' and not coalesce(c.is_manual, false) and c.session_date between p_mon and p_mon + 6
             group by c.session_date) t
     where t.e <= time '23:59' - make_interval(secs => (p_rule->>'extra')::numeric * 3600)), '[]'::jsonb)
  else coalesce(p_rule->'slots', '[]'::jsonb) end
$$;
revoke all on function public.backup_week_slots(jsonb, uuid, date) from public, anon, authenticated;

/**
 * The backup classes of a PreReq run's units: (1) the ones given at placement (lms.backup_classes), on a day inside the run's
 * Monday-Sunday weeks; (2) PREREQ-BACKUP-RULE: the batch's backup slots (lms.backup_rule, saved on the batch, else the batch's own) for
 * every week of the run that loses class days to a confirmed holiday / break, until the units have their hours. Returns the number added.
 */
create or replace function public.prereq_run_backup_add(p_batch uuid, p_units jsonb) returns integer
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; x jsonb; u jsonb; v_mon date; v_sun date; d date; s time; e time; n integer := 0;
 v_list jsonb := coalesce(nullif(current_setting('lms.backup_classes', true), ''), '[]')::jsonb;
 v_rule_set text := nullif(current_setting('lms.backup_rule_pre', true), ''); v_rule jsonb; v_course text; v_off date[]; v_ids uuid[];
 w date; v_lost numeric; v_need numeric; v_left jsonb := '[]'::jsonb; v_tot numeric; v_k integer; v_id uuid; v_unit jsonb; v_names text; v_h numeric;
begin
  if p_units is null or jsonb_typeof(p_units) <> 'array' or jsonb_array_length(p_units) = 0 then return 0; end if;
  select * into b from public.intake_batches where id = p_batch;
  if b.id is null then return 0; end if;
  select min((y->>'start')::date), max((y->>'end')::date) into v_mon, v_sun from jsonb_array_elements(p_units) y;
  v_mon := v_mon - (extract(isodow from v_mon)::int - 1);
  v_sun := v_sun + (7 - extract(isodow from v_sun)::int);
  if jsonb_typeof(v_list) = 'array' then
    for x in select y from jsonb_array_elements(v_list) y where jsonb_typeof(y) = 'object' loop
      u := (select y from jsonb_array_elements(p_units) y where y->>'code' = x->>'code' limit 1);
      continue when u is null;
      d := (x->>'date')::date; s := (x->>'start')::time; e := (x->>'end')::time;
      if d not between v_mon and v_sun then
        raise exception 'Backup class for % on %: pick a day inside the PreReq run (% – %).', x->>'code', to_char(d, 'Dy DD Mon YYYY'),
          to_char(v_mon, 'Dy DD Mon'), to_char(v_sun, 'Dy DD Mon YYYY') using errcode = '22023';
      end if;
      continue when exists (select 1 from public.class_sessions o where o.unit_batch_id = (u->>'id')::uuid and o.session_date = d and o.start_time = s and o.status <> 'cancelled');
      insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual, resources_manual)
        values (d, s, e, 'theory', u->>'unitId', 'scheduled', nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid, b.id, (u->>'id')::uuid, b.intake_id, true, nullif(x->>'trainerId', '') is not null);
      update public.intake_batch_units set sessions = least(coalesce(sessions, 0) + 1, 1000) where id = (u->>'id')::uuid;
      n := n + 1;
    end loop;
  end if;

  -- PREREQ-BACKUP-RULE: the batch's backup slots for every holiday week of the run
  if v_rule_set is not null then
    v_rule := v_rule_set::jsonb;
    update public.intake_batches set backup_rule = case when not public.backup_rule_on(v_rule) then null else v_rule end where id = b.id;
  else
    v_rule := b.backup_rule;
  end if;
  if not public.backup_rule_on(v_rule) then return n; end if;
  v_ids := array(select (y->>'id')::uuid from jsonb_array_elements(p_units) y);
  select ub.course_id into v_course from public.intake_batch_units ub where ub.id = v_ids[1];
  v_off := coalesce(public.course_off_days(v_course, v_mon, v_sun), '{}'::date[]);
  -- what each unit still needs
  for u in select y from jsonb_array_elements(p_units) y loop
    select coalesce(sum(extract(epoch from (cs.end_time - cs.start_time)) / 3600.0), 0) into v_h
      from public.class_sessions cs where cs.unit_batch_id = (u->>'id')::uuid and cs.status <> 'cancelled';
    v_need := coalesce((u->>'hours')::numeric, 0) - v_h;
    if v_need > 0.0001 then v_left := v_left || jsonb_build_object('u', u, 'need', v_need); end if;
  end loop;
  v_tot := coalesce((select sum((y->>'need')::numeric) from jsonb_array_elements(v_left) y), 0);
  w := v_mon;
  while w <= v_sun and v_tot > 0.0001 loop
    -- class hours this week loses: off days on the run's class weekdays, at that weekday's class hours
    select coalesce(sum(h.hrs), 0), string_agg(distinct h.nm, ', ') into v_lost, v_names from (
      select o.d, (select coalesce(avg(t.dh), 0) from (select c.session_date, sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) dh
                     from public.class_sessions c where c.unit_batch_id = any(v_ids) and not c.is_manual and c.status <> 'cancelled'
                      and extract(isodow from c.session_date) = extract(isodow from o.d) group by c.session_date) t) hrs,
             coalesce((select ph.name from hr.public_holidays ph where ph.holiday_date = o.d and ph.status = 'confirmed' limit 1),
                      (select ab.label from public.academic_breaks ab where o.d between ab.start_date and ab.end_date and (ab.course_id is null or ab.course_id = v_course) limit 1)) nm
        from unnest(v_off) o(d) where o.d between w and w + 6) h where h.hrs > 0;
    v_k := 0;
    for x in select y from jsonb_array_elements(public.backup_week_slots(v_rule, b.id, w)) y loop
      exit when v_lost <= 0.0001 or v_tot <= 0.0001;
      d := w + ((x->>'weekday')::int - 1); s := (x->>'start')::time; e := (x->>'end')::time;
      -- extra hours: only what the week still lacks (in quarter hours)
      if coalesce((x->>'extra')::boolean, false) then e := s + least(e - s, make_interval(secs => ceil(v_lost * 4) / 4 * 3600)); end if;
      continue when d = any(v_off) or d < public.course_intake_today();
      continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = d and o.status <> 'cancelled'
                              and o.start_time < e and o.end_time > s);
      -- the first unit still short
      select y into v_unit from jsonb_array_elements(v_left) y where (y->>'need')::numeric > 0.0001 limit 1;
      exit when v_unit is null;
      begin
        insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual, resources_manual)
          values (d, s, e, 'theory', v_unit->'u'->>'unitId', 'scheduled', null, null, b.id, (v_unit->'u'->>'id')::uuid, b.intake_id, true, false)
          returning id into v_id;
      exception when others then continue;  -- a clash: the next slot is tried
      end;
      update public.intake_batch_units set sessions = least(coalesce(sessions, 0) + 1, 1000) where id = (v_unit->'u'->>'id')::uuid;
      perform public.lms_audit('backup_class_added', 'class', v_id::text, 'Backup hours (the batch''s backup slots)', null,
        jsonb_build_object('code', v_unit->'u'->>'code', 'date', d, 'start', s, 'end', e, 'unitBatch', v_unit->'u'->>'id', 'lost', coalesce(v_names, ''), 'rule', true, 'extra', coalesce((x->>'extra')::boolean, false)));
      v_h := extract(epoch from (e - s)) / 3600.0;
      v_left := (select jsonb_agg(case when y = v_unit then jsonb_set(y, '{need}', to_jsonb((y->>'need')::numeric - v_h)) else y end) from jsonb_array_elements(v_left) y);
      v_lost := v_lost - v_h; v_tot := v_tot - v_h; n := n + 1; v_k := v_k + 1;
    end loop;
    w := w + 7;
  end loop;
  return n;
end $$;
revoke all on function public.prereq_run_backup_add(uuid, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ placement_save_backup / placement_hours_check take the backup slots
drop function if exists public.placement_hours_check(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb);
drop function if exists public.placement_save_backup(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb);

create or replace function public.placement_save_backup(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null,
  p_regular_room uuid default null, p_regular_trainer uuid default null, p_reason text default null, p_override_reason text default null,
  p_regular_week jsonb default null, p_prereq_week jsonb default null, p_backup jsonb default '[]'::jsonb, p_backup_rule jsonb default null) returns jsonb
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare g public.cohort_groups; x jsonb; d date; s time; e time; v jsonb; c record; v_side text; v_regb uuid; v_new jsonb;
begin
  if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
  select * into g from public.cohort_groups where id = p_group;
  if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
  if jsonb_typeof(coalesce(p_backup, '[]'::jsonb)) <> 'array' then raise exception 'Backup classes must be a list.' using errcode = '22023'; end if;
  for x in select y from jsonb_array_elements(coalesce(p_backup, '[]'::jsonb)) y loop
    if coalesce(btrim(x->>'code'), '') = '' then raise exception 'A backup class needs its unit.' using errcode = '22023'; end if;
    begin d := (x->>'date')::date; s := (x->>'start')::time; e := (x->>'end')::time;
    exception when others then raise exception 'Backup class for %: give its day and times.', x->>'code' using errcode = '22023'; end;
    if d is null or s is null or e is null or e <= s or e - s > interval '8 hours' then
      raise exception 'Backup class for %: the end comes after the start, 8 hours at most.', x->>'code' using errcode = '22023';
    end if;
    if d < public.course_intake_today() then raise exception 'Backup class for %: the day is in the past.', x->>'code' using errcode = '22023'; end if;
    if d = any(coalesce(public.course_off_days(g.course_id, d, d), '{}'::date[])) then
      raise exception 'Backup class for % on %: no classes that day (public holiday or break).', x->>'code', to_char(d, 'Dy DD Mon YYYY') using errcode = '23514';
    end if;
    if nullif(x->>'trainerId', '') is null or nullif(x->>'roomId', '') is null then
      raise exception 'Backup class for % on %: pick its trainer and room.', x->>'code', to_char(d, 'Dy DD Mon YYYY') using errcode = '22023';
    end if;
    perform public.batch_pick_check(g.course_id, (x->>'trainerId')::uuid, (x->>'roomId')::uuid, g.capacity);
  end loop;
  -- PREREQ-BACKUP-RULE: the backup slots for every holiday week, per side (kept on the batch for its later runs / lays)
  if p_backup_rule is not null then
    if jsonb_typeof(p_backup_rule) <> 'object' then raise exception 'Backup slots must be given per side.' using errcode = '22023'; end if;
    for v_side in select k from jsonb_object_keys(p_backup_rule) k loop
      if v_side not in ('prerequisite', 'regular') or jsonb_typeof(p_backup_rule->v_side) <> 'object'
         or coalesce(p_backup_rule->v_side->>'how', 'day') not in ('day', 'hours')
         or jsonb_typeof(coalesce(p_backup_rule->v_side->'slots', '[]'::jsonb)) <> 'array' then
        raise exception 'Backup slots must be a list per side (prerequisite, regular).' using errcode = '22023';
      end if;
      if p_backup_rule->v_side->>'how' = 'hours' and (jsonb_typeof(p_backup_rule->v_side->'extra') <> 'number'
         or (p_backup_rule->v_side->>'extra')::numeric not between 0.25 and 4) then
        raise exception 'Extra hours: give 0.25 to 4 hours a class day.' using errcode = '22023';
      end if;
      for x in select y from jsonb_array_elements(coalesce(p_backup_rule->v_side->'slots', '[]'::jsonb)) y loop
        begin s := (x->>'start')::time; e := (x->>'end')::time;
        exception when others then raise exception 'A backup slot needs its day and times.' using errcode = '22023'; end;
        if coalesce((x->>'weekday')::int, 0) not between 1 and 7 or s is null or e is null or e <= s or e - s > interval '8 hours' then
          raise exception 'A backup slot needs a weekday (1-7) and a time of 8 hours at most.' using errcode = '22023';
        end if;
      end loop;
    end loop;
    if p_backup_rule ? 'prerequisite' then perform set_config('lms.backup_rule_pre', (p_backup_rule->'prerequisite')::text, true); end if;
    if p_backup_rule ? 'regular' then perform set_config('lms.backup_rule_reg', (p_backup_rule->'regular')::text, true); end if;
  end if;
  perform set_config('lms.backup_classes', coalesce(p_backup, '[]'::jsonb)::text, true);
  v := public.placement_save(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch, p_prereq_room, p_prereq_trainer,
    p_regular_room, p_regular_trainer, p_reason, p_override_reason, p_regular_week, p_prereq_week);
  -- PREREQ-BACKUP-HOURS: each backup class saved now (PreReq or Regular) is logged with what it makes up for (the calendar's Backup tag)
  for c in select distinct on (cs.id) cs.id, cs.unit_batch_id, y->>'code' code, cs.session_date, cs.start_time, cs.end_time
             from jsonb_array_elements(coalesce(p_backup, '[]'::jsonb)) y
             join public.cms_course_units cu on cu.code = y->>'code'
             join public.class_sessions cs on cs.unit_id = cu.id and cs.session_date = (y->>'date')::date and cs.start_time = (y->>'start')::time
              and cs.is_manual and cs.status <> 'cancelled' and cs.created_at = now() and cs.batch_id is not null loop
    perform public.lms_audit('backup_class_added', 'class', c.id::text, 'Backup hours (Add to batch)', null,
      jsonb_build_object('code', c.code, 'date', c.session_date, 'start', c.start_time, 'end', c.end_time, 'unitBatch', c.unit_batch_id,
        'lost', public.backup_lost_names(c.unit_batch_id)));
  end loop;
  -- PREREQ-BACKUP-RULE: a Regular batch that was not laid now gets its slots and is laid again (lenient: a unit still short is listed)
  -- the student's Regular batch: the one picked, else the one the placement just recorded
  v_regb := coalesce(p_regular_batch, (select nullif(l.after->>'regularBatch', '')::uuid from public.lms_audit_log l
    where l.action = 'placement_saved' and l.entity = 'enrolment' and l.entity_id = v->>'enrolmentId' order by l.id desc limit 1));
  if p_backup_rule ? 'regular' and v_regb is not null then
    v_new := case when not public.backup_rule_on(p_backup_rule->'regular') then null else p_backup_rule->'regular' end;
    if (select ib.backup_rule from public.intake_batches ib where ib.id = v_regb) is distinct from v_new then
      update public.intake_batches set backup_rule = v_new where id = v_regb;
      perform public.batch_lay_classes(v_regb, null, false);
    end if;
  end if;
  perform set_config('lms.backup_classes', '', true);
  perform set_config('lms.backup_rule_pre', '', true);
  perform set_config('lms.backup_rule_reg', '', true);
  return v;
end $$;
revoke all on function public.placement_save_backup(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.placement_save_backup(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb) to authenticated;

create or replace function public.placement_hours_check(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null,
  p_regular_room uuid default null, p_regular_trainer uuid default null, p_reason text default null, p_override_reason text default null,
  p_regular_week jsonb default null, p_prereq_week jsonb default null, p_backup jsonb default '[]'::jsonb, p_backup_rule jsonb default null) returns jsonb
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare v_rows jsonb := '[]'::jsonb; v_err text; g public.cohort_groups; v jsonb; u jsonb; v_mon date; v_sun date; v_got numeric; v_bk numeric; v_need numeric;
 v_pre jsonb := '[]'::jsonb; v_run jsonb; v_units jsonb := '[]'::jsonb; v_rule jsonb; v_rules jsonb;
begin
  if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
  select * into g from public.cohort_groups where id = p_group;
  begin
    perform set_config('lms.lay_lenient', 'on', true);
    v := public.placement_save_backup(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch, p_prereq_room, p_prereq_trainer,
      p_regular_room, p_regular_trainer, p_reason, p_override_reason, p_regular_week, p_prereq_week, p_backup, p_backup_rule);
    select coalesce(jsonb_agg(distinct jsonb_build_object('type', coalesce(b.cohort_type, 'regular'), 'reason', l.reason)), '[]'::jsonb) into v_rows
      from public.lms_audit_log l left join public.intake_batches b on b.id::text = l.entity_id
     where l.action = 'batch_hours_short' and l.at = now();
    -- PREREQ-BACKUP-HOURS: the PreReq run made or joined, unit by unit (read before the trial is undone)
    if jsonb_typeof(v->'run') = 'object' and jsonb_typeof(v->'run'->'units') = 'array' and jsonb_array_length(v->'run'->'units') > 0 then
      select min((y->>'start')::date), max((y->>'end')::date) into v_mon, v_sun from jsonb_array_elements(v->'run'->'units') y;
      v_mon := v_mon - (extract(isodow from v_mon)::int - 1);
      v_sun := v_sun + (7 - extract(isodow from v_sun)::int);
      for u in select y from jsonb_array_elements(v->'run'->'units') y loop
        v_need := coalesce((u->>'hours')::numeric, 0);
        select coalesce(sum(extract(epoch from (cs.end_time - cs.start_time)) / 3600.0), 0) into v_got
          from public.class_sessions cs where cs.unit_batch_id = (u->>'id')::uuid and cs.status <> 'cancelled';
        -- PREREQ-BACKUP-RULE: backup = the one-off classes of the unit (given now or by the batch's backup slots)
        select coalesce(sum(extract(epoch from (cs.end_time - cs.start_time)) / 3600.0), 0) into v_bk
          from public.class_sessions cs where cs.unit_batch_id = (u->>'id')::uuid and cs.status <> 'cancelled' and cs.is_manual;
        v_units := v_units || jsonb_build_object('code', u->>'code', 'need', v_need, 'planned', round(v_got - v_bk, 2), 'backup', round(v_bk, 2));
        if v_got < v_need - 0.0001 then
          v_pre := v_pre || jsonb_build_object('type', 'prerequisite', 'code', u->>'code', 'hours', round(v_need - v_got, 2), 'from', v_mon, 'to', v_sun,
            'offDays', to_jsonb(coalesce(public.course_off_days(g.course_id, v_mon, v_sun), '{}'::date[])));
        end if;
        v_rule := coalesce(v_rule, (select ib.backup_rule from public.intake_batches ib join public.intake_batch_units ub on ub.batch_id = ib.id where ub.id = (u->>'id')::uuid));
      end loop;
      v_run := jsonb_build_object('start', v->'run'->>'start', 'end', v->'run'->>'end', 'from', v_mon, 'to', v_sun,
        'need', (select sum((x->>'need')::numeric) from jsonb_array_elements(v_units) x),
        'planned', (select sum((x->>'planned')::numeric) from jsonb_array_elements(v_units) x),
        'backup', (select sum((x->>'backup')::numeric) from jsonb_array_elements(v_units) x), 'units', v_units, 'rule', v_rule);
    end if;
    v_rules := jsonb_build_object('prerequisite', v_rule,
      'regular', (select ib.backup_rule from public.intake_batches ib where ib.id = coalesce(p_regular_batch, (select nullif(l.after->>'regularBatch', '')::uuid from public.lms_audit_log l
    where l.action = 'placement_saved' and l.entity = 'enrolment' and l.entity_id = v->>'enrolmentId' order by l.id desc limit 1))));
    raise exception 'PLACEMENT_HOURS_TRIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm <> 'PLACEMENT_HOURS_TRIAL' then v_err := sqlerrm; end if;
  end;
  return jsonb_build_object('error', v_err, 'prereqRun', v_run, 'rules', v_rules, 'short', coalesce((
    select jsonb_agg(jsonb_build_object('type', r->>'type', 'code', m[1], 'hours', m[2]::numeric,
             'from', to_date(m[3], 'DD Mon YYYY'), 'to', to_date(m[4], 'DD Mon YYYY'),
             'offDays', to_jsonb(coalesce(public.course_off_days(g.course_id, to_date(m[3], 'DD Mon YYYY'), to_date(m[4], 'DD Mon YYYY')), '{}'::date[]))))
      from jsonb_array_elements(v_rows) r, regexp_matches(r->>'reason', '([A-Za-z0-9]+) is ([0-9.]+) hours short \((\d{2} \w{3} \d{4}) – (\d{2} \w{3} \d{4})\)', 'g') m), '[]'::jsonb) || v_pre);
end $$;
revoke all on function public.placement_hours_check(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.placement_hours_check(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ------------------------------------------------------------------ Regular: batch_lay_classes uses the Regular batch's backup slots
do $$
declare v_def text; v_a2 text := E' -- BACKUP-CLASSES: backup classes given at placement';
 v_anchor text := E' update public.intake_batch_units x set sessions = (select count(*) from public.class_sessions c where c.unit_batch_id = x.id and c.status <> ''cancelled'')\n';
begin
  v_def := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
  if md5(v_def) <> '8c667ef86fca24e83a612a96064ac7e4' then raise exception 'batch_lay_classes changed since this migration was written: re-read it first.'; end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then raise exception 'batch_lay_classes: anchor not found once.'; end if;
  if (length(v_def) - length(replace(v_def, v_a2, ''))) / length(v_a2) <> 1 then raise exception 'batch_lay_classes: backup anchor not found once.'; end if;
  -- PREREQ-BACKUP-RULE (Regular): the backups the slots / extra hours made are laid again with the other planned classes (a changed choice replaces them)
  v_def := replace(v_def, v_a2, $del$ -- PREREQ-BACKUP-RULE (Regular): the future backups made by the batch's backup choice go too; they are made again below
 if not v_prereq then
  delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= v_from and c.status = 'scheduled' and c.is_manual
    and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = c.unit_batch_id and a.class_date = c.session_date)
    and exists (select 1 from public.lms_audit_log l where l.action = 'backup_class_added' and l.entity = 'class' and l.entity_id = c.id::text and l.after->>'rule' = 'true');
 end if;
$del$ || v_a2);
  execute replace(v_def, v_anchor, $patch$ -- PREREQ-BACKUP-RULE (Regular): each week's lost class hours of a unit left short are made up from the batch's backup slots
 declare r_set text := nullif(current_setting('lms.backup_rule_reg', true), ''); r_rule jsonb; r_x jsonb; r_d date; r_s time; r_e time; r_h numeric; r_w date;
   r_lost numeric; r_budget jsonb := '{}'::jsonb; r_id uuid; r_names text; r_wd integer[];
 begin
  if not v_prereq then
   if r_set is not null then
    r_rule := r_set::jsonb;
    update public.intake_batches set backup_rule = case when not public.backup_rule_on(r_rule) then null else r_rule end where id = b.id;
   else
    r_rule := b.backup_rule;
   end if;
  end if;
  if public.backup_rule_on(r_rule) then
   r_wd := array(select distinct t.weekday from public.batch_week_times t where t.batch_id = b.id);
   for i in 1 .. n loop
    continue when v_free[i] or v_left[i] <= 0.01;
    r_w := greatest(v_s[i], v_from); r_w := r_w - (extract(isodow from r_w)::integer - 1);
    while r_w <= v_e[i] and v_left[i] > 0.01 loop
     if not (r_budget ? r_w::text) then
      -- the class hours this week loses: off days on the batch's class weekdays (from the lay's first day)
      select coalesce(sum((select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t
                             where t.batch_id = b.id and t.weekday = extract(isodow from o.d)::integer)), 0)
        into r_lost from unnest(v_off) o(d) where o.d between r_w and r_w + 6 and o.d >= v_from;
      -- less the one-off classes this week already holds (backups kept from an earlier lay)
      r_lost := r_lost - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c
                  where c.batch_id = b.id and c.is_manual and c.status <> 'cancelled' and c.session_date between greatest(r_w, v_from) and r_w + 6), 0);
      r_budget := r_budget || jsonb_build_object(r_w::text, r_lost);
     end if;
     r_lost := (r_budget->>r_w::text)::numeric;
     for r_x in select y from jsonb_array_elements(public.backup_week_slots(r_rule, b.id, r_w)) y loop
      exit when r_lost <= 0.01 or v_left[i] <= 0.01;
      r_d := r_w + ((r_x->>'weekday')::integer - 1); r_s := (r_x->>'start')::time; r_e := (r_x->>'end')::time;
      if coalesce((r_x->>'extra')::boolean, false) then r_e := r_s + least(r_e - r_s, make_interval(secs => ceil(least(r_lost, v_left[i]) * 4) / 4 * 3600)); end if;
      continue when r_d < v_from or r_d < v_s[i] or r_d > v_e[i] or r_d = any(v_off);
      continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = r_d and o.status <> 'cancelled' and o.start_time < r_e and o.end_time > r_s);
      r_h := extract(epoch from (r_e - r_s)) / 3600.0;
      begin
       insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual)
        values (r_d, r_s, r_e, 'theory', v_unit[i], 'scheduled', public.batch_pick('room', b.room_id), public.batch_pick('trainer', b.default_trainer_id), b.id, v_ub[i], b.intake_id, true)
        returning id into r_id;
      exception when others then continue; -- a clash: the next slot is tried
      end;
      select string_agg(distinct coalesce((select ph.name from hr.public_holidays ph where ph.holiday_date = o.d and ph.status = 'confirmed' limit 1),
               (select ab.label from public.academic_breaks ab where o.d between ab.start_date and ab.end_date and (ab.course_id is null or ab.course_id = v_course) limit 1)), ', ')
        into r_names from unnest(v_off) o(d) where o.d between r_w and r_w + 6 and extract(isodow from o.d)::integer = any(r_wd);
      perform public.lms_audit('backup_class_added', 'class', r_id::text, 'Backup hours (the batch''s backup slots)', null,
        jsonb_build_object('code', v_code[i], 'date', r_d, 'start', r_s, 'end', r_e, 'unitBatch', v_ub[i], 'lost', coalesce(r_names, ''), 'rule', true, 'extra', coalesce((r_x->>'extra')::boolean, false)));
      v_left[i] := v_left[i] - r_h; r_lost := r_lost - r_h; v_total := v_total + 1;
     end loop;
     r_budget := jsonb_set(r_budget, array[r_w::text], to_jsonb(r_lost));
     r_w := r_w + 7;
    end loop;
   end loop;
  end if;
 end;
$patch$ || v_anchor);
end $$;
