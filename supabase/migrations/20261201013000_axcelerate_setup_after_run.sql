-- AXCELERATE-SETUP-AFTER-RUN (owner, 2026-12-01: "you can't ask before the student is selected; ask Yes / No for the course only after the
-- student is selected and only if you don't find the course").
-- (1) axcelerate_import_course: a course it creates is always recorded without setup (No); the question is asked after the run, per
--     course the run created. The answer given before a run (axcelerate_import_choices) is no longer read.
-- (2) axcelerate_run_new_courses(run): the courses a run created, with their aXcelerate ID and whether the question was answered.
-- (3) axcelerate_course_setup_decide(course, yes / no, calendars): records the answer for a course an import created and not yet answered;
--     with Yes the screen imports the course's classes again, which builds only the ticked master calendars and their daily schedule.

alter table public.axcelerate_new_courses add column decided_at timestamptz;

-- (1)
do $$
declare d text; a text;
begin
  d := pg_get_functiondef('public.axcelerate_import_course(uuid, uuid, uuid, jsonb)'::regprocedure);
  a := E'  values (v_id, p_run, p_actor, coalesce((select c.import_setup from public.axcelerate_import_choices c where c.user_id = p_actor), false),\n'
    || E'          coalesce((select c.calendars from public.axcelerate_import_choices c where c.user_id = p_actor and c.import_setup), ''{}''))\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_course: choice anchor not found once'; end if;
  d := replace(d, a, E'  values (v_id, p_run, p_actor, false, ''{}'') -- AXCELERATE-SETUP-AFTER-RUN: asked after the run\n');
  execute d;
end $$;

-- (2)
create function public.axcelerate_run_new_courses(p_run uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if auth.uid() is null or not coalesce(public.axcelerate_import_allowed(), false) then
  raise exception 'You do not have permission to import from aXcelerate.' using errcode = '42501';
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', n.course_id, 'code', c.code, 'name', c.name,
     'axcelerateId', (select l.axcelerate_id from public.axcelerate_links l where l.entity = 'course' and l.target_id = n.course_id order by l.last_imported_at desc limit 1),
     'decided', n.decided_at is not null, 'importSetup', n.import_setup, 'calendars', to_jsonb(n.calendars),
     'hasCoe', exists (select 1 from public.course_coe_units u where u.course_id = n.course_id),
     'hasVoe', exists (select 1 from public.course_voe_units u where u.course_id = n.course_id)) order by c.code)
   from public.axcelerate_new_courses n join public.cms_courses c on c.id = n.course_id where n.run_id = p_run), '[]'::jsonb);
end $$;
revoke all on function public.axcelerate_run_new_courses(uuid) from public, anon;
grant execute on function public.axcelerate_run_new_courses(uuid) to authenticated;

-- (3)
create function public.axcelerate_course_setup_decide(p_course text, p_import boolean, p_calendars text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v text[] := array(select distinct lower(btrim(x)) from unnest(coalesce(p_calendars, '{}')) x where btrim(x) <> '' order by 1); n public.axcelerate_new_courses;
begin
 if auth.uid() is null or not coalesce(public.axcelerate_import_allowed(), false) then
  raise exception 'You do not have permission to import from aXcelerate.' using errcode = '42501';
 end if;
 if p_import is null then raise exception 'Answer Yes or No.' using errcode = '22023'; end if;
 if not (v <@ array['coe', 'voe']::text[]) then raise exception 'Choose the CoE or the VoE master calendar.' using errcode = '22023'; end if;
 if p_import and cardinality(v) = 0 then raise exception 'Choose the CoE master calendar, the VoE master calendar or both.' using errcode = '22023'; end if;
 select * into n from public.axcelerate_new_courses where course_id = p_course for update;
 if n.course_id is null then raise exception 'This course was not created by an aXcelerate import: it keeps its own setup.' using errcode = '22023'; end if;
 if n.decided_at is not null then raise exception 'This was already answered for this course.' using errcode = '22023'; end if;
 update public.axcelerate_new_courses set import_setup = p_import, calendars = case when p_import then v else '{}' end, decided_at = now()
  where course_id = p_course;
 perform public.lms_audit('axcelerate_course_setup', 'course', p_course, null, null, jsonb_build_object('importSetup', p_import, 'calendars', to_jsonb(v)));
 return jsonb_build_object('courseId', p_course, 'importSetup', p_import, 'calendars', to_jsonb(case when p_import then v else '{}' end),
   'axcelerateId', (select l.axcelerate_id from public.axcelerate_links l where l.entity = 'course' and l.target_id = p_course order by l.last_imported_at desc limit 1));
end $$;
revoke all on function public.axcelerate_course_setup_decide(text, boolean, text[]) from public, anon;
grant execute on function public.axcelerate_course_setup_decide(text, boolean, text[]) to authenticated;
