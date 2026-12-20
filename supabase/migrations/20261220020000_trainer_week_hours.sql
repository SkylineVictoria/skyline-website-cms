-- TRAINER-WEEK-HOURS (owner 2026-12-20: "For trainor we need assign max hrs per week ... suppose that's 20 hrs out of which we need to assign
-- billable and nonbillanle hrs so need to show 3 columns billable non billable and max per week"; "Staff don't need it only trainer";
-- "Must equal max"; "he can be booked for max hrs per week but billable hrs need to be track separately ... trainor can't be booked more than
-- 20 hrs"; "Admin put those not trainer"; billable per batch: "Yes admin mark it"). Not AVETMISS (no reportable column added or changed).
-- 1. hr.trainer_week_limits: per trainer, Max hours a week = Billable + Non-billable (enforced), set only by an Admin / RTO Manager
--    (trainer_week_limits_set; a trainer only, not other staff). No row = no weekly limit (as before).
-- 2. intake_batches.billable (default true): an Admin / RTO Manager marks a batch billable or non-billable (batch_billable_set). A class's
--    hours count as billable or non-billable from its batch; a class without a batch (a catch-up unit batch) counts as billable.
-- 3. A trainer cannot be booked for more than their Max hours in any week (Monday to Sunday), billable and non-billable together: the
--    statement triggers on class_sessions (and the once-at-the-end check of CLASS-CHECKS-ONCE) refuse the save that takes a week from today
--    on over the Max (23514, naming the trainer, the week and the hours). Tentative (soft) and cancelled classes do not count; joined classes
--    at the same time count once. Past weeks are not re-checked; an aXcelerate import is not held to it (like the CoE cap).
-- 4. trainer_week_hours(p_monday): for Resources > Trainers, per trainer the set Max / Billable / Non-billable and the hours booked that week.
-- Rollback (manual): drop the two triggers, trainer_week_cap_* / trainer_week_* functions, batch_billable_set, the column and the table;
-- put back class_checks_later_end without the trainer check.
-- rules-register: TRAINER-WEEK-HOURS
begin;

-- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): Max = Billable + Non-billable, per trainer; no configurable value.
create table if not exists hr.trainer_week_limits (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  max_hours numeric(5,2) not null check (max_hours > 0 and max_hours <= 80),
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  billable_hours numeric(5,2) not null check (billable_hours >= 0),
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  non_billable_hours numeric(5,2) not null check (non_billable_hours >= 0),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint trainer_week_limits_adds_up check (billable_hours + non_billable_hours = max_hours)
);
-- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
comment on table hr.trainer_week_limits is 'TRAINER-WEEK-HOURS: a trainer''s most hours a week (billable + non-billable), set by an Admin / RTO Manager.';
alter table hr.trainer_week_limits enable row level security;
revoke all on hr.trainer_week_limits from public, anon, authenticated;
-- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
select public.admin_view_attach('hr.trainer_week_limits'::regclass); -- VIEW-AS-GUARD: writes made in Switch view are logged

-- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
alter table public.intake_batches add column if not exists billable boolean not null default true;
-- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
comment on column public.intake_batches.billable is 'TRAINER-WEEK-HOURS: the batch''s class hours count as billable (true) or non-billable trainer hours; set by an Admin / RTO Manager.';

-- Hours a trainer is booked per week: distinct class times (joined classes once), scheduled and not tentative.
create or replace function public.trainer_week_booked(p_trainers uuid[], p_from date, p_to date)
 returns table(trainer_id uuid, week date, hours numeric, billable numeric, non_billable numeric)
 language sql stable security definer set search_path to 'public' as $function$
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): booked hours from scheduled classes, billable from the batch; no configurable value.
  with blocks as (
    select cs.trainer_id, cs.session_date, cs.start_time, cs.end_time, bool_or(coalesce(b.billable, true)) as billable
      from public.class_sessions cs left join public.intake_batches b on b.id = cs.batch_id
     -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
     where cs.trainer_id = any(p_trainers) and cs.status = 'scheduled' and not cs.soft
       and cs.session_date between p_from and p_to
     group by 1, 2, 3, 4)
  select trainer_id, date_trunc('week', session_date)::date,
         round(sum(extract(epoch from (end_time - start_time)) / 3600.0)::numeric, 2),
         round(coalesce(sum(extract(epoch from (end_time - start_time)) / 3600.0) filter (where billable), 0)::numeric, 2),
         round(coalesce(sum(extract(epoch from (end_time - start_time)) / 3600.0) filter (where not billable), 0)::numeric, 2)
    from blocks group by 1, 2;
$function$;
revoke all on function public.trainer_week_booked(uuid[], date, date) from public, anon, authenticated;

-- The check: the (trainer, week) pairs of the given classes, from this week on, over the trainer's Max.
create or replace function public.trainer_week_cap_problem(p_ids uuid[])
 returns text language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare r record; v_from date := date_trunc('week', public.course_intake_today())::date;
begin
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): an aXcelerate import is not held to the weekly limit; no configurable value.
 if p_ids is null or coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 for r in
  with pairs as (
    select distinct cs.trainer_id, date_trunc('week', cs.session_date)::date wk
      from public.class_sessions cs join hr.trainer_week_limits l on l.profile_id = cs.trainer_id
     -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
     where cs.id = any(p_ids) and cs.trainer_id is not null and cs.status = 'scheduled' and not cs.soft and cs.session_date >= v_from)
  select p.trainer_id, p.wk, h.hours, l.max_hours, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '') nm
    from pairs p join hr.trainer_week_limits l on l.profile_id = p.trainer_id
    left join hr.staff_profiles s on s.id = p.trainer_id
    cross join lateral public.trainer_week_booked(array[p.trainer_id], p.wk, p.wk + 6) h
   -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
   where h.hours > l.max_hours + 0.001
   order by p.wk, nm
   limit 1
 loop
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): a trainer is never booked over their Max hours a week; no configurable value.
  return format('%s would teach %s h in the week of %s: their most is %s h a week (billable and non-billable together). Pick another trainer or change their hours a week.',
    coalesce(r.nm, 'This trainer'), trim_scale(r.hours), to_char(r.wk, 'FMDD Mon YYYY'), trim_scale(r.max_hours));
 end loop;
 return null;
end $function$;
revoke all on function public.trainer_week_cap_problem(uuid[]) from public, anon, authenticated;

create or replace function public.class_sessions_trainer_week_cap()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_ids uuid[]; v_problem text;
begin
 -- CLASS-CHECKS-ONCE: classes being laid are checked once when the laying ends (class_checks_later_end)
 if tg_op = 'INSERT' and coalesce(current_setting('lms.class_checks_later', true), '') = 'on' then return null; end if;
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
 if not exists (select 1 from hr.trainer_week_limits) then return null; end if;
 if tg_op = 'UPDATE' then
  select array_agg(n.id) into v_ids from new_rows n join old_rows o on o.id = n.id
   where n.trainer_id is not null
     and (n.trainer_id, n.session_date, n.start_time, n.end_time, n.status, n.soft) is distinct from
         (o.trainer_id, o.session_date, o.start_time, o.end_time, o.status, o.soft);
 else
  select array_agg(n.id) into v_ids from new_rows n where n.trainer_id is not null;
 end if;
 if v_ids is null then return null; end if;
 v_problem := public.trainer_week_cap_problem(v_ids);
 if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 return null;
end $function$;
revoke all on function public.class_sessions_trainer_week_cap() from public, anon, authenticated;

drop trigger if exists class_sessions_trainer_week_cap_ins on public.class_sessions;
create trigger class_sessions_trainer_week_cap_ins after insert on public.class_sessions
 referencing new table as new_rows for each statement execute function public.class_sessions_trainer_week_cap();
drop trigger if exists class_sessions_trainer_week_cap_upd on public.class_sessions;
create trigger class_sessions_trainer_week_cap_upd after update on public.class_sessions
 referencing old table as old_rows new table as new_rows for each statement execute function public.class_sessions_trainer_week_cap();

-- The once-at-the-end check also runs the trainer weekly limit over the classes laid (the coe rows are every new class).
do $$
declare def text := pg_get_functiondef('public.class_checks_later_end(text)'::regprocedure);
  old text := $o$ update public.lms_unit_students u$o$;
  new text := $o$ if v_ids is not null then
  -- TRAINER-WEEK-HOURS: a trainer is never booked over their Max hours a week
  v_problem := public.trainer_week_cap_problem(v_ids);
  if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 end if;
 update public.lms_unit_students u$o$;
begin
 if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'class_checks_later_end: patch point not found once.'; end if;
 execute replace(def, old, new);
end $$;

-- Admin / RTO Manager sets a trainer's hours a week (null max: no limit).
create or replace function public.trainer_week_limits_set(p_profile uuid, p_max numeric, p_billable numeric, p_non_billable numeric)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $function$
declare v_from date := date_trunc('week', public.course_intake_today())::date; v_over record; v_nm text;
begin
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): only an Admin / RTO Manager sets a trainer's hours a week; no configurable value.
 if not (public.cms_is_admin() or public.cms_is_rto_manager()) then
  raise exception 'Only an Admin or RTO Manager can set a trainer''s hours a week.' using errcode = '42501';
 end if;
 select nullif(btrim(concat_ws(' ', first_name, last_name)), '') into v_nm from hr.staff_profiles where id = p_profile;
 if not found then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
 if p_max is null then
  delete from hr.trainer_week_limits where profile_id = p_profile;
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  perform public.lms_audit('trainer_week_limits_cleared', 'staff', p_profile::text, null, null, '{}'::jsonb);
  return jsonb_build_object('profileId', p_profile, 'max', null);
 end if;
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): hours a week are for trainers only; no configurable value.
 if not hr.staff_is_trainer(p_profile) then raise exception 'Hours a week are set for trainers only.' using errcode = '23514'; end if;
 if p_max <= 0 or p_max > 80 then raise exception 'Max hours a week must be more than 0 and at most 80.' using errcode = '23514'; end if;
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
 if coalesce(p_billable, -1) < 0 or coalesce(p_non_billable, -1) < 0 then raise exception 'Enter billable and non-billable hours (0 or more).' using errcode = '23514'; end if;
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): billable + non-billable must equal Max; no configurable value.
 if p_billable + p_non_billable <> p_max then
  raise exception 'Billable (% h) and non-billable (% h) must add up to the max hours a week (% h).', trim_scale(p_billable), trim_scale(p_non_billable), trim_scale(p_max) using errcode = '23514';
 end if;
 -- a trainer already booked over the new Max from this week on: refused, naming the first such week
 select h.week, h.hours into v_over from public.trainer_week_booked(array[p_profile], v_from, v_from + 3650) h
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  where h.hours > p_max + 0.001 order by h.week limit 1;
 if v_over.week is not null then
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  raise exception '% is already booked for % h in the week of %: the max hours a week cannot be less than that. Move some classes first.',
   -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
   coalesce(v_nm, 'This trainer'), trim_scale(v_over.hours), to_char(v_over.week, 'FMDD Mon YYYY') using errcode = '23514';
 end if;
 insert into hr.trainer_week_limits(profile_id, max_hours, billable_hours, non_billable_hours, updated_by, updated_at)
 values (p_profile, p_max, p_billable, p_non_billable, auth.uid(), now())
 on conflict (profile_id) do update set max_hours = excluded.max_hours, billable_hours = excluded.billable_hours,
   non_billable_hours = excluded.non_billable_hours, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
 perform public.lms_audit('trainer_week_limits_set', 'staff', p_profile::text, null, null,
   jsonb_build_object('max', p_max, 'billable', p_billable, 'nonBillable', p_non_billable));
 return jsonb_build_object('profileId', p_profile, 'max', p_max, 'billable', p_billable, 'nonBillable', p_non_billable);
end $function$;
revoke all on function public.trainer_week_limits_set(uuid, numeric, numeric, numeric) from public, anon;
grant execute on function public.trainer_week_limits_set(uuid, numeric, numeric, numeric) to authenticated;

-- Resources > Trainers: set and booked hours for the week starting p_monday.
create or replace function public.trainer_week_hours(p_monday date)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare v_mon date := date_trunc('week', p_monday)::date;
begin
 if not (public.cms_is_admin() or public.cms_is_rto_manager()) then
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  raise exception 'Only Admins and RTO Managers can see trainer hours a week.' using errcode = '42501';
 end if;
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): display of the set and booked hours; no configurable value.
 return jsonb_build_object('monday', v_mon, 'rows', coalesce((
  select jsonb_agg(jsonb_build_object('id', s.id, 'isTrainer', hr.staff_is_trainer(s.id),
     'max', l.max_hours, 'billable', l.billable_hours, 'nonBillable', l.non_billable_hours,
     'booked', coalesce(h.hours, 0), 'bookedBillable', coalesce(h.billable, 0), 'bookedNonBillable', coalesce(h.non_billable, 0)))
    from hr.staff_profiles s
    left join hr.trainer_week_limits l on l.profile_id = s.id
    left join lateral public.trainer_week_booked(array[s.id], v_mon, v_mon + 6) h on true
   -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
   where s.status = 'active'), '[]'::jsonb));
end $function$;
revoke all on function public.trainer_week_hours(date) from public, anon;
grant execute on function public.trainer_week_hours(date) to authenticated;

-- Admin / RTO Manager marks a batch billable or non-billable.
create or replace function public.batch_billable_set(p_batch uuid, p_billable boolean default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches;
begin
 -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): only an Admin / RTO Manager marks a batch billable; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can mark a batch billable.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_billable is not null and p_billable is distinct from b.billable then
  perform set_config('lms.master_sync', 'on', true); -- not part of a Regular batch's master plan
  update public.intake_batches set billable = p_billable where id = b.id;
  perform public.lms_audit('batch_billable_set', 'intake_batch', b.id::text, null, jsonb_build_object('billable', b.billable), jsonb_build_object('billable', p_billable));
 end if;
 return jsonb_build_object('batchId', b.id, 'billable', coalesce(p_billable, b.billable));
end $function$;
revoke all on function public.batch_billable_set(uuid, boolean) from public, anon;
grant execute on function public.batch_billable_set(uuid, boolean) to authenticated;

-- Read a batch's billing (a read: the screens do not take it for a write).
create or replace function public.batch_billable_get(p_batch uuid)
 returns boolean language sql stable security definer set search_path to 'public' as $function$
  -- rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): display of the batch's billing; no configurable value.
  select b.billable from public.intake_batches b where b.id = p_batch and public.batch_admin();
$function$;
revoke all on function public.batch_billable_get(uuid) from public, anon;
grant execute on function public.batch_billable_get(uuid) to authenticated;

commit;
