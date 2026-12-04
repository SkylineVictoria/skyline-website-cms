import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { SectionTabs } from "@/pages/admin/components/ui";
import StudentProfilePanel from "@/components/students/StudentProfilePanel";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import MySigningDocuments from "@/components/signing/MySigningDocuments";
import ProgressList, { type Progress } from "@/components/assessment/ProgressList";
import StudyProgress, { type ProgressCourse } from "@/pages/admin/components/StudyProgress";
import { asmStudent } from "@/lib/assessment/api";
import PortalDocumentsPage from "@/pages/agency/documents/page";
import MyAttendance from "@/pages/agency/learning/MyAttendance";
import { PageHeading, PortalEmpty, PortalError, PortalLoading, PortalModal } from "@/pages/agency/components/PortalUI";
import { supabase } from "@/pages/admin/lib/supabase";
import { DOCUMENT_KIND_LABELS, formatQualificationDate, openQualificationDocument, qualificationTone, type PortalQualification } from "@/lib/qualification";

type MyQualification = PortalQualification & { type: string };
// DEFERRAL-REQUESTS-PORTAL (owner, 2026-12-04: "not able to see where the student can request a deferral"): the student asks for a
// deferral here; an Admin approves or rejects it; the answer (and the reason of a rejection) is shown on the course.
type MyDeferral = { id: string; enrolmentId: string; effectiveOn: string; resumeDate: string; reason: string; status: "pending" | "approved" | "rejected";
  requestedAt: string; decidedAt: string | null; rejectReason: string | null };
type DeferralInfo = { reasons: { label: string; isOther: boolean }[]; requests: MyDeferral[] };

const INPUT = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const today = () => new Date().toISOString().slice(0, 10);
const nextDay = (d: string) => { if (!d) return undefined; const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + 1); return x.toISOString().slice(0, 10); };

// PORTAL-MY-RECORD (owner, 2026-12-04: "share the same view the admin sees for the student, with separate tabs"): the admin's student record
// tabs, read-only and only the student's own data. aXcelerate is a staff tab and is not shown.
// rule-policy: technical portal-my-record 2026-12-04 owner (PORTAL-MY-RECORD): the student's record tabs; fixed layout, no configurable value.
const RECORD_TABS = [
  { id: "qualification", label: "Qualification", icon: "ri-graduation-cap-line" }, { id: "profile", label: "Profile & applications", icon: "ri-user-line" },
  { id: "fees", label: "Fees", icon: "ri-bill-line" }, { id: "documents", label: "Documents", icon: "ri-folder-line" },
  { id: "progress", label: "Progress & attendance", icon: "ri-line-chart-line" }, { id: "signing", label: "Signing", icon: "ri-quill-pen-line" },
];

/** Student portal › My record: the student's own record in the admin's tabs. */
export default function MyRecordPage() {
  const [params, setParams] = useSearchParams();
  const tab = RECORD_TABS.some((t) => t.id === params.get("tab")) ? (params.get("tab") as string) : "qualification";
  return (
    <div data-testid="my-record">
      <PageHeading eyebrow="Study" title="My record" description="Your course, profile, fees, documents, progress and documents to sign: the record the college keeps for you." />
      <div className="mt-5"><SectionTabs tabs={RECORD_TABS} active={tab} onChange={(id) => setParams(id === "qualification" ? {} : { tab: id }, { replace: true })} /></div>
      {tab === "qualification" ? <MyQualification />
        : tab === "profile" ? <div className="space-y-4">
            <StudentProfilePanel mode="student" />
            <p className="text-sm text-foreground-600">Your applications are in <Link to="/agency/applications" className="font-semibold text-primary-700 hover:underline">My applications</Link>.</p>
          </div>
        : tab === "fees" ? <StudentFeesPanel mine />
        : tab === "documents" ? <PortalDocumentsPage embedded />
        : tab === "progress" ? <MyProgress />
        : <MySigningDocuments />}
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
            const canAsk = ["active", "tentative"].includes(q.status) && latest?.status !== "pending";
            return (
            <section key={q.id} className="rounded-card border border-background-200 bg-background-50 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-heading text-base font-semibold text-foreground-900">{[q.courseCode, q.courseName].filter(Boolean).join(" ")}</h2>
                  {q.intakeName ? <p className="text-sm text-foreground-600">{q.intakeName}</p> : null}
                </div>
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${qualificationTone(q.status)}`}>{q.label}</span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-foreground-500">Start</dt><dd className="text-foreground-900">{formatQualificationDate(q.startDate) || "Not set"}</dd></div>
                <div><dt className="text-xs text-foreground-500">End</dt><dd className="text-foreground-900">{formatQualificationDate(q.endDate) || "Not set"}</dd></div>
                {q.resumeDate ? <div><dt className="text-xs text-foreground-500">Resumes</dt><dd className="text-foreground-900">{formatQualificationDate(q.resumeDate)}</dd></div> : null}
              </dl>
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
              {canAsk ? <div className="mt-4 border-t border-background-200 pt-3">
                <button type="button" onClick={() => { setNotice(""); setAsking(q); }} data-testid="my-deferral-request"
                  className="inline-flex items-center gap-1.5 rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">
                  <i className="ri-pause-circle-line" aria-hidden="true" />Request a deferral</button>
              </div> : null}
            </section>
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
        <p className="text-sm text-foreground-600">Your college reviews the request and approves or rejects it. Your status stays {q.label} until then.</p>
        <div><label className={LABEL} htmlFor="my-deferral-reason">Reason</label>
          <select id="my-deferral-reason" className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose a reason</option>{reasons.map((r) => <option key={r.label} value={r.label}>{r.label}</option>)}</select></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={LABEL} htmlFor="my-deferral-from">Defer from</label><input id="my-deferral-from" type="date" className={INPUT} min={today()} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={LABEL} htmlFor="my-deferral-back">Back on</label><input id="my-deferral-back" type="date" className={INPUT} min={nextDay(from)} value={back} onChange={(e) => setBack(e.target.value)} /></div>
        </div>
        <div><label className={LABEL} htmlFor="my-deferral-note">{picked?.isOther ? "What is the reason?" : "Anything else (optional)"}</label>
          <textarea id="my-deferral-note" rows={3} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </PortalModal>
  );
}
