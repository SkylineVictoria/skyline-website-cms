-- VOE-WEEK-CAP (owner 2026-12-13: "for coe up to 20 hr in week, for voe up to 40"): CoE hours a week are the rule lms.coe_weekly_study_hours
-- (20) everywhere; a course's VoE hours a week (cms_courses.voe_weekly_hours, used by every VoE batch week, master calendar and PreReq run)
-- had no ceiling. Now a value above the rule lms.voe_weekly_study_hours (40) is refused when it is written (rows already stored are not
-- re-checked; hosted's one course has 40).
-- rule-policy: technical voe-week-cap 2026-12-13 owner (VOE-WEEK-CAP): the ceiling is the rule lms.voe_weekly_study_hours; no configurable value here.
create or replace function public.cms_courses_voe_hours_cap() returns trigger
 language plpgsql set search_path to 'public' as $function$
declare v_max numeric := public.rule_num('lms.voe_weekly_study_hours', 40);
begin
 if new.voe_weekly_hours is not null and new.voe_weekly_hours > v_max then
  raise exception 'VoE hours a week can be at most % h.', trim_scale(v_max) using errcode = '23514';
 end if;
 return new;
end $function$;

drop trigger if exists cms_courses_voe_hours_cap on public.cms_courses;
create trigger cms_courses_voe_hours_cap before insert or update of voe_weekly_hours on public.cms_courses
 for each row execute function public.cms_courses_voe_hours_cap();
revoke all on function public.cms_courses_voe_hours_cap() from public, anon, authenticated;
