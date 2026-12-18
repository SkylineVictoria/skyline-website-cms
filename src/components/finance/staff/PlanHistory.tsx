// PAYMENT-CHARTS (owner 2026-12-09, chart 05A): the pending variation (the current schedule stays in force until it is decided; it can be
// cancelled), earlier variations with their approvals, and the plan's versions (who, when, why, what changed).
import { useState } from "react";
import { Badge, Button } from "@/pages/admin/components/ui";
import { cancelVariation, paymentEvidenceUrl, splitAttachment, type PlanChange, type PlanVariation, type StaffPlan } from "@/lib/studentPayments";
import ApprovalSteps from "./ApprovalSteps";
import { ROLE, day, errorText, money, statusWords, when, type Can } from "./format";

const changeText = (c: PlanChange) => {
  const v = (x: unknown) => {
    const o = (x ?? {}) as { amountCents?: number; dueDate?: string; label?: string };
    return typeof x === "number" ? money(x) : typeof x === "string" ? day(x) : [o.label, o.amountCents !== undefined ? money(o.amountCents) : "", o.dueDate ? `due ${day(o.dueDate)}` : ""].filter(Boolean).join(" ") || "—";
  };
  switch (c.field) {
    case "amountCents": return `Amount ${v(c.old)} → ${v(c.new)}`;
    case "dueDate": return `Due date ${v(c.old)} → ${v(c.new)}`;
    case "added": return `Instalment added: ${v(c.new)}`;
    // PAYMENT-WAIVE-REASON (owner 2026-12-09): a waived row's own reason shows next to the version's (variation) reason.
    case "excluded": return `Instalment ${c.dueDate ? `due ${day(c.dueDate)} ` : ""}(${v(c.old)}) ${c.reason ? `waived: ${c.reason}` : "taken out"}`;
    case "charge": return `Charge added: ${v(c.new)}`;
    default: return `${c.field}: ${v(c.old)} → ${v(c.new)}`;
  }
};

export function PendingVariation({ variation, can, onChanged }: { variation: PlanVariation; can: Can; onChanged: (message: string) => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const cancel = async () => {
    setBusy(true); setError("");
    try { await cancelVariation(variation.id); onChanged("Variation cancelled: the current schedule stays."); } catch (e) { setError(errorText(e, "The variation could not be cancelled.")); setBusy(false); }
  };
  const c = variation.check;
  return <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="payments-pending-variation">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <p className="font-semibold text-amber-950">{variation.status === "returned" ? "Variation returned" : "Variation waiting for approval"}: {money(variation.totalBeforeCents)} → {money(variation.totalAfterCents)}</p>
        <p className="text-amber-950">{variation.reason} · asked by {variation.requestedBy ?? "—"} · {when(variation.createdAt)}</p>
        {c?.reasons?.length ? <ul className="mt-1 list-disc pl-5 text-xs text-amber-900">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
        {c?.changes?.length ? <ul className="mt-1 list-disc pl-5 text-xs text-amber-900">{c.changes.map((ch, k) => <li key={k}>{changeText(ch)}</li>)}</ul> : null}
        {c?.roles?.length ? <p className="text-xs text-amber-900">Needs: {c.roles.map((r) => ROLE[r] ?? r).join(", ")}. The current schedule stays in force until then.</p> : null}
      </div>
      {can.propose ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void cancel()}>{busy ? "Cancelling…" : "Cancel variation"}</Button> : null}
    </div>
    <ApprovalSteps steps={variation.approvals} can={can} onDecided={() => onChanged("Decision saved.")} />
    {error ? <p role="alert" className="text-red-700">{error}</p> : null}
  </div>;
}

export default function PlanHistory({ plan, can, onDecided }: { plan: StaffPlan; can: Can; onDecided: () => void }) {
  const past = plan.variations.filter((v) => v.status !== "pending" && v.status !== "returned");
  const commission = plan.commissionLog ?? [];
  if (!plan.versions.length && !past.length && !commission.length) return null;
  return <details className="rounded-lg border border-background-200 p-2 text-sm" data-testid="payments-history">
    <summary className="cursor-pointer font-semibold text-foreground-900">Versions and variations ({plan.versions.length} version{plan.versions.length === 1 ? "" : "s"}{commission.length ? `, ${commission.length} commission change${commission.length === 1 ? "" : "s"}` : ""})</summary>
    {plan.acknowledgedVersion ? <p className="mt-1 text-xs text-foreground-600">The student acknowledged version {plan.acknowledgedVersion} on {when(plan.acknowledgedAt)}.</p>
      : plan.status !== "draft" ? <p className="mt-1 text-xs text-foreground-600">The student has not acknowledged the current version yet.</p> : null}
    {plan.looReviewNeeded ? <p className="mt-1 text-xs text-amber-900">An approved variation flagged the Letter of Offer / CoE for review (a task; nothing is changed in PRISMS).</p> : null}
    <ol className="mt-2 space-y-2">{plan.versions.map((v) => <li key={v.version} className="rounded-md border border-background-200 p-2">
      <p><strong>Version {v.version}</strong> · {when(v.at)} · {v.by ?? "System"}{v.snapshot ? ` · total ${money(v.snapshot.totalCents)}` : ""}</p>
      <p className="text-foreground-700">{v.reason}</p>
      {v.changes?.length ? <ul className="mt-1 list-disc pl-5 text-xs text-foreground-600">{v.changes.map((c, k) => <li key={k}>{changeText(c)}</li>)}</ul> : null}
    </li>)}</ol>
    {past.length ? <div className="mt-3"><p className="font-semibold">Variations</p>
      <ul className="divide-y divide-background-100">{past.map((v) => <li key={v.id} className="py-1.5">
        <p><Badge tone={v.status === "applied" ? "success" : "muted"}>{statusWords(v.status)}</Badge> {money(v.totalBeforeCents)} → {money(v.totalAfterCents)} · {v.reason}
          <span className="block text-xs text-foreground-500">{v.requestedBy ?? "—"} · {when(v.createdAt)}{v.needsApproval ? " · needed approval" : " · applied at once"}{v.appliedVersion ? ` · version ${v.appliedVersion}` : ""}</span></p>
        <ApprovalSteps steps={v.approvals} can={can} onDecided={onDecided} />
      </li>)}</ul></div> : null}
    {/* COMMISSION-IN-PLANS (owner 2026-12-11): who turned commission on or off, when, for which instalments, old -> new, why */}
    {commission.length ? <div className="mt-3" data-testid="payments-commission-log"><p className="font-semibold">Commission changes</p>
      <ul className="divide-y divide-background-100">{commission.map((c, k) => <li key={`${c.at}-${k}`} className="py-1.5">
        <p><Badge tone={c.enabled ? "success" : "muted"}>Commission {c.enabled ? "on" : "off"}</Badge> {c.instalments.map((x) => x.kind === "charge" ? "charge" : `instalment ${x.seq}`).join(", ")}
          <span className="text-foreground-600"> (was {c.enabled ? "off" : "on"}) · {c.scope === "this" ? "this instalment only" : c.scope === "later" ? "this and all later instalments" : "all unbatched instalments"}</span></p>
        <p className="text-foreground-700">{c.reason}</p>
        {c.evidence ? <CommissionEvidence evidence={c.evidence} /> : null}
        {c.skipped?.length ? <p className="text-xs text-foreground-600">Not changed: {c.skipped.map((x) => `instalment ${x.seq} (${x.why})`).join(", ")}</p> : null}
        <span className="block text-xs text-foreground-500">{c.by ?? "—"}{c.role ? ` (${ROLE[c.role] ?? c.role})` : ""} · {when(c.at)}</span>
      </li>)}</ul></div> : null}
  </details>;
}

/** COMMISSION-ATTACHMENT: the evidence text of a commission change, with its attached file opened through a short-lived link. */
function CommissionEvidence({ evidence }: { evidence: string }) {
  const { text, path } = splitAttachment(evidence);
  const [err, setErr] = useState("");
  return <p className="text-xs text-foreground-600">{text ? <>Evidence: {text}</> : null}
    {path ? <>{text ? " · " : ""}<button type="button" className="text-primary-700 underline" data-testid="payments-commission-attachment"
      onClick={() => { setErr(""); void paymentEvidenceUrl(path).then((u) => window.open(u, "_blank", "noopener"), (e: Error) => setErr(e.message)); }}>
      Attachment ({path.split("/").pop()?.replace(/^[0-9a-f-]{36}-/, "")})</button></> : null}
    {err ? <span className="block text-red-700">{err}</span> : null}</p>;
}
