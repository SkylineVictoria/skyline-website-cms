// INDUCTION-SESSIONS (owner 2026-12-09): the rules the screens share, without React or the database, so they can be tested offline
// (scripts/test-induction-session.ts). The database decides everything that matters (public.induction_session_join / induction_submit /
// induction_session_confirm, migration 20261209320000_induction_sessions); these only choose what to show.

/** What the student's "Complete your induction" card shows. */
import { brandText, rtoZone } from "./brandText";
export type InductionCardState = "campus" | "sign" | "waiting" | "setup" | "not_present" | "done" | "none";

export interface InductionCardRow { todo: boolean; waiting?: boolean; done: boolean; notPresent?: string | null; setupPending?: boolean }
export interface SessionPass { applicationId: string; sessionId: string; pass: string; endsAt: string; campus?: string | null; room?: string | null }

/**
 * rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): Awaiting induction with no valid session pass says
 * "Inductions are completed on campus"; the dialog opens only with a pass of an open session; signed and not confirmed waits for staff.
 */
export function inductionCardState(row: InductionCardRow, pass: SessionPass | null, now: Date = new Date()): InductionCardState {
  if (row.done) return "done";
  // INDUCTION-SETUP-COMPLETE (owner 2026-12-21): signed, SLIT is finishing the payment plan and the training plan
  if (row.setupPending) return "setup";
  if (row.waiting) return row.notPresent ? "not_present" : "waiting";
  if (!row.todo) return "none";
  return pass && new Date(pass.endsAt).getTime() > now.getTime() ? "sign" : "campus";
}

/** INDUCTION-COMPLETES: shown to a student who is in no running session. */
export const NOT_STARTED_MESSAGE = "Your induction opens when staff start your session at college.";
export const CAMPUS_MESSAGE = "Inductions are completed on campus. Scan the QR code on the screen during your induction session.";
export const WAITING_MESSAGE = "Thanks. Please wait while staff confirm your attendance.";
export const DONE_MESSAGE = "Your induction is complete.";
export const SETUP_MESSAGE = brandText("Thanks, your induction is signed. SLIT is finishing your payment plan and training plan; you will get them by email, and your induction is complete once both are ready.");

/** The address the session QR opens: the student portal with the session and its current token. */
export function sessionQrUrl(origin: string, sessionId: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/agency/applications?session=${encodeURIComponent(sessionId)}&t=${encodeURIComponent(token)}`;
}

/** The session and token in the portal address after a scan (null when they are not both there). */
export function sessionFromParams(params: URLSearchParams): { sessionId: string; token: string } | null {
  const sessionId = (params.get("session") ?? "").trim();
  const token = (params.get("t") ?? "").trim();
  return /^[0-9a-f-]{36}$/i.test(sessionId) && /^[0-9a-f]{8,64}$/i.test(token) ? { sessionId, token } : null;
}

/** The short code as typed: letters and digits only, upper case (the database ignores the rest the same way). */
export function normaliseSessionCode(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6);
}

/** Seconds and minutes left, for the session screen ("1 h 12 min left"). */
export function timeLeft(endsAt: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.ceil((new Date(endsAt).getTime() - now.getTime()) / 60000));
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
  return `${minutes} min left`;
}

/**
 * INDUCTION-MOVE (owner 2026-12-21): every induction date and time is read and entered in Melbourne time, whatever the computer's own time
 * zone (a session at 12:27 AM on 21 Dec in Melbourne showed as 20 Dec on a computer set to another zone).
 * rule-policy: technical induction-move 2026-12-21 owner (INDUCTION-MOVE): display and entry time zone only; no configurable value.
 */
export const INDUCTION_TZ = rtoZone();
const PARTS = new Intl.DateTimeFormat("en-AU", { timeZone: INDUCTION_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** The Melbourne wall clock of an instant. */
export function melbourneParts(d: Date): { year: number; month: number; day: number; hour: number; minute: number } {
  const p: Record<string, string> = {};
  for (const x of PARTS.formatToParts(d)) p[x.type] = x.value;
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute) };
}
/** The instant of a Melbourne wall-clock time (daylight saving included). */
export function melbourneInstant(year: number, month: number, day: number, hour: number, minute: number): Date {
  const want = Date.UTC(year, month - 1, day, hour, minute);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = melbourneParts(new Date(guess));
    const diff = want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (!diff) break;
    guess += diff;
  }
  return new Date(guess);
}
const two = (n: number) => String(n).padStart(2, "0");
/** "HH:MM" of an instant in Melbourne. */
export function hhmmOf(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  const p = melbourneParts(d);
  return `${two(p.hour)}:${two(p.minute)}`;
}

/** The default end time of a new session: two hours from now, as HH:MM (Melbourne time). */
export function defaultSessionEnd(now: Date = new Date()): string {
  return hhmmOf(new Date(now.getTime() + 2 * 60 * 60 * 1000));
}
/** The day of that end time: tomorrow when the session starts after 10 pm. */
// rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): follows the end time above; no value of its own.
export function defaultSessionEndDay(now: Date = new Date()): string {
  return isoDay(new Date(now.getTime() + 2 * 60 * 60 * 1000));
}

/**
 * INDUCTION-NO-PLACE (owner 2026-12-15): times on the induction screens read in 12-hour form ("2:30 PM"); stored as before.
 * rule-policy: technical induction-no-place 2026-12-15 owner (INDUCTION-NO-PLACE): display format only, no configurable value.
 */
export function time12(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  const { hour: h, minute } = melbourneParts(d);
  return `${h % 12 || 12}:${two(minute)} ${h < 12 ? "AM" : "PM"}`;
}
/** "HH:MM" (24-hour, as stored) split for the 12-hour picker, and back. */
export function hhmmTo12(hhmm: string): { hour: number; minute: number; pm: boolean } {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  const h = m ? Number(m[1]) : 0;
  return { hour: h % 12 || 12, minute: m ? Number(m[2]) : 0, pm: h >= 12 };
}
export function hhmmFrom12(hour: number, minute: number, pm: boolean): string {
  const h = (hour % 12) + (pm ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * INDUCTION-COMPLETES (owner 2026-12-16): the session name filled from its date and time of day ("16 Dec · Morning induction"):
 * before 12 PM Morning, before 5 PM Afternoon, otherwise Evening. Staff may change it; it is never required.
 * rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): display wording only, no configurable value.
 */
export function autoSessionName(start: Date): string {
  const p = melbourneParts(start);
  const part = p.hour < 12 ? "Morning" : p.hour < 17 ? "Afternoon" : "Evening";
  return `${p.day} ${MONTHS[p.month - 1]} · ${part} induction`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A session's name as shown: the stored one, else the automatic name from its start. */
export function sessionName(s: { name?: string | null; startsAt: string }): string {
  return s.name?.trim() || autoSessionName(new Date(s.startsAt));
}
/** The date (YYYY-MM-DD) and time (HH:MM) picked on the screen, Melbourne time; null when either is missing. */
export function dateTimeOf(day: string, hhmm: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day), t = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!d || !t) return null;
  return melbourneInstant(Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2]));
}
/** The Melbourne date of an instant as YYYY-MM-DD (for the date picker). */
export function isoDay(d: Date): string {
  const p = melbourneParts(d);
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
}
/** The default start of a new session: now, to the 5 minutes before (HH:MM Melbourne; a start already past means now on the server). */
export function defaultSessionStart(now: Date = new Date()): string {
  const p = melbourneParts(now);
  const m = Math.floor((p.hour * 60 + p.minute) / 5) * 5;
  return `${two(Math.floor(m / 60))}:${two(m % 60)}`;
}

/** An end time chosen as HH:MM today in Melbourne (or tomorrow when that time has passed). */
export function endTimeToDate(hhmm: string, now: Date = new Date()): Date | null {
  if (!/^(\d{2}):(\d{2})$/.test(hhmm)) return null;
  const end = dateTimeOf(isoDay(now), hhmm);
  if (!end) return null;
  if (end.getTime() > now.getTime()) return end;
  const p = melbourneParts(new Date(end.getTime() + 26 * 60 * 60 * 1000));
  return dateTimeOf(`${p.year}-${two(p.month)}-${two(p.day)}`, hhmm);
}
/** The end time a moved student's new session gets by default: the start plus the current session's length (HH:MM, same day, at most 11:55 PM). */
export function endAfter(startHhmm: string, minutes: number): string {
  const m = /^(\d{2}):(\d{2})$/.exec(startHhmm);
  if (!m) return "";
  const total = Math.min(Number(m[1]) * 60 + Number(m[2]) + Math.max(5, Math.round(minutes / 5) * 5), 23 * 60 + 55);
  return `${two(Math.floor(total / 60))}:${two(total % 60)}`;
}
/** Whether two time ranges overlap. */
export function overlaps(aStart: string | Date, aEnd: string | Date, bStart: string | Date, bEnd: string | Date): boolean {
  const t = (v: string | Date) => new Date(v).getTime();
  return t(aStart) < t(bEnd) && t(bStart) < t(aEnd);
}
/** "Hardik Amin (Admin, RTO Manager)" as stored -> "Hardik Amin · Admin, RTO Manager". */
export function creatorLabel(stored: string | null | undefined): string {
  const v = (stored ?? "").trim();
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(v);
  return m ? `${m[1]} · ${m[2]}` : v;
}

/** Days until the start date, as the list reads it. */
export function daysToStartLabel(days: number | null | undefined): string {
  if (days == null) return "No start date";
  if (days === 0) return "Starts today";
  if (days < 0) return `Started ${-days} day${days === -1 ? "" : "s"} ago`;
  return `${days} day${days === 1 ? "" : "s"} to start`;
}

/** The status line on the application / student drawers. */
export interface InductionStatusRow { state: "awaiting" | "signed" | "setup_pending" | "inducted" | null; inductedOn?: string | null; by?: string | null; campus?: string | null; note?: string | null }
export function inductionStatusLine(row: InductionStatusRow, formatDate: (iso: string) => string): string {
  if (row.state === "inducted") {
    return `Inducted ${row.inductedOn ? formatDate(row.inductedOn) : ""}${row.by ? ` by ${row.by}` : ""}${row.campus ? ` (${row.campus})` : ""}`.replace(/\s+/g, " ").trim();
  }
  // INDUCTION-SETUP-COMPLETE (owner 2026-12-21): signed, waiting for the payment plan and the training plan
  if (row.state === "setup_pending") return "Signed – setup pending";
  if (row.state === "signed") return row.note ? `Signed, not confirmed: ${row.note}` : "Signed, awaiting staff confirmation";
  if (row.state === "awaiting") return "Awaiting induction";
  return "";
}

/** The pass from a scan, kept for this browser tab only (sessionStorage), per application. */
const PASS_KEY = "skyline.induction-pass";
export interface PassStore { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
export function savePass(store: PassStore, pass: SessionPass): void { store.setItem(PASS_KEY, JSON.stringify(pass)); }
export function readPass(store: PassStore, applicationId: string, now: Date = new Date()): SessionPass | null {
  try {
    const value = JSON.parse(store.getItem(PASS_KEY) ?? "null") as SessionPass | null;
    if (!value || value.applicationId !== applicationId || !value.pass || !value.sessionId) return null;
    if (new Date(value.endsAt).getTime() <= now.getTime()) { store.removeItem(PASS_KEY); return null; }
    return value;
  } catch { return null; }
}
export function clearPass(store: PassStore): void { store.removeItem(PASS_KEY); }
