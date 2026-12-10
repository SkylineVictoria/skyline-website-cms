-- ACM-CEO-ANSWERS (CEO, 10 Dec 2026): applies the CEO's answers to the commission set-up.
--  * Commission is on TUITION ONLY: enrolment and material fees are never commissionable for any agency (they still appear as
--    non-commissionable NC05 lines in the NCB statements and reports, as the reports require).
--  * Each agency's rate (default 35% when the signed F04 states none) and its GST inclusive / exclusive choice come from the signed
--    F04 / P06 and are seeded as CONFIRMED (rate) and VERIFIED (tax), not drafts. Only later changes need the CEO (rate) or the
--    Accountant (tax). A F04 that states no GST choice (and no "not GST registered" answer) stays "pending accountant confirmation".
--  * Existing F04 drafts on hosted are confirmed the same way; agencies whose F04 had no % get a confirmed 35% tuition rate.
-- rule-policy: technical acm-ceo-answers 2026-12-10 CEO (ACM): tuition only is fixed; the default % is Business Rule acm.default_commission_percent.
begin;

-- the default % for a signed F04 without one (CEO: 35%)
do $rules$ begin
  perform public.business_rule_add_setting('acm.default_commission_percent', 'Commissions: default tuition commission % (signed F04 without a %)', 'finance', 'global', 'acm',
    'number', '35'::jsonb, '{"min": 0, "max": 100}'::jsonb,
    'Tuition commission % used for an agency''s first rate when its signed F04 / P06 states none (CEO, 10 Dec 2026). The rate is confirmed from the signed agreement; later changes need the CEO.');
exception when undefined_function then null;
end $rules$;

/** CEO 10 Dec: commission is on tuition only. Enrolment and material categories are stored disabled at 0% for every rate version. */
create or replace function public.acm_tuition_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.category in ('enrolment', 'material') and (new.enabled or coalesce(new.percent, 0) <> 0) then
    raise exception 'Commission is on tuition fees only (CEO decision, 10 Dec 2026): enrolment and material fees are never commissionable.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists acm_rate_categories_tuition_only on public.acm_rate_categories;
-- existing rows first (expected none on hosted): switched off, then guarded
update public.acm_rate_categories set enabled = false, percent = 0 where category in ('enrolment', 'material') and (enabled or percent <> 0);
create trigger acm_rate_categories_tuition_only before insert or update on public.acm_rate_categories for each row execute function public.acm_tuition_only();
revoke all on function public.acm_tuition_only() from public, anon, authenticated;

/** A signed P06 (agency onboarding issued) becomes an agreement version; its F04 commission % (default 35%) and GST choice become the
 *  agency's first rate version (CONFIRMED) and tax profile (VERIFIED) from the signed agreement (CEO, 10 Dec). A F04 without a GST choice
 *  leaves the tax profile pending the Accountant. Later changes go through the CEO (rates) and the Accountant (tax). */
create or replace function public.acm_seed_from_onboarding(p_onboarding uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare o public.agency_onboarding; v_ag uuid; v_ver integer; v_rate uuid; v_gst text; v_reg text; v_pct numeric; v_from date; v_known boolean;
begin
  select * into o from public.agency_onboarding where id = p_onboarding;
  if o.id is null or o.kind <> 'business' or o.agency_id is null or o.signed_at is null then return null; end if;
  select id into v_ag from public.acm_agreements where onboarding_id = o.id;
  if v_ag is not null then return v_ag; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_agreements where agency_id = o.agency_id;
  v_from := coalesce(o.commencement_date, (o.signed_at at time zone 'Australia/Melbourne')::date);
  insert into public.acm_agreements(agency_id, version, onboarding_id, signed_document, signed_at, start_date, end_date, base_status, renewal_of, approved_by_name)
  values (o.agency_id, v_ver, o.id, 'agency_onboarding:' || o.id, o.signed_at, v_from, o.expiry_date, 'active',
          (select id from public.acm_agreements where agency_id = o.agency_id and version = v_ver - 1), coalesce(o.admin_name, 'SLIT'))
  returning id into v_ag;
  if not exists (select 1 from public.acm_rate_versions where agency_id = o.agency_id) then
    v_pct := least(greatest(coalesce(o.commission_percent, (public.rule_value('acm.default_commission_percent', null) #>> '{}')::numeric, 35), 0), 100);
    insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, status, source, reason, created_by_name, confirmed_by_name, confirmed_at)
    values (o.agency_id, v_ag, 1, v_from, 'new', 'confirmed', 'f04',
            format('From the signed F04 / P06: %s%% commission on tuition%s. Confirmed from the signed agreement (CEO, 10 Dec 2026).', v_pct,
                   case when o.commission_percent is null then ' (the F04 states none: default)' else '' end), 'System', 'Signed F04 / P06', o.signed_at)
    returning id into v_rate;
    insert into public.acm_rate_categories(rate_version_id, category, enabled, percent) values (v_rate, 'tuition', true, v_pct), (v_rate, 'enrolment', false, 0), (v_rate, 'material', false, 0);
  end if;
  if not exists (select 1 from public.acm_tax_profiles where agency_id = o.agency_id) then
    v_reg := upper(coalesce(o.answers->>'agent_gst_registered', (select a.profile->>'agent_gst_registered' from public.agencies a where a.id = o.agency_id), ''));
    v_known := v_reg = 'NO' or o.commission_gst in ('inclusive', 'exclusive');
    v_gst := case when v_reg = 'NO' then 'na' when o.commission_gst in ('inclusive', 'exclusive') then o.commission_gst else 'na' end;
    insert into public.acm_tax_profiles(agency_id, version, gst_registered, treatment, gst_rate, abn, effective_from, status, source, note, created_by_name, verified_by_name, verified_at, evidence)
    values (o.agency_id, 1, case v_reg when 'YES' then true when 'NO' then false end, v_gst, 10,
            (select case when x ~ '^[0-9]{11}$' then x end from (select regexp_replace(coalesce((select registration_number from public.agencies where id = o.agency_id), ''), '\D', '', 'g') x) q),
            v_from, case when v_known then 'verified' else 'draft' end, 'f04',
            case when v_known then 'From the signed F04 / P06 (GST ' || coalesce(o.commission_gst, 'not registered') || '): confirmed from the signed agreement (CEO, 10 Dec 2026).'
                 else 'The signed F04 states no GST choice: pending accountant confirmation.' end, 'System',
            case when v_known then 'Signed F04 / P06' end, case when v_known then o.signed_at end, case when v_known then 'Signed F04 / P06 agreement ' || o.id end);
  end if;
  perform public.acm_log('agreement_seeded', 'acm_agreement', v_ag::text, o.agency_id, null, jsonb_build_object('onboardingId', o.id, 'version', v_ver), 'Signed P06');
  return v_ag;
end $$;
revoke all on function public.acm_seed_from_onboarding(uuid) from public, anon, authenticated;

-- hosted: the F04 drafts already seeded become confirmed / verified the same way; an agency with an agreement but no rate gets the default
do $backfill$ declare r record; v_rate uuid; v_pct numeric; begin
  for r in select rv.id, rv.agency_id, o.signed_at from public.acm_rate_versions rv
           join public.acm_agreements a on a.id = rv.agreement_id join public.agency_onboarding o on o.id = a.onboarding_id
           where rv.source = 'f04' and rv.status = 'draft' loop
    update public.acm_rate_versions set status = 'confirmed', confirmed_by_name = 'Signed F04 / P06', confirmed_at = r.signed_at, row_version = row_version + 1,
      reason = format('From the signed F04 / P06: %s%% commission on tuition. Confirmed from the signed agreement (CEO, 10 Dec 2026).',
                      (select c.percent from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'tuition')) where id = r.id;
    perform public.acm_log('rate_confirmed', 'acm_rate_version', r.id::text, r.agency_id, null, jsonb_build_object('source', 'f04', 'decision', 'CEO 10 Dec 2026'), 'Signed F04 / P06');
  end loop;
  for r in select distinct on (tp.id) tp.id, tp.agency_id, o.signed_at, o.id onboarding_id, o.commission_gst,
                  upper(coalesce(o.answers->>'agent_gst_registered', (select g.profile->>'agent_gst_registered' from public.agencies g where g.id = o.agency_id), '')) reg
           from public.acm_tax_profiles tp join public.acm_agreements a on a.agency_id = tp.agency_id and a.onboarding_id is not null
           join public.agency_onboarding o on o.id = a.onboarding_id
           where tp.source = 'f04' and tp.status = 'draft' order by tp.id, a.version desc loop
    if r.reg = 'NO' or r.commission_gst in ('inclusive', 'exclusive') then
      update public.acm_tax_profiles set status = 'verified', verified_by_name = 'Signed F04 / P06', verified_at = r.signed_at, evidence = 'Signed F04 / P06 agreement ' || r.onboarding_id, note = 'From the signed F04 / P06: confirmed from the signed agreement (CEO, 10 Dec 2026).',
        treatment = case when r.reg = 'NO' then 'na' else r.commission_gst end, row_version = row_version + 1 where id = r.id;
      perform public.acm_log('tax_verified', 'acm_tax_profile', r.id::text, r.agency_id, null, jsonb_build_object('source', 'f04', 'decision', 'CEO 10 Dec 2026'), 'Signed F04 / P06');
    end if;
  end loop;
  for r in select distinct on (a.agency_id) a.id, a.agency_id, a.start_date, o.signed_at from public.acm_agreements a join public.agency_onboarding o on o.id = a.onboarding_id
           where not exists (select 1 from public.acm_rate_versions rv where rv.agency_id = a.agency_id) order by a.agency_id, a.version loop
    v_pct := least(greatest(coalesce((public.rule_value('acm.default_commission_percent', null) #>> '{}')::numeric, 35), 0), 100);
    insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, status, source, reason, created_by_name, confirmed_by_name, confirmed_at)
    values (r.agency_id, r.id, 1, r.start_date, 'new', 'confirmed', 'f04', format('The signed F04 / P06 states no %%: default %s%% on tuition, confirmed (CEO, 10 Dec 2026).', v_pct),
            'System', 'Signed F04 / P06', r.signed_at) returning id into v_rate;
    insert into public.acm_rate_categories(rate_version_id, category, enabled, percent) values (v_rate, 'tuition', true, v_pct), (v_rate, 'enrolment', false, 0), (v_rate, 'material', false, 0);
  end loop;
  for r in select distinct agency_id from public.acm_rate_versions where source = 'f04' loop
    perform public.acm_reevaluate(r.agency_id, null, 'CEO 10 Dec 2026: rate and GST from the signed F04 / P06');
  end loop;
end $backfill$;

commit;
