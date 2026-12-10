// ACM (SLIT-ACM-001..009, client 2026-12-10): Finance › Commissions. Agency agreements, rates, tax, eligibility, commission transactions,
// CB / NCB batches, invoices, payments, variations and recoveries, Standard 4 / 7 records, compliance and retention registers, reports and
// dashboards. The view and the open record are kept in the address (?view=, ?open=); records open in drawers over the screen.
// rule-policy: technical acm-ui 2026-12-10 client (ACM): the Commissions tabs; no configurable value.
import { useSearchParams } from "react-router-dom";
import { PageHeader, SectionTabs } from "@/pages/admin/components/ui";
import { aud } from "@/lib/acm";
import { ErrorBox, Tiles, useAcm, Box } from "@/pages/admin/finance/commissions/kit";
import { RolesContext, ROLE_LABEL, type StaffRole } from "@/pages/admin/finance/commissions/roles";
import AgenciesView from "@/pages/admin/finance/commissions/AgenciesView";
import BatchesView from "@/pages/admin/finance/commissions/BatchesView";
import { ReceiptsView, TransactionsView, VariationsView } from "@/pages/admin/finance/commissions/MoneyViews";
import { ComplianceView, EligibilityView, ReassignmentsView, RegulatoryView } from "@/pages/admin/finance/commissions/ComplianceViews";
import ReportsView from "@/pages/admin/finance/commissions/ReportsView";
import SettingsView from "@/pages/admin/finance/commissions/SettingsView";

const VIEWS = [
  { id: "overview", label: "Overview", icon: "ri-dashboard-3-line", description: "Agency, commission and admissions dashboards (DASH-01, DASH-02, DASH-03)." },
  { id: "agencies", label: "Agencies", icon: "ri-building-2-line", description: "Each agency's agreement, commission rate (CEO), tax profile (Accountant), payment settings, portal visibility, bank details, risk and recoveries." },
  { id: "receipts", label: "Receipts to reconcile", icon: "ri-bank-line", description: "Student payments are commissionable only once the Accountant has matched them with the bank (Stripe payouts are matched automatically)." },
  { id: "transactions", label: "Transactions", icon: "ri-list-check-2", description: "One commission transaction per reconciled payment component (enrolment, materials, tuition), with its eligibility, rate, GST and batch." },
  { id: "batches", label: "Batches", icon: "ri-stack-line", description: "Commissionable (CB) and non-commissionable (NCB) batches per agency and cycle: review, agency approval, lock, invoice, payment and reconciliation." },
  { id: "variations", label: "Variations", icon: "ri-exchange-funds-line", description: "Changes to locked commission (VAR_CB_…): refunds, corrections, clawbacks, recovery ledgers and direct repayments." },
  { id: "eligibility", label: "Eligibility", icon: "ri-toggle-line", description: "Which Qualifications earn commission (default OFF), set by the CEO or RTO Manager, with enrolment and instalment exceptions." },
  { id: "regulatory", label: "Standard 4 / 7", icon: "ri-scales-line", description: "The commission restriction rule library, assessments on hold, and documented decisions." },
  { id: "reassignments", label: "Reassignments", icon: "ri-user-shared-line", description: "Moving a student to another consultant (SLIT admin) or another agency (RTO Manager, then CEO, in Approvals)." },
  { id: "compliance", label: "Compliance", icon: "ri-shield-check-line", description: "Compliance register, risk ratings, regulatory submissions (PRISMS), information sharing, service targets, retention and the agent benefits register." },
  { id: "reports", label: "Reports", icon: "ri-file-chart-line", description: "Reports R01-R27 from locked snapshots (PDF, Excel and CSV from the same snapshot), saved templates and scheduled internal reports." },
  { id: "settings", label: "Settings", icon: "ri-settings-3-line", description: "System switches (CEO), the agency portal library and announcements." },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

export default function CommissionsPage() {
  const [params, setParams] = useSearchParams();
  const view: ViewId = VIEWS.find((v) => v.id === params.get("view"))?.id ?? "overview";
  const roles = useAcm<{ roles: StaffRole[] }>("acm_admin_queues");
  const meta = VIEWS.find((v) => v.id === view)!;
  const mine = roles.data?.roles ?? null;
  return <RolesContext.Provider value={mine}>
    <div className="space-y-5" data-testid="commissions-page">
      <PageHeader title={`Commissions · ${meta.label}`} description={meta.description} />
      <SectionTabs active={view} tabs={VIEWS.map(({ id, label, icon }) => ({ id, label, icon }))}
        onChange={(id) => setParams((p) => { const n = new URLSearchParams(); if (id !== "overview") n.set("view", id); void p; return n; }, { replace: true })} />
      <ErrorBox text={roles.error} />
      {mine ? <p className="text-xs text-foreground-500" data-testid="commission-roles">{mine.length ? `Your commission roles: ${mine.map((r) => ROLE_LABEL[r]).join(", ")}.` : "You hold no commission role: read-only."} Actions your roles cannot take are greyed out.</p> : null}
      {view === "overview" ? <Overview /> : view === "agencies" ? <AgenciesView /> : view === "receipts" ? <ReceiptsView /> : view === "transactions" ? <TransactionsView />
        : view === "batches" ? <BatchesView /> : view === "variations" ? <VariationsView /> : view === "eligibility" ? <EligibilityView /> : view === "regulatory" ? <RegulatoryView />
        : view === "reassignments" ? <ReassignmentsView /> : view === "compliance" ? <ComplianceView /> : view === "reports" ? <ReportsView side="staff" /> : <SettingsView />}
    </div>
  </RolesContext.Provider>;
}

function Overview() {
  const d1 = useAcm<Record<string, unknown>>("acm_dashboard", { p_code: "DASH-01" });
  const d2 = useAcm<Record<string, unknown>>("acm_dashboard", { p_code: "DASH-02" });
  const d3 = useAcm<Record<string, unknown>>("acm_dashboard", { p_code: "DASH-03" });
  const a = d1.data ?? {}; const b = d2.data ?? {}; const c = d3.data ?? {};
  const n = (v: unknown) => (v == null ? "—" : String(v));
  return <div className="space-y-4" data-testid="commission-dashboards">
    <ErrorBox text={d1.error || d2.error || d3.error} />
    <Box title="DASH-01 Agencies and compliance"><Tiles items={[["Active agencies", n(a.agenciesActive)], ["Agreements expiring", n(a.agreementsExpiring)], ["Agencies with an expired agreement", n(a.agreementsExpired)],
      ["Applications (12 months)", n(a.applications12m), a.conversion12m != null ? `${n(a.conversion12m)}% converted` : undefined], ["Reviews overdue", n(a.reviewsOverdue)], ["High / critical risk", n(a.highRisk)],
      ["Outstanding commission", aud(a.outstanding)], ["Regulatory holds", n(a.regulatoryHolds)]]} /></Box>
    <Box title="DASH-02 Commission operations"><Tiles items={[["Commissionable, not batched", aud(b.unbatchedCb)], ["Not commissionable, not batched", n(b.unbatchedNcbCount)], ["Held", n(b.held)],
      ["Draft batches", n(b.drafts), b.stale ? `${n(b.stale)} need rebuilding` : undefined], ["Waiting for agency approval", n(b.awaitingApproval)], ["Disputed", n(b.disputed)],
      ["Invoice mismatches", n(b.invoiceMismatches)], ["Ready to pay", aud(b.readyToPay)], ["Overdue", n(b.overdue)], ["Paid this month", aud(b.paidThisMonth)],
      ["Variations pending", n(b.variationsPending)], ["Negative balances", aud(b.negativeBalances)], ["Payment holds", n(b.holds)], ["Bank detail changes to verify", n(b.bankChanges)]]} /></Box>
    <Box title="DASH-03 Admissions service"><Tiles items={[["Service targets running", n(c.slaRunning)], ["Targets missed", n(c.slaBreached)], ["Agreements expiring", n(c.agreementsExpiring)],
      ["Consultant moves to approve", n(c.pendingReassignments)], ["Open commission threads", n(c.openThreads)]]} />
      {c.stages ? <p className="text-xs text-foreground-600">Applications by stage: {Object.entries(c.stages as Record<string, number>).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(" · ") || "none"}</p> : null}</Box>
  </div>;
}
