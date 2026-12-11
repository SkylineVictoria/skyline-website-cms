-- ACM-DRAWER-SIMPLIFY (owner 2026-12-11, differs from ACM-001 FR-05-02 / FR-11-02: the tax profile and Risk & compliance are hidden in the
-- agency drawer, their data and reports R20-R23 are kept):
--  1. The GST choice is part of the commission rate, exactly like the agent agreement (F04): acm_rate_versions.gst_treatment
--     (inclusive / exclusive / na), set by the CEO with the tuition % and saved as one rate version. Confirming the rate writes the
--     agency's verified tax profile from it (source 'ceo') when it differs, so the GST formulas (BR-011, acm_calc via acm_tax_for) are
--     unchanged. Existing rate versions carry their agency's current GST choice (nothing payable changes). The Accountant's
--     acm_tax_save / acm_tax_verify stay for reports and outside changes; withholding stays pending the accounting firm.
--  2. acm_agency_history(agency, type): the drawer's "Users & logs" History (agreement versions, rate changes, visibility changes,
--     pauses, batch approvals): who / when / what, newest first, filterable by type. Read-only, staff only.
-- rule-policy: technical acm 2026-12-11 owner (ACM-DRAWER-SIMPLIFY): the GST choice and the history are data and display; every amount still comes from acm_calc.
begin;

-- ---------------------------------------------------------------------------------------------------------------- GST on the rate
alter table public.acm_rate_versions add column if not exists gst_treatment text;
alter table public.acm_rate_versions drop constraint if exists acm_rate_versions_gst_treatment_check;
alter table public.acm_rate_versions add constraint acm_rate_versions_gst_treatment_check check (gst_treatment is null or gst_treatment in ('inclusive', 'exclusive', 'na'));
comment on column public.acm_rate_versions.gst_treatment is 'ACM-DRAWER-SIMPLIFY: the GST choice set by the CEO with the rate, like the F04 (inclusive / exclusive / na = not GST registered). Written to the agency''s verified tax profile when the rate is confirmed.';
alter table public.acm_tax_profiles drop constraint if exists acm_tax_profiles_source_check;
alter table public.acm_tax_profiles add constraint acm_tax_profiles_source_check check (source in ('f04', 'accountant', 'seed_test', 'ceo'));

-- existing rate versions carry their agency's current GST choice: the verified profile in force on the rate's start, else the latest
-- verified one, else the latest draft (the tax profiles themselves are not touched, so nothing payable changes)
update public.acm_rate_versions r set gst_treatment = (
  select t.treatment from public.acm_tax_profiles t where t.agency_id = r.agency_id and t.status in ('verified', 'draft')
  order by (t.status = 'verified' and t.effective_from <= r.effective_from and (t.effective_to is null or t.effective_to >= r.effective_from)) desc,
           (t.status = 'verified') desc, t.effective_from desc, t.version desc limit 1)
where r.gst_treatment is null;

-- a rate seeded from the F04 takes the F04's GST choice (the seed writes the tax profile after the rate)
create or replace function public.acm_rate_gst_from_f04() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.acm_rate_versions set gst_treatment = new.treatment where agency_id = new.agency_id and source = 'f04' and gst_treatment is null;
  return new;
end $$;
revoke all on function public.acm_rate_gst_from_f04() from public, anon, authenticated;
drop trigger if exists acm_rate_gst_from_f04 on public.acm_tax_profiles;
create trigger acm_rate_gst_from_f04 after insert on public.acm_tax_profiles for each row when (new.source = 'f04') execute function public.acm_rate_gst_from_f04();

/** CEO: a rate version with its GST choice (draft, or confirmed at once). Without a GST choice the agency's current one is kept. */
create or replace function public.acm_rate_save(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ver integer; r public.acm_rate_versions; c text; v_sel uuid[]; v_gst text := nullif(p_data->>'gst', ''); v_abn text;
begin
  perform public.acm_require(array['ceo'], 'set commission rates');
  if not exists (select 1 from public.agencies where id = p_agency) then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if nullif(p_data->>'effectiveFrom', '') is null then raise exception 'Enter the date the rate takes effect.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_data->>'reason', '')), '') is null then raise exception 'Give the reason for the rate.' using errcode = '22023'; end if;
  if v_gst is not null and v_gst not in ('inclusive', 'exclusive', 'na') then
    raise exception 'Choose whether the commission is GST inclusive, GST exclusive or not GST registered.' using errcode = '22023';
  end if;
  if v_gst in ('inclusive', 'exclusive') then
    v_abn := coalesce((select t.abn from public.acm_tax_profiles t where t.agency_id = p_agency and t.abn is not null order by t.version desc limit 1),
                      (select nullif(regexp_replace(coalesce(g.registration_number, ''), '\D', '', 'g'), '') from public.agencies g where g.id = p_agency));
    if v_abn is null or v_abn !~ '^[0-9]{11}$' then
      raise exception 'A GST-registered agency needs its ABN (11 digits): add it on the business first.' using errcode = '22023';
    end if;
  end if;
  v_gst := coalesce(v_gst, (select t.treatment from public.acm_tax_profiles t where t.agency_id = p_agency and t.status = 'verified' order by t.effective_from desc, t.version desc limit 1));
  v_sel := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_data->'selected', '[]'::jsonb)) x), '{}');
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_rate_versions where agency_id = p_agency;
  insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, selected_enrolments, status, source, reason, evidence, created_by_name, gst_treatment)
  values (p_agency, (public.acm_current_agreement(p_agency)).id, v_ver, (p_data->>'effectiveFrom')::date, coalesce(nullif(p_data->>'scope', ''), 'new'), v_sel, 'draft', 'ceo',
          left(p_data->>'reason', 2000), nullif(p_data->>'evidence', ''), public.acm_actor_name(), v_gst)
  returning * into r;
  foreach c in array array['tuition', 'enrolment', 'material'] loop
    insert into public.acm_rate_categories(rate_version_id, category, enabled, percent)
    values (r.id, c, coalesce((p_data->'categories'->c->>'enabled')::boolean, false), coalesce((p_data->'categories'->c->>'percent')::numeric, 0));
  end loop;
  perform public.acm_log('rate_saved', 'acm_rate_version', r.id::text, p_agency, null, to_jsonb(r) || jsonb_build_object('categories', p_data->'categories'), p_data->>'reason');
  if coalesce((p_data->>'confirm')::boolean, false) then return public.acm_rate_confirm(r.id, null, null); end if;
  return to_jsonb(r);
end $$;

/** The confirmed rate's GST choice becomes the agency's verified tax profile from the rate's start (when it differs), for acm_calc. */
create or replace function public.acm_rate_tax_sync(p_rate uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.acm_rate_versions; cur public.acm_tax_profiles; t public.acm_tax_profiles; v_ver integer; v_abn text;
begin
  select * into r from public.acm_rate_versions where id = p_rate;
  if r.id is null or r.status <> 'confirmed' or r.gst_treatment is null then return; end if;
  cur := public.acm_tax_for(r.agency_id, r.effective_from);
  if cur.id is not null and cur.treatment = r.gst_treatment then return; end if;
  v_abn := coalesce((select x.abn from public.acm_tax_profiles x where x.agency_id = r.agency_id and x.abn is not null order by x.version desc limit 1),
                    (select nullif(regexp_replace(coalesce(g.registration_number, ''), '\D', '', 'g'), '') from public.agencies g where g.id = r.agency_id));
  if v_abn is not null and v_abn !~ '^[0-9]{11}$' then v_abn := null; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_tax_profiles where agency_id = r.agency_id;
  insert into public.acm_tax_profiles(agency_id, version, gst_registered, treatment, gst_rate, abn, abn_verified, effective_from, status, source, note, evidence,
                                      created_by_name, verified_by, verified_by_name, verified_at)
  values (r.agency_id, v_ver, r.gst_treatment in ('exclusive', 'inclusive'), r.gst_treatment, coalesce(cur.gst_rate, 10), v_abn, coalesce(cur.abn_verified, false), r.effective_from,
          'verified', 'ceo', 'From commission rate version ' || r.version || ' (CEO).', left('Rate version ' || r.version || ': ' || coalesce(r.reason, ''), 2000),
          public.acm_actor_name(), auth.uid(), public.acm_actor_name(), clock_timestamp())
  returning * into t;
  update public.acm_tax_profiles set effective_to = t.effective_from - 1
   where agency_id = t.agency_id and status = 'verified' and id <> t.id and effective_to is null and effective_from < t.effective_from;
  perform public.acm_log('tax_verified', 'acm_tax_profile', t.id::text, t.agency_id, to_jsonb(cur), to_jsonb(t), 'GST choice from commission rate version ' || r.version || ' (CEO)');
end $$;
revoke all on function public.acm_rate_tax_sync(uuid) from public, anon, authenticated;

/** CEO confirms a draft (e.g. the F04 seed), optionally choosing its scope; its GST choice is applied; affected non-final commission is recalculated. */
create or replace function public.acm_rate_confirm(p_id uuid, p_scope text, p_selected uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.acm_rate_versions; e record;
begin
  perform public.acm_require(array['ceo'], 'confirm commission rates');
  select * into r from public.acm_rate_versions where id = p_id for update;
  if r.id is null then raise exception 'Rate version not found.' using errcode = 'P0002'; end if;
  if r.status <> 'draft' then raise exception 'This rate version is already %.', r.status using errcode = '42501'; end if;
  update public.acm_rate_versions set status = 'confirmed', scope = coalesce(p_scope, scope), selected_enrolments = coalesce(p_selected, selected_enrolments), confirmed_by = auth.uid(),
    confirmed_by_name = public.acm_actor_name(), confirmed_at = clock_timestamp(), row_version = row_version + 1 where id = r.id returning * into r;
  if r.scope = 'selected' and cardinality(r.selected_enrolments) = 0 then raise exception 'Choose the enrolments this rate applies to.' using errcode = '22023'; end if;
  -- existing: every enrolment of the agency moves to this version from its effective date; selected: only those chosen
  for e in select distinct ie.id from public.intake_enrolments ie join public.acm_attributions t on t.application_id = ie.application_id and t.ended_at is null
           where t.agency_id = r.agency_id and (r.scope = 'existing' or (r.scope = 'selected' and ie.id = any(r.selected_enrolments))) loop
    insert into public.acm_rate_assignments(enrolment_id, rate_version_id, effective_from, scope_decision) values (e.id, r.id, r.effective_from, r.scope)
    on conflict (enrolment_id, effective_from) do update set rate_version_id = excluded.rate_version_id, scope_decision = excluded.scope_decision;
  end loop;
  perform public.acm_log('rate_confirmed', 'acm_rate_version', r.id::text, r.agency_id, null, to_jsonb(r), null);
  perform public.acm_rate_tax_sync(r.id); -- ACM-DRAWER-SIMPLIFY: the GST choice set with the rate
  perform public.acm_reevaluate(r.agency_id, null, 'Rate version ' || r.version || ' confirmed');
  return to_jsonb(r);
end $$;

-- ---------------------------------------------------------------------------------------------------------------- History (Users & logs)
/** The agency's history for the staff drawer: commission log (agreements, rates, GST, visibility, batches, payments) and the business
 *  log (status changes = pauses, onboarding), newest first. p_type: agreement / rate / visibility / pause / batch / other, or null = all. */
create or replace function public.acm_agency_history(p_agency uuid, p_type text default null, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(h order by h->>'at' desc) from (
    select jsonb_build_object('at', x.at, 'who', x.who, 'role', x.role, 'type', x.type, 'action', x.action, 'reason', x.reason, 'detail', x.detail) h
    from (
      select a.at, coalesce(a.actor_name, 'System') who, a.actor_role role,
             case when a.action in ('agreement_suspended', 'agreement_terminated', 'agreement_active') then 'pause' when a.action like 'agreement%' then 'agreement' when a.action like 'rate%' or a.action like 'tax%' then 'rate'
                  when a.action like 'visibility%' then 'visibility' when a.action like 'batch%' or a.action like 'payment%' or a.action like 'invoice%' or a.action like 'rcti%' then 'batch'
                  else 'other' end type,
             a.action, a.reason,
             jsonb_strip_nulls(jsonb_build_object('version', coalesce(a.after->>'version', a.before->>'version'), 'status', coalesce(a.after->>'base_status', a.after->>'status'),
               'from', a.after->>'effective_from', 'start', a.after->>'start_date', 'end', coalesce(a.after->>'extension_until', a.after->>'end_date'),
               'gst', coalesce(a.after->>'gst_treatment', a.after->>'treatment'), 'name', a.after->>'name', 'changes', case when a.action like 'visibility%' then a.after end)) detail
      from public.acm_audit a where a.agency_id = p_agency and a.action <> 'report_snapshot' and a.action not like 'transaction%'
      union all
      select l.created_at, coalesce(l.actor_name, 'System'), l.actor_role,
             case when l.action in ('business_activated', 'business_deactivated') then 'pause'
                  when l.action ilike '%agreement%' or l.action ilike '%onboarding%' then 'agreement' else 'other' end,
             l.action, l.detail->>'reason', jsonb_strip_nulls(jsonb_build_object('status', case l.action when 'business_activated' then 'Active' when 'business_deactivated' then 'Inactive' end))
      from public.portal_audit_log l where l.agency_id = p_agency and l.target_type = 'business'
    ) x
    where p_type is null or p_type = '' or x.type = p_type
    order by x.at desc limit greatest(1, least(coalesce(p_limit, 200), 500))) s), '[]'::jsonb);
end $$;
revoke all on function public.acm_agency_history(uuid, text, integer) from public, anon;
grant execute on function public.acm_agency_history(uuid, text, integer) to authenticated;

-- the held reason names who sets the GST choice now (body from 20261211000000 / hosted, wording only)
CREATE OR REPLACE FUNCTION public.acm_decide(p_agency uuid, p_course text, p_enrolment uuid, p_instalment uuid, p_component text, p_base numeric, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare reg jsonb; ag public.acm_agreements; v_ag text; el jsonb; rv public.acm_rate_versions; rc public.acm_rate_categories; tx public.acm_tax_profiles; calc jsonb; d jsonb;
begin
  d := jsonb_build_object('component', p_component, 'base', p_base, 'day', p_day);
  -- 1. regulatory restriction (pending = held, never CB or NCB; a verified prohibition = NC01)
  reg := case when p_enrolment is null then jsonb_build_object('result', 'clear') else public.acm_regulatory_outcome(p_enrolment) end;
  d := d || jsonb_build_object('regulatory', reg);
  if reg->>'result' = 'pending' then return d || jsonb_build_object('status', 'held', 'hold', coalesce((select x->>'reason' from jsonb_array_elements(reg->'assessments') x where x->>'outcome' = 'hold' limit 1), 'Compliance hold')); end if;
  if reg->>'result' = 'prohibited' then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC01'); end if;
  -- 2. agreement (in force on the receipt day; an expired agreement still settles commission earned while it was in force)
  select * into ag from public.acm_agreements a where a.agency_id = p_agency and a.base_status in ('active', 'suspended', 'terminated')
    and (a.start_date is null or a.start_date <= p_day) order by a.version desc limit 1;
  v_ag := case when ag.id is null then null when ag.base_status = 'terminated' and coalesce(ag.end_date, p_day) < p_day then 'terminated'
               when coalesce(ag.extension_until, ag.end_date) is not null and coalesce(ag.extension_until, ag.end_date) < p_day then 'expired' else ag.base_status end;
  d := d || jsonb_build_object('agreementId', ag.id, 'agreementVersion', ag.version, 'agreementState', v_ag);
  if ag.id is null or v_ag in ('expired', 'terminated') then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC05'); end if;
  if v_ag = 'suspended' then return d || jsonb_build_object('status', 'held', 'hold', 'Agreement suspended'); end if;
  -- 3-4. qualification, enrolment and 6. instalment switches (inherited; qualification default OFF)
  el := public.acm_eligibility_for(p_course, p_enrolment, p_instalment);
  d := d || jsonb_build_object('eligibility', el);
  if not (el->>'enabled')::boolean then
    return d || jsonb_build_object('status', 'ineligible', 'reason', case el->>'scope' when 'instalment' then 'NC04' when 'enrolment' then 'NC03' else 'NC02' end);
  end if;
  -- 5. fee category under the agreement's rate version (a disabled category = NC05)
  rv := public.acm_rate_for(p_agency, p_enrolment, p_day);
  if rv.id is null then return d || jsonb_build_object('status', 'held', 'hold', 'No confirmed commission rate (CEO)'); end if;
  select * into rc from public.acm_rate_categories c where c.rate_version_id = rv.id and c.category = p_component;
  d := d || jsonb_build_object('rateVersionId', rv.id, 'rateVersion', rv.version, 'rate', coalesce(rc.percent, 0), 'categoryEnabled', coalesce(rc.enabled, false));
  if not coalesce(rc.enabled, false) then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC05'); end if;
  -- tax: the verified profile (the CEO's GST choice with the rate, or the Accountant's), else held
  tx := public.acm_tax_for(p_agency, p_day);
  if tx.id is null then return d || jsonb_build_object('status', 'held', 'hold', 'GST choice pending: the CEO sets it with the commission rate'); end if;
  calc := public.acm_calc(p_base, rc.percent, tx.treatment, tx.gst_rate);
  return d || jsonb_build_object('status', 'eligible', 'taxProfileId', tx.id, 'treatment', tx.treatment, 'gstRate', tx.gst_rate, 'calc', calc);
end $function$;

commit;
