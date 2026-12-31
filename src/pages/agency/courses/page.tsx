// MULTI-COURSE (owner 2026-12-23, MC-2): the courses of my business. Each course belongs to one agency; another agency on a different course of the
// same student never shows here, and this page shows nothing of it (only the student's name and contact details, and my own course).
// rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AgentStudentPaymentsDrawer } from "@/components/finance/AgentStudentPayments";
import { addAgencyCourseFile, DOCUMENT_KIND_LABELS, formatQualificationDate, openQualificationDocument, qualificationTone } from "@/lib/qualification";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";

type CourseRow = {
  id: string; studentId: string; studentName: string | null; email: string | null; phone: string | null; courseCode: string | null; courseName: string | null;
  status: string; label: string; agentName: string | null; startDate: string | null; endDate: string | null; resumeDate: string | null; coeNumber: string | null;
  documents: { id: string; kind: string; title: string; fileName: string | null }[];
};

export default function AgencyCoursesPage() {
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CourseRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [payments, setPayments] = useState<CourseRow | null>(null);
  const load = useCallback(async () => {
    // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value.
    const { data, error: e } = await supabase.rpc("portal_agency_courses", { p_query: query, p_limit: 100, p_offset: 0 });
    if (e) { setError(e.message); return; }
    const d = data as { total: number; rows: CourseRow[] };
    setRows(d.rows ?? []); setTotal(d.total ?? 0); setError("");
  }, [query]);
  useEffect(() => { const t = window.setTimeout(() => void load(), 250); return () => window.clearTimeout(t); }, [load]);
  useDataChanged(load);
  const openId = params.get("open");
  const open = rows?.find((r) => r.id === openId) ?? null;
  const setOpen = (id: string | null) => { const next = new URLSearchParams(params); if (id) next.set("open", id); else next.delete("open"); setParams(next, { replace: true }); };
  const download = (id: string) => { void openQualificationDocument(id).catch((e) => setError(e instanceof Error ? e.message : String(e))); };
  return (
    <div className="space-y-4" data-testid="agency-courses">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-semibold text-foreground-900">Courses</h1>
          <p className="text-sm text-foreground-600">The courses your business looks after. A student may study other courses that are not shown here.</p>
        </div>
        <input type="search" aria-label="Search courses" placeholder="Search by student, email or course" value={query} onChange={(e) => setQuery(e.target.value)}
          className="w-72 rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm" data-testid="agency-courses-search" />
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {rows === null ? (error ? null : <p className="text-sm text-foreground-600">Loading courses…</p>) : !rows.length ? <p className="text-sm text-foreground-600" data-testid="agency-courses-empty">No courses yet.</p> : (
        <div className="overflow-x-auto rounded-card border border-background-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-background-100 text-xs uppercase text-foreground-600"><tr>
              {/* // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value. */}
              <th className="px-3 py-2">Student</th><th className="px-3 py-2">Course</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Dates</th><th className="px-3 py-2">Agent</th>
            </tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t border-background-200 hover:bg-background-50" onClick={() => setOpen(r.id)} data-testid="agency-course-row">
                <td className="px-3 py-2"><span className="font-semibold text-foreground-900">{r.studentName ?? "Student"}</span><span className="block text-xs text-foreground-600">{[r.email, r.phone].filter(Boolean).join(" · ")}</span></td>
                <td className="px-3 py-2">{[r.courseCode, r.courseName].filter(Boolean).join(" ")}</td>
                {/* // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value. */}
                <td className="px-3 py-2"><span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${qualificationTone(r.status as never)}`}>{r.label}</span></td>
                <td className="px-3 py-2 text-xs">{formatQualificationDate(r.startDate) || "—"}{r.endDate ? ` – ${formatQualificationDate(r.endDate)}` : ""}</td>
                <td className="px-3 py-2 text-xs">{r.agentName ?? "—"}</td>
              </tr>))}</tbody>
          </table>
          {total > rows.length ? <p className="px-3 py-2 text-xs text-foreground-600">Showing {rows.length} of {total}. Search to narrow the list.</p> : null}
        </div>
      )}
      {open ? (
        <Drawer title={`${open.studentName ?? "Student"} · ${[open.courseCode, open.courseName].filter(Boolean).join(" ")}`} onClose={() => setOpen(null)} testId="agency-course-drawer">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {/* // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value. */}
            {([["Email", open.email ?? "—"], ["Phone", open.phone ?? "—"], ["Status", open.label], ["Agent", open.agentName ?? "—"], ["Start", formatQualificationDate(open.startDate) || "—"],
              ["End", formatQualificationDate(open.endDate) || "—"], ["Resumes", formatQualificationDate(open.resumeDate) || "—"], ["CoE number", open.coeNumber ?? "—"]] as [string, string][])
              .map(([k, v]) => <div key={k}><dt className="text-xs text-foreground-500">{k}</dt><dd className="text-foreground-900">{v}</dd></div>)}
          </dl>
          <h2 className="mt-4 text-sm font-semibold text-foreground-900">Documents of this course</h2>
          {open.documents.length ? <ul className="mt-2 flex flex-wrap gap-2">{open.documents.map((d) => (
            <li key={d.id}><button type="button" onClick={() => download(d.id)} className="inline-flex items-center gap-1 rounded-md border border-background-300 px-2 py-1 text-xs hover:bg-background-100">
              <i className="ri-file-download-line" aria-hidden="true" />{d.title}<span className="text-foreground-500">({DOCUMENT_KIND_LABELS[d.kind as keyof typeof DOCUMENT_KIND_LABELS] ?? d.kind})</span></button></li>))}</ul>
            : <p className="mt-1 text-xs text-foreground-600">No documents yet.</p>}
          {/* // rule-policy: security multi-course 2026-12-23 owner (MC-6): an agency uploads files only on its own course; only it, SLIT staff and the student open them; no configurable value. */}
          <AgencyCourseUpload key={open.id} enrolmentId={open.id} onDone={() => void load()} />
          <button type="button" className="mt-4 rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100" onClick={() => setPayments(open)} data-testid="agency-course-payments">Payments for this course</button>
        </Drawer>
      ) : null}
      {payments ? <AgentStudentPaymentsDrawer studentId={payments.studentId} name={payments.studentName ?? "Student"} onClose={() => setPayments(null)} /> : null}
    </div>
  );
}

/** MULTI-COURSE MC-6: the agency adds its own file to its own course; only it, SLIT staff and the student open it. */
function AgencyCourseUpload({ enrolmentId, onDone }: { enrolmentId: string; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const upload = async () => {
    if (!file) return;
    setBusy(true); setMessage("");
    // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    try { await addAgencyCourseFile({ id: enrolmentId, title: title || file.name, file }); setTitle(""); setFile(null); setInputKey((k) => k + 1); setMessage(brandText("Uploaded. Only your agency, SLIT staff and the student can open it.")); onDone(); }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return <div className="mt-4 space-y-2 rounded-md border border-background-200 p-3" data-testid="agency-course-upload">
    <h2 className="text-sm font-semibold text-foreground-900">Add a file to this course</h2>
    <p className="text-xs text-foreground-600">{brandText("Only your agency, SLIT staff and the student can open it. Up to 15 MB.")}</p>
    <input type="text" aria-label="File title" placeholder="Title (e.g. Visa grant)" className="w-full rounded-md border border-background-300 px-3 py-1.5 text-sm" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="agency-course-upload-title" />
    <input key={inputKey} type="file" aria-label="File" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="agency-course-upload-file" />
    <button type="button" disabled={!file || busy} onClick={() => void upload()} className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" data-testid="agency-course-upload-save">{busy ? "Uploading…" : "Upload"}</button>
    {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
    {message ? <p role="status" className="text-xs text-foreground-700">{message}</p> : null}
  </div>;
}
