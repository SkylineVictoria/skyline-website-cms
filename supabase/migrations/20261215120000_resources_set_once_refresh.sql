-- RESOURCES-SET-FAST (owner 2026-12-15: "not allowing me to add nor to change"): a whole-batch room / trainer change (batch_resources_set,
-- one update per class) ran the course trainer / location refresh (ON-WRITE-JOBS course_links_refresh_kick) after every class: 480 classes
-- of R1 (Regular) took over 45 s and the save timed out. The refresh is now deferred while the classes change (lms.links_defer, as
-- regular_batch_create does) and runs once at the end for every course touched (this batch's, and a swapped class's batch's): 2.2 s.
-- rule-policy: technical resources-set-fast 2026-12-15 owner (RESOURCES-SET-FAST): refresh once per save instead of per class; no configurable value.
do $$
declare v_def text;
 v_a text := $o$ select * into b from public.intake_batches where id = p_batch;$o$;
 v_z text := $o$ return jsonb_build_object('classes', v_n, 'sessionIds', to_jsonb(v_ids),$o$;
begin
 v_def := pg_get_functiondef('public.batch_resources_set(uuid, uuid, uuid, text, date, uuid, boolean, text, boolean, boolean)'::regprocedure);
 if md5(v_def) <> 'e94fc30b9dafb5b9d90de2e9ef4f057f' then raise exception 'batch_resources_set changed since this migration was written: re-read it first.'; end if;
 if (length(v_def) - length(replace(v_def, v_a, ''))) / length(v_a) <> 1 then raise exception 'batch_resources_set: start not found once.'; end if;
 if (length(v_def) - length(replace(v_def, v_z, ''))) / length(v_z) <> 1 then raise exception 'batch_resources_set: return not found once.'; end if;
 v_def := replace(v_def, v_a, v_a || E'\n perform set_config(''lms.links_defer'', ''on'', true); -- RESOURCES-SET-FAST: the course lists refresh once, below');
 v_def := replace(v_def, v_z,
  E'perform set_config(''lms.links_defer'', '''', true);\n'
  || E' perform public.course_trainers_refresh(q.c), public.course_locations_refresh(q.c)\n'
  || E'  from (select distinct coalesce(bb.course_id, ci.course_id) c from public.class_sessions cs\n'
  || E'        left join public.intake_batches bb on bb.id = cs.batch_id left join public.course_intakes ci on ci.id = cs.intake_id\n'
  || E'        where cs.id = any (v_ids || array(select (e->>''session'')::uuid from jsonb_array_elements(v_swaps) e))) q where q.c is not null;\n'
  || ' ' || v_z);
 execute v_def;
end $$;
