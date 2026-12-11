-- ACM-AGENCY-PAUSE (owner 2026-12-11): an agency submits new applications only with a signed agent agreement in force
-- (National Code Standard 4: a written agreement before an agent recruits for SLIT). acm_agency_blocked_reason, the one check the
-- application wizard, the agency portal and the staff agency drawer all use, now also pauses when
--   * staff set the agency Inactive, or
--   * no agreement is in force: neither a signed onboarding agreement (P06, unexpired) or one staff uploaded, nor an in-force
--     commission agreement (active / expiring / renewal).
-- An expired / suspended / terminated commission agreement pauses as before. Direct students and applications without an agency are
-- never paused. Drafts already saved stay saved and can be submitted once an agreement is recorded (the guard trigger is unchanged).
-- ACM-AGENCY-MONEY: acm_agency_money(agency) gives the staff drawer's Overview its money: commission waiting (not yet payable),
-- payable now, paid this calendar year (Melbourne) and the last batch.
-- rule-policy: technical acm-agency-pause 2026-12-11 owner (ACM-AGENCY-PAUSE): Standard 4 agreement gate; wording and statuses, no configurable value.
begin;

create or replace function public.acm_agency_blocked_reason(p_agency uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare g public.agencies; a public.acm_agreements; s text;
begin
  if p_agency is null then return null; end if;
  select * into g from public.agencies where id = p_agency;
  if g.id is null or coalesce(g.is_direct, false) then return null; end if;
  if g.status = 'Inactive' then
    return 'This agency is inactive at SLIT, so new applications cannot be submitted. Drafts stay saved; existing applications stay available.';
  end if;
  a := public.acm_current_agreement(p_agency);
  if a.id is not null then
    s := public.acm_agreement_status(a);
    if s in ('expired', 'suspended', 'terminated') then
      return format('This agency''s agreement with SLIT is %s, so new applications cannot be submitted. Existing applications stay available. Contact SLIT to renew the agreement.', s);
    end if;
    if s in ('active', 'expiring', 'renewal') then return null; end if;
  end if;
  if (g.agreement_status = 'signed' and (g.agreement_expiry_date is null or g.agreement_expiry_date >= current_date))
     or exists (select 1 from public.business_documents d where d.business_id = g.id and d.kind = 'agent_agreement') then
    return null;
  end if;
  return 'No signed agent agreement: SLIT must record one before new applications can be submitted. Drafts stay saved and can be submitted once it is recorded.';
end $$;

create or replace function public.acm_agency_money(p_agency uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_year date := date_trunc('year', public.course_intake_today())::date;
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'waiting', (select coalesce(sum(t.total), 0) from public.acm_transactions t
                where t.agency_id = p_agency and t.processing_status in ('unbatched', 'reserved') and t.eligibility_status in ('eligible', 'held')),
    'payableNow', (select coalesce(sum(rv.payable_total), 0) from public.acm_batches b join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
                   where b.agency_id = p_agency and b.type = 'CB' and b.status = 'locked' and coalesce(b.payment_status, '') not in ('paid', 'reconciled', 'closed')),
    'paidThisYear', (select coalesce(sum(p.amount), 0) from public.acm_payment_attempts p join public.acm_batches b on b.id = p.batch_id
                     where b.agency_id = p_agency and p.status in ('paid', 'reconciled') and p.paid_on >= v_year),
    'yearFrom', v_year,
    'lastBatch', (select jsonb_build_object('id', b.id, 'name', b.display_name, 'type', b.type, 'status', b.status, 'paymentStatus', b.payment_status,
                    'date', coalesce(b.locked_at, b.submitted_at, b.created_at))
                  from public.acm_batches b where b.agency_id = p_agency and b.status <> 'cancelled' order by b.created_at desc limit 1));
end $$;

revoke all on function public.acm_agency_money(uuid) from public, anon;
grant execute on function public.acm_agency_money(uuid) to authenticated;

commit;
