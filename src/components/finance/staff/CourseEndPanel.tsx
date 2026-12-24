// PLAN-LAST-INSTALMENT (owner 2026-12-22): the course end, the latest allowed date and the last instalment shown together wherever a plan is
// attached or changed (draft, Propose change, the Qualification's plan card, the Qualification record). When the dates run past the limit the
// admin chooses: the same number of instalments spaced evenly up to it, or fewer instalments with the amounts shared out (the total never
// changes, to the cent). "Add extended CoE / VoE" (Admin or RTO Manager) is offered next to the message; after it, no date moves by itself:
// "Change payment dates" opens the plan's change editor. The database decides every value (public.qualification_course_end).
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import { useDataVersion } from "@/lib/liveData";
import { useFinanceRoles } from "@/pages/admin/finance/payments/model";
import { courseEndInfo, lastDueMessage, longDay, type CourseEndInfo, type FitOption } from "@/lib/courseEnd";
import CourseEndDrawer from "./CourseEndDrawer";
import { errorText, when } from "./format";

export default function CourseEndPanel({ enrolmentId, lastDue, canExtend, onFit, onChangeDates, onChanged, testId = "course-end-panel" }: {
  enrolmentId: string;
  /** The last live tuition due date being edited (a draft or a proposed change); else the saved plan's. */
  lastDue?: string | null;
  canExtend: boolean;
  /** Offered when the dates run past the limit: fit the rows being edited. */
  onFit?: (option: FitOption) => Promise<void>;
  /** "Change payment dates" after an extension (opens the plan's change editor). */
  onChangeDates?: () => void;
  onChanged?: () => void;
  testId?: string;
}) {
  const version = useDataVersion();
  const [info, setInfo] = useState<CourseEndInfo | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState<FitOption | "">(""); const [notice, setNotice] = useState("");
  const [drawer, setDrawer] = useState<"extend" | "correct" | null>(null); const [history, setHistory] = useState(false);
  const load = useCallback(() => courseEndInfo(enrolmentId).then((x) => { setInfo(x); setError(""); }).catch((e) => setError(errorText(e, "The course end could not be loaded."))), [enrolmentId]);
  useEffect(() => { void load(); }, [load, version]);
  if (error) return <p role="alert" className="text-sm text-red-700" data-testid={testId}>{error}</p>;
  if (!info) return <p className="text-xs text-foreground-500" data-testid={testId}>Loading the course end…</p>;
  const last = lastDue === undefined ? info.lastDue : lastDue;
  const past = Boolean(last && info.latestAllowed && last > info.latestAllowed);
  const fit = async (option: FitOption) => {
    if (!onFit) return;
    setBusy(option); setError("");
    try { await onFit(option); } catch (e) { setError(errorText(e, "The dates could not be fitted.")); } finally { setBusy(""); }
  };
  const extendWhy = canExtend ? undefined : "Only an Admin or the RTO Manager adds an extended CoE / VoE.";
  const doc = info.currentDocument;
  return <div className={`space-y-2 rounded-md border p-3 text-sm ${past ? "border-red-300 bg-red-50" : "border-background-200 bg-background-50"}`} data-testid={testId}>
    <div className="grid gap-2 sm:grid-cols-3">
      <div><p className="text-xs uppercase tracking-wide text-foreground-500">Course end date</p>
        <p className="font-semibold text-foreground-900" data-testid="course-end-date">{longDay(info.courseEnd)}</p>
        <p className="text-xs text-foreground-600" data-testid="course-end-source">{info.sourceLabel ?? "No course end yet"}</p></div>
      <div><p className="text-xs uppercase tracking-wide text-foreground-500">Latest allowed last instalment</p>
        <p className="font-semibold text-foreground-900" data-testid="course-end-latest">{longDay(info.latestAllowed)}</p>
        <p className="text-xs text-foreground-600">{info.days} days before the course end</p></div>
      <div><p className="text-xs uppercase tracking-wide text-foreground-500">Last instalment</p>
        <p className={`font-semibold ${past ? "text-red-800" : "text-foreground-900"}`} data-testid="course-end-last">{longDay(last)}{last ? (past ? " · too late" : " · OK") : ""}</p>
        {doc?.number ? <p className="text-xs text-foreground-600">Current {doc.extension ? "extended " : ""}{(doc.kind ?? "").toUpperCase()} {doc.number}</p> : null}</div>
    </div>
    {past && last ? <p role="alert" className="font-semibold text-red-800" data-testid="course-end-message">{lastDueMessage(last, info)}</p> : null}
    {info.fittedAtInduction?.note ? <p className="text-xs text-amber-900" data-testid="course-end-induction-fit">Made at induction: {info.fittedAtInduction.note} Check it before you confirm the plan.</p> : null}
    {info.timetableEnd ? <p className="text-xs text-foreground-600" data-testid="course-end-last-class">Last class: {longDay(info.timetableEnd)}</p> : null}
    {info.lastClassNote ? <p className="text-xs font-medium text-amber-900" data-testid="course-end-timetable">{info.lastClassNote}. Nothing was changed: add an extended CoE / VoE or shorten the timetable.</p> : null}
    {past && onFit ? <div className="flex flex-wrap items-center gap-2" data-testid="course-end-options">
      <span className="text-xs text-foreground-700">Fit the dates (the total stays the same, to the cent):</span>
      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void fit("spread")} data-testid="course-end-fit-spread">
        {busy === "spread" ? "Fitting…" : `Same number of instalments, spaced evenly up to ${longDay(info.latestAllowed)}`}</Button>
      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void fit("fewer")} data-testid="course-end-fit-fewer">
        {busy === "fewer" ? "Fitting…" : "Fewer instalments, amounts shared out"}</Button>
    </div> : null}
    {notice ? <p role="status" className="rounded-md bg-primary-50 p-2 text-xs text-primary-800" data-testid="course-end-notice">{notice}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={past ? "secondary" : "outline"} icon="ri-file-add-line" disabled={!canExtend} title={extendWhy} onClick={() => setDrawer("extend")} data-testid="course-end-extend">Add extended CoE / VoE</Button>
      {canExtend && info.courseEnd ? <Button size="sm" variant="ghost" onClick={() => setDrawer("correct")} data-testid="course-end-correct">Correct the end date</Button> : null}
      {info.history.length || info.superseded.length ? <Button size="sm" variant="ghost" onClick={() => setHistory((x) => !x)}>{history ? "Hide history" : "History"}</Button> : null}
    </div>
    {history ? <ul className="list-disc space-y-0.5 pl-5 text-xs text-foreground-700" data-testid="course-end-history">
      {info.superseded.map((s, i) => <li key={`s${i}`}>Superseded: {(s.kind ?? "").toUpperCase()} {s.number ?? ""}{s.at ? ` (added ${when(s.at)})` : " (issued)"}</li>)}
      {info.history.map((h, i) => <li key={`h${i}`}>{when(h.at)} · {h.by ?? "staff"} · {h.type === "extension" ? `extended ${(h.kind ?? "").toUpperCase()} ${h.number ?? ""}` : "corrected"}: {longDay(h.from)} → {longDay(h.to)} · {h.reason}</li>)}
      {info.originalEnd && info.originalEnd !== info.courseEnd ? <li>Original course end: {longDay(info.originalEnd)}</li> : null}
    </ul> : null}
    {drawer ? <CourseEndDrawer mode={drawer} info={info} onClose={() => setDrawer(null)} onSaved={(next, text) => {
      setDrawer(null); setInfo(next); setNotice(text); onChanged?.();
    }} /> : null}
    {notice && onChangeDates && info.source === "extension" ? <Button size="sm" icon="ri-calendar-event-line" onClick={onChangeDates} data-testid="course-end-change-dates">Change payment dates</Button> : null}
  </div>;
}

/** The panel on the Qualification record (staff): the signed-in finance roles decide whether "Add extended CoE / VoE" is clickable. */
export function QualificationCourseEnd({ enrolmentId, onChanged }: { enrolmentId: string; onChanged?: () => void }) {
  const roles = useFinanceRoles();
  return <CourseEndPanel enrolmentId={enrolmentId} canExtend={roles.admin || roles.rto} onChanged={onChanged} testId="qualification-course-end" />;
}
