-- COMMISSION-RUNS (owner 2026-12-18, "Commissions: make it simple"):
--  1. Stripe receipts never wait for the Accountant: they are matched by their Stripe payout (acm_payment_auto_reconcile, fed by the
--     payments settlement sync) and are listed as "Waiting for Stripe payout" until then; the manual reconcile list has manual methods only
--     (bank transfer, cash, cheque, other). Stripe payout events (integrations-webhook -> payments payout_apply): payout.paid lists that payout's balance
--     transactions and matches their payments with the payout date; payout.failed undoes the match (held commission). A receipt outside its agency's commission scope (no fee component in a category the agency's
--     confirmed rate earns on, e.g. materials for a tuition-only agency; direct students) is not listed on Commissions at all and never
--     goes into a non-commission statement (reason NC05).
--  2. Commission batches are shown as payment runs: a run has a period start and end (start = the day after the agency's last run; no
--     overlap; end not after today, Melbourne). "Create runs for all agencies that are due" makes each due agency's runs from its frequency.
--  3. When the agency approves a run (it locks), the agency's administrator and accountant are sent its statement by email (acm_outbox,
--     event acm_statement); the run shows when it was sent.
-- rules-register: COMMISSION-RUNS
-- rule-policy: client-decision commission-runs 2026-12-18 owner (COMMISSION-RUNS): run periods, due runs, statement on approval, Stripe and scope lists.

/** The agency a payment's commission belongs to (the attribution at the receipt, else the application's agency); null when none. */
create or replace function public.acm_payment_agency(p_payment uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x.agency_id from public.acm_attributions x where x.application_id = e.application_id and x.assigned_at <= coalesce(p.paid_at, now()) order by x.assigned_at desc limit 1),
    (select x.agency_id from public.acm_attributions x where x.application_id = e.application_id order by x.assigned_at limit 1),
    (select a.agency_id from public.enrollment_applications a where a.id = e.application_id))
  from public.payments p join public.payment_allocations al on al.payment_id = p.id and al.amount_cents > 0
  join public.student_invoices v on v.id = al.invoice_id join public.intake_enrolments e on e.id = v.intake_enrolment_id
  where p.id = p_payment and e.application_id is not null
  limit 1;
$$;

/** True when a payment can earn its agency commission: an agency (not direct) and at least one fee component (enrolment, material,
 *  tuition) in a category the agency's confirmed rate earns on. An agency without a confirmed rate yet counts as in scope (not known). */
create or replace function public.acm_payment_in_scope(p_payment uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_agency uuid := public.acm_payment_agency(p_payment); v_comps text[];
begin
  if v_agency is null or exists (select 1 from public.agencies g where g.id = v_agency and coalesce(g.is_direct, false)) then return false; end if;
  if not exists (select 1 from public.acm_rate_versions r where r.agency_id = v_agency and r.status = 'confirmed') then return true; end if;
  select array_agg(distinct c->>'component') into v_comps
  from public.payment_allocations x cross join lateral jsonb_array_elements(public.acm_allocation_components(x.id)) c
  where x.payment_id = p_payment and x.amount_cents > 0;
  if v_comps is null then return false; end if;
  return exists (select 1 from public.acm_rate_versions r join public.acm_rate_categories k on k.rate_version_id = r.id
                 where r.agency_id = v_agency and r.status = 'confirmed' and k.enabled and k.category = any(v_comps));
end $$;

/** Staff registers; reconcile = manual receipts in commission scope waiting for the Accountant, stripeWaiting = Stripe receipts in scope waiting for their payout. */
CREATE OR REPLACE FUNCTION public.acm_admin_registers()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'reconcile', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'amount', round(coalesce(p.amount_paid_cents, p.amount_cents) / 100.0, 2), 'status', p.status, 'paidAt', p.paid_at,
                    'source', p.source, 'method', p.method, 'reference', coalesce(p.external_reference, p.receipt_number, p.stripe_payment_intent_id), 'description', p.description,
                    'student', (select s.full_name from public.enrollment_students s where s.id = p.student_id), 'studentId', p.student_id,
                    'agency', (select g.name from public.enrollment_applications a join public.agencies g on g.id = a.agency_id
                               join public.intake_enrolments e on e.application_id = a.id where e.id = p.intake_enrolment_id limit 1)) order by p.paid_at)
                  from (select * from public.payments p where p.status in ('paid', 'refunded') and p.reconciled_at is null and coalesce(p.source, '') <> 'stripe'
                          and exists (select 1 from public.payment_allocations x where x.payment_id = p.id and x.amount_cents > 0) and public.acm_payment_in_scope(p.id) order by p.paid_at limit 300) p), '[]'),
    'stripeWaiting', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'amount', round(coalesce(p.amount_paid_cents, p.amount_cents) / 100.0, 2), 'status', p.status, 'paidAt', p.paid_at,
                    'source', p.source, 'method', p.method, 'reference', coalesce(p.external_reference, p.receipt_number, p.stripe_payment_intent_id), 'description', p.description, 'feeKnown', p.stripe_balance_txn_id is not null,
                    'student', (select s.full_name from public.enrollment_students s where s.id = p.student_id), 'studentId', p.student_id,
                    'agency', (select g.name from public.enrollment_applications a join public.agencies g on g.id = a.agency_id
                               join public.intake_enrolments e on e.application_id = a.id where e.id = p.intake_enrolment_id limit 1)) order by p.paid_at)
                  from (select * from public.payments p where p.status in ('paid', 'refunded') and p.reconciled_at is null and p.source = 'stripe'
                          and exists (select 1 from public.payment_allocations x where x.payment_id = p.id and x.amount_cents > 0) and public.acm_payment_in_scope(p.id) order by p.paid_at limit 300) p), '[]'),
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
end $function$
;

/** Runs list (CB / NCB per agency and period) with the statement sent on approval; p_filters: agencyId, status, id (staff); agency users see their own. */
create or replace function public.acm_batches_list(p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sc jsonb := public.acm_scope(); v_agency uuid;
begin
  if sc is null then raise exception 'Sign in as SLIT finance or an agency financial user.' using errcode = '42501'; end if;
  if not (sc->>'staff')::boolean then
    if sc->>'role' not in ('agency_admin', 'agency_accountant') then raise exception 'Commission batches are for the agency administrator and accountant.' using errcode = '42501'; end if;
    v_agency := (sc->>'agencyId')::uuid;
  else v_agency := nullif(p_filters->>'agencyId', '')::uuid; end if;
  return coalesce((select jsonb_agg(public.acm_batch_row(b) || jsonb_build_object('statement',
      (select jsonb_build_object('status', o.status, 'sentAt', o.sent_at, 'queuedAt', o.created_at) from public.acm_outbox o where o.dedupe_key = 'acm_statement:' || b.id))
      order by b.period_end desc, b.type, b.sequence desc) from public.acm_batches b
    where (v_agency is null or b.agency_id = v_agency) and (coalesce(p_filters->>'status', '') = '' or b.status = p_filters->>'status')
      and (coalesce(p_filters->>'id', '') = '' or b.id::text = p_filters->>'id')
      and ((sc->>'staff')::boolean or b.status <> 'draft')), '[]');
end $$;

/** The agency's next payment run: start = the day after its last run (else the start of the cycle of its oldest receipt not in a run, else
 *  of today's cycle); end = the end of its last finished cycle (manual / rolling 30 days: yesterday). due = not manual, the end is on or after
 *  the start, and there is something to put in it. */
create or replace function public.acm_run_next(p_agency uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.course_intake_today(); v_freq text := (public.acm_agency_config(p_agency)).frequency; v_last date; v_start date; v_end date;
        v_oldest date; v_n integer; v_var boolean;
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  select max(b.period_end) into v_last from public.acm_batches b where b.agency_id = p_agency and b.status <> 'cancelled';
  select min((x.reconciled_at at time zone 'Australia/Melbourne')::date) into v_oldest from public.acm_transactions x
   where x.agency_id = p_agency and x.processing_status = 'unbatched' and x.reconciled_at is not null;
  v_start := coalesce(v_last + 1, (public.acm_cycle(p_agency, coalesce(v_oldest, v_today))->>'start')::date);
  v_end := case when v_freq in ('manual', 'rolling_30') then v_today - 1 else (public.acm_cycle(p_agency, v_today)->>'start')::date - 1 end;
  select count(*) into v_n from public.acm_transactions x
   where x.agency_id = p_agency and x.processing_status = 'unbatched' and x.reconciled_at is not null and (x.reconciled_at at time zone 'Australia/Melbourne')::date <= v_end
     and ((x.eligibility_status = 'eligible' and x.total > 0) or (x.eligibility_status = 'ineligible' and coalesce(x.reason_code, '') <> 'NC05'));
  v_var := exists (select 1 from public.acm_variations where agency_id = p_agency and delta_total > 0 and status = 'agency_approved' and applied_batch_id is null);
  return jsonb_build_object('agencyId', p_agency, 'frequency', v_freq, 'lastEnd', v_last, 'start', v_start, 'end', case when v_end >= v_start then v_end end,
    'receipts', v_n, 'variations', v_var, 'due', v_freq <> 'manual' and v_end >= v_start and (v_n > 0 or v_var));
end $$;

/** Accountant: make an agency's payment run for a period (the commissionable run, and the statement of receipts that earn no commission).
 *  Receipts reconciled up to the end and not in a run yet go in (held ones that cleared since included); held ones stay out. */
create or replace function public.acm_run_create(p_agency uuid, p_start date, p_end date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_type text; b public.acm_batches; o public.acm_batches; v_base text; v_seq integer; v_n integer; v_out jsonb := '[]'::jsonb; t record; v_has_var boolean;
begin
  perform public.acm_require(array['accountant'], 'prepare commission payment runs');
  if not exists (select 1 from public.agencies where id = p_agency) then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if exists (select 1 from public.agencies g where g.id = p_agency and coalesce(g.is_direct, false)) then
    raise exception 'Direct students earn no commission: there is no payment run for them.' using errcode = '23514'; end if;
  if p_start is null or p_end is null then raise exception 'Give the period start and end.' using errcode = '22023'; end if;
  if p_start > p_end then raise exception 'The period starts after it ends.' using errcode = '23514'; end if;
  if p_end > public.course_intake_today() then raise exception 'A payment run cannot end after today.' using errcode = '23514'; end if;
  perform pg_advisory_xact_lock(hashtext('acm_run:' || p_agency));
  select * into o from public.acm_batches x where x.agency_id = p_agency and x.status <> 'cancelled' and x.period_start <= p_end and x.period_end >= p_start
   order by x.period_end desc limit 1;
  if o.id is not null then
    raise exception 'This period overlaps the run % (% to %). Start the new run on %.', o.display_name, to_char(o.period_start, 'DD/MM/YYYY'), to_char(o.period_end, 'DD/MM/YYYY'),
      to_char((select max(period_end) + 1 from public.acm_batches where agency_id = p_agency and status <> 'cancelled'), 'DD/MM/YYYY') using errcode = '23514';
  end if;
  perform public.acm_reevaluate(p_agency, null, 'Payment run preparation');
  foreach v_type in array array['CB', 'NCB'] loop
    select count(*) into v_n from public.acm_transactions x
      where x.agency_id = p_agency and x.processing_status = 'unbatched' and x.eligibility_status = case v_type when 'CB' then 'eligible' else 'ineligible' end
        and (x.reconciled_at at time zone 'Australia/Melbourne')::date <= p_end and (v_type = 'NCB' or x.total > 0)
        and (v_type = 'CB' or coalesce(x.reason_code, '') <> 'NC05');
    v_has_var := v_type = 'CB' and exists (select 1 from public.acm_variations where agency_id = p_agency and delta_total > 0 and status = 'agency_approved' and applied_batch_id is null);
    continue when v_n = 0 and not v_has_var;
    v_base := v_type || '_' || to_char(p_end, 'Mon') || '_' || to_char(p_end, 'YYYY');
    perform pg_advisory_xact_lock(hashtext('acm_batch_name:' || p_agency || ':' || v_base));
    select coalesce(max(sequence), 0) + 1 into v_seq from public.acm_batches where agency_id = p_agency and type = v_type and name_base = v_base;
    insert into public.acm_batches(code, agency_id, type, period_start, period_end, name_base, sequence, display_name, currency, agreement_id, created_by_name)
    values ('ACMB-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 12)), p_agency, v_type, p_start, p_end, v_base, v_seq,
            v_base || case when v_seq > 1 then '_' || lpad(v_seq::text, 2, '0') else '' end, 'aud', (public.acm_current_agreement(p_agency)).id, public.acm_actor_name())
    returning * into b;
    for t in select x.id from public.acm_transactions x
             where x.agency_id = p_agency and x.processing_status = 'unbatched' and x.eligibility_status = case v_type when 'CB' then 'eligible' else 'ineligible' end
               and (x.reconciled_at at time zone 'Australia/Melbourne')::date <= p_end and (v_type = 'NCB' or x.total > 0)
               and (v_type = 'CB' or coalesce(x.reason_code, '') <> 'NC05')
             order by x.reconciled_at for update skip locked loop
      insert into public.acm_reservations(transaction_id, batch_id) values (t.id, b.id) on conflict (transaction_id) do nothing;
      if found then update public.acm_transactions set processing_status = 'reserved', updated_at = clock_timestamp() where id = t.id and processing_status = 'unbatched'; end if;
    end loop;
    if not exists (select 1 from public.acm_reservations where batch_id = b.id) and not v_has_var then
      update public.acm_batches set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'Nothing left to reserve (another draft holds these receipts)' where id = b.id;
      v_out := v_out || jsonb_build_object('id', b.id, 'displayName', b.display_name, 'type', v_type, 'status', 'cancelled', 'reason', 'nothing to reserve');
      continue;
    end if;
    perform public.acm_batch_build(b.id, 'Payment run for ' || to_char(p_start, 'DD/MM/YYYY') || ' - ' || to_char(p_end, 'DD/MM/YYYY'));
    perform public.acm_log('batch_generated', 'acm_batch', b.id::text, p_agency, null, jsonb_build_object('displayName', b.display_name, 'type', v_type, 'periodStart', p_start, 'periodEnd', p_end), null);
    v_out := v_out || jsonb_build_object('id', b.id, 'displayName', b.display_name, 'type', v_type, 'status', 'draft');
  end loop;
  return jsonb_build_object('agencyId', p_agency, 'periodStart', p_start, 'periodEnd', p_end, 'batches', v_out);
end $$;

/** Staff: the agencies whose next payment run is due (acm_run_next), with their names. */
create or replace function public.acm_runs_due() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(n || jsonb_build_object('agencyName', g.name) order by g.name)
    from public.agencies g cross join lateral public.acm_run_next(g.id) n
    where not coalesce(g.is_direct, false) and (n->>'due')::boolean), '[]');
end $$;

/** Accountant: "Create runs for all agencies that are due": each due agency's run from the day after its last run to the end of its last
 *  finished cycle. An agency whose run cannot be made is reported and the others still go ahead. */
create or replace function public.acm_runs_create_due() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n jsonb; v_made jsonb := '[]'::jsonb; v_failed jsonb := '[]'::jsonb; r jsonb;
begin
  perform public.acm_require(array['accountant'], 'prepare commission payment runs');
  for n in select x from jsonb_array_elements(public.acm_runs_due()) x loop
    begin
      r := public.acm_run_create((n->>'agencyId')::uuid, (n->>'start')::date, (n->>'end')::date);
      v_made := v_made || (r || jsonb_build_object('agencyName', n->>'agencyName'));
    exception when others then
      v_failed := v_failed || jsonb_build_object('agencyId', n->>'agencyId', 'agencyName', n->>'agencyName', 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('made', v_made, 'failed', v_failed);
end $$;

/** When a run locks (the agency approved it), its statement goes to the agency's administrator and accountant (once per run). */
create or replace function public.acm_statement_on_lock() returns trigger
language plpgsql security definer set search_path = public as $$
declare rv public.acm_batch_revisions; v_money text;
begin
  if new.status = 'locked' and old.status is distinct from 'locked' then
    select * into rv from public.acm_batch_revisions where batch_id = new.id and revision_no = new.current_revision_no;
    v_money := case when new.type = 'CB' then format(E'Commission (ex GST): %s %s\nVariations / recoveries: %s %s\nGST: %s %s\nTotal payable: %s %s',
        upper(new.currency), to_char(coalesce(rv.subtotal, 0), 'FM999,999,990.00'), upper(new.currency), to_char(coalesce(rv.variation_total, 0), 'FM999,999,990.00'),
        upper(new.currency), to_char(coalesce(rv.gst_total, 0), 'FM999,999,990.00'), upper(new.currency), to_char(coalesce(rv.payable_total, 0), 'FM999,999,990.00'))
      else 'These receipts earn no commission; each line shows why. Nothing is payable.' end;
    perform public.acm_notify('acm_statement', new.agency_id, 'agency_finance', 'acm_batch', new.id::text,
      'Commission statement: ' || new.display_name,
      format(E'Your commission statement for %s (%s to %s), approved on %s.\n\nLines: %s\n%s\n\nEvery line of the statement is in the Agency Portal (Commissions).',
        new.display_name, to_char(new.period_start, 'DD/MM/YYYY'), to_char(new.period_end, 'DD/MM/YYYY'), to_char(public.course_intake_today(), 'DD/MM/YYYY'),
        coalesce(rv.line_count, 0), v_money),
      'acm_statement:' || new.id, '/agency/commissions?open=' || new.id);
  end if;
  return null;
end $$;
drop trigger if exists acm_statement_on_lock on public.acm_batches;
create trigger acm_statement_on_lock after update of status on public.acm_batches for each row execute function public.acm_statement_on_lock();

revoke all on function public.acm_payment_agency(uuid), public.acm_payment_in_scope(uuid), public.acm_run_next(uuid), public.acm_run_create(uuid, date, date),
  public.acm_runs_due(), public.acm_runs_create_due(), public.acm_statement_on_lock() from public, anon, authenticated;
grant execute on function public.acm_run_next(uuid), public.acm_run_create(uuid, date, date), public.acm_runs_due(), public.acm_runs_create_due() to authenticated;
-- ================================================================================================ Stripe payout events
/** integrations-webhook (service role): hand one payout event (payout.paid / payout.failed) to the payments function (payout_apply),
 *  which reads the payout and its balance transactions from Stripe. Same service call as the daily settlement check. */
create or replace function public.payment_payout_dispatch(p_connection uuid, p_payout text, p_event text) returns bigint
language plpgsql security definer set search_path = public, vault, net, pg_temp as $$
declare v_key text; v_url text;
begin
  if coalesce(p_payout, '') !~ '^po_[A-Za-z0-9]{6,80}$' or p_event not in ('payout.paid', 'payout.failed') then return null; end if;
  if not exists (select 1 from public.integration_connections where id = p_connection and connector_id = 'stripe') then return null; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key' limit 1;
  select regexp_replace(decrypted_secret, '^(https?://[^/]+)/.*$', '\1') || '/functions/v1/payments' into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url' limit 1;
  if nullif(v_key, '') is null or v_url !~ '^https://[^/]+/functions/v1/payments$' then return null; end if;
  return public.cron_http_post('payments-payout', url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('action', 'payout_apply', 'connectionId', p_connection, 'payoutId', p_payout, 'event', p_event), timeout_milliseconds := 55000);
end $$;

/** payments payout_apply (service role): a payout Stripe paid into the bank. p_txns = its balance transactions [{id, type, source, intent?}].
 *  A charge / payment is matched to its payment (by balance transaction, charge or payment intent) and gets the payout and the payout's
 *  arrival date (Melbourne), which matches it with the bank (acm_payment_auto_reconcile). A payout_failure line carries back the payments of
 *  an earlier payout that failed. A payment already in another payout is left as it is. Returns the transactions not matched. */
create or replace function public.payment_payout_record(p_connection uuid, p_payout text, p_arrival date, p_txns jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t jsonb; n integer; v_matched integer := 0; v_moved integer := 0; v_unknown jsonb := '[]'::jsonb;
begin
  if coalesce(p_payout, '') !~ '^po_[A-Za-z0-9]{6,80}$' or p_arrival is null then raise exception 'A paid Stripe payout and its date are needed.' using errcode = '22023'; end if;
  for t in select * from jsonb_array_elements(coalesce(p_txns, '[]'::jsonb)) loop
    if t->>'type' = 'payout_failure' and coalesce(t->>'source', '') ~ '^po_' then
      update public.payments set stripe_payout_id = p_payout, settled_on = p_arrival, updated_at = now()
       where connection_id = p_connection and source = 'stripe' and status in ('paid', 'refunded') and stripe_payout_id is null and settled_on is null
         and reconciliation_note like 'Stripe payout ' || (t->>'source') || ' failed%';
      get diagnostics n = row_count; v_moved := v_moved + n;
    elsif t->>'type' in ('charge', 'payment') then
      update public.payments set stripe_balance_txn_id = coalesce(stripe_balance_txn_id, t->>'id'), stripe_payout_id = p_payout, settled_on = p_arrival, updated_at = now()
       where connection_id = p_connection and source = 'stripe' and status in ('paid', 'refunded') and (stripe_payout_id is null or stripe_payout_id = p_payout)
         and (stripe_balance_txn_id = t->>'id' or (coalesce(t->>'source', '') <> '' and stripe_charge_id = t->>'source')
              or (coalesce(t->>'intent', '') <> '' and stripe_payment_intent_id = t->>'intent'));
      get diagnostics n = row_count; v_matched := v_matched + n;
      if n = 0 then v_unknown := v_unknown || jsonb_build_object('id', t->>'id', 'type', t->>'type', 'source', t->>'source'); end if;
    end if;
  end loop;
  return jsonb_build_object('payout', p_payout, 'arrival', p_arrival, 'matched', v_matched, 'carriedBack', v_moved, 'unknown', v_unknown);
end $$;

/** payments payout_apply (service role): a payout that failed. Its payments are no longer in the bank: their match is undone (they wait for
 *  the next payout, which brings them back through its payout_failure line) and their commission not yet in a run is held. A payment whose
 *  commission is already in a run is kept as it is and the Accountant is told to check it. */
create or replace function public.payment_payout_failed(p_connection uuid, p_payout text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.payments; v_undone integer := 0; v_kept integer := 0;
begin
  if coalesce(p_payout, '') !~ '^po_[A-Za-z0-9]{6,80}$' then raise exception 'A Stripe payout is needed.' using errcode = '22023'; end if;
  for p in select * from public.payments where connection_id = p_connection and source = 'stripe' and stripe_payout_id = p_payout for update loop
    if exists (select 1 from public.acm_transactions x where x.payment_id = p.id and x.processing_status <> 'unbatched') then
      v_kept := v_kept + 1;
      perform public.acm_notify('acm_payout_failed', null, 'accountant', 'payment', p.id::text, 'Stripe payout failed: check a payment already in a payment run',
        format(E'Stripe payout %s failed (%s). A payment in it (%s %s, paid %s) already has commission in a payment run, so it was left as matched. Check the bank and, if the money did not arrive, propose a variation.',
          p_payout, coalesce(nullif(btrim(p_reason), ''), 'no reason given'), upper(coalesce(p.currency, 'aud')), to_char(coalesce(p.amount_paid_cents, p.amount_cents) / 100.0, 'FM999,999,990.00'),
          to_char((p.paid_at at time zone 'Australia/Melbourne')::date, 'DD/MM/YYYY')),
        'acm_payout_failed:' || p_payout || ':' || p.id, '/admin/finance/commissions');
      continue;
    end if;
    update public.payments set stripe_payout_id = null, settled_on = null,
      reconciled_at = case when reconciled_by_name = 'Stripe payout' then null else reconciled_at end,
      reconciled_by_name = case when reconciled_by_name = 'Stripe payout' then null else reconciled_by_name end,
      reconciliation_note = left('Stripe payout ' || p_payout || ' failed' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), 1000), updated_at = now()
    where id = p.id;
    update public.acm_transactions set eligibility_status = 'held', hold_reason = 'Stripe payout failed: waiting for the money to reach the bank', updated_at = clock_timestamp()
    where payment_id = p.id and processing_status = 'unbatched' and eligibility_status <> 'held';
    v_undone := v_undone + 1;
  end loop;
  perform public.acm_log('stripe_payout_failed', 'payment', p_payout, null, null, jsonb_build_object('undone', v_undone, 'keptInRun', v_kept), p_reason);
  return jsonb_build_object('payout', p_payout, 'undone', v_undone, 'keptInRun', v_kept);
end $$;

revoke all on function public.payment_payout_dispatch(uuid, text, text), public.payment_payout_record(uuid, text, date, jsonb), public.payment_payout_failed(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.payment_payout_dispatch(uuid, text, text), public.payment_payout_record(uuid, text, date, jsonb), public.payment_payout_failed(uuid, text, text) to service_role;
