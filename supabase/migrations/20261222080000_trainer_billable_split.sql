-- TRAINER-BILLABLE-SPLIT (owner 2026-12-21): billable / non-billable trainer hours move from the batch to the trainer, and every
-- trainer-week gets a sign-off. All live data is test data. Not AVETMISS (no reportable column added or changed).
-- 1. Billable is per trainer (hr.trainer_week_limits, Max = Billable + Non-billable and the weekly cap kept as they are). Each week
--    (Monday to Sunday) the trainer's classes are taken in order (date, start, end) with a running total: hours within the trainer's
--    billable hours are billable, the rest non-billable; a class crossing the limit is split. No limits set: all billable. Classes of the
--    same trainer at the same date and times count once (as the weekly cap check). One shared function does the split:
--    public.trainer_class_split (rows of many trainers) and public.trainer_week_split (one trainer, one week); mode 'booked' = scheduled
--    classes (planning, the cap), 'delivered' = delivered classes (Hours delivered).
-- 2. intake_batches.billable, batch_billable_get and batch_billable_set are dropped; trainer_week_booked takes billable from the split.
-- 3. Hours delivered (hr_trainer_hours / hr_trainer_hours_detail / hr.trainer_hours_row): per trainer billable, non-billable and total
--    delivered hours, classes delivered and pending, by week, with each class tagged billable / non-billable / split. Punch in / out,
--    days worked, leave days and their flags are gone (subcontractor trainers do not use HRMS). The range is widened to whole weeks.
-- 4. hr.trainer_week_signoffs: an Admin / RTO Manager signs off a trainer-week that has ended with no class waiting or upcoming; the split
--    is saved as a snapshot and never changes. A later change shows as an Adjustment (live minus signed, the classes that changed),
--    resolved by re-signing (the old snapshot kept in the audit log) or dismissing with a reason; a sign-off can be undone with a reason.
-- Rollback (manual): drop the sign-off functions and table, put back the 20261222040000 versions of trainer_week_booked and the
--   20261206110000 versions of the trainer-hours functions, re-add intake_batches.billable and the batch_billable functions.
begin;

-- ---------------------------------------------------------------------------------------------------------------------------- split
-- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): billable per trainer by a weekly running total; no configurable value.
create or replace function public.trainer_class_split(p_trainers uuid[], p_from date, p_to date, p_mode text)
 returns table(trainer_id uuid, week date, session_id uuid, session_ids uuid[], session_date date, start_time time, end_time time,
               hours numeric, billable_hours numeric, non_billable_hours numeric, unit_code text, unit_name text, batch_id uuid, batch text)
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  with src as (
    select cs.trainer_id pid, cs.id, cs.session_date d, cs.start_time st, cs.end_time et, cu.code uc, cu.name un, cs.batch_id bid, coalesce(b.name, b.code) bn
      from public.class_sessions cs
      left join public.cms_course_units cu on cu.id = cs.unit_id
      left join public.intake_batches b on b.id = cs.batch_id
     -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): planning counts scheduled, firm classes (as the weekly cap); no configurable value.
     where p_mode = 'booked' and cs.trainer_id = any(p_trainers) and cs.status = 'scheduled' and not cs.soft
       and cs.session_date between p_from and p_to
    union all
    select t.profile_id, t.session_id, t.session_date, t.start_time, t.end_time, t.unit_code, t.unit_name, t.batch_id, t.batch
      from hr.trainer_sessions(p_from, p_to) t
     -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): Hours delivered counts delivered classes only; no configurable value.
     where p_mode = 'delivered' and t.profile_id = any(p_trainers) and t.state = 'delivered'),
  blocks as (
    -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): classes at the same date and times count once; no configurable value.
    select pid, d, st, et, (array_agg(id order by id))[1] sid, array_agg(id order by id) sids, public.session_hours(st, et) h,
           string_agg(distinct uc, ', ') uc, string_agg(distinct un, ', ') un, (array_agg(bid order by id))[1] bid, string_agg(distinct bn, ', ') bn
      from src group by pid, d, st, et),
  run as (
    -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
    select k.*, date_trunc('week', k.d)::date wk, l.billable_hours lim,
           coalesce(sum(k.h) over (partition by k.pid, date_trunc('week', k.d) order by k.d, k.st, k.et, k.sid
                                   rows between unbounded preceding and 1 preceding), 0) before
      from blocks k left join hr.trainer_week_limits l on l.profile_id = k.pid)
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): within the billable hours billable, the rest non-billable, a crossing class split; no limits = all billable; no configurable value.
  select pid, wk, sid, sids, d, st, et, h,
         case when lim is null then h else greatest(0, least(h, lim - before)) end,
         h - case when lim is null then h else greatest(0, least(h, lim - before)) end,
         uc, un, bid, bn
    from run;
$function$;
revoke all on function public.trainer_class_split(uuid[], date, date, text) from public, anon, authenticated;
grant execute on function public.trainer_class_split(uuid[], date, date, text) to service_role;

-- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): one trainer, one week, through the shared split; no configurable value.
create or replace function public.trainer_week_split(p_profile uuid, p_monday date, p_mode text)
 returns table(session_id uuid, session_ids uuid[], session_date date, start_time time, end_time time, hours numeric,
               billable_hours numeric, non_billable_hours numeric, unit_code text, unit_name text, batch_id uuid, batch text)
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  select s.session_id, s.session_ids, s.session_date, s.start_time, s.end_time, s.hours, s.billable_hours, s.non_billable_hours,
         s.unit_code, s.unit_name, s.batch_id, s.batch
    from public.trainer_class_split(array[p_profile], date_trunc('week', p_monday)::date, date_trunc('week', p_monday)::date + 6, p_mode) s
   order by s.session_date, s.start_time, s.end_time;
$function$;
revoke all on function public.trainer_week_split(uuid, date, text) from public, anon, authenticated;
grant execute on function public.trainer_week_split(uuid, date, text) to service_role;

-- Booked hours a week (the cap, Resources > Trainers): billable from the trainer split; always over whole weeks.
create or replace function public.trainer_week_booked(p_trainers uuid[], p_from date, p_to date)
 returns table(trainer_id uuid, week date, hours numeric, billable numeric, non_billable numeric)
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): booked hours and their billable part from the trainer split; no configurable value.
  select s.trainer_id, s.week, sum(s.hours), sum(s.billable_hours), sum(s.non_billable_hours)
    from public.trainer_class_split(p_trainers, date_trunc('week', p_from)::date, date_trunc('week', p_to)::date + 6, 'booked') s
   group by 1, 2;
$function$;

-- ------------------------------------------------------------------------------------------------------------- batch billable gone
drop function if exists public.batch_billable_get(uuid);
drop function if exists public.batch_billable_set(uuid, boolean);
alter table public.intake_batches drop column if exists billable;

-- ------------------------------------------------------------------------------------------------------------------- sign-offs
create table if not exists hr.trainer_week_signoffs (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): a sign-off covers one Monday-to-Sunday week; no configurable value.
  week date not null check (extract(isodow from week) = 1),
  billable_hours numeric(7,2) not null check (billable_hours >= 0),
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  non_billable_hours numeric(7,2) not null check (non_billable_hours >= 0),
  total_hours numeric(7,2) not null,
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  classes jsonb not null default '[]'::jsonb check (jsonb_typeof(classes) = 'array'),
  signed_by uuid,
  signed_by_name text,
  signed_at timestamptz not null default now(),
  note text check (note is null or length(note) <= 500),
  dismissed_classes jsonb,
  dismissed_by uuid,
  dismissed_by_name text,
  dismissed_at timestamptz,
  dismiss_reason text check (dismiss_reason is null or length(dismiss_reason) <= 500),
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): one sign-off per trainer per week, total = billable + non-billable; no configurable value.
  constraint trainer_week_signoffs_one unique (profile_id, week),
  constraint trainer_week_signoffs_adds_up check (total_hours = billable_hours + non_billable_hours)
);
comment on table hr.trainer_week_signoffs is 'TRAINER-BILLABLE-SPLIT: a trainer-week signed off by an Admin / RTO Manager, with the billable / non-billable split of every delivered class at that time (classes). Never changed by later class changes; re-signed, dismissed or undone through the functions only.';
alter table hr.trainer_week_signoffs enable row level security;
revoke all on hr.trainer_week_signoffs from public, anon, authenticated;
grant all on hr.trainer_week_signoffs to service_role;
select public.admin_view_attach('hr.trainer_week_signoffs'); -- the Switch view write log, as every public / hr table

-- Delivered split of trainers' weeks as one row per trainer-week: totals and the classes (the snapshot shape).
create or replace function hr.trainer_week_live(p_trainers uuid[], p_from date, p_to date)
 returns table(profile_id uuid, week date, billable numeric, non_billable numeric, total numeric, classes jsonb)
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): delivered hours by week from the shared split; no configurable value.
  select s.trainer_id, s.week, sum(s.billable_hours), sum(s.non_billable_hours), sum(s.hours),
         jsonb_agg(jsonb_build_object('id', s.session_id, 'ids', to_jsonb(s.session_ids), 'date', s.session_date,
           -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
           'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'), 'hours', s.hours,
           'billable', s.billable_hours, 'nonBillable', s.non_billable_hours, 'unit', s.unit_code, 'unitName', s.unit_name,
           'batchId', s.batch_id, 'batch', s.batch) order by s.session_date, s.start_time, s.end_time)
    from public.trainer_class_split(p_trainers, date_trunc('week', p_from)::date, date_trunc('week', p_to)::date + 6, 'delivered') s
   group by 1, 2;
$function$;
revoke all on function hr.trainer_week_live(uuid[], date, date) from public, anon, authenticated;

-- Signed (or dismissed) classes against the live ones: null when nothing differs, else the differences and the classes that changed.
create or replace function hr.trainer_week_diff(p_signed jsonb, p_live jsonb)
 returns jsonb language sql immutable set search_path to 'public' as $function$
  with a as (select e->>'id' id, e from jsonb_array_elements(coalesce(p_signed, '[]'::jsonb)) e),
       b as (select e->>'id' id, e from jsonb_array_elements(coalesce(p_live, '[]'::jsonb)) e),
       ch as (
    select coalesce(a.id, b.id) id,
           -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): a class added, removed or changed after the sign-off is an adjustment; no configurable value.
           case when a.id is null then 'added' when b.id is null then 'removed' else 'changed' end change, a.e before, b.e after,
           coalesce((b.e->>'billable')::numeric, 0) - coalesce((a.e->>'billable')::numeric, 0) db,
           coalesce((b.e->>'nonBillable')::numeric, 0) - coalesce((a.e->>'nonBillable')::numeric, 0) dn
      from a full join b on a.id = b.id
     where a.id is null or b.id is null
        or (a.e->>'date', a.e->>'start', a.e->>'end', (a.e->>'billable')::numeric, (a.e->>'nonBillable')::numeric)
           is distinct from (b.e->>'date', b.e->>'start', b.e->>'end', (b.e->>'billable')::numeric, (b.e->>'nonBillable')::numeric))
  select case when not exists (select 1 from ch) then null else jsonb_build_object(
    'billable', (select sum(db) from ch), 'nonBillable', (select sum(dn) from ch), 'total', (select sum(db + dn) from ch),
    'classes', (select jsonb_agg(jsonb_build_object('id', id, 'change', change, 'before', before, 'after', after)
                 order by coalesce(after->>'date', before->>'date'), coalesce(after->>'start', before->>'start')) from ch)) end;
$function$;
revoke all on function hr.trainer_week_diff(jsonb, jsonb) from public, anon, authenticated;

-- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): only an Admin / RTO Manager signs off trainer hours; no configurable value.
create or replace function hr.trainer_week_signer() returns boolean
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
$function$;
revoke all on function hr.trainer_week_signer() from public, anon;
grant execute on function hr.trainer_week_signer() to authenticated, service_role;

-- One trainer-week's state: Open, Ready to sign off, Signed off or Adjustment, with the figures shown (signed when signed off).
create or replace function hr.trainer_week_state(p_profile uuid, p_monday date, p_delivered integer, p_pending integer, p_live jsonb)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare s hr.trainer_week_signoffs; v_diff jsonb; v_status text; v_today date := public.course_intake_today();
  v_lb numeric := coalesce((p_live->>'billable')::numeric, 0); v_ln numeric := coalesce((p_live->>'nonBillable')::numeric, 0);
begin
 select * into s from hr.trainer_week_signoffs where profile_id = p_profile and week = p_monday;
 if s.id is not null then
  v_diff := hr.trainer_week_diff(s.classes, p_live->'classes');
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): a dismissed adjustment stays hidden until the classes change again; no configurable value.
  if v_diff is not null and s.dismissed_classes is not null and hr.trainer_week_diff(s.dismissed_classes, p_live->'classes') is null then v_diff := null; end if;
  v_status := case when v_diff is null then 'signed' else 'adjustment' end;
 -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): ready once the week has ended with no class waiting or upcoming; no configurable value.
 elsif p_monday + 6 < v_today and coalesce(p_pending, 0) = 0 and coalesce(p_delivered, 0) > 0 then v_status := 'ready';
 else v_status := 'open';
 end if;
 return jsonb_build_object('monday', p_monday, 'sunday', p_monday + 6, 'status', v_status,
   'delivered', coalesce(p_delivered, 0), 'pending', coalesce(p_pending, 0),
   'live', jsonb_build_object('billable', v_lb, 'nonBillable', v_ln, 'total', v_lb + v_ln),
   -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): a signed-off week shows its signed figures; no configurable value.
   'billable', coalesce(s.billable_hours, v_lb), 'nonBillable', coalesce(s.non_billable_hours, v_ln), 'total', coalesce(s.total_hours, v_lb + v_ln),
   'signoff', case when s.id is null then null else jsonb_build_object('by', s.signed_by_name, 'at', s.signed_at, 'note', s.note,
       'billable', s.billable_hours, 'nonBillable', s.non_billable_hours, 'total', s.total_hours) end,
   'dismissed', case when s.dismissed_at is null then null else jsonb_build_object('by', s.dismissed_by_name, 'at', s.dismissed_at, 'reason', s.dismiss_reason) end,
   'adjustment', v_diff,
   'canSign', hr.trainer_week_signer() and v_status in ('ready', 'adjustment'));
end $function$;
revoke all on function hr.trainer_week_state(uuid, date, integer, integer, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------------------- Hours delivered
-- One trainer's row over the temp tables _th_all (classes of the range) and _tw_live (delivered split by week).
create or replace function hr.trainer_hours_row(p_profile uuid, p_from date, p_to date)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_weeks jsonb; v_els jsonb;
begin
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): hours from delivered classes split by the trainer's billable hours; no punches; no configurable value.
  select coalesce(jsonb_agg(hr.trainer_week_state(p_profile, w.wk,
            (select count(*)::int from _th_all x where x.profile_id = p_profile and date_trunc('week', x.session_date)::date = w.wk and x.state = 'delivered'),
            (select count(*)::int from _th_all x where x.profile_id = p_profile and date_trunc('week', x.session_date)::date = w.wk and x.state <> 'delivered'),
            (select jsonb_build_object('billable', l.billable, 'nonBillable', l.non_billable, 'classes', l.classes) from _tw_live l where l.profile_id = p_profile and l.week = w.wk))
          -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
          order by w.wk), '[]'::jsonb) into v_weeks
    from (select distinct date_trunc('week', x.session_date)::date wk from _th_all x where x.profile_id = p_profile
          union select s.week from hr.trainer_week_signoffs s where s.profile_id = p_profile and s.week between p_from and p_to) w;
  select coalesce(jsonb_agg(e), '[]'::jsonb) into v_els from _tw_live l, jsonb_array_elements(l.classes) e where l.profile_id = p_profile;
  return jsonb_build_object('profileId', p_profile,
    'name', (select hr.staff_name(p) from hr.staff_profiles p where p.id = p_profile),
    -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
    'billable', (select coalesce(sum((w->>'billable')::numeric), 0) from jsonb_array_elements(v_weeks) w),
    -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
    'nonBillable', (select coalesce(sum((w->>'nonBillable')::numeric), 0) from jsonb_array_elements(v_weeks) w),
    -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
    'classHours', (select coalesce(sum((w->>'total')::numeric), 0) from jsonb_array_elements(v_weeks) w),
    'classesDelivered', (select count(*) from _th_all where profile_id = p_profile and state = 'delivered'),
    'classesPending', (select count(*) from _th_all where profile_id = p_profile and state <> 'delivered'),
    'weeks', v_weeks,
    'batches', coalesce((select jsonb_agg(jsonb_build_object('batchId', b.bid, 'batch', b.bn, 'hours', b.h, 'billable', b.bl, 'nonBillable', b.nb, 'classes', b.n) order by b.bn)
       -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
       from (select e->>'batchId' bid, coalesce(e->>'batch', 'No batch') bn, sum((e->>'hours')::numeric) h, sum((e->>'billable')::numeric) bl,
                    sum((e->>'nonBillable')::numeric) nb, count(*) n from jsonb_array_elements(v_els) e group by 1, 2) b), '[]'::jsonb));
end $function$;
revoke all on function hr.trainer_hours_row(uuid, date, date) from public, anon, authenticated;

-- Fills _th_all (classes of whole weeks) and _tw_live (their delivered split) for the trainers of the range.
create or replace function hr.trainer_hours_fill(p_from date, p_to date)
 returns void language plpgsql security definer set search_path to 'public', 'hr' as $function$
begin
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  create temp table if not exists _th_all on commit drop as select * from hr.trainer_sessions(p_from, p_to) limit 0;
  truncate _th_all; insert into _th_all select * from hr.trainer_sessions(p_from, p_to);
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  create temp table if not exists _tw_live on commit drop as select * from hr.trainer_week_live('{}'::uuid[], p_from, p_to) limit 0;
  truncate _tw_live;
  insert into _tw_live select * from hr.trainer_week_live(coalesce((select array_agg(distinct profile_id) from _th_all), '{}'::uuid[]), p_from, p_to);
end $function$;
revoke all on function hr.trainer_hours_fill(date, date) from public, anon, authenticated;

-- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): Admin, RTO Manager and HR see everyone's trainer hours, a manager their own team; no configurable value.
create or replace function hr.trainer_hours_viewer(p_profile uuid default null) returns boolean
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  select hr.trainer_week_signer() or hr.is_admin() or (p_profile is not null and hr.manages(p_profile));
$function$;
revoke all on function hr.trainer_hours_viewer(uuid) from public, anon;
grant execute on function hr.trainer_hours_viewer(uuid) to authenticated, service_role;

create or replace function public.hr_trainer_hours(p_from date, p_to date)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_all boolean; v_rows jsonb; v_from date; v_to date;
begin
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform hr.trainer_hours_range(p_from, p_to);
  v_all := hr.trainer_hours_viewer(null);
  if not v_all and not exists (select 1 from hr.employment e where e.manager_id = hr.me_profile()) then
    -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
    raise exception 'Only an Admin, RTO Manager, HR or a manager can see trainer hours.' using errcode = '42501';
  end if;
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): the report covers whole Monday-to-Sunday weeks; no configurable value.
  v_from := date_trunc('week', p_from)::date; v_to := date_trunc('week', p_to)::date + 6;
  perform hr.trainer_hours_fill(v_from, v_to);
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  select coalesce(jsonb_agg(hr.trainer_hours_row(p.id, v_from, v_to) order by p.first_name, p.last_name), '[]'::jsonb) into v_rows
    from hr.staff_profiles p
   where (v_all or hr.manages(p.id))
     and (exists (select 1 from _th_all x where x.profile_id = p.id)
          or exists (select 1 from hr.trainer_week_signoffs s where s.profile_id = p.id and s.week between v_from and v_to));
  return jsonb_build_object('from', v_from, 'to', v_to, 'timezone', hr.tz(), 'canSign', hr.trainer_week_signer(), 'rows', v_rows);
end $function$;

create or replace function public.hr_trainer_hours_detail(p_profile uuid, p_from date, p_to date)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_row jsonb; v_from date; v_to date;
begin
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
  if not hr.trainer_hours_viewer(p_profile) then raise exception 'Only an Admin, RTO Manager, HR or the person''s manager can see this.' using errcode = '42501'; end if;
  perform hr.trainer_hours_range(p_from, p_to);
  v_from := date_trunc('week', p_from)::date; v_to := date_trunc('week', p_to)::date + 6;
  perform hr.trainer_hours_fill(v_from, v_to);
  v_row := hr.trainer_hours_row(p_profile, v_from, v_to);
  create temp table if not exists _th_el (e jsonb) on commit drop;
  truncate _th_el; insert into _th_el select e from _tw_live l, jsonb_array_elements(l.classes) e where l.profile_id = p_profile;
  return v_row || jsonb_build_object('from', v_from, 'to', v_to, 'timezone', hr.tz(), 'canSign', hr.trainer_week_signer(),
    'units', coalesce((select jsonb_agg(jsonb_build_object('batch', u.batch, 'unit', u.unit_code, 'unitName', u.unit_name,
        'delivered', u.d, 'hours', u.h, 'billable', u.bl, 'nonBillable', u.nb, 'pending', u.p) order by u.batch, u.unit_code)
      from (select coalesce(c.batch, 'No batch') batch, c.unit_code, c.unit_name, count(*) filter (where c.state = 'delivered') d,
                   -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
                   coalesce(sum((k.e->>'hours')::numeric), 0) h, coalesce(sum((k.e->>'billable')::numeric), 0) bl,
                   coalesce(sum((k.e->>'nonBillable')::numeric), 0) nb, count(*) filter (where c.state <> 'delivered') p
              from _th_all c left join _th_el k on k.e->>'id' = c.session_id::text
             where c.profile_id = p_profile group by 1, 2, 3) u), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('date', d.dd,
        'classes', (select jsonb_agg(jsonb_build_object('id', c.session_id, 'start', to_char(c.start_time, 'HH24:MI'), 'end', to_char(c.end_time, 'HH24:MI'),
            'hours', c.hours, 'unit', c.unit_code, 'batch', c.batch, 'state', c.state,
            'billable', (k.e->>'billable')::numeric, 'nonBillable', (k.e->>'nonBillable')::numeric,
            -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): each delivered class is billable, non-billable or split; a class joined at the same time counts once; no configurable value.
            'tag', case when c.state <> 'delivered' then null
                        when k.e is null then 'joined'
                        when (k.e->>'nonBillable')::numeric = 0 then 'billable'
                        when (k.e->>'billable')::numeric = 0 then 'non_billable' else 'split' end) order by c.start_time)
          from _th_all c left join _th_el k on k.e->>'id' = c.session_id::text where c.profile_id = p_profile and c.session_date = d.dd)) order by d.dd)
      from (select distinct session_date dd from _th_all where profile_id = p_profile) d), '[]'::jsonb));
end $function$;

-- Staff Portal: my own delivered hours, the same whole-week split.
create or replace function public.hr_my_hours(p_from date, p_to date)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_me uuid := hr.require_me(); v_from date; v_to date;
begin
  perform hr.trainer_hours_range(p_from, p_to);
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): the report covers whole Monday-to-Sunday weeks; no configurable value.
  v_from := date_trunc('week', p_from)::date; v_to := date_trunc('week', p_to)::date + 6;
  perform hr.trainer_hours_fill(v_from, v_to);
  return hr.trainer_hours_row(v_me, v_from, v_to) || jsonb_build_object('from', v_from, 'to', v_to);
end $function$;

-- ------------------------------------------------------------------------------------------------------------- sign-off actions
create or replace function public.trainer_week_signoff(p_profile uuid, p_week date, p_note text default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_mon date := date_trunc('week', p_week)::date; v_pending int; v_delivered int; l record; old hr.trainer_week_signoffs; v_nm text;
begin
 -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
 if not hr.trainer_week_signer() then raise exception 'Only an Admin or RTO Manager can sign off trainer hours.' using errcode = '42501'; end if;
 select hr.staff_name(p) into v_nm from hr.staff_profiles p where p.id = p_profile;
 if not found then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): only a week that has ended can be signed off; no configurable value.
 if v_mon + 6 >= public.course_intake_today() then
  raise exception 'The week of % has not ended yet: sign it off from the Monday after.', to_char(v_mon, 'FMDD Mon YYYY') using errcode = '23514';
 end if;
 select count(*) filter (where t.state <> 'delivered'), count(*) filter (where t.state = 'delivered') into v_pending, v_delivered
   from hr.trainer_sessions(v_mon, v_mon + 6) t where t.profile_id = p_profile;
 -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): a week with a class waiting or upcoming cannot be signed off; no configurable value.
 if v_pending > 0 then
  raise exception '% has % class% in the week of % not delivered yet (waiting or upcoming). Reschedule them first, then sign off.',
   coalesce(v_nm, 'This trainer'), v_pending, case when v_pending = 1 then '' else 'es' end, to_char(v_mon, 'FMDD Mon YYYY') using errcode = '23514';
 end if;
 select * into l from hr.trainer_week_live(array[p_profile], v_mon, v_mon + 6);
 if l.profile_id is null then raise exception 'No delivered classes in the week of % to sign off.', to_char(v_mon, 'FMDD Mon YYYY') using errcode = '23514'; end if;
 if p_note is not null and length(p_note) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = '23514'; end if;
 select * into old from hr.trainer_week_signoffs where profile_id = p_profile and week = v_mon for update;
 if old.id is null then
  insert into hr.trainer_week_signoffs(profile_id, week, billable_hours, non_billable_hours, total_hours, classes, signed_by, signed_by_name, note)
  values (p_profile, v_mon, l.billable, l.non_billable, l.total, l.classes, auth.uid(), public.qualification_actor_name(), nullif(btrim(coalesce(p_note, '')), ''));
  perform public.lms_audit('trainer_week_signoff', 'staff', p_profile::text, null, null,
    jsonb_build_object('week', v_mon, 'billable', l.billable, 'nonBillable', l.non_billable, 'total', l.total, 'classes', l.classes));
 else
  -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): re-signing replaces the snapshot; the old one is kept in the audit log; no configurable value.
  update hr.trainer_week_signoffs set billable_hours = l.billable, non_billable_hours = l.non_billable, total_hours = l.total, classes = l.classes,
         signed_by = auth.uid(), signed_by_name = public.qualification_actor_name(), signed_at = now(), note = nullif(btrim(coalesce(p_note, '')), ''),
         dismissed_classes = null, dismissed_by = null, dismissed_by_name = null, dismissed_at = null, dismiss_reason = null
   where id = old.id;
  perform public.lms_audit('trainer_week_resign', 'staff', p_profile::text, null,
    jsonb_build_object('week', v_mon, 'billable', old.billable_hours, 'nonBillable', old.non_billable_hours, 'total', old.total_hours,
      'classes', old.classes, 'signedBy', old.signed_by_name, 'signedAt', old.signed_at),
    jsonb_build_object('week', v_mon, 'billable', l.billable, 'nonBillable', l.non_billable, 'total', l.total, 'classes', l.classes));
 end if;
 return hr.trainer_week_state(p_profile, v_mon, v_delivered, v_pending,
   jsonb_build_object('billable', l.billable, 'nonBillable', l.non_billable, 'classes', l.classes));
end $function$;
revoke all on function public.trainer_week_signoff(uuid, date, text) from public, anon;
grant execute on function public.trainer_week_signoff(uuid, date, text) to authenticated, service_role;

-- Bulk sign-off of ready weeks: [{profileId, week}]; each signed on its own, the refused ones listed with the reason.
create or replace function public.trainer_week_signoff_many(p_items jsonb, p_note text default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare i jsonb; v_ok int := 0; v_failed jsonb := '[]'::jsonb;
begin
 -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
 if not hr.trainer_week_signer() then raise exception 'Only an Admin or RTO Manager can sign off trainer hours.' using errcode = '42501'; end if;
 -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
 if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then raise exception 'Pick up to 500 weeks.' using errcode = '22023'; end if;
 for i in select * from jsonb_array_elements(p_items) loop
  begin
   perform public.trainer_week_signoff((i->>'profileId')::uuid, (i->>'week')::date, p_note);
   v_ok := v_ok + 1;
  exception when others then
   v_failed := v_failed || jsonb_build_object('profileId', i->>'profileId', 'week', i->>'week', 'error', sqlerrm);
  end;
 end loop;
 return jsonb_build_object('signed', v_ok, 'failed', v_failed);
end $function$;
revoke all on function public.trainer_week_signoff_many(jsonb, text) from public, anon;
grant execute on function public.trainer_week_signoff_many(jsonb, text) to authenticated, service_role;

-- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): a sign-off is undone only by an Admin / RTO Manager, with a reason; no configurable value.
create or replace function public.trainer_week_signoff_undo(p_profile uuid, p_week date, p_reason text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_mon date := date_trunc('week', p_week)::date; old hr.trainer_week_signoffs;
begin
 if not hr.trainer_week_signer() then raise exception 'Only an Admin or RTO Manager can undo a sign-off.' using errcode = '42501'; end if;
 if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for undoing the sign-off.' using errcode = '23514'; end if;
 delete from hr.trainer_week_signoffs where profile_id = p_profile and week = v_mon returning * into old;
 if old.id is null then raise exception 'This week is not signed off.' using errcode = 'P0002'; end if;
 perform public.lms_audit('trainer_week_signoff_undone', 'staff', p_profile::text, btrim(p_reason),
   jsonb_build_object('week', v_mon, 'billable', old.billable_hours, 'nonBillable', old.non_billable_hours, 'total', old.total_hours,
     'classes', old.classes, 'signedBy', old.signed_by_name, 'signedAt', old.signed_at), null);
 return jsonb_build_object('profileId', p_profile, 'week', v_mon, 'undone', true);
end $function$;
revoke all on function public.trainer_week_signoff_undo(uuid, date, text) from public, anon;
grant execute on function public.trainer_week_signoff_undo(uuid, date, text) to authenticated, service_role;

-- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): an adjustment is dismissed only by an Admin / RTO Manager, with a reason; no configurable value.
create or replace function public.trainer_week_adjustment_dismiss(p_profile uuid, p_week date, p_reason text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_mon date := date_trunc('week', p_week)::date; s hr.trainer_week_signoffs; l record; v_diff jsonb;
begin
 if not hr.trainer_week_signer() then raise exception 'Only an Admin or RTO Manager can dismiss an adjustment.' using errcode = '42501'; end if;
 if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for dismissing the adjustment.' using errcode = '23514'; end if;
 select * into s from hr.trainer_week_signoffs where profile_id = p_profile and week = v_mon for update;
 if s.id is null then raise exception 'This week is not signed off.' using errcode = 'P0002'; end if;
 select * into l from hr.trainer_week_live(array[p_profile], v_mon, v_mon + 6);
 v_diff := hr.trainer_week_diff(s.classes, coalesce(l.classes, '[]'::jsonb));
 if v_diff is null then raise exception 'This week has no adjustment to dismiss.' using errcode = '23514'; end if;
 update hr.trainer_week_signoffs set dismissed_classes = coalesce(l.classes, '[]'::jsonb), dismissed_by = auth.uid(),
        dismissed_by_name = public.qualification_actor_name(), dismissed_at = now(), dismiss_reason = btrim(p_reason)
  where id = s.id;
 perform public.lms_audit('trainer_week_adjustment_dismissed', 'staff', p_profile::text, btrim(p_reason), null,
   jsonb_build_object('week', v_mon, 'adjustment', v_diff));
 return jsonb_build_object('profileId', p_profile, 'week', v_mon, 'dismissed', true);
end $function$;
revoke all on function public.trainer_week_adjustment_dismiss(uuid, date, text) from public, anon;
grant execute on function public.trainer_week_adjustment_dismiss(uuid, date, text) to authenticated, service_role;

-- Signed-off weeks of a date range (CSV export).
create or replace function public.trainer_week_signoffs_list(p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
begin
 -- rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): part of the rule recorded in fixedRules.ts; no configurable value.
 if auth.uid() is null or not hr.trainer_hours_viewer(null) then raise exception 'Only an Admin, RTO Manager or HR can export signed-off hours.' using errcode = '42501'; end if;
 if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'Choose a range of up to about a year.' using errcode = '22023'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('profileId', s.profile_id, 'trainer', hr.staff_name(p), 'week', s.week,
     'billable', s.billable_hours, 'nonBillable', s.non_billable_hours, 'total', s.total_hours, 'signedBy', s.signed_by_name, 'signedAt', s.signed_at, 'note', s.note)
     order by s.week, p.first_name, p.last_name)
   from hr.trainer_week_signoffs s join hr.staff_profiles p on p.id = s.profile_id
  where s.week between date_trunc('week', p_from)::date and p_to), '[]'::jsonb);
end $function$;
revoke all on function public.trainer_week_signoffs_list(date, date) from public, anon;
grant execute on function public.trainer_week_signoffs_list(date, date) to authenticated, service_role;

commit;
