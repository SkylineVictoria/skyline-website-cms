-- CATCH-UP-WHERE-AND-RETURN (owner 2026-12-07, screenshot of the Students list catch-up popup: "DELETE requires a WHERE clause"; "the calendar
-- can't allow the deferred time: the time must be after the student returned").
-- 1. The API's safe-update guard refuses a DELETE without WHERE, so "Make it and assign" failed in catch_up_week_create. Every public
--    function that resets a table with a bare "delete from <table>;" now says "delete from <table> where true;" (same rows, guard
--    satisfied): catch_up_week_create, catch_up_days_create, catch_up_unit_edit, rto_course_flow, tga_nominal_hours_parse,
--    hr_xero_sync_store (on hosted 2026-12-07). The bodies are rewritten in place from the current definitions; nothing else changes.
-- 2. catch_up_need's earliest start is the student's latest pause's return (actual return, else expected return), today at the earliest,
--    also once the pause has ended. Before, only an open pause counted, so a student already returned with a future return date
--    (deferral 7 Dec 2026, back 9 Jan 2027) could get catch-up classes inside the deferral. catch_up_week_create already refuses a start
--    before it, and the popup's start date cannot go before it.
-- AVETMISS impact: none.
begin;

do $fix$
declare r record; v_def text; v_new text;
begin
  for r in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) ~* 'delete\s+from\s+[a-z_.]+\s*;' loop
    v_def := pg_get_functiondef(r.oid);
    v_new := regexp_replace(v_def, '(delete\s+from\s+[a-z_.]+)\s*;', '\1 where true;', 'gi');
    if v_new <> v_def then execute v_new; end if;
  end loop;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) ~* 'delete\s+from\s+[a-z_.]+\s*;') then
    raise exception 'A public function still has a DELETE without WHERE.';
  end if;
end $fix$;

create or replace function public.catch_up_need(p_enrolment uuid, p_unit text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare m jsonb; u jsonb; v_back date;
begin
 m := public.enrolment_missed(p_enrolment);
 select x into u from jsonb_array_elements(m->'units') x where x->>'unitId' = p_unit;
 -- rule-policy: technical catch-up-after-return 2026-12-07 owner (CATCH-UP-WHERE-AND-RETURN): catch-up starts once the student is back from the latest pause; no configurable value.
 select greatest(current_date, coalesce(p.actual_return, p.expected_return, current_date)) into v_back
   from public.enrolment_pauses p where p.enrolment_id = p_enrolment order by p.start_date desc limit 1;
 return jsonb_build_object('unitId', p_unit, 'code', (select code from public.cms_course_units where id = p_unit),
   'hours', case when coalesce((u->>'missedClasses')::integer, 0) > 0 then (u->>'missedHours')::numeric
                 else coalesce((u->>'unitHours')::numeric, (select coalesce(nullif(slit_hours, 0), nullif(nominal_hours, 0)) from public.cms_course_units where id = p_unit)) end,
   'missed', coalesce((u->>'missedClasses')::integer, 0) > 0, 'missedHours', coalesce((u->>'missedHours')::numeric, 0), 'missedClasses', coalesce((u->>'missedClasses')::integer, 0),
   'unitHours', (u->>'unitHours')::numeric, 'earliest', coalesce(v_back, current_date));
end $function$;

commit;
