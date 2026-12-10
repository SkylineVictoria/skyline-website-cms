-- ASSIGN-COURSE-FROM-AXCELERATE (owner 2026-12-01: "show students only on their course's intake; they both selected their course"). The two
-- students not in an intake came from aXcelerate, where each has a qualification (MSF30422 / CPC30220); its import into Skyline failed on
-- missing AVETMISS details (axcelerate_import_errors, entity qualification, not resolved), so Skyline had no application or enrolment and
-- showed them under every course. intake_enrol_options now also takes a student's course from such an unresolved qualification import (the
-- student linked to the aXcelerate contact, the course by its code) and lists it in fromAxcelerate (course code, aXcelerate status, start).
begin;

create function pg_temp.ax_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'intake_enrol_options anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.intake_enrol_options()'::regprocedure);
 d := pg_temp.ax_patch(d,
  E'          union select x.course_id from public.intake_enrolments x where x.student_id = s.id and x.status in (''tentative'', ''active'', ''deferred'', ''suspended'') and x.archived_at is null) k',
  E'          union select x.course_id from public.intake_enrolments x where x.student_id = s.id and x.status in (''tentative'', ''active'', ''deferred'', ''suspended'') and x.archived_at is null\n'
  || E'          -- ASSIGN-COURSE-FROM-AXCELERATE: the course of the student''s aXcelerate qualification whose import has not gone through yet\n'
  || E'          union select c.id from public.axcelerate_import_errors ie\n'
  || E'            join public.axcelerate_links al on al.entity = ''student'' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>''CONTACTID''\n'
  || E'            join public.cms_courses c on c.code = ie.raw->>''CODE''\n'
  || E'           where ie.entity = ''qualification'' and ie.resolved_at is null) k');
 d := pg_temp.ax_patch(d,
  E'      -- what the enrolment needs first (AVETMISS, as intake_enrolments_avetmiss_required checks it)',
  E'      ''fromAxcelerate'', coalesce((select jsonb_agg(distinct jsonb_build_object(''code'', ie.raw->>''CODE'', ''status'', ie.raw->>''STATUS'', ''start'', left(ie.raw->>''STARTDATE'', 10)))\n'
  || E'        from public.axcelerate_import_errors ie join public.axcelerate_links al on al.entity = ''student'' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>''CONTACTID''\n'
  || E'        where ie.entity = ''qualification'' and ie.resolved_at is null), ''[]''::jsonb),\n'
  || E'      -- what the enrolment needs first (AVETMISS, as intake_enrolments_avetmiss_required checks it)');
 execute d;
end $patch$;

commit;
