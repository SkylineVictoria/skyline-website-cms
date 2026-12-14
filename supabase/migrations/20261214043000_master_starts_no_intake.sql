-- MASTER-STARTS-NO-INTAKE (owner 2026-12-14: "i dont see course though its active", then "we have prereq starting just before regular
-- master ttbale cant we show prereq start date"). Since NO-INTAKE-UNTIL-STUDENT (20261212060000) a finished course setup makes no
-- intake, but the application form (agent, student, staff) listed only courses with an open intake and took the start dates from
-- intakes, so a newly set-up course was never offered. Now a CoE / VoE side that is set up (course_side_setup_complete) and open for
-- enrolments, with no intake yet, is offered from its master calendar: portal_course_options lists the course, course_join_options_all
-- gives the side's master starts (no intake id; display "CoE intake · starts 15 Feb 2027"), course_prereq_options gives the PreReq runs
-- before them (prereq_plan_runs from the master), so the form shows each start as its PreReq date, and application_intake_problem accepts
-- such a start and its PreReq run. The intake is still made only when the student is placed (qualification_create_from_application ->
-- course_bridge_intake -> rto_place_core -> course_side_group), unchanged.

-- rule-policy: technical master-starts-no-intake 2026-12-14 owner (MASTER-STARTS-NO-INTAKE): the sides offered from the master calendar; no configurable value.
create or replace function public.course_master_open_sides(p_course text)
 returns text[]
 language sql
 stable security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $fn$
  select coalesce(array_agg(s.cal order by s.cal), '{}')
    from (values ('coe'), ('voe')) s(cal), (select public.course_resolve_id(p_course) id) c
   where c.id is not null and public.course_side_setup_complete(c.id, s.cal) and public.course_enrolment_open(c.id, s.cal)
     and not exists (select 1 from public.course_intakes i where i.id in (select public.course_intake_offered(c.id))
                      and lower(coalesce(i.study_load, 'coe')) = s.cal);
$fn$;

-- rule-policy: technical master-starts-no-intake 2026-12-14 owner (MASTER-STARTS-NO-INTAKE): the master calendar's starts of the coming 12 months, as course_join_options_all; no configurable value.
create or replace function public.course_master_join_options(p_course text)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $fn$
  with cid as (select public.course_resolve_id(p_course) id), t as (select public.course_intake_today() d),
  sides as (select unnest(public.course_master_open_sides(p_course)) cal),
  m as (
    select s.cal, u.start_date, u.unit_id, u.cycle, u.sort from sides s cross join cid join public.course_coe_units u on u.course_id = cid.id where s.cal = 'coe'
    union all
    select s.cal, u.start_date, u.unit_id, u.cycle, u.sort from sides s cross join cid join public.course_voe_units u on u.course_id = cid.id where s.cal = 'voe'),
  firsts as (select m.*, m.start_date = min(m.start_date) over (partition by m.cal, m.cycle) first_day from m where m.start_date is not null),
  starts as (
    select distinct on (f.cal, f.start_date) f.cal, f.start_date, f.unit_id, f.first_day from firsts f, t
     where f.start_date >= t.d and f.start_date <= t.d + interval '12 months'
       and (f.first_day or public.rule_text('lms.join_dates', 'Any unit start date') <> 'Intake day one only')
     order by f.cal, f.start_date, f.first_day desc, f.sort, f.unit_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', null, 'courseId', (select id from cid), 'startDate', s.start_date, 'endDate', null, 'label', '',
      'isActive', true, 'name', (case s.cal when 'coe' then 'CoE' else 'VoE' end) || ' intake', 'display', format('%s intake · starts %s', case s.cal when 'coe' then 'CoE' else 'VoE' end, to_char(s.start_date, 'FMDD Mon YYYY')),
      'open', true, 'fallback', false, 'running', false, 'joinDate', s.start_date, 'firstDay', s.first_day, 'studyLoad', s.cal,
      'unitCode', cu.code, 'unitName', cu.name, 'prereqFirst', false, 'source', 'master',
      'option', format('Starts %s – %s (%s intake)', to_char(s.start_date, 'FMDD Mon YYYY'),
        case when s.first_day then 'day one of the course' else coalesce(cu.code || ' ' || cu.name, 'next unit') end, case s.cal when 'coe' then 'CoE' else 'VoE' end))
    order by s.start_date, s.cal), '[]'::jsonb)
  from starts s left join public.cms_course_units cu on cu.id = s.unit_id;
$fn$;

revoke all on function public.course_master_open_sides(text) from public, anon;
revoke all on function public.course_master_join_options(text) from public, anon;
grant execute on function public.course_master_open_sides(text) to authenticated;
grant execute on function public.course_master_join_options(text) to authenticated;

CREATE OR REPLACE FUNCTION public.portal_course_options()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code,
   'title', c.name || public.course_variant_suffix(c.name, c.variant_label), 'variant', coalesce(btrim(c.variant_label), ''),
   'enrolment', jsonb_build_object('coe', public.course_enrolment_open(c.id, 'coe'), 'voe', public.course_enrolment_open(c.id, 'voe')),
   'available', public.course_enrolment_open(c.id, null),
   'unavailableReason', case when public.course_enrolment_open(c.id, null) then null else 'Not taking new enrolments right now' end)
   order by c.name, c.variant_label), '[]')
 from public.cms_courses c
 where nullif(btrim(c.name), '') is not null
  -- who may see it: per-tenant access, or single-tenant mode (no tenants set up yet)
  and (
   (c.tenant_id = public.tenant_current()
     and (public.tenant_has_role(c.tenant_id, array['tenant_admin', 'staff']) or public.tenant_agency_access(c.tenant_id, public.portal_agency_id())))
   or (c.tenant_id is null and not exists (select 1 from public.tenants)
     and (public.cms_is_staff() or public.portal_agency_id() is not null))
  )
  -- what is offered: published on the website, or has an open intake in LMS
  and (c.status = 'Published' or not public.rule_bool('admissions.applications_require_published_course', true)) and (public.course_has_open_intake(c.id) or cardinality(public.course_master_open_sides(c.id)) > 0);
$function$;

CREATE OR REPLACE FUNCTION public.course_join_options_all(p_course text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_cid text := public.course_resolve_id(p_course); v_today date := public.course_intake_today(); v_list jsonb;
begin
  if v_cid is null then return public.course_join_options_intake(p_course); end if;
  if public.rule_text('lms.join_dates', 'Any unit start date') = 'Intake day one only' then
    -- MASTER-STARTS-NO-INTAKE: a set-up side with no intake yet offers its master calendar's day-one starts
    v_list := public.course_master_join_options(v_cid);
    if jsonb_array_length(v_list) = 0 then return public.course_join_options_intake(p_course); end if;
    return coalesce((select jsonb_agg(x) from jsonb_array_elements(public.course_join_options_intake(p_course)) x
                      where not coalesce((x->>'fallback')::boolean, false)), '[]'::jsonb) || v_list;
  end if;
  -- rule-policy: technical continuous-enrolment-6-1 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.1): the start dates of the coming 12 months, as the form's calendar shows; fixed, no configurable value.
  with offered as (select i.* from public.course_intakes i where i.id in (select public.course_intake_offered(v_cid))),
  regular as (
    select o.id intake_id, u.start_date, u.unit_id, u.cycle,
           u.start_date = min(u.start_date) over (partition by u.batch_id, u.cycle) first_day
      from offered o
      join public.cohort_groups g on g.course_id = v_cid and g.archived_at is null and lower(g.calendar) = lower(coalesce(o.study_load, 'coe'))
      join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
      join public.intake_batch_units u on u.batch_id = b.id and u.status in ('planned', 'open')),
  starts as (
    (select distinct on (r.intake_id, r.start_date) r.intake_id, r.start_date, r.unit_id, r.first_day from regular r
      order by r.intake_id, r.start_date, r.first_day desc, r.unit_id)
    union all
    -- an intake side with no Regular batch yet: its master calendar's starts
    (select o.id, s.start_date, s.unit_id, s.first_day from offered o cross join lateral public.course_master_starts(o.id) s
      where not exists (select 1 from regular r where r.intake_id = o.id)))
  select coalesce(jsonb_agg(public.course_intake_json(i) || jsonb_build_object(
      'fallback', false, 'running', i.start_date <= v_today, 'joinDate', s.start_date, 'firstDay', s.first_day,
      'studyLoad', i.study_load, 'unitCode', cu.code, 'unitName', cu.name, 'prereqFirst', false, 'source', 'batch',
      'option', format('Starts %s – %s (%s)', to_char(s.start_date, 'FMDD Mon YYYY'),
        case when s.first_day then 'day one of the course' else coalesce(cu.code || ' ' || cu.name, 'next unit') end, public.course_intake_name(i)))
    order by s.start_date, i.start_date, i.id), '[]'::jsonb) into v_list
  from starts s join public.course_intakes i on i.id = s.intake_id
  left join public.cms_course_units cu on cu.id = s.unit_id
  where s.start_date >= v_today and s.start_date <= v_today + interval '12 months'
    and (i.end_date is null or s.start_date <= i.end_date);
  -- MASTER-STARTS-NO-INTAKE: and every set-up, open side with no intake yet, from its master calendar
  v_list := v_list || public.course_master_join_options(v_cid);
  if jsonb_array_length(v_list) > 0 then return v_list; end if;
  return public.course_join_options_intake(p_course);
end $function$;

CREATE OR REPLACE FUNCTION public.course_prereq_options(p_course text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  -- rule-policy: technical prereq-all-runs 2026-12-14 owner (PREREQ-ALL-RUNS): every planned PreReq run; no configurable value.
  with runs as (
    select lower(g.calendar) study_load, p.d, p.e, p.units
      from public.cohort_groups g
      join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) p
     where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null
       and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null)
    union all
    -- MASTER-STARTS-NO-INTAKE: a set-up, open side with no intake yet: its PreReq runs before the master calendar's starts
    select s.cal, p.d, p.e, p.units
      from unnest(public.course_master_open_sides(p_course)) s(cal)
      cross join lateral public.prereq_plan_runs(public.course_resolve_id(p_course), s.cal, null::uuid, 24) p
     where not exists (select 1 from public.cohort_groups g where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null and lower(g.calendar) = s.cal)),
  distinct_runs as (select distinct on (study_load, d) * from runs order by study_load, d)
  select coalesce(jsonb_agg(jsonb_build_object('studyLoad', r.study_load, 'date', r.d, 'end', r.e, 'units', r.units) order by r.study_load, r.d), '[]'::jsonb)
    from distinct_runs r;
$function$;

CREATE OR REPLACE FUNCTION public.application_intake_problem(p_application_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare k record; v_values jsonb := public.application_values(p_application_id); v_first record; v_join date; v_pre date; v_pre_end date; v_side text; v_opt jsonb;
begin
 for k in select c.course_id, c.intake_id from public.enrollment_application_courses c where c.application_id = p_application_id order by c.created_at loop
  if not exists (select 1 from public.cms_courses x where x.id = k.course_id and x.status = 'Published')
     and (public.rule_bool('admissions.applications_require_published_course', true) or not public.course_has_open_intake(k.course_id)) then
   return 'This course is not open for applications yet. Choose another course.';
  end if;
  if k.intake_id is null then
   -- No intake row: allowed only for a course that has no open intake (the fallback months).
   if public.course_has_open_intake(k.course_id) or public.rule_text('admissions.applications_choose_open_intake', 'Select an intake when the course has an open intake') = 'Always select an intake (no start-month fallback)' then return 'Choose an intake for the course'; end if;
  elsif not public.course_intake_open_for(k.intake_id, k.course_id) then return 'The chosen intake is not open for this course any more. Choose another intake.';
  end if;
 end loop;
 select c.course_id, c.intake_id into v_first from public.enrollment_application_courses c where c.application_id = p_application_id order by c.created_at limit 1;
 if not found then return null; end if;
 if v_first.intake_id is not null then
  if (v_values->>'preferred_intake') is distinct from (select public.course_intake_display(i) from public.course_intakes i where i.id = v_first.intake_id) then
   return 'The preferred intake does not match the chosen intake. Choose the intake again.';
  end if;
  if nullif(v_values->>'intake_join_date', '') is not null then
   begin v_join := (v_values->>'intake_join_date')::date; exception when others then return 'Choose the start date again.'; end;
   if not exists (select 1 from public.course_intakes i where i.id = v_first.intake_id and i.start_date = v_join)
      and (public.rule_text('lms.join_dates', 'Any unit start date') = 'Intake day one only' or not (exists (select 1 from public.intake_units u where u.intake_id = v_first.intake_id and u.start_date = v_join)
              or exists (select 1 from public.course_master_starts(v_first.intake_id) m where m.start_date = v_join))) then
    return 'The chosen start date is not a start of this intake any more. Choose the start date again.';
   end if;
  end if;
  -- JOIN-FROM-BATCHES: a chosen PreReq start is a PreReq run of the intake's side, and the start date comes after that run ends
  if nullif(v_values->>'prereq_join_date', '') is not null then
   begin v_pre := (v_values->>'prereq_join_date')::date; exception when others then return 'Choose the PreReq start again.'; end;
   v_side := lower(coalesce((select i.study_load from public.course_intakes i where i.id = v_first.intake_id), 'coe'));
   select max(u.end_date) into v_pre_end from public.intake_batch_units u
     join public.intake_batches b on b.id = u.batch_id and b.cohort_type = 'prerequisite' and b.archived_at is null
     join public.cohort_groups g on g.id = b.group_id and g.archived_at is null and g.course_id = v_first.course_id
      and lower(g.calendar) = v_side
    where u.status <> 'cancelled' and coalesce(u.cycle::text, u.start_date::text) = (select coalesce(u2.cycle::text, u2.start_date::text) from public.intake_batch_units u2
            where u2.batch_id = b.id and u2.start_date = v_pre and u2.status <> 'cancelled' limit 1);
   -- PREREQ-START-PLANNED: no run in the batch yet (PREREQ-ON-DEMAND): a planned run of the side, as course_prereq_options offers it
   if v_pre_end is null then
    select max(p.e) into v_pre_end
      from public.cohort_groups g
      join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) p
     where g.course_id = v_first.course_id and g.archived_at is null and lower(g.calendar) = v_side and p.d = v_pre
       and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null);
   end if;
   if v_pre_end is null then return 'The chosen PreReq start is not a PreReq batch start any more. Choose it again.'; end if;
   if v_join is not null and v_join <= v_pre_end then return 'The start date must be after the PreReq batch ends. Choose the start date again.'; end if;
  end if;
 else
  -- MASTER-STARTS-NO-INTAKE: a master calendar start of a set-up side with no intake yet (the intake is made when the student is placed)
  select x into v_opt from jsonb_array_elements(public.course_master_join_options(v_first.course_id)) x where x->>'display' = v_values->>'preferred_intake' limit 1;
  if v_opt is null then
   if not exists (select 1 from jsonb_array_elements(public.course_intake_fallback(v_first.course_id)) x where x->>'display' = v_values->>'preferred_intake') then
    return 'Choose one of the listed start months for the course.';
   end if;
  else
   if nullif(v_values->>'intake_join_date', '') is distinct from v_opt->>'joinDate' then return 'Choose the start date again.'; end if;
   if nullif(v_values->>'prereq_join_date', '') is not null then
    select max(p.e) into v_pre_end from public.prereq_plan_runs(v_first.course_id, v_opt->>'studyLoad', null::uuid, 24) p where p.d::text = v_values->>'prereq_join_date';
    if v_pre_end is null then return 'The chosen PreReq start is not a PreReq batch start any more. Choose it again.'; end if;
    if (v_opt->>'joinDate')::date <= v_pre_end then return 'The start date must be after the PreReq batch ends. Choose the start date again.'; end if;
   end if;
  end if;
 end if;
 return null;
end $function$;
