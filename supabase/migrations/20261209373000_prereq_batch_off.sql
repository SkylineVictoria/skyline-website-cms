-- PREREQ-BATCH-OFF (owner 2026-12-09: "it's not prereq" for CPC30220, whose units list CPCCWHS2001 as a prerequisite on training.gov.au):
-- a per-course switch "No PreReq batch for this course". When it is on, course_prereq_units returns nothing for the course, so every place
-- that reads it (course setup PreReq timetables / calendars / batches, master_rows_no_prereq, placement, PreReq hold and release, go-live
-- and setup gaps) treats the course as having no PreReq units: those units run in the Regular batch in their usual order. The
-- training.gov.au prerequisite text and unit-order checks are not changed. Only an Admin or RTO Manager sets it (course_prereq_batch_set),
-- with who and when kept on the course. Not AVETMISS data (scheduling only).
-- rule-policy: technical prereq-batch-off 2026-12-09 owner (PREREQ-BATCH-OFF): a per-course switch that the course has no PreReq batch; no configurable value.
alter table public.cms_courses add column if not exists prereq_batch_off boolean not null default false;
alter table public.cms_courses add column if not exists prereq_batch_off_by uuid;
alter table public.cms_courses add column if not exists prereq_batch_off_at timestamptz;
comment on column public.cms_courses.prereq_batch_off is 'PREREQ-BATCH-OFF: the course runs without a PreReq batch; its prerequisite units are taught in the Regular batch.';

CREATE OR REPLACE FUNCTION public.course_prereq_units(p_course text)
 RETURNS TABLE(unit_id text, code text, name text, weeks integer, sort integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
   -- PREREQ-BATCH-OFF: a course switched to "no PreReq batch" has no PreReq units (they run in the Regular batch).
   and not coalesce((select c.prereq_batch_off from public.cms_courses c where c.id = p_course), false)
 order by coalesce(u.sort, 9999), u.code;
$function$;

create or replace function public.course_prereq_batch_set(p_course text, p_off boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
begin
 if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then
  raise exception 'Only an Admin or RTO Manager can change this.' using errcode = '42501';
 end if;
 if p_off is null then raise exception 'Choose on or off.' using errcode = '22023'; end if;
 update public.cms_courses set prereq_batch_off = p_off, prereq_batch_off_by = auth.uid(), prereq_batch_off_at = now() where id = p_course;
 if not found then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object('courseId', p_course, 'prereqBatchOff', p_off);
end $function$;
revoke all on function public.course_prereq_batch_set(text, boolean) from public, anon;
grant execute on function public.course_prereq_batch_set(text, boolean) to authenticated;
