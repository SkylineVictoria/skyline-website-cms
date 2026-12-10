-- IMPORT-COE-CAP-EXEMPT + AXCELERATE-STALE-LINKS (owner, 2026-12-05: "imported students who joined partway through a cycle are exempt.
-- aXcelerate is the source for them, so the import must never stay as a draft because of the cap. Place them and flag "over 20 h/week
-- (imported)" in the audit instead"; "Old aXcelerate links pointing at deleted records: leave them for now. List them in the AVETMISS audit
-- as "stale aXcelerate link" so they're visible").
--  * coe_week_cap_problem (COE-WEEK-CAP): during an aXcelerate import (axcelerate.importing on, axcelerate_importing) a CoE student's week
--    over lms.coe_weekly_study_hours (20) h is not refused: the week is kept in coe_week_import_exemptions (student, week, the hours the
--    import gave, the cap) and lms_audit_log gets a row (action coe_week_over_cap_imported, reason "over 20 h/week (imported)"). Afterwards a
--    Skyline change may keep that week at the imported hours or lower it, never add to it. Every other placement and class change keeps
--    the cap and the Admin's 2 week exceptions (COE-WEEK-EXCEPTION) as they are; an imported week is not one of those 2.
--  * axcelerate_import_qualification: the outcome warns when the placement went over the cap (the weeks are in the audit log).
--  * axcelerate_link_target_exists + avetmiss_full_audit: AVM-AX-001 (warning) "stale aXcelerate links", one per kind of record with its
--    count (owner: "grouped by type with counts and a drill-down"); axcelerate_stale_links(kind) lists them (Admin). The links are not changed.
-- Existing rows are not changed. Rollback: restore the three functions from 20261204350000 / 20261205190000 / the live audit, drop the
-- new function and table.
-- rule-policy: technical import-coe-cap-exempt 2026-12-05 owner (IMPORT-COE-CAP-EXEMPT): aXcelerate is the source for imported placements; no configurable value.
begin;

create table public.coe_week_import_exemptions (
 student_id uuid not null references public.enrollment_students(id) on delete cascade,
 week date not null check (extract(isodow from week) = 1),
 hours numeric not null check (hours > 0),
 cap numeric not null,
 created_by uuid default auth.uid(),
 created_at timestamptz not null default now(),
 primary key (student_id, week)
);
comment on table public.coe_week_import_exemptions is
 'IMPORT-COE-CAP-EXEMPT: CoE weeks an aXcelerate import placed over the weekly study hours (aXcelerate is the source); Skyline changes keep them at those hours or lower.';
alter table public.coe_week_import_exemptions enable row level security;
create policy coe_week_import_exemptions_read on public.coe_week_import_exemptions for select to authenticated using (coalesce(public.cms_is_staff(), false));
select public.admin_view_attach('public.coe_week_import_exemptions');

create or replace function public.coe_week_cap_problem(p_pairs jsonb) returns text
language plpgsql volatile security definer set search_path = public as $$
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
declare v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20); r record; v_h numeric; v_imported numeric;
 -- rule-policy: technical import-coe-cap-exempt 2026-12-05 owner (IMPORT-COE-CAP-EXEMPT): an aXcelerate import is not held to the cap; no configurable value.
 v_import boolean := coalesce(current_setting('axcelerate.importing', true), '') = 'on';
begin
 for r in
  select distinct (j->>'student')::uuid student_id, (j->>'week')::date wk
  from jsonb_array_elements(coalesce(p_pairs, '[]'::jsonb)) j
  where nullif(j->>'student', '') is not null and (j->>'week')::date >= date_trunc('week', current_date)::date
 loop
  -- rule-policy: technical coe-week-exception 2026-12-04 owner (COE-WEEK-EXCEPTION): an excepted week is not held to the cap; no configurable value.
  continue when exists (select 1 from public.coe_week_exceptions x where x.student_id = r.student_id and x.week = r.wk);
  v_h := public.coe_student_week_hours(r.student_id, r.wk);
  -- an imported week over the cap may stay at the hours the import gave it
  select x.hours into v_imported from public.coe_week_import_exemptions x where x.student_id = r.student_id and x.week = r.wk;
  if v_h > greatest(v_cap, coalesce(v_imported, 0)) + 0.001 then
   if v_import then
    insert into public.coe_week_import_exemptions(student_id, week, hours, cap, created_by)
    values (r.student_id, r.wk, round(v_h, 2), v_cap, coalesce(nullif(current_setting('hr.actor', true), '')::uuid, auth.uid()))
    on conflict (student_id, week) do update set hours = excluded.hours;
    insert into public.lms_audit_log(actor, action, entity, entity_id, before, after, reason)
    values (coalesce(nullif(current_setting('hr.actor', true), '')::uuid, auth.uid()), 'coe_week_over_cap_imported', 'student', r.student_id::text,
     case when v_imported is not null then jsonb_build_object('hours', v_imported) end,
     jsonb_build_object('week', r.wk, 'hours', round(v_h, 2), 'cap', v_cap),
 -- rule-policy: technical import-coe-cap-exempt 2026-12-05 owner (IMPORT-COE-CAP-EXEMPT): the owner's wording of the flag; no configurable value.
     format('over %s h/week (imported): %s h in the week of %s', trim_scale(v_cap), trim_scale(round(v_h, 2)), to_char(r.wk, 'FMDD Mon YYYY')));
    continue;
   end if;
   return format('%s would have %s h of classes in the week of %s: a CoE student has %s h a week at most, catch-up and every other batch included.',
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
     coalesce((select nullif(btrim(s.full_name), '') from public.enrollment_students s where s.id = r.student_id), 'A CoE student'),
     trim_scale(round(v_h, 2)), to_char(r.wk, 'FMDD Mon YYYY'),
     trim_scale(v_cap)) || case when v_imported is not null then ' (this week was imported over the cap at ' || trim_scale(v_imported) || ' h)' else '' end;
  end if;
 end loop;
 return null;
end $$;
revoke all on function public.coe_week_cap_problem(jsonb) from public, anon, authenticated;

-- The import's outcome names the weeks it placed over the cap.
do $patch$
declare d text := pg_get_functiondef('public.axcelerate_import_qualification(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure);
  a text := $a$  perform public.axcelerate_link_save(p_connection, p_run, 'qualification', v_ax, 'public.intake_enrolments', v_enrol::text, r || jsonb_build_object('NAME', v_name));$a$;
  b text := $b$  -- IMPORT-COE-CAP-EXEMPT (20261205230000): weeks this import placed over the CoE weekly hours (kept, flagged in the audit log)
  -- rule-policy: technical import-coe-cap-exempt 2026-12-05 owner (IMPORT-COE-CAP-EXEMPT): aXcelerate is the source for imported placements; no configurable value.
  if exists (select 1 from public.coe_week_import_exemptions x where x.student_id = p_student and x.created_at = now()) then
    v_warn := v_warn || to_jsonb((select format('Placed over %s h/week (imported) in %s week(s) from %s: aXcelerate is the source; flagged in the audit log.',
      trim_scale(max(x.cap)), count(*), to_char(min(x.week), 'DD/MM/YYYY')) from public.coe_week_import_exemptions x where x.student_id = p_student and x.created_at = now()));
  end if;
$b$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'IMPORT-COE-CAP-EXEMPT: axcelerate_import_qualification anchor not found once'; end if;
  execute replace(d, a, b || a);
end $patch$;

-- Does the Skyline record an aXcelerate link points at still exist? (unit results are keyed '<enrolment>:<unit>', master calendars by
-- course, attendance by register; a table without a known key counts as existing).
create or replace function public.axcelerate_link_target_exists(p_table text, p_id text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v regclass := to_regclass(p_table); v_key text; v_found boolean;
begin
 if v is null then return false; end if;
 -- rule-policy: technical axcelerate-stale-links 2026-12-05 owner (AXCELERATE-STALE-LINKS): how each linked table is keyed; fixed, no configurable value.
 if v = 'public.lms_unit_students'::regclass then
  return exists (select 1 from public.lms_unit_students u where u.qualification_id::text = split_part(p_id, ':', 1) and u.unit_id = split_part(p_id, ':', 2));
 end if;
 v_key := case
  -- rule-policy: technical axcelerate-stale-links 2026-12-05 owner (AXCELERATE-STALE-LINKS): how each linked table is keyed; fixed, no configurable value.
  when v in ('public.course_coe_timetables'::regclass, 'public.course_voe_calendars'::regclass) then 'course_id'
  when v = 'public.lms_attendance_marks'::regclass then 'register_id'
  when exists (select 1 from pg_attribute a where a.attrelid = v and a.attname = 'id' and a.attnum > 0 and not a.attisdropped) then 'id' end;
 if v_key is null then return true; end if;
 execute format('select exists (select 1 from %s where %I::text = $1)', v, v_key) into v_found using p_id;
 return v_found;
end $$;
revoke all on function public.axcelerate_link_target_exists(text, text) from public, anon, authenticated;

-- The drill-down: the stale aXcelerate links of one kind (or all), for an Admin (or a database session).
create or replace function public.axcelerate_stale_links(p_entity text default null)
returns table(link_id uuid, entity text, axcelerate_id text, label text, target_table text, target_id text, last_imported_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
 if auth.uid() is not null and not coalesce(public.cms_is_admin(), false) then
  raise exception 'Only administrators can list stale aXcelerate links.' using errcode = '42501';
 end if;
 return query select l.id, l.entity, l.axcelerate_id, nullif(btrim(coalesce(l.raw->>'NAME', l.raw->>'CODE', '')), ''), l.target_table, l.target_id, l.last_imported_at
   from public.axcelerate_links l
  where (p_entity is null or l.entity = p_entity) and not public.axcelerate_link_target_exists(l.target_table, l.target_id)
  order by l.entity, l.axcelerate_id;
end $$;
revoke all on function public.axcelerate_stale_links(text) from public, anon;
grant execute on function public.axcelerate_stale_links(text) to authenticated;

-- AVETMISS audit: AVM-AX-001 stale aXcelerate links, one warning per kind with its count (drill down with axcelerate_stale_links(kind)).
do $patch$
declare d text := pg_get_functiondef('public.avetmiss_full_audit(date,date)'::regprocedure);
  a text := '  -- The NAT files of the period.';
  b text := $b$  -- AXCELERATE-STALE-LINKS (20261205230000): aXcelerate links whose Skyline record is gone (a re-import would bring the records back),
  -- one warning per kind with the count; the list is axcelerate_stale_links(kind).
  -- rule-policy: technical axcelerate-stale-links 2026-12-05 owner (AXCELERATE-STALE-LINKS): grouped for staff, never changed here; no configurable value.
  return query select 'axcelerate'::text, 'warning'::text, 'axcelerate_links'::text, s.entity, s.entity, 'AVM-AX-001'::text,
    ('stale aXcelerate links: ' || s.n || ' ' || replace(s.entity, '_', ' ') || case when s.n = 1 then '' else ' records' end
      || ' point at Skyline records that no longer exist (' || s.tables || '); an aXcelerate import would bring them back. List: select * from public.axcelerate_stale_links('''
      || s.entity || ''');')::text
    from (select x.entity, count(*) n, string_agg(distinct x.target_table, ', ') tables from public.axcelerate_stale_links() x group by x.entity) s;

$b$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'AXCELERATE-STALE-LINKS: avetmiss_full_audit anchor not found once'; end if;
  execute replace(d, a, b || a);
end $patch$;

commit;
