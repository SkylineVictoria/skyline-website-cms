-- MULTI-TENANT: the attendance week and month are quicker, with the same answers: a person's time zone is worked out once and not again for every day,
-- a day without punches is not searched for computer starts, and the rules of a day use the division already found for it.
-- rules-register: none quicker screen, changes no rule
do $m$
declare r record; src text; n integer;
begin
 for r in select * from (values
   ('public.hr_att_grid', ' return v_screen || jsonb_build_object(''people'', coalesce((select jsonb_agg(', ' return v_screen || jsonb_build_object(''people'', coalesce((with p as materialized (select x.id, hr.staff_name(x) as name, hr.att_person_tz(x.id) as tz from hr.staff_profiles x
   where coalesce(hr.att_oversees(x.id), false) and (x.status = ''active'' or exists (select 1 from hr.att_days y where y.profile_id = x.id and y.work_date between p_from and p_to)))
  select jsonb_agg('),
   ('public.hr_att_grid', '  from (select x.id, hr.staff_name(x) as name, hr.att_person_tz(x.id) as tz from hr.staff_profiles x
   where coalesce(hr.att_oversees(x.id), false) and (x.status = ''active'' or exists (select 1 from hr.att_days y where y.profile_id = x.id and y.work_date between p_from and p_to))) p), ''[]''::jsonb));', '  from p), ''[]''::jsonb));'),
   ('hr.att_computer_json', 'begin
 for r in select e.id, e.at, c.* from', 'begin
 if p_day is null then return null; end if;
 for r in select e.id, e.at, c.* from'),
   ('hr.att_row_json', 'ru := coalesce(d.rules, hr.att_rules_for(p_profile, p_date));', 'ru := coalesce(d.rules, hr.att_scope_rules(''division'', a.division_id, p_date) || hr.att_scope_rules(''department'', a.department_id, p_date) || hr.att_scope_rules(''person'', p_profile, p_date));')
  ) v(fn, was, now_) loop
  src := replace(pg_get_functiondef(r.fn::regproc), E'\r', ''); n := (length(src) - length(replace(src, replace(r.was, E'\r', ''), ''))) / length(replace(r.was, E'\r', ''));
  if n <> 1 then raise exception 'MULTI-TENANT: "%" was found % times in %', r.was, n, r.fn; end if;
  execute replace(src, replace(r.was, E'\r', ''), replace(r.now_, E'\r', ''));
 end loop;
end $m$;
select tenancy.hand_over();
