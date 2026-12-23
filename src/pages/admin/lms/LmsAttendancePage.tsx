import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDataChanged, useDataVersion } from "@/lib/liveData";
import { splitBySetup } from "@/pages/admin/lms/setupGate";
import UnfinishedSetup from "@/pages/admin/lms/UnfinishedSetup";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";

/**
 * LMS › Attendance (ATTENDANCE-VIEWS, owner 2026-12-02: "align it with the intake and its sub batches"): course › CoE / VoE intake side ›
 * PreReq / Regular / Catch-up batch › unit batch › class day. The queue at the top counts what is waiting; the register is the unit
 * batch's (trainer_session_attendance / _save), everyone pre-filled Present, Finish class saves it final.
 */
type Mark = "present" | "late" | "absent" | "excused";
// rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
type RunState = "to_mark" | "running" | "upcoming" | "done" | "empty";
type Run = { id: string; unitCode: string; unitName: string; start: string; end: string; students: number; classes: number; finished: number; drafts: number; toMark: number; state: RunState };
type Batch = { id: string; type: "prerequisite" | "regular" | "catch_up"; name: string; runs: Run[] };
type Board = { side: string; inactive?: number; queue: { overdue: number; drafts: number; today: number; todayDone: number; atRisk: number }; batches: Batch[] };
type Day = { sessionId: string; date: string; start: string; end: string; room: string | null; state: "new" | "draft" | "final"; when: "past" | "today" | "future" };
type Unit = { id: string; unitCode: string; unitName: string; type: string; batchName: string; side: string; start: string; end: string; students: number; trainer: string | null; days: Day[] };
// rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
type Sheet = { sessionId: string; state: "new" | "draft" | "final"; canChangeFinal: boolean; students: { enrolmentId: string; name: string; status: Mark | null }[];
  offRegister?: { enrolmentId: string; name: string; reason: string }[] };

const MARKS: Mark[] = ["present", "late", "absent", "excused"];
const TONE: Record<Mark, string> = { present: "bg-green-100 text-green-800 ring-green-300", late: "bg-amber-100 text-amber-800 ring-amber-300", absent: "bg-red-100 text-red-700 ring-red-300", excused: "bg-background-200 text-foreground-800 ring-background-300" };
const TYPE: Record<string, { label: string; tone: string }> = { prerequisite: { label: "PreReq", tone: "bg-purple-100 text-purple-800" }, regular: { label: "Regular", tone: "bg-primary-100 text-primary-800" }, catch_up: { label: "Catch-up", tone: "bg-background-200 text-foreground-700" } };
// rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
const RUN_TAG: Record<RunState, string> = { empty: "bg-background-100 text-foreground-400 ring-1 ring-background-300", to_mark: "bg-red-100 text-red-700", running: "bg-primary-100 text-primary-800", upcoming: "bg-background-200 text-foreground-600", done: "bg-green-100 text-green-800" };
const DAY_TONE: Record<string, string> = { final: "border-green-300 bg-green-50", draft: "border-amber-300 bg-amber-50", new: "border-red-300 bg-red-50", future: "border-background-200 bg-background-50 opacity-60" };
const card = "rounded-2xl border border-background-200 bg-background-50 shadow-sm";
const short = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const long = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
// rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): the labels of a unit batch state; fixed, no configurable value.
// ATTENDANCE-ALL-BATCHES (owner, 2026-12-02): unit batches with no students are listed too, as "No students yet".
const runTag = (r: Run) => (r.state === "to_mark" ? `${r.toMark} to mark` : { running: "Running", upcoming: "Upcoming", done: "Done", empty: "No students yet" }[r.state]);

export default function LmsAttendancePage() {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [unfinished, setUnfinished] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [side, setSide] = useState<"coe" | "voe">("coe");
  const [board, setBoard] = useState<Board | null>(null);
  const [runId, setRunId] = useState("");
  const [unit, setUnit] = useState<Unit | null>(null);
  const [date, setDate] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const marksOnScreen = marks;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const dataVersion = useDataVersion();
  useEffect(() => { rto<RtoCourse[]>("course_list").then((all) => splitBySetup(all)).then(({ finished: c, unfinished: u }) => { setCourses(c); setUnfinished(u); setCourseId((old) => c.some((x) => x.id === old) ? old : c[0]?.id ?? ""); }).catch((e) => setError(e.message)); }, [dataVersion]);
  const loadBoard = useCallback(async (keepRun: boolean) => {
    if (!courseId) return;
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance by intake side, batch and unit batch, from attendance_board.
    const { data, error: e } = await supabase.rpc("attendance_board", { p_course: courseId, p_side: side });
    if (e) { setError(e.message); setBoard(null); return; }
    const b = data as Board; setBoard(b);
    const runs = b.batches.flatMap((x) => x.runs);
    // The first unit batch with classes to mark, else the one running, else the next.
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
    if (!keepRun) setRunId((runs.find((r) => r.state === "to_mark") ?? runs.find((r) => r.state === "running") ?? runs.find((r) => r.state === "upcoming") ?? runs[0])?.id ?? "");
  }, [courseId, side]);
  useEffect(() => { setBoard(null); setRunId(""); void loadBoard(false); }, [loadBoard]);
  const loadUnit = useCallback(async (keepDay: boolean) => {
    if (!runId) { setUnit(null); return; }
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
    const { data, error: e } = await supabase.rpc("attendance_unit_batch", { p_unit_batch: runId });
    if (e) { setError(e.message); return; }
    const u = data as Unit; setUnit(u);
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): opens the first class day not finished, else today, else the last past day.
    const pick = u.days.find((d) => d.when !== "future" && d.state !== "final") ?? u.days.find((d) => d.when === "today") ?? [...u.days].reverse().find((d) => d.when === "past") ?? u.days[0];
    setDate((old) => (keepDay && u.days.some((d) => d.date === old) ? old : pick?.date ?? ""));
  }, [runId]);
  useEffect(() => { setUnit(null); setDate(""); void loadUnit(false); }, [loadUnit]);
  useDataChanged(() => Promise.all([loadBoard(true), loadUnit(true)]));
  const day = unit?.days.find((d) => d.date === date) ?? null;
  // PHONE-APP (2026-12-19): on a phone the unit batch's panel sits below the lists, so a tapped unit batch scrolls it into view; the day
  // strip always shows the chosen day
  const unitPanel = useRef<HTMLElement | null>(null);
  const dayStrip = useRef<HTMLDivElement | null>(null);
  const picked = useRef(false);
  useEffect(() => { if (unit && picked.current && window.matchMedia("(max-width: 1023px)").matches) { picked.current = false; unitPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, [unit]);
  // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): fits a phone screen; layout only, no configurable value.
  useEffect(() => {
    const strip = dayStrip.current; const btn = strip?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (strip && btn) strip.scrollLeft = btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
  }, [date, unit]);
  useEffect(() => {
    setSheet(null); setMarks({}); setMessage(""); if (!day) return; let live = true;
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
    void supabase.rpc("trainer_session_attendance", { p_session: day.sessionId }).then(({ data, error: e }) => {
      if (!live) return; if (e) { setError(e.message); return; }
      const s = data as Sheet; setSheet(s);
      const stored = Object.fromEntries(s.students.filter((x) => x.status).map((x) => [x.enrolmentId, x.status as Mark]));
      // rule-policy: technical ui-prefill A register not finished yet, for today or earlier, is pre-filled Present on screen only; saving still goes through the attendance checks.
      setMarks(s.state !== "final" && day.when !== "future" ? { ...Object.fromEntries(s.students.map((x) => [x.enrolmentId, "present" as Mark])), ...stored } : stored);
    });
    return () => { live = false; };
  }, [day?.sessionId, day?.when]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: "draft" | "final", given?: Record<string, Mark>) => {
    if (!sheet || !unit) return;
    const marks = given ?? marksOnScreen;
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
    if (next === "final" && sheet.students.some((s) => !marks[s.enrolmentId])) { setError("Mark every student before finishing the class."); return; }
    setBusy(true); setError(""); setMessage("");
    const { error: e } = await supabase.rpc("trainer_session_attendance_save", { p_session: sheet.sessionId, p_state: next,
      p_marks: sheet.students.filter((s) => marks[s.enrolmentId]).map((s) => ({ enrolmentId: s.enrolmentId, status: marks[s.enrolmentId] })) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setMessage(next === "final" ? `${long(date)} finished.` : "Draft saved.");
    // After Finish, move on to the next class day still to mark.
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value.
    const nextDay = next === "final" ? unit.days.find((d) => d.date !== date && d.when !== "future" && d.state !== "final") : null;
    await Promise.all([loadBoard(true), loadUnit(true)]);
    if (nextDay) setDate(nextDay.date);
  };

  const locked = sheet?.state === "final" && !sheet.canChangeFinal;
  const future = day?.when === "future";
  const counts = MARKS.map((m) => [m, Object.values(marks).filter((v) => v === m).length] as const);
  const q = board?.queue;
  const [showEmpty, setShowEmpty] = useState(false);

  return <div className="mx-auto max-w-[1500px] space-y-5 pb-12">
    <header className="flex flex-wrap items-end justify-between gap-3">
      {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
      <div><h1 className="font-heading text-2xl font-bold text-foreground-950">Attendance</h1>
        <p className="text-sm text-foreground-500">Pick a unit, then the class day.</p></div>
      {/* // rule-policy: technical attendance-calm 2026-12-23 owner (ATTENDANCE-CALM): business card editor fields and display; no configurable value. */}
      {/* ATTENDANCE-CALM (owner 2026-12-23: "fix ui plz so dont look clutter at all"): course and intake are pickers in the header, not columns. */}
      <div className="flex flex-wrap items-center gap-2">
        {/* // rule-policy: technical attendance-calm 2026-12-23 owner (ATTENDANCE-CALM): business card editor fields and display; no configurable value. */}
        <select aria-label="Course" value={courseId ?? ""} onChange={(e) => setCourseId(e.target.value)} data-testid="attendance-course"
          className="min-h-[40px] max-w-[360px] rounded-lg border border-background-300 bg-white px-3 text-sm font-medium text-foreground-900">
          {!courses.length ? <option value="">No course has finished its setup yet</option> : null}
          {courses.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <div role="group" aria-label="Intake" className="inline-flex overflow-hidden rounded-lg border border-background-300 bg-white">
          {(["coe", "voe"] as const).map((sd) => <button key={sd} type="button" aria-pressed={side === sd} onClick={() => setSide(sd)}
            className={`min-h-[40px] px-4 text-sm font-semibold ${side === sd ? "bg-primary-600 text-white" : "text-foreground-700 hover:bg-background-100"}`}>{sd === "coe" ? "CoE" : "VoE"}</button>)}
        </div>
      </div>
    </header>
    <UnfinishedSetup courses={unfinished} />
    {error && <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}<button className="underline" onClick={() => setError("")}>Dismiss</button></div>}
    {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
    {q && (q.overdue || q.drafts || q.today || q.atRisk) ? <div className="flex flex-wrap gap-2 text-sm" data-testid="attendance-queue">
      {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): the queue of registers waiting, from attendance_board; only what needs attention. */}
      {q.overdue ? <span className="rounded-full bg-red-50 px-3 py-1 font-semibold text-red-800">{q.overdue} past class day{q.overdue === 1 ? "" : "s"} not finished</span> : null}
      {q.drafts ? <span className="rounded-full bg-amber-50 px-3 py-1 font-semibold text-amber-900">{q.drafts} draft{q.drafts === 1 ? "" : "s"}</span> : null}
      {q.today ? <span className="rounded-full bg-background-100 px-3 py-1 font-semibold text-foreground-800">Today: {q.todayDone} of {q.today} finished</span> : null}
      {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): students below the attendance alert; display only. */}
      {q.atRisk ? <span className="rounded-full bg-amber-50 px-3 py-1 font-semibold text-amber-900">{q.atRisk} student{q.atRisk === 1 ? "" : "s"} below the alert</span> : null}
    </div> : null}
    {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
    {/* ATTENDANCE-COLUMNS (owner, 2026-12-02: "a vertical view like the other screens"): Courses | Intakes | Batches | Register. */}
    <div className="grid items-start gap-3 lg:grid-cols-[340px_minmax(0,1fr)]">
      {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
      <aside className={card + " max-h-[75vh] overflow-y-auto p-3"} data-testid="attendance-batches">
        {/* // rule-policy: technical batch-active-by-students 2026-12-02 owner (BATCH-ACTIVE-BY-STUDENTS): unit batches with no students are not listed; fixed. */}
        {!courseId ? <p className="p-3 text-sm text-foreground-500">No course has finished its setup yet.</p> : board === null ? (error ? null : <LoadingState variant="list" rows={6} label="Loading the batches" />) : !board.batches.length ? <p className="p-3 text-sm text-foreground-500">No {side.toUpperCase()} batches for this course yet.</p>
          : board.batches.map((b, i) => <section key={b.id} className={i ? "mt-3 border-t border-background-200 pt-3" : ""}>
            <p className="flex items-center gap-2 px-2 pb-1 text-sm font-bold text-foreground-900"><span className={`rounded-full px-2 py-0.5 text-2xs font-bold ${TYPE[b.type]?.tone ?? ""}`}>{TYPE[b.type]?.label ?? b.type}</span><span className="truncate">{b.name}</span></p>
            {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
            {!b.runs.length ? <p className="px-3 py-1 text-xs text-foreground-500">Nothing running in the last or next 8 weeks.</p> : b.runs.filter((r) => showEmpty || r.state !== "empty" || r.id === runId).map((r) =>
              <button key={r.id} type="button" onClick={() => { if (r.id === runId && unit) { if (window.matchMedia("(max-width: 1023px)").matches) unitPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" }); } else { picked.current = true; setRunId(r.id); } }} title={`${r.unitCode} ${r.unitName}`}
                className={`flex w-full items-start justify-between gap-2 rounded-xl px-3 py-2 text-left ${r.state === "empty" ? "opacity-60 " : ""}${r.id === runId ? "bg-primary-50 ring-1 ring-primary-300" : "hover:bg-background-100"}`}>
                <span className="min-w-0"><span className="block truncate text-sm font-semibold text-foreground-900">{r.unitCode} <span className="font-normal text-foreground-600">{r.unitName}</span></span>
                  <span className="block text-xs text-foreground-500">{short(r.start)} – {short(r.end)} · {r.students} student{r.students === 1 ? "" : "s"}</span></span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-2xs font-bold ${RUN_TAG[r.state]}`}>{runTag(r)}</span>
              </button>)}
            {!showEmpty && b.runs.some((r) => r.state === "empty") ? <button type="button" onClick={() => setShowEmpty(true)} className="px-3 py-1 text-xs font-semibold text-primary-700">
              Show {b.runs.filter((r) => r.state === "empty").length} unit{b.runs.filter((r) => r.state === "empty").length === 1 ? "" : "s"} without students</button> : null}
          </section>)}
      </aside>
      <section ref={unitPanel} className={card + " min-w-0 scroll-mt-20 p-5 max-sm:p-4"}>
        {!unit ? (runId ? <LoadingState variant="table" rows={6} columns={5} label="Loading the unit batch" /> : <p className="py-10 text-center text-sm text-foreground-500">Choose a unit batch.</p>) : <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><p className="text-base font-bold text-foreground-950">{unit.unitCode} {unit.unitName}</p>
              <p className="text-xs text-foreground-500">{[`${TYPE[unit.type]?.label ?? unit.type} · ${unit.side?.toUpperCase()}`, `${long(unit.start)} – ${long(unit.end)}`, unit.trainer ? `Trainer: ${unit.trainer}` : "", `${unit.students} student${unit.students === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</p></div>
          </div>
          {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
          {!unit.days.length ? <p className="py-10 text-center text-sm text-foreground-500">This unit batch has no classes in the timetable yet.</p> : <>
            {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
            <div ref={dayStrip} className="relative mt-4 flex gap-2 overflow-x-auto pb-2" data-testid="attendance-days">
              {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
              {unit.days.map((d) => <button key={d.date} type="button" onClick={() => setDate(d.date)} aria-pressed={d.date === date} title={`${long(d.date)} · ${d.when === "future" ? "future" : d.state === "final" ? "finished" : d.state === "draft" ? "draft" : "not marked"}`}
                className={`min-w-[62px] shrink-0 rounded-xl border px-2 py-1.5 text-center ${DAY_TONE[d.when === "future" ? "future" : d.state]} ${d.date === date ? "outline outline-2 outline-primary-500" : ""}`}>
                <span className="block text-2xs text-foreground-500">{new Date(`${d.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short" })}</span>
                <span className="block text-sm font-bold text-foreground-950">{short(d.date)}</span></button>)}
            </div>
            <p className="mt-1 text-2xs text-foreground-500"><span className="text-green-700">■</span> finished · <span className="text-amber-600">■</span> draft · <span className="text-red-600">■</span> not marked · <span className="text-foreground-400">■</span> future</p>
            {day ? <div className="mt-4 border-t border-background-200 pt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold text-foreground-950">{long(day.date)} <span className="text-sm font-normal text-foreground-500">{day.start}–{day.end}{day.room ? ` · ${/^room\b/i.test(day.room) ? "" : "Room "}${day.room}` : ""}</span></p>
                <span className="text-xs font-semibold text-foreground-500">{future ? "Future" : sheet?.state === "final" ? "Finished" : sheet?.state === "draft" ? "Draft" : "Not marked"}</span>
              </div>
              {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
              {message ? <p role="status" className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{message}</p> : null}
              {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
              {future ? <p className="mt-3 rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700">Attendance is marked on or after the class day.</p>
                : sheet?.state !== "final" ? <p className="mt-3 rounded-lg bg-primary-50 px-3 py-2 text-xs text-primary-900">Everyone starts as Present. Change only who is late, absent or excused, then press Finish class.</p> : null}
              {!sheet ? <LoadingState variant="table" rows={6} columns={4} label="Loading the class" /> : !sheet.students.length ? <p className="py-8 text-center text-sm text-foreground-500">No students are on this class's roll.</p> : <>
                {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
                <ul className="mt-2 divide-y divide-background-100">{sheet.students.map((s) => <li key={s.enrolmentId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span className="min-w-0 truncate text-sm font-semibold text-foreground-950">{s.name}</span>
                  {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
                  <span className="flex flex-wrap gap-1">{MARKS.map((m) => <button key={m} type="button" disabled={locked || future} aria-pressed={marks[s.enrolmentId] === m}
                    onClick={() => setMarks((x) => ({ ...x, [s.enrolmentId]: m }))}
                    /* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */
                    className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ring-1 disabled:cursor-default max-sm:min-h-[36px] max-sm:px-3.5 max-sm:text-sm ${marks[s.enrolmentId] === m ? TONE[m] : "text-foreground-500 ring-background-200 hover:bg-background-100"}`}>{m}</button>)}</span>
                </li>)}</ul>
                {sheet.offRegister?.length ? <p className="mt-2 text-xs text-foreground-400">Not in class that day: {sheet.offRegister.map((o) => `${o.name} (${o.reason})`).join(", ")}</p> : null}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-foreground-500">{counts.map(([m, n]) => `${n} ${m}`).join(" · ")}{locked ? " · finished (an RTO Manager can change it)" : ""}</span>
                  {!locked && !future ? <span className="flex flex-wrap gap-2">
                    {/* // rule-policy: technical all-present 2026-12-02 owner (ALL-PRESENT): every student Present and the class finished; the attendance checks still apply. No configurable value. */}
                    {/* ALL-PRESENT (owner, 2026-12-02: "with one click the trainer can mark attendance of all students"): everyone Present and the class finished. */}
                    <button type="button" disabled={busy} data-testid="attendance-all-present" className="rounded-lg border border-green-600 bg-green-600 px-3 py-2 text-sm font-bold text-white hover:bg-green-700 disabled:opacity-50"
                    /* // rule-policy: technical all-present 2026-12-02 owner (ALL-PRESENT): every student Present and the class finished; the attendance checks still apply. No configurable value. */
                      onClick={() => { const all = Object.fromEntries(sheet.students.map((x) => [x.enrolmentId, "present" as Mark])); setMarks(all); void save("final", all); }}>
                      <i className="ri-check-double-line mr-1" aria-hidden="true" />All present · finish class</button>
                    {sheet.state !== "final" ? <button type="button" disabled={busy} className="rounded-lg border border-background-300 px-3 py-2 text-sm font-semibold disabled:opacity-50" onClick={() => void save("draft")}>Save draft</button> : null}
                    {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
                    <button type="button" disabled={busy} data-testid="attendance-finish" className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50" onClick={() => void save("final")}>
                      {busy ? "Saving…" : sheet.state === "final" ? "Save changes" : "Finish class"}</button></span> : null}
                </div>
              </>}
            </div> : null}
          </>}
        </>}
      </section>
    </div>
  </div>;
}
