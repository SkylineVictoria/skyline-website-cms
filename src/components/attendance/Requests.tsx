// STAFF-ATTENDANCE (owner 2026-12-24): location and correction requests: what is asked, why, and the manager's decision. The original time is always kept.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; who may decide is checked in the database.
import { useState } from "react";
import { Badge, Button, TextInput } from "@/pages/admin/components/ui";
import { cancelRequest, decideRequest, KIND_TEXT, type AttRequest } from "@/lib/attendance";
import { announceDataChanged } from "@/lib/liveData";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/hrTime";

const STATUS = { pending: "Waiting", approved: "Approved", refused: "Refused", cancelled: "Cancelled" } as const;
function requestLines(q: AttRequest): string[] {
  if (q.kind === "location") return [`${KIND_TEXT[q.event?.kind ?? "in"]} at ${fmtTime(q.event?.at, q.timeZone)} ${q.event?.place === "outside" ? `outside the office${q.event.distance != null ? ` (${q.event.distance} m away)` : ""}` : "without a usable location"}`];
  if (q.kind === "old_punch") return q.changes.map((c) => `Old punch: in ${fmtDateTime(c.oldIn, q.timeZone)}, punch out ${fmtDateTime(c.at, q.timeZone)}`);
  return q.changes.map((c) => c.action === "add" ? `Add ${KIND_TEXT[c.kind ?? "in"].toLowerCase()} at ${fmtTime(c.at, q.timeZone)}` : c.action === "remove" ? `Remove ${KIND_TEXT[c.wasKind ?? "in"].toLowerCase()} at ${fmtTime(c.was, q.timeZone)}`
    : `${KIND_TEXT[c.wasKind ?? "in"]}: ${fmtTime(c.was, q.timeZone)} to ${fmtTime(c.at, q.timeZone)}`);
}
export default function RequestCard({ q, canDecide = false, mine = false, showName = false, onDone }: { q: AttRequest; canDecide?: boolean; mine?: boolean; showName?: boolean; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await work(); announceDataChanged(); onDone(); } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); } finally { setBusy(false); }
  };
  return <div className="rounded-md border border-background-200 bg-white p-3 text-sm" data-testid="att-request" data-status={q.status}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold text-foreground-950">{showName ? `${q.name} · ` : ""}{q.kind === "location" ? "Location" : q.kind === "old_punch" ? "Old punch" : "Correction"} · {fmtDate(q.date)}</p>
      <Badge tone={q.status === "pending" ? "warn" : "muted"}>{STATUS[q.status]}</Badge>
    </div>
    <ul className="mt-1 list-inside list-disc text-foreground-800">{requestLines(q).map((l) => <li key={l}>{l}</li>)}</ul>
    <p className="mt-1 text-foreground-600">Reason: {q.reason}</p>
    <p className="text-xs text-foreground-500">Asked {fmtDateTime(q.createdAt, q.timeZone)}{q.decidedAt && q.status !== "cancelled" ? ` · ${STATUS[q.status].toLowerCase()} by ${q.decidedBy || "an Admin"} ${fmtDateTime(q.decidedAt, q.timeZone)}${q.note ? `: ${q.note}` : ""}` : ""}</p>
    {error ? <p role="alert" className="mt-2 text-primary-800">{error}</p> : null}
    {q.status === "pending" && canDecide ? <div className="mt-2 flex flex-wrap items-center gap-2">
      <div className="min-w-[180px] flex-1"><TextInput aria-label="Note" placeholder="Note (needed to refuse)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
      <Button size="sm" disabled={busy} onClick={() => void run(() => decideRequest(q.id, true, note))} data-testid="request-approve">Approve</Button>
      <Button size="sm" variant="outline" disabled={busy || !note.trim()} onClick={() => void run(() => decideRequest(q.id, false, note))} data-testid="request-refuse">Refuse</Button>
    </div> : null}
    {q.status === "pending" && mine && q.kind !== "location" ? <div className="mt-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => cancelRequest(q.id))}>Cancel this request</Button></div> : null}
  </div>;
}
