-- AXCELERATE-PRECHECK (owner, 2026-12-05: "when we import a student check the prerequisites first, course and units, master, weekly and all,
-- so nothing is missed"; "when you give a fix link explain what fix you are going to apply"). A check before importing students from
-- aXcelerate. Nothing is written: each student is tried in a transaction that is always rolled back, with the import's own rules
-- (the student record and its AVETMISS checks, the class import with its weekly hours, campus and batches), then the course is checked
-- for its units, its CoE / VoE master calendar with the weekly timetable / VoE calendar, and a Regular (and PreReq) batch on the
-- student's side. Every problem comes with what is wrong, the fix that will be applied (who does it, what is created, that nothing
-- existing is overwritten) and where it is done.
--  * public.axcelerate_precheck_student(connection, run, actor, contact, classes): one aXcelerate contact (with ENROLMENTS / PROGRAMS
--    as the import reads them) and the details of its classes (instance id -> class detail with UNITS and SESSIONS). Returns
--    {contactId, name, studentId, side, status ready | blocked | skipped, problems[], warnings[], qualifications[]}. Service role only
--    (the axcelerate-import Edge Function, after the aXcelerate import permission check), like the other import functions.
--    The rolled-back student uses a fixed student number, so no student number or application reference is used up.
-- Read only towards aXcelerate as always. No row is changed by this migration; nothing reportable is written.
begin;

create or replace function public.axcelerate_precheck_problem(p_area text, p_problem text, p_fix text, p_label text, p_path text)
returns jsonb language sql immutable as $$
 select jsonb_build_object('area', p_area, 'problem', p_problem, 'fix', p_fix, 'action', case when p_path is not null then jsonb_build_object('label', p_label, 'path', p_path) end);
$$;
revoke all on function public.axcelerate_precheck_problem(text, text, text, text, text) from public, anon, authenticated;

create or replace function public.axcelerate_precheck_student(p_connection uuid, p_run uuid, p_actor uuid, p_rec jsonb, p_classes jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb := coalesce(p_rec, '{}'::jsonb);
  v_ax text := public.axcelerate_text(r, 'CONTACTID', 'ID');
  v_vals jsonb := public.axcelerate_student_values(r);
  v_cols jsonb; v_det jsonb; v_name text;
  l public.axcelerate_links; v_sid uuid; v_existing boolean := false; v_cands jsonb := '[]'::jsonb;
  v_problems jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb; v_quals jsonb := '[]'::jsonb;
  v_side text; v_miss text[]; v_business uuid; v_tenant uuid; v_email text; v_phone text;
  p jsonb; d jsonb; u jsonb; v_inst text; v_pname text; v_course_ax text; v_code text; v_course text; v_course_code text; v_course_name text;
  v_units jsonb; v_unit_id text; v_intake uuid; v_loc uuid; v_class_label text; v_codes text[]; v_missing text[]; v_status text; v_qp jsonb;
  v_sidelabel text; v_master boolean; v_week boolean; v_enrolid text; v_regular int; v_prereq int; v_needs_pre boolean; v_err text; v_fix text;
begin
  if v_ax is null then raise exception 'The contact has no aXcelerate contact ID' using errcode = '22023'; end if;
  perform public.axcelerate_importing(p_actor);
  v_cols := coalesce(v_vals->'columns', '{}'::jsonb); v_det := coalesce(v_vals->'details', '{}'::jsonb);
  v_name := coalesce(v_cols->>'full_name', 'aXcelerate contact ' || v_ax);
  v_warn := coalesce(v_vals->'warnings', '[]'::jsonb);
  if public.axcelerate_is_skipped(p_connection, 'student', v_ax) then
    return jsonb_build_object('contactId', v_ax, 'name', v_name, 'status', 'skipped', 'problems', '[]'::jsonb,
      'warnings', jsonb_build_array('On the Skipped list: the import leaves this contact out (Import centre > Skipped to undo).'));
  end if;

  -- The student: linked (kept), a link to a deleted student (the import links again), or new (duplicates first).
  l := public.axcelerate_link_find(p_connection, 'student', v_ax);
  if l.id is not null and exists (select 1 from public.enrollment_students where id = l.target_id::uuid) then
    v_sid := l.target_id::uuid; v_existing := true;
  else
    if l.id is not null then
      v_warn := v_warn || to_jsonb('This contact was linked to a Skyline student that has been deleted: the import drops that link and treats the contact as new.'::text);
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name, 'studentNumber', s.student_number, 'reasons', to_jsonb(array_remove(array[
             case when v_cols->>'email' is not null and lower(btrim(s.email)) = v_cols->>'email' then 'same email' end,
             case when v_cols->>'phone' is not null and public.student_phone_key(s.phone) = public.student_phone_key(v_cols->>'phone') then 'same mobile' end,
             case when v_cols->>'date_of_birth' is not null and s.date_of_birth = (v_cols->>'date_of_birth')::date
                       and lower(btrim(s.full_name)) = lower(btrim(concat_ws(' ', v_det->>'first_name', v_det->>'last_name'))) then 'same name and date of birth' end], null)))), '[]'::jsonb)
      into v_cands
      from public.enrollment_students s
     where (v_cols->>'email' is not null and lower(btrim(s.email)) = v_cols->>'email')
        or (v_cols->>'phone' is not null and public.student_phone_key(s.phone) = public.student_phone_key(v_cols->>'phone'))
        or (v_cols->>'date_of_birth' is not null and s.date_of_birth = (v_cols->>'date_of_birth')::date
            and lower(btrim(s.full_name)) = lower(btrim(concat_ws(' ', v_det->>'first_name', v_det->>'last_name'))));
    if jsonb_array_length(v_cands) > 0 then
      v_problems := v_problems || public.axcelerate_precheck_problem('student',
        format('Possible duplicate of %s.', (select string_agg(format('%s (%s; %s)', c->>'name', coalesce(c->>'studentNumber', 'no number'),
                 (select string_agg(x, ', ') from jsonb_array_elements_text(c->'reasons') x)), ', ') from jsonb_array_elements(v_cands) c)),
        'When you import, the student waits under Import centre > Reviews: choose "Link" to join this contact to the existing student (their empty fields are filled from aXcelerate, any other difference is shown for you to decide; nothing is overwritten without you), or "Create" for a new student.',
        'Open Import centre', '/admin/integrations/axcelerate');
    end if;
  end if;

  -- Everything below is tried and rolled back (the marker exception ends the block).
  begin
    select id into v_business from public.agencies where is_direct order by created_at limit 1;
    select tenant_id into v_tenant from public.integration_connections where id = p_connection;
    if v_existing then
      perform public.axcelerate_student_apply(v_sid, v_vals, false);
    else
      if v_business is null then raise exception 'Skyline has no direct-students business to put imported students in.' using errcode = 'P0002'; end if;
      v_email := case when not exists (select 1 from public.enrollment_students where lower(btrim(email)) = v_cols->>'email') then v_cols->>'email' end;
      v_phone := case when not exists (select 1 from public.enrollment_students where public.student_phone_key(phone) = public.student_phone_key(v_cols->>'phone')) then v_cols->>'phone' end;
      begin
        insert into public.enrollment_students(agency_id, tenant_id, agent_id, full_name, email, phone, date_of_birth, details, student_number)
        values (v_business, v_tenant, null, v_name, v_email, v_phone, (v_cols->>'date_of_birth')::date,
                case when v_phone is null then v_det - 'mobile' else v_det end, 'SKPRECHECK')
        returning id into v_sid;
      exception when others then
        if sqlerrm = 'axcelerate_precheck_rollback' then raise; end if;
        v_problems := v_problems || public.axcelerate_precheck_problem('student', 'The student cannot be saved in Skyline: ' || sqlerrm,
          'Correct this on the contact in aXcelerate (the import copies the contact as it is there), then check again. Nothing is changed in aXcelerate by Skyline.',
          null, null);
      end;
    end if;

    if v_sid is not null then
      -- AVETMISS: the details the application submit checks (the student's answers and record; the USI is asked later, the study
      -- reason defaults to Not specified as the import stores it).
      v_miss := public.avetmiss_details_invalid((select coalesce(details, '{}'::jsonb) from public.enrollment_students where id = v_sid))
             || array_remove(public.avetmiss_student_missing(v_sid), 'USI');
      select array_agg(distinct x) into v_miss from unnest(v_miss) x;
      if coalesce(array_length(v_miss, 1), 0) > 0 then
        v_problems := v_problems || public.axcelerate_precheck_problem('avetmiss',
          'AVETMISS details missing or invalid: ' || array_to_string(v_miss, ', ') || '.'
            || case when coalesce(v_det->>'year_completed', '') <> '' and v_det->>'year_completed' !~ '^[0-9]{4}$'
                    then format(' aXcelerate has "%s" as the year highest school level was completed.', v_det->>'year_completed') else '' end,
          'Correct these on the contact in aXcelerate and check again: the import copies them across. If you import first, the student is created and the Qualification waits as a draft application; complete the answers on the student''s record and submit it (they are never guessed).',
          case when v_existing then 'Open the student' end, case when v_existing then '/admin/students/' || v_sid end);
      end if;
      v_side := public.axcelerate_student_calendar(v_sid);
    end if;
    v_side := coalesce(v_side, 'coe');
    v_sidelabel := case when v_side = 'coe' then 'CoE' else 'VoE' end;

    -- The Qualifications: each qualification enrolment with its class.
    for p in select x from jsonb_array_elements(case when jsonb_array_length(coalesce(r->'PROGRAMS', '[]'::jsonb)) > 0 then r->'PROGRAMS'
                                                    else coalesce((select jsonb_agg(e) from jsonb_array_elements(coalesce(r->'ENROLMENTS', '[]'::jsonb)) e
                                                                    where lower(coalesce(e->>'TYPE', '')) = 'p'), '[]'::jsonb) end) x loop
      v_inst := public.axcelerate_text(p, 'INSTANCEID');
      v_pname := coalesce(public.axcelerate_text(p, 'NAME', 'CODE'), 'Course');
      v_status := lower(coalesce(public.axcelerate_text(p, 'STATUS', 'ENROLMENTSTATUS'), ''));
      v_enrolid := public.axcelerate_text(p, 'ENROLID');
      v_course := null; v_intake := null; v_qp := '[]'::jsonb;
      if v_status ~ '(withdraw|cancel|discontinu)' then
        v_warn := v_warn || to_jsonb(format('%s is withdrawn in aXcelerate: it is imported as Withdrawn.', v_pname));
      end if;
      if v_inst is null then
        v_qp := v_qp || public.axcelerate_precheck_problem('class', format('%s: aXcelerate gives no class for this enrolment.', v_pname),
          'Put the student in a class for this course in aXcelerate, then check again.', null, null);
        v_quals := v_quals || jsonb_build_object('name', v_pname, 'problems', v_qp); v_problems := v_problems || v_qp; continue;
      end if;
      d := p_classes->v_inst;
      if d is null or jsonb_typeof(d) <> 'object' then
        v_qp := v_qp || public.axcelerate_precheck_problem('class', format('%s: the class %s could not be read from aXcelerate.', v_pname, v_inst),
          'Check again in a few minutes (aXcelerate did not answer); if it stays, the class may have been removed in aXcelerate.', null, null);
        v_quals := v_quals || jsonb_build_object('name', v_pname, 'problems', v_qp); v_problems := v_problems || v_qp; continue;
      end if;
      d := jsonb_build_object('INSTANCEID', v_inst) || d;  -- as the import passes the class (its id, then its detail)
      v_class_label := coalesce(public.axcelerate_text(d, 'NAME'), 'class ' || v_inst);

      -- The course: as the import finds it (the class's course, else by the code).
      v_course_ax := public.axcelerate_text(d, 'COURSEID');
      if v_course_ax = v_inst then v_course_ax := null; end if;
      v_code := coalesce(public.axcelerate_text(d, 'CODE'), public.axcelerate_text(p, 'CODE'));
      if v_course_ax is not null then
        select x.target_id into v_course from public.axcelerate_links x
         where x.connection_id = p_connection and x.entity = 'course' and x.axcelerate_id = v_course_ax
           and exists (select 1 from public.cms_courses c where c.id = x.target_id);
      end if;
      if v_course is null and v_code is not null then
        select c.id into v_course from public.cms_courses c where upper(c.code) = upper(v_code) order by c.id limit 1;
      end if;
      if v_course is null then
        v_qp := v_qp || public.axcelerate_precheck_problem('course', format('Course %s is not in Skyline.', coalesce(v_code, v_pname)),
          'Import Courses from aXcelerate first (Import centre > Import, Courses): it creates the course with its units. Then import its master calendars (Import centre > Master calendars) and check again.',
          'Open Import centre', '/admin/integrations/axcelerate');
        v_quals := v_quals || jsonb_build_object('name', v_pname, 'class', v_class_label, 'problems', v_qp); v_problems := v_problems || v_qp; continue;
      end if;
      select c.code, c.name into v_course_code, v_course_name from public.cms_courses c where c.id = v_course;

      -- Units: every unit of the student's enrolment must be in the course (the class's own units are added by the class import).
      select coalesce(array_agg(distinct upper(public.axcelerate_text(e, 'CODE'))), '{}') into v_codes
        from jsonb_array_elements(coalesce(r->'ENROLMENTS', '[]'::jsonb)) e
       where lower(coalesce(e->>'TYPE', '')) = 's' and public.axcelerate_text(e, 'CODE') is not null
         and (v_enrolid is null or public.axcelerate_text(e, 'ENROLID') is null or public.axcelerate_text(e, 'ENROLID') = v_enrolid);
      select coalesce(array_agg(x order by x), '{}') into v_missing from unnest(v_codes) x
       where not exists (select 1 from public.cms_course_units cu where cu.course_id = v_course and upper(cu.code) = x and cu.archived_at is null)
         and not exists (select 1 from jsonb_array_elements(coalesce(d->'UNITS', '[]'::jsonb)) cu where upper(public.axcelerate_text(cu, 'UNITCODE', 'CODE')) = x);
      if array_length(v_missing, 1) > 0 then
        v_qp := v_qp || public.axcelerate_precheck_problem('units',
          format('%s: %s unit(s) of the student are not in the Skyline course: %s.', v_course_code, array_length(v_missing, 1), array_to_string(v_missing, ', ')),
          format('Add these units to %s in Skyline (Courses > %s > Units; the unit details come from training.gov.au), then check again. Until then the import stops this Qualification and writes none of its results (aXcelerate is the source; Skyline does not drop units).', v_course_code, v_course_code),
          'Open Courses', '/admin/courses');
      end if;

      -- Master calendar of the student's side.
      if v_side = 'coe' then
        v_master := exists (select 1 from public.course_coe_units x where x.course_id = v_course);
        v_week := exists (select 1 from public.course_coe_timetables x where x.course_id = v_course);
      else
        v_master := exists (select 1 from public.course_voe_units x where x.course_id = v_course);
        v_week := exists (select 1 from public.course_voe_calendars x where x.course_id = v_course);
      end if;
      if not v_master or not v_week then
        v_qp := v_qp || public.axcelerate_precheck_problem('calendar',
          format('%s has no %s %s.', v_course_code, v_sidelabel,
                 case when not v_master and not v_week then 'master calendar' when not v_master then 'master calendar units'
                      else case when v_side = 'coe' then 'weekly timetable' else 'VoE calendar' end end),
          format('Import Calendars builds the missing %s master calendar of %s from its aXcelerate classes, with the %s; a calendar Skyline already has is never overwritten. You can also build it by hand on LMS > Master calendars.',
                 v_sidelabel, v_course_code, case when v_side = 'coe' then 'weekly timetable' else 'VoE calendar' end),
          'Open Master calendars', '/admin/lms/master-calendar');
      end if;

      -- The class: already in Skyline, else the class import is tried (units, class, batch, weekly hours, campus) and rolled back.
      select x.target_id::uuid into v_intake from public.axcelerate_links x
       where x.connection_id = p_connection and x.entity = 'class' and x.axcelerate_id = v_inst
         and exists (select 1 from public.course_intakes i where i.id = x.target_id::uuid and i.archived_at is null);
      if v_intake is null then
        begin
          v_units := '[]'::jsonb;
          for u in select x from jsonb_array_elements(coalesce(d->'UNITS', '[]'::jsonb)) x loop
            v_unit_id := public.axcelerate_import_unit(p_connection, p_run, p_actor, v_course, u)->>'id';
            if v_unit_id is not null then
              v_units := v_units || jsonb_build_object('unitId', v_unit_id, 'start', public.axcelerate_text(u, 'SCHEDULEDSTARTDATE'),
                                                       'end', public.axcelerate_text(u, 'SCHEDULEDENDDATE'), 'order', u->'UNITORDER');
            end if;
          end loop;
          select x.target_id::uuid into v_loc from public.axcelerate_links x
           where x.connection_id = p_connection and x.entity = 'location' and x.axcelerate_id = public.axcelerate_text(d, 'DELIVERYLOCATIONID');
          v_intake := (public.axcelerate_import_class(p_connection, p_run, p_actor, d, v_course, v_units, null, v_loc)->>'id')::uuid;
        exception when others then
          if sqlerrm = 'axcelerate_precheck_rollback' then raise; end if;
          v_err := sqlerrm; v_intake := null;
          v_fix := case
            when v_err ~* 'hours a week' then format('Make the class times of %s in aXcelerate give the hours the master needs (or change the %s master timetable on LMS > Master calendars if aXcelerate is right), then check again. Nothing is changed until you do.', v_class_label, v_course_code)
            when v_err ~* 'campus|location' then format('Set the campus of %s in aXcelerate (or add the campus under Staff > Locations with its AVETMISS location ID), then check again.', v_class_label)
            when v_err ~* 'start date' then format('Give %s a start date in aXcelerate, then check again.', v_class_label)
            else 'Fix the cause named here in aXcelerate or on the Skyline screen it names, then check again.' end;
          v_qp := v_qp || public.axcelerate_precheck_problem('class', format('The class %s cannot be imported: %s', v_class_label, v_err), v_fix,
            case when v_err ~* 'hours a week' then 'Open Master calendars' when v_err ~* 'campus|location' then 'Open Locations' end,
            case when v_err ~* 'hours a week' then '/admin/lms/master-calendar' when v_err ~* 'campus|location' then '/admin/staff/locations' end);
        end;
      end if;

      -- Batches: a Regular batch with a free seat on the student's side; a PreReq batch when the course has prerequisite units.
      select count(*) filter (where b.cohort_type = 'regular' and b.is_active
                               and (b.capacity is null or (select count(*) from public.batch_students bs where bs.batch_id = b.id and bs.archived_at is null and bs.unit_id is null) < b.capacity)),
             count(*) filter (where b.cohort_type = 'prerequisite' and b.is_active)
        into v_regular, v_prereq
        from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
       where g.course_id = v_course and lower(g.calendar) = v_side and b.archived_at is null;
      if v_intake is not null and coalesce(v_regular, 0) = 0 then
        select count(*) into v_regular from public.intake_batches b where b.intake_id = v_intake and b.archived_at is null and b.is_active
           and b.cohort_type = 'regular';
      end if;
      if coalesce(v_regular, 0) = 0 then
        v_qp := v_qp || public.axcelerate_precheck_problem('batch',
          format('%s has no active %s Regular batch with a free seat.', v_course_code, v_sidelabel),
          format('Set up the %s intake of %s (Intakes > %s > Continue setup): it makes the Regular batch with its room, trainer and times, which you choose. Or free a seat / turn a Disabled batch back to Active. Batches are never made without you.', v_sidelabel, v_course_code, v_course_code),
          'Open Intakes', '/admin/intakes');
      end if;
      v_needs_pre := exists (select 1 from public.cms_course_units cu where cu.course_id = v_course and cu.archived_at is null and cu.has_prerequisites);
      if v_needs_pre and coalesce(v_prereq, 0) = 0 then
        v_warn := v_warn || to_jsonb(format('%s has units with prerequisites but no active %s PreReq batch: the student waits for one (Intakes > %s).', v_course_code, v_sidelabel, v_course_code));
      end if;

      v_quals := v_quals || jsonb_build_object('name', v_pname, 'course', v_course_code, 'class', v_class_label, 'problems', v_qp);
      v_problems := v_problems || v_qp;
    end loop;

    if jsonb_array_length(v_quals) = 0 then
      v_warn := v_warn || to_jsonb('aXcelerate lists no qualification enrolment for this student: only the student record is imported (with an empty draft application).'::text);
    end if;
    raise exception 'axcelerate_precheck_rollback';
  exception when others then
    if sqlerrm <> 'axcelerate_precheck_rollback' then
      v_problems := v_problems || public.axcelerate_precheck_problem('student', 'The check stopped: ' || sqlerrm,
        'Check again; if it stays, send this message to support.', null, null);
    end if;
  end;

  return jsonb_build_object('contactId', v_ax, 'name', v_name, 'studentId', case when v_existing then v_sid end, 'side', v_sidelabel,
    'status', case when jsonb_array_length(v_problems) > 0 then 'blocked' else 'ready' end,
    'problems', v_problems, 'warnings', v_warn, 'qualifications', v_quals);
end $$;
revoke all on function public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb) from public, anon, authenticated;

-- "Students last imported" (Import centre) and "changed since the last import" count full imports only: never a check, nor a "Check and
-- import" (it leaves blocked students out, so they must be read again next time).
do $patch$
declare v_def text := pg_get_functiondef('public.axcelerate_import_overview(uuid)'::regprocedure); v_new text;
begin
  v_new := replace(v_def, $o$and 'students' = any(r.entities) and r.cursor->>'scope' = 'all'),$o$,
                          $n$and 'students' = any(r.entities) and r.cursor->>'scope' = 'all' and r.cursor->>'check' is null and r.cursor->>'checkImport' is null),$n$);
  if v_new = v_def then raise exception 'axcelerate_import_overview: anchor not found'; end if;
  execute v_new;
end $patch$;
grant execute on function public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb) to service_role;

commit;
