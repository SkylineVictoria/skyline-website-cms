// STUDENT-PAYMENTS (owner 2026-12-09): agents see their students' payment plans, view only (public.portal_student_payments: the
// My students rule; no payments, receipts, Pay now or invoice PDFs). Commissions are out of scope.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { agentStudentPayments, type AgentPaymentSummary, type StudentPlan } from "@/lib/studentPayments";
import { money } from "@/lib/studentPaymentsRules";
import { PlanSection } from "@/components/finance/MyPayments";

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
    {summary.nextDue && summary.status !== "paid" ? <span className="block text-foreground-500">next {money(summary.nextCents)} on {new Date(`${summary.nextDue}T00:00:00`).toLocaleDateString("en-AU", { dateStyle: "medium" })}</span> : null}
  </button>;
}

export function AgentStudentPaymentsDrawer({ studentId, name, onClose }: { studentId: string; name: string; onClose: () => void }) {
  const [plans, setPlans] = useState<StudentPlan[] | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    agentStudentPayments(studentId).then((d) => { if (live) setPlans(d?.plans ?? []); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "The payments could not be loaded."); });
    return () => { live = false; };
  }, [studentId]);
  return <Drawer title={`Payments · ${name}`} onClose={onClose} testId="agent-payments-drawer">
    <p className="mb-3 text-sm text-foreground-600">View only. The student pays from their portal; Skyline staff manage the plan.</p>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : !plans ? <p className="text-sm text-foreground-500">Loading…</p>
      : plans.length === 0 ? <p className="text-sm text-foreground-600">No payment plan yet.</p>
      : <div className="space-y-4">{plans.map((p) => <PlanSection key={p.id} plan={p} />)}</div>}
  </Drawer>;
}
