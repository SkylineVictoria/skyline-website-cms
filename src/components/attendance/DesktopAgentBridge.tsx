// SKYLINE-DESKTOP (owner 2026-12-24): inside the desktop app only, on every page: tells the agent whether a staff member is signed in, shows the notice
// before first use, and links this computer once it is accepted. In a browser it does nothing and is not even loaded.
// DESKTOP-LINK-FIX (owner 2026-12-24): a click beside the notice closed it and nothing offered it again until the app was restarted. Now only its buttons
// close it, "Not now" leaves a bar that opens it again (so does the tray), and whatever stops the recording is shown with its reason and Try again.
// NO-QUESTION-IN-APP (owner 2026-12-25): the notice is signed on paper, so the app links and records without asking. The two short lines and the button
// come only while an Admin has "Ask staff to confirm in the desktop app" on.
// rule-policy: technical skyline-desktop 2026-12-24 owner (SKYLINE-DESKTOP): the notice and link step; what is recorded is in Settings › Attendance.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { acceptNotice, appOpened, linkDevice, myAttendance, type MyAttendance } from "@/lib/attendance";
import { agentPunchChanged, agentStatus, OPEN_SETUP } from "@/lib/desktopApp";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";

const words = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const OFFLINE = "Skyline cannot be reached. Check the internet connection.";
const NOT_CONNECTED = "The app cannot reach the Skyline server. Check the internet connection, or ask your IT person whether it is blocked.";
const CANCELLED = "An Admin cancelled this computer. Ask an Admin.";

export default function DesktopAgentBridge() {
  /** The notice of a signed-in person who has not accepted it. */
  const [waiting, setWaiting] = useState<MyAttendance["notice"] | null>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  /** Windows itself does not let the app start; put aside until the page is opened again. */
  const [blocked, setBlocked] = useState(false);
  const [aside, setAside] = useState(false);
  /** Shown to this person for this version already: from then on the bar, not the drawer. */
  const shown = useRef("");
  const running = useRef<Promise<void> | null>(null);
  const reason = useRef("");
  /** Checks in a row: the server did not answer; linked, but the app has not reached the server. */
  const misses = useRef(0);
  const apart = useRef(0);
  const agentOn = useRef(false);
  /** This computer, as the app said last. */
  const computer = useRef<{ hash: string; linked: boolean } | null>(null);
  /** Is it the signed-in person's own (or nobody's yet), and what the app was told about that. */
  const own = useRef(false);
  const told = useRef(false);

  const check = useCallback(async (): Promise<string> => {
    const { data } = await supabase.auth.getSession(), user = data.session?.user.id ?? "";
    let me: MyAttendance | null = null;
    try { me = user ? await myAttendance() : null; misses.current = 0; } catch (e) {
      // one lost answer is not a problem yet; the app keeps what it was told
      misses.current += 1;
      return agentOn.current && misses.current > 1 ? words(e, OFFLINE) : reason.current;
    }
    const staff = !!me?.staff;
    agentOn.current = staff && !!me?.agentOn;
    // QR-TO-COMPUTER: "signed in" is said only while this computer is this person's own, so nothing of theirs is ever counted or punched for someone else
    const mine = (c: { hash: string; linked: boolean } | null): boolean => staff && !!c && (!c.linked || !!me?.devices?.some((d) => d.hash === c.hash));
    const say = async (problem: string) => { told.current = mine(computer.current); const a = await agentStatus(told.current, problem); computer.current = a; own.current = mine(a); return a; };
    if (!agentOn.current || !me?.notice) { setWaiting(null); setOpen(false); apart.current = 0; try { await say(""); } catch { /* nothing is to be recorded here */ } return ""; }
    const agent = await say(reason.current);
    setBlocked(agent.autostart === "blocked");
    // rule-policy: technical no-question-in-app 2026-12-25 owner (NO-QUESTION-IN-APP): whether the app asks is a switch in Settings › Attendance.
    if (me.notice.ask !== false && !me.notice.acceptedAt) {
      setWaiting(me.notice);
      // still linked to another person: that link ends now, not only when the notice is accepted
      if (!own.current) { try { await linkDevice(agent.hash, agent.device, agent.os, agent.version); await agentPunchChanged(); } catch { /* it is told again at the next check */ } }
      const key = `${user}:${me.notice.version}`;
      if (shown.current !== key) { shown.current = key; setOpen(true); void appOpened(agent.version).catch(() => undefined); /* only a note for the Attendance screen */ }
      return "";
    }
    setWaiting(null); setOpen(false);
    // linked = the server knows this computer's secret for THIS person; another person signing in ends the earlier link
    if (!me.devices?.some((d) => d.hash === agent.hash)) {
      const answer = await linkDevice(agent.hash, agent.device, agent.os, agent.version);
      await agentPunchChanged();
      if (answer.linked) announceDataChanged();
      return answer.linked || answer.reason === "changed" ? "" : CANCELLED;
    }
    apart.current = agent.linked ? 0 : apart.current + 1;
    return apart.current > 3 ? NOT_CONNECTED : "";
  }, []);
  const run = useCallback((): Promise<void> => {
    running.current ??= (async () => {
      let now: string;
      try { now = await check(); } catch (e) { now = words(e, OFFLINE); }
      const changed = now !== reason.current;
      if (changed) { reason.current = now; setProblem(now); }
      if ((changed && agentOn.current) || own.current !== told.current) try { told.current = own.current; await agentStatus(own.current, now); } catch { /* shown here already */ }
    })().finally(() => { running.current = null; });
    return running.current;
  }, [check]);
  useEffect(() => {
    void run();
    const timer = window.setInterval(() => void run(), 20_000);
    // not inside the callback itself: the sign-in client is busy while it runs
    const { data } = supabase.auth.onAuthStateChange(() => { window.setTimeout(() => void run(), 0); });
    // the tray's "Not set up yet"
    const show = () => { setOpen(true); void run(); };
    window.addEventListener(OPEN_SETUP, show);
    return () => { window.clearInterval(timer); data.subscription.unsubscribe(); window.removeEventListener(OPEN_SETUP, show); };
  }, [run]);
  useDataChanged(run);
  const retry = async () => { setChecking(true); misses.current += 1; try { await run(); } finally { setChecking(false); } };
  const accept = async () => {
    if (!waiting) return;
    setBusy(true); setError("");
    try { await acceptNotice(waiting.version); await running.current; await run(); announceDataChanged(); } catch (e) { setError(words(e, "Your answer could not be saved.")); } finally { setBusy(false); }
  };
  const ask = open && !!waiting;
  return <>
    {!ask && (problem || waiting) ? <div role={problem ? "alert" : "status"} data-testid={problem ? "desktop-problem" : "desktop-setup-bar"}
      className="fixed inset-x-3 bottom-3 z-[60] mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary-300 bg-background-50 px-4 py-2.5 text-sm text-foreground-900 shadow-lg">
      <i className={`${problem ? "ri-error-warning-line" : "ri-computer-line"} text-lg text-primary-700`} aria-hidden="true" />
      {problem ? <><span className="min-w-0 flex-1 basis-56"><b className="block">The desktop app could not start recording</b>{problem}</span>
        <Button size="sm" disabled={checking} onClick={() => void retry()} data-testid="desktop-retry">{checking ? "Trying…" : "Try again"}</Button></>
      : <><span>Finish setting up the desktop app</span><Button size="sm" onClick={() => setOpen(true)} data-testid="desktop-setup-open">Finish</Button></>}
    </div> : null}
    {/*
    -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
    */}
    {blocked && !aside && !ask && !problem && !waiting ? <div role="status" data-testid="desktop-startup" className="fixed inset-x-3 bottom-3 z-[60] mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary-300 bg-background-50 px-4 py-2.5 text-sm text-foreground-900 shadow-lg">
      <i className="ri-computer-line text-lg text-primary-700" aria-hidden="true" /><span className="min-w-0 flex-1 basis-56"><b className="block">Skyline does not start with Windows</b>Open Windows Settings, Apps, Startup and switch Skyline on.</span>
      <Button size="sm" variant="outline" onClick={() => setAside(true)}>Close</Button></div> : null}
    <Modal open={ask} keepOpen title="Start the desktop app" onClose={() => setOpen(false)}
      footer={<><Button variant="outline" onClick={() => setOpen(false)}>Not now</Button><Button disabled={busy} onClick={() => void accept()} data-testid="notice-accept">I have signed it, start</Button></>}>
      <p className="text-sm text-foreground-700" data-testid="notice-short">While you are punched in, Skyline takes screenshots and notes active and idle time, as in the paper notice you signed.</p>
      {error ? <p role="alert" className="mt-3 text-sm text-primary-800">{error}</p> : null}
    </Modal>
  </>;
}
