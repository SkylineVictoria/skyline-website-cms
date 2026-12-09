// PAYMENT-CHARTS (owner 2026-12-09, charts 01 and 04): the Qualification's overdue case (first warning, second warning, final notice,
// urgent RTO Manager review), the late fees so far, the one combined payment request and the permanent pay link, and the holds that pause
// warnings and new late fees. Release a hold here (Admin, RTO Manager or CEO; the database checks it).
import { useState } from "react";
import { Badge, Button } from "@/pages/admin/components/ui";
import { financeRpc } from "@/lib/financeAdmin";
import type { OverdueCase } from "@/lib/studentPayments";
import { STAGE, day, errorText, linkButton, money, when, type Can } from "./format";

export default function OverduePanel({ overdue, can, onChanged }: { overdue: OverdueCase | null; can: Can; onChanged: (message: string) => void }) {
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [copied, setCopied] = useState(false);
  if (!overdue) return null;
  const k = overdue.case; const r = overdue.request;
  const holds = overdue.holds ?? [];
  if (!k && !r && !holds.length && !overdue.pastCases?.length && !overdue.overdueCents) return null;
  const release = async (id: string) => {
    setBusy(id); setError("");
    try { await financeRpc("finance_hold_admin", "release", { holdId: id }); onChanged("Hold released: warnings resume with the remaining working days."); }
    catch (e) { setError(errorText(e, "The hold could not be released.")); } finally { setBusy(""); }
  };
  const copy = async () => {
    if (!overdue.payLink) return;
    try { await navigator.clipboard.writeText(overdue.payLink); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setError("The link could not be copied: select it and copy it."); }
  };
  return <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50/50 p-3" data-testid="payments-overdue">
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-sm font-semibold text-foreground-950">Overdue</p>
      {k ? <Badge tone="accent">{STAGE[k.stage] ?? k.stage}</Badge> : <Badge tone="muted">No open case</Badge>}
      <span className="text-sm text-foreground-700">Overdue tuition {money(overdue.overdueCents)}</span>
    </div>
    {k ? <p className="text-sm text-foreground-700">Case opened {day(k.openedOn)}{k.stageStartedOn ? ` · this stage since ${day(k.stageStartedOn)}` : ""}{k.stageDueOn ? ` · next step due ${day(k.stageDueOn)}` : ""}
      {" · "}late fees so far {money(k.lateFeesCents)}{k.pausedKind ? ` · paused (${k.pausedKind.replace(/_/g, " ")}${k.pausedRemainingDays != null ? `, ${k.pausedRemainingDays} working days left` : ""})` : ""}</p> : null}
    {r ? <div className="rounded-md border border-background-200 bg-background-50 p-2 text-sm">
      <p><strong>Payment request {money(r.amountCents)}</strong> <span className="text-foreground-500">· version {r.version} · {when(r.createdAt)}</span></p>
      <ul className="mt-1 text-xs text-foreground-700">{r.items.map((x) => <li key={x.invoiceId}>{x.invoiceNumber} · {x.kind === "late_fee" ? "Late fee" : x.description ?? "Tuition"}{x.dueDate ? ` · due ${day(x.dueDate)}` : ""} · {money(x.amountCents)}</li>)}</ul>
    </div> : null}
    {overdue.payLink ? <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-foreground-700">Pay link (permanent, always the current amount):</span>
      <code className="max-w-full truncate rounded bg-background-100 px-1.5 py-0.5 text-xs" data-testid="payments-pay-link">{overdue.payLink}</code>
      <Button size="sm" variant="outline" icon="ri-file-copy-line" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
    </div> : null}
    {holds.length ? <div className="text-sm">
      <p className="font-semibold">Holds</p>
      <ul className="divide-y divide-background-200">{holds.map((h) => <li key={h.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1">
        <span>{h.active ? <Badge tone="secondary">Active</Badge> : <Badge tone="muted">{h.releasedAt ? "Released" : "Ended"}</Badge>} until {day(h.until)} · {h.reason}
          <span className="block text-xs text-foreground-500">{h.placedBy ?? "—"}{h.role ? ` (${h.role})` : ""} · {when(h.placedAt)}{h.releasedAt ? ` · released ${when(h.releasedAt)}` : ""}</span></span>
        {h.active && can.hold ? <button type="button" className={linkButton} disabled={busy === h.id} onClick={() => void release(h.id)}>{busy === h.id ? "Releasing…" : "Release"}</button> : null}
      </li>)}</ul>
    </div> : null}
    {overdue.pastCases?.length ? <p className="text-xs text-foreground-600">Earlier cases: {overdue.pastCases.map((c) => `${day(c.openedOn)} – ${day(c.closedOn)} (late fees ${money(c.lateFeesCents)})`).join("; ")}</p> : null}
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
  </section>;
}
