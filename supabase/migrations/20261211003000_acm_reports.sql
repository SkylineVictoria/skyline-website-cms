-- ACM-REPORTS (owner 2026-12-10, SLIT-ACM-006). Part 4 of 4: read functions for the CMS and the agency portal (agency isolation on
-- the server), reports ACM-R01..R27 with locked snapshots (PDF / XLSX / CSV are rendered from the same snapshot), saved report
-- templates and scheduled internal reports, dashboards DASH-01..05, and the ACM worksheets of the Accountant's daily report.
-- rule-policy: technical acm 2026-12-10 owner (ACM): report scope per ACM-006 / ACM-004; agency users see only their agency, consultants only their own applications, financial data only financial roles.
begin;

create or replace function pg_temp.acm_patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $f$
declare d text; n integer;
begin
  d := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n = 0 and position(p_new in d) > 0 then return; end if;
  if n <> 1 then raise exception 'ACM: anchor found % times in %', n, p_fn; end if;
  execute replace(d, p_old, p_new);
end $f$;

-- ================================================================================================================================ 1. scope
/** Who is asking: SLIT staff (finance roles) or an agency user (role, agency, profile). Never trusts a client-supplied agency. */
create or replace function public.acm_scope() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_agency uuid;
begin
  if public.acm_is_staff() then return jsonb_build_object('staff', true, 'roles', to_jsonb(public.acm_staff_roles())); end if;
  v_agency := public.acm_my_agency();
  if v_agency is null then return null; end if;
  return jsonb_build_object('staff', false, 'agencyId', v_agency, 'role', public.acm_agency_role(v_agency), 'profileId', public.acm_my_profile());
end $$;

create or replace function public.acm_money(p numeric) returns text language sql immutable as $$ select to_char(coalesce(p, 0), 'FM999,999,999,990.00') $$;
create or replace function public.acm_d(p date) returns text language sql immutable as $$ select to_char(p, 'DD/MM/YYYY') $$;
create or replace function public.acm_dt(p timestamptz) returns text language sql stable as $$ select to_char(p at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI') $$;

-- ================================================================================================================================ 2. CMS reads
create or replace function public.acm_admin_agencies() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('id', g.id, 'name', g.name, 'abn', g.registration_number, 'country', g.profile->>'country', 'status', public.agency_effective_status(g), 'isDirect', coalesce(g.is_direct, false),
      'agreement', (select jsonb_build_object('id', a.id, 'version', a.version, 'status', public.acm_agreement_status(a), 'endDate', coalesce(a.extension_until, a.end_date), 'recovery', a.recovery_authority)
                    from public.acm_agreements a where a.id = (public.acm_current_agreement(g.id)).id),
      'rate', (select jsonb_build_object('id', r.id, 'version', r.version, 'status', r.status, 'tuition', (select c.percent from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'tuition' and c.enabled))
               from public.acm_rate_versions r where r.agency_id = g.id and r.status <> 'withdrawn' order by r.version desc limit 1),
      'tax', (select jsonb_build_object('id', t.id, 'version', t.version, 'status', t.status, 'treatment', t.treatment) from public.acm_tax_profiles t where t.agency_id = g.id and t.status <> 'withdrawn' order by t.version desc limit 1),
      'frequency', (public.acm_agency_config(g.id)).frequency,
      'unbatched', (select coalesce(sum(total), 0) from public.acm_transactions t where t.agency_id = g.id and t.processing_status = 'unbatched' and t.eligibility_status = 'eligible'),
      'held', (select count(*) from public.acm_transactions t where t.agency_id = g.id and t.eligibility_status = 'held' and t.processing_status in ('unbatched', 'reserved')),
      'outstanding', (select coalesce(sum(rv.payable_total), 0) from public.acm_batches b join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
                      where b.agency_id = g.id and b.type = 'CB' and b.status = 'locked' and b.payment_status not in ('closed', 'reconciled')),
      'negative', (select coalesce(sum(public.acm_ledger_outstanding(l.id)), 0) from public.acm_recovery_ledgers l where l.agency_id = g.id and l.status <> 'closed'),
      'risk', (select r.rating from public.acm_risk_ratings r where r.agency_id = g.id order by r.decided_at desc limit 1)) x
    from public.agencies g) q), '[]'::jsonb);
end $$;

create or replace function public.acm_admin_agency(p_agency uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'agency', (select jsonb_build_object('id', g.id, 'name', g.name, 'abn', g.registration_number, 'status', public.agency_effective_status(g), 'blockedReason', public.acm_agency_blocked_reason(g.id))
               from public.agencies g where g.id = p_agency),
    'agreements', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('status', public.acm_agreement_status(a)) order by a.version desc) from public.acm_agreements a where a.agency_id = p_agency), '[]'),
    'rates', coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('categories', (select jsonb_object_agg(c.category, jsonb_build_object('enabled', c.enabled, 'percent', c.percent))
               from public.acm_rate_categories c where c.rate_version_id = r.id)) order by r.version desc) from public.acm_rate_versions r where r.agency_id = p_agency), '[]'),
    'tax', coalesce((select jsonb_agg(to_jsonb(t) order by t.version desc) from public.acm_tax_profiles t where t.agency_id = p_agency), '[]'),
    'config', to_jsonb(public.acm_agency_config(p_agency)) || jsonb_build_object('paymentTermsEffective', public.acm_payment_terms(p_agency)),
    'settings', to_jsonb(public.acm_current_settings()),
    'visibility', coalesce((select to_jsonb(v) from public.acm_visibility v where v.agency_id = p_agency order by v.id desc limit 1), '{}'),
    'bank', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'version', b.version, 'status', b.status, 'last4', b.last4, 'bankName', b.bank_name, 'country', b.country, 'currency', b.currency,
               'requestedBy', b.requested_by_name, 'requestedAt', b.requested_at, 'verifiedBy', b.verified_by_name, 'verifiedAt', b.verified_at) order by b.version desc)
             from public.acm_bank_accounts b where b.agency_id = p_agency), '[]'),
    'users', coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', p.full_name, 'email', p.email, 'role', m.role, 'status', m.status) order by m.role, p.full_name)
             from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id where m.agency_id = p_agency and m.role <> 'student'), '[]'),
    'risk', coalesce((select jsonb_agg(to_jsonb(r) order by r.decided_at desc) from public.acm_risk_ratings r where r.agency_id = p_agency), '[]'),
    'indicators', public.acm_risk_indicators(p_agency),
    'compliance', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from public.acm_compliance_events e where e.agency_id = p_agency), '[]'),
    'ledgers', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('outstanding', public.acm_ledger_outstanding(l.id), 'variationCode', (select code from public.acm_variations v where v.id = l.variation_id))
               order by l.created_at desc) from public.acm_recovery_ledgers l where l.agency_id = p_agency), '[]'),
    'repayments', coalesce((select jsonb_agg(to_jsonb(r) order by r.recorded_at desc) from public.acm_direct_repayments r where r.agency_id = p_agency), '[]'),
    'audit', coalesce((select jsonb_agg(to_jsonb(a) order by a.at desc) from (select * from public.acm_audit where agency_id = p_agency order by at desc limit 100) a), '[]'));
end $$;

create or replace function public.acm_batch_row(b public.acm_batches) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(b) || jsonb_build_object('agencyName', (select name from public.agencies where id = b.agency_id),
    'totals', (select jsonb_build_object('net', rv.net_total, 'gst', rv.gst_total, 'payable', rv.payable_total, 'gross', rv.gross_received, 'lines', rv.line_count, 'hash', rv.content_hash)
               from public.acm_batch_revisions rv where rv.batch_id = b.id and rv.revision_no = b.current_revision_no),
    'onHold', public.acm_batch_on_hold(b.id), 'openDisputes', (select count(*) from public.acm_discrepancies d where d.batch_id = b.id and d.status = 'open'));
$$;

/** One batch for SLIT staff, or for the agency's financial users (their own agency only). */
create or replace function public.acm_batch_detail(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.acm_batches; v_staff boolean := public.acm_is_staff();
begin
  select * into b from public.acm_batches where id = p_batch;
  if b.id is null or (not v_staff and coalesce(public.acm_agency_role(b.agency_id), '') not in ('agency_admin', 'agency_accountant')) then
    raise exception 'Batch not found.' using errcode = 'P0002';
  end if;
  return public.acm_batch_row(b) || jsonb_build_object(
    'revisions', coalesce((select jsonb_agg(to_jsonb(r) order by r.revision_no desc) from public.acm_batch_revisions r where r.batch_id = b.id), '[]'),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.line_no) from public.acm_batch_lines l join public.acm_batch_revisions r on r.id = l.revision_id
                       where r.batch_id = b.id and r.revision_no = b.current_revision_no), '[]'),
    'approvals', coalesce((select jsonb_agg(to_jsonb(a) order by a.at desc) from public.acm_batch_approvals a where a.batch_id = b.id), '[]'),
    'discrepancies', coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc) from public.acm_discrepancies d where d.batch_id = b.id), '[]'),
    'invoices', coalesce((select jsonb_agg(to_jsonb(i) order by i.uploaded_at desc) from public.acm_invoices i where i.batch_id = b.id), '[]'),
    'holds', coalesce((select jsonb_agg(to_jsonb(h) order by h.applied_at desc) from public.acm_holds h where h.batch_id = b.id), '[]'),
    'payments', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('evidence', (select coalesce(jsonb_agg(to_jsonb(e) order by e.uploaded_at), '[]') from public.acm_payment_evidence e where e.attempt_id = a.id),
                 'reconciliation', (select to_jsonb(r) from public.acm_payment_reconciliations r where r.attempt_id = a.id)) order by a.initiated_at desc)
                 from public.acm_payment_attempts a where a.batch_id = b.id), '[]'),
    'variations', coalesce((select jsonb_agg(to_jsonb(v) order by v.created_at) from public.acm_variations v where v.original_batch_id = b.id or v.applied_batch_id = b.id), '[]'),
    'threads', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'ref', t.ref, 'subject', t.subject, 'status', t.status)) from public.support_tickets t where t.acm_batch_id = b.id), '[]'),
    'readiness', case when v_staff then public.acm_payment_readiness(b.id) end,
    'canApprove', not v_staff and b.status = 'submitted' and not b.stale);
end $$;

create or replace function public.acm_batches_list(p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sc jsonb := public.acm_scope(); v_agency uuid;
begin
  if sc is null then raise exception 'Sign in as SLIT finance or an agency financial user.' using errcode = '42501'; end if;
  if not (sc->>'staff')::boolean then
    if sc->>'role' not in ('agency_admin', 'agency_accountant') then raise exception 'Commission batches are for the agency administrator and accountant.' using errcode = '42501'; end if;
    v_agency := (sc->>'agencyId')::uuid;
  else v_agency := nullif(p_filters->>'agencyId', '')::uuid; end if;
  return coalesce((select jsonb_agg(public.acm_batch_row(b) order by b.period_end desc, b.type, b.sequence desc) from public.acm_batches b
    where (v_agency is null or b.agency_id = v_agency) and (coalesce(p_filters->>'status', '') = '' or b.status = p_filters->>'status')
      and ((sc->>'staff')::boolean or b.status <> 'draft')), '[]');
end $$;

create or replace function public.acm_transactions_list(p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(public.acm_line_snapshot(t) || jsonb_build_object('agencyId', t.agency_id, 'agencyName', (select name from public.agencies where id = t.agency_id),
      'processing', t.processing_status, 'hold', t.hold_reason, 'batch', (select b.display_name from public.acm_reservations r join public.acm_batches b on b.id = r.batch_id where r.transaction_id = t.id
        union all select b.display_name from public.acm_final_links f join public.acm_batches b on b.id = f.batch_id where f.transaction_id = t.id limit 1)) order by t.reconciled_at desc)
    from (select * from public.acm_transactions t where (coalesce(p_filters->>'agencyId', '') = '' or t.agency_id = (p_filters->>'agencyId')::uuid)
            and (coalesce(p_filters->>'status', '') = '' or t.eligibility_status = p_filters->>'status') and (coalesce(p_filters->>'processing', '') = '' or t.processing_status = p_filters->>'processing')
            and (coalesce(p_filters->>'enrolmentId', '') = '' or t.enrolment_id = (p_filters->>'enrolmentId')::uuid)
          order by t.reconciled_at desc limit least(coalesce((p_filters->>'limit')::integer, 500), 2000)) t), '[]');
end $$;

/** Staff work queues: variations, reassignments, regulatory holds, bank changes, invoices to verify, recoveries to review. */
create or replace function public.acm_admin_queues() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'variations', coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object('agencyName', (select name from public.agencies where id = v.agency_id), 'batch', (select display_name from public.acm_batches where id = v.original_batch_id),
                    'ledger', (select to_jsonb(l) || jsonb_build_object('outstanding', public.acm_ledger_outstanding(l.id)) from public.acm_recovery_ledgers l where l.variation_id = v.id)) order by v.created_at desc)
                  from public.acm_variations v), '[]'),
    'reassignments', coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('application', (select jsonb_build_object('reference', a.reference, 'student', a.student_name) from public.enrollment_applications a where a.id = r.application_id),
                    'fromAgency', (select name from public.agencies where id = r.from_agency_id), 'toAgency', (select name from public.agencies where id = r.to_agency_id),
                    'fromConsultant', (select full_name from public.portal_profiles where id = r.from_consultant_id), 'toConsultant', (select full_name from public.portal_profiles where id = r.to_consultant_id),
                    'approvals', (select coalesce(jsonb_agg(jsonb_build_object('step', f.step, 'role', f.role, 'status', f.status, 'by', f.decided_by_name, 'at', f.decided_at) order by f.round, f.step), '[]')
                                  from public.finance_approvals f where f.subject_type = 'acm_reassignment' and f.subject_id = r.id)) order by r.requested_at desc) from public.acm_reassignments r), '[]'),
    'regulatory', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', x.enrolment_id, 'student', s.full_name, 'studentNumber', s.student_number, 'course', c.code, 'outcome', x.outcome, 'reason', x.reason,
                    'rule', rr.rule_code, 'ruleVersion', rr.version, 'verified', rr.verification_status = 'verified', 'heldAmount',
                    (select coalesce(sum(t.gross_basis), 0) from public.acm_transactions t where t.enrolment_id = x.enrolment_id and t.eligibility_status = 'held')) order by s.full_name)
                  from public.acm_regulatory_assessments x join public.acm_regulatory_rules rr on rr.id = x.rule_id join public.intake_enrolments e on e.id = x.enrolment_id
                  join public.enrollment_students s on s.id = e.student_id left join public.cms_courses c on c.id = e.course_id
                  where x.basis = 'engine' and x.superseded_at is null and x.outcome in ('hold', 'prohibited')), '[]'),
    'rules', coalesce((select jsonb_agg(to_jsonb(r) order by r.rule_code, r.version desc) from public.acm_regulatory_rules r), '[]'),
    'bankChanges', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'agencyId', b.agency_id, 'agencyName', (select name from public.agencies where id = b.agency_id), 'last4', b.last4,
                    'bankName', b.bank_name, 'requestedBy', b.requested_by_name, 'requestedAt', b.requested_at)) from public.acm_bank_accounts b where b.status = 'pending'), '[]'),
    'invoices', coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('batch', (select display_name from public.acm_batches where id = i.batch_id), 'agencyName', (select name from public.agencies where id = i.agency_id)))
                  from public.acm_invoices i where i.validation_status in ('valid', 'mismatch', 'duplicate')), '[]'),
    'settings', to_jsonb(public.acm_current_settings()),
    'reasons', coalesce((select jsonb_agg(to_jsonb(r) order by r.code) from public.acm_reasons r), '[]'),
    'roles', to_jsonb(public.acm_staff_roles()));
end $$;

/** Qualifications with their commission eligibility (default OFF) for the CEO / RTO Manager. */
create or replace function public.acm_eligibility_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code, 'title', c.name, 'status', c.status, 'eligibility', public.acm_eligibility_for(c.id, null, null),
      'history', (select coalesce(jsonb_agg(to_jsonb(e) order by e.set_at desc), '[]') from public.acm_eligibility e where e.course_id = c.id)) order by c.code)
    from public.cms_courses c), '[]');
end $$;

/** The commission side of one enrolment, for the student drawer (staff): previous-study facts, Standard 4 and Standard 7 records,
 *  eligibility and transactions. */
create or replace function public.acm_enrolment_commission(p_enrolment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments;
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  return jsonb_build_object('enrolmentId', e.id, 'courseId', e.course_id,
    'attribution', (select jsonb_agg(jsonb_build_object('agency', (select name from public.agencies where id = t.agency_id), 'consultant', (select full_name from public.portal_profiles where id = t.consultant_profile_id),
                     'from', t.assigned_at, 'to', t.ended_at, 'source', t.source) order by t.assigned_at) from public.acm_attributions t where t.application_id = e.application_id),
    'facts', public.acm_std4_facts(e.id),
    'priorStudy', coalesce((select jsonb_agg(to_jsonb(p) order by p.recorded_at desc) from public.acm_prior_study p where p.enrolment_id = e.id), '[]'),
    'regulatory', public.acm_regulatory_outcome(e.id),
    'documented', coalesce((select jsonb_agg(to_jsonb(x) order by x.decided_at desc) from public.acm_regulatory_assessments x where x.enrolment_id = e.id and x.basis = 'documented'), '[]'),
    'std7', coalesce((select jsonb_agg(to_jsonb(d) order by d.decided_at desc) from public.acm_std7_decisions d where d.enrolment_id = e.id), '[]'),
    'eligibility', public.acm_eligibility_for(e.course_id, e.id, null),
    'transactions', coalesce((select jsonb_agg(public.acm_line_snapshot(t) || jsonb_build_object('processing', t.processing_status, 'hold', t.hold_reason) order by t.reconciled_at)
                     from public.acm_transactions t where t.enrolment_id = e.id), '[]'));
end $$;

/** Staff registers for the Commissions screens: receipts waiting for reconciliation, regulatory submissions, retention policies / holds /
 *  disposal decisions, service targets, information-sharing authorisations, the agent benefits register, portal library / announcements,
 *  report templates and schedules. */
create or replace function public.acm_admin_registers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'reconcile', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'amount', round(coalesce(p.amount_paid_cents, p.amount_cents) / 100.0, 2), 'status', p.status, 'paidAt', p.paid_at,
                    'source', p.source, 'method', p.method, 'reference', coalesce(p.external_reference, p.receipt_number, p.stripe_payment_intent_id), 'description', p.description,
                    'student', (select s.full_name from public.enrollment_students s where s.id = p.student_id), 'studentId', p.student_id,
                    'agency', (select g.name from public.enrollment_applications a join public.agencies g on g.id = a.agency_id
                               join public.intake_enrolments e on e.application_id = a.id where e.id = p.intake_enrolment_id limit 1)) order by p.paid_at)
                  from (select * from public.payments p where p.status in ('paid', 'refunded') and p.reconciled_at is null and p.settled_on is null and p.stripe_payout_id is null
                          and exists (select 1 from public.payment_allocations x where x.payment_id = p.id and x.amount_cents > 0) order by p.paid_at limit 300) p), '[]'),
    'submissions', coalesce((select jsonb_agg(to_jsonb(s) - 'snapshot' || jsonb_build_object('agencyName', (select name from public.agencies where id = s.agency_id),
                    'rows', jsonb_array_length(coalesce(s.snapshot->'rows', '[]'))) order by s.created_at desc) from public.acm_regulatory_submissions s), '[]'),
    'retention', coalesce((select jsonb_agg(to_jsonb(r) order by r.record_type) from public.acm_retention_policies r), '[]'),
    'retentionHolds', coalesce((select jsonb_agg(to_jsonb(h) order by h.placed_at desc) from public.acm_retention_holds h), '[]'),
    'disposals', coalesce((select jsonb_agg(to_jsonb(d) order by d.decided_at desc) from (select * from public.acm_disposal_log order by decided_at desc limit 200) d), '[]'),
    'sla', coalesce((select jsonb_agg(to_jsonb(t) || jsonb_build_object('due', public.acm_sla_due(t), 'reference', a.reference, 'student', a.student_name,
                    'agencyName', (select name from public.agencies where id = a.agency_id)) order by t.created_at desc)
                  from (select * from public.acm_sla_timers order by created_at desc limit 300) t join public.enrollment_applications a on a.id = t.application_id), '[]'),
    'sharing', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('agencyName', (select name from public.agencies where id = x.agency_id),
                    'student', (select full_name from public.enrollment_students where id = x.student_id)) order by x.created_at desc) from public.acm_sharing_authorisations x), '[]'),
    'benefits', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'agencyName', (select name from public.agencies where id = c.agency_id), 'type', c.benefit_type, 'description', c.description,
                    'amount', round(c.amount_cents / 100.0, 2), 'gst', round(coalesce(c.gst_cents, 0) / 100.0, 2), 'currency', c.currency, 'paidOn', c.paid_on, 'source', c.source,
                    'reference', c.external_reference, 'batch', (select display_name from public.acm_batches where id = c.acm_batch_id)) order by c.paid_on desc nulls last)
                  from (select * from public.agent_commissions order by paid_on desc nulls last limit 500) c), '[]'),
    'library', coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('agencyName', (select name from public.agencies where id = d.agency_id)) order by d.archived_at nulls first, d.category, d.title)
                  from public.acm_library_documents d), '[]'),
    'announcements', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('acks', (select count(*) from public.acm_announcement_acks k where k.announcement_id = a.id),
                    'agencyName', (select name from public.agencies where id = a.agency_id)) order by a.publish_at desc) from public.acm_announcements a), '[]'),
    'templates', coalesce((select jsonb_agg(to_jsonb(t) order by t.name) from public.acm_report_templates t where t.archived_at is null and t.agency_id is null and (t.owner = auth.uid() or t.shared)), '[]'),
    'schedules', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object('template', (select name from public.acm_report_templates where id = s.template_id)) order by s.next_run_on)
                  from public.acm_report_schedules s), '[]'),
    'compliance', coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object('agencyName', (select name from public.agencies where id = e.agency_id)) order by e.created_at desc)
                  from (select * from public.acm_compliance_events order by created_at desc limit 300) e), '[]'),
    'roles', to_jsonb(public.acm_staff_roles()));
end $$;

/** Agency portal: the agency's own report templates. */
create or replace function public.acm_portal_templates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_agency uuid := public.acm_my_agency();
begin
  if v_agency is null then raise exception 'This page is for agency users.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.name) from public.acm_report_templates t where t.archived_at is null and t.agency_id = v_agency and (t.owner = auth.uid() or t.shared)), '[]');
end $$;

-- Finance › Commissions in the CMS menu (the screen checks the finance roles; the database checks every action)
insert into public.admin_menu_items (id, parent_id, label, route, icon_key, sort_order, is_enabled, permission_key, permission_scope, is_system, open_in_new_tab)
select 'finance_commissions', 'finance', 'Commissions', '/admin/finance/commissions', 'payments', 15, true, 'cms.read', 'current', true, false
where exists (select 1 from public.admin_menu_items where id = 'finance')
on conflict (id) do nothing;

-- ================================================================================================================================ 3. portal reads
/** Agency portal: everything the signed-in agency user may see on the Commissions page, filtered on the server by role and toggles. */
create or replace function public.acm_portal_home() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me jsonb := public.acm_portal_me(); v_agency uuid; v_role text; v_fin boolean;
begin
  if me is null then raise exception 'This page is for agency users.' using errcode = '42501'; end if;
  v_agency := (me->>'agencyId')::uuid; v_role := me->>'role'; v_fin := v_role in ('agency_admin', 'agency_accountant');
  return me || jsonb_build_object(
    'batches', case when v_fin then public.acm_batches_list('{}'::jsonb) else '[]'::jsonb end,
    'variations', case when v_fin then coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'code', v.code, 'type', v.type, 'reason', v.reason, 'originalNet', v.original_net, 'revisedNet', v.revised_net,
                    'deltaNet', v.delta_net, 'deltaGst', v.delta_gst, 'deltaTotal', v.delta_total, 'status', v.status, 'batch', (select display_name from public.acm_batches where id = v.original_batch_id))
                    order by v.created_at desc) from public.acm_variations v where v.agency_id = v_agency and v.status in ('submitted', 'agency_approved', 'agency_disputed', 'applied')), '[]') else '[]' end,
    'negativeBalance', case when v_fin then (select coalesce(sum(public.acm_ledger_outstanding(l.id)), 0) from public.acm_recovery_ledgers l where l.agency_id = v_agency and l.status <> 'closed') end,
    'bank', case when v_fin then coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'version', b.version, 'status', b.status, 'last4', b.last4, 'bankName', b.bank_name, 'country', b.country,
                    'currency', b.currency, 'requestedAt', b.requested_at) order by b.version desc) from public.acm_bank_accounts b where b.agency_id = v_agency), '[]') end,
    'announcements', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'publishAt', a.publish_at, 'requiresAck', a.requires_ack,
                    'acknowledged', exists (select 1 from public.acm_announcement_acks k where k.announcement_id = a.id and k.profile_id = (me->>'profileId')::uuid)) order by a.publish_at desc)
                  from public.acm_announcements a where a.publish_at <= clock_timestamp() and (a.expires_at is null or a.expires_at > clock_timestamp())
                    and public.acm_audience_ok(a.audience, v_agency, a.agency_id)), '[]'),
    'library', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'category', d.category, 'path', d.document_path, 'version', d.version, 'description', d.description,
                    'publishedAt', d.published_at) order by d.category, d.title) from public.acm_library_documents d where d.archived_at is null and public.acm_audience_ok(d.audience, v_agency, d.agency_id)), '[]'),
    'dashboard', public.acm_dashboard(case when v_role = 'agency_admin' then 'DASH-04' else 'DASH-05' end));
end $$;

-- ================================================================================================================================ 4. reports
create table if not exists public.acm_report_snapshots (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  filters jsonb not null default '{}'::jsonb,
  scope jsonb not null,
  title text not null,
  columns jsonb not null,
  rows jsonb not null,
  row_count integer not null,
  sha256 text not null,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists acm_report_snapshots_creator_idx on public.acm_report_snapshots(created_by, created_at desc);
comment on table public.acm_report_snapshots is 'ACM: locked report snapshots. PDF, XLSX and CSV exports are rendered from the same snapshot (ACM-006); never edited.';
drop trigger if exists acm_report_snapshots_append_only on public.acm_report_snapshots;
create trigger acm_report_snapshots_append_only before update or delete on public.acm_report_snapshots for each row execute function public.acm_append_only();

create table if not exists public.acm_report_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  code text not null,
  filters jsonb not null default '{}'::jsonb,
  columns jsonb,
  owner uuid default auth.uid(),
  owner_name text,
  shared boolean not null default false,
  agency_id uuid references public.agencies(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  archived_at timestamptz
);
create table if not exists public.acm_report_schedules (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.acm_report_templates(id) on delete restrict,
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly')),
  recipient_role text not null check (recipient_role in ('accountant', 'rto_manager', 'ceo', 'admin')),
  next_run_on date not null,
  last_run_at timestamptz,
  last_snapshot_id uuid references public.acm_report_snapshots(id),
  active boolean not null default true,
  created_by_name text,
  created_at timestamptz not null default clock_timestamp()
);
comment on table public.acm_report_schedules is 'ACM: scheduled internal reports (SLIT roles only; agencies never receive scheduled exports).';

create table if not exists public.acm_report_catalog (
  code text primary key,
  title text not null,
  audience text not null check (audience in ('internal', 'agency_financial', 'agency_all')),
  description text
);
insert into public.acm_report_catalog(code, title, audience, description) values
  ('R01', 'Master Agent Register', 'internal', 'Agencies, country, contacts, status and agreement reference (no bank details).'),
  ('R02', 'Agent Agreement Register', 'internal', 'Agreement versions, signed / effective / expiry dates, status, recovery authority.'),
  ('R03', 'Educational Consultant Register', 'agency_all', 'Consultants, agency, status, assigned applications.'),
  ('R04', 'Agency Student Register', 'agency_all', 'Students, agency, consultant, enrolment, qualification, intake (course columns only where visibility allows).'),
  ('R05', 'Student Application Status', 'agency_all', 'Application stage, submission date, stage age, service target.'),
  ('R06', 'Application Conversion', 'agency_all', 'Distinct applications, successful applications, conversion %.'),
  ('R07', 'Educational Consultant Performance', 'agency_all', 'Applications and conversion per consultant (a consultant sees only their own).'),
  ('R08', 'Commissionable Transactions', 'agency_financial', 'Eligible receipts with rate, GST and commission.'),
  ('R09', 'Non-commissionable Transactions', 'agency_financial', 'Excluded receipts with reason code.'),
  ('R10', 'Commission Available for Batching', 'internal', 'Reconciled unbatched transactions, reservations and holds.'),
  ('R11', 'Commissionable Batch Register', 'agency_financial', 'CB batches, versions, approval, locked totals, invoice and payment status.'),
  ('R12', 'Non-commissionable Batch Register', 'agency_financial', 'NCB statements and confirmation.'),
  ('R13', 'Commission Payment Register', 'agency_financial', 'Payments, references, method, evidence and reconciliation.'),
  ('R14', 'Outstanding Commission', 'agency_financial', 'Locked unpaid amounts, invoice status, due date, ageing, holds.'),
  ('R15', 'Commission Variation Register', 'agency_financial', 'Variations, original / revised amounts and status.'),
  ('R16', 'Outstanding Negative Balances', 'agency_financial', 'Recovery ledger: opening, offsets, repayments, closing.'),
  ('R17', 'Agent Invoice and RCTI Register', 'agency_financial', 'Invoices / RCTIs, amounts and validation.'),
  ('R18', 'Commission Eligibility Audit', 'internal', 'Eligibility decisions: scope, value, actor, reason, evidence.'),
  ('R19', 'Agent Commission Rate Register', 'internal', 'Rate versions, categories, scope, CEO confirmation.'),
  ('R20', 'Agent Compliance Review', 'internal', 'Reviews, findings and next review.'),
  ('R21', 'Agent Risk Register', 'internal', 'Ratings, indicators, owner and review date.'),
  ('R22', 'Agent Complaints and Investigations', 'internal', 'Restricted cases.'),
  ('R23', 'Corrective Action Register', 'internal', 'Actions linked to reviews / cases.'),
  ('R24', 'Regulatory Commission Reporting', 'internal', 'Benefits register, Standard 4 assessments and submissions.'),
  ('R25', 'Agency Communication Register', 'agency_financial', 'Commission threads by category and status.'),
  ('R26', 'Agency Payment Reconciliation', 'agency_financial', 'Payment attempts, settlement evidence and reconciliation.'),
  ('R27', 'User Access and Audit', 'internal', 'Actor, role, action, record and time.')
on conflict (code) do update set title = excluded.title, audience = excluded.audience, description = excluded.description;

/** Build a report for the caller's scope. Returns {code, title, columns, rows}. Agency users get their own agency only; a request for
 *  another agency is refused and logged (returned as an error, so the log stays). */
create or replace function public.acm_report_build(p_code text, p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sc jsonb := public.acm_scope(); cat public.acm_report_catalog; v_staff boolean; v_agency uuid; v_role text; v_prof uuid; f_from date; f_to date; cols jsonb; rows jsonb;
        v_course boolean; v_pay boolean;
begin
  if sc is null then raise exception 'Reports are for SLIT finance roles and agency users.' using errcode = '42501'; end if;
  select * into cat from public.acm_report_catalog where code = upper(p_code);
  if cat.code is null then raise exception 'Unknown report %.', p_code using errcode = '22023'; end if;
  v_staff := (sc->>'staff')::boolean; v_role := sc->>'role'; v_prof := nullif(sc->>'profileId', '')::uuid;
  if v_staff then v_agency := nullif(p_filters->>'agencyId', '')::uuid;
  else
    v_agency := (sc->>'agencyId')::uuid;
    if nullif(p_filters->>'agencyId', '') is not null and (p_filters->>'agencyId')::uuid <> v_agency then
      insert into public.acm_audit(actor_name, actor_role, action, entity, entity_id, agency_id, after, source)
      values (public.acm_actor_name(), v_role, 'access_denied', 'report', cat.code, v_agency, jsonb_build_object('requestedAgency', p_filters->>'agencyId'), 'portal');
      return jsonb_build_object('error', 'You can only report on your own agency.', 'code', cat.code);
    end if;
    if cat.audience = 'internal' or (cat.audience = 'agency_financial' and v_role not in ('agency_admin', 'agency_accountant')) then
      insert into public.acm_audit(actor_name, actor_role, action, entity, entity_id, agency_id, source) values (public.acm_actor_name(), v_role, 'access_denied', 'report', cat.code, v_agency, 'portal');
      return jsonb_build_object('error', 'This report is not available to your role.', 'code', cat.code);
    end if;
  end if;
  f_from := coalesce(nullif(p_filters->>'from', '')::date, date '2000-01-01'); f_to := coalesce(nullif(p_filters->>'to', '')::date, date '2999-12-31');
  v_course := v_staff or public.acm_toggle(v_agency, case when v_role = 'consultant' then 'consultant_course' else 'admin_course' end);
  v_pay := v_staff or public.acm_toggle(v_agency, case v_role when 'consultant' then 'consultant_payment' when 'agency_accountant' then 'accountant_payment' else 'admin_payment' end);
  case cat.code
  when 'R01' then
    cols := '["Agency", "ABN", "Country", "Email", "Phone", "Status", "Agreement", "Agreement status", "Expiry"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, g.registration_number, g.profile->>'country', g.profile->>'email', g.profile->>'phone', public.agency_effective_status(g),
      a.version, public.acm_agreement_status(a), public.acm_d(coalesce(a.extension_until, a.end_date))) order by g.name), '[]') into rows
    from public.agencies g left join public.acm_agreements a on a.id = (public.acm_current_agreement(g.id)).id
    where (v_agency is null or g.id = v_agency) and (coalesce(p_filters->>'country', '') = '' or g.profile->>'country' ilike p_filters->>'country');
  when 'R02' then
    cols := '["Agency", "Version", "Signed", "Start", "End", "Extension", "Status", "Recovery authority", "Recorded by"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, a.version, public.acm_dt(a.signed_at), public.acm_d(a.start_date), public.acm_d(a.end_date), public.acm_d(a.extension_until),
      public.acm_agreement_status(a), a.recovery_authority, a.approved_by_name) order by coalesce(a.extension_until, a.end_date) nulls last), '[]') into rows
    from public.acm_agreements a join public.agencies g on g.id = a.agency_id
    where (v_agency is null or a.agency_id = v_agency) and (nullif(p_filters->>'expiringDays', '') is null or coalesce(a.extension_until, a.end_date) <= public.course_intake_today() + (p_filters->>'expiringDays')::integer);
  when 'R03' then
    cols := '["Consultant", "Email", "Agency", "Role", "Status", "Assigned applications", "Since"]';
    select coalesce(jsonb_agg(jsonb_build_array(p.full_name, p.email, g.name, m.role, m.status, (select count(*) from public.enrollment_applications ap where ap.assigned_agent_id = p.id), public.acm_dt(m.created_at))
      order by g.name, p.full_name), '[]') into rows
    from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id join public.agencies g on g.id = m.agency_id
    where m.role in ('agent', 'agency_admin', 'agency_accountant') and (v_agency is null or m.agency_id = v_agency) and (v_role is distinct from 'consultant' or p.id = v_prof);
  when 'R04' then
    cols := '["Student", "Student no", "Agency", "Consultant", "Application", "Status", "Qualification", "Intake", "Course start", "Course end"]';
    select coalesce(jsonb_agg(jsonb_build_array(ap.student_name, s.student_number, g.name, p.full_name, ap.reference, ap.status,
      case when v_course then c.code end, case when v_course then ap.intake end, case when v_course then public.acm_d(e.course_start_date) end, case when v_course then public.acm_d(e.course_end_date) end)
      order by ap.student_name), '[]') into rows
    from public.enrollment_applications ap join public.agencies g on g.id = ap.agency_id left join public.portal_profiles p on p.id = ap.assigned_agent_id
    left join public.intake_enrolments e on e.application_id = ap.id left join public.enrollment_students s on s.id = coalesce(e.student_id, ap.student_id) left join public.cms_courses c on c.id = e.course_id
    where ap.status <> 'draft' and (v_agency is null or ap.agency_id = v_agency) and (v_role is distinct from 'consultant' or ap.assigned_agent_id = v_prof)
      and (v_role is distinct from 'agency_accountant');
  when 'R05' then
    cols := '["Application", "Student", "Consultant", "Stage", "Submitted", "Days in stage", "Service target", "Target status", "Target due"]';
    select coalesce(jsonb_agg(jsonb_build_array(ap.reference, ap.student_name, p.full_name, ap.status, public.acm_dt(ap.submitted_at), (current_date - ap.updated_at::date),
      t.milestone, t.status, public.acm_d(public.acm_sla_due(t))) order by ap.submitted_at desc), '[]') into rows
    from public.enrollment_applications ap left join public.portal_profiles p on p.id = ap.assigned_agent_id
    left join lateral (select * from public.acm_sla_timers x where x.application_id = ap.id order by x.created_at desc limit 1) t on true
    where ap.status <> 'draft' and ap.submitted_at::date between f_from and f_to and (v_agency is null or ap.agency_id = v_agency)
      and (v_role is distinct from 'consultant' or ap.assigned_agent_id = v_prof) and (v_role is distinct from 'agency_accountant');
  when 'R06', 'R07' then
    cols := case cat.code when 'R06' then '["Agency", "Applications", "Successful", "Conversion %", "Withdrawn", "Rejected"]'::jsonb else '["Consultant", "Agency", "Applications", "Successful", "Conversion %"]'::jsonb end;
    select coalesce(jsonb_agg(case cat.code when 'R06' then jsonb_build_array(q.agency, q.n, q.ok, case when q.n > 0 then round(100.0 * q.ok / q.n, 2) end, q.wd, q.rj)
      else jsonb_build_array(q.consultant, q.agency, q.n, q.ok, case when q.n > 0 then round(100.0 * q.ok / q.n, 2) end) end order by q.agency, q.consultant), '[]') into rows
    from (select g.name agency, case when cat.code = 'R07' then p.full_name end consultant, count(distinct ap.id) n,
            count(distinct ap.id) filter (where ap.status in ('offer_accepted', 'coe_issued', 'enrolled', 'active', 'completed', 'awaiting_induction')) ok,
            count(distinct ap.id) filter (where ap.status = 'withdrawn') wd, count(distinct ap.id) filter (where ap.status = 'rejected') rj
          from public.enrollment_applications ap join public.agencies g on g.id = ap.agency_id left join public.portal_profiles p on p.id = ap.assigned_agent_id
          where ap.status <> 'draft' and ap.submitted_at::date between f_from and f_to and (v_agency is null or ap.agency_id = v_agency)
            and (v_role is distinct from 'consultant' or ap.assigned_agent_id = v_prof) and (v_role is distinct from 'agency_accountant')
          group by 1, 2) q;
  when 'R08', 'R09', 'R10' then
    cols := '["Transaction", "Agency", "Student", "Student no", "Course", "Invoice", "Instalment", "Fee category", "Received (gross)", "Reconciled", "Eligibility", "Reason", "Hold", "Rate %", "Commission ex GST", "GST", "Total", "Status", "Batch"]';
    select coalesce(jsonb_agg(jsonb_build_array(t.code, g.name, s.full_name, s.student_number, c.code, v.invoice_number, i.seq, t.component, case when v_pay or (v_role in ('agency_admin', 'agency_accountant')) then t.gross_basis end,
      public.acm_dt(t.reconciled_at), t.eligibility_status, t.reason_code, t.hold_reason, t.rate, t.commission_ex_gst, t.gst, t.total, t.processing_status,
      (select b.display_name from public.acm_reservations r join public.acm_batches b on b.id = r.batch_id where r.transaction_id = t.id
        union all select b.display_name from public.acm_final_links fl join public.acm_batches b on b.id = fl.batch_id where fl.transaction_id = t.id limit 1)) order by t.reconciled_at), '[]') into rows
    from public.acm_transactions t join public.agencies g on g.id = t.agency_id left join public.enrollment_students s on s.id = t.student_id left join public.cms_courses c on c.id = t.course_id
    left join public.student_invoices v on v.id = t.invoice_id left join public.payment_plan_instalments i on i.id = t.instalment_id
    where (v_agency is null or t.agency_id = v_agency) and (t.reconciled_at at time zone 'Australia/Melbourne')::date between f_from and f_to
      and case cat.code when 'R08' then t.eligibility_status = 'eligible' when 'R09' then t.eligibility_status = 'ineligible' else t.processing_status in ('unbatched', 'reserved') end
      and (v_staff or cat.code <> 'R10');
  when 'R11', 'R12' then
    cols := '["Batch", "Agency", "Period", "Status", "Version", "Approved by", "Locked", "Lines", "Gross received", "Net", "GST", "Payable", "Invoice", "Payment", "Due"]';
    select coalesce(jsonb_agg(jsonb_build_array(b.display_name, g.name, public.acm_d(b.period_start) || ' - ' || public.acm_d(b.period_end), b.status, b.current_revision_no,
      b.locked_by_name, public.acm_dt(b.locked_at), rv.line_count, rv.gross_received, rv.net_total, rv.gst_total, rv.payable_total,
      (select i.supplier_number || ' (' || i.validation_status || ')' from public.acm_invoices i where i.batch_id = b.id order by i.uploaded_at desc limit 1), b.payment_status, public.acm_d(b.due_date))
      order by b.period_end desc, b.display_name), '[]') into rows
    from public.acm_batches b join public.agencies g on g.id = b.agency_id left join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
    where b.type = case cat.code when 'R11' then 'CB' else 'NCB' end and (v_agency is null or b.agency_id = v_agency) and b.period_end between f_from and f_to and (v_staff or b.status <> 'draft');
  when 'R13', 'R26' then
    cols := '["Batch", "Agency", "Invoice", "Amount", "Method", "Initiated", "Paid on", "Bank reference", "Status", "Evidence", "Settled", "Settlement reference", "Verified by"]';
    select coalesce(jsonb_agg(jsonb_build_array(b.display_name, g.name, i.supplier_number, a.amount, a.method, public.acm_dt(a.initiated_at), public.acm_d(a.paid_on), a.bank_reference, a.status,
      (select string_agg(e.evidence_type, ', ' order by e.uploaded_at) from public.acm_payment_evidence e where e.attempt_id = a.id), public.acm_d(r.settled_on), r.settlement_reference, r.verified_by_name)
      order by a.initiated_at desc), '[]') into rows
    from public.acm_payment_attempts a join public.acm_batches b on b.id = a.batch_id join public.agencies g on g.id = b.agency_id join public.acm_invoices i on i.id = a.invoice_id
    left join public.acm_payment_reconciliations r on r.attempt_id = a.id
    where (v_agency is null or b.agency_id = v_agency) and (a.initiated_at at time zone 'Australia/Melbourne')::date between f_from and f_to;
  when 'R14' then
    cols := '["Batch", "Agency", "Payable", "Invoice status", "Payment status", "Due", "Days overdue", "Hold"]';
    select coalesce(jsonb_agg(jsonb_build_array(b.display_name, g.name, rv.payable_total, (select i.validation_status from public.acm_invoices i where i.batch_id = b.id order by i.uploaded_at desc limit 1),
      b.payment_status, public.acm_d(b.due_date), greatest(public.course_intake_today() - b.due_date, 0),
      (select string_agg(h.reason, '; ') from public.acm_holds h where h.batch_id = b.id and h.released_at is null)) order by b.due_date nulls last), '[]') into rows
    from public.acm_batches b join public.agencies g on g.id = b.agency_id join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
    where b.type = 'CB' and b.status = 'locked' and b.payment_status not in ('closed', 'reconciled') and rv.payable_total > 0 and (v_agency is null or b.agency_id = v_agency);
  when 'R15' then
    cols := '["Variation", "Agency", "Original batch", "Type", "Clawback", "Reason", "Original net", "Revised net", "Change net", "Change GST", "Change total", "Status", "Applied in"]';
    select coalesce(jsonb_agg(jsonb_build_array(v.code, g.name, ob.display_name, v.type, v.is_clawback, v.reason, v.original_net, v.revised_net, v.delta_net, v.delta_gst, v.delta_total, v.status,
      (select display_name from public.acm_batches where id = v.applied_batch_id)) order by v.created_at), '[]') into rows
    from public.acm_variations v join public.agencies g on g.id = v.agency_id join public.acm_batches ob on ob.id = v.original_batch_id
    where (v_agency is null or v.agency_id = v_agency) and (v_staff or v.status not in ('proposed', 'internal_review', 'returned', 'rejected', 'cancelled'));
  when 'R16' then
    cols := '["Agency", "Variation", "Status", "Method", "Basis", "Opening", "Offsets", "Direct repayments", "Closing"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, v.code, l.status, l.recovery_method, l.clawback_basis, l.original_total,
      coalesce((select sum(a.amount_total) from public.acm_recovery_allocations a where a.ledger_id = l.id and a.status = 'posted' and a.target_batch_id is not null), 0),
      coalesce((select sum(a.amount_total) from public.acm_recovery_allocations a where a.ledger_id = l.id and a.status = 'posted' and a.repayment_id is not null), 0),
      public.acm_ledger_outstanding(l.id)) order by l.created_at), '[]') into rows
    from public.acm_recovery_ledgers l join public.agencies g on g.id = l.agency_id join public.acm_variations v on v.id = l.variation_id
    where (v_agency is null or l.agency_id = v_agency);
  when 'R17' then
    cols := '["Invoice", "Kind", "Agency", "Batch", "Issued", "ABN", "Net", "GST", "Total", "Validation", "Errors", "Uploaded by", "Verified by"]';
    select coalesce(jsonb_agg(jsonb_build_array(i.supplier_number, i.method, g.name, b.display_name, public.acm_d(i.issue_date), i.abn, i.ex_gst, i.gst, i.total, i.validation_status,
      (select string_agg(e->>'error', '; ') from jsonb_array_elements(i.errors) e), i.uploaded_by_name, i.verified_by_name) order by i.uploaded_at desc), '[]') into rows
    from public.acm_invoices i join public.agencies g on g.id = i.agency_id join public.acm_batches b on b.id = i.batch_id
    where (v_agency is null or i.agency_id = v_agency) and i.issue_date between f_from and f_to;
  when 'R18' then
    cols := '["Set", "Scope", "Qualification", "Enrolment", "Instalment", "Commission", "Reason code", "Reason", "Evidence", "By", "Role", "Effective"]';
    select coalesce(jsonb_agg(jsonb_build_array(public.acm_dt(e.set_at), e.scope, e.course_id, e.enrolment_id, e.instalment_id, case when e.enabled then 'ON' else 'OFF' end, e.reason_code, e.reason, e.evidence,
      e.set_by_name, e.set_role, public.acm_d(e.effective_from)) order by e.set_at desc), '[]') into rows from public.acm_eligibility e where (e.set_at at time zone 'Australia/Melbourne')::date between f_from and f_to;
  when 'R19' then
    cols := '["Agency", "Version", "Effective", "Scope", "Status", "Tuition %", "Enrolment %", "Material %", "Source", "Reason", "Confirmed by", "Confirmed"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, r.version, public.acm_d(r.effective_from), r.scope, r.status,
      (select case when c.enabled then c.percent end from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'tuition'),
      (select case when c.enabled then c.percent end from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'enrolment'),
      (select case when c.enabled then c.percent end from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'material'),
      r.source, r.reason, r.confirmed_by_name, public.acm_dt(r.confirmed_at)) order by g.name, r.version), '[]') into rows
    from public.acm_rate_versions r join public.agencies g on g.id = r.agency_id where (v_agency is null or r.agency_id = v_agency);
  when 'R20', 'R22', 'R23' then
    cols := '["Agency", "Kind", "Title", "Owner", "Due", "Occurred", "Status", "Outcome", "Linked", "Recorded by", "Closed by"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, e.kind, e.title, e.owner_name, public.acm_d(e.due_on), public.acm_d(e.occurred_on),
      case when e.status = 'open' and e.due_on < public.course_intake_today() then 'overdue' else e.status end, e.outcome,
      (select x.title from public.acm_compliance_events x where x.id = e.linked_event_id), e.created_by_name, e.closed_by_name) order by e.due_on nulls last), '[]') into rows
    from public.acm_compliance_events e join public.agencies g on g.id = e.agency_id
    where (v_agency is null or e.agency_id = v_agency)
      and case cat.code when 'R20' then e.kind in ('review', 'audit', 'training', 'declaration') when 'R22' then e.kind in ('complaint', 'incident', 'misconduct') else e.kind = 'corrective_action' end
      and (coalesce((p_filters->>'overdue')::boolean, false) = false or (e.status = 'open' and e.due_on < public.course_intake_today()));
  when 'R21' then
    cols := '["Agency", "Rating", "Rationale", "Indicators", "Decided by", "Role", "Decided", "Next review"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, r.rating, r.rationale, r.indicators, r.decided_by_name, r.decided_role, public.acm_dt(r.decided_at), public.acm_d(r.next_review_on)) order by g.name), '[]') into rows
    from (select distinct on (agency_id) * from public.acm_risk_ratings order by agency_id, decided_at desc) r join public.agencies g on g.id = r.agency_id where (v_agency is null or r.agency_id = v_agency);
  when 'R24' then
    cols := '["Kind", "Period", "Agency", "Status", "Rows", "Snapshot SHA-256", "Submitted", "Reference", "Recorded by"]';
    select coalesce(jsonb_agg(jsonb_build_array(s.kind, public.acm_d(s.period_start) || ' - ' || public.acm_d(s.period_end), g.name, s.status, jsonb_array_length(coalesce(s.snapshot->'rows', '[]')),
      s.snapshot_sha, public.acm_d(s.submitted_on), s.reference, s.created_by_name) order by s.created_at desc), '[]') into rows
    from public.acm_regulatory_submissions s left join public.agencies g on g.id = s.agency_id where (v_agency is null or s.agency_id = v_agency);
  when 'R25' then
    cols := '["Thread", "Agency", "Topic", "Subject", "Batch", "Opened by", "Opened", "Last message", "Status"]';
    select coalesce(jsonb_agg(jsonb_build_array(t.ref, g.name, t.topic, t.subject, b.display_name, t.requester_name, public.acm_dt(t.created_at), public.acm_dt(t.last_message_at), t.status)
      order by t.last_message_at desc), '[]') into rows
    from public.support_tickets t join public.agencies g on g.id = t.agency_id left join public.acm_batches b on b.id = t.acm_batch_id
    where t.category = 'commissions' and (v_agency is null or t.agency_id = v_agency);
  when 'R27' then
    cols := '["When", "Actor", "Role", "Action", "Record", "Record id", "Agency", "Reason", "Source"]';
    select coalesce(jsonb_agg(jsonb_build_array(public.acm_dt(a.at), a.actor_name, a.actor_role, a.action, a.entity, a.entity_id, g.name, a.reason, a.source) order by a.at desc), '[]') into rows
    from (select * from public.acm_audit x where (v_agency is null or x.agency_id = v_agency) and (x.at at time zone 'Australia/Melbourne')::date between f_from and f_to
            and (coalesce(p_filters->>'action', '') = '' or x.action = p_filters->>'action') order by x.at desc limit 5000) a left join public.agencies g on g.id = a.agency_id;
  end case;
  return jsonb_build_object('code', cat.code, 'title', cat.title, 'columns', cols, 'rows', coalesce(rows, '[]'::jsonb));
end $$;

/** Build and lock a snapshot; every export of it (PDF / XLSX / CSV) shows the same rows and the same SHA-256. */
create or replace function public.acm_report_snapshot(p_code text, p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; s public.acm_report_snapshots;
begin
  r := public.acm_report_build(p_code, coalesce(p_filters, '{}'::jsonb));
  if r ? 'error' then return r; end if;
  insert into public.acm_report_snapshots(code, filters, scope, title, columns, rows, row_count, sha256, created_by_name)
  values (r->>'code', coalesce(p_filters, '{}'::jsonb), public.acm_scope(), r->>'title', r->'columns', r->'rows', jsonb_array_length(r->'rows'),
          encode(extensions.digest((r->'columns')::text || (r->'rows')::text, 'sha256'), 'hex'), public.acm_actor_name()) returning * into s;
  perform public.acm_log('report_snapshot', 'acm_report', s.id::text, nullif(public.acm_scope()->>'agencyId', '')::uuid, null, jsonb_build_object('code', s.code, 'rows', s.row_count, 'sha256', s.sha256), null);
  return jsonb_build_object('id', s.id, 'code', s.code, 'title', s.title, 'columns', s.columns, 'rows', s.rows, 'rowCount', s.row_count, 'sha256', s.sha256, 'createdAt', s.created_at, 'filters', s.filters);
end $$;

create or replace function public.acm_report_snapshot_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.acm_report_snapshots;
begin
  select * into s from public.acm_report_snapshots where id = p_id;
  if s.id is null or not (public.acm_is_staff() or s.created_by = auth.uid()) then raise exception 'Snapshot not found.' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', s.id, 'code', s.code, 'title', s.title, 'columns', s.columns, 'rows', s.rows, 'rowCount', s.row_count, 'sha256', s.sha256, 'createdAt', s.created_at, 'filters', s.filters);
end $$;

create or replace function public.acm_report_catalog_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sc jsonb := public.acm_scope();
begin
  if sc is null then raise exception 'Reports are for SLIT finance roles and agency users.' using errcode = '42501'; end if;
  return jsonb_build_object('reports', coalesce((select jsonb_agg(to_jsonb(c) order by c.code) from public.acm_report_catalog c
      where (sc->>'staff')::boolean or c.audience = 'agency_all' or (c.audience = 'agency_financial' and sc->>'role' in ('agency_admin', 'agency_accountant'))), '[]'),
    'templates', coalesce((select jsonb_agg(to_jsonb(t) order by t.name) from public.acm_report_templates t where t.archived_at is null
      and (t.owner = auth.uid() or (t.shared and ((sc->>'staff')::boolean and t.agency_id is null or t.agency_id = nullif(sc->>'agencyId', '')::uuid)))), '[]'),
    'schedules', case when (sc->>'staff')::boolean then coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object('template', (select name from public.acm_report_templates where id = s.template_id)))
      from public.acm_report_schedules s), '[]') else '[]'::jsonb end);
end $$;

create or replace function public.acm_report_template_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sc jsonb := public.acm_scope(); t public.acm_report_templates;
begin
  if sc is null then raise exception 'Reports are for SLIT finance roles and agency users.' using errcode = '42501'; end if;
  if not exists (select 1 from public.acm_report_catalog where code = upper(p_data->>'code')) then raise exception 'Unknown report.' using errcode = '22023'; end if;
  if nullif(p_data->>'archiveId', '') is not null then
    update public.acm_report_templates set archived_at = clock_timestamp() where id = (p_data->>'archiveId')::uuid and owner = auth.uid() returning * into t;
    return to_jsonb(t);
  end if;
  insert into public.acm_report_templates(name, code, filters, columns, owner_name, shared, agency_id)
  values (btrim(p_data->>'name'), upper(p_data->>'code'), coalesce(p_data->'filters', '{}') - 'agencyId' || case when (sc->>'staff')::boolean then coalesce(p_data->'filters', '{}') else '{}' end,
          p_data->'columns', public.acm_actor_name(), coalesce((p_data->>'shared')::boolean, false), nullif(sc->>'agencyId', '')::uuid) returning * into t;
  return to_jsonb(t);
end $$;

create or replace function public.acm_report_schedule_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.acm_report_schedules;
begin
  perform public.acm_require(array['accountant', 'rto_manager', 'ceo', 'admin'], 'schedule reports');
  if nullif(p_data->>'id', '') is not null then
    update public.acm_report_schedules set active = coalesce((p_data->>'active')::boolean, active) where id = (p_data->>'id')::uuid returning * into s;
    return to_jsonb(s);
  end if;
  if exists (select 1 from public.acm_report_templates t where t.id = (p_data->>'templateId')::uuid and t.agency_id is not null) then
    raise exception 'Only internal (SLIT) templates can be scheduled.' using errcode = '42501';
  end if;
  insert into public.acm_report_schedules(template_id, frequency, recipient_role, next_run_on, created_by_name)
  values ((p_data->>'templateId')::uuid, p_data->>'frequency', p_data->>'recipientRole', coalesce(nullif(p_data->>'firstRun', '')::date, public.course_intake_today() + 1), public.acm_actor_name()) returning * into s;
  return to_jsonb(s);
end $$;

/** Daily: due scheduled reports become locked snapshots, and the recipient role is told where to open them (internal only). */
create or replace function public.acm_reports_run_scheduled() returns integer
language plpgsql security definer set search_path = public as $$
declare s record; snap jsonb; n integer := 0;
begin
  for s in select x.*, t.code, t.filters, t.name from public.acm_report_schedules x join public.acm_report_templates t on t.id = x.template_id
           where x.active and t.archived_at is null and t.agency_id is null and x.next_run_on <= public.course_intake_today() loop
    -- the daily job runs without a user: build as the system with staff scope
    perform set_config('skyline.acm_system_report', 'on', true);
    snap := public.acm_report_snapshot(s.code, s.filters);
    perform set_config('skyline.acm_system_report', '', true);
    update public.acm_report_schedules set last_run_at = clock_timestamp(), last_snapshot_id = nullif(snap->>'id', '')::uuid,
      next_run_on = case s.frequency when 'daily' then public.course_intake_today() + 1 when 'weekly' then public.course_intake_today() + 7 else (public.course_intake_today() + interval '1 month')::date end
    where id = s.id;
    perform public.acm_notify('acm_report_ready', null, s.recipient_role, 'acm_report', coalesce(snap->>'id', s.id::text), 'Scheduled report ready: ' || s.name,
      format('%s (%s rows) is ready to open and export.', s.name, coalesce(snap->>'rowCount', '0')), 'acm_report:' || s.id || ':' || public.course_intake_today(),
      '/admin/finance/commissions?view=reports&snapshot=' || coalesce(snap->>'id', ''));
    n := n + 1;
  end loop;
  return n;
end $$;

-- scheduled runs have no signed-in user: treat them as staff scope (never an agency)
create or replace function public.acm_scope() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_agency uuid;
begin
  if public.acm_is_staff() or (auth.uid() is null and current_setting('skyline.acm_system_report', true) = 'on') then
    return jsonb_build_object('staff', true, 'roles', to_jsonb(public.acm_staff_roles()));
  end if;
  v_agency := public.acm_my_agency();
  if v_agency is null then return null; end if;
  return jsonb_build_object('staff', false, 'agencyId', v_agency, 'role', public.acm_agency_role(v_agency), 'profileId', public.acm_my_profile());
end $$;

-- ================================================================================================================================ 5. dashboards
create or replace function public.acm_dashboard(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sc jsonb := public.acm_scope(); v_agency uuid; v_role text; v_prof uuid; today date := public.course_intake_today();
begin
  if sc is null then raise exception 'Dashboards are for SLIT finance roles and agency users.' using errcode = '42501'; end if;
  v_agency := nullif(sc->>'agencyId', '')::uuid; v_role := sc->>'role'; v_prof := nullif(sc->>'profileId', '')::uuid;
  if (sc->>'staff')::boolean and p_code in ('DASH-04', 'DASH-05') then raise exception 'Agency dashboards are shown in the agency portal.' using errcode = '22023'; end if;
  if not (sc->>'staff')::boolean and p_code not in ('DASH-04', 'DASH-05') then raise exception 'Not available to agency users.' using errcode = '42501'; end if;
  case p_code
  when 'DASH-01' then return jsonb_build_object('code', p_code,
    'agenciesActive', (select count(*) from public.agencies g where public.agency_effective_status(g) = 'Active' and not coalesce(g.is_direct, false)),
    'agreementsExpiring', (select count(*) from public.acm_agreements a where a.base_status = 'active' and public.acm_agreement_status(a) in ('expiring', 'renewal')),
    'agreementsExpired', (select count(distinct a.agency_id) from public.acm_agreements a where public.acm_agreement_status(a) = 'expired'),
    'applications12m', (select count(*) from public.enrollment_applications a where a.submitted_at > now() - interval '12 months' and a.agency_id is not null),
    'conversion12m', (select case when count(*) > 0 then round(100.0 * count(*) filter (where a.status in ('offer_accepted', 'coe_issued', 'enrolled', 'active', 'completed', 'awaiting_induction')) / count(*), 2) end
                      from public.enrollment_applications a where a.submitted_at > now() - interval '12 months'),
    'reviewsOverdue', (select count(*) from public.acm_compliance_events e where e.status = 'open' and e.due_on < today),
    'highRisk', (select count(*) from (select distinct on (agency_id) rating from public.acm_risk_ratings order by agency_id, decided_at desc) r where r.rating in ('high', 'critical')),
    'outstanding', (select coalesce(sum(rv.payable_total), 0) from public.acm_batches b join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
                    where b.type = 'CB' and b.status = 'locked' and b.payment_status not in ('closed', 'reconciled')),
    'regulatoryHolds', (select count(*) from public.acm_regulatory_assessments x where x.basis = 'engine' and x.superseded_at is null and x.outcome = 'hold'),
    'pendingReassignments', (select count(*) from public.acm_reassignments r where r.status = 'pending'));
  when 'DASH-02' then return jsonb_build_object('code', p_code,
    'unbatchedCb', (select coalesce(sum(total), 0) from public.acm_transactions where processing_status = 'unbatched' and eligibility_status = 'eligible'),
    'unbatchedNcbCount', (select count(*) from public.acm_transactions where processing_status = 'unbatched' and eligibility_status = 'ineligible'),
    'held', (select count(*) from public.acm_transactions where processing_status in ('unbatched', 'reserved') and eligibility_status = 'held'),
    'drafts', (select count(*) from public.acm_batches where status = 'draft'), 'stale', (select count(*) from public.acm_batches where status = 'draft' and stale),
    'awaitingApproval', (select count(*) from public.acm_batches where status = 'submitted'), 'disputed', (select count(*) from public.acm_batches where status = 'disputed'),
    'invoiceMismatches', (select count(*) from public.acm_batches where payment_status = 'invoice_mismatch'),
    'readyToPay', (select coalesce(sum(rv.payable_total), 0) from public.acm_batches b join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no where b.payment_status = 'ready'),
    'overdue', (select count(*) from public.acm_batches where due_date < today and payment_status in ('invoice_received', 'ready', 'initiated')),
    'paidThisMonth', (select coalesce(sum(a.amount), 0) from public.acm_payment_attempts a where a.status in ('paid', 'reconciled') and a.paid_on >= date_trunc('month', today)::date),
    'variationsPending', (select count(*) from public.acm_variations where status in ('proposed', 'internal_review', 'submitted')),
    'negativeBalances', (select coalesce(sum(public.acm_ledger_outstanding(id)), 0) from public.acm_recovery_ledgers where status <> 'closed'),
    'holds', (select count(*) from public.acm_holds where released_at is null),
    'bankChanges', (select count(*) from public.acm_bank_accounts where status = 'pending'));
  when 'DASH-03' then return jsonb_build_object('code', p_code,
    'stages', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.enrollment_applications where status <> 'draft' and agency_id is not null group by 1) q),
    'slaRunning', (select count(*) from public.acm_sla_timers where status = 'running'), 'slaBreached', (select count(*) from public.acm_sla_timers t where t.status = 'breached' or (t.status = 'running' and public.acm_sla_due(t) < today)),
    'agreementsExpiring', (select count(*) from public.acm_agreements a where a.base_status = 'active' and public.acm_agreement_status(a) in ('expiring', 'renewal')),
    'pendingReassignments', (select count(*) from public.acm_reassignments where status = 'pending' and kind = 'within_agency'),
    'openThreads', (select count(*) from public.support_tickets where category = 'commissions' and status in ('open', 'in_progress', 'waiting')));
  when 'DASH-04', 'DASH-05' then
    if v_role in ('agency_admin', 'agency_accountant') then return jsonb_build_object('code', p_code, 'role', v_role,
      'awaitingApproval', (select count(*) from public.acm_batches where agency_id = v_agency and status = 'submitted'),
      'payable', (select coalesce(sum(rv.payable_total), 0) from public.acm_batches b join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
                  where b.agency_id = v_agency and b.type = 'CB' and b.status = 'locked' and b.payment_status not in ('closed', 'reconciled')),
      'paid', (select coalesce(sum(a.amount), 0) from public.acm_payment_attempts a join public.acm_batches b on b.id = a.batch_id where b.agency_id = v_agency and a.status in ('paid', 'reconciled')),
      'invoicesNeeded', (select count(*) from public.acm_batches where agency_id = v_agency and payment_status in ('awaiting_invoice', 'invoice_mismatch')),
      'variations', (select count(*) from public.acm_variations where agency_id = v_agency and status = 'submitted'),
      'negativeBalance', (select coalesce(sum(public.acm_ledger_outstanding(id)), 0) from public.acm_recovery_ledgers where agency_id = v_agency and status <> 'closed'),
      'applications', case when v_role = 'agency_admin' then (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.enrollment_applications where agency_id = v_agency and status <> 'draft' group by 1) q) end,
      'agreement', (select public.acm_agreement_status(a) from public.acm_agreements a where a.id = (public.acm_current_agreement(v_agency)).id));
    end if;
    return jsonb_build_object('code', p_code, 'role', v_role,
      'applications', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.enrollment_applications where agency_id = v_agency and assigned_agent_id = v_prof and status <> 'draft' group by 1) q),
      'delayed', (select count(*) from public.acm_sla_timers t join public.enrollment_applications a on a.id = t.application_id where a.assigned_agent_id = v_prof and t.status in ('running', 'paused') and public.acm_sla_due(t) < today),
      'agreement', (select public.acm_agreement_status(a) from public.acm_agreements a where a.id = (public.acm_current_agreement(v_agency)).id));
  else raise exception 'Unknown dashboard %.', p_code using errcode = '22023';
  end case;
end $$;

-- ================================================================================================================================ 6. Accountant daily report
create or replace function public.acm_daily_sheets(p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_array(
    jsonb_build_object('name', 'ACM Commission transactions', 'columns', jsonb_build_array('Transaction', 'Agency', 'Student', 'Course', 'Fee', 'Gross', 'Eligibility', 'Reason / hold', 'Rate %', 'Ex GST', 'GST', 'Total', 'Status'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(t.code, g.name, s.full_name, c.code, t.component, t.gross_basis, t.eligibility_status, coalesce(t.reason_code, t.hold_reason), t.rate,
          t.commission_ex_gst, t.gst, t.total, t.processing_status) order by t.created_at)
        from public.acm_transactions t join public.agencies g on g.id = t.agency_id left join public.enrollment_students s on s.id = t.student_id left join public.cms_courses c on c.id = t.course_id
        where (t.created_at at time zone 'Australia/Melbourne')::date = p_day or (t.updated_at at time zone 'Australia/Melbourne')::date = p_day), '[]'::jsonb)),
    jsonb_build_object('name', 'ACM Batches', 'columns', jsonb_build_array('Batch', 'Agency', 'Type', 'Status', 'Version', 'Payable', 'Payment', 'Due', 'Hold'),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(b.display_name, g.name, b.type, b.status, b.current_revision_no, rv.payable_total, b.payment_status, public.acm_d(b.due_date),
          public.acm_batch_on_hold(b.id)) order by b.updated_at)
        from public.acm_batches b join public.agencies g on g.id = b.agency_id left join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
        where b.status not in ('cancelled') and ((b.updated_at at time zone 'Australia/Melbourne')::date = p_day or b.payment_status in ('awaiting_invoice', 'invoice_received', 'invoice_mismatch', 'ready', 'initiated'))), '[]'::jsonb)),
    jsonb_build_object('name', 'ACM Payments and recovery', 'columns', jsonb_build_array('Kind', 'Agency', 'Reference', 'Amount', 'Status', 'Date'),
      'rows', coalesce((select jsonb_agg(x order by x->>5) from (
          select jsonb_build_array('Commission payment', g.name, a.bank_reference, a.amount, a.status, public.acm_d(coalesce(a.paid_on, a.initiated_at::date))) x
          from public.acm_payment_attempts a join public.acm_batches b on b.id = a.batch_id join public.agencies g on g.id = b.agency_id where (a.updated_at at time zone 'Australia/Melbourne')::date = p_day
          union all select jsonb_build_array('Agency repayment', g.name, r.bank_reference, r.amount, r.status, public.acm_d(r.received_on))
          from public.acm_direct_repayments r join public.agencies g on g.id = r.agency_id where (r.recorded_at at time zone 'Australia/Melbourne')::date = p_day
          union all select jsonb_build_array('Variation ' || v.code, g.name, v.type, v.delta_total, v.status, public.acm_d(v.created_at::date))
          from public.acm_variations v join public.agencies g on g.id = v.agency_id where (v.created_at at time zone 'Australia/Melbourne')::date = p_day) q), '[]'::jsonb)));
$$;

select pg_temp.acm_patch('public.finance_daily_report(date, text)'::regprocedure,
  E'  return jsonb_build_object(''day'', p_day, ''kind'', ''accountant'',',
  E'  v_sheets := v_sheets || public.acm_daily_sheets(p_day);\n  return jsonb_build_object(''day'', p_day, ''kind'', ''accountant'',');

-- ================================================================================================================================ 7. security
do $sec$ declare t text; begin
  foreach t in array array['acm_report_snapshots', 'acm_report_templates', 'acm_report_schedules', 'acm_report_catalog'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    begin perform public.admin_view_attach(('public.' || t)::regclass); exception when others then null; end;
  end loop;
end $sec$;

do $rev$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in
    ('acm_scope', 'acm_money', 'acm_d', 'acm_dt', 'acm_admin_agencies', 'acm_admin_agency', 'acm_batch_row', 'acm_batch_detail', 'acm_batches_list', 'acm_transactions_list', 'acm_admin_queues',
     'acm_eligibility_list', 'acm_enrolment_commission', 'acm_portal_home', 'acm_report_build', 'acm_report_snapshot', 'acm_report_snapshot_get', 'acm_report_catalog_list', 'acm_report_template_save',
     'acm_report_schedule_save', 'acm_reports_run_scheduled', 'acm_dashboard', 'acm_daily_sheets', 'acm_admin_registers', 'acm_portal_templates') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $rev$;
grant execute on function public.acm_admin_agencies(), public.acm_admin_agency(uuid), public.acm_batch_detail(uuid), public.acm_batches_list(jsonb), public.acm_transactions_list(jsonb),
  public.acm_admin_queues(), public.acm_eligibility_list(), public.acm_enrolment_commission(uuid), public.acm_portal_home(), public.acm_report_build(text, jsonb), public.acm_report_snapshot(text, jsonb),
  public.acm_report_snapshot_get(uuid), public.acm_report_catalog_list(), public.acm_report_template_save(jsonb), public.acm_report_schedule_save(jsonb), public.acm_dashboard(text),
  public.acm_admin_registers(), public.acm_portal_templates()
  to authenticated;

commit;
