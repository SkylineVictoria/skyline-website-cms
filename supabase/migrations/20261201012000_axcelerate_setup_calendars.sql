-- AXCELERATE-SETUP-CALENDARS (owner, 2026-12-01: "if the user selects to import the master calendar, ask for the CoE master calendar or the
-- VoE master calendar").
-- (1) The answer carries which master calendars to import (CoE, VoE or both); a course the import creates keeps them.
-- (2) axcelerate_import_setup_choice(yes / no, calendars): Yes needs at least one of CoE / VoE.
-- (3) axcelerate_import_course records the chosen calendars with a course it creates.
-- (4) axcelerate_course_calendars builds only the chosen calendars, and only one the course does not have yet; axcelerate_import_class
--     takes the chosen calendar for the class when one was chosen (else the student's calendar, else as before).

-- (1)
alter table public.axcelerate_import_choices add column calendars text[] not null default '{}'
  check (calendars <@ array['coe', 'voe']::text[]);
alter table public.axcelerate_new_courses add column calendars text[] not null default '{}'
  check (calendars <@ array['coe', 'voe']::text[]);

create function public.axcelerate_course_calendars_chosen(p_course text) returns text[]
language sql stable security definer set search_path = public as $$
 select nullif(n.calendars, '{}') from public.axcelerate_new_courses n where n.course_id = p_course and n.import_setup;
$$;
revoke all on function public.axcelerate_course_calendars_chosen(text) from public, anon, authenticated;

-- (2)
drop function public.axcelerate_import_setup_choice(boolean);
create function public.axcelerate_import_setup_choice(p_import boolean, p_calendars text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v text[] := array(select distinct lower(btrim(x)) from unnest(coalesce(p_calendars, '{}')) x where btrim(x) <> '' order by 1);
begin
 if auth.uid() is null or not coalesce(public.axcelerate_import_allowed(), false) then
  raise exception 'You do not have permission to import from aXcelerate.' using errcode = '42501';
 end if;
 if p_import is null then raise exception 'Answer Yes or No.' using errcode = '22023'; end if;
 if not (v <@ array['coe', 'voe']::text[]) then raise exception 'Choose the CoE or the VoE master calendar.' using errcode = '22023'; end if;
 if p_import and cardinality(v) = 0 then raise exception 'Choose the CoE master calendar, the VoE master calendar or both.' using errcode = '22023'; end if;
 if not p_import then v := '{}'; end if;
 insert into public.axcelerate_import_choices(user_id, import_setup, calendars, chosen_at) values (auth.uid(), p_import, v, now())
 on conflict (user_id) do update set import_setup = excluded.import_setup, calendars = excluded.calendars, chosen_at = excluded.chosen_at;
 return jsonb_build_object('importSetup', p_import, 'calendars', to_jsonb(v));
end $$;
revoke all on function public.axcelerate_import_setup_choice(boolean, text[]) from public, anon;
grant execute on function public.axcelerate_import_setup_choice(boolean, text[]) to authenticated;

-- (3), (4)
do $$
declare d text; a text;
begin
  d := pg_get_functiondef('public.axcelerate_import_course(uuid, uuid, uuid, jsonb)'::regprocedure);
  a := E'  insert into public.axcelerate_new_courses(course_id, run_id, actor, import_setup)\n'
    || E'  values (v_id, p_run, p_actor, coalesce((select c.import_setup from public.axcelerate_import_choices c where c.user_id = p_actor), false))\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_course: choice anchor not found once'; end if;
  d := replace(d, a, E'  insert into public.axcelerate_new_courses(course_id, run_id, actor, import_setup, calendars)\n'
    || E'  values (v_id, p_run, p_actor, coalesce((select c.import_setup from public.axcelerate_import_choices c where c.user_id = p_actor), false),\n'
    || E'          coalesce((select c.calendars from public.axcelerate_import_choices c where c.user_id = p_actor and c.import_setup), ''{}''))\n');
  execute d;

  d := pg_get_functiondef('public.axcelerate_course_calendars(uuid, uuid, uuid, text, text, jsonb)'::regprocedure);
  a := E'  if public.axcelerate_run_calendar(p_run) is not null then\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_course_calendars: student anchor not found once'; end if;
  d := replace(d, a, E'  -- AXCELERATE-SETUP-CALENDARS: the calendars the user chose, and only one the course has not got yet\n'
    || E'  if public.axcelerate_course_calendars_chosen(p_course) is not null then\n'
    || E'    v_keep_coe := v_keep_coe or not (''coe'' = any (public.axcelerate_course_calendars_chosen(p_course))) or exists (select 1 from public.course_coe_units where course_id = p_course);\n'
    || E'    v_keep_voe := v_keep_voe or not (''voe'' = any (public.axcelerate_course_calendars_chosen(p_course))) or exists (select 1 from public.course_voe_units where course_id = p_course);\n'
    || E'  elsif public.axcelerate_run_calendar(p_run) is not null then\n');
  execute d;

  d := pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure);
  a := 'v_load := coalesce(public.axcelerate_run_calendar(p_run), v_load);';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_class: load anchor not found once'; end if;
  d := replace(d, a, 'v_load := coalesce((select x[1] from (select public.axcelerate_course_calendars_chosen(p_course) x) y where cardinality(x) = 1), public.axcelerate_run_calendar(p_run), v_load);');
  execute d;
end $$;
