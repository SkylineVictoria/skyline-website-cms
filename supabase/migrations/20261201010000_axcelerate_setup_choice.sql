-- AXCELERATE-SETUP-CHOICE (owner, 2026-12-01: "when bringing a student, if the course is not there add the course and its units, and ask the
-- user whether to import the CoE and VoE master calendars with the daily schedule: if yes bring all, if not don't create them and let the user
-- create them manually. If the course and units are there don't overwrite them, don't do anything: we use the available master calendars and
-- daily timing").
-- (1) axcelerate_import_choices: the answer the import dialog asks before an import starts (per user, the latest answer).
--     axcelerate_new_courses: a course the import created, with the answer given when it was created.
-- (2) axcelerate_import_course: a course it creates is recorded with the user's answer (no answer = No).
-- (3) axcelerate_import_unit: units are added only to a course this run created; a course already in Skyline keeps its units (a unit
--     aXcelerate has and the course has not is skipped; the student's result for it shows under Units outside the course).
--     axcelerate_unit_hours: only for a course the import created (a course already in Skyline keeps its unit hours).
-- (4) axcelerate_course_calendars (the CoE / VoE master calendars), axcelerate_batch_timetable and axcelerate_batch_pattern (weekly class
--     times and the classes laid out on them): only for a course the import created with the answer Yes. Otherwise nothing is built and the
--     course's own master calendars and weekly class times are used; aXcelerate's actual class days (attendance) are still imported.
-- (5) axcelerate_import_setup_choice(yes / no): records the answer.
-- Existing data: nothing changes; courses created before this migration count as already in Skyline.

-- (1)
create table public.axcelerate_import_choices (
  user_id uuid primary key,
  import_setup boolean not null,
  chosen_at timestamptz not null default now()
);
create table public.axcelerate_new_courses (
  course_id text primary key references public.cms_courses(id) on delete cascade,
  run_id uuid,
  actor uuid,
  import_setup boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.axcelerate_import_choices enable row level security;
alter table public.axcelerate_new_courses enable row level security;
revoke all on public.axcelerate_import_choices, public.axcelerate_new_courses from anon, authenticated;

create function public.axcelerate_course_is_new(p_course text, p_run uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.axcelerate_new_courses n where n.course_id = p_course and (p_run is null or n.run_id = p_run));
$$;
create function public.axcelerate_course_setup_allowed(p_course text) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.axcelerate_new_courses n where n.course_id = p_course and n.import_setup);
$$;
revoke all on function public.axcelerate_course_is_new(text, uuid) from public, anon, authenticated;
revoke all on function public.axcelerate_course_setup_allowed(text) from public, anon, authenticated;

-- (2) - (4): each function keeps its body; a guard is added (anchors checked once)
do $$
declare d text; a text;
  procedure_guard constant text := E'\nbegin\n';
begin
  -- (2) the course it creates is recorded with the user's answer
  d := pg_get_functiondef('public.axcelerate_import_course(uuid, uuid, uuid, jsonb)'::regprocedure);
  a := E'  perform public.axcelerate_link_save(p_connection, p_run, ''course'', v_ax, ''public.cms_courses'', v_id, p_rec);\n  return public.axcelerate_outcome(''created'', v_id);';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_course: created anchor not found once'; end if;
  d := replace(d, a, E'  -- AXCELERATE-SETUP-CHOICE: recorded with the answer to "import its master calendars and daily schedule?"\n'
    || E'  insert into public.axcelerate_new_courses(course_id, run_id, actor, import_setup)\n'
    || E'  values (v_id, p_run, p_actor, coalesce((select c.import_setup from public.axcelerate_import_choices c where c.user_id = p_actor), false))\n'
    || E'  on conflict (course_id) do nothing;\n' || a);
  execute d;

  -- (3) units only for a course this run created
  d := pg_get_functiondef('public.axcelerate_import_unit(uuid, uuid, uuid, text, jsonb)'::regprocedure);
  a := E'  v_weeks := case when v_start is not null';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_unit: weeks anchor not found once'; end if;
  d := replace(d, a, E'  -- AXCELERATE-SETUP-CHOICE: a course already in Skyline keeps its units\n'
    || E'  if not public.axcelerate_course_is_new(p_course, p_run) and exists (select 1 from public.cms_course_units where course_id = p_course and archived_at is null) then\n'
    || E'    return public.axcelerate_outcome(''skipped'', null);\n  end if;\n' || a);
  execute d;

  d := pg_get_functiondef('public.axcelerate_unit_hours(text)'::regprocedure);
  if (length(d) - length(replace(d, procedure_guard, ''))) / length(procedure_guard) <> 1 then raise exception 'axcelerate_unit_hours: begin anchor not found once'; end if;
  d := replace(d, procedure_guard, procedure_guard || E'  if not public.axcelerate_course_is_new(p_course, null) then return null; end if; -- AXCELERATE-SETUP-CHOICE\n');
  execute d;

  -- (4) master calendars and the weekly class times only with the answer Yes
  d := pg_get_functiondef('public.axcelerate_course_calendars(uuid, uuid, uuid, text, text, jsonb)'::regprocedure);
  if (length(d) - length(replace(d, procedure_guard, ''))) / length(procedure_guard) <> 1 then raise exception 'axcelerate_course_calendars: begin anchor not found once'; end if;
  d := replace(d, procedure_guard, procedure_guard || E'  if not public.axcelerate_course_setup_allowed(p_course) then return null; end if; -- AXCELERATE-SETUP-CHOICE\n');
  execute d;

  foreach a in array array['public.axcelerate_batch_timetable(uuid, uuid, uuid)', 'public.axcelerate_batch_pattern(uuid, uuid)'] loop
    d := pg_get_functiondef(a::regprocedure);
    if (length(d) - length(replace(d, procedure_guard, ''))) / length(procedure_guard) <> 1 then raise exception '%: begin anchor not found once', a; end if;
    d := replace(d, procedure_guard, procedure_guard
      || E'  if not public.axcelerate_course_setup_allowed((select i.course_id from public.intake_batches x join public.course_intakes i on i.id = x.intake_id where x.id = p_batch)) then\n'
      || E'    return null; -- AXCELERATE-SETUP-CHOICE: the course''s own weekly class times are used\n  end if;\n');
    execute d;
  end loop;
end $$;

-- (5)
create function public.axcelerate_import_setup_choice(p_import boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
 if auth.uid() is null or not coalesce(public.axcelerate_import_allowed(), false) then
  raise exception 'You do not have permission to import from aXcelerate.' using errcode = '42501';
 end if;
 if p_import is null then raise exception 'Answer Yes or No.' using errcode = '22023'; end if;
 insert into public.axcelerate_import_choices(user_id, import_setup, chosen_at) values (auth.uid(), p_import, now())
 on conflict (user_id) do update set import_setup = excluded.import_setup, chosen_at = excluded.chosen_at;
 return jsonb_build_object('importSetup', p_import);
end $$;
revoke all on function public.axcelerate_import_setup_choice(boolean) from public, anon;
grant execute on function public.axcelerate_import_setup_choice(boolean) to authenticated;
