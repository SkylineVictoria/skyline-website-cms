-- ASSIGN-NEW-OR-EXISTING (owner 2026-12-14: "Give each student two option: do you want to create new batch or assign to existing batch; for new
-- batch current flow is there, and for assign just allow assignment and show the schedule of batch"): the admin may make a new Regular batch for
-- a student even while an existing one has a seat. The screen asks for it with the Regular batch id 00000000-0000-0000-0000-000000000000 ("a new
-- batch") on placement_plan / placement_hours_check / placement_save / placement_save_backup: each entry point turns it into the setting
-- lms.new_regular_batch = on for that call and clears the id, so nothing below ever sees it. Then:
-- 1. placement_plan and placement_save_picked plan / make a new Regular batch (as when every batch is full);
-- 2. group_batch_ensure skips the batch with a free seat (and a deactivated one) and makes the next Regular batch (parallel_batch_add, the
--    week and the trainer / room picked in the current steps).
-- Without the id nothing changes. PreReq batches are not affected.
-- rule-policy: technical assign-new-or-existing 2026-12-14 owner (ASSIGN-NEW-OR-EXISTING): the admin's choice per student; no configurable value.

do $$
declare v_def text; v_old text; v_new text; v_fn text; v_md5 text; v_admin text;
  v_flag constant text := $f$coalesce(current_setting('lms.new_regular_batch', true), '') = 'on'$f$;
begin
  v_admin := $a$if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;$a$;
  -- the four entry points: the "new batch" id becomes the setting, and is cleared
  for v_fn, v_md5 in values
    ('public.placement_plan(uuid,uuid,date,date,uuid,uuid)', 'a5160236b4b7a31241541b848f1f0e4e'),
    ('public.placement_hours_check(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb,jsonb)', 'f3e0a08388a996cbc48e14d8b1f2da7c'),
    ('public.placement_save(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb)', '1ee85769ea9b794b88d98fcb20b9dcdf'),
    ('public.placement_save_backup(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb,jsonb)', 'a5ddcbe3188861a59dbc01be171f330d')
  loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    if md5(v_def) <> v_md5 then raise exception '% changed since this migration was written: re-read it first.', v_fn; end if;
    if (length(v_def) - length(replace(v_def, v_admin, ''))) / length(v_admin) <> 1 then raise exception '%: admin check not found once.', v_fn; end if;
    v_new := v_admin || E'\n if p_regular_batch = ''00000000-0000-0000-0000-000000000000''::uuid then -- ASSIGN-NEW-OR-EXISTING: "a new batch"\n'
      || E'  perform set_config(''lms.new_regular_batch'', ''on'', true); p_regular_batch := null;'
      || case when v_fn like 'public.placement_plan(%' then ' v_reg := null;' else '' end || E'\n end if;';
    execute replace(v_def, v_admin, v_new);
  end loop;

  -- placement_plan / placement_save_picked: a new Regular batch when asked
  for v_fn, v_md5 in values
    ('public.placement_plan(uuid,uuid,date,date,uuid,uuid)', null),
    ('public.placement_save_picked(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text)', 'c21600a891198a38963596fe4498e4ca')
  loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    if v_md5 is not null and md5(v_def) <> v_md5 then raise exception '% changed since this migration was written: re-read it first.', v_fn; end if;
    v_old := 'v_new_reg := v_reg is null and (';
    v_new := 'v_new_reg := ' || v_flag || ' or v_reg is null and (';
    if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '%: v_new_reg not found once.', v_fn; end if;
    execute replace(v_def, v_old, v_new);
  end loop;

  -- group_batch_ensure: no existing Regular batch is reused when a new one is asked for
  v_def := pg_get_functiondef('public.group_batch_ensure(uuid,text,uuid,uuid,date)'::regprocedure);
  if md5(v_def) <> 'cd67632240b50f60081bbd3bf8ec4748' then raise exception 'group_batch_ensure changed since this migration was written: re-read it first.'; end if;
  v_old := $o$if p_type = 'regular' and v_main is not null then v_id := public.batch_with_seat(v_main);$o$;
  v_new := 'if p_type = ''regular'' and v_main is not null then v_id := case when ' || v_flag || ' then null else public.batch_with_seat(v_main) end; -- ASSIGN-NEW-OR-EXISTING';
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'group_batch_ensure: seat lookup not found once.'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := E'if v_id is not null then\n  perform public.batch_set_active(v_id, true);';
  v_new := E'if v_id is not null and not (p_type = ''regular'' and ' || v_flag || E') then\n  perform public.batch_set_active(v_id, true);';
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'group_batch_ensure: bring-back not found once.'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
