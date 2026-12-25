// ATTENDANCE-TABLE (owner 2026-12-24): the small parts of the attendance table: person, status, breaks, ticks and one day's cell. Grey and orange from the
// theme, so light and dark both work; every colour also has a sign or a word.
// rule-policy: technical attendance-table 2026-12-24 owner (ATTENDANCE-TABLE): screen layout; no configurable value.
import { Link } from "react-router-dom";
import PersonFace from "@/components/staff/PersonFace";
import { FLAG_TEXT, hm, placeWords, STATUS_TONE, type BoardPerson, type DayRow } from "@/lib/attendance";
import { dayChecks, dayResult, LEGEND, netOf, statusText, type Check } from "@/lib/attendanceTable";
import { fmtDate } from "@/lib/hrTime";

export function StatusChip({ row }: { row: DayRow }) {
  return <span className={`inline-block max-w-full truncate rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[row.status]}`} title={statusText(row)}>{statusText(row)}</span>;
}
/** What else there is to know about the day: outside the office, a location to approve, sent late, corrected, an earlier day without a punch out. */
export function Notes({ row, waiting }: { row: DayRow; waiting: number }) {
  const notes = [...row.flags.filter((f) => f !== "late" && f !== "missing_out").map((f) => FLAG_TEXT[f] ?? f), ...(row.missingDate && row.status !== "missing" ? [`No punch out on ${fmtDate(row.missingDate, { day: "numeric", month: "short" })}`] : []), ...(waiting && !row.flags.includes("location_waiting") ? ["Request waiting"] : []), ...(row.oldPunch ? ["Old punch still open"] : [])];
  return <>{notes.map((n) => <span key={n} className="mt-0.5 block text-2xs text-primary-800">{n}</span>)}</>;
}
export function Who({ person, place, isAdmin }: { person: BoardPerson; place: string; isAdmin: boolean }) {
  return <div className="flex min-w-0 items-center gap-2"><PersonFace name={person.name} photo={person.photo} size="h-8 w-8" /><div className="min-w-0">
    <span className="block truncate font-semibold text-foreground-950" title={person.name}>{person.name}</span>
    {person.divisionSet ? <span className="block truncate text-2xs text-foreground-600" title={place}>{place}</span> : isAdmin
      ? <Link to={`/admin/settings/attendance?tab=people&person=${person.profileId}`} onClick={(e) => e.stopPropagation()} data-testid="choose-division" className="block truncate text-2xs font-semibold text-primary-700 underline" title="No division chosen yet: the first division's hours are used">Choose a division</Link>
      : <span className="block truncate text-2xs text-primary-800" title="The first division's hours are used">No division. Ask an Admin.</span>}</div></div>;
}
/** Where the punch in and the punch out were (ONE-PUNCH): one line when both are the same. */
export function Places({ row }: { row: DayRow }) {
  const list = ([["In", row.placeIn], ["Out", row.placeOut]] as const).flatMap(([label, p]) => (p ? [{ label, ...placeWords(p), quiet: p.place === "not_checked" && !p.request }] : []));
  if (!list.length) return <span className="text-foreground-500">–</span>;
  return <span data-testid="att-place">{list.map((p) => <span key={p.label} className="block" title={`Punch ${p.label.toLowerCase()}: ${p.quiet ? "put in by a correction" : `${p.text} ${p.distance}`}`}><span className="text-foreground-500">{p.label}:</span> {p.quiet ? "Corrected" : p.text}{p.distance ? <span className="text-foreground-600"> {p.distance}</span> : null}{p.waiting ? <span className="ml-1 whitespace-nowrap rounded-full bg-primary-100 px-1.5 text-2xs font-semibold text-primary-900">Waiting</span> : p.note ? <span className="text-2xs text-foreground-600"> · {p.note}</span> : null}</span>)}</span>;
}
export function Breaks({ row }: { row: DayRow }) {
  const shown = row.breaks.filter((b) => b.used > 0 || row.firstIn);
  if (!shown.length) return <span className="text-foreground-500">–</span>;
  return <>{shown.map((b) => <span key={b.key} className={`block whitespace-nowrap ${b.overBy ? "font-semibold text-primary-800" : b.used ? "" : "text-foreground-500"}`} title={`${b.name}: ${b.used ? `${b.minutes} min used` : "not taken"}, ${b.allowed} min allowed${b.times > 1 ? `, up to ${b.times} times` : ""}`}>{b.name} {b.minutes}/{b.allowed * Math.max(1, b.used)}</span>)}</>;
}
export function AgentState({ row }: { row: DayRow & { noticeWaiting?: boolean } }) {
  if (!row.today) return <span className="text-foreground-600">{row.activeMinutes != null ? "Ran" : "–"}</span>;
  const text = row.recording ? "Recording" : row.noticeWaiting ? "App installed, notice not accepted" : row.online ? "Online" : row.hasApp ? "Offline" : "No computer linked";
  const off = row.hasApp && (row.autoStart === "off" || row.autoStart === "blocked");
  return <><span className={`inline-flex items-center gap-1 ${row.noticeWaiting || !row.hasApp ? "max-w-32 whitespace-normal" : "whitespace-nowrap"}`}><span aria-hidden="true" className={`h-2 w-2 rounded-full ${row.recording || row.online ? "bg-primary-500" : "border border-background-400"}`} />{text}</span>{off ? <span className="block text-2xs text-primary-800" data-testid="autostart-off" title={row.autoStart === "blocked" ? "Windows blocks it: Settings › Apps › Startup on that computer" : "The app switches it on again the next time it opens"}>Auto-start is off</span> : null}</>;
}
const SIGN: Record<Check["state"], [string, string, string]> = { done: ["ri-check-line", "bg-background-200 text-foreground-800", "done"], not: ["ri-close-line", "bg-primary-600 text-background-50", "not done"], wait: ["ri-time-line", "border border-background-300 text-foreground-600", "not yet"] };
/** Ticks, then only what is missing in words. */
export function DoneCell({ row, agentOn }: { row: DayRow; agentOn: boolean }) {
  const checks = dayChecks(row, agentOn), result = dayResult(checks), missing = checks.filter((c) => c.state === "not"), waits = checks.filter((c) => c.state === "wait");
  if (!checks.length) return <span className="text-foreground-500" data-testid="done" data-result="none">–</span>;
  return <div data-testid="done" data-result={result}>
    <span className="flex items-center gap-1">{checks.map((c) => <span key={c.key} role="img" aria-label={`${c.label}: ${SIGN[c.state][2]}`} title={`${c.label}: ${c.text || SIGN[c.state][2]}`} className={`flex h-4 w-4 items-center justify-center rounded-full text-2xs ${SIGN[c.state][1]}`}><i className={SIGN[c.state][0]} aria-hidden="true" /></span>)}
      <b className={`ml-1 text-2xs ${result === "not" ? "text-primary-800" : "text-foreground-700"}`}>{result === "done" ? "Done" : result === "not" ? "Not done" : "So far"}</b></span>
    {(missing.length ? missing : waits.slice(0, 1)).map((c) => <span key={c.key} className={`mt-0.5 block text-2xs ${c.state === "not" ? "text-primary-800" : "text-foreground-600"}`}>{c.text}</span>)}</div>;
}

function look(row: DayRow, agentOn: boolean): (typeof LEGEND)[number] {
  if (row.status === "missing" || row.status === "late" || row.status === "absent") return LEGEND[2];
  if (!row.firstIn) return row.status === "leave" ? LEGEND[4] : row.status === "holiday" ? LEGEND[5] : LEGEND[6];
  if (row.open) return LEGEND[3];
  return dayResult(dayChecks(row, agentOn)) === "not" ? LEGEND[1] : LEGEND[0];
}
/** One coloured day of the week or month. */
export function DayCell({ row, name, agentOn, big, onOpen }: { row: DayRow; name: string; agentOn: boolean; big: boolean; onOpen: () => void }) {
  const l = look(row, agentOn), words = [statusText(row), netOf(row) != null ? `${hm(netOf(row))} net` : "", ...dayChecks(row, agentOn).filter((c) => c.state === "not").map((c) => c.text)].filter(Boolean).join(", ");
  const day = Number(row.date.slice(8)), label = `${name}, ${fmtDate(row.date, { weekday: "short", day: "numeric", month: "short" })}: ${words}`;
  const inside = <>{big ? <span className="block text-2xs opacity-80">{day}</span> : null}{l.icon ? <i className={`${l.icon} text-sm leading-none`} aria-hidden="true" /> : big ? null : <span className="text-2xs">{day}</span>}
    {big && netOf(row) != null ? <span className="block truncate text-2xs font-semibold">{hm(netOf(row)).replace(" min", "m").replace(" h", "h")}</span> : null}</>;
  const shape = `flex w-full min-w-0 flex-col items-center justify-center rounded ${big ? "h-14" : "h-8"} ${l.tone}`;
  if (row.status === "future") return <span className={`${shape} opacity-50`} title={label} data-testid="day-cell" data-date={row.date} data-look={l.name}>{inside}</span>;
  return <button type="button" onClick={onOpen} className={`${shape} cursor-pointer hover:ring-2 hover:ring-primary-400 focus-visible:ring-2 focus-visible:ring-primary-500`} title={label} aria-label={label} data-testid="day-cell" data-date={row.date} data-look={l.name}>{inside}</button>;
}
