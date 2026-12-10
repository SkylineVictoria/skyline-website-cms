-- AXCELERATE-START-SOURCE (owner, 2026-12-05: "he's aXcelerate-linked, so aXcelerate is the source"; "Build and release the import /
-- Enrol in batch start-date fix"). For a student whose Qualification is In Progress in aXcelerate, the Qualification's commencement is
-- aXcelerate's start date:
--  1. axcelerate_import_qualification: when the import links aXcelerate's enrolment to a Qualification that is already in Skyline (made by
--     staff, or an earlier import), it now also takes aXcelerate's start date when aXcelerate says In Progress and the Qualification is
--     tentative or active. Until now only a Qualification the import made itself got aXcelerate's start; a linked one kept Skyline's (e.g.
--     SK00000184: 3 Dec instead of aXcelerate's 2 Mar 2026). A link edited in Skyline after its last import is left alone (as for every
--     other aXcelerate record). Completed, withdrawn, deferred or suspended enrolments in aXcelerate never move the date.
--  2. intake_enrol_student (Enrol in batch): when it makes a new Qualification for a student whose aXcelerate enrolment of that course is In
--     Progress (the aXcelerate link of the qualification, else the import error the Import centre kept, matched by the student's aXcelerate
--     contact and the course code), the Qualification starts on aXcelerate's start date instead of the intake's, after the placement (unit
--     dates, allocations and assessments are not moved), and the aXcelerate link is pointed at it when its old Qualification no longer
--     exists (e.g. ABHIJIT SK00000197: the import could only keep a draft, Enrol in batch made a Qualification starting 5 Dec, aXcelerate
--     says 14 Sep 2026).
--  Both write the same history row as Change dates (intake_enrolment_status_history 'Dates changed', old -> new, "from aXcelerate
--  (enrolment N)", who). A start after the expected completion is not taken (the import warns).
-- Existing rows are not changed by this migration.
-- Rollback: drop functions axcelerate_apply_start and axcelerate_qualification_for; re-create axcelerate_import_qualification and
--   intake_enrol_student from their previous definitions (hosted before 20261205190000).

-- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date is the commencement of an In Progress aXcelerate enrolment; fixed, no configurable value.
create or replace function public.axcelerate_apply_start(p_enrol uuid, p_start date, p_ax text, p_actor uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare e public.intake_enrolments;
begin
  select * into e from public.intake_enrolments where id = p_enrol for update;
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): only a tentative or active Qualification, never after its expected completion.
  if e.id is null or p_start is null or e.status not in ('tentative', 'active') or e.course_start_date is not distinct from p_start then return false; end if;
  if e.course_end_date is not null and p_start > e.course_end_date then return false; end if;
  update public.intake_enrolments set course_start_date = p_start where id = e.id;
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): the same history row as Change dates (qualification_set_dates); no configurable value.
  insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, note, effective_on, changed_by, changed_by_name)
  values (e.id, e.status, e.status, 'Dates changed',
    left(concat_ws(' · ', 'Commencement ' || coalesce(to_char(e.course_start_date, 'DD/MM/YYYY'), 'not set') || ' → ' || to_char(p_start, 'DD/MM/YYYY'),
      'expected completion ' || coalesce(to_char(e.course_end_date, 'DD/MM/YYYY'), 'not set') || ' → ' || coalesce(to_char(e.course_end_date, 'DD/MM/YYYY'), 'not set'),
      'Commencement from aXcelerate' || coalesce(' (enrolment ' || p_ax || ')', '')), 2000),
    public.course_intake_today(), coalesce(p_actor, auth.uid()),
    -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
    coalesce((select u.name from public.cms_users u where u.auth_user_id = coalesce(p_actor, auth.uid()) limit 1), public.qualification_actor_name()));
  return true;
end $function$;
revoke all on function public.axcelerate_apply_start(uuid, date, text, uuid) from public, anon, authenticated;

-- aXcelerate's In Progress enrolment of a course for a Skyline student: {ax, start, status, linkId?}, or null.
create or replace function public.axcelerate_qualification_for(p_student uuid, p_course text)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with contacts as (
    select l.axcelerate_id from public.axcelerate_links l where l.entity = 'student' and l.target_id = p_student::text
  ), code as (
    select c.code from public.cms_courses c where c.id = p_course
  ), found as (
    -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): the qualification link first, then the open import error; In Progress only.
    select 1 as k, l.last_imported_at as at, l.axcelerate_id as ax, l.raw, l.id as link_id
      from public.axcelerate_links l
     where l.entity = 'qualification' and l.raw->>'CONTACTID' in (select axcelerate_id from contacts) and l.raw->>'CODE' = (select code from code)
    union all
    -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
    select 2, ie.created_at, coalesce(ie.raw->>'ENROLID', ie.raw->>'ID'), ie.raw, null
      from public.axcelerate_import_errors ie
     where ie.entity = 'qualification' and ie.resolved_at is null
       and ie.raw->>'CONTACTID' in (select axcelerate_id from contacts) and ie.raw->>'CODE' = (select code from code)
  )
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
  select jsonb_strip_nulls(jsonb_build_object('ax', f.ax, 'start', left(f.raw->>'STARTDATE', 10), 'status', f.raw->>'STATUS', 'linkId', f.link_id))
    from found f
   -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
   where lower(coalesce(f.raw->>'STATUS', '')) like '%progress%' and left(coalesce(f.raw->>'STARTDATE', ''), 10) ~ '^\d{4}-\d{2}-\d{2}$'
   order by f.k, f.at desc nulls last
   limit 1;
$function$;
revoke all on function public.axcelerate_qualification_for(uuid, text) from public, anon, authenticated;

-- 1. The import's link path takes aXcelerate's start date (anchored patch of the live definition).
do $$
declare d text := pg_get_functiondef('public.axcelerate_import_qualification(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure);
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
  a text := 'perform public.axcelerate_link_save(p_connection, p_run, ''qualification'', v_ax, ''public.intake_enrolments'', v_enrol::text, r || jsonb_build_object(''NAME'', v_name));';
  b text := $r$-- AXCELERATE-START-SOURCE (20261205190000): a Qualification linked to aXcelerate's In Progress enrolment starts on aXcelerate's start date
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
  if v_action in ('linked', 'unchanged') and v_status like '%progress%' and v_start is not null
     and not (l.id is not null and l.edited_in_skyline_at is not null and l.edited_in_skyline_at > l.last_imported_at) then
    if public.axcelerate_apply_start(v_enrol, v_start, v_ax, p_actor) then
      v_warn := v_warn || to_jsonb(format('Commencement set to %s from aXcelerate.', to_char(v_start, 'DD/MM/YYYY')));
      if v_action = 'unchanged' then v_action := 'updated'; end if;
    -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
    elsif exists (select 1 from public.intake_enrolments x where x.id = v_enrol and x.course_end_date < v_start) then
      v_warn := v_warn || to_jsonb(format('aXcelerate''s start date %s is after the expected completion: the commencement was not changed.', to_char(v_start, 'DD/MM/YYYY')));
    end if;
  end if;
  $r$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_qualification: link anchor not found once'; end if;
  execute replace(d, a, b || a);
end $$;

-- 2. Enrol in batch: a new Qualification of a student who is In Progress in aXcelerate starts on aXcelerate's start date.
do $$
-- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
declare d text := pg_get_functiondef('public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure);
  a1 text := 'v_res jsonb; v_cal text; v_reason text;';
  b1 text := 'v_res jsonb; v_cal text; v_reason text; v_made boolean := false; v_axq jsonb;';
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
  a2 text := 'if e.id is null then raise exception ''The enrolment was not made.'' using errcode = ''P0002''; end if;';
  b2 text := 'if e.id is null then raise exception ''The enrolment was not made.'' using errcode = ''P0002''; end if;
  v_made := true;';
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
  a3 text := 'return v_res || jsonb_build_object(''enrolmentId'', e.id, ''cohortId'', r.id, ''calendar'', v_cal);';
  b3 text := $r$-- AXCELERATE-START-SOURCE (20261205190000): aXcelerate's start date for a student In Progress there (after the placement), and its link
 if v_made then
  v_axq := public.axcelerate_qualification_for(p_student, g.course_id);
  if v_axq is not null then
   if public.axcelerate_apply_start(e.id, (v_axq->>'start')::date, v_axq->>'ax', auth.uid()) then
    v_res := v_res || jsonb_build_object('axcelerateStart', v_axq->>'start');
   end if;
   -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
   update public.axcelerate_links x set target_table = 'public.intake_enrolments', target_id = e.id::text
    where x.id = (v_axq->>'linkId')::uuid and not exists (select 1 from public.intake_enrolments y where y.id::text = x.target_id);
  end if;
 end if;
 $r$;
begin
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
  if (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 then raise exception 'intake_enrol_student: declare anchor not found once'; end if;
  if (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 then raise exception 'intake_enrol_student: made anchor not found once'; end if;
  -- rule-policy: technical axcelerate-start-source 2026-12-05 owner (AXCELERATE-START-SOURCE): aXcelerate's start date for an In Progress aXcelerate enrolment; fixed, no configurable value.
  if (length(d) - length(replace(d, a3, ''))) / length(a3) <> 1 then raise exception 'intake_enrol_student: return anchor not found once'; end if;
  execute replace(replace(replace(d, a1, b1), a2, b2), a3, b3 || a3);
end $$;
