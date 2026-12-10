-- COE-WEEK-ONE-SET (owner, 2026-12-06, on the BSB80120 CoE Regular batch showing 100 h a week: "admin can't allow more than 20 h for a
-- CoE batch at all; remove all which is wrong").
-- The course's CoE week (cohort_week_intake: the weekly classes its CoE Regular batch follows) held one Mon-Fri set per old aXcelerate class
-- imported into it (5 sets of 20 h = 100 h). The batch's own classes were right (one a day, 20 h); only the week shown and edited was wrong.
--  * Clean-up: in a CoE week over lms.coe_weekly_study_hours (20) h, only the set that matches the Regular batch's classes from today on
--    (weekday, times, trainer, room) is kept; the other sets are removed. Only weekly class-time rows are removed: no class, student, result
--    or attendance is touched.
--  * Guard: intake_class_times_coe_cap counts a CoE week of a course (cohort_week_intake) as one week, whatever batch each row names, so it
--    can never pass 20 h again (the aXcelerate import's timetable helpers report the refusal as a note and go on).
-- rule-policy: technical coe-week-cap 2026-12-06 owner (COE-WEEK-ONE-SET): a CoE week is lms.coe_weekly_study_hours (20) h at most, counted per course week; no value of its own.
begin;

do $fix$
declare r record; v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20); v_reg uuid; v_keep uuid; v_n integer;
begin
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('rto.auto_place', 'on', true);
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('axcelerate.importing', 'on', true);
 for r in select g.id gid, g.course_id, public.cohort_week_intake(g.course_id, g.calendar) wk
            from public.cohort_groups g where lower(g.calendar) = 'coe' and g.archived_at is null loop
  continue when r.wk is null;
  continue when (select coalesce(sum(extract(epoch from t.end_time - t.start_time) / 3600.0), 0) from public.intake_class_times t where t.intake_id = r.wk) <= v_cap + 0.001;
  select b.id into v_reg from public.intake_batches b
   where b.group_id = r.gid and b.cohort_type = 'regular' and b.parallel_of is null and b.archived_at is null order by b.created_at limit 1;
  select t.batch_id into v_keep from public.intake_class_times t where t.intake_id = r.wk
   group by t.batch_id
   having sum(extract(epoch from t.end_time - t.start_time) / 3600.0) <= v_cap + 0.001
   order by sum(case when exists (select 1 from public.class_sessions s where s.batch_id = v_reg and s.status = 'scheduled' and s.session_date >= current_date
                  and extract(isodow from s.session_date) = t.weekday and s.start_time = t.start_time and s.end_time = t.end_time
                  and s.trainer_id is not distinct from t.trainer_id and s.room_id is not distinct from t.room_id) then 1 else 0 end) desc,
            count(*) desc, t.batch_id::text
   limit 1;
  continue when v_keep is null;
  delete from public.intake_class_times t where t.intake_id = r.wk and t.batch_id is distinct from v_keep;
  get diagnostics v_n = row_count;
  raise notice 'COE-WEEK-ONE-SET: course % week %: kept the classes of batch %, removed % rows', r.course_id, r.wk, v_keep, v_n;
 end loop;
 perform set_config('axcelerate.importing', '', true);
 perform set_config('rto.carry_over_planning', '', true);
 perform set_config('rto.auto_place', '', true);
 perform set_config('lms.master_sync', '', true);
end $fix$;

do $patch$
declare d text; a text; n integer;
begin
  d := pg_get_functiondef('public.intake_class_times_coe_cap()'::regprocedure);
  a := $a$  select t.intake_id, t.batch_id, sum(extract(epoch from t.end_time - t.start_time) / 3600.0) h$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'intake_class_times_coe_cap: anchor 1 found % times', n; end if;
  d := replace(d, a, $b$  -- COE-WEEK-ONE-SET: a course's CoE week (cohort_week_intake) is one week, whatever batch each row names.
  select t.intake_id, case when exists (select 1 from public.cohort_groups g where lower(g.calendar) = 'coe' and g.archived_at is null
                                          and public.cohort_week_intake(g.course_id, g.calendar) = t.intake_id) then null else t.batch_id end as batch_id,
         sum(extract(epoch from t.end_time - t.start_time) / 3600.0) h$b$);
  a := $a$  group by t.intake_id, t.batch_id$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'intake_class_times_coe_cap: anchor 2 found % times', n; end if;
  d := replace(d, a, $b$  group by 1, 2$b$);
  execute d;
end $patch$;

commit;
