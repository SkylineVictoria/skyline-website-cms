// STAFF-ATTENDANCE (owner 2026-12-24): browser calls for staff attendance. Every call is a checked function in the database (or attendance-files
// for the private files); the server sets every time and decides who sees what. The server also writes the pay punch of every press (ONE-PUNCH).
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen types and calls; the rules are in the database and Settings › Attendance.
import { supabase } from "@/pages/admin/lib/supabase";
import { fmtDateTime, fmtTime } from "@/lib/hrTime";

export type PunchKind = "in" | "out" | "break_start" | "break_end";
export interface BreakOption { key: string; name: string; start: string; minutes: number; times: number; used: number }
export interface Segment { kind: "work" | "break" | "unknown"; name?: string; breakKey?: string; from: string; to: string | null; minutes: number | null; allowed?: number; overBy?: number; open?: boolean }
export interface PlaceNote { kind: "in" | "out"; at: string; place: string; distance: number | null; accuracy: number | null; division: string | null; /** The location request of this punch, if there is one. */ request?: AttRequest["status"] | null }
export interface AttDay {
  dayId: string; date: string; timeZone: string; divisionId: string; departmentId: string | null; division: string; department: string | null; start: string; finish: string;
  firstIn: string | null; lastOut: string | null; open: boolean; missing: boolean; late: boolean; lateBy: number | null; netMinutes: number; breakMinutes: number;
  /** Only for Admins and managers: the server does not send them to the person. */ activeMinutes?: number | null; idleMinutes?: number | null; activityPercent?: number | null; segments: Segment[]; places: PlaceNote[]; flags: string[];
}
export interface NoticeLine { title: string; text: string }
export interface MyAttendance {
  on: boolean; staff: boolean; downloadOn: boolean; agentOn?: boolean; isManager?: boolean; isAdmin?: boolean; name?: string; profileId?: string;
  state?: "out" | "in" | "break"; since?: string | null; breakKey?: string | null; breaks?: BreakOption[]; timeZone?: string; today?: string; division?: string; day?: AttDay | null; missing?: string[]; serverNow?: string;
  notice?: { version: number; lines: NoticeLine[]; date: string; /** Off: the app asks nobody and links at once. */ ask?: boolean; acceptedAt: string | null; /** The last version accepted before this one. */ earlier?: { version: number; at: string } | null };
  /** Where this person may punch today. */ anywhere?: boolean; offices?: string[];
  /** A punch in of the old clock without a punch out. */ oldPunch?: { id: string; at: string; timeZone: string; waiting: boolean } | null;
  /** This person's linked computers, for the desktop app only. */ devices?: { hash: string }[]; waiting?: number;
}
export interface PunchAnswer { state: "out" | "in" | "break"; refused?: string; message?: string }
export interface AttEvent { id: string; kind: PunchKind | "void"; breakKey: string | null; at: string; source: string; late: boolean; reason: string; recordedAt: string; replaces: string | null; counts: boolean }
export interface AttRequest {
  id: string; profileId: string; name: string; kind: "location" | "correction" | "old_punch"; status: "pending" | "approved" | "refused" | "cancelled"; date: string; timeZone: string; event: { kind: string; at: string; place?: string; distance?: number | null } | null;
  changes: { action: "add" | "change" | "remove"; kind?: string; breakKey?: string; at?: string; eventId?: string; was?: string; wasKind?: string; oldIn?: string }[]; reason: string; createdAt: string; decidedAt: string | null; note: string; decidedBy: string | null; mine?: boolean;
}
export interface Shot { id: string; group: string; at: string; screen: number; late: boolean }
export interface DayDetail {
  profileId: string; name: string; date: string; timeZone: string; day: AttDay | null; mine: boolean; /** The person's own view: no activity and no screenshots. */ plain: boolean; oldPunch: { id: string; at: string; timeZone: string } | null; canDecide: boolean; leave: string | null; breaks: { key: string; name: string; minutes: number }[];
  /** Admins and managers only (QR-TO-COMPUTER). */ computer?: ComputerStart | null;
  events: AttEvent[]; activity: { kind: "active" | "idle"; from: string; to: string }[]; shots: Shot[]; requests: AttRequest[];
}
export interface MonthDetail { profileId: string; name: string; month: string; timeZone: string; days: { date: string; day: AttDay | null; leave: string | null; holiday: string | null }[] }
/** QR-TO-COMPUTER: was the person's own computer started in time after each punch in; null when nothing is known about that day. */
export interface ComputerStart { linked: boolean; /** Still within the minutes to start it, until then. */ startingUntil: string | null; minutes: number; gaps: { from: string; to: string | null; minutes: number; open: boolean }[] }
// rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
export type BoardStatus = "starting" | "not_started" | "in" | "break" | "idle" | "out" | "leave" | "holiday" | "late" | "missing" | "off" | "not_in" | "absent" | "future" | "unused";
/** One person on one day, the same for the day table and a cell of the week or month (hr.att_row_json). */
export interface DayRow {
  date: string; today: boolean; timeZone: string; divisionId: string | null; division: string | null; departmentId: string | null; department: string | null; status: BoardStatus; breakName: string | null; missingDate: string | null; leave: string | null; holiday: string | null;
  start: string | null; finish: string | null; firstIn: string | null; lastOut: string | null; open: boolean; lateBy: number | null; office: string | null; grossMinutes: number | null; netMinutes: number | null; expectedMinutes: number | null; breakMinutes: number | null;
  // rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
  breaks: { key: string; name: string; allowed: number; times: number; used: number; minutes: number; overBy: number }[]; activeMinutes: number | null; idleMinutes: number | null; activityPercent: number | null; shots: number; flags: string[]; placeIn: PlaceNote | null; placeOut: PlaceNote | null; /** Since when a punch in of the old clock is open. */ oldPunch: string | null; /** A computer is linked to the person now. */ hasApp?: boolean; computer?: ComputerStart | null; autoStart?: "on" | "off" | "blocked" | null; online: boolean; recording: boolean; lastSeenAt?: string | null;
}
export interface BoardPerson { profileId: string; name: string; photo: string | null; divisionSet: boolean; waiting: number; /** The desktop app is installed and its notice is not accepted. */ noticeWaiting?: boolean }
export type BoardRow = BoardPerson & DayRow;
interface Screen { on: boolean; agentOn: boolean; shotsOn: boolean; isAdmin: boolean; serverNow: string; waiting: number; /** Admins and Editors without a staff record (an Admin sees them). */ noStaff: { key: string; name: string }[] }
export interface Board extends Screen { rows: BoardRow[] }
export interface Grid extends Screen { people: (BoardPerson & { days: DayRow[] })[] }
export interface BreakRule { key?: string; name: string; start: string; minutes: number; times: number; on: boolean }
export interface AttRules { start?: string; finish?: string; workDays?: number[]; lateMinutes?: number; breaks?: BreakRule[]; timeZone?: string; lat?: number; lng?: number; radius?: number; outside?: "block" | "flag" }
type Next = { startsOn: string; rules: AttRules } | null;
export interface AttSettings { attendance_on: boolean; agent_on: boolean; shots_on: boolean; download_on: boolean; shot_seconds: number; idle_minutes: number; start_minutes: number; ask_notice?: boolean; shot_days: number; idle_days: number }
export interface AttConfig {
  settings: AttSettings; notice: { version: number; lines: NoticeLine[]; date: string; accepted: number } | null;
  divisions: { id: string; name: string; address: string; state: string; active: boolean; today: string; rules: AttRules; next: Next; holidays: number }[];
  departments: { id: string; divisionId: string; name: string; managerId: string | null; manager: string | null; active: boolean; rules: AttRules; next: Next }[];
  people: { id: string; name: string; manager: string | null; divisionId: string; departmentId: string | null; allowed: string[]; anywhere: boolean; accepted: boolean; rules: AttRules; next: Next; nextPlace: { startsOn: string; divisionId: string } | null }[];
  devices: { id: string; person: string; name: string; os: string; version: string; autoStart?: "on" | "off" | "blocked" | null; linkedAt: string; lastSeenAt: string | null; online: boolean; cancelledAt: string | null; why: string; byAdmin: boolean }[];
  releases: { id: string; version: string; filename: string; bytes: number; sha256: string; signed: boolean; notes: string; current: boolean; at: string }[];
  storage: { files: number; bytes: number; average: number | null };
  log: { at: string; action: string; detail: Record<string, unknown>; person: string | null; by: string }[];
}
export interface ReleaseInfo { on: boolean; notice?: NoticeLine[]; release?: { version: string; date: string; bytes: number; sha256: string; notes: string; filename: string } | null }

async function rpc<T>(name: string, args: Record<string, unknown> | undefined, fallback: string): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || fallback);
  return data as T;
}
async function files<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("attendance-files", { body });
  if (error) {
    const context = (error as { context?: unknown }).context;
    let message = "";
    if (context instanceof Response) { try { message = ((await context.clone().json()) as { error?: string }).error ?? ""; } catch { /* the general message below */ } }
    throw new Error(message || "The file could not be opened. Please try again.");
  }
  return data as T;
}

export const myAttendance = () => rpc<MyAttendance>("hr_att_me", undefined, "Your attendance could not be loaded.");
export const acceptNotice = (version: number) => rpc<MyAttendance>("hr_att_notice_accept", { p_version: version }, "Your answer could not be saved.");
export const linkDevice = (hash: string, name: string, os: string, version: string) => rpc<{ linked: boolean; reason?: string }>("hr_att_device_link", { p_hash: hash, p_name: name, p_os: os, p_version: version }, "This computer could not be linked.");
/** The desktop app is open here and the notice is not accepted yet: the Attendance screen can say so. */
export const appOpened = (version: string) => rpc<boolean>("hr_att_app_opened", { p_version: version }, "The app could not be noted.");
export const attDay = (profile: string | null, date: string) => rpc<DayDetail>("hr_att_day", { p_profile: profile, p_date: date }, "The day could not be loaded.");
export const attMonth = (profile: string | null, month: string) => rpc<MonthDetail>("hr_att_month", { p_profile: profile, p_month: month }, "The month could not be loaded.");
/** Punched in, and the computer is still to come: shown instead of in or idle. */
// rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
const withComputer = <T extends DayRow>(r: T): T => (r.status !== "in" && r.status !== "idle" ? r : r.computer?.startingUntil ? { ...r, status: "starting" } : r.computer?.gaps.some((g) => g.open) ? { ...r, status: "not_started" } : r);
// rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
export const attBoard = async (date: string | null): Promise<Board> => { const b = await rpc<Board>("hr_att_board", { p_date: date }, "The attendance could not be loaded."); return { ...b, rows: b.rows.map(withComputer) }; };
// rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
export const attGrid = async (from: string, to: string): Promise<Grid> => { const g = await rpc<Grid>("hr_att_grid", { p_from: from, p_to: to }, "The attendance could not be loaded."); return { ...g, people: g.people.map((p) => ({ ...p, days: p.days.map(withComputer) })) }; };
export const attRequests = (status: string) => rpc<AttRequest[]>("hr_att_requests", { p_status: status }, "The requests could not be loaded.");
export const askCorrection = (profile: string | null, date: string, changes: unknown[], reason: string) => rpc<AttRequest>("hr_att_correction", { p_profile: profile, p_date: date, p_changes: changes, p_reason: reason }, "The request could not be sent.");
export const correctOldPunch = (profile: string | null, punch: string, out: string, reason: string) => rpc<{ done: boolean }>("hr_att_old_punch", { p_profile: profile, p_in: punch, p_out: out, p_reason: reason }, "The request could not be sent.");
export interface RecordsExport { name: string; timeZone: string; days: AttDay[]; activity: { kind: "active" | "idle"; from: string; to: string }[]; shots: { id: string; at: string; screen: number }[] }
export const exportRecords = (profile: string, from: string, to: string) => rpc<RecordsExport>("hr_att_export", { p_profile: profile, p_from: from, p_to: to }, "The records could not be exported.");
export const cancelRequest = (id: string) => rpc<AttRequest>("hr_att_request_cancel", { p_id: id }, "The request could not be cancelled.");
export const decideRequest = (id: string, approve: boolean, note: string) => rpc<AttRequest>("hr_att_decide", { p_id: id, p_approve: approve, p_note: note }, "The decision could not be saved.");
export const attConfig = () => rpc<AttConfig>("hr_att_config_get", undefined, "The settings could not be loaded.");
export const saveConfig = (action: string, p: Record<string, unknown>) => rpc<AttConfig>("hr_att_config_save", { p_action: action, p }, "The settings could not be saved.");
export const shotViews = (profile: string, date: string) => rpc<{ by: string; at: string; pictures: number }[]>("hr_att_shot_views", { p_profile: profile, p_date: date }, "The list could not be loaded.");
export const releaseInfo = () => rpc<ReleaseInfo>("hr_att_release_info", undefined, "The desktop app could not be loaded.");
export const openShots = async (ids: string[]) => new Map((await files<{ links: { id: string; url: string | null }[] }>({ action: "open", ids })).links.map((l) => [l.id, l.url]));
export const downloadApp = async () => (await files<{ url: string }>({ action: "download" })).url;
export async function uploadRelease(file: File, version: string, notes: string, signature: string): Promise<void> {
  const slot = await files<{ id: string; path: string; token: string }>({ action: "upload_start", version, filename: file.name, notes, signature });
  const { error } = await supabase.storage.from("desktop-app").uploadToSignedUrl(slot.path, slot.token, new Blob([file], { type: "application/octet-stream" }), { contentType: "application/octet-stream" });
  if (error) throw new Error("The file could not be uploaded. Please try again.");
  await files({ action: "upload_finish", id: slot.id, path: slot.path });
}

/** Where the device is, for a punch in or out only. Null when it gives nothing (the server then offers a request to the manager). */
export function whereAmI(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), () => resolve(null), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }));
}
/** One press of a punch button. The same press sent again (a bad connection) carries the same id, so it is taken once. */
export async function sendPunch(kind: PunchKind, options: { breakKey?: string; reason?: string; id: string }): Promise<PunchAnswer> {
  const spot = kind === "in" || kind === "out" ? await whereAmI() : null;
  const phone = window.matchMedia("(pointer: coarse) and (max-width: 900px)").matches;
  return rpc<PunchAnswer>("hr_att_punch", { p_kind: kind, p_break: options.breakKey ?? null, p_lat: spot?.lat ?? null, p_lng: spot?.lng ?? null, p_accuracy: spot?.accuracy ?? null, p_reason: options.reason ?? null, p_client: options.id, p_phone: phone }, "The punch could not be recorded.");
}

/** OFFICE-QR: the code on the wall of one office (Admins), and one scan of it by the signed-in person. */
export interface OfficeCode { division: string; address: string; madeAt: string; link: string }
export const officeCode = (division: string, fresh: boolean) => rpc<OfficeCode>("hr_att_office_code", { p_division: division, p_new: fresh }, "The QR code could not be opened.");
// rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): what a scan answers; the rules are in the database.
export type ScanAnswer = Partial<Pick<MyAttendance, "state" | "since" | "timeZone" | "day">> & { scan?: "in" | "already" | "just_out"; office?: string; refused?: string; message?: string };
export async function scanPunch(code: string, id: string, again: boolean): Promise<ScanAnswer> {
  const spot = await whereAmI();
  return rpc<ScanAnswer>("hr_att_scan", { p_code: code, p_lat: spot?.lat ?? null, p_lng: spot?.lng ?? null, p_accuracy: spot?.accuracy ?? null, p_client: id, p_again: again }, "The punch could not be recorded.");
}

export { STATUS_LABEL, STATUS_TONE } from "./attendanceWords";
export const FLAG_TEXT: Record<string, string> = { late: "Late", missing_out: "Missing punch out", outside: "Outside the office", location_waiting: "Location waiting for approval", sent_late: "Sent late", corrected: "Corrected" };
export const KIND_TEXT: Record<string, string> = { in: "Punch in", out: "Punch out", break_start: "Break start", break_end: "Break end" };
/** 40 -> "40 m", 2350 -> "2.4 km" */
const metres = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);
/** Where a punch was, in a few words, for the table: the office, Outside, No location or Anywhere; and what became of its request. */
export function placeWords(p: PlaceNote): { text: string; distance: string; waiting: boolean; note: string } {
  const text = p.place === "anywhere" ? "Anywhere" : p.place === "inside" ? p.division ?? "Office" : p.place === "outside" ? "Outside" : "No location";
  return { text, distance: p.distance == null || p.place === "anywhere" ? "" : `${metres(p.distance)}${p.place === "outside" && p.division ? ` from ${p.division}` : ""}`, waiting: p.request === "pending", note: p.request === "approved" ? "Approved" : p.request === "refused" ? "Refused" : "" };
}
/** The same for the person: "at Melbourne office (40 m away)". */
export function placeSentence(p: PlaceNote): string {
  const after = p.request === "pending" ? ": waiting for your manager" : p.request === "approved" ? " (approved)" : p.request === "refused" ? " (refused by your manager)" : "";
  if (p.place === "anywhere") return "";
  if (p.place === "inside") return `at ${officeName(p.division)}${p.distance != null ? ` (${metres(p.distance)} away)` : ""}`;
  return `${p.place === "outside" ? `outside the office${p.distance != null ? ` (${metres(p.distance)} away)` : ""}` : "without a location"}${after}`;
}
/** "Melbourne" -> "Melbourne office"; a name that says office or campus stays. */
export const officeName = (name: string | null | undefined): string => (!name ? "the office" : /office|campus/i.test(name) ? name : `${name} office`);
/** 95 -> "1 h 35 min" */
export const hm = (m: number | null | undefined): string => (m == null ? "–" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);
/** Storage for one person, a month of 22 days of 7.5 working hours, at an interval: files, and bytes at the average picture size. */
export function storagePerMonth(intervalSeconds: number, averageBytes: number, screens = 1): { files: number; bytes: number } {
  const count = Math.round((22 * 7.5 * 3600) / intervalSeconds) * screens;
  return { files: count, bytes: count * averageBytes };
}
export const mb = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(bytes ? 0.1 : 0, bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);
/** What a request asks, one line per change: the old time and the new one. */
export function requestLines(q: AttRequest): string[] {
  if (q.kind === "location") return [`${KIND_TEXT[q.event?.kind ?? "in"]} at ${fmtTime(q.event?.at, q.timeZone)} ${q.event?.place === "outside" ? `outside the office${q.event.distance != null ? ` (${q.event.distance} m away)` : ""}` : "without a usable location"}`];
  if (q.kind === "old_punch") return q.changes.map((c) => `Old punch: in ${fmtDateTime(c.oldIn, q.timeZone)}, punch out ${fmtDateTime(c.at, q.timeZone)}`);
  return q.changes.map((c) => c.action === "add" ? `Add ${KIND_TEXT[c.kind ?? "in"].toLowerCase()} at ${fmtTime(c.at, q.timeZone)}` : c.action === "remove" ? `Remove ${KIND_TEXT[c.wasKind ?? "in"].toLowerCase()} at ${fmtTime(c.was, q.timeZone)}`
    : `${KIND_TEXT[c.wasKind ?? "in"]}: ${fmtTime(c.was, q.timeZone)} to ${fmtTime(c.at, q.timeZone)}`);
}
