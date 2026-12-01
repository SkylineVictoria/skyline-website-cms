-- MASTER-PREREQ-ONCE (owner, 2026-12-01: the Master CoE calendar showed "canceling statement due to statement timeout" for CPC30326).
-- rto_master_timetable asked course_prereq_units (which reads every unit's Training.gov prerequisites, about 0.08 s) once per unit row and
-- per check: about a hundred times for 34 units, past the 8-second limit. It now reads the prerequisite units once per call (v_pre) and
-- uses that list everywhere. What it returns is unchanged.

do $p$
declare d text; n integer;
  a_decl text := 'declare d jsonb := coalesce(p_data, ''{}''::jsonb);';
  a_after text := $a$ if v_course is null or not exists (select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;$a$;
  r1 text := 'not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = m.unit_id)';
  r2 text := 'not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = o0.unit_id)';
  r3 text := 'not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = u.id)';
  r4 text := 'not exists (select 1 from public.course_prereq_units(v_course) pq where pq.unit_id = q.id and';
begin
 d := pg_get_functiondef('public.rto_master_timetable(text, jsonb)'::regprocedure);
 if (length(d) - length(replace(d, a_decl, ''))) / length(a_decl) <> 1 then raise exception 'rto_master_timetable: declare anchor'; end if;
 if (length(d) - length(replace(d, a_after, ''))) / length(a_after) <> 1 then raise exception 'rto_master_timetable: course anchor'; end if;
 if (length(d) - length(replace(d, r1, ''))) / length(r1) <> 1 then raise exception 'rto_master_timetable: r1'; end if;
 if (length(d) - length(replace(d, r2, ''))) / length(r2) <> 2 then raise exception 'rto_master_timetable: r2'; end if;
 if (length(d) - length(replace(d, r3, ''))) / length(r3) <> 1 then raise exception 'rto_master_timetable: r3'; end if;
 if (length(d) - length(replace(d, r4, ''))) / length(r4) <> 1 then raise exception 'rto_master_timetable: r4'; end if;
 d := replace(d, a_decl, 'declare v_pre text[]; ' || a_decl);
 d := replace(d, a_after, a_after || E'\n v_pre := coalesce(array(select pq.unit_id from public.course_prereq_units(v_course) pq), ''{}''::text[]); -- MASTER-PREREQ-ONCE');
 d := replace(d, r1, 'not (m.unit_id = any(v_pre))');
 d := replace(d, r2, 'not (o0.unit_id = any(v_pre))');
 d := replace(d, r3, 'not (u.id = any(v_pre))');
 d := replace(d, r4, 'not (q.id = any(v_pre) and');
 execute d;
end $p$;

-- course_master_default_order checked "is this unit needed by another" by reading every other unit's prerequisites for every unit (34 x 34
-- reads, 3.3 s on CPC30326). Each unit's prerequisites are now read once. Same columns, same order.
create or replace function public.course_master_default_order(p_course text)
returns table(unit_id text, weeks numeric, sort integer)
language sql stable security definer set search_path = public as $$
 with units as (
  select c.* from public.cms_course_units c where c.course_id = p_course and c.is_active
 ), needs as materialized (
  select r.id as needs_id from units d cross join lateral public.rto_unit_requires(d.id) r(id)
 ), u as (
  select c.*, exists (select 1 from needs n where n.needs_id = c.id) as needed from units c
 )
 select u.id, greatest(coalesce(u.duration_weeks, u.default_weeks, 1), 0.5)::numeric,
  (row_number() over (order by u.needed desc, case when u.needed then (select count(*) from public.rto_unit_requires_all(u.id)) else 0 end, u.sort, u.code))::integer
 from u;
$$;

-- course_prereq_units: its prerequisite pairs are worked out once per call (materialized), as above.
create or replace function public.course_prereq_units(p_course text) returns table(unit_id text, code text, name text, weeks integer, sort integer)
language sql stable security definer set search_path = public as $$
 with units as (
  select u.* from public.cms_course_units u where u.course_id = p_course and u.archived_at is null and coalesce(u.is_active, true)
 ), needs as materialized (
  select n.id as unit_id, r.id as needs_id from units n cross join lateral public.rto_unit_requires(n.id) r(id)
  union
  select l.unit_id, l.prerequisite_unit_id from public.unit_prerequisite_links l join units n on n.id = l.unit_id join units q on q.id = l.prerequisite_unit_id
 )
 select u.id, u.code, u.name, greatest(1, ceil(coalesce(u.duration_weeks, u.default_weeks, 1)))::integer, coalesce(u.sort, 9999)
 from units u
 where exists (select 1 from needs x where x.needs_id = u.id and x.unit_id <> u.id)
   and not exists (select 1 from needs x join units q on q.id = x.needs_id where x.unit_id = u.id and x.needs_id <> u.id)
 order by coalesce(u.sort, 9999), u.code;
$$;

-- VIC-TERMS-SERVER (owner, 2026-12-01: "Victorian school holidays: Failed to fetch"). The browser reads the Victorian school terms straight from
-- data.vic.gov.au; when that request cannot get through (network filter, ad blocker, outage), the page asks the database to fetch the same
-- address (pg_net) and reads the answer when it arrives. Read only; staff only; the address is fixed here.
create or replace function public.vic_terms_request() returns bigint
language plpgsql security definer set search_path = public, extensions, net as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
 return net.http_get(
  url := 'https://discover.data.vic.gov.au/api/3/action/datastore_search?resource_id=caaa47de-8626-46a6-aa28-3d948c15c5d9&limit=1000&filters=%7B%22dateType%22%3A%22SCHOOL_TERM%22%7D',
  timeout_milliseconds := 20000);
end $$;
revoke all on function public.vic_terms_request() from public, anon;
grant execute on function public.vic_terms_request() to authenticated;

create or replace function public.vic_terms_response(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public, net as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
 return (select jsonb_build_object('status', r.status_code, 'error', r.error_msg, 'timedOut', r.timed_out, 'body', r.content)
         from net._http_response r where r.id = p_id);
end $$;
revoke all on function public.vic_terms_response(bigint) from public, anon;
grant execute on function public.vic_terms_response(bigint) to authenticated;
