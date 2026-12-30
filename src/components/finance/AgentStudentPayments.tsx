// PAYMENT-CHARTS (2026-12-09): agents see their students' payment plan status, view only (public.portal_student_payments /
// portal_students_payment_summary: the My students rule). No payment records, receipts, invoices or pay buttons: agents never pay.
// Agent commission and fee collection are out of scope.
import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { PLAN_STATUS, agentStudentPlans, ddmmyyyy, money, type AgentPaymentSummary, type PortalPlan } from "@/lib/portalPayments";
import { PlanSchedule } from "@/components/finance/PortalPlanCard";

const SUMMARY: Record<AgentPaymentSummary["status"], { label: string; cls: string }> = {
  none: { label: "No plan", cls: "text-foreground-400" }, overdue: { label: "Overdue", cls: "font-semibold text-red-700" },
  on_hold: { label: "On hold", cls: "text-sky-800" }, paid: { label: "Paid in full", cls: "text-emerald-700" }, up_to_date: { label: "Up to date", cls: "text-foreground-700" },
};

/** The My students column: overdue amount, else the next instalment. */
export function PaymentSummaryCell({ summary, onOpen }: { summary: AgentPaymentSummary | undefined; onOpen: () => void }) {
  if (!summary) return <span className="text-xs text-foreground-400">…</span>;
  const s = SUMMARY[summary.status];
  if (summary.status === "none") return <span className={`text-xs ${s.cls}`}>{s.label}</span>;
  return <button type="button" onClick={onOpen} className="text-left text-xs hover:underline" data-testid="agent-payments-open">
    <span className={s.cls}>{s.label}{summary.status === "overdue" ? ` ${money(summary.overdueCents)}` : ""}</span>
    {summary.nextDue && summary.status !== "paid" ? <span className="block text-foreground-500">next {money(summary.nextCents)} on {ddmmyyyy(summary.nextDue)}</span> : null}
  </button>;
}

function AgentPlan({ plan }: { plan: PortalPlan }) {
  const l = plan.lines;
  return <section className="rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="agent-plan">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="font-semibold">{[plan.courseCode, plan.courseTitle].filter(Boolean).join(" ")}</h3>
      <span className="text-xs font-semibold text-foreground-600">{PLAN_STATUS[plan.status] ?? plan.status}{plan.paused ? " · paused" : ""}</span>
    </div>
    <p className="mt-1 text-foreground-700">Tuition {money(l.totalPayableCents)} · still to pay {money(l.balanceCents)}
      {l.overdueCents > 0 ? <strong className="text-red-800"> · overdue {money(l.overdueCents)}</strong> : null}</p>
    <PlanSchedule plan={plan} />
  </section>;
}

export function AgentStudentPaymentsDrawer({ studentId, name, onClose }: { studentId: string; name: string; onClose: () => void }) {
  const [plans, setPlans] = useState<PortalPlan[] | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    agentStudentPlans(studentId).then((d) => { if (live) setPlans(d); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "The payment plan could not be loaded."); });
    return () => { live = false; };
  }, [studentId]);
  return <Drawer title={`Payment plan · ${name}`} onClose={onClose} testId="agent-payments-drawer">
    <p className="mb-3 text-sm text-foreground-600">{brandText("View only. The student pays from their own portal; Skyline staff manage the plan.")}</p>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : !plans ? <p className="text-sm text-foreground-500">Loading…</p>
      : plans.length === 0 ? <p className="text-sm text-foreground-600">No payment plan yet.</p>
      : <div className="space-y-4">{plans.map((p) => <AgentPlan key={p.id} plan={p} />)}</div>}
  </Drawer>;
}
