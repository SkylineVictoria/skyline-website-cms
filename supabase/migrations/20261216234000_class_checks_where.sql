-- CLASS-CHECKS-WHERE (owner 2026-12-16: "Error" - Create batch showed "DELETE requires a WHERE clause"). Not AVETMISS.
-- class_checks_later_end (20261216233000) emptied its scratch table with a bare DELETE; requests through the API run with the
-- safeupdate guard, which refuses a DELETE without WHERE, so every Create batch failed at the end of laying (the save rolled back,
-- nothing was kept). Same function, the scratch rows are now removed with "where true".
-- rule-policy: technical class-checks-once 2026-12-16 owner (CLASS-CHECKS-ONCE): checks run once after the classes are laid, same rules; no configurable value.
create or replace function public.class_checks_later_end(p_was text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare v_ids uuid[]; v_problem text;
begin
 if coalesce(p_was, '') = 'on' then return; end if; -- an outer laying checks at its end
 perform set_config('lms.class_checks_later', coalesce(p_was, ''), true);
 if to_regclass('pg_temp.lms_later_classes') is null then return; end if;
 select array_agg(distinct l.id) into v_ids from pg_temp.lms_later_classes l where l.coe;
 if v_ids is not null then
  v_problem := public.coe_week_cap_problem(public.coe_week_cap_pairs(v_ids));
  if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 end if;
 update public.lms_unit_students u
    set location_id = coalesce(public.avetmiss_batch_location(u.intake_id, u.student_id, u.unit_id), u.location_id), location_is_auto = true
   from (select distinct l.intake_id, l.unit_id from pg_temp.lms_later_classes l where not l.coe) c
  where u.intake_id = c.intake_id and u.unit_id = c.unit_id and (u.location_id is null or u.location_is_auto);
 delete from pg_temp.lms_later_classes where true; -- CLASS-CHECKS-WHERE: the API's safeupdate guard refuses a DELETE without WHERE
end $function$;
revoke all on function public.class_checks_later_end(text) from public, anon, authenticated;
