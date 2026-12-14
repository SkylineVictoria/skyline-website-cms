-- BACKUP-EXTRA-STAFF (owner 2026-12-14, on the Backup hours step: "Make logic proper plz without trainer who will be assigned extending hrs
-- show who will be extended"): extra hours (backup_rule {how: hours}) are taught by the trainer, in the room, of the class they extend.
-- 1. backup_week_slots gives each extra-hours slot the trainer and room of that day's last class (trainerId / roomId).
-- 2. prereq_run_backup_add (PreReq) books a slot's trainer / room on its backup (resources_manual, so placement_book keeps them); an added
--    day still gets none here and placement_book books the PreReq batch's own.
-- 3. batch_lay_classes (Regular) uses a slot's trainer / room, else the batch's own (batch_pick), as before.
-- rule-policy: technical backup-extra-staff 2026-12-14 owner (BACKUP-EXTRA-STAFF): the extended class's trainer and room; no configurable value.

create or replace function public.backup_week_slots(p_rule jsonb, p_batch uuid, p_mon date) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case when p_rule->>'how' = 'hours' then coalesce((
    select jsonb_agg(jsonb_build_object('weekday', extract(isodow from t.d)::int, 'start', t.e, 'end', t.e + make_interval(secs => (p_rule->>'extra')::numeric * 3600), 'extra', true,
             'trainerId', t.trainer_id, 'roomId', t.room_id) order by t.d)
      from (select distinct on (c.session_date) c.session_date d, c.end_time e, c.trainer_id, c.room_id from public.class_sessions c
             where c.batch_id = p_batch and c.status <> 'cancelled' and not coalesce(c.is_manual, false) and c.session_date between p_mon and p_mon + 6
             order by c.session_date, c.end_time desc) t
     where t.e <= time '23:59' - make_interval(secs => (p_rule->>'extra')::numeric * 3600)), '[]'::jsonb)
  else coalesce(p_rule->'slots', '[]'::jsonb) end
$$;
revoke all on function public.backup_week_slots(jsonb, uuid, date) from public, anon, authenticated;

do $$
declare v_def text; v_old text; v_new text;
begin
  -- PreReq: the slot's trainer / room on its backup
  v_def := pg_get_functiondef('public.prereq_run_backup_add(uuid,jsonb)'::regprocedure);
  if md5(v_def) <> '818255a62142b8d30d01583273d87aa9' then raise exception 'prereq_run_backup_add changed since this migration was written: re-read it first.'; end if;
  v_old := $o$values (d, s, e, 'theory', v_unit->'u'->>'unitId', 'scheduled', null, null, b.id, (v_unit->'u'->>'id')::uuid, b.intake_id, true, false)$o$;
  v_new := $n$values (d, s, e, 'theory', v_unit->'u'->>'unitId', 'scheduled', nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid, b.id, (v_unit->'u'->>'id')::uuid, b.intake_id, true,
                  nullif(x->>'trainerId', '') is not null and nullif(x->>'roomId', '') is not null) -- BACKUP-EXTRA-STAFF: extra hours keep the extended class's trainer / room$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'prereq_run_backup_add: insert not found once.'; end if;
  execute replace(v_def, v_old, v_new);

  -- Regular: the slot's trainer / room, else the batch's own
  v_def := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
  if md5(v_def) <> 'e506e952b65df27438bc02e753ddebeb' then raise exception 'batch_lay_classes changed since this migration was written: re-read it first.'; end if;
  v_old := $o$values (r_d, r_s, r_e, 'theory', v_unit[i], 'scheduled', public.batch_pick('room', b.room_id), public.batch_pick('trainer', b.default_trainer_id), b.id, v_ub[i], b.intake_id, true)$o$;
  v_new := $n$values (r_d, r_s, r_e, 'theory', v_unit[i], 'scheduled', coalesce(nullif(r_x->>'roomId', '')::uuid, public.batch_pick('room', b.room_id)),
                coalesce(nullif(r_x->>'trainerId', '')::uuid, public.batch_pick('trainer', b.default_trainer_id)), b.id, v_ub[i], b.intake_id, true) -- BACKUP-EXTRA-STAFF$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'batch_lay_classes: insert not found once.'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
