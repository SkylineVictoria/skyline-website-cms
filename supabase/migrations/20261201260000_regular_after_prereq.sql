-- REGULAR-AFTER-PREREQ (owner 2026-12-01: "if we have a prereq batch, when we select the prereq batch we must select a regular unit only once
-- the prereq is finished"):
-- (1) intake_enrol_options: a PreReq start is a whole run of the PreReq batch (all its prerequisite units, by cycle) with the run's end, so
--     the Regular starts offered are those after the whole run ends (a course with several prerequisite units offered each unit's start).
-- (2) intake_enrol_student refuses a Regular start on or before the end of the chosen PreReq run (it only checked the PreReq start).
begin;

create function pg_temp.rap_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.intake_enrol_options()'::regprocedure);
 d := pg_temp.rap_patch(d,
  E'          select u.start_date d, max(u.end_date) e, string_agg(cu.code, '', '' order by cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id\n'
  || E'          where u.batch_id = p.id and u.status in (''planned'', ''open'') and u.start_date >= v_today group by u.start_date order by u.start_date limit 24) t), ''[]''::jsonb),',
  E'          select min(u.start_date) d, max(u.end_date) e, string_agg(cu.code, '', '' order by u.start_date, cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id\n'
  || E'          where u.batch_id = p.id and u.status in (''planned'', ''open'') group by coalesce(u.cycle::text, u.start_date::text) -- REGULAR-AFTER-PREREQ: a whole PreReq run\n'
  || E'          having min(u.start_date) >= v_today order by 1 limit 24) t), ''[]''::jsonb),');
 execute d;

 d := pg_get_functiondef('public.intake_enrol_student(uuid, uuid, date, date, text)'::regprocedure);
 d := pg_temp.rap_patch(d,
  E' if p_regular_from is not null and p_prereq_from is not null and p_regular_from < p_prereq_from then\n'
  || E'  raise exception ''The Regular start must be after the PreReq start.'' using errcode = ''22023'';\n end if;',
  E' -- REGULAR-AFTER-PREREQ: the Regular units start once the chosen PreReq run (all its units) has finished\n'
  || E' if p_regular_from is not null and p_prereq_from is not null and p_regular_from <= coalesce((select max(u.end_date) from public.intake_batch_units u\n'
  || E'      join public.intake_batches pb on pb.id = u.batch_id\n'
  || E'     where pb.group_id = g.id and pb.cohort_type = ''prerequisite'' and pb.archived_at is null and u.status <> ''cancelled''\n'
  || E'       and coalesce(u.cycle::text, u.start_date::text) = (select coalesce(u2.cycle::text, u2.start_date::text) from public.intake_batch_units u2\n'
  || E'             where u2.batch_id = pb.id and u2.start_date = p_prereq_from and u2.status <> ''cancelled'' limit 1)), p_prereq_from) then\n'
  || E'  raise exception ''The Regular batch starts once the PreReq batch has finished: choose a Regular start after the PreReq end.'' using errcode = ''22023'';\n end if;');
 execute d;
end $patch$;

commit;
