import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import SearchableSelect from "@/components/ui/SearchableSelect";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import { supabase } from "@/pages/admin/lib/supabase";
import { ChangeStatusDialog, CloseTaskDialog, UndoDialog, UploadDialog } from "@/pages/admin/QualificationDetailPage";
import { DOCUMENT_KIND_LABELS, formatQualificationDate, getQualification, openQualificationDocument, qualificationTone, TASK_KIND_LABELS,
  type QualificationDetail, type QualificationTask } from "@/lib/qualification";

interface Row {
  id: string; status: string; label: string; type: string; studentId: string; studentName: string; studentNumber: string | null; email: string | null; usi: string | null;
  courseId: string; courseCode: string | null; courseName: string | null; homeCohortId: string | null; homeCohort: string | null; startDate: string | null; expectedEnd: string | null;
  agentId: string | null; agentName: string | null; applicationId: string | null; applicationReference: string | null; openTasks: number; problems: number; unitsDone: number; unitsTotal: number;
}
interface Extra {
  units: { unitId: string; code: string; name: string; status: string; outcome: string | null; attempts: number; batchId: string | null; batchStart: string | null; batchEnd: string | null; batchType: string | null; cohort: string | null }[];
  cohorts: { cohortId: string; name: string; role: string; unit: string | null; joined: string | null; left: string | null; current: boolean }[];
  exceptions: { id: string; kind: string; unit: string | null; createdAt: string }[];
}
type Tab = "units" | "details" | "documents" | "cohort" | "fees" | "history";

const TILES: { id: string; label: string }[] = [
  { id: "tentative", label: "Pending" }, { id: "active", label: "In progress" }, { id: "deferred", label: "Deferred" }, { id: "suspended", label: "Suspended" },
  { id: "withdrawn", label: "Withdrawn" }, { id: "completed", label: "Completed" }, { id: "problems", label: "Needs attention" },
];
const UNIT_STATUS: Record<string, { label: string; cls: string }> = {
  completed: { label: "Competent", cls: "bg-green-100 text-green-800" }, recognised: { label: "CT / RPL", cls: "bg-purple-100 text-purple-800" },
  in_progress: { label: "In progress", cls: "bg-blue-100 text-blue-800" }, scheduled: { label: "Planned", cls: "bg-primary-100 text-primary-800" },
  not_yet_competent: { label: "NYC", cls: "bg-amber-100 text-amber-800" }, withdrawn: { label: "Withdrawn", cls: "bg-background-200 text-foreground-600" },
  not_scheduled: { label: "Not placed", cls: "bg-red-100 text-red-800" },
};
const KIND: Record<string, string> = {
  no_prerequisite_batch: "No prerequisite batch", no_regular_batch: "No batch for this unit", no_catchup_batch: "Catch-up needed", capacity_full: "Batches full",
  student_conflict: "Timetable clash", break_review: "Break needs review", other: "Scheduling problem",
};
const ACTION_LABEL: Record<string, string> = { active: "Confirm / resume", deferred: "Defer", suspended: "Suspend", withdrawn: "Withdraw", completed: "Mark completed" };
const fmt = formatQualificationDate;
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const btn = "rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50";

/** LMS › Enrolments (LMS-RESTRUCTURE phase 3): every enrolment by status, with search and filters; the detail opens on the student's units.
 * Status changes, undo, documents and tasks use the Qualification functions; approving and offering stay on the application. */
export default function EnrolmentsWorkspacePage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [tile, setTile] = useState("");
  const [q, setQ] = useState("");
  const [course, setCourse] = useState("");
  const [cohort, setCohort] = useState("");
  const [agent, setAgent] = useState("");
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("enrolments_workspace");
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Row[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const counts = useMemo(() => Object.fromEntries(TILES.map((t) => [t.id, t.id === "problems" ? rows.filter((r) => r.problems > 0 || r.openTasks > 0).length : rows.filter((r) => r.status === t.id).length])), [rows]);
  const options = (pick: (r: Row) => [string | null, string | null]) => [...new Map(rows.map(pick).filter(([id]) => id).map(([id, n]) => [id as string, n ?? id as string])).entries()];
  const term = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!tile || (tile === "problems" ? r.problems > 0 || r.openTasks > 0 : r.status === tile))
    && (!course || r.courseId === course) && (!cohort || r.homeCohortId === cohort) && (!agent || r.agentId === agent)
    && (!term || [r.studentName, r.usi, r.email, r.studentNumber].some((v) => (v ?? "").toLowerCase().includes(term))));
  const current = rows.find((r) => r.id === selected) ?? null;

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 pb-12">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
        <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Enrolments</h1>
        <p className="mt-1 max-w-3xl text-sm text-foreground-600">Every student's enrolment, by status. Open one to see their units first. Approving an application and sending the offer happen on the application itself.</p>
      </header>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {TILES.map((t) => <button key={t.id} aria-pressed={tile === t.id} onClick={() => setTile(tile === t.id ? "" : t.id)}
          className={`rounded-lg border p-3 text-left ${tile === t.id ? "border-primary-500 bg-primary-50" : "border-background-200 bg-background-50 hover:border-primary-300"}`}>
          <span className="block font-heading text-2xl font-bold tabular-nums">{counts[t.id] ?? 0}</span><span className="text-xs text-foreground-600">{t.label}</span></button>)}
        <Link to="/admin/applications" className="rounded-lg border border-dashed border-background-300 p-3 text-left hover:border-primary-300">
          <span className="block font-heading text-sm font-bold text-primary-700">Applications</span><span className="text-xs text-foreground-600">Applied, offer sent, accepted</span></Link>
      </div>
      <div className="grid gap-2 md:grid-cols-4">
        <input aria-label="Search by name, USI, email or student number" placeholder="Search name, USI, email or student number" className={input} value={q} onChange={(e) => setQ(e.target.value)} />
        <SearchableSelect aria-label="Course" className={input} value={course} onChange={(e) => setCourse(e.target.value)}><option value="">All courses</option>
          {options((r) => [r.courseId, r.courseCode]).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</SearchableSelect>
        <SearchableSelect aria-label="Home cohort" className={input} value={cohort} onChange={(e) => setCohort(e.target.value)}><option value="">All cohorts</option>
          {options((r) => [r.homeCohortId, r.homeCohort]).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</SearchableSelect>
        <SearchableSelect aria-label="Agent" className={input} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All agents</option>
          {options((r) => [r.agentId, r.agentName]).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</SearchableSelect>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(280px,380px)_minmax(0,1fr)] lg:items-start">
        <ul className="divide-y divide-background-200 overflow-hidden rounded-xl border border-background-200 bg-background-50" aria-label="Enrolments">
          {shown.map((r) => <li key={r.id}><button onClick={() => setSelected(r.id)} aria-pressed={r.id === selected}
            className={`flex w-full items-center gap-3 p-3 text-left ${r.id === selected ? "bg-primary-50" : "hover:bg-background-100"}`}>
            <span aria-hidden="true" className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-primary-100 text-sm font-bold text-primary-800">{initials(r.studentName)}</span>
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-foreground-950">{r.studentName}</span>
              <span className="block truncate text-xs text-foreground-500">{r.courseCode ?? "—"} · {r.homeCohort ?? (r.startDate ? `starts ${fmt(r.startDate)}` : "no cohort")}</span></span>
            <span className="flex flex-col items-end gap-1"><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${qualificationTone(r.status)}`}>{r.label}</span>
              {r.problems + r.openTasks > 0 ? <span className="text-[11px] font-semibold text-red-700">{r.problems + r.openTasks} to do</span> : null}</span>
          </button></li>)}
          {!shown.length ? <li className="p-6 text-center text-sm text-foreground-500">No enrolments match.</li> : null}
        </ul>
        {current ? <EnrolmentDetail key={current.id} row={current} onChanged={load} /> : <p className="rounded-xl border border-dashed border-background-300 p-8 text-center text-sm text-foreground-500">Choose an enrolment to see the student's units, details, documents, cohort, fees and history.</p>}
      </div>
    </div>
  );
}

function EnrolmentDetail({ row, onChanged }: { row: Row; onChanged: () => Promise<void> }) {
  const [tab, setTab] = useState<Tab>("units");
  const [q, setQ] = useState<QualificationDetail | null>(null);
  const [x, setX] = useState<Extra | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [changing, setChanging] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [closing, setClosing] = useState<QualificationTask | null>(null);
  const load = useCallback(async () => {
    try {
      const [qd, ex] = await Promise.all([getQualification(row.id), supabase.rpc("enrolment_workspace_extra", { p_enrolment: row.id })]);
      if (ex.error) throw new Error(ex.error.message);
      setQ(qd); setX(ex.data as Extra); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [row.id]);
  useEffect(() => { void load(); }, [load]);
  const refresh = async (msg?: string) => { if (msg) setNotice(msg); await load(); await onChanged(); };
  const done = x?.units.filter((u) => u.status === "completed" || u.status === "recognised").length ?? 0;
  const total = x?.units.length ?? 0;
  const outcome = (unitId: string) => q?.units.find((u) => u.unitId === unitId)?.avetmissOutcome ?? null;
  const TABS: { id: Tab; label: string }[] = [{ id: "units", label: "Units" }, { id: "details", label: "Details" }, { id: "documents", label: `Documents${q ? ` (${q.documents.length})` : ""}` },
    { id: "cohort", label: "Cohort" }, { id: "fees", label: "Fees" }, { id: "history", label: "History" }];

  return (
    <section aria-label={`Enrolment of ${row.studentName}`} className="space-y-4 rounded-xl border border-background-200 bg-background-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-heading text-xl font-semibold text-foreground-950">{row.studentName}</h2>
          <p className="text-sm text-foreground-600">{row.courseCode} {row.courseName} · {row.type}{row.homeCohort ? ` · ${row.homeCohort}` : ""}</p></div>
        <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${qualificationTone(row.status)}`}>{row.label}</span>
      </div>
      {q ? <div className="flex flex-wrap gap-2" aria-label="Actions">
        {q.canChange ? q.moves.map((m) => <button key={m.status} className={btn} onClick={() => setChanging(m.status)}>{ACTION_LABEL[m.status] ?? m.label}</button>) : null}
        {q.canUndo ? <button className={btn} onClick={() => setUndoing(true)}>Undo last change</button> : null}
        <Link className={btn} to="/admin/lms/results">Record CT / RPL</Link>
        {row.applicationId ? <Link className={btn} to={`/admin/applications/${row.applicationId}`}>Open application</Link> : null}
        <button className={btn} disabled title="Comes with the Return wizard (phase 5)">Start return</button>
        <button className={btn} disabled title="Not built yet">Transfer course</button>
      </div> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
      <div className="flex flex-wrap gap-1 border-b border-background-200" role="tablist" aria-label="Enrolment tabs">
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.id ? "border-primary-500 text-primary-800" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>{t.label}</button>)}
      </div>
      {!q || !x ? <p className="text-sm text-foreground-500">Loading…</p> : tab === "units" ? <div className="space-y-3">
        <div><div className="h-2 rounded-full bg-background-200"><div className="h-2 rounded-full bg-primary-500" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} /></div>
          <p className="mt-1 text-xs text-foreground-600">{done} of {total} units competent or recognised</p></div>
        {x.exceptions.length ? <ul className="space-y-1 rounded-lg bg-red-50 p-2 text-sm text-red-800">{x.exceptions.map((e) => <li key={e.id}>{KIND[e.kind] ?? e.kind}{e.unit ? ` · ${e.unit}` : ""}</li>)}</ul> : null}
        <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Status</th><th className="py-1 pr-2">Class</th><th className="py-1 pr-2">Result</th><th className="py-1">Attempts</th></tr></thead>
          <tbody>{x.units.map((u) => { const s = UNIT_STATUS[u.status] ?? UNIT_STATUS.not_scheduled; return <tr key={u.unitId} className="border-t border-background-200 align-top">
            <td className="py-2 pr-2"><b>{u.code}</b><div className="text-xs text-foreground-500">{u.name}</div></td>
            <td className="py-2 pr-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${s.cls}`}>{s.label}</span></td>
            <td className="py-2 pr-2 text-xs">{u.batchStart ? <>{fmt(u.batchStart)} – {fmt(u.batchEnd)}<div className="text-foreground-500">{u.cohort ?? (u.batchType === "catchup" ? "Catch-up batch" : u.batchType === "prerequisite" ? "Prerequisite batch" : "Batch")}</div></> : "—"}</td>
            <td className="py-2 pr-2 text-xs">{outcome(u.unitId) ?? "—"}</td><td className="py-2 tabular-nums">{u.attempts}</td></tr>; })}</tbody></table></div>
      </div> : tab === "details" ? <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {([["Student", <Link key="s" className="text-primary-700 hover:underline" to={`/admin/students/${row.studentId}`}>{row.studentName}</Link>], ["Student number", row.studentNumber ?? "—"], ["Email", row.email ?? "—"], ["USI", row.usi ?? "Not recorded"],
          ["Enrolment type", row.type], ["CoE number", q.coeNumber ?? "—"], ["VoE number", q.voeNumber ?? "—"], ["Start", fmt(q.startDate)], ["Expected end", fmt(row.expectedEnd ?? q.endDate)],
          ["Study reason", q.studyReason ?? "—"], ["Funding", q.fundingSource ?? "—"], ["Agent", row.agentName ?? "—"],
          ["Application", row.applicationId ? <Link key="a" className="text-primary-700 hover:underline" to={`/admin/applications/${row.applicationId}`}>{row.applicationReference || "Open application"}</Link> : "—"],
          ["Status reason", q.reason ?? "—"]] as [string, React.ReactNode][]).map(([k, v]) => <div key={k}><dt className="text-xs text-foreground-500">{k}</dt><dd className="text-foreground-900">{v}</dd></div>)}
      </dl> : tab === "documents" ? <div className="space-y-2">
        <ul className="divide-y divide-background-200 text-sm">{q.documents.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{d.title} <span className="text-xs text-foreground-500">({DOCUMENT_KIND_LABELS[d.kind] ?? d.kind}{d.studentVisible ? ", student can see" : ""})</span></span>
          <button className="text-xs font-semibold text-primary-700 hover:underline" disabled={d.copyState !== "copied"} onClick={() => void openQualificationDocument(d.id).catch((e) => setError(e instanceof Error ? e.message : String(e)))}>{d.copyState === "copied" ? "Open" : d.copyState === "pending" ? "Copying…" : "Copy failed"}</button></li>)}
          {!q.documents.length ? <li className="py-3 text-foreground-500">No documents yet.</li> : null}</ul>
        <button className={btn} onClick={() => setUploading(true)}>Add document</button>
      </div> : tab === "cohort" ? <div className="space-y-2 text-sm">
        {x.cohorts.length ? <ul className="divide-y divide-background-200">{x.cohorts.map((c) => <li key={c.cohortId + c.role + (c.joined ?? "")} className={`flex flex-wrap justify-between gap-2 py-2 ${c.current ? "" : "text-foreground-400"}`}>
          <span><b>{c.name}</b> <span className="text-xs capitalize">{c.role.replace("_", "-")}{c.unit ? ` · ${c.unit}` : ""}</span></span>
          <span className="text-xs">{c.current ? `since ${fmt(c.joined)}` : `${fmt(c.joined)} – ${fmt(c.left)}`}</span></li>)}</ul> : <p className="text-foreground-500">Not in a cohort yet.</p>}
        <Link className={btn} to="/admin/lms/cohorts">Open Cohorts</Link>
      </div> : tab === "fees" ? <StudentFeesPanel studentId={row.studentId} /> : <div className="space-y-4 text-sm">
        {q.tasks.length ? <div><h3 className="mb-1 text-xs font-semibold uppercase text-foreground-500">Tasks</h3><ul className="divide-y divide-background-200">{q.tasks.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{TASK_KIND_LABELS[t.kind] ?? t.kind}: {t.title}{t.dueOn ? <span className={`ml-1 text-xs ${t.status === "open" && t.dueOn < new Date().toISOString().slice(0, 10) ? "font-semibold text-red-700" : "text-foreground-500"}`}>due {fmt(t.dueOn)}</span> : null}</span>
          {t.status === "open" ? <button className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setClosing(t)}>Mark done</button> : <span className="text-xs text-green-700">Done</span>}</li>)}</ul></div> : null}
        <div><h3 className="mb-1 text-xs font-semibold uppercase text-foreground-500">Status history</h3><ol className="space-y-1">{q.history.map((h) => <li key={h.id}>{h.fromLabel ? `${h.fromLabel} → ` : ""}<b>{h.toLabel}</b>{h.reason ? ` · ${h.reason}` : ""}
          <span className="ml-1 text-xs text-foreground-500">effective {fmt(h.effectiveOn)} · {h.by || "System"}</span></li>)}
          {!q.history.length ? <li className="text-foreground-500">No changes yet.</li> : null}</ol></div>
      </div>}
      {changing && q ? <ChangeStatusDialog q={q} initial={changing} onClose={() => setChanging(null)} onDone={(msg) => { setChanging(null); void refresh(msg); }} /> : null}
      {undoing && q ? <UndoDialog q={q} onClose={() => setUndoing(false)} onDone={() => { setUndoing(false); void refresh("Last change undone."); }} /> : null}
      {uploading ? <UploadDialog id={row.id} onClose={() => setUploading(false)} onDone={() => { setUploading(false); void refresh("Document added."); }} /> : null}
      {closing ? <CloseTaskDialog task={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); void refresh("Task marked done."); }} /> : null}
    </section>
  );
}
