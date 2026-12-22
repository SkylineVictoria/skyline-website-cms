// PLAN-LAST-INSTALMENT (owner 2026-12-22): "Add extended CoE / VoE" (Admin or RTO Manager): the document, its number, the new end date and a
// reason; the new end must be later than the current one. What can be read from the document is filled in for the admin to check. The
// earlier CoE / VoE stays as it is and shows as superseded; no payment date, class or unit date moves by itself. "Correct the end date"
// lowers a wrong course end only, with a reason (a later end needs an extended CoE / VoE). The database checks every value again.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { correctCourseEnd, extendCourseEnd, EXTENSION_MAX_BYTES, longDay, readCoeDocument, type CourseEndInfo } from "@/lib/courseEnd";
import { errorText } from "./format";

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};

export default function CourseEndDrawer({ mode, info, onClose, onSaved }: {
  mode: "extend" | "correct"; info: CourseEndInfo; onClose: () => void; onSaved: (next: CourseEndInfo, message: string) => void;
}) {
  const [kind, setKind] = useState<"coe" | "voe">(info.currentDocument?.kind === "voe" ? "voe" : "coe");
  const [number, setNumber] = useState(""); const [end, setEnd] = useState(""); const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null); const [read, setRead] = useState(""); const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const current = info.courseEnd;
  const choose = async (f: File | null) => {
    setFile(f); setRead(""); setError("");
    if (!f) return;
    if (f.size > EXTENSION_MAX_BYTES) { setError("The document is larger than 3 MB."); return; }
    setReading(true);
    const r = await readCoeDocument(f);
    setReading(false);
    if (r.kind) setKind(r.kind);
    if (r.number && !number) setNumber(r.number);
    if (r.endDate && !end) setEnd(r.endDate);
    setRead(r.how);
  };
  const extendWhy = !file ? "Attach the extended CoE / VoE (PDF)." : number.trim().length < 3 ? "Enter the document number." : !end ? "Enter the new end date."
    : current && end <= current ? `The new end date must be later than ${longDay(current)}.` : reason.trim().length < 3 ? "Give the reason." : null;
  const correctWhy = !end ? "Enter the corrected end date." : current && end >= current ? `A course end is corrected only to an earlier date than ${longDay(current)}.` : reason.trim().length < 3 ? "Give the reason." : null;
  const why = mode === "extend" ? extendWhy : correctWhy;
  const save = async () => {
    setBusy(true); setError("");
    try {
      if (mode === "extend") {
        const next = await extendCourseEnd({ enrolmentId: info.enrolmentId, kind, number, end, reason, file: file! });
        onSaved(next, `Extended ${kind.toUpperCase()} saved: the course end is ${longDay(next.courseEnd)} and the last instalment can be due up to ${longDay(next.latestAllowed)}. No payment date was moved: use Change payment dates. Classes and unit dates were not changed: change them in the timetable if they need it.`);
      } else {
        const next = await correctCourseEnd(info.enrolmentId, end, reason);
        onSaved(next, `Course end corrected to ${longDay(next.courseEnd)}. The plan was not changed${next.ok ? "." : `: ${next.message ?? ""}`}`);
      }
    } catch (e) { setError(errorText(e, "That did not work.")); setBusy(false); }
  };
  return <Drawer title={mode === "extend" ? "Add extended CoE / VoE" : "Correct the course end"} width="narrow" onClose={onClose} testId="course-end-drawer">
    <div className="space-y-3 py-4 text-sm">
      <p className="text-foreground-700">Current course end: <span className="font-semibold">{longDay(current)}</span>{info.sourceLabel ? ` (${info.sourceLabel})` : ""}.</p>
      {mode === "extend" ? <>
        <Field label="Document (PDF, up to 3 MB)" required hint="What can be read from it is filled in below: check every value.">
          <input type="file" accept="application/pdf,.pdf" onChange={(e) => void choose(e.target.files?.[0] ?? null)} className="block text-sm" data-testid="course-end-file" /></Field>
        {reading ? <p className="text-xs text-foreground-500">Reading the document…</p> : read ? <p className="text-xs text-amber-900" data-testid="course-end-read">{read}</p> : null}
        <Field label="Type" required><Select value={kind} onChange={(e) => setKind(e.target.value as "coe" | "voe")} data-testid="course-end-kind">
          <option value="coe">Extended CoE</option><option value="voe">Extended VoE</option></Select></Field>
        <Field label="Document number" required><TextInput value={number} maxLength={40} onChange={(e) => setNumber(e.target.value)} data-testid="course-end-number" /></Field>
        <Field label="New end date" required hint={current ? `Later than ${longDay(current)}.` : undefined}>
          <TextInput type="date" value={end} min={current ? addDays(current, 1) : undefined} onChange={(e) => setEnd(e.target.value)} data-testid="course-end-new" /></Field>
      </> : <Field label="Corrected end date" required hint={current ? `Earlier than ${longDay(current)}. A later end needs an extended CoE / VoE.` : undefined}>
        <TextInput type="date" value={end} max={current ? addDays(current, -1) : undefined} onChange={(e) => setEnd(e.target.value)} data-testid="course-end-new" /></Field>}
      <Field label="Reason" required hint="Kept in the course end history."><TextArea rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="course-end-reason" /></Field>
      <p className="text-xs text-foreground-500">{mode === "extend" ? "The earlier CoE / VoE is kept and shown as superseded. No payment date, class or unit date moves by itself."
        : "The plan is not changed by itself; if its last instalment is now too late, the student shows under Needs attention."}</p>
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      <Button disabled={Boolean(why) || busy} title={why ?? undefined} onClick={() => void save()} data-testid="course-end-save">{busy ? "Saving…" : mode === "extend" ? "Save extended CoE / VoE" : "Save correction"}</Button>
    </div>
  </Drawer>;
}
