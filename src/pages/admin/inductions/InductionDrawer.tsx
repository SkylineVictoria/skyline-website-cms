// INDUCTION-DRAWER (owner 2026-12-15, "Induction from the Students screen, in a drawer"; replaces the Students › Inductions page).
// Opened by Students › Induction (n) as the record drawer /admin/inductions (?drawer=/admin/inductions; the old page address opens it too).
//  * No session running: the students Awaiting induction (name, course, start date), all ticked (or only the student whose "Start
//    induction" opened it, ?only=<application>), select all / none; the end time in 12-hour form (INDUCTION-NO-PLACE, owner 2026-12-15:
//    no campus or room); "Create session (n)" starts one induction session and shows it here. The ticked students are stored with the session
//    (INDUCTION-EXPECTED): every screen showing it lists who of them has not joined yet. Signed students waiting for staff confirmation keep Confirm.
//  * A session running: the drawer opens on it (?session=<id>): the existing group flow unchanged (QR scanned on the premises, live list,
//    End session, confirm who was present: each confirmed student becomes Active and the application is completed, as before).
//  * Past sessions: date, who ran it, the students confirmed (their stored induction form opens in a drawer).
// INDUCTION-COMPLETES (owner 2026-12-16): the session form is its name (filled from the date and time of day, e.g. "16 Dec · Morning
// induction"; editable, never required), start date, end date, start time and end time (12-hour), the student list and "Create session (n)".
// Students are added to a running session from here (or from a student's Induction capsule: ?only=<application> shows the running session
// with "Add to this session" and "Open the session"). A signed student is confirmed in the session they are in now, also while it runs.
// Every induction rule stays in the database and the student's induction (in person only, pre-filled details, OSHC with the AI scan, defaults
// Yes, one signature). Starting, ending and confirming: a CMS Admin or RTO Manager, or an active staff profile, never in Switch view.
// rule-policy: technical induction-drawer 2026-12-15 owner (INDUCTION-DRAWER): layout and wording only; every rule is checked by the database.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import {
  addToInductionSession, auDate, buildConfirmedInductionPdf, confirmInductionPresent, inductionForm, inductionOverview, startInductionSession,
  type AwaitingRow, type InductionOverviewData,
} from "@/lib/induction";
import { autoSessionName, dateTimeOf, defaultSessionEnd, defaultSessionEndDay, defaultSessionStart, hhmmFrom12, hhmmTo12, isoDay, sessionName, time12 } from "@/lib/inductionSession";
import LoadingState from "@/components/ui/LoadingState";
import SessionScreen from "@/pages/admin/inductions/SessionScreen";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { institutionToday } from "@/lib/timeZone";

const BTN = "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = `${BTN} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`;
const CARD = "rounded-lg border border-background-200 bg-white p-4";

export default function InductionDrawer() {
  const [params, setParams] = useSearchParams();
  const sessionId = params.get("session");
  const [data, setData] = useState<InductionOverviewData | null>(null);
  const staffName = data?.me?.label || "Staff";
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ticked, setTicked] = useState<Set<string> | null>(null);
  const [startDay, setStartDay] = useState(() => institutionToday());
  const [start, setStart] = useState(() => defaultSessionStart());
  const [endDay, setEndDay] = useState(() => defaultSessionEndDay());
  const [end, setEnd] = useState(defaultSessionEnd());
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const startsAt = dateTimeOf(startDay, start);
  const autoName = startsAt ? autoSessionName(startsAt) : "";
  const shownName = nameTouched ? name : autoName;
  const [confirming, setConfirming] = useState<{ row: AwaitingRow; witnessed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => inductionOverview().then((d) => { setData(d); setError(""); }, (e) => setError(e instanceof Error ? e.message : String(e))), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const openSession = useCallback((id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) { next.set("session", id); next.delete("list"); } else { next.delete("session"); next.set("list", "1"); }
    setParams(next, { replace: true });
  }, [params, setParams]);

  // INDUCTION-NO-QUALIFICATION: a student without a Qualification is listed greyed out and can never be ticked
  const ready = (r: { qualificationReady?: boolean }) => r.qualificationReady !== false;
  const rows = useMemo(() => [...(data?.awaiting ?? [])].sort((a, b) => (a.startDate ?? "9999").localeCompare(b.startDate ?? "9999") || (a.name ?? "").localeCompare(b.name ?? "")), [data]);
  // all ticked by default (new students arriving while the drawer is open are ticked too, unless the list was changed by hand)
  const [touched, setTouched] = useState(false);
  // "Start induction" on an application (INDUCTION-ONLY-PATH) opens the drawer with that student ticked only
  const only = params.get("only");
  useEffect(() => {
    if (data && !touched) setTicked(new Set(only && rows.some((r) => r.applicationId === only && ready(r)) ? [only] : rows.filter(ready).map((r) => r.applicationId)));
  }, [data, rows, touched, only]);
  const openSessions = (data?.sessions ?? []).filter((s) => s.open);
  const pastSessions = (data?.sessions ?? []).filter((s) => !s.open && !s.planned);
  // a session already running opens at once (unless staff went back to the list)
  // (not when a student's Induction capsule opened it: then the running session is offered with Add / Open)
  useEffect(() => {
    if (!sessionId && !only && params.get("list") !== "1" && openSessions.length) openSession(openSessions[0].id);
  }, [sessionId, only, params, openSessions, openSession]);
  const plannedSessions = (data?.sessions ?? []).filter((s) => !s.open && s.planned);

  const toggle = (id: string, on: boolean) => { setTouched(true); setTicked((prev) => { const next = new Set(prev ?? []); if (on) next.add(id); else next.delete(id); return next; }); };
  const chosen = rows.filter((r) => ready(r) && ticked?.has(r.applicationId));

  const create = async () => {
    const endsAt = dateTimeOf(endDay, end);
    if (!startsAt || !endsAt) { setError("Choose the start and end date and time."); return; }
    if (endsAt.getTime() <= startsAt.getTime()) { setError("The end must be after the start."); return; }
    if (!chosen.length) { setError("Tick at least one student."); return; }
    setBusy(true); setError("");
    try {
      const s = await startInductionSession(endsAt, chosen.map((r) => r.applicationId), startsAt, shownName || null);
      openSession(s.id);
      void load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const addTo = async (sessionIdToAdd: string, ids: string[]) => {
    if (!ids.length) { setError("Tick at least one student."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await addToInductionSession(sessionIdToAdd, ids);
      setNotice(r.added ? `Added ${r.added} student${r.added === 1 ? "" : "s"} to ${sessionName(r.session)}: they open their induction form without a code.` : "Already in this session.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!confirming) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { row } = confirming;
      const form = await inductionForm(row.applicationId);
      if (!form.session) throw new Error("This student did not sign during an induction session.");
      const pdf = await buildConfirmedInductionPdf(row.applicationId, { campus: form.session.campus, room: form.session.room, witness: staffName, date: form.session.day });
      // the session the student is in now (they may have signed in an earlier one)
      const r = await confirmInductionPresent(row.confirmSession ?? form.session.id, row.applicationId, pdf);
      setNotice(`${row.name ?? row.reference}: ${r.placementPending ? `inducted; placement needs attention (${r.placementProblem ?? "see the task"}).` : "inducted: the Enrollment Form is Completed and the Qualification is In Progress."}`);
      setConfirming(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  if (sessionId) {
    return <div className="p-3 sm:p-4" data-testid="induction-drawer">
      <SessionScreen embedded sessionId={sessionId} staffName={staffName} onClose={() => { openSession(null); void load(); }} onAddStudents={() => { openSession(null); void load(); }} />
    </div>;
  }

  return (
    <div className="space-y-4 p-3 sm:p-4" data-testid="induction-drawer">
      <p className="text-sm text-foreground-600">Students complete their induction on campus: tick who is here, create the session, show its QR code on the classroom screen and confirm who was there at the end.</p>
      {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}

      {openSessions.length || plannedSessions.length ? <section className={CARD} data-testid="induction-running">
        <h2 className="font-heading text-base font-semibold">{openSessions.length ? "Session running" : "Planned sessions"}</h2>
        <ul className="mt-2 space-y-3">{[...openSessions, ...plannedSessions].map((s) => {
          const onlyRow = only ? rows.find((r) => r.applicationId === only) : undefined;
          const ids = onlyRow ? (ready(onlyRow) ? [onlyRow.applicationId] : []) : chosen.map((r) => r.applicationId);
          return <li key={s.id} className="space-y-2 text-sm">
            <p><b>{sessionName(s)}</b> · {s.open ? `started ${time12(s.startsAt)}` : `starts ${auDate(s.day)} ${time12(s.startsAt)}`}, ends {time12(s.endsAt)} · run by {s.startedBy} · {s.students} joined</p>
            {data?.canRun ? <div className="flex flex-wrap gap-2">
              <button type="button" className={PRIMARY} disabled={busy || !ids.length} onClick={() => void addTo(s.id, ids)} data-testid="induction-add-to-session"
                title={!ids.length ? "Tick the students to add" : undefined}>
                <i className="ri-user-add-line" aria-hidden="true" />{onlyRow ? `Add ${onlyRow.name ?? onlyRow.reference} to this session` : `Add ticked (${ids.length}) to this session`}</button>
              <button type="button" className={`${BTN} border-background-300`} onClick={() => openSession(s.id)} data-testid="induction-open-session">Open the session</button>
            </div> : null}
          </li>;
        })}</ul>
      </section> : null}

      <section className={CARD}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex-1 font-heading text-base font-semibold">Ready for induction ({rows.length})</h2>
          {rows.length ? <>
            <button type="button" className="text-xs font-semibold text-primary-700 underline" onClick={() => { setTouched(true); setTicked(new Set(rows.filter(ready).map((r) => r.applicationId))); }} data-testid="induction-select-all">Select all</button>
            <button type="button" className="text-xs font-semibold text-primary-700 underline" onClick={() => { setTouched(true); setTicked(new Set()); }} data-testid="induction-select-none">None</button>
          </> : null}
        </div>
        {!data ? <LoadingState variant="list" rows={4} label="Loading students" />
          : !rows.length ? <p className="mt-2 text-sm text-foreground-600">No student is Awaiting induction.</p>
          : <ul className="mt-2 divide-y divide-background-100" data-testid="induction-students">
            {/* // rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): a student without a Qualification is greyed out; the rule is in fixedRules.ts. */}
            {rows.map((r) => <li key={r.applicationId} className={`flex items-start gap-3 py-2${ready(r) ? "" : " opacity-60"}`}>
              <input type="checkbox" className="mt-1 h-4 w-4 disabled:cursor-not-allowed" checked={ready(r) && !!ticked?.has(r.applicationId)} disabled={!ready(r)} onChange={(e) => toggle(r.applicationId, e.target.checked)}
                title={ready(r) ? undefined : "Qualification missing: issue or fix the CoE first"}
                aria-label={`Include ${r.name ?? r.reference}`} data-testid={`induction-tick-${r.applicationId}`} />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-semibold text-foreground-900">{r.studentId ? <Link className="text-primary-700 hover:underline" to={`/admin/students/${r.studentId}`}>{r.name ?? r.reference}</Link> : r.name ?? r.reference}</p>
                <p className="text-xs text-foreground-600">{r.course ?? "No course"} · {r.startDate ? `starts ${auDate(r.startDate)}` : "no start date"}</p>
                {ready(r) ? null : <p className="text-xs font-semibold text-amber-800" data-testid={`induction-no-qualification-${r.applicationId}`}>Qualification missing: issue or fix the CoE first</p>}
                {r.state === "signed" ? <p className="text-xs text-foreground-800">Signed, awaiting staff confirmation
                  {r.canConfirm && data.canRun ? <button type="button" className="ml-2 font-semibold text-primary-700 underline" data-testid="induction-confirm" onClick={() => setConfirming({ row: r, witnessed: false })}>Confirm</button> : null}</p>
                  : r.state === "not_present" ? <p className="text-xs text-red-800" title={r.note ?? ""}>Not present last time: attends this or another session</p> : null}
              </div>
            </li>)}
          </ul>}
        {confirming ? <div className="mt-3 space-y-2 rounded-md border border-background-300 p-3" data-testid="induction-confirm-box">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirming.witnessed}
            onChange={(e) => setConfirming({ ...confirming, witnessed: e.target.checked })} data-testid="induction-confirm-witness" />
            <span>I, {staffName}, confirm {confirming.row.name ?? "the student"} attended their induction session in person.</span></label>
          <div className="flex gap-2">
            <button type="button" className={PRIMARY} disabled={busy || !confirming.witnessed} onClick={() => void confirm()} data-testid="induction-confirm-go">Confirm present</button>
            <button type="button" className={`${BTN} border-background-300`} onClick={() => setConfirming(null)}>Cancel</button>
          </div>
        </div> : null}

        {data && rows.length && !openSessions.length ? (data.canRun ? <div className="mt-4 space-y-3 border-t border-background-200 pt-3" data-testid="induction-create">
          <div>
            <label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-name">Session name <span className="font-normal">(optional)</span></label>
            <input id="session-name" value={shownName} maxLength={120} onChange={(e) => { setNameTouched(true); setName(e.target.value); }}
              placeholder={autoName} className="w-full rounded-md border border-background-300 px-2 py-1.5 text-sm" data-testid="session-name" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-start-day">Start date</label>
              <DatePicker id="session-start-day" type="date" value={startDay} min={institutionToday()} onChange={(e) => { setStartDay(e.target.value); if (e.target.value > endDay) setEndDay(e.target.value); }}
                className="w-full rounded-md border border-background-300 px-2 py-1.5 text-sm" data-testid="session-start-day" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-end-day">End date</label>
              <DatePicker id="session-end-day" type="date" value={endDay} min={startDay} onChange={(e) => setEndDay(e.target.value)}
                className="w-full rounded-md border border-background-300 px-2 py-1.5 text-sm" data-testid="session-end-day" />
            </div>
            <TimePicker12 id="session-start" label="Start time" value={start} onChange={setStart} />
            <TimePicker12 id="session-end" label="End time" value={end} onChange={setEnd} />
          </div>
          <button type="button" className={PRIMARY} disabled={busy || !chosen.length} onClick={() => void create()} data-testid="induction-create-session"
            title={!chosen.length ? "Tick at least one student" : undefined}>
            <i className="ri-qr-code-line" aria-hidden="true" />{busy ? "Creating…" : `Create session (${chosen.length})`}</button>
        </div> : <p className="mt-3 text-xs text-foreground-600">{data.switchView ? "Switch view: induction sessions are run from your own login. Go Back to admin first." : "You need an Admin or RTO Manager login, or an active staff profile, to run induction sessions."}</p>) : null}
      </section>

      <section className={CARD}>
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-heading text-base font-semibold">Past sessions</h2>
          <Link to="/admin/lms/inductions" className="text-sm font-semibold text-primary-700 hover:underline" data-testid="induction-past-all">The 10 latest · all sessions in Inductions</Link></div>
        {!pastSessions.length ? <p className="mt-2 text-sm text-foreground-600">No sessions yet.</p>
          : <ul className="mt-2 divide-y divide-background-100" data-testid="induction-past">{pastSessions.map((s) => <li key={s.id} className="py-2 text-sm">
            <p><b>{sessionName(s)}</b> · {auDate(s.day)} · {time12(s.startsAt)} – {time12(s.endedAt ?? s.endsAt)} · run by {s.startedBy} · {s.confirmed.length} confirmed{s.notPresent ? `, ${s.notPresent} not present` : ""}</p>
            {s.confirmed.length ? <ul className="mt-1 flex flex-wrap gap-2">{s.confirmed.map((c) => <li key={c.applicationId}>
              {c.documentId ? <Link className="rounded-full border border-background-300 px-2 py-0.5 text-xs hover:bg-background-50" to={`/admin/inductions/document/${c.documentId}`}>
                <i className="ri-file-pdf-2-line" aria-hidden="true" /> {c.name ?? c.reference}</Link> : <span className="text-xs">{c.name}</span>}
            </li>)}</ul> : null}
          </li>)}</ul>}
      </section>
    </div>
  );
}

/** A time in 12-hour form (hour, minutes in 5s, AM / PM); the value stays HH:MM (24-hour) as before. */
export function TimePicker12({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (hhmm: string) => void }) {
  const t = hhmmTo12(value);
  const minutes = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), t.minute])].sort((a, b) => a - b);
  const SELECT = "rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm tabular-nums";
  return <div data-testid={`${id}-time`} data-value={value}>
    <label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor={`${id}-hour`}>{label}</label>
    <div className="flex items-center gap-1">
      <SearchableSelect id={`${id}-hour`} aria-label={`${label}: hour`} className={SELECT} value={t.hour} onChange={(e) => onChange(hhmmFrom12(Number(e.target.value), t.minute, t.pm))} data-testid={`${id}-hour`}>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h}</option>)}
      </SearchableSelect>
      <span aria-hidden="true">:</span>
      <SearchableSelect aria-label={`${label}: minutes`} className={SELECT} value={t.minute} onChange={(e) => onChange(hhmmFrom12(t.hour, Number(e.target.value), t.pm))} data-testid={`${id}-minute`}>
        {minutes.map((m) => <option key={m} value={m}>{String(m).padStart(2, "0")}</option>)}
      </SearchableSelect>
      <SearchableSelect aria-label={`${label}: AM or PM`} className={SELECT} value={t.pm ? "PM" : "AM"} onChange={(e) => onChange(hhmmFrom12(t.hour, t.minute, e.target.value === "PM"))} data-testid={`${id}-ampm`}>
        <option value="AM">AM</option><option value="PM">PM</option>
      </SearchableSelect>
    </div>
  </div>;
}

/** The retired Students › Inductions page addresses: the Students screen with the Induction drawer (or the stored form) open. */
export function InductionsRedirect() {
  const { id } = useParams();
  return <Navigate replace to={`/admin/students?drawer=${id ? `/admin/inductions/document/${encodeURIComponent(id)}` : "/admin/inductions"}`} />;
}
