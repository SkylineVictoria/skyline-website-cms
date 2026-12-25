// OFFICE-QR (owner 2026-12-24): the page the QR code on the office wall opens on a person's own phone. Signed in: punched in at once. Not signed in: the
// sign-in page first, then back here. The code leaves the address when it was used, so a phone that opens the tab again later punches nothing.
// rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): screen only; the checks are in the database.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { Button } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import PunchPanel from "@/components/attendance/PunchPanel";
import { useMyAttendance } from "@/components/attendance/useMyAttendance";
import { officeName, scanPunch, type ScanAnswer } from "@/lib/attendance";
import { useInstitution } from "@/lib/digitalId";
import { fmtTime } from "@/lib/hrTime";
import { loginUrl } from "@/lib/loginRouting";
import { staffMfaStatus } from "@/lib/staffMfa";
import MfaStepUp from "@/components/MfaStepUp";

/** The punch card; the heading above follows it, so after Punch out it says so. */
function MyPunch({ onState }: { onState: (state: ScanAnswer["state"]) => void }) {
  const { me, error, load } = useMyAttendance();
  const state = me?.state;
  useEffect(() => { if (state) onState(state); }, [state, onState]);
  return error && !me ? <p role="alert" className="text-sm text-primary-800">{error}</p> : <PunchPanel me={me} load={load} />;
}

export default function PunchScanPage() {
  const { code } = useParams();
  const navigate = useNavigate();
  const inst = useInstitution();
  const [answer, setAnswer] = useState<ScanAnswer | null>(null);
  const [now, setNow] = useState<ScanAnswer["state"]>();
  const [error, setError] = useState("");
  const [login, setLogin] = useState(false);
  /** Signed in, but the authenticator code is still to come: the punch follows by itself after it. */
  // rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  const [code2, setCode2] = useState<{ enrolled: boolean } | null>(null);
  const used = useRef(code ?? "");
  // one id for this scan: sent again after a lost answer it is still one punch
  const press = useRef(crypto.randomUUID());
  const running = useRef(false);

  const scan = useCallback(async (again = false) => {
    if (running.current) return;
    running.current = true; setError(""); setAnswer(null); setNow(undefined);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) { setLogin(true); return; }
      const mfa = await staffMfaStatus();
      // rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
      if (mfa?.needed) { setCode2({ enrolled: mfa.enrolled }); return; }
      setCode2(null);
      const a = await scanPunch(used.current, press.current, again);
      setAnswer(a);
      if (a.scan) navigate("/punch", { replace: true });
    } catch (e) { setError(e instanceof Error && e.message ? e.message : "The punch could not be recorded."); } finally { running.current = false; }
  }, [navigate]);
  useEffect(() => {
    const title = document.title; document.title = "Punch in";
    if (used.current) void scan();
    return () => { document.title = title; };
  }, [scan]);

  // rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): screen only; no configurable value.
  if (!used.current) return <Navigate to="/staff/attendance" replace />;
  if (login) return <Navigate to={loginUrl(`/punch/${used.current}`)} replace />;

  const last = answer?.day?.places.length ? answer.day.places[answer.day.places.length - 1] : null;
  const since = answer?.since ? fmtTime(answer.since, answer.timeZone) : "";
  const good = answer?.scan === "in" || answer?.scan === "already";
  const out = good && now === "out";
  const title = !answer ? "" : out ? "You are punched out" : answer.scan === "in" ? "You are punched in" : answer.scan === "already" ? ((now ?? answer.state) === "break" ? "You are on a break" : "You are already punched in") : answer.scan === "just_out" ? "You just punched out" : "You are not punched in";
  // rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): which button the screen shows; no configurable value.
  const retry = answer?.refused === "outside", noStaff = answer?.refused === "staff";
  return <main className="mx-auto flex min-h-screen w-full max-w-[520px] flex-col gap-5 bg-background-50 px-5 py-6 text-foreground-950">
    {inst?.logo ? <img src={inst.logo} alt={inst.name} className="h-[50px] w-[200px] object-contain object-left" /> : <span className="text-lg font-bold">{inst?.name}</span>}
    {/*
    -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
    */}
    {code2 ? <section className="space-y-4" data-testid="scan-code"><h1 className="font-heading text-xl font-bold">One more step</h1><MfaStepUp title={code2.enrolled ? "Enter your authenticator code" : "Set up your authenticator app"} doneText="Punching you in." onDone={() => void scan()} /></section>
      : error ? <div role="alert" data-testid="scan-error"><p className="text-base">{error}</p><div className="mt-4"><Button onClick={() => void scan()}>Try again</Button></div></div>
      // rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): screen only; no configurable value.
      : !answer ? <p role="status" className="py-10 text-center text-lg" data-testid="scan-wait">Punching you in. If your phone asks, allow location.</p>
        : <>
          <div className="py-4 text-center" data-testid="scan-result" data-scan={answer.scan ?? answer.refused}>
            <i className={`text-6xl ${good ? "ri-checkbox-circle-fill text-green-700" : "ri-error-warning-line text-amber-700"}`} aria-hidden="true" />
            <h1 className="mt-2 font-heading text-2xl font-bold">{title}{answer.scan === "in" && !out && since ? `, ${since}.` : ""}</h1>
            {answer.scan === "in" && !out ? <p className="mt-1 text-xl font-semibold" data-testid="start-computer">Now start your computer.</p> : null}
            {good && !out && since ? <p className="mt-1 text-lg">{answer.scan === "in" ? (last?.place !== "anywhere" ? officeName(answer.office) : "") : `Since ${since}`}</p> : null}
            {answer.scan === "in" && !out && (last?.place === "pending" || last?.place === "outside") ? <p className="mt-3 text-base">{last.place === "pending" ? "Your phone gave no location" : "You are outside the office area"}, so your manager will check this punch.</p> : null}
            {answer.scan === "just_out" ? <><p className="mt-1 text-lg">At {since}</p><div className="mt-4"><Button onClick={() => { press.current = crypto.randomUUID(); void scan(true); }} data-testid="scan-again">Punch in again</Button></div></> : null}
            {answer.refused ? <><p className="mt-3 text-base">{answer.message}</p>{retry ? <div className="mt-4"><Button onClick={() => void scan()}>Try again</Button></div> : null}</> : null}
          </div>
          {good ? <MyPunch onState={setNow} /> : null}
          {/* -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): screen only; no configurable value. */}
          {noStaff ? null : <Link to="/staff/attendance" className="text-center underline">Open my attendance</Link>}
        </>}
  </main>;
}
