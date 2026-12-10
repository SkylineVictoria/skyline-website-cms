// DEFERRAL-VIEW-SPEED (owner, 2026-12-04: "once the student sends the request, the admin gets it on the dashboard to approve or reject"):
// the waiting deferral requests (staff or student) with the student, course and dates; Review opens the same approve / reject popup as the
// Students list. Hidden when nothing waits or the list can't be read.
// rule-policy: technical deferral-view-speed 2026-12-04 owner (DEFERRAL-VIEW-SPEED): the waiting requests, shown only; the database decides; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Link } from "react-router-dom";
import { Card } from "@/pages/admin/components/ui";
import { DeferralDialog } from "@/pages/admin/components/QualificationRecord";
import { formatQualificationDate, getQualification, listDeferralRequests, type DeferralRequest, type QualificationDetail } from "@/lib/qualification";

type Waiting = DeferralRequest & { studentName?: string | null; courseCode?: string | null; courseName?: string | null };

export default function DeferralRequestsCard() {
  const [rows, setRows] = useState<Waiting[] | null>(null);
  const [open, setOpen] = useState<QualificationDetail | null>(null);
  const [opening, setOpening] = useState("");
  const [message, setMessage] = useState("");
  const [done, setDone] = useState("");
  const load = useCallback(() => { listDeferralRequests().then((r) => setRows(r as Waiting[]), () => setRows([])); }, []);
  useEffect(() => { load(); }, [load]);
  useDataChanged(load);
  const review = async (r: Waiting) => {
    setOpening(r.id); setMessage("");
    try { setOpen(await getQualification(r.enrolmentId)); } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    setOpening("");
  };
  if (!rows || (!rows.length && !message && !done)) return null;
  return <Card className="mb-6 border-amber-300 p-5" data-testid="dashboard-deferral-requests">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="grid h-9 w-9 place-items-center rounded-lg bg-amber-100 text-lg text-amber-800"><i className="ri-time-line" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1"><h2 className="font-heading text-base font-semibold text-foreground-950">Deferral requests waiting ({rows.length})</h2>
        <p className="text-xs text-foreground-600">Approve or reject each one; the student sees the answer on My Qualification.</p></div>
      <Link to="/admin/students" className="text-xs font-semibold text-primary-700 hover:underline">Students list</Link>
    </div>
    {message ? <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">{message}</p> : null}
    {done ? <p role="status" className="mb-2 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{done}</p> : null}
    <ul className="divide-y divide-background-200 overflow-hidden rounded-lg border border-background-200">
      {rows.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-sm">
        <span className="min-w-[12rem] flex-1"><b className="text-foreground-950">{r.studentName ?? "Student"}</b>
          <span className="block text-xs text-foreground-600">{[r.courseCode, r.courseName].filter(Boolean).join(" ")}</span></span>
        <span className="text-xs text-foreground-700">{formatQualificationDate(r.effectiveOn)} → back {formatQualificationDate(r.resumeDate)}<span className="block text-foreground-500">{r.reason}</span></span>
        <span className="text-xs text-foreground-500">{r.requestedVia === "student" ? "By the student" : r.requestedBy ? `By ${r.requestedBy}` : "By staff"} · {formatQualificationDate(r.requestedAt.slice(0, 10))}</span>
        <button type="button" onClick={() => void review(r)} disabled={opening === r.id} data-testid="dashboard-deferral-review"
          className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{opening === r.id ? "Opening…" : "Review"}</button>
      </li>)}
    </ul>
    {open ? <DeferralDialog q={open} onClose={() => setOpen(null)} onDone={(msg) => { setOpen(null); setMessage(""); setDone(msg); load(); }} /> : null}
  </Card>;
}
