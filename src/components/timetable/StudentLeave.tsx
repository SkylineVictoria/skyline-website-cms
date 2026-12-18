// STUDENT-ABSENCE (owner 2026-12-10: student leave = an absence request an Admin approves; approved days start the register line as
// Excused): the student's leave form and their requests, opened from My schedule. Data: portal_absence_info / portal_absence_request /
// portal_absence_cancel (20261211020000); the server checks the dates (from today on), the reason and overlaps.
// rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): the student's leave form; server checks; no configurable value.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import type { AbsenceRequest } from "@/pages/admin/lms/ScheduleApprovalsPage";
import { ABSENCE_LABEL, ABSENCE_TONE } from "@/components/timetable/absenceLabels";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const INPUT = "w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm";
const LABEL = "mb-1 block text-xs font-semibold text-foreground-700";

export default function StudentLeaveDrawer({ initialFrom, today, reasons, requests, onClose, onChanged }: { initialFrom: string; today: string; reasons: string[];
  requests: AbsenceRequest[]; onClose: () => void; onChanged: (message: string) => void }) {
  const [from, setFrom] = useState(initialFrom && initialFrom >= today ? initialFrom : today);
  const [to, setTo] = useState(initialFrom && initialFrom >= today ? initialFrom : today);
  const [reason, setReason] = useState(""); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  // rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): "Other" needs words, as the server checks; no configurable value.
  const ready = !!from && !!to && to >= from && !!reason && (reason !== "Other" || !!note.trim());
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("portal_absence_request", { p_from: from, p_to: to, p_reason: reason, p_note: note.trim() || null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as AbsenceRequest;
    onChanged(`Leave asked for ${day(r.from)}${r.to !== r.from ? ` – ${day(r.to)}` : ""} (${r.classes} class${r.classes === 1 ? "" : "es"}). The college approves or rejects it; you see the answer here.`);
  };
  const withdraw = async (id: string) => {
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("portal_absence_cancel", { p_id: id });
    setBusy(false);
    if (e) { setError(e.message); return; }
    onChanged("Your leave request was withdrawn.");
  };
  return (
    <Drawer title="Apply for leave" onClose={onClose} width="narrow" testId="student-leave-drawer">
      <div className="space-y-4 p-4 sm:p-5">
        <p className="text-sm text-foreground-600">Tell the college the days you can't come. Once an Admin approves, you show as excused on those days' registers. For a longer break, ask for a deferral instead.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={LABEL} htmlFor="leave-from">First day</label><DatePicker id="leave-from" type="date" min={today} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} className={INPUT} /></div>
          <div><label className={LABEL} htmlFor="leave-to">Last day</label><DatePicker id="leave-to" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} className={INPUT} /></div>
        </div>
        <div><label className={LABEL} htmlFor="leave-reason">Reason</label>
          <SearchableSelect id="leave-reason" value={reason} onChange={(e) => setReason(e.target.value)} className={INPUT} data-testid="leave-reason">
            <option value="">Choose a reason</option>{reasons.map((r) => <option key={r} value={r}>{r}</option>)}</SearchableSelect></div>
        <div><label className={LABEL} htmlFor="leave-note">{reason === "Other" ? "What is the reason?" : "Anything else (optional)"}</label>
          <textarea id="leave-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} /></div>
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold">Cancel</button>
          <button type="button" disabled={!ready || busy} onClick={() => void send()} data-testid="leave-send" className="rounded-md bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Sending…" : "Send request"}</button>
        </div>
        {requests.length ? <section className="rounded-xl border border-background-200 bg-white p-4">
          <h3 className="font-heading text-sm font-semibold text-foreground-950">My leave requests</h3>
          <ul className="mt-2 divide-y divide-background-100">{requests.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0"><b>{day(r.from)}{r.to !== r.from ? ` – ${day(r.to)}` : ""}</b> <span className="text-foreground-600">· {r.reason}</span>
              {r.status === "rejected" && r.decisionNote ? <span className="block text-xs text-red-700">{r.decisionNote}</span> : null}</span>
            <span className="flex items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${ABSENCE_TONE[r.status]}`}>{ABSENCE_LABEL[r.status]}</span>
              {/* // rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): a waiting request, or approved leave not started yet, can be withdrawn; no configurable value. */}
              {r.status === "pending" || (r.status === "approved" && r.from > today) ? <button type="button" disabled={busy} onClick={() => void withdraw(r.id)} className="text-xs font-semibold text-primary-700 hover:underline">Withdraw</button> : null}</span>
          </li>)}</ul>
        </section> : null}
      </div>
    </Drawer>
  );
}
