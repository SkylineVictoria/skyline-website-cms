-- UNIT-WEEK-ALIGN (owner 2026-12-11), once now, the courses after the first 3 (by id): every course's future CoE master dates on Monday-Sunday weeks (master_week_relay,
-- 20261211170000); open CoE intakes take them; batches follow through master_follow_apply at commit. Units that have started keep their dates.
-- rule-policy: technical unit-week-align 2026-12-11 owner (UNIT-WEEK-ALIGN): Monday to Sunday units; no configurable value.
do $$
declare c record; v_n integer := 0;
begin
 for c in select x.course_id from (select distinct course_id from public.course_coe_units) x order by x.course_id offset 3 loop v_n := v_n + public.master_week_relay('coe', c.course_id); end loop;
 for c in select id from public.course_intakes where coalesce(status, 'open') <> 'closed' and lower(coalesce(study_load, '')) = 'coe' order by start_date, id loop
  perform public.course_master_apply_intake(c.id);
 end loop;
 raise notice 'UNIT-WEEK-ALIGN: % CoE master rows moved to Monday-Sunday weeks', v_n;
end $$;
