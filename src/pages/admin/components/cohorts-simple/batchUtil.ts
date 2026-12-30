// COHORTS-SIMPLE: shared values and helpers of the Simple view (kept apart from the components for fast refresh).
// rule-policy: technical cohorts-simple 2026-12-17 owner (COHORTS-SIMPLE): layout and wording only; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { friendlyDbError } from "@/pages/admin/lib/rto";

export type Side = "coe" | "voe";
export type Kind = "regular" | "prerequisite";
export const KIND_LABEL: Record<Kind, string> = { regular: "Regular", prerequisite: "PreReq" };
export const SIDE_LABEL: Record<Side, string> = { coe: "CoE", voe: "VoE" };
export const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const asDate = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`);
/** "17 Dec 2026" */
export const day = (d: string | null | undefined) => (d ? asDate(d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
/** "17 Dec" */
export const dayShort = (d: string | null | undefined) => (d ? asDate(d).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" }) : "—");
/** "Wed 17 Dec" */
export const dayName = (d: string | null | undefined) => (d ? asDate(d).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "—");
export const hm = (t: string | null | undefined) => (t ?? "").slice(0, 5);
export const range = (a: string | null | undefined, b: string | null | undefined) => (!a ? "—" : !b || a === b ? day(a) : `${dayShort(a)} – ${day(b)}`);
export const melbourneToday = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
export const addDays = (d: string, n: number) => { const x = asDate(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** Weekdays and times: "Mon–Wed 09:00–13:00 · Fri 14:00–17:00" */
export function weekText(rows: { weekday: number; start: string; end: string }[]): string {
  const groups = new Map<string, number[]>();
  for (const r of rows) { const k = `${hm(r.start)}–${hm(r.end)}`; groups.set(k, [...new Set([...(groups.get(k) ?? []), Number(r.weekday)])]); }
  return [...groups.entries()].map(([time, ds]) => {
    const s = [...ds].sort((p, q) => p - q); const runs: number[][] = [];
    for (const x of s) { const last = runs[runs.length - 1]; if (last && x === last[last.length - 1] + 1) last.push(x); else runs.push([x]); }
    return `${runs.map((r) => (r.length >= 3 ? `${WD[r[0]]}–${WD[r[r.length - 1]]}` : r.map((x) => WD[x]).join(", "))).join(", ")} ${time}`;
  }).join(" · ");
}
export const initials = (name: string | null | undefined) => (name ?? "?").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";

export type BatchStatus = "active" | "waiting" | "inactive";
// BATCH-STATUS-TWO (owner 2026-12-17: "it should be active/inactive only"): a batch shows Active or Inactive, never "Waiting for first student"
// rule-policy: technical batch-status-two 2026-12-17 owner (BATCH-STATUS-TWO): the status shown is the batch's own switch; no configurable value.
export const statusOf = (active: boolean, _filled?: number): BatchStatus => (active ? "active" : "inactive");
/** What to do about a refusal, from the database's own message. */
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): the hint shown under a refusal; the database's message is shown as it is; no configurable value.
const FIXES: [RegExp, string][] = [
  [/without a PreReq batch|PreReq units still to do/i, "Place the student in a PreReq batch as well (Place student), then try again."],
  [/already finished|not placed again/i, "That unit is already done, so it stays where it was finished. Nothing else is needed."],
  [/\bfull\b|seats/i, "Pick a batch with free seats, or raise the seats in Edit on that batch."],
  [/h a week at most|CoE student has/i, "Pick a batch at other times, or ask an Admin for a week exception for that student."],
  [/Only an Admin|RTO Manager|not allowed|permission/i, "Ask an Admin or RTO Manager to do this."],
  [/room|trainer/i, "Change the trainer or room on the Resources tab, then try again."],
  [/reason/i, "Type a short reason and try again."],
  [/master calendar|cycle/i, "Add the next cycle on the course's master calendar, then try again."],
  [/attendance|reported/i, "Classes with attendance or reported results can't change; pick a later date."],
];
export const refusal = (e: unknown) => { const message = friendlyDbError(e); return { message, fix: FIXES.find(([re]) => re.test(message))?.[1] ?? "Check the details and try again." }; };
export const btnPrimary = "inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-40";
export const btnSoft = "inline-flex items-center justify-center gap-1.5 rounded-xl border border-background-300 bg-white px-3.5 py-2 text-sm font-semibold text-foreground-800 transition hover:bg-background-50 disabled:cursor-not-allowed disabled:opacity-40";
export const btnGhost = "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-semibold text-primary-700 hover:bg-primary-50 disabled:cursor-not-allowed disabled:opacity-40";
export const field = "w-full rounded-xl border border-background-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-primary-400 focus:ring-4 focus:ring-primary-100";

