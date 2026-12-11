-- UNIT-WEEK-ALIGN (owner 2026-12-11), once now, first 3 courses (by id; the rest in the next file, to keep each apply short): every course's future CoE master dates on Monday-Sunday weeks (master_week_relay,
-- 20261211170000); open CoE intakes take them in 20261211170110; batches follow through master_follow_apply at commit. Units that have started keep their dates.
-- rule-policy: technical unit-week-align 2026-12-11 owner (UNIT-WEEK-ALIGN): Monday to Sunday units; no configurable value.
do $$
declare c record; v_n integer := 0;
begin
 for c in select x.course_id from (select distinct course_id from public.course_coe_units) x order by x.course_id limit 3 loop v_n := v_n + public.master_week_relay('coe', c.course_id); end loop;
 raise notice 'UNIT-WEEK-ALIGN: % CoE master rows moved to Monday-Sunday weeks', v_n;
end $$;
