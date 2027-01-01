// REFUND-RULES-2 (owner 2026-12-16): a refund depends only on whether the induction is completed. Before it: the Refund request action.
// After it: no refund: the action is greyed out with "Student has started: no refund"; the Admin / RTO Manager can ask the CEO for a
// "Refund exception" (reason required, Finance › Approvals). Only after the CEO approves does the action unlock; a pending, rejected or
// returned exception keeps it greyed with its status. The database refuses the same (finance_refunds_suggest, finance_refund_admin).
// rule-policy: technical refund-rules-2 2026-12-16 owner (REFUND-RULES-2): screen states of finance_refund_status; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Badge, Button, Field, TextArea } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { EXCEPTION_STATE, NO_REFUND, refundBlockedWhy, type RefundScope } from "./refundStatus";

export function ExceptionBadge({ scope }: { scope: RefundScope | null | undefined }) {
  const s = scope?.stage === "after_induction" && scope.exception ? EXCEPTION_STATE[scope.exception.status] : null;
  return s ? <span data-testid="refund-exception-status" title={scope?.exception?.comments ?? scope?.exception?.reason}><Badge tone={s.tone}>{s.label}</Badge></span> : null;
}

/** Refund request (greyed after the induction without the CEO's exception) and Refund exception (Admin / RTO Manager). */
export function RefundAction({ scope, canRefund, canRaise, onRefund, onChanged }: {
  scope: RefundScope | null | undefined; canRefund: boolean; canRaise: boolean; onRefund: () => void; onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const why = refundBlockedWhy(scope);
  const exceptionOpen = scope?.exception && ["pending", "approved"].includes(scope.exception.status);
  return <>
    {canRefund ? <span className="inline-flex flex-col items-start">
      <Button size="sm" variant="outline" icon="ri-refund-2-line" disabled={Boolean(why)} title={why ?? undefined} onClick={onRefund} data-testid="payments-refund">Refund request</Button>
      {why ? <span className="mt-0.5 text-xs text-foreground-500" data-testid="payments-refund-why">{NO_REFUND}</span> : null}
    </span> : null}
    {scope?.stage === "after_induction" && !exceptionOpen && canRaise ? <Button size="sm" variant="outline" icon="ri-shield-star-line" onClick={() => setOpen(true)} data-testid="payments-refund-exception">Refund exception</Button> : null}
    <ExceptionBadge scope={scope} />
    {open && scope ? <ExceptionDrawer scope={scope} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onChanged(); }} /> : null}
  </>;
}

export function ExceptionDrawer({ scope, onClose, onDone }: { scope: RefundScope; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const send = async () => {
    setBusy(true); setError("");
    const r = await supabase.rpc("finance_refund_exception_raise", { p_enrolment: scope.enrolmentId, p_application: scope.enrolmentId ? null : scope.applicationId, p_reason: reason.trim() });
    setBusy(false);
    if (r.error) { setError(r.error.message); return; }
    onDone();
  };
  return <Drawer title={`Refund exception · ${scope.label}`} width="narrow" onClose={onClose} testId="refund-exception-drawer">
    <div className="space-y-3 py-4">
      <p className="text-sm text-foreground-700">{NO_REFUND}: the induction was completed{scope.inductedOn ? ` on ${new Date(scope.inductedOn).toLocaleDateString("en-AU", { timeZone: rtoZone() })}` : ""}.
        Only the CEO can approve an exception. Once approved, the refund can be recorded and the RTO Manager enters the amount with a reason; the CEO then approves the refund and the Accountant pays it.</p>
      {scope.exception && ["rejected", "returned"].includes(scope.exception.status) ? <p className="rounded-md bg-background-100 p-2 text-xs text-foreground-700">
        Last exception {scope.exception.status} by {scope.exception.decidedBy ?? "the CEO"}{scope.exception.comments ? `: ${scope.exception.comments}` : ""}</p> : null}
      <Field label="Reason (required, shown to the CEO and kept)" required><TextArea rows={4} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="refund-exception-reason" /></Field>
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      <Button disabled={busy || !reason.trim()} onClick={() => void send()} data-testid="refund-exception-send">{busy ? "Sending…" : "Send to the CEO"}</Button>
    </div>
  </Drawer>;
}
