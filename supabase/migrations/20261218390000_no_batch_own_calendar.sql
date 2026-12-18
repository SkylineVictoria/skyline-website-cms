-- NO-BATCH-OWN-CALENDAR (owner 2026-12-18: "remove the two unused calendar switches (own_calendar, manual_override) and their UI on the
-- Cohorts page. It matches the rule that batches always follow the master, with no batch-own calendars. First confirm no batch has either
-- switch on."): hosted had 0 batches with own_calendar and 0 batch units with manual_override on 2026-12-18 (checked again below: the
-- migration stops if any row has one on).
-- * Dropped: intake_batches.own_calendar, intake_batch_units.manual_override, the guard trigger a0_batch_master_only (it only refused
--   own_calendar = true) and the own-calendar commands batch_calendar_choose, batch_calendar_save and batch_unit_dates (they only worked
--   for a Regular batch with its own calendar, so they always refused).
-- * Kept, without the switch: regular_master_batch, parallel_follow_source, master_rows_release_removed_cohorts, inherit_sign_batch_unit,
--   batch_calendar_get / batch_drawer / batch_change_options (no ownCalendar key any more).
-- No AVETMISS data (a batch's own unit dates are not reported).
-- rule-policy: technical no-batch-own-calendar 2026-12-18 owner (NO-BATCH-OWN-CALENDAR): every batch follows the master calendar; no switch; no configurable value.
-- rules-register: NO-BATCH-OWN-CALENDAR

do $chk$ begin
  if exists (select 1 from public.intake_batches where own_calendar) or exists (select 1 from public.intake_batch_units where manual_override) then
    raise exception 'A batch still has its own calendar or a unit date override: stop and ask the owner.';
  end if;
end $chk$;

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); i int; n int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 3 loop
    n := (length(v_def) - length(replace(v_def, p_pairs[i * 3 - 2], ''))) / length(p_pairs[i * 3 - 2]);
    if n <> p_pairs[i * 3]::int then raise exception '%: expected % copies of "%", found %', p_fn, p_pairs[i * 3], left(p_pairs[i * 3 - 2], 80), n; end if;
    v_def := replace(v_def, p_pairs[i * 3 - 2], p_pairs[i * 3 - 1]);
  end loop;
  execute v_def;
end $f$;
-- The same with a regular expression (for a piece that runs over line ends), checking the number of matches.
create or replace function pg_temp.patch_re(p_fn regprocedure, p_pattern text, p_new text, p_expect int) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); n int;
begin
  select count(*) into n from regexp_matches(v_def, p_pattern, 'g');
  if n <> p_expect then raise exception '%: expected % match(es) of [%], found %', p_fn, p_expect, p_pattern, n; end if;
  execute regexp_replace(v_def, p_pattern, p_new, 'g');
end $f$;

-- The commands and the guard that existed only for a batch's own calendar.
drop trigger if exists a0_batch_master_only on public.intake_batches;
drop function if exists public.batch_master_only();
drop function if exists public.batch_calendar_choose(uuid, boolean);
drop function if exists public.batch_calendar_save(uuid, jsonb);
drop function if exists public.batch_unit_dates(uuid, date, date);

-- The readers, without the switch.
select pg_temp.patch_re('public.regular_master_batch(uuid)'::regprocedure, '\s+and not b\.own_calendar\)', ')', 1);
select pg_temp.patch_fn('public.parallel_follow_source(uuid)'::regprocedure, array[' and not coalesce(x.manual_override, false)', '', '1']);
select pg_temp.patch_fn('public.master_rows_release_removed_cohorts()'::regprocedure, array['(b.archived_at is not null or b.own_calendar)', 'b.archived_at is not null', '2']);
select pg_temp.patch_re('public.inherit_sign_batch_unit(uuid, date)'::regprocedure,
  'elsif coalesce\(b\.own_calendar, false\) then\s+v_state := ''changed''; v_from := ''Own calendar''; v_why := ''This batch has its own calendar, not the master\.'';\s+', '', 1);
select pg_temp.patch_fn('public.batch_calendar_get(uuid)'::regprocedure, array['''ownCalendar'', b.own_calendar, ', '', '1']);
select pg_temp.patch_fn('public.batch_change_options(uuid)'::regprocedure, array['''ownCalendar'', coalesce(x.own_calendar, false),', '', '1']);
select pg_temp.patch_fn('public.batch_drawer(uuid)'::regprocedure, array['''ownCalendar'', coalesce(b.own_calendar, false),', '', '1']);

alter table public.intake_batches drop column own_calendar;
alter table public.intake_batch_units drop column manual_override;

