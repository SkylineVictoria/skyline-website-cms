-- AXCELERATE-MASTER-ONCE (owner 2026-11-29: "when a student syncs, a course that is not there is created with its units; then create the
-- master timetable with the start date 2 years back (rolling calendar), CoE and VoE, only once, so future students in this course follow
-- the same; each batch takes its start and end from aXcelerate and matches the master for its units; breaks from aXcelerate; daily
-- timetable; the Qualification matches the student's aXcelerate data").
--   * axcelerate_course_calendars: the calendars start at least 2 years back (cycles before aXcelerate's class until one starts 24 months
--     ago or earlier; was 12), 10 cycles, CoE and VoE, and are built ONCE per course: when the course already has both calendars from an
--     import, a later class or student only gets its batch (aXcelerate's dates, the cycle batches sync) and the master stays as it is.
--     A deleted course (calendars gone) is built again on its next import. Setting axcelerate.rebuild_calendars = 'on' rebuilds (this
--     migration's existing data only).
--   * axcelerate_import_class: a class whose aXcelerate name says VoE or CoE ("CPC30220 NOV 2025 TO DEC 2026_VoE") is imported with that
--     study load; otherwise the course's CRICOS code decides as before (the _VoE class of a CRICOS course was imported as CoE).
-- Existing data: each imported course's calendars are built again once, 2 years back.
begin;

do $$
declare d text := pg_get_functiondef('public.axcelerate_course_calendars(uuid, uuid, uuid, text, text, jsonb)'::regprocedure); a text;
begin
  -- rule-policy: technical axcelerate-master-once 2026-11-29 owner (AXCELERATE-MASTER-ONCE): imported calendars start 2 years back and are built once per course; fixed, no configurable value.
  a := 'while v_c1 > (v_today - interval ''12 months'')::date and k < 9 loop';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_course_calendars: cycles-back anchor not found once'; end if;
  d := replace(d, a, 'while v_c1 > (v_today - interval ''24 months'')::date and k < 9 loop');
  a := '  if l.id is not null then
    select updated_at, updated_by into t from public.course_coe_timetables where course_id = p_course;';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_course_calendars: once anchor not found once'; end if;
  d := replace(d, a, '  -- Built once per course (AXCELERATE-MASTER-ONCE): later classes and students follow the master the first import made.
  if coalesce(current_setting(''axcelerate.rebuild_calendars'', true), '''') <> ''on''
     and exists (select 1 from public.course_voe_units where course_id = p_course)
     and exists (select 1 from public.course_coe_units where course_id = p_course) then
    perform public.axcelerate_cycle_batches_sync(p_connection, p_course);
    return null;
  end if;
' || a);
  execute d;
end $$;

do $$
declare d text := pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure); a text;
begin
  a := '  v_load := coalesce(v_load, ''voe'');';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_class: load anchor not found once'; end if;
  -- rule-policy: technical axcelerate-master-once 2026-11-29 owner (AXCELERATE-MASTER-ONCE): the aXcelerate class name's VoE / CoE decides the study load; fixed, no configurable value.
  d := replace(d, a, a || '
  -- The class''s own name says VoE or CoE in aXcelerate (AXCELERATE-MASTER-ONCE).
  if upper(coalesce(p_rec->>''NAME'', '''')) ~ ''(^|[^A-Z])VOE([^A-Z]|$)'' then v_load := ''voe'';
  elsif upper(coalesce(p_rec->>''NAME'', '''')) ~ ''(^|[^A-Z])COE([^A-Z]|$)'' then v_load := ''coe''; end if;');
  execute d;
end $$;

-- Existing data: each imported course's calendars once more, 2 years back.
do $$
declare r record;
begin
  perform set_config('axcelerate.rebuild_calendars', 'on', true);
  for r in select distinct on (l.target_id) l.connection_id, l.target_id as course_id, l.raw->>'class' as class, l.raw->'units' as units
             from public.axcelerate_links l
            where l.entity = 'master' and l.axcelerate_id like 'all:%' and jsonb_typeof(l.raw->'units') = 'array'
              and exists (select 1 from public.cms_courses c where c.id = l.target_id)
            order by l.target_id, l.last_imported_at desc loop
    perform public.axcelerate_course_calendars(r.connection_id, null, null, r.course_id, r.class, r.units);
  end loop;
  perform set_config('axcelerate.rebuild_calendars', '', true);
end $$;

commit;
