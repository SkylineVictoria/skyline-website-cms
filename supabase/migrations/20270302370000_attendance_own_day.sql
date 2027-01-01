-- MULTI-TENANT: the hours, breaks and place of a division start on a day of the division's own time zone, and a person's move to it too. Which time zone
-- that is was looked up with the organisation's day. Late in the evening a division further east is already on the next day, so a division added then had
-- no hours, no breaks and no place to check until midnight of the organisation, and a person moved there kept the old one. Each row is now read on its own day.
-- Nothing changes while the organisation and its divisions are on the same day.
-- rules-register: none no rule changes; the chosen hours now count from the day they were chosen for
create or replace function hr.att_tz(p_division uuid) returns text language sql stable security definer set search_path to 'hr', 'pg_temp' as $function$
 select coalesce(
  (select r.rules->>'timeZone' from hr.att_rules r where r.scope = 'division' and r.scope_id = p_division
    and r.starts_on <= greatest((now() at time zone tenancy.zone())::date, (now() at time zone coalesce(r.rules->>'timeZone', tenancy.zone()))::date)
   order by r.starts_on desc, r.id desc limit 1), hr.tz());
$function$;

create or replace function hr.att_person_tz(p_profile uuid) returns text language sql stable security definer set search_path to 'hr', 'pg_temp' as $function$
 select hr.att_tz((select p.division_id from hr.att_person_on(p_profile, greatest((now() at time zone tenancy.zone())::date,
  (select max(a.starts_on) from hr.att_people a where a.profile_id = p_profile and a.starts_on <= (now() at time zone hr.att_tz(a.division_id))::date))) p));
$function$;

-- the department on the job form, and whose manager a person is, follow the same day
create or replace function hr.att_person_today(p_profile uuid) returns date language sql stable security definer set search_path to 'hr', 'pg_temp' as $function$
 select greatest((now() at time zone tenancy.zone())::date, (now() at time zone hr.att_person_tz(p_profile))::date);
$function$;
revoke all on function hr.att_person_today(uuid) from public, anon, authenticated;
do $$ begin
  if tenancy.rewrite(array['hr.department_follow'], 'v_today date := hr\.local_date\(now\(\)\)', 'v_today date := hr.att_person_today(p_profile)') <> 1
    or tenancy.rewrite(array['hr.att_oversees'], 'att_person_on\(p_profile, \(now\(\) at time zone tenancy\.zone\(\)\)::date\)', 'att_person_on(p_profile, hr.att_person_today(p_profile))') <> 1
    or tenancy.rewrite(array['public.approvals_waiting'], 'att_person_on\(q\.profile_id, v_today\)', 'att_person_on(q.profile_id, hr.att_person_today(q.profile_id))') <> 1
  then raise exception 'A place that reads where a person works was not changed'; end if;
end $$;

select tenancy.hand_over();
