// INDUCTION-SESSIONS (owner 2026-12-09): the session screen for the classroom screen / projector. A large QR that opens the student
// portal with the session and its token (a new token every 30 seconds; the database accepts the previous one for 30 seconds more), the
// short code under it, and the live list (every 5 seconds): scanned, signing, signed. "End session" shows the review: a tick for everyone
// who signed (on by default); staff untick anyone not present, then "Confirm all present" records each ticked student (witness = this
// staff member) and notes the others as not present. A session closes by itself at its end time; its signed students wait on the
// Inductions page and in the next session's review.
// INDUCTION-DRAWER (owner 2026-12-15): the same flow runs inside Students › Induction (embedded): a dark panel in the drawer, Full screen
// shows that panel alone on the classroom screen, and the students ticked when the session was created who have not joined yet are listed
// (stored with the session, INDUCTION-EXPECTED: the same list on every computer and on the classroom screen).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import {
  buildConfirmedInductionPdf, confirmInductionPresent, endInductionSession, inductionSessionLive, inductionSessionReview, inductionSessionToken, markInductionAbsent,
  type ExpectedStudent, type InductionSession, type ReviewStudent, type SessionStudent, type SessionToken,
} from "@/lib/induction";
import { sessionQrUrl, timeLeft } from "@/lib/inductionSession";

function QrImage({ text, small = false }: { text: string; small?: boolean }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  }, [text]);
  return <div className={`aspect-square w-full ${small ? "max-w-[min(50vh,340px)]" : "max-w-[min(70vh,560px)]"} rounded-xl bg-white p-2 [&>svg]:h-full [&>svg]:w-full`} data-testid="session-qr" dangerouslySetInnerHTML={{ __html: svg }} />;
}

const STATUS: Record<SessionStudent["status"], { label: string; tone: string }> = {
  scanned: { label: "In progress", tone: "bg-amber-100 text-amber-900" },
  signed: { label: "Signed", tone: "bg-green-100 text-green-900" },
  confirmed: { label: "Confirmed", tone: "bg-primary-100 text-primary-900" },
  not_present: { label: "Not present", tone: "bg-red-100 text-red-900" },
};

type Result = { applicationId: string; ok: boolean; text: string };

// rule-policy: technical induction-expected 2026-12-15 owner (INDUCTION-EXPECTED): drawer vs full-screen layout prop; the expected students come from the session.
export default function SessionScreen({ sessionId, staffName, onClose, embedded = false }: {
  sessionId: string; staffName: string; onClose: () => void;
  /** Inside the Induction drawer (not over the whole page). */
  embedded?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [isFull, setIsFull] = useState(false);
  useEffect(() => { const on = () => setIsFull(document.fullscreenElement === rootRef.current); document.addEventListener("fullscreenchange", on); return () => document.removeEventListener("fullscreenchange", on); }, []);
  const [token, setToken] = useState<SessionToken | null>(null);
  const [live, setLive] = useState<{ session: InductionSession; students: SessionStudent[]; expected?: ExpectedStudent[] } | null>(null);
  const [review, setReview] = useState<ReviewStudent[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [witnessed, setWitnessed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState("");
  const [, setNow] = useState(0);
  const session = token?.session ?? live?.session ?? null;
  const open = !!token?.open;

  const refreshToken = useCallback(() => inductionSessionToken(sessionId).then(setToken, (e) => setError(e instanceof Error ? e.message : String(e))), [sessionId]);
  const refreshLive = useCallback(() => inductionSessionLive(sessionId).then(setLive, () => undefined), [sessionId]);

  // the token: asked again when it is about to change (and at least every 10 seconds)
  useEffect(() => {
    if (review) return;
    void refreshToken();
    const timer = window.setInterval(() => { void refreshToken(); }, Math.min(10, Math.max(2, token?.secondsLeft ?? 10)) * 1000);
    return () => window.clearInterval(timer);
  }, [refreshToken, review, token?.token, token?.secondsLeft]);
  // rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): the live list refreshes every 5 seconds; no configurable value.
  useEffect(() => {
    void refreshLive();
    const timer = window.setInterval(() => { void refreshLive(); setNow((n) => n + 1); }, 5000);
    return () => window.clearInterval(timer);
  }, [refreshLive]);
  // closed by itself (end time): go to the review
  useEffect(() => {
    if (token && !token.open && !review) void inductionSessionReview(sessionId).then((r) => { setReview(r); setTicked(new Set(r.filter((x) => x.origin === "this").map((x) => x.applicationId))); }, () => undefined);
  }, [token, review, sessionId]);

  const end = async () => {
    setBusy(true); setError("");
    try {
      const r = await endInductionSession(sessionId);
      setReview(r.review);
      setTicked(new Set(r.review.filter((x) => x.origin === "this").map((x) => x.applicationId)));
      await refreshLive();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const confirmAll = async () => {
    if (!review) return;
    setBusy(true); setError("");
    const out: Result[] = [];
    for (const s of review) {
      try {
        if (ticked.has(s.applicationId)) {
          const pdf = await buildConfirmedInductionPdf(s.applicationId, { campus: s.campus, room: s.room, witness: staffName, date: s.sessionDay });
          const r = await confirmInductionPresent(s.confirmSessionId, s.applicationId, pdf);
          out.push({ applicationId: s.applicationId, ok: true, text: r.placementPending ? `Inducted. Placement needs attention: ${r.placementProblem ?? "see the task"}` : "Inducted: the Qualification has started." });
        } else if (s.origin === "this") {
          const r = await markInductionAbsent(sessionId, s.applicationId, null);
          out.push({ applicationId: s.applicationId, ok: true, text: r.note });
        }
      } catch (e) { out.push({ applicationId: s.applicationId, ok: false, text: e instanceof Error ? e.message : String(e) }); }
    }
    setResults(out);
    setBusy(false);
    await refreshLive();
    setReview(await inductionSessionReview(sessionId).catch(() => []));
  };

  const url = token?.token ? sessionQrUrl(window.location.origin, sessionId, token.token) : "";
  const fullScreen = () => { void (embedded ? rootRef.current : document.documentElement)?.requestFullscreen?.().catch(() => undefined); };
  const small = embedded && !isFull;
  const students = live?.students ?? [];
  const notJoined = (live?.expected ?? []).filter((x) => !x.joined && !students.some((s) => s.applicationId === x.applicationId));
  const nameOf = (id: string) => review?.find((x) => x.applicationId === id)?.name ?? students.find((x) => x.applicationId === id)?.name ?? id;

  return (
    <div ref={rootRef} className={embedded ? "flex min-h-[70vh] flex-col overflow-auto rounded-xl bg-foreground-950 text-white" : "fixed inset-0 z-[70] flex flex-col overflow-auto bg-foreground-950 text-white"}
      {...(embedded ? { "aria-label": "Induction session" } : { role: "dialog", "aria-modal": true, "aria-label": "Induction session" })} data-testid="session-screen">
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-6 py-3">
        <i className="ri-graduation-cap-line text-2xl text-primary-300" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-xl font-semibold">Induction session{session ? `: ${[session.campus, session.room].filter(Boolean).join(", ")}` : ""}</h1>
          <p className="text-sm text-white/70">{session ? `Started by ${session.startedBy} · ${open ? `ends ${new Date(session.endsAt).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })} (${timeLeft(session.endsAt)})` : session.endedAt ? "Ended" : "Closed at its end time"}` : "Loading…"}</p>
        </div>
        {!review ? <button type="button" onClick={fullScreen} className="rounded-md border border-white/30 px-3 py-1.5 text-sm hover:bg-white/10"><i className="ri-fullscreen-line" aria-hidden="true" /> Full screen</button> : null}
        {!review && open ? <button type="button" disabled={busy} onClick={() => void end()} data-testid="session-end"
          className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold hover:bg-primary-700 disabled:opacity-50">End session</button> : null}
        <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-white/30 px-3 py-1.5 text-sm hover:bg-white/10" data-testid="session-close">
          {embedded ? "Back to the list" : review ? "Close" : "Hide screen"}</button>
      </header>
      {error ? <p role="alert" className="mx-6 mt-3 rounded-md bg-red-600/90 px-3 py-2 text-sm">{error}</p> : null}

      {!review ? <main className={`grid flex-1 gap-6 p-6 ${small ? "xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"}`}>
        <section className="flex flex-col items-center justify-center gap-4">
          {open && url ? <>
            <p className="text-center text-2xl font-semibold">Scan with your phone to start your induction</p>
            <QrImage text={url} small={small} />
            <p className="text-center text-lg text-white/80">Can&apos;t scan? Log in to your student portal and type this code:</p>
            <p className={`font-mono ${small ? "text-4xl" : "text-6xl"} font-bold tracking-[0.3em]`} data-testid="session-code">{token?.code}</p>
            <p className="text-sm text-white/60">The code changes every 30 seconds.</p>
          </> : <p className="text-xl">{session ? "This session has ended." : "Loading the session…"}</p>}
        </section>
        <section className="rounded-xl bg-white/5 p-4" aria-live="polite">
          <h2 className="font-heading text-lg font-semibold">Students ({students.length})</h2>
          <p className="text-xs text-white/60">Scanned in, signing and signed. Updates every 5 seconds.</p>
          <ul className="mt-3 space-y-2" data-testid="session-live">
            {students.length ? students.map((s) => <li key={s.applicationId} className="flex items-center gap-2 rounded-md bg-white/5 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">{s.name ?? s.reference}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[s.signed && s.status === "scanned" ? "signed" : s.status].tone}`}>{STATUS[s.signed && s.status === "scanned" ? "signed" : s.status].label}</span>
            </li>) : <li className="text-sm text-white/60">No one has scanned in yet.</li>}
          </ul>
          {notJoined.length ? <div className="mt-4" data-testid="session-not-joined">
            <h3 className="text-sm font-semibold text-white/80">Not joined yet ({notJoined.length})</h3>
            <ul className="mt-1 flex flex-wrap gap-1.5">{notJoined.map((x) => <li key={x.applicationId} className="rounded-full bg-white/10 px-2 py-0.5 text-xs">{x.name ?? x.reference ?? x.applicationId}</li>)}</ul>
          </div> : null}
        </section>
      </main> : <main className="mx-auto w-full max-w-3xl flex-1 p-6" data-testid="session-review">
        <h2 className="font-heading text-2xl font-semibold">Confirm who was here</h2>
        <p className="mt-1 text-white/80">Everyone who signed in this session is ticked. Untick anyone who was not present: they stay unconfirmed and attend another session.</p>
        {review.length ? <ul className="mt-4 space-y-2">
          {review.map((s) => <li key={s.applicationId}>
            <label className="flex items-center gap-3 rounded-md bg-white/5 px-3 py-2">
              <input type="checkbox" className="h-5 w-5" checked={ticked.has(s.applicationId)} disabled={busy} data-testid={`session-tick-${s.applicationId}`}
                onChange={(e) => { const next = new Set(ticked); if (e.target.checked) next.add(s.applicationId); else next.delete(s.applicationId); setTicked(next); }} />
              <span className="min-w-0 flex-1"><b>{s.name ?? s.reference}</b> <span className="text-sm text-white/70">{s.reference} · signed {new Date(s.signedAt).toLocaleString("en-AU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                {s.origin === "earlier" ? ` · from the session at ${s.campus} on ${s.sessionDay.split("-").reverse().join("/")}` : ""}</span></span>
            </label>
          </li>)}
        </ul> : <p className="mt-4 rounded-md bg-white/5 px-3 py-2 text-white/80">{results.length ? "Everyone is done." : "No one signed in this session."}</p>}
        {review.length ? <>
          <label className="mt-4 flex items-start gap-2 rounded-md border border-white/20 p-3">
            <input type="checkbox" className="mt-0.5 h-5 w-5" checked={witnessed} onChange={(e) => setWitnessed(e.target.checked)} data-testid="session-witness" />
            <span>I, {staffName}, confirm each ticked student attended this induction in person.</span>
          </label>
          <button type="button" disabled={busy || !witnessed} onClick={() => void confirmAll()} data-testid="session-confirm-all"
            className="mt-3 rounded-md bg-primary-600 px-5 py-2.5 font-semibold hover:bg-primary-700 disabled:opacity-50">
            {busy ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Confirming…</> : `Confirm all present (${ticked.size})`}</button>
        </> : null}
        {results.length ? <ul className="mt-4 space-y-1 text-sm" data-testid="session-results">
          {results.map((r) => <li key={r.applicationId} className={r.ok ? "text-green-300" : "text-red-300"}><b>{nameOf(r.applicationId)}</b>: {r.text}</li>)}
        </ul> : null}
      </main>}
    </div>
  );
}
