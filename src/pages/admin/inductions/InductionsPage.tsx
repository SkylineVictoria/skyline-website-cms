// INDUCTIONS-PAGE (owner 2026-12-18): LMS › Inductions. Every induction session (the last 100): name, date, start – end time (12-hour),
// status (Upcoming / Running / Finished), number of students and who created it. A row opens the session in a drawer over this screen
// (?open=<session>): its students with their induction status, each inducted student's stored form (opens in the record drawer) and its
// dates (INDUCTION-DATES: an Admin corrects the induction date or a date on the form with a reason; a new stored copy of the PDF is made and
// logged). An Admin corrects the session's own date and time with a reason (logged; not while it runs). Running sessions, the QR flow and
// creating sessions stay in Students › Induction (in person only).
// rule-policy: technical inductions-page 2026-12-18 owner (INDUCTIONS-PAGE): layout and wording only; every rule is checked by the database.
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { auDate, inductionOverview, inductionSessionLive, type InductionOverviewData, type PastSession, type SessionStudent, type ExpectedStudent } from "@/lib/induction";
import { isoDay, sessionName, time12, dateTimeOf } from "@/lib/inductionSession";
import { supabase } from "@/pages/admin/lib/supabase";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import { Badge } from "@/pages/admin/components/ui";
import InductionDatesSection from "@/components/shared/induction/InductionDatesSection";
import { TimePicker12 } from "@/pages/admin/inductions/InductionDrawer";

type Status = "upcoming" | "running" | "finished";
const statusOf = (s: PastSession): Status => (s.planned ? "upcoming" : s.open ? "running" : "finished");
const STATUS: Record<Status, { label: string; tone: "secondary" | "success" | "muted" }> = {
  upcoming: { label: "Upcoming", tone: "secondary" }, running: { label: "Running", tone: "success" }, finished: { label: "Finished", tone: "muted" },
};
const STUDENT: Record<SessionStudent["status"], { label: string; tone: "secondary" | "success" | "muted" | "warn" }> = {
  scanned: { label: "Joined, not signed yet", tone: "secondary" }, signed: { label: "Signed, waiting for confirmation", tone: "warn" },
  confirmed: { label: "Inducted", tone: "success" }, not_present: { label: "Not present", tone: "muted" },
};
const hhmm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));
const CARD = "rounded-xl border border-background-200 bg-white p-4";
const BTN = "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";

export default function InductionsPage() {
  const [data, setData] = useState<InductionOverviewData | null>(null);
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();
  const openId = params.get("open");
  const load = useCallback(async () => {
    try { setData(await inductionOverview()); setError(""); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const open = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; });
  const sessions = data?.sessions ?? [];
  const current = sessions.find((s) => s.id === openId) ?? null;
  return <div className="space-y-4" data-testid="inductions-page">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="font-heading text-xl font-semibold text-foreground-950">Inductions</h1>
        <p className="text-sm text-foreground-600">Induction sessions held on campus. New sessions are created and run from Students › Induction.</p></div>
      <Link to="/admin/inductions" className={`${BTN} border-background-300 text-foreground-800 hover:bg-background-50`} data-testid="inductions-run">
        <i className="ri-qr-code-line" aria-hidden="true" />Run or create a session</Link>
    </div>
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}
    {!data && !error ? <LoadingState label="Loading induction sessions…" /> : null}
    {data ? <div className={`${CARD} overflow-x-auto p-0`}>
      {!sessions.length ? <p className="p-4 text-sm text-foreground-600">No induction sessions yet.</p> : <table className="w-full text-sm" data-testid="inductions-table">
        <thead className="bg-background-50 text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
          <th className="px-4 py-2">Session</th><th className="px-2">Date</th><th className="px-2">Time</th><th className="px-2">Status</th>
          <th className="px-2 text-right">Students</th><th className="px-4">Created by</th></tr></thead>
        <tbody>{sessions.map((s) => { const st = STATUS[statusOf(s)]; return <tr key={s.id} tabIndex={0} role="button"
          className={`cursor-pointer border-t border-background-100 hover:bg-background-50 focus:bg-background-50 focus:outline-none ${s.id === openId ? "bg-primary-50/60" : ""}`}
          onClick={() => open(s.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(s.id); } }} data-testid="inductions-row" data-status={statusOf(s)}>
          <td className="px-4 py-2 font-medium text-foreground-900">{sessionName(s)}</td>
          <td className="px-2 whitespace-nowrap">{auDate(s.day)}</td>
          <td className="px-2 whitespace-nowrap tabular-nums">{time12(s.startsAt)} – {time12(s.endsAt)}</td>
          <td className="px-2"><Badge tone={st.tone}>{st.label}</Badge></td>
          <td className="px-2 text-right tabular-nums">{s.students}</td>
          <td className="px-4 text-foreground-700">{s.startedBy}</td>
        </tr>; })}</tbody>
      </table>}
    </div> : null}
    {current ? <Drawer title={sessionName(current)} onClose={() => open(null)} testId="induction-session-drawer">
      <SessionDetail key={current.id} session={current} onChanged={() => void load()} />
    </Drawer> : null}
  </div>;
}

interface Change { at: string; by: string; reason: string; oldStartsAt: string; oldEndsAt: string; newStartsAt: string; newEndsAt: string }

function SessionDetail({ session, onChanged }: { session: PastSession; onChanged: () => void }) {
  const [students, setStudents] = useState<SessionStudent[] | null>(null);
  const [expected, setExpected] = useState<ExpectedStudent[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const [live, log] = await Promise.all([inductionSessionLive(session.id),
        supabase.rpc("induction_session_changes", { p_session: session.id }).then((r) => { if (r.error) throw r.error; return (r.data ?? []) as Change[]; })]);
      setStudents(live.students); setExpected((live.expected ?? []).filter((x) => !x.joined)); setChanges(log); setError("");
    } catch (e) { setError(errorText(e)); }
  }, [session.id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const status = statusOf(session);
  const docs = new Map(session.confirmed.map((c) => [c.applicationId, c.documentId]));
  return <div className="space-y-4" data-testid="induction-session">
    <section className={CARD}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
        <span className="font-medium text-foreground-900">{auDate(session.day)} · {time12(session.startsAt)} – {time12(session.endsAt)}</span>
        <span className="text-foreground-600">· created by {session.startedBy}{session.endedAt && session.endedBy ? ` · ended by ${session.endedBy}` : ""}</span>
      </div>
      <SessionTimeEdit session={session} running={status === "running"} onSaved={() => { onChanged(); void load(); }} />
      {changes.length ? <ul className="mt-3 space-y-1 border-t border-background-100 pt-2 text-xs text-foreground-600" data-testid="induction-session-changes">
        {changes.map((c) => <li key={c.at}>{new Date(c.at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })} · {c.by}: {auDate(isoDay(new Date(c.oldStartsAt)))} {time12(c.oldStartsAt)} – {time12(c.oldEndsAt)} → {auDate(isoDay(new Date(c.newStartsAt)))} {time12(c.newStartsAt)} – {time12(c.newEndsAt)} · {c.reason}</li>)}
      </ul> : null}
    </section>
    <section className={CARD}>
      <h2 className="font-heading text-base font-semibold">Students ({students?.length ?? session.students})</h2>
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
      {!students ? <LoadingState label="Loading students…" /> : !students.length && !expected.length ? <p className="mt-2 text-sm text-foreground-600">No students joined this session.</p> :
        <ul className="mt-2 divide-y divide-background-100" data-testid="induction-session-students">
          {students.map((s) => { const st = STUDENT[s.status]; const doc = docs.get(s.applicationId); return <li key={s.applicationId} className="py-2" data-testid="induction-session-student" data-status={s.status}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span><span className="font-medium text-foreground-900">{s.name ?? "Student"}</span>{s.reference ? <span className="text-foreground-500"> · {s.reference}</span> : null} <Badge tone={st.tone}>{st.label}</Badge></span>
              <span className="flex flex-wrap gap-2">
                {doc ? <Link to={`/admin/inductions/document/${doc}`} className="text-xs font-semibold text-primary-700 hover:underline" data-testid="induction-session-form"><i className="ri-file-pdf-2-line" aria-hidden="true" /> Induction form</Link> : null}
                {s.status === "confirmed" || s.status === "signed" ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" aria-expanded={shown === s.applicationId}
                  onClick={() => setShown(shown === s.applicationId ? null : s.applicationId)} data-testid="induction-session-dates">{shown === s.applicationId ? "Hide dates" : "Dates"}</button> : null}
              </span>
            </div>
            {shown === s.applicationId ? <div className="mt-2"><InductionDatesSection applicationId={s.applicationId} defaultOpen /></div> : null}
          </li>; })}
          {expected.map((x) => <li key={`x-${x.applicationId}`} className="py-2 text-sm"><span className="font-medium text-foreground-900">{x.name ?? "Student"}</span>
            {x.reference ? <span className="text-foreground-500"> · {x.reference}</span> : null} <Badge tone="muted">Expected, did not join</Badge></li>)}
        </ul>}
    </section>
  </div>;
}

/** An Admin moves the session's date and time, with a reason (not while it runs). */
function SessionTimeEdit({ session, running, onSaved }: { session: PastSession; running: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [day, setDay] = useState(isoDay(new Date(session.startsAt)));
  const [start, setStart] = useState(hhmm(session.startsAt));
  const [end, setEnd] = useState(hhmm(session.endsAt));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (running) return <p className="mt-2 text-xs text-foreground-500">The session is running: its date and time can be changed after it ends.</p>;
  if (!editing) return <button type="button" className="mt-3 text-sm font-semibold text-primary-700 hover:underline" onClick={() => setEditing(true)} data-testid="induction-session-edit">
    <i className="ri-calendar-event-line" aria-hidden="true" /> Change date and time</button>;
  const startAt = dateTimeOf(day, start), endAt = dateTimeOf(day, end);
  const missing = [!startAt || !endAt ? "date and times" : "", endAt && startAt && endAt <= startAt ? "an end after the start" : "", reason.trim() ? "" : "reason"].filter(Boolean);
  const save = async () => {
    if (!startAt || !endAt) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("induction_session_update", { p_session: session.id, p_starts_at: startAt.toISOString(), p_ends_at: endAt.toISOString(), p_reason: reason.trim() });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setEditing(false); setReason(""); onSaved();
  };
  return <div className="mt-3 space-y-3 rounded-lg border border-background-200 bg-background-50 p-3" data-testid="induction-session-edit-form">
    <div className="grid gap-3 sm:grid-cols-3">
      <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-edit-day">Date</label>
        <DatePicker id="session-edit-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} className="w-full rounded-md border border-background-300 px-2 py-1.5 text-sm" data-testid="session-edit-day" /></div>
      <TimePicker12 id="session-edit-start" label="Start time" value={start} onChange={setStart} />
      <TimePicker12 id="session-edit-end" label="End time" value={end} onChange={setEnd} />
    </div>
    <div><label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-edit-reason">Reason for the change</label>
      <input id="session-edit-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className="w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm" data-testid="session-edit-reason" /></div>
    <p className="text-xs text-foreground-500">A student's own induction date and form dates are changed on that student's Dates (a new copy of the form is made).</p>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || missing.length > 0} onClick={() => void save()}
        title={missing.length ? `Fill in: ${missing.join(", ")}` : undefined} data-testid="session-edit-save">{busy ? "Saving…" : "Save"}</button>
      <button type="button" className={`${BTN} border-background-300 text-foreground-800 hover:bg-background-100`} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
      {missing.length ? <span className="text-xs text-foreground-500" data-testid="session-edit-missing">Fill in: {missing.join(", ")}</span> : null}
    </div>
  </div>;
}
