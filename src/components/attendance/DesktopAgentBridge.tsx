// SKYLINE-DESKTOP (owner 2026-12-24): inside the desktop app only, on every page: tells the agent whether a staff member is signed in and links this
// computer to them. In a browser it does nothing and is not even loaded.
// DESKTOP-LINK-FIX (owner 2026-12-24): whatever stops the recording is shown with its reason and Try again.
// ONE-CONSENT (owner 2026-12-25): consent is recorded once, at onboarding; the app asks nobody again. What is monitored is on My profile and in the tray.
// rule-policy: technical one-consent 2026-12-25 owner (ONE-CONSENT): the link step; what is recorded is in Settings › Attendance.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { linkDevice, myAttendance, type MyAttendance } from "@/lib/attendance";
import { agentPunchChanged, agentStatus, OPEN_SETUP } from "@/lib/desktopApp";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";

const words = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const OFFLINE = brandText("Skyline cannot be reached. Check the internet connection.");
const NOT_CONNECTED = brandText("The app cannot reach the Skyline server. Check the internet connection, or ask your IT person whether it is blocked.");
const CANCELLED = "An Admin cancelled this computer. Ask an Admin.";

export default function DesktopAgentBridge() {
  const [problem, setProblem] = useState("");
  const [checking, setChecking] = useState(false);
  /** Windows itself does not let the app start; put aside until the page is opened again. */
  const [blocked, setBlocked] = useState(false);
  const [aside, setAside] = useState(false);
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
    if (!me || !agentOn.current) { apart.current = 0; try { await say(""); } catch { /* nothing is to be recorded here */ } return ""; }
    const agent = await say(reason.current);
    setBlocked(agent.autostart === "blocked");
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
    const show = () => void run();
    window.addEventListener(OPEN_SETUP, show);
    return () => { window.clearInterval(timer); data.subscription.unsubscribe(); window.removeEventListener(OPEN_SETUP, show); };
  }, [run]);
  useDataChanged(run);
  const retry = async () => { setChecking(true); misses.current += 1; try { await run(); } finally { setChecking(false); } };
  return <>
    {problem ? <div role="alert" data-testid="desktop-problem"
      className="fixed inset-x-3 bottom-3 z-[60] mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary-300 bg-background-50 px-4 py-2.5 text-sm text-foreground-900 shadow-lg">
      <i className="ri-error-warning-line text-lg text-foreground-950" aria-hidden="true" />
      <span className="min-w-0 flex-1 basis-56"><b className="block">The desktop app could not start recording</b>{problem}</span>
        <Button size="sm" disabled={checking} onClick={() => void retry()} data-testid="desktop-retry">{checking ? "Trying…" : "Try again"}</Button>
    </div> : null}
    {/*
    -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
    */}
    {blocked && !aside && !problem ? <div role="status" data-testid="desktop-startup" className="fixed inset-x-3 bottom-3 z-[60] mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary-300 bg-background-50 px-4 py-2.5 text-sm text-foreground-900 shadow-lg">
      <i className="ri-computer-line text-lg text-foreground-950" aria-hidden="true" /><span className="min-w-0 flex-1 basis-56"><b className="block">{brandText("Skyline does not start with Windows")}</b>{brandText("Open Windows Settings, Apps, Startup and switch Skyline on.")}</span>
      <Button size="sm" variant="outline" onClick={() => setAside(true)}>Close</Button></div> : null}
  </>;
}
