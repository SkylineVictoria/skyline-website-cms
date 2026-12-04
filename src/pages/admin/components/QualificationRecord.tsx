import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { Button, Card, Modal } from "@/pages/admin/components/ui";
import {
  addQualificationDocument, closeQualificationTask, DOCUMENT_KIND_LABELS, formatQualificationDate,
  setQualificationDates, setQualificationStatus, TASK_KIND_LABELS, undoQualification, type QualificationDetail, type QualificationTask,
} from "@/lib/qualification";

const INPUT = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const today = () => new Date().toISOString().slice(0, 10);

export function TasksCard({ tasks, onClose }: { tasks: QualificationTask[]; onClose: (t: QualificationTask) => void }) {
  if (!tasks.length) return null;
  return (
    <Card className="mt-4">
      <h2 className="border-b border-background-200 px-4 py-3 font-heading text-[15px] font-semibold text-foreground-900">Tasks</h2>
      <ul className="divide-y divide-background-100" data-testid="qualification-tasks">{tasks.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
          <span>
            <b className="font-medium text-foreground-900">{t.title}</b>
            <span className="ml-2 text-xs text-foreground-500">{TASK_KIND_LABELS[t.kind]}{t.dueOn ? ` · due ${formatQualificationDate(t.dueOn)}` : ""}</span>
            {t.detail ? <span className="block text-xs text-foreground-600">{t.detail}</span> : null}
            {t.prismsReference ? <span className="block text-xs text-foreground-600">PRISMS reference {t.prismsReference}</span> : null}
          </span>
          {t.status === "open" ? <Button size="sm" variant="outline" onClick={() => onClose(t)}>Close task</Button> : <span className="text-xs text-green-800">Done {t.closedAt ? new Date(t.closedAt).toLocaleDateString("en-AU") : ""}</span>}
        </li>))}
      </ul>
    </Card>
  );
}

export function PersonalDocuments({ q, onError }: { q: QualificationDetail; onError: (message: string) => void }) {
  return (
    <Card className="mt-4">
      <div className="border-b border-background-200 px-4 py-3"><h2 className="font-heading text-[15px] font-semibold text-foreground-900">Personal documents <span className="font-normal text-foreground-500">{q.personalDocuments?.length ?? 0}</span></h2>
        <p className="text-xs text-foreground-600">From the <Link className="underline" to={`/admin/students/${q.studentId}`}>student's record</Link>: passport, visa, English test… (not copied onto the Qualification).</p></div>
      {q.personalDocuments?.length ? <ul className="divide-y divide-background-100" data-testid="qualification-personal-documents">{q.personalDocuments.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm" data-current={d.isCurrent}>
          <span><b className="font-medium text-foreground-900">{d.category}</b> <span className="text-xs text-foreground-500">{d.fileName}{d.isCurrent ? "" : " · earlier version"} · {formatQualificationDate(d.createdAt)}</span></span>
          <Button size="sm" variant="ghost" icon="ri-external-link-line" onClick={() => void openPersonal(d.bucket, d.path).catch((e) => onError(e instanceof Error ? e.message : String(e)))}>Open</Button>
        </li>))}</ul> : <p className="px-4 py-3 text-sm text-foreground-500">None on the student record.</p>}
    </Card>
  );
}

export function QualificationHistory({ q, open }: { q: QualificationDetail; open: (id: string) => void }) {
  return (
    <Card className="mt-4">
      <h2 className="border-b border-background-200 px-4 py-3 font-heading text-[15px] font-semibold text-foreground-900">History</h2>
      <ol className="divide-y divide-background-100" data-testid="qualification-history">{q.history.map((h) => (
        <li key={h.id} className="px-4 py-2.5 text-sm">
          <p className="text-foreground-900">{h.from ? <>{h.fromLabel} <i className="ri-arrow-right-line" aria-hidden="true" /> </> : null}<b>{h.toLabel}</b>
            <span className="ml-2 text-xs text-foreground-500">effective {formatQualificationDate(h.effectiveOn)} · {h.by || "System"} · {new Date(h.at).toLocaleString("en-AU")}</span></p>
          {h.reason ? <p className="text-xs text-foreground-700">{h.reason}</p> : null}
          {h.note ? <p className="whitespace-pre-wrap text-xs text-foreground-600">{h.note}</p> : null}
          {h.evidenceId ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => open(h.evidenceId!)}>Evidence</button> : null}
        </li>))}
      </ol>
    </Card>
  );
}

/** Opens on the status move selected in the workspace. */
export function ChangeStatusDialog({ q, onClose, onDone, initial }: { q: QualificationDetail; onClose: () => void; onDone: (msg: string) => void; initial?: string }) {
  const [to, setTo] = useState(initial && q.moves.some((m) => m.status === initial) ? initial : q.moves[0]?.status ?? "");
  const [reasonId, setReasonId] = useState("");
  const [note, setNote] = useState("");
  const [effectiveOn, setEffectiveOn] = useState(today());
  const [resumeDate, setResumeDate] = useState("");
  const [evidence, setEvidence] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // QUALIFICATION-BRIEF: a reason from the list to defer, suspend, cancel or start a Tentative one by hand; resume and complete take none
  // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  const reasonList = to === "active" ? (q.status === "tentative" ? "active" : "") : ["deferred", "suspended", "withdrawn"].includes(to) ? to : "";
  const reasons = reasonList ? q.reasons.filter((r) => r.status === reasonList) : [];
  const reason = reasons.find((r) => r.id === reasonId);
  const needsResume = to === "deferred" || to === "suspended";
  // STATUS-DATES (owner, 2026-12-01): the date rules of every status are checked by the database as the dates are picked (and again on Save),
  // and the classes / hours each unit would miss are shown; the admin confirms them before saving.
  const [problems, setProblems] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [missed, setMissed] = useState<{ units: { unitId: string; code: string; name: string; classes: number; hours: number; from: string; to: string; unitHours: number | null }[]; classes: number; hours: number } | null>(null);
  const [ack, setAck] = useState(false);
  const showsMissed = ["deferred", "suspended", "withdrawn", "cancelled"].includes(to);
  useEffect(() => {
    setAck(false);
    if (!to) return;
    let live = true;
    setChecking(true);
    const t = window.setTimeout(async () => {
      const args = { p_enrolment: q.id, p_status: to, p_effective: effectiveOn || null, p_resume: needsResume ? resumeDate || null : null };
      const [pr, ms] = await Promise.all([supabase.rpc("qualification_status_date_problems", args),
        showsMissed ? supabase.rpc("qualification_status_missed", args) : Promise.resolve({ data: null, error: null })]);
      if (!live) return;
      setChecking(false);
      setProblems(pr.error ? [pr.error.message] : ((pr.data ?? []) as string[]));
      setMissed(ms.error ? null : (ms.data as typeof missed));
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
  }, [q.id, to, effectiveOn, resumeDate, needsResume, showsMissed]);
  const missedHours = Number(missed?.hours ?? 0);
  const ready = Boolean(to) && (!reasons.length || (reason && (!reason.isOther || note.trim()))) && (!needsResume || resumeDate)
    && !checking && !problems.length && (!showsMissed || missedHours === 0 || ack);
  // DEFERRAL-GUARDS (owner, 2026-12-04: "Deferred should not allow dates which are already deferred; the first break can't be changed"):
  // dates before the last break started or ended are greyed out (the database refuses them too: qualification_status_date_problems).
  // rule-policy: technical deferral-guards 2026-12-04 owner (DEFERRAL-GUARDS): no change dated inside an earlier break; no configurable value.
  const breakFloor = q.history.filter((h) => ["deferred", "suspended"].includes(h.to) || ["deferred", "suspended"].includes(h.from ?? ""))
    .map((h) => h.effectiveOn?.slice(0, 10)).filter(Boolean).sort().pop() || undefined;
  const nextDay = (d: string) => { if (!d) return undefined; const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + 1); return x.toISOString().slice(0, 10); };
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setError("");
    try {
      const evidenceId = evidence ? await addQualificationDocument({ id: q.id, kind: "evidence", title: `Evidence: ${q.moves.find((m) => m.status === to)?.label ?? to}`, file: evidence, studentVisible: false }) : undefined;
      const row = await setQualificationStatus({ id: q.id, status: to, reason: reason ? reason.label : undefined,
        note: note.trim(), effectiveOn, resumeDate: needsResume ? resumeDate : undefined, evidenceId });
      onDone(`Qualification is now ${row.label}.`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title="Change Qualification status" onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={!ready || busy} data-testid="qualification-change-save">{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="space-y-3">
        <div><label className={LABEL} htmlFor="q-to">New status</label>
          <select id="q-to" className={INPUT} value={to} onChange={(e) => { setTo(e.target.value); setReasonId(""); }} data-testid="qualification-change-to">
            {q.moves.map((m) => <option key={m.status} value={m.status}>{m.label}</option>)}
          </select></div>
        {reasons.length ? <div><label className={LABEL} htmlFor="q-reason">Reason</label>
          <select id="q-reason" className={INPUT} value={reasonId} onChange={(e) => setReasonId(e.target.value)} data-testid="qualification-change-reason">
            <option value="">Choose a reason</option>
            {reasons.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select></div> : null}
        <div><label className={LABEL} htmlFor="q-effective">Effective date</label><input id="q-effective" type="date" className={INPUT} value={effectiveOn} min={breakFloor} max={["withdrawn", "cancelled", "completed"].includes(to) ? today() : undefined} onChange={(e) => setEffectiveOn(e.target.value)} /></div>
        {needsResume ? <div><label className={LABEL} htmlFor="q-resume">Resume date</label><input id="q-resume" type="date" min={nextDay(effectiveOn)} className={INPUT} value={resumeDate} onChange={(e) => setResumeDate(e.target.value)} data-testid="qualification-change-resume" /></div> : null}
        {problems.length ? <ul role="alert" className="list-disc rounded-md bg-red-50 py-2 pl-6 pr-3 text-xs text-red-800" data-testid="qualification-date-problems">{problems.map((x) => <li key={x}>{x}</li>)}</ul> : null}
        {showsMissed && !problems.length && missed ? <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="qualification-missed-hours">
          {missedHours > 0 ? <>
            <p className="text-sm font-semibold">{needsResume ? `Classes missed from ${formatQualificationDate(effectiveOn)} to ${formatQualificationDate(resumeDate)}` : `Classes not attended from ${formatQualificationDate(effectiveOn)}`}: {missed.classes} classes · {Math.round(missedHours * 10) / 10} h</p>
            <table className="mt-2 w-full text-left"><thead className="text-[10px] uppercase text-amber-900/70"><tr><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Classes</th><th className="py-1 pr-2">Hours missed</th><th className="py-1">Dates</th></tr></thead>
              <tbody>{missed.units.map((u) => <tr key={u.unitId} className="border-t border-amber-200 align-top">
                <td className="py-1 pr-2"><b>{u.code}</b> {u.name}</td><td className="py-1 pr-2">{u.classes}</td>
                <td className="py-1 pr-2 font-semibold">{Math.round(Number(u.hours) * 10) / 10} h{u.unitHours ? <span className="font-normal"> of {u.unitHours} h</span> : null}</td>
                <td className="py-1">{formatQualificationDate(u.from)} – {formatQualificationDate(u.to)}</td></tr>)}</tbody></table>
            <label className="mt-2 flex items-start gap-2 text-sm font-medium"><input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="qualification-missed-ack" />
              <span>{needsResume ? `I have checked the ${Math.round(missedHours * 10) / 10} h this student will miss in ${missed.units.length} unit${missed.units.length === 1 ? "" : "s"}; they are planned for catch-up when the student returns.`
                : `I have checked the ${Math.round(missedHours * 10) / 10} h in ${missed.units.length} unit${missed.units.length === 1 ? "" : "s"} this student will not attend.`}</span></label>
          </> : <p>{needsResume && !resumeDate ? "Choose the resume date to see the classes that would be missed." : "No class of the student's units falls in these dates."}</p>}
        </div> : null}
        <div><label className={LABEL} htmlFor="q-note">{reason?.isOther ? "Reason (required)" : "Internal note (optional)"}</label><textarea id="q-note" rows={3} maxLength={2000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <div><label className={LABEL} htmlFor="q-evidence">Evidence (optional, staff only)</label><input id="q-evidence" type="file" onChange={(e) => setEvidence(e.target.files?.[0] ?? null)} className="text-sm" /></div>
        {q.type === "CoE" && ["deferred", "suspended", "withdrawn"].includes(to) ? <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">This is a CoE student: a &ldquo;Report in PRISMS within 14 days&rdquo; task is created.</p> : null}
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      </div>
    </Modal>
  );
}

export function UndoDialog({ q, onClose, onDone }: { q: QualificationDetail; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  const undoReasons = q.reasons.filter((r) => r.status === "undo");
  const other = undoReasons.find((r) => r.label === reason)?.isOther ?? false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try { await undoQualification(q.id, reason, note.trim()); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title={`Undo ${q.label}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !reason || (other && !note.trim())} data-testid="qualification-undo-save">Undo</Button></>}>
      <p className="mb-3 text-sm text-foreground-700">{q.label} is final. An Admin can undo it with a reason; the Qualification goes back to In Progress (or Tentative) and the undo is kept in the history.</p>
      <label className={LABEL} htmlFor="q-undo">Reason</label>
      <select id="q-undo" className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="qualification-undo-reason">
        <option value="">Choose a reason</option>{undoReasons.map((r) => <option key={r.id} value={r.label}>{r.label}</option>)}</select>
      {/* // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value. */}
      <label className={LABEL + " mt-3"} htmlFor="q-undo-note">{other ? "Reason (required)" : "Note (optional)"}</label>
      {/* // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value. */}
      <textarea id="q-undo-note" rows={2} maxLength={2000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} />
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal>
  );
}

/** QUALIFICATION-BRIEF: an Admin changes commencement and expected completion; the change is kept in the history. */
export function DatesDialog({ q, onClose, onDone }: { q: QualificationDetail; onClose: () => void; onDone: () => void }) {
  const [start, setStart] = useState(q.startDate ?? "");
  const [end, setEnd] = useState(q.endDate ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try { await setQualificationDates(q.id, start, end, note.trim()); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title="Qualification dates" onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !start || !end || end < start} data-testid="qualification-dates-save">Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={LABEL} htmlFor="q-start">Commencement</label><input id="q-start" type="date" className={INPUT} value={start} onChange={(e) => setStart(e.target.value)} data-testid="qualification-dates-start" /></div>
        <div><label className={LABEL} htmlFor="q-end">Expected completion</label><input id="q-end" type="date" min={start} className={INPUT} value={end} onChange={(e) => setEnd(e.target.value)} data-testid="qualification-dates-end" /></div>
        {/* // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value. */}
        <div className="sm:col-span-2"><label className={LABEL} htmlFor="q-dates-note">Note (optional, kept in the history)</label><textarea id="q-dates-note" rows={2} maxLength={500} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal>
  );
}

/** A personal document on the student record (its own bucket), opened for a short time. */
async function openPersonal(bucket: string | null, path: string | null) {
  if (!path) throw new Error("The document has no file path.");
  const tab = window.open("", "_blank");
  // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  const { data, error } = await supabase.storage.from(bucket || "enrollment-documents").createSignedUrl(path, 300);
  if (error || !data) { tab?.close(); throw new Error(error?.message ?? "The document could not be opened."); }
  if (tab) tab.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

export function CloseTaskDialog({ task, onClose, onDone }: { task: QualificationTask; onClose: () => void; onDone: () => void }) {
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const prisms = task.kind === "prisms_report";
  const save = async () => {
    setBusy(true); setError("");
    try { await closeQualificationTask(task.id, reference.trim(), note.trim()); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title={`Close: ${task.title}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || (prisms && !reference.trim())}>Close task</Button></>}>
      <div className="space-y-3">
        {prisms ? <div><label className={LABEL} htmlFor="t-ref">PRISMS reference</label><input id="t-ref" className={INPUT} maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} /></div> : null}
        <div><label className={LABEL} htmlFor="t-note">Note (optional)</label><textarea id="t-note" rows={2} maxLength={1000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      </div>
    </Modal>
  );
}

export function UploadDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState("evidence");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!file) return;
    setBusy(true); setError("");
    try { await addQualificationDocument({ id, kind, title: title.trim() || file.name, file, studentVisible: visible }); onDone(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal open title="Add a document" onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !file}>{busy ? "Uploading…" : "Add"}</Button></>}>
      <div className="space-y-3">
        <div><label className={LABEL} htmlFor="d-kind">Kind</label>
          <select id="d-kind" className={INPUT} value={kind} onChange={(e) => { setKind(e.target.value); setVisible(e.target.value !== "evidence"); }}>
            {["evidence", "certificate", "coe", "voe", "other"].map((k) => <option key={k} value={k}>{DOCUMENT_KIND_LABELS[k]}</option>)}
          </select></div>
        <div><label className={LABEL} htmlFor="d-title">Title</label><input id="d-title" className={INPUT} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div><label className={LABEL} htmlFor="d-file">File</label><input id="d-file" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />The student and agent can see it</label>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      </div>
    </Modal>
  );
}
