// PAYMENT-CHARTS (owner 2026-12-09): the approval steps of a request (variation, fee, waiver, refund) with who decided, as which role and
// when; the pending step can be decided here by someone holding its role (the same call as Finance › Approvals; the database checks it).
import { useState } from "react";
import { Badge, Button, TextInput } from "@/pages/admin/components/ui";
import { decideApproval } from "@/lib/financeAdmin";
import type { ApprovalStep } from "@/lib/studentPayments";
import { ROLE, errorText, when, type Can } from "./format";

const TONE: Record<string, "primary" | "success" | "muted" | "warn" | "accent"> = {
  pending: "warn", waiting: "muted", approved: "success", rejected: "accent", returned: "accent", cancelled: "muted",
};

export default function ApprovalSteps({ steps, can, onDecided }: { steps: ApprovalStep[] | null | undefined; can: Can; onDecided: () => void }) {
  const [comment, setComment] = useState(""); const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const list = steps ?? [];
  if (!list.length) return null;
  const round = Math.max(...list.map((s) => s.round));
  const current = list.filter((s) => s.round === round).sort((a, b) => a.step - b.step);
  const pending = current.find((s) => s.status === "pending");
  const decide = async (decision: "approve" | "reject" | "return") => {
    if (!pending) return;
    setBusy(decision); setError("");
    try { await decideApproval(pending.id, decision, comment); setComment(""); onDecided(); }
    catch (e) { setError(errorText(e, "The decision could not be saved.")); }
    finally { setBusy(""); }
  };
  return <div className="mt-2 space-y-1 text-xs" data-testid="finance-approval-steps">
    {current.map((s) => <p key={s.id} className="flex flex-wrap items-center gap-1.5 transition-colors" data-approval-step={s.id}>
      <Badge tone={TONE[s.status] ?? "muted"}>{s.status === "pending" ? "Waiting for" : s.status === "waiting" ? "Then" : s.status} {s.roleLabel ?? ROLE[s.role] ?? s.role}</Badge>
      {s.decidedBy ? <span className="text-foreground-600">{s.decidedBy}{s.decidedRole ? ` (${s.decidedRole})` : ""} · {when(s.decidedAt)}{s.comments ? ` · "${s.comments}"` : ""}</span> : null}
    </p>)}
    {round > 1 ? <p className="text-foreground-500">Round {round} (asked again after it was returned).</p> : null}
    {pending && can.decide(pending.role) ? <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-background-200 bg-background-50 p-2">
      <TextInput value={comment} maxLength={2000} placeholder="Comment (needed to reject or return)" onChange={(e) => setComment(e.target.value)} className="min-w-[14rem] flex-1" />
      <Button size="sm" icon="ri-check-line" disabled={Boolean(busy)} onClick={() => void decide("approve")}>{busy === "approve" ? "Approving…" : "Approve"}</Button>
      <Button size="sm" variant="outline" disabled={Boolean(busy) || !comment.trim()} onClick={() => void decide("return")}>Return</Button>
      <Button size="sm" variant="outline" disabled={Boolean(busy) || !comment.trim()} onClick={() => void decide("reject")}>Reject</Button>
    </div> : null}
    {error ? <p role="alert" className="text-red-700">{error}</p> : null}
  </div>;
}
