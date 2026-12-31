// MY-SCHEDULE-BOXES (owner 2026-12-10: "trainer view and student view in their schedule", same look as the Resource calendar boxes):
// the signed-in trainer's or student's own classes as Mon–Sun x Morning / Afternoon / Evening boxes (Week) or day boxes (Month),
// with tiles on top, a side panel and every class opening in a drawer over the screen (?open=<class id> in the address).
// Trainer: register state per class (trainer_attendance_home) and the register itself (TrainerAttendanceDialog, side drawer).
// Student: own mark per class and attendance rate (student_my_attendance), study plan (student_my_learning), "Add to my calendar".
// Data: my_class_schedule + my_prereq_classes (the same as ClassTimetable). Read only apart from the trainer's register.
// rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule shown as boxes; fixed layout, no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { useDataVersion } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import TrainerAttendanceDialog from "@/components/timetable/TrainerAttendanceDialog";
import { attendanceRate, type AttendanceCounts } from "@/pages/admin/lms/attendanceRate";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import MyLeave from "@/pages/staff/components/MyLeave";
import { RequestDeferral, type DeferralInfo, type MyQualification } from "@/pages/agency/qualification/page";
import type { AbsenceRequest, RescheduleRequest } from "@/pages/admin/lms/ScheduleApprovalsPage";
import StudentLeaveDrawer from "@/components/timetable/StudentLeave";
import { ABSENCE_LABEL, ABSENCE_TONE } from "@/components/timetable/absenceLabels";
import { institutionToday } from "@/lib/timeZone";

type Session = { id: string; date: string; start: string; end: string; type: string; status: string; batchName: string; courseName: string; courseCode: string;
  unitCode: string | null; unitName: string | null; room: string | null; campus: string | null; trainers: string; prerequisite?: boolean;
  movedFrom?: { date: string; start: string; end: string; reason: string | null } | null };
type RegState = "new" | "draft" | "final";
type HomeRow = { sessionId: string; date: string; start: string; end: string; unitCode: string; unitName: string; room: string | null; students: number; state: RegState };
type Home = { trainer: boolean; today: HomeRow[]; due: HomeRow[] };
type Mark = "present" | "late" | "absent" | "excused";
type AttUnit = { id: string; type: string; unitCode: string; unitName: string; start: string; end: string; counted: number; attended: number;
  // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
  classes: { date: string; start: string; end: string; room: string | null; mark: Mark | null; when: "past" | "today" | "future" }[]; state: "done" | "now" | "upcoming" };
type Att = { threshold: number; counts: AttendanceCounts; units: AttUnit[] };
type PlanUnit = { unitId: string; code: string; name: string; startDate: string | null; endDate: string | null };
type PlanCourse = { enrolmentId: string; courseCode: string; courseName: string; units: PlanUnit[] };
type View = "week" | "month" | "units";

const PERIODS = [{ label: "Morning", icon: "ri-sun-foggy-line", from: 0 }, { label: "Afternoon", icon: "ri-sun-line", from: 12 * 60 }, { label: "Evening", icon: "ri-moon-line", from: 17 * 60 }];
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const periodOf = (t: string) => (toMin(t) >= PERIODS[2].from ? 2 : toMin(t) >= PERIODS[1].from ? 1 : 0);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const shiftBy = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = (d: Date) => shiftBy(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));
const hrs = (s: Session) => Math.max(0, toMin(s.end) - toMin(s.start)) / 60;
const round2 = (n: number) => Math.round(n * 100) / 100;
const shortDay = (s: string) => parse(s).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const dayLong = (s: string) => parse(s).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtDate = (s: string | null) => (s ? parse(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "…");
// rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
const cancelled = (s: Session) => s.status === "cancelled";
/** Each class's colour: Regular blue, PreReq violet, a cancelled class grey. */
const tone = (s: Session) => (cancelled(s) ? "border-background-300 bg-background-100" : s.prerequisite ? "border-violet-300 bg-violet-50" : "border-primary-200 bg-white");
const bar = (s: Session) => (cancelled(s) ? "bg-background-400" : s.prerequisite ? "bg-violet-500" : "bg-primary-500");
const chip = "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-semibold";
const MARK_LABEL: Record<Mark, string> = { present: "Present", late: "Late", absent: "Absent", excused: "Excused" };
const MARK_TONE: Record<Mark, string> = { present: "bg-green-100 text-green-800", late: "bg-amber-100 text-amber-800", absent: "bg-red-100 text-red-700", excused: "bg-background-200 text-foreground-700" };
/** my_class_schedule takes up to 120 days per call. */
const AHEAD_SPAN = 120;

async function loadClasses(from: string, to: string): Promise<Session[]> {
  const range = { p_from: from, p_to: to };
  // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
  const [main, pre] = await Promise.all([supabase.rpc("my_class_schedule", range), supabase.rpc("my_prereq_classes", range)]);
  if (main.error) throw new Error(main.error.message);
  const all = [...((main.data as { sessions?: Session[] } | null)?.sessions ?? []), ...(pre.error ? [] : ((pre.data as Session[] | null) ?? []))];
  return all.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

/** A one-class .ics file for the student's own calendar (local Melbourne time). */
function downloadIcs(s: Session) {
  const stamp = (d: string, t: string) => `${d.replace(/-/g, "")}T${t.replace(":", "").padEnd(4, "0").slice(0, 4)}00`;
  // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
  const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Skyline//My schedule//EN", "BEGIN:VEVENT", `UID:${s.id}@skyline`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;TZID=${rtoZone()}:${stamp(s.date, s.start)}`, `DTEND;TZID=${rtoZone()}:${stamp(s.date, s.end)}`,
    `SUMMARY:${(s.unitCode ? `${s.unitCode} ${s.unitName ?? ""}` : s.courseName).replace(/[,;\n]/g, " ")}`,
    `LOCATION:${[s.room, s.campus].filter(Boolean).join(" ").replace(/[,;\n]/g, " ")}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
  const a = document.createElement("a"); a.href = url; a.download = `class-${s.date}.ics`; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
export default function ScheduleBoxes({ who }: { who: "trainer" | "student" }) {
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<View>(() => (["week", "month", "units"].includes(params.get("view") ?? "") ? params.get("view") as View : "week"));
  const [cursor, setCursor] = useState(() => { const d = params.get("date"); return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? parse(d) : new Date(); });
  const [rows, setRows] = useState<Session[] | null>(null);
  const [ahead, setAhead] = useState<Session[]>([]);
  const [home, setHome] = useState<Home | null>(null);
  const [att, setAtt] = useState<Att | null>(null);
  const [plan, setPlan] = useState<PlanCourse[]>([]);
  const [error, setError] = useState("");
  const [register, setRegister] = useState<Session | null>(null);
  // SCHEDULE-REQUESTS (owner 2026-12-10): trainer reschedules a class or applies for leave, student asks for a deferral, from here.
  const [moving, setMoving] = useState<Session | null>(null);
  const [leaveFrom, setLeaveFrom] = useState<string | null>(null);
  const [deferFrom, setDeferFrom] = useState<string | null>(null);
  const [quals, setQuals] = useState<MyQualification[]>([]);
  const [deferral, setDeferral] = useState<DeferralInfo>({ reasons: [], requests: [] });
  const [notice, setNotice] = useState("");
  const [moveReqs, setMoveReqs] = useState<RescheduleRequest[]>([]);
  const [absence, setAbsence] = useState<{ reasons: string[]; requests: AbsenceRequest[] }>({ reasons: [], requests: [] });
  const [absenceFrom, setAbsenceFrom] = useState<string | null>(null);
  const version = useDataVersion();
  const today = institutionToday();
  const openId = params.get("open");

  // the range shown: one week, or the month's whole Monday-to-Sunday grid
  const [from, to] = useMemo(() => {
    if (view !== "month") { const m = monday(cursor); return [iso(m), iso(shiftBy(m, 6))]; }
    const first = monday(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
    const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    return [iso(first), iso(shiftBy(monday(last), 6))];
  }, [view, cursor]);

  useEffect(() => {
    let live = true;
    loadClasses(from, to).then((r) => { if (live) { setRows(r); setError(""); } }, (e: Error) => { if (live) { setError(e.message); setRows([]); } });
    return () => { live = false; };
  }, [from, to, version]);
  useEffect(() => {
    let live = true;
    loadClasses(today, iso(shiftBy(new Date(), AHEAD_SPAN))).then((r) => { if (live) setAhead(r); }, () => { if (live) setAhead([]); });
    if (who === "trainer") {
      // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): the trainer's own classes, read from trainer_attendance_home.
      void supabase.rpc("trainer_attendance_home").then(({ data, error: e }) => { if (live && !e) setHome(data as Home); });
      // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): the trainer's own reschedule requests (last 60 days), read from class_reschedule_requests_list.
      void supabase.rpc("class_reschedule_requests_list").then(({ data, error: e }) => { if (live && !e) setMoveReqs(((data as { admin?: boolean; requests?: RescheduleRequest[] } | null)?.admin ? [] : (data as { requests?: RescheduleRequest[] } | null)?.requests) ?? []); });
    } else {
      // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): the student's own attendance from final registers, read from student_my_attendance.
      void supabase.rpc("student_my_attendance").then(({ data, error: e }) => { if (live && !e && data) setAtt(data as Att); });
      void supabase.rpc("student_my_learning").then(({ data, error: e }) => { if (live && !e) setPlan(((data as { courses?: PlanCourse[] } | null)?.courses) ?? []); });
      void supabase.rpc("portal_absence_info").then(({ data, error: e }) => { if (live && !e && data) setAbsence(data as { reasons: string[]; requests: AbsenceRequest[] }); });
      void Promise.all([supabase.rpc("portal_my_qualifications"), supabase.rpc("portal_deferral_info")]).then(([q, d]) => {
        if (!live) return;
        if (!q.error) setQuals((q.data ?? []) as MyQualification[]);
        if (!d.error && d.data) setDeferral(d.data as DeferralInfo);
      });
    }
    return () => { live = false; };
  }, [who, today, version]);

  // view, date and the open class stay in the address (a shared link reopens the same screen)
  const setAddress = useCallback((patch: Record<string, string | null>) => {
    setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  }, [setParams]);
  useEffect(() => { setAddress({ view: view === "week" ? null : view, date: iso(cursor) === today ? null : iso(cursor) }); }, [view, cursor]); // eslint-disable-line react-hooks/exhaustive-deps

  const regState = useMemo(() => {
    const m = new Map<string, RegState>();
    for (const r of [...(home?.due ?? []), ...(home?.today ?? [])]) m.set(`${r.sessionId}|${r.date}`, r.state);
    return m;
  }, [home]);
  const marks = useMemo(() => {
    const m = new Map<string, Mark | null>();
    for (const u of att?.units ?? []) for (const c of u.classes) m.set(`${c.date}|${c.start}`, c.mark);
    return m;
  }, [att]);
  const lateKeys = useMemo(() => new Set((home?.due ?? []).map((r) => `${r.sessionId}|${r.date}`)), [home]);

  const list = rows ?? [];
  const live = (s: Session) => !cancelled(s);
  const wkStart = monday(cursor);
  const week7 = Array.from({ length: 7 }, (_, i) => shiftBy(wkStart, i));
  const weekKeys = new Set(week7.map(iso));
  const weekRows = list.filter((s) => weekKeys.has(s.date) && live(s));
  const next = ahead.find((s) => live(s) && (s.date > today || (s.date === today && s.end > new Date().toTimeString().slice(0, 5))));
  const open = openId ? [...list, ...ahead].find((s) => s.id === openId) ?? null : null;
  const toFinish = (home?.due.length ?? 0) + (home?.today.filter((r) => r.state !== "final" && r.start <= new Date().toTimeString().slice(0, 5)).length ?? 0);
  const rate = att ? attendanceRate(att.counts) : null;
  const onTrack = rate === null || !att || rate >= att.threshold;
  const nowUnit = useMemo(() => plan.flatMap((c) => c.units).find((u) => !!u.startDate && !!u.endDate && u.startDate <= today && today <= u.endDate) ?? null, [plan, today]);

  const step = (n: number) => setCursor((c) => (view === "month" ? new Date(c.getFullYear(), c.getMonth() + n, 1) : shiftBy(c, 7 * n)));
  const title = view === "month" ? cursor.toLocaleDateString("en-AU", { month: "long", year: "numeric" })
    : `${wkStart.toLocaleDateString("en-AU", { day: "numeric", month: "short" })} – ${shiftBy(wkStart, 6).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}`;
  const openClass = (s: Session) => setAddress({ open: s.id });
  // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value.
  const pendingMove = (s: Session) => moveReqs.find((r) => r.sessionId === s.id && r.status === "pending" && (!r.class || r.class.date === s.date)) ?? null;
  // rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): leave that covers a day (waiting or approved); no configurable value.
  const leaveOn = (d: string) => absence.requests.find((a) => (a.status === "approved" || a.status === "pending") && a.from <= d && a.to >= d) ?? null;

  /** What the class card says on its right: register state (trainer) or the student's own mark. */
  const badge = (s: Session) => {
    if (cancelled(s)) return <span className={`${chip} bg-background-200 text-foreground-600`}>Cancelled</span>;
    if (who === "trainer") {
      const st = regState.get(`${s.id}|${s.date}`);
      // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): a class with a reschedule waiting for an Admin; no configurable value.
      if (s.date >= today && pendingMove(s)) return <span className={`${chip} bg-amber-100 text-amber-900`}>Move waiting for Admin</span>;
      // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): register states new / draft / final from trainer_attendance_home; no configurable value.
      if (s.date > today) return <span className={`${chip} bg-background-100 text-foreground-700`}>Upcoming</span>;
      if (st === "final" || (s.date < today && !lateKeys.has(`${s.id}|${s.date}`))) return <span className={`${chip} bg-green-100 text-green-800`}><i className="ri-check-line" aria-hidden="true" />Register done</span>;
      return <span className={`${chip} ${s.date < today ? "bg-red-100 text-red-700" : "bg-primary-600 text-white"}`}>{st === "draft" ? "Finish register" : "Mark register"}</span>;
    }
    const mark = marks.get(`${s.date}|${s.start}`);
    if (mark) return <span className={`${chip} ${MARK_TONE[mark]}`}>{MARK_LABEL[mark]}</span>;
    const lv = leaveOn(s.date);
    // rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): approved leave shows On leave, a waiting one Leave asked; no configurable value.
    if (lv) return <span className={`${chip} ${lv.status === "approved" ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-900"}`}>{lv.status === "approved" ? "On leave" : "Leave asked"}</span>;
    if (s.date === today) return <span className={`${chip} bg-primary-600 text-white`}>Today</span>;
    // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
    return s.date > today ? <span className={`${chip} bg-background-100 text-foreground-700`}>Upcoming</span> : <span className={`${chip} bg-background-100 text-foreground-500`}>Not marked yet</span>;
  };

  /** One class as a card (the Resource calendar box style). */
  const card = (s: Session) => (
    <button key={`${s.id}|${s.date}`} type="button" onClick={() => openClass(s)} data-testid="sched-card"
      className={`relative block w-full overflow-hidden rounded-lg border py-1.5 pl-3 pr-2 text-left text-xs shadow-sm hover:shadow ${tone(s)} ${cancelled(s) ? "opacity-60" : ""} ${s.date === today ? "ring-1 ring-primary-300" : ""}`}>
      <span className={`absolute inset-y-0 left-0 w-1 ${bar(s)}`} aria-hidden="true" />
      <span className="flex items-start justify-between gap-1">
        <span className="font-semibold tabular-nums text-foreground-900">{s.start}–{s.end}</span>
      </span>
      <span className={`block truncate font-semibold text-foreground-950 ${cancelled(s) ? "line-through" : ""}`}>{s.unitCode ?? s.courseCode}</span>
      {s.unitName ? <span className="block truncate text-foreground-700">{s.unitName}</span> : null}
      <span className="block truncate text-foreground-500">{who === "student" ? (s.trainers || "Trainer to be set") : `Class ${s.batchName}`}</span>
      <span className="block truncate text-foreground-500"><i className="ri-door-line" aria-hidden="true" /> {s.room ?? "Room to be set"}</span>
      {s.movedFrom ? <span className="block truncate text-amber-800">Moved from {shortDay(s.movedFrom.date)}</span> : null}
      <span className="mt-1 flex flex-wrap gap-1">{badge(s)}{s.prerequisite ? <span className={`${chip} bg-violet-100 text-violet-800`}>PreReq</span> : null}</span>
    </button>
  );

  /** Week: Mon–Sun columns x Morning / Afternoon / Evening rows; on a phone, one day under the other. */
  const weekBoxes = () => (
    <>
      <div className="hidden overflow-x-auto md:block" data-testid="sched-week">
        <table className="w-full min-w-[820px] table-fixed border-separate border-spacing-1.5">
          <thead><tr><th className="w-24" />
            {week7.map((d) => <th key={iso(d)} className={`rounded-lg px-1 py-1.5 text-center text-2xs font-bold uppercase tracking-wide ${iso(d) === today ? "bg-primary-600 text-white" : "text-foreground-600"}`}>
              {d.toLocaleDateString("en-AU", { weekday: "short" })} <span className="text-sm normal-case">{d.getDate()}</span></th>)}
          </tr></thead>
          <tbody>{PERIODS.map((p, pi) => <tr key={p.label}>
            <th className="align-top pt-2 text-left text-xs font-semibold text-foreground-700"><i className={`${p.icon} mr-1`} aria-hidden="true" />{p.label}</th>
            {week7.map((d) => {
              const inBox = list.filter((s) => s.date === iso(d) && periodOf(s.start) === pi);
              return <td key={iso(d)} className={`h-28 rounded-xl border align-top p-1.5 ${iso(d) === today ? "border-primary-200 bg-primary-50/50" : "border-background-200 bg-background-50"}`} data-testid="sched-box">
                {inBox.length ? <div className="space-y-1.5">{inBox.map(card)}</div> : <span className="block pt-8 text-center text-2xs text-foreground-400">—</span>}
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <div className="space-y-3 md:hidden">
        {week7.map((d) => {
          const inDay = list.filter((s) => s.date === iso(d));
          return <section key={iso(d)} className={`rounded-xl border p-3 ${iso(d) === today ? "border-primary-200 bg-primary-50/50" : "border-background-200 bg-white"}`}>
            <h3 className="text-xs font-bold uppercase tracking-wide text-foreground-600">{shortDay(iso(d))}{iso(d) === today ? " · Today" : ""}</h3>
            {inDay.length ? PERIODS.map((p, pi) => {
              const part = inDay.filter((s) => periodOf(s.start) === pi);
              return part.length ? <div key={p.label} className="mt-2"><p className="mb-1 text-2xs font-semibold text-foreground-500">{p.label}</p><div className="space-y-1.5">{part.map(card)}</div></div> : null;
            }) : <p className="mt-1 text-xs text-foreground-400">No classes</p>}
          </section>;
        })}
      </div>
    </>
  );

  /** Month: one box per day with its classes; the date opens that week. */
  const monthBoxes = () => {
    const cells: Date[] = []; for (let d = parse(from); iso(d) <= to; d = shiftBy(d, 1)) cells.push(d);
    return <div className="overflow-x-auto" data-testid="sched-month">
      {/* // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): on a phone the month fits the screen: classes are dots and a tapped day opens its week; layout only, no configurable value. */}
      <div className="grid grid-cols-7 gap-1 sm:min-w-[700px] sm:gap-1.5">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((n) => <p key={n} className="px-1 text-center text-2xs font-bold uppercase tracking-wide text-foreground-500">{n}</p>)}
        {cells.map((d) => {
          const key = iso(d); const inDay = list.filter((s) => s.date === key);
          const out = d.getMonth() !== cursor.getMonth();
          return <div key={key} onClick={() => { if (window.matchMedia("(max-width: 639px)").matches) { setCursor(d); setView("week"); } }}
            className={`min-h-[56px] rounded-lg border p-1 max-sm:cursor-pointer sm:min-h-[96px] sm:rounded-xl sm:p-1.5 ${key === today ? "border-primary-300 bg-primary-50/60" : "border-background-200 bg-white"} ${out ? "opacity-50" : ""}`} data-testid="sched-month-day">
            <button type="button" onClick={() => { setCursor(d); setView("week"); }} title="Open this week"
              className={`mb-1 grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${key === today ? "bg-primary-600 text-white" : "text-foreground-800 hover:bg-background-100"}`}>{d.getDate()}</button>
            <div className="flex flex-wrap gap-1 px-0.5 sm:block sm:space-y-1 sm:px-0">{inDay.slice(0, 3).map((s) => <button key={`${s.id}|${s.date}`} type="button" onClick={() => openClass(s)}
              className={`items-center gap-1 truncate rounded text-left text-2xs hover:bg-background-100 max-sm:pointer-events-none max-sm:inline-flex sm:flex sm:w-full sm:px-1 sm:py-0.5 ${cancelled(s) ? "line-through opacity-60" : ""}`}>
              <span className={`h-2 w-2 shrink-0 rounded-full sm:h-1.5 sm:w-1.5 ${bar(s)}`} aria-hidden="true" /><span className="tabular-nums text-foreground-600 max-sm:hidden">{s.start}</span>
              <span className="truncate font-semibold text-foreground-900 max-sm:hidden">{s.unitCode ?? s.courseCode}</span></button>)}
              {inDay.length > 3 ? <button type="button" onClick={() => { setCursor(d); setView("week"); }} className="text-2xs font-semibold text-primary-700 sm:px-1">+{inDay.length - 3}<span className="max-sm:hidden"> more</span></button> : null}
            </div>
          </div>;
        })}
      </div>
    </div>;
  };

  /** Student › My units: each unit with its dates, where they are, and their attendance in it. */
  const units = () => {
    const byCode = new Map((att?.units ?? []).map((u) => [u.unitCode, u]));
    // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
    if (!plan.length) return <p className="rounded-xl border border-background-200 bg-white p-4 text-sm text-foreground-600">Your units show here once you are enrolled in a course.</p>;
    // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
    return <div className="space-y-4" data-testid="sched-units">{plan.map((c) => <section key={c.enrolmentId} className="rounded-xl border border-background-200 bg-white p-4">
      <h3 className="font-heading text-sm font-semibold text-foreground-950">{c.courseCode} {c.courseName}</h3>
      <ol className="mt-3 space-y-2">{c.units.map((u) => {
        const now = !!u.startDate && !!u.endDate && u.startDate <= today && today <= u.endDate;
        const done = !!u.endDate && u.endDate < today;
        const a = byCode.get(u.code);
        return <li key={u.unitId} className={`flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-sm ${now ? "border-primary-300 bg-primary-50" : "border-background-200"}`}>
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${now ? "bg-primary-600" : done ? "bg-green-600" : "bg-background-300"}`} aria-hidden="true" />
          <span className="min-w-0 flex-1"><b>{u.code}</b> <span className="text-foreground-700">{u.name}</span>
            <span className="block text-xs text-foreground-500">{u.startDate ? `${fmtDate(u.startDate)} – ${fmtDate(u.endDate)}` : "Dates to be set"}</span></span>
          {a && a.counted ? <span className="text-xs text-foreground-600">{a.attended} of {a.counted} classes attended</span> : null}
          {now ? <span className={`${chip} bg-primary-600 text-white`}>Now</span> : done ? <span className={`${chip} bg-green-100 text-green-800`}>Finished</span> : <span className={`${chip} bg-background-100 text-foreground-600`}>Next</span>}
        </li>;
      })}</ol>
    </section>)}</div>;
  };

  const tile = (label: string, value: string, sub: string, toneCls = "text-foreground-950", onClick?: () => void) => {
    const body = <><p className="text-2xs font-semibold uppercase tracking-wide text-foreground-500">{label}</p>
      <p className={`mt-1 truncate font-heading text-xl font-bold ${toneCls}`}>{value}</p><p className="truncate text-xs text-foreground-600">{sub}</p></>;
    return onClick ? <button type="button" onClick={onClick} className="rounded-xl border border-background-200 bg-white p-3 text-left hover:border-primary-300">{body}</button>
      : <div className="rounded-xl border border-background-200 bg-white p-3">{body}</div>;
  };
  const weekHrs = round2(weekRows.reduce((t, s) => t + hrs(s), 0));
  const firstDue = home?.due[0] ?? home?.today.find((r) => r.state !== "final");
  const openRow = (r: HomeRow) => { const s = [...list, ...ahead].find((x) => x.id === r.sessionId && x.date === r.date); if (s) openClass(s); else setRegister({ id: r.sessionId, date: r.date, start: r.start, end: r.end, unitCode: r.unitCode, unitName: r.unitName } as Session); };

  const tiles = who === "trainer" ? <>
    {tile("Classes this week", String(weekRows.length), `${weekHrs} h`)}
    {tile("Today", String(home?.today.length ?? 0), home?.today.length ? `${home.today.filter((r) => r.state === "final").length} register${home.today.length === 1 ? "" : "s"} done` : "No classes today")}
    {tile("Registers to finish", String(toFinish), toFinish ? "Tap to open the first" : "All done", toFinish ? "text-red-700" : "text-green-700", toFinish && firstDue ? () => openRow(firstDue) : undefined)}
    {tile("Next class", next ? `${next.start} ${next.unitCode ?? ""}` : "—", next ? shortDay(next.date) : "None in the next four months", "text-foreground-950", next ? () => openClass(next) : undefined)}
  </> : <>
    {tile("Classes this week", String(weekRows.length), `${weekHrs} h`)}
    {/* // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value. */}
    {tile("My attendance", rate === null ? "–" : `${rate}%`, rate === null ? "No classes marked yet" : onTrack ? `On track (at least ${att?.threshold}%)` : `Below ${att?.threshold}%`, onTrack ? "text-green-700" : "text-red-700")}
    {tile("Current unit", nowUnit?.code ?? "—", nowUnit ? nowUnit.name : "No unit running now", "text-foreground-950", nowUnit ? () => setView("units") : undefined)}
    {tile("Next class", next ? `${next.start} ${next.unitCode ?? ""}` : "—", next ? shortDay(next.date) : "None in the next four months", "text-foreground-950", next ? () => openClass(next) : undefined)}
  </>;

  const side = who === "trainer" ? <>
    <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="sched-side-today">
      <h3 className="font-heading text-sm font-semibold text-foreground-950">Today</h3>
      {home?.today.length ? <ul className="mt-2 divide-y divide-background-100">{home.today.map((r) => <li key={r.sessionId}>
        <button type="button" onClick={() => openRow(r)} className="flex w-full items-center gap-2 py-2 text-left text-sm hover:bg-background-50">
          <span className="w-12 shrink-0 font-semibold tabular-nums">{r.start}</span><span className="min-w-0 flex-1 truncate">{r.unitCode} · {r.students} student{r.students === 1 ? "" : "s"}</span>
          {r.state === "final" ? <i className="ri-check-line text-green-700" aria-label="Register done" /> : <span className={`${chip} bg-primary-600 text-white`}>{r.state === "draft" ? "Finish" : "Mark"}</span>}
        </button></li>)}</ul> : <p className="mt-2 text-sm text-foreground-500">No classes today.</p>}
    </section>
    {home?.due.length ? <section className="rounded-xl border border-red-200 bg-red-50 p-4">
      <h3 className="font-heading text-sm font-semibold text-red-800">Earlier registers to finish</h3>
      <ul className="mt-2 space-y-1">{home.due.map((r) => <li key={`${r.sessionId}|${r.date}`}><button type="button" onClick={() => openRow(r)} className="w-full truncate text-left text-sm text-red-800 hover:underline">{shortDay(r.date)} {r.start} · {r.unitCode}</button></li>)}</ul>
    </section> : null}
    {moveReqs.length ? <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="sched-side-moves">
      {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value. */}
      <h3 className="font-heading text-sm font-semibold text-foreground-950">My reschedule requests</h3>
      <ul className="mt-2 divide-y divide-background-100">{moveReqs.slice(0, 6).map((r) => <li key={r.id} className="py-2 text-sm">
        <span className="block font-semibold text-foreground-900">{r.class ? `${shortDay(r.class.date)} ${r.class.start} · ${r.class.unitCode ?? ""}` : "Class"}</span>
        <span className="block text-xs text-foreground-600">{r.proposal}</span>
        {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value. */}
        <span className={`${chip} mt-1 ${ABSENCE_TONE[r.status]}`}>{MOVE_LABEL[r.status]}</span>
        {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value. */}
        {r.status === "rejected" && r.decisionNote ? <span className="block text-xs text-red-700">{r.decisionNote}</span> : null}
      </li>)}</ul>
    </section> : null}
  </> : <>
    <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="sched-side-next">
      <h3 className="font-heading text-sm font-semibold text-foreground-950">Next up</h3>
      {ahead.filter(live).length ? <ul className="mt-2 divide-y divide-background-100">{ahead.filter(live).slice(0, 5).map((s) => <li key={`${s.id}|${s.date}`}>
        <button type="button" onClick={() => openClass(s)} className="w-full py-2 text-left text-sm hover:bg-background-50">
          <span className="block font-semibold text-foreground-900">{shortDay(s.date)} · {s.start}</span><span className="block truncate text-xs text-foreground-600">{s.unitCode ?? s.courseCode} {s.unitName ?? ""}{s.room ? ` · ${s.room}` : ""}</span>
        </button></li>)}</ul> : <p className="mt-2 text-sm text-foreground-500">No classes in the next four months.</p>}
    </section>
    {nowUnit ? <section className="rounded-xl border border-background-200 bg-white p-4">
      <h3 className="font-heading text-sm font-semibold text-foreground-950">Now studying</h3>
      <p className="mt-1 text-sm"><b>{nowUnit.code}</b> {nowUnit.name}</p><p className="text-xs text-foreground-500">{fmtDate(nowUnit.startDate)} – {fmtDate(nowUnit.endDate)}</p>
      <button type="button" onClick={() => setView("units")} className="mt-2 text-xs font-semibold text-primary-700 hover:underline">All my units ›</button>
    </section> : null}
    {absence.requests.length ? <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="sched-side-leave">
      <h3 className="font-heading text-sm font-semibold text-foreground-950">My leave requests</h3>
      <ul className="mt-2 divide-y divide-background-100">{absence.requests.slice(0, 5).map((a) => <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm">
        <span className="min-w-0 truncate">{shortDay(a.from)}{a.to !== a.from ? ` – ${shortDay(a.to)}` : ""} · {a.reason}</span>
        {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value. */}
        <span className={`${chip} shrink-0 ${ABSENCE_TONE[a.status]}`}>{ABSENCE_LABEL[a.status]}</span></li>)}</ul>
      <button type="button" onClick={() => { setNotice(""); setAbsenceFrom(""); }} className="mt-2 text-xs font-semibold text-primary-700 hover:underline">Open or withdraw ›</button>
    </section> : null}
  </>;

  // rule-policy: technical deferral-requests-portal 2026-12-04 owner (DEFERRAL-REQUESTS-PORTAL): a deferral can be asked for while In Progress or Tentative, one at a time; no configurable value.
  const deferQ = quals.find((q) => ["active", "tentative"].includes(q.status)) ?? null;
  const deferPending = deferQ ? deferral.requests.find((d) => d.enrolmentId === deferQ.id && d.status === "pending") ?? null : null;
  const canDefer = !!deferQ && !deferPending;
  const btn = "inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-medium text-foreground-800 hover:bg-background-100";
  const tab = (on: boolean) => `rounded-md px-3 py-1.5 text-sm font-semibold ${on ? "bg-primary-600 text-white" : "text-foreground-700 hover:bg-background-100"}`;
  const views: [View, string][] = who === "student" ? [["week", "Week"], ["month", "Month"], ["units", "My units"]] : [["week", "Week"], ["month", "Month"]];

  return (
    <div className="space-y-4" data-testid={`sched-${who}`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tiles}</div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg border border-background-200 bg-white p-1" role="tablist" aria-label="View">
            {views.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={view === id} className={tab(view === id)} onClick={() => setView(id)}>{label}</button>)}
          </div>
          {who === "trainer" ? <button type="button" onClick={() => { setNotice(""); setLeaveFrom(""); }} data-testid="sched-leave" className={btn}><i className="ri-suitcase-line" aria-hidden="true" />Apply for leave</button>
            : <button type="button" onClick={() => { setNotice(""); setAbsenceFrom(""); }} data-testid="sched-absence" className={btn}><i className="ri-suitcase-line" aria-hidden="true" />Apply for leave</button>}
          {who === "trainer" ? null : canDefer ? <button type="button" onClick={() => { setNotice(""); setDeferFrom(""); }} data-testid="sched-defer" className={btn}><i className="ri-pause-circle-line" aria-hidden="true" />Request a deferral</button>
            : deferPending ? <span className={`${chip} bg-amber-100 text-amber-900`} data-testid="sched-defer-pending">Deferral requested · waiting for the college</span> : null}
        </div>
        {view !== "units" ? <div className="flex flex-wrap items-center gap-2">
          <p className="mr-1 w-full font-heading text-base font-semibold text-foreground-950 sm:w-auto">{title}</p>
          <button type="button" className={btn} onClick={() => step(-1)} aria-label={view === "month" ? "Previous month" : "Previous week"}><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
          <button type="button" className={btn} onClick={() => setCursor(new Date())}>Today</button>
          <button type="button" className={btn} onClick={() => step(1)} aria-label={view === "month" ? "Next month" : "Next week"}><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
        </div> : null}
      </div>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value. */}
      {notice ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="sched-notice">{notice}</p> : null}
      {/* // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {view === "units" ? units() : rows === null ? <LoadingState variant="table" columns={7} label="Loading classes" /> : view === "month" ? monthBoxes() : weekBoxes()}
          {view === "week" && rows && !weekRows.length && next ? <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-foreground-600">No classes this week. Next: <b>{shortDay(next.date)}</b> at {next.start}.
            <button type="button" className={btn} onClick={() => setCursor(parse(next.date))}>Go to it</button></p> : null}
          {view !== "units" ? <p className="mt-2 flex flex-wrap gap-3 text-xs text-foreground-500">
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-primary-500" aria-hidden="true" />Regular</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-violet-500" aria-hidden="true" />PreReq</span>
            <span><span className="sm:hidden">{view === "month" ? "Tap a day to open its week." : "Tap a class for its details."}</span><span className="max-sm:hidden">Click a class for its details{view === "month" ? ", a date to open its week" : ""}.</span></span></p> : null}
        </div>
        {/* // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): fits a phone screen; layout only, no configurable value. */}
        <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 sm:grid-cols-2 2xl:grid-cols-1">{side}</aside>
      </div>

      {open ? <ClassDrawer who={who} s={open} today={today} badgeEl={badge(open)} att={att} ahead={ahead}
        regState={regState.get(`${open.id}|${open.date}`) ?? (open.date < today && !lateKeys.has(`${open.id}|${open.date}`) ? "final" : undefined)} onRegister={() => setRegister(open)} onOpen={openClass} onClose={() => setAddress({ open: null })}
        // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value.
        onReschedule={() => { setNotice(""); setMoving(open); }} onLeave={() => { setNotice(""); setLeaveFrom(open.date); }}
        onDefer={canDefer ? () => { setNotice(""); setDeferFrom(open.date); } : undefined} deferPending={!!deferPending}
        onAbsence={() => { setNotice(""); setAbsenceFrom(open.date); }} leave={who === "student" ? leaveOn(open.date) : null} move={who === "trainer" ? pendingMove(open) : null}
        // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value.
        onWithdrawMove={async (id) => { const { error: e } = await supabase.rpc("class_reschedule_cancel", { p_request: id }); if (e) return e.message; setAddress({ open: null }); setNotice("Your reschedule request was withdrawn."); return ""; }} /> : null}
      {absenceFrom !== null ? <StudentLeaveDrawer initialFrom={absenceFrom} today={today} reasons={absence.reasons} requests={absence.requests} onClose={() => setAbsenceFrom(null)}
        onChanged={(msg) => { setAbsenceFrom(null); setAddress({ open: null }); setNotice(msg); }} /> : null}
      {moving ? <RescheduleClassDialog sessionId={moving.id} onClose={() => setMoving(null)} onDone={(msg) => { setMoving(null); setAddress({ open: null }); setNotice(msg); }} /> : null}
      {leaveFrom !== null ? <Drawer title="Apply for leave" onClose={() => setLeaveFrom(null)} width="wide" testId="sched-leave-drawer">
        <div className="p-4 sm:p-5">
          {/* // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave carries a new time per class; the admin approves; no configurable value. */}
          <p className="mb-3 text-sm text-foreground-600">Give each of your classes on the leave days a new time. The admin approves or rejects the leave; once approved your classes move and the students are told.</p>
          <MyLeave startDate={leaveFrom} />
        </div>
      </Drawer> : null}
      {deferFrom !== null && deferQ ? <RequestDeferral q={deferQ} reasons={deferral.reasons} initialFrom={deferFrom || undefined} onClose={() => setDeferFrom(null)}
        // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value.
        onDone={() => { setDeferFrom(null); setAddress({ open: null }); setNotice("Your deferral request was sent. The college approves or rejects it; you will see the answer here and on My Qualification."); }} /> : null}
      {/* // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value. */}
      {register ? <TrainerAttendanceDialog side sessionId={register.id} title={`${register.unitCode ?? ""} · ${shortDay(register.date)} ${register.start}`}
        // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value.
        onSaved={() => { void supabase.rpc("trainer_attendance_home").then(({ data, error: e }) => { if (!e) setHome(data as Home); }); }} onClose={() => setRegister(null)} /> : null}
    </div>
  );
}

// rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value.
const MOVE_LABEL: Record<RescheduleRequest["status"], string> = { pending: "Waiting for Admin", approved: "Approved", rejected: "Not approved", cancelled: "Withdrawn" };

/** One class in a drawer over the schedule: its details, and what this person can do with it. */
// rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value.
function ClassDrawer({ who, s, today, badgeEl, att, ahead, regState, onRegister, onOpen, onClose, onReschedule, onLeave, onDefer, deferPending, onAbsence, leave, move, onWithdrawMove }: { who: "trainer" | "student"; s: Session; today: string; badgeEl: ReactNode;
  att: Att | null; ahead: Session[]; regState?: RegState; onRegister: () => void; onOpen: (s: Session) => void; onClose: () => void;
  onReschedule: () => void; onLeave: () => void; onDefer?: () => void; deferPending: boolean;
  onAbsence: () => void; leave: AbsenceRequest | null; move: RescheduleRequest | null; onWithdrawMove: (id: string) => Promise<string> }) {
  const [moveErr, setMoveErr] = useState("");
  const coming = !cancelled(s) && s.date >= today;
  const unit = att?.units.find((u) => u.unitCode === s.unitCode) ?? null;
  const more = ahead.filter((x) => x.unitCode && x.unitCode === s.unitCode && x.id !== s.id && !cancelled(x) && x.batchName === s.batchName).slice(0, 4);
  // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): a register opens for a class that has started, never a cancelled one; no configurable value.
  const canMark = who === "trainer" && !cancelled(s) && !!s.unitCode && s.date <= today;
  const rowsList: [string, string][] = [["When", `${dayLong(s.date)} · ${s.start}–${s.end} (${round2(hrs(s))} h)`], ["Course", `${s.courseCode} ${s.courseName}`],
    ["Class", `${s.batchName}${s.prerequisite && !/prereq/i.test(s.batchName) ? " (PreReq)" : ""}`], ["Kind", s.type], ["Room", s.room ? `${s.room}${s.campus ? `, ${s.campus}` : ""}` : "To be set"], ["Trainer", s.trainers || "To be set"]];
  return (
    <Drawer title={s.unitCode ? `${s.unitCode} ${s.unitName ?? ""}` : s.courseName} onClose={onClose} width="narrow" testId="sched-class-drawer">
      <div className="space-y-4 p-4 sm:p-5">
        {/* // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule display only; no configurable value. */}
        <div className="flex flex-wrap items-center gap-2">{badgeEl}{s.movedFrom ? <span className={`${chip} bg-amber-100 text-amber-900`}>Rescheduled</span> : null}</div>
        {s.movedFrom ? <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">Moved from <span className="line-through">{shortDay(s.movedFrom.date)} {s.movedFrom.start}–{s.movedFrom.end}</span>{s.movedFrom.reason ? ` · ${s.movedFrom.reason}` : ""}</p> : null}
        <dl className="space-y-1.5 rounded-xl border border-background-200 bg-white p-4 text-sm">
          {rowsList.map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-20 shrink-0 text-foreground-500">{k}</dt><dd className="min-w-0 text-foreground-900 first-letter:uppercase">{v}</dd></div>)}
        </dl>
        {canMark ? <section className="rounded-xl border border-primary-200 bg-primary-50 p-4">
          <h3 className="font-heading text-sm font-semibold text-foreground-950">Register</h3>
          <p className="mt-1 text-sm text-foreground-700">{regState === "final" ? "This register is finished." : regState === "draft" ? "Started, not finished yet." : "Everyone starts as Present; tap only the exceptions."}</p>
          <button type="button" onClick={onRegister} data-testid="sched-register" className="mt-2 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700">
            <i className="ri-checkbox-circle-line mr-1" aria-hidden="true" />{regState === "final" ? "See register" : regState === "draft" ? "Finish register" : "Mark register"}</button>
        </section> : who === "trainer" && !cancelled(s) ? <p className="text-sm text-foreground-500">The register opens on the day of the class.</p> : null}
        {who === "student" && unit ? <section className="rounded-xl border border-background-200 bg-white p-4">
          <h3 className="font-heading text-sm font-semibold text-foreground-950">This unit</h3>
          <p className="mt-1 text-sm text-foreground-700">{fmtDate(unit.start)} – {fmtDate(unit.end)} · {unit.state === "now" ? "studying now" : unit.state === "done" ? "finished" : "next"}</p>
          <p className="text-sm text-foreground-700">{unit.counted ? `${unit.attended} of ${unit.counted} classes attended` : "No classes marked yet"}</p>
        </section> : null}
        {more.length ? <section className="rounded-xl border border-background-200 bg-white p-4">
          <h3 className="font-heading text-sm font-semibold text-foreground-950">Next classes of this unit</h3>
          <ul className="mt-2 divide-y divide-background-100">{more.map((x) => <li key={`${x.id}|${x.date}`}><button type="button" onClick={() => onOpen(x)} className="w-full py-1.5 text-left text-sm text-primary-800 hover:underline">{shortDay(x.date)} · {x.start}–{x.end}{x.room ? ` · ${x.room}` : ""}</button></li>)}</ul>
        </section> : null}
        {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value. */}
        {coming ? <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="sched-requests">
          <h3 className="font-heading text-sm font-semibold text-foreground-950">{who === "trainer" ? "Can't run it, or away?" : "Can't come?"}</h3>
          {/* // rule-policy: technical reschedule-board 2026-12-06 owner (CLASS-NEVER-CANCELLED / RESCHEDULE-BOARD): classes only rescheduled, never cancelled; trainers and admins reschedule; no configurable value. */}
          {who === "trainer" && move ? <div className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="sched-move-pending">
            <p><b>Reschedule waiting for an Admin:</b> {move.proposal}</p><p className="text-xs">The class stays where it is until an Admin approves.</p>
            {moveErr ? <p role="alert" className="text-xs text-red-700">{moveErr}</p> : null}
            <button type="button" onClick={() => void onWithdrawMove(move.id).then(setMoveErr)} data-testid="sched-move-withdraw" className="mt-1 text-xs font-semibold text-primary-700 hover:underline">Withdraw the request</button>
          </div> : null}
          {who === "trainer" ? <div className="mt-2 flex flex-wrap gap-2">
            {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value. */}
            <button type="button" onClick={onReschedule} disabled={!!move} title={move ? "A request for this class is already waiting for an Admin" : undefined} data-testid="sched-reschedule" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"><i className="ri-calendar-event-line mr-1" aria-hidden="true" />Reschedule this class</button>
            <button type="button" onClick={onLeave} data-testid="sched-leave-day" className="rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100"><i className="ri-suitcase-line mr-1" aria-hidden="true" />Apply for leave from this day</button>
          </div> : <div className="mt-2">
            {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value. */}
            {leave ? <p className={`rounded-md px-3 py-2 text-sm ${leave.status === "approved" ? "bg-sky-50 text-sky-900" : "bg-amber-50 text-amber-900"}`} data-testid="sched-leave-status">
              {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS / STUDENT-ABSENCE): reschedule requests and student leave shown on My schedule; server checks; no configurable value. */}
              {leave.status === "approved" ? "You are on approved leave this day: you show as excused." : "Your leave for this day is waiting for the college."}</p>
              : <button type="button" onClick={onAbsence} data-testid="sched-absence-day" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700"><i className="ri-suitcase-line mr-1" aria-hidden="true" />Apply for leave for this day</button>}
          </div>}
          {who === "trainer" ? null : onDefer ? <div className="mt-3">
            {/* // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): reschedule / leave / deferral opened from My schedule; existing server checks; no configurable value. */}
            <p className="text-sm text-foreground-600">For a longer break, ask for a deferral; the college approves or rejects it and you come back at the start of a unit.</p>
            <button type="button" onClick={onDefer} data-testid="sched-defer-day" className="mt-2 rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100"><i className="ri-pause-circle-line mr-1" aria-hidden="true" />Request a deferral from this day</button>
          </div> : <p className="mt-3 text-sm text-foreground-600">{deferPending ? "Your deferral request is waiting for the college." : "Contact the college about a break."}</p>}
        </section> : null}
        {who === "student" && !cancelled(s) && s.date >= today ? <button type="button" onClick={() => downloadIcs(s)} data-testid="sched-ics"
          className="inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">
          <i className="ri-calendar-event-line" aria-hidden="true" />Add to my calendar</button> : null}
      </div>
    </Drawer>
  );
}
