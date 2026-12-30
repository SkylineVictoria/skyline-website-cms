// ACM-FR-01/02/06/08/11 (client 2026-12-10): agencies with their agreement versions, commission rate versions (CEO), tax profiles
// (Accountant), payment settings, portal visibility (SLIT-controlled, default OFF), bank details (verified independently), risk, compliance,
// recovery ledgers and direct repayments. The agency opens in a drawer over the list (?open=<agency id>).
// ACM-UI-CLEANUP (owner 2026-12-11): the drawer looks like the student / application drawers (header with badges, tabs, cards); a setup
// checklist replaces the empty boxes; the new-applications state is the one server check the application form uses (acm_agency_blocked_reason).
// ACM-AGREEMENTS-ESIGN (owner 2026-12-11): agreements come from e-signing (Send agreement / renewal for signature, through the business's
// onboarding), one version in force (older ones superseded), the CEO's temporary extension with its letter, uploads for outside agreements.
// ACM-DRAWER-SIMPLIFY (owner 2026-12-11, differs from ACM-001 FR-05-02 / FR-11-02: hidden here, data and reports R20-R23 kept): the GST choice
// is set with the rate (like the F04), no tax profile section or Accountant step, no Risk & compliance tab, "Users & logs" with the History.
// rule-policy: technical acm-ui 2026-12-11 owner (ACM-UI-CLEANUP): display and forms; every rule is checked by the acm_* functions.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { Badge, Button, Card, Field, PageHeader, SectionTabs, TextArea, Toggle } from "@/pages/admin/components/ui";
import AgentOnboardingPanel from "@/pages/admin/components/AgentOnboardingPanel";
import { getBusiness, uploadBusinessDocument, type BusinessDetail } from "@/pages/admin/lib/businessData";
import { signingAction } from "@/lib/signingApi";
import { useDataChanged } from "@/lib/liveData";
import { AGENCY_ROLE, AGREEMENT_STATUS, BATCH_STATUS, FREQUENCY, PAYMENT_STATUS, RECOVERY, TAX_TREATMENT, acmDo, aud, say } from "@/lib/acm";
import { ActionForm, Box, Details, Empty, ErrorBox, Grid, Pill, StatTiles, day, errText, melbourneToday, num, str, useAcm, type FieldSpec } from "./kit";
import { BatchPanel, BatchTable } from "./BatchesView";
import { needs, useRoles, type StaffRole } from "./roles";
import { COMMISSION_ON, commissionOnLabel } from "../../../../../supabase/functions/_shared/agent-onboarding";
import SearchableSelect from "@/components/ui/SearchableSelect";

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
      { label: "Commission rate", render: (r) => r.rate ? <><Pill map={SIMPLE} value={r.rate.status} /><span className="block text-xs text-foreground-500">v{r.rate.version}{r.rate.tuition != null ? ` · tuition ${r.rate.tuition}%` : ""}{r.tax && r.tax.status === "verified" ? ` · ${TAX_TREATMENT[r.tax.treatment] ?? say(r.tax.treatment)}` : ""}</span></> : "—" },
      { label: "Cycle", render: (r) => FREQUENCY[r.frequency] ?? (r.frequency ? say(r.frequency) : "Monthly (default)") },
      { label: "Not batched", render: (r) => aud(r.unbatched), className: "text-right" },
      { label: "Held", render: (r) => r.held || "", className: "text-right" },
      { label: "Outstanding", render: (r) => aud(r.outstanding), className: "text-right" },
      { label: "Negative balance", render: (r) => Number(r.negative) ? aud(r.negative) : "", className: "text-right" },
      { label: "Risk", render: (r) => r.risk ? <Pill map={RISK} value={r.risk} /> : "" },
    ]} />
    {open ? <Drawer title="Agency" onClose={() => setOpen(null)} testId="acm-agency-drawer"><AgencyPanel id={open} onReport={openReport} initialTab={params.get("tab")} renew={params.get("renew") === "1"} /></Drawer> : null}
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------- the forms (one place)
const recoveryOptions: [string, string][] = Object.entries(RECOVERY);
const SCOPES: [string, string][] = [["new", "New enrolments from the effective date"], ["existing", "Existing and new enrolments"], ["selected", "Selected enrolments only"]];
// An agreement signed outside Skyline: its signed copy is uploaded (kept with the business's documents) and the reason is kept on the version.
const agreementFields: FieldSpec[] = [
  { key: "file", label: "Signed copy (PDF, Word or image)", type: "file", required: true },
  { key: "signedAt", label: "Signed on", type: "date", required: true }, { key: "startDate", label: "Start date", type: "date", required: true },
  { key: "endDate", label: "End date", type: "date", required: true }, { key: "recoveryAuthority", label: "Recovery authority", type: "select", options: recoveryOptions, initial: "unclear" },
  { key: "recoveryClause", label: "Recovery clause (agreement reference)", hint: "Required for deduction / direct repayment / both." },
  { key: "note", label: brandText("Reason (why it was signed outside Skyline)"), type: "textarea", required: true, placeholder: "e.g. Signed on paper at the consultant fair on 12 Nov" },
  { key: "activate", label: "Active from its start date", type: "checkbox", initial: true }];
// rule-policy: technical acm-commission-on 2026-12-11 owner (INITIAL-FEES part 2): commission is on tuition only unless the agency agreement says "Tuition + non-tuition"
// (enrolment and material fees at the tuition %); other fees are never commissionable (database trigger acm_tuition_only).
const COMMISSION_ON_CHOICE: [string, string][] = COMMISSION_ON.map(([value, label]) => [value, label]);
// the agent agreement's (F04) GST answer, set with the rate by the CEO
const GST_CHOICE: [string, string][] = [["inclusive", "GST inclusive"], ["exclusive", "GST exclusive"], ["na", "Not GST registered"]];
const rateFields = (confirm: boolean, gst?: string | null, on?: string | null): FieldSpec[] => [
  { key: "effectiveFrom", label: "Effective from", type: "date", required: true, initial: melbourneToday() },
  { key: "scope", label: "Applies to", type: "select", options: SCOPES },
  { key: "tuition", label: "Commission %", type: "number", placeholder: "e.g. 35", required: true },
  { key: "commissionOn", label: "Commission on", type: "choice", options: COMMISSION_ON_CHOICE, required: true, initial: on ?? "tuition",
    hint: "As the agency agreement says (Item 4). Tuition + non-tuition: enrolment and material fees at the same %. Other fees are never commissionable." },
  { key: "gst", label: "Commission is", type: "choice", options: GST_CHOICE, required: true, initial: gst ?? "" },
  { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "evidence", label: "Evidence (agreement clause, email)" },
  { key: "confirmNow", label: "Confirm now (payable from its effective date)", type: "checkbox", initial: confirm }];
type StepProps = { label?: string; variant?: "primary" | "outline"; after?: string | null };
function AgreementNew({ id, roles, label = "Record an agreement version", variant = "outline", after }: { id: string; roles: StaffRole[] | null } & StepProps) {
  // AGREEMENT-PERIOD-RENEWAL (owner 2026-12-11): uploading is the exception, behind a small link; agreements are sent for e-signing.
  const [shown, setShown] = useState(false);
  if (!shown) return <button type="button" className="self-center text-xs text-primary-700 underline underline-offset-2 hover:text-primary-800" onClick={() => setShown(true)} data-testid="acm-agreement-upload-link">{brandText("Signed outside Skyline? Upload it instead")}</button>;
  return <ActionForm label={label} icon="ri-file-add-line" variant={variant} testId="acm-agreement-new" disabledWhy={after ?? needs(roles, "admin")} fields={agreementFields}
    intro={<p className="text-xs text-foreground-600">{brandText("For an agreement signed outside Skyline (on paper, by email). Agreements signed online are recorded by themselves when the P06 is signed.")}</p>}
    onRun={async (v) => {
      const doc = await uploadBusinessDocument(id, v.file as File, "agent_agreement", str(v.note) ?? "");
      return acmDo("acm_agreement_save", { p_agency: id, p_data: { signedAt: str(v.signedAt), startDate: str(v.startDate), endDate: str(v.endDate), recoveryAuthority: v.recoveryAuthority,
        recoveryClause: str(v.recoveryClause), businessDocumentId: doc.id, note: str(v.note), activate: Boolean(v.activate) } });
    }} />;
}

// ---------------------------------------------------------------------------------------------------------------- e-signing (ACM-AGREEMENTS-ESIGN)
type EsignStart = { dialog: "presend" | "agreement"; at: number } | null;
const OPEN_WORDS: Record<string, (o: Row) => string> = {
  draft: (o) => `Application prepared for ${o.agent?.name ?? "the agency admin"}, not sent yet.`,
  application_sent: (o) => o.combined ? `F04 application and P06 agreement sent ${day(o.createdAt)}: waiting for ${o.agent?.name ?? "the agency admin"} to sign.` : `F04 sent ${day(o.createdAt)}: waiting for the agency.`,
  application_signed: () => brandText("Signed by the agency: waiting for SLIT's review and approval."),
  references_pending: () => brandText("Signed by the agency: references and SLIT's review next."),
  references_received: () => brandText("References back: waiting for SLIT's review and approval."),
  correction_requested: () => "Correction requested: waiting for the agency to sign again.",
  resubmitted: () => brandText("Corrected and signed again: waiting for SLIT's review and approval."),
  references_approved: (o) => o.renewalOf ? `Renewal ready: send the next P06 to ${o.agent?.name ?? "the agency admin"}.` : "F04 approved: send the P06 agreement.",
  agreement_sent: (o) => o.renewalOf ? `Renewal sent ${day(o.request?.sentAt ?? o.createdAt)}, waiting for signature (${o.agent?.name ?? "the agency admin"}).` : `P06 sent: waiting for ${o.agent?.name ?? "the agency admin"} to sign.`,
};
/** AGREEMENT-PERIOD-RENEWAL: "Version 2: 01/01/2027 to 31/12/2028" of an open renewal. */
const periodWords = (o: Row) => (o.startDate && o.endDate ? `Version ${o.version ?? "?"}: ${day(o.startDate)} to ${day(o.endDate)}.` : "");
function RenewalProgress({ d, roles, onStart }: { d: Row; roles: StaffRole[] | null; onStart: (s: EsignStart) => void }) {
  const open = d.esign?.open as Row | null | undefined; const [busy, setBusy] = useState(""); const [note, setNote] = useState(""); const [error, setError] = useState("");
  if (!open?.renewalOf) return null;
  const why = needs(roles, "admin");
  const req = open.request as Row | null | undefined;
  const resend = async () => {
    setBusy("resend"); setError(""); setNote("");
    try { await signingAction({ action: "resend", id: req!.id, recipientId: req!.recipientId }); setNote(`Link sent again to ${open.agent?.email ?? "the agency admin"}.`); } catch (e) { setError(errText(e)); } finally { setBusy(""); }
  };
  return <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="acm-renewal-progress">
    {open.stage === "references_approved" ? <Button size="sm" icon="ri-quill-pen-line" disabled={Boolean(why)} title={why ?? undefined} onClick={() => onStart({ dialog: "agreement", at: Date.now() })} data-testid="acm-renewal-continue">Set the period and send</Button> : null}
    {open.stage === "agreement_sent" && req?.recipientId ? <Button size="sm" variant="outline" icon="ri-mail-send-line" disabled={Boolean(why) || busy === "resend"} title={why ?? undefined} onClick={() => void resend()} data-testid="acm-renewal-resend">{busy === "resend" ? "Sending…" : "Resend"}</Button> : null}
    <ActionForm label="Cancel" icon="ri-close-circle-line" testId="acm-renewal-cancel" disabledWhy={why} confirmLabel="Cancel the renewal"
      intro={<p className="text-xs text-foreground-600">The renewal's signing link stops working and the agreement goes back to its current state. The reason is kept in the history.</p>}
      fields={[{ key: "reason", label: "Reason", type: "textarea", required: true, placeholder: "e.g. Wrong period: sending again" }]}
      onRun={(v) => acmDo("acm_onboarding_cancel", { p_onboarding: open.id, p_reason: str(v.reason) })} />
    {note ? <span className="text-xs text-emerald-700">{note}</span> : null}
    {error ? <span role="alert" className="text-xs text-red-700">{error}</span> : null}
  </div>;
}
/** What the main e-signing action is for this agency now: send the agreement (F04 + P06), send the renewal (P06), follow the open one, or none. */
function esignPlan(d: Row, cur: Row | undefined): { kind: "send" | "renew" | "open" | "none"; why: string | null } {
  const admin = d.esign?.admin as Row | null | undefined;
  if (d.esign?.open) return { kind: "open", why: null };
  // AGREEMENT-PERIOD-RENEWAL (owner 2026-12-11): the renewal is the main action while a version is in force, unless its signed renewal waits to start
  const renewed = cur && (d.agreements as Row[] | undefined ?? []).some((a) => a.version > cur.version && a.status === "active" && a.start_date && a.start_date > melbourneToday());
  if (cur && renewed) return { kind: "none", why: null };
  if (cur && ["active", "expiring", "expired", "renewal"].includes(cur.status)) return { kind: "renew", why: admin?.status === "Active" ? null : "The renewal is signed by the agency admin: add or activate one on the agency first." };
  if (!cur) return { kind: "send", why: admin ? null : "Add the agency admin (point of contact) on the agency first: they sign the agreement." };
  return { kind: "none", why: null };
}
function SendForSignature({ id, d, cur, roles, onStart, variant = "primary", after, auto = false }: { id: string; d: Row; cur: Row | undefined; roles: StaffRole[] | null; onStart: (s: EsignStart) => void; auto?: boolean } & StepProps) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const plan = esignPlan(d, cur);
  // the reminder email's "Send renewal" button opens the agency with ?renew=1: the renewal is prepared and its send step opened once
  const [autoDone, setAutoDone] = useState(false);
  useEffect(() => {
    if (!auto || autoDone) return;
    setAutoDone(true);
    if (plan.kind === "open" && d.esign?.open?.renewalOf && d.esign.open.stage === "references_approved") onStart({ dialog: "agreement", at: Date.now() });
    else if (plan.kind === "renew" && !plan.why && !needs(roles, "admin")) void (async () => { try { await acmDo("acm_agreement_renewal_start", { p_agency: id }); onStart({ dialog: "agreement", at: Date.now() }); } catch (e) { setError(errText(e)); } })();
  }, [auto, autoDone, plan.kind, plan.why, d.esign, roles, id, onStart]);
  if (plan.kind === "none") return null;
  if (plan.kind === "open") return d.esign?.open?.renewalOf ? null : <Button size="sm" variant="outline" icon="ri-time-line" onClick={() => onStart(null)} data-testid="acm-esign-progress">See progress</Button>;
  const why = after ?? needs(roles, "admin") ?? plan.why;
  const go = async () => {
    if (plan.kind === "send") { onStart({ dialog: "presend", at: Date.now() }); return; }
    setBusy(true); setError("");
    try { await acmDo("acm_agreement_renewal_start", { p_agency: id }); onStart({ dialog: "agreement", at: Date.now() }); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  return <span className="inline-flex flex-col gap-1">
    <Button size="sm" variant={variant} icon="ri-quill-pen-line" disabled={busy || Boolean(why)} title={why ?? undefined} onClick={() => void go()} data-testid="acm-esign-send">
      {busy ? "Preparing…" : plan.kind === "renew" ? "Send renewal for signature" : "Send agreement for signature"}</Button>
    {why ? <span className="max-w-xs text-xs text-foreground-500">{why}</span> : null}
    {error ? <span role="alert" className="max-w-xs text-xs text-red-700">{error}</span> : null}
  </span>;
}
/** The CEO's temporary extension (ACM-FR-01-02): applied on approval; the "Agreement extension letter" goes to the CEO, then the agency admin. */
async function sendExtensionLetter(d: Row, cur: Row, until: string, reason: string) {
  const admin = d.esign?.admin as Row; const me = d.me as Row;
  const values: Record<string, string> = {
    "letter.date": day(melbourneToday()), "agency.name": String(d.agency?.name ?? ""), "agency.admin_name": String(admin.name), "agency.admin_email": String(admin.email),
    "agreement.version": String(cur.version), "agreement.start_date": day(cur.start_date), "agreement.end_date": day(cur.end_date),
    "extension.until": day(until), "extension.reason": reason, "extension.approved_by": String(me.name ?? me.email),
  };
  const created = await signingAction<{ id: string }>({ action: "create", templateId: d.letterTemplateId, subjectType: "agency", subjectId: d.agency?.id, values,
    recipients: [{ name: me.name || me.email, email: me.email, role: "ceo", label: brandText("CEO (SLIT)"), order: 1, required: true },
      { name: admin.name, email: admin.email, role: "agency_admin", label: "Agency admin", order: 2, required: true }] });
  await signingAction({ action: "send", id: created.id });
  return acmDo("acm_agreement_extension_letter", { p_id: cur.id, p_request: created.id });
}
function extensionWhy(d: Row, roles: StaffRole[] | null): string | null {
  return needs(roles, "ceo") ?? (!d.letterTemplateId ? "The Agreement extension letter template is missing (Signing › Templates)." : !d.esign?.admin?.email ? "Add the agency admin first: the letter goes to them."
    : !d.me?.email ? "Your CMS user has no email address for the letter." : null);
}
function TemporaryExtension({ d, cur, roles }: { d: Row; cur: Row; roles: StaffRole[] | null }) {
  return <ActionForm label="Temporary extension (CEO)" icon="ri-calendar-schedule-line" testId="acm-extension" disabledWhy={extensionWhy(d, roles)}
    intro={<p className="text-xs text-foreground-600">{brandText("The end date moves when you approve. The Agreement extension letter (SLIT letterhead) is sent for signature: you sign first, then")} {d.esign?.admin?.name ?? "the agency admin"} acknowledges it.</p>}
    fields={[{ key: "until", label: "New end date", type: "date", required: true }, { key: "reason", label: "Reason", type: "textarea", required: true, placeholder: "e.g. Renewal P06 sent on 11/12/2026, waiting for the agency's signature" },
      { key: "evidence", label: "Evidence", required: true, placeholder: "e.g. CEO email of 11/12/2026" }]}
    confirmLabel="Approve and send the letter"
    onRun={async (v) => { await acmDo("acm_agreement_extend", { p_id: cur.id, p_until: str(v.until), p_reason: str(v.reason), p_evidence: str(v.evidence) }); return sendExtensionLetter(d, cur, String(v.until), String(str(v.reason) ?? "")); }} />;
}
/** The business's onboarding (where the F04 / P06 are sent, resent, reviewed and cancelled), loaded for administrators. */
function useBusiness(id: string, enabled: boolean) {
  const [data, setData] = useState<BusinessDetail | null>(null); const [error, setError] = useState("");
  const load = useCallback(async () => { if (!enabled) return; try { setData(await getBusiness(id)); setError(""); } catch (e) { setError(errText(e)); } }, [id, enabled]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  return { data, error, reload: load };
}
function RateNew({ id, roles, label = "New rate version", confirm = false, variant = "outline", after, gst, on }: { id: string; roles: StaffRole[] | null; confirm?: boolean; gst?: string | null; on?: string | null } & StepProps) {
  return <ActionForm label={label} icon="ri-percent-line" variant={variant} testId="acm-rate-new" disabledWhy={after ?? needs(roles, "ceo")} fields={rateFields(confirm, gst, on)}
    intro={<p className="text-xs text-foreground-600">The commission %, what it is on and the GST choice are saved together as one rate version. Withholding for overseas agencies: pending the accounting firm.</p>}
    onRun={(v) => acmDo("acm_rate_save", { p_agency: id, p_data: { effectiveFrom: str(v.effectiveFrom), scope: v.scope, reason: str(v.reason), evidence: str(v.evidence), confirm: Boolean(v.confirmNow), gst: v.gst, commissionOn: v.commissionOn,
      categories: { tuition: { enabled: num(v.tuition) != null, percent: num(v.tuition) ?? 0 } } } })} />;
}
function RateConfirm({ rate, roles, label = "Confirm", variant = "primary", after }: { rate: Row; roles: StaffRole[] | null } & StepProps) {
  return <ActionForm label={label} variant={variant} testId="acm-rate-confirm" disabledWhy={after ?? needs(roles, "ceo")} fields={[
    { key: "scope", label: "Applies to", type: "select", initial: rate.scope, options: SCOPES }, { key: "selected", label: "Selected enrolment ids (comma separated)" }]}
    onRun={(v) => acmDo("acm_rate_confirm", { p_id: rate.id, p_scope: v.scope, p_selected: String(v.selected ?? "").split(",").map((s) => s.trim()).filter(Boolean) })} />;
}
// ---------------------------------------------------------------------------------------------------------------- the drawer
const TABS = [
  { id: "overview", label: "Overview", icon: "ri-dashboard-3-line" }, { id: "agreement", label: "Agreement", icon: "ri-file-paper-2-line" },
  { id: "rates", label: "Commission rate", icon: "ri-percent-line" }, { id: "payments", label: "Payments", icon: "ri-bank-card-line" },
  { id: "visibility", label: "Portal visibility", icon: "ri-eye-line" }, { id: "users", label: "Users & logs", icon: "ri-team-line" },
];
const IN_FORCE = ["active", "expiring", "renewal"];
const yearAgo = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" }); };

function agreementBadge(cur: Row | undefined): { label: string; tone: Tone } {
  if (!cur) return { label: "No agreement", tone: "muted" };
  const until = day(cur.extension_until ?? cur.end_date);
  switch (cur.status) {
    case "active": return { label: `Agreement active until ${until}`, tone: "success" };
    case "expiring": return { label: `Agreement expiring ${until}`, tone: "warn" };
    case "renewal": return { label: `Renewal in progress, ends ${until}`, tone: "accent" };
    case "expired": return { label: `Agreement expired ${until}`, tone: "secondary" };
    default: return { label: `Agreement ${(AGREEMENT_STATUS[cur.status]?.label ?? say(cur.status)).toLowerCase()}`, tone: AGREEMENT_STATUS[cur.status]?.tone ?? "muted" };
  }
}

export function AgencyPanel({ id, onReport, initialTab = null, renew = false }: { id: string; onReport?: OpenReport; initialTab?: string | null; renew?: boolean }) {
  const roles = useRoles();
  const [tab, setTab] = useState(() => (initialTab && TABS.some((t) => t.id === initialTab) ? initialTab : "overview"));
  // ACM-AGREEMENTS-ESIGN: Send agreement / renewal for signature opens the Agreement tab with the onboarding's own dialog
  const [esignStart, setEsignStart] = useState<EsignStart>(null);
  const startEsign = (s: EsignStart) => { setTab("agreement"); setEsignStart(s); };
  const q = useAcm<Row>("acm_admin_agency", { p_agency: id });
  const d = q.data;
  if (!d) return <div className="py-4"><ErrorBox text={q.error} />{q.error ? null : <p className="text-sm text-foreground-500">Loading…</p>}</div>;
  const ag = d.agency ?? {}; const agreements: Row[] = d.agreements ?? [];
  // the version in force (one at a time): not simply the newest, which may be a draft or start later
  const cur = agreements.find((a) => a.id === d.currentId);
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
      {tab === "overview" ? <Overview id={id} d={d} roles={roles} onReport={onReport} onTab={setTab} onStart={startEsign} />
        : tab === "agreement" ? <AgreementTab id={id} d={d} roles={roles} start={esignStart} onStart={startEsign} renew={renew} />
        : tab === "rates" ? <RatesTab id={id} d={d} roles={roles} />
        : tab === "payments" ? <PaymentsTab id={id} d={d} roles={roles} />
        : tab === "visibility" ? <VisibilityTab key={JSON.stringify(d.visibility ?? {})} id={id} vis={d.visibility ?? {}} roles={roles} />
        : <UsersTab id={id} d={d} roles={roles} />}
    </div>
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------- Overview
const reportLink = (id: string, onReport: OpenReport | undefined, code: string, title: string, from?: string) =>
  onReport ? { onOpen: () => onReport(code, { agency: id, ...(from ? { from } : {}) }), title: `Open ${code} ${title} for this agency` } : {};

function Overview({ id, d, roles, onReport, onTab, onStart }: { id: string; d: Row; roles: StaffRole[] | null; onReport?: OpenReport; onTab: (t: string) => void; onStart: (s: EsignStart) => void }) {
  const money = useAcm<Row>("acm_agency_money", { p_agency: id });
  const batches = useAcm<Row[]>("acm_batches_list", { p_filters: { agencyId: id, status: "" } });
  const [batch, setBatch] = useState<string | null>(null);
  const m = money.data ?? {}; const last = m.lastBatch as Row | null | undefined;
  return <>
    <Checklist id={id} d={d} roles={roles} onTab={onTab} onStart={onStart} />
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

/** The GST choice of a rate version: its own (set with the rate), else the agency's verified tax profile (older rates). */
const gstOf = (d: Row, r: Row | undefined): string | null => r?.gst_treatment ?? ((d.tax ?? []) as Row[]).find((t) => t.status === "verified" && !t.effective_to)?.treatment ?? null;
const rateWords = (r: Row, gst: string | null) => [r.categories?.tuition?.enabled ? `${r.categories.tuition.percent}% on ${r.commission_on === "tuition_non_tuition" ? "tuition, enrolment and material fees" : "tuition"}` : "No tuition %", gst ? TAX_TREATMENT[gst] ?? say(gst) : "GST not chosen"].join(", ");
/** What is still missing before this agency's commission is payable: the signed agreement and the CEO's rate with its GST choice. */
function Checklist({ id, d, roles, onTab, onStart }: { id: string; d: Row; roles: StaffRole[] | null; onTab: (t: string) => void; onStart: (s: EsignStart) => void }) {
  const cur: Row | undefined = (d.agreements ?? []).find((a: Row) => a.id === d.currentId); const rates: Row[] = d.rates ?? [];
  const rate = rates.find((r) => r.status === "confirmed"); const draftRate = rates.find((r) => r.status === "draft");
  const gst = gstOf(d, rate);
  // step 2 is done when a confirmed rate has its GST choice (set with the rate, or an older verified tax profile)
  const done = [Boolean(cur && IN_FORCE.includes(cur.status)), Boolean(rate && gst)];
  const next = done.indexOf(false);
  if (next < 0) return null;
  // the next step is the one orange button; a later step is greyed until the one before it is done
  const look = (i: number): StepProps => (i === next ? { variant: "primary", after: null } : { variant: "outline", after: `After step ${i}` });
  const steps: { label: string; done: boolean; detail: ReactNode; action: ReactNode }[] = [
    // step 1 is the Agreement tab's own button (owner 2026-12-11): send the agreement (or its renewal) for signature; an open one shows its progress
    { label: "Signed agreement (P06)", done: done[0],
      detail: d.esign?.open ? (OPEN_WORDS[d.esign.open.stage]?.(d.esign.open) ?? null) : cur ? `v${cur.version}, ${agreementBadge(cur).label.toLowerCase()}` : null,
      action: esignPlan(d, cur).kind === "none" ? <AgreementNew id={id} roles={roles} {...look(0)} /> : <SendForSignature id={id} d={d} cur={cur} roles={roles} onStart={onStart} {...look(0)} /> },
    { label: "CEO confirms the rate (with GST)", done: done[1], detail: rate ? `v${rate.version}, ${rateWords(rate, gst)}` : draftRate ? `Draft v${draftRate.version}: ${rateWords(draftRate, gstOf(d, draftRate))}` : null,
      action: draftRate && draftRate.gst_treatment ? <RateConfirm rate={draftRate} roles={roles} label="Confirm the rate" {...look(1)} />
        : <RateNew id={id} roles={roles} label="Set the rate" confirm gst={gst} {...look(1)} /> },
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
    <p className="mt-3 text-xs text-foreground-500">Until both are done, this agency's commission is held. <button type="button" className="cursor-pointer underline" onClick={() => onTab("rates")}>See the commission rate</button></p>
  </Card></div>;
}

// ---------------------------------------------------------------------------------------------------------------- Agreement
const SIGNER_STATE: Record<string, string> = { pending: "waiting for their turn", sent: "invited", viewed: "opened", signed: "signed", declined: "declined" };
const sourceWords = (r: Row) => r.onboarding_id ? (r.renewal ? "Renewal P06 (signed online)" : "Signed P06 (signed online)") : r.business_document_id ? "Uploaded signed copy" : brandText("Recorded by SLIT");

function AgreementTab({ id, d, roles, start, onStart, renew = false }: { id: string; d: Row; roles: StaffRole[] | null; start: EsignStart; onStart: (s: EsignStart) => void; renew?: boolean }) {
  const agreements: Row[] = d.agreements ?? [];
  const current = agreements.find((a) => a.id === d.currentId);
  // a signed renewal that has not started yet: the current version stays in force until then, then it is superseded
  const next = current ? agreements.filter((a) => a.version > current.version && a.status === "active" && a.start_date && a.start_date > melbourneToday()).sort((a, b) => a.version - b.version)[0] : undefined;
  const admin = d.esign?.admin as Row | null | undefined; const open = d.esign?.open as Row | null | undefined;
  const isAdmin = !needs(roles, "admin");
  const business = useBusiness(id, isAdmin);
  const renewable = current && ["expiring", "expired", "renewal"].includes(current.status);
  const status = open ? [OPEN_WORDS[open.stage]?.(open) ?? say(open.stage), open.renewalOf ? periodWords(open) : ""].filter(Boolean).join(" ")
    : current && next ? `Renewed: version ${next.version} is signed and starts on ${day(next.start_date)} (to ${day(next.end_date)}). Version ${current.version} stays in force until then and is superseded on that day.`
    : !current ? brandText("No signed agreement. Send it for signature: the agency admin signs the F04 application and the P06 agreement once, SLIT approves, and the version is then recorded by itself (new applications un-pause).")
    : current.status === "expired" ? `Agreement expired on ${day(current.extension_until ?? current.end_date)}: renewal not signed. New applications are paused until it is signed; send the renewal for signature.`
    : current.status === "expiring" ? `Version ${current.version} ends on ${day(current.extension_until ?? current.end_date)}: send the renewal for signature.`
    : current.status === "renewal" ? `Version ${current.version} ends on ${day(current.extension_until ?? current.end_date)}; its renewal is out for signature.`
    : `Version ${current.version} is in force until ${day(current.extension_until ?? current.end_date)}.`;
  return <>
    <Box title="Agreement for signature" testId="acm-esign" actions={<div className="flex flex-wrap items-start gap-2">
      <SendForSignature id={id} d={d} cur={current} roles={roles} onStart={onStart} auto={renew} />
      {renewable && current ? <TemporaryExtension d={d} cur={current} roles={roles} /> : null}
      <AgreementNew id={id} roles={roles} />
    </div>}>
      <p className="text-sm text-foreground-800" data-testid="acm-esign-status">{status}</p>
      <RenewalProgress d={d} roles={roles} onStart={onStart} />
      <p className="mt-1 text-xs text-foreground-500" data-testid="acm-esign-admin">{admin
        ? `Agency admin: ${admin.name} (${admin.email}), ${admin.login ? "signs in to the agency portal" : "no agency portal login yet (they get one when the agreement is signed)"}.`
        : "No agency admin on this agency yet: add the point of contact on the agency before sending."}</p>
      {!isAdmin ? <p className="mt-2 text-xs text-foreground-500">A CMS administrator sends agreements for signature.</p> : null}
    </Box>
    {isAdmin ? business.data ? <AgentOnboardingPanel business={business.data} onChanged={business.reload} start={start} embedded />
      : <ErrorBox text={business.error} /> : null}
    <Box title="Agreement versions" testId="acm-agreements">
      {agreements.length ? <Grid rows={agreements} cols={[
        { label: "Version", render: (r) => <>v{r.version}{r.id === d.currentId ? <span className="block text-xs text-foreground-500">In force</span> : null}</> },
        { label: "Status", render: (r) => <><Pill map={AGREEMENT_STATUS} value={r.status} />{r.status === "superseded" && r.supersededVersion ? <span className="block text-xs text-foreground-500">by v{r.supersededVersion}</span> : null}
          {r.status === "draft" && r.status_reason ? <span className="block max-w-xs text-xs text-foreground-500">{r.status_reason}</span> : null}</> },
        { label: "Signed", render: (r) => day(r.signed_at) },
        { label: "Start", render: (r) => <>{day(r.start_date)}{r.status === "active" && r.id !== d.currentId && r.start_date > melbourneToday() ? <span className="block text-xs text-foreground-500">Starts then (renewal)</span> : null}</> },
        { label: "End", render: (r) => r.extension_until ? <>Extended to {day(r.extension_until)} (CEO)<span className="block text-xs text-foreground-500">signed end {day(r.end_date)}</span></> : day(r.end_date) },
        { label: "Recovery", render: (r) => <>{RECOVERY[r.recovery_authority] ?? say(r.recovery_authority)}{r.recovery_clause ? <span className="block text-xs text-foreground-500">{r.recovery_clause}</span> : null}</> },
        { label: "Source", render: (r) => sourceWords(r) }]} />
        : <Empty text={brandText("No agreement version yet: it is recorded when the P06 is signed (or when an agreement signed outside Skyline is uploaded).")} />}
      {current?.extension_until ? <ExtensionLine d={d} cur={current} roles={roles} /> : null}
      {current ? <div className="flex flex-wrap gap-2">
        <ActionForm label="Change status" testId="acm-agreement-status" disabledWhy={needs(roles, "admin", "rto_manager", "ceo")} fields={[
          { key: "status", label: "Status", type: "select", options: [["suspended", "Suspended"], ["terminated", "Terminated (final)"], ["active", "Active"]] }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_agreement_status_set", { p_id: current.id, p_status: v.status, p_reason: str(v.reason) })} />
        {/* the recovery authority of a P06 signed online comes from the P06 (Business Rule acm.p06_recovery_authority); set it here only for outside agreements */}
        {current.onboarding_id ? <span className="self-center text-xs text-foreground-500" data-testid="acm-recovery-from-p06">Recovery authority from the signed P06.</span>
          : <ActionForm label="Set recovery authority" testId="acm-recovery-set" disabledWhy={needs(roles, "admin", "ceo")} fields={[
            { key: "authority", label: "Recovery authority", type: "select", options: recoveryOptions, initial: current.recovery_authority }, { key: "clause", label: "Agreement clause", hint: "Required unless Unclear." }]}
            onRun={(v) => acmDo("acm_agreement_recovery_set", { p_id: current.id, p_authority: v.authority, p_clause: str(v.clause) })} />}
      </div> : null}
    </Box>
  </>;
}

/** "Extended to <date> (CEO)" with the extension letter's signatures; the CEO sends it again if it could not be sent with the approval. */
function ExtensionLine({ d, cur, roles }: { d: Row; cur: Row; roles: StaffRole[] | null }) {
  const letter = cur.extensionLetter as Row | null;
  return <div className="rounded-md border border-background-200 bg-background-50 p-3 text-sm" data-testid="acm-extension-line">
    <p><b>Extended to {day(cur.extension_until)} (CEO{cur.extension_by_name ? `, ${cur.extension_by_name}` : ""})</b>{cur.extension_reason ? ` · ${cur.extension_reason}` : ""}</p>
    {letter ? <p className="mt-1 text-xs text-foreground-600" data-testid="acm-extension-letter">Extension letter {letter.reference ?? ""}: {(letter.signers as Row[] ?? []).map((s) => `${s.role === "ceo" ? "CEO" : "agency admin"} ${SIGNER_STATE[s.state] ?? say(s.state)}`).join(", ")}.</p>
      : <div className="mt-2"><ActionForm label="Send the extension letter" icon="ri-mail-send-line" testId="acm-extension-letter-send" disabledWhy={extensionWhy(d, roles)}
          onRun={() => sendExtensionLetter(d, cur, String(cur.extension_until), String(cur.extension_reason ?? ""))} /></div>}
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------- Rates & tax
function RatesTab({ id, d, roles }: { id: string; d: Row; roles: StaffRole[] | null }) {
  const rates: Row[] = d.rates ?? [];
  const current = rates.find((r) => r.status === "confirmed");
  return <Box title="Commission rate (CEO)" testId="acm-rates" actions={rates.length ? <RateNew id={id} roles={roles} gst={gstOf(d, current)} on={current?.commission_on} /> : null}>
    <p className="text-xs text-foreground-500">Commission is on tuition only, or on tuition, enrolment and material fees when the agency agreement says "Tuition + non-tuition"; other fees (library, custom, late, reassessment) are never commissionable. The GST choice is set with the rate, as in the agent agreement (F04).</p>
    {rates.length ? <Grid rows={rates} cols={[
      { label: "Version", render: (r) => `v${r.version}` }, { label: "Status", render: (r) => <Pill map={SIMPLE} value={r.status} /> }, { label: "From", render: (r) => day(r.effective_from) },
      { label: "Applies to", render: (r) => say(r.scope) }, { label: "Commission", render: (r) => r.categories?.tuition?.enabled ? `${r.categories.tuition.percent}%` : "—" },
      { label: "On", render: (r) => <span data-testid="acm-rate-commission-on">{commissionOnLabel(r.commission_on)}</span> },
      { label: "GST", render: (r) => { const g = gstOf(d, r); return g ? TAX_TREATMENT[g] ?? say(g) : <span className="text-xs text-foreground-500">Not chosen</span>; } },
      { label: "Source", render: (r) => say(r.source) },
      { label: "", render: (r) => r.status === "draft" ? <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
        {r.gst_treatment ? <RateConfirm rate={r} roles={roles} /> : <RateNew id={id} roles={roles} label="Set with GST" gst={gstOf(d, r)} on={r.commission_on} confirm />}
        <ActionForm label="Withdraw" disabledWhy={needs(roles, "ceo")} fields={[{ key: "reason", label: "Reason", required: true }]} onRun={(v) => acmDo("acm_rate_withdraw", { p_id: r.id, p_reason: str(v.reason) })} />
      </span> : null }]} />
      : <Empty text="No rate yet: commission is held until the CEO confirms one." action={<RateNew id={id} roles={roles} label="Set and confirm the rate" confirm variant="primary" />} />}
    <p className="text-xs text-foreground-500" data-testid="acm-withholding-note">Withholding for overseas agencies: pending the accounting firm.</p>
  </Box>;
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
        { key: "invoiceMethod", label: "Invoices", type: "select", initial: config.invoice_method ?? "agency_invoice", options: [["agency_invoice", "The agency sends its invoice (default)"], ["rcti", brandText("SLIT issues an RCTI (CEO)")]] },
        { key: "rctiEvidence", label: "RCTI agreement evidence" }, { key: "recoveryTerms", label: "Recovery terms note", type: "textarea" },
        { key: "effectiveFrom", label: "Effective from", type: "date", initial: melbourneToday() }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_config_save", { p_agency: id, p_data: { frequency: v.frequency, customDays: num(v.customDays), paymentTermsDays: num(v.paymentTermsDays), paymentTrigger: v.paymentTrigger,
        invoiceMethod: v.invoiceMethod, rctiEnabled: v.invoiceMethod === "rcti", rctiEvidence: str(v.rctiEvidence), recoveryTerms: str(v.recoveryTerms), currency: "AUD", effectiveFrom: str(v.effectiveFrom), reason: str(v.reason) } })} />}>
      <Details items={[["Batching cycle", FREQUENCY[config.frequency] ?? (config.frequency ? say(config.frequency) : "Monthly (default)")], ["Payment term", `${days} days ${after}`],
        ["Invoices", config.invoice_method === "rcti" ? brandText("RCTI issued by SLIT") : "The agency sends its invoice"], ["Currency", say(config.currency ?? "aud")],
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
// ---------------------------------------------------------------------------------------------------------------- Users
const HISTORY_TYPES: [string, string][] = [["", "All"], ["agreement", "Agreement"], ["rate", "Rate and GST"], ["visibility", "Visibility"], ["pause", "Pauses"], ["batch", "Batches and payments"], ["commission", "Commission on / off"], ["other", "Other"]];
const HISTORY_WORDS: Record<string, string> = {
  agreement_seeded: "Agreement version created from the signed P06", agreement_saved: "Agreement version recorded", agreement_activated: "Agreement version activated",
  agreement_superseded: "Agreement version superseded", agreement_not_in_force: "Agreement version set not in force", agreement_extended: "Temporary extension (CEO)",
  agreement_extension_letter: "Extension letter sent", agreement_renewal_started: "Renewal started", agreement_renewal_cancelled: "Renewal cancelled",
  agreement_recovery_set: "Recovery authority set", agreement_suspended: "Agreement suspended", agreement_terminated: "Agreement terminated", agreement_active: "Agreement reinstated",
  rate_saved: "Rate version saved", rate_confirmed: "Rate confirmed (CEO)", rate_withdrawn: "Rate withdrawn", tax_saved: "GST profile saved", tax_verified: "GST choice in force",
  visibility_changed: "Portal visibility changed", business_activated: "Agency set Active", business_deactivated: "Agency set Inactive (paused)",
  commission_on: "Commission turned on (payment plan)", commission_off: "Commission turned off (payment plan)", eligibility_set: "Commission eligibility set (before payment plans)",
  batch_locked: "Batch approved and locked", batch_submitted: "Batch sent for approval", batch_generated: "Batch generated", batch_disputed: "Batch disputed", batch_cancelled: "Batch cancelled",
};
const historyWhat = (r: Row) => { const x = (r.detail ?? {}) as Row; return [x.version ? `v${x.version}` : null, x.status ? say(x.status) : null, x.gst ? TAX_TREATMENT[x.gst] ?? say(x.gst) : null,
  x.from ? `from ${day(x.from)}` : null, x.end ? `to ${day(x.end)}` : null, x.name ?? null,
  // COMMISSION-IN-PLANS: the student, the plan and the instalments a commission switch change covered
  x.student ?? null, x.plan ?? null, Array.isArray(x.instalments) && x.instalments.length ? `instalment${x.instalments.length === 1 ? "" : "s"} ${x.instalments.map((i: Row) => i.seq).join(", ")}` : null,
  r.action === "commission_on" || r.action === "commission_off" ? (x.scope === "later" ? "this and all later" : x.scope === "unbatched" ? "all unbatched" : "this instalment only") : null].filter(Boolean).join(" · "); };
function HistoryBox({ id }: { id: string }) {
  const [type, setType] = useState("");
  const q = useAcm<Row[]>("acm_agency_history", { p_agency: id, p_type: type || null });
  return <Box title="History" testId="acm-agency-history" actions={<label className="flex items-center gap-2 text-sm text-foreground-700">Show
    <SearchableSelect className="rounded-md border border-background-300 bg-white px-2 py-1 text-sm" value={type} onChange={(e) => setType(e.target.value)} data-testid="acm-history-type">
      {HISTORY_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</SearchableSelect></label>}>
    <ErrorBox text={q.error} />
    <Grid rows={q.data} empty="Nothing recorded yet." rowKey={(r) => `${r.at}-${r.action}`} cols={[
      { label: "When", render: (r) => day(r.at) }, { label: "Who", render: (r) => <>{r.who}{r.role ? <span className="block text-xs text-foreground-500">{String(r.role).split(",").map(say).join(", ")}</span> : null}</> },
      { label: "What changed", render: (r) => <>{HISTORY_WORDS[r.action] ?? say(r.action)}{historyWhat(r) ? <span className="block text-xs text-foreground-500">{historyWhat(r)}</span> : null}</> },
      { label: "Reason", render: (r) => r.reason ? <span className="text-xs">{r.reason}</span> : "" }]} />
  </Box>;
}

function UsersTab({ id, d, roles }: { id: string; d: Row; roles: StaffRole[] | null }) {
  return <>
    <Box title="Agency users" testId="acm-agency-users">
      <Grid rows={d.users} empty={brandText("No portal users yet: the agency administrator or SLIT invites them from the agency portal (Users).")} rowKey={(r) => r.profileId} cols={[
        { label: "Name", render: (r) => r.name }, { label: "Email", render: (r) => r.email }, { label: "Role", render: (r) => AGENCY_ROLE[r.role] ?? say(r.role) }, { label: "Status", render: (r) => say(r.status) }]} />
      <p className="text-xs text-foreground-500">Agency accountants see commission and payments only.</p>
    </Box>
    <Box title="Commission thread with the agency" actions={<ActionForm label="Start a thread" disabledWhy={needs(roles, "admin", "accountant", "rto_manager", "ceo")} fields={[
      { key: "topic", label: "Topic", type: "select", options: [["commission_general", "General"], ["commission_batch", "Batch"], ["commission_invoice", "Invoice"], ["commission_payment", "Payment"], ["agreement", "Agreement"], ["compliance", "Compliance"], ["bank_details", "Bank details"]] },
      { key: "subject", label: "Subject", required: true }, { key: "body", label: "Message", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_thread_create", { p_agency: id, p_topic: v.topic, p_subject: str(v.subject), p_body: str(v.body) })} done={() => <span className="text-xs text-emerald-700">Thread opened (Support tickets).</span>} />}>
      <p className="text-sm text-foreground-500">Threads are support tickets in the Commissions category; financial topics go only to the agency's administrator and accountant.</p>
    </Box>
    <HistoryBox id={id} />
  </>;
}
