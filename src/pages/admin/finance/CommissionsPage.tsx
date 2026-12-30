// ACM (SLIT-ACM-001..009, client 2026-12-10): Finance › Commissions. Agency agreements, rates, tax, eligibility, commission transactions,
// CB / NCB batches, invoices, payments, variations and recoveries, Standard 4 / 7 records, compliance and retention registers, reports and
// dashboards. The view and the open record are kept in the address (?view=, ?open=); records open in drawers over the screen.
// rule-policy: technical acm-ui 2026-12-10 client (ACM): the Commissions tabs; no configurable value.
// COMMISSION-RUNS (owner 2026-12-18): To do, Payment runs, Agencies, More (?view=todo|runs|agencies|variations|regulatory|reassignments|compliance|reports|settings).
import { brandText } from "@/lib/brandText";
import { useSearchParams } from "react-router-dom";
import { PageHeader, SectionTabs } from "@/pages/admin/components/ui";
import { aud, say } from "@/lib/acm";
import { ErrorBox, Tiles, useAcm, Box } from "@/pages/admin/finance/commissions/kit";
import { RolesContext, ROLE_LABEL, type StaffRole } from "@/pages/admin/finance/commissions/roles";
import AgenciesView from "@/pages/admin/finance/commissions/AgenciesView";
import BatchesView from "@/pages/admin/finance/commissions/BatchesView";
import { VariationsView } from "@/pages/admin/finance/commissions/MoneyViews";
import { ComplianceView, ReassignmentsView, RegulatoryView } from "@/pages/admin/finance/commissions/ComplianceViews";
import ReportsView from "@/pages/admin/finance/commissions/ReportsView";
import SettingsView from "@/pages/admin/finance/commissions/SettingsView";
import TodoView from "@/pages/admin/finance/commissions/TodoView";

// COMMISSION-RUNS (owner 2026-12-18): four tabs instead of eleven: To do (one inbox), Payment runs, Agencies and More; each with one plain line.
const VIEWS = [
  { id: "todo", label: "To do", icon: "ri-checkbox-multiple-line", description: "Everything on Commissions that needs a person, each with its action. Stripe card payments need nobody: they wait here for their payout." },
  { id: "runs", label: "Payment runs", icon: "ri-stack-line", description: "Each agency's commission for a period: made by the Accountant, approved by the agency, then invoiced and paid by bank transfer." },
  { id: "agencies", label: "Agencies", icon: "ri-building-2-line", description: "Each agency's agreement, commission rate, GST, how often it is paid, bank details, risk and money owed back." },
  { id: "more", label: "More", icon: "ri-more-line", description: "Variations, Standard 4 / 7, reassignments, compliance, reports and settings." },
] as const;
const MORE = [
  { id: "variations", label: "Variations", icon: "ri-exchange-funds-line", description: "Changes to commission after a run is approved (refunds, corrections, clawbacks); they go into the agency's next run." },
  // COMMISSION-IN-PLANS (owner 2026-12-11): the Eligibility view moved into payment plans (library plan switch, instalment switch on Fees & payments).
  { id: "regulatory", label: "Standard 4 / 7", icon: "ri-scales-line", description: "The rules that can stop commission on a student (previous study, transfers), held amounts and the decisions taken." },
  { id: "reassignments", label: "Reassignments", icon: "ri-user-shared-line", description: brandText("Moving a student to another consultant (SLIT admin) or another agency (RTO Manager, then CEO).") },
  { id: "compliance", label: "Compliance", icon: "ri-shield-check-line", description: "Agency risk, PRISMS submissions, information sharing, service targets, record keeping and benefits paid to consultants." },
  { id: "reports", label: "Reports", icon: "ri-file-chart-line", description: "Commission dashboards and reports (PDF, Excel, CSV), saved and scheduled." },
  { id: "settings", label: "Settings", icon: "ri-settings-3-line", description: "Commission switches (CEO), the agency portal library and announcements." },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];
type MoreId = (typeof MORE)[number]["id"];
// earlier addresses (?view=overview, receipts, batches, transactions, variations, ...) still land on the right place
const OLD: Record<string, string> = { overview: "todo", receipts: "todo", batches: "runs", transactions: "runs" };

export default function CommissionsPage() {
  const [params, setParams] = useSearchParams();
  const raw = OLD[params.get("view") ?? params.get("tab") ?? ""] ?? params.get("view") ?? params.get("tab") ?? "todo";
  const more = MORE.find((m) => m.id === raw)?.id ?? (raw === "more" ? "variations" : null);
  const view: ViewId = more ? "more" : VIEWS.find((v) => v.id === raw)?.id ?? "todo";
  const roles = useAcm<{ roles: StaffRole[] }>("acm_admin_queues");
  const meta = more ? MORE.find((m) => m.id === more)! : VIEWS.find((v) => v.id === view)!;
  const mine = roles.data?.roles ?? null;
  const go = (id: string) => setParams(() => { const n = new URLSearchParams(); if (id !== "todo") n.set("view", id); return n; }, { replace: true });
  return <RolesContext.Provider value={mine}>
    <div className="space-y-5" data-testid="commissions-page">
      <PageHeader title={`Commissions · ${view === "more" ? `More · ${meta.label}` : meta.label}`} description={meta.description} />
      <SectionTabs active={view} tabs={VIEWS.map(({ id, label, icon }) => ({ id, label, icon }))} onChange={(id) => go(id === "more" ? "variations" : id)} />
      {more ? <SectionTabs active={more} tabs={MORE.map(({ id, label, icon }) => ({ id, label, icon }))} onChange={(id) => go(id as MoreId)} /> : null}
      <ErrorBox text={roles.error} />
      {mine ? <p className="text-xs text-foreground-500" data-testid="commission-roles">{mine.length ? `Your commission roles: ${mine.map((r) => ROLE_LABEL[r]).join(", ")}.` : "You hold no commission role: read-only."} Actions your roles cannot take are greyed out.</p> : null}
      {view === "todo" ? <TodoView /> : view === "runs" ? <BatchesView /> : view === "agencies" ? <AgenciesView />
        : more === "variations" ? <VariationsView /> : more === "regulatory" ? <RegulatoryView /> : more === "reassignments" ? <ReassignmentsView />
        : more === "compliance" ? <ComplianceView /> : more === "reports" ? <div className="space-y-4"><Overview /><ReportsView side="staff" /></div> : <SettingsView />}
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
    <Box title="Dashboard: agencies and compliance"><Tiles items={[["Active agencies", n(a.agenciesActive)], ["Agreements expiring", n(a.agreementsExpiring)], ["Agencies with an expired agreement", n(a.agreementsExpired)],
      ["Applications (last 12 months)", n(a.applications12m), a.conversion12m != null ? `${n(a.conversion12m)}% converted` : undefined], ["Reviews overdue", n(a.reviewsOverdue)], ["High / critical risk", n(a.highRisk)],
      ["Outstanding commission", aud(a.outstanding)], ["Regulatory holds", n(a.regulatoryHolds)]]} /></Box>
    <Box title="Commission operations"><Tiles items={[["Commissionable, not in a run", aud(b.unbatchedCb)], ["Not commissionable, not in a run", n(b.unbatchedNcbCount)], ["Held", n(b.held)],
      ["Draft payment runs", n(b.drafts), b.stale ? `${n(b.stale)} need rebuilding` : undefined], ["Waiting for agency approval", n(b.awaitingApproval)], ["Disputed", n(b.disputed)],
      ["Invoice mismatches", n(b.invoiceMismatches)], ["Ready to pay", aud(b.readyToPay)], ["Overdue", n(b.overdue)], ["Paid this month", aud(b.paidThisMonth)],
      ["Variations pending", n(b.variationsPending)], ["Negative balances", aud(b.negativeBalances)], ["Payment holds", n(b.holds)], ["Bank detail changes to verify", n(b.bankChanges)]]} /></Box>
    <Box title="Admissions service"><Tiles items={[["Service targets running", n(c.slaRunning)], ["Targets missed", n(c.slaBreached)], ["Agreements expiring", n(c.agreementsExpiring)],
      ["Consultant moves to approve", n(c.pendingReassignments)], ["Open commission threads", n(c.openThreads)]]} />
      {c.stages ? <p className="text-xs text-foreground-600">Applications by stage: {Object.entries(c.stages as Record<string, number>).map(([k, v]) => `${say(k)} ${v}`).join(" · ") || "none"}</p> : null}</Box>
  </div>;
}
