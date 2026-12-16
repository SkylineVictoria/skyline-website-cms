-- BATCH-FLOW-FAST (owner 2026-12-16: "Fix whole batch flow plz properly"). Not AVETMISS (no reportable column added or changed).
-- After CLASS-CHECKS-ONCE, hosted rolled-back probes of Create batch (AUR30620) still spent: 15 s in coe_week_cap_problem (one
-- coe_student_week_hours call per student and week, each calling enrolment_in_session for every class of the intake that week:
-- 1.4 ms x 7,668 rows for ONE student; it grows with every student) and 11 s in 22,030 rule_value lookups inside the PreReq runs sync.
-- Now: coe_week_hours_many works out the same hours for all (student, week) pairs in one read, calling enrolment_in_session once per
-- distinct (enrolment, batch, unit) instead of once per class; coe_week_cap_problem uses it and only looks closer at weeks over the cap
-- (same exceptions, import exemptions and message). Inside a PreReq runs sync a business rule is looked up once (rule_value memo keyed by a
-- per-sync generation, so a lookup outside a sync is never memoised). Same rules, same results; no job and no queue.

-- rule-policy: technical batch-flow-fast 2026-12-16 owner (BATCH-FLOW-FAST): the same CoE week hours worked out in one read; no configurable value.
create or replace function public.coe_week_hours_many(p_pairs jsonb)
 returns table(student_id uuid, week date, hours numeric)
 language sql stable security definer set search_path to 'public'
as $function$
 with p as materialized (
   select distinct (j->>'student')::uuid student_id, (j->>'week')::date wk
     from jsonb_array_elements(coalesce(p_pairs, '[]'::jsonb)) j where nullif(j->>'student', '') is not null and nullif(j->>'week', '') is not null),
 e as materialized (
   select e.id, e.student_id, e.intake_id from public.intake_enrolments e
    where e.student_id in (select p.student_id from p) and e.enrolment_type = 'CoE' and e.archived_at is null
      and e.status in ('active', 'deferred', 'suspended')),
 -- classes of the student's unit batches (batch_allocations), as coe_student_week_hours
 a as materialized (
   select p.student_id, p.wk, cs.id, cs.start_time, cs.end_time, cs.session_date, e.id eid
     from p join e on e.student_id = p.student_id
     join public.batch_allocations ba on ba.enrolment_id = e.id and ba.allocation_status in ('active', 'suspended')
     join public.class_sessions cs on cs.unit_batch_id = ba.batch_id and cs.status <> 'cancelled' and cs.session_date between p.wk and p.wk + 6),
 -- classes of the student's intake that week
 b as materialized (
   select p.student_id, p.wk, cs.id, cs.start_time, cs.end_time, cs.session_date, e.id eid, cs.batch_id, cs.unit_id
     from p join e on e.student_id = p.student_id
     join public.class_sessions cs on cs.intake_id = e.intake_id and cs.status <> 'cancelled' and cs.session_date between p.wk and p.wk + 6),
 -- enrolment_in_session and the enrolment's units depend on (enrolment, batch, unit) only, not on the day: worked out once each
 k as materialized (
   select x.eid, x.batch_id, x.unit_id, public.enrolment_in_session(x.eid, x.batch_id, x.unit_id)
          and (x.unit_id is null or exists (select 1 from public.rto_enrolment_units(x.eid) eu where eu.unit_id = x.unit_id)) ok
     from (select distinct b.eid, b.batch_id, b.unit_id from b) x),
 s as (
   select a.student_id, a.wk, a.id, a.start_time, a.end_time, a.session_date, a.eid from a
   union all
   select b.student_id, b.wk, b.id, b.start_time, b.end_time, b.session_date, b.eid from b
     join k on k.eid = b.eid and k.batch_id is not distinct from b.batch_id and k.unit_id is not distinct from b.unit_id
    where k.ok),
 q as (
   select distinct s.student_id, s.wk, s.id, s.start_time, s.end_time from s
    where not exists (select 1 from public.enrolment_pauses pz where pz.enrolment_id = s.eid and pz.start_date <= s.session_date
                        and coalesce(pz.actual_return, pz.expected_return, 'infinity'::date) > s.session_date))
 select p.student_id, p.wk, coalesce(sum(extract(epoch from q.end_time - q.start_time) / 3600.0), 0)
   from p left join q on q.student_id = p.student_id and q.wk = p.wk
  group by p.student_id, p.wk;
$function$;

revoke all on function public.coe_week_hours_many(jsonb) from public, anon, authenticated;
comment on function public.coe_week_hours_many(jsonb) is 'BATCH-FLOW-FAST: the CoE class hours of many (student, week) pairs in one read, the same as coe_student_week_hours for each. Not AVETMISS.';

CREATE OR REPLACE FUNCTION public.coe_week_cap_problem(p_pairs jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
declare v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20); r record; v_h numeric; v_imported numeric;
 -- rule-policy: technical import-coe-cap-exempt 2026-12-05 owner (IMPORT-COE-CAP-EXEMPT): an aXcelerate import is not held to the cap; no configurable value.
 v_import boolean := coalesce(current_setting('axcelerate.importing', true), '') = 'on';
begin
 -- BATCH-FLOW-FAST: the hours of every (student, week) in one read; only a week over the cap is looked at closer (same rules as before)
 for r in
  select h.student_id, h.week wk, h.hours
  from public.coe_week_hours_many((select coalesce(jsonb_agg(j), '[]'::jsonb) from jsonb_array_elements(coalesce(p_pairs, '[]'::jsonb)) j
                                    where nullif(j->>'student', '') is not null and (j->>'week')::date >= date_trunc('week', current_date)::date)) h
  where h.hours > v_cap + 0.001
  order by h.student_id, h.week
 loop
  -- rule-policy: technical coe-week-exception 2026-12-04 owner (COE-WEEK-EXCEPTION): an excepted week is not held to the cap; no configurable value.
  continue when exists (select 1 from public.coe_week_exceptions x where x.student_id = r.student_id and x.week = r.wk);
  v_h := r.hours;
  -- an imported week over the cap may stay at the hours the import gave it
  v_imported := null;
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
end $function$;

CREATE OR REPLACE FUNCTION public.rule_value(p_id text, p_default jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v jsonb; v_scope text := ''; v_gen text := coalesce(current_setting('lms.rv_gen', true), ''); v_key text; v_memo text;
begin
  -- BATCH-FLOW-FAST: inside a PreReq runs sync (lms.rv_gen set for that sync only) a rule is looked up once
  if v_gen <> '' then
    v_key := 'lms.rv_' || md5(v_gen || '|' || p_id);
    v_memo := current_setting(v_key, true);
    if v_memo is not null and v_memo <> '' then
      if v_memo = '~' then return p_default; end if;
      return v_memo::jsonb;
    end if;
  end if;
  begin v_scope := coalesce(public.tenant_current()::text, ''); exception when others then v_scope := ''; end;
  begin v := public.business_rule_evaluate(v_scope, p_id, '{}'::jsonb); exception when others then v := null; end;
  if (v is null or v = 'null'::jsonb) and v_scope <> '' then
    begin v := public.business_rule_evaluate('', p_id, '{}'::jsonb); exception when others then v := null; end;
  end if;
  if v_gen <> '' then
    perform pg_catalog.set_config(v_key, case when v is null or v = 'null'::jsonb then '~' else v::text end, true);
  end if;
  if v is null or v = 'null'::jsonb then return p_default; end if;
  return v;
end $function$;

-- the sync sets the memo generation for itself only (an outer sync keeps its own)
do $do$
declare d text;
begin
 d := pg_get_functiondef('public.prereq_batch_runs_sync(text, text, uuid)'::regprocedure);
 if position('v_later text; v_dl text; v_ld text;' in d) = 0 or position(' v_later := public.class_checks_later_begin();' in d) = 0
    or position(' perform set_config(''lms.prereq_units_memo'', v_memo, true);' in d) = 0 then
  raise exception 'BATCH-FLOW-FAST: prereq_batch_runs_sync is not the expected version';
 end if;
 d := replace(d, 'v_later text; v_dl text; v_ld text;', 'v_later text; v_dl text; v_ld text; v_gen text := coalesce(current_setting(''lms.rv_gen'', true), '''');');
 d := replace(d, ' v_later := public.class_checks_later_begin();',
   ' -- BATCH-FLOW-FAST: business rules looked up once in this sync (rule_value memo)' || chr(10)
   || ' if v_gen = '''' then perform set_config(''lms.rv_gen'', md5(clock_timestamp()::text || random()::text), true); end if;' || chr(10)
   || ' v_later := public.class_checks_later_begin();');
 d := replace(d, ' perform set_config(''lms.prereq_units_memo'', v_memo, true);',
   ' perform set_config(''lms.rv_gen'', v_gen, true);' || chr(10) || ' perform set_config(''lms.prereq_units_memo'', v_memo, true);');
 execute d;
end $do$;

-- SAFE-DELETES: batch_fill_staff (taking a trainer off a course, pulling a trainer / room) emptied its scratch table with a bare DELETE,
-- which the API's safeupdate guard refuses ("DELETE requires a WHERE clause"); same function, "where true"
do $do$
declare d text;
begin
 d := pg_get_functiondef('public.batch_fill_staff(uuid, text, uuid)'::regprocedure);
 if position('  delete from _fill;' in d) = 0 then raise exception 'BATCH-FLOW-FAST: batch_fill_staff is not the expected version'; end if;
 d := replace(d, '  delete from _fill;', '  delete from _fill where true; -- SAFE-DELETES: the API''s safeupdate guard refuses a DELETE without WHERE');
 execute d;
end $do$;
