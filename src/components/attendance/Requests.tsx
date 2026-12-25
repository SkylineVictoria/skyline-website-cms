// STAFF-ATTENDANCE (owner 2026-12-24): location and correction requests: what is asked, why, and the manager's decision. The original time is always kept.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; who may decide is checked in the database.
import { useState } from "react";
import { Badge } from "@/components/hr/HrUi";
import { Button } from "@/pages/admin/components/ui";
import DecideButtons from "@/components/approvals/DecideButtons";
import { cancelRequest, decideRequest, requestLines, type AttRequest } from "@/lib/attendance";
import { announceDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { fmtDate, fmtDateTime } from "@/lib/hrTime";

const STATUS = { pending: "Waiting", approved: "Approved", refused: "Refused", cancelled: "Cancelled" } as const;
export default function RequestCard({ q, canDecide = false, mine = false, showName: withName = false, onDone }: { q: AttRequest; canDecide?: boolean; mine?: boolean; showName?: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await work(); announceDataChanged(); onDone(); } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); } finally { setBusy(false); }
  };
  return <div className="rounded-md border border-background-200 bg-background-50 p-3 text-sm" data-testid="att-request" data-status={q.status}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold text-foreground-950">{withName ? `${showName(q.name)} · ` : ""}{q.kind === "location" ? "Location" : q.kind === "old_punch" ? "Old punch" : "Correction"} · {fmtDate(q.date)}</p>
      <Badge tone={q.status === "pending" ? "warn" : q.status === "approved" ? "success" : "muted"}>{STATUS[q.status]}</Badge>
    </div>
    <ul className="mt-1 list-inside list-disc text-foreground-800">{requestLines(q).map((l) => <li key={l}>{l}</li>)}</ul>
    <p className="mt-1 text-foreground-600">Reason: {q.reason}</p>
    <p className="text-xs text-foreground-500">Asked {fmtDateTime(q.createdAt, q.timeZone)}{q.decidedAt && q.status !== "cancelled" ? ` · ${STATUS[q.status].toLowerCase()} by ${q.decidedBy || "an Admin"} ${fmtDateTime(q.decidedAt, q.timeZone)}${q.note ? `: ${q.note}` : ""}` : ""}</p>
    {error ? <p role="alert" className="mt-2 text-foreground-950">{error}</p> : null}
    {q.status === "pending" && canDecide ? <DecideButtons busy={busy} onDecide={(approve, note) => void run(() => decideRequest(q.id, approve, note))} /> : null}
    {q.status === "pending" && mine && withName ? <p className="mt-2 font-semibold text-foreground-950">This is your own request. Another Admin must decide.</p> : null}
    {q.status === "pending" && mine && q.kind !== "location" ? <div className="mt-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => cancelRequest(q.id))}>Cancel this request</Button></div> : null}
  </div>;
}
