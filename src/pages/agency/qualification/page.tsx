import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { SectionTabs } from "@/pages/admin/components/ui";
import StudentProfilePanel from "@/components/students/StudentProfilePanel";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import ProgressList, { type Progress } from "@/components/assessment/ProgressList";
import StudyProgress, { type ProgressCourse } from "@/pages/admin/components/StudyProgress";
import { asmStudent } from "@/lib/assessment/api";
import MyAttendance from "@/pages/agency/learning/MyAttendance";
import { EnrolmentDetail } from "@/pages/admin/lms/EnrolmentsWorkspacePage";
import { PageHeading, PortalEmpty, PortalError, PortalLoading, PortalModal } from "@/pages/agency/components/PortalUI";
import { supabase } from "@/pages/admin/lib/supabase";
import { deferralReturnOptions, DOCUMENT_KIND_LABELS, formatQualificationDate, openQualificationDocument, qualificationTone, returnOptionLabel, type PortalQualification, type ReturnOption } from "@/lib/qualification";

type MyQualification = PortalQualification & { type: string };
// DEFERRAL-REQUESTS-PORTAL (owner, 2026-12-04: "not able to see where the student can request a deferral"): the student asks for a
// deferral here; an Admin approves or rejects it; the answer (and the reason of a rejection) is shown on the course.
type MyDeferral = { id: string; enrolmentId: string; effectiveOn: string; resumeDate: string; reason: string; status: "pending" | "approved" | "rejected";
  requestedAt: string; decidedAt: string | null; rejectReason: string | null };
type DeferralInfo = { reasons: { label: string; isOther: boolean }[]; requests: MyDeferral[] };

const INPUT = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const today = () => new Date().toISOString().slice(0, 10);

// PORTAL-MY-RECORD (owner, 2026-12-04: "share the same view the admin sees for the student, with separate tabs"): the admin's student record
// tabs, read-only and only the student's own data. aXcelerate is a staff tab and is not shown.
// RECORD-TABS-TRIM (owner, 2026-12-04: "remove Documents and Signing"): the student has My documents and the dashboard for those.
// rule-policy: technical portal-my-record 2026-12-04 owner (PORTAL-MY-RECORD): the student's record tabs; fixed layout, no configurable value.
const RECORD_TABS = [
  { id: "qualification", label: "Qualification", icon: "ri-graduation-cap-line" }, { id: "profile", label: "Profile & applications", icon: "ri-user-line" },
  { id: "fees", label: "Fees", icon: "ri-bill-line" }, { id: "progress", label: "Progress & attendance", icon: "ri-line-chart-line" },
];

/** Student portal › My record: the student's own record in the admin's tabs. */
export default function MyRecordPage() {
  const [params, setParams] = useSearchParams();
  const tab = RECORD_TABS.some((t) => t.id === params.get("tab")) ? (params.get("tab") as string) : "qualification";
  return (
    <div data-testid="my-record">
      <PageHeading eyebrow="Study" title="My record" description="Your course, profile, fees and progress: the record the college keeps for you." />
      <div className="mt-5"><SectionTabs tabs={RECORD_TABS} active={tab} onChange={(id) => setParams(id === "qualification" ? {} : { tab: id }, { replace: true })} /></div>
      {tab === "qualification" ? <MyQualification />
        : tab === "profile" ? <div className="space-y-4">
            <StudentProfilePanel mode="student" />
            <p className="text-sm text-foreground-600">Your applications are in <Link to="/agency/applications" className="font-semibold text-primary-700 hover:underline">My applications</Link>.</p>
          </div>
        : tab === "fees" ? <StudentFeesPanel mine />
        : <MyProgress />}
    </div>
  );
}

/** Progress & attendance: units finished, attendance, and assessment results (as on the admin's tab, the student's own). */
function MyProgress() {
  const [courses, setCourses] = useState<ProgressCourse[] | null>(null);
  const [results, setResults] = useState<Progress | null>(null);
  const [resultsFailed, setResultsFailed] = useState(false);
  useEffect(() => { void supabase.rpc("student_my_progress").then(({ data }) => setCourses((data ?? []) as ProgressCourse[])); }, []);
  useEffect(() => { void asmStudent<Progress>("progress").then(setResults).catch(() => setResultsFailed(true)); }, []);
  return <div className="space-y-6">
    <section><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Units</h2>
      {courses === null ? <PortalLoading label="Loading your progress…" /> : courses.length ? <StudyProgress courses={courses} /> : <p className="text-sm text-foreground-600">No units yet.</p>}</section>
    <section><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Attendance</h2><MyAttendance /></section>
    <section><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Assessment results</h2>
      {results ? <ProgressList progress={results} onOpenAssignment={(id) => { window.location.href = `/agency/assessments/${id}`; }} /> : resultsFailed ? <PortalError /> : <PortalLoading label="Loading your results…" />}</section>
  </div>;
}

/** Qualification tab: each course the student is enrolled in (status, intake, dates), the documents they may see, and their deferral requests. */
function MyQualification() {
  const [rows, setRows] = useState<MyQualification[] | null>(null);
  const [deferral, setDeferral] = useState<DeferralInfo>({ reasons: [], requests: [] });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [asking, setAsking] = useState<MyQualification | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([supabase.rpc("portal_my_qualifications"), supabase.rpc("portal_deferral_info")]).then(([q, d]) => {
      if (!live) return;
      if (q.error) { setError(q.error.message); setRows([]); return; }
      setError(""); setRows((q.data ?? []) as MyQualification[]);
      if (!d.error && d.data) setDeferral(d.data as DeferralInfo);
    });
    return () => { live = false; };
  }, [reload]);
  const open = (id: string) => { void openQualificationDocument(id).catch((e) => setError(e instanceof Error ? e.message : String(e))); };
  return (
    <div data-testid="my-qualification">
      {/* // rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): wording only, intake becomes start date; fixed, no configurable value. */}
      <div className="space-y-4">
        {error ? <PortalError message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
        {notice ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p> : null}
        {rows === null ? <PortalLoading label="Loading your qualification…" />
          : rows.length === 0 ? <PortalEmpty icon="ri-graduation-cap-line" title="No qualification yet" message="Your qualification appears here once you are enrolled in a course." />
          : rows.map((q) => {
            const latest = deferral.requests.find((r) => r.enrolmentId === q.id);
            // rule-policy: technical deferral-requests-portal 2026-12-04 owner (DEFERRAL-REQUESTS-PORTAL): a deferral can be asked for while In Progress or Tentative, one at a time; no configurable value.
            return (
            <div key={q.id} className="space-y-3">
            {/* PORTAL-MY-QUALIFICATION (owner, 2026-12-04): the admin's enrolment view, read-only (header, Units / Details / Fees). */}
            <EnrolmentDetail id={q.id} student compact onChanged={async () => undefined}
              statusControl={<StatusMenu status={q.status} label={q.label} pending={latest?.status === "pending"} onRequest={() => { setNotice(""); setAsking(q); }} />} />
            <section className="rounded-card border border-background-200 bg-background-50 p-4 sm:p-5">
              <h2 className="font-heading text-sm font-semibold text-foreground-900">Deferral and course documents</h2>
              {latest?.status === "pending" ? <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid="my-deferral-pending">
                <i className="ri-time-line mr-1" aria-hidden="true" />Deferral requested on {formatQualificationDate(latest.requestedAt.slice(0, 10))}: {formatQualificationDate(latest.effectiveOn)} to {formatQualificationDate(latest.resumeDate)}. Waiting for approval.</p>
                : latest?.status === "rejected" ? <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
                  Your deferral request ({formatQualificationDate(latest.effectiveOn)} to {formatQualificationDate(latest.resumeDate)}) was not approved{latest.rejectReason ? `: ${latest.rejectReason}` : "."}</p>
                : latest?.status === "approved" && q.status === "deferred" ? <p className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                  Your deferral was approved: {formatQualificationDate(latest.effectiveOn)} to {formatQualificationDate(latest.resumeDate)}.</p> : null}
              {q.documents.length ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {q.documents.map((d) => (
                    <li key={d.id}>
                      <button type="button" onClick={() => open(d.id)} className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-background-300 px-2.5 py-1.5 text-xs text-foreground-800 hover:bg-background-100">
                        <i className="ri-file-download-line" aria-hidden="true" />{d.title}<span className="text-foreground-500">({DOCUMENT_KIND_LABELS[d.kind] ?? d.kind})</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 text-xs text-foreground-500">No documents yet.</p>}
            </section>
            </div>
            );
          })}
      </div>
      {asking ? <RequestDeferral q={asking} reasons={deferral.reasons} onClose={() => setAsking(null)}
        onDone={() => { setAsking(null); setNotice("Your deferral request was sent. You will see the answer here."); setReload((n) => n + 1); }} /> : null}
    </div>
  );
}

function RequestDeferral({ q, reasons, onClose, onDone }: { q: MyQualification; reasons: DeferralInfo["reasons"]; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState(today());
  const [back, setBack] = useState("");
  // DEFERRAL-RETURN-AT-UNIT-START (owner, 2026-12-04: "Back on must be the start date of the next unit"): only days a unit of the student starts
  const [returns, setReturns] = useState<ReturnOption[] | null>(null);
  useEffect(() => {
    let live = true;
    setReturns(null);
    if (!from) return;
    deferralReturnOptions(q.id, from, true).then((r) => { if (live) { setReturns(r); setBack((d) => (r.some((o) => o.date === d) ? d : "")); } }, () => { if (live) setReturns([]); });
    return () => { live = false; };
  }, [q.id, from]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picked = reasons.find((r) => r.label === reason);
  const ready = Boolean(picked && (!picked.isOther || note.trim()) && from && back && back > from);
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("portal_deferral_request", { p_enrolment: q.id, p_effective: from, p_resume: back, p_reason: reason, p_note: note.trim() || null });
    if (e) { setError(e.message); setBusy(false); return; }
    onDone();
  };
  return (
    <PortalModal open title="Request a deferral" description={[q.courseCode, q.courseName].filter(Boolean).join(" ")} onClose={onClose}
      footer={<div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold">Cancel</button>
        <button type="button" onClick={() => void send()} disabled={!ready || busy} data-testid="my-deferral-send"
          className="rounded-md bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Sending…" : "Send request"}</button>
      </div>}>
      <div className="space-y-3">
        <p className="text-sm text-foreground-600">Your college reviews the request and approves or rejects it. Your status stays {q.label} until then. You come back at the start of a unit, not in the middle of one.</p>
        <div><label className={LABEL} htmlFor="my-deferral-reason">Reason</label>
          <select id="my-deferral-reason" className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose a reason</option>{reasons.map((r) => <option key={r.label} value={r.label}>{r.label}</option>)}</select></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={LABEL} htmlFor="my-deferral-from">Defer from</label><input id="my-deferral-from" type="date" className={INPUT} min={today()} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={LABEL} htmlFor="my-deferral-back">Back on (a unit's start)</label>
            <select id="my-deferral-back" className={INPUT} value={back} disabled={!returns?.length} onChange={(e) => setBack(e.target.value)}>
              <option value="">{returns === null ? "Loading…" : returns.length ? "Choose the unit to come back to" : "No unit starts after that date"}</option>
              {(returns ?? []).map((o) => <option key={o.date} value={o.date}>{returnOptionLabel(o)}</option>)}</select></div>
        </div>
        <div><label className={LABEL} htmlFor="my-deferral-note">{picked?.isOther ? "What is the reason?" : "Anything else (optional)"}</label>
          <textarea id="my-deferral-note" rows={3} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </PortalModal>
  );
}

/** CHANGE-STATUS-PORTAL (owner, 2026-12-04: "add Change status drop-down on this page"; "combine drop-down"): the status badge is the
 * drop-down (as the admin's Students list); it lists the moves the student may ask for: a deferral (In Progress or Tentative), approved or
 * rejected by the college; one request at a time. */
// rule-policy: technical change-status-portal 2026-12-04 owner (CHANGE-STATUS-PORTAL): a student can only request a deferral; no configurable value.
function StatusMenu({ status, label, pending, onRequest }: { status: string; label: string; pending: boolean; onRequest: () => void }) {
  const [open, setOpen] = useState(false);
  const canAsk = ["active", "tentative"].includes(status) && !pending;
  return (
    <div className="relative" onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="my-status-menu" title="Change status"
        className={`inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-sm font-semibold hover:shadow-sm ${qualificationTone(status)}`}>
        {label}{pending ? <span className="text-xs font-normal">· deferral requested</span> : null} <i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
      {open ? <div role="menu" className="absolute left-0 z-30 mt-1 w-64 overflow-hidden rounded-lg border border-background-200 bg-white py-1 text-left shadow-lg">
        <p className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Change to (the college approves)</p>
        {canAsk ? <button type="button" role="menuitem" data-testid="my-deferral-request" onClick={() => { setOpen(false); onRequest(); }}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground-800 hover:bg-primary-50">
          <span className={`h-2.5 w-2.5 rounded-full border ${qualificationTone("deferred")}`} />Deferral requested</button>
          : <p className="px-3 py-2 text-xs text-foreground-500">{pending ? "Your deferral request is waiting for approval." : "No change can be asked for now. Contact the college."}</p>}
      </div> : null}
    </div>
  );
}
