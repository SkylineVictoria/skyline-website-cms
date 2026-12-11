-- UNIT-WEEK-ALIGN (owner 2026-12-11), once now, the first 2 courses (by id; the others in 20261211170210 to 20261211170230, to keep each apply short): every course's future VoE master dates on Monday-Sunday weeks (master_week_relay,
-- 20261211170000); batches follow through master_follow_apply at commit. course_voe_units_apply (it re-applies every VoE intake for each
-- row) is off during the re-lay; the open VoE intakes of the courses re-laid here are applied once at the end instead.
-- rule-policy: technical unit-week-align 2026-12-11 owner (UNIT-WEEK-ALIGN): Monday to Sunday units; no configurable value.
alter table public.course_voe_units disable trigger course_voe_units_apply;
do $$
declare c record; v_n integer := 0;
begin
 for c in select x.course_id from (select distinct course_id from public.course_voe_units) x order by x.course_id limit 2 loop v_n := v_n + public.master_week_relay('voe', c.course_id); end loop;
 for c in select ci.id from public.course_intakes ci where coalesce(ci.status, 'open') <> 'closed' and lower(coalesce(ci.study_load, '')) = 'voe'
   and ci.course_id in (select x.course_id from (select distinct course_id from public.course_voe_units) x order by x.course_id limit 2) order by ci.start_date, ci.id loop
  perform public.course_master_apply_intake(c.id);
 end loop;
 raise notice 'UNIT-WEEK-ALIGN: % VoE master rows moved to Monday-Sunday weeks', v_n;
end $$;
set constraints all immediate; -- batches follow now, so the trigger can be switched back on
alter table public.course_voe_units enable trigger course_voe_units_apply;
