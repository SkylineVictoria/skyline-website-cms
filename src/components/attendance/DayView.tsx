// STAFF-ATTENDANCE (owner 2026-12-24): one person's day: totals, a timeline (work, breaks, active, idle), the punches, requests and the screenshots.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; the figures come from the database.
import { useCallback, useEffect, useState } from "react";
import { Badge, HEAD } from "@/components/hr/HrUi";
import { Button } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { attDay, FLAG_TEXT, hm, KIND_TEXT, placeSentence, type DayDetail, type PlaceNote } from "@/lib/attendance";
import { gapWords, showTime12 } from "@/lib/attendanceTable";
import { useDataChanged } from "@/lib/liveData";
import { fmtDate, fmtTime, tzAbbrev } from "@/lib/hrTime";
import CorrectionForm from "./CorrectionForm";
import OldPunch from "./OldPunch";
import RequestCard from "./Requests";
import ShotViewer from "./ShotViewer";

const SOURCE: Record<string, string> = { web: "website", phone: "phone", desktop: "desktop app", correction: "correction", qr: "office QR" };
/** Where a punch was; "without a location" is said only when a location was asked for. */
const placeOf = (p: PlaceNote) => (p.place === "not_checked" ? "" : p.place === "anywhere" ? "works from anywhere" : placeSentence(p).replace("your manager", "the manager"));

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="rounded-md border border-background-200 bg-background-50 px-3 py-2"><p className="text-xs text-foreground-600">{label}</p><p className="text-base font-semibold text-foreground-950">{value}</p>{hint ? <p className="text-xs text-foreground-500">{hint}</p> : null}</div>;
}

const ICON: Record<string, string> = { in: "ri-login-box-line", out: "ri-logout-box-line", break_start: "ri-cup-line", break_end: "ri-play-line" };

/** Work and breaks on one bar, active and idle time on a second one below it. */
function Timeline({ detail }: { detail: DayDetail }) {
  const day = detail.day;
  if (!day?.segments.length) return null;
  const now = new Date().toISOString(), from = Date.parse(day.segments[0].from), to = Math.max(from + 60_000, ...day.segments.map((s) => Date.parse(s.to ?? now)));
  const at = (a: string, b: string | null) => { const x = Math.max(from, Date.parse(a)), y = Math.min(to, Date.parse(b ?? now)); return { left: `${((x - from) / (to - from)) * 100}%`, width: `${Math.max(0.3, ((y - x) / (to - from)) * 100)}%` }; };
  const color = { work: "bg-foreground-600", break: "bg-background-400", unknown: "bg-background-300" };
  const zone = detail.timeZone;
  return <div data-testid="timeline">
    <div className="relative h-7 overflow-hidden rounded bg-background-200">{day.segments.map((s) => <span key={s.from + s.kind} style={at(s.from, s.to)} title={`${s.kind === "break" ? s.name : s.kind === "work" ? "Work" : "No punch out"} ${fmtTime(s.from, zone)}${s.to ? ` – ${fmtTime(s.to, zone)}` : ""}`} className={`absolute inset-y-0 ${color[s.kind]}`} />)}</div>
    {detail.activity.length ? <div className="relative mt-1 h-3 overflow-hidden rounded bg-background-200">{detail.activity.map((a, i) => <span key={a.from + i} style={at(a.from, a.to)} title={`${a.kind === "active" ? "Active" : "Idle"} ${fmtTime(a.from, zone)} – ${fmtTime(a.to, zone)}`} className={`absolute inset-y-0 ${a.kind === "active" ? "bg-foreground-500" : "bg-background-400"}`} />)}</div> : null}
    <div className="mt-1 flex justify-between text-xs text-foreground-500"><span>{fmtTime(day.segments[0].from, zone)}</span><span>{fmtTime(new Date(to).toISOString(), zone)}</span></div>
    <div className="mt-1 flex flex-wrap gap-3 text-xs text-foreground-600">{[["bg-foreground-600", "Work"], ["bg-background-400", "Break"], ...(detail.activity.length ? [["bg-foreground-500", "Active"], ["bg-background-400", "Idle"]] : [])].map(([c, l]) => <span key={l} className="inline-flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-sm ${c}`} aria-hidden="true" />{l}</span>)}</div>
  </div>;
}

export default function DayView({ profileId, date, live = false, brief = false }: { profileId: string | null; date: string; live?: boolean; /** The figures and marks are already shown above (the person's drawer). */ brief?: boolean }) {
  const [detail, setDetail] = useState<DayDetail | null>(null);
  const [error, setError] = useState("");
  const [correct, setCorrect] = useState(false);
  const load = useCallback(async () => { try { setDetail(await attDay(profileId, date)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The day could not be loaded."); } }, [profileId, date]);
  useEffect(() => {
    setDetail(null); void load();
    if (!live) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [load, live]);
  useDataChanged(load);
  if (error && !detail) return <p role="alert" className="text-sm text-foreground-950">{error}</p>;
  if (!detail) return <LoadingState variant="panel" />;
  const day = detail.day, zone = detail.timeZone, name = (key: string | null) => detail.breaks.find((b) => b.key === key)?.name ?? "Break";
  const waiting = detail.requests.some((q) => q.status === "pending" && q.kind === "correction");
  // punches in order, a break as one step with its length, and where the activity and the screenshots are
  type Step = { key: string; at: string; icon: string; text: string; hint: string; alert?: string; quiet?: boolean };
  const steps = detail.events.filter((e) => e.kind !== "void").flatMap((e): Step[] => {
    const place = day?.places.find((p) => p.at === e.at && p.kind === e.kind), hint = [`From the ${SOURCE[e.source] ?? e.source}`, place ? placeOf(place) : "", e.late ? "sent late" : "", e.counts ? "" : "replaced"].filter(Boolean).join(" · ");
    const pause = e.counts && e.kind === "break_start" ? day?.segments.find((s) => s.kind === "break" && s.from === e.at) : undefined;
    if (pause) return [{ key: e.id, at: e.at, icon: "ri-cup-line", text: `${pause.name}${pause.to && !pause.open ? ` until ${fmtTime(pause.to, zone)}` : ", now"} · ${hm(pause.minutes)}`, hint, alert: pause.overBy ? `over by ${pause.overBy} min` : undefined }];
    if (e.counts && e.kind === "break_end" && day?.segments.some((s) => s.kind === "break" && s.to === e.at)) return [];
    return [{ key: e.id, at: e.at, icon: ICON[e.kind] ?? "ri-time-line", text: `${KIND_TEXT[e.kind]}${e.kind === "break_start" ? ` (${name(e.breakKey)})` : ""}`, hint, quiet: !e.counts }];
  });
  if (!detail.plain && detail.shots.length) {
    const times = detail.shots.map((s) => s.at).sort();
    steps.push({ key: "shots", at: times[0], icon: "ri-camera-line", text: `${times.length} screenshot${times.length === 1 ? "" : "s"}${times.length > 1 ? ` until ${fmtTime(times[times.length - 1], zone)}` : ""}`, hint: "Shown below" });
  }
  if (!detail.plain && detail.activity.length && day?.activeMinutes != null) {
    const first = detail.activity.map((a) => a.from).sort()[0];
    steps.push({ key: "activity", at: first, icon: "ri-pulse-line", text: `Computer activity · ${hm(day.activeMinutes)} active, ${hm(day.idleMinutes)} idle`, hint: "" });
  }
  steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return <div className="fade-in space-y-5" data-testid="day-view">
    <div className="flex flex-wrap items-center gap-2 text-sm text-foreground-700">
      <span className="font-semibold text-foreground-950">{fmtDate(date)}</span><span>{day ? `${day.division}${day.department ? ` · ${day.department}` : ""} · ${showTime12(day.start)} to ${showTime12(day.finish)}` : ""} {tzAbbrev(`${date}T02:00:00Z`, zone)}</span>
      {detail.leave ? <Badge>{detail.leave}</Badge> : null}{brief ? null : day?.flags.map((f) => <Badge key={f} tone="warn">{FLAG_TEXT[f] ?? f}{f === "late" && day.lateBy ? ` by ${hm(day.lateBy)}` : ""}</Badge>)}
    </div>
    {detail.oldPunch && !detail.plain ? <OldPunch profileId={detail.profileId} old={detail.oldPunch} onDone={() => void load()} /> : null}
    {day ? <>
      <div className={`grid grid-cols-2 gap-2 ${detail.plain ? "" : "sm:grid-cols-4"}`}>
        <Figure label={detail.plain ? "Worked" : "Net work"} value={hm(day.netMinutes)} hint={day.missing ? "Punch out is missing" : undefined} /><Figure label="Breaks" value={hm(day.breakMinutes)} />
        {detail.plain ? null : <><Figure label="Active / idle" value={day.activeMinutes == null ? "–" : `${hm(day.activeMinutes)} / ${hm(day.idleMinutes)}`} /><Figure label="Activity" value={day.activityPercent == null ? "–" : `${day.activityPercent}%`} hint="Active / net work" /></>}
      </div>
      <Timeline detail={detail} />
      {detail.computer?.startingUntil ? <p className="text-sm text-foreground-700" data-testid="computer-starting">Starting computer, until {fmtTime(detail.computer.startingUntil, zone)}.</p> : null}
      {/*
      -- rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in HR settings.
      */}
      {detail.computer?.gaps.length ? <div className="text-sm text-foreground-950" data-testid="computer-gap"><p className="font-semibold">Computer not started</p><ul>{detail.computer.gaps.map((g) => <li key={g.from}>{gapWords(g, zone)}</li>)}</ul><p className="text-xs text-foreground-600">Not counted as active. The hours worked follow the punches.</p></div> : null}
      {!brief && detail.computer && !detail.computer.linked ? <p className="text-sm text-foreground-700" data-testid="computer-none">No computer linked.</p> : null}
    </> : <p className="text-sm text-foreground-600">No punches on this day.</p>}
    {detail.events.length ? <div><h3 className={HEAD}>What happened</h3>
      <ol className="ml-2 mt-3 space-y-3 border-l-2 border-background-200 text-sm" data-testid="day-steps">{steps.map((s) => <li key={s.key} className="relative pl-6">
        <span className={`absolute -left-[13px] top-0 grid h-6 w-6 place-items-center rounded-full border border-background-300 bg-background-50 text-xs ${s.quiet ? "text-foreground-500" : "text-foreground-900"}`} aria-hidden="true"><i className={s.icon} /></span>
        <p className={s.quiet ? "text-foreground-500 line-through" : "text-foreground-950"}><span className="inline-block min-w-[5rem] font-semibold tabular-nums">{fmtTime(s.at, zone)}</span>{s.text}{s.alert ? <span className="font-semibold text-foreground-950"> · {s.alert}</span> : null}</p>
        {s.hint ? <p className="text-xs text-foreground-600">{s.hint}</p> : null}</li>)}</ol></div> : null}
    {detail.requests.length ? <div><h3 className={HEAD}>Requests</h3><div className="mt-2 space-y-2">{detail.requests.map((q) => <RequestCard key={q.id} q={q} canDecide={detail.canDecide} mine={detail.mine} onDone={() => void load()} />)}</div></div> : null}
    {!waiting ? <Button size="sm" variant="outline" icon="ri-edit-line" onClick={() => setCorrect(true)} data-testid="ask-correction">{detail.mine ? "Ask for a correction" : "Correct a time"}</Button> : null}
    {detail.plain ? null : <div><h3 className={`mb-2 ${HEAD}`}>Screenshots</h3><ShotViewer key={`${detail.profileId}${date}`} shots={detail.shots} timeZone={zone} profileId={detail.profileId} date={date} /></div>}
    {correct ? <CorrectionForm detail={detail} profileId={profileId} onClose={() => setCorrect(false)} onDone={() => { setCorrect(false); void load(); }} /> : null}
  </div>;
}
