// INDUCTION-STUDENTS-TAB (owner 2026-12-21): LMS › Inductions › Students. Every student Awaiting induction (CoE / VoE issued, induction not
// recorded), also those in a session who have not joined yet, earliest planned date first: the session's date, else the Letter of Offer's
// orientation date, else the start (PreReq included). Overdue dates in red. Filters: search, date range, course, Not in a session, Overdue.
// INDUCTION-REMINDER: Remind (one student) and Remind selected (one email per student) show the hub's "Induction reminder" as it will be
// sent and send it through the Communication Hub; a reminder in the last 24 hours is a warning, never a block. Add to session opens the
// session picker / create flow (Change date); Open student opens the record drawer. All dates Melbourne time, 12-hour.
// rule-policy: technical induction-reminder 2026-12-21 owner (INDUCTION-REMINDER): layout and warnings only; the database checks and sends.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { inductionAwaitingStudents, inductionReminderPreview, sendInductionReminder, type AwaitingStudent, type ReminderPreview } from "@/lib/induction";
import { time12 } from "@/lib/inductionSession";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";
import ChangeInductionDate from "@/components/shared/induction/ChangeInductionDate";
import { useToast } from "@/pages/admin/components/toastContext";
import InductionSetupPendingList from "@/components/shared/induction/InductionSetupPendingList";

const BTN = "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = `${BTN} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`;
const PLAIN = `${BTN} border-background-300 bg-white text-foreground-800 hover:bg-background-50`;
const CHIP = "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold";
const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));
const initials = (name: string | null) => (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "5 Jan" (with the year when it is not this year's). */
function shortDay(iso: string | null | undefined, today: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!m) return "";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}${m[1] !== today.slice(0, 4) ? ` ${m[1]}` : ""}`;
}
const dayNumber = (iso: string) => Math.round(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000);
/** days from a to b (ISO days) */
const daysBetween = (a: string, b: string) => dayNumber(b) - dayNumber(a);
const partOfDay = (startsAt: string) => {
  const h = Number(new Intl.DateTimeFormat("en-AU", { timeZone: rtoZone(), hour: "numeric", hourCycle: "h23" }).format(new Date(startsAt)));
  return h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening";
};
/** "Session 5 Jan · Morning", "Orientation 5 Jan", "Start 5 Jan" */
function plannedLabel(s: Pick<AwaitingStudent, "plannedDate" | "dateKind" | "sessionStartsAt">, today: string): string {
  if (!s.plannedDate) return "No date yet";
  const d = shortDay(s.plannedDate, today);
  if (s.dateKind === "session") return `Session ${d}${s.sessionStartsAt ? ` · ${partOfDay(s.sessionStartsAt)}` : ""}`;
  return `${s.dateKind === "orientation" ? "Orientation" : "Start"} ${d}`;
}
/** "Reminded today" / "Reminded yesterday" / "Reminded 3 days ago" / "Never" */
function remindedLabel(at: string | null, today: string): string {
  if (!at) return "Never";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone() }).format(new Date(at));
  const n = daysBetween(day, today);
  return n <= 0 ? "Reminded today" : n === 1 ? "Reminded yesterday" : `Reminded ${n} days ago`;
}
const recentlyReminded = (at: string | null) => !!at && Date.now() - new Date(at).getTime() < 24 * 3_600_000;

type Panel = { kind: "remind"; ids: string[] } | { kind: "session"; row: AwaitingStudent } | null;

export default function InductionStudentsTab({ onCount }: { onCount: (n: number) => void }) {
  const [data, setData] = useState<{ today: string; students: AwaitingStudent[] } | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [course, setCourse] = useState("");
  const [noSession, setNoSession] = useState(false);
  const [overdue, setOverdue] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<Panel>(null);
  const load = useCallback(async () => {
    try { const d = await inductionAwaitingStudents(); setData(d); setError(""); onCount(d.students.length); }
    catch (e) { setError(errorText(e)); }
  }, [onCount]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const today = data?.today ?? "";
  const isOverdue = (s: AwaitingStudent) => !!s.plannedDate && !!today && s.plannedDate < today;
  const courses = useMemo(() => [...new Set((data?.students ?? []).flatMap((s) => (s.courseCode ?? "").split(", ").filter(Boolean)))].sort(), [data]);
  const term = q.trim().toLowerCase();
  const rows = useMemo(() => (data?.students ?? []).filter((s) => {
    if (term && ![s.name, s.studentNumber, s.reference, s.course, s.coeVoe, s.sessionName].some((v) => (v ?? "").toLowerCase().includes(term))) return false;
    if (from && (!s.plannedDate || s.plannedDate < from)) return false;
    if (to && (!s.plannedDate || s.plannedDate > to)) return false;
    if (course && !(s.courseCode ?? "").split(", ").includes(course)) return false;
    if (noSession && s.sessionId) return false;
    if (overdue && !isOverdue(s)) return false;
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [data, term, from, to, course, noSession, overdue, today]);
  const filtered = Boolean(term || from || to || course || noSession || overdue);
  const shownIds = rows.map((r) => r.applicationId);
  const allPicked = shownIds.length > 0 && shownIds.every((id) => picked.has(id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // room under the table so the last row's actions scroll clear of the floating assistant button
  return <div className="space-y-4 pb-20" data-testid="induction-students">
    {/* INDUCTION-SETUP-COMPLETE: signed students whose payment plan / training plan is still to do */}
    <InductionSetupPendingList />
    <p className="text-sm text-foreground-600">Students waiting for induction, earliest date first.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-background-200 bg-white p-3">
      <div className="relative min-w-[14rem] flex-1">
        <i className="ri-search-line pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, student ID, course or CoE / VoE" aria-label="Search students"
          className="w-full rounded-lg border border-background-300 bg-white py-1.5 pl-8 pr-2 text-sm" data-testid="induction-students-search" />
      </div>
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="induction-students-from">From</label>
        <DatePicker id="induction-students-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-background-300 px-2 py-1.5 text-sm" /></div>
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="induction-students-to">To</label>
        <DatePicker id="induction-students-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-background-300 px-2 py-1.5 text-sm" /></div>
      <div className="min-w-[10rem]"><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="induction-students-course">Course</label>
        <SearchableSelect id="induction-students-course" aria-label="Course" value={course} onChange={(e) => setCourse(e.target.value)} className="w-full rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm">
          <option value="">All courses</option>{courses.map((c) => <option key={c} value={c}>{c}</option>)}</SearchableSelect></div>
      <div className="flex flex-wrap gap-1.5 pb-0.5">
        <button type="button" aria-pressed={noSession} onClick={() => setNoSession((v) => !v)} data-testid="induction-students-no-session"
          className={`${CHIP} ${noSession ? "border-primary-400 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>Not in a session</button>
        <button type="button" aria-pressed={overdue} onClick={() => setOverdue((v) => !v)} data-testid="induction-students-overdue"
          className={`${CHIP} ${overdue ? "border-red-400 bg-red-50 text-red-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>Overdue</button>
      </div>
      {filtered ? <button type="button" className="pb-1.5 text-sm font-semibold text-primary-700 hover:underline"
        onClick={() => { setQ(""); setFrom(""); setTo(""); setCourse(""); setNoSession(false); setOverdue(false); }}>Clear</button> : null}
    </div>
    {picked.size ? <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary-200 bg-primary-50/60 px-3 py-2 text-sm" data-testid="induction-students-bulk">
      <span className="font-semibold text-foreground-900">{picked.size} selected</span>
      <button type="button" className={PRIMARY} onClick={() => setPanel({ kind: "remind", ids: [...picked] })} data-testid="induction-students-remind-selected">
        <i className="ri-mail-send-line" aria-hidden="true" />Remind selected</button>
      <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => setPicked(new Set())}>Clear selection</button>
    </div> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    {!data && !error ? <div className="space-y-2" aria-busy="true">{[0, 1, 2].map((n) => <div key={n} className="h-14 animate-pulse rounded-xl bg-background-100" />)}</div> : null}
    {data && !rows.length ? <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-background-300 bg-white px-4 py-12 text-center" data-testid="induction-students-empty">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-2xl text-primary-600"><i className="ri-user-follow-line" aria-hidden="true" /></span>
      <p className="font-semibold text-foreground-900">{filtered ? "No students match" : "No students waiting for induction"}</p>
      <p className="max-w-sm text-sm text-foreground-600">{filtered ? "Try another search or filter." : "Students show here once their CoE / VoE is issued, until their induction is recorded."}</p>
    </div> : null}
    {data && rows.length ? <div className="overflow-x-auto rounded-xl border border-background-200 bg-white">
      <table className="w-full text-sm" data-testid="induction-students-table">
        <thead className="bg-background-50 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500">
          <tr>
            <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Select all shown" checked={allPicked}
              onChange={() => setPicked((p) => { const n = new Set(p); shownIds.forEach((id) => (allPicked ? n.delete(id) : n.add(id))); return n; })} /></th>
            <th className="px-3 py-2">Student</th><th className="px-3 py-2">Course · intake</th><th className="px-3 py-2">CoE / VoE</th>
            <th className="px-3 py-2">Date</th><th className="px-3 py-2">Session</th><th className="px-3 py-2">Last reminded</th><th className="px-3 py-2 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-background-100">
          {rows.map((s) => { const late = isOverdue(s); return <tr key={s.applicationId} data-testid="induction-student-row" data-application={s.applicationId} className="align-top hover:bg-background-50">
            <td className="px-3 py-3"><input type="checkbox" aria-label={`Select ${s.name ?? "student"}`} checked={picked.has(s.applicationId)} onChange={() => toggle(s.applicationId)} /></td>
            <td className="px-3 py-3"><div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-800" aria-hidden="true">{initials(s.name)}</span>
              <span className="min-w-0"><span className="block truncate font-semibold text-foreground-900">{s.name ?? "Student"}</span>
                <span className="block text-xs text-foreground-500">{s.studentNumber ?? s.reference ?? ""}</span></span></div></td>
            <td className="px-3 py-3"><span className="block font-medium text-foreground-800">{s.courseCode ?? "—"}</span>
              <span className="block text-xs text-foreground-500">{s.intakeLabel || (s.intake ? `Intake ${shortDay(s.intake, today)}` : "No intake yet")}</span></td>
            <td className="px-3 py-3 text-xs text-foreground-700">{s.coeVoe ?? "—"}</td>
            <td className="whitespace-nowrap px-3 py-3" data-testid="induction-student-date"><span className={`block font-medium ${late ? "text-red-700" : "text-foreground-900"}`}>{plannedLabel(s, today)}</span>
              {late && s.plannedDate ? <span className="block text-xs font-semibold text-red-700" data-testid="induction-student-overdue">{daysBetween(s.plannedDate, today)} day{daysBetween(s.plannedDate, today) === 1 ? "" : "s"} overdue</span>
                : s.dateKind === "session" && s.sessionStartsAt && s.sessionEndsAt ? <span className="block text-xs text-foreground-500">{time12(s.sessionStartsAt)} – {time12(s.sessionEndsAt)}</span> : null}</td>
            <td className="px-3 py-3 text-xs" data-testid="induction-student-session">{s.sessionId
              ? <><span className="block font-medium text-foreground-800">{s.sessionName || "Induction session"}</span>{!s.joined ? <span className="text-foreground-500">Not joined yet</span> : null}</>
              : <span className="text-foreground-500">Not in a session</span>}</td>
            <td className="whitespace-nowrap px-3 py-3 text-xs text-foreground-600" data-testid="induction-student-reminded" title={s.lastRemindedBy ? `By ${s.lastRemindedBy}` : undefined}>{remindedLabel(s.lastRemindedAt, today)}</td>
            <td className="px-3 py-3"><div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs font-semibold">
              <button type="button" className="text-primary-700 hover:underline disabled:cursor-not-allowed disabled:text-foreground-400 disabled:no-underline" disabled={!s.hasEmail}
                title={s.hasEmail ? undefined : "The student has no email address"} onClick={() => setPanel({ kind: "remind", ids: [s.applicationId] })} data-testid="induction-student-remind">
                <i className="ri-mail-send-line" aria-hidden="true" /> Remind</button>
              <button type="button" className="text-primary-700 hover:underline" onClick={() => setPanel({ kind: "session", row: s })} data-testid="induction-student-add-session">
                <i className="ri-calendar-2-line" aria-hidden="true" /> {s.sessionId ? "Change session" : "Add to session"}</button>
              {s.studentId ? <Link to={`/admin/students/${s.studentId}`} className="text-primary-700 hover:underline" data-testid="induction-student-open">
                <i className="ri-user-line" aria-hidden="true" /> Open student</Link> : null}
            </div></td>
          </tr>; })}
        </tbody>
      </table>
    </div> : null}
    {panel?.kind === "remind" ? <RemindDrawer rows={(data?.students ?? []).filter((s) => panel.ids.includes(s.applicationId))}
      onClose={() => setPanel(null)} onSent={() => { setPanel(null); setPicked(new Set()); void load(); }} /> : null}
    {panel?.kind === "session" ? <Drawer title={`${panel.row.sessionId ? "Change session" : "Add to session"} · ${panel.row.name ?? "Student"}`} width="narrow" onClose={() => setPanel(null)} testId="induction-student-session-drawer">
      <ChangeInductionDate applicationId={panel.row.applicationId} fromSessionId={panel.row.sessionId} onCancel={() => setPanel(null)} onDone={() => { setPanel(null); void load(); }} />
    </Drawer> : null}
  </div>;
}

/** The reminder as it will be sent (one student: the full email; several: the first one's email and who gets one), then Send. */
function RemindDrawer({ rows, onClose, onSent }: { rows: AwaitingStudent[]; onClose: () => void; onSent: () => void }) {
  const { push } = useToast();
  const [preview, setPreview] = useState<ReminderPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ name: string; error: string }[]>([]);
  const first = rows[0];
  const firstId = first?.applicationId ?? "";
  useEffect(() => {
    if (!firstId) return;
    let live = true;
    inductionReminderPreview(firstId).then((p) => { if (live) setPreview(p); }, (e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [firstId]);
  const sendable = rows.filter((r) => r.hasEmail);
  const recent = rows.filter((r) => recentlyReminded(r.lastRemindedAt));
  const one = rows.length === 1;
  const send = async () => {
    setBusy(true); setError(""); setFailed([]);
    let sent = 0; const bad: { name: string; error: string }[] = [];
    for (const r of sendable) {
      try { await sendInductionReminder(r.applicationId); sent += 1; }
      catch (e) { bad.push({ name: r.name ?? "Student", error: errorText(e) }); }
    }
    setBusy(false);
    if (sent) push(one ? `Reminder sent to ${first?.name ?? "the student"}.` : `Reminder sent to ${sent} student${sent === 1 ? "" : "s"}.`, "success");
    if (bad.length) { setFailed(bad); return; }
    onSent();
  };
  return <Drawer title={one ? "Send induction reminder" : `Remind ${rows.length} students`} width="narrow" onClose={onClose} testId="induction-remind-drawer">
    <div className="space-y-4">
      {recent.length ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="induction-remind-recent">
        <i className="ri-error-warning-line" aria-hidden="true" /> {one ? "Reminded today already – send again?" : `${recent.length} of them were reminded in the last 24 hours – send again?`}</p> : null}
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-foreground-500">Template</dt><dd className="font-medium text-foreground-900">{preview?.template ?? "Induction reminder"} <span className="text-xs font-normal text-foreground-500">(Communication Hub)</span></dd>
        <dt className="text-foreground-500">To</dt><dd className="text-foreground-900" data-testid="induction-remind-to">{one
          ? <>{first?.name ?? "Student"} {preview?.email ? <span className="text-foreground-500">&lt;{preview.email}&gt;</span> : null}</>
          : <>{sendable.length} student{sendable.length === 1 ? "" : "s"}, one email each{rows.length > sendable.length ? ` (${rows.length - sendable.length} without an email address are skipped)` : ""}</>}</dd>
      </dl>
      {!one ? <ul className="max-h-40 overflow-y-auto rounded-lg border border-background-200 bg-white text-sm" data-testid="induction-remind-list">
        {rows.map((r) => <li key={r.applicationId} className="flex items-center justify-between gap-2 border-b border-background-100 px-3 py-1.5 last:border-0">
          <span className="truncate">{r.name ?? "Student"}</span>
          <span className="shrink-0 text-xs text-foreground-500">{!r.hasEmail ? "No email" : recentlyReminded(r.lastRemindedAt) ? "Reminded today" : r.sessionId ? "In a session" : "Not in a session"}</span></li>)}
      </ul> : null}
      <section className="rounded-xl border border-background-200 bg-background-50 p-3" data-testid="induction-remind-preview">
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{one ? "Email" : `Email to ${first?.name ?? "the first student"} (each student gets their own date and session)`}</p>
        {preview ? <><p className="mt-1 font-semibold text-foreground-900" data-testid="induction-remind-subject">{preview.subject}</p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-foreground-800" data-testid="induction-remind-body">{preview.body}</p></>
          : !error ? <div className="mt-2 h-24 animate-pulse rounded bg-background-100" /> : null}
      </section>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {failed.length ? <ul role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" data-testid="induction-remind-failed">
        {failed.map((f) => <li key={f.name}><b>{f.name}</b>: {f.error}</li>)}</ul> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PRIMARY} disabled={busy || !sendable.length || (!preview && !error)} onClick={() => void send()} data-testid="induction-remind-send">
          <i className={busy ? "ri-loader-4-line animate-spin" : "ri-mail-send-line"} aria-hidden="true" />{busy ? "Sending…" : one ? (recent.length ? "Send again" : "Send reminder") : `Send ${sendable.length} reminder${sendable.length === 1 ? "" : "s"}`}</button>
        <button type="button" className={PLAIN} onClick={failed.length ? onSent : onClose}>{failed.length ? "Close" : "Cancel"}</button>
      </div>
      <p className="text-xs text-foreground-500">Sent from the Communication Hub and recorded in the student&rsquo;s history. Edit the wording in Communication Hub › Templates › Induction reminder.</p>
    </div>
  </Drawer>;
}
