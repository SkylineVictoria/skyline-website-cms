// PAYMENT-CHARTS (owner 2026-12-09, the client's charts 01-05F): Student › Fees & payments for staff. One card per Qualification: the agreed
// Letter of Offer tuition, the plan (create from the library, edit and activate a draft, propose a change to an active plan), the
// instalments, staff-only notes, exceptional payments, charges, conditional fees, holds, refund requests, the overdue case with its pay
// link, and the ledger (payments, invoices, credit notes, transactions, versions). Role-based (Admin, RTO Manager, CEO, Accountant; Switch
// view is read only); every rule is the database's and its messages are shown as they are.
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Card } from "@/pages/admin/components/ui";
import { financeRpc } from "@/lib/financeAdmin";
import { studentInvoices, type Invoice } from "@/pages/admin/lib/invoices";
import { staffStudentPayments, type RefundRequest, type StaffStudentPayments } from "@/lib/studentPayments";
import { staffFeeSummary, type FeeSummary } from "@/lib/feeSummary";
import FeeSummaryCard from "./FeeSummaryCard";
import QualificationCard from "./staff/QualificationCard";
import { RefundAction } from "./staff/RefundAction";
import { refundStatus, type RefundScope } from "./staff/refundStatus";
import { RefundModal } from "./staff/Dialogs";
import { canFrom, errorText } from "./staff/format";

export default function StudentPaymentsTab({ studentId }: { studentId: string }) {
  const [data, setData] = useState<StaffStudentPayments | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [refunds, setRefunds] = useState<RefundRequest[]>([]);
  const [summary, setSummary] = useState<FeeSummary | null>(null);
  const [scopes, setScopes] = useState<RefundScope[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [d, inv, rf, fs, sc] = await Promise.all([
        staffStudentPayments(studentId),
        studentInvoices(studentId).then((r) => r.invoices).catch(() => [] as Invoice[]),
        financeRpc<RefundRequest[]>("finance_refund_admin", "list", { studentId }).catch(() => [] as RefundRequest[]),
        staffFeeSummary(studentId).catch(() => null),
        refundStatus(studentId).catch(() => [] as RefundScope[]),
      ]);
      setData(d); setInvoices(inv ?? []); setRefunds(rf ?? []); setSummary(fs); setScopes(sc); setError("");
    } catch (e) { setError(errorText(e, "Payments could not be loaded.")); }
  }, [studentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (error && !data) return <p role="alert" className="rounded-lg border border-background-300 p-3 text-sm text-foreground-700">{error}</p>;
  if (!data) return <LoadingState label="Loading payments…" />;
  const can = canFrom(data.roles);
  return <div className="space-y-5" data-testid="student-payments">
    {can.readOnly ? <p className="rounded-md border border-background-200 bg-background-100 p-2 text-xs text-foreground-600">
      {data.roles?.switchView ? "Switch view: read only. Go back to your own account to make changes." : "Read only: changes need the Admin, RTO Manager, CEO or Accountant role."}</p> : null}
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    {summary ? <FeeSummaryCard summary={summary} testId="staff-fee-summary" /> : null}
    {data.qualifications.length === 0 ? <Card className="p-4 text-sm text-foreground-600">No Qualification yet: a payment plan belongs to a Qualification.</Card> : null}
    {data.qualifications.map((q) => <QualificationCard key={q.enrolmentId} q={q} studentId={studentId} can={can} feeTypes={data.feeTypes}
      invoices={invoices} refunds={refunds.filter((r) => r.enrolmentId === q.enrolmentId)} refundScope={scopes.find((s) => s.enrolmentId === q.enrolmentId)} onChanged={() => void load()} />)}
    {/* REFUND-RULES-2: an application with no Qualification yet: its refund (before the induction) or the exception */}
    {scopes.filter((s) => !s.enrolmentId && s.paidCents > 0).map((s) => <ApplicationRefund key={s.applicationId} scope={s} studentId={studentId} canRefund={can.refund} canRaise={can.refundException} onChanged={() => void load()} />)}
  </div>;
}

/** REFUND-RULES-2: an application with no Qualification: what was paid, and its refund request (before the induction only). */
function ApplicationRefund({ scope, studentId, canRefund, canRaise, onChanged }: { scope: RefundScope; studentId: string; canRefund: boolean; canRaise: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  return <Card className="space-y-2 p-4" data-testid="application-refund">
    <p className="font-heading text-[15px] font-semibold text-foreground-900">Application {scope.label}</p>
    <p className="text-sm text-foreground-600">No Qualification yet · paid {(scope.paidCents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" })} · {scope.rule}</p>
    <div className="flex flex-wrap items-start gap-2"><RefundAction scope={scope} canRefund={canRefund} canRaise={canRaise} onRefund={() => setOpen(true)} onChanged={onChanged} /></div>
    {open ? <RefundModal application={{ applicationId: scope.applicationId ?? "", label: scope.label, studentId }} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onChanged(); }} /> : null}
  </Card>;
}
