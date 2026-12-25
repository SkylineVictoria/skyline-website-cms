// STAFF-ATTENDANCE (owner 2026-12-24): punch in, the Admin's breaks, punch out. The server sets every time and answers with the state, so the website,
// the phone and the desktop app always show the same. A refused location offers a request to the manager.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; the rules are in the database and Settings › Attendance.
import { useRef, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Button } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import LoadingState from "@/components/ui/LoadingState";
import { hm, officeName, placeSentence, sendPunch, type MyAttendance, type PunchKind } from "@/lib/attendance";
import { agentPunchChanged } from "@/lib/desktopApp";
import { announceDataChanged } from "@/lib/liveData";
import { ALERT } from "@/components/hr/HrUi";
import { fmtDate, fmtTime, tzAbbrev } from "@/lib/hrTime";
import OldPunch from "./OldPunch";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** The one large action of the panel. */
const BIG = "min-h-16 w-full rounded-2xl text-xl font-semibold sm:w-auto sm:min-w-[16rem]";
const TITLE = { out: "You are not punched in", in: "You are working", break: "You are on a break" };
type Ask = { kind: PunchKind; text: string };

export default function PunchPanel({ me, load }: { me: MyAttendance | null; load: () => Promise<void> }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [reason, setReason] = useState("");
  const press = useRef<{ key: string; id: string } | null>(null);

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

  if (!me) return <LoadingState variant="panel" />;
  if (!me.on) return null;
  const state = me.state ?? "out", zone = me.timeZone, day = me.day, current = me.breaks?.find((b) => b.key === me.breakKey);
  const last = day?.places.length ? day.places[day.places.length - 1] : null;
  const where = me.anywhere ? "Works from anywhere" : (me.offices?.length ? me.offices : [me.division ?? ""]).map(officeName).join(", ");
  return <section className="rounded-card border border-background-200 bg-background-50 p-5" data-testid="punch-panel" data-state={state}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 font-heading text-lg font-bold text-foreground-950">
          <span className={`h-2.5 w-2.5 rounded-full transition-colors duration-200 ${state === "in" ? "bg-foreground-700" : state === "break" ? "bg-primary-500" : "bg-background-300"}`} aria-hidden="true" />
          {state === "break" && current ? `On ${current.name}` : TITLE[state]}
        </h2>
        <p className="mt-1 text-sm text-foreground-600">
          {me.since && state !== "out" ? `Since ${fmtTime(me.since, zone)} ${tzAbbrev(me.since, zone)} · ` : ""}{hm(day?.netMinutes ?? 0)} worked today
        </p>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-foreground-700" data-testid="punch-where"><i className="ri-map-pin-line" aria-hidden="true" />{where}</p>
        {last ? <p className={`mt-1 text-sm ${last.request === "pending" ? "font-semibold text-foreground-950" : "text-foreground-700"}`} data-testid="last-punch">Punched {last.kind} {fmtTime(last.at, zone)}{placeSentence(last) ? ` ${placeSentence(last)}` : ""}</p> : null}
      </div>
    </div>
    {error ? <p role="alert" className={`mt-3 ${ALERT}`}>{error}</p> : null}
    {me.oldPunch ? <OldPunch profileId={null} old={me.oldPunch} onDone={() => void load()} /> : null}
    {me.missing?.length ? <p className={`mt-3 ${ALERT}`} data-testid="missing-out">You did not punch out on {me.missing.map((d) => fmtDate(d)).join(", ")}. Open the day below and ask for a correction.</p> : null}
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {state === "in" ? <Button className={BIG} icon="ri-logout-box-line" disabled={!!busy} onClick={() => void punch("out")} data-testid="punch-out">{busy === "out" ? "Checking where you are…" : "Punch out"}</Button> : null}
      {state === "out" ? <Button className={BIG} icon="ri-login-box-line" disabled={!!busy} onClick={() => void punch("in")} data-testid="punch-in">{busy === "in" ? "Checking where you are…" : "Punch in"}</Button> : null}
      {state === "in" ? me.breaks?.map((b) => {
        const used = b.used >= b.times;
        return <Button key={b.key} variant="outline" icon="ri-cup-line" disabled={!!busy || used} title={used ? "Already taken today" : `${b.minutes} min`} onClick={() => void punch("break_start", b.key)} data-testid={`break-${b.key}`}>
          {b.name} ({b.minutes} min{b.times > 1 ? `, ${b.used} of ${b.times}` : used ? ", taken" : ""})</Button>;
      }) : null}
      {state === "break" ? <Button className={BIG} icon="ri-play-line" disabled={!!busy} onClick={() => void punch("break_end")} data-testid="break-end">End {current?.name ?? "break"}</Button> : null}
      {state === "break" ? <Button variant="outline" icon="ri-logout-box-line" disabled={!!busy} onClick={() => void punch("out")} data-testid="punch-out">{busy === "out" ? "Checking where you are…" : "Punch out"}</Button> : null}
    </div>

    {day?.segments.some((s) => s.kind === "break") ? <ul className="mt-3 space-y-0.5 text-sm text-foreground-700" data-testid="my-breaks">{day.segments.filter((s) => s.kind === "break").map((s) => <li key={s.from}>{s.name}: {fmtTime(s.from, zone)}{s.to && !s.open ? ` – ${fmtTime(s.to, zone)} · ${hm(s.minutes)}` : ", now"}</li>)}</ul> : null}

    <Modal open={!!ask} title="Your location could not be used" onClose={() => { setAsk(null); setReason(""); }}
      footer={<><Button variant="outline" onClick={() => { setAsk(null); setReason(""); }}>Cancel</Button>
        <NeedsButton missing={[reasonMissing(reason)]} disabled={!!busy} onClick={() => ask && void punch(ask.kind, undefined, reason.trim())} data-testid="location-send">Send to my manager</NeedsButton></>}>
      <p className="text-sm text-foreground-800">{ask?.text}</p>
      <p className="mt-3 text-sm text-foreground-600">Turn on location for this device and try again, or tell your manager why you need this punch. It counts now, and your manager approves or refuses it.</p>
      <div className="mt-3"><ReasonBox value={reason} onChange={setReason} testId="location-reason" /></div>
      <div className="mt-3"><Button size="sm" variant="outline" disabled={!!busy} onClick={() => ask && void punch(ask.kind)}>Try my location again</Button></div>
      {error ? <p role="alert" className="mt-3 text-sm text-foreground-950">{error}</p> : null}
    </Modal>
  </section>;
}
