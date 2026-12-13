// Courses, units, fees, intakes (the master calendar; an intake is its class group) and classrooms. Every read and write goes through
// public.rto_admin, which checks the role (RTO Manager edits; Admin enrols; any CMS user reads and edits website settings).
import { supabase } from "@/pages/admin/lib/supabase";
import { onRules, ruleKey, ruleList, ruleNumber, ruleObject, ruleText } from "@/lib/businessRules";
import { dbErrorText, isMissingDbObject, userErrorMessage } from "@/lib/dbErrors";

/** The database refuses duplicate LMS rows (migration 20261119184213_no_duplicate_lms_rows); say which one in plain words. */
const DUPLICATES: Array<[RegExp, string]> = [
  [/intake_units_no_duplicate_unit/, "This unit is already in this intake."],
  [/intake_class_times_no_duplicate_time|class_sessions_intake_date_start_key/, "This intake already has a class on that day at that start time."],
  [/prereq_class_times_no_duplicate_time/, "The Prerequisite class already has a class on that day at that start time."],
  [/cms_courses_code_no_duplicate|cms_courses_cricos_course_code/, "A course with this code already exists."],
  [/cms_course_units_code|cms_course_units_course_code/, "This course already has a unit with this code."],
  [/course_intakes_name_no_duplicate/, "This course already has an intake with this name."],
  [/batches_name_no_duplicate|batches_intake_id_name_key/, "This intake already has its classes set up."],
  [/locations_name/, "A location with this name already exists."],
  [/classrooms_name_no_duplicate/, "This location already has a room with this name."],
  [/course_fee_items_label_no_duplicate/, "This fee line is already on the course."],
  [/intake_enrolments_intake_student_key|lms_intake_students_pkey|lms_unit_students_pkey/, "This student is already there."],
];
/** An intake is the class group: a database message that still says "batch" is shown with "intake" (words only, not identifiers). */
const intakeWords = (message: string) => message
  .replace(/\bbatches\b/g, "intakes").replace(/\bBatches\b/g, "Intakes")
  .replace(/\ba batch\b/g, "an intake").replace(/\bA batch\b/g, "An intake")
  .replace(/\bbatch\b/g, "intake").replace(/\bBatch\b/g, "Intake");
/** A database error in plain words: a duplicate row by its constraint, system wording as FRIENDLY_ERROR (FRIENDLY-ERRORS), else its own message. */
export function friendlyDbError(error: unknown): string {
  const text = dbErrorText(error);
  if (/duplicate key|unique constraint/i.test(text)) return DUPLICATES.find(([re]) => re.test(text))?.[1] ?? "This is already saved: duplicates are not allowed.";  // rule-policy: technical friendly-errors a duplicate row named by its constraint
  return intakeWords(userErrorMessage(error));
}

export type FeeType = "application" | "registration" | "enrolment" | "material" | "tuition" | "other" | "oshc" | "initial_deposit" | "monthly" | "discount" | "administrative";
export type GstTreatment = "gst_free" | "inclusive" | "exclusive";
export interface FeeItem { id?: string; type: FeeType; label: string; amountCents: number; includedInTotal?: boolean; refundable?: boolean; gstTreatment?: GstTreatment }
/** The default for a new line: every fee counts towards the total; an initial deposit is part of the tuition, so it does not. */
export const includedByDefault = (type: FeeType) => type !== "monthly" && type !== "discount" && !ruleList("finance.course_total_excluded_default", ["Initial deposit", "OSHC"]).map(ruleKey).includes(type);
/** Application and registration fees are non-refundable unless a line says otherwise ("(Non-Refundable)" is printed from this flag). */
export const refundableByDefault = (type: FeeType) => !ruleList("finance.course_fee_nonrefundable_defaults", ["Application", "Registration", "Enrolment"]).map(ruleKey).includes(type) && type !== "administrative";
export const isRefundable = (item: FeeItem) => item.refundable ?? refundableByDefault(item.type);
/** The offer letter's order: application, registration, material, tuition (then other), total; the deposit after it. */
export const FEE_RANK: Record<FeeType, number> = { application: 1, enrolment: 1, registration: 2, administrative: 2, material: 3, tuition: 4, other: 5, discount: 5, oshc: 6, initial_deposit: 7, monthly: 8 };
/** The amount a new line starts with: application $250, registration $0, material $1,250, initial deposit $1,500. */
const feeSuggestions = () => ruleObject("finance.course_fee_suggestions", { application: 250, registration: 0, material: 1250, initialDeposit: 1500 });
export const DEFAULT_FEE_CENTS: Partial<Record<FeeType, number>> = {
  get application() { return Math.round(Number(feeSuggestions().application) * 100); },
  get registration() { return Math.round(Number(feeSuggestions().registration) * 100); },
  // The published rule may predate the material fee (owner, 2026-11-30: $1,250): until it has one, $1,250.
  get material() { return Math.round(Number((feeSuggestions() as Record<string, unknown>).material ?? 1250) * 100); },
  get initial_deposit() { return Math.round(Number(feeSuggestions().initialDeposit) * 100); },
};
/** The pre-paid limit (Business Rules finance.course_fee_deposit_cap); a larger deposit is flagged on the course fees (the student pays exactly the deposit). */
export const depositLimitCents = () => Math.round(ruleNumber("finance.course_fee_deposit_cap", 1500) * 100);
/** GST (Business Rules finance.gst_rate_percent, 10 today): exclusive adds the rate to the line; inclusive already contains rate / (100 + rate);
 *  GST-free adds nothing (same rule as the database, course_fee_item_gst_cents). */
const gstRate = () => { const r = ruleNumber("finance.gst_rate_percent", 10); return Number.isFinite(r) && r >= 0 ? r : 10; };
export const lineGst = (item: FeeItem) => (item.gstTreatment === "exclusive" ? Math.round(item.amountCents * gstRate() / 100)
  : item.gstTreatment === "inclusive" ? Math.round(item.amountCents * gstRate() / (100 + gstRate())) : 0);
export const lineTotal = (item: FeeItem) => (item.gstTreatment === "exclusive" ? item.amountCents + lineGst(item) : item.amountCents);
export const isIncluded = (item: FeeItem) => item.includedInTotal ?? includedByDefault(item.type);
export interface RtoCourse {
  id: string; slug: string; code: string; name: string; variantLabel: string | null; label: string; depositCents: number | null; cricos: string; category: string; trainingPackage: string; duration: string; mode: string;
  campus: string | null; tgaUrl: string | null; isActive: boolean; status: string; featured: boolean; homepageCarousel: boolean; displayOrder: number;
  showFees: boolean; feeNote: string | null; seoTitle: string | null; seoDescription: string | null; image: string; shortDescription: string;
  totalCents: number; units: number; activeUnits: number; openIntakes: number; nextIntake: string | null;
  /** COURSE-ENROLMENT-PAUSE: new enrolments open / paused per side. */ enrolment?: import("./enrolmentPause").EnrolmentState;
}
export interface RtoUnit {
  id?: string; code: string; name: string; unitType: "core" | "elective"; category?: string; defaultWeeks: number; nominalHours: number | null;
  isActive: boolean; scheduled?: boolean;
}
export type IntakeStatus = "draft" | "open" | "full" | "closed";
export interface RtoIntake {
  id: string; courseId: string; courseCode: string; courseName: string; name: string; customName: string | null; startDate: string; endDate: string | null;
  /** CONTINUOUS-ENROLMENT 6 F2: the study load and whether this is the course's ongoing intake of that load. */
  studyLoad?: "coe" | "voe" | null; ongoing?: boolean;
  campus: string | null; capacity: number | null; status: IntakeStatus; enrolled: number; batches: number; units: number; trainers: string[]; hasFeeOverride: boolean;
  /** Teaching hours (sum of the units'), the course's registered duration ("52 Weeks") and the batches, for the intake cards. */
  hours?: number | null; courseDuration?: string | null; batchList?: IntakeBatchChip[];
}
export interface IntakeBatchChip { id: string; name: string; capacity: number | null; isActive: boolean; enrolled: number; days: string[] }
/** Where a student is on a rolling batch: the units taken in this batch, the enrolment it continues and the one that continues it. */
export interface EnrolmentPath {
  carryOver: boolean; unitIds: string[]; skipped: number; joinedAt: string | null; owed: number; finishDate: string | null;
  from: { enrolmentId: string; batchId: string; batch: string; intake: string } | null;
  next: { enrolmentId: string; batchId: string; batch: string; intake: string; startDate: string; units: number } | null;
}
export interface BatchStudent { enrolmentId: string; id: string; name: string; email: string; type: EnrolmentType; status: string; enrolledOn: string; path?: EnrolmentPath | null }
export type EnrolmentType = "CoE" | "VoE" | "Domestic";
export interface RtoBatch {
  id: string; intakeId: string; intakeName?: string; name: string; classroomId: string | null; classroom: string | null; classDays: string[];
  startTime: string | null; endTime: string | null; capacity: number | null; isActive: boolean;
  /** Physical seats (the smaller of the batch's limit and its room's seats), the students in them now, and whether the system opened the batch. */
  seats?: number; occupied?: number; autoCreated?: boolean;
  trainers: { id: string; name: string }[]; students: BatchStudent[];
  /** The intake's unit dates, or the batch's own where staff changed them (overridden). */
  schedule?: BatchScheduleRow[];
  /** The batch's weekly classes, and the days it runs (its unit dates). */
  sessions?: BatchSession[]; startDate?: string; endDate?: string;
}
export type SessionType = "theory" | "practical" | "assessment";
export type Slot = "morning" | "afternoon" | "evening";
export interface BatchSession {
  id?: string; weekday: number; slot?: Slot; startTime: string; endTime: string; type: SessionType; roomId: string | null; trainerId?: string | null;
  room?: string | null; locationId?: string | null; location?: string | null;
}
export interface Room { id: string; name: string; capacity: number | null; isActive: boolean }
export interface LocationRooms { id: string | null; name: string; address: string | null; kind: "theory" | "practical"; rooms: Room[] }
/** Another batch in the same room at an overlapping time on the same weekday, while both run. */
export interface Clash {
  roomId: string; room: string; weekday: number; startTime: string; endTime: string;
  otherBatchId: string; otherBatch: string; otherCourseCode: string; otherIntakeId: string; otherStart: string; otherEnd: string;
}
/** A course's class timing from the master calendar (one per batch name: G1, G2 ...). */
export interface CourseTiming { id: string; name: string; trainerName: string | null; trainerStaffId: string | null; sessions: BatchSession[] }
export interface SiblingBatch { id: string; name: string; capacity: number | null; enrolled: number }
export interface BatchPageData { batch: RtoBatch; intake: RtoIntake; siblings: SiblingBatch[]; clashes: Clash[]; rtoManager: boolean; admin: boolean }
export interface BoardSession {
  id: string; batchId: string; batch: string; intakeId: string; intakeName: string; courseId: string; courseCode: string; weekday: number; slot: Slot;
  startTime: string; endTime: string; type: SessionType; roomId: string | null; batchStart: string; batchEnd: string; trainers: string[];
}
export interface RoomsBoardData { locations: LocationRooms[]; sessions: BoardSession[]; batches: { id: string; name: string; courseCode: string; intakeId: string; intakeName: string }[] }
/** A term break; courseId null = every course. */
export interface AcademicBreak { label: string; startDate: string; endDate: string; courseId: string | null }
export interface BatchScheduleRow { intakeUnitId: string; code: string; name: string; startDate: string; endDate: string; intakeStartDate: string; intakeEndDate: string; overridden: boolean }
export interface ScheduleRow { id: string; unitId: string; code: string; name: string; unitType: string; startDate: string; endDate: string; hours: number | null }
export interface CourseDetail { course: RtoCourse; units: RtoUnit[]; fees: FeeItem[]; intakes: RtoIntake[]; batches: RtoBatch[] }
export interface IntakeDetail { intake: RtoIntake; schedule: ScheduleRow[]; batches: RtoBatch[]; fees: FeeItem[]; courseFees: FeeItem[] }
export interface Classroom { id: string; name: string; campus: string | null; capacity: number | null; isActive: boolean }
export interface StaffOption { id: string; name: string; email: string; isTrainer?: boolean }
export interface StudentOption { id: string; name: string; email: string; linked?: boolean }
export interface StudyRow {
  enrolmentId: string; type: EnrolmentType; status: string; enrolledOn: string; batchId: string; batch: string; intakeId: string; intake: string;
  startDate: string; endDate: string | null; courseId: string; course: string; courseCode: string;
}
export interface StudyOption { courseId: string; course: string; courseCode: string; linked?: boolean; intakes: { id: string; name: string; status: IntakeStatus; batches: { id: string; name: string }[] }[] }

/** The guided course flow's own actions (duplicate an intake, batch unit date overrides): public.rto_course_flow. */
/** The course wizard's steps and their addresses (/admin/courses/:id/:step). */
export type CourseStep = "details" | "timetable" | "fees" | "intakes" | "assessments" | "website";
export const stepPath = (courseId: string, step: CourseStep) => `/admin/courses/${encodeURIComponent(courseId)}/${step}`;

export async function rtoFlow<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const { data: out, error } = await supabase.rpc("rto_course_flow", { p_action: action, p_data: data });
  if (error) throw new Error(friendlyDbError(error));
  return out as T;
}

/** Seats, automatic new batches and course class defaults (public.rto_batch_place). */
export async function rtoPlace<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const { data: out, error } = await supabase.rpc("rto_batch_place", { p_action: action, p_data: data });
  if (error) throw new Error(friendlyDbError(error));
  return out as T;
}
/** Does a batch's weekly timetable give enough class hours to finish the course by the intake's end? (public.rto_batches_hours_check) */
export interface HoursCheck { needed: number; weekly: number; weeks: number; requiredPerWeek: number; fits: boolean; message: string | null }
export async function rtoHoursCheck(batchIds: string[]): Promise<Record<string, HoursCheck>> {
  if (!batchIds.length) return {};
  const { data, error } = await supabase.rpc("rto_batches_hours_check", { p_batches: batchIds });
  if (error) return {};
  return (data ?? {}) as Record<string, HoursCheck>;
}
export interface ClassDefaults { courseId: string; seats: number | null; classroomId: string | null; sessions: Array<{ weekday: number; startTime: string; endTime: string; type: SessionType }> }
export interface Placed { enrolmentId: string; batchId: string; batch: string; intakeId: string; seats: number; occupied: number; openedBatch: boolean }
export interface UnplacedStudent { studentId: string; name: string; intakeId: string; courseId: string; course: string; intakeStart: string }

export async function rto<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const { data: out, error } = await supabase.rpc("rto_admin", { p_action: action, p_data: data });
  if (error) throw new Error(friendlyDbError(error));
  return out as T;
}

/** The fee lines staff can add, in the letter's order (OSHC is not a fee line; "enrolment" is the application fee). */
export const FEE_TYPES: { id: FeeType; label: string }[] = [
  { id: "application", label: "Application fee" }, { id: "registration", label: "Registration fee" }, { id: "material", label: "Material fee" },
  { id: "tuition", label: "Tuition fee" }, { id: "other", label: "Other" }, { id: "initial_deposit", label: "Initial deposit" },
  { id: "administrative", label: "Administrative fee" }, { id: "monthly", label: "Monthly fee" }, { id: "discount", label: "Discount" },
];
/** The one total rule (same as public.course_fee_total_cents): the sum of the items included in the total, less any discount (never
 *  below 0); a monthly fee is an instalment, never added. */
const counted = (i: FeeItem) => i.type === "discount" || (i.type !== "monthly" && isIncluded(i));
const sign = (i: FeeItem) => (i.type === "discount" ? -1 : 1);
export const feeTotal = (items: FeeItem[]) => Math.max(0, items.filter(counted).reduce((sum, i) => sum + sign(i) * (lineTotal(i) || 0), 0));
export const feeGst = (items: FeeItem[]) => Math.max(0, items.filter(counted).reduce((sum, i) => sum + sign(i) * (lineGst(i) || 0), 0));
export const depositOf = (items: FeeItem[]) => items.filter((i) => i.type === "initial_deposit").reduce((sum, i) => sum + (Number(i.amountCents) || 0), 0);
export const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? "—" : `$${(cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "1234.5" or "$1,234.50" to cents; null when it is not a non-negative amount. */
export function toCents(value: string): number | null {
  const clean = value.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const STATUS_TONE: Record<IntakeStatus, "primary" | "accent" | "warn" | "muted"> = { open: "primary", full: "accent", draft: "warn", closed: "muted" };

const day = 86_400_000;
export const parseDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => isoDay(parseDay(iso) + n * day);
export const daysBetween = (a: string, b: string) => Math.round((parseDay(b) - parseDay(a)) / day);
export const shortDate = (iso: string | null) =>
  iso ? new Date(parseDay(iso)).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
export function todayIso() {
  const now = new Date();
  return isoDay(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}
/** upcoming / running / finished, from today's date. */
export function phase(i: Pick<RtoIntake, "startDate" | "endDate">): "upcoming" | "running" | "finished" {
  const today = todayIso();
  if (i.startDate > today) return "upcoming";
  if (i.endDate && i.endDate < today) return "finished";
  return "running";
}
/** 0..1 of the way through the intake today. */
export function progress(i: Pick<RtoIntake, "startDate" | "endDate">) {
  if (!i.endDate) return 0;
  const total = daysBetween(i.startDate, i.endDate);
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, daysBetween(i.startDate, todayIso()) / total));
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");

// ---- class timing, rooms and the academic calendar
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
/** The three parts of the day and the times a new class in each starts with (editable). */
export const SLOTS: { id: Slot; label: string; start: string; end: string }[] = [
  { id: "morning", label: "Morning", start: "09:00", end: "13:00" },
  { id: "afternoon", label: "Afternoon", start: "13:00", end: "17:00" },
  { id: "evening", label: "Evening", start: "17:00", end: "21:00" },
];
/** Business Rules lms.day_part_times ("HH:MM-HH:MM" per part) and lms.day_part_cutoffs (afternoonFrom / eveningFrom). */
let AFTERNOON_FROM = "12:00", EVENING_FROM = "16:00";
onRules(() => {
  const hhmm = (v: unknown) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
  const parts = ruleObject("lms.day_part_times", { morning: "09:00-13:00", afternoon: "13:00-17:00", evening: "17:00-21:00" } as Record<string, unknown>);
  for (const slot of SLOTS) {
    const [from, to] = String(parts[slot.id] ?? "").split("-").map((x) => x.trim());
    if (hhmm(from) && hhmm(to)) { slot.start = from; slot.end = to; }
  }
  const cut = ruleObject("lms.day_part_cutoffs", { afternoonFrom: "12:00", eveningFrom: "16:00" } as Record<string, unknown>);
  AFTERNOON_FROM = hhmm(cut.afternoonFrom) ?? "12:00"; EVENING_FROM = hhmm(cut.eveningFrom) ?? "16:00";
});
/** Morning / afternoon / evening from the start time (the same rule as public.rto_slot). */
export const slotOf = (start: string): Slot => (start < AFTERNOON_FROM ? "morning" : start < EVENING_FROM ? "afternoon" : "evening");
export const SESSION_TYPES: { id: SessionType; label: string }[] = [
  { id: "theory", label: "Theory" }, { id: "practical", label: "Practical" }, { id: "assessment", label: "Assessment" },
];
export const sessionTypeLabel = (t: SessionType) => SESSION_TYPES.find((x) => x.id === t)?.label ?? t;
/** "16:30" -> "4:30 PM". */
export function clock(t: string | null | undefined) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** "12:00–4:00 PM", or "9:00 AM – 1:00 PM" across midday. */
export function timeRange(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return clock(start || end);
  const a = clock(start), b = clock(end);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a} – ${b}`;
}
/** "Room 8.2 is already used by BSB80120 G2 on Monday 12:00–4:00 PM". */
export const clashText = (c: Clash) => `${c.room} is already used by ${c.otherCourseCode} ${c.otherBatch} on ${WEEKDAYS[c.weekday - 1]} ${timeRange(c.otherStart, c.otherEnd)}`;
/** One line per kind of class and room: "Theory · Mon, Tue · 12:00 PM – 8:30 PM · King Street campus, Room 8.2". */
export function timingLines(sessions: BatchSession[]) {
  const groups = new Map<string, BatchSession[]>();
  for (const s of sessions) { const k = `${s.type}|${s.roomId ?? ""}`; groups.set(k, [...(groups.get(k) ?? []), s]); }
  return [...groups.values()].map((list) => {
    const days = [...new Set(list.map((s) => s.weekday))].sort((a, b) => a - b).map((d) => DAYS[d - 1]).join(", ");
    const start = list.reduce((m, s) => (s.startTime < m ? s.startTime : m), list[0].startTime);
    const end = list.reduce((m, s) => (s.endTime > m ? s.endTime : m), list[0].endTime);
    const where = list[0].room ? [list[0].location, list[0].room].filter(Boolean).join(", ") : "No room yet";
    return { type: list[0].type, days, time: `${clock(start)} – ${clock(end)}`, where, text: `${sessionTypeLabel(list[0].type)} · ${days} · ${clock(start)} – ${clock(end)} · ${where}` };
  });
}
/** The batch card's short line: "Mon Tue Wed · 12:00–8:30 PM · Room 8.2". */
export function timingShort(b: Pick<RtoBatch, "sessions" | "classDays" | "startTime" | "endTime" | "classroom">) {
  const s = b.sessions ?? [];
  if (!s.length) return [b.classDays.join(" "), b.startTime && timeRange(b.startTime, b.endTime), b.classroom].filter(Boolean).join(" · ");
  const days = [...new Set(s.map((x) => x.weekday))].sort((a, c) => a - c).map((d) => DAYS[d - 1]).join(" ");
  const start = s.reduce((m, x) => (x.startTime < m ? x.startTime : m), s[0].startTime), end = s.reduce((m, x) => (x.endTime > m ? x.endTime : m), s[0].endTime);
  const rooms = [...new Set(s.map((x) => x.room).filter(Boolean))].join(", ");
  return [days, timeRange(start, end), rooms].filter(Boolean).join(" · ");
}
/** Term breaks (the academic calendar); public holidays come from HR. With a course: its own breaks and the breaks for every course. */
export async function listBreaks(courseId?: string | null): Promise<AcademicBreak[]> {
  type Row = { label: string; start_date: string; end_date: string; course_id?: string | null };
  let res: { data: unknown[] | null; error: { message: string } | null } =
    await supabase.from("academic_breaks").select("label, start_date, end_date, course_id").order("start_date");
  // Before the COURSE-BREAKS update (migration 20261116140000) there is no course_id: every break is for every course.
  if (res.error && /course_id/i.test(res.error.message)) res = await supabase.from("academic_breaks").select("label, start_date, end_date").order("start_date");
  if (res.error) throw new Error(friendlyDbError(res.error));
  return ((res.data ?? []) as Row[]).map(b => ({ label: b.label, startDate: b.start_date, endDate: b.end_date, courseId: b.course_id ?? null }))
    .filter(b => !courseId || !b.courseId || b.courseId === courseId);
}
/** "52 Weeks" -> 52 (the course's registered duration), else null. */
export const registeredWeeks = (duration: string | null | undefined) => { const m = /(\d+)\s*weeks?/i.exec(duration ?? ""); return m ? Number(m[1]) : null; };
export const weeksOf = (start: string, end: string) => Math.max(1, Math.round((daysBetween(start, end) + 1) / 7));
/** "2027-05-03" -> "May 2027". */
export const monthYear = (iso: string) => new Date(parseDay(iso)).toLocaleDateString("en-AU", { month: "short", year: "numeric", timeZone: "UTC" });
/** Monday of the week the day is in. */
export const mondayOf = (iso: string) => addDays(iso, -((new Date(parseDay(iso)).getUTCDay() + 6) % 7));
/** The next free G-number in a list of batch names. */
export const nextBatchName = (names: string[]) => `G${Math.max(0, ...names.map((n) => Number(/^G(\d+)$/i.exec(n.trim())?.[1] ?? 0))) + 1}`;
/** Typing in a text field, a select or an editor: keyboard shortcuts stay quiet. */
export const typingIn = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable) || e.metaKey || e.ctrlKey || e.altKey;
};

/** Running and upcoming intakes first (soonest first), then finished ones (latest first). */
export function sortIntakes(list: RtoIntake[]) {
  const rank = { running: 0, upcoming: 1, finished: 2 } as const;
  return [...list].sort((a, b) => {
    const pa = phase(a), pb = phase(b);
    if (pa !== pb) return rank[pa] - rank[pb];
    return pa === "finished" ? b.startDate.localeCompare(a.startDate) : a.startDate.localeCompare(b.startDate);
  });
}

/** SLIT's delivery hours for one course unit. confirmedAt is null until an RTO Manager accepts or changes them. */
export interface UnitHours {
  unitId: string; slitHours: number | null; theoryHours: number | null; practicalHours: number | null; assessmentHours: number | null;
  confirmedAt: string | null;
}
export type HoursSplit = { slitHours: number; theoryHours: number; practicalHours: number; assessmentHours: number };
/** The suggested split: 40% theory, 40% practical, the remaining 20% assessment, in whole hours that add up exactly. */
// NOMINAL-TO-20S (owner 2026-12-12: "convert to nearest 20 40 60 80 100 120 with diff of 20, for no nominal enter 20 hrs"): the RTO hours
// suggested for a unit are its nominal hours rounded to the nearest 20 (a tie goes up: 30 -> 40), at least 20; no nominal hours -> 20.
// rule-policy: technical nominal-to-20s 2026-12-12 owner (NOMINAL-TO-20S): suggested RTO hours step and minimum; no configurable value.
const RTO_HOURS_STEP = 20;
export function defaultRtoHours(nominalHours: number | null | undefined): number {
  const n = Number(nominalHours);
  // rule-policy: technical nominal-to-20s 2026-12-12 owner (NOMINAL-TO-20S): RTO hours from nominal hours rounded to the nearest 20, 20 when none; no configurable value.
  if (nominalHours === null || nominalHours === undefined || !Number.isFinite(n) || n <= 0) return RTO_HOURS_STEP;
  return Math.max(RTO_HOURS_STEP, Math.floor(n / RTO_HOURS_STEP + 0.5) * RTO_HOURS_STEP);
}
export function suggestHours(slitHours: number): HoursSplit {
  const total = Math.max(0, Math.round(slitHours));
  const split = ruleObject("lms.unit_hours_split", { theoryPercent: 40, practicalPercent: 40, assessmentPercent: 20 });
  const theoryHours = Math.round(total * Number(split.theoryPercent) / 100);
  const practicalHours = Math.round(total * Number(split.practicalPercent) / 100);
  return { slitHours: total, theoryHours, practicalHours, assessmentHours: total - theoryHours - practicalHours };
}
/** A unit's duration from its RTO hours: 20 hours is one week, rounded up to the half week (0.5 to 104 weeks, as stored). */
export let HOURS_PER_WEEK = 20;
onRules(() => { HOURS_PER_WEEK = ruleNumber("lms.unit_duration_weekly_hours", 20); });
export const roundWeeks = (w: number) => { const step = ruleNumber("lms.unit_duration_rounding_weeks", 0.5) || 0.5; return Math.ceil(w / step - 1e-9) * step; };
export const weeksForHours = (hours: number) => Math.min(ruleNumber("lms.unit_duration_ceiling", 104), Math.max(ruleNumber("lms.unit_duration_rounding_weeks", 0.5), roundWeeks(hours / HOURS_PER_WEEK)));
/** A course's duration from its units' total RTO hours: 20 hours a week, rounded up to the half week ("13.5 weeks"). */
export const courseWeeksLabel = (hours: number) => {
  const weeks = roundWeeks(hours / HOURS_PER_WEEK);
  return `${weeks} week${weeks === 1 ? "" : "s"}`;
};
/** The hours to show: the saved ones once reviewed, otherwise the nominal hours split 40/40/20 (null when there are none). */
export function shownHours(saved: UnitHours | undefined, nominalHours: number | null): (HoursSplit & { confirmed: boolean }) | null {
  if (saved?.confirmedAt && saved.slitHours !== null) {
    return { slitHours: saved.slitHours, theoryHours: saved.theoryHours ?? 0, practicalHours: saved.practicalHours ?? 0,
      assessmentHours: saved.assessmentHours ?? 0, confirmed: true };
  }
  // rule-policy: technical nominal-to-20s 2026-12-12 owner (NOMINAL-TO-20S): RTO hours from nominal hours rounded to the nearest 20, 20 when none; no configurable value.
  return { ...suggestHours(defaultRtoHours(nominalHours)), confirmed: false };
}
export async function loadUnitHours(courseId: string): Promise<UnitHours[]> {
  const { data, error } = await supabase.rpc("rto_unit_hours_list", { p_course_id: courseId });
  if (error) throw new Error(friendlyDbError(error));
  return (data ?? []) as UnitHours[];
}
export async function saveUnitHours(unitId: string, h: HoursSplit): Promise<UnitHours> {
  const { data, error } = await supabase.rpc("rto_unit_hours_save", { p_unit_id: unitId, p_slit: h.slitHours, p_theory: h.theoryHours,
    p_practical: h.practicalHours, p_assessment: h.assessmentHours });
  if (error) throw new Error(friendlyDbError(error));
  return data as UnitHours;
}

/** One dated class, generated from a batch's weekly pattern (public.class_sessions). */
export interface ClassSession {
  id: string; batchId: string; batch: string; courseCode: string; date: string; startTime: string; endTime: string;
  type: SessionType; roomId: string | null; room: string | null; unitId: string | null; unitCode: string | null; unitName: string | null;
  status: "scheduled" | "cancelled"; manual: boolean; trainers: string;
}
export interface SessionClash { date: string; startTime: string; room: string; otherBatch: string }
export interface GenerateResult { created: number; kept: number; from: string; endDate: string | null; clashes: SessionClash[] }

/** Sessions between two dates (YYYY-MM-DD) for one batch, or every batch when batchId is null. */
export async function loadClassSessions(batchId: string | null, from: string, to: string): Promise<ClassSession[]> {
  const { data, error } = await supabase.rpc("rto_class_sessions_list", { p_batch: batchId, p_from: from, p_to: to });
  if (error) throw new Error(friendlyDbError(error));
  return (data ?? []) as ClassSession[];
}
/** CoE intakes have 20 class hours a week, VoE intakes 40. */
export type StudyLoad = "coe" | "voe";
/** Class hours a week of a CoE and a VoE student: Business Rules lms.coe_weekly_study_hours / lms.voe_weekly_study_hours (20 and 40 until loaded). */
export const LOAD_HOURS: Record<StudyLoad, number> = { coe: 20, voe: 40 };
onRules(() => { LOAD_HOURS.coe = ruleNumber("lms.coe_weekly_study_hours", 20); LOAD_HOURS.voe = ruleNumber("lms.voe_weekly_study_hours", 40); });
export const LOAD_LABEL: Record<StudyLoad, string> = { coe: "CoE · 20 hours a week", voe: "VoE · 40 hours a week" };
onRules(() => {
  LOAD_HOURS.coe = ruleNumber("lms.coe_weekly_study_hours", 20);
  LOAD_HOURS.voe = ruleNumber("lms.voe_weekly_study_hours", 40);
  LOAD_LABEL.coe = `CoE · ${LOAD_HOURS.coe} hours a week`;
  LOAD_LABEL.voe = `VoE · ${LOAD_HOURS.voe} hours a week`;
});
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** An intake's default name (owner, 2026-11-20): course code, start date, Intake_Batch_COE or Intake_Batch_VOE,
 * "CPC30326_01-Dec-2026_Intake_Batch_COE"; "_2", "_3" ... when the course already has an intake of that name. */
export function intakeDefaultName(courseCode: string, load: StudyLoad, startDate: string, taken: string[] = []) {
  const pattern = ruleText("lms.intake_name_format", "{code}_{dd}-{Mon}-{yyyy}_Intake_Batch_{LOAD}");
  const fill: Record<string, string> = { code: courseCode, dd: startDate.slice(8, 10), Mon: MONTHS[Number(startDate.slice(5, 7)) - 1], mm: startDate.slice(5, 7),
    yyyy: startDate.slice(0, 4), LOAD: load.toUpperCase(), load: load.toLowerCase() };
  const base = (pattern.includes("{") ? pattern : "{code}_{dd}-{Mon}-{yyyy}_Intake_Batch_{LOAD}").replace(/\{(\w+)\}/g, (m, k: string) => fill[k] ?? m);
  let name = base, n = 1;
  while (taken.includes(name)) name = `${base}_${++n}`;
  return name;
}
/** Whether a name is one the system gave (so it may follow a CoE / VoE change). */
export const isDefaultIntakeName = (name: string) => /Intake_Batch_(COE|VOE)(_\d+)?$/.test(name) || /^Intake_Batch_(COE|VOE)_/.test(name) || /^Intake \d+$/.test(name);
/** Minimum class hours a week for a course timing template. */
export const TEMPLATE_MIN_HOURS = 20;
const missingLoad = (e: unknown) => isMissingDbObject(e) || /rto_intake_load|study_load/i.test(dbErrorText(e));
/** Study load per intake ({intakeId: "coe" | "voe"}); every intake reads as CoE until the INTAKE-STUDY-LOAD update is applied. */
export async function loadIntakeLoads(courseId?: string): Promise<Record<string, StudyLoad>> {
  const { data, error } = await supabase.rpc("rto_intake_loads", { p_course: courseId ?? null });
  if (error) { if (missingLoad(error)) return {}; throw new Error(friendlyDbError(error)); }
  return (data ?? {}) as Record<string, StudyLoad>;
}
/** Sets an intake to CoE or VoE and lays its unit timeline out again at that rate. */
export async function setIntakeLoad(intakeId: string, load: StudyLoad): Promise<{ endDate: string | null }> {
  const { data, error } = await supabase.rpc("rto_intake_load_set", { p_intake: intakeId, p_load: load });
  if (error) throw new Error(missingLoad(error) ? "CoE / VoE needs the database update INTAKE-STUDY-LOAD (migration 20261116130000) first." : friendlyDbError(error));
  return data as { endDate: string | null };
}
/** Deletes every dated class of the batch (past, cancelled and changed ones too) and, with `regenerate`, builds the calendar again from the intake start. */
export async function resetClassSessions(batchId: string, regenerate: boolean): Promise<Partial<GenerateResult> & { removed: number }> {
  const { data, error } = await supabase.rpc("rto_class_sessions_reset", { p_batch: batchId, p_regenerate: regenerate });
  if (error) throw new Error(isMissingDbObject(error, "rto_class_sessions_reset")
    ? "Removing and recreating a calendar needs the database update CLASS-SESSIONS-RESET (migration 20261116120000) first." : friendlyDbError(error));
  return data as Partial<GenerateResult> & { removed: number };
}
export async function generateClassSessions(batchId: string): Promise<GenerateResult> {
  const { data, error } = await supabase.rpc("rto_class_sessions_generate", { p_batch: batchId });
  if (error) throw new Error(friendlyDbError(error));
  return data as GenerateResult;
}
export async function updateClassSession(id: string, change: Partial<{ status: "scheduled" | "cancelled"; roomId: string | null; date: string; startTime: string; endTime: string }>): Promise<{ id: string; clashes: SessionClash[] }> {
  const { data, error } = await supabase.rpc("rto_class_session_update", { p_id: id, p_data: change });
  if (error) throw new Error(friendlyDbError(error));
  return data as { id: string; clashes: SessionClash[] };
}

/** The intake a picker should open on: one with students, else one with batches, else the first. */
export function bestIntake<T extends { id: string; batchList?: { enrolled: number }[] }>(list: T[]): string {
  return (list.find((i) => i.batchList?.some((b) => b.enrolled > 0)) ?? list.find((i) => i.batchList?.length) ?? list[0])?.id ?? "";
}

/**
 * A course's first CoE or VoE week when it has no cohort of that kind yet (Setup › Weekly class times, the aXcelerate Import centre).
 * WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule"): only the hours a week are kept on the course (CoE fixed 20 h; VoE the
 * week's total, at most 40 h, when the course has none yet). There is no course weekly pattern any more: class days and times are entered
 * on each batch when it is made with its first student. The caller then calls intake_onboard.
 */
// rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): only the hours a week are saved; at most lms.voe_weekly_study_hours (checked by the server).
export async function bookFirstCohort(o: { courseId: string; courseCode: string; load: StudyLoad; start: string; campus: string; takenNames: string[];
  week: { sessions: { weekday: number; startTime: string; endTime: string; type: SessionType; roomId: string; trainerId: string }[]; capacity: string; trainerIds: string[] } }) {
  if (o.load !== "voe") return;
  const { data: cur } = await supabase.rpc("course_weekly_hours", { p_course: o.courseId, p_side: "voe" });
  if (cur != null) return;
  const mins = (t: string) => { const [h, m] = t.slice(0, 5).split(":").map(Number); return h * 60 + (m || 0); };
  const total = o.week.sessions.reduce((n, s) => n + Math.max(0, mins(s.endTime) - mins(s.startTime)), 0) / 60;
  const hours = Math.min(LOAD_HOURS.voe, total > 0 ? Math.round(total * 100) / 100 : LOAD_HOURS.voe);
  const { error } = await supabase.rpc("course_voe_hours_set", { p_course: o.courseId, p_hours: hours });
  if (error) throw new Error(friendlyDbError(error));
}

/** FEE-BEFORE-SETUP (owner 2026-12-12: "Without course fee don't allow wizard to go ahead"): whether the course has a tuition fee above 0
 *  (the course price, or a CoE / VoE price of its own). Null when it could not be read. */
// rule-policy: technical fee-before-setup 2026-12-12 owner (FEE-BEFORE-SETUP): the setup waits for a tuition fee; no configurable value.
/**
 * DEFAULT-FEES (owner 2026-12-13: "in fees insert default fees ... so user don't get stopped in wizard"): a course with no tuition fee gets
 * default fees saved for it, which staff change on the Fees tab. Tuition = the course's RTO hours at the hourly rate of the other courses'
 * tuition fees (their median), else the rule's rate, rounded to $100; the non-tuition fees are the suggested fees (finance.course_fee_suggestions).
 * Lines the course already has stay as they are. Worked out here from the course data (no AI provider is called).
 */
// rule-policy: technical default-fees 2026-12-13 owner (DEFAULT-FEES): default tuition from the other courses' hourly rate, else finance.course_fee_suggestions tuitionPerHour; no configurable value here.
export async function fillDefaultFees(courseId: string): Promise<{ tuitionCents: number; rateCents: number; hours: number; basis: string } | null> {
  const [own, others, units] = await Promise.all([
    supabase.from("course_fee_items").select("item_type,label,amount_cents,included_in_total,refundable,gst_treatment").eq("course_id", courseId).is("intake_id", null).order("sort"),
    supabase.from("course_fee_items").select("course_id,amount_cents").eq("item_type", "tuition").gt("amount_cents", 0).is("intake_id", null).neq("course_id", courseId),
    supabase.from("cms_course_units").select("course_id,slit_hours,nominal_hours,is_active").eq("is_active", true),
  ]);
  if (own.error || others.error || units.error) throw new Error((own.error ?? others.error ?? units.error)?.message ?? "The fees could not be read.");
  const hoursOf = new Map<string, number>();
  for (const u of (units.data ?? []) as { course_id: string; slit_hours: number | null; nominal_hours: number | null }[])
    hoursOf.set(u.course_id, (hoursOf.get(u.course_id) ?? 0) + (Number(u.slit_hours ?? u.nominal_hours) || 0));
  const hours = hoursOf.get(courseId) ?? 0;
  const rates = ((others.data ?? []) as { course_id: string; amount_cents: number }[])
    .filter(r => (hoursOf.get(r.course_id) ?? 0) > 0).map(r => Number(r.amount_cents) / (hoursOf.get(r.course_id) ?? 1)).sort((a, b) => a - b);
  const median = rates.length ? rates[Math.floor((rates.length - 1) / 2)] : 0;
  const ruleRate = Math.round(Number((feeSuggestions() as Record<string, unknown>).tuitionPerHour ?? 9) * 100);
  const rateCents = Math.round(median > 0 ? median : ruleRate);
  if (!(hours > 0) || !(rateCents > 0)) return null;
  const tuitionCents = Math.max(10000, Math.round((hours * rateCents) / 10000) * 10000);
  const items: FeeItem[] = ((own.data ?? []) as { item_type: FeeType; label: string; amount_cents: number; included_in_total: boolean | null; refundable: boolean | null; gst_treatment: GstTreatment }[])
    .map(r => ({ type: r.item_type, label: r.label, amountCents: Number(r.amount_cents) || 0, includedInTotal: r.included_in_total ?? undefined, refundable: r.refundable ?? undefined, gstTreatment: r.gst_treatment }));
  if (items.some(i => i.type === "tuition" && i.amountCents > 0)) return null;
  const rest = items.filter(i => i.type !== "tuition");
  const label = (t: FeeType) => FEE_TYPES.find(x => x.id === t)?.label ?? t;
  const add: FeeItem[] = [{ type: "tuition", label: label("tuition"), amountCents: tuitionCents }];
  for (const t of ["application", "registration", "material"] as FeeType[]) {
    const cents = DEFAULT_FEE_CENTS[t] ?? 0;
    if (cents > 0 && !rest.some(i => i.type === t || (t === "application" && i.type === "enrolment"))) add.push({ type: t, label: label(t), amountCents: cents });
  }
  await rto("fees_save", { courseId, items: [...rest, ...add] });
  return { tuitionCents, rateCents, hours, basis: median > 0 ? `the other courses' rate of ${money(rateCents)} an hour` : `${money(rateCents)} an hour` };
}

export async function courseHasTuitionFee(courseId: string): Promise<boolean | null> {
  const { count, error } = await supabase.from("course_fee_items").select("course_id", { count: "exact", head: true })
    .eq("course_id", courseId).eq("item_type", "tuition").gt("amount_cents", 0);
  return error ? null : (count ?? 0) > 0;
}
