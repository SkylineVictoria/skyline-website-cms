// INDUCTION-SESSIONS (owner 2026-12-09): the rules the screens share, without React or the database, so they can be tested offline
// (scripts/test-induction-session.ts). The database decides everything that matters (public.induction_session_join / induction_submit /
// induction_session_confirm, migration 20261209320000_induction_sessions); these only choose what to show.

/** What the student's "Complete your induction" card shows. */
export type InductionCardState = "campus" | "sign" | "waiting" | "not_present" | "done" | "none";

export interface InductionCardRow { todo: boolean; waiting?: boolean; done: boolean; notPresent?: string | null }
export interface SessionPass { applicationId: string; sessionId: string; pass: string; endsAt: string; campus?: string | null; room?: string | null }

/**
 * rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): Awaiting induction with no valid session pass says
 * "Inductions are completed on campus"; the dialog opens only with a pass of an open session; signed and not confirmed waits for staff.
 */
export function inductionCardState(row: InductionCardRow, pass: SessionPass | null, now: Date = new Date()): InductionCardState {
  if (row.done) return "done";
  if (row.waiting) return row.notPresent ? "not_present" : "waiting";
  if (!row.todo) return "none";
  return pass && new Date(pass.endsAt).getTime() > now.getTime() ? "sign" : "campus";
}

/** INDUCTION-COMPLETES: shown to a student who is in no running session. */
export const NOT_STARTED_MESSAGE = "Your induction opens when staff start your session at college.";
export const CAMPUS_MESSAGE = "Inductions are completed on campus. Scan the QR code on the screen during your induction session.";
export const WAITING_MESSAGE = "Thanks. Please wait while staff confirm your attendance.";
export const DONE_MESSAGE = "Your induction is complete.";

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

/** The default end time of a new session: two hours from now, as the value of an <input type="time"> (local time). */
export function defaultSessionEnd(now: Date = new Date()): string {
  const end = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  return `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`;
}

/**
 * INDUCTION-NO-PLACE (owner 2026-12-15): times on the induction screens read in 12-hour form ("2:30 PM"); stored as before.
 * rule-policy: technical induction-no-place 2026-12-15 owner (INDUCTION-NO-PLACE): display format only, no configurable value.
 */
export function time12(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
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
  const h = start.getHours();
  const part = h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening";
  return `${start.getDate()} ${start.toLocaleString("en-AU", { month: "short" })} · ${part} induction`;
}
/** A session's name as shown: the stored one, else the automatic name from its start. */
export function sessionName(s: { name?: string | null; startsAt: string }): string {
  return s.name?.trim() || autoSessionName(new Date(s.startsAt));
}
/** The date (YYYY-MM-DD) and time (HH:MM) picked on the screen, as a local Date; null when either is missing. */
export function dateTimeOf(day: string, hhmm: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day), t = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!d || !t) return null;
  return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]), 0, 0);
}
/** A local date as YYYY-MM-DD (for <input type="date">). */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** The default start of a new session: now, to the 5 minutes before (HH:MM; a start already past means now on the server). */
export function defaultSessionStart(now: Date = new Date()): string {
  const m = Math.floor((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** An end time chosen as HH:MM today (or tomorrow when that time has passed). */
export function endTimeToDate(hhmm: string, now: Date = new Date()): Date | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const end = new Date(now);
  end.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1);
  return end;
}

/** Days until the start date, as the list reads it. */
export function daysToStartLabel(days: number | null | undefined): string {
  if (days == null) return "No start date";
  if (days === 0) return "Starts today";
  if (days < 0) return `Started ${-days} day${days === -1 ? "" : "s"} ago`;
  return `${days} day${days === 1 ? "" : "s"} to start`;
}

/** The status line on the application / student drawers. */
export interface InductionStatusRow { state: "awaiting" | "signed" | "inducted" | null; inductedOn?: string | null; by?: string | null; campus?: string | null; note?: string | null }
export function inductionStatusLine(row: InductionStatusRow, formatDate: (iso: string) => string): string {
  if (row.state === "inducted") {
    return `Inducted ${row.inductedOn ? formatDate(row.inductedOn) : ""}${row.by ? ` by ${row.by}` : ""}${row.campus ? ` (${row.campus})` : ""}`.replace(/\s+/g, " ").trim();
  }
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
