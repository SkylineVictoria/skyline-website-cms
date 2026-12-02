-- AXCELERATE-DRAFT-APPLICATIONS (owner 2026-12-02: "when importing a student, if there is no application please create an empty application so I
-- can test it, and add the course too").
-- Today: an imported Qualification makes the application, submits it (the AVETMISS submit check) and enrols it; when the check refused (e.g.
-- "AVETMISS details missing or invalid: year highest school level completed") or the student could not be placed in the class, everything was
-- rolled back and the student had no application at all.
--  (1) axcelerate_import_qualification: the draft application with its course (and the class in the answers) is kept when the submit check or
--      the placement refuses; the result is 'draft' with the reason, so staff can complete the answers and submit it. A later import reuses that
--      draft (answers refreshed from the student record) and tries the submit again, so no second application is made.
--  (2) axcelerate_draft_application(student, course code): a draft application for a student the import could not give a Qualification (the
--      class could not be imported, or aXcelerate lists no qualification enrolment): with the course when it is in Skyline, else an empty one;
--      only when the student has no application for that course (or, without a course, no application at all).
begin;

create function pg_temp.adr_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.axcelerate_import_qualification(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure);
 -- reuse the student's earlier imported draft for this course
 d := pg_temp.adr_patch('axcelerate_import_qualification', d,
   E'    v_ref := public.portal_next_application_reference();\n',
   E'    -- AXCELERATE-DRAFT-APPLICATIONS: an earlier import''s draft for this course is reused (its answers refreshed below)\n'
   || E'    select a.id into v_app from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id\n'
   || E'     where a.student_id = s.id and a.status = ''draft'' and a.source = ''axcelerate'' and ac.course_id = i.course_id order by a.created_at desc limit 1;\n'
   || E'    if v_app is null then\n'
   || E'    v_ref := public.portal_next_application_reference();\n');
 d := pg_temp.adr_patch('axcelerate_import_qualification', d,
   E'    returning id into v_app;\n    perform set_config(''skyline.student_id'', '''', true);\n',
   E'    returning id into v_app;\n    perform set_config(''skyline.student_id'', '''', true);\n    end if;\n');
 d := pg_temp.adr_patch('axcelerate_import_qualification', d,
   E'    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, tenant_id)\n    values (v_app, i.course_id, c.code, c.name, null, s.tenant_id);\n',
   E'    if not exists (select 1 from public.enrollment_application_courses where application_id = v_app and course_id = i.course_id) then\n'
   || E'    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, tenant_id)\n    values (v_app, i.course_id, c.code, c.name, null, s.tenant_id);\n    end if;\n');
 d := pg_temp.adr_patch('axcelerate_import_qualification', d, 'left(coalesce(i.name, i.label), 120)', 'left(coalesce(i.name, i.label, ''''), 120)');
 -- the submit and the placement in their own block: when either refuses, the draft (with its course) stays
 d := pg_temp.adr_patch('axcelerate_import_qualification', d,
   E'    perform set_config(''portal.status_command'', v_app::text, true);\n    perform set_config(''portal.signed_submit'', v_app::text, true);\n',
   E'    begin\n    perform set_config(''portal.status_command'', v_app::text, true);\n    perform set_config(''portal.signed_submit'', v_app::text, true);\n');
 d := pg_temp.adr_patch('axcelerate_import_qualification', d,
   E'using errcode = ''22023'';\n    end if;\n  end if;\n',
   E'using errcode = ''22023'';\n    end if;\n'
   || E'    exception when check_violation or invalid_parameter_value then\n'
   || E'      -- AXCELERATE-DRAFT-APPLICATIONS: kept as a draft with its course; staff complete the answers and submit it\n'
   || E'      return public.axcelerate_outcome(''draft'', null, jsonb_build_object(''name'', v_name, ''application'', v_app,\n'
   || E'        ''reference'', (select a.reference from public.enrollment_applications a where a.id = v_app), ''message'', sqlerrm,\n'
   || E'        ''warnings'', v_warn || to_jsonb(''Kept as a draft application with the course: complete the missing answers, then submit it (or import the student again).''::text)));\n'
   || E'    end;\n  end if;\n');
 execute d;
end $patch$;

create or replace function public.axcelerate_draft_application(p_connection uuid, p_run uuid, p_actor uuid, p_student uuid, p_course_code text, p_label text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.enrollment_students; v_cid text; v_ccode text; v_cname text; v_app uuid; v_ref text;
  v_code text := upper(regexp_replace(coalesce(p_course_code, ''), '\s', '', 'g'));
begin
  perform public.axcelerate_importing(p_actor);
  select * into s from public.enrollment_students where id = p_student;
  if s.id is null then raise exception 'Student not found' using errcode = 'P0002'; end if;
  if v_code <> '' then
    select id, code, name into v_cid, v_ccode, v_cname from public.cms_courses where upper(btrim(code)) = v_code and tenant_id is null order by (status = 'Published') desc limit 1;
  end if;
  -- the student already has an application for this course (any status), or, without a course, any application: nothing to make
  if v_cid is not null then
    select a.id into v_app from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
     where a.student_id = s.id and ac.course_id = v_cid order by a.created_at desc limit 1;
  else
    select a.id into v_app from public.enrollment_applications a where a.student_id = s.id order by a.created_at desc limit 1;
  end if;
  if v_app is not null then
    return public.axcelerate_outcome('kept', v_app::text, jsonb_build_object('reference', (select reference from public.enrollment_applications where id = v_app)));
  end if;
  v_ref := public.portal_next_application_reference();
  perform set_config('skyline.student_id', s.id::text, true);
  insert into public.enrollment_applications(reference, agency_id, tenant_id, status, student_name, student_email, intake, source)
  values (v_ref, s.agency_id, s.tenant_id, 'draft', s.full_name, coalesce(s.email, ''), '', 'axcelerate')
  returning id into v_app;
  perform set_config('skyline.student_id', '', true);
  perform set_config('portal.draft_command', v_app::text, true);
  update public.enrollment_applications set data = jsonb_build_object('values', coalesce(s.details, '{}'::jsonb)) where id = v_app;
  perform set_config('portal.draft_command', '', true);
  if v_cid is not null then
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, tenant_id)
    values (v_app, v_cid, v_ccode, v_cname, null, s.tenant_id);
  end if;
  return public.axcelerate_outcome('draft', v_app::text, jsonb_build_object('reference', v_ref, 'course', v_ccode, 'label', p_label));
end $$;
revoke all on function public.axcelerate_draft_application(uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.axcelerate_draft_application(uuid, uuid, uuid, uuid, text, text) to service_role;

commit;
