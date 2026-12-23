// STAFF-ATTENDANCE (owner 2026-12-24): punch in, the Admin's breaks, punch out. The server sets every time and answers with the state, so the website,
// the phone and the desktop app always show the same. A refused location offers a request to the manager.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; the rules are in the database and Settings › Attendance.
import { useRef, useState } from "react";
import { Button, Modal, TextArea } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { acceptNotice, hm, sendPunch, type MyAttendance, type PunchKind } from "@/lib/attendance";
import { agentPunchChanged } from "@/lib/desktopApp";
import { announceDataChanged } from "@/lib/liveData";
import { fmtTime, tzAbbrev } from "@/lib/hrTime";
import NoticeText from "./NoticeText";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

const TITLE = { out: "You are not punched in", in: "You are working", break: "You are on a break" };
type Ask = { kind: PunchKind; text: string };

export default function PunchPanel({ me, load, setMe }: { me: MyAttendance | null; load: () => Promise<void>; setMe: (m: MyAttendance) => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState(false);
  const press = useRef<{ key: string; id: string } | null>(null);
  const closeNotice = () => setNotice(false);

  const punch = async (kind: PunchKind, breakKey?: string, why?: string) => {
    if (busy) return;
    // the same press tried again after a lost answer keeps its id, so it is never taken twice
    const key = `${kind}:${breakKey ?? ""}:${why ?? ""}`;
    if (press.current?.key !== key) press.current = { key, id: crypto.randomUUID() };
    setBusy(breakKey ?? kind); setError("");
    try {
      const answer = await sendPunch(kind, { breakKey, reason: why, id: press.current.id });
      press.current = null;
      if (answer.refused === "location") { setAsk({ kind, text: answer.message ?? "" }); return; }
      if (answer.refused) setError(answer.message ?? "The punch was not taken.");
      setAsk(null); setReason("");
      void agentPunchChanged();
      announceDataChanged();
      await load();
    } catch (e) { setError(message(e, "The punch could not be recorded. Please try again.")); } finally { setBusy(""); }
  };
  const accept = async () => {
    if (!me?.notice) return;
    setBusy("notice"); setError("");
    try { setMe(await acceptNotice(me.notice.version)); setNotice(false); } catch (e) { setError(message(e, "Your answer could not be saved.")); } finally { setBusy(""); }
  };

  if (!me) return <LoadingState variant="panel" />;
  if (!me.on) return null;
  const state = me.state ?? "out", zone = me.timeZone, day = me.day, current = me.breaks?.find((b) => b.key === me.breakKey);
  const app = me.devices?.find((d) => d.recording);
  return <section className="rounded-card border border-background-200 bg-background-50 p-5" data-testid="punch-panel" data-state={state}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 font-heading text-lg font-bold text-foreground-950">
          <span className={`h-2.5 w-2.5 rounded-full ${state === "in" ? "bg-green-600" : state === "break" ? "bg-amber-500" : "bg-background-300"}`} aria-hidden="true" />
          {state === "break" && current ? `On ${current.name}` : TITLE[state]}
        </h2>
        <p className="mt-1 text-sm text-foreground-600">
          {me.division}{me.since && state !== "out" ? ` · since ${fmtTime(me.since, zone)} ${tzAbbrev(me.since, zone)}` : ""}{day ? ` · ${hm(day.netMinutes)} worked today` : ""}
        </p>
      </div>
      {app ? <span className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-900" data-testid="recording-sign"><i className="ri-record-circle-fill" aria-hidden="true" />Recording on {app.name || "your computer"}</span> : null}
    </div>
    {error ? <p role="alert" className="mt-3 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900">{error}</p> : null}
    {me.missing?.length ? <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="missing-out">You did not punch out on {me.missing.map((d) => d.split("-").reverse().join("/")).join(", ")}. Open the day below and ask for a correction.</p> : null}
    <div className="mt-4 flex flex-wrap gap-2">
      {state === "out" ? <Button icon="ri-login-box-line" disabled={!!busy} onClick={() => void punch("in")} data-testid="punch-in">{busy === "in" ? "Checking where you are…" : "Punch in"}</Button> : null}
      {state === "in" ? me.breaks?.map((b) => {
        const used = b.used >= b.times;
        return <Button key={b.key} variant="outline" icon="ri-cup-line" disabled={!!busy || used} title={used ? "Already taken today" : `${b.minutes} min`} onClick={() => void punch("break_start", b.key)} data-testid={`break-${b.key}`}>
          {b.name} ({b.minutes} min{b.times > 1 ? `, ${b.used} of ${b.times}` : used ? ", taken" : ""})</Button>;
      }) : null}
      {state === "break" ? <Button icon="ri-play-line" disabled={!!busy} onClick={() => void punch("break_end")} data-testid="break-end">End {current?.name ?? "break"}</Button> : null}
      {state !== "out" ? <Button variant="outline" icon="ri-logout-box-line" disabled={!!busy} onClick={() => void punch("out")} data-testid="punch-out">{busy === "out" ? "Checking where you are…" : "Punch out"}</Button> : null}
    </div>
    {me.agentOn ? <p className="mt-3 text-xs text-foreground-600">
      {me.notice?.acceptedAt ? `You accepted what the desktop app records on ${fmtTime(me.notice.acceptedAt, zone)}, ${me.notice.acceptedAt.slice(0, 10).split("-").reverse().join("/")} (version ${me.notice.version}). ` : "The desktop app records nothing until you accept what it records. "}
      <button type="button" className="cursor-pointer font-semibold underline" onClick={() => setNotice(true)}>What is recorded</button></p> : null}

    <Modal open={!!ask} title="Your location could not be used" onClose={() => { setAsk(null); setReason(""); }}
      footer={<><Button variant="outline" onClick={() => { setAsk(null); setReason(""); }}>Cancel</Button>
        <Button disabled={!!busy || reason.trim().length < 5} onClick={() => ask && void punch(ask.kind, undefined, reason.trim())} data-testid="location-send">Send to my manager</Button></>}>
      <p className="text-sm text-foreground-800">{ask?.text}</p>
      <p className="mt-3 text-sm text-foreground-600">Turn on location for this device and try again, or tell your manager why you need this punch. It counts now, and your manager approves or refuses it.</p>
      <div className="mt-3"><TextArea aria-label="Reason" placeholder="Reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="location-reason" /></div>
      <div className="mt-3"><Button size="sm" variant="outline" disabled={!!busy} onClick={() => ask && void punch(ask.kind)}>Try my location again</Button></div>
      {error ? <p role="alert" className="mt-3 text-sm text-primary-800">{error}</p> : null}
    </Modal>
    <Modal open={notice} title="What the desktop app records" onClose={closeNotice}
      footer={me.notice?.acceptedAt ? undefined : <><Button variant="outline" onClick={closeNotice}>Not now</Button><Button disabled={!!busy} onClick={() => void accept()} data-testid="notice-accept">I have read this and accept</Button></>}>
      <NoticeText lines={me.notice?.lines ?? []} />
      <p className="mt-4 text-sm text-foreground-600">If you do not accept, the app records nothing and you can still punch in and out on this website.</p>
    </Modal>
  </section>;
}
