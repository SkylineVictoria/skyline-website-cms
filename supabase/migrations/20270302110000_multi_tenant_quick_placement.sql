-- MULTI-TENANT: placing a student takes about half the time once a college has thousands of classes. Same rules, same results:
-- the class place was looked up after every class laid without an index for it, the PreReq units were worked out unit by unit, and the
-- same business rules were read thousands of times in one placement.
-- rules-register: none quicker, same answers

-- 1. The PreReq units of a course, worked out in one go instead of unit by unit (same rule as public.rto_unit_requires).
create or replace function public.course_prereq_units(p_course text)
returns table(unit_id text, code text, name text, weeks integer, sort integer)
language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
begin
 -- PREREQ-BATCH-OFF: a course switched to "no PreReq batch" has no PreReq units (they run in the Regular batch).
 if coalesce((select c.prereq_batch_off from public.cms_courses c where c.id = p_course), false) then return; end if;
 return query
 with units as materialized (
  select u.* from public.cms_course_units u where u.course_id = p_course and u.archived_at is null and coalesce(u.is_active, true)
 ), others as materialized (
  select c.id, regexp_replace(upper(coalesce(c.code, '')), '[^A-Z0-9]', '', 'g') as tok from public.cms_course_units c where c.course_id = p_course and c.is_active
 ), named as materialized (
  select n.id, upper(n.tga_prerequisites) as words from units n where coalesce(btrim(n.tga_prerequisites), '') <> ''
 ), needs as materialized (
  select n.id as unit_id, c.id as needs_id from named n join others c on c.id <> n.id and c.tok ~ '^[A-Z]{3,}[A-Z0-9]*[0-9]' and n.words ~ ('\m' || c.tok || '\M')
  union
  select n.id, c.id from units n cross join lateral unnest(n.prerequisite_ids) p(id) join others c on c.id = p.id and c.id <> n.id
  union
  select l.unit_id, l.prerequisite_unit_id from public.unit_prerequisite_links l join units n on n.id = l.unit_id join units q on q.id = l.prerequisite_unit_id
 )
 select u.id, u.code, u.name, greatest(1, ceil(coalesce(u.duration_weeks, u.default_weeks, 1)))::integer, coalesce(u.sort, 9999)
 from units u
 where exists (select 1 from needs x where x.needs_id = u.id and x.unit_id <> u.id)
   and not exists (select 1 from needs x join units q on q.id = x.needs_id where x.unit_id = u.id and x.needs_id <> u.id)
 order by coalesce(u.sort, 9999), u.code;
end $function$;

-- 2. Placing a student reads each business rule once.
CREATE OR REPLACE FUNCTION public.student_place(p_enrolment uuid, p_start date, p_regular_batch uuid DEFAULT NULL::uuid, p_room uuid DEFAULT NULL::uuid, p_trainer uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_options jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb; v_course text; v_batch uuid; v_gen text := coalesce(current_setting('lms.rv_gen', true), '');
begin
 perform set_config('lms.prereq_sync_later', 'on', true); -- kept to the end of the transaction, so a sync at commit is queued too
 perform set_config('lms.links_defer', 'on', true);
 perform set_config('lms.soft_sync_defer', 'on', true); perform set_config('lms.soft_sync_ids', '', true);
 -- PLACE-WITHOUT-ENGINE (owner 2026-12-18): the engine stays out while the student is placed; their open scheduling items are then closed
 -- a rule cannot change while one student is placed: each is looked up once (rule_value, as in prereq_batch_runs_sync), forgotten at the end
 if v_gen = '' then perform set_config('lms.rv_gen', md5(clock_timestamp()::text || random()::text), true); end if;
 perform set_config('lms.placing', 'on', true);
 r := public.student_place_core(p_enrolment, p_start, p_regular_batch, p_room, p_trainer, p_reason, p_options);
 perform set_config('lms.placing', '', true);
 -- rule-policy: technical place-without-engine 2026-12-18 owner (PLACE-WITHOUT-ENGINE): kept as written (guard or unchanged body); no configurable value.
 update public.scheduling_exceptions x set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Placed by an Admin (Place student)'
  where x.status = 'open' and x.enrolment_id = nullif(r->>'enrolmentId', '')::uuid;
 perform set_config('lms.soft_sync_defer', '', true);
 for v_batch in select distinct x::uuid from unnest(string_to_array(current_setting('lms.soft_sync_ids', true), ',')) x where x <> '' loop
  perform public.batch_soft_sync(v_batch);
 end loop;
 perform set_config('lms.soft_sync_ids', '', true);
 perform set_config('lms.links_defer', '', true);
 select e.course_id into v_course from public.intake_enrolments e where e.id = nullif(r->>'enrolmentId', '')::uuid;
 if v_course is not null then
  perform public.course_trainers_refresh(v_course);
  perform public.course_locations_refresh(v_course);
 end if;
 perform set_config('lms.rv_gen', v_gen, true);
 return r;
end $function$;


-- 3. The place of a unit's classes is asked after every class that is laid.
create index if not exists class_sessions_intake_unit_idx on public.class_sessions(intake_id, unit_id);
