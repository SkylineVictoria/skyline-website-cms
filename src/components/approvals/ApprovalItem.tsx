// ATTENDANCE-APPROVALS (owner 2026-12-24): one waiting request: who, what, when, old and new, reason, how long it has waited, and the decision.
// rule-policy: technical attendance-approvals 2026-12-24 owner (ATTENDANCE-APPROVALS): layout; who may decide is checked in the database.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/pages/admin/components/ui";
import LeaveClassMoves, { type LeaveClass, type LeaveClassMove } from "@/components/timetable/LeaveClassMoves";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import { supabase } from "@/pages/admin/lib/supabase";
import { APPROVAL_KINDS, waitedLong, waitedText, type Approval } from "@/lib/approvals";
import { requestLines } from "@/lib/attendance";
import { announceDataChanged } from "@/lib/liveData";
import { decideLeave, leaveEvidenceUrl } from "@/lib/hrmsApi";
import { fmtDate, fmtDateTime } from "@/lib/hrTime";
import DecideButtons from "./DecideButtons";

export default function ApprovalItem({ a, onDone }: { a: Approval; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [classes, setClasses] = useState<LeaveClass[] | null>(null); // a trainer's classes on the leave days that still need a new time
  const [picks, setPicks] = useState<Record<string, LeaveClassMove>>({});
  const [changing, setChanging] = useState(false);
  const decide = APPROVAL_KINDS.find((k) => k.kind === a.kind)?.decide;
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError("");
    try { await work(); announceDataChanged(); onDone(done); } catch (e) { setError(e instanceof Error ? e.message : "The decision could not be saved. Please try again."); } finally { setBusy(false); }
  };
  const onDecide = (approve: boolean, note: string) => void (async () => {
    // LEAVE-CLASS-MOVES: a trainer's classes on the leave days get their new time first
    if (a.kind === "leave" && approve) {
      setBusy(true); setError("");
      const { data, error: e } = await supabase.rpc("hr_leave_classes", { p_id: a.id });
      setBusy(false);
      if (e) { setError(e.message); return; }
      if ((data as LeaveClass[]).length) { setClasses(data as LeaveClass[]); return; }
    }
    if (decide) await run(() => decide(a, approve, note), `${a.who}: ${approve ? "approved" : "refused"}.`);
  })();
  const ready = !!classes && classes.every((c) => c.move || picks[c.id]);
  return <li className="rounded-md border border-background-200 bg-white p-3 text-sm" data-testid="approval-item" data-kind={a.kind}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <p className="font-semibold text-foreground-950">{a.who}</p>
      <p className={`text-xs font-semibold ${waitedLong(a.at) ? "text-red-700" : "text-foreground-600"}`} data-testid="approval-waited">{waitedText(a.at)}</p>
    </div>
    {a.what ? <p className="text-foreground-800">{a.what}</p> : null}
    {a.from ? <p className="text-foreground-800">{fmtDate(a.from)}{a.to && a.to !== a.from ? ` to ${fmtDate(a.to)}` : ""}</p> : null}
    {a.att ? <ul className="mt-1 list-inside list-disc text-foreground-800">{requestLines(a.att).map((l) => <li key={l}>{l}</li>)}</ul> : null}
    {a.old || a.new ? <p className="text-foreground-800">{a.old ? <><span className="line-through">{a.old}</span> → </> : null}<b>{a.new}</b></p> : null}
    {a.reason ? <p className="mt-1 break-words text-foreground-600">Reason: {a.reason}</p> : null}
    <p className="mt-1 text-xs text-foreground-500">Asked {fmtDateTime(a.at)}{a.evidence ? <> · <button type="button" className="cursor-pointer underline" onClick={() => void leaveEvidenceUrl(a.evidence as string).then((u) => window.open(u, "_blank", "noopener"), () => setError("The evidence could not be opened."))}>Evidence</button></> : null}</p>
    {error ? <p role="alert" className="mt-2 text-primary-800">{error}</p> : null}
    {a.mine ? <p className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 font-semibold text-amber-900" data-testid="approval-own">This is your own request. Another Admin must decide.</p>
      : classes ? <div className="mt-3 space-y-3">
        <LeaveClassMoves admin classes={classes} from={a.from ?? ""} to={a.to ?? a.from ?? ""} profileId={a.profileId} picks={picks} onPick={(id, m) => setPicks((x) => ({ ...x, [id]: m }))} />
        <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => setClasses(null)}>Back</Button>
          <Button size="sm" disabled={busy || !ready} onClick={() => void run(() => decideLeave(a.id, "approved", "", Object.entries(picks).map(([sessionId, m]) => ({ sessionId, date: m.date, start: m.start, roomId: m.roomId, trainerId: m.trainerId }))), `${a.who}: approved.`)}>Approve with these class times</Button></div>
      </div>
      : decide ? <DecideButtons busy={busy} cannot={a.cannot} onDecide={onDecide} /> : null}
    {a.link || a.sessionId ? <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
      {a.link ? <Link to={a.link} className="text-primary-700 hover:underline" data-testid="approval-open">{decide ? "Open" : "Open to decide"}</Link> : null}
      {a.sessionId && !a.mine ? <button type="button" className="cursor-pointer text-primary-700 hover:underline" onClick={() => setChanging(true)}>Give it another time</button> : null}
    </div> : null}
    {/* the Admin's own time applies at once; the trainer's request is then closed */}
    {changing && a.sessionId ? <RescheduleClassDialog sessionId={a.sessionId} onClose={() => setChanging(false)} onDone={() => { setChanging(false); void run(async () => { await supabase.rpc("class_reschedule_cancel", { p_request: a.id }); }, `${a.who}: the class has your time.`); }} /> : null}
  </li>;
}
