// INDUCTION-ONLINE (owner 2026-12-08): on the student's portal home, "Complete your induction" for an application Awaiting induction.
// After the induction the steps of the form's page 1 that are not part of signing (Outlook / Teams login, LLN quiz) show here as information.
// INDUCTION-SESSIONS (owner 2026-12-09): the induction is completed on campus. Without a session the card says so (no dialog); the QR on
// the classroom screen opens this page with ?session=<id>&t=<token> (or the student types the short code under it): the database checks
// it (induction_session_join) and gives this student a signing pass for that session, kept for this tab only, and the dialog opens.
// After signing: "Thanks. Please wait while staff confirm your attendance."; once staff confirm: "Your induction is complete."
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import InductionDialog from "@/pages/agency/components/InductionDialog";
import { inductionMine, joinInductionSession, type InductionMine } from "@/lib/induction";
import {
  CAMPUS_MESSAGE, DONE_MESSAGE, NOT_STARTED_MESSAGE, WAITING_MESSAGE, SETUP_MESSAGE, clearPass, inductionCardState, normaliseSessionCode, readPass, savePass, sessionFromParams, type SessionPass,
} from "@/lib/inductionSession";
import { userErrorMessage } from "@/lib/dbErrors";

const store = () => window.sessionStorage;

export default function InductionHomeCard({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<InductionMine[]>([]);
  const [params, setParams] = useSearchParams();
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");
  const [, setTick] = useState(0);
  const scanned = useRef<string | null>(null);
  const open = params.get("induction");
  const load = useCallback(() => inductionMine().then(setRows, () => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const join = useCallback(async (args: { sessionId?: string; token?: string; code?: string }) => {
    setJoining(true); setJoinError("");
    try {
      const r = await joinInductionSession(args);
      const next = new URLSearchParams(window.location.search);
      next.delete("session"); next.delete("t");
      if (r.ok && r.applicationId && r.sessionId && r.pass && r.endsAt) {
        const pass: SessionPass = { applicationId: r.applicationId, sessionId: r.sessionId, pass: r.pass, endsAt: r.endsAt, campus: r.campus, room: r.room };
        savePass(store(), pass);
        setCode("");
        if (!r.alreadySigned) next.set("induction", r.applicationId);
      } else setJoinError(r.error || "This code has expired or is not valid. Scan the QR code on the screen again.");
      setParams(next, { replace: true });
      await load();
      setTick((n) => n + 1);
    } catch (e) { setJoinError(e instanceof Error ? e.message : String(e)); }
    finally { setJoining(false); }
  }, [load, setParams]);

  // the QR opened this page: check the token once
  useEffect(() => {
    const scan = sessionFromParams(params);
    if (!scan || scanned.current === scan.token) return;
    scanned.current = scan.token;
    void join({ sessionId: scan.sessionId, token: scan.token });
  }, [params, join]);

  // INDUCTION-COMPLETES (owner 2026-12-16): a student ticked for (or added to) a running session goes straight into the form, no code
  // to type; others see "Your induction hasn't started yet". Checked when the card shows and every 15 seconds while it waits.
  // rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): the database decides who is in a running session; no configurable value.
  const [notStarted, setNotStarted] = useState(false);
  // INDUCTION-SIGN-NOT-JOINED (owner 2026-12-17): the induction form opens only after the database has joined the student to a running
  // session they are on (a pass kept from an earlier session is never trusted); with none, the card says when it opens instead.
  // rule-policy: technical induction-sign-not-joined 2026-12-17 owner (INDUCTION-SIGN-NOT-JOINED): fixed rule in fixedRules.ts; no configurable value.
  const [verified, setVerified] = useState<string | null>(null);
  const autoTried = useRef(false);
  const needsSession = rows.some((r) => { const st = inductionCardState(r, readPass(store(), r.applicationId)); return st === "campus" || st === "not_present"; });
  const autoJoin = useCallback(async () => {
    try {
      const r = await joinInductionSession({});
      if (r.ok && r.applicationId && r.sessionId && r.pass && r.endsAt) {
        savePass(store(), { applicationId: r.applicationId, sessionId: r.sessionId, pass: r.pass, endsAt: r.endsAt, campus: r.campus, room: r.room });
        setNotStarted(false); setVerified(r.applicationId);
        if (!r.alreadySigned) { const next = new URLSearchParams(window.location.search); next.set("induction", r.applicationId); setParams(next, { replace: true }); }
        await load();
        setTick((n) => n + 1);
      } else { if (r.notStarted) clearPass(store()); setNotStarted(!!r.notStarted); setTick((n) => n + 1); }
    } catch { /* the card stays as it is */ }
  }, [load, setParams]);
  const anyTodo = rows.some((r) => r.todo);
  useEffect(() => {
    // a pass kept in this tab may be from a session that ended: checked once when the card shows
    if (!anyTodo || sessionFromParams(params)) return;
    if (!autoTried.current) { autoTried.current = true; void autoJoin(); }
    if (!needsSession) return;
    const timer = window.setInterval(() => { void autoJoin(); }, 15000);
    return () => window.clearInterval(timer);
  }, [anyTodo, needsSession, params, autoJoin]);

  const waiting = rows.some((r) => r.waiting);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => { void load(); }, 10000);
    return () => window.clearInterval(timer);
  }, [waiting, load]);

  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("induction", id); else next.delete("induction");
    setParams(next, { replace: true });
  };
  const passFor = (applicationId: string) => readPass(store(), applicationId);
  // opening the form (banner, link or ?induction=) joins the student to their running session first
  const openRow = open ? rows.find((r) => r.applicationId === open) : undefined;
  const gate = !!openRow?.todo && verified !== open;
  useEffect(() => {
    if (!gate || !open) return;
    let live = true;
    joinInductionSession({}).then(async (r) => {
      if (!live) return;
      if (r.ok && r.applicationId === open && r.sessionId && r.pass && r.endsAt) {
        savePass(store(), { applicationId: r.applicationId, sessionId: r.sessionId, pass: r.pass, endsAt: r.endsAt, campus: r.campus, room: r.room });
        setNotStarted(false); setVerified(open);
      } else {
        clearPass(store()); setNotStarted(true);
        if (!r.ok && !r.notStarted && r.error) setJoinError(r.error);
        const next = new URLSearchParams(window.location.search); next.delete("induction"); setParams(next, { replace: true });
      }
      await load(); setTick((n) => n + 1);
    }, (e) => { if (live) setJoinError(userErrorMessage(e, "induction join")); });
    return () => { live = false; };
  }, [gate, open, load, setParams]);
  const showDialog = !!open && !!openRow && (!openRow.todo || verified === open);
  const shown = rows.map((r) => ({ row: r, state: inductionCardState(r, passFor(r.applicationId)) })).filter((x) => x.state !== "none");
  const codeForm = <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (normaliseSessionCode(code).length === 6) void join({ code: normaliseSessionCode(code) }); }}>
    <label className="text-xs text-foreground-700" htmlFor="induction-code">Can&apos;t scan? Type the code under the QR:</label>
    <input id="induction-code" value={code} onChange={(e) => setCode(normaliseSessionCode(e.target.value))} inputMode="text" autoComplete="off" spellCheck={false}
      className="w-28 rounded-md border border-background-300 bg-white px-2 py-1 font-mono text-sm uppercase tracking-widest" placeholder="ABC123" data-testid="induction-code" />
    <button type="submit" disabled={joining || normaliseSessionCode(code).length !== 6} data-testid="induction-code-join"
      className="rounded-md bg-primary-600 px-3 py-1 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{joining ? "Checking…" : "Join"}</button>
  </form>;

  return <>
    {shown.map(({ row: r, state }) => state === "done"
      ? (r.afterSteps?.length ? <section key={r.applicationId} data-testid="induction-home-next" className="mb-4 rounded-card border border-background-200 bg-background-50 p-4">
          <h2 className="font-heading text-base font-semibold text-foreground-950"><i className="ri-checkbox-circle-line text-green-700" aria-hidden="true" /> {DONE_MESSAGE} Your next steps:</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-foreground-800">
            {r.afterSteps?.map((s) => <li key={s.title}><b>{s.title}</b>{s.text ? `: ${s.text}` : ""}{s.link ? <> <a className="text-primary-700 underline" href={s.link} target="_blank" rel="noopener noreferrer">Open</a></> : null}</li>)}
          </ol>
          <button type="button" className="mt-2 text-sm font-semibold text-primary-700 underline" onClick={() => setOpen(r.applicationId)}>View your signed induction</button>
        </section> : null)
      : <section key={r.applicationId} data-testid={`induction-home-${state}`} className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-primary-200 bg-primary-50 p-4">
          <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-600 text-white">
            <i className={`${state === "waiting" || state === "setup" ? "ri-time-line" : "ri-user-follow-line"} text-lg`} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-heading text-base font-semibold text-foreground-950">{state === "waiting" || state === "setup" ? "Induction signed" : "Complete your induction"}</h2>
            {state === "campus" ? <>
              {notStarted ? <p className="text-sm font-semibold text-foreground-900" data-testid="induction-not-started">{NOT_STARTED_MESSAGE}</p> : null}
              <p className="text-sm text-foreground-700" data-testid="induction-campus-message">{CAMPUS_MESSAGE}</p>
              {codeForm}
            </> : state === "not_present" ? <>
              <p className="text-sm text-foreground-700">{r.notPresent}</p>
              <p className="text-sm text-foreground-700">{CAMPUS_MESSAGE}</p>
              {codeForm}
            </> : state === "waiting" ? <p className="text-sm text-foreground-700" data-testid="induction-waiting-message">{WAITING_MESSAGE}</p>
            : state === "setup" ? <p className="text-sm text-foreground-700" data-testid="induction-setup-message">{SETUP_MESSAGE}</p>
            : <p className="text-sm text-foreground-700">{r.course ? `${r.course}: y` : "Y"}our induction session{passFor(r.applicationId)?.campus ? ` at ${passFor(r.applicationId)?.campus}` : ""} is open. Check your details, read the checklist and sign once; staff confirm your attendance before you leave.</p>}
            {joinError && (state === "campus" || state === "not_present") ? <p role="alert" className="mt-1 text-sm text-red-700" data-testid="induction-join-error">{joinError}</p> : null}
          </div>
          {state === "sign" ? <button type="button" onClick={() => setOpen(r.applicationId)} data-testid="induction-home-start"
            className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">Start induction</button> : null}
        </section>)}
    {joinError && !shown.some((x) => x.state === "campus" || x.state === "not_present") ? <p role="alert" className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="induction-join-error">{joinError}</p> : null}
    {showDialog && open ? <InductionDialog applicationId={open} session={passFor(open)} onClose={() => setOpen(null)} onDone={() => { void load(); onChanged?.(); }} /> : null}
  </>;
}
