-- BACKUP-CLASSES (owner 2026-12-14: "lets ask here for backup hrs when needed"; "when we are taking hrs for room and trainer we ask for
-- backup class hrs so no issue and we settle down those hrs"): when a new batch's weekly class times leave a unit short of its hours inside
-- its dates (a public holiday on a class day), Add to batch asks for backup classes for that unit (a day inside its dates, a block, trainer
-- and room) and saves them with the batch: placement_save_backup(..., p_backup) passes them to batch_lay_classes, which adds them as
-- one-off (hand-made) classes of that unit before laying the weekly classes, so their hours count and the unit is no longer short.
-- rule-policy: technical backup-classes 2026-12-14 owner (BACKUP-CLASSES): backup classes given at placement count toward a unit's hours; no configurable value.

do $$
declare v_def text; v_anchor text := E'   and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = c.unit_batch_id and a.class_date = c.session_date);\n';
begin
  v_def := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
  if md5(v_def) <> 'f2b26c645188d2c06bac78d0ca402f85' then
    raise exception 'batch_lay_classes changed since this migration was written: re-read it first.';
  end if;
  if position(v_anchor in v_def) = 0 then raise exception 'batch_lay_classes: anchor not found.'; end if;
  v_def := replace(v_def, v_anchor, v_anchor ||
E' -- BACKUP-CLASSES: backup classes given at placement (lms.backup_classes) are added as one-off classes of their unit first, so they count\n' ||
E' insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual)\n' ||
E'  select (x->>''date'')::date, (x->>''start'')::time, (x->>''end'')::time, ''theory'', u.unit_id, ''scheduled'', nullif(x->>''roomId'', '''')::uuid,\n' ||
E'         nullif(x->>''trainerId'', '''')::uuid, b.id, u.id, b.intake_id, true\n' ||
E'    from jsonb_array_elements(coalesce(nullif(current_setting(''lms.backup_classes'', true), ''''), ''[]'')::jsonb) x\n' ||
E'    join public.intake_batch_units u on u.batch_id = b.id and u.status <> ''cancelled''\n' ||
E'    join public.cms_course_units cu on cu.id = u.unit_id and cu.code = x->>''code''\n' ||
E'   where (x->>''date'')::date between u.start_date and u.end_date and (x->>''date'')::date >= v_from\n' ||
E'     and not exists (select 1 from public.class_sessions o where o.unit_batch_id = u.id and o.session_date = (x->>''date'')::date and o.start_time = (x->>''start'')::time);\n');
  execute v_def;
end $$;

/**
 * Add to batch with backup classes: as placement_save, plus p_backup [{code, date, start, end, trainerId, roomId}], one-off classes of a
 * unit of the batch made for this student. Each is checked (a time of at most 8 hours, not on a public holiday / break day of the course,
 * a trainer and room of the course) and laid with the batch's classes.
 */
create or replace function public.placement_save_backup(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null,
  p_regular_room uuid default null, p_regular_trainer uuid default null, p_reason text default null, p_override_reason text default null,
  p_regular_week jsonb default null, p_prereq_week jsonb default null, p_backup jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare g public.cohort_groups; x jsonb; d date; s time; e time; v jsonb;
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
  perform set_config('lms.backup_classes', '', true);
  return v;
end $$;
revoke all on function public.placement_save_backup(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.placement_save_backup(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) to authenticated;

/**
 * Backup hours check (the Add to batch step "Backup hours"): a trial run of placement_save_backup with the same choices, undone at once,
 * that lists every unit the weekly class times leave short (PreReq and Regular): {short: [{type, code, hours, from, to, offDays}], error}.
 * The classes are laid leniently in the trial (a short unit is recorded, not refused) so every short unit shows at once.
 */
create or replace function public.placement_hours_check(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null,
  p_regular_batch uuid default null, p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null,
  p_regular_room uuid default null, p_regular_trainer uuid default null, p_reason text default null, p_override_reason text default null,
  p_regular_week jsonb default null, p_prereq_week jsonb default null, p_backup jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'public', 'hr' as $$
declare v_rows jsonb := '[]'::jsonb; v_err text; g public.cohort_groups;
begin
  if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
  select * into g from public.cohort_groups where id = p_group;
  begin
    perform set_config('lms.lay_lenient', 'on', true);
    perform public.placement_save_backup(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch, p_prereq_room, p_prereq_trainer,
      p_regular_room, p_regular_trainer, p_reason, p_override_reason, p_regular_week, p_prereq_week, p_backup);
    select coalesce(jsonb_agg(distinct jsonb_build_object('type', coalesce(b.cohort_type, 'regular'), 'reason', l.reason)), '[]'::jsonb) into v_rows
      from public.lms_audit_log l left join public.intake_batches b on b.id::text = l.entity_id
     where l.action = 'batch_hours_short' and l.at = now();
    raise exception 'PLACEMENT_HOURS_TRIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm <> 'PLACEMENT_HOURS_TRIAL' then v_err := sqlerrm; end if;
  end;
  return jsonb_build_object('error', v_err, 'short', coalesce((
    select jsonb_agg(jsonb_build_object('type', r->>'type', 'code', m[1], 'hours', m[2]::numeric,
             'from', to_date(m[3], 'DD Mon YYYY'), 'to', to_date(m[4], 'DD Mon YYYY'),
             'offDays', to_jsonb(coalesce(public.course_off_days(g.course_id, to_date(m[3], 'DD Mon YYYY'), to_date(m[4], 'DD Mon YYYY')), '{}'::date[]))))
      from jsonb_array_elements(v_rows) r, regexp_matches(r->>'reason', '([A-Za-z0-9]+) is ([0-9.]+) hours short \((\d{2} \w{3} \d{4}) – (\d{2} \w{3} \d{4})\)', 'g') m), '[]'::jsonb));
end $$;
revoke all on function public.placement_hours_check(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.placement_hours_check(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, jsonb) to authenticated;
