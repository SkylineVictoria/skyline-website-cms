// SCHEDULE-REQUESTS (owner 2026-12-10: "admin approve trainers class and students schedule"): one page for the Admin / RTO Manager with
// (1) trainers' reschedule requests (RESCHEDULE-APPROVAL: the class stays where it is until approved; Approve runs the trainer's move with
// the usual checks and tells the students, Reject needs a reason, "Change and approve" opens the reschedule with the Admin's own time) and
// (2) students' leave requests (STUDENT-ABSENCE: approved days start the student's register line as Excused). Data:
// class_reschedule_requests_list / class_reschedule_decide, student_absence_requests_list / student_absence_decide (20261211020000).
// rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): the approval lists; server checks every decision; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import { supabase } from "@/pages/admin/lib/supabase";
import { whenText } from "@/pages/admin/lib/reschedule";
import LeaveApprovals from "@/pages/admin/components/hrms/LeaveApprovals";
import { decideDeferral, listDeferralRequests, type DeferralRequest } from "@/lib/qualification";

export interface RescheduleRequest {
  id: string; sessionId: string; kind: "apply" | "later" | "from_here"; status: "pending" | "approved" | "rejected" | "cancelled";
  requestedAt: string; decidedAt: string | null; decisionNote: string | null; requestedBy: string | null; proposal: string; reason: string; note: string;
  class: { date: string; start: string; end: string; unitCode: string | null; unitName: string | null; batch: string | null; status: string } | null;
}
export interface AbsenceRequest {
  id: string; studentId: string; student: string | null; from: string; to: string; reason: string; note: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled"; requestedAt: string; decidedAt: string | null; decisionNote: string | null; classes: number;
}

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const at = (t: string) => new Date(t).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const btn = "rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-50";

/** Reject with a reason: a small drawer (no centred popups). */
function RejectDrawer({ title, onClose, onReject }: { title: string; onClose: () => void; onReject: (note: string) => Promise<void> }) {
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <Drawer title={title} onClose={onClose} width="narrow" testId="approval-reject">
    <div className="space-y-3 p-4 sm:p-5">
      <label className="block text-sm font-semibold text-foreground-800" htmlFor="reject-note">Why is it rejected? (the person sees this)</label>
      <textarea id="reject-note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-md border border-background-300 px-3 py-2 text-sm" />
      {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={`${btn} border border-background-300`}>Cancel</button>
        <button type="button" disabled={!note.trim() || busy} data-testid="approval-reject-send" className={`${btn} bg-red-600 text-white hover:bg-red-700`}
          onClick={() => { setBusy(true); setError(""); onReject(note.trim()).catch((e: Error) => { setError(e.message); setBusy(false); }); }}>{busy ? "Rejecting…" : "Reject"}</button>
      </div>
    </div>
  </Drawer>;
}

// RESOURCE-CALENDAR-REQUESTS (owner 2026-12-10): the same lists also hold students' deferral requests (qualification_deferral_decide) and
// staff leave (LeaveApprovals: a trainer's classes on the leave days get their new time there), and open in the Resource calendar's
// Requests drawer (embedded: no page heading).
// rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
/** waitingOnly (Overview, SCHEDULE-APPROVALS-OVERVIEW): only trainer reschedules and student leave, only when something waits; nothing otherwise. */
export default function ScheduleApprovalsPage({ embedded = false, onChanged, waitingOnly = false }: { embedded?: boolean; onChanged?: () => void; waitingOnly?: boolean } = {}) {
  const [moves, setMoves] = useState<RescheduleRequest[] | null>(null);
  const [leave, setLeave] = useState<AbsenceRequest[] | null>(null);
  const [defers, setDefers] = useState<DeferralRequest[] | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState("");
  const [rejecting, setRejecting] = useState<{ kind: "move" | "leave" | "defer"; id: string; title: string } | null>(null);
  const [changing, setChanging] = useState<RescheduleRequest | null>(null);
  const load = useCallback(() => {
    void supabase.rpc("class_reschedule_requests_list").then(({ data, error: e }) => {
      if (e) { setError(e.message); setMoves([]); return; }
      setMoves(((data as { requests?: RescheduleRequest[] } | null)?.requests ?? []).filter((r) => r.status === "pending"));
    });
    void supabase.rpc("student_absence_requests_list").then(({ data, error: e }) => { if (e) { setError(e.message); setLeave([]); return; } setLeave((data ?? []) as AbsenceRequest[]); });
    // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): only waiting deferrals are listed; no configurable value.
    listDeferralRequests().then((r) => setDefers(r.filter((d) => d.status === "pending")), (e: Error) => { setError(e.message); setDefers([]); });
  }, []);
  useEffect(load, [load]);
  useDataChanged(load);

  const decideMove = async (id: string, approve: boolean, note: string | null = null) => {
    setBusy(id); setError(""); setNotice("");
    const { error: e } = await supabase.rpc("class_reschedule_decide", { p_request: id, p_approve: approve, p_note: note });
    setBusy("");
    if (e) throw new Error(e.message);
    setNotice(approve ? "Approved: the class moved and the students were told." : "Rejected: the class stays where it is; the trainer sees why.");
    load();
  };
  const decideLeave = async (id: string, approve: boolean, note: string | null = null) => {
    setBusy(id); setError(""); setNotice("");
    const { error: e } = await supabase.rpc("student_absence_decide", { p_id: id, p_approve: approve, p_note: note });
    setBusy("");
    if (e) throw new Error(e.message);
    setNotice(approve ? "Approved: the student shows as Excused on those days' registers." : "Rejected: the student sees why.");
    load();
  };
  const decideDefer = async (id: string, approve: boolean, note: string | null = null) => {
    setBusy(id); setError(""); setNotice("");
    try { await decideDeferral(id, approve, note ?? undefined); } finally { setBusy(""); }
    // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
    setNotice(approve ? "Approved: the Qualification is deferred for those dates." : "Rejected: the student sees why.");
    load(); onChanged?.();
  };
  const run = (p: Promise<void>) => { p.then(() => onChanged?.(), (e: Error) => setError(e.message)); };

  if (waitingOnly && !moves?.length && !leave?.length) return null;
  return (
    // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
    <div className={embedded ? "space-y-5" : "mx-auto max-w-5xl space-y-6 pb-10"} data-testid="schedule-approvals">
      {embedded || waitingOnly ? null : <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">Learning</p>
        <h1 className="font-heading text-2xl font-semibold text-foreground-950">Schedule approvals</h1>
        <p className="mt-1 max-w-3xl text-sm text-foreground-600">Trainers' class reschedules and students' leave wait here for an Admin. Nothing changes until you approve.</p>
      </div>}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {notice ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p> : null}

      {/* // rule-policy: technical schedule-approvals-overview 2026-12-23 owner (SCHEDULE-APPROVALS-OVERVIEW): business card editor fields and display; no configurable value. */}
      {waitingOnly && !moves?.length ? null : <section className="rounded-xl border border-background-200 bg-white p-4 sm:p-5" data-testid="approvals-moves">
        <h2 className="font-heading text-base font-semibold text-foreground-950">Class reschedules from trainers {moves?.length ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{moves.length}</span> : null}</h2>
        {moves === null ? <LoadingState variant="list" label="Loading reschedules" /> : !moves.length ? <p className="mt-2 text-sm text-foreground-500">Nothing waiting.</p>
          : <ul className="mt-2 divide-y divide-background-100">{moves.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`approval-move-${r.id}`}>
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-foreground-950">{r.class?.unitCode ?? "Class"}{r.class?.unitName ? ` · ${r.class.unitName}` : ""}{r.class?.batch ? <span className="font-normal text-foreground-600"> · {r.class.batch}</span> : null}</p>
                <p className="text-foreground-700"><span className="line-through">{r.class ? whenText(r.class.date, r.class.start, r.class.end) : ""}</span> → <b>{r.proposal}</b></p>
                <p className="text-xs text-foreground-600">{[r.requestedBy ? `Asked by ${r.requestedBy}` : "", at(r.requestedAt), r.reason ? `Reason: ${r.reason.replace(/_/g, " ")}` : "", r.note].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!!busy} data-testid="approval-move-approve" onClick={() => run(decideMove(r.id, true))} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`}>Approve</button>
                {r.kind === "apply" ? <button type="button" disabled={!!busy} onClick={() => setChanging(r)} className={`${btn} border border-background-300 bg-white hover:bg-background-100`}>Change and approve</button> : null}
                <button type="button" disabled={!!busy} data-testid="approval-move-reject" onClick={() => setRejecting({ kind: "move", id: r.id, title: "Reject the reschedule" })} className={`${btn} border border-red-200 bg-white text-red-700 hover:bg-red-50`}>Reject</button>
              </div>
            </li>))}</ul>}
      </section>}

      {/* // rule-policy: technical schedule-approvals-overview 2026-12-23 owner (SCHEDULE-APPROVALS-OVERVIEW): business card editor fields and display; no configurable value. */}
      {waitingOnly && !leave?.length ? null : <section className="rounded-xl border border-background-200 bg-white p-4 sm:p-5" data-testid="approvals-leave">
        <h2 className="font-heading text-base font-semibold text-foreground-950">Student leave {leave?.length ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{leave.length}</span> : null}</h2>
        {leave === null ? <LoadingState variant="list" label="Loading leave" /> : !leave.length ? <p className="mt-2 text-sm text-foreground-500">Nothing waiting.</p>
          : <ul className="mt-2 divide-y divide-background-100">{leave.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`approval-leave-${a.id}`}>
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-foreground-950">{a.student ?? "Student"}</p>
                <p className="text-foreground-700">{day(a.from)}{a.to !== a.from ? ` – ${day(a.to)}` : ""} · {a.classes} class{a.classes === 1 ? "" : "es"}</p>
                <p className="text-xs text-foreground-600">{[`Reason: ${a.reason}`, a.note, `Asked ${at(a.requestedAt)}`].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!!busy} data-testid="approval-leave-approve" onClick={() => run(decideLeave(a.id, true))} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`}>Approve</button>
                <button type="button" disabled={!!busy} onClick={() => setRejecting({ kind: "leave", id: a.id, title: "Reject the leave" })} className={`${btn} border border-red-200 bg-white text-red-700 hover:bg-red-50`}>Reject</button>
              </div>
            </li>))}</ul>}
      </section>}

      {/* // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value. */}
      {waitingOnly ? null : <section className="rounded-xl border border-background-200 bg-white p-4 sm:p-5" data-testid="approvals-defer">
        <h2 className="font-heading text-base font-semibold text-foreground-950">Student deferrals {defers?.length ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{defers.length}</span> : null}</h2>
        {defers === null ? <LoadingState variant="list" label="Loading deferrals" /> : !defers.length ? <p className="mt-2 text-sm text-foreground-500">Nothing waiting.</p>
          : <ul className="mt-2 divide-y divide-background-100">{defers.map((d) => (
            // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
            <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`approval-defer-${d.id}`}>
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-foreground-950">{d.studentName ?? "Student"}{d.courseCode ? <span className="font-normal text-foreground-600"> · {d.courseCode} {d.courseName ?? ""}</span> : null}</p>
                <p className="text-foreground-700">From {day(d.effectiveOn)}, back {day(d.resumeDate)}</p>
                <p className="text-xs text-foreground-600">{[`Reason: ${d.reason}`, d.note, d.requestedVia === "student" ? "Asked by the student" : d.requestedBy ? `Asked by ${d.requestedBy}` : "", `Asked ${at(d.requestedAt)}`].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {/* // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value. */}
                <button type="button" disabled={!!busy} data-testid="approval-defer-approve" onClick={() => decideDefer(d.id, true).catch((e: Error) => setError(e.message))} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`}>Approve</button>
                <button type="button" disabled={!!busy} onClick={() => setRejecting({ kind: "defer", id: d.id, title: "Reject the deferral" })} className={`${btn} border border-red-200 bg-white text-red-700 hover:bg-red-50`}>Reject</button>
              </div>
            </li>))}</ul>}
      </section>}

      {/* // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value. */}
      {waitingOnly ? null : <section className="rounded-xl border border-background-200 bg-white p-4 sm:p-5" data-testid="approvals-staff-leave">
        <h2 className="mb-2 font-heading text-base font-semibold text-foreground-950">Staff leave</h2>
        {/* // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value. */}
        <p className="mb-3 text-sm text-foreground-600">A trainer's classes on the leave days get their new time here before the leave is approved.</p>
        <LeaveApprovals />
      </section>}

      {rejecting ? <RejectDrawer title={rejecting.title} onClose={() => setRejecting(null)}
        onReject={async (note) => { await (rejecting.kind === "move" ? decideMove(rejecting.id, false, note) : rejecting.kind === "defer" ? decideDefer(rejecting.id, false, note) : decideLeave(rejecting.id, false, note)); setRejecting(null); onChanged?.(); }} /> : null}
      {/* The Admin's own time: their direct move applies; the trainer's request is then closed. */}
      {changing ? <RescheduleClassDialog sessionId={changing.sessionId} onClose={() => setChanging(null)}
        // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
        onDone={(msg) => { const id = changing.id; setChanging(null); void supabase.rpc("class_reschedule_cancel", { p_request: id }).then(() => { setNotice(`${msg} The trainer's request was closed.`); load(); onChanged?.(); }); }} /> : null}
    </div>
  );
}
