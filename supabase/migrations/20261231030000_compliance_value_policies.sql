-- COMPLIANCE-VALUES-TABLE (owner 2026-12-31: "make it table view with edit delete and if there are policy show dependency on it,
-- on click open policy"): each compliance value shows the policies that depend on it, and can be edited or removed from the table.
--  * compliance_setting_policies: which policy of the Compliance policy register depends on which value (an Admin links and unlinks);
--    it starts with the links that are plain from the policy titles (complaints, privacy, transfer, critical incident, course
--    progress, deferment), which an Admin can change;
--  * a value can be removed only when the law sets no number for it, no gate rule uses it and no policy depends on it. A removed
--    value is kept (it can be put back) and the check that used it goes back to the regulator's default;
--  * compliance_values_list(): the table's rows with their policies, for staff. The new table is reached only through these functions.
-- No record of a student, a case or a policy is changed.
-- rules-register: COMPLIANCE-VALUES-TABLE

alter table public.compliance_settings add column if not exists removed_at timestamptz, add column if not exists removed_by uuid;

create table if not exists public.compliance_setting_policies (
  setting_key text not null references public.compliance_settings(key) on delete cascade,
  policy_id uuid not null references public.compliance_policies(id) on delete cascade,
  added_by uuid, added_at timestamptz not null default now(),
  primary key (setting_key, policy_id)
);
alter table public.compliance_setting_policies enable row level security;
-- every table keeps the Switch view write log
select public.admin_view_attach('public.compliance_setting_policies');
revoke all on table public.compliance_setting_policies from public, anon, authenticated;
-- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
comment on table public.compliance_setting_policies is 'COMPLIANCE-VALUES-TABLE: the policies that depend on a compliance value. Read and written only through compliance_values_list and compliance_setting_policy_set.';

-- the links that are plain from the titles of the policies in the register (an Admin can change them)
insert into public.compliance_setting_policies(setting_key, policy_id)
select v.key, p.id from (values
  -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): first links between values and the policies named for the same subject; an Admin changes them on the screen; no configurable value.
  ('complaints.start_working_days', '%complai%appeal%'), ('cricos.appeal_window_working_days', '%complai%appeal%'),
  ('cricos.appeal_window_working_days', '%deferment%suspension%'), ('cricos.prisms_report_days', '%deferment%suspension%'), ('cricos.prisms_report_days_over_18', '%deferment%suspension%'),
  ('privacy.request_days', 'privacy policy%'), ('privacy.breach_assessment_days', 'privacy policy%'),
  ('cricos.transfer_release_working_days', '%transfer between providers%'), ('cricos.critical_incident_working_days', '%critical incident%'),
  ('cricos.attendance_warning_percent', '%course progress%'), ('cricos.attendance_at_risk_percent', '%course progress%'), ('cricos.progress_nyc_percent', '%course progress%')
) v(key, pattern)
join public.compliance_policies p on lower(p.title) like v.pattern and p.retired_at is null
join public.compliance_settings s on s.key = v.key
on conflict do nothing;

-- a removed value is not read: the check that used it goes back to its built-in (regulator's) default
create or replace function public.compliance_int(p_key text, p_default integer) returns integer language sql stable security definer set search_path to 'public' as $function$
 -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
 select coalesce((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric::integer end from public.compliance_settings where key = p_key and removed_at is null), p_default);
$function$;
create or replace function public.compliance_num(p_key text, p_default numeric) returns numeric language sql stable security definer set search_path to 'public' as $function$
 -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
 select coalesce((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric end from public.compliance_settings where key = p_key and removed_at is null), p_default);
$function$;
create or replace function public.compliance_text(p_key text, p_default text) returns text language sql stable security definer set search_path to 'public' as $function$
 -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
 select coalesce((select value #>> '{}' from public.compliance_settings where key = p_key and removed_at is null), p_default);
$function$;

do $s$
declare d text; a text; b text;
begin
  -- the overview's attendance and progress limits: a removed limit is not read
  d := pg_get_functiondef('public.compliance_check_facts()'::regprocedure);
  -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
  a := 'from public.compliance_settings s where s.key = ''cricos.attendance_at_risk_percent'')';
  b := 'from public.compliance_settings s where s.key = ''cricos.progress_nyc_percent'')';
  if position(a in d) = 0 or position(b in d) = 0 then raise exception 'COMPLIANCE-VALUES-TABLE: the facts function is not the expected one'; end if;
  -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
  d := replace(d, a, 'from public.compliance_settings s where s.removed_at is null and s.key = ''cricos.attendance_at_risk_percent'')');
  d := replace(d, b, 'from public.compliance_settings s where s.removed_at is null and s.key = ''cricos.progress_nyc_percent'')');
  execute d;
  -- a removed value cannot be changed until it is put back
  d := pg_get_functiondef('public.compliance_setting_set(text,jsonb,boolean)'::regprocedure);
  a := ' if not found then raise exception ''Setting not found.'' using errcode = ''P0002''; end if;';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'COMPLIANCE-VALUES-TABLE: the save function is not the expected one'; end if;
  d := replace(d, a, a || E'\n if o.removed_at is not null then raise exception ''This value was removed. Put it back first.'' using errcode = ''23514''; end if;');
  execute d;
end $s$;

create or replace function public.compliance_setting_policy_set(p_key text, p_policy uuid, p_on boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change compliance settings.' using errcode = '42501'; end if;
  if not exists (select 1 from public.compliance_settings where key = p_key and removed_at is null) then raise exception 'Setting not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
  if not exists (select 1 from public.compliance_policies where id = p_policy) then raise exception 'That policy is not in the register.' using errcode = 'P0002'; end if;
  if p_on then insert into public.compliance_setting_policies(setting_key, policy_id, added_by) values (p_key, p_policy, auth.uid()) on conflict do nothing;
  else delete from public.compliance_setting_policies where setting_key = p_key and policy_id = p_policy; end if;
  -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
  insert into public.lms_audit_log(action, entity, entity_id, before, after) values (case when p_on then 'compliance_setting_policy_linked' else 'compliance_setting_policy_unlinked' end, 'compliance_setting', p_key, null, jsonb_build_object('policy', p_policy));
  return jsonb_build_object('ok', true);
end $function$;
revoke all on function public.compliance_setting_policy_set(text, uuid, boolean) from public, anon;
grant execute on function public.compliance_setting_policy_set(text, uuid, boolean) to authenticated;

-- Why a value cannot be removed, or null when it can (the screen shows the same reason on the greyed button).
create or replace function public.compliance_setting_remove_block(p_key text)
 returns text
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select case
    -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
    when s.limit_kind is not null then 'The law sets this number, so it cannot be removed. Change it, or put the default back.'
    when exists (select 1 from public.compliance_rules r where r.value_setting = s.key) then 'A gate rule uses this value, so it cannot be removed.'
    when exists (select 1 from public.compliance_setting_policies l where l.setting_key = s.key) then
      -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
      (select case when count(*) = 1 then '1 policy depends on it. Remove the link first.' else count(*) || ' policies depend on it. Remove the link from each first.' end
         from public.compliance_setting_policies l where l.setting_key = s.key)
    else null end
  from public.compliance_settings s where s.key = p_key;
$function$;
revoke all on function public.compliance_setting_remove_block(text) from public, anon, authenticated;

create or replace function public.compliance_values_list()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'admin', coalesce(public.cms_is_admin(), false),
    'values', coalesce((select jsonb_agg(to_jsonb(s) - 'updated_by' - 'verified_by' - 'removed_by'
        || jsonb_build_object(
             'policies', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'retired', p.retired_at is not null) order by p.title)
                                     -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
                                     from public.compliance_setting_policies l join public.compliance_policies p on p.id = l.policy_id where l.setting_key = s.key), '[]'::jsonb),
             -- rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
             'gate_rule', (select r.name from public.compliance_rules r where r.value_setting = s.key limit 1),
             'remove_block', public.compliance_setting_remove_block(s.key))
        order by s.area, s.label) from public.compliance_settings s), '[]'::jsonb),
    'policies', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by p.title) from public.compliance_policies p where p.retired_at is null), '[]'::jsonb));
end $function$;
revoke all on function public.compliance_values_list() from public, anon;
grant execute on function public.compliance_values_list() to authenticated;

create or replace function public.compliance_setting_delete(p_key text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare o public.compliance_settings; v public.compliance_settings; why text;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change compliance settings.' using errcode = '42501'; end if;
  select * into o from public.compliance_settings where key = p_key for update;
  if not found or o.removed_at is not null then raise exception 'Setting not found.' using errcode = 'P0002'; end if;
  why := public.compliance_setting_remove_block(p_key);
  if why is not null then raise exception '%', why using errcode = '23514'; end if;
  update public.compliance_settings set removed_at = now(), removed_by = auth.uid() where key = p_key returning * into v;
  insert into public.lms_audit_log(action, entity, entity_id, before, after) values ('compliance_setting_removed', 'compliance_setting', p_key, to_jsonb(o), to_jsonb(v));
  return jsonb_build_object('ok', true);
end $function$;
revoke all on function public.compliance_setting_delete(text) from public, anon;
grant execute on function public.compliance_setting_delete(text) to authenticated;

create or replace function public.compliance_setting_restore(p_key text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare o public.compliance_settings; v public.compliance_settings;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change compliance settings.' using errcode = '42501'; end if;
  select * into o from public.compliance_settings where key = p_key for update;
  if not found or o.removed_at is null then raise exception 'That value is not removed.' using errcode = 'P0002'; end if;
  update public.compliance_settings set removed_at = null, removed_by = null where key = p_key returning * into v;
  insert into public.lms_audit_log(action, entity, entity_id, before, after) values ('compliance_setting_restored', 'compliance_setting', p_key, to_jsonb(o), to_jsonb(v));
  return jsonb_build_object('ok', true);
end $function$;
revoke all on function public.compliance_setting_restore(text) from public, anon;
grant execute on function public.compliance_setting_restore(text) to authenticated;

notify pgrst, 'reload schema';
