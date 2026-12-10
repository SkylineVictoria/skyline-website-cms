// INDUCTION-SESSIONS (owner 2026-12-09): Students › Inductions. Students Awaiting induction grouped by start date (course, CoE / VoE, days
// until start, OSHC for international students; each opens the student drawer), signed students waiting for staff confirmation (Confirm,
// with the same witness tick), "Start induction session" (campus, room, end time: two hours by default; the session screen opens full
// screen over this page, ?session=<id>), and past sessions with the students confirmed in each (their induction form opens in a drawer).
// Any CMS staff member sees the page; starting, ending and confirming: a CMS Admin or RTO Manager, or an active staff profile, never in Switch view (the database checks every action; INDUCTION-WITNESS-ROLES).
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  auDate, buildConfirmedInductionPdf, confirmInductionPresent, inductionForm, inductionOverview, startInductionSession,
  type AwaitingRow, type InductionOverviewData, type PastSession,
} from "@/lib/induction";
import { daysToStartLabel, defaultSessionEnd, endTimeToDate } from "@/lib/inductionSession";
import CampusRoomPicker, { type CampusRoom } from "@/components/shared/induction/CampusRoomPicker";
import SessionScreen from "@/pages/admin/inductions/SessionScreen";

const BTN = "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = `${BTN} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`;
const CARD = "rounded-lg border border-background-200 bg-white p-4";

function OshcCell({ row }: { row: AwaitingRow }) {
  if (row.domestic || !row.oshc) return <span className="text-foreground-500">Domestic</span>;
  if (row.oshc.state === "missing") return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Not given yet</span>;
  const expired = row.oshc.expiry && row.oshc.expiry < new Date().toISOString().slice(0, 10);
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${expired ? "bg-red-100 text-red-900" : "bg-green-100 text-green-900"}`}>
    {row.oshc.state === "uploaded" ? "Uploaded" : "On application"}{row.oshc.expiry ? ` · to ${auDate(row.oshc.expiry)}` : ""}{expired ? " (expired)" : ""}</span>;
}

export default function InductionsPage() {
  const [params, setParams] = useSearchParams();
  const sessionId = params.get("session");
  const [data, setData] = useState<InductionOverviewData | null>(null);
  // INDUCTION-WITNESS-ROLES: the witness is the signed-in Admin / RTO Manager / staff member, with their role (from the server)
  const staffName = data?.me?.label || "Staff";
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState<{ place: CampusRoom | null; end: string } | null>(null);
  const [confirming, setConfirming] = useState<{ row: AwaitingRow; witnessed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => inductionOverview().then((d) => { setData(d); setError(""); }, (e) => setError(e instanceof Error ? e.message : String(e))), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const openSession = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("session", id); else next.delete("session");
    setParams(next, { replace: !id });
  };

  const start = async () => {
    if (!starting?.place) { setError("Choose the campus."); return; }
    const end = endTimeToDate(starting.end);
    if (!end) { setError("Choose the end time."); return; }
    setBusy(true); setError("");
    try { const s = await startInductionSession(starting.place.locationId, starting.place.roomId, end); setStarting(null); openSession(s.id); void load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!confirming) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { row } = confirming;
      // the session the student signed in (closed by itself before staff confirmed)
      const form = await inductionForm(row.applicationId);
      if (!form.session) throw new Error("This student did not sign during an induction session.");
      const pdf = await buildConfirmedInductionPdf(row.applicationId, { campus: form.session.campus, room: form.session.room, witness: staffName, date: form.session.day });
      const r = await confirmInductionPresent(form.session.id, row.applicationId, pdf);
      setNotice(`${row.name ?? row.reference}: ${r.placementPending ? `inducted; placement needs attention (${r.placementProblem ?? "see the task"}).` : "inducted, the Qualification has started."}`);
      setConfirming(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  // grouped by start date (the intake's), soonest first
  const groups = useMemo(() => {
    const map = new Map<string, AwaitingRow[]>();
    for (const row of data?.awaiting ?? []) {
      const key = row.startDate ?? "";
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return [...map.entries()].sort(([a], [b]) => (a || "9999").localeCompare(b || "9999"));
  }, [data]);
  const openSessions = (data?.sessions ?? []).filter((s) => s.open);
  const pastSessions = (data?.sessions ?? []).filter((s) => !s.open);

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="inductions-page">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-2xl font-semibold text-foreground-950">Inductions</h1>
          <p className="text-sm text-foreground-600">Students complete their induction on campus: start a session, show its QR code on the classroom screen, and confirm who was there at the end.</p>
        </div>
        {data?.canRun ? <button type="button" className={PRIMARY} onClick={() => setStarting({ place: null, end: defaultSessionEnd() })} data-testid="inductions-start">
          <i className="ri-qr-code-line" aria-hidden="true" />Start induction session</button>
          : data ? <p className="max-w-xs text-xs text-foreground-600">{data.switchView ? "Switch view: induction sessions are run from your own login. Go Back to admin first." : "You need an Admin or RTO Manager login, or an active staff profile, to run induction sessions."}</p> : null}
      </header>
      {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}

      {starting ? <section className={`${CARD} space-y-3`} data-testid="inductions-start-form">
        <h2 className="font-heading text-lg font-semibold">Start induction session</h2>
        <CampusRoomPicker idPrefix="session" value={starting.place} onChange={(place) => setStarting({ ...starting, place })} />
        <div className="max-w-[12rem]">
          <label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="session-end">Ends at</label>
          <input id="session-end" type="time" className="w-full rounded-md border border-background-300 px-2.5 py-1.5 text-sm" value={starting.end}
            onChange={(e) => setStarting({ ...starting, end: e.target.value })} data-testid="session-end-time" />
        </div>
        <div className="flex gap-2">
          <button type="button" className={PRIMARY} disabled={busy || !starting.place} onClick={() => void start()} data-testid="inductions-start-go">Start and show the QR code</button>
          <button type="button" className={`${BTN} border-background-300`} onClick={() => setStarting(null)}>Cancel</button>
        </div>
      </section> : null}

      {openSessions.length ? <section className={CARD}>
        <h2 className="font-heading text-lg font-semibold">Open sessions</h2>
        <ul className="mt-2 space-y-2">{openSessions.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="flex-1"><b>{[s.campus, s.room].filter(Boolean).join(", ")}</b>, started by {s.startedBy}, ends {new Date(s.endsAt).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })} · {s.students} scanned in</span>
          <button type="button" className={PRIMARY} onClick={() => openSession(s.id)} data-testid="inductions-show-session">Show the session screen</button>
        </li>)}</ul>
      </section> : null}

      <section className={CARD}>
        <h2 className="font-heading text-lg font-semibold">Awaiting induction ({data?.awaiting.length ?? 0})</h2>
        {!data ? <p className="mt-2 text-sm text-foreground-600"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading…</p>
          : !groups.length ? <p className="mt-2 text-sm text-foreground-600">No student is Awaiting induction.</p>
          : groups.map(([start, rows]) => <div key={start || "none"} className="mt-3">
            <h3 className="text-sm font-semibold text-foreground-800">{start ? `Starts ${auDate(start)}` : "No start date"} <span className="font-normal text-foreground-500">· {rows.length} student{rows.length === 1 ? "" : "s"}</span></h3>
            <div className="mt-1 overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm" data-testid="inductions-awaiting">
                <thead><tr className="text-left text-xs text-foreground-500"><th className="py-1 pr-3">Student</th><th className="pr-3">Course</th><th className="pr-3">CoE / VoE</th><th className="pr-3">Start</th><th className="pr-3">OSHC</th><th className="pr-3">Induction</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.applicationId} className="border-t border-background-100 align-top">
                  <td className="py-1.5 pr-3">{r.studentId ? <Link className="font-semibold text-primary-700 hover:underline" to={`/admin/students/${r.studentId}`}>{r.name ?? r.reference}</Link> : r.name}
                    <div className="text-xs text-foreground-500"><Link className="hover:underline" to={`/admin/applications/${r.applicationId}`}>{r.reference}</Link></div></td>
                  <td className="pr-3">{r.course ?? "—"}</td>
                  <td className="pr-3">{r.coeVoe ?? <span className="text-foreground-500">—</span>}</td>
                  <td className="pr-3">{daysToStartLabel(r.daysToStart)}</td>
                  <td className="pr-3"><OshcCell row={r} /></td>
                  <td className="pr-3">{r.state === "awaiting" ? <span className="text-foreground-600">Awaiting induction</span>
                    : r.state === "not_present" ? <span className="text-red-800" title={r.note ?? ""}>Not present: attend another session</span>
                    : <span className="text-foreground-800">Signed, awaiting staff confirmation
                        {r.canConfirm && data.canRun ? <button type="button" className="ml-2 text-xs font-semibold text-primary-700 underline" data-testid="inductions-confirm"
                          onClick={() => setConfirming({ row: r, witnessed: false })}>Confirm</button> : null}</span>}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </div>)}
        {confirming ? <div className="mt-3 space-y-2 rounded-md border border-background-300 p-3" data-testid="inductions-confirm-box">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirming.witnessed}
            onChange={(e) => setConfirming({ ...confirming, witnessed: e.target.checked })} data-testid="inductions-confirm-witness" />
            <span>I, {staffName}, confirm {confirming.row.name ?? "the student"} attended their induction session in person.</span></label>
          <div className="flex gap-2">
            <button type="button" className={PRIMARY} disabled={busy || !confirming.witnessed} onClick={() => void confirm()} data-testid="inductions-confirm-go">Confirm present</button>
            <button type="button" className={`${BTN} border-background-300`} onClick={() => setConfirming(null)}>Cancel</button>
          </div>
        </div> : null}
      </section>

      <section className={CARD}>
        <h2 className="font-heading text-lg font-semibold">Past sessions</h2>
        {!pastSessions.length ? <p className="mt-2 text-sm text-foreground-600">No sessions yet.</p>
          : <ul className="mt-2 divide-y divide-background-100" data-testid="inductions-past">{pastSessions.map((s) => <li key={s.id} className="py-2 text-sm">
            <p><b>{auDate(s.day)}</b> · {[s.campus, s.room].filter(Boolean).join(", ")} · started by {s.startedBy}
              {s.closedAutomatically ? " · closed at its end time" : s.endedBy ? ` · ended by ${s.endedBy}` : ""} · {s.confirmed.length} confirmed{s.notPresent ? `, ${s.notPresent} not present` : ""}</p>
            {s.confirmed.length ? <ul className="mt-1 flex flex-wrap gap-2">{s.confirmed.map((c) => <li key={c.applicationId}>
              {c.documentId ? <Link className="rounded-full border border-background-300 px-2 py-0.5 text-xs hover:bg-background-50" to={`/admin/inductions/document/${c.documentId}`}>
                <i className="ri-file-pdf-2-line" aria-hidden="true" /> {c.name ?? c.reference}</Link> : <span className="text-xs">{c.name}</span>}
            </li>)}</ul> : null}
          </li>)}</ul>}
      </section>

      {sessionId ? <SessionScreen sessionId={sessionId} staffName={staffName} onClose={() => { openSession(null); void load(); }} /> : null}
    </div>
  );
}
