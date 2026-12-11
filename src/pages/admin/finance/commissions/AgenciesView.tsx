// ACM-FR-01/02/06/08/11 (client 2026-12-10): agencies with their agreement versions, commission rate versions (CEO), tax profiles
// (Accountant), payment settings, portal visibility (SLIT-controlled, default OFF), bank details (verified independently), risk, compliance,
// recovery ledgers and direct repayments. The agency opens in a drawer over the list (?open=<agency id>).
// ACM-UI-CLEANUP (owner 2026-12-11): the drawer looks like the student / application drawers (header with badges, tabs, cards); a setup
// checklist replaces the empty boxes; the new-applications state is the one server check the application form uses (acm_agency_blocked_reason).
// rule-policy: technical acm-ui 2026-12-11 owner (ACM-UI-CLEANUP): display and forms; every rule is checked by the acm_* functions.
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { Badge, Button, Card, Field, PageHeader, SectionTabs, TextArea, Toggle } from "@/pages/admin/components/ui";
import { AGENCY_ROLE, AGREEMENT_STATUS, BATCH_STATUS, FREQUENCY, PAYMENT_STATUS, RECOVERY, TAX_TREATMENT, acmDo, aud, say } from "@/lib/acm";
import { ActionForm, Box, Details, Empty, ErrorBox, Grid, Pill, StatTiles, day, errText, melbourneToday, num, str, useAcm, type FieldSpec } from "./kit";
import { BatchPanel, BatchTable } from "./BatchesView";
import { needs, useRoles, type StaffRole } from "./roles";

type Row = Record<string, any>;
type Tone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";
const RISK = { low: { label: "Low", tone: "success" }, medium: { label: "Medium", tone: "warn" }, high: { label: "High", tone: "secondary" }, critical: { label: "Critical", tone: "secondary" } } as const;
const SIMPLE = { draft: { label: "Draft (not payable)", tone: "warn" }, confirmed: { label: "Confirmed", tone: "success" }, verified: { label: "Verified", tone: "success" },
  withdrawn: { label: "Withdrawn", tone: "muted" }, pending: { label: "Waiting for verification", tone: "warn" }, rejected: { label: "Rejected", tone: "secondary" },
  superseded: { label: "Superseded", tone: "muted" }, open: { label: "Open", tone: "warn" }, closed: { label: "Closed", tone: "success" }, pending_review: { label: "Pending review", tone: "warn" },
  reconciled: { label: "Reconciled", tone: "success" } } as const;
/** A report filtered to one agency: the tile opens Reports with these filters and runs it. */
export type OpenReport = (code: string, filters?: Record<string, string>) => void;

export default function AgenciesView() {
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const list = useAcm<Row[]>("acm_admin_agencies");
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });
  const openReport: OpenReport = (code, filters = {}) => setParams(() => new URLSearchParams({ view: "reports", report: code, ...filters }), { replace: true });
  const rows = (list.data ?? []).filter((r) => !r.isDirect);
  return <div className="space-y-3">
    <ErrorBox text={list.error} />
    <Grid testId="acm-agencies" rows={list.data ? rows : null} onOpen={(r) => setOpen(r.id)} empty="No agencies yet." cols={[
      { label: "Agency", render: (r) => <><b>{r.name}</b><span className="block text-xs text-foreground-500">{[r.abn, r.country].filter(Boolean).join(" · ")}</span></> },
      { label: "Agreement", render: (r) => r.agreement ? <><Pill map={AGREEMENT_STATUS} value={r.agreement.status} /><span className="block text-xs text-foreground-500">v{r.agreement.version} · ends {day(r.agreement.endDate)}</span></> : <span className="text-xs text-foreground-500">No agreement</span> },
      { label: "Rate", render: (r) => r.rate ? <><Pill map={SIMPLE} value={r.rate.status} /><span className="block text-xs text-foreground-500">v{r.rate.version}{r.rate.tuition != null ? ` · tuition ${r.rate.tuition}%` : ""}</span></> : "—" },
      { label: "Tax", render: (r) => r.tax ? <><Pill map={SIMPLE} value={r.tax.status} /><span className="block text-xs text-foreground-500">{TAX_TREATMENT[r.tax.treatment] ?? say(r.tax.treatment)}</span></> : "—" },
      { label: "Cycle", render: (r) => FREQUENCY[r.frequency] ?? (r.frequency ? say(r.frequency) : "Monthly (default)") },
      { label: "Not batched", render: (r) => aud(r.unbatched), className: "text-right" },
      { label: "Held", render: (r) => r.held || "", className: "text-right" },
      { label: "Outstanding", render: (r) => aud(r.outstanding), className: "text-right" },
      { label: "Negative balance", render: (r) => Number(r.negative) ? aud(r.negative) : "", className: "text-right" },
      { label: "Risk", render: (r) => r.risk ? <Pill map={RISK} value={r.risk} /> : "" },
    ]} />
    {open ? <Drawer title="Agency" onClose={() => setOpen(null)} testId="acm-agency-drawer"><AgencyPanel id={open} onReport={openReport} /></Drawer> : null}
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------- the forms (one place)
const recoveryOptions: [string, string][] = Object.entries(RECOVERY);
const SCOPES: [string, string][] = [["new", "New enrolments from the effective date"], ["existing", "Existing and new enrolments"], ["selected", "Selected enrolments only"]];
const agreementFields: FieldSpec[] = [
  { key: "signedAt", label: "Signed on", type: "date", required: true }, { key: "startDate", label: "Start date", type: "date", required: true },
  { key: "endDate", label: "End date", type: "date", required: true }, { key: "recoveryAuthority", label: "Recovery authority", type: "select", options: recoveryOptions, initial: "unclear" },
  { key: "recoveryClause", label: "Recovery clause (agreement reference)", hint: "Required for deduction / direct repayment / both." },
  { key: "signedDocument", label: "Signed document (storage path or reference)" }, { key: "note", label: "Note", type: "textarea" },
  { key: "activate", label: "Active from its start date", type: "checkbox", initial: true }];
// rule-policy: technical acm-tuition-only 2026-12-10 CEO (ACM): commission is on tuition only; enrolment and material fees are never commissionable (database trigger).
const rateFields = (confirm: boolean): FieldSpec[] => [
  { key: "effectiveFrom", label: "Effective from", type: "date", required: true, initial: melbourneToday() },
  { key: "scope", label: "Applies to", type: "select", options: SCOPES },
  { key: "tuition", label: "Tuition % (commission is on tuition only)", type: "number", placeholder: "e.g. 35", required: true },
  { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "evidence", label: "Evidence (agreement clause, email)" },
  { key: "confirm", label: "Confirm now (payable from its effective date)", type: "checkbox", initial: confirm }];
const taxFields = (verify: boolean): FieldSpec[] => [
  { key: "abn", label: "ABN (11 digits; required for GST)" }, { key: "treatment", label: "GST", type: "select", options: Object.entries(TAX_TREATMENT) },
  { key: "gstRate", label: "GST rate %", type: "number", initial: "10" }, { key: "effectiveFrom", label: "Effective from", type: "date", required: true, initial: melbourneToday() },
  { key: "abnVerified", label: "ABN checked on the ABN Lookup", type: "checkbox" }, { key: "evidence", label: "Evidence" }, { key: "note", label: "Note", type: "textarea" },
  { key: "verify", label: "Verify now", type: "checkbox", initial: verify }];

type StepProps = { label?: string; variant?: "primary" | "outline"; after?: string | null };
function AgreementNew({ id, roles, label = "Record an agreement version", variant = "outline", after }: { id: string; roles: StaffRole[] | null } & StepProps) {
  return <ActionForm label={label} icon="ri-file-add-line" variant={variant} testId="acm-agreement-new" disabledWhy={after ?? needs(roles, "admin", "rto_manager", "ceo")} fields={agreementFields}
    onRun={(v) => acmDo("acm_agreement_save", { p_agency: id, p_data: { signedAt: str(v.signedAt), startDate: str(v.startDate), endDate: str(v.endDate), recoveryAuthority: v.recoveryAuthority,
      recoveryClause: str(v.recoveryClause), signedDocument: str(v.signedDocument), note: str(v.note), activate: Boolean(v.activate) } })} />;
}
function RateNew({ id, roles, label = "New rate version", confirm = false, variant = "outline", after }: { id: string; roles: StaffRole[] | null; confirm?: boolean } & StepProps) {
  return <ActionForm label={label} icon="ri-percent-line" variant={variant} testId="acm-rate-new" disabledWhy={after ?? needs(roles, "ceo")} fields={rateFields(confirm)}
    onRun={(v) => acmDo("acm_rate_save", { p_agency: id, p_data: { effectiveFrom: str(v.effectiveFrom), scope: v.scope, reason: str(v.reason), evidence: str(v.evidence), confirm: Boolean(v.confirm),
      categories: { tuition: { enabled: num(v.tuition) != null, percent: num(v.tuition) ?? 0 } } } })} />;
}
function RateConfirm({ rate, roles, label = "Confirm", variant = "primary", after }: { rate: Row; roles: StaffRole[] | null } & StepProps) {
  return <ActionForm label={label} variant={variant} testId="acm-rate-confirm" disabledWhy={after ?? needs(roles, "ceo")} fields={[
    { key: "scope", label: "Applies to", type: "select", initial: rate.scope, options: SCOPES }, { key: "selected", label: "Selected enrolment ids (comma separated)" }]}
    onRun={(v) => acmDo("acm_rate_confirm", { p_id: rate.id, p_scope: v.scope, p_selected: String(v.selected ?? "").split(",").map((s) => s.trim()).filter(Boolean) })} />;
}
function TaxNew({ id, roles, label = "New tax profile", verify = false, variant = "outline", after }: { id: string; roles: StaffRole[] | null; verify?: boolean } & StepProps) {
  return <ActionForm label={label} icon="ri-government-line" variant={variant} testId="acm-tax-new" disabledWhy={after ?? needs(roles, "accountant")} fields={taxFields(verify)}
    onRun={(v) => acmDo("acm_tax_save", { p_agency: id, p_data: { abn: str(v.abn), treatment: v.treatment, gstRate: num(v.gstRate), effectiveFrom: str(v.effectiveFrom), abnVerified: Boolean(v.abnVerified),
      evidence: str(v.evidence), note: str(v.note), verify: Boolean(v.verify) } })} />;
}
function TaxVerify({ tax, roles, label = "Verify", variant = "primary", after }: { tax: Row; roles: StaffRole[] | null } & StepProps) {
  return <ActionForm label={label} variant={variant} testId="acm-tax-verify" disabledWhy={after ?? needs(roles, "accountant")} fields={[{ key: "evidence", label: "Evidence", required: true }]}
    onRun={(v) => acmDo("acm_tax_verify", { p_id: tax.id, p_evidence: str(v.evidence) })} />;
}

// ---------------------------------------------------------------------------------------------------------------- the drawer
const TABS = [
  { id: "overview", label: "Overview", icon: "ri-dashboard-3-line" }, { id: "agreement", label: "Agreement", icon: "ri-file-paper-2-line" },
  { id: "rates", label: "Rates & tax", icon: "ri-percent-line" }, { id: "payments", label: "Payments", icon: "ri-bank-card-line" },
  { id: "visibility", label: "Portal visibility", icon: "ri-eye-line" }, { id: "risk", label: "Risk & compliance", icon: "ri-shield-check-line" },
  { id: "users", label: "Users", icon: "ri-team-line" },
];
const IN_FORCE = ["active", "expiring", "renewal"];
const yearAgo = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" }); };

function agreementBadge(cur: Row | undefined): { label: string; tone: Tone } {
  if (!cur) return { label: "No agreement", tone: "muted" };
  const until = day(cur.extension_until ?? cur.end_date);
  switch (cur.status) {
    case "active": return { label: `Agreement active until ${until}`, tone: "success" };
    case "expiring": return { label: `Agreement expiring ${until}`, tone: "warn" };
    case "renewal": return { label: `Renewal in progress, extended to ${until}`, tone: "accent" };
    case "expired": return { label: `Agreement expired ${until}`, tone: "secondary" };
    default: return { label: `Agreement ${(AGREEMENT_STATUS[cur.status]?.label ?? say(cur.status)).toLowerCase()}`, tone: AGREEMENT_STATUS[cur.status]?.tone ?? "muted" };
  }
}

export function AgencyPanel({ id, onReport }: { id: string; onReport?: OpenReport }) {
  const roles = useRoles();
  const [tab, setTab] = useState("overview");
  const q = useAcm<Row>("acm_admin_agency", { p_agency: id });
  const d = q.data;
  if (!d) return <div className="py-4"><ErrorBox text={q.error} />{q.error ? null : <p className="text-sm text-foreground-500">Loading…</p>}</div>;
  const ag = d.agency ?? {}; const agreements: Row[] = d.agreements ?? []; const cur = agreements[0];
  // ACM-AGENCY-PAUSE (owner 2026-12-11, Standard 4): the applications state is the server check the wizard uses (acm_agency_blocked_reason):
  // paused when staff set the agency Inactive, or no signed agreement is in force (onboarding P06 / uploaded, or an in-force commission
  // agreement), or the commission agreement is expired / suspended / terminated. The status badge follows the same answer.
  const paused = Boolean(ag.blockedReason);
  const status = cur?.status === "suspended" ? "Suspended" : cur?.status === "terminated" ? "Terminated" : ag.status === "Onboarding" ? "Onboarding" : paused ? "Inactive" : "Active";
  const statusTone: Tone = status === "Active" ? "success" : status === "Suspended" || status === "Terminated" ? "secondary" : "muted";
  const agreement = agreementBadge(cur);
  const why = paused ? String(ag.blockedReason)
    : !cur || !IN_FORCE.includes(cur.status) ? "Signed agent agreement on file. Record it under Agreement so commission can be paid." : null;
  return <div className="py-2" data-testid="acm-agency-panel">
    <PageHeader title={ag.name ?? "Agency"}
      titleSuffix={<span className="ml-2 inline-flex flex-wrap items-center gap-1.5 align-middle">
        <Badge tone={statusTone}>{status}</Badge><Badge tone={agreement.tone}>{agreement.label}</Badge>
        <span data-testid="acm-agency-applications"><Badge tone={paused ? "secondary" : "success"}>{paused ? "New applications paused" : "New applications allowed"}</Badge></span></span>}
      description={[ag.abn ? `ABN ${ag.abn}` : "No ABN on record", why].filter(Boolean).join(" · ")} />
    <SectionTabs tabs={TABS} active={tab} onChange={setTab} />
    <div className="space-y-4">
      {tab === "overview" ? <Overview id={id} d={d} roles={roles} onReport={onReport} onTab={setTab} />
        : tab === "agreement" ? <AgreementTab id={id} agreements={agreements} roles={roles} />
        : tab === "rates" ? <RatesTab id={id} d={d} roles={roles} />
        : tab === "payments" ? <PaymentsTab id={id} d={d} roles={roles} />
        : tab === "visibility" ? <VisibilityTab key={JSON.stringify(d.visibility ?? {})} id={id} vis={d.visibility ?? {}} roles={roles} />
        : tab === "risk" ? <RiskTab id={id} d={d} roles={roles} onReport={onReport} />
        : <UsersTab id={id} d={d} roles={roles} />}
    </div>
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------- Overview
const reportLink = (id: string, onReport: OpenReport | undefined, code: string, title: string, from?: string) =>
  onReport ? { onOpen: () => onReport(code, { agency: id, ...(from ? { from } : {}) }), title: `Open ${code} ${title} for this agency` } : {};

function Overview({ id, d, roles, onReport, onTab }: { id: string; d: Row; roles: StaffRole[] | null; onReport?: OpenReport; onTab: (t: string) => void }) {
  const money = useAcm<Row>("acm_agency_money", { p_agency: id });
  const batches = useAcm<Row[]>("acm_batches_list", { p_filters: { agencyId: id, status: "" } });
  const [batch, setBatch] = useState<string | null>(null);
  const m = money.data ?? {}; const last = m.lastBatch as Row | null | undefined;
  return <>
    <Checklist id={id} d={d} roles={roles} onTab={onTab} />
    <div data-testid="acm-agency-money"><StatTiles items={[
      { label: "Commission waiting", value: money.data ? aud(m.waiting) : "…", hint: "Earned, not yet payable", icon: "ri-hourglass-line", testId: "acm-money-waiting", ...reportLink(id, onReport, "R10", "Commission Available for Batching") },
      { label: "Payable now", value: money.data ? aud(m.payableNow) : "…", hint: "Locked batches, not yet paid", icon: "ri-bank-card-line", testId: "acm-money-payable", ...reportLink(id, onReport, "R14", "Outstanding Commission") },
      { label: "Paid this year", value: money.data ? aud(m.paidThisYear) : "…", hint: m.yearFrom ? `Since ${day(m.yearFrom)}` : undefined, icon: "ri-checkbox-circle-line", testId: "acm-money-paid",
        ...reportLink(id, onReport, "R13", "Commission Payment Register", m.yearFrom ?? undefined) },
      { label: "Last batch", value: last ? last.name : money.data ? "None yet" : "…", testId: "acm-money-last",
        hint: last ? `${BATCH_STATUS[last.status]?.label ?? say(last.status)}${last.paymentStatus ? ` · ${PAYMENT_STATUS[last.paymentStatus]?.label ?? say(last.paymentStatus)}` : ""} · ${day(last.date)}` : undefined,
        icon: "ri-stack-line", ...(last ? { onOpen: () => setBatch(last.id), title: "Open the batch" } : {}) },
    ]} /><ErrorBox text={money.error} /></div>
    <Box title="Recent batches" testId="acm-agency-batches">
      {batches.data && !batches.data.length ? <Empty text="No batches yet: they are made at each cycle's cutoff (Batches › Generate batches)." />
        : <BatchTable rows={batches.data ? batches.data.slice(0, 5) : null} onOpen={(r) => setBatch(r.id)} />}
      <ErrorBox text={batches.error} />
    </Box>
    {batch ? <Drawer title="Commission batch" onClose={() => setBatch(null)} testId="acm-batch-drawer" layer="z-50"><BatchPanel id={batch} side="staff" /></Drawer> : null}
  </>;
}

/** What is still missing before this agency's commission is payable: agreement, CEO rate, Accountant tax (each with its action, ticked when done). */
function Checklist({ id, d, roles, onTab }: { id: string; d: Row; roles: StaffRole[] | null; onTab: (t: string) => void }) {
  const cur: Row | undefined = (d.agreements ?? [])[0]; const rates: Row[] = d.rates ?? []; const tax: Row[] = d.tax ?? [];
  const rate = rates.find((r) => r.status === "confirmed"); const draftRate = rates.find((r) => r.status === "draft");
  const vtax = tax.find((t) => t.status === "verified"); const draftTax = tax.find((t) => t.status === "draft");
  const tuition = (r: Row) => r.categories?.tuition?.enabled ? `Tuition ${r.categories.tuition.percent}%` : "No tuition %";
  const done = [Boolean(cur && IN_FORCE.includes(cur.status)), Boolean(rate), Boolean(vtax)];
  const next = done.indexOf(false);
  if (next < 0) return null;
  // the next step is the one orange button; a later step is greyed until the one before it is done
  const look = (i: number): StepProps => (i === next ? { variant: "primary", after: null } : { variant: "outline", after: `After step ${i}` });
  const steps: { label: string; done: boolean; detail: ReactNode; action: ReactNode }[] = [
    { label: "Record the signed agreement", done: done[0],
      detail: cur ? `v${cur.version}, ${agreementBadge(cur).label.toLowerCase()}` : null, action: <AgreementNew id={id} roles={roles} label="Record the agreement" {...look(0)} /> },
    { label: "CEO confirms the rate", done: done[1], detail: rate ? `v${rate.version}, ${tuition(rate)}` : draftRate ? `Draft v${draftRate.version}: ${tuition(draftRate)}` : null,
      action: draftRate ? <RateConfirm rate={draftRate} roles={roles} label="Confirm the rate" {...look(1)} /> : <RateNew id={id} roles={roles} label="Set the rate" confirm {...look(1)} /> },
    { label: "Accountant verifies the tax profile", done: done[2], detail: vtax ? TAX_TREATMENT[vtax.treatment] ?? say(vtax.treatment) : draftTax ? `Draft: ${TAX_TREATMENT[draftTax.treatment] ?? say(draftTax.treatment)}` : null,
      action: draftTax ? <TaxVerify tax={draftTax} roles={roles} label="Verify the tax profile" {...look(2)} /> : <TaxNew id={id} roles={roles} label="Set the tax profile" verify {...look(2)} /> },
  ];
  return <div data-testid="acm-setup-checklist"><Card className="p-5">
    <h2 className="mb-3 font-heading text-base font-semibold text-foreground-900">To pay commission for this agency</h2>
    <ol className="divide-y divide-background-200">{steps.map((s, i) => <li key={s.label} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5" data-testid={`acm-setup-step-${i + 1}`} data-done={s.done ? "yes" : "no"}>
      <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${s.done ? "bg-primary-500 text-background-50" : i === next ? "border-2 border-primary-500 text-primary-700" : "bg-background-200 text-foreground-500"}`}>
        {s.done ? <i className="ri-check-line" /> : i + 1}</span>
      <div className="min-w-0"><p className={`text-sm font-medium ${s.done || i === next ? "text-foreground-900" : "text-foreground-500"}`}>{s.label}{s.done ? <span className="sr-only"> (done)</span> : null}</p>
        {s.detail ? <p className="text-xs text-foreground-500">{s.detail}</p> : null}</div>
      {s.done ? null : <div className="ml-10 sm:ml-0">{s.action}</div>}
    </li>)}</ol>
    <p className="mt-3 text-xs text-foreground-500">Until all three are done, this agency's commission is held. <button type="button" className="cursor-pointer underline" onClick={() => onTab("rates")}>See rates and tax</button></p>
  </Card></div>;
}

// ---------------------------------------------------------------------------------------------------------------- Agreement
function AgreementTab({ id, agreements, roles }: { id: string; agreements: Row[]; roles: StaffRole[] | null }) {
  const current = agreements[0];
  return <Box title="Agreement versions (signed P06)" testId="acm-agreements" actions={agreements.length ? <AgreementNew id={id} roles={roles} /> : null}>
    {agreements.length ? <Grid rows={agreements} cols={[
      { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={AGREEMENT_STATUS} value={r.status} /> },
      { label: "Signed", render: (r) => day(r.signed_at) }, { label: "Start", render: (r) => day(r.start_date) }, { label: "End", render: (r) => day(r.extension_until ?? r.end_date) },
      { label: "Recovery", render: (r) => <>{RECOVERY[r.recovery_authority] ?? say(r.recovery_authority)}{r.recovery_clause ? <span className="block text-xs text-foreground-500">{r.recovery_clause}</span> : null}</> },
      { label: "Source", render: (r) => r.onboarding_id ? "Signed P06" : "Recorded by SLIT" }]} />
      : <Empty text="No signed agreement recorded yet." action={<AgreementNew id={id} roles={roles} label="Record the signed agreement" variant="primary" />} />}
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
  </Box>;
}

// ---------------------------------------------------------------------------------------------------------------- Rates & tax
function RatesTab({ id, d, roles }: { id: string; d: Row; roles: StaffRole[] | null }) {
  const rates: Row[] = d.rates ?? []; const tax: Row[] = d.tax ?? [];
  return <>
    <Box title="Commission rate (CEO)" testId="acm-rates" actions={rates.length ? <RateNew id={id} roles={roles} /> : null}>
      <p className="text-xs text-foreground-500">Commission is on tuition only; enrolment and material fees are never commissionable.</p>
      {rates.length ? <Grid rows={rates} cols={[
        { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "From", render: (r) => day(r.effective_from) },
        { label: "Applies to", render: (r) => say(r.scope) }, { label: "Tuition", render: (r) => r.categories?.tuition?.enabled ? `${r.categories.tuition.percent}%` : "—" },
        { label: "Source", render: (r) => say(r.source) },
        { label: "", render: (r) => r.status === "draft" ? <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
          <RateConfirm rate={r} roles={roles} />
          <ActionForm label="Withdraw" disabledWhy={needs(roles, "ceo")} fields={[{ key: "reason", label: "Reason", required: true }]} onRun={(v) => acmDo("acm_rate_withdraw", { p_id: r.id, p_reason: str(v.reason) })} />
        </span> : null }]} />
        : <Empty text="No rate yet: commission is held until the CEO confirms one." action={<RateNew id={id} roles={roles} label="Set and confirm the rate" confirm variant="primary" />} />}
    </Box>
    <Box title="Tax profile (Accountant)" testId="acm-tax" actions={tax.length ? <TaxNew id={id} roles={roles} /> : null}>
      {tax.length ? <><Grid rows={tax} cols={[
        { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "GST", render: (r) => TAX_TREATMENT[r.treatment] ?? say(r.treatment) },
        { label: "GST rate", render: (r) => `${r.gst_rate}%` }, { label: "ABN", render: (r) => r.abn ?? "—" }, { label: "From", render: (r) => day(r.effective_from) }, { label: "Source", render: (r) => say(r.source) },
        { label: "", render: (r) => r.status === "draft" ? <span onClick={(e) => e.stopPropagation()}><TaxVerify tax={r} roles={roles} /></span> : null }]} />
        <p className="text-xs text-foreground-500">A draft profile pays nothing until the Accountant verifies it. Withholding is pending the accounting firm.</p></>
        : <Empty text="No tax profile yet: commission is held until the Accountant verifies one." action={<TaxNew id={id} roles={roles} label="Set and verify the tax profile" verify variant="primary" />} />}
    </Box>
  </>;
}

// ---------------------------------------------------------------------------------------------------------------- Payments
function PaymentsTab({ id, d, roles }: { id: string; d: Row; roles: StaffRole[] | null }) {
  const config = d.config ?? {}; const days = config.paymentTermsEffective ?? 30;
  const after = config.payment_trigger === "batch_locked" ? "after the batch is locked" : "after a valid invoice";
  const ledgers: Row[] = d.ledgers ?? []; const repayments: Row[] = d.repayments ?? [];
  return <>
    <Box title="Payment settings" testId="acm-config" actions={<ActionForm label="Change settings" icon="ri-settings-4-line" testId="acm-config-edit" disabledWhy={needs(roles, "accountant", "ceo", "admin")}
      intro="RCTI for this agency needs the CEO, the global RCTI switch on and evidence. Leave the payment term blank to use the Business Rule (30 days)."
      fields={[{ key: "frequency", label: "Batching cycle", type: "select", initial: config.frequency ?? "monthly", options: Object.entries(FREQUENCY) },
        { key: "customDays", label: "Every N days (custom)", type: "number" }, { key: "paymentTermsDays", label: "Payment term in days", type: "number" },
        { key: "paymentTrigger", label: "Payment term starts after", type: "select", initial: config.payment_trigger ?? "invoice_validated", options: [["invoice_validated", "A valid invoice"], ["batch_locked", "The batch is locked"]] },
        { key: "invoiceMethod", label: "Invoices", type: "select", initial: config.invoice_method ?? "agency_invoice", options: [["agency_invoice", "The agency sends its invoice (default)"], ["rcti", "SLIT issues an RCTI (CEO)"]] },
        { key: "rctiEvidence", label: "RCTI agreement evidence" }, { key: "recoveryTerms", label: "Recovery terms note", type: "textarea" },
        { key: "effectiveFrom", label: "Effective from", type: "date", initial: melbourneToday() }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_config_save", { p_agency: id, p_data: { frequency: v.frequency, customDays: num(v.customDays), paymentTermsDays: num(v.paymentTermsDays), paymentTrigger: v.paymentTrigger,
        invoiceMethod: v.invoiceMethod, rctiEnabled: v.invoiceMethod === "rcti", rctiEvidence: str(v.rctiEvidence), recoveryTerms: str(v.recoveryTerms), currency: "AUD", effectiveFrom: str(v.effectiveFrom), reason: str(v.reason) } })} />}>
      <Details items={[["Batching cycle", FREQUENCY[config.frequency] ?? (config.frequency ? say(config.frequency) : "Monthly (default)")], ["Payment term", `${days} days ${after}`],
        ["Invoices", config.invoice_method === "rcti" ? "RCTI issued by SLIT" : "The agency sends its invoice"], ["Currency", say(config.currency ?? "aud")],
        ["Payment method", "Manual bank transfer"], ["Recovery terms", config.recovery_terms ?? "—"]]} />
    </Box>
    <Box title="Bank details" testId="acm-bank">
      <Grid rows={d.bank} empty="No bank details yet: the agency administrator adds them in the portal, then the Accountant verifies them by a call-back." cols={[
        { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "Account", render: (r) => `${r.bankName ?? ""} ••••${r.last4 ?? ""}` },
        { label: "Country", render: (r) => r.country ?? "—" }, { label: "Currency", render: (r) => say(r.currency ?? "aud") }, { label: "Requested", render: (r) => `${r.requestedBy ?? ""} ${day(r.requestedAt)}` },
        { label: "Verified", render: (r) => r.verifiedAt ? `${r.verifiedBy ?? ""} ${day(r.verifiedAt)}` : "" },
        { label: "", render: (r) => r.status === "pending" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Verify" variant="primary" testId="acm-bank-verify" disabledWhy={needs(roles, "accountant")}
          intro="Call the agency on a number already on file (not one given with the change) and confirm the account." fields={[{ key: "decision", label: "Decision", type: "select", options: [["verified", "Verified"], ["rejected", "Rejected"]] },
            { key: "evidence", label: "How it was confirmed (call-back, who, when)", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_bank_verify", { p_id: r.id, p_decision: v.decision, p_evidence: str(v.evidence) })} /></span> : null }]} />
    </Box>
    <Box title="Recovery and direct repayments" testId="acm-ledgers" actions={ledgers.length || repayments.length ? <Repayment id={id} roles={roles} /> : null}>
      {!ledgers.length && !repayments.length ? <Empty text="No negative balance and no direct repayment." action={<Repayment id={id} roles={roles} />} /> : <>
        <Grid rows={ledgers} empty="No negative balance." cols={[
          { label: "Variation", render: (r) => r.variationCode }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "Method", render: (r) => r.recovery_method ? RECOVERY[r.recovery_method] ?? say(r.recovery_method) : "—" },
          { label: "Basis", render: (r) => say(r.clawback_basis) }, { label: "Original", render: (r) => aud(r.original_total), className: "text-right" }, { label: "Outstanding", render: (r) => aud(r.outstanding), className: "text-right" },
          { label: "", render: (r) => r.status === "pending_review" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Decide recovery" variant="primary" testId="acm-recovery-review" disabledWhy={needs(roles, "ceo")}
            fields={[{ key: "method", label: "Recover by", type: "select", options: [["deduction", "Deduction from future commission"], ["direct_repayment", "Direct repayment"]] }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
            onRun={(v) => acmDo("acm_recovery_review", { p_ledger: r.id, p_method: v.method, p_reason: str(v.reason) })} /></span> : null }]} />
        <Grid rows={repayments} empty="No direct repayment recorded." cols={[
          { label: "Received", render: (r) => day(r.received_on) }, { label: "Amount", render: (r) => aud(r.amount), className: "text-right" }, { label: "Reference", render: (r) => r.bank_reference },
          { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> },
          { label: "", render: (r) => r.status === "pending" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Reconcile" disabledWhy={needs(roles, "accountant")} fields={[{ key: "note", label: "Matched with", required: true }]}
            onRun={(v) => acmDo("acm_repayment_reconcile", { p_id: r.id, p_note: str(v.note) })} /></span> : null }]} /></>}
    </Box>
  </>;
}
function Repayment({ id, roles }: { id: string; roles: StaffRole[] | null }) {
  return <ActionForm label="Record a direct repayment" disabledWhy={needs(roles, "accountant")} fields={[
    { key: "amount", label: "Amount (AUD)", type: "number", required: true }, { key: "reference", label: "Bank reference", required: true }, { key: "received", label: "Received on", type: "date", required: true },
    { key: "evidence", label: "Evidence (statement line, remittance)", required: true }]}
    onRun={(v) => acmDo("acm_repayment_record", { p_agency: id, p_amount: num(v.amount), p_reference: str(v.reference), p_received: str(v.received), p_evidence: str(v.evidence) })} />;
}

// ---------------------------------------------------------------------------------------------------------------- Portal visibility
const SWITCHES = [
  { key: "adminCourse", col: "admin_course", label: "Agency admin can see students' course progress" },
  { key: "adminPayment", col: "admin_payment", label: "Agency admin can see students' payments" },
  { key: "consultantCourse", col: "consultant_course", label: "Consultants can see their students' course progress" },
  { key: "consultantPayment", col: "consultant_payment", label: "Consultants can see their students' payments" },
  { key: "accountantPayment", col: "accountant_payment", label: "Agency accountant can see students' payments" },
] as const;

function VisibilityTab({ id, vis, roles }: { id: string; vis: Row; roles: StaffRole[] | null }) {
  const saved = Object.fromEntries(SWITCHES.map((s) => [s.key, Boolean(vis[s.col])])) as Record<string, boolean>;
  const [on, setOn] = useState(saved); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const blocked = needs(roles, "admin", "rto_manager", "ceo");
  const changed = SWITCHES.some((s) => on[s.key] !== saved[s.key]);
  const save = async () => {
    setBusy(true); setError("");
    try { await acmDo("acm_visibility_save", { p_agency: id, p_data: { ...on, reason: reason.trim() } }); setReason(""); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  return <Box title="What the agency's portal users can see" testId="acm-visibility">
    <p className="text-xs text-foreground-500">All off by default. A student's withdrawn information-sharing authorisation always wins over these switches.</p>
    <ul className="divide-y divide-background-200">{SWITCHES.map((s) => <li key={s.key} className="flex items-center justify-between gap-4 py-2.5" data-testid={`acm-visibility-${s.key}`}>
      <Toggle label={s.label} checked={on[s.key]} disabled={Boolean(blocked) || busy} onChange={(v) => setOn((o) => ({ ...o, [s.key]: v }))} />
      <span className="text-xs font-medium text-foreground-500">{on[s.key] ? "On" : "Off"}</span>
    </li>)}</ul>
    {blocked ? <p className="text-xs text-foreground-500">{blocked}</p> : null}
    {changed ? <div className="space-y-2"><Field label="Reason for the change"><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="acm-visibility-reason" /></Field>
      <ErrorBox text={error} />
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || !reason.trim()} title={reason.trim() ? undefined : "Give the reason first."} onClick={() => void save()} data-testid="acm-visibility-save">{busy ? "Saving…" : "Save changes"}</Button>
        <Button size="sm" variant="ghost" onClick={() => { setOn(saved); setReason(""); setError(""); }}>Cancel</Button></div></div> : null}
  </Box>;
}

// ---------------------------------------------------------------------------------------------------------------- Risk & compliance
const KINDS: [string, string][] = [["review", "Review"], ["complaint", "Complaint (restricted)"], ["incident", "Incident"], ["audit", "Audit"], ["training", "Training"], ["misconduct", "Misconduct"], ["corrective_action", "Corrective action"], ["declaration", "Declaration"], ["other", "Other"]];
function RiskTab({ id, d, roles, onReport }: { id: string; d: Row; roles: StaffRole[] | null; onReport?: OpenReport }) {
  const ind = (d.indicators ?? {}) as Row; const from = yearAgo();
  const tiles = [
    { label: "Applications (last 12 months)", n: Number(ind.applications12m ?? 0), value: ind.applications12m ?? 0, icon: "ri-file-list-3-line", testId: "acm-tile-applications", ...reportLink(id, onReport, "R05", "Student Application Status", from) },
    { label: "Withdrawn (last 12 months)", n: Number(ind.withdrawn12m ?? 0), value: ind.withdrawn12m ?? 0, icon: "ri-arrow-go-back-line", ...reportLink(id, onReport, "R06", "Application Conversion", from) },
    { label: "Rejected (last 12 months)", n: Number(ind.rejected12m ?? 0), value: ind.rejected12m ?? 0, icon: "ri-close-circle-line", ...reportLink(id, onReport, "R06", "Application Conversion", from) },
    { label: "Open disputes", n: Number(ind.openDisputes ?? 0), value: ind.openDisputes ?? 0, icon: "ri-error-warning-line", ...reportLink(id, onReport, "R11", "Commissionable Batch Register") },
    { label: "Open recovery", n: Number(ind.openRecovery ?? 0), value: aud(ind.openRecovery), icon: "ri-refund-2-line", ...reportLink(id, onReport, "R16", "Outstanding Negative Balances") },
    { label: "Open complaints", n: Number(ind.openComplaints ?? 0), value: ind.openComplaints ?? 0, icon: "ri-feedback-line", ...reportLink(id, onReport, "R22", "Agent Complaints and Investigations") },
  ].filter((t, i) => i === 0 || t.n !== 0).map(({ n: _n, ...t }) => t); // Applications always; the rest only when not 0
  const rate = <ActionForm label="Rate the risk" disabledWhy={needs(roles, "rto_manager", "ceo")} intro="A human decision: the numbers on the Overview inform it, they never set it." fields={[
    { key: "rating", label: "Rating", type: "select", options: [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["critical", "Critical"]] }, { key: "rationale", label: "Rationale", type: "textarea", required: true },
    { key: "next", label: "Next review", type: "date" }]} onRun={(v) => acmDo("acm_risk_rate", { p_agency: id, p_rating: v.rating, p_rationale: str(v.rationale), p_next: str(v.next) })} />;
  const add = <ActionForm label="Add to the compliance register" disabledWhy={needs(roles, "rto_manager", "ceo", "admin")} fields={[
    { key: "kind", label: "Kind", type: "select", options: KINDS }, { key: "title", label: "Title", required: true }, { key: "detail", label: "Detail", type: "textarea" },
    { key: "occurredOn", label: "Occurred on", type: "date" }, { key: "dueOn", label: "Due / next review", type: "date" }, { key: "owner", label: "Owner" }, { key: "evidence", label: "Evidence" }]}
    onRun={(v) => acmDo("acm_compliance_save", { p_data: { agencyId: id, kind: v.kind, title: str(v.title), detail: str(v.detail), occurredOn: str(v.occurredOn), dueOn: str(v.dueOn), owner: str(v.owner), evidence: str(v.evidence) } })} />;
  const risk: Row[] = d.risk ?? []; const compliance: Row[] = d.compliance ?? [];
  return <>
    <div data-testid="acm-risk-tiles"><StatTiles items={tiles} /></div>
    <Box title="Risk rating" testId="acm-risk" actions={risk.length ? rate : null}>
      {risk.length ? <Grid rows={risk} cols={[{ label: "Rating", render: (r) => <Pill map={RISK} value={r.rating} /> }, { label: "Rationale", render: (r) => r.rationale },
        { label: "By", render: (r) => `${r.decided_by_name ?? ""} ${day(r.decided_at)}` }, { label: "Next review", render: (r) => day(r.next_review_on) }]} />
        : <Empty text="Not rated yet." action={rate} />}
    </Box>
    <Box title="Compliance register" testId="acm-compliance" actions={compliance.length ? add : null}>
      {compliance.length ? <Grid rows={compliance} cols={[{ label: "Kind", render: (r) => say(r.kind) }, { label: "Title", render: (r) => r.restricted && !r.title ? "Restricted" : r.title },
        { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "Due", render: (r) => day(r.due_on) },
        { label: "", render: (r) => r.status === "open" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Close" disabledWhy={needs(roles, "rto_manager", "ceo", "admin")} fields={[{ key: "outcome", label: "Outcome", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_compliance_save", { p_data: { id: r.id, status: "closed", outcome: str(v.outcome) } })} /></span> : null }]} />
        : <Empty text="Nothing in the compliance register." action={add} />}
    </Box>
    <Box title="Change history (latest 100)" testId="acm-agency-audit">
      <Grid rows={d.audit} empty="No changes recorded yet." cols={[{ label: "When", render: (r) => day(r.at) }, { label: "Who", render: (r) => `${r.actor_name ?? "System"}${r.actor_role ? ` (${say(r.actor_role)})` : ""}` },
        { label: "What", render: (r) => say(r.action) }, { label: "Record", render: (r) => say(r.entity) }, { label: "Reason", render: (r) => r.reason ?? "" }]} />
    </Box>
  </>;
}

// ---------------------------------------------------------------------------------------------------------------- Users
function UsersTab({ id, d, roles }: { id: string; d: Row; roles: StaffRole[] | null }) {
  return <>
    <Box title="Agency users" testId="acm-agency-users">
      <Grid rows={d.users} empty="No portal users yet: the agency administrator or SLIT invites them from the agency portal (Users)." rowKey={(r) => r.profileId} cols={[
        { label: "Name", render: (r) => r.name }, { label: "Email", render: (r) => r.email }, { label: "Role", render: (r) => AGENCY_ROLE[r.role] ?? say(r.role) }, { label: "Status", render: (r) => say(r.status) }]} />
      <p className="text-xs text-foreground-500">Agency accountants see commission and payments only.</p>
    </Box>
    <Box title="Commission thread with the agency" actions={<ActionForm label="Start a thread" disabledWhy={needs(roles, "admin", "accountant", "rto_manager", "ceo")} fields={[
      { key: "topic", label: "Topic", type: "select", options: [["commission_general", "General"], ["commission_batch", "Batch"], ["commission_invoice", "Invoice"], ["commission_payment", "Payment"], ["agreement", "Agreement"], ["compliance", "Compliance"], ["bank_details", "Bank details"]] },
      { key: "subject", label: "Subject", required: true }, { key: "body", label: "Message", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_thread_create", { p_agency: id, p_topic: v.topic, p_subject: str(v.subject), p_body: str(v.body) })} done={() => <span className="text-xs text-emerald-700">Thread opened (Support tickets).</span>} />}>
      <p className="text-sm text-foreground-500">Threads are support tickets in the Commissions category; financial topics go only to the agency's administrator and accountant.</p>
    </Box>
  </>;
}
