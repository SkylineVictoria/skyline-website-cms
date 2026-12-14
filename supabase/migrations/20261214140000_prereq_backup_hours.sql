-- PREREQ-BACKUP-HOURS (owner 2026-12-14, bug on hosted, AUR30620 CoE: "Backup hours never shows for PreReq batches"): a PreReq run is
-- laid by prereq_run_ensure_core / prereq_run_ensure_from_core (they insert the run's classes themselves), never by batch_lay_classes, so
-- placement_hours_check found no short PreReq unit and the backup classes (lms.backup_classes) were never added to PreReq units. Run before
-- Mon 15 Feb 2027 (Mon 25 Jan - Fri 12 Feb, Mon-Fri 09:00-13:00, Tue 26 Jan Australia Day off): AURETH011 20 h, AURETH017 20 h,
-- AURETH101 16 h = 56 h of 60 h, and no Backup hours step.
-- 1. placement_hours_check also lists the short units of the PreReq run the placement makes or joins (classes laid vs the unit's SLIT /
--    nominal hours), with the run's Monday-Sunday weeks as the days to pick from and their off days, and returns the run's hours
--    (prereqRun: need, the classes the weekly times give, the backup hours) for Confirm.
-- 2. The run's backup classes are added as one-off classes of their PreReq unit when the run is made or joined (prereq_run_backup_add,
--    called by both ensure functions), on a day inside the run's Monday-Sunday weeks, so their hours count. placement_save_backup checks
--    each (not an off day, 8 h at most, course trainer / room); class_sessions_no_clash refuses a busy trainer or room.
-- 3. A backup class keeps its own trainer and room: placement_book and batch_day_staff_apply leave the classes given as backups alone
--    (also the Regular ones from BACKUP-CLASSES, which placement_book used to re-book with the batch's room / trainer).
-- 4. Each backup class saved is logged (backup_class_added, with the holidays / breaks it makes up for) and batch_class_tag returns it as
--    tag.backup, so the batch calendar shows "Backup · Australia Day".
-- The PreReq run's dates (prereq_run_plan) do not change: a run students are already in is never moved by a backup.
-- rule-policy: technical prereq-backup-hours 2026-12-14 owner (PREREQ-BACKUP-HOURS): backup classes of a PreReq run lie inside its Monday-Sunday weeks and count toward their unit's hours; no configurable value.

-- ------------------------------------------------------------------ the classes given as backups in this placement
/** True when the class (unit, day, start) is one of the backup classes given to this placement (lms.backup_classes). */
create or replace function public.backup_class_given(p_unit text, p_date date, p_start time) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from jsonb_array_elements(coalesce(nullif(current_setting('lms.backup_classes', true), ''), '[]')::jsonb) x
                  join public.cms_course_units cu on cu.code = x->>'code'
                 where jsonb_typeof(x) = 'object' and cu.id = p_unit and (x->>'date')::date = p_date and (x->>'start')::time = p_start);
$$;
revoke all on function public.backup_class_given(text, date, time) from public, anon;
grant execute on function public.backup_class_given(text, date, time) to authenticated;

/**
 * The backup classes (lms.backup_classes) of a PreReq run's units, added as one-off classes of the unit (its own trainer and room) on a
 * day inside the run's Monday-Sunday weeks. p_units: the run's units as prereq_run_ensure returns them ({id, unitId, code, start, end}).
 * A class already there (same unit, day and start) is not added twice. Returns the number added.
 */
create or replace function public.prereq_run_backup_add(p_batch uuid, p_units jsonb) returns integer
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; x jsonb; u jsonb; v_mon date; v_sun date; d date; s time; e time; n integer := 0;
 v_list jsonb := coalesce(nullif(current_setting('lms.backup_classes', true), ''), '[]')::jsonb;
begin
  if jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) = 0 or p_units is null or jsonb_typeof(p_units) <> 'array' or jsonb_array_length(p_units) = 0 then
    return 0;
  end if;
  select * into b from public.intake_batches where id = p_batch;
  if b.id is null then return 0; end if;
  select min((y->>'start')::date), max((y->>'end')::date) into v_mon, v_sun from jsonb_array_elements(p_units) y;
  v_mon := v_mon - (extract(isodow from v_mon)::int - 1);
  v_sun := v_sun + (7 - extract(isodow from v_sun)::int);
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
      values (d, s, e, 'theory', u->>'unitId', 'scheduled', nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid, b.id, (u->>'id')::uuid, b.intake_id, true, true);
    update public.intake_batch_units set sessions = least(coalesce(sessions, 0) + 1, 1000) where id = (u->>'id')::uuid;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.prereq_run_backup_add(uuid, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ 2. both ensure functions add the run's backup classes
do $$
declare f record; v_def text; v_anchor text := E' if v_made > 0 then\n';
begin
  for f in select * from (values ('public.prereq_run_ensure_core(uuid,date)', '24bf9822e9eeab89c87671dae4ef7620'),
                                 ('public.prereq_run_ensure_from_core(uuid,date)', '09881c45f5e30a5b032092bff7a8f4fc')) t(fn, md) loop
    v_def := pg_get_functiondef(f.fn::regprocedure);
    if md5(v_def) <> f.md then raise exception '% changed since this migration was written: re-read it first.', f.fn; end if;
    if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then raise exception '%: anchor not found once.', f.fn; end if;
    execute replace(v_def, v_anchor,
      E' -- PREREQ-BACKUP-HOURS: the backup classes given at placement (lms.backup_classes) for this run''s units, so their hours count\n' ||
      E' perform public.prereq_run_backup_add(b.id, v_units);\n' || v_anchor);
  end loop;
end $$;

-- ------------------------------------------------------------------ 3. a backup class keeps its own trainer and room
do $$
declare v_def text;
 a1 text := 'and (p_unit_batches is null or x.unit_batch_id = any (p_unit_batches)) order by x.session_date, x.start_time loop';
 a2 text := E'    and c.start_time = (w->>''startTime'')::time\n';
begin
  v_def := pg_get_functiondef('public.placement_book(uuid,date,date,uuid[],uuid,uuid,uuid,uuid,uuid,text)'::regprocedure);
  if md5(v_def) <> '740d659b03b4dca474d78c0af6efd5a1' then raise exception 'placement_book changed since this migration was written: re-read it first.'; end if;
  if (length(v_def) - length(replace(v_def, a1, ''))) / length(a1) <> 1 then raise exception 'placement_book: anchor not found once.'; end if;
  execute replace(v_def, a1, replace(a1, ' order by', E'\n            and not public.backup_class_given(x.unit_id, x.session_date, x.start_time) -- PREREQ-BACKUP-HOURS: a backup class keeps its own\n            order by'));
  v_def := pg_get_functiondef('public.batch_day_staff_apply(uuid,jsonb)'::regprocedure);
  if md5(v_def) <> '68d91a802fd54cd2447df3faf3b445e8' then raise exception 'batch_day_staff_apply changed since this migration was written: re-read it first.'; end if;
  if (length(v_def) - length(replace(v_def, a2, ''))) / length(a2) <> 1 then raise exception 'batch_day_staff_apply: anchor not found once.'; end if;
  execute replace(v_def, a2, a2 || E'    and not public.backup_class_given(c.unit_id, c.session_date, c.start_time) -- PREREQ-BACKUP-HOURS\n');
end $$;

-- ------------------------------------------------------------------ 4. what a backup class makes up for, and its tag
/** The public holidays / breaks on class days around a unit's classes (a PreReq unit: its run's Monday-Sunday weeks), joined by ", ". */
create or replace function public.backup_lost_names(p_unit_batch uuid) returns text
language sql stable security definer set search_path to 'public', 'hr' as $$
  with ub as (select u.* from public.intake_batch_units u where u.id = p_unit_batch),
  span as (
    select ub.course_id, ub.batch_id,
           case when ub.batch_type = 'prerequisite' then (select min(x.start_date) from public.intake_batch_units x where x.batch_id = ub.batch_id and x.cycle is not distinct from ub.cycle and x.status <> 'cancelled') else ub.start_date end lo,
           case when ub.batch_type = 'prerequisite' then (select max(x.end_date) from public.intake_batch_units x where x.batch_id = ub.batch_id and x.cycle is not distinct from ub.cycle and x.status <> 'cancelled') else ub.end_date end hi,
           ub.batch_type
      from ub),
  wk as (
    select s.course_id, s.batch_id,
           case when s.batch_type = 'prerequisite' then s.lo - (extract(isodow from s.lo)::int - 1) else s.lo end lo,
           case when s.batch_type = 'prerequisite' then s.hi + (7 - extract(isodow from s.hi)::int) else s.hi end hi
      from span s),
  off as (select unnest(public.course_off_days(w.course_id, w.lo, w.hi)) d, w.* from wk w),
  taught as (select distinct extract(isodow from c.session_date)::int wd from public.class_sessions c, wk
              where c.batch_id = wk.batch_id and not c.is_manual and c.status <> 'cancelled')
  select nullif(string_agg(distinct nm, ', '), '') from (
    select h.name nm from off o join hr.public_holidays h on h.holiday_date = o.d and h.status = 'confirmed'
     where extract(isodow from o.d)::int in (select wd from taught)
    union
    select b.label from off o join public.academic_breaks b on o.d between b.start_date and b.end_date and (b.course_id is null or b.course_id = o.course_id)
     where extract(isodow from o.d)::int in (select wd from taught)) n;
$$;
revoke all on function public.backup_lost_names(uuid) from public, anon;
grant execute on function public.backup_lost_names(uuid) to authenticated;

/**
 * Add to batch with backup classes: as placement_save, plus p_backup [{code, date, start, end, trainerId, roomId}], one-off classes of a
 * unit of the batch / PreReq run made for this student. Each is checked (a time of at most 8 hours, not on a public holiday / break day of
 * the course, a trainer and room of the course) and laid with the batch's classes; each one saved is logged (backup_class_added).
 */
create or replace function public.placement_save_backup(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null,
  p_regular_room uuid default null, p_regular_trainer uuid default null, p_reason text default null, p_override_reason text default null,
  p_regular_week jsonb default null, p_prereq_week jsonb default null, p_backup jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare g public.cohort_groups; x jsonb; d date; s time; e time; v jsonb; c record;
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
  perform set_config('lms.backup_classes', '', true);
  return v;
end $$;
revoke all on function public.placement_save_backup(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.placement_save_backup(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) to authenticated;

-- ------------------------------------------------------------------ 1. the Backup hours check lists the PreReq run's short units too
/**
 * Backup hours check (the Add to batch step "Backup hours"): a trial run of placement_save_backup with the same choices, undone at once,
 * that lists every unit left short (PreReq and Regular): {short: [{type, code, hours, from, to, offDays}], prereqRun, error}.
 * Regular units: the classes are laid leniently in the trial (a short unit is recorded, not refused) so every short unit shows at once.
 * PreReq units (PREREQ-BACKUP-HOURS): the run the placement makes or joins, its classes (backups included) against each unit's hours;
 * from / to are the run's Monday-Sunday weeks (a backup class may go on any day of them). prereqRun: {start, end, from, to, need, planned,
 * backup, units: [{code, need, planned, backup}]} (planned = the classes of the weekly times, backup = the backup hours given).
 */
create or replace function public.placement_hours_check(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null,
  p_regular_room uuid default null, p_regular_trainer uuid default null, p_reason text default null, p_override_reason text default null,
  p_regular_week jsonb default null, p_prereq_week jsonb default null, p_backup jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare v_rows jsonb := '[]'::jsonb; v_err text; g public.cohort_groups; v jsonb; u jsonb; v_mon date; v_sun date; v_got numeric; v_bk numeric; v_need numeric;
 v_pre jsonb := '[]'::jsonb; v_run jsonb; v_units jsonb := '[]'::jsonb;
begin
  if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
  select * into g from public.cohort_groups where id = p_group;
  begin
    perform set_config('lms.lay_lenient', 'on', true);
    v := public.placement_save_backup(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch, p_prereq_room, p_prereq_trainer,
      p_regular_room, p_regular_trainer, p_reason, p_override_reason, p_regular_week, p_prereq_week, p_backup);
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
        select coalesce(sum(extract(epoch from ((y->>'end')::time - (y->>'start')::time)) / 3600.0), 0) into v_bk
          from jsonb_array_elements(coalesce(p_backup, '[]'::jsonb)) y where y->>'code' = u->>'code';
        v_bk := least(v_bk, v_got);
        v_units := v_units || jsonb_build_object('code', u->>'code', 'need', v_need, 'planned', round(v_got - v_bk, 2), 'backup', round(v_bk, 2));
        if v_got < v_need - 0.0001 then
          v_pre := v_pre || jsonb_build_object('type', 'prerequisite', 'code', u->>'code', 'hours', round(v_need - v_got, 2), 'from', v_mon, 'to', v_sun,
            'offDays', to_jsonb(coalesce(public.course_off_days(g.course_id, v_mon, v_sun), '{}'::date[])));
        end if;
      end loop;
      v_run := jsonb_build_object('start', v->'run'->>'start', 'end', v->'run'->>'end', 'from', v_mon, 'to', v_sun,
        'need', (select sum((x->>'need')::numeric) from jsonb_array_elements(v_units) x),
        'planned', (select sum((x->>'planned')::numeric) from jsonb_array_elements(v_units) x),
        'backup', (select sum((x->>'backup')::numeric) from jsonb_array_elements(v_units) x), 'units', v_units);
    end if;
    raise exception 'PLACEMENT_HOURS_TRIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm <> 'PLACEMENT_HOURS_TRIAL' then v_err := sqlerrm; end if;
  end;
  return jsonb_build_object('error', v_err, 'prereqRun', v_run, 'short', coalesce((
    select jsonb_agg(jsonb_build_object('type', r->>'type', 'code', m[1], 'hours', m[2]::numeric,
             'from', to_date(m[3], 'DD Mon YYYY'), 'to', to_date(m[4], 'DD Mon YYYY'),
             'offDays', to_jsonb(coalesce(public.course_off_days(g.course_id, to_date(m[3], 'DD Mon YYYY'), to_date(m[4], 'DD Mon YYYY')), '{}'::date[]))))
      from jsonb_array_elements(v_rows) r, regexp_matches(r->>'reason', '([A-Za-z0-9]+) is ([0-9.]+) hours short \((\d{2} \w{3} \d{4}) – (\d{2} \w{3} \d{4})\)', 'g') m), '[]'::jsonb) || v_pre);
end $$;
revoke all on function public.placement_hours_check(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.placement_hours_check(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) to authenticated;

-- ------------------------------------------------------------------ 6. the Backup tag on the batch calendar
create or replace function public.batch_class_tag(p_session uuid, p_date date)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  -- rule-policy: technical batch-class-tags 2026-12-13 owner (BATCH-CLASS-TAGS): tags from the change logs; no configurable value.
  with ch as (
    select l.at, nullif(l.before->>'date', '')::date od, nullif(l.after->>'date', '')::date nd,
           (l.before->>'room') is distinct from (l.after->>'room') rm, (l.before->>'trainer') is distinct from (l.after->>'trainer') tr
      from public.lms_audit_log l
     where l.entity = 'class' and l.entity_id = p_session::text and l.action = 'class_changed'
    union all
    select c.at, nullif(c.old->>'date', '')::date, nullif(c.new->>'date', '')::date,
           c.kind = 'room' or (c.new ? 'roomId' and (c.old->>'roomId') is distinct from (c.new->>'roomId')),
           c.kind = 'trainer' or (c.new ? 'trainerId' and (c.old->>'trainerId') is distinct from (c.new->>'trainerId'))
      from public.class_session_changes c
     where c.session_id = p_session and c.kind in ('moved', 'trainer', 'room')
  )
  select jsonb_build_object(
    'movedFrom', nullif((select x.od from ch x where x.od is not null and x.nd is not null and x.od <> x.nd order by x.at limit 1), p_date),
    'swapped', case when bool_or(rm) and bool_or(tr) then 'both' when bool_or(rm) then 'room' when bool_or(tr) then 'trainer' end,
    -- PREREQ-BACKUP-HOURS: a backup class given at placement, with the holidays / breaks it makes up for ('' when none was found)
    'backup', (select coalesce(l.after->>'lost', '') from public.lms_audit_log l
                where l.entity = 'class' and l.entity_id = p_session::text and l.action = 'backup_class_added' order by l.at desc limit 1))
    from ch;
$function$;
