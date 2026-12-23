// SKYLINE-DESKTOP (owner 2026-12-24): inside the desktop app only, on every page: tells the agent whether a staff member is signed in, shows the notice
// before first use, and links this computer once it is accepted. In a browser it does nothing and is not even loaded.
// rule-policy: technical skyline-desktop 2026-12-24 owner (SKYLINE-DESKTOP): the notice and link step; what is recorded is in Settings › Attendance.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { acceptNotice, linkDevice, myAttendance, type MyAttendance } from "@/lib/attendance";
import { agentPunchChanged, agentStatus } from "@/lib/desktopApp";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import NoticeText from "./NoticeText";

export default function DesktopAgentBridge() {
  const [ask, setAsk] = useState<MyAttendance["notice"] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const later = useRef("");
  const running = useRef(false);
  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      const { data } = await supabase.auth.getSession(), user = data.session?.user.id ?? "";
      const me = user ? await myAttendance() : null, staff = !!me?.staff;
      const agent = await agentStatus(staff);
      if (!agent || !staff || !me?.agentOn || !me.notice) { setAsk(null); return; }
      if (!me.notice.acceptedAt) { if (later.current !== `${user}:${me.notice.version}`) setAsk(me.notice); return; }
      setAsk(null);
      // linked = the server knows this computer's secret for THIS person; another person signing in ends the earlier link
      if (!me.devices?.some((d) => d.hash === agent.hash)) {
        const answer = await linkDevice(agent.hash, agent.device, agent.os, agent.version);
        await agentPunchChanged();
        if (answer.linked) announceDataChanged();
      }
    } catch { /* tried again at the next check */ } finally { running.current = false; }
  }, []);
  useEffect(() => {
    void run();
    const timer = window.setInterval(() => void run(), 20_000);
    // not inside the callback itself: the sign-in client is busy while it runs
    const { data } = supabase.auth.onAuthStateChange(() => { window.setTimeout(() => void run(), 0); });
    return () => { window.clearInterval(timer); data.subscription.unsubscribe(); };
  }, [run]);
  useDataChanged(run);
  const close = async () => { const { data } = await supabase.auth.getSession(); later.current = `${data.session?.user.id ?? ""}:${ask?.version ?? ""}`; setAsk(null); };
  const accept = async () => {
    if (!ask) return;
    setBusy(true); setError("");
    try { await acceptNotice(ask.version); setAsk(null); announceDataChanged(); await run(); } catch (e) { setError(e instanceof Error ? e.message : "Your answer could not be saved."); } finally { setBusy(false); }
  };
  return <Modal open={!!ask} title="What the desktop app records" onClose={() => void close()}
    footer={<><Button variant="outline" onClick={() => void close()}>Not now</Button><Button disabled={busy} onClick={() => void accept()} data-testid="notice-accept">I have read this and accept</Button></>}>
    <NoticeText lines={ask?.lines ?? []} />
    <p className="mt-4 text-sm text-foreground-600">If you do not accept, the app records nothing and you can still punch in and out on this website.</p>
    {error ? <p role="alert" className="mt-3 text-sm text-primary-800">{error}</p> : null}
  </Modal>;
}
