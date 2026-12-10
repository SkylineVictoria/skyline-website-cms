// ACM-FR-01/02/06/08/11 (client 2026-12-10): agencies with their agreement versions, commission rate versions (CEO), tax profiles
// (Accountant), payment settings, portal visibility (SLIT-controlled, default OFF), bank details (verified independently), risk, compliance,
// recovery ledgers and direct repayments. The agency opens in a drawer over the list (?open=<agency id>).
// rule-policy: technical acm-ui 2026-12-10 client (ACM): display and forms; every rule is checked by the acm_* functions.
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AGENCY_ROLE, AGREEMENT_STATUS, COMPONENT, FREQUENCY, RECOVERY, TAX_TREATMENT, acmDo, aud, type Json } from "@/lib/acm";
import { ActionForm, Box, Details, ErrorBox, Grid, Note, Pill, day, melbourneToday, num, str, useAcm } from "./kit";
import { needs, useRoles } from "./roles";

type Row = Record<string, any>;  
const RISK = { low: { label: "Low", tone: "success" }, medium: { label: "Medium", tone: "warn" }, high: { label: "High", tone: "secondary" }, critical: { label: "Critical", tone: "secondary" } } as const;
const SIMPLE = { draft: { label: "Draft (not payable)", tone: "warn" }, confirmed: { label: "Confirmed", tone: "success" }, verified: { label: "Verified", tone: "success" },
  withdrawn: { label: "Withdrawn", tone: "muted" }, pending: { label: "Waiting for verification", tone: "warn" }, rejected: { label: "Rejected", tone: "secondary" },
  superseded: { label: "Superseded", tone: "muted" }, open: { label: "Open", tone: "warn" }, closed: { label: "Closed", tone: "success" }, pending_review: { label: "Pending review", tone: "warn" },
  reconciled: { label: "Reconciled", tone: "success" } } as const;

export default function AgenciesView() {
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const list = useAcm<Row[]>("acm_admin_agencies");
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });
  const rows = (list.data ?? []).filter((r) => !r.isDirect);
  return <div className="space-y-3">
    <ErrorBox text={list.error} />
    <Grid testId="acm-agencies" rows={list.data ? rows : null} onOpen={(r) => setOpen(r.id)} empty="No agencies yet." cols={[
      { label: "Agency", render: (r) => <><b>{r.name}</b><span className="block text-xs text-foreground-500">{[r.abn, r.country].filter(Boolean).join(" · ")}</span></> },
      { label: "Agreement", render: (r) => r.agreement ? <><Pill map={AGREEMENT_STATUS} value={r.agreement.status} /><span className="block text-xs text-foreground-500">v{r.agreement.version} · ends {day(r.agreement.endDate)}</span></> : <span className="text-xs text-red-700">No agreement</span> },
      { label: "Rate", render: (r) => r.rate ? <><Pill map={SIMPLE} value={r.rate.status} /><span className="block text-xs text-foreground-500">v{r.rate.version}{r.rate.tuition != null ? ` · tuition ${r.rate.tuition}%` : ""}</span></> : "—" },
      { label: "Tax", render: (r) => r.tax ? <><Pill map={SIMPLE} value={r.tax.status} /><span className="block text-xs text-foreground-500">{TAX_TREATMENT[r.tax.treatment] ?? r.tax.treatment}</span></> : "—" },
      { label: "Cycle", render: (r) => FREQUENCY[r.frequency] ?? r.frequency ?? "Monthly" },
      { label: "Not batched", render: (r) => aud(r.unbatched), className: "text-right" },
      { label: "Held", render: (r) => r.held || "", className: "text-right" },
      { label: "Outstanding", render: (r) => aud(r.outstanding), className: "text-right" },
      { label: "Negative balance", render: (r) => Number(r.negative) ? aud(r.negative) : "", className: "text-right" },
      { label: "Risk", render: (r) => r.risk ? <Pill map={RISK} value={r.risk} /> : "" },
    ]} />
    {open ? <Drawer title="Agency commissions" onClose={() => setOpen(null)} testId="acm-agency-drawer"><AgencyPanel id={open} /></Drawer> : null}
  </div>;
}

const recoveryOptions: [string, string][] = Object.entries(RECOVERY);
const pct = (v: unknown) => (num(v) ?? 0);

export function AgencyPanel({ id }: { id: string }) {
  const roles = useRoles();
  const q = useAcm<Row>("acm_admin_agency", { p_agency: id });
  const d = q.data;
  if (!d) return <div className="py-4"><ErrorBox text={q.error} />{q.error ? null : <p className="text-sm">Loading…</p>}</div>;
  const ag = d.agency ?? {}; const current = (d.agreements ?? [])[0];
  const config = d.config ?? {}; const vis = d.visibility ?? {}; const settings = d.settings ?? {};
  return <div className="space-y-4 py-4" data-testid="acm-agency-panel">
    <Details items={[["Agency", ag.name], ["ABN / registration", ag.abn], ["Status", ag.status], ["New applications", ag.blockedReason ? <span className="text-red-700">Blocked: {ag.blockedReason}</span> : "Allowed"]]} />

    <Box title="Agreements (signed P06 versions)" testId="acm-agreements" actions={<ActionForm label="Record an agreement version" icon="ri-file-add-line" testId="acm-agreement-new"
      disabledWhy={needs(roles, "admin", "rto_manager", "ceo")} fields={[
        { key: "signedAt", label: "Signed on", type: "date", required: true }, { key: "startDate", label: "Start date", type: "date", required: true },
        { key: "endDate", label: "End date", type: "date", required: true }, { key: "recoveryAuthority", label: "Recovery authority", type: "select", options: recoveryOptions, initial: "unclear" },
        { key: "recoveryClause", label: "Recovery clause (agreement reference)", hint: "Required for deduction / direct repayment / both." },
        { key: "signedDocument", label: "Signed document (storage path or reference)" }, { key: "note", label: "Note", type: "textarea" },
        { key: "activate", label: "Active from its start date", type: "checkbox", initial: true }]}
      onRun={(v) => acmDo("acm_agreement_save", { p_agency: id, p_data: { signedAt: str(v.signedAt), startDate: str(v.startDate), endDate: str(v.endDate), recoveryAuthority: v.recoveryAuthority,
        recoveryClause: str(v.recoveryClause), signedDocument: str(v.signedDocument), note: str(v.note), activate: Boolean(v.activate) } })} />}>
      <Grid rows={d.agreements} empty="No agreement recorded: new applications from this agency are blocked." cols={[
        { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={AGREEMENT_STATUS} value={r.status} /> },
        { label: "Signed", render: (r) => day(r.signed_at) }, { label: "Start", render: (r) => day(r.start_date) }, { label: "End", render: (r) => day(r.extension_until ?? r.end_date) },
        { label: "Recovery", render: (r) => <>{RECOVERY[r.recovery_authority] ?? r.recovery_authority}{r.recovery_clause ? <span className="block text-xs text-foreground-500">{r.recovery_clause}</span> : null}</> },
        { label: "Source", render: (r) => r.onboarding_id ? "Signed P06" : "Recorded by SLIT" }]} />
      {current ? <div className="flex flex-wrap gap-2">
        <ActionForm label="Change status" testId="acm-agreement-status" disabledWhy={needs(roles, "admin", "rto_manager", "ceo")} fields={[
          { key: "status", label: "Status", type: "select", options: [["suspended", "Suspended"], ["terminated", "Terminated (final)"], ["active", "Active"]] }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_agreement_status_set", { p_id: current.id, p_status: v.status, p_reason: str(v.reason) })} />
        <ActionForm label="Extend (renewal in progress)" disabledWhy={needs(roles, "ceo")} fields={[{ key: "until", label: "Extended until", type: "date", required: true },
          { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "evidence", label: "Evidence", required: true }]}
          onRun={(v) => acmDo("acm_agreement_extend", { p_id: current.id, p_until: str(v.until), p_reason: str(v.reason), p_evidence: str(v.evidence) })} />
        <ActionForm label="Set recovery authority" testId="acm-recovery-set" disabledWhy={needs(roles, "admin", "ceo")} fields={[
          { key: "authority", label: "Recovery authority", type: "select", options: recoveryOptions, initial: current.recovery_authority }, { key: "clause", label: "Agreement clause", hint: "Required unless Unclear." }]}
          onRun={(v) => acmDo("acm_agreement_recovery_set", { p_id: current.id, p_authority: v.authority, p_clause: str(v.clause) })} />
      </div> : null}
    </Box>

    <Box title="Commission rates (CEO)" testId="acm-rates" actions={<ActionForm label="New rate version" icon="ri-percent-line" testId="acm-rate-new" disabledWhy={needs(roles, "ceo")} fields={[
      { key: "effectiveFrom", label: "Effective from", type: "date", required: true, initial: melbourneToday() },
      { key: "scope", label: "Applies to", type: "select", options: [["new", "New enrolments from the effective date"], ["existing", "Existing and new enrolments"], ["selected", "Selected enrolments only"]] },
      // rule-policy: technical acm-tuition-only 2026-12-10 CEO (ACM): commission is on tuition only; enrolment and material fees are never commissionable (database trigger).
      { key: "tuition", label: "Tuition % (commission is on tuition only; enrolment and material fees are never commissionable)", type: "number", placeholder: "e.g. 35", required: true },
      { key: "reason", label: "Reason", type: "textarea", required: true },
      { key: "evidence", label: "Evidence (agreement clause, email)" }, { key: "confirm", label: "Confirm now (payable from its effective date)", type: "checkbox" }]}
      onRun={(v) => acmDo("acm_rate_save", { p_agency: id, p_data: { effectiveFrom: str(v.effectiveFrom), scope: v.scope, reason: str(v.reason), evidence: str(v.evidence), confirm: Boolean(v.confirm),
        categories: { tuition: { enabled: num(v.tuition) != null, percent: pct(v.tuition) } } } })} />}>
      <Grid rows={d.rates} empty="No rate: commission is held until the CEO confirms one." cols={[
        { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "From", render: (r) => day(r.effective_from) },
        { label: "Scope", render: (r) => r.scope }, { label: "Categories", render: (r) => Object.entries((r.categories ?? {}) as Record<string, { enabled: boolean; percent: number }>).filter(([, c]) => c.enabled).map(([k, c]) => `${COMPONENT[k] ?? k} ${c.percent}%`).join(", ") || "none" },
        { label: "Source", render: (r) => r.source === "f04" ? "F04 (draft from the agency's form)" : r.source },
        { label: "", render: (r) => r.status === "draft" ? <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
          <ActionForm label="Confirm" variant="primary" testId="acm-rate-confirm" disabledWhy={needs(roles, "ceo")} fields={[{ key: "scope", label: "Applies to", type: "select", initial: r.scope, options: [["new", "New enrolments"], ["existing", "Existing and new"], ["selected", "Selected (ids below)"]] },
            { key: "selected", label: "Selected enrolment ids (comma separated)" }]}
            onRun={(v) => acmDo("acm_rate_confirm", { p_id: r.id, p_scope: v.scope, p_selected: String(v.selected ?? "").split(",").map((s) => s.trim()).filter(Boolean) })} />
          <ActionForm label="Withdraw" disabledWhy={needs(roles, "ceo")} fields={[{ key: "reason", label: "Reason", required: true }]} onRun={(v) => acmDo("acm_rate_withdraw", { p_id: r.id, p_reason: str(v.reason) })} />
        </span> : null }]} />
    </Box>

    <Box title="Tax profile (Accountant)" testId="acm-tax" actions={<ActionForm label="New tax profile" icon="ri-government-line" testId="acm-tax-new" disabledWhy={needs(roles, "accountant")} fields={[
      { key: "abn", label: "ABN (11 digits; required for GST)" }, { key: "treatment", label: "GST treatment", type: "select", options: Object.entries(TAX_TREATMENT) },
      { key: "gstRate", label: "GST rate %", type: "number", initial: "10" }, { key: "effectiveFrom", label: "Effective from", type: "date", required: true, initial: melbourneToday() },
      { key: "abnVerified", label: "ABN checked on the ABN Lookup", type: "checkbox" }, { key: "evidence", label: "Evidence" }, { key: "note", label: "Note", type: "textarea" },
      { key: "verify", label: "Verify now", type: "checkbox" }]}
      onRun={(v) => acmDo("acm_tax_save", { p_agency: id, p_data: { abn: str(v.abn), treatment: v.treatment, gstRate: num(v.gstRate), effectiveFrom: str(v.effectiveFrom), abnVerified: Boolean(v.abnVerified),
        evidence: str(v.evidence), note: str(v.note), verify: Boolean(v.verify) } })} />}>
      <Note>GST and withholding settings stay “pending accountant confirmation” until the Accountant verifies them. Withholding is pending the accounting firm.</Note>
      <Grid rows={d.tax} empty="No tax profile: commission is held until the Accountant verifies one." cols={[
        { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "Treatment", render: (r) => TAX_TREATMENT[r.treatment] ?? r.treatment },
        { label: "GST %", render: (r) => r.gst_rate }, { label: "ABN", render: (r) => r.abn ?? "" }, { label: "From", render: (r) => day(r.effective_from) },
        { label: "", render: (r) => r.status === "draft" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Verify" variant="primary" testId="acm-tax-verify" disabledWhy={needs(roles, "accountant")}
          fields={[{ key: "evidence", label: "Evidence", required: true }]} onRun={(v) => acmDo("acm_tax_verify", { p_id: r.id, p_evidence: str(v.evidence) })} /></span> : null }]} />
    </Box>

    <Box title="Payment settings" testId="acm-config" actions={<ActionForm label="Change settings" icon="ri-settings-4-line" testId="acm-config-edit" disabledWhy={needs(roles, "accountant", "ceo", "admin")}
      intro={<>RCTI for this agency needs the CEO, the global RCTI switch on and evidence. Payment term default: {settings ? "30 calendar days from a valid invoice (Business Rule, pending SLIT management confirmation)" : ""}.</>}
      fields={[{ key: "frequency", label: "Batching cycle", type: "select", initial: config.frequency ?? "monthly", options: Object.entries(FREQUENCY) },
        { key: "customDays", label: "Every N days (custom)", type: "number" }, { key: "paymentTermsDays", label: "Payment term (days; blank = the Business Rule)", type: "number" },
        { key: "paymentTrigger", label: "Payment starts after", type: "select", initial: config.payment_trigger ?? "invoice_validated", options: [["invoice_validated", "A valid invoice"], ["batch_locked", "The batch is locked"]] },
        { key: "invoiceMethod", label: "Invoices", type: "select", initial: config.invoice_method ?? "agency_invoice", options: [["agency_invoice", "The agency sends its invoice (default)"], ["rcti", "SLIT issues an RCTI (CEO)"]] },
        { key: "rctiEvidence", label: "RCTI agreement evidence" }, { key: "recoveryTerms", label: "Recovery terms note", type: "textarea" },
        { key: "effectiveFrom", label: "Effective from", type: "date", initial: melbourneToday() }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_config_save", { p_agency: id, p_data: { frequency: v.frequency, customDays: num(v.customDays), paymentTermsDays: num(v.paymentTermsDays), paymentTrigger: v.paymentTrigger,
        invoiceMethod: v.invoiceMethod, rctiEnabled: v.invoiceMethod === "rcti", rctiEvidence: str(v.rctiEvidence), recoveryTerms: str(v.recoveryTerms), currency: "AUD", effectiveFrom: str(v.effectiveFrom), reason: str(v.reason) } })} />}>
      <Details items={[["Cycle", FREQUENCY[config.frequency] ?? config.frequency], ["Payment term", `${config.paymentTermsEffective ?? "—"} days`], ["Payment starts after", config.payment_trigger === "batch_locked" ? "The batch is locked" : "A valid invoice"],
        ["Invoices", config.invoice_method === "rcti" ? "RCTI issued by SLIT" : "Agency invoice"], ["Currency", config.currency ?? "AUD"], ["Payment method", "Manual bank transfer (banking API and Stripe payout off)"]]} />
    </Box>

    <Box title="Agency portal visibility (SLIT-controlled, default OFF)" testId="acm-visibility" actions={<ActionForm label="Change visibility" testId="acm-visibility-edit" disabledWhy={needs(roles, "admin", "rto_manager", "ceo")} fields={[
      { key: "adminCourse", label: "Agency administrator sees course progress", type: "checkbox", initial: Boolean(vis.admin_course) }, { key: "adminPayment", label: "Agency administrator sees student payments", type: "checkbox", initial: Boolean(vis.admin_payment) },
      { key: "consultantCourse", label: "Consultants see course progress", type: "checkbox", initial: Boolean(vis.consultant_course) }, { key: "consultantPayment", label: "Consultants see student payments", type: "checkbox", initial: Boolean(vis.consultant_payment) },
      { key: "accountantPayment", label: "Agency accountant sees student payments", type: "checkbox", initial: Boolean(vis.accountant_payment) }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_visibility_save", { p_agency: id, p_data: { ...v, reason: str(v.reason) } })} />}>
      <Details items={[["Administrator: course", vis.admin_course ? "On" : "Off"], ["Administrator: payments", vis.admin_payment ? "On" : "Off"], ["Consultants: course", vis.consultant_course ? "On" : "Off"],
        ["Consultants: payments", vis.consultant_payment ? "On" : "Off"], ["Accountant: payments", vis.accountant_payment ? "On" : "Off"]]} />
      <p className="text-xs text-foreground-500">A student's withdrawn information-sharing authorisation always wins over these switches.</p>
    </Box>

    <Box title="Bank details (requested by the agency, verified by the Accountant)" testId="acm-bank">
      <Grid rows={d.bank} empty="No bank details yet: the agency administrator adds them in the portal." cols={[
        { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "Account", render: (r) => `${r.bankName ?? ""} ••••${r.last4 ?? ""}` },
        { label: "Country / currency", render: (r) => `${r.country ?? ""} ${r.currency ?? ""}` }, { label: "Requested", render: (r) => `${r.requestedBy ?? ""} ${day(r.requestedAt)}` },
        { label: "Verified", render: (r) => r.verifiedAt ? `${r.verifiedBy ?? ""} ${day(r.verifiedAt)}` : "" },
        { label: "", render: (r) => r.status === "pending" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Verify" variant="primary" testId="acm-bank-verify" disabledWhy={needs(roles, "accountant")}
          intro="Call the agency on a number already on file (not one given with the change) and confirm the account." fields={[{ key: "decision", label: "Decision", type: "select", options: [["verified", "Verified"], ["rejected", "Rejected"]] },
            { key: "evidence", label: "How it was confirmed (call-back, who, when)", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_bank_verify", { p_id: r.id, p_decision: v.decision, p_evidence: str(v.evidence) })} /></span> : null }]} />
    </Box>

    <Box title="Recovery ledgers and direct repayments" testId="acm-ledgers" actions={<ActionForm label="Record a direct repayment" disabledWhy={needs(roles, "accountant")} fields={[
      { key: "amount", label: "Amount (AUD)", type: "number", required: true }, { key: "reference", label: "Bank reference", required: true }, { key: "received", label: "Received on", type: "date", required: true },
      { key: "evidence", label: "Evidence (statement line, remittance)", required: true }]}
      onRun={(v) => acmDo("acm_repayment_record", { p_agency: id, p_amount: num(v.amount), p_reference: str(v.reference), p_received: str(v.received), p_evidence: str(v.evidence) })} />}>
      <Grid rows={d.ledgers} empty="No negative balance." cols={[
        { label: "Variation", render: (r) => r.variationCode }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "Method", render: (r) => RECOVERY[r.recovery_method] ?? r.recovery_method ?? "—" },
        { label: "Basis", render: (r) => r.clawback_basis }, { label: "Original", render: (r) => aud(r.original_total), className: "text-right" }, { label: "Outstanding", render: (r) => aud(r.outstanding), className: "text-right" },
        { label: "", render: (r) => r.status === "pending_review" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Decide recovery" variant="primary" testId="acm-recovery-review" disabledWhy={needs(roles, "ceo")}
          fields={[{ key: "method", label: "Recover by", type: "select", options: [["deduction", "Deduction from future commission"], ["direct_repayment", "Direct repayment"]] }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_recovery_review", { p_ledger: r.id, p_method: v.method, p_reason: str(v.reason) })} /></span> : null }]} />
      <Grid rows={d.repayments} empty="No direct repayment recorded." cols={[
        { label: "Received", render: (r) => day(r.received_on) }, { label: "Amount", render: (r) => aud(r.amount), className: "text-right" }, { label: "Reference", render: (r) => r.bank_reference },
        { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> },
        { label: "", render: (r) => r.status === "pending" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Reconcile" disabledWhy={needs(roles, "accountant")} fields={[{ key: "note", label: "Matched with", required: true }]}
          onRun={(v) => acmDo("acm_repayment_reconcile", { p_id: r.id, p_note: str(v.note) })} /></span> : null }]} />
    </Box>

    <Box title="Risk and compliance" testId="acm-risk" actions={<span className="flex flex-wrap gap-2">
      <ActionForm label="Rate the risk" disabledWhy={needs(roles, "rto_manager", "ceo")} intro="A human decision: the indicators below inform it, they never set it." fields={[
        { key: "rating", label: "Rating", type: "select", options: [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["critical", "Critical"]] }, { key: "rationale", label: "Rationale", type: "textarea", required: true },
        { key: "next", label: "Next review", type: "date" }]} onRun={(v) => acmDo("acm_risk_rate", { p_agency: id, p_rating: v.rating, p_rationale: str(v.rationale), p_next: str(v.next) })} />
      <ActionForm label="Add to the compliance register" disabledWhy={needs(roles, "rto_manager", "ceo", "admin")} fields={[
        { key: "kind", label: "Kind", type: "select", options: [["review", "Review"], ["complaint", "Complaint (restricted)"], ["incident", "Incident"], ["audit", "Audit"], ["training", "Training"], ["misconduct", "Misconduct"], ["corrective_action", "Corrective action"], ["declaration", "Declaration"], ["other", "Other"]] },
        { key: "title", label: "Title", required: true }, { key: "detail", label: "Detail", type: "textarea" }, { key: "occurredOn", label: "Occurred on", type: "date" }, { key: "dueOn", label: "Due / next review", type: "date" },
        { key: "owner", label: "Owner" }, { key: "evidence", label: "Evidence" }]}
        onRun={(v) => acmDo("acm_compliance_save", { p_data: { agencyId: id, kind: v.kind, title: str(v.title), detail: str(v.detail), occurredOn: str(v.occurredOn), dueOn: str(v.dueOn), owner: str(v.owner), evidence: str(v.evidence) } })} />
    </span>}>
      <Details items={Object.entries((d.indicators ?? {}) as Json).map(([k, val]) => [k.replace(/([A-Z])/g, " $1").toLowerCase(), String(val ?? "—")])} />
      <Grid rows={d.risk} empty="No risk rating yet." cols={[{ label: "Rating", render: (r) => <Pill map={RISK} value={r.rating} /> }, { label: "Rationale", render: (r) => r.rationale },
        { label: "By", render: (r) => `${r.decided_by_name ?? ""} ${day(r.decided_at)}` }, { label: "Next review", render: (r) => day(r.next_review_on) }]} />
      <Grid rows={d.compliance} empty="Nothing in the compliance register." cols={[{ label: "Kind", render: (r) => r.kind.replace(/_/g, " ") }, { label: "Title", render: (r) => r.restricted && !r.title ? "Restricted" : r.title },
        { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "Due", render: (r) => day(r.due_on) },
        { label: "", render: (r) => r.status === "open" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Close" disabledWhy={needs(roles, "rto_manager", "ceo", "admin")} fields={[{ key: "outcome", label: "Outcome", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_compliance_save", { p_data: { id: r.id, status: "closed", outcome: str(v.outcome) } })} /></span> : null }]} />
    </Box>

    <Box title="Agency users" testId="acm-agency-users">
      <Grid rows={d.users} empty="No portal users." rowKey={(r) => r.profileId} cols={[{ label: "Name", render: (r) => r.name }, { label: "Email", render: (r) => r.email },
        { label: "Role", render: (r) => AGENCY_ROLE[r.role] ?? r.role }, { label: "Status", render: (r) => r.status }]} />
      <p className="text-xs text-foreground-500">Agency accountants are invited from the agency portal (Users) by the agency administrator or by SLIT; they see commission and payments only.</p>
    </Box>

    <Box title="Commission thread with the agency" actions={<ActionForm label="Start a thread" disabledWhy={needs(roles, "admin", "accountant", "rto_manager", "ceo")} fields={[
      { key: "topic", label: "Topic", type: "select", options: [["commission_general", "General"], ["commission_batch", "Batch"], ["commission_invoice", "Invoice"], ["commission_payment", "Payment"], ["agreement", "Agreement"], ["compliance", "Compliance"], ["bank_details", "Bank details"]] },
      { key: "subject", label: "Subject", required: true }, { key: "body", label: "Message", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_thread_create", { p_agency: id, p_topic: v.topic, p_subject: str(v.subject), p_body: str(v.body) })} done={() => <span className="text-xs text-emerald-700">Thread opened (Support tickets).</span>} />}>
      <p className="text-xs text-foreground-500">Threads are support tickets in the Commissions category; financial topics go only to the agency's administrator and accountant.</p>
    </Box>

    <Box title="Audit (latest 100)">
      <Grid rows={d.audit} empty="Nothing logged." cols={[{ label: "When", render: (r) => day(r.at) }, { label: "Who", render: (r) => `${r.actor_name ?? ""}${r.actor_role ? ` (${r.actor_role})` : ""}` },
        { label: "Action", render: (r) => String(r.action).replace(/_/g, " ") }, { label: "Record", render: (r) => r.target_type }, { label: "Reason", render: (r) => r.reason ?? "" }]} />
    </Box>
  </div>;
}
