-- PREREQ-ONLY-PREREQ (owner 2026-12-01: "make sure prereq units always go to the prereq master calendar and the prereq batch; they can't come
-- to the master calendar or the regular batch"). A course's prerequisite units (course_prereq_units) are planned only by the PreReq master
-- calendars (course_prereq_calendars, which take every prerequisite unit by themselves) and taught only in the PreReq batch:
-- (1) course_coe_units / course_voe_units (the CoE and VoE master calendars) never store a prerequisite unit: a row for one is left out
--     whatever writes it (screens, cycle copies, aXcelerate imports); changing a row to a prerequisite unit is refused.
-- (2) rto_master_timetable leaves prerequisite units out of the order it lays out, so the other units' dates have no gap.
-- (3) A Regular batch refuses a prerequisite unit (23514).
-- (4) prereq_units_cleanup(course) takes them out of what exists: Regular-batch runs with nothing done in them (no class before today, no
--     attendance, no allocation), with their classes, then master rows no batch uses. It runs now for every course and whenever a unit
--     may become a prerequisite (a unit_prerequisite_links row, or a unit's TGA prerequisites, prerequisite list, active or archived change).
begin;

create or replace function public.prereq_units_cleanup(p_course text) returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_pre text[]; v_runs integer := 0; v_classes integer := 0; v_master integer := 0; v_n integer; v_kept integer;
begin
 -- rule-policy: technical prereq-only-prereq 2026-12-01 owner (PREREQ-ONLY-PREREQ): structural placement rule; no configurable value.
 v_pre := coalesce(array(select q.unit_id from public.course_prereq_units(p_course) q), '{}'::text[]);
 if cardinality(v_pre) = 0 then return jsonb_build_object('runs', 0, 'classes', 0, 'masterRows', 0, 'kept', 0); end if;
 create temp table if not exists prereq_cleanup_runs (id uuid, batch_id uuid) on commit drop;
 truncate prereq_cleanup_runs;
 insert into prereq_cleanup_runs
  select x.id, x.batch_id from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
  where b.cohort_type = 'regular' and b.course_id = p_course and x.unit_id = any(v_pre)
    and not exists (select 1 from public.class_sessions cs where cs.unit_batch_id = x.id and cs.session_date < current_date)
    and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = x.id)
    and not exists (select 1 from public.batch_allocations a where a.batch_id = x.batch_id and a.unit_id = x.unit_id);
 delete from public.class_sessions cs using prereq_cleanup_runs f where cs.unit_batch_id = f.id;
 get diagnostics v_classes = row_count;
 delete from public.intake_batch_units x using prereq_cleanup_runs f where x.id = f.id;
 get diagnostics v_runs = row_count;
 update public.intake_batches b set end_date = coalesce((select max(x.end_date) from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled'), b.end_date)
  where b.id in (select batch_id from prereq_cleanup_runs);
 delete from public.course_coe_units m where m.course_id = p_course and m.unit_id = any(v_pre)
  and not exists (select 1 from public.intake_batch_units x where x.coe_schedule_id = m.id);
 get diagnostics v_n = row_count; v_master := v_n;
 delete from public.course_voe_units m where m.course_id = p_course and m.unit_id = any(v_pre)
  and not exists (select 1 from public.intake_batch_units x where x.voe_schedule_id = m.id);
 get diagnostics v_n = row_count; v_master := v_master + v_n;
 select count(*) into v_kept from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
  where b.cohort_type = 'regular' and b.course_id = p_course and x.unit_id = any(v_pre);
 return jsonb_build_object('runs', v_runs, 'classes', v_classes, 'masterRows', v_master, 'kept', v_kept);
end $function$;
revoke all on function public.prereq_units_cleanup(text) from public, anon, authenticated;

-- (1) master calendars: a prerequisite unit's row is left out; changing a row to one is refused
create or replace function public.master_rows_no_prereq() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
begin
 if exists (select 1 from public.course_prereq_units(new.course_id) q where q.unit_id = new.unit_id) then
  if tg_op = 'INSERT' then return null; end if;
  raise exception '% is a prerequisite unit: it runs only in the PreReq master calendar and the PreReq batch.',
   coalesce((select code from public.cms_course_units where id = new.unit_id), new.unit_id) using errcode = '23514';
 end if;
 return new;
end $function$;
revoke all on function public.master_rows_no_prereq() from public, anon, authenticated;
create trigger a0_master_rows_no_prereq before insert or update of unit_id, course_id on public.course_coe_units
 for each row execute function public.master_rows_no_prereq();
create trigger a0_master_rows_no_prereq before insert or update of unit_id, course_id on public.course_voe_units
 for each row execute function public.master_rows_no_prereq();

-- (3) a Regular batch refuses a prerequisite unit
create or replace function public.regular_batch_no_prereq() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_course text;
begin
 select b.course_id into v_course from public.intake_batches b where b.id = new.batch_id and b.cohort_type = 'regular';
 if v_course is not null and exists (select 1 from public.course_prereq_units(v_course) q where q.unit_id = new.unit_id) then
  raise exception '% is a prerequisite unit: it runs only in the PreReq batch, not the Regular batch.',
   coalesce((select code from public.cms_course_units where id = new.unit_id), new.unit_id) using errcode = '23514';
 end if;
 return new;
end $function$;
revoke all on function public.regular_batch_no_prereq() from public, anon, authenticated;
create trigger a0_regular_batch_no_prereq before insert or update of unit_id, batch_id on public.intake_batch_units
 for each row execute function public.regular_batch_no_prereq();

-- (4) a unit that becomes a prerequisite leaves the masters and the Regular batches
create or replace function public.prereq_link_cleanup() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_course text;
begin
 for v_course in select distinct u.course_id from public.cms_course_units u where u.id in (new.unit_id, new.prerequisite_unit_id) and u.course_id is not null loop
  perform public.prereq_units_cleanup(v_course);
 end loop;
 return null;
end $function$;
revoke all on function public.prereq_link_cleanup() from public, anon, authenticated;
create trigger z_prereq_link_cleanup after insert or update on public.unit_prerequisite_links
 for each row execute function public.prereq_link_cleanup();

create or replace function public.prereq_unit_change_cleanup() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_course text;
begin
 for v_course in select distinct n.course_id from new_units n left join old_units o on o.id = n.id
   where n.course_id is not null and (o.id is null or o.tga_prerequisites is distinct from n.tga_prerequisites or o.prerequisite_ids is distinct from n.prerequisite_ids
     or o.is_active is distinct from n.is_active or o.archived_at is distinct from n.archived_at or o.code is distinct from n.code) loop
  perform public.prereq_units_cleanup(v_course);
 end loop;
 return null;
end $function$;
revoke all on function public.prereq_unit_change_cleanup() from public, anon, authenticated;
create trigger z_prereq_unit_change_cleanup after update on public.cms_course_units referencing old table as old_units new table as new_units
 for each statement execute function public.prereq_unit_change_cleanup();

create or replace function public.prereq_unit_insert_cleanup() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_course text;
begin
 for v_course in select distinct n.course_id from new_units n where n.course_id is not null loop
  perform public.prereq_units_cleanup(v_course);
 end loop;
 return null;
end $function$;
revoke all on function public.prereq_unit_insert_cleanup() from public, anon, authenticated;
create trigger z_prereq_unit_insert_cleanup after insert on public.cms_course_units referencing new table as new_units
 for each statement execute function public.prereq_unit_insert_cleanup();

-- (2) the CoE master lays out its order without prerequisite units
do $patch$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.rto_master_timetable(text, jsonb)'::regprocedure);
 a := 'v_rows := coalesce(d->''rows'', ''[]''::jsonb);';
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 if n <> 1 then raise exception 'rto_master_timetable anchor found % times', n; end if;
 d := replace(d, a, a || E'\n  if jsonb_typeof(v_rows) = ''array'' then -- PREREQ-ONLY-PREREQ\n'
   || E'   v_rows := coalesce((select jsonb_agg(r.x order by r.n) from jsonb_array_elements(v_rows) with ordinality r(x, n) where not ((r.x->>''unitId'') = any(v_pre))), ''[]''::jsonb);\n'
   || E'  end if;');
 execute d;
end $patch$;

do $clean$
declare c text; r jsonb; v_runs integer := 0; v_classes integer := 0; v_master integer := 0; v_kept integer := 0;
begin
 for c in select id from public.cms_courses loop
  r := public.prereq_units_cleanup(c);
  v_runs := v_runs + (r->>'runs')::integer; v_classes := v_classes + (r->>'classes')::integer;
  v_master := v_master + (r->>'masterRows')::integer; v_kept := v_kept + (r->>'kept')::integer;
 end loop;
 raise notice 'PREREQ-ONLY-PREREQ: removed % Regular runs, % classes, % master rows; kept % Regular runs with activity', v_runs, v_classes, v_master, v_kept;
end $clean$;

commit;
