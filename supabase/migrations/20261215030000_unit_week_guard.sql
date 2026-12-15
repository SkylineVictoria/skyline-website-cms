-- UNIT-WEEK-GUARD (owner 2026-12-15: "every batch unit starting Monday and finishing Sunday only, no dragging in other week, in prereq
-- and also regular both"; "Yes add the guard"): the database refuses a unit that starts on a day other than Monday or ends on a day
-- other than Sunday, on the Regular and PreReq batch units and on the CoE / VoE master calendars (a PreReq calendar's own start date is
-- only where its planning starts; the PreReq runs and units it lays are Monday to Sunday and are checked as batch units).
-- Only values written from now on are checked (an update that leaves the dates as they are passes); catch-up and other batch kinds
-- keep their own days; an aXcelerate import (axcelerate.importing = 'on') keeps aXcelerate's own unit dates.

create or replace function public.unit_week_guard()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare v_type text; v_what text;
begin
 -- rule-policy: technical unit-week-guard 2026-12-15 owner (UNIT-WEEK-GUARD): a unit runs Monday to Sunday; no configurable value.
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return new; end if;
 if tg_op = 'UPDATE' and new.start_date is not distinct from old.start_date and new.end_date is not distinct from old.end_date then return new; end if;
 v_what := case tg_table_name when 'course_coe_units' then 'CoE master calendar unit' when 'course_voe_units' then 'VoE master calendar unit' else 'batch unit' end;
 if tg_table_name = 'intake_batch_units' then
  select b.cohort_type into v_type from public.intake_batches b where b.id = new.batch_id;
  -- rule-policy: technical unit-week-guard 2026-12-15 owner (UNIT-WEEK-GUARD): Regular and PreReq batches only; no configurable value.
  if coalesce(v_type, '') not in ('regular', 'prerequisite') then return new; end if;
  v_what := case v_type when 'prerequisite' then 'PreReq batch unit' else 'Regular batch unit' end;
 end if;
 if new.start_date is not null and extract(isodow from new.start_date) <> 1 then
  raise exception 'A % starts on a Monday (% is a %).', v_what, new.start_date, trim(to_char(new.start_date, 'Day')) using errcode = '23514';
 end if;
 if new.end_date is not null and extract(isodow from new.end_date) <> 7 then
  raise exception 'A % ends on a Sunday, so it does not run into the next week (% is a %).', v_what, new.end_date, trim(to_char(new.end_date, 'Day')) using errcode = '23514';
 end if;
 return new;
end $function$;

drop trigger if exists intake_batch_units_week_guard on public.intake_batch_units;
create trigger intake_batch_units_week_guard before insert or update of start_date, end_date on public.intake_batch_units
 for each row execute function public.unit_week_guard();
drop trigger if exists course_coe_units_week_guard on public.course_coe_units;
create trigger course_coe_units_week_guard before insert or update of start_date, end_date on public.course_coe_units
 for each row execute function public.unit_week_guard();
drop trigger if exists course_voe_units_week_guard on public.course_voe_units;
create trigger course_voe_units_week_guard before insert or update of start_date, end_date on public.course_voe_units
 for each row execute function public.unit_week_guard();
